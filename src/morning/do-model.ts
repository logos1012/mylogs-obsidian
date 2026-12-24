/**
 * 「아침 시작」 2부, done inside the screen: what is counted and decided for 글쓰기, 책 읽기 and 영어.
 * The screen is `./do-view.ts`; the vault is touched there, never here.
 *
 * Pure module (no Obsidian imports).
 */

import { plainLine } from "../book/model.ts";
import { type BookInfo, infoLines, withBookInfo } from "./book-info.ts";
import type { MorningDay, Piece, Read, StepId, StepLog, StepSetting, Wrote } from "./model.ts";

// ───────────────────────── 반드시 하는 단계 ─────────────────────────

/** The ones that have to happen every day. */
export const MUST: readonly StepId[] = ["write", "topic", "read", "english"];

/** The must-do steps of the plan that are not done: skipped ones with their log, the rest without. */
export function mustLeft(plan: readonly StepSetting[], d: MorningDay): { id: StepId; log?: StepLog }[] {
	return plan.filter((s) => MUST.includes(s.id) && d.log[s.id]?.state !== "done").map((s) => ({ id: s.id, ...(d.log[s.id] ? { log: d.log[s.id]! } : {}) }));
}

// ───────────────────────── 글쓰기: 파일과 편집기 사이 ─────────────────────────

const FM_RE = /^\uFEFF?---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)(?:[ \t]*\r?\n)*/;

/** The properties block (with the empty lines after it) and the rest. `head + body` is the file, byte for byte. */
export function splitNote(text: string): { head: string; body: string } {
	const head = FM_RE.exec(text)?.[0] ?? "";
	return { head, body: text.slice(head.length) };
}

/**
 * A text box keeps only `\n`. "\n" or "\r\n" when the body can go through one and come back the same;
 * null when its line ends are mixed (then it is not edited here).
 */
export function lineEnds(body: string): "\n" | "\r\n" | null {
	const crlf = (body.match(/\r\n/g) ?? []).length;
	const cr = (body.match(/\r/g) ?? []).length;
	const lf = (body.match(/\n/g) ?? []).length;
	if (!cr) return "\n";
	return cr === crlf && lf === crlf ? "\r\n" : null;
}
export const toBox = (body: string) => body.replace(/\r\n/g, "\n");
export const fromBox = (text: string, sep: "\n" | "\r\n") => (sep === "\n" ? text : text.replace(/\n/g, "\r\n"));

/**
 * What saving has to do. `base`: the file as it was loaded (or saved last), `disk`: as it is now,
 * `mine`: as the screen has it.
 * - `none`: nothing was written here and nothing changed there
 * - `reload`: nothing was written here, the file changed: take it in
 * - `write`: the file is as it was: write
 * - `conflict`: both changed: nothing is written, the writer chooses
 */
export type SaveKind = "none" | "reload" | "write" | "conflict";
export function saveKind(base: string, disk: string, mine: string): SaveKind {
	if (mine === disk) return "none";
	if (mine === base) return "reload";
	return disk === base ? "write" : "conflict";
}

