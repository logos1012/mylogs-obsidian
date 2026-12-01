/**
 * 마일스톤 타임라인 (2026-11-30, OmniPlan 같은 보기): the hub's 마일스톤 and 성과 지표 on one time
 * axis that zooms in and out. Two lanes, told apart by shape and colour:
 *  - ◆ 마일스톤 — the diamond on its 목표일, a thin span from where the work starts (its earliest
 *    linked 할 일, else the previous 마일스톤, else the project start), and its linked 할 일 as dots.
 *  - ◎ 성과 지표 — a ring on its 목표일 with the current / target value.
 * Rows go by 목표일 (earliest on top; no 목표일 last) — the hub's own order is kept in the file and the list.
 * Long titles are cut in the label column and next to the marker; the hover shows the whole line.
 * A marker can be dragged to another day (desktop); the save is the list's own `edit` (fields kept).
 */
import { Menu, Platform } from "obsidian";
import { tip } from "../ui/tip.ts";
import { metricMeasure, milestoneKind, type Milestone } from "./milestones.ts";
import type { ProjectTask } from "./tasks.ts";
import { byDue, DAY, dayNum, dueLabel, isoOf, linkedDots, markState, shortLabel, timelineRange, type TaskDot } from "./milestone-timeline-model.ts";

export interface TimelineCallbacks {
	readOnly: boolean;
	/** Move a 마일스톤 / 성과 지표 to another 목표일 (the list's `edit`, every field kept). */
	setDue: (item: Milestone, due: string) => void;
	toggleDone: (item: Milestone) => void;
	edit: (item: Milestone) => void;
	/** Draw the section again (전체 화면 on / off). */
	repaint: () => void;
}

export interface TimelineState {
	/** Pixels per day. */
	zoom?: number;
	scrollLeft?: number;
	/** Zoom / scroll of the 전체 화면 overlay (its own, so closing it leaves the page as it was). */
	fullView?: TimelineState;
}

type TimelineInput = { key: string; items: Milestone[]; today: string; started?: string; hubText?: string; tasks?: ProjectTask[]; state: TimelineState; cb: TimelineCallbacks };

/**
 * The open 전체 화면 overlay (one at a time). It lives apart from the page: the page may redraw
 * underneath (a save, a resize) and the overlay is then drawn again with the new data.
 */
let overlay: { key: string; el: HTMLElement; redraw: (o: TimelineInput) => void; off: () => void } | null = null;
export function closeMilestoneTimelineOverlay(): void {
	closeOverlay();
}
function closeOverlay(): void {
	overlay?.off();
	overlay?.el.remove();
	overlay = null;
}

function openOverlay(origin: HTMLElement, o: TimelineInput): void {
	closeOverlay();
	const el = document.body.createDiv({ cls: "mylogs-projects pf-mstl-overlay" });
	el.addEventListener("click", (e) => {
		if (e.target === el) closeOverlay();
	});
	const onKey = (e: KeyboardEvent) => {
		if (e.key === "Escape") {
			e.preventDefault();
			e.stopPropagation();
			closeOverlay();
		}
	};
	document.addEventListener("keydown", onKey, true);
	// The Projects tab went away: the overlay goes too (the page itself may redraw freely).
	const leaf = origin.closest(".workspace-leaf");
	const watch = window.setInterval(() => {
		if (leaf && !leaf.isConnected) closeOverlay();
	}, 800);
	const redraw = (next: TimelineInput) => {
		el.empty();
		draw(el, next, true);
	};
	overlay = { key: o.key, el, redraw, off: () => (document.removeEventListener("keydown", onKey, true), window.clearInterval(watch)) };
	redraw(o);
}

export function renderMilestoneTimeline(parent: HTMLElement, o: TimelineInput): void {
	draw(parent, o, false);
	if (overlay?.key === o.key) overlay.redraw(o);
}
const ZOOMS: [string, number][] = [["주", 30], ["월", 9], ["분기", 3.2]];

