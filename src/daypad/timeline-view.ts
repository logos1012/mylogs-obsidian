import { renderRequestBadge } from "../work-inbox/badge.ts";
import { Menu, Platform, setIcon } from "obsidian";
import type { ParsedItem } from "../parser.ts";
import { splitTitle } from "../title.ts";
import { blockLength, DEFAULT_MINUTES, fmtMinutes, layoutColumns, rangeText, snapMinutes, SNAP, type TimeRange } from "../timeline.ts";
import { hoverCard, hideHoverCard } from "../ui/hovercard.ts";
import { itemHover } from "../ui/item-hover.ts";
import { tip } from "../ui/tip.ts";
import { PAD_DRAG_MIME, type PadDrag } from "./drag.ts";

/**
 * Daily Pad 시간표 (일 보기, 2026-11-30). Lines with a leading time are blocks on an hour grid;
 * open tasks without one wait in 「시간 미정」. Drag a task (from here or from the lists) onto an
 * hour to give it a time; drag a block to move it; drag its bottom edge to change the end. Each
 * write puts the time at the front of the line where it lives (Desk Calendar day line or Daily Pad
 * 할 일 line). Desktop drag; the phone shows the grid read-only.
 */

export interface TimelineEntry {
	item: ParsedItem;
	time: TimeRange | null;
	drag: PadDrag;
	/** Where the line lives: shown on hover. */
	where: string;
	work: boolean;
}

export interface TimelineHost {
	date: string;
	today: string;
	getDrag(): PadDrag | null;
	startDrag(e: DragEvent, d: PadDrag, el: HTMLElement): void;
	endDrag(el: HTMLElement): void;
	/** Write `time` ("" removes it) on the line behind `d`. */
	setTime(d: PadDrag, time: string): Promise<void>;
}

/** 30분 칸에도 시각·제목이 한 줄로 들어가도록 넓힌 1시간 높이 (2026-11-30: 44 → 60). */
const HOUR_PX = 60;
/** 이 길이 이하 블록은 시각과 제목을 한 줄에 놓는다. */
const SHORT_MINUTES = 45;
const FIRST_HOUR = 7;
const LAST_HOUR = 24;

export class DayTimeline {
	private gridEl: HTMLElement | null = null;
	private ghost: HTMLElement | null = null;
	private startHour = FIRST_HOUR;
	/** Minutes between a grabbed block's top and the pointer (keeps the block under the mouse). */
	private grabOffset = 0;
	/** Length of what is being dragged (minutes). */
	private dragLen = DEFAULT_MINUTES;
	private nowTimer = 0;

	constructor(private host: TimelineHost) {}

	destroy(): void {
		window.clearInterval(this.nowTimer);
	}

