/**
 * What the morning says about the calendar, the 업무함, the milestones and the goals. Everything here
 * is read with the parsers the other screens use (Desk 달 파일, Daily Pad, 업무함 건, Pinboard); this
 * file only chooses and orders. The vault's own calendar only: Google Calendar is not connected.
 *
 * Pure module (no Obsidian imports).
 */

import { allocFileOf, dayIndex, type DeskItem, mondayOf, type MonthData, normKey, resolveAlloc } from "../desk/model.ts";
import { addDays, parseBodyLines, type ParsedItem } from "../parser.ts";
import { buildBoard, daysBetween, dday, displayMainProgress, displaySubProgress, fmtGoalValue, type Goal, hiddenEndedSubs, isEnded as goalEnded, visibleSubs } from "../pinboard/model.ts";
import { markerState, type MilestoneMarker } from "../projects/milestone-calendar.ts";
import { sourceDateOf } from "../pending/ops.ts";
import { asSide, lineSide, type ScopeLookup, type Side } from "../side.ts";
import { splitTitle } from "../title.ts";
import { effectiveDue, isEnded, requestIdOf, sortActive, type WorkRequest } from "../work-inbox/model.ts";
import { getSectionContent } from "../writer.ts";

export interface Line {
	title: string;
	detail: string;
	/** `10:00` · `10:00~12:00` · "" */
	time: string;
	kind: "event" | "task";
	side: Side;
	done: boolean;
	/** `#마감` */
	due: boolean;
	/** 업무함 건 of the line, "" when none. */
	request: string;
}
/** Something with a date to keep. */
export interface Due {
	title: string;
	side: Side;
	/** ISO */
	date: string;
	/** Days from today; negative = 지남. */
	left: number;
	from: "업무함" | "마일스톤" | "할 일";
	/** The project of a 마일스톤. */
	project: string;
	request: string;
}
export interface DayLines {
	date: string;
	lines: Line[];
}
export interface Schedule {
	today: { events: Line[]; tasks: Line[] };
	/** 열려 있는 업무함 건, 마감 순. */
	inbox: Due[];
	/** 업무함 건 without a date. */
	undated: number;
	/** Of those, the 회사 ones (absent = none). */
	undatedWork?: number;
	/** The rest of this week, days with something only. */
	week: DayLines[];
	/** 「이번 주」 할 일 not on a day yet. */
	unassigned: Line[];
	overdue: Due[];
	/** 7일 안 마감 (마일스톤은 14일), 오늘 것도. */
	soon: Due[];
}

/** How far back an open line still counts as 밀린 것 here; older ones are for a review. */
export const BACK_DAYS = 14;
export const SOON_DAYS = 7;
export const SOON_MILESTONE_DAYS = 14;

export interface PadText {
	date: string;
	text: string;
}
export interface ScheduleInput {
	today: string;
	months: MonthData[];
	/** Today's Daily Pad and those of the last days. */
	pads: PadText[];
	sections: { today: string; work: string; pending: string };
	requests: WorkRequest[];
	markers: MilestoneMarker[];
	scopeOf?: ScopeLookup;
}

function toLine(it: ParsedItem, side: Side): Line {
	const { title, detail } = splitTitle(it.text);
	return { title, detail, time: it.time, kind: it.kind === "task" ? "task" : "event", side, done: it.status === "done", due: it.tags.includes("마감"), request: requestIdOf(it.fields) };
}
/** Lines to show: tasks and events that were not moved away or let go. */
const live = (it: ParsedItem | null): it is ParsedItem => !!it && (it.kind === "task" || it.kind === "event") && it.status !== "moved" && it.status !== "cancelled" && !it.test;
const open = (it: ParsedItem | null): it is ParsedItem => live(it) && it.kind === "task" && it.status === "scheduled";

function padItems(text: string, section: string): ParsedItem[] {
	const lines = (getSectionContent(text, section) ?? "").split("\n");
	return parseBodyLines(lines, 0, lines.length).filter((l) => l.indent === 0).flatMap((l) => l.item ?? []);
}

/** Early first, lines without a time last, else as written. */
const clockOf = (time: string) => (time ? time.padStart(5, "0") : "~");
/** By code unit, not by locale: a locale puts `~` before the digits, and lines without a time came first. */
const byClock = (a: string, b: string) => (clockOf(a) < clockOf(b) ? -1 : clockOf(a) > clockOf(b) ? 1 : 0);
export const byTime = (a: Line, b: Line) => byClock(a.time, b.time);

