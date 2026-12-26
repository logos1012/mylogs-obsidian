/** What the phone and the server say to each other. */

import type { Ask, AskDay } from "../../src/morning/ask.ts";
import type { MorningDay, MorningSettings, StepId } from "../../src/morning/model.ts";

/** Steps that stay in Obsidian: not in the web's plan, so never counted as 못 한 것 here. */
export const NOT_HERE: readonly StepId[] = ["write", "topic", "plan"];

export interface WebSettings {
	morning: MorningSettings;
	visionBoardPath: string;
	shelfPath: string;
	flywheelPath: string;
	bucket: string;
}
export interface FileText {
	path: string;
	text: string;
}
export interface DayState {
	date: string;
	rev: number;
	day: MorningDay;
}
export interface Boot {
	/** Video id → the day its lesson was heard to the end, as the 듣기 목록 says. */
	heard?: Record<string, string>;
	settings: WebSettings;
	/** The other days (Obsidian's and the web's), for 「어제 어디까지」. */
	days: Record<string, MorningDay>;
	today: DayState;
	asks: AskDay;
	wikis: string[];
	files: FileText[];
	canAsk: boolean;
}
/** A change of one file: the text it was made from (its hash) and the one span that differs. */
export interface Save {
	path: string;
	/** sha-256 of the text the change was made from, "" for a new file. */
	base: string;
	at: number;
	cut: number;
	put: string;
	/** The day it is for (`YYYY-MM-DD`). */
	date: string;
}
export type Prefs = Partial<Pick<MorningSettings, "readTitle" | "readBook" | "askWiki" | "heard">>;
export interface KeepAsk {
	date: string;
	ask: Ask;
}

/** The one span in which two texts differ. */
export function spanOf(before: string, after: string): { at: number; cut: number; put: string } {
	const most = Math.min(before.length, after.length);
	let at = 0;
	while (at < most && before.charCodeAt(at) === after.charCodeAt(at)) at++;
	let end = 0;
	while (end < most - at && before.charCodeAt(before.length - 1 - end) === after.charCodeAt(after.length - 1 - end)) end++;
	return { at, cut: before.length - end - at, put: after.slice(at, after.length - end) };
}
export function applySpan(before: string, s: { at: number; cut: number; put: string }): string | null {
	if (!Number.isInteger(s.at) || !Number.isInteger(s.cut) || s.at < 0 || s.cut < 0 || s.at + s.cut > before.length) return null;
	return before.slice(0, s.at) + s.put + before.slice(s.at + s.cut);
}

const plain = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Two phones (or a phone and a tab) changed the same day: what this one changed since `base` wins,
 * everything else is the other's. Records inside the day (`log`, `read`, `eng` …) are joined the same way.
 */
export function mergeDay<T extends object>(base: T, mine: T, theirs: T): T {
	const b = base as Record<string, unknown>;
	const m = mine as Record<string, unknown>;
	const out: Record<string, unknown> = { ...(theirs as Record<string, unknown>) };
	for (const k of new Set([...Object.keys(b), ...Object.keys(m)])) {
		if (same(b[k], m[k])) continue;
		if (plain(m[k]) && plain(out[k])) out[k] = mergeDay(plain(b[k]) ? b[k] : {}, m[k], out[k] as object);
		else if (m[k] === undefined) delete out[k];
		else out[k] = m[k];
	}
	return out as T;
}