	render(el: HTMLElement, entries: TimelineEntry[]): void {
		window.clearInterval(this.nowTimer);
		el.empty();
		const timed = entries.filter((e) => e.time);
		const loose = entries.filter((e) => !e.time && e.item.kind === "task" && e.item.status === "scheduled");
		const head = el.createDiv({ cls: "ml-panel-head" });
		const titles = head.createDiv({ cls: "ml-panel-titles" });
		tip(titles.createEl("h3", { cls: "ml-panel-title", text: "시간표" }), "할 일을 시간 칸에 끌어 놓으면 그 줄 맨 앞에 시각이 적혀요 · 블록을 끌어 옮기고, 아래 끝을 끌어 길이를 바꿔요");
		const total = timed.reduce((n, e) => n + (e.item.kind === "task" ? blockLength(e.time!) : 0), 0);
		if (total) titles.createSpan({ cls: "ml-tl-sum", text: `할 일 ${Math.floor(total / 60)}시간${total % 60 ? ` ${total % 60}분` : ""}` });

		// 시간 미정
		const un = el.createDiv({ cls: "ml-tl-loose" });
		const lh = un.createDiv({ cls: "ml-tl-loose-head" });
		lh.createSpan({ text: "시간 미정" });
		lh.createSpan({ cls: "ml-tl-count", text: String(loose.length) });
		if (!loose.length) un.createDiv({ cls: "ml-tl-loose-empty", text: "모든 할 일에 시간이 있어요" });
		const ul = un.createEl("ul");
		for (const e of loose) {
			const li = ul.createEl("li", { cls: `ml-tl-chip${e.work ? " is-work" : ""}`, text: splitTitle(e.item.text).title });
			hoverCard(li, () => itemHover(e.item, [["자리", e.where]]));
			this.dragSource(li, e);
		}

		// grid
		const earliest = Math.min(...timed.map((e) => e.time!.start), FIRST_HOUR * 60);
		this.startHour = Math.max(0, Math.min(FIRST_HOUR, Math.floor(earliest / 60)));
		const hours = LAST_HOUR - this.startHour;
		const scroll = el.createDiv({ cls: "ml-tl-scroll" });
		const grid = scroll.createDiv({ cls: "ml-tl-grid" });
		grid.style.height = `${hours * HOUR_PX}px`;
		grid.style.setProperty("--ml-tl-hour", `${HOUR_PX}px`);
		this.gridEl = grid;
		for (let h = 0; h < hours; h++) {
			const row = grid.createDiv({ cls: "ml-tl-hour" });
			row.style.top = `${h * HOUR_PX}px`;
			row.createSpan({ cls: "ml-tl-hl", text: `${String(this.startHour + h).padStart(2, "0")}:00` });
		}
		const lane = grid.createDiv({ cls: "ml-tl-lane" });
		const cols = layoutColumns(timed.map((e) => e.time!));
		timed.forEach((e, i) => this.block(lane, e, cols[i]));
		this.dropZone(grid, lane);
		if (this.host.date === this.host.today) {
			const now = lane.createDiv({ cls: "ml-tl-now" });
			const place = () => {
				const d = new Date();
				const m = d.getHours() * 60 + d.getMinutes();
				now.style.top = `${this.y(m)}px`;
				now.toggle(m >= this.startHour * 60);
			};
			place();
			this.nowTimer = window.setInterval(place, 60_000);
		}
		// Open at the current hour (or the first block).
		window.requestAnimationFrame(() => {
			const d = new Date();
			const focus = this.host.date === this.host.today ? d.getHours() * 60 + d.getMinutes() - 60 : (timed[0]?.time?.start ?? 9 * 60) - 30;
			scroll.scrollTop = Math.max(0, this.y(focus));
		});
	}

	private y(min: number): number {
		return ((min - this.startHour * 60) / 60) * HOUR_PX;
	}

	private minuteAt(clientY: number): number {
		const y = clientY - this.gridEl!.getBoundingClientRect().top;
		return this.startHour * 60 + (y / HOUR_PX) * 60;
	}

	private block(lane: HTMLElement, e: TimelineEntry, c: { col: number; cols: number }): void {
		const t = e.time!;
		const len = blockLength(t);
		const kind = e.item.kind === "task" ? "task" : "event";
		const b = lane.createDiv({ cls: `ml-tl-block is-${kind} s-${e.item.status}${e.work ? " is-work" : ""}${t.end === null ? " is-open-end" : ""}` });
		b.style.top = `${this.y(t.start)}px`;
		b.style.height = `${Math.max(18, (len / 60) * HOUR_PX - 2)}px`;
		b.toggleClass("is-short", len <= SHORT_MINUTES);
		b.style.left = `calc(${(c.col / c.cols) * 100}% + 1px)`;
		b.style.width = `calc(${100 / c.cols}% - 3px)`;
		const tm = b.createDiv({ cls: "ml-tl-bt" });
		tm.setText(t.end === null ? fmtMinutes(t.start) : `${fmtMinutes(t.start)}–${fmtMinutes(t.end)}`);
		const bn = b.createDiv({ cls: "ml-tl-bn", text: splitTitle(e.item.text).title });
		renderRequestBadge(bn, e.item.fields, "ml-req");
		hoverCard(b, () => (this.host.getDrag() ? null : itemHover(e.item, [["자리", e.where]])));
		if (Platform.isMobile) return;
		this.dragSource(b, e);
		b.addEventListener("contextmenu", (ev) => {
			ev.preventDefault();
			const m = new Menu();
			m.addItem((i) => i.setTitle("시간 빼기").setIcon("clock-off").onClick(() => void this.host.setTime(e.drag, "")));
			m.addItem((i) => i.setTitle("30분 늘리기").setIcon("plus").onClick(() => void this.host.setTime(e.drag, rangeText(t.start, t.start + len + SNAP))));
			if (len > SNAP) m.addItem((i) => i.setTitle("30분 줄이기").setIcon("minus").onClick(() => void this.host.setTime(e.drag, rangeText(t.start, t.start + len - SNAP))));
			m.showAtMouseEvent(ev);
		});
		// Bottom edge: change the end.
		const h = b.createDiv({ cls: "ml-tl-resize", attr: { "aria-label": "끝나는 시각 바꾸기" } });
		h.addEventListener("pointerdown", (pe) => {
			pe.preventDefault();
			pe.stopPropagation();
			hideHoverCard();
			b.draggable = false;
			b.addClass("is-resizing");
			h.setPointerCapture(pe.pointerId);
			let end = t.start + len;
			const move = (me: PointerEvent) => {
				end = Math.max(t.start + SNAP, snapMinutes(this.minuteAt(me.clientY)));
				b.style.height = `${Math.max(18, ((end - t.start) / 60) * HOUR_PX - 2)}px`;
				b.toggleClass("is-short", end - t.start <= SHORT_MINUTES);
				tm.setText(`${fmtMinutes(t.start)}–${fmtMinutes(end)}`);
			};
			const up = () => {
				h.removeEventListener("pointermove", move);
				h.removeEventListener("pointerup", up);
				b.removeClass("is-resizing");
				b.draggable = true;
				if (end !== t.start + len || t.end === null) void this.host.setTime(e.drag, rangeText(t.start, end));
			};
			h.addEventListener("pointermove", move);
			h.addEventListener("pointerup", up);
		});
	}

