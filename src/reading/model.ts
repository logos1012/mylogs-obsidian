/**
 * 「책 서가」 (the 책 읽기 element of the wheel): every book read, put together from what is there —
 * the book notes (`{요소}/02 산출물/{책}.md`, written by `../morning/do-model.ts` `withEntry`), the
 * line of each day in the element's records, and the day records of 「아침 시작」. Nothing here
 * changes a format; it only reads them.
 *
 * Pure module (no Obsidian imports).
 */

import { upsertSummary } from "../english/model.ts";
import { foldName } from "../name-match.ts";
import { type BookInfo, infoOfNote, mergeInfo } from "../morning/book-info.ts";
import { noteName, pagesRead, READ_PREFIX } from "../morning/do-model.ts";
import type { MorningDay, Read } from "../morning/model.ts";
import { addDays } from "../parser.ts";

/** One day with a book. */
export interface ReadEntry {
	date: string;
	/** 0 = not said */
	from: number;
	to: number;
	/** 원문, an empty line between two passages. */
	quote: string;
	sum: string;
	think: string;
	/** Words in the day's part of the note that are none of the three (typed by hand). */
	rest: string;
}

export interface ReadBook {
	/** The title folded, as a file name would have it: one book, one key. */
	key: string;
	title: string;
	/** Vault path of the note; "" when the book has none yet. */
	path: string;
	info: BookInfo | null;
	/** Newest first. */
	entries: ReadEntry[];
}

export const bookKey = (title: string) => foldName(noteName(title));
export const pagesOfEntry = (e: ReadEntry) => pagesRead({ title: "", from: e.from, to: e.to });
export const hasWords = (e: ReadEntry) => !!(e.sum.trim() || e.think.trim());

// ───────────────────────── the note ─────────────────────────

const ENTRY_RE = /^## (\d{4}-\d{2}-\d{2})(?:\s|$)/;
const PAGES_RE = /(\d+)\s*→\s*(\d+)\s*쪽/;
const PARTS: Record<string, "quote" | "sum" | "think"> = { 원문: "quote", 요약: "sum", "내 생각": "think" };