function draw(parent: HTMLElement, o: TimelineInput, full: boolean): void {
	const { items, today, cb } = o;
	const state = full ? (o.state.fullView ??= {}) : o.state;
	const ms = byDue(items.filter((i) => milestoneKind(i) === "milestone"));
	const metrics = byDue(items.filter((i) => milestoneKind(i) === "metric"));
	const dotsOf = new Map<number, { dots: TaskDot[]; undated: number }>();
	for (const m of ms) dotsOf.set(m.line, o.hubText && o.tasks ? linkedDots(o.hubText, o.tasks, m.ms) : { dots: [], undated: 0 });
	const dates = [...items.flatMap((i) => (i.due ? [i.due] : [])), ...[...dotsOf.values()].flatMap((d) => d.dots.map((x) => x.date))];
	const range = timelineRange(dates, today, o.started);
	let zoom = state.zoom ?? 9;
	const ROW = full ? 40 : 34;
	const GROUP = full ? 30 : 26;
	const labelMax = full ? 40 : 18;
	const capMax = full ? 28 : 14;
	const host = parent;

	const root = host.createDiv({ cls: `pf-mstl${full ? " is-full" : ""}` });
	const bar = root.createDiv({ cls: "pf-mstl-bar" });
	const seg = bar.createDiv({ cls: "pf-mstl-zoom" });
	const zoomBtns = ZOOMS.map(([label, z]) => {
		const b = seg.createEl("button", { text: label, attr: { type: "button" } });
		b.addEventListener("click", () => setZoom(z, true));
		return [z, b] as const;
	});
	const minus = bar.createEl("button", { cls: "pf-mstl-btn", text: "−", attr: { type: "button", "aria-label": "줄이기" } });
	const plus = bar.createEl("button", { cls: "pf-mstl-btn", text: "+", attr: { type: "button", "aria-label": "늘리기" } });
	const toToday = bar.createEl("button", { cls: "pf-mstl-btn", text: "오늘", attr: { type: "button" } });
	tip(minus, "더 넓게 보기 (⌘/Ctrl + 휠도 돼요)");
	tip(plus, "더 자세히 보기");
	const fullBtn = bar.createEl("button", { cls: "pf-mstl-btn pf-mstl-full", text: full ? "✕ 닫기" : "⤢ 전체 화면", attr: { type: "button" } });
	tip(fullBtn, full ? "전체 화면 닫기 (Esc)" : "타임라인을 크게 봐요");
	fullBtn.addEventListener("click", (e) => {
		e.stopPropagation();
		if (full) closeOverlay();
		else openOverlay(parent, o);
	});
	const legend = bar.createDiv({ cls: "pf-mstl-legend" });
	legend.createSpan({ cls: "pf-mstl-key is-ms", text: "◆ 마일스톤" });
	legend.createSpan({ cls: "pf-mstl-key is-metric", text: "◎ 성과 지표" });
	legend.createSpan({ cls: "pf-mstl-key is-dot", text: "● 할 일" });

	const wrap = root.createDiv({ cls: "pf-mstl-wrap" });
	const labels = wrap.createDiv({ cls: "pf-mstl-labels" });
	const scroll = wrap.createDiv({ cls: "pf-mstl-scroll" });
	const canvas = scroll.createDiv({ cls: "pf-mstl-canvas" });

	type Placed = { el: HTMLElement; day: number };
	const placed: Placed[] = [];
	const spans: { el: HTMLElement; from: number; to: number }[] = [];
	const x = (day: number) => (day - range.from) * zoom;

	// Labels and lanes.
	const lanes: HTMLElement[] = [];
	const labelHead = labels.createDiv({ cls: "pf-mstl-axis-space" });
	labelHead.setText("");
	const group = (title: string, cls: string, list: Milestone[], empty: string) => {
		labels.createDiv({ cls: `pf-mstl-group ${cls}`, text: `${title} ${list.length}` });
		lanes.push(canvas.createDiv({ cls: `pf-mstl-lane-group ${cls}` }));
		if (!list.length) {
			labels.createDiv({ cls: "pf-mstl-label is-empty", text: empty });
			lanes.push(canvas.createDiv({ cls: "pf-mstl-lane is-empty" }));
		}
		for (const it of list) row(it, cls === "is-metric");
	};
	const row = (it: Milestone, metric: boolean) => {
		const measure = metric ? metricMeasure(it) : null;
		const st = markState(it, today, !!measure?.reached);
		const lab = labels.createDiv({ cls: `pf-mstl-label s-${st}` });
		lab.createSpan({ cls: "pf-mstl-label-t", text: shortLabel(it.text, labelMax) });
		lab.createSpan({ cls: `pf-mstl-label-d s-${st}`, text: dueLabel(it, today, !!measure?.reached) });
		const full = [it.text, it.due ? `목표일 ${it.due}` : "목표일 없음", metric && measure ? `값 ${measure.text}` : "", ...(metric ? [] : [((d) => (d && (d.dots.length || d.undated) ? `할 일 ${d.dots.length + d.undated}개${d.undated ? ` (날짜 없음 ${d.undated})` : ""}` : "연결된 할 일 없음"))(dotsOf.get(it.line))])].filter(Boolean).join("\n");
		tip(lab, full);
		const lane = canvas.createDiv({ cls: `pf-mstl-lane${metric ? " is-metric" : ""}` });
		lanes.push(lane);
		lab.addEventListener("click", () => {
			if (it.due) scroll.scrollTo({ left: Math.max(0, x(dayNum(it.due)) - scroll.clientWidth / 2), behavior: "smooth" });
		});
		if (!metric) {
			const d = dotsOf.get(it.line)!;
			// The span: from the work's start to the 목표일.
			if (it.due) {
				const end = dayNum(it.due);
				const prev = ms.filter((m) => m.due && m.due < it.due!).map((m) => dayNum(m.due!));
				const start = d.dots.length ? dayNum(d.dots[0].date) : prev.length ? Math.max(...prev) : o.started ? dayNum(o.started) : end;
				if (start < end) {
					const sp = lane.createDiv({ cls: `pf-mstl-span s-${st}` });
					spans.push({ el: sp, from: start, to: end });
				}
			}
			for (const dot of d.dots) {
				const el = lane.createDiv({ cls: `pf-mstl-dot s-${dot.state}${dot.state === "scheduled" && dot.date < today ? " is-late" : ""}` });
				tip(el, `${dot.date} · ${dot.title}${dot.state === "done" ? " ✓" : dot.date < today ? " (지남)" : ""}`);
				placed.push({ el, day: dayNum(dot.date) });
			}
		}
		if (!it.due) return;
		const mk = lane.createDiv({ cls: `pf-mstl-mark ${metric ? "is-metric" : "is-ms"} s-${st}`, attr: { tabindex: "0", role: "button" } });
		mk.createSpan({ cls: "pf-mstl-shape" });
		const cap = mk.createSpan({ cls: "pf-mstl-cap" });
		cap.createSpan({ cls: "pf-mstl-cap-t", text: shortLabel(it.text, capMax) });
		cap.createSpan({ cls: "pf-mstl-cap-d", text: metric && measure ? measure.text : dueLabel(it, today) });
		tip(mk, full + (cb.readOnly || Platform.isMobile ? "" : "\n끌어서 목표일 옮기기 · 눌러서 메뉴"));
		placed.push({ el: mk, day: dayNum(it.due) });
		mk.addEventListener("click", (e) => {
			if (mk.hasClass("was-dragged")) {
				mk.removeClass("was-dragged");
				return;
			}
			const menu = new Menu();
			if (!cb.readOnly) {
				menu.addItem((i) => i.setTitle(it.done ? "달성 취소" : "달성으로 표시").setIcon("check").onClick(() => cb.toggleDone(it)));
				menu.addItem((i) => i.setTitle("고치기 · 날짜 바꾸기").setIcon("pencil").onClick(() => cb.edit(it)));
			}
			menu.addItem((i) => i.setTitle(it.text).setDisabled(true));
			menu.showAtMouseEvent(e);
		});
		if (!cb.readOnly && !Platform.isMobile) dragMarker(mk, it);
	};

	const dragMarker = (mk: HTMLElement, it: Milestone) => {
		mk.addEventListener("pointerdown", (e) => {
			if (e.button !== 0) return;
			const startX = e.clientX;
			const startDay = dayNum(it.due!);
			let day = startDay;
			let moved = false;
			mk.setPointerCapture(e.pointerId);
			const ghost = canvas.createDiv({ cls: "pf-mstl-ghost" });
			ghost.hide();
			const move = (me: PointerEvent) => {
				const dd = Math.round((me.clientX - startX) / zoom);
				if (!moved && Math.abs(me.clientX - startX) < 4) return;
				moved = true;
				day = startDay + dd;
				mk.style.left = `${x(day)}px`;
				mk.addClass("is-dragging");
				ghost.show();
				ghost.style.left = `${x(day)}px`;
				ghost.setText(isoOf(day).slice(5).replace("-", "/"));
			};
			const up = () => {
				mk.removeEventListener("pointermove", move);
				mk.removeEventListener("pointerup", up);
				mk.removeClass("is-dragging");
				ghost.remove();
				if (!moved) return;
				mk.addClass("was-dragged");
				if (day !== startDay) cb.setDue(it, isoOf(day));
			};
			mk.addEventListener("pointermove", move);
			mk.addEventListener("pointerup", up);
		});
	};

	group("◆ 마일스톤", "is-ms", ms, "마일스톤이 없어요");
	group("◎ 성과 지표", "is-metric", metrics, "성과 지표가 없어요");
	const undated = items.filter((i) => !i.due).length;
	if (undated) root.createDiv({ cls: "pf-mstl-note", text: `목표일이 없는 항목 ${undated}개는 타임라인에 점이 없어요. 눌러서 「고치기」로 날짜를 넣어요.` });

	// Axis, grid and today.
	const axis = canvas.createDiv({ cls: "pf-mstl-axis" });
	const grid = canvas.createDiv({ cls: "pf-mstl-grid" });
	const todayLine = canvas.createDiv({ cls: "pf-mstl-today" });
	todayLine.createSpan({ text: "오늘" });
	const startLine = o.started ? canvas.createDiv({ cls: "pf-mstl-start" }) : null;
	if (startLine) tip(startLine, `프로젝트 시작 ${o.started}`);

	const layout = () => {
		const width = (range.to - range.from + 1) * zoom;
		canvas.style.width = `${width}px`;
		axis.empty();
		grid.empty();
		const months = axis.createDiv({ cls: "pf-mstl-months" });
		const ticks = axis.createDiv({ cls: "pf-mstl-ticks" });
		for (let d = range.from; d <= range.to; d++) {
			const iso = isoOf(d);
			const dom = +iso.slice(8, 10);
			const dow = new Date(d * DAY).getUTCDay();
			if (dom === 1 || d === range.from) {
				const m = months.createDiv({ cls: "pf-mstl-month", text: zoom < 4 ? `${+iso.slice(5, 7)}월` : `${iso.slice(0, 4)}.${iso.slice(5, 7)}` });
				m.style.left = `${x(d)}px`;
				if (dom === 1) grid.createDiv({ cls: "pf-mstl-vline is-month" }).style.left = `${x(d)}px`;
			}
			const weekly = zoom >= 5 && zoom < 18 && dow === 1;
			const daily = zoom >= 18;
			if (weekly || (daily && (zoom >= 26 || dow === 1))) {
				const t = ticks.createDiv({ cls: `pf-mstl-tick${dow === 1 ? " is-monday" : ""}`, text: String(dom) });
				t.style.left = `${x(d)}px`;
				if (dow === 1) grid.createDiv({ cls: "pf-mstl-vline" }).style.left = `${x(d)}px`;
			}
		}
		for (const p of placed) p.el.style.left = `${x(p.day)}px`;
		for (const s of spans) {
			s.el.style.left = `${x(s.from)}px`;
			s.el.style.width = `${Math.max(2, (s.to - s.from) * zoom)}px`;
		}
		todayLine.style.left = `${x(dayNum(today))}px`;
		if (startLine && o.started) startLine.style.left = `${x(dayNum(o.started))}px`;
		root.toggleClass("is-narrow", zoom < 6);
		for (const [z, b] of zoomBtns) b.toggleClass("is-on", Math.abs(z - zoom) < 0.01);
	};

	const setZoom = (z: number, keepCenter: boolean, anchorX?: number) => {
		const ax = anchorX ?? scroll.clientWidth / 2;
		const dayAt = range.from + (scroll.scrollLeft + ax) / zoom;
		zoom = Math.max(1.5, Math.min(60, z));
		state.zoom = zoom;
		layout();
		if (keepCenter) scroll.scrollLeft = Math.max(0, (dayAt - range.from) * zoom - ax);
	};
	minus.addEventListener("click", () => setZoom(zoom / 1.5, true));
	plus.addEventListener("click", () => setZoom(zoom * 1.5, true));
	toToday.addEventListener("click", () => scroll.scrollTo({ left: Math.max(0, x(dayNum(today)) - scroll.clientWidth / 3), behavior: "smooth" }));
	scroll.addEventListener(
		"wheel",
		(e) => {
			if (!(e.ctrlKey || e.metaKey)) return;
			e.preventDefault();
			const r = scroll.getBoundingClientRect();
			setZoom(zoom * (e.deltaY < 0 ? 1.15 : 1 / 1.15), true, e.clientX - r.left);
		},
		{ passive: false },
	);
	scroll.addEventListener("scroll", () => (state.scrollLeft = scroll.scrollLeft));
	// Grab the date header (or any empty part of the chart) and drag sideways to move through the dates.
	scroll.addEventListener("pointerdown", (e) => {
		if (e.button !== 0 || (e.target as HTMLElement).closest(".pf-mstl-mark, .pf-mstl-dot, .pf-mstl-start")) return;
		const startX = e.clientX;
		const startLeft = scroll.scrollLeft;
		let panning = false;
		const move = (me: PointerEvent) => {
			if (!panning && Math.abs(me.clientX - startX) < 3) return;
			if (!panning) {
				panning = true;
				try {
					scroll.setPointerCapture(e.pointerId);
				} catch {
					/* not a live pointer */
				}
				root.addClass("is-panning");
			}
			scroll.scrollLeft = startLeft - (me.clientX - startX);
		};
		const up = () => {
			scroll.removeEventListener("pointermove", move);
			scroll.removeEventListener("pointerup", up);
			scroll.removeEventListener("pointercancel", up);
			root.removeClass("is-panning");
		};
		scroll.addEventListener("pointermove", move);
		scroll.addEventListener("pointerup", up);
		scroll.addEventListener("pointercancel", up);
	});
	layout();
	window.requestAnimationFrame(() => {
		scroll.scrollLeft = state.scrollLeft ?? Math.max(0, x(dayNum(today)) - scroll.clientWidth / 3);
	});
	labels.style.setProperty("--row", `${ROW}px`);
	labels.style.setProperty("--group", `${GROUP}px`);
	canvas.style.setProperty("--row", `${ROW}px`);
	canvas.style.setProperty("--group", `${GROUP}px`);
}
