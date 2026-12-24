/**
 * 「아침 시작」 2부, done inside the screen: what is counted and decided for 글쓰기, 책 읽기 and 영어.
 * The screen is `./do-view.ts`; the vault is touched there, never here.
 *
 * Pure module (no Obsidian imports).
 */

import { plainLine } from "../book/model.ts";
import type { MorningDay, Read, StepId, StepLog, StepSetting, Wrote } from "./model.ts";

// ───────────────────────── 반드시 하는 단계 ─────────────────────────

/** The three that have to happen every day. */
export const MUST: readonly StepId[] = ["write", "read", "english"];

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