/** The days written in a book's note, newest first. */
export function parseEntries(text: string): ReadEntry[] {
	const out: ReadEntry[] = [];
	let cur: ReadEntry | null = null;
	let part: "quote" | "sum" | "think" | "rest" = "rest";
	let lines: string[] = [];
	const close = () => {
		if (!cur) return;
		let body = lines.join("\n").replace(/^\s*\n/, "").trimEnd();
		// 원문 is kept as quotes: back to passages
		if (part === "quote") body = body.replace(/^>[ \t]?/gm, "").replace(/\n{3,}/g, "\n\n");
		else body = body.replace(/^\\(?=#{1,3}\s)/gm, "");
		body = body.trim();
		if (body) cur[part] = cur[part] ? `${cur[part]}\n\n${body}` : body;
		lines = [];
	};
	for (const raw of text.split(/\r?\n/)) {
		const day = ENTRY_RE.exec(raw);
		if (day) {
			close();
			const p = PAGES_RE.exec(raw);
			cur = { date: day[1], from: p ? +p[1] : 0, to: p ? +p[2] : 0, quote: "", sum: "", think: "", rest: "" };
			out.push(cur);
			part = "rest";
			continue;
		}
		if (!cur) continue;
		const h = /^### (.+?)\s*$/.exec(raw);
		if (h && PARTS[h[1]]) {
			close();
			part = PARTS[h[1]];
			continue;
		}
		lines.push(raw);
	}
	close();
	return out.sort((a, b) => b.date.localeCompare(a.date));
}

/** A book's note; null when the text is not one (`type: reading-note`). */
export function parseBookNote(path: string, text: string): ReadBook | null {
	const fm = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1];
	if (!fm || !/^type:\s*["']?reading-note["']?\s*$/m.test(fm)) return null;
	const name = path.slice(path.lastIndexOf("/") + 1).replace(/\.md$/, "").normalize("NFC");
	let title = /^title:\s*(.*)$/m.exec(fm)?.[1].trim() ?? "";
	try {
		if (title.startsWith('"')) title = JSON.parse(title) as string;
	} catch {
		// as written
	}
	title = title.normalize("NFC") || name;
	return { key: bookKey(title), title, path, info: infoOfNote(text, title), entries: parseEntries(text) };
}

// ───────────────────────── the records ─────────────────────────

const LINE_RE = /^- 아침 독서: 《(.+?)》(?:\s+(\d+)→(\d+)쪽)?/;

/** The days an element record of a month names a book on. */
export function parseReadLines(text: string): { title: string; entry: ReadEntry }[] {
	const out: { title: string; entry: ReadEntry }[] = [];
	let date = "";
	for (const raw of text.split(/\r?\n/)) {
		const h = /^### (\d{4}-\d{2}-\d{2})/.exec(raw);
		if (h) {
			date = h[1];
			continue;
		}
		const m = date ? LINE_RE.exec(raw) : null;
		if (m) out.push({ title: m[1].normalize("NFC"), entry: { date, from: +(m[2] ?? 0), to: +(m[3] ?? 0), quote: "", sum: "", think: "", rest: "" } });
	}
	return out;
}

/**
 * The day's line of one book into the record: the line of that book (or of `was`, the title it had
 * before it was corrected) is written again, another book's line of the same day stays.
 */
export function upsertReadLine(text: string, date: string, line: string, title: string, was = ""): string {
	for (const t of [title, was]) {
		if (!t) continue;
		const prefix = `${READ_PREFIX} 《${t}》`;
		const lines = text.split(/\r?\n/);
		let day = "";
		if (lines.some((l) => ((day = /^### (\d{4}-\d{2}-\d{2})/.exec(l)?.[1] ?? day), day === date && l.startsWith(`- ${prefix}`)))) return upsertSummary(text, date, line, prefix);
	}
	// no line of this book: a new one (no line begins with this prefix)
	return upsertSummary(text, date, line, `${READ_PREFIX} 《${title}》`);
}

// ───────────────────────── all together ─────────────────────────

export interface Sources {
	notes: readonly ReadBook[];
	/** `{ title, entry }` of the element's records. */
	lines: readonly { title: string; entry: ReadEntry }[];
	days: Record<string, MorningDay>;
	/** The book 「아침 시작」 has named now, and its facts from the search. */
	current?: { title: string; info: BookInfo | null };
}

const entryOfRead = (date: string, r: Read): ReadEntry => ({ date, from: r.from, to: r.to, quote: r.quote ?? "", sum: r.sum ?? "", think: r.think ?? "", rest: "" });

/** One book per title. What the note says of a day wins over the day record, and that over the line. */
export function collectBooks(s: Sources): ReadBook[] {
	const books = new Map<string, ReadBook>();
	for (const n of s.notes) {
		const had = books.get(n.key);
		if (had) had.entries.push(...n.entries.filter((e) => !had.entries.some((x) => x.date === e.date)));
		else books.set(n.key, { ...n, entries: [...n.entries] });
	}
	const book = (title: string) => {
		const key = bookKey(title);
		if (!key) return null;
		let b = books.get(key);
		if (!b) books.set(key, (b = { key, title: title.trim().replace(/\s+/g, " ").normalize("NFC"), path: "", info: null, entries: [] }));
		return b;
	};
	const add = (title: string, e: ReadEntry) => {
		const b = book(title);
		if (!b) return;
		const had = b.entries.find((x) => x.date === e.date);
		if (!had) return void b.entries.push(e);
		if (!pagesOfEntry(had) && pagesOfEntry(e)) Object.assign(had, { from: e.from, to: e.to });
		for (const k of ["quote", "sum", "think"] as const) if (!had[k]) had[k] = e[k];
	};
	for (const [date, d] of Object.entries(s.days)) {
		const r = d.read;
		// a title carried over with nothing done is not a day of reading
		if (r && (r.to > 0 || r.sum || r.think || r.quote)) add(r.title, entryOfRead(date, r));
	}
	for (const l of s.lines) add(l.title, l.entry);
	if (s.current?.title.trim()) {
		const b = book(s.current.title);
		// what was picked or found for the book now read goes before what an older note says
		if (b) b.info = mergeInfo(s.current.info, b.info);
	}
	for (const b of books.values()) b.entries.sort((a, z) => z.date.localeCompare(a.date));
	return [...books.values()];
}

// ───────────────────────── what a screen asks ─────────────────────────

export const lastDate = (b: ReadBook) => b.entries[0]?.date ?? "";
export const reachedPage = (b: ReadBook) => b.entries.reduce((n, e) => Math.max(n, e.to), 0);

/** The day the last page was reached; "" while it is being read (or its pages are not known). */
export function finishedOn(b: ReadBook): string {
	const pages = b.info?.pages ?? 0;
	if (!pages) return "";
	return b.entries.reduce((first, e) => (e.to >= pages && (!first || e.date < first) ? e.date : first), "");
}

/** A book left this long is not one being read now. */
export const LEFT_DAYS = 45;

/** The books being read now: the one named for the morning first, then by the day last read. */
export function readingNow(books: readonly ReadBook[], today: string, current = ""): ReadBook[] {
	const now = bookKey(current);
	const since = addDays(today, -LEFT_DAYS);
	return books
		.filter((b) => !finishedOn(b) && (b.key === now || lastDate(b) >= since))
		.sort((a, b) => Number(b.key === now) - Number(a.key === now) || lastDate(b).localeCompare(lastDate(a)));
}

export interface YearBook {
	book: ReadBook;
	/** Read to the end by the end of that year (in it, not before). */
	done: boolean;
	days: number;
	pages: number;
	first: string;
	last: string;
}

/** Years with a day of reading, newest first. */
export function yearsOf(books: readonly ReadBook[]): number[] {
	return [...new Set(books.flatMap((b) => b.entries.map((e) => +e.date.slice(0, 4))))].sort((a, b) => b - a);
}

/** The books read in a year, in the order they were taken up (the first at the bottom of the pile). */
export function booksOfYear(books: readonly ReadBook[], year: number): YearBook[] {
	const y = String(year);
	return books
		.flatMap((book) => {
			const days = book.entries.filter((e) => e.date.startsWith(y));
			if (!days.length) return [];
			return [{ book, done: finishedOn(book).startsWith(y), days: days.length, pages: days.reduce((n, e) => n + pagesOfEntry(e), 0), first: days[days.length - 1].date, last: days[0].date }];
		})
		.sort((a, b) => a.first.localeCompare(b.first) || a.book.title.localeCompare(b.book.title, "ko"));
}

/** A tall pile is set side by side with the next. */
export function piles<T>(list: readonly T[], most: number): T[][] {
	const out: T[][] = [];
	for (let i = 0; i < list.length; i += Math.max(1, most)) out.push(list.slice(i, i + Math.max(1, most)));
	return out;
}

/** One word of encouragement a day, the next one the next day. */
export function ofTheDay<T>(list: readonly T[], date: string): T {
	const day = Math.round(Date.parse(`${date}T00:00:00Z`) / 86_400_000) || 0;
	return list[((day % list.length) + list.length) % list.length];
}

/** The same colours for the same book, wherever it is drawn. */
export function bookTone(key: string, tones: number): number {
	let h = 0;
	for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0;
	return h % tones;
}
