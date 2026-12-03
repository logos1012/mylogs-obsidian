/**
 * Study (`13 Study/`): pure functions for the notebook files. No Obsidian imports, so the tests run
 * on plain strings. File formats (계획 「13. Study」):
 *
 *   소스 노트 `01 자료/{폴더}/{이름}.md`
 *     frontmatter  type: study-source · id · kind · origin · captured · status (정리 전 | 정리됨 | 변환 확인 필요)
 *     # 제목
 *     ## 정리본   > 한 줄 요약 · `### 1. 절 제목 · 구간 ^g1` · `- 항목 [[#^t-964|16:04]] ^i1`
 *     ## 원문     `` `16:04` 원문 한 줄 ^t-964 ``
 *     ## 내 주석  `- [[#^i1|선택한 글]] · 2026-12-03 ^h1` + 들여쓴 `- **Q.** …` / `- **A.** … [[#^t-964|16:04]]`
 *   형광펜은 본문에서 `==선택한 글==%%h1%%` (Obsidian 하이라이트 + 숨은 주석 표시).
 *   지식 체계도 `00 지식 체계도.md`: 중첩 목록, 항목은 `[[소스#^앵커|제목]]`, `## 연결` 에 `제목 ↔ 제목`.
 */

export const STUDY_FOLDER = "13 Study";
export const SOURCES_DIR = "01 자료";
export const WORK_DIR = "99 작업실";
export const ORIGINALS_DIR = "원본";
export const MAP_FILE = "00 지식 체계도.md";

export type SourceKind = "video" | "pdf" | "hwpx" | "hwp" | "pptx" | "xlsx" | "docx" | "url" | "text" | "md" | "image";
export const SOURCE_KINDS: SourceKind[] = ["video", "pdf", "hwpx", "hwp", "pptx", "xlsx", "docx", "url", "text", "md", "image"];
export const KIND_BADGE: Record<SourceKind, { label: string; color: string }> = {
	video: { label: "자막", color: "#ea4335" },
	pdf: { label: "PDF", color: "#ea4335" },
	hwpx: { label: "HWPX", color: "#4285f4" },
	hwp: { label: "HWP", color: "#4285f4" },
	pptx: { label: "PPT", color: "#fa7b17" },
	xlsx: { label: "XLS", color: "#34a853" },
	docx: { label: "DOC", color: "#4285f4" },
	url: { label: "URL", color: "#1a73e8" },
	text: { label: "TXT", color: "#9aa0a6" },
	md: { label: "MD", color: "#9aa0a6" },
	image: { label: "IMG", color: "#a142f4" },
};
export const STATUS_PENDING = "정리 전";
export const STATUS_DONE = "정리됨";
export const STATUS_CHECK = "변환 확인 필요";

export function asKind(v: unknown): SourceKind {
	return (SOURCE_KINDS as string[]).includes(String(v)) ? (String(v) as SourceKind) : "text";
}

// ---------------------------------------------------------------------------------------------
// Anchors → the words a person reads
// ---------------------------------------------------------------------------------------------

export function clock(sec: number): string {
	const s = Math.max(0, Math.floor(sec));
	const h = Math.floor(s / 3600);
	const m = Math.floor((s % 3600) / 60);
	const r = s % 60;
	const p = (n: number) => String(n).padStart(2, "0");
	return h ? `${h}:${p(m)}:${p(r)}` : `${p(m)}:${p(r)}`;
}

/** `t-964` → 16:04 · `p12-3` → p.12 · `s5` → s.5 · `c7` → ¶7 · `x2-14` → 시트2!14행. */
export function anchorLabel(id: string): string {
	let m: RegExpExecArray | null;
	if ((m = /^t-(\d+)$/.exec(id))) return clock(Number(m[1]));
	if ((m = /^p(\d+)(?:-\d+)?$/.exec(id))) return `p.${m[1]}`;
	if ((m = /^s(\d+)(?:-\d+)?$/.exec(id))) return `s.${m[1]}`;
	if ((m = /^[cr](\d+)(?:-\d+)?$/.exec(id))) return `¶${m[1]}`;
	if ((m = /^x(\d+)-(\d+)$/.exec(id))) return `시트${m[1]}!${m[2]}행`;
	return id;
}

// ---------------------------------------------------------------------------------------------
// Inline text: **bold** and ==highlight==%%h1%%
// ---------------------------------------------------------------------------------------------

export interface Seg {
	text: string;
	bold: boolean;
	/** Highlight id (`h1`), `_` for a highlight with no id, null for none. */
	hl: string | null;
}

export function parseInline(s: string): Seg[] {
	const out: Seg[] = [];
	let bold = false;
	let hl: string | null = null;
	let buf = "";
	const flush = () => {
		if (buf) out.push({ text: buf, bold, hl });
		buf = "";
	};
	let i = 0;
	while (i < s.length) {
		if (s.startsWith("**", i)) {
			flush();
			bold = !bold;
			i += 2;
		} else if (s.startsWith("==", i)) {
			if (hl === null) {
				const j = s.indexOf("==", i + 2);
				if (j < 0) {
					buf += "==";
					i += 2;
					continue;
				}
				flush();
				const m = /^%%([A-Za-z0-9-]+)%%/.exec(s.slice(j + 2));
				hl = m ? m[1] : "_";
				i += 2;
			} else {
				flush();
				hl = null;
				i += 2;
				const m = /^%%[A-Za-z0-9-]+%%/.exec(s.slice(i));
				if (m) i += m[0].length;
			}
		} else {
			buf += s[i];
			i++;
		}
	}
	flush();
	return mergeSegs(out);
}

