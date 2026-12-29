/**
 * 책 쓰기 — reading a manuscript chapter (pure, unit-tested).
 *
 * The editor document IS the file text; nothing here rewrites a chapter. A chapter is split into
 * line blocks only to decide what the paper shows:
 *
 *   책에 안 들어가는 것   frontmatter, 접힌 콜아웃 `> [!info]- 쓰기 메모`, `<!-- -->` · `%% %%`
 *                       퇴고 메모 `%%퇴고: 글 %%` (고칠 문단 바로 아래 한 줄)
 *   책에 들어가는 것      # 꼭지 제목, ## 소제목, 한 줄 = 한 문단, 목록, 인용, 표, 그림
 *
 *   ![설명|60%](s3://버킷/키)   S3 사진 (폭 = 글 폭의 %)
 *   ![[그림.png|설명|300]]      볼트 사진 (폭 = Obsidian px)
 *   [그림: 무엇]                아직 비어 있는 그림 자리
 */

import { parseFrontmatterText, valueToString } from "../pinboard/model.ts";
import type { MNode } from "../mindmap/model.ts";

// ───────────────────────── 원고 폴더 ─────────────────────────

const CHAPTER_RE = /^\d{1,3}(?:[ _]|\. ?|-(?!\d))/;
const MIN_CHAPTERS = 3;

export interface Manuscript {
	/** Vault path of the folder. */
	path: string;
	name: string;
	/** Chapter files in book order. */
	chapters: string[];
	/** Latest change of a chapter, ms. */
	mtime: number;
}

const baseOf = (p: string) => p.slice(p.lastIndexOf("/") + 1).replace(/\.md$/i, "");

/** Folders of numbered `.md` files under a project (`99 작업실` holds logs and old versions: skipped), latest first. */
export function findManuscripts(files: { path: string; mtime: number }[], projectFolder: string): Manuscript[] {
	const root = projectFolder.replace(/\/+$/, "") + "/";
	const by = new Map<string, Manuscript>();
	for (const f of files) {
		if (!f.path.startsWith(root) || !/\.md$/i.test(f.path)) continue;
		const rel = f.path.slice(root.length);
		const cut = rel.lastIndexOf("/");
		if (cut < 0 || rel.startsWith("99 ") || rel.split("/").some((s) => s.startsWith("."))) continue;
		if (!CHAPTER_RE.test(baseOf(rel))) continue;
		const path = root + rel.slice(0, cut);
		const m = by.get(path) ?? { path, name: path.slice(path.lastIndexOf("/") + 1), chapters: [], mtime: 0 };
		m.chapters.push(f.path);
		m.mtime = Math.max(m.mtime, f.mtime);
		by.set(path, m);
	}
	const num = (a: string, b: string) => a.localeCompare(b, "ko", { numeric: true });
	return [...by.values()]
		.filter((m) => m.chapters.length >= MIN_CHAPTERS)
		.map((m) => ({ ...m, chapters: m.chapters.sort((a, b) => num(baseOf(a), baseOf(b))) }))
		.sort((a, b) => b.mtime - a.mtime || num(b.name, a.name));
}

// ───────────────────────── 줄바꿈 ─────────────────────────

/** Line separator that makes split → join give the same bytes back (mixed endings: only `\n` splits, `\r` stays text). */
export function lineSepOf(text: string): "\n" | "\r\n" {
	const all = text.match(/\r\n|\r|\n/g) ?? [];
	return all.length > 0 && all.every((x) => x === "\r\n") ? "\r\n" : "\n";
}

// ───────────────────────── 블록 ─────────────────────────

export type BlockKind = "fm" | "memo" | "comment" | "blank" | "heading" | "hr" | "figure" | "slot" | "table" | "code" | "box" | "quote" | "list" | "para";

export interface Block {
	kind: BlockKind;
	/** Line numbers from 0, both inclusive. */
	from: number;
	to: number;
	/** heading: 1–6 · list: indent depth. */
	level?: number;
	/** Characters of the marker at the start of the line (`## `, `- `, `> `). */
	mark?: number;
	ordered?: boolean;
	fig?: Figure;
	/** slot: what the picture should show · memo / box: title. */
	label?: string;
	/** comment: a 퇴고 메모 line. */
	note?: boolean;
}