export function collectSchedule(x: ScheduleInput): Schedule {
	const { today } = x;
	const days = dayIndex(x.months);
	const sideOf = (it: ParsedItem) => lineSide(it.raw, x.scopeOf);
	const deskDay = (date: string) => (days.get(date) ?? []).map((d) => d.item);
	/** 개인 · 회사 할 일 of a Daily Pad: the 칸 is the side, unless a project says otherwise. */
	const padDay = (p: PadText) =>
		([[x.sections.today, "개인"], [x.sections.work, "회사"]] as const).flatMap(([name, side]) =>
			padItems(p.text, name).map((it) => ({ it, side: it.fields.some(([k]) => k === "project") ? sideOf(it) : (side as Side) })),
		);

	const pad = x.pads.find((p) => p.date === today);
	const now = [...deskDay(today).map((it) => ({ it, side: sideOf(it) })), ...(pad ? padDay(pad) : [])].filter((e) => live(e.it)).map((e) => toLine(e.it, e.side));

	const monday = mondayOf(today);
	const week: DayLines[] = [];
	for (let i = 1; i < 7; i++) {
		const date = addDays(today, i);
		if (mondayOf(date) !== monday) break;
		const lines = deskDay(date).filter(live).map((it) => toLine(it, sideOf(it))).sort(byTime);
		if (lines.length) week.push({ date, lines });
	}
	const alloc: DeskItem[] = x.months.find((m) => m.key === allocFileOf(monday))?.weeks.get(monday)?.alloc ?? [];
	const unassigned = alloc.filter((it) => open(it.item) && resolveAlloc(it, days).state === "unassigned").map((it) => toLine(it.item, sideOf(it.item)));

	// ── 마감과 밀린 것 ──
	const dues: Due[] = [];
	const active = sortActive(x.requests.filter((r) => !isEnded(r.status) && r.status !== "제출"));
	const seen = new Set<string>();
	const add = (d: Omit<Due, "left">) => {
		const keys = [d.request, normKey(d.title)].filter(Boolean);
		if (keys.some((k) => seen.has(k))) return;
		for (const k of keys) seen.add(k);
		dues.push({ ...d, left: daysBetween(today, d.date) });
	};
	for (const r of active) {
		const date = effectiveDue(r);
		// a 매주 건 keeps its last date until the next one comes: that is not late
		if (date && !(r.weekly && date < today)) add({ title: r.title, side: r.side, date, from: "업무함", project: "", request: r.id });
	}
	for (const m of x.markers) if (["overdue", "planned"].includes(markerState(m, today))) add({ title: m.title, side: asSide(m.scope), date: m.date, from: "마일스톤", project: m.projectTitle, request: "" });
	const task = (it: ParsedItem, side: Side, date: string) => add({ title: splitTitle(it.text).title, side, date, from: "할 일", project: "", request: requestIdOf(it.fields) });
	for (let i = BACK_DAYS; i >= 1; i--) {
		const date = addDays(today, -i);
		for (const it of deskDay(date)) if (open(it)) task(it, sideOf(it), date);
		const p = x.pads.find((y) => y.date === date);
		for (const e of p ? padDay(p) : []) if (open(e.it)) task(e.it, e.side, date);
	}
	// 결정 대기: the day it was left, when the line says so. A 후보 is not a 못 한 일.
	for (const it of pad ? padItems(pad.text, x.sections.pending) : [])
		if (open(it) && !it.tags.some((t) => t.endsWith("후보"))) task(it, sideOf(it), sourceDateOf(it.raw) ?? addDays(today, -1));
	for (let i = 0; i <= SOON_DAYS; i++) {
		const date = addDays(today, i);
		for (const it of deskDay(date)) if (open(it) && it.tags.includes("마감")) task(it, sideOf(it), date);
	}
	const near = (a: Due, b: Due) => a.left - b.left || a.title.localeCompare(b.title, "ko");
	const inbox = active.flatMap((r) => dues.filter((d) => d.from === "업무함" && d.request === r.id));
	return {
		today: { events: now.filter((l) => l.kind === "event").sort(byTime), tasks: now.filter((l) => l.kind === "task").sort((a, b) => Number(a.done) - Number(b.done) || byTime(a, b)) },
		inbox,
		undated: active.filter((r) => !r.weekly && !effectiveDue(r)).length,
		undatedWork: active.filter((r) => !r.weekly && !effectiveDue(r) && r.side === "회사").length,
		week,
		unassigned,
		// the latest first: that is the one still worth deciding about this morning
		overdue: dues.filter((d) => d.left < 0).sort((a, b) => Number(b.from === "업무함") - Number(a.from === "업무함") || b.left - a.left),
		soon: dues.filter((d) => d.left >= 0 && d.left <= (d.from === "마일스톤" ? SOON_MILESTONE_DAYS : SOON_DAYS)).sort(near),
	};
}

// ───────────────────────── 개인 / 회사 업무 ─────────────────────────

/**
 * One side of a schedule. The morning is about the person's own things; 회사 일 is kept apart as
 * plain tasks to get done (2026-12-25: 「회사업무는 별도로 회사업무 관리로 보이게」).
 */
export function scheduleOf(s: Schedule, side: Side): Schedule {
	const keep = <T extends { side: Side }>(xs: readonly T[]) => xs.filter((x) => x.side === side);
	const work = s.undatedWork ?? 0;
	return {
		today: { events: keep(s.today.events), tasks: keep(s.today.tasks) },
		inbox: keep(s.inbox),
		undated: side === "회사" ? work : Math.max(0, s.undated - work),
		undatedWork: side === "회사" ? work : 0,
		week: s.week.map((d) => ({ date: d.date, lines: keep(d.lines) })).filter((d) => d.lines.length),
		unassigned: keep(s.unassigned),
		overdue: keep(s.overdue),
		soon: keep(s.soon),
	};
}

