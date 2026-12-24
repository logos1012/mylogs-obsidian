/**
 * Study 가져오기: turn a file into raw blocks (`RawInput`) for a source note. Pure (bytes and strings in,
 * blocks out) so the tests need no Obsidian. DOCX / PPTX / XLSX / HWPX are zip files of XML; the zip is read here
 * with the platform's `DecompressionStream` (no library). PDF text comes from Obsidian's pdf.js (`./pdf.ts`).
 * Every extractor keeps the document's own order and gives each block a stable anchor id and a label a person reads.
 */

import { type RawInput, type SourceKind, clock } from "./model.ts";

export const MAX_BLOCKS = 4000;
export const MAX_SHEET_ROWS = 2000;

export interface ImportResult {
	kind: SourceKind;
	title: string;
	blocks: RawInput[];
	/** `변환 확인 필요` when the text may be incomplete (scanned PDF, image). */
	check: boolean;
	/** Said to the user after the import ("행 2,000개까지만 가져왔어요"). */
	notes: string[];
}

// ---------------------------------------------------------------------------------------------
// ZIP
// ---------------------------------------------------------------------------------------------

export interface Zip {
	names: string[];
	read(name: string): Promise<string | null>;
}

async function inflateRaw(data: Uint8Array, max: number): Promise<Uint8Array> {
	const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
	if (max === Infinity) return new Uint8Array(await new Response(stream).arrayBuffer());
	const reader = stream.getReader();
	const parts: Uint8Array[] = [];
	let n = 0;
	for (let r = await reader.read(); !r.done; r = await reader.read()) {
		parts.push(r.value);
		n += r.value.length;
		if (n >= max) {
			await reader.cancel().catch(() => undefined);
			break;
		}
	}
	const out = new Uint8Array(Math.min(n, max));
	let at = 0;
	for (const p of parts) {
		const p2 = p.subarray(0, out.length - at);
		out.set(p2, at);
		at += p2.length;
	}
	return out;
}

/** `budget`: bytes unpacked at most, all reads together; what is over it is cut off. */
export function openZip(buf: ArrayBuffer | Uint8Array, budget = Infinity): Zip {
	const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
	const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
	let eocd = -1;
	for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) {
		if (dv.getUint32(i, true) === 0x06054b50) {
			eocd = i;
			break;
		}
	}
	if (eocd < 0) throw new Error("zip 파일이 아니에요.");
	const count = dv.getUint16(eocd + 10, true);
	let p = dv.getUint32(eocd + 16, true);
	const entries = new Map<string, { method: number; size: number; offset: number }>();
	const dec = new TextDecoder("utf-8");
	for (let n = 0; n < count; n++) {
		if (dv.getUint32(p, true) !== 0x02014b50) break;
		const method = dv.getUint16(p + 10, true);
		const size = dv.getUint32(p + 20, true);
		const nameLen = dv.getUint16(p + 28, true);
		const extraLen = dv.getUint16(p + 30, true);
		const commentLen = dv.getUint16(p + 32, true);
		const offset = dv.getUint32(p + 42, true);
		const name = dec.decode(u8.subarray(p + 46, p + 46 + nameLen));
		entries.set(name, { method, size, offset });
		p += 46 + nameLen + extraLen + commentLen;
	}
	return {
		names: [...entries.keys()],
		async read(name) {
			const e = entries.get(name);
			if (!e) return null;
			if (dv.getUint32(e.offset, true) !== 0x04034b50) throw new Error("zip 항목을 읽지 못했어요.");
			const start = e.offset + 30 + dv.getUint16(e.offset + 26, true) + dv.getUint16(e.offset + 28, true);
			const raw = u8.subarray(start, start + e.size);
			const bytes = e.method === 0 ? raw.subarray(0, Math.min(raw.length, budget)) : e.method === 8 ? await inflateRaw(raw, budget) : null;
			if (!bytes) throw new Error("지원하지 않는 압축 방식이에요.");
			budget -= bytes.length;
			return dec.decode(bytes);
		},
	};
}