/** Where the writing stopped: the last 소제목 and the last line of words. */
export function stoppedAt(body: string): { heading: string; line: string } {
	let heading = "";
	let line = "";
	let fence = false;
	for (const raw of body.split(/\r?\n/)) {
		if (/^\s*(```|~~~)/.test(raw)) fence = !fence;
		if (fence) continue;
		const h = /^#{1,6}\s+(.*)$/.exec(raw);
		if (h) {
			heading = plainLine(h[1]);
			continue;
		}
		const t = plainLine(raw.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, "").replace(/^>\s?/, ""));
		if (t && !/^[-*_]{3,}$/.test(t)) line = t;
	}
	return { heading, line };
}

// ───────────────────────── 글쓰기: 분량 ─────────────────────────

/** Written today: the book now less the book when the day began (it can be less than nothing). */
export const wroteToday = (w: Wrote | undefined) => (w ? w.now - w.start : 0);

/**
 * The day of writing before `date` in the same book. Counted to the start of today when there is
 * one, so words written after that morning's routine are in it.
 */
export function wroteBefore(days: Record<string, MorningDay>, date: string, today?: Wrote): { date: string; chars: number } | null {
	const book = today?.book;
	const prev = Object.keys(days)
		.filter((d) => d < date && days[d].wrote && (!book || days[d].wrote!.book === book))
		.sort()
		.at(-1);
	if (!prev) return null;
	const w = days[prev].wrote!;
	return { date: prev, chars: (today && today.book === w.book ? today.start : w.now) - w.start };
}

export const signed = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${Math.abs(n).toLocaleString("ko-KR")}`;

// ───────────────────────── 책 읽기 ─────────────────────────

export const DEFAULT_READ_GOAL = 10;

/** A page number as typed; null when it is none. */
export function parsePage(v: string): number | null {
	const n = Number(v.trim());
	return /^\d{1,5}$/.test(v.trim()) && n > 0 ? n : null;
}

/** Pages read: from the page it began on to the page it stopped on. */
export const pagesRead = (r: Read | undefined) => (r && r.from > 0 && r.to > r.from ? r.to - r.from : 0);
export const reached = (r: Read | undefined, goal: number) => pagesRead(r) >= Math.max(1, goal);

/** Where reading goes on: the page the same book was left on, the last day before `date` it was read. */
export function readFrom(days: Record<string, MorningDay>, date: string, title: string): number | null {
	const same = (r: Read) => !title.trim() || !r.title.trim() || r.title.trim() === title.trim();
	const prev = Object.keys(days)
		.filter((d) => d < date && days[d].read && days[d].read!.to > 0 && same(days[d].read!))
		.sort()
		.at(-1);
	return prev ? days[prev].read!.to : null;
}

/** 「《제목》 120→130쪽 (10쪽)」; "" when nothing is known. */
export function readWord(r: Read | undefined): string {
	if (!r) return "";
	const title = r.title.trim() ? `《${r.title.trim().replace(/\s+/g, " ")}》` : "";
	const pages = r.from > 0 && r.to > 0 ? `${r.from}→${r.to}쪽${pagesRead(r) ? ` (${pagesRead(r)}쪽)` : ""}` : "";
	return [title, pages].filter(Boolean).join(" ");
}

/** The same, with a link to the book's note when the day is in it (Daily Pad). */
export function readLine(r: Read | undefined): string {
	const w = readWord(r);
	return w && r?.note ? `${w} · [[${r.note.replace(/\.md$/, "")}|독서 노트]]` : w;
}

// ───────────────────────── 글쓰기: 책 · 주제 글 ─────────────────────────

/** Written today in the piece of the day. */
export const pieceToday = (p: Piece | undefined) => (p ? p.now - p.start : 0);

/** 「책 +420자 (「꼭지」), 주제 글 +800자 (「주제」)」; "" when nothing was written. */
export function wroteWord(d: Pick<MorningDay, "wrote" | "piece">): string {
	const name = (s: string | undefined) => (s?.trim() ? ` (「${s.trim().replace(/\s+/g, " ")}」)` : "");
	const out: string[] = [];
	if (wroteToday(d.wrote)) out.push(`책 ${signed(wroteToday(d.wrote))}자${name(d.wrote?.title)}`);
	if (pieceToday(d.piece)) out.push(`주제 글 ${signed(pieceToday(d.piece))}자${name(d.piece?.topic)}`);
	return out.join(", ");
}

// ───────────────────────── 책 읽기: 독서 노트 ─────────────────────────

/** Under the wheel's 책 읽기 element: one note a book. */
export const READ_OUT = "02 산출물";
/** The element when the wheel cannot be read (it is found by its hub otherwise). */
export const READ_ELEMENT = "12 Flywheel/책 읽기";
/** The wheel's reading element: the hub says `workspace: reading`, else it is found by its name. */
export function readingElement<E extends { name: string; workspace?: string; status?: string; folder: string }>(all: readonly E[]): E | null {
	const live = all.filter((e) => e.status !== "폐기" && e.folder);
	return live.find((e) => e.workspace === "reading") ?? live.find((e) => /^(책\s*읽기|독서)$/.test(e.name.trim())) ?? null;
}

/** A file name for the book's note: nothing a path cannot hold. "" when the title is empty. */
export function noteName(title: string): string {
	return title
		.replace(/[\\/:*?"<>|#^[\]]/g, " ")
		.replace(/\s+/g, " ")
		.replace(/^[. ]+|[. ]+$/g, "")
		.slice(0, 80)
		.trim();
}
export const notePath = (folder: string, title: string) => (noteName(title) ? `${folder}/${READ_OUT}/${noteName(title)}.md` : "");

/** Something of the day is worth a note. */
export const hasNote = (r: Read | undefined) => !!r && !!r.title.trim() && !!((r.sum ?? "").trim() || (r.think ?? "").trim() || (r.quote ?? "").trim());

/** 원문 as passages: an empty line parts two. */
export function passages(quote: string | undefined): string[] {
	return (quote ?? "")
		.replace(/\r\n/g, "\n")
		.split(/\n[ \t]*\n+/)
		.map((p) => p.split("\n").map((l) => l.trimEnd()).join("\n").trim())
		.filter(Boolean);
}

export const READ_PREFIX = "아침 독서:";
/** The line the wheel's 책 읽기 record gets for the day; "" when nothing was read. */
export function readRecordLine(r: Read | undefined): string {
	const w = readLine(r);
	return w && (pagesRead(r) || hasNote(r)) ? `- ${READ_PREFIX} ${w}` : "";
}

const ENTRY_RE = /^## (\d{4}-\d{2}-\d{2})(?:\s|$)/;
/** A line of the writer that would read as the next day's heading is kept as words. */
const safe = (text: string) =>
	text
		.replace(/\r\n/g, "\n")
		.trim()
		.split("\n")
		.map((l) => (/^#{1,3}\s/.test(l) ? `\\${l}` : l))
		.join("\n");

export function entryLines(r: Read, date: string): string[] {
	const pages = r.from > 0 && r.to > 0 ? ` · ${r.from}→${r.to}쪽${pagesRead(r) ? ` (${pagesRead(r)}쪽)` : ""}` : "";
	const out = [`## ${date}${pages}`, ""];
	const quotes = passages(r.quote);
	if (quotes.length) {
		out.push("### 원문", "");
		for (const q of quotes) out.push(...q.split("\n").map((l) => (l ? `> ${l}` : ">")), "");
	}
	if ((r.sum ?? "").trim()) out.push("### 요약", "", safe(r.sum!), "");
	if ((r.think ?? "").trim()) out.push("### 내 생각", "", safe(r.think!), "");
	return out;
}

/**
 * The book's note with the day in it: a new note, a new entry above the others (newest on top), or
 * the same day's entry written again. Entries of other days are never touched. `info`: the book as
 * it was picked from the search, into the properties (what the note has already stays).
 */
export function withEntry(text: string | null, r: Read, date: string, info?: BookInfo | null): string {
	const entry = entryLines(r, date);
	const title = r.title.trim().replace(/\s+/g, " ");
	if (text === null || !text.trim()) return [`---`, `type: reading-note`, `title: ${JSON.stringify(title)}`, ...(info ? infoLines(info) : []), `created: ${date}`, `updated: ${date}`, `---`, `# ${title}`, "", ...entry].join("\n");
	if (info) text = withBookInfo(text, info);
	const eol = text.includes("\r\n") ? "\r\n" : "\n";
	const lines = text.split(/\r?\n/);
	const heads = lines.flatMap((l, i) => (ENTRY_RE.test(l) ? [{ i, date: ENTRY_RE.exec(l)![1] }] : []));
	const mine = heads.findIndex((h) => h.date === date);
	if (mine >= 0) {
		const end = heads[mine + 1]?.i ?? lines.length;
		lines.splice(heads[mine].i, end - heads[mine].i, ...entry);
	} else if (heads.length) lines.splice(heads[0].i, 0, ...entry);
	else {
		while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
		lines.push("", ...entry);
	}
	const fm = lines[0] === "---" ? lines.indexOf("---", 1) : -1;
	const up = fm > 0 ? lines.findIndex((l, i) => i < fm && /^updated:/.test(l)) : -1;
	if (up >= 0) lines[up] = `updated: ${date}`;
	return lines.join(eol);
}

// ───────────────────────── 책: 어느 꼭지를 열까 ─────────────────────────

/** `status` words of a chapter still to be written. Any other word (「초고」 · 「퇴고」 · 「완료」 …) says it is written. */
export const NOT_WRITTEN: readonly string[] = ["쓰기 전", "쓰는 중", "작성 중", "진행"];
/** What 「다 썼어요」 writes into the chapter, and what taking it back writes. */
export const WRITTEN = "초고";
export const UNWRITTEN = "쓰기 전";

export interface ChapterLike {
	path: string;
	chars: number;
	target: number;
	status: string;
}

/** Written: the chapter's own `status` when it has one; without one, its length reached `target_chars`. */
export function chapterDone(c: Pick<ChapterLike, "chars" | "target" | "status">): boolean {
	if (c.status) return !NOT_WRITTEN.includes(c.status);
	return c.target > 0 && c.chars >= c.target;
}

/**
 * The chapter to open: the one worked on last (`last`, the later of this step and 「책 쓰기」) while it
 * is not written; once it is, the next one in book order that is not (going round to the start);
 * a book written to the end opens where it was. `want` (picked by hand) always wins.
 */
export function chapterToOpen<C extends ChapterLike>(chapters: readonly C[], last: string, want = ""): C | null {
	if (!chapters.length) return null;
	const wanted = chapters.find((c) => c.path === want);
	if (wanted) return wanted;
	const at = chapters.findIndex((c) => c.path === last);
	if (at >= 0 && !chapterDone(chapters[at])) return chapters[at];
	const from = at < 0 ? 0 : at + 1;
	for (let i = 0; i < chapters.length; i++) {
		const c = chapters[(from + i) % chapters.length];
		if (!chapterDone(c)) return c;
	}
	return chapters[Math.max(0, at)];
}

/** The picker: chapters to write in book order, then the written ones. */
export function chapterOrder<C extends ChapterLike>(chapters: readonly C[]): C[] {
	return [...chapters.filter((c) => !chapterDone(c)), ...chapters.filter(chapterDone)];
}

/** The later of two paths by when each was worked on (0 = never). */
export function laterOf(a: { path: string; at: number }, b: { path: string; at: number }): string {
	if (!a.path) return b.path;
	if (!b.path) return a.path;
	return b.at > a.at ? b.path : a.path;
}

// ───────────────────────── 글 옆의 마인드맵 ─────────────────────────

export interface MapSidePrefs {
	open: boolean;
	/** 「이 꼭지」 · 「책 전체」 */
	scope: string;
}

/** Whether the mind map was open beside the text, as kept between mornings. Anything unreadable = closed. */
export function parseMapSide(raw: unknown): MapSidePrefs {
	let v: unknown = raw;
	try {
		if (typeof raw === "string") v = JSON.parse(raw);
	} catch {
		v = null;
	}
	const o = (v && typeof v === "object" ? v : {}) as Partial<MapSidePrefs>;
	return { open: o.open === true, scope: typeof o.scope === "string" ? o.scope : "" };
}
