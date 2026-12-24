/**
 * 「아침 시작」 영어: the parts of the step and what counts as each being done.
 *
 *   복습 → 오늘의 패턴 → 구동사 한 묶음 → 오늘의 한 문장 → 듣기
 *
 * A new part is one more entry in `STAGES` and one painter in `./do-english.ts`.
 * Pure module (no Obsidian imports).
 */

import { phrasalGroup, type PhrasalGroup } from "../english/group.ts";
import { DAILY_REVIEW_CAP, isLibrary, reviewQueue, type Card } from "../english/model.ts";
import type { EngDay } from "./model.ts";

export const STAGES = ["review", "pattern", "phrasal", "sentence", "listen"] as const;
export type Stage = (typeof STAGES)[number];

/** Reviews the morning asks for; the rest wait in the 영어 스튜디오 (or 「더 하기」). */
export const MORNING_REVIEWS = 10;
export const MORE_REVIEWS = 10;
export const PATTERN_DECK = "패턴";

/** Today's reviews left in this step. `reviewedToday`: as the 영어 스튜디오 counts them (its cap holds too). */
export function morningQueue(cards: Card[], today: string, reviewedToday: number, e: EngDay | undefined): Card[] {
	const share = MORNING_REVIEWS + (e?.more ?? 0) - (e?.reviewed ?? 0);
	return reviewQueue(cards, today, reviewedToday, DAILY_REVIEW_CAP).slice(0, Math.max(0, share));
}
/** Due today beyond the morning's share. */
export const reviewsBeyond = (cards: Card[], today: string, reviewedToday: number, e: EngDay | undefined) => reviewQueue(cards, today, reviewedToday, DAILY_REVIEW_CAP).length - morningQueue(cards, today, reviewedToday, e).length;

/** 오늘의 패턴: the one studied today, else the next of the 서고 (top of the file first). */
export function patternOfDay(cards: Card[], today: string): { card: Card; done: boolean } | null {
	const deck = cards.filter((c) => c.deck === PATTERN_DECK).sort((a, b) => a.line - b.line);
	const learned = deck.find((c) => c.learned === today);
	if (learned) return { card: learned, done: true };
	const next = deck.find(isLibrary);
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
	clips: Clip[];
	heard: readonly string[];
	bad: readonly string[];
}

/** Whether the part did what it is for today. */
export function stageDone(s: Stage, x: EngState, e: EngDay | undefined): boolean {
	if (s === "review") return !morningQueue(x.cards, x.today, x.reviewedToday, e).length;
	if (s === "pattern") return patternOfDay(x.cards, x.today)?.done ?? true;
	if (s === "phrasal") return groupOfDay(x)?.done ?? true;
	if (s === "sentence") return !!e?.oneCard;
	// no clip to play is nothing left to do, not a day missed
	return !!e?.heard || !clipOfDay(x.clips, x.heard, x.bad, e);
}
export const stageSkipped = (s: Stage, e: EngDay | undefined) => !!e?.skip?.includes(s);
export const stagesLeft = (x: EngState, e: EngDay | undefined): Stage[] => STAGES.filter((s) => !stageDone(s, x, e) && !stageSkipped(s, e));
export const groupOfDay = (x: Pick<EngState, "cards" | "today">): PhrasalGroup | null => phrasalGroup(x.cards, x.today);

// ───────────────────────── 듣기: 클립 목록 ─────────────────────────

export interface Clip {
	id: string;
	title: string;
	sec: number;
}

export const CLIPS_FILE = "99 작업실/듣기 클립.md";
export const CLIP_MIN_SEC = 60;
export const CLIP_MAX_SEC = 360;
const ID = "[A-Za-z0-9_-]{11}";
const LINK_RE = new RegExp(`(?:youtu\\.be/|youtube(?:-nocookie)?\\.com/(?:watch\\?(?:[^\\s)]*&)?v=|embed/|shorts/))(${ID})`);

/** The list as the vault has it: one list line a clip, in the order they are played. Lines without a YouTube link are passed over. */
export function parseClips(text: string | null): Clip[] {
	const out: Clip[] = [];
	const seen = new Set<string>();
	for (const raw of (text ?? "").split(/\r?\n/)) {
		if (!/^\s*[-*+]\s/.test(raw)) continue;
		const id = LINK_RE.exec(raw)?.[1];
		if (!id || seen.has(id)) continue;
		seen.add(id);
		const title = /\[([^\]]+)\]\(/.exec(raw)?.[1].trim() ?? "";
		const sec = Number(/\(sec::\s*(\d+)\s*\)/.exec(raw)?.[1] ?? 0);
		out.push({ id, title, sec });
	}
	return out;
}

const lenWord = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.round(sec % 60)).padStart(2, "0")}`;
export const clipLine = (c: Clip) => `- [${c.title.replace(/[[\]]/g, "").replace(/\s+/g, " ").trim()}](https://youtu.be/${c.id}) (sec:: ${Math.round(c.sec)}) ${lenWord(c.sec)}`;

/** The order clips are given in: one to six minutes, the shortest first. */
export function orderClips(all: Clip[]): Clip[] {
	return all
		.filter((c) => /^[A-Za-z0-9_-]{11}$/.test(c.id) && c.sec >= CLIP_MIN_SEC && c.sec <= CLIP_MAX_SEC)
		.sort((a, b) => a.sec - b.sec || a.title.localeCompare(b.title) || a.id.localeCompare(b.id));
}

/** Today's clip: the one the day began with while it is still in the list, else the first not heard and not put aside. */
export function clipOfDay(clips: readonly Clip[], heard: readonly string[], bad: readonly string[], e: EngDay | undefined): Clip | null {
	const out = new Set([...bad, ...(e?.bad ?? [])]);
	const mine = e?.clip ? clips.find((c) => c.id === e.clip && !out.has(c.id)) : undefined;
	if (mine) return mine;
	const done = new Set(heard);
	return clips.find((c) => !done.has(c.id) && !out.has(c.id)) ?? null;
}

/** The clip heard last before today's (어제 클립 한 번 더). */
export function clipBefore(clips: readonly Clip[], heard: readonly string[], today: Clip | null): Clip | null {
	for (let i = heard.length - 1; i >= 0; i--) {
		if (heard[i] === today?.id) continue;
		const c = clips.find((x) => x.id === heard[i]);
		if (c) return c;
	}
	return null;
}

export const embedUrl = (id: string) => `https://www.youtube-nocookie.com/embed/${id}?enablejsapi=1&playsinline=1&rel=0&modestbranding=1&cc_lang_pref=en&hl=en`;

/** The player's error numbers that mean the clip cannot be played here at all. */
export const clipGone = (code: number) => [2, 5, 100, 101, 150, 153].includes(code);

/** 「5초 뒤로 반복」: where the loop runs, from the second it was pressed at. */
export const loopOf = (at: number, span = 5) => ({ from: Math.max(0, at - span), to: at });

/** The lines of the note box that are worth a card: `english — 뜻` or English alone. */
export function heardLines(text: string): { en: string; ko: string }[] {
	return text
		.split(/\r?\n/)
		.map((l) => l.replace(/^\s*[-*+]\s+/, "").trim())
		.filter((l) => /[A-Za-z]{2}/.test(l))
		.map((l) => {
			const m = /^(.*?[A-Za-z?!.'"’)])\s*(?:—|–|=|:|\s-\s)\s*(.*[가-힣].*)$/.exec(l);
			return m ? { en: m[1].trim(), ko: m[2].trim() } : { en: l, ko: "" };
		});
}
