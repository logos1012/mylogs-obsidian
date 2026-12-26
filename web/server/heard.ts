/**
 * A lesson listened to the end, said on its own line of the 듣기 목록: `(heard:: YYYY-MM-DD)` after
 * `(state:: …)`. Nothing else of the file changes by a letter.
 *
 * Pure module.
 */

import { LIST_HEAD, videoId } from "../../src/morning/listen-model.ts";

const HEARD = / ?\(heard::\s*([^)]*?)\s*\)/;

/** The lines of 「교재」 that are lessons: where each stands, and its video. */
function lessonLines(parts: readonly string[]): { i: number; id: string }[] {
	const out: { i: number; id: string }[] = [];
	let list = false;
	// the breaks stand between the lines, at the odd places
	for (let i = 0; i < parts.length; i += 2) {
		const l = parts[i];
		if (/^##\s/.test(l)) list = l.startsWith(LIST_HEAD);
		else if (list && /^\s*[-*+]\s/.test(l)) {
			const state = /\(state::\s*([^)]*?)\s*\)/.exec(l)?.[1];
			const id = videoId(/\]\(([^)\s]*)\)/.exec(l)?.[1] ?? "");
			if (id && (!state || state === "ready")) out.push({ i, id });
		}
	}
	return out;
}

/** Video id → the day it was heard to the end. */
export function heardDays(text: string | null): Record<string, string> {
	const parts = (text ?? "").split(/(\r?\n)/);
	const out: Record<string, string> = {};
	for (const { i, id } of lessonLines(parts)) {
		const day = HEARD.exec(parts[i])?.[1];
		if (day && !(id in out)) out[id] = day;
	}
	return out;
}

/**
 * The list with the lesson's line marked, or unmarked with `date` null. A day that stands there
 * stays. null when no lesson of that video is in the list.
 */
export function withHeard(text: string, id: string, date: string | null): { text: string; heard: string | null } | null {
	const parts = text.split(/(\r?\n)/);
	const hit = lessonLines(parts).find((x) => x.id === id);
	if (!hit) return null;
	const line = parts[hit.i];
	const had = HEARD.exec(line)?.[1];
	if (date === null) parts[hit.i] = line.replace(new RegExp(HEARD.source, "g"), "");
	else if (had === undefined) {
		const after = /\(state::[^)]*\)/.exec(line) ?? /\(added::[^)]*\)/.exec(line);
		const link = line.indexOf(" [[");
		const at = after ? after.index + after[0].length : link >= 0 ? link : line.trimEnd().length;
		parts[hit.i] = `${line.slice(0, at)} (heard:: ${date})${line.slice(at)}`;
	}
	return { text: parts.join(""), heard: date === null ? null : (had ?? date) };
}
