/**
 * 「아침 시작」 영어 (and the 영어 스튜디오's 「오늘」): the parts and what counts as each being done.
 *
 *   오늘의 장면 → 복습          (and 「더 하기」: 오늘의 패턴 · 구동사 한 묶음, never asked for)
 *
 * The scene is what is new today (`../english/today.ts`). 복습 is there only on a day with a card to
 * review. A new part is one more entry in `STAGES` and one painter in `./do-english.ts`.
 * Pure module (no Obsidian imports).
 */

import { phrasalGroup, type PhrasalGroup } from "../english/group.ts";
import { DAILY_REVIEW_CAP, isLibrary, reviewQueue, type Card } from "../english/model.ts";
import { askedCards, sceneDone } from "../english/today.ts";
import type { Lesson } from "./listen-model.ts";
import type { EngDay } from "./model.ts";

export const STAGES = ["scene", "review", "more"] as const;
export type Stage = (typeof STAGES)[number];

/** Reviews the morning asks for; the rest wait in the 영어 스튜디오 (or 「더 하기」). */
export const MORNING_REVIEWS = 10;
export const MORE_REVIEWS = 10;
/** 오늘의 패턴 takes the user's own patterns first. */
export const PATTERN_DECKS = ["내 패턴", "패턴"] as const;

/** Today's reviews left in this step. `reviewedToday`: as the 영어 스튜디오 counts them (its cap holds too). */
export function morningQueue(cards: Card[], today: string, reviewedToday: number, e: EngDay | undefined): Card[] {
	const share = MORNING_REVIEWS + (e?.more ?? 0) - (e?.reviewed ?? 0);
	return reviewQueue(cards, today, reviewedToday, DAILY_REVIEW_CAP).slice(0, Math.max(0, share));
}
/** Due today beyond the morning's share. */
export const reviewsBeyond = (cards: Card[], today: string, reviewedToday: number, e: EngDay | undefined) => reviewQueue(cards, today, reviewedToday, DAILY_REVIEW_CAP).length - morningQueue(cards, today, reviewedToday, e).length;

/** 오늘의 패턴: the one studied today, else the next of the 서고 (내 패턴 first, top of the file first). */
export function patternOfDay(cards: Card[], today: string): { card: Card; done: boolean } | null {
	const decks = PATTERN_DECKS.map((name) => cards.filter((c) => c.deck === name).sort((a, b) => a.line - b.line));
	const learned = decks.flat().find((c) => c.learned === today);
	if (learned) return { card: learned, done: true };
	const next = decks.flat().find(isLibrary);
	return next ? { card: next, done: false } : null;
}

/** `예: I ended up staying home. (결국 집에 있었어.)` → the sentence and its meaning. */
export function examplesOf(c: Card): { en: string; ko: string }[] {
	const out: { en: string; ko: string }[] = [];
	for (const n of [...c.notes, ...c.sectionNotes]) {
		const m = /^예\s*:\s*(.+?)\s*(?:\(([^()]*)\))?\s*$/.exec(n);
		if (m) out.push({ en: m[1].trim(), ko: (m[2] ?? "").trim() });
	}
	return out;
}
export const tipsOf = (c: Card) => c.notes.filter((n) => /^팁\s*:/.test(n)).map((n) => n.replace(/^팁\s*:\s*/, ""));

export interface EngState {
	cards: Card[];
	today: string;
	reviewedToday: number;
	/** 듣기: the lessons there are, in the order they are heard. */
	lessons: readonly Lesson[];
}

/** Whether the part did what it is for today. 「더 하기」 asks for nothing. */
export function stageDone(s: Stage, x: EngState, e: EngDay | undefined): boolean {
	if (s === "review") return !morningQueue(x.cards, x.today, x.reviewedToday, e).length;
	if (s === "more") return true;
	// with no lesson at all, what was sent in is the whole of it
	return !!e?.heard || (x.lessons.length ? sceneDone(x.lessons, x.today) : askedCards(x.cards, x.today).every((c) => !isLibrary(c)));
}
export const stageSkipped = (s: Stage, e: EngDay | undefined) => !!e?.skip?.includes(s);
/** The parts that count today: 복습 only when a card is waiting here, or one was reviewed here. */
export const stagesOf = (x: EngState, e: EngDay | undefined): Stage[] => STAGES.filter((s) => s !== "more" && (s !== "review" || !!e?.reviewed || morningQueue(x.cards, x.today, x.reviewedToday, e).length > 0));
export const stagesLeft = (x: EngState, e: EngDay | undefined): Stage[] => stagesOf(x, e).filter((s) => !stageDone(s, x, e) && !stageSkipped(s, e));
export const groupOfDay = (x: Pick<EngState, "cards" | "today">): PhrasalGroup | null => phrasalGroup(x.cards, x.today);