/** Not part of the book: never on the paper, never lost from the file. */
export const isHidden = (k: BlockKind) => k === "fm" || k === "memo" || k === "comment";

export interface Figure {
	form: "md" | "wiki";
	target: string;
	caption: string;
	/** Percent of the text width, 10–100. */
	width: number;
}

/** Obsidian's px for a full-width picture (`|300`). */
const FULL_PX = 420;
const IMG_EXT = /\.(png|jpe?g|gif|webp|svg|avif|bmp|heic)$/i;
const SLOT_RE = /^\s*`?\[그림\s*(?:[:：]\s*([^\]]*))?\]`?\s*$/;
const clampPct = (n: number) => Math.min(100, Math.max(10, Math.round(n)));

/** `설명|60%` · `설명|300` · `300` → caption and width. */
function altParts(alt: string): { caption: string; width: number } {
	const parts = alt.split("|");
	const last = (parts[parts.length - 1] ?? "").trim();
	const pct = /^(\d{1,3})%$/.exec(last);
	const px = /^(\d+)(?:x\d+)?$/.exec(last);
	if (!pct && !px) return { caption: alt.trim(), width: 100 };
	return { caption: parts.slice(0, -1).join("|").trim(), width: clampPct(pct ? Number(pct[1]) : (Number(px![1]) / FULL_PX) * 100) };
}

/** A line that is one picture and nothing else. */
export function parseFigure(line: string): Figure | null {
	const w = /^\s*!\[\[([^\]|]+)(?:\|([^\]]*))?\]\]\s*$/.exec(line);
	if (w) {
		const target = w[1].trim();
		return IMG_EXT.test(target.replace(/#.*$/, "")) ? { form: "wiki", target, ...altParts(w[2] ?? "") } : null;
	}
	const m = /^\s*!\[([^\]]*)\]\((<[^>]+>|[^)\s]+)(?:\s+"[^"]*")?\)\s*$/.exec(line);
	if (!m) return null;
	return { form: "md", target: m[2].replace(/^<|>$/g, ""), ...altParts(m[1]) };
}

/** Captions live inside `[...|...]`: characters that would end it become their full-width look-alikes. */
export const safeCaption = (s: string) => s.replace(/\s+/g, " ").replace(/\[/g, "［").replace(/\]/g, "］").replace(/\|/g, "｜").trim();

export function figureLine(f: Figure): string {
	const cap = safeCaption(f.caption);
	const pct = clampPct(f.width);
	// Obsidian reads px on its own pictures; `%` is this screen's own, for s3:// (Obsidian cannot show those anyway)
	const size = pct >= 100 ? "" : f.target.startsWith("s3://") ? `${pct}%` : String(Math.round((pct / 100) * FULL_PX));
	const alt = [cap, size].filter(Boolean).join("|");
	if (f.form === "wiki") return `![[${f.target}${alt ? `|${alt}` : ""}]]`;
	return `![${alt}](${/[\s()]/.test(f.target) ? `<${f.target}>` : f.target})`;
}

/** The words of an empty picture slot (`[그림: 무엇]`), or null. */
export function slotLabel(line: string): string | null {
	const m = SLOT_RE.exec(line);
	return m ? (m[1] ?? "").trim() : null;
}

const MEMO_TITLE = /메모|지움|지운다|피드백/;

