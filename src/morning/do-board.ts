/**
 * 「아침 시작」 글쓰기 · 주제 글: what the two boards count and how they group it. Nothing is written
 * here; every number comes from the files as they are.
 *
 * Pure module (no Obsidian imports).
 */

import { isHidden, parseBlocks, plainLine } from "../book/model.ts";
import { addDays } from "../parser.ts";
import type { Piece } from "../writing/model.ts";

// ───────────────────────── 응원 ─────────────────────────

/** One line a day, the same all day, the next one tomorrow. */
export function cheerFor(date: string, lines: readonly string[]): string {
	const day = Math.floor(Date.parse(`${date}T00:00:00Z`) / 86_400_000);
	return Number.isFinite(day) && lines.length ? lines[((day % lines.length) + lines.length) % lines.length] : (lines[0] ?? "");
}

// ───────────────────────── 책 ─────────────────────────

/** The first words of the text itself (no headings, memos, pictures); "" when a chapter has none yet. */
export function openingWords(text: string, max = 90): string {
	const lines = text.split(/\r\n|\n/);
	let out = "";
	for (const b of parseBlocks(lines)) {
		if (isHidden(b.kind) || b.kind === "blank" || b.kind === "hr" || b.kind === "figure" || b.kind === "slot" || b.kind === "heading") continue;
		for (let i = b.from; i <= b.to && out.length <= max; i++) {
			const t = plainLine(lines[i].slice(b.mark ?? 0).replace(/^\s{0,3}>\s?(\[![^\]]*\][+-]?)?/, ""));
			if (t) out += `${out ? " " : ""}${t}`;
		}
		if (out.length > max) break;
	}
	return out.length > max ? `${out.slice(0, max).trimEnd()}…` : out;
}

export interface PartLike {
	part: string;
	chars: number;
	target: number;
}

export interface PartCount<C> {
	name: string;
	chapters: C[];
	done: number;
	chars: number;
	target: number;
}

export interface BookCount<C> {
	chars: number;
	target: number;
	/** Share of the planned length that is there (a long chapter does not make up for an empty one); null without targets. */
	ratio: number | null;
	done: number;
	total: number;
	/** In book order, chapters of one `part` side by side. */
	parts: PartCount<C>[];
}

export function countBook<C extends PartLike>(chapters: readonly C[], done: (c: C) => boolean): BookCount<C> {
	const parts: PartCount<C>[] = [];
	let chars = 0;
	let target = 0;
	let filled = 0;
	for (const c of chapters) {
		let p = parts.at(-1);
		if (!p || p.name !== c.part) parts.push((p = { name: c.part, chapters: [], done: 0, chars: 0, target: 0 }));
		p.chapters.push(c);
		p.chars += c.chars;
		p.target += c.target;
		if (done(c)) p.done++;
		chars += c.chars;
		target += c.target;
		filled += Math.min(c.chars, c.target);
	}
	return { chars, target, ratio: target ? filled / target : null, done: parts.reduce((n, p) => n + p.done, 0), total: chapters.length, parts };
}

// ───────────────────────── 주제 글 ─────────────────────────

/** A piece with words in it: an empty one that was only opened counts for nothing. */
export const written = <P extends Pick<Piece, "chars">>(pieces: readonly P[]) => pieces.filter((p) => p.chars > 0);

/** Was something written in the 서재 on `date`? A piece made that day, or saved by the studio that day, with words in it. */
export function wroteOn(pieces: readonly Pick<Piece, "chars" | "date" | "updated">[], date: string): boolean {
	return written(pieces).some((p) => p.date === date || p.updated === date);
}

export interface TopicCard<P> {
	/** "" for a piece written for no topic: each of those is a card of its own. */
	topic: string;
	pieces: P[];
}

/** Pieces (newest first) under their topic, the topic written for last on top. */
export function byTopic<P extends Pick<Piece, "chars" | "prompt">>(pieces: readonly P[]): TopicCard<P>[] {
	const out: TopicCard<P>[] = [];
	const at = new Map<string, TopicCard<P>>();
	for (const p of written(pieces)) {
		const topic = (p.prompt ?? "").replace(/\s+/g, " ").trim();
		const had = topic ? at.get(topic) : undefined;
		if (had) had.pieces.push(p);
		else {
			const card = { topic, pieces: [p] };
			out.push(card);
			if (topic) at.set(topic, card);
		}
	}
	return out;
}

export interface PieceCount {
	pieces: number;
	chars: number;
	thisMonth: number;
	/** The last `span` days, oldest first: was a piece made or saved that day? */
	recent: { date: string; on: boolean }[];
	recentDays: number;
	/** Days in a row up to today, or up to yesterday while today has nothing yet. */
	streak: number;
}

export function countPieces(pieces: readonly Pick<Piece, "chars" | "date" | "updated">[], today: string, span = 14): PieceCount {
	const has = written(pieces);
	// a file keeps only its last `updated`: an earlier day of rewriting cannot be told any more
	const days = new Set(has.flatMap((p) => [p.date, p.updated]).filter(Boolean));
	const recent = Array.from({ length: span }, (_, i) => addDays(today, i - span + 1)).map((date) => ({ date, on: days.has(date) }));
	let streak = 0;
	for (let d = days.has(today) ? today : addDays(today, -1); days.has(d); d = addDays(d, -1)) streak++;
	return { pieces: has.length, chars: has.reduce((n, p) => n + p.chars, 0), thisMonth: has.filter((p) => p.date.startsWith(today.slice(0, 7))).length, recent, recentDays: recent.filter((x) => x.on).length, streak };
}
