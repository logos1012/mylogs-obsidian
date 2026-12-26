/**
 * 「아침 시작」: the steps of a morning, which of them today has, and what was done.
 *
 *   1부 브리핑   비전 · 목표 · 이번 주 · 오늘 · 매일경제 · AI 뉴스 · 꼭 할 일 하나   (보고 넘김)
 *   2부 실행     글쓰기 · 주제 글 · 콘텐츠 기획 · 책 읽기 · 영어                   (직접 함)
 *
 * One small record per day in the plugin's data (`MorningDay`), old ones dropped. No streaks, no
 * 수행 표: what was not done is only not done (12 Flywheel AGENTS 「4-2」, 2026-12-24).
 *
 * Pure module (no Obsidian imports).
 */

import { bookInfo, type BookInfo } from "./book-info.ts";
import { weekdayMon0 } from "../desk/model.ts";
import { addDays, toIsoDate } from "../parser.ts";

export type StepId = "vision" | "goals" | "week" | "today" | "maeil" | "ainews" | "must" | "write" | "topic" | "plan" | "read" | "english";
/** 1부 (보고 넘김) · 2부 (직접 함). */
export type Part = 1 | 2;
/** 「전체」 · 「15분 판」 (1부만). */
export type Mode = "all" | "brief";

export interface StepSetting {
	id: StepId;
	on: boolean;
	minutes: number;
	/** 0 = 월 … 6 = 일 */
	days: number[];
}

export interface MorningSettings {
	/** Show the start screen by itself, once a day. */
	auto: boolean;
	/** `HH:MM`: not before this. */
	startAt: string;
	/** In the order they come; 1부 always before 2부. */
	steps: StepSetting[];
	/** 글쓰기 opens the book of this project (`P-…`); "" = the book written in last. */
	book: string;
	/** 「오늘 브리핑.md」 for the voice call. Written only when the folder is there. */
	briefOn: boolean;
	briefFolder: string;
	/** A short record in the Daily Pad. Off until the vault's rules have a place for it. */
	padOn: boolean;
	/** 「물어보기」 may look things up on the web (through the Aside CLI of this computer). */
	askWeb: boolean;
	/** 책 읽기: the book being read, and the pages a day asks for. */
	readTitle: string;
	readGoal: number;
	/** The book picked for `readTitle` from the search (ISBN, 지은이, 쪽수 …); null when none was. */
	readBook: BookInfo | null;
	/** 「다 읽었어요」 on a book that has no note yet: `bookKey` → `YYYY-MM-DD`. Moved into the note once there is one. */
	readFinished: Record<string, string>;
	/** 「위키에 넣기」: the wiki chosen last. */
	askWiki: string;
	/** 영어 듣기: the lessons heard, in the order they were (YouTube ids). */
	heard: string[];
}

const ALL = [0, 1, 2, 3, 4, 5, 6];
export const PART_OF: Record<StepId, Part> = { vision: 1, goals: 1, week: 1, today: 1, maeil: 1, ainews: 1, must: 1, write: 2, topic: 2, plan: 2, read: 2, english: 2 };
export const DEFAULT_STEPS: StepSetting[] = [
	{ id: "vision", on: true, minutes: 2, days: ALL },
	{ id: "goals", on: true, minutes: 2, days: ALL },
	{ id: "week", on: true, minutes: 2, days: ALL },
	{ id: "today", on: true, minutes: 2, days: ALL },
	// the paper is not printed on Sundays
	{ id: "maeil", on: true, minutes: 4, days: [0, 1, 2, 3, 4, 5] },
	{ id: "ainews", on: true, minutes: 2, days: ALL },
	{ id: "must", on: true, minutes: 1, days: ALL },
	// 글쓰기 · 책 읽기 · 영어는 날마다 한다 (`./do-model.ts` MUST)
	{ id: "write", on: true, minutes: 40, days: ALL },
	// 주제 글: the topic of the day in the 글쓰기 스튜디오, a screen of its own (0.98.0)
	{ id: "topic", on: true, minutes: 15, days: ALL },
	{ id: "plan", on: false, minutes: 40, days: ALL },
	{ id: "read", on: true, minutes: 20, days: ALL },
	{ id: "english", on: true, minutes: 10, days: ALL },
];
export const DEFAULT_MORNING: MorningSettings = { auto: true, startAt: "08:00", steps: DEFAULT_STEPS, book: "", briefOn: true, briefFolder: "11 Toolbox/아침 시작", padOn: false, askWeb: true, readTitle: "", readGoal: 10, readBook: null, readFinished: {}, askWiki: "", heard: [], };

