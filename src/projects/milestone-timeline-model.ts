/** Pure parts of the 마일스톤 타임라인 (`milestone-timeline.ts`): dates, states, labels, linked dots. */
import type { Milestone } from "./milestones.ts";
import { calendarStateOf, linkedRows } from "./milestone-links.ts";
import type { ProjectTask } from "./tasks.ts";

export type MarkState = "done" | "overdue" | "soon" | "planned" | "undated";

export const DAY = 86_400_000;
export const dayNum = (iso: string): number => Math.round(Date.parse(`${iso}T00:00:00Z`) / DAY);
export const isoOf = (n: number): string => new Date(n * DAY).toISOString().slice(0, 10);

/** A marker's state: 달성 / 지남 / 2주 안 / 예정 / 날짜 없음. */
export function markState(m: Pick<Milestone, "done" | "due">, today: string, reached = false): MarkState {
	if (m.done || reached) return "done";
	if (!m.due) return "undated";
	if (m.due < today) return "overdue";
	return dayNum(m.due) - dayNum(today) <= 14 ? "soon" : "planned";
}

/**
 * The chart's row order: by 목표일 (earliest on top), like a Gantt chart. Items on the same day keep
 * the hub's order; items with no 목표일 go last, in the hub's order. The hub and the list keep theirs.
 */
export function byDue<T extends Pick<Milestone, "due">>(items: T[]): T[] {
	return items
		.map((it, i) => ({ it, i }))
		.sort((a, b) => (a.it.due && b.it.due ? a.it.due.localeCompare(b.it.due) : a.it.due ? -1 : b.it.due ? 1 : 0) || a.i - b.i)
		.map((x) => x.it);
}

/** `D-3`, `오늘`, `5일 지남`, `✓`. */
export function dueLabel(m: Pick<Milestone, "done" | "due">, today: string, reached = false): string {
	if (m.done || reached) return "✓";
	if (!m.due) return "날짜 없음";
	const d = dayNum(m.due) - dayNum(today);
	return d === 0 ? "오늘" : d > 0 ? `D-${d}` : `${-d}일 지남`;
}

/** At most `max` characters (a title is cut with 「…」; the hover shows it whole). */
export function shortLabel(text: string, max = 16): string {
	let t = text.replace(/\s+/g, " ").trim().replace(/\s+—\s+.*$/, "");
	// 「제목: 세부」 — the part before the colon is the title when it says enough.
	const colon = /^(.{4,}?):\s/.exec(t);
	if (colon) t = colon[1];
	return [...t].length > max ? [...t].slice(0, max - 1).join("").trimEnd() + "…" : t;
}

export interface TaskDot { date: string; title: string; state: ProjectTask["state"] }

/** The dated calendar copies of the 할 일 linked to 마일스톤 `ms` (its 묶음 and their 하위 할 일). */
export function linkedDots(hubText: string, tasks: ProjectTask[], ms: string | undefined): { dots: TaskDot[]; undated: number } {
	const rows = linkedRows(hubText, ms);
	const ids = new Set<string>();
	for (const r of rows) {
		if (r.id) ids.add(r.id);
		for (const c of r.children) if (c.id) ids.add(c.id);
	}
	const dots: TaskDot[] = [];
	let undated = 0;
	const state = calendarStateOf(tasks);
	for (const id of ids) {
		const copies = tasks.filter((t) => t.kind !== "hub" && t.id === id && t.state !== "moved");
		const dated = copies.filter((t) => t.date);
		if (dated.length) for (const t of dated) dots.push({ date: t.date!, title: t.title, state: t.state });
		else if (state(id) !== "cancelled") undated++;
	}
	return { dots: dots.sort((a, b) => a.date.localeCompare(b.date)), undated };
}

/** The days to show: every date on the chart (and today, and the project start) with a margin. */
export function timelineRange(dates: string[], today: string, started?: string): { from: number; to: number } {
	const all = [...dates, today, ...(started ? [started] : [])].map(dayNum);
	return { from: Math.min(...all) - 10, to: Math.max(...all) + 24 };
}