function mergeSegs(segs: Seg[]): Seg[] {
	const out: Seg[] = [];
	for (const s of segs) {
		const last = out[out.length - 1];
		if (last && last.bold === s.bold && last.hl === s.hl) last.text += s.text;
		else out.push({ ...s });
	}
	return out;
}

export function serializeInline(segs: Seg[]): string {
	let out = "";
	let bold = false;
	let hl: string | null = null;
	const closeHl = () => {
		out += "==" + (hl && hl !== "_" ? `%%${hl}%%` : "");
		hl = null;
	};
	for (const s of mergeSegs(segs)) {
		if (hl !== null && hl !== s.hl) closeHl();
		if (bold !== s.bold) {
			out += "**";
			bold = s.bold;
		}
		if (hl === null && s.hl !== null) {
			out += "==";
			hl = s.hl;
		}
		out += s.text;
	}
	if (hl !== null) closeHl();
	if (bold) out += "**";
	return out;
}

export const plainOf = (segs: Seg[]) => segs.map((s) => s.text).join("");

/** Wrap characters [start, end) of the shown text in a highlight. `null` when it crosses another highlight. */
export function applyHighlight(md: string, start: number, end: number, id: string): string | null {
	const segs = parseInline(md);
	const total = plainOf(segs).length;
	const a = Math.max(0, Math.min(start, total));
	const b = Math.max(a, Math.min(end, total));
	if (a === b) return null;
	const out: Seg[] = [];
	let pos = 0;
	for (const s of segs) {
		const s0 = pos;
		const s1 = pos + s.text.length;
		pos = s1;
		if (s1 <= a || s0 >= b) {
			out.push(s);
			continue;
		}
		const x = Math.max(a, s0) - s0;
		const y = Math.min(b, s1) - s0;
		if (s.hl !== null) return null;
		if (x > 0) out.push({ ...s, text: s.text.slice(0, x) });
		out.push({ ...s, text: s.text.slice(x, y), hl: id });
		if (y < s.text.length) out.push({ ...s, text: s.text.slice(y) });
	}
	return serializeInline(out);
}

export function removeHighlightMark(md: string, id: string): string {
	return serializeInline(parseInline(md).map((s) => (s.hl === id ? { ...s, hl: null } : s)));
}

export const hasHighlight = (md: string, id: string) => parseInline(md).some((s) => s.hl === id);

/** Clean imported text so it cannot be read as markup by the parser above. */
export function cleanRawText(s: string): string {
	return s
		.replace(/\r/g, "")
		.replace(/\s*\n\s*/g, " ")
		.replace(/[ \t\u00a0]+/g, " ")
		.replace(/==/g, "= =")
		.replace(/\*\*/g, "* *")
		.replace(/%%/g, "% %")
		.replace(/\s+\^[A-Za-z0-9-]+$/, "")
		.trim();
}

// ---------------------------------------------------------------------------------------------
// Frontmatter and sections
// ---------------------------------------------------------------------------------------------