export function parseBlocks(lines: readonly string[]): Block[] {
	const out: Block[] = [];
	const n = lines.length;
	let i = 0;
	if (/^\uFEFF?---\s*$/.test(lines[0] ?? "")) {
		for (let k = 1; k < n; k++)
			if (/^---\s*$/.test(lines[k])) {
				out.push({ kind: "fm", from: 0, to: k });
				i = k + 1;
				break;
			}
	}
	const until = (start: number, end: RegExp): number => {
		for (let k = start; k < n; k++) if (end.test(lines[k])) return k;
		return -1;
	};
	while (i < n) {
		const line = lines[i];
		const one = (b: Omit<Block, "from" | "to">) => {
			out.push({ ...b, from: i, to: i });
			i++;
		};
		if (!line.trim()) {
			one({ kind: "blank" });
			continue;
		}
		const fence = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
		if (fence) {
			const end = until(i + 1, new RegExp(`^\\s{0,3}${fence[1][0]}{${fence[1].length},}\\s*$`));
			if (end > 0) {
				out.push({ kind: "code", from: i, to: end });
				i = end + 1;
				continue;
			}
		}
		if (/^\s*<!--/.test(line)) {
			const end = line.indexOf("-->") >= 0 ? i : until(i + 1, /-->/);
			// words after `-->` are the writer's: keep the line on the paper
			if (end >= 0 && !lines[end].slice(lines[end].indexOf("-->") + 3).trim()) {
				out.push({ kind: "comment", from: i, to: end });
				i = end + 1;
				continue;
			}
		}
		if (/^\s*%%/.test(line)) {
			const end = /%%.*%%\s*$/.test(line) ? i : /%%.*%%/.test(line) ? -1 : until(i + 1, /%%/);
			if (end >= 0 && /%%\s*$/.test(lines[end])) {
				out.push({ kind: "comment", from: i, to: end, ...(end === i && parseNote(line) ? { note: true } : {}) });
				i = end + 1;
				continue;
			}
		}
		if (/^\s{0,3}>/.test(line)) {
			let k = i;
			while (k + 1 < n && /^\s{0,3}>/.test(lines[k + 1])) k++;
			const c = /^\s{0,3}>\s*\[!([^\]]+)\]([+-]?)\s*(.*)$/.exec(line);
			if (c) {
				const memo = c[2] === "-" || MEMO_TITLE.test(c[3]);
				out.push({ kind: memo ? "memo" : "box", from: i, to: k, label: c[3].trim() || c[1].trim() });
			} else for (let q = i; q <= k; q++) out.push({ kind: "quote", from: q, to: q, mark: /^\s{0,3}>\s?/.exec(lines[q])![0].length });
			i = k + 1;
			continue;
		}
		const h = /^(#{1,6})(?:\s+|$)/.exec(line);
		if (h) {
			one({ kind: "heading", level: h[1].length, mark: h[0].length });
			continue;
		}
		if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(line)) {
			one({ kind: "hr" });
			continue;
		}
		const fig = parseFigure(line);
		if (fig) {
			one({ kind: "figure", fig });
			continue;
		}
		const slot = slotLabel(line);
		if (slot !== null) {
			one({ kind: "slot", label: slot });
			continue;
		}
		if (line.includes("|") && i + 1 < n && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(lines[i + 1]) && lines[i + 1].includes("|")) {
			let k = i + 1;
			while (k + 1 < n && lines[k + 1].trim() && lines[k + 1].includes("|")) k++;
			out.push({ kind: "table", from: i, to: k });
			i = k + 1;
			continue;
		}
		const li = /^(\s*)(?:[-*+]|(\d+)[.)])\s+(?:\[.\]\s+)?/.exec(line);
		if (li) {
			one({ kind: "list", level: Math.min(4, Math.floor(li[1].replace(/\t/g, "    ").length / 2)), mark: li[0].length, ordered: !!li[2] });
			continue;
		}
		one({ kind: "para" });
	}
	return out;
}

// ───────────────────────── 종이에 보이는 줄 ─────────────────────────

export interface Layout {
	blocks: Block[];
	/** Line ranges kept off the paper: hidden blocks with the blank line after them. */
	hidden: { from: number; to: number; blocks: Block[] }[];
	/** Blank lines that only separate paragraphs (drawn as nothing); other blank lines are a real empty line. */
	seps: Set<number>;
}

/**
 * Enter writes an empty line between paragraphs, so in a run of blank lines every other one is a
 * separator: A ␤ (sep) ␤ (empty paragraph, shown) ␤ (sep) ␤ B.
 */
