/**
 * Obsidian's 「아침 시작」 and this one may both write the day into the same book note and the same
 * wheel record. The plugin's writers put the day's entry in anew, so what the other one wrote for
 * the day would go. Here the other's entry and line are kept: the web changes only what it wrote.
 *
 * Pure module.
 */

import { READ_PREFIX } from "../../src/morning/do-model.ts";

const HEAD = /^## (\d{4}-\d{2}-\d{2})(?:\s|$)/;
interface Entry {
	date: string;
	lines: string[];
}
const tidy = (lines: readonly string[]) => lines.map((l) => l.trimEnd()).join("\n").trim();

export function splitEntries(text: string): { head: string[]; entries: Entry[] } {
	const head: string[] = [];
	const entries: Entry[] = [];
	for (const l of text.split(/\r?\n/)) {
		const d = HEAD.exec(l)?.[1];
		if (d) entries.push({ date: d, lines: [l] });
		else (entries.length ? entries[entries.length - 1].lines : head).push(l);
	}
	return { head, entries };
}
const join = (head: string[], entries: Entry[], eol: string) => [...head, ...entries.flatMap((e) => e.lines)].join(eol);

/** The first entry of the day, as text; "" when there is none. */
export const entryOf = (text: string, date: string): string => tidy(splitEntries(text).entries.find((e) => e.date === date)?.lines ?? []);

/**
 * `after` = the note as the phone made it from `before`, with the day's entry anew. `known`: the
 * entries of the day that are this person's words already on the phone (what the web wrote last, what it began from).
 * An entry of the day that is not one of these stays, above the web's own.
 */
export function keepEntries(before: string | null, after: string, date: string, known: readonly string[]): { text: string; mine: string } {
	const next = splitEntries(after);
	const mine = next.entries.find((e) => e.date === date);
	if (!mine) return { text: after, mine: "" };
	const word = tidy(mine.lines);
	if (before === null) return { text: after, mine: word };
	const was = splitEntries(before);
	const own = new Set(known.map((k) => tidy(k.split(/\r?\n/))).filter(Boolean));
	const others = was.entries.filter((e) => e.date === date && !own.has(tidy(e.lines)) && tidy(e.lines) !== word);
	const today = was.entries.filter((e) => e.date === date).length;
	if (!others.length && today <= 1) return { text: after, mine: word };
	const at = was.entries.findIndex((e) => e.date === date);
	const rest = was.entries.filter((e) => e.date !== date);
	const pad = (e: Entry): Entry => (e.lines[e.lines.length - 1]?.trim() ? { ...e, lines: [...e.lines, ""] } : e);
	rest.splice(at, 0, ...others.map(pad), rest.length > at ? pad(mine) : mine);
	return { text: join(next.head, rest, after.includes("\r\n") ? "\r\n" : "\n"), mine: word };
}

/** The wheel record of the month: a 「아침 독서:」 line of the day that someone else wrote is put back beside the new one. */
export function keepLines(before: string | null, after: string, date: string, known: readonly string[]): { text: string; mine: string } {
	const eol = after.includes("\r\n") ? "\r\n" : "\n";
	const lines = after.split(/\r?\n/);
	const of = (all: string[]) => {
		const a = all.findIndex((l) => l.startsWith(`### ${date}`));
		if (a < 0) return [];
		const n = all.findIndex((l, i) => i > a && /^#{1,3} /.test(l));
		return all.map((l, i) => ({ l, i })).filter((x) => x.i > a && (n < 0 || x.i < n) && x.l.startsWith(`- ${READ_PREFIX}`));
	};
	const now = of(lines);
	const was = before === null ? [] : of(before.split(/\r?\n/)).map((x) => x.l);
	const mine = now.find((x) => !was.includes(x.l))?.l ?? "";
	if (!mine) return { text: after, mine };
	const lost = was.filter((l) => !now.some((x) => x.l === l) && !known.includes(l));
	if (!lost.length) return { text: after, mine };
	lines.splice(now.find((x) => x.l === mine)!.i, 0, ...lost);
	return { text: lines.join(eol), mine };
}