export function splitFrontmatter(text: string): { fm: Record<string, string>; body: string; bodyStart: number } {
	const m = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text);
	if (!m) return { fm: {}, body: text, bodyStart: 0 };
	const fm: Record<string, string> = {};
	for (const line of m[1].split(/\r?\n/)) {
		const k = /^([A-Za-z_][\w-]*):[ \t]*(.*)$/.exec(line);
		if (k) fm[k[1]] = k[2].trim().replace(/^["'](.*)["']$/, "$1");
	}
	return { fm, body: text.slice(m[0].length), bodyStart: m[0].length };
}

const q = (v: string) => (/^[\w가-힣./·: -]+$/.test(v) && !/^\s|\s$/.test(v) && !/^(true|false|null|yes|no)$/i.test(v) ? v : JSON.stringify(v));

export function frontmatterText(fm: [string, string][]): string {
	return `---\n${fm.map(([k, v]) => `${k}: ${q(v)}`).join("\n")}\n---\n`;
}

/** Set (or add) a frontmatter field, leaving every other line alone. */
export function setFmField(text: string, key: string, value: string): string {
	const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
	const line = `${key}: ${q(value)}`;
	if (!m) return `---\n${line}\n---\n${text}`;
	const re = new RegExp(`^${key}:.*$`, "m");
	const block = re.test(m[1]) ? m[1].replace(re, line) : `${m[1]}\n${line}`;
	return `---\n${block}\n---${text.slice(m[0].length)}`;
}

const H2 = /^## +(.+?)\s*$/;

interface SectionSpan {
	name: string;
	/** Line index of the `## ` heading. */
	head: number;
	/** First and one-past-last line of the content. */
	from: number;
	to: number;
}

export function sectionSpans(lines: string[]): SectionSpan[] {
	const heads: { name: string; i: number }[] = [];
	let fence = false;
	lines.forEach((l, i) => {
		if (/^```/.test(l)) fence = !fence;
		const m = !fence && H2.exec(l);
		if (m) heads.push({ name: m[1], i });
	});
	return heads.map((h, k) => ({ name: h.name, head: h.i, from: h.i + 1, to: k + 1 < heads.length ? heads[k + 1].i : lines.length }));
}

// ---------------------------------------------------------------------------------------------
// The source note
// ---------------------------------------------------------------------------------------------

export interface Chip {
	id: string;
	label: string;
}

export interface SumItem {
	id: string;
	/** Inline markdown without the chips and the block id. */
	md: string;
	refs: Chip[];
	line: number;
	depth: number;
	bullet: boolean;
	/** A picture (`![캡션](https://…)`): the item is the image, `md` is the markdown line. */
	image?: { alt: string; url: string };
}

export interface SumSection {
	id: string;
	title: string;
	range: string;
	line: number;
	items: SumItem[];
}

export interface RawBlock {
	id: string;
	label: string;
	md: string;
	line: number;
}

export interface Thread {
	q: string;
	a: string;
}

export interface Highlight {
	id: string;
	/** Anchor of the line the highlight sits in (`i11`, `t-964`). */
	anchor: string;
	text: string;
	date: string;
	thread: Thread[];
	line: number;
}

export interface SourceNote {
	fm: Record<string, string>;
	title: string;
	tldr: string;
	/** Items that come before the first `###` (a note with no sections). */
	loose: SumItem[];
	sections: SumSection[];
	raw: RawBlock[];
	highlights: Highlight[];
}

const CHIP = /\[\[#\^([A-Za-z0-9-]+)\|([^\]]*)\]\]/g;
const TAIL = /((?:\s*\[\[#\^[A-Za-z0-9-]+\|[^\]]*\]\])*)(\s+\^[A-Za-z0-9-]+)?\s*$/;

/** Split a line into what is shown, the chips after it and the block id. */
export function splitTail(s: string): { body: string; chips: string; id: string } {
	const m = TAIL.exec(s);
	if (!m || m.index === undefined) return { body: s.trim(), chips: "", id: "" };
	return { body: s.slice(0, m.index).replace(/\s+$/, ""), chips: m[1] ?? "", id: (m[2] ?? "").trim().replace(/^\^/, "") };
}

function chipsOf(chips: string): Chip[] {
	const out: Chip[] = [];
	for (const m of chips.matchAll(CHIP)) out.push({ id: m[1], label: m[2] || anchorLabel(m[1]) });
	return out;
}

const BULLET = /^(\s*)- (.*)$/;

const IMG = /^!\[([^\]]*)\]\((\S+?)(?:\s+"[^"]*")?\)$/;

function parseItem(line: string, n: number): SumItem | null {
	if (!line.trim() || /^#{1,6} /.test(line) || /^>/.test(line)) return null;
	const b = BULLET.exec(line);
	const content = b ? b[2] : line.trim();
	const { body, chips, id } = splitTail(content);
	if (!body) return null;
	const im = IMG.exec(body);
	return { id, md: body, refs: chipsOf(chips), line: n, depth: b ? Math.min(3, Math.floor(b[1].replace(/\t/g, "  ").length / 2)) : 0, bullet: !!b, ...(im ? { image: { alt: im[1], url: im[2] } } : {}) };
}

function parseRaw(line: string, n: number): RawBlock | null {
	if (!line.trim()) return null;
	const { body, id } = splitTail(line);
	const m = /^`([^`]+)`\s+(.*)$/.exec(body);
	const text = m ? m[2] : body;
	if (!text || !id) return null;
	return { id, label: m ? m[1] : anchorLabel(id), md: text, line: n };
}

const ENTRY = /^- \[\[#\^([A-Za-z0-9-]+)\|(.*)\]\]\s*·\s*(\d{4}-\d{2}-\d{2})\s+\^(h\d+)\s*$/;
const QA_LINE = /^\s+- \*\*([QA])\.\*\*\s?(.*)$/;

export const fromBr = (s: string) => s.replace(/<br\s*\/?>/g, "\n");
export const toBr = (s: string) => s.replace(/\r?\n/g, "<br>");

function parseEntries(lines: string[], from: number, to: number): Highlight[] {
	const out: Highlight[] = [];
	let cur: Highlight | null = null;
	let pendingQ: string | null = null;
	for (let i = from; i < to; i++) {
		const e = ENTRY.exec(lines[i]);
		if (e) {
			cur = { id: e[4], anchor: e[1], text: e[2], date: e[3], thread: [], line: i };
			out.push(cur);
			pendingQ = null;
			continue;
		}
		const qa = cur && QA_LINE.exec(lines[i]);
		if (cur && qa) {
			if (qa[1] === "Q") {
				if (pendingQ !== null) cur.thread.push({ q: pendingQ, a: "" });
				pendingQ = fromBr(qa[2]);
			} else {
				cur.thread.push({ q: pendingQ ?? "", a: fromBr(qa[2]) });
				pendingQ = null;
			}
		}
	}
	// A question with no answer yet (the highlight was made with 「질문 쓰기」 and 루미 has not answered).
	if (cur && pendingQ !== null) cur.thread.push({ q: pendingQ, a: "" });
	return out;
}

export function parseSource(text: string): SourceNote {
	const { fm, body } = splitFrontmatter(text);
	const lines = body.split(/\r?\n/);
	const note: SourceNote = { fm, title: fm.title ?? "", tldr: "", loose: [], sections: [], raw: [], highlights: [] };
	const h1 = lines.findIndex((l) => /^# +\S/.test(l));
	if (h1 >= 0) note.title = lines[h1].replace(/^# +/, "").trim();
	for (const sp of sectionSpans(lines)) {
		if (sp.name === "정리본") {
			let cur: SumSection | null = null;
			const tl: string[] = [];
			for (let i = sp.from; i < sp.to; i++) {
				const l = lines[i];
				const h3 = /^### +(.*?)\s*$/.exec(l);
				if (h3) {
					const { body: head, id } = splitTail(h3[1]);
					const cut = head.lastIndexOf(" · ");
					cur = { id: id || `g${note.sections.length + 1}`, title: (cut >= 0 ? head.slice(0, cut) : head).replace(/^\d+\.\s+/, ""), range: cut >= 0 ? head.slice(cut + 3) : "", line: i, items: [] };
					note.sections.push(cur);
					continue;
				}
				if (/^>/.test(l)) {
					tl.push(l.replace(/^>\s?/, ""));
					continue;
				}
				const it = parseItem(l, i);
				if (!it) continue;
				(cur ? cur.items : note.loose).push(it);
			}
			note.tldr = tl.join("\n").trim();
		} else if (sp.name === "원문") {
			for (let i = sp.from; i < sp.to; i++) {
				const r = parseRaw(lines[i], i);
				if (r) note.raw.push(r);
			}
		} else if (sp.name === "내 주석") {
			note.highlights = parseEntries(lines, sp.from, sp.to);
		}
	}
	return note;
}

export const allItems = (n: SourceNote): SumItem[] => [...n.loose, ...n.sections.flatMap((s) => s.items)];

export function sectionOfItem(n: SourceNote, itemId: string): SumSection | null {
	return n.sections.find((s) => s.items.some((i) => i.id === itemId)) ?? null;
}

export function labelFor(n: SourceNote, id: string): string {
	return n.raw.find((r) => r.id === id)?.label ?? anchorLabel(id);
}

/** Where an anchor is, in words: 「3. 비용」 for a summary line, 「16:04」 for a raw line. */
export function placeLabel(n: SourceNote, anchor: string): string {
	const si = n.sections.findIndex((s) => s.id === anchor || s.items.some((i) => i.id === anchor));
	if (si >= 0) return `${si + 1}. ${n.sections[si].title}`;
	return labelFor(n, anchor);
}

/** The raw block a summary item rests on (first chip), if any. */
export const firstRef = (it: SumItem): string | null => it.refs[0]?.id ?? null;

// ---------------------------------------------------------------------------------------------
// Writing: lines, highlights, threads
// ---------------------------------------------------------------------------------------------

function findLine(lines: string[], id: string, names = ["정리본", "원문"]): number {
	const re = new RegExp(`\\s\\^${id.replace(/[-]/g, "\\-")}\\s*$`);
	for (const sp of sectionSpans(lines)) {
		if (!names.includes(sp.name)) continue;
		for (let i = sp.from; i < sp.to; i++) if (re.test(lines[i]) && !ENTRY.test(lines[i])) return i;
	}
	return -1;
}

/** The inline markdown of the line carrying `^id`. */
export function lineBody(text: string, id: string): string | null {
	const lines = text.split("\n");
	const i = findLine(lines, id);
	return i < 0 ? null : decompose(lines[i]).body;
}

/** prefix (list marker or `` `label` ``) + shown text + chips and id. */
function decompose(line: string): { prefix: string; body: string; tail: string } {
	const full = line.replace(/\s+$/, "");
	const end = TAIL.exec(full)?.index ?? full.length;
	const tail = full.slice(end);
	const main = full.slice(0, end);
	const prefix = /^(\s*- )/.exec(main)?.[1] ?? /^(`[^`]+`\s+)/.exec(main)?.[1] ?? "";
	return { prefix, body: main.slice(prefix.length), tail };
}

function replaceBody(text: string, id: string, fn: (body: string) => string | null): { text: string; changed: boolean } {
	const lines = text.split("\n");
	const i = findLine(lines, id);
	if (i < 0) return { text, changed: false };
	const d = decompose(lines[i]);
	const next = fn(d.body);
	if (next === null || next === d.body) return { text, changed: false };
	lines[i] = d.prefix + next + d.tail;
	return { text: lines.join("\n"), changed: true };
}

export function nextHighlightId(text: string): string {
	let max = 0;
	for (const m of text.matchAll(/\^h(\d+)\s*$/gm)) max = Math.max(max, Number(m[1]));
	for (const m of text.matchAll(/%%h(\d+)%%/g)) max = Math.max(max, Number(m[1]));
	return `h${max + 1}`;
}

export const cleanAlias = (s: string) => s.replace(/[\[\]|]/g, " ").replace(/\s+/g, " ").trim().slice(0, 160);

function ensureAnnotations(text: string): string {
	return sectionSpans(text.split("\n")).some((s) => s.name === "내 주석") ? text : `${text.replace(/\s+$/, "")}\n\n## 내 주석\n`;
}

export function appendToSection(text: string, name: string, add: string[]): string {
	const lines = text.split("\n");
	const sp = sectionSpans(lines).find((s) => s.name === name);
	if (!sp) return `${text.replace(/\s+$/, "")}\n\n## ${name}\n${add.join("\n")}\n`;
	let end = sp.to;
	while (end > sp.from && lines[end - 1].trim() === "") end--;
	lines.splice(end, 0, ...add);
	return lines.join("\n");
}

export interface NewHighlight {
	anchor: string;
	start: number;
	end: number;
	date: string;
}

/** Mark the selection and add its entry in 「내 주석」. Returns the new text and the highlight id, or null (crosses another highlight / line not found). */
export function addHighlight(text: string, h: NewHighlight): { text: string; id: string } | null {
	const id = nextHighlightId(text);
	let selected = "";
	const r = replaceBody(text, h.anchor, (body) => {
		const segs = parseInline(body);
		const shown = plainOf(segs);
		selected = shown.slice(Math.max(0, h.start), Math.min(shown.length, h.end)).trim();
		return applyHighlight(body, h.start, h.end, id);
	});
	if (!r.changed || !selected) return null;
	const withSection = ensureAnnotations(r.text);
	return { text: appendToSection(withSection, "내 주석", [`- [[#^${h.anchor}|${cleanAlias(selected)}]] · ${h.date} ^${id}`]), id };
}

/** Add a question (and its answer, when there is one) to a highlight's thread. */
export function addThread(text: string, hid: string, qText: string, aText: string): string | null {
	const lines = text.split("\n");
	const sp = sectionSpans(lines).find((s) => s.name === "내 주석");
	if (!sp) return null;
	let at = -1;
	for (let i = sp.from; i < sp.to; i++) if (ENTRY.exec(lines[i])?.[4] === hid) at = i;
	if (at < 0) return null;
	let end = at + 1;
	while (end < sp.to && (/^\s+- /.test(lines[end]) || lines[end].trim() === "")) end++;
	while (end > at + 1 && lines[end - 1].trim() === "") end--;
	const add = [`  - **Q.** ${toBr(qText.trim())}`];
	if (aText.trim()) add.push(`  - **A.** ${toBr(aText.trim())}`);
	lines.splice(end, 0, ...add);
	return lines.join("\n");
}

/** Fill in the answer of the last unanswered question of a highlight. */
export function answerLast(text: string, hid: string, aText: string): string | null {
	const lines = text.split("\n");
	const sp = sectionSpans(lines).find((s) => s.name === "내 주석");
	if (!sp) return null;
	let at = -1;
	for (let i = sp.from; i < sp.to; i++) if (ENTRY.exec(lines[i])?.[4] === hid) at = i;
	if (at < 0) return null;
	let end = at + 1;
	while (end < sp.to && (/^\s+- /.test(lines[end]) || lines[end].trim() === "")) end++;
	while (end > at + 1 && lines[end - 1].trim() === "") end--;
	const last = lines[end - 1];
	if (!/^\s+- \*\*Q\.\*\*/.test(last)) return null;
	lines.splice(end, 0, `  - **A.** ${toBr(aText.trim())}`);
	return lines.join("\n");
}

/** Remove a highlight's mark in the body and its entry (with its thread). */
export function removeHighlight(text: string, hid: string): string {
	const lines = text.split("\n");
	const spans = sectionSpans(lines);
	const out: string[] = [];
	const ann = spans.find((s) => s.name === "내 주석");
	let skip = false;
	lines.forEach((l, i) => {
		const inAnn = ann && i > ann.head && i < ann.to;
		if (inAnn) {
			const e = ENTRY.exec(l);
			if (e) skip = e[4] === hid;
			else if (!/^\s+- /.test(l) && l.trim() !== "") skip = false;
			if (skip) return;
			out.push(l);
			return;
		}
		out.push(l.includes(`%%${hid}%%`) ? removeHighlightMark(l, hid) : l);
	});
	return out.join("\n");
}

/**
 * Highlights in the order they sit in the note (정리본 first, then 원문), numbered 1, 2, 3 … A highlight whose mark is
 * gone from the body (the line was rewritten) is put last with `lost: true`.
 */
export function orderedHighlights(text: string, note: SourceNote): (Highlight & { n: number; lost: boolean })[] {
	const lines = text.split("\n");
	const pos = new Map<string, number>();
	lines.forEach((l, i) => {
		for (const m of l.matchAll(/%%(h\d+)%%/g)) if (!pos.has(m[1]) && !ENTRY.test(l)) pos.set(m[1], i * 10000 + (m.index ?? 0));
	});
	return note.highlights
		.map((h) => ({ ...h, lost: !pos.has(h.id), at: pos.get(h.id) ?? Number.MAX_SAFE_INTEGER }))
		.sort((a, b) => a.at - b.at || a.line - b.line)
		.map(({ at, ...h }, i) => {
			void at;
			return { ...h, n: i + 1 };
		});
}

// ---------------------------------------------------------------------------------------------
// Pictures in the 정리본
// ---------------------------------------------------------------------------------------------

export function nextItemId(text: string): string {
	let max = 0;
	for (const m of text.matchAll(/\^i(\d+)\s*$/gm)) max = Math.max(max, Number(m[1]));
	return `i${max + 1}`;
}

export const cleanAlt = (s: string) => s.replace(/[\[\]()\r\n]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 200);

export function imageLine(id: string, url: string, alt: string, refs: string[] = []): string {
	return `![${cleanAlt(alt)}](${url})${refs.map((r) => ` [[#^${r}|${anchorLabel(r)}]]`).join("")} ^${id}`;
}

/**
 * Put a picture after an item (or, for a section id `g3`, at the top of that section). The picture is its
 * own paragraph; a list it lands in is split around it. Returns null when the anchor is not in the 정리본.
 */
export function insertImageAfter(text: string, after: string, img: { url: string; alt: string; refs?: string[] }): { text: string; id: string } | null {
	const lines = text.split("\n");
	const sp = sectionSpans(lines).find((s) => s.name === "정리본");
	if (!sp) return null;
	const at = findLine(lines, after, ["정리본"]);
	if (at < 0) return null;
	const id = nextItemId(text);
	let idx = at + 1;
	if (!/^###\s/.test(lines[at])) while (idx < sp.to && /^\s+- /.test(lines[idx])) idx++;
	const add: string[] = [];
	if (lines[idx - 1].trim() !== "") add.push("");
	add.push(imageLine(id, img.url, img.alt, img.refs ?? []));
	if (idx < lines.length && lines[idx].trim() !== "") add.push("");
	lines.splice(idx, 0, ...add);
	return { text: lines.join("\n"), id };
}

/** Remove a picture item and the blank line after it. */
export function removeImageItem(text: string, id: string): string | null {
	const lines = text.split("\n");
	const at = findLine(lines, id, ["정리본"]);
	if (at < 0 || !IMG.test(splitTail(lines[at].replace(/^\s*- /, "")).body)) return null;
	lines.splice(at, lines[at + 1]?.trim() === "" ? 2 : 1);
	return lines.join("\n");
}

export function setImageAlt(text: string, id: string, alt: string): string | null {
	const lines = text.split("\n");
	const at = findLine(lines, id, ["정리본"]);
	if (at < 0) return null;
	const m = /!\[[^\]]*\]/.exec(lines[at]);
	if (!m) return null;
	lines[at] = lines[at].replace(m[0], `![${cleanAlt(alt)}]`);
	return lines.join("\n");
}

/** Replace the content of a `## 이름` section (created at the end when missing). */
export function replaceSection(text: string, name: string, content: string): string {
	const lines = text.split("\n");
	const sp = sectionSpans(lines).find((s) => s.name === name);
	const block = content.replace(/\s+$/, "").split("\n");
	if (!sp) return `${text.replace(/\s+$/, "")}\n\n## ${name}\n${block.join("\n")}\n`;
	const keepBlank = sp.to < lines.length ? [""] : [];
	lines.splice(sp.from, sp.to - sp.from, ...block, ...keepBlank);
	return lines.join("\n");
}

// ---------------------------------------------------------------------------------------------
// New notes
// ---------------------------------------------------------------------------------------------

export interface RawInput {
	id: string;
	label?: string;
	text: string;
}

export interface NewSource {
	id: string;
	title: string;
	kind: SourceKind;
	origin: string;
	captured: string;
	status?: string;
	raw: RawInput[];
}

export function rawLines(raw: RawInput[]): string[] {
	const seen = new Set<string>();
	const out: string[] = [];
	for (const r of raw) {
		const text = cleanRawText(r.text);
		if (!text) continue;
		let id = r.id;
		for (let n = 2; seen.has(id); n++) id = `${r.id}-${n}`;
		seen.add(id);
		const label = (r.label || anchorLabel(id)).replace(/`/g, "'");
		out.push(`\`${label}\` ${text} ^${id}`);
	}
	return out;
}

export function buildSourceNote(s: NewSource): string {
	const fm = frontmatterText([
		["type", "study-source"],
		["id", s.id],
		["kind", s.kind],
		["origin", s.origin],
		["captured", s.captured],
		["status", s.status ?? STATUS_PENDING],
	]);
	return `${fm}\n# ${s.title.replace(/\n/g, " ")}\n\n## 정리본\n\n## 원문\n\n${rawLines(s.raw).join("\n\n")}\n\n## 내 주석\n`;
}

/** `S-0001` style ids: the next free number among the notebook's sources. */
export function nextSourceId(existing: string[]): string {
	let max = 0;
	for (const id of existing) {
		const m = /^S-(\d+)$/.exec(id);
		if (m) max = Math.max(max, Number(m[1]));
	}
	return `S-${String(max + 1).padStart(4, "0")}`;
}

/** A file or folder name that Obsidian and the file system accept. */
export function safeName(s: string, max = 80): string {
	const t = s.replace(/[\\/:*?"<>|#^[\]]/g, " ").replace(/\s+/g, " ").trim().replace(/^\.+/, "");
	return (t.length > max ? t.slice(0, max).trim() : t) || "제목 없음";
}

export function notebookHubText(title: string, emoji: string, created: string): string {
	return `${frontmatterText([
		["type", "study-notebook"],
		["title", title],
		["emoji", emoji],
		["created", created],
		["engine_style", "기본"],
	])}\n# ${title}\n\n이 폴더는 MyLogs Study 노트북이에요. 소스는 \`${SOURCES_DIR}/\`, 지식 체계는 \`${MAP_FILE}\`.\n`;
}

export function newMapText(title: string, created: string): string {
	return `${frontmatterText([
		["type", "study-map"],
		["version", "1"],
		["updated", created],
	])}\n# ${title}\n\n## 연결\n`;
}

// ---------------------------------------------------------------------------------------------
// 지식 체계도
// ---------------------------------------------------------------------------------------------

export interface MapNode {
	title: string;
	/** Source note name (or path), when the node points at a note. */
	src?: string;
	/** Block id inside that note. */
	anchor?: string;
	children: MapNode[];
}

export interface KnowledgeMap {
	title: string;
	version: string;
	nodes: MapNode[];
	/** Pairs of node titles. */
	links: [string, string][];
}

const WIKI = /\[\[([^\]|#]*)(?:#\^?([^\]|]*))?(?:\|([^\]]*))?\]\]/;

export function parseMapNode(content: string): Omit<MapNode, "children"> {
	const m = WIKI.exec(content);
	if (!m) return { title: content.trim() };
	const rest = content.replace(WIKI, "").trim();
	const title = (m[3] ?? "").trim() || rest || (m[1] || m[2] || "").trim();
	const node: Omit<MapNode, "children"> = { title };
	if (m[1].trim()) node.src = m[1].trim();
	if (m[2]?.trim()) node.anchor = m[2].trim();
	return node;
}

export function parseMap(text: string): KnowledgeMap {
	const { fm, body } = splitFrontmatter(text);
	const lines = body.split(/\r?\n/);
	const map: KnowledgeMap = { title: "", version: fm.version ?? "1", nodes: [], links: [] };
	const h1 = lines.find((l) => /^# +\S/.test(l));
	if (h1) map.title = h1.replace(/^# +/, "").trim();
	const spans = sectionSpans(lines);
	const linkSpan = spans.find((s) => s.name === "연결");
	const end = spans.length ? spans[0].head : lines.length;
	const stack: { depth: number; node: MapNode }[] = [];
	let unit = 0;
	for (let i = 0; i < end; i++) {
		const b = BULLET.exec(lines[i]);
		if (!b) continue;
		const width = b[1].replace(/\t/g, "  ").length;
		if (width > 0 && (!unit || width < unit)) unit = width;
	}
	for (let i = 0; i < end; i++) {
		const b = BULLET.exec(lines[i]);
		if (!b) continue;
		const width = b[1].replace(/\t/g, "  ").length;
		const depth = unit ? Math.floor(width / unit) : 0;
		const node: MapNode = { ...parseMapNode(b[2]), children: [] };
		while (stack.length && stack[stack.length - 1].depth >= depth) stack.pop();
		(stack.length ? stack[stack.length - 1].node.children : map.nodes).push(node);
		stack.push({ depth, node });
	}
	if (linkSpan) {
		for (let i = linkSpan.from; i < linkSpan.to; i++) {
			const b = BULLET.exec(lines[i]);
			if (!b) continue;
			const parts = b[2].split(/\s+↔\s+/);
			if (parts.length === 2) map.links.push([parts[0].trim(), parts[1].trim()]);
		}
	}
	return map;
}

function nodeLine(n: MapNode): string {
	if (!n.src && !n.anchor) return n.title;
	return `[[${n.src ?? ""}${n.anchor ? `#^${n.anchor}` : ""}|${n.title.replace(/[\]|]/g, " ")}]]`;
}

export function serializeMap(map: KnowledgeMap, updated: string): string {
	const out: string[] = [];
	const walk = (ns: MapNode[], d: number) => {
		for (const n of ns) {
			out.push(`${"  ".repeat(d)}- ${nodeLine(n)}`);
			walk(n.children, d + 1);
		}
	};
	walk(map.nodes, 0);
	const links = map.links.map(([a, b]) => `- ${a} ↔ ${b}`);
	return `${frontmatterText([
		["type", "study-map"],
		["version", String(map.version)],
		["updated", updated],
	])}\n# ${map.title}\n\n${out.join("\n")}\n\n## 연결\n${links.join("\n")}${links.length ? "\n" : ""}`;
}

export function flatNodes(nodes: MapNode[], path: MapNode[] = []): { node: MapNode; path: MapNode[] }[] {
	return nodes.flatMap((n) => [{ node: n, path }, ...flatNodes(n.children, [...path, n])]);
}

/** Anchors of the summary in reading order: each section id, then its items. */
export function anchorOrder(n: SourceNote): string[] {
	return [...n.loose.map((i) => i.id), ...n.sections.flatMap((s) => [s.id, ...s.items.map((i) => i.id)])];
}

/**
 * Where is the reader in the map? The node for the item, else for its section, else the nearest node
 * of the note that comes before the reader's place (`order`), else the first node of the note.
 */
export function activeNode(nodes: MapNode[], src: string, anchors: string[], order: string[] = []): { node: MapNode; path: MapNode[] } | null {
	const all = flatNodes(nodes).filter((x) => sameSrc(x.node.src, src));
	for (const a of anchors) {
		const hit = all.find((x) => x.node.anchor === a);
		if (hit) return hit;
	}
	const at = anchors.map((a) => order.indexOf(a)).find((i) => i >= 0);
	if (at !== undefined) {
		let best: { node: MapNode; path: MapNode[] } | null = null;
		let bestAt = -1;
		for (const x of all) {
			const i = x.node.anchor ? order.indexOf(x.node.anchor) : -1;
			if (i >= 0 && i <= at && i > bestAt) {
				best = x;
				bestAt = i;
			}
		}
		if (best) return best;
	}
	return all.find((x) => !x.node.anchor) ?? all[0] ?? null;
}

export function sameSrc(a: string | undefined, b: string): boolean {
	if (!a) return false;
	const base = (s: string) => s.replace(/\.md$/, "").split("/").pop() ?? s;
	return a === b || base(a) === base(b);
}

// ---------------------------------------------------------------------------------------------
// Source tree (left panel)
// ---------------------------------------------------------------------------------------------

export interface TreeSource {
	type: "source";
	path: string;
	name: string;
	id: string;
	kind: SourceKind;
	status: string;
}

export interface TreeFolder {
	type: "folder";
	path: string;
	name: string;
	children: TreeNode[];
}
export type TreeNode = TreeFolder | TreeSource;

const natural = (a: string, b: string) => a.localeCompare(b, "ko", { numeric: true });

/** Folders (even empty ones) and source notes below `base` (`…/01 자료`). */
export function buildTree(base: string, folders: string[], sources: { path: string; name: string; fm: Record<string, unknown> }[]): TreeFolder {
	const root: TreeFolder = { type: "folder", path: base, name: "", children: [] };
	const folderAt = (rel: string): TreeFolder => {
		let cur = root;
		let acc = base;
		for (const part of rel.split("/").filter(Boolean)) {
			acc += `/${part}`;
			let next = cur.children.find((c): c is TreeFolder => c.type === "folder" && c.name === part);
			if (!next) {
				next = { type: "folder", path: acc, name: part, children: [] };
				cur.children.push(next);
			}
			cur = next;
		}
		return cur;
	};
	for (const f of folders) if (f.startsWith(`${base}/`)) folderAt(f.slice(base.length + 1));
	for (const s of sources) {
		if (!s.path.startsWith(`${base}/`)) continue;
		const rel = s.path.slice(base.length + 1);
		const dir = rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/")) : "";
		folderAt(dir).children.push({ type: "source", path: s.path, name: s.name, id: String(s.fm.id ?? ""), kind: asKind(s.fm.kind), status: String(s.fm.status ?? STATUS_PENDING) });
	}
	const sort = (f: TreeFolder) => {
		f.children.sort((a, b) => (a.type === b.type ? natural(a.name, b.name) : a.type === "folder" ? -1 : 1));
		for (const c of f.children) if (c.type === "folder") sort(c);
	};
	sort(root);
	return root;
}

export function sourcesIn(f: TreeFolder): TreeSource[] {
	return f.children.flatMap((c) => (c.type === "folder" ? sourcesIn(c) : [c]));
}

export const isDone = (s: { status: string }) => s.status === STATUS_DONE;

/** The notebook folder a path belongs to (`13 Study/{노트북}`), or null. */
export function notebookOf(root: string, path: string): string | null {
	if (!path.startsWith(`${root}/`)) return null;
	const name = path.slice(root.length + 1).split("/")[0];
	return name ? `${root}/${name}` : null;
}

// ---------------------------------------------------------------------------------------------
// Reading the 원문 (for 루미: the 정리본 points at anchors, the answer must come from what they say)
// ---------------------------------------------------------------------------------------------

export const rawLine = (b: RawBlock) => `^${b.id} [${b.label}] ${b.md}`;

/** The raw blocks around each anchor (`around` before and after), in note order, without repeats. */
export function rawAround(raw: RawBlock[], anchors: string[], around = 4): { text: string; missing: string[] } {
	const keep = new Set<number>();
	const missing: string[] = [];
	for (const a of anchors) {
		const i = raw.findIndex((b) => b.id === a.replace(/^\^/, ""));
		if (i < 0) missing.push(a);
		else for (let k = Math.max(0, i - around); k <= Math.min(raw.length - 1, i + around); k++) keep.add(k);
	}
	return { text: groupLines(raw, [...keep].sort((x, y) => x - y)), missing };
}

function groupLines(raw: RawBlock[], idx: number[]): string {
	const out: string[] = [];
	let prev = -2;
	for (const i of idx) {
		if (i !== prev + 1 && out.length) out.push("…");
		out.push(rawLine(raw[i]));
		prev = i;
	}
	return out.join("\n");
}

/** Blocks that contain the words of `query` (best first, at most `max`), each with one block of context. */
export function rawSearch(raw: RawBlock[], query: string, max = 8): string {
	const terms = query.toLowerCase().split(/[\s,]+/).filter((t) => t.length > 1);
	if (!terms.length) return "";
	const scored = raw
		.map((b, i) => ({ i, n: terms.filter((t) => `${b.label} ${b.md}`.toLowerCase().includes(t)).length }))
		.filter((x) => x.n > 0)
		.sort((a, b) => b.n - a.n || a.i - b.i)
		.slice(0, max);
	const keep = new Set<number>();
	for (const s of scored) for (let k = Math.max(0, s.i - 1); k <= Math.min(raw.length - 1, s.i + 1); k++) keep.add(k);
	return groupLines(raw, [...keep].sort((x, y) => x - y));
}