// ---------------------------------------------------------------------------------------------
// XML helpers
// ---------------------------------------------------------------------------------------------

export function decodeXml(s: string): string {
	return s
		.replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
		.replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
		.replace(/&lt;/g, "<")
		.replace(/&gt;/g, ">")
		.replace(/&quot;/g, '"')
		.replace(/&apos;/g, "'")
		.replace(/&nbsp;/g, " ")
		.replace(/&amp;/g, "&");
}

const stripTags = (s: string) => s.replace(/<[^>]+>/g, "");
const norm = (s: string) => s.replace(/[ \t\u00a0]+/g, " ").replace(/\s*\n\s*/g, " ").trim();
const natural = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true });

function attr(tag: string, name: string): string {
	const m = new RegExp(`\\b${name}="([^"]*)"`).exec(tag);
	return m ? decodeXml(m[1]) : "";
}

// ---------------------------------------------------------------------------------------------
// DOCX
// ---------------------------------------------------------------------------------------------

function wordParagraph(xml: string): string {
	const out: string[] = [];
	for (const m of xml.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\b[^>]*\/>|<w:br\b[^>]*\/>|<w:noBreakHyphen\b[^>]*\/>/g)) {
		if (/^<w:t[\s>]/.test(m[0])) out.push(decodeXml(m[1] ?? ""));
		else out.push(m[0].startsWith("<w:noBreakHyphen") ? "-" : " ");
	}
	return norm(out.join(""));
}

export function docxBlocks(documentXml: string): RawInput[] {
	const blocks: RawInput[] = [];
	let n = 0;
	const body = /<w:body>([\s\S]*)<\/w:body>/.exec(documentXml)?.[1] ?? documentXml;
	for (const m of body.matchAll(/<w:tbl\b[\s\S]*?<\/w:tbl>|<w:p\b[\s\S]*?<\/w:p>/g)) {
		if (m[0].startsWith("<w:tbl")) {
			for (const row of m[0].matchAll(/<w:tr\b[\s\S]*?<\/w:tr>/g)) {
				const cells = [...row[0].matchAll(/<w:tc\b[\s\S]*?<\/w:tc>/g)].map((c) => norm([...c[0].matchAll(/<w:p\b[\s\S]*?<\/w:p>/g)].map((p) => wordParagraph(p[0])).join(" ")));
				const text = cells.join(" | ").replace(/^(\s*\|\s*)+$/, "");
				if (text.trim()) blocks.push({ id: `c${++n}`, label: `¶${n}`, text });
			}
		} else {
			const t = wordParagraph(m[0]);
			if (t) blocks.push({ id: `c${++n}`, label: `¶${n}`, text: t });
		}
	}
	return blocks;
}

// ---------------------------------------------------------------------------------------------
// PPTX
// ---------------------------------------------------------------------------------------------

function drawingParagraphs(xml: string): string[] {
	return [...xml.matchAll(/<a:p\b[\s\S]*?<\/a:p>/g)]
		.map((p) => norm([...p[0].matchAll(/<a:t(?:\s[^>]*)?>([\s\S]*?)<\/a:t>|<a:br\b[^>]*\/>/g)].map((t) => (t[0].startsWith("<a:br") ? " " : decodeXml(t[1] ?? ""))).join("")))
		.filter(Boolean);
}

export async function pptxBlocks(zip: Zip): Promise<RawInput[]> {
	const slides = zip.names.filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort(natural);
	const blocks: RawInput[] = [];
	for (const name of slides) {
		const num = Number(/slide(\d+)\.xml$/.exec(name)![1]);
		const xml = (await zip.read(name)) ?? "";
		drawingParagraphs(xml).forEach((t, i) => blocks.push({ id: `s${num}-${i + 1}`, label: `s.${num}`, text: t }));
		const rels = (await zip.read(`ppt/slides/_rels/slide${num}.xml.rels`)) ?? "";
		const notes = /Target="\.\.\/notesSlides\/(notesSlide\d+\.xml)"/.exec(rels)?.[1];
		if (notes) {
			const nx = (await zip.read(`ppt/notesSlides/${notes}`)) ?? "";
			// The notes page also holds the slide image placeholder and the slide number: keep real sentences only.
			drawingParagraphs(nx)
				.filter((t) => !/^\d+$/.test(t))
				.forEach((t, i) => blocks.push({ id: `s${num}-n${i + 1}`, label: `s.${num} 노트`, text: t }));
		}
	}
	return blocks;
}