const isStep = (v: unknown): v is StepId => typeof v === "string" && v in PART_OF;

/** Saved settings, made whole: every step once, the saved order kept, 1부 first. */
export function mergeMorning(saved: unknown): MorningSettings {
	const s = (saved && typeof saved === "object" ? saved : {}) as Partial<MorningSettings>;
	const rows = (Array.isArray(s.steps) ? s.steps : []).filter((x, i, all) => isStep(x?.id) && all.findIndex((y) => y?.id === x.id) === i);
	const of = (id: StepId): StepSetting => {
		const d = DEFAULT_STEPS.find((x) => x.id === id)!;
		const x = rows.find((r) => r.id === id);
		return {
			id,
			on: typeof x?.on === "boolean" ? x.on : d.on,
			minutes: clampMinutes(x?.minutes, d.minutes),
			days: Array.isArray(x?.days) ? ALL.filter((n) => x.days.includes(n)) : [...d.days],
		};
	};
	const ids = [...rows.map((r) => r.id), ...DEFAULT_STEPS.map((d) => d.id).filter((id) => !rows.some((r) => r.id === id))];
	// settings saved before 「주제 글」 was a step: it comes right after 글쓰기, not last
	if (!rows.some((r) => r.id === "topic") && rows.some((r) => r.id === "write")) {
		ids.splice(ids.indexOf("topic"), 1);
		ids.splice(ids.indexOf("write") + 1, 0, "topic");
	}
	const str = (v: unknown, d: string) => (typeof v === "string" ? v.trim() : d);
	return {
		auto: s.auto !== false,
		startAt: parseClock(str(s.startAt, "")) === null ? DEFAULT_MORNING.startAt : str(s.startAt, ""),
		steps: ([1, 2] as const).flatMap((p) => ids.filter((id) => PART_OF[id] === p).map(of)),
		book: str(s.book, ""),
		briefOn: s.briefOn !== false,
		briefFolder: str(s.briefFolder, "").replace(/^\/+|\/+$/g, "") || DEFAULT_MORNING.briefFolder,
		padOn: s.padOn === true,
		askWeb: s.askWeb !== false,
		readTitle: str(s.readTitle, "").slice(0, 120),
		readGoal: clampPages(s.readGoal),
		readBook: bookInfo(s.readBook),
		readFinished: datesByKey(s.readFinished),
		askWiki: str(s.askWiki, ""),
		// 0.97 kept the clips watched in the embedded player (with `badClips` beside them): those were not lessons
		heard: "badClips" in s ? [] : ids11(s.heard),
	};
}

const datesByKey = (v: unknown): Record<string, string> =>
	Object.fromEntries(Object.entries(v && typeof v === "object" ? v : {}).filter((x): x is [string, string] => !!x[0] && typeof x[1] === "string" && /^\d{4}-\d{2}-\d{2}$/.test(x[1])));

const ids11 = (v: unknown): string[] => [...new Set((Array.isArray(v) ? v : []).filter((x): x is string => typeof x === "string" && /^[A-Za-z0-9_-]{11}$/.test(x)))];

export function clampPages(v: unknown): number {
	const n = Math.round(Number(v));
	return Number.isFinite(n) && n > 0 ? Math.min(n, 500) : 10;
}

export function clampMinutes(v: unknown, or: number): number {
	const n = Math.round(Number(v));
	return Number.isFinite(n) && n > 0 ? Math.min(n, 180) : or;
}

/** One place up or down, inside its part. */
export function moveStep(steps: StepSetting[], id: StepId, by: -1 | 1): StepSetting[] {
	const out = [...steps];
	const i = out.findIndex((s) => s.id === id);
	const j = i + by;
	if (i < 0 || !out[j] || PART_OF[out[j].id] !== PART_OF[id]) return out;
	[out[i], out[j]] = [out[j], out[i]];
	return out;
}