export function layoutOf(lines: readonly string[]): Layout {
	const blocks = parseBlocks(lines);
	const hidden: Layout["hidden"] = [];
	const seps = new Set<number>();
	const last = lines.length - 1;
	for (let b = 0; b < blocks.length; b++) {
		const cur = blocks[b];
		if (isHidden(cur.kind)) {
			const prev = hidden[hidden.length - 1];
			if (prev && prev.to === cur.from - 1) {
				prev.to = cur.to;
				prev.blocks.push(cur);
			} else hidden.push({ from: cur.from, to: cur.to, blocks: [cur] });
			const h = hidden[hidden.length - 1];
			// The blank line after a memo goes with it (words right under a callout would become part of it).
			// After a comment it stays when it is the last line, the only place left to write.
			if (blocks[b + 1]?.kind === "blank" && (h.to + 1 < last || cur.kind === "memo")) {
				h.to++;
				b++;
			}
			continue;
		}
		if (cur.kind !== "blank") continue;
		let e = b;
		while (blocks[e + 1]?.kind === "blank") e++;
		const first = cur.from;
		const count = blocks[e].to - first + 1;
		const before = hidden[hidden.length - 1]?.to === first - 1 || first === 0;
		const next = blocks[e + 1];
		const open = before && (!next || isHidden(next.kind) || count > 1);
		for (let k = 0; k < count; k++) if (k % 2 === (open ? 1 : 0)) seps.add(first + k);
		b = e;
	}
	return { blocks, hidden, seps };
}

// ───────────────────────── 꼭지 ─────────────────────────

export interface Chapter {
	path: string;
	title: string;
	/** frontmatter `part` (「PART 1 원리」), "" when the title already says it. */
	part: string;
	/** Characters that go into the book, spaces included (`target_chars` counts the same way). */
	chars: number;
	target: number;
	/** frontmatter `map` link target. */
	map: string;
	/** frontmatter `status` as written (「쓰기 전」 · 「초고」 …), "" when there is none. */
	status: string;
	memos: number;
	slots: number;
	/** 퇴고 메모 still open. */
	notes: number;
}

