/**
 * 「오늘의 공부 = 프렌즈 한 장면」 (Flywheel AGENTS 「2-2」), the pure parts the 영어 스튜디오 and 「아침 시작」
 * share: the expressions sent in by the phone, the lesson's 핵심 표현 to tick, when the scene is done,
 * and what the first screen counts. Everything counted comes from the vault's files.
 */

import type { KeyPhrase, Lesson, Sentence } from "../morning/listen-model.ts";
import { addDays, DECKS, isDue, isLibrary, readSummary, reviewQueue, type Card, type DeckName } from "./model.ts";

/** `(from:: …)` of the cards the phone's shortcut sends in. */
export const ASKED_FROM = "단축어";
/** `(from:: …)` of the cards made while listening. */
export const HEARD_FROM = "듣기";
/** A lesson with more 핵심 표현 than this asks for the first `KEY_FIRST` today. */
export const KEY_MOST = 5;
export const KEY_FIRST = 5;

/** No more of 「내가 궁금했던 표현」 than this in a day; the rest waits for the next. */
export const ASKED_MOST = 5;

/** 「내가 궁금했던 표현」: the ones ticked today, and of those sent in and not studied yet as many as the day still holds. */
export function askedCards(cards: Card[], today: string): Card[] {
	const all = cards.filter((c) => c.deck === "내 말" && c.from === ASKED_FROM && !!c.back).sort((a, b) => a.line - b.line);
	const ticked = all.filter((c) => c.learned === today);
	const waiting = all.filter(isLibrary).slice(0, Math.max(0, ASKED_MOST - ticked.length));
	return [...ticked, ...waiting].sort((a, b) => a.line - b.line);
}

/** An English expression as it is compared: case, quotes and marks aside. */
export const sameKey = (s: string) => s.toLowerCase().replace(/[’‘]/g, "'").replace(/\([^)]*\)/g, " ").replace(/[^\p{L}\p{N}']+/gu, " ").trim();

/** The card of the same English, a studied one first. */
export function findSame(cards: Card[], en: string): Card | null {
	const k = sameKey(en);
	if (!k) return null;
	const all = cards.filter((c) => sameKey(c.back) === k);
	return all.find((c) => !isLibrary(c)) ?? all[0] ?? null;
}

export interface KeyItem {
	key: KeyPhrase;
	/** The sentence of the lesson it is said in; null when the note names none. */
	sentence: Sentence | null;
	/** Ticked: a card of it is being studied (or graduated). */
	done: boolean;
}

export function keyItems(keys: readonly KeyPhrase[], sentences: readonly Sentence[], cards: Card[]): KeyItem[] {
	const seen = new Set<string>();
	return keys.flatMap((key) => {
		const k = sameKey(key.en);
		if (!k || seen.has(k)) return [];
		seen.add(k);
		const have = findSame(cards, key.en);
		return [{ key, sentence: sentences[key.ex - 1] ?? null, done: !!have && !isLibrary(have) }];
	});
}

/** Today's share and what 「더 보기」 holds. */
export function splitKeys<T>(items: T[]): { first: T[]; rest: T[] } {
	return items.length > KEY_MOST ? { first: items.slice(0, KEY_FIRST), rest: items.slice(KEY_FIRST) } : { first: items, rest: [] };
}

/** Everything of today's is ticked, so the lesson is finished. A lesson without 핵심 표현 ends only by 「이 장면 끝」. */
export function allTicked(asked: Card[], items: KeyItem[]): boolean {
	const { first } = splitKeys(items);
	return first.length > 0 && first.every((x) => x.done) && asked.every((c) => !isLibrary(c));
}

/** A lesson was finished today, or there is none left to finish. */
export const sceneDone = (lessons: readonly Lesson[], today: string) => lessons.some((l) => l.heard === today) || lessons.every((l) => !!l.heard);

// ── 현황판 ──

export function deckProgress(cards: Card[]): { deck: DeckName; learned: number; total: number }[] {
	return DECKS.map((deck) => {
		const all = cards.filter((c) => c.deck === deck);
		return { deck, learned: all.filter((c) => !isLibrary(c)).length, total: all.length };
	});
}

/** Days with a card studied, a lesson finished or a card reviewed. `records`: the month record files. */
export function activeDays(cards: Card[], lessons: readonly Lesson[], records: readonly string[]): Set<string> {
	const out = new Set<string>();
	for (const c of cards) if (c.learned) out.add(c.learned);
	for (const l of lessons) if (l.heard) out.add(l.heard);
	for (const text of records) {
		for (const [, date] of text.matchAll(/^### (\d{4}-\d{2}-\d{2})/gm)) {
			const s = readSummary(text, date);
			if (s.known + s.unknown > 0) out.add(date);
		}
	}
	return out;
}

/** 이어서 한 날: back from today; a today not studied yet does not break the run. */
export function streak(days: ReadonlySet<string>, today: string): number {
	let at = days.has(today) ? today : addDays(today, -1);
	let n = 0;
	while (days.has(at)) {
		n++;
		at = addDays(at, -1);
	}
	return n;
}

/** One line a day, the same all day. */
export function cheerOf(lines: readonly string[], date: string): string {
	const day = Math.floor(Date.parse(`${date}T00:00:00Z`) / 86_400_000);
	return lines[day % lines.length] ?? "";
}

/** What is left of today, in the order it is done. */
export function todayLeft(cards: Card[], today: string, lessons: readonly Lesson[], items: KeyItem[], reviewedToday: number): { asked: number; keys: number; scene: number; review: number; beyond: number } {
	const done = sceneDone(lessons, today);
	const queue = reviewQueue(cards, today, reviewedToday).length;
	return {
		asked: askedCards(cards, today).filter(isLibrary).length,
		keys: done ? 0 : splitKeys(items).first.filter((x) => !x.done).length,
		scene: done ? 0 : 1,
		review: queue,
		beyond: cards.filter((c) => isDue(c, today)).length - queue,
	};
}
