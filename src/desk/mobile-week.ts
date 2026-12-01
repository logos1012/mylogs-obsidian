/**
 * Phone Desk Calendar 주 보기 (계획 「할 일의 레벨」): every piece of work in one week.
 *
 *   아직 날짜 없는 일   이번 주 할 일 without a date · 인박스 (no week yet) · 진행 중 프로젝트의 날짜 없는 할 일
 *                  (long-press and drop on a day, or tap → which day)
 *   월 … 일        the desktop day cell (◆, events, dated tasks: project tasks included) and that
 *                  day's Daily Pad 「오늘 할 일」 (checked there; it stays the Daily Pad's line)
 *
 * The month level (흐름 · 달력) shows milestones · events · #마감; this is where all tasks are.
 * Reached from a week card in `./mobile.ts`.
 */

import { renderRequestBadge } from "../work-inbox/badge.ts";
import { requestIdInLine } from "../work-inbox/model.ts";
import { splitTitle } from "../title.ts";
import { hoverCard } from "../ui/hovercard.ts";
import { setIcon } from "obsidian";
import type { Side } from "../side.ts";
import { addDays } from "../parser.ts";
import { tip } from "../ui/tip.ts";
import { actionSheet, type SheetAction } from "../ui/mobile.ts";
import { isoWeekNo, type DeskItem } from "./model.ts";
import { dayLabel, type DeskTarget } from "./mobile-targets.ts";
import type { DeskMobileHost } from "./mobile.ts";
import { type ProjectTask, taskLabel } from "../projects/tasks.ts";
import { touchDrag } from "./touch-drag.ts";

/** A Daily Pad 「개인 할 일」 / 「회사 할 일」 line of one day. */
export interface PadTask {
	index: number;
	line: string;
	text: string;
	done: boolean;
	/** The section it is written in (its side). */
	section: string;
	side: Side;
}

import type { BacklogGroup } from "../projects/backlog.ts";
export type { BacklogGroup };

/** Month level (Desk 월 보기, 「할 일」 off): events, timed tasks (appointments) and #마감. Milestones are drawn separately. */
export function monthLevel(it: DeskItem, showTasks: boolean): boolean {
	if (it.item.kind === "event") return true;
	if (it.item.kind !== "task") return false;
	return showTasks || !!it.item.time || it.item.tags.includes("마감");
}