// ---------------------------------------------------------------------------------------------
// XLSX
// ---------------------------------------------------------------------------------------------

const colIndex = (ref: string) => [...(/^[A-Z]+/.exec(ref)?.[0] ?? "A")].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0);

export async function xlsxBlocks(zip: Zip, notes: string[]): Promise<RawInput[]> {
	const shared: string[] = [];
	const ss = await zip.read("xl/sharedStrings.xml");
	if (ss) for (const si of ss.matchAll(/<si\b[\s\S]*?<\/si>/g)) shared.push(norm(decodeXml([...si[0].matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join(""))));
	const wb = (await zip.read("xl/workbook.xml")) ?? "";
	const rels = (await zip.read("xl/_rels/workbook.xml.rels")) ?? "";
	const target = new Map<string, string>();
	for (const r of rels.matchAll(/<Relationship\b[^>]*>/g)) target.set(attr(r[0], "Id"), attr(r[0], "Target"));
	const sheets = [...wb.matchAll(/<sheet\b[^>]*>/g)].map((s) => ({ name: attr(s[0], "name"), rid: attr(s[0], "r:id") }));
	const blocks: RawInput[] = [];
	let rows = 0;
	for (let si = 0; si < sheets.length; si++) {
		const sh = sheets[si];
		const t = target.get(sh.rid) ?? `worksheets/sheet${si + 1}.xml`;
		const path = t.startsWith("/") ? t.slice(1) : `xl/${t.replace(/^\.\//, "")}`;
		const xml = await zip.read(path);
		if (!xml) continue;
		for (const row of xml.matchAll(/<row\b[^>]*>[\s\S]*?<\/row>/g)) {
			const rn = Number(attr(/<row\b[^>]*>/.exec(row[0])![0], "r")) || 0;
			const cells: string[] = [];
			for (const c of row[0].matchAll(/<c\b[^>]*?(?:\/>|>[\s\S]*?<\/c>)/g)) {
				const tag = /<c\b[^>]*>/.exec(c[0])![0];
				const type = attr(tag, "t");
				const v = /<v>([\s\S]*?)<\/v>/.exec(c[0])?.[1];
				let val = "";
				if (type === "s" && v !== undefined) val = shared[Number(v)] ?? "";
				else if (type === "inlineStr") val = norm(decodeXml([...c[0].matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((x) => x[1]).join("")));
				else if (type === "b") val = v === "1" ? "TRUE" : "FALSE";
				else if (v !== undefined) val = decodeXml(v);
				const at = colIndex(attr(tag, "r")) - 1;
				while (cells.length < at) cells.push("");
				cells[at] = val;
			}
			const text = cells.join(" | ").replace(/(\s*\|\s*)+$/, "").trim();
			if (!text) continue;
			if (++rows > MAX_SHEET_ROWS) {
				notes.push(`행이 많아서 ${MAX_SHEET_ROWS.toLocaleString("ko-KR")}행까지만 가져왔어요. 나머지는 원본에 있어요.`);
				return blocks;
			}
			blocks.push({ id: `x${si + 1}-${rn || rows}`, label: `${sh.name}!${rn || rows}행`, text });
		}
	}
	return blocks;
}

// ---------------------------------------------------------------------------------------------
// HWPX
// ---------------------------------------------------------------------------------------------

interface HNode {
	type: "p" | "tbl" | "tr" | "tc";
	start: number;
	end: number;
	kids: HNode[];
}

function hwpTree(xml: string): HNode[] {
	const roots: HNode[] = [];
	const stack: HNode[] = [];
	for (const m of xml.matchAll(/<(\/?)hp:(p|tbl|tr|tc)\b[^>]*?(\/?)>/g)) {
		const close = m[1] === "/";
		const selfClosing = m[3] === "/";
		if (!close) {
			const node: HNode = { type: m[2] as HNode["type"], start: m.index!, end: m.index! + m[0].length, kids: [] };
			(stack.length ? stack[stack.length - 1].kids : roots).push(node);
			if (!selfClosing) stack.push(node);
		} else {
			const top = stack.pop();
			if (top) top.end = m.index! + m[0].length;
		}
	}
	return roots;
}

function hwpOwnText(xml: string, node: HNode): string {
	const parts: { s: number; e: number }[] = [];
	let from = node.start;
	for (const k of node.kids.filter((c) => c.type === "tbl")) {
		parts.push({ s: from, e: k.start });
		from = k.end;
	}
	parts.push({ s: from, e: node.end });
	const out: string[] = [];
	for (const { s, e } of parts) {
		const seg = xml.slice(s, e).replace(/<hp:tab\b[^>]*\/>|<hp:lineBreak\b[^>]*\/>/g, " ");
		for (const t of seg.matchAll(/<hp:t(?:\s[^>]*)?>([\s\S]*?)<\/hp:t>/g)) out.push(decodeXml(stripTags(t[1])));
	}
	return norm(out.join(""));
}

function hwpCellText(xml: string, tc: HNode): string {
	const parts: string[] = [];
	const walk = (n: HNode) => {
		if (n.type === "p") parts.push(hwpOwnText(xml, n));
		for (const k of n.kids) if (k.type !== "tbl" || n.type === "p") walk(k);
	};
	walk(tc);
	return norm(parts.filter(Boolean).join(" "));
}

export function hwpxBlocks(sectionXmls: string[]): RawInput[] {
	const blocks: RawInput[] = [];
	let n = 0;
	let article = "";
	const push = (text: string) => {
		if (!text) return;
		const a = /^제\s*(\d+)\s*조(?:\s*의\s*(\d+))?/.exec(text);
		if (a) article = `제${a[1]}조${a[2] ? `의${a[2]}` : ""}`;
		n++;
		blocks.push({ id: `c${n}`, label: article || `¶${n}`, text });
	};
	for (const xml of sectionXmls) {
		const walk = (nodes: HNode[]) => {
			for (const node of nodes) {
				if (node.type === "p") {
					push(hwpOwnText(xml, node));
					walk(node.kids.filter((k) => k.type === "tbl"));
				} else if (node.type === "tbl") {
					for (const tr of node.kids.filter((k) => k.type === "tr")) {
						const cells = tr.kids.filter((k) => k.type === "tc").map((tc) => hwpCellText(xml, tc));
						push(cells.join(" | ").replace(/^(\s*\|\s*)+$/, ""));
					}
				}
			}
		};
		walk(hwpTree(xml));
	}
	return blocks;
}

// ---------------------------------------------------------------------------------------------
// Subtitles (VTT / SRT)
// ---------------------------------------------------------------------------------------------

export interface Cue {
	t: number;
	text: string;
}

function timeOf(s: string): number {
	const m = /(?:(\d+):)?(\d{1,2}):(\d{2})(?:[.,](\d{1,3}))?/.exec(s);
	if (!m) return 0;
	return Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}

export function parseCues(text: string): Cue[] {
	const cues: Cue[] = [];
	const seen = new Set<string>();
	for (const blk of text.replace(/\r/g, "").split(/\n\s*\n/)) {
		const lines = blk.split("\n");
		const i = lines.findIndex((l) => l.includes("-->"));
		if (i < 0) continue;
		const t = timeOf(lines[i].split("-->")[0]);
		const body = norm(
			lines
				.slice(i + 1)
				.join(" ")
				.replace(/<[^>]+>/g, "")
				.replace(/\{\\[^}]*\}/g, ""),
		);
		const key = `${t}|${body}`;
		if (!body || seen.has(key)) continue;
		seen.add(key);
		cues.push({ t, text: decodeXml(body) });
	}
	return cues.sort((a, b) => a.t - b.t);
}

/** One block per minute of talk: `t-{second of its first cue}`. */
export function cueBlocks(cues: Cue[], span = 60): RawInput[] {
	const blocks: RawInput[] = [];
	let cur: { t: number; bucket: number; parts: string[] } | null = null;
	const close = () => {
		if (cur) blocks.push({ id: `t-${cur.t}`, label: clock(cur.t), text: cur.parts.join(" ") });
	};
	for (const c of cues) {
		const bucket = Math.floor(c.t / span);
		if (!cur || bucket !== cur.bucket) {
			close();
			cur = { t: c.t, bucket, parts: [] };
		}
		cur.parts.push(c.text);
	}
	close();
	return blocks;
}

// ---------------------------------------------------------------------------------------------
// HTML (웹사이트) and plain text
// ---------------------------------------------------------------------------------------------

export function htmlTitle(html: string): string {
	const og = /<meta[^>]+property=["']og:title["'][^>]*content=["']([^"']+)["']/i.exec(html)?.[1];
	const t = og ?? /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? /<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(html)?.[1] ?? "";
	return norm(decodeXml(stripTags(t)));
}

export function htmlBlocks(html: string): RawInput[] {
	let h = html.replace(/<!--[\s\S]*?-->/g, "").replace(/<(script|style|noscript|svg|template|iframe|form|nav|header|footer|aside|button)\b[\s\S]*?<\/\1>/gi, "");
	const main = /<article\b[\s\S]*?<\/article>/i.exec(h)?.[0] ?? /<main\b[\s\S]*?<\/main>/i.exec(h)?.[0] ?? /<body\b[\s\S]*<\/body>/i.exec(h)?.[0] ?? h;
	h = main.replace(/<br\s*\/?>/gi, " ").replace(/<\/(td|th)>/gi, " | ");
	const blocks: RawInput[] = [];
	let n = 0;
	for (const m of h.matchAll(/<(h[1-6]|p|li|tr|blockquote|pre|figcaption|dt|dd)\b[^>]*>([\s\S]*?)<\/\1>/gi)) {
		const text = norm(decodeXml(stripTags(m[2]))).replace(/(\s*\|\s*)+$/, "");
		if (text.length < 2) continue;
		blocks.push({ id: `c${++n}`, label: `¶${n}`, text });
	}
	return blocks;
}

export function textBlocks(text: string, markdown: boolean): RawInput[] {
	let body = text.replace(/\r/g, "");
	if (markdown) body = body.replace(/^---\n[\s\S]*?\n---\n/, "");
	const blocks: RawInput[] = [];
	let n = 0;
	for (const para of body.split(/\n\s*\n/)) {
		const lines = markdown ? para.split("\n").map((l) => l.replace(/^\s*(#{1,6}|[-*+]|\d+\.|>)\s+/, "")) : [para];
		for (const line of lines) {
			const t = norm(line);
			if (t) blocks.push({ id: `c${++n}`, label: `¶${n}`, text: t });
		}
	}
	return blocks;
}

// ---------------------------------------------------------------------------------------------
// PDF (the text items come from pdf.js, see ./pdf.ts)
// ---------------------------------------------------------------------------------------------

export interface PdfItem {
	str: string;
	x: number;
	y: number;
	width: number;
}

/** One page of pdf.js text items → paragraph blocks `p{page}-{n}` (lines by y, paragraphs where the gap grows). */
export function pdfPageBlocks(page: number, items: PdfItem[]): RawInput[] {
	const its = items.map((i) => ({ ...i, str: i.str.replace(/[\u200b\ufeff]/g, "") })).filter((i) => i.str.trim());
	if (!its.length) return [];
	its.sort((a, b) => b.y - a.y || a.x - b.x);
	const lines: { y: number; items: PdfItem[] }[] = [];
	for (const it of its) {
		const line = lines.find((l) => Math.abs(l.y - it.y) <= 3);
		if (line) line.items.push(it);
		else lines.push({ y: it.y, items: [it] });
	}
	lines.sort((a, b) => b.y - a.y);
	const text = lines.map((l) => {
		l.items.sort((a, b) => a.x - b.x);
		let s = "";
		let end = -Infinity;
		for (const i of l.items) {
			if (s && i.x - end > 1.5 && !s.endsWith(" ") && !i.str.startsWith(" ")) s += " ";
			s += i.str;
			end = i.x + i.width;
		}
		return norm(s);
	});
	const gaps = lines.slice(1).map((l, i) => lines[i].y - l.y).filter((g) => g > 0).sort((a, b) => a - b);
	const median = gaps.length ? gaps[Math.floor(gaps.length / 4)] : 0;
	const paras: string[] = [];
	let cur: string[] = [];
	lines.forEach((l, i) => {
		if (i > 0 && median && lines[i - 1].y - l.y > median * 1.55 && cur.length) {
			paras.push(cur.join(" "));
			cur = [];
		}
		if (text[i]) cur.push(text[i]);
	});
	if (cur.length) paras.push(cur.join(" "));
	return paras.filter((p) => p.trim()).map((p, k) => ({ id: `p${page}-${k + 1}`, label: `p.${page}`, text: p }));
}

// ---------------------------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------------------------

export const FILE_KINDS: Record<string, SourceKind> = {
	pdf: "pdf",
	hwpx: "hwpx",
	hwp: "hwp",
	pptx: "pptx",
	xlsx: "xlsx",
	docx: "docx",
	md: "md",
	markdown: "md",
	txt: "text",
	vtt: "video",
	srt: "video",
	png: "image",
	jpg: "image",
	jpeg: "image",
	webp: "image",
	gif: "image",
};

export const extOf = (name: string) => (name.split(".").pop() ?? "").toLowerCase();
export const kindOfFile = (name: string): SourceKind | null => FILE_KINDS[extOf(name)] ?? null;
export const baseName = (name: string) => name.replace(/\.[^.]+$/, "");

/** Extract blocks from a file's bytes. PDF is read by `./pdf.ts` (needs Obsidian's pdf.js). `budget`: see `openZip`. */
export async function importFile(name: string, data: ArrayBuffer, budget = Infinity): Promise<ImportResult> {
	const kind = kindOfFile(name);
	const notes: string[] = [];
	const done = (blocks: RawInput[], check = false): ImportResult => {
		let out = blocks;
		if (out.length > MAX_BLOCKS) {
			notes.push(`내용이 길어서 ${MAX_BLOCKS.toLocaleString("ko-KR")}줄까지만 가져왔어요.`);
			out = out.slice(0, MAX_BLOCKS);
		}
		if (!out.length) notes.push("읽어 낸 글자가 없어요.");
		return { kind: kind!, title: baseName(name), blocks: out, check: check || !out.length, notes };
	};
	switch (kind) {
		case "docx": {
			const zip = openZip(data, budget);
			return done(docxBlocks((await zip.read("word/document.xml")) ?? ""));
		}
		case "pptx":
			return done(await pptxBlocks(openZip(data, budget)));
		case "xlsx":
			return done(await xlsxBlocks(openZip(data, budget), notes));
		case "hwpx": {
			const zip = openZip(data, budget);
			const secs = zip.names.filter((n) => /^Contents\/section\d+\.xml$/i.test(n)).sort(natural);
			const xml: string[] = [];
			for (const s of secs) xml.push((await zip.read(s)) ?? "");
			return done(hwpxBlocks(xml));
		}
		case "video":
			return done(cueBlocks(parseCues(new TextDecoder().decode(data))));
		case "md":
		case "text":
			return done(textBlocks(new TextDecoder().decode(data), kind === "md"));
		case "hwp":
			throw new Error("구형 HWP(.hwp)는 읽지 못해요. 한글에서 HWPX(.hwpx)로 저장해서 올려 주세요.");
		case "image":
			return done([], true);
		case "pdf":
			throw new Error("PDF는 Obsidian 안에서만 읽을 수 있어요.");
		default:
			throw new Error(`지원하지 않는 형식이에요: .${extOf(name)}`);
	}
}