	private dragSource(el: HTMLElement, e: TimelineEntry): void {
		if (Platform.isMobile) return;
		el.draggable = true;
		el.addEventListener("dragstart", (ev) => {
			hideHoverCard();
			this.dragLen = e.time ? blockLength(e.time) : DEFAULT_MINUTES;
			this.grabOffset = e.time && this.gridEl?.contains(el) ? Math.max(0, this.minuteAt(ev.clientY) - e.time.start) : 0;
			this.host.startDrag(ev, e.drag, el);
		});
		el.addEventListener("dragend", () => {
			this.clearGhost();
			this.host.endDrag(el);
		});
	}

	private dropZone(grid: HTMLElement, lane: HTMLElement): void {
		const startAt = (ev: DragEvent) => Math.max(this.startHour * 60, snapMinutes(this.minuteAt(ev.clientY) - this.grabOffset));
		grid.addEventListener("dragover", (ev) => {
			if (!this.host.getDrag() || !ev.dataTransfer?.types.includes(PAD_DRAG_MIME)) return;
			ev.preventDefault();
			if (ev.dataTransfer) ev.dataTransfer.dropEffect = "move";
			const s = startAt(ev);
			if (!this.ghost) this.ghost = lane.createDiv({ cls: "ml-tl-ghost" });
			this.ghost.style.top = `${this.y(s)}px`;
			this.ghost.style.height = `${(this.dragLen / 60) * HOUR_PX - 2}px`;
			this.ghost.setText(`${fmtMinutes(s)}–${fmtMinutes(s + this.dragLen)}`);
		});
		grid.addEventListener("dragleave", (ev) => {
			if (!grid.contains(ev.relatedTarget as Node | null)) this.clearGhost();
		});
		grid.addEventListener("drop", (ev) => {
			const d = this.host.getDrag();
			this.clearGhost();
			if (!d) return;
			ev.preventDefault();
			ev.stopPropagation();
			const s = startAt(ev);
			const len = this.dragLen;
			this.grabOffset = 0;
			void this.host.setTime(d, rangeText(s, s + len));
		});
	}

	private clearGhost(): void {
		this.ghost?.remove();
		this.ghost = null;
	}
}

/** The header toggle of the 시간표 (show / hide). */
export function timelineToggle(parent: HTMLElement, shown: boolean, onClick: () => void): HTMLElement {
	const b = parent.createEl("button", { cls: `ml-btn ml-btn-ghost ml-tl-toggle${shown ? " is-active" : ""}`, attr: { type: "button", "aria-pressed": String(shown) } });
	setIcon(b.createSpan({ cls: "ml-tl-toggle-ic" }), "calendar-clock");
	b.createSpan({ text: "시간표" });
	tip(b, shown ? "시간표를 숨겨요" : "시간표를 보여요 (구글 캘린더 일 보기처럼)");
	b.addEventListener("click", onClick);
	return b;
}