/** A 회사 업무 row: a title and when, nothing else. */
export interface WorkRow {
	title: string;
	/** ISO day it is for or due, "" = no day. */
	date: string;
	/** `10:00`, "" without one. */
	time: string;
	/** Days from today; null without a day. */
	left: number | null;
	done: boolean;
}
export type WorkPart = "today" | "week" | "dues";

/**
 * The 회사 업무 of one screen, each thing once: 오늘 (today's lines and the open 업무함 건),
 * 이번 주 (the rest of the week and what has no day yet), 마감 (밀린 것 and 가까운 것).
 * Late first, then by day, things without a day last.
 */
export function workRows(s: Schedule, part: WorkPart, today: string): WorkRow[] {
	const w = scheduleOf(s, "회사");
	const line = (l: Line, date: string, left: number | null): WorkRow => ({ title: l.title, date, time: l.time, left, done: l.done });
	const due = (d: Due): WorkRow => ({ title: d.project ? `${d.title} (${d.project})` : d.title, date: d.date, time: "", left: d.left, done: false });
	const rows: WorkRow[] =
		part === "today"
			? [...[...w.today.events, ...w.today.tasks].map((l) => line(l, today, 0)), ...w.inbox.map(due)]
			: part === "week"
				? [...w.week.flatMap((d) => d.lines.map((l) => line(l, d.date, daysBetween(today, d.date)))), ...w.unassigned.map((l) => line(l, "", null))]
				: [...w.overdue, ...w.soon].map(due);
	const seen = new Set<string>();
	const once = rows.filter((r) => {
		const k = normKey(r.title);
		if (seen.has(k)) return false;
		seen.add(k);
		return true;
	});
	const at = (r: WorkRow) => (r.left === null ? 1e6 : r.left);
	return once
		.map((r, i) => ({ r, i }))
		.sort((a, b) => Number(a.r.done) - Number(b.r.done) || at(a.r) - at(b.r) || byClock(a.r.time, b.r.time) || a.i - b.i)
		.map((x) => x.r);
}

/** For the folded heading: how many in all, due today, and late (things done are not counted as due). */
export function workCount(rows: readonly WorkRow[]): { all: number; today: number; late: number } {
	const open = rows.filter((r) => !r.done);
	return { all: rows.length, today: open.filter((r) => r.left === 0).length, late: open.filter((r) => r.left !== null && r.left < 0).length };
}

// ───────────────────────── goals ─────────────────────────

export interface GoalLine {
	title: string;
	/** As people read it: `1,200명`. "" = not written. */
	now: string;
	target: string;
	due: string;
	/** `D-12` · `D-DAY` · `D+3`, "" without a date. */
	dday: string;
	/** 0–100, null = nothing to count. */
	percent: number | null;
}
export interface GoalCard extends GoalLine {
	side: Side;
	paused: boolean;
	subs: GoalLine[];
	path: string;
}

const unitText = (v: string, g: Goal) => {
	const t = fmtGoalValue(v, g.measure);
	return t && g.measure === "metric" ? `${t}${g.unit}` : t;
};
const dueText = (due: string, today: string) => (due ? dday(due, today).big : "");

/**
 * The goals of the morning are the person's own: a 회사 goal (`scope: 회사` in the goal note) is left out,
 * whatever the 개인 / 회사 switch says (2026-12-25: 「아침 보기에서는 목표 중에 회사 목표는 안 보여주도록」).
 */
export const ownGoals = (cards: readonly GoalCard[]): GoalCard[] => cards.filter((c) => c.side !== "회사");

/** Goals still going, as the Pinboard orders them. `goals` with project progress already applied. */
export function collectGoals(goals: Goal[], today: string): GoalCard[] {
	const ended = new Set(goals.filter((g) => g.type === "main-goal" && goalEnded(g.status)).map((g) => g.id));
	const board = buildBoard(goals.filter((g) => !(g.type === "main-goal" ? ended.has(g.id) : ended.has(g.parent))));
	const hidden = hiddenEndedSubs(board, false);
	const line = (g: Goal, p: number | null): GoalLine => {
		const target = unitText(g.target, g);
		// an 이정표 is there or not: 0% says nothing
		const percent = p === null || (g.measure === "milestone" && g.progressSource !== "projects") ? null : Math.round(p);
		return { title: g.title, now: unitText(g.current, g), target: target === g.title ? "" : target, due: g.due, dday: dueText(g.due, today), percent };
	};
	return board.cards.map((c) => ({
		...line(c.main, displayMainProgress(c.main, c.subs).progress),
		side: asSide(c.main.scope),
		paused: c.main.status === "paused",
		subs: visibleSubs(c, hidden).map((s) => line(s, displaySubProgress(s))),
		path: c.main.path,
	}));
}