/** Words of a line as printed: no markers, links as their text. */
export function plainLine(s: string): string {
	return s
		.replace(/<!--.*?-->|%%.*?%%/g, "")
		.replace(/!\[\[[^\]]*\]\]|!\[[^\]]*\]\([^)]*\)/g, "")
		.replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2")
		.replace(/\[\[([^\]]+)\]\]/g, "$1")
		.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
		.replace(/\*\*|__|~~|==|`/g, "")
		.trim();
}

export function bookChars(lines: readonly string[], blocks: Block[]): number {
	let n = 0;
	for (const b of blocks) {
		if (isHidden(b.kind) || b.kind === "blank" || b.kind === "hr" || b.kind === "figure" || b.kind === "slot") continue;
		if (b.kind === "heading" && b.level === 1) continue;
		for (let i = b.from; i <= b.to; i++) n += [...plainLine(lines[i].slice(b.mark ?? 0))].length;
	}
	return n;
}

export const linkTarget = (v: string) => v.trim().replace(/^!?\[\[/, "").replace(/\]\]$/, "").split("|")[0].trim();

export function chapterOf(path: string, text: string): Chapter {
	const lines = text.split(/\r\n|\n/);
	const blocks = parseBlocks(lines);
	const { data } = parseFrontmatterText(text.replace(/^\uFEFF/, ""));
	const h = blocks.find((b) => b.kind === "heading" && b.level === 1);
	const title = (h && plainLine(lines[h.from].slice(h.mark))) || baseOf(path).replace(CHAPTER_RE, "").trim() || baseOf(path);
	const part = valueToString(data["part"]).trim();
	return {
		path,
		title,
		part: part && !title.startsWith(part) ? part : "",
		chars: bookChars(lines, blocks),
		target: Number(valueToString(data["target_chars"]).replace(/[^\d]/g, "")) || 0,
		map: linkTarget(valueToString(data["map"])),
		status: valueToString(data["status"]).trim(),
		memos: blocks.filter((b) => b.kind === "memo").length,
		slots: blocks.filter((b) => b.kind === "slot").length,
		notes: blocks.filter((b) => b.note && !parseNote(lines[b.from])!.done).length,
	};
}

// ───────────────────────── 퇴고 메모 ─────────────────────────

export interface Note {
	text: string;
	/** The selected words, or their beginning when `tail` is there; "" when nothing was selected. */
	quote: string;
	/** The end of a long selection. */
	tail?: string;
	/** Which occurrence of `quote` in the paragraph, when not the first. */
	nth?: number;
	done: boolean;
}

export interface PlacedNote extends Note {
	/** The note's own line, from 0. */
	line: number;
	/** First and last line of the paragraph it belongs to; null when nothing is above it. */
	at: { from: number; to: number } | null;
	/** A few words that tell where it is. */
	where: string;
}

/**
 * `%%퇴고: 글 %%` · `%%퇴고 완료: 글 %%`, and with a selection `%%퇴고 「고른 말」: 글 %%`,
 * `%%퇴고 「앞머리」…「끝말」: 글 %%` (long), `「말」#2` (its second appearance in the paragraph).
 */
const NOTE_RE = /^\s*%%[ \t]*퇴고([ \t]+완료)?(?:[ \t]*「([^」]*)」(?:…「([^」]*)」)?(?:#(\d{1,4}))?)?[ \t]*:[ \t]*((?:(?!%%).)*?)[ \t]*%%\s*$/;
/** A selection up to this long is kept whole. */
const QUOTE_FULL = 60;
/** Characters kept from each end of a longer one. */
const QUOTE_END = 20;
const WHERE_MAX = 24;
/** What a stored quote cannot hold: its closing bracket, a line break, a table bar, the comment's end. */
const UNSAFE = /[\r\n」|]|%%/;

export function parseNote(line: string): Note | null {
	const m = NOTE_RE.exec(line);
	if (!m) return null;
	return { done: !!m[1], quote: m[2] ?? "", text: m[5], ...(m[3] ? { tail: m[3] } : {}), ...(Number(m[4]) > 1 ? { nth: Number(m[4]) } : {}) };
}

/** One line whatever is typed: nothing that would end the comment or turn it into a table row. */
const oneLine = (s: string) => s.replace(/\s+/g, " ").replace(/%%/g, "％％").replace(/\|/g, "｜").trim();

/**
 * What is kept of a selection so it can be found again: all of it when short and plain, else how it
 * begins and how it ends (the parts before the first and after the last unsafe character).
 */
export function quoteSelection(selected: string): { quote: string; tail?: string } {
	const sel = selected.trim();
	const parts = sel.split(UNSAFE).map((p) => p.trim()).filter(Boolean);
	if (!parts.length) return { quote: "" };
	const first = [...parts[0]];
	if (parts.length === 1 && first.length <= QUOTE_FULL) return { quote: parts[0] };
	const quote = first.slice(0, QUOTE_END).join("").trim();
	// one long stretch: the two ends must not overlap
	const last = parts.length === 1 ? first.slice(QUOTE_END) : [...parts[parts.length - 1]];
	const after = sel.indexOf(quote) + quote.length;
	let n = Math.min(QUOTE_END, last.length);
	let tail = last.slice(-n).join("").trim();
	// long enough that its first appearance after the beginning is the end of the selection
	while (n < last.length && sel.indexOf(tail, after) < sel.lastIndexOf(tail)) tail = last.slice(-++n).join("").trim();
	return { quote, tail };
}

export function noteText(n: Note): string {
	const safe = (s: string) => s.split(UNSAFE)[0];
	const quote = safe(n.quote);
	const tail = safe(n.tail ?? "");
	const words = quote ? ` 「${quote}」${tail ? `…「${tail}」` : ""}${n.nth && n.nth > 1 ? `#${n.nth}` : ""}` : "";
	return `%%퇴고${n.done ? " 완료" : ""}${words}: ${oneLine(n.text)} %%`;
}

/** Where `word` appears in `text`, overlapping ones too. */
export function placesOf(text: string, word: string): number[] {
	const out: number[] = [];
	for (let i = word ? text.indexOf(word) : -1; i >= 0; i = text.indexOf(word, i + 1)) out.push(i);
	return out;
}

/** The selected words of a note inside its paragraph, null when they are not there (any more). */
export function findQuote(text: string, n: Pick<Note, "quote" | "tail" | "nth">): { from: number; to: number } | null {
	const places = placesOf(text, n.quote);
	const from = places[(n.nth ?? 1) - 1] ?? places[0];
	if (from === undefined) return null;
	if (!n.tail) return { from, to: from + n.quote.length };
	const end = text.indexOf(n.tail, from + n.quote.length);
	return end < 0 ? null : { from, to: end + n.tail.length };
}

export interface Spot {
	/** Line from 0. */
	line: number;
	ch: number;
}

/** What to paint for a note: the words it was made about, within its own paragraph. */
export function quoteRange(lines: readonly string[], n: PlacedNote): { from: Spot; to: Spot } | null {
	if (!n.at) return null;
	const own = lines.slice(n.at.from, n.at.to + 1);
	const r = findQuote(own.join("\n"), n);
	if (!r) return null;
	const spot = (offset: number): Spot => {
		let i = 0;
		while (i < own.length - 1 && offset > own[i].length) offset -= own[i++].length + 1;
		return { line: n.at!.from + i, ch: offset };
	};
	return { from: spot(r.from), to: spot(r.to) };
}

/** The chapter's 퇴고 메모 in order, each with the paragraph above it. */
export function revisionNotes(lines: readonly string[], blocks: Block[] = parseBlocks(lines)): PlacedNote[] {
	const out: PlacedNote[] = [];
	let at: PlacedNote["at"] = null;
	let last: BlockKind | null = null;
	for (const b of blocks) {
		if (b.note) {
			const n = parseNote(lines[b.from])!;
			let where = "";
			if (at) {
				const words = [...plainLine(lines[at.from].replace(/^\s*(#{1,6}\s+|>\s?|[-*+]\s+|\d+[.)]\s+)/, ""))];
				const cut = (w: string[]) => w.slice(0, WHERE_MAX).join("") + (w.length > WHERE_MAX ? "…" : "");
				where = findQuote(lines.slice(at.from, at.to + 1).join("\n"), n) ? cut([...(n.tail ? `${n.quote}…${n.tail}` : n.quote)]) : cut(words);
			}
			out.push({ ...n, line: b.from, at, where });
		} else if (b.kind !== "blank" && !isHidden(b.kind)) {
			// the lines of one quotation are one paragraph for a note: it is written under the last
			const run: boolean = b.kind === "quote" && last === "quote" && at!.to === b.from - 1;
			at = { from: run ? at!.from : b.from, to: b.to };
			last = b.kind;
		}
	}
	return out;
}

/** The lines as they would be had no 퇴고 메모 ever been written (the book is cut from these). */
export function withoutNotes(lines: readonly string[]): string[] {
	const drop = new Set(parseBlocks(lines).filter((b) => b.note).map((b) => b.from));
	return lines.filter((_, i) => !drop.has(i));
}

// ───────────────────────── 옆 칸 ─────────────────────────

export type Side = "outline" | "memo" | "revs" | "map" | "illust" | "chart" | null;

/** Narrower than this, no side panel opens by itself. */
const SIDE_ROOM = 1100;

/**
 * The side shown before the writer touches the panels: the one chosen last time (null = closed it),
 * the 개요 when never chosen; nothing where there is no room.
 */
export function openingSide(saved: Side | undefined, width: number): Side {
	if (width < SIDE_ROOM) return null;
	return saved === undefined ? "outline" : saved;
}

// ───────────────────────── 개요 ─────────────────────────

export interface Heading {
	/** Line number from 0. */
	line: number;
	level: number;
	title: string;
}

/** `#`–`####` headings of the chapter; code, frontmatter, memos and comments are other blocks already. */
export function outlineOf(lines: readonly string[], blocks: Block[] = parseBlocks(lines)): Heading[] {
	return blocks
		.filter((b) => b.kind === "heading" && b.level! <= 4)
		.map((b) => ({ line: b.from, level: b.level!, title: plainLine(lines[b.from].slice(b.mark)) }))
		.filter((h) => h.title);
}

/** Which heading a line is under (index in the outline), -1 above the first. */
export function headingAt(outline: readonly Heading[], line: number): number {
	let i = -1;
	while (i + 1 < outline.length && outline[i + 1].line <= line) i++;
	return i;
}

// ───────────────────────── 하루의 시작 분량 ─────────────────────────

/** Kept as `{ date, start: { manuscript folder: characters } }`; anything unreadable or of another day is empty. */
function dayStarts(raw: unknown, date: string): Record<string, number> {
	try {
		const v = (typeof raw === "string" ? JSON.parse(raw) : raw) as { date?: unknown; start?: Record<string, number> } | null;
		return v?.date === date && v.start && typeof v.start === "object" ? v.start : {};
	} catch {
		return {};
	}
}

export function dayStartIn(raw: unknown, date: string, book: string): number | null {
	const n = dayStarts(raw, date)[book];
	return typeof n === "number" ? n : null;
}

/** What to keep after a save: null when the day's start of this book is noted already. */
export function withDayStart(raw: unknown, date: string, book: string, chars: number): string | null {
	const start = dayStarts(raw, date);
	return typeof start[book] === "number" ? null : JSON.stringify({ date, start: { ...start, [book]: chars } });
}

// ───────────────────────── 밖에서 바뀐 파일 ─────────────────────────

/** The one region where `b` differs from `a`: a[from,aTo) became b[from,bTo). */
export function changedSpan(a: string, b: string): { from: number; aTo: number; bTo: number } | null {
	if (a === b) return null;
	const max = Math.min(a.length, b.length);
	let from = 0;
	while (from < max && a[from] === b[from]) from++;
	let tail = 0;
	while (tail < max - from && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
	return { from, aTo: a.length - tail, bTo: b.length - tail };
}

/**
 * Someone changed the file (theirs) while the paper holds unsaved words (mine). When the two touch
 * different lines both are kept; null = they overlap and the writer has to choose.
 */
export function mergeText(base: string, mine: string, theirs: string): string | null {
	if (mine === theirs || theirs === base) return mine;
	if (mine === base) return theirs;
	const m = changedSpan(base, mine)!;
	const t = changedSpan(base, theirs)!;
	// at least one untouched line break between the two
	if (m.aTo < t.from && base.slice(m.aTo, t.from).includes("\n")) return theirs.slice(0, m.from) + mine.slice(m.from, m.bTo) + theirs.slice(m.aTo);
	if (t.aTo < m.from && base.slice(t.aTo, m.from).includes("\n")) return mine.slice(0, t.from) + theirs.slice(t.from, t.bTo) + mine.slice(t.aTo);
	return null;
}

// ───────────────────────── 마인드맵 → 글 ─────────────────────────

const topicLine = (n: MNode) => n.topic.replace(/\s*\n\s*/g, " ").trim();

function listOf(nodes: MNode[], depth: number, out: string[]): void {
	for (const n of nodes) {
		const t = topicLine(n);
		if (t) out.push(`${"\t".repeat(depth)}- ${t}`);
		listOf(n.children, t ? depth + 1 : depth, out);
	}
}

/**
 * Branches as manuscript text: a branch with children is a 소제목 (`##`) with its children listed
 * under it; branches without children become one list.
 */
export function branchesToMarkdown(nodes: MNode[]): string {
	const parts: string[] = [];
	let loose: string[] = [];
	const flush = () => {
		if (loose.length) parts.push(loose.join("\n"));
		loose = [];
	};
	for (const n of nodes) {
		const t = topicLine(n);
		if (!n.children.some((c) => topicLine(c) || c.children.length)) {
			if (t) loose.push(`- ${t}`);
			continue;
		}
		flush();
		const items: string[] = [];
		listOf(n.children, 0, items);
		if (t) parts.push(`## ${t}`);
		if (items.length) parts.push(items.join("\n"));
	}
	flush();
	return parts.join("\n\n");
}