// ───────────────────────── a day ─────────────────────────

export type SkipWhy = "time" | "need" | "already" | "other";
export interface StepLog {
	state: "done" | "skipped";
	/** Seconds spent. */
	sec: number;
	why?: SkipWhy;
	/** `other`, in the words of the voice call. */
	note?: string;
	/** Done on a voice call and pasted in. */
	spoken?: boolean;
}

export interface MorningDay {
	/** The start screen (or its quiet notice) came up by itself. */
	shown?: boolean;
	mode?: Mode;
	/** Where to go on. */
	at?: StepId;
	/** Put off to the end (the paper was not there yet). */
	later?: StepId[];
	/** Seconds on steps not finished yet. */
	spent?: Partial<Record<StepId, number>>;
	log: Partial<Record<StepId, StepLog>>;
	/** 오늘 꼭 할 일 하나 */
	must?: string;
	/** 책 세 줄 요약 */
	book?: string[];
	/** 책 읽기: which book, and from which page to which. */
	read?: Read;
	/** 글쓰기: the size of the book when the day began and now. */
	wrote?: Wrote;
	/** 글쓰기 「주제 글」: the piece of the day in the 글쓰기 스튜디오. */
	piece?: Piece;
	/** 영어: what was done in each part of the step (`./eng-model.ts`). */
	eng?: EngDay;
	finished?: boolean;
}

export interface Read {
	title: string;
	/** 0 = not said */
	from: number;
	to: number;
	/** 읽은 쪽의 요약 · 내 생각, as typed (any length). */
	sum?: string;
	think?: string;
	/** 원문: passages copied from the book, an empty line between two. */
	quote?: string;
	/** Vault path of the book's 독서 노트, once this day is written in it. */
	note?: string;
}

export interface Piece {
	/** Vault path; "" until the first words are saved. */
	path: string;
	topic: string;
	/** Characters (no spaces) at the first look of the day, and at the last save. */
	start: number;
	now: number;
}

/** One sentence the AI looked at. */
export interface Fix {
	mine: string;
	ok: boolean;
	fixed: string;
	ko: string;
	note: string;
}

export interface EngDay {
	/** Parts passed over today. */
	skip?: string[];
	/** Cards reviewed in this step today, and how many more than the morning's share were asked for. */
	reviewed?: number;
	more?: number;
	/** 오늘의 패턴: the three sentences as typed, and as corrected. */
	mine?: string[];
	fixes?: Fix[];
	/** 구동사: what was typed in each blank, by card id. */
	blanks?: Record<string, string>;
	checked?: boolean;
	/** 듣기: the lesson of the day, or the one gone on to (YouTube id), whether it was heard, sentences made cards. */
	clip?: string;
	heard?: boolean;
	heardCards?: number;
}

export interface Wrote {
	/** Vault path of the manuscript folder. */
	book: string;
	/** Characters of the whole book (as 「책 쓰기」 counts them) at the first look of the day, and at the last save. */
	start: number;
	now: number;
	/** The chapter written in last, for the record. */
	title?: string;
}

/** Days kept in the plugin's data. */
export const KEEP_DAYS = 30;

export function pruneDays(days: Record<string, MorningDay>, today: string): Record<string, MorningDay> {
	const from = addDays(today, -KEEP_DAYS + 1);
	return Object.fromEntries(Object.entries(days).filter(([d]) => /^\d{4}-\d{2}-\d{2}$/.test(d) && d >= from).sort(([a], [b]) => a.localeCompare(b)));
}

/** The steps of `date`, in order. Steps put off come last. */
export function planOf(s: MorningSettings, date: string, mode: Mode, later: StepId[] = []): StepSetting[] {
	const day = weekdayMon0(date);
	const all = s.steps.filter((x) => x.on && x.days.includes(day) && (mode === "all" || PART_OF[x.id] === 1));
	return [...all.filter((x) => !later.includes(x.id)), ...later.flatMap((id) => all.find((x) => x.id === id) ?? [])];
}