/** A day's Daily Pad 「오늘 할 일」 under its day cell (주 보기, phone and desktop). */
export function appendPadTasks(cell: HTMLElement, tasks: PadTask[], toggle: (t: PadTask) => void): void {
	if (!tasks.length) return;
	cell.removeClass("dc-blank");
	// The day's own list: Daily Pad 할 일 follow the Desk lines without a separate box (2026-11-30).
	const ul = cell.querySelector<HTMLElement>(":scope > ul.dc-items") ?? cell.createEl("ul", { cls: "dc-items" });
	for (const t of tasks) {
		const li = ul.createEl("li", { cls: `dc-it dc-k-task dc-s-${t.done ? "done" : "scheduled"} is-pad${t.side === "회사" ? " is-work" : ""}` });
		const sym = li.createSpan({ cls: "dc-sym is-clickable", attr: { role: "checkbox", "aria-checked": String(t.done), tabindex: "0" } });
		// 제목만 한 줄; the whole line on hover (`제목 — 세부`, 2026-11-30).
		const parts = splitTitle(t.text);
		const body = li.createSpan({ cls: "dc-body" });
		body.createSpan({ cls: "dc-txt", text: parts.title });
		renderRequestBadge(body, [["request", requestIdInLine(t.line)]], "dc-req");
		if (/(^|\s)#마감(?=\s|$)/.test(t.line)) body.createSpan({ cls: "dc-meta" }).createSpan({ cls: "dc-tag mylogs-due", text: "마감" });
		if (parts.detail) li.addClass("has-detail");
		hoverCard(li, () => ({ title: parts.title, detail: parts.detail, rows: [["자리", `Daily Pad ${t.side === "회사" ? "회사" : "개인"} 할 일 (Desk 칸에는 없고 Daily Pad에 있어요)`]] }));
		sym.addEventListener("click", (e) => {
			e.stopPropagation();
			li.addClass("is-pending");
			toggle(t);
		});
	}
}

type Loose =
	| { kind: "alloc"; it: DeskItem }
	| { kind: "during"; it: DeskItem }
	| { kind: "project"; task: ProjectTask; project: string };

function looseText(x: Loose): string {
	return x.kind === "project" ? taskLabel(x.task) : x.it.item.text;
}

/** Drop / pick a day for an unassigned item: the same writes as the desktop and project screens. */
async function assign(h: DeskMobileHost, x: Loose, iso: string): Promise<void> {
	if (x.kind === "alloc") await h.move({ op: "assignDay", iso, label: "", sub: "", icon: "" } as DeskTarget, x.it);
	else if (x.kind === "during" && h.isOpenEvent(x.it)) await h.assignEventToDay(x.it, iso);
	else if (x.kind === "during") await h.assignDuringToDay(x.it, iso);
	else await h.scheduleProjectTask(x.task, iso);
}

export interface WeekState {
	week: string;
	seq: number;
}

/** The week screen under the header (`root` is already cleared and has the header). */
export function renderWeekScreen(h: DeskMobileHost, root: HTMLElement, w: WeekState, today: string, back: () => void, go: (monday: string) => void, wire: (ul: HTMLElement | null, items: DeskItem[]) => void): void {
	const monday = w.week;
	const sunday = addDays(monday, 6);
	const seq = ++w.seq;
	const bar = root.createDiv({ cls: "dc-wk-bar" });
	const backBtn = bar.createEl("button", { cls: "dc-wk-back", attr: { type: "button", "aria-label": "달로 돌아가기" } });
	setIcon(backBtn.createSpan(), "chevron-left");
	backBtn.createSpan({ text: "달" });
	backBtn.addEventListener("click", back);
	const nav = bar.createDiv({ cls: "dc-wk-nav" });
	const prev = nav.createEl("button", { cls: "dc-wk-arrow", attr: { type: "button", "aria-label": "이전 주" } });
	setIcon(prev, "chevron-left");
	prev.addEventListener("click", () => go(addDays(monday, -7)));
	const title = nav.createDiv({ cls: "dc-wk-title" });
	title.createSpan({ cls: "dc-wk-no", text: `W${String(isoWeekNo(monday)).padStart(2, "0")}` });
	title.createSpan({ text: `${+monday.slice(5, 7)}/${+monday.slice(8, 10)} – ${+sunday.slice(5, 7)}/${+sunday.slice(8, 10)}` });
	const next = nav.createEl("button", { cls: "dc-wk-arrow", attr: { type: "button", "aria-label": "다음 주" } });
	setIcon(next, "chevron-right");
	next.addEventListener("click", () => go(addDays(monday, 7)));

	const loose = root.createDiv({ cls: "dc-wk-loose" });
	const lhead = loose.createDiv({ cls: "dc-m-sec-title", text: "아직 날짜 없는 일" });
	tip(lhead, "길게 눌러 아래 날짜에 놓으면 그날로 배정돼요. 눌러서 날짜를 골라도 돼요.");
	const looseBody = loose.createDiv({ cls: "dc-wk-loose-body" });

	const days = Array.from({ length: 7 }, (_, i) => addDays(monday, i));
	const dayBoxes = new Map<string, HTMLElement>();
	for (const iso of days) {
		const box = root.createDiv({ cls: "dc-m-cell dc-wk-day", attr: { "data-iso": iso } });
		h.renderDayCell(box, iso);
		// A week crosses months: its other-month days are part of it here (the grid hides them).
		box.querySelector(".dc-out")?.removeClass("dc-out");
		wire(box.querySelector<HTMLElement>(".dc-items"), h.dayItems(iso));
		dayBoxes.set(iso, box);
	}

	const dropTo = (x: Loose) => (target: HTMLElement) => {
		const iso = target.getAttr("data-iso");
		if (iso) void assign(h, x, iso);
	};
	const pickDay = (x: Loose) => {
		const actions: SheetAction[] = days.map((iso) => ({ label: dayLabel(iso), sub: iso === today ? "오늘" : "", icon: "calendar-check", run: () => assign(h, x, iso) }));
		void actionSheet(h.app, looseText(x), actions);
	};
	const looseItem = (ul: HTMLElement, x: Loose, sub?: string) => {
		const li = ul.createEl("li", { cls: "dc-wk-loose-it" });
		li.createSpan({ cls: "dc-wk-loose-sym" });
		li.createSpan({ cls: "dc-wk-loose-t", text: looseText(x) });
		if (sub) li.createSpan({ cls: "dc-wk-loose-sub", text: sub });
		li.addEventListener("click", () => pickDay(x));
		touchDrag(h.contentEl, li, looseText(x), ".dc-wk-day", dropTo(x));
	};
	const group = (label: string, items: Loose[], hint?: string) => {
		if (!items.length) return;
		const g = looseBody.createDiv({ cls: "dc-wk-loose-group" });
		const gh = g.createDiv({ cls: "dc-wk-loose-label", text: `${label} ${items.length}` });
		if (hint) tip(gh, hint);
		const ul = g.createEl("ul");
		for (const x of items) looseItem(ul, x);
	};

	const alloc = h.allocItems(monday).filter((it) => h.isOpenTask(it) && !it.assign.length);
	group("이번 주 할 일", alloc.map((it) => ({ kind: "alloc" as const, it })), "이번 주에 하기로 한 일 중 날짜를 아직 정하지 않은 일");
	// 인박스 = not in any week yet (a task in a week shows once, as 이번 주 할 일).
	// 인박스 일정 too: dropped on a day, it goes straight there (no 이번 주 할 일 step).
	const during = h.duringItems().filter((it) => (h.isOpenTask(it) && !it.item.assignWeek.length) || h.isOpenEvent(it));
	group("인박스", during.map((it) => ({ kind: "during" as const, it })), "이달 안에 할 일·일정, 아직 날짜를 정하지 않은 것. 할 일은 이번 주 할 일을 거쳐, 일정은 바로 그날로 배정돼요");
	const projectsBox = looseBody.createDiv({ cls: "dc-wk-loose-projects" });
	projectsBox.createDiv({ cls: "dc-m-muted", text: "프로젝트 할 일 불러오는 중…" });

	// Async parts: project backlog and each day's Daily Pad.
	void (async () => {
		const groups = await h.projectBacklog();
		if (seq !== w.seq) return;
		projectsBox.empty();
		for (const g of groups) {
			if (!g.tasks.length) continue;
			const el = projectsBox.createDiv({ cls: "dc-wk-loose-group" });
			tip(el.createDiv({ cls: "dc-wk-loose-label", text: `${g.project} ${g.tasks.length}` }), "프로젝트에서 만든, 날짜가 아직 없는 할 일");
			const ul = el.createEl("ul");
			for (const t of g.tasks) looseItem(ul, { kind: "project", task: t, project: g.project });
		}
		if (!looseBody.querySelector(".dc-wk-loose-it")) looseBody.createDiv({ cls: "dc-m-muted", text: "모두 날짜가 정해졌어요" });
	})();
	void (async () => {
		for (const iso of days) {
			const tasks = await h.padTasks(iso);
			if (seq !== w.seq) return;
			if (!tasks.length) continue;
			const box = dayBoxes.get(iso)!;
			appendPadTasks(box.querySelector<HTMLElement>(".dc-day") ?? box, tasks, (pt) => void h.togglePadTask(iso, pt));
		}
	})();
}