/** The step to open: where it stopped, else the first one left; null when nothing is left. */
export function resumeAt(plan: StepSetting[], d: MorningDay): StepId | null {
	if (d.at && plan.some((s) => s.id === d.at) && !d.log[d.at]) return d.at;
	return plan.find((s) => !d.log[s.id])?.id ?? null;
}

/** The step after `id`: the next one left, then any left before it; null = all done. */
export function nextStep(plan: StepSetting[], d: MorningDay, id: StepId): StepId | null {
	const i = plan.findIndex((s) => s.id === id);
	return [...plan.slice(i + 1), ...plan.slice(0, Math.max(0, i))].find((s) => !d.log[s.id])?.id ?? null;
}

/** 「처음부터 다시 보기」: the steps that have a record today, in the order of the plan. */
export function seenSteps(plan: StepSetting[], d: MorningDay): StepSetting[] {
	return plan.filter((s) => d.log[s.id]);
}

const spentOn = (d: MorningDay, id: StepId) => d.log[id]?.sec ?? d.spent?.[id] ?? 0;

/** Seconds left in the plan; a step that ran over counts as nothing left. */
export function secondsLeft(plan: StepSetting[], d: MorningDay): number {
	return plan.reduce((n, s) => n + (d.log[s.id] ? 0 : Math.max(0, s.minutes * 60 - spentOn(d, s.id))), 0);
}
export const totalMinutes = (plan: StepSetting[]) => plan.reduce((n, s) => n + s.minutes, 0);

/**
 * How far through the step now on show, 0…1, for the bar at the top: what the step counts by itself
 * (`own`: slides seen, parts done) or the clock, whichever is further; null when neither says
 * anything (the segment is then drawn whole).
 */
export function stepProgress(x: { own: number | null; spent: number; minutes: number; part: Part }): number | null {
	const clamp = (n: number) => Math.min(1, Math.max(0, n));
	const clock = x.part === 2 && x.minutes > 0 ? clamp(x.spent / (x.minutes * 60)) : null;
	if (x.own === null && clock === null) return null;
	return Math.max(x.own === null ? 0 : clamp(x.own), clock ?? 0);
}

/** Longest gap between two ticks that counts: a sleeping computer is not work. */
const GAP_MS = 90_000;
export const elapsed = (last: number, now: number) => (now > last && now - last <= GAP_MS ? (now - last) / 1000 : 0);

// ───────────────────────── by itself, once a day ─────────────────────────

/** Minutes of `HH:MM`, null when it is not a time. */
export function parseClock(s: string): number | null {
	const m = /^(\d{1,2}):(\d{2})$/.exec(s.trim());
	return m && +m[1] < 24 && +m[2] < 60 ? +m[1] * 60 + +m[2] : null;
}

export interface AutoInput {
	settings: Pick<MorningSettings, "auto" | "startAt">;
	now: Date;
	day: MorningDay | undefined;
	/** The window is in front and visible. */
	visible: boolean;
	/** Something the user is in the middle of: typing, an open window, 집중 모드. */
	busy: boolean;
	/** A phone: a full screen would be in the way of a quick memo. */
	phone: boolean;
}

/** Whether the start screen comes up by itself now, says so quietly, or stays away. */
export function autoStart(x: AutoInput): "open" | "notice" | null {
	const at = parseClock(x.settings.startAt);
	if (!x.settings.auto || at === null || !x.visible) return null;
	if (x.now.getHours() * 60 + x.now.getMinutes() < at) return null;
	if (x.day && (x.day.shown || x.day.mode || x.day.finished || Object.keys(x.day.log).length)) return null;
	return x.busy || x.phone ? "notice" : "open";
}

/** How long after the last key someone still counts as writing. */
export const WRITING_MS = 5 * 60_000;

export const dateOf = (now: Date) => toIsoDate(now);

// ───────────────────────── look ─────────────────────────

/** The light of the room, 1 (before sunrise) … 5 (a bright morning). */
export type Room = 1 | 2 | 3 | 4 | 5;
export const ROOM_OF: Record<StepId, Room> = { vision: 1, goals: 1, week: 2, today: 2, maeil: 3, ainews: 3, must: 3, write: 4, topic: 4, plan: 4, read: 4, english: 4 };
/** Before the first step, and the report. */
export const START_ROOM: Room = 1;
export const END_ROOM: Room = 5;
