import { renderRequestBadge } from "../work-inbox/badge.ts";
import { changeProjectTask, loadProjectTasks, toggleLinkedProjectTask } from "../projects/task-actions.ts";
import { renderTagChips } from "../ui/tags.ts";
import { splitTitle, joinTitle, TITLE_SOFT_MAX } from "../title.ts";
import { hoverCard } from "../ui/hovercard.ts";
import { itemHover } from "../ui/item-hover.ts";
import { type ProjectTask, taskLabel } from "../projects/tasks.ts";
import { readProject, vaultIO } from "../pinboard/create-actions.ts";
import { isFlywheelLine } from "../flywheel/model.ts";
import { asSide, inputSide, projectRef, type Side, shows } from "../side.ts";
import { filterMonth, type SideCounts } from "./side-filter.ts";
import { renderSideCount } from "./side-ui.ts";
import { loadProjectBacklog } from "../projects/backlog.ts";
import { appendPadTasks, type BacklogGroup, monthLevel, type PadTask } from "./mobile-week.ts";
import { mountAppNav } from "../ui/nav.ts";
import { parseWallYear, type WallLine } from "../wall/parse.ts";
import { deskLineFor, deskLink, insertIntoDesk, markSentToDesk, type WallTarget } from "../wall/edit.ts";
import { commitBatch } from "../pinboard/batch.ts";
import { findSection, sectionLineRange, setFrontmatterScalar, toggleCheckbox } from "../writer.ts";
import { actionSheet } from "../ui/mobile.ts";
import { ItemPopover } from "../ui/popover.ts";
import { tip } from "../ui/tip.ts";
import { scheduleSource, scheduleTarget } from "../projects/schedule-dnd.ts";
import { ItemView, Keymap, moment, normalizePath, Notice, Platform, setIcon, type TAbstractFile, TFile, type ViewStateResult, type WorkspaceLeaf } from "obsidian";
import type MyLogsPlugin from "../main.ts";
import { groupPlan, isActiveProject, placeLine } from "../plan/structure.ts";
import { deskOtherMonth } from "./item-actions.ts";
import { addTaskFlow, linkFlow, progressChip } from "../plan/ui.ts";
import { loadMilestoneCalendar, renderMilestoneMarkers, renderMilestoneIssues, watchesMilestoneProjects, type MilestoneCalendar } from "../projects/milestone-calendar-ui.ts";
import { addDays, parseBodyLines, splitLinesKeepEol, TASK_LINE_RE } from "../parser.ts";
import {
	allocFileOf,
	type DayIndex,
	dayIndex,
	type DeskItem,
	type DeskWeek,
	findPairAlloc,
	isoWeekNo,
	type MonthData,
	parseMonthFile,
	parseMonthKey,
	resolveAlloc,
	resolveDuring,
	shiftMonth,
	summarizeMonth,
	todayIsoLocal,
	type WeekAllocIndex,
	weekAllocIndex,
	weekAllocStats,
	weekdayMon0,
	weekMondays,
} from "./model.ts";
import { createDeskMonth, DESK_INDEX_FILE, deskMonthPath, logDeskChange } from "./actions.ts";
import { addToInboxChecked, addToWeekChecked, INBOX_CONFLICT_NOTICE } from "./inbox-add.ts";
import { type DeskMobileHost, renderDeskMobile } from "./mobile.ts";
import { runDeskTarget } from "./mobile-targets.ts";
import { askThirdMove, openInboxAdd, pickDate, pickMonth, promptText } from "./modals.ts";
import { askForm, confirmDelete } from "../ui/modals.ts";
import { askWhen } from "../drawer/modals.ts";
import { contentText, getField, normalizeTime, splitContent, TIME_LEAD_RE } from "../line-edit.ts";
import {
	movedCount,
	pairedCopies,
	type Plan,
	planAssignDay,
	planAssignWeek,
	planCancelEvent,
	planDelete,
	planRemoveDate,
	deleteCascade,
	planDrawer,
	planEdit,
	planFuture,
	planLetGo,
	planMoveDay,
	planMoveWeek,
	planSetSide,
	planSplit,
	planToggle,
	planUnassign,
	runPlan,
	type InboxKind,
	isOpenInboxEvent,
	isUnassignedInbox,
	inboxShown,
	planAssignEventDay,
} from "./ops.ts";

export const VIEW_TYPE_DESK_CALENDAR = "mylogs-desk-calendar";
const CHANGED_NOTICE = "파일이 바뀌었어요. 다시 그렸어요";

const FIELD_LABEL: Record<string, string> = { project: "프로젝트", from: "출처", why: "이유", moved: "미룸" };
const STATUS_LABEL: Record<string, string> = { scheduled: "예정", done: "완료", moved: "옮김", cancelled: "취소" };
const KIND_LABEL: Record<string, string> = { event: "행사", task: "할 일", note: "메모" };

type Drag = { kind: "during" | "alloc" | "day"; item: DeskItem };

interface DropZone {
	el: HTMLElement;
	accepts: (d: Drag) => boolean;
	/** `e` is the drop event (⌥ = 여러 날 배정); phone drops (`./mobile.ts`) have none. */
	drop: (d: Drag, e?: DragEvent) => void;
}

interface Ctx {
	cur: MonthData | null;
	months: MonthData[];
	didx: DayIndex;
	widx: WeekAllocIndex;
	today: string;
}

/** Where a week's 이번 주 box lives (possibly the previous month's file). */
function allocWeek(ctx: Ctx, monday: string): DeskWeek | null {
	const key = allocFileOf(monday);
	const data = ctx.months.find((m) => m.key === key);
	const w = data?.weeks.get(monday);
	return w && w.alloc !== null ? w : null;
}

function dayExists(ctx: Ctx, iso: string): boolean {
	const data = ctx.months.find((m) => m.key === iso.slice(0, 7));
	return !!data?.days.has(iso);
}

function isOpenTask(it: DeskItem): boolean {
	return it.item.kind === "task" && it.item.status === "scheduled";
}

function isKo(): boolean {
	return moment.locale().startsWith("ko");
}

export class DeskCalendarView extends ItemView {
	plugin: MyLogsPlugin;
	month: string;
	private rootEl!: HTMLElement;
	private months = new Map<string, MonthData>();
	private ctx: Ctx | null = null;
	private zones: DropZone[] = [];
	private drag: Drag | null = null;
	/** Desktop 주 보기: the shown week's Monday (null = 월 보기). */
	private deskWeek: string | null = null;
	/** Month level filter while the desktop month calendar draws (「할 일」 off). */
	private levelFilter = false;
	private weekSeq = 0;
	/** Daily Pad 「오늘 할 일」 of the shown weeks (loaded while 「할 일」 is on). */
	private pads = new Map<string, PadTask[]>();
	/** Draw each day's Daily Pad tasks under its cell (month level with 「할 일」 on). */
	private padCells = false;
	/** This month's Wall Calendar year file (its open lines can be dragged into the month). */
	private wallText: string | null = null;
	/** A Wall line being dragged onto a day or 이달 중. */
	private wallDrag: WallLine | null = null;
	private busy = false;
	private pendingReload = false;
	private reloadTimer: number | null = null;
	private loadSeq = 0;
	private milestones: MilestoneCalendar = { markers: [], issues: [] };
	/** 마일스톤 보드: each card's list and its items, in order (the phone wires taps and drags on them). */
	private boardLists: { ul: HTMLElement; items: DeskItem[] }[] = [];
	/** Per day: open tasks and events of each side before the 개인 / 회사 filter. */
	private sideCounts = new Map<string, SideCounts>();
	/** Scroll the current week into view on the next month-view render (open, 이번 달, month change). */
	private scrollToNow = true;
	/** Past weeks (Mondays) unfolded by hand while 「지난 주」 is off (this session). */
	private openPast = new Set<string>();
	/** 이번 주 할 일: also list the lines already put on a day (this session; off = hidden, 2026-11-30). */
	private showDatedAlloc = false;

	constructor(leaf: WorkspaceLeaf, plugin: MyLogsPlugin) {
		super(leaf);
		this.plugin = plugin;
		this.month = todayIsoLocal().slice(0, 7);
	}

	getViewType(): string {
		return VIEW_TYPE_DESK_CALENDAR;
	}

	/** 「플러그인 렌더 페이지 경로 복사」: 지금 그리는 파일 (src/rendered-path.ts). */
	renderedPaths(): string[] {
		return [this.monthPath(this.month)];
	}

	getDisplayText(): string {
		return `Desk Calendar ${this.month}`;
	}

	getIcon(): string {
		return "calendar-days";
	}

	getState(): Record<string, unknown> {
		return { ...super.getState(), month: this.month };
	}

	async setState(state: unknown, result: ViewStateResult): Promise<void> {
		const m = (state as { month?: unknown } | null)?.month;
		if (typeof m === "string" && parseMonthKey(m)) {
			this.month = m;
			if (this.rootEl) await this.reload();
		}
		await super.setState(state, result);
	}

	// ── paths ──

	monthPath(key: string): string {
		return deskMonthPath(this.plugin, key);
	}

	private wallPath(year: number): string {
		const folder = this.plugin.settings.wallCalendarFolder || "02 Wall Calendar";
		return normalizePath(`${folder}/${year}.md`);
	}

	private fileAt(path: string): TFile | null {
		const f = this.app.vault.getAbstractFileByPath(path);
		return f instanceof TFile ? f : null;
	}

	private watchedPaths(): string[] {
		return [...[-1, 0, 1].map((n) => this.monthPath(shiftMonth(this.month, n))), this.wallPath(+this.month.slice(0, 4))];
	}

	// ── lifecycle ──

	async onOpen(): Promise<void> {
		this.contentEl.empty();
		this.contentEl.addClass("mylogs-desk-calendar-container");
		this.rootEl = this.contentEl.createDiv({ cls: "mylogs-desk-calendar" });
		mountAppNav(this);
		const onFile = (f: TAbstractFile, old?: string) => {
			const paths = this.watchedPaths();
			const pad = this.plugin.settings.deskShowTasks && (f.path.startsWith(`${this.plugin.settings.dailyPadFolder}/`) || !!old?.startsWith(`${this.plugin.settings.dailyPadFolder}/`));
			if (pad || paths.includes(f.path) || (old && paths.includes(old)) || watchesMilestoneProjects(this.plugin, f.path) || (old && watchesMilestoneProjects(this.plugin, old))) this.scheduleReload();
		};
		this.registerEvent(this.app.vault.on("modify", (f) => onFile(f)));
		this.registerEvent(this.app.vault.on("create", (f) => onFile(f)));
		this.registerEvent(this.app.vault.on("delete", (f) => onFile(f)));
		this.registerEvent(this.app.vault.on("rename", (f, old) => onFile(f, old)));
		await this.reload();
	}

	async onClose(): Promise<void> {
		if (this.reloadTimer !== null) window.clearTimeout(this.reloadTimer);
	}

	private scheduleReload(): void {
		if (this.drag || this.busy) {
			this.pendingReload = true;
			return;
		}
		if (this.reloadTimer !== null) window.clearTimeout(this.reloadTimer);
		this.reloadTimer = window.setTimeout(() => {
			this.reloadTimer = null;
			void this.reload();
		}, 250);
	}

	async goTo(month: string): Promise<void> {
		if (month === this.month) return;
		this.month = month;
		this.scrollToNow = true;
		await this.reload();
		(this.leaf as unknown as { updateHeader?: () => void }).updateHeader?.();
		this.app.workspace.requestSaveLayout();
	}

	async reload(): Promise<void> {
		const seq = ++this.loadSeq;
		const keys = [-1, 0, 1].map((n) => shiftMonth(this.month, n));
		const loaded = new Map<string, MonthData>();
		for (const key of keys) {
			const f = this.fileAt(this.monthPath(key));
			if (!f) continue;
			const text = await this.app.vault.read(f);
			const ym = parseMonthKey(key)!;
			loaded.set(key, parseMonthFile(text, ym.year, ym.month));
		}
		const milestones = await loadMilestoneCalendar(this.plugin);
		const pads = new Map<string, PadTask[]>();
		if (this.plugin.settings.deskShowTasks) {
			const ym = parseMonthKey(this.month)!;
			for (const monday of weekMondays(ym.year, ym.month))
				for (let i = 0; i < 7; i++) {
					const iso = addDays(monday, i);
					const tasks = await this.padTasks(iso);
					if (tasks.length) pads.set(iso, tasks);
				}
		}
		const wf = this.fileAt(this.wallPath(+this.month.slice(0, 4)));
		const wallText = wf ? await this.app.vault.read(wf) : null;
		if (seq !== this.loadSeq) return;
		const mode = this.plugin.settings.sideMode;
		const counts = new Map<string, SideCounts>();
		for (const [k, md] of loaded) {
			const f = filterMonth(md, mode, milestones.scopeOf);
			loaded.set(k, f.data);
			for (const [d, c] of f.counts) counts.set(d, c);
		}
		this.sideCounts = counts;
		this.milestones = { ...milestones, markers: milestones.markers.filter((m) => shows(asSide(m.scope), mode)) };
		this.months = loaded;
		this.pads = pads;
		this.wallText = wallText;
		this.render();
	}

	// ── rendering ──

	private render(): void {
		if (Platform.isMobile) return renderDeskMobile(this.mobileHost());
		const root = this.rootEl;
		const scrollTop = this.contentEl.scrollTop;
		root.toggleClass("dc-hide-events", !this.plugin.settings.deskShowEvents);
		root.empty();
		this.zones = [];
		const months = [...this.months.values()];
		const cur = this.months.get(this.month) ?? null;
		const ctx: Ctx = { cur, months, didx: dayIndex(months), widx: weekAllocIndex(months), today: todayIsoLocal() };
		this.ctx = ctx;

		this.renderHeader(root, ctx);
		if (!cur) {
			this.renderEmpty(root);
			return;
		}
		if (this.deskWeek) {
			this.renderWeekView(root, this.deskWeek, ctx);
			this.contentEl.scrollTop = 0;
			return;
		}
		this.renderBands(root, cur, ctx);
		const summary = summarizeMonth(cur, ctx.didx);
		if (summary.counts.test && this.plugin.settings.showTestMarkers) {
			const bar = root.createDiv({ cls: "dc-testbar" });
			bar.createSpan({ cls: "dc-tst", text: "test" });
			bar.createSpan({ text: `이 달에는 화면 확인용 테스트 데이터(#test) ${summary.counts.test}줄이 있어요. 실제 일정을 넣을 때 지웁니다.` });
		}
		this.levelFilter = !this.plugin.settings.deskShowTasks;
		this.padCells = this.plugin.settings.deskShowTasks;
		try {
			this.renderCalendar(root, cur, ctx);
		} finally {
			this.levelFilter = false;
			this.padCells = false;
		}
		this.renderLegend(root);
		if (summary.issues.length) {
			const sec = root.createEl("section", { cls: "dc-fmt" });
			const h = sec.createEl("h2", { text: "형식 확인 필요 " });
			h.createSpan({ text: String(summary.issues.length) });
			sec.createEl("p", { text: "아래 줄은 해석하지 못해 글자 그대로 보여 주었어요. 달 파일에서 고치면 바로 반영됩니다." });
			const ul = sec.createEl("ul");
			for (const i of summary.issues) {
				const li = ul.createEl("li");
				const loc = li.createEl("a", { cls: "dc-loc", text: `${i.file}${i.line ? ":" + i.line : ""}`, href: "#" });
				loc.addEventListener("click", (e) => {
					e.preventDefault();
					void this.openAt(i.file, i.line ? i.line - 1 : 0, e);
				});
				li.createEl("code", { text: i.raw });
				li.createSpan({ cls: "dc-why", text: i.why });
			}
		}
		this.contentEl.scrollTop = scrollTop;
		if (this.scrollToNow) {
			this.scrollToNow = false;
			const now = root.querySelector<HTMLElement>(".dc-week.dc-now");
			// The current week right under the sticky header; earlier weeks are one scroll up.
			if (now) this.contentEl.scrollTop = Math.max(0, now.getBoundingClientRect().top - this.contentEl.getBoundingClientRect().top + this.contentEl.scrollTop - 64);
		}
	}

	/** What the mobile layout (`./mobile.ts`) may use: the desktop cells, and the drop zones' calls. */
	private mobileHost(): DeskMobileHost {
		const ctx = (): Ctx => this.ctx!;
		const cur = (): MonthData => this.ctx!.cur!;
		return {
			app: this.app,
			contentEl: this.contentEl,
			rootEl: this.rootEl,
			month: this.month,
			begin: () => {
				this.rootEl.empty();
				this.zones = [];
				const months = [...this.months.values()];
				const c = this.months.get(this.month) ?? null;
				this.ctx = { cur: c, months, didx: dayIndex(months), widx: weekAllocIndex(months), today: todayIsoLocal() };
				return { cur: c, today: this.ctx.today };
			},
			goTo: (m) => this.goTo(m),
			renderHeader: (root) => this.renderHeader(root, ctx()),
			renderEmpty: (root) => this.renderEmpty(root),
			renderBands: (root) => this.renderBands(root, cur(), ctx()),
			renderDayCell: (row, iso, withPads = false) => {
				this.padCells = withPads && this.plugin.settings.deskShowTasks;
				try {
					this.renderDayCell(row, iso, cur(), ctx());
				} finally {
					this.padCells = false;
				}
			},
			padsOf: (iso) => (this.plugin.settings.deskShowTasks ? (this.pads.get(iso) ?? []) : []),
			renderAllocCell: (row, monday) => this.renderAllocCell(row, monday, cur(), ctx()),
			dayItems: (iso) => ctx().months.find((m) => m.key === iso.slice(0, 7))?.days.get(iso) ?? [],
			allocItems: (monday) => this.visibleAlloc(allocWeek(ctx(), monday)?.alloc ?? []),
			weekSlots: () => weekMondays(cur().year, cur().month).map((monday) => ({ monday, no: isoWeekNo(monday), fileKey: allocFileOf(monday), hasAlloc: !!allocWeek(ctx(), monday) })),
			daySlots: () => weekMondays(cur().year, cur().month).flatMap((monday) => Array.from({ length: 7 }, (_, i) => addDays(monday, i)).map((iso) => ({ iso, exists: dayExists(ctx(), iso) }))),
			isOpenTask,
			isOpenEvent: isOpenInboxEvent,
			// The same calls as the drop zones in renderAllocCell / renderDayCell.
			move: (t, it) =>
				runDeskTarget(t, it, {
					assignWeek: (x, monday, no, fileKey) => this.exec(this.weekPlan(x, monday, no, fileKey)),
					unassign: (x, monday, fileKey) => this.exec(planUnassign(x, findPairAlloc(x, ctx().months), monday, fileKey, ctx().today)),
					assignDay: (x, iso) => this.exec(planAssignDay(x, iso, ctx().today, pairedCopies(x, ctx().months))),
					moveToDay: (x, iso) => this.moveToDay(x, iso),
					assignEventDay: (x, iso) => this.assignEventToDay(x, iso),
				}),
			register: (cb) => this.register(cb),
			renderMilestones: (parent, from, to) => this.renderMilestoneRange(parent, from, to, true),
			milestoneDays: () => new Set(this.milestones.markers.map((m) => m.date)),
			showTasks: () => this.plugin.settings.deskShowTasks,
			setShowTasks: (v) => {
				this.plugin.settings.deskShowTasks = v;
				void this.plugin.saveSettings();
				void this.reload();
			},
			duringItems: () => cur().during,
			inboxLists: () => this.boardLists,
			assignDuringToDay: (it, iso) => this.assignDuringToDay(it, iso),
			assignEventToDay: (it, iso) => this.assignEventToDay(it, iso),
			padTasks: (iso) => this.padTasks(iso),
			togglePadTask: async (iso, pt) => {
				await this.togglePadTask(iso, pt);
				this.render();
			},
			projectBacklog: () => this.projectBacklog(),
			scheduleProjectTask: async (task, iso) => {
				await this.scheduleProjectTask(task, iso);
				await this.reload();
			},
		};
	}

	private renderHeader(root: HTMLElement, ctx: Ctx): void {
		const top = root.createEl("header", { cls: "dc-top" });
		const title = top.createDiv({ cls: "dc-title" });
		title.createDiv({ cls: "dc-eyebrow", text: "Desk Calendar" });
		const m = moment(`${this.month}-01`, "YYYY-MM-DD");
		const h1 = title.createEl("h1");
		h1.createSpan({ cls: "dc-y", text: isKo() ? `${m.format("YYYY")}년` : m.format("YYYY") });
		h1.appendText(m.format("MMMM"));

		const right = top.createDiv({ cls: "dc-right" });
		const t = moment(ctx.today, "YYYY-MM-DD");
		const wk = `W${String(t.isoWeek()).padStart(2, "0")}`;
		right.createDiv({ cls: "dc-todaylbl", text: `오늘 ${isKo() ? t.format("MMMM D일 (dd)") : t.format("MMM D (dd)")} · ${wk}` });
		// 개수 표시는 쓰지 않음 (사용자 요청)
		const nav = right.createDiv({ cls: "dc-nav" });
		const btn = (label: string, aria: string, onClick: (e: MouseEvent) => void, icon?: string) => {
			const b = nav.createEl("button", { cls: "dc-btn", attr: { type: "button", "aria-label": aria } });
			if (icon) setIcon(b, icon);
			else b.setText(label);
			b.addEventListener("click", onClick);
			return b;
		};
		// Month buttons always lead to 월 보기 (also from 주 보기).
		const toMonth = (m: string) => {
			const leaving = this.deskWeek !== null;
			this.deskWeek = null;
			if (m !== this.month) void this.goTo(m);
			else if (leaving) this.render();
		};
		btn("◀", "이전 달", () => toMonth(shiftMonth(this.month, -1)));
		const now = btn("이번 달", "이번 달 · 이번 주로", () => {
			this.scrollToNow = true;
			if (this.month === ctx.today.slice(0, 7) && !this.deskWeek) this.render();
			else toMonth(ctx.today.slice(0, 7));
		});
		now.toggleClass("is-active", this.month === ctx.today.slice(0, 7) && !this.deskWeek);
		btn("▶", "다음 달", () => toMonth(shiftMonth(this.month, 1)));
		const hide = this.plugin.settings.deskHideClosed;
		const hb = btn(hide ? "완료 숨김" : "모두 보기", "완료 · 옮김 · 놓아줌 항목 보이기/숨기기", () => {
			this.plugin.settings.deskHideClosed = !this.plugin.settings.deskHideClosed;
			void this.plugin.saveSettings();
			this.rootEl.toggleClass("dc-hide-closed", this.plugin.settings.deskHideClosed);
			this.render();
		}, hide ? "eye-off" : "eye");
		hb.addClass("dc-hide-toggle");
		hb.createSpan({ cls: "dc-hide-label", text: hide ? "완료 숨김" : "모두 보기" });
		hb.toggleClass("is-active", hide);
		tip(hb, hide ? "완료 · 옮김 · 놓아줌 항목을 숨겼어요. 누르면 모두 보여요." : "누르면 완료 · 옮김 · 놓아줌 항목을 숨겨요. 파일은 그대로예요.");
		if (!Platform.isMobile && !this.deskWeek) {
			const show = this.plugin.settings.deskShowTasks;
			const tb = btn("할 일", "할 일 보이기/숨기기", () => {
				this.plugin.settings.deskShowTasks = !this.plugin.settings.deskShowTasks;
				void this.plugin.saveSettings();
				void this.reload();
			}, "list-checks");
			tb.addClass("dc-tasks-toggle");
			tb.createSpan({ cls: "dc-hide-label", text: "할 일" });
			tb.toggleClass("is-active", show);
			tip(tb, show ? "할 일까지 모두 보여요. 누르면 마일스톤 · 이벤트 · 시각 있는 일 · 마감만" : "마일스톤 · 이벤트 · 시각 있는 일 · 마감만 보여요. 누르면 할 일까지. 할 일은 주 보기에서 모두 볼 수 있어요");
		}
		// 「일정」: show / hide timed lines and #행사 (both views). Screen only.
		const ev = this.plugin.settings.deskShowEvents;
		const eb = btn("일정", "일정 보이기/숨기기", () => {
			this.plugin.settings.deskShowEvents = !this.plugin.settings.deskShowEvents;
			void this.plugin.saveSettings();
			this.render();
		}, "calendar-clock");
		eb.addClass("dc-events-toggle");
		eb.createSpan({ cls: "dc-hide-label", text: "일정" });
		eb.toggleClass("is-active", ev);
		eb.setAttr("aria-pressed", String(ev));
		tip(eb, ev ? "일정(시각이 있는 줄 · #행사)도 보여요. 누르면 숨기고 할 일만 봐요." : "일정을 숨겼어요. 누르면 다시 보여요. 파일은 그대로예요.");
		if (!Platform.isMobile && !this.deskWeek && this.month === ctx.today.slice(0, 7)) {
			const past = this.plugin.settings.deskShowPastWeeks;
			const pb = btn("지난 주", "지난 주 펼치기/접기", () => {
				this.plugin.settings.deskShowPastWeeks = !this.plugin.settings.deskShowPastWeeks;
				this.openPast.clear();
				void this.plugin.saveSettings();
				this.render();
			}, "history");
			pb.addClass("dc-past-toggle");
			pb.createSpan({ cls: "dc-hide-label", text: "지난 주" });
			pb.toggleClass("is-active", past);
			pb.setAttr("aria-pressed", String(past));
			tip(pb, past ? "지난 주도 모두 펼쳐 보여요. 누르면 한 줄로 접어요." : "지난 주는 한 줄로 접었어요. 누르면 모두 펼쳐요. 한 주만 볼 때는 그 줄을 눌러요.");
		}
		btn("", "마크다운 파일 열기", (e) => void this.openAt(this.month, 0, e), "file-text");
		this.rootEl.toggleClass("dc-hide-closed", hide);
		renderMilestoneIssues(root, this.milestones.issues, path => void this.plugin.openProjectAt(path));
	}

	private renderLegend(root: HTMLElement): void {
		const lg = root.createDiv({ cls: "dc-legend" });
		const sym = (cls: string, label: string, strike = false) => {
			const s = lg.createSpan({ cls: `dc-lg dc-it ${cls}` });
			s.createSpan({ cls: "dc-sym" });
			s.createSpan({ cls: strike ? "dc-x" : "", text: label });
		};
		sym("dc-k-task dc-s-scheduled", "할 일");
		sym("dc-k-task dc-s-done", "완료");
		sym("dc-k-task dc-s-moved", "옮김 (→)");
		sym("dc-k-task dc-s-cancelled", "놓아줌", true);
		lg.createSpan({ cls: "dc-sep" });
		sym("dc-k-event", "행사");
		sym("dc-k-note", "메모");
		lg.createSpan({ cls: "ml-milestone-legend", text: "◆ 마일스톤 · 프로젝트의 목표일" });
		lg.createSpan({ cls: "dc-sep" });
		const a = lg.createSpan();
		a.createEl("b", { text: "→" });
		a.appendText("분배 칸에서 배정한 날짜·주");
		tip(lg, "끌어다 놓기: 인박스 → 이번 주 할 일 → 날짜 칸 · 인박스 일정 → 바로 날짜 칸 · 항목을 누르면 자세한 내용과 못 한 일 처리·수정·삭제");
	}

	private renderEmpty(root: HTMLElement): void {
		const card = root.createDiv({ cls: "dc-empty" });
		card.createDiv({ cls: "dc-empty-title", text: "이 달의 Desk Calendar 파일이 아직 없어요" });
		card.createEl("code", { text: this.monthPath(this.month) });
		const b = card.createEl("button", { cls: "dc-btn dc-btn-primary", text: `${this.month} 새 달 만들기`, attr: { type: "button" } });
		b.addEventListener("click", () => void createDeskMonth(this.plugin, this.month));
		this.renderMilestoneRange(card, `${this.month}-01`, `${this.month}-31`, true);
	}

	private renderMilestoneRange(parent: HTMLElement, from: string, to: string, showDate = false): void {
		renderMilestoneMarkers(parent, this.milestones.markers.filter(m => m.date >= from && m.date <= to), todayIsoLocal(), path => void this.plugin.openProjectAt(path), showDate, this.plugin);
	}

	private renderBands(root: HTMLElement, cur: MonthData, ctx: Ctx): void {
		// 이달의 초점 band removed (2026-10-28): the month starts with the 인박스.
		const during = root.createEl("section", { cls: "dc-band dc-during dc-board" });
		const head = during.createDiv({ cls: "dc-lbl dc-during-head" });
		tip(head.createSpan({ cls: "dc-during-title", text: "이달의 마일스톤 · 인박스" }), "이달 마일스톤마다 아직 주에 넣지 않은 할 일이 붙어요. 카드의 「＋ 할 일」은 그 마일스톤의 할 일로 만들어 이달 인박스에 넣어요. 이번 주 할 일 칸으로 끌어 주에 배정해요.");
		this.renderInboxAddButton(head, cur);
		// 배정된 줄 (→ Wnn, → MM/DD) hide by default: their copies are in the week / on the day. Screen only.
		const showAssigned = this.plugin.settings.deskShowAssignedInbox;
		const { shown, hidden } = inboxShown(cur.during, showAssigned);
		if (hidden) tip(head.createSpan({ cls: "dc-inbox-hidden", text: `숨김 ${hidden}` }), `주나 날짜에 배정한 일 ${hidden}개를 숨겼어요. 파일에는 그대로 있어요.`);
		if (hidden || showAssigned) {
			const tb = head.createEl("button", { cls: `dc-inbox-assigned-toggle${showAssigned ? " is-active" : ""}`, text: showAssigned ? "배정된 일 숨김" : "배정된 일도 보기", attr: { type: "button", "aria-pressed": String(showAssigned) } });
			tip(tb, showAssigned ? "누르면 주나 날짜에 배정한 일을 인박스에서 숨겨요. 파일은 그대로예요." : "누르면 주나 날짜에 배정한 일도 인박스에 보여요.");
			for (const ev of ["mousedown", "pointerdown", "touchstart"] as const) tb.addEventListener(ev, (e) => e.stopPropagation());
			tb.addEventListener("click", (e) => {
				e.preventDefault();
				e.stopPropagation();
				this.plugin.settings.deskShowAssignedInbox = !this.plugin.settings.deskShowAssignedInbox;
				void this.plugin.saveSettings();
				this.render();
			});
		}
		this.renderBoard(during, shown, ctx);
		this.wallDropZone(during, null);
		this.renderWallItems(during);
	}

	/**
	 * 이달의 마일스톤 보드 (2026-11-30): one card per 마일스톤 due this month (or holding 인박스 work),
	 * with its 인박스 할 일 under it; a project's work with no 마일스톤 on a project card; the rest
	 * (and 일정 · 메모) on 「연결 안 됨」, where 「잇기」 joins a project. Screen only: the file keeps
	 * `## 이달 중` as it is, and the 마일스톤 link stays on the hub row (rule 「4」 A).
	 */
	private renderBoard(parent: HTMLElement, shown: DeskItem[], ctx: Ctx): void {
		const plan = this.milestones.plan;
		const mode = this.plugin.settings.sideMode;
		const due = (plan?.projects ?? []).filter((p) => isActiveProject(p) && shows(p.scope, mode)).flatMap((p) => p.milestones.filter((m) => !m.metric && !!m.due && m.due.startsWith(this.month + "-")));
		const tasks = shown.filter((it) => it.item.kind === "task");
		const rest = shown.filter((it) => it.item.kind !== "task");
		const g = groupPlan(tasks, (it) => it.line, plan, due);
		const grid = parent.createDiv({ cls: "dc-board-grid" });
		this.boardLists = [];
		const open = (path: string) => void this.plugin.openProjectAt(path);
		for (const pb of g.projects) {
			const p = pb.project;
			const card = grid.createDiv({ cls: `dc-mcard${p.scope === "회사" ? " is-work" : ""}` });
			const head = card.createDiv({ cls: "dc-mcard-head" });
			const pbtn = head.createEl("button", { cls: "dc-mcard-project", text: p.title, attr: { type: "button" } });
			tip(pbtn, `${p.scope} 프로젝트 · 열기`);
			pbtn.addEventListener("click", () => open(p.path));
			if (pb.count) head.createSpan({ cls: "dc-mcard-count", text: `인박스 ${pb.count}` });
			const achieved: string[] = [];
			for (const b of pb.buckets) {
				const m = b.milestone;
				// A 마일스톤 already reached, with nothing left in the 인박스: one line at the end.
				if (m?.done && !b.items.length) { achieved.push(m.title); continue; }
				const sec = card.createDiv({ cls: `dc-ms${m ? (m.done ? " is-done" : m.due && m.due < ctx.today ? " is-overdue" : "") : " is-plain"}` });
				const row = sec.createDiv({ cls: "dc-ms-row" });
				const marker = m ? this.milestones.markers.find((x) => x.projectId === p.id && x.line === m.line) : undefined;
				if (marker) renderMilestoneMarkers(row, [marker], ctx.today, open, true, this.plugin);
				else row.createDiv({ cls: "dc-ms-title", text: m ? `◆ ${m.title}` : "마일스톤 없음" });
				if (m) progressChip(row, m.progress);
				if (!p.archived && !m?.done) {
					const add = row.createEl("button", { cls: "dc-mcard-add", text: "＋", attr: { type: "button", "aria-label": "할 일 추가" } });
					tip(add, m ? `「${m.title}」의 할 일로 만들어 이달 인박스에 넣어요` : `「${p.title}」의 할 일로 만들어 이달 인박스에 넣어요`);
					add.addEventListener("click", async () => {
						if (await addTaskFlow(this.plugin, p, m ?? null, this.month, todayIsoLocal(), `${+this.month.slice(5)}월 인박스`)) await this.reload();
					});
				}
				if (!b.items.length) continue;
				const ul = sec.createEl("ul");
				for (const it of b.items) this.renderDuringItem(ul, it, ctx);
				this.boardLists.push({ ul, items: b.items });
			}
			if (achieved.length) tip(card.createDiv({ cls: "dc-ms-achieved", text: `✓ 달성 ${achieved.length}` }), achieved.join("\n"));
		}
		if (g.unlinked.length || rest.length) {
			const card = grid.createDiv({ cls: "dc-mcard is-unlinked" });
			const head = card.createDiv({ cls: "dc-mcard-head" });
			tip(head.createDiv({ cls: "dc-mcard-title", text: `연결 안 됨 · ${g.unlinked.length + rest.length}` }), "프로젝트에 이어지지 않은 할 일과 날짜 미정 일정 · 메모예요. 할 일을 누르고 「프로젝트에 잇기」로 마일스톤에 붙여요.");
			const ul = card.createEl("ul");
			for (const it of [...g.unlinked, ...rest]) this.renderDuringItem(ul, it, ctx);
			this.boardLists.push({ ul, items: [...g.unlinked, ...rest] });
		}
		if (!grid.childElementCount) grid.createDiv({ cls: "dc-it dc-none", text: "이달 마일스톤도 인박스 할 일도 없어요." });
		const metrics = this.milestones.markers.filter((x) => x.date.startsWith(this.month + "-") && !!plan?.projects.find((p) => p.id === x.projectId)?.milestones.find((m) => m.line === x.line)?.metric);
		if (metrics.length) {
			const box = parent.createDiv({ cls: "dc-board-metrics" });
			box.createSpan({ cls: "dc-board-metrics-lbl", text: "이달의 성과 지표" });
			renderMilestoneMarkers(box, metrics, ctx.today, open, true, this.plugin);
		}
	}

	/** 「프로젝트에 잇기」 (an unlinked 할 일, with its paired copies). */
	private async linkItem(it: DeskItem): Promise<void> {
		const ctx = this.ctx!;
		const all = [it, ...pairedCopies(it, ctx.months).filter((x) => !(x.file === it.file && x.index === it.index))];
		const lines = all.map((x) => ({ path: this.monthPath(x.file), index: x.index, line: x.line }));
		if (await linkFlow(this.plugin, this.milestones.plan, this.plugin.settings.sideMode, it.item.text, lines, ctx.today)) await this.reload();
	}

	private renderCalendar(root: HTMLElement, cur: MonthData, ctx: Ctx): void {
		const cal = root.createDiv({ cls: "dc-cal" });
		const cols = cal.createDiv({ cls: "dc-cols", attr: { "aria-hidden": "true" } });
		cols.createDiv({ cls: "dc-c-alloc", text: "이번 주 할 일" });
		for (let i = 0; i < 7; i++) {
			cols.createDiv({ cls: i === 5 ? "dc-c5" : i === 6 ? "dc-c6" : "", text: moment().isoWeekday(i + 1).format("dd") });
		}
		const mondays = weekMondays(cur.year, cur.month);
		// Only the month with today folds its past weeks (an older month is all past: shown whole).
		const foldPast = !this.plugin.settings.deskShowPastWeeks && mondays.some((m) => m <= ctx.today && ctx.today <= addDays(m, 6));
		for (const monday of mondays) {
			const sunday = addDays(monday, 6);
			const past = sunday < ctx.today;
			if (foldPast && past && !this.openPast.has(monday)) {
				this.renderFoldedWeek(cal, monday, ctx);
				continue;
			}
			const row = cal.createEl("section", { cls: "dc-week" });
			if (monday <= ctx.today && ctx.today <= sunday) row.addClass("dc-now");
			this.renderAllocCell(row, monday, cur, ctx);
			if (foldPast && past) this.renderFoldButton(row, monday);
			for (let i = 0; i < 7; i++) this.renderDayCell(row, addDays(monday, i), cur, ctx);
		}
	}

	/** 이번 주 할 일 lines to list: without the ones already on a day (unless 「날짜 배정한 일」 is shown). */
	private visibleAlloc(alloc: DeskItem[]): DeskItem[] {
		return this.showDatedAlloc ? alloc : alloc.filter((x) => !x.assign.length);
	}

	/** A past week folded to one line: W47 · 11/16–11/22 · 남은 할 일 2 · 일정 3. A click unfolds it. */
	private renderFoldedWeek(cal: HTMLElement, monday: string, ctx: Ctx): void {
		const sunday = addDays(monday, 6);
		let open = 0;
		let done = 0;
		let events = 0;
		for (let i = 0; i < 7; i++) {
			const iso = addDays(monday, i);
			for (const it of ctx.months.find((m) => m.key === iso.slice(0, 7))?.days.get(iso) ?? []) {
				if (it.item.kind === "event") events++;
				else if (it.item.kind === "task" && it.item.status === "scheduled") open++;
				else if (it.item.kind === "task" && it.item.status === "done") done++;
			}
		}
		const unassigned = (allocWeek(ctx, monday)?.alloc ?? []).filter((x) => isOpenTask(x) && !x.assign.length).length;
		const row = cal.createEl("button", { cls: "dc-week-folded", attr: { type: "button", "aria-expanded": "false" } });
		setIcon(row.createSpan({ cls: "dc-wf-ic" }), "chevron-right");
		row.createSpan({ cls: "dc-wf-no", text: `W${String(isoWeekNo(monday)).padStart(2, "0")}` });
		row.createSpan({ cls: "dc-wf-range", text: `${+monday.slice(5, 7)}/${+monday.slice(8, 10)} – ${+sunday.slice(5, 7)}/${+sunday.slice(8, 10)}` });
		const stat = (cls: string, text: string) => row.createSpan({ cls: `dc-wf-stat ${cls}`, text });
		if (open) stat("is-open", `못 한 일 ${open}`);
		if (unassigned) stat("is-open", `미배정 ${unassigned}`);
		if (done) stat("is-done", `완료 ${done}`);
		if (events) stat("", `일정 ${events}`);
		if (!open && !done && !events && !unassigned) stat("", "기록 없음");
		tip(row, "지난 주예요. 누르면 펼쳐서 보고, 남은 일을 이번 주로 끌어 올 수 있어요");
		row.addEventListener("click", () => {
			this.openPast.add(monday);
			this.render();
		});
	}

	/** On an unfolded past week (while 「지난 주」 is off): fold it back. */
	private renderFoldButton(row: HTMLElement, monday: string): void {
		// In the week's head (W47 · 11/16 – 11/22), always visible: an unfolded past week folds back here.
		const head = row.querySelector<HTMLElement>(".dc-wk-head") ?? row;
		const b = head.createEl("button", { cls: "dc-week-fold", attr: { type: "button", "aria-label": "이 주 접기" } });
		setIcon(b.createSpan({ cls: "dc-week-fold-ic" }), "chevron-up");
		b.createSpan({ text: "접기" });
		tip(b, "지난 주를 다시 한 줄로 접어요");
		b.addEventListener("click", (e) => {
			e.stopPropagation();
			this.openPast.delete(monday);
			this.render();
		});
	}

	private renderAllocCell(row: HTMLElement, monday: string, cur: MonthData, ctx: Ctx): void {
		const cell = row.createDiv({ cls: "dc-cell dc-alloc" });
		const no = moment(monday, "YYYY-MM-DD").isoWeek();
		const head = cell.createDiv({ cls: "dc-wk-head" });
		head.createSpan({ cls: "dc-wk-no", text: `W${String(no).padStart(2, "0")}` });
		const sun = addDays(monday, 6);
		head.createSpan({ cls: "dc-wk-range", text: `${+monday.slice(5, 7)}/${+monday.slice(8, 10)} – ${+sun.slice(5, 7)}/${+sun.slice(8, 10)}` });
		if (!Platform.isMobile && !this.deskWeek) {
			const open = head.createEl("button", { cls: "dc-wk-open", attr: { type: "button", "aria-label": "주 보기" } });
			open.createSpan({ text: "주 보기" });
			setIcon(open.createSpan({ cls: "dc-wk-open-ic" }), "chevron-right");
			tip(open, "이 주의 할 일을 모두 보고, 아직 날짜 없는 일을 날짜에 끌어 놓아요");
			open.addEventListener("click", (e) => {
				e.stopPropagation();
				this.openWeek(monday);
			});
		}

		const fileKey = allocFileOf(monday);
		const elsewhere = fileKey !== cur.key;
		const week = allocWeek(ctx, monday);
		const label = cell.createDiv({ cls: "dc-wk-label", text: "이번 주 할 일" });

		if (elsewhere) {
			cell.addClass("dc-elsewhere");
			const link = cur.weeks.get(monday)?.allocLink ?? fileKey;
			const p = parseMonthKey(link);
			const where = p ? (isKo() ? `${p.month}월 파일` : link) : link;
			if (!week) {
				tip(cell.createEl("p", { cls: "dc-away", text: "앞 달에서 정리한 주" }), `이 주의 ‘이번 주 할 일’은 ${where}에 있어요`);
				return;
			}
			tip(label, `이 주의 ‘이번 주 할 일’은 ${where}에 있어요`);
		}
		if (!week) {
			cell.createEl("p", { cls: "dc-away", text: "이번 주 칸 없음" });
			return;
		}
		this.addZone(cell, {
			accepts: (d) =>
				(d.kind === "during" && isOpenTask(d.item) && !d.item.item.assignWeek.includes(no)) ||
				// A wrong week fixed: an 이번 주 할 일 line not on dates yet goes to another week.
				(d.kind === "alloc" && isOpenTask(d.item) && d.item.monday !== monday && !d.item.assign.length) ||
				(d.kind === "day" && isOpenTask(d.item) && d.item.monday === monday),
			drop: (d) => {
				if (d.kind === "during" || d.kind === "alloc") void this.exec(this.weekPlan(d.item, monday, no, fileKey));
				else void this.exec(planUnassign(d.item, findPairAlloc(d.item, ctx.months), monday, fileKey, ctx.today));
			},
		});
		const alloc = week.alloc ?? [];
		if (!alloc.length) {
			this.renderWeekAddButton(label, monday, cur);
			cell.createEl("p", { cls: "dc-empty-note", text: "아직 적은 일이 없어요" });
			return;
		}
		const [, un] = weekAllocStats(week);
		if (un) label.createSpan({ cls: "dc-badge dc-warn", text: `미배정 ${un}` });
		else label.createSpan({ cls: "dc-badge dc-ok", text: "✓ 모두 배정" });
		this.renderWeekAddButton(label, monday, cur);
		// Month level: the week's tasks are in 주 보기.
		if (this.levelFilter) return;
		// A line put on a day shows in that day's cell: here it would be a second copy (2026-11-30).
		const shown = this.visibleAlloc(alloc);
		const dated = alloc.length - shown.length;
		if (dated || this.showDatedAlloc) {
			const tb = cell.createEl("button", { cls: `dc-alloc-dated${this.showDatedAlloc ? " is-active" : ""}`, attr: { type: "button", "aria-pressed": String(this.showDatedAlloc) } });
			tb.setText(this.showDatedAlloc ? "날짜 배정한 일 숨기기" : `날짜 배정 ${dated} 숨김`);
			tip(tb, this.showDatedAlloc ? "날짜 칸에 이미 있는 일을 여기서 숨겨요" : `날짜에 배정한 ${dated}개는 그 날짜 칸에 있어요. 누르면 여기에도 보여요. 파일은 그대로예요.`);
			for (const ev of ["mousedown", "pointerdown", "touchstart"] as const) tb.addEventListener(ev, (e) => e.stopPropagation());
			tb.addEventListener("click", (e) => {
				e.preventDefault();
				e.stopPropagation();
				this.showDatedAlloc = !this.showDatedAlloc;
				this.render();
			});
		}
		if (!shown.length) return;
		const ul = cell.createEl("ul", { cls: "dc-items" });
		for (const it of shown) this.renderAllocItem(ul, it, ctx);
	}

	/**
	 * A task onto a week. One week per task: an 인박스 (이달 중) line already in a week, or an 이번 주
	 * 할 일 line, moves there (`planMoveWeek`) instead of gaining a second week.
	 */
	private weekPlan(it: DeskItem, monday: string, no: number, fileKey: string): Plan {
		const ctx = this.ctx!;
		const allocs = ctx.months.flatMap((m) => [...m.weeks.values()].flatMap((w) => w.alloc ?? []));
		if (it.section === "alloc") {
			const oldNo = it.monday ? isoWeekNo(it.monday) : 0;
			const parent = ctx.months.flatMap((m) => m.during).find((x) => x.key === it.key && x.item.assignWeek.includes(oldNo)) ?? null;
			return planMoveWeek(it, parent, monday, no, fileKey, ctx.today);
		}
		const old = it.item.assignWeek.length ? allocs.find((a) => a.key === it.key && a.monday && it.item.assignWeek.includes(isoWeekNo(a.monday))) : undefined;
		if (old) return planMoveWeek(old, it, monday, no, fileKey, ctx.today);
		return planAssignWeek(it, monday, no, fileKey, ctx.today);
	}

	private renderDayCell(row: HTMLElement, iso: string, cur: MonthData, ctx: Ctx): void {
		const wd = weekdayMon0(iso);
		const cell = row.createDiv({ cls: `dc-cell dc-day dc-wd${wd}` });
		scheduleTarget(cell, this.plugin, {kind:"day",date:iso}, () => this.reload());
		cell.setAttr("tabindex", "0"); cell.setAttr("aria-label", `${iso} 날짜 칸`);
		const inMonth = iso.slice(0, 7) === cur.key;
		const data = ctx.months.find((m) => m.key === iso.slice(0, 7));
		const all = data?.days.get(iso) ?? [];
		const items = this.levelFilter ? all.filter((it) => monthLevel(it, false)) : all;
		if (!inMonth) cell.addClass("dc-out");
		if (iso === ctx.today) cell.addClass("dc-today");
		else if (iso < ctx.today) cell.addClass("dc-past");
		if (!items.length && !this.milestones.markers.some(m => m.date === iso)) cell.addClass("dc-blank");
		const head = cell.createDiv({ cls: "dc-dhead" });
		const m = moment(iso, "YYYY-MM-DD");
		head.createSpan({ cls: "dc-dnum", text: String(m.date()) });
		head.createSpan({ cls: "dc-dwd", text: m.format("dd") });
		if (iso === ctx.today) head.createSpan({ cls: "dc-todaytag", text: "오늘" });
		renderSideCount(head, this.sideCounts.get(iso), this.plugin.settings.sideMode);
		this.renderMilestoneRange(cell, iso, iso);
		if (items.length) {
			const ul = cell.createEl("ul", { cls: "dc-items" });
			for (const it of items) this.renderDayItem(ul, it, ctx);
		}
		if (this.padCells) appendPadTasks(cell, this.pads.get(iso) ?? [], (pt) => void this.togglePadTask(iso, pt));
		if (!dayExists(ctx, iso)) return;
		if (inMonth) this.wallDropZone(cell, iso);
		const monday = addDays(iso, -wd);
		this.addZone(cell, {
			accepts: (d) =>
				(d.kind === "alloc" && isOpenTask(d.item) && d.item.monday === monday && !d.item.assign.includes(iso)) ||
				(d.kind === "day" && isOpenTask(d.item) && d.item.date !== iso) ||
				// 주 보기: 이달 중 → this day (through its week's 이번 주 할 일).
				(d.kind === "during" && !!this.deskWeek && isOpenTask(d.item)) ||
				// 인박스 일정 → this day directly (월 보기 and 주 보기; events have no 이번 주 할 일 step).
				(d.kind === "during" && isOpenInboxEvent(d.item)),
			drop: (d, e) => {
				// 기본은 옮기기: the open copies on its other days go; ⌥ adds this day (2026-11-30).
				if (d.kind === "alloc") void this.exec(planAssignDay(d.item, iso, ctx.today, e?.altKey ? undefined : pairedCopies(d.item, ctx.months)));
				else if (d.kind === "during" && isOpenInboxEvent(d.item)) void this.assignEventToDay(d.item, iso);
				else if (d.kind === "during") void this.assignDuringToDay(d.item, iso);
				else void this.moveToDay(d.item, iso);
			},
		});
	}

	// ── items ──

	private itemShell(ul: HTMLElement, it: DeskItem, stateCls: string, extra = ""): { li: HTMLElement; body: HTMLElement; meta: HTMLElement } {
		const kind = it.item.kind ?? "note";
		const li = ul.createEl("li", { cls: `dc-it dc-k-${kind} dc-s-${stateCls}${extra}` });
		if (it.item.kind === null) li.addClass("dc-raw");
		if (it.side === "회사") li.addClass("is-work");
		li.createSpan({ cls: "dc-sym", attr: { "aria-hidden": "true" } });
		const body = li.createSpan({ cls: "dc-body" });
		const meta = createSpan({ cls: "dc-meta" });
		return { li, body, meta };
	}

	/**
	 * The line's text, 제목 only on one line (`제목 — 세부`, 2026-11-30, `../title.ts`). A 하위 할 일
	 * (`묶음 · 하위`, project-linked) takes two lines — the 묶음 small above, the task below — with the
	 * checkbox centred on both. Resting the mouse shows the whole line (`hoverCard`).
	 */
	private itemText(li: HTMLElement, body: HTMLElement, it: DeskItem): void {
		const ref = projectRef(it.item.raw);
		const cut = ref ? it.item.text.indexOf(" · ") : -1;
		if (cut > 0) {
			li.addClass("dc-nested");
			body.createSpan({ cls: "dc-parent", text: it.item.text.slice(0, cut) });
			body.createSpan({ cls: "dc-txt", text: splitTitle(it.item.text.slice(cut + 3)).title });
		} else body.createSpan({ cls: "dc-txt", text: splitTitle(it.item.text).title });
		if (splitTitle(it.item.text).detail) li.addClass("has-detail");
		hoverCard(li, () => (this.drag ? null : itemHover(it.item, [["칸", this.sectionLabel(it)]], (id) => this.milestones.titleOf?.(id))));
	}

	private finishMeta(body: HTMLElement, meta: HTMLElement, it: DeskItem, warn: string | null): void {
		renderRequestBadge(meta, it.item.fields, "dc-req");
		renderTagChips(meta, it.item.tags, "dc-tag");
		if (it.item.test && this.plugin.settings.showTestMarkers) this.testDot(meta);
		if (warn) tip(meta.createSpan({ cls: "dc-warnmark", text: "?" }), warn);
		if (meta.childElementCount) body.appendChild(meta);
	}

	private testDot(parent: HTMLElement): void {
		parent.createSpan({ cls: "dc-tdot", attr: { title: "#test 테스트 데이터" } });
	}

	/** The 인박스 header's 「+ 추가」: opens 「인박스에 추가」 (`openInboxAdd`). */
	private renderInboxAddButton(head: HTMLElement, cur: MonthData): void {
		const b = head.createEl("button", { cls: "dc-inbox-addbtn", attr: { type: "button", "aria-label": "인박스에 추가" } });
		setIcon(b.createSpan({ cls: "dc-inbox-addbtn-ic", attr: { "aria-hidden": "true" } }), "plus");
		b.createSpan({ cls: "dc-inbox-addbtn-t", text: "추가" });
		tip(b, "인박스(## 이달 중)에 할 일이나 날짜 미정 일정을 넣어요");
		// Pointer events here must not start an item drag / open the popover.
		for (const ev of ["mousedown", "pointerdown", "touchstart"] as const) b.addEventListener(ev, (e) => e.stopPropagation());
		b.addEventListener("click", (e) => {
			e.preventDefault();
			e.stopPropagation();
			const key = cur.key;
			openInboxAdd(this.app, {
				side: inputSide(this.plugin.settings.sideMode),
				submit: (v) => this.addToInbox(key, v.text, v.kind, v.side),
			});
		});
	}

	/**
	 * A week's 「+ 추가」 (이번 주 할 일): a 할 일 typed here is written as if added to the 인박스 and
	 * dragged onto this week (`addToWeekChecked`). 일정 are not offered: they go 인박스 → day.
	 */
	private renderWeekAddButton(parent: HTMLElement, monday: string, cur: MonthData): void {
		const wk = `W${String(isoWeekNo(monday)).padStart(2, "0")}`;
		const b = parent.createEl("button", { cls: "dc-inbox-addbtn dc-week-addbtn", attr: { type: "button", "aria-label": `${wk} 이번 주 할 일에 추가` } });
		setIcon(b.createSpan({ cls: "dc-inbox-addbtn-ic", attr: { "aria-hidden": "true" } }), "plus");
		b.createSpan({ cls: "dc-inbox-addbtn-t", text: "추가" });
		tip(b, `${wk} 이번 주 할 일에 바로 넣어요. 인박스에도 「→ ${wk}」로 함께 적혀요.`);
		for (const ev of ["mousedown", "pointerdown", "touchstart", "dragstart"] as const) b.addEventListener(ev, (e) => e.stopPropagation());
		b.addEventListener("click", (e) => {
			e.preventDefault();
			e.stopPropagation();
			const key = cur.key;
			openInboxAdd(this.app, {
				side: inputSide(this.plugin.settings.sideMode),
				kind: "task",
				taskOnly: true,
				title: `${wk} 이번 주 할 일에 추가`,
				hint: `「## 이달 중」에 「→ ${wk}」로, 그 주 「### 이번 주」에 같은 할 일로 들어가요.`,
				submit: (v) => this.addToWeek(key, monday, v.text, v.side),
			});
		});
	}

	/** A line added on the other side than the current 개인/회사 mode is filtered out — say so (2026-11-30). */
	private hiddenSideNote(side: Side): string {
		const mode = this.plugin.settings.sideMode;
		return shows(side, mode) ? "" : `\n${side} 일로 넣어서 지금 「${mode}」 모드에서는 안 보여요. 「${side}」이나 「전체」로 바꾸면 보여요.`;
	}

	/** 주 칸 「+ 추가」 — the checked write (`addToWeekChecked`), notices in the 인박스 tone. */
	private async addToWeek(monthKey: string, monday: string, text: string, side: Side): Promise<boolean> {
		if (this.busy) {
			new Notice("다른 저장이 끝나는 중이에요. 잠시 뒤 다시 눌러 주세요.");
			return false;
		}
		const wk = `W${String(isoWeekNo(monday)).padStart(2, "0")}`;
		const allocKey = allocFileOf(monday);
		this.busy = true;
		let ok = false;
		try {
			const r = await addToWeekChecked(
				vaultIO(this.app),
				{ month: this.monthPath(monthKey), alloc: this.monthPath(allocKey), index: normalizePath(`${this.plugin.settings.deskCalendarFolder}/${DESK_INDEX_FILE}`) },
				monthKey,
				monday,
				allocKey,
				text,
				side,
				todayIsoLocal(),
			);
			ok = r.ok;
			if (r.ok) new Notice(`${wk} 이번 주 할 일에 넣었어요.${this.hiddenSideNote(side)}`, this.hiddenSideNote(side) ? 8000 : undefined);
			else if (r.reason === "conflict") new Notice(INBOX_CONFLICT_NOTICE);
			else if (r.reason === "duplicate") new Notice(`인박스에 같은 할 일이 이미 있어요. 그 줄을 이 주로 끌어 놓아 주세요.${this.plugin.settings.deskShowAssignedInbox ? "" : "\n이미 배정된 줄이면 「배정된 일도 보기」로 보여요."}`);
			else if (r.reason === "section-missing") new Notice(`인박스(## 이달 중)나 ${wk}의 「### 이번 주」가 없어요.`);
			else if (r.reason === "file-missing") new Notice(`Desk Calendar 파일이 없어요 (${monthKey === allocKey ? monthKey : `${monthKey} · ${allocKey}`}). 먼저 새 달을 만들어 주세요.`);
			else if (r.reason === "empty-text") new Notice("내용을 적어 주세요.");
			else {
				console.error("[MyLogs] 이번 주 할 일 추가 실패", r.message);
				new Notice(`MyLogs: 이번 주 할 일에 추가하지 못했어요.${r.message ? `\n${r.message}` : ""}`);
			}
		} catch (err) {
			console.error("[MyLogs] 이번 주 할 일 추가 실패", err);
			new Notice("MyLogs: 파일에 쓰지 못했어요. 콘솔을 확인해 주세요.");
		} finally {
			this.busy = false;
			this.pendingReload = false;
			await this.reload();
		}
		return ok;
	}

	/**
	 * 인박스에 직접 추가: one line at the end of `## 이달 중` of `monthKey` through the checked batch
	 * (`addToInboxChecked`: month file + Desk Calendar Index, cancelled when either changed since the
	 * read). Shows the Notice; true when written (the modal closes), false keeps the modal open.
	 */
	private async addToInbox(monthKey: string, text: string, kind: InboxKind, side: Side): Promise<boolean> {
		if (this.busy) {
			new Notice("다른 저장이 끝나는 중이에요. 잠시 뒤 다시 눌러 주세요.");
			return false;
		}
		const label = kind === "task" ? "할 일" : "일정";
		this.busy = true;
		let ok = false;
		try {
			const r = await addToInboxChecked(
				vaultIO(this.app),
				{ month: this.monthPath(monthKey), index: normalizePath(`${this.plugin.settings.deskCalendarFolder}/${DESK_INDEX_FILE}`) },
				monthKey,
				text,
				kind,
				side,
				todayIsoLocal(),
			);
			ok = r.ok;
			if (r.ok) new Notice(`인박스에 ${label}을(를) 넣었어요.${this.hiddenSideNote(side)}`, this.hiddenSideNote(side) ? 8000 : undefined);
			else if (r.reason === "conflict") new Notice(INBOX_CONFLICT_NOTICE);
			else if (r.reason === "duplicate") new Notice(`인박스에 같은 ${label}이 이미 있어요.${this.plugin.settings.deskShowAssignedInbox ? "" : "\n이미 배정된 줄이면 「배정된 일도 보기」로 보여요."}`);
			else if (r.reason === "section-missing") new Notice("이 달 파일에 인박스(## 이달 중)가 없어요.");
			else if (r.reason === "file-missing") new Notice(`${monthKey} Desk Calendar 파일이 없어요. 먼저 새 달을 만들어 주세요.`);
			else if (r.reason === "empty-text") new Notice("내용을 적어 주세요.");
			else {
				console.error("[MyLogs] 인박스 추가 실패", r.message);
				new Notice(`MyLogs: 인박스에 추가하지 못했어요.${r.message ? `\n${r.message}` : ""}`);
			}
		} catch (err) {
			console.error("[MyLogs] 인박스 추가 실패", err);
			new Notice("MyLogs: 파일에 쓰지 못했어요. 콘솔을 확인해 주세요.");
		} finally {
			this.busy = false;
			this.pendingReload = false;
			await this.reload();
		}
		return ok;
	}

	private renderDuringItem(ul: HTMLElement, it: DeskItem, ctx: Ctx): void {
		if (it.item.kind === null) return this.renderRaw(ul, it);
		const res = resolveDuring(it, ctx.widx, ctx.didx);
		const { li, body, meta } = this.itemShell(ul, it, res.state, " dc-ai");
		this.itemText(li, body, it);
		if (it.item.assignWeek.length) {
			const to = body.createSpan({ cls: "dc-to", text: "→ " });
			for (const [no, x] of res.targets) {
				const chip = to.createSpan({ cls: "dc-dt", text: `W${String(no).padStart(2, "0")}` });
				if (!x) chip.addClass("dc-miss");
				else if (resolveAlloc(x, ctx.didx).state === "done") chip.addClass("dc-ok");
			}
		} else if (res.state === "unassigned") {
			body.createSpan({ cls: "dc-to" }).createSpan({ cls: "dc-dt dc-un", text: "미배정" });
		}
		const warn = res.missing.length ? "배정한 주의 이번 주 할 일에 같은 항목이 없어요" : it.problems.length ? it.problems.join(" · ") : null;
		this.finishMeta(body, meta, it, warn);
		this.decorate(li, it, "during", isOpenInboxEvent(it) ? "일정 · 날짜 칸으로 끌어 그날에 넣기" : `${STATUS_LABEL[it.item.status]} · 이번 주 할 일 칸으로 끌어 주에 배정`);
	}

	private renderAllocItem(ul: HTMLElement, it: DeskItem, ctx: Ctx): void {
		if (it.item.kind === null) return this.renderRaw(ul, it);
		const res = resolveAlloc(it, ctx.didx);
		const { li, body, meta } = this.itemShell(ul, it, res.state, " dc-ai");
		this.itemText(li, body, it);
		if (it.assign.length) {
			const to = body.createSpan({ cls: "dc-to", text: "→ " });
			for (const [d, x] of res.targets) {
				const chip = to.createSpan({ cls: "dc-dt", text: `${+d.slice(5, 7)}/${+d.slice(8, 10)}` });
				if (!x) chip.addClass("dc-miss");
				else if (x.item.status === "done") chip.addClass("dc-ok");
				else if (x.item.status === "moved" || x.item.status === "cancelled") chip.addClass("dc-off");
				// 「×」: take this day off (the open copy goes too). Not for a closed day: that is the record.
				if (isOpenTask(it) && (!x || x.item.status === "scheduled")) this.dateChipRemove(chip, it, d);
			}
		} else if (res.state === "unassigned") {
			body.createSpan({ cls: "dc-to" }).createSpan({ cls: "dc-dt dc-un", text: "미배정" });
		}
		const warn = res.missing.length ? "배정한 날짜 칸에 같은 항목이 없어요" : it.problems.length ? it.problems.join(" · ") : null;
		this.finishMeta(body, meta, it, warn);
		this.decorate(li, it, "alloc", "날짜 칸으로 끌어 배정");
	}

	/** The 「×」 on an 이번 주 할 일 date chip (`planRemoveDate`). */
	private dateChipRemove(chip: HTMLElement, it: DeskItem, iso: string): void {
		chip.addClass("has-x");
		const x = chip.createEl("button", { cls: "dc-dt-x", text: "×", attr: { type: "button", "aria-label": `${+iso.slice(5, 7)}/${+iso.slice(8, 10)} 배정 빼기` } });
		tip(x, "이 날짜 배정만 빼요. 그날 칸의 줄도 함께 빠지고, 할 일은 이번 주 할 일에 남아요");
		for (const ev of ["mousedown", "pointerdown", "touchstart"] as const) x.addEventListener(ev, (e) => e.stopPropagation());
		x.addEventListener("click", (e) => {
			e.preventDefault();
			e.stopPropagation();
			const ctx = this.ctx!;
			void this.exec(planRemoveDate(it, iso, pairedCopies(it, ctx.months), ctx.today));
		});
	}

	private renderDayItem(ul: HTMLElement, it: DeskItem, ctx: Ctx): void {
		if (it.item.kind === null) return this.renderRaw(ul, it);
		const { li, body, meta } = this.itemShell(ul, it, it.item.status);
		if (it.item.time) body.createSpan({ cls: "dc-tm", text: it.item.time });
		this.itemText(li, body, it);
		this.finishMeta(body, meta, it, it.problems.length ? it.problems.join(" · ") : null);

		const toggleable = it.item.kind === "task" && (it.item.status === "scheduled" || it.item.status === "done");
		if (toggleable) {
			const sym = li.querySelector(".dc-sym") as HTMLElement;
			sym.addClass("is-clickable");
			sym.setAttrs({ role: "checkbox", tabindex: "0", "aria-checked": String(it.item.status === "done"), "aria-label": `${it.item.text} 완료 표시` });
			const toggle = (e: Event) => {
				e.preventDefault();
				e.stopPropagation();
				li.addClass("is-pending");
				void this.toggleProjectAware(it, ctx.today);
			};
			sym.addEventListener("click", toggle);
			sym.addEventListener("keydown", (e) => {
				if (e.key === " " || e.key === "Enter") toggle(e);
			});
		}
		this.decorate(li, it, "day", isOpenTask(it) ? "다른 날로 끌어 옮기기 · 이번 주 할 일 칸으로 끌어 배정 취소" : "");
	}

	private renderRaw(ul: HTMLElement, it: DeskItem): void {
		const li = ul.createEl("li", { cls: "dc-it dc-raw" });
		li.createSpan({ cls: "dc-txt", text: it.line.trim() });
		tip(li.createSpan({ cls: "dc-warnmark", text: "?" }), it.problems.join(" · ") || "형식 확인 필요");
	}

	/** Drag source + item menu (⋯ button and right-click). */
	private decorate(li: HTMLElement, it: DeskItem, kind: Drag["kind"], hint: string): void {
		if (isOpenTask(it) || (kind === "during" && isOpenInboxEvent(it))) {
			li.addClass("dc-draggable");
			li.draggable = true;
			li.addEventListener("dragstart", (e) => this.onDragStart(e, { kind, item: it }, li));
			li.addEventListener("dragend", () => this.onDragEnd());
		}
		const more = li.createEl("button", { cls: "dc-more", text: "⋯", attr: { type: "button", "aria-label": "항목 메뉴" } });
		more.addEventListener("click", (e) => {
			e.stopPropagation();
			this.openMenu(e, it, kind, li);
		});
		// Phone: a tap opens the move sheet (`./mobile.ts`); the popover is the long press.
		if (!Platform.isMobile) li.addEventListener("click", (e) => {
			if ((e.target as HTMLElement).closest("button, a, [role='checkbox'], .dc-cal li.is-expanded .dc-txt")) return;
			this.openMenu(e, it, kind, li);
		});
		li.addEventListener("contextmenu", (e) => {
			e.preventDefault();
			this.openMenu(e, it, kind, li);
		});
	}

	private async toggleProjectAware(it: DeskItem, today: string): Promise<void> {
  if(this.busy)return; this.busy=true; let handled=false;
  try { handled=await toggleLinkedProjectTask(this.plugin,this.monthPath(it.file),it.index,it.line,today); }
  catch(e){handled=true;new Notice(e instanceof Error?e.message:String(e));}
  finally{this.busy=false;}
  if(handled)await this.reload();else await this.exec(planToggle(it,today));
 }

	// ── Wall Calendar → this month ──

	/** Open Wall Calendar lines of this month that are not in the Desk Calendar yet. */
	private wallLines(): WallLine[] {
		if (this.wallText === null) return [];
		const ym = parseMonthKey(this.month);
		if (!ym) return [];
		const sec = parseWallYear(this.wallText, ym.year).months[ym.month - 1];
		return (sec?.lines ?? []).filter((l) => l.item.ok && l.item.status === "scheduled" && (l.item.kind === "task" || l.item.kind === "event"));
	}

	private renderWallItems(band: HTMLElement): void {
		const lines = this.wallLines();
		if (!lines.length) return;
		const box = band.createDiv({ cls: "dc-wallin" });
		tip(box.createDiv({ cls: "dc-lbl dc-wallin-lbl", text: `Wall Calendar에서 · ${lines.length}` }), Platform.isMobile ? "Wall Calendar에 적은 이달의 일이에요. 누르면 인박스나 날짜에 넣어요." : "Wall Calendar에 적은 이달의 일이에요. 날짜 칸이나 이달 중으로 끌어 넣어요.");
		const ul = box.createEl("ul", { cls: "dc-wallin-items" });
		for (const l of lines) {
			const li = ul.createEl("li", { cls: `dc-it dc-k-${l.item.kind} dc-s-scheduled dc-wallin-it` });
			li.createSpan({ cls: "dc-sym", attr: { "aria-hidden": "true" } });
			const body = li.createSpan({ cls: "dc-body" });
			if (l.item.start) body.createSpan({ cls: "dc-tm", text: `${+l.item.start.slice(5, 7)}/${+l.item.start.slice(8, 10)}` });
			body.createSpan({ cls: "dc-txt", text: l.item.text });
			if (Platform.isMobile) {
				li.addEventListener("click", () => void this.chooseWallTarget(l));
				continue;
			}
			li.draggable = true;
			li.addClass("dc-draggable");
			li.addEventListener("dragstart", (e) => {
				this.wallDrag = l;
				e.dataTransfer?.setData("text/plain", l.line.trim());
				if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
				li.addClass("dc-dragging");
				this.rootEl.addClass("dc-is-dragging", "dc-wall-dragging");
			});
			li.addEventListener("dragend", () => {
				this.wallDrag = null;
				li.removeClass("dc-dragging");
				this.rootEl.removeClass("dc-is-dragging", "dc-wall-dragging");
				this.rootEl.querySelectorAll(".dc-drop-hover").forEach((x) => x.removeClass("dc-drop-hover"));
			});
		}
	}

	/** Day cell (`iso`) or 이달 중 (`null`) accepts a dragged Wall line. */
	private wallDropZone(el: HTMLElement, iso: string | null): void {
		el.addEventListener("dragover", (e) => {
			if (!this.wallDrag) return;
			e.preventDefault();
			// ⌥ on an 이번 주 할 일 → day: add the day (여러 날), shown as a copy cursor.
			if (e.dataTransfer) e.dataTransfer.dropEffect = e.altKey && this.drag?.kind === "alloc" ? "copy" : "move";
			el.addClass("dc-drop-hover");
		});
		el.addEventListener("dragleave", (e) => {
			if (this.wallDrag && !el.contains(e.relatedTarget as Node | null)) el.removeClass("dc-drop-hover");
		});
		el.addEventListener("drop", (e) => {
			const l = this.wallDrag;
			if (!l) return;
			e.preventDefault();
			e.stopPropagation();
			el.removeClass("dc-drop-hover");
			this.wallDrag = null;
			void this.takeFromWall(l, iso);
		});
	}

	private async chooseWallTarget(l: WallLine): Promise<void> {
		const first = `${this.month}-01`;
		await actionSheet(this.app, l.item.text, [
			{ label: "인박스에 넣기", icon: "inbox", run: () => this.takeFromWall(l, null) },
			{
				label: "날짜 고르기…",
				icon: "calendar",
				run: async () => {
					const d = await pickDate(this.app, "어느 날에 넣을까요?", l.item.start?.startsWith(this.month) ? l.item.start : todayIsoLocal().startsWith(this.month) ? todayIsoLocal() : first);
					if (d && d.startsWith(this.month)) await this.takeFromWall(l, d);
					else if (d) new Notice("이 달 안의 날짜를 골라 주세요.");
				},
			},
		]);
	}

	/** Wall line → this Desk month (a day or 이달 중); the Wall line becomes `→ [[Desk]]`. One checked batch. */
	private async takeFromWall(l: WallLine, iso: string | null): Promise<void> {
		if (this.busy) return;
		const ym = parseMonthKey(this.month);
		if (!ym) return;
		this.busy = true;
		try {
			const io = vaultIO(this.app);
			const wallPath = this.wallPath(ym.year), deskPath = this.monthPath(this.month);
			const wall = await io.read(wallPath), desk = await io.read(deskPath);
			if (wall === null || desk === null) throw new Error("Wall Calendar나 Desk Calendar 파일이 없어요.");
			const target: WallTarget = { month: ym.month, index: l.index, line: l.line };
			const today = todayIsoLocal();
			const put = insertIntoDesk(desk, deskLineFor(l.line.replace(/^\s*[-*+]\s+/, ""), l.item), iso);
			if (!put.ok) throw new Error(iso ? `Desk Calendar에 ${iso} 칸이 없어요.` : "Desk Calendar에 이달 중 섹션이 없어요.");
			const sent = markSentToDesk(wall, ym.year, target, deskLink(this.plugin.settings.deskCalendarFolder, ym.year, ym.month));
			if (!sent.ok) throw new Error("Wall Calendar 줄이 그새 바뀌었어요. 다시 그렸어요.");
			await commitBatch(io, [
				{ path: deskPath, before: desk, after: setFrontmatterScalar(put.text, "updated", today) },
				{ path: wallPath, before: wall, after: setFrontmatterScalar(sent.text, "updated", today) },
			]);
			await logDeskChange(this.plugin, `Wall Calendar에서 「${l.item.text}」 → ${iso ?? "이달 중"}`);
			new Notice(`「${l.item.text}」을(를) ${iso ? `${+iso.slice(5, 7)}월 ${+iso.slice(8, 10)}일` : "인박스"}에 넣었어요.`);
		} catch (err) {
			new Notice(err instanceof Error ? err.message : String(err));
		} finally {
			this.busy = false;
			await this.reload();
		}
	}

	// ── drag and drop ──

	private addZone(el: HTMLElement, z: Omit<DropZone, "el">): void {
		const zone: DropZone = { el, ...z };
		this.zones.push(zone);
		el.addEventListener("dragover", (e) => {
			if (!this.drag || !zone.accepts(this.drag)) return;
			e.preventDefault();
			if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
			el.addClass("dc-drop-hover");
		});
		el.addEventListener("dragleave", (e) => {
			const to = e.relatedTarget as Node | null;
			if (!to || !el.contains(to)) el.removeClass("dc-drop-hover");
		});
		el.addEventListener("drop", (e) => {
			const d = this.drag;
			el.removeClass("dc-drop-hover");
			if (!d || !zone.accepts(d)) return;
			e.preventDefault();
			e.stopPropagation();
			this.onDragEnd();
			zone.drop(d, e);
		});
	}

	private onDragStart(e: DragEvent, d: Drag, li: HTMLElement): void {
		if (this.busy) {
			e.preventDefault();
			return;
		}
		this.drag = d;
		e.dataTransfer?.setData("text/plain", d.item.line.trim());
		if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
		li.addClass("dc-dragging");
		this.rootEl.addClass("dc-is-dragging");
		for (const z of this.zones) if (z.accepts(d)) z.el.addClass("dc-drop-ok");
	}

	private onDragEnd(): void {
		this.drag = null;
		this.rootEl.removeClass("dc-is-dragging");
		this.rootEl.querySelectorAll(".dc-drop-ok, .dc-drop-hover, .dc-dragging").forEach((el) => el.removeClass("dc-drop-ok", "dc-drop-hover", "dc-dragging"));
		if (this.pendingReload && !this.busy) {
			this.pendingReload = false;
			this.scheduleReload();
		}
	}

	// ── item menu (let-go choices) ──

	private openMenu(_e: MouseEvent, it: DeskItem, kind: Drag["kind"], anchor: HTMLElement): void {
		const menu = new ItemPopover();
		const ctx = this.ctx!;
		const st = it.item.status === "cancelled" && it.item.kind === "task" ? "놓아줌" : STATUS_LABEL[it.item.status];
		menu.title = it.item.text || it.line.trim();
		menu.badge = `${KIND_LABEL[it.item.kind ?? "note"]} · ${st}`;
		menu.row("자리", it.section === "day" ? `${it.date}${it.item.time ? ` ${it.item.time}` : ""}` : it.section === "alloc" ? `W${String(isoWeekNo(it.monday!)).padStart(2, "0")} 이번 주 할 일` : "인박스");
		if (it.item.movedTo) menu.row("보낸 곳", it.item.movedTo);
		if (it.item.goal) menu.row("목표", it.item.goal, () => this.openGoal(it.item.goal));
		for (const [k, v] of it.item.fields) {
			if (!v || k === "goal" || k === "task") continue;
			if (k === "project") menu.row("프로젝트", this.milestones.titleOf?.(v) ?? v, () => void this.plugin.openProjectAt(v));
			else menu.row(FIELD_LABEL[k] ?? k, k === "moved" ? `${v}번` : v);
		}
		const placed = placeLine(it.line, this.milestones.plan);
		if (placed.milestone) menu.row("마일스톤", `◆ ${placed.milestone.title}${placed.milestone.due ? ` · ${placed.milestone.due}` : ""}`, () => void this.plugin.openProjectAt(placed.project!.path));
		if (it.problems.length) menu.row("형식 확인", it.problems.join(" · "));
		if (it.item.kind === "task" && it.item.status === "scheduled" && !placed.milestone) {
			menu.addItem((i) => i.setTitle(placed.project ? "마일스톤에 잇기…" : "프로젝트에 잇기…").setIcon("link").setHint("이 할 일이 어느 마일스톤 · 프로젝트의 일인지 붙여요. 연결은 프로젝트 허브에 적혀요").onClick(() => void this.linkItem(it)));
		}
		if (kind === "day" && it.item.kind === "task" && (it.item.status === "scheduled" || it.item.status === "done")) {
			menu.addItem((i) =>
				i
					.setTitle(it.item.status === "done" ? "완료 취소" : "완료")
					.setIcon("check")
					.onClick(() => void this.toggleProjectAware(it, ctx.today)),
			);
		}
		if (kind === "during" && isOpenTask(it) && !it.item.assignWeek.length && !it.item.assignRaw.length) {
			menu.addItem((i) =>
				i.setTitle("다른 달로…").setIcon("calendar-clock").setHint("그 달 인박스로 옮겨요. Desk Calendar가 없는 달이면 Wall Calendar로 가요").onClick(async () => {
					if (await deskOtherMonth({ host: this.plugin, it, months: ctx.months, today: ctx.today })) await this.reload();
				}),
			);
		}
		if (kind === "day" && isOpenTask(it)) {
			menu.addSeparator();
			menu.addItem((i) => i.setTitle("다른 날…").setIcon("calendar").setHint("이번 달 안에서 할 날을 다시 정해요").onClick(() => void this.chooseOtherDay(it)));
			menu.addItem((i) => i.setTitle("미래로…").setIcon("calendar-clock").setHint("아직 Desk Calendar가 없는 먼 달로 보내요 (Wall Calendar)").onClick(() => void this.chooseFuture(it)));
			menu.addItem((i) => i.setTitle("서랍에…").setIcon("archive").setHint("하기로 했지만 지금은 아니에요. 다시 꺼낼 조건을 붙여 Drawer에 둬요").onClick(() => void this.chooseDrawer(it)));
			menu.addItem((i) => i.setTitle("쪼개기…").setIcon("scissors").setHint("너무 커서 못 했다면 작은 다음 행동으로 나눠요").onClick(() => void this.chooseSplit(it)));
			menu.addItem((i) => i.setTitle("놓아주기…").setIcon("circle-slash").setHint("하지 않기로 해요. 이유를 한 줄 남겨요").onClick(() => void this.chooseLetGo(it)));
		}
		if (it.item.kind === "event" && it.item.status === "scheduled") {
			menu.addItem((i) => i.setTitle("행사 취소 (취소선)").setIcon("x").onClick(() => void this.exec(planCancelEvent(it, ctx.today))));
		}
		menu.addSeparator();
		if (it.item.kind !== null && !projectRef(it.item.raw)) {
			const other = it.side === "회사" ? "개인" : "회사";
			menu.addItem((i) => i.setTitle(`${other} 일로`).setIcon("arrow-left-right").setHint(other === "회사" ? "줄 끝에 #회사를 붙여요" : "#회사를 떼요").onClick(() => void this.exec(planSetSide(it, other, pairedCopies(it, ctx.months), ctx.today))));
		}
		menu.addItem((i) => i.setTitle("수정…").setIcon("pencil").onClick(() => void this.editItem(it)));
		menu.addItem((i) =>
			i
				.setTitle("삭제…")
				.setIcon("trash-2")
				.setWarning(true)
				.onClick(() => void this.deleteItem(it)),
		);
		menu.addSeparator();
		menu.addItem((i) => i.setTitle("파일에서 보기").setIcon("file-text").onClick(() => void this.openAt(it.file, it.index)));
		menu.show(anchor);
	}

	// ── 수정 / 삭제 ──

	private sectionLabel(it: DeskItem): string {
		if (it.section === "during") return "인박스";
		if (it.section === "alloc") return "이번 주 할 일";
		return it.date ?? "";
	}

	private async editItem(it: DeskItem): Promise<void> {
		const ctx = this.ctx!;
		const body = it.line.replace(/^\s*[-*+]\s+/, "");
		const copies = pairedCopies(it, ctx.months);
		const hasWhy = it.item.status === "cancelled" || !!getField(body, "why");
		const isDay = it.section === "day";
		const v = await askForm(this.app, {
			title: `${KIND_LABEL[it.item.kind ?? "note"]} 수정 · ${this.sectionLabel(it)}`,
			desc: copies.length
				? `배정된 다른 칸(${copies.map((x) => this.sectionLabel(x)).join(", ")})도 같이 고쳐요.`
				: undefined,
			fields: [
				{ key: "title", label: "제목", type: "text", value: splitTitle(contentText(body, TIME_LEAD_RE)).title, desc: `한눈에 보이게 한 줄로 (${TITLE_SOFT_MAX}자 안팎). 달력에는 제목만 보여요.` },
				{ key: "detail", label: "세부", type: "textarea", value: splitTitle(contentText(body, TIME_LEAD_RE)).detail, placeholder: "장소·연락처·메모 (선택). 마우스를 올리면 보여요." },
				{ key: "time", label: "시각", type: "text", value: splitContent(body, TIME_LEAD_RE).lead.trim(), placeholder: "14:00 (비우면 없음)" },
				...(isDay ? [{ key: "date", label: "날짜", type: "date" as const, value: it.date!, desc: "잘못 적은 날을 고칠 때. 미루는 것은 「다른 날…」이에요." }] : []),
				{ key: "goal", label: "목표", type: "text", value: getField(body, "goal"), placeholder: "연결할 목표 (선택)" },
				{ key: "project", label: "프로젝트", type: "text", value: getField(body, "project"), placeholder: "연결할 프로젝트 (선택)" },
				...(hasWhy ? [{ key: "why", label: "이유", type: "text" as const, value: getField(body, "why") }] : []),
			],
			validate: (x) => {
				const out: string[] = [];
				if (!x.title) out.push("제목을 적어 주세요.");
				if (normalizeTime(x.time) === null) out.push("시각은 HH:MM 형식이에요 (예: 09:30, 14:00~15:00).");
				if (isDay && !/^\d{4}-\d{2}-\d{2}$/.test(x.date)) out.push("날짜를 골라 주세요.");
				if (hasWhy && it.item.status === "cancelled" && it.item.kind === "task" && !x.why) out.push("놓아준 할 일에는 이유가 있어야 해요.");
				return out;
			},
		});
		if (!v) return;
		const fields: Record<string, string> = { goal: v.goal, project: v.project };
		if (hasWhy) fields.why = v.why;
		const time = normalizeTime(v.time) ?? undefined;
		const date = isDay && v.date !== it.date ? v.date : undefined;
		if (date && !dayExists(ctx, date) && !this.fileAt(this.monthPath(date.slice(0, 7)))) {
			new Notice(`${date.slice(0, 7)} Desk Calendar 파일이 없어요. 먼저 새 달을 만들어 주세요.`);
			return;
		}
		const alloc = date ? findPairAlloc(it, ctx.months) : null;
		const text = joinTitle(v.title, v.detail);
		const change = {
			text: text !== contentText(body, TIME_LEAD_RE) ? text : undefined,
			time: time !== splitContent(body, TIME_LEAD_RE).lead.trim() ? time : undefined,
			fields,
			date,
		};
		await this.exec(planEdit(it, change, copies, alloc, ctx.today));
	}

	private async deleteItem(it: DeskItem): Promise<void> {
		const ctx = this.ctx!;
		const notes: string[] = [];
		const copies = pairedCopies(it, ctx.months);
		if (it.section === "day") {
			const alloc = findPairAlloc(it, ctx.months);
			if (alloc) notes.push(`이번 주 할 일 「${alloc.item.text}」의 → ${+it.date!.slice(5, 7)}/${+it.date!.slice(8, 10)} 배정도 지워요.`);
			const pad = normalizePath(`${this.plugin.settings.dailyPadFolder}/${it.date!.slice(0, 4)}/${it.date}.md`);
			if (this.fileAt(pad)) notes.push(`${it.date} Daily Pad가 이 날짜 칸을 embed로 보여 줘요. 거기서도 사라져요.`);
		} else if (it.section === "alloc") {
			const parents = copies.filter((x) => x.section === "during");
			if (parents.length) notes.push(`인박스 「${parents[0].item.text}」의 → W${String(isoWeekNo(it.monday!)).padStart(2, "0")} 배정도 지워요.`);
		}
		// 2026-11-30: the copies further down go too (open ones); closed ones stay as the record unless chosen.
		const open = deleteCascade(it, ctx.months);
		const closed = deleteCascade(it, ctx.months, true).filter((x) => !open.includes(x));
		const where = (xs: DeskItem[]) => xs.map((x) => (x.section === "day" ? `${+x.date!.slice(5, 7)}/${+x.date!.slice(8, 10)}` : "이번 주 할 일")).join(", ");
		if (open.length) notes.push(`옮겨 적은 사본 ${open.length}줄(${where(open)})도 함께 지워요.`);
		if (closed.length) notes.push(`완료·옮김으로 끝난 사본 ${closed.length}줄(${where(closed)})은 기록으로 남겨요.`);
		if (getField(it.line, "from") === "Wall Calendar") notes.push("Wall Calendar에서 온 줄이에요. Wall Calendar의 원래 줄(→ [[…]] 표시)은 기록으로 남아요.");
		const task = isOpenTask(it) && it.section === "day";
		const event = it.item.kind === "event" && it.item.status === "scheduled";
		const ans = await confirmDelete(this.app, {
			title: `${KIND_LABEL[it.item.kind ?? "note"]} 삭제`,
			removes: [`${this.monthPath(it.file)} · ${this.sectionLabel(it)}`, it.line.trim()],
			notes,
			footer: "잘못 넣은 줄, 중복, 테스트 데이터를 지울 때 써요.",
			alt: task
				? { label: "놓아주기 (기록 남김)", desc: "하지 않기로 한 일이면 지우지 말고 이유와 함께 놓아주기로 남길 수 있어요." }
				: event
					? { label: "행사 취소 (취소선)", desc: "취소된 행사면 지우지 말고 취소 표시로 남길 수 있어요." }
					: closed.length
						? { label: `끝난 사본까지 모두 지우기 (${open.length + closed.length + 1}줄)`, desc: "중복이나 잘못 넣은 줄이면 완료한 사본도 함께 지워요." }
						: undefined,
		});
		if (ans === "delete") await this.exec(planDelete(it, ctx.months, ctx.today));
		else if (ans === "alt" && !task && !event && closed.length) await this.exec(planDelete(it, ctx.months, ctx.today, { withDone: true }));
		else if (ans === "alt" && task) await this.chooseLetGo(it);
		else if (ans === "alt" && event) await this.exec(planCancelEvent(it, ctx.today));
	}

	/** The third-postpone check. Returns false when the move should not go ahead. */
	private async thirdMoveGate(it: DeskItem): Promise<boolean> {
		const n = movedCount(it.line);
		if (n < 2) return true;
		const a = await askThirdMove(this.app, it.item.text, n);
		if (a === "proceed") return true;
		if (a === "letgo") await this.chooseLetGo(it);
		else if (a === "split") await this.chooseSplit(it);
		return false;
	}

	/** Desktop 주 보기 for the week starting `monday` (moving to the month holding its Thursday). */
	/** Open 주 보기 at a week (from Wall's Desk rows: tasks show there even when the month level hides them). */
	openWeekAt(monday: string): void {
		this.openWeek(monday);
	}

	private openWeek(monday: string | null): void {
		this.deskWeek = monday;
		const month = monday ? addDays(monday, 3).slice(0, 7) : null;
		if (month && month !== this.month) void this.goTo(month);
		else this.render();
	}

	/**
	 * Desktop 주 보기 (계획 「할 일의 레벨」): 아직 날짜 없는 일 on the left (이번 주 할 일 without a date,
	 * 이달 중, 진행 · 대기 projects' undated tasks — all draggable onto a day), the seven day cells on
	 * the right with each day's Daily Pad 「오늘 할 일」 under it.
	 */
	private renderWeekView(root: HTMLElement, monday: string, ctx: Ctx): void {
		const seq = ++this.weekSeq;
		const sunday = addDays(monday, 6);
		const bar = root.createDiv({ cls: "dc-wkv-bar" });
		const back = bar.createEl("button", { cls: "dc-btn dc-wkv-back", attr: { type: "button" } });
		setIcon(back.createSpan(), "chevron-left");
		back.createSpan({ text: "월 보기" });
		back.addEventListener("click", () => this.openWeek(null));
		const prev = bar.createEl("button", { cls: "dc-btn", attr: { type: "button", "aria-label": "이전 주" } });
		setIcon(prev, "chevron-left");
		prev.addEventListener("click", () => this.openWeek(addDays(monday, -7)));
		const title = bar.createDiv({ cls: "dc-wkv-title" });
		title.createSpan({ cls: "dc-wk-no", text: `W${String(isoWeekNo(monday)).padStart(2, "0")}` });
		title.createSpan({ text: `${+monday.slice(5, 7)}/${+monday.slice(8, 10)} – ${+sunday.slice(5, 7)}/${+sunday.slice(8, 10)}` });
		const next = bar.createEl("button", { cls: "dc-btn", attr: { type: "button", "aria-label": "다음 주" } });
		setIcon(next, "chevron-right");
		next.addEventListener("click", () => this.openWeek(addDays(monday, 7)));
		const thisWeek = bar.createEl("button", { cls: "dc-btn", text: "이번 주", attr: { type: "button" } });
		thisWeek.toggleClass("is-active", monday <= ctx.today && ctx.today <= sunday);
		thisWeek.addEventListener("click", () => this.openWeek(addDays(ctx.today, -weekdayMon0(ctx.today))));

		const wrap = root.createDiv({ cls: "dc-wkv" });
		const loose = wrap.createEl("aside", { cls: "dc-wkv-loose" });
		const looseHead = loose.createDiv({ cls: "dc-lbl dc-wkv-loose-head" });
		tip(looseHead.createSpan({ text: "아직 날짜 없는 일" }), "이번 주 할 일 · 인박스 · 프로젝트에서 날짜가 없는 일. 날짜 칸으로 끌어 놓으면 그날로 배정돼요");
		if (allocWeek(ctx, monday)) this.renderWeekAddButton(looseHead, monday, ctx.cur!);
		const group = (label: string, hint: string) => {
			const g = loose.createDiv({ cls: "dc-wkv-group" });
			tip(g.createDiv({ cls: "dc-wkv-glabel", text: label }), hint);
			return g.createEl("ul", { cls: "dc-items" });
		};
		const cur = ctx.cur!;
		const alloc = (allocWeek(ctx, monday)?.alloc ?? []).filter((it) => isOpenTask(it) && !it.assign.length);
		if (alloc.length) {
			const ul = group(`이번 주 할 일 ${alloc.length}`, "이번 주에 하기로 한 일 중 날짜를 아직 정하지 않은 일");
			for (const it of alloc) this.renderAllocItem(ul, it, ctx);
		}
		// 인박스 = not in any week yet. A task already put in a week shows once, as 이번 주 할 일 (or on its day).
		// 인박스 일정 (날짜 미정) too: dropped on a day, it goes straight there.
		const during = cur.during.filter(isUnassignedInbox);
		if (during.length) {
			const ul = group(`인박스 ${during.length}`, "이달 안에 할 일·일정, 아직 날짜를 정하지 않은 것. 할 일은 이번 주 할 일을 거쳐, 일정은 바로 그날로 배정돼요");
			for (const it of during) this.renderDuringItem(ul, it, ctx);
		}
		const projects = loose.createDiv({ cls: "dc-wkv-projects" });
		projects.createDiv({ cls: "dc-empty-note", text: "프로젝트 할 일 불러오는 중…" });

		const grid = wrap.createDiv({ cls: "dc-wkv-days" });
		const days = Array.from({ length: 7 }, (_, i) => addDays(monday, i));
		const cells = new Map<string, HTMLElement>();
		for (const iso of days) {
			const col = grid.createDiv({ cls: "dc-wkv-day", attr: { "data-iso": iso } });
			this.renderDayCell(col, iso, cur, ctx);
			const cell = col.querySelector<HTMLElement>(".dc-day")!;
			cell.removeClass("dc-out");
			cells.set(iso, cell);
		}
		void (async () => {
			const groups = await this.projectBacklog();
			if (seq !== this.weekSeq) return;
			projects.empty();
			for (const g of groups) {
				const pg = projects.createDiv({ cls: "dc-wkv-group" });
				tip(pg.createDiv({ cls: "dc-wkv-glabel", text: `${g.project} ${g.tasks.length}` }), "프로젝트에서 만든, 날짜가 아직 없는 할 일");
				const ul = pg.createEl("ul", { cls: "dc-items" });
				for (const t of g.tasks) {
					const li = ul.createEl("li", { cls: "dc-it dc-k-task dc-s-scheduled dc-wkv-ptask" });
					li.createSpan({ cls: "dc-sym", attr: { "aria-hidden": "true" } });
					li.createSpan({ cls: "dc-body", text: taskLabel(t) });
					scheduleSource(li, this.plugin, { kind: "task", projectPath: t.path, projectId: t.projectId, title: taskLabel(t), task: t });
				}
			}
			if (!loose.querySelector("li.dc-it")) loose.createDiv({ cls: "dc-empty-note", text: "모두 날짜가 정해졌어요" });
		})();
		void (async () => {
			for (const iso of days) {
				const tasks = await this.padTasks(iso);
				if (seq !== this.weekSeq) return;
				appendPadTasks(cells.get(iso)!, tasks, (pt) => void this.togglePadTask(iso, pt).then(() => this.render()));
			}
		})();
	}

	/** 주 보기: 이달 중 → that week's 이번 주 할 일 → the day (the two desktop drops in a row). */
	private async assignDuringToDay(it: DeskItem, iso: string): Promise<void> {
		const monday = addDays(iso, -weekdayMon0(iso));
		if (!allocWeek(this.ctx!, monday)) {
			new Notice("그 주의 「이번 주 할 일」 칸이 없어요. Desk Calendar 파일을 확인해 주세요.");
			return;
		}
		if (!(await this.exec(this.weekPlan(it, monday, isoWeekNo(monday), allocFileOf(monday))))) return;
		await this.reload();
		const a = allocWeek(this.ctx!, monday)?.alloc?.find((x) => isOpenTask(x) && !x.assign.length && x.key === it.key);
		if (a) await this.exec(planAssignDay(a, iso, this.ctx!.today));
		await this.reload();
	}

	/** 인박스 일정 → that day: the copy goes under `### iso`, the 인박스 line gets `→ MM/DD` (`planAssignEventDay`). */
	private async assignEventToDay(it: DeskItem, iso: string): Promise<void> {
		if (!dayExists(this.ctx!, iso)) {
			new Notice(`${iso} 날짜 칸이 없어요. Desk Calendar 파일을 확인해 주세요.`);
			return;
		}
		if (await this.exec(planAssignEventDay(it, iso, this.ctx!.today))) {
			new Notice(`일정 「${it.item.text}」을(를) ${+iso.slice(5, 7)}월 ${+iso.slice(8, 10)}일에 넣었어요.`);
		}
	}

	private padPathOf(iso: string): string {
		return normalizePath(`${this.plugin.settings.dailyPadFolder}/${iso.slice(0, 4)}/${iso}.md`);
	}

	/** That day's Daily Pad 「개인 할 일」 · 「회사 할 일」 checkboxes (주 보기), the shown side(s) only. */
	private async padTasks(iso: string): Promise<PadTask[]> {
		const f = this.fileAt(this.padPathOf(iso));
		if (!f) return [];
		const text = await this.app.vault.cachedRead(f);
		const s = this.plugin.settings;
		const out: PadTask[] = [];
		for (const [section, side] of [[s.sections.today, "개인"], [s.sections.work, "회사"]] as const) {
			if (!shows(side, s.sideMode)) continue;
			const r = findSection(text, section);
			if (!r) continue;
			const range = sectionLineRange(text, r);
			for (const sl of parseBodyLines(splitLinesKeepEol(text), range.start, range.end)) {
				const m = TASK_LINE_RE.exec(sl.line);
				if (!m || sl.indent > 0 || isFlywheelLine(sl.line)) continue;
				out.push({ index: sl.index, line: sl.line, text: sl.item?.text ?? m[3].slice(1).trim(), done: m[2] !== " ", section, side });
			}
		}
		return out;
	}

	private async togglePadTask(iso: string, pt: PadTask): Promise<void> {
		const f = this.fileAt(this.padPathOf(iso));
		if (!f) return;
		let ok = false;
		await this.app.vault.process(f, (data) => {
			const r = findSection(data, pt.section);
			const res = toggleCheckbox(data, { index: pt.index, line: pt.line, scope: r ? sectionLineRange(data, r) : undefined });
			if (!res.ok) return data;
			ok = true;
			return setFrontmatterScalar(res.text, "updated", todayIsoLocal());
		});
		if (!ok) new Notice("Daily Pad에서 이 줄을 찾지 못했어요. 파일이 바뀌었어요.");
	}

	/** 진행 · 대기 projects' undated hub tasks (주 보기 아직 날짜 없는 일), the shown side only. */
	private async projectBacklog(): Promise<BacklogGroup[]> {
		return loadProjectBacklog(this.plugin);
	}

	private async scheduleProjectTask(task: ProjectTask, iso: string): Promise<void> {
		const host = this.plugin;
		try {
			const f = this.fileAt(task.path);
			if (!f) throw new Error("프로젝트 허브를 찾지 못했어요.");
			const { p } = await readProject(host, f.path);
			const fresh = (await loadProjectTasks(host, p, await this.app.vault.read(f))).find((t) => (t.key ?? t.id) === (task.key ?? task.id) && t.kind === "hub") ?? task;
			await changeProjectTask(host, p, { kind: "schedule", task: fresh, target: { kind: "day", date: iso } }, todayIsoLocal());
		} catch (err) {
			new Notice(err instanceof Error ? err.message : String(err));
		}
	}

	private async moveToDay(it: DeskItem, date: string): Promise<void> {
		if (!(await this.thirdMoveGate(it))) return;
		const ctx = this.ctx!;
		// Swap the allocation's date only when the new day is in the same week.
		const pair = it.monday && addDays(date, -weekdayMon0(date)) === it.monday ? findPairAlloc(it, ctx.months) : null;
		await this.exec(planMoveDay(it, date, pair, ctx.today));
	}

	private async chooseOtherDay(it: DeskItem): Promise<void> {
		if (!(await this.thirdMoveGate(it))) return;
		const date = await pickDate(this.app, "다른 날로 옮기기", addDays(it.date!, 1), `「${it.item.text}」을(를) 옮길 날을 골라요.`);
		if (!date || date === it.date) return;
		if (!this.fileAt(this.monthPath(date.slice(0, 7)))) {
			new Notice(`${date.slice(0, 7)} Desk Calendar 파일이 없어요. 먼저 새 달을 만들어 주세요.`);
			return;
		}
		const ctx = this.ctx!;
		const pair = it.monday && addDays(date, -weekdayMon0(date)) === it.monday ? findPairAlloc(it, ctx.months) : null;
		await this.exec(planMoveDay(it, date, pair, ctx.today));
	}

	private async chooseFuture(it: DeskItem): Promise<void> {
		if (!(await this.thirdMoveGate(it))) return;
		const ym = await pickMonth(this.app, "미래로 (Wall Calendar)", shiftMonth(it.file, 1), `「${it.item.text}」을(를) 보낼 달을 골라요.`);
		if (!ym || !parseMonthKey(ym)) return;
		await this.exec(planFuture(it, ym, this.wallPath(+ym.slice(0, 4)), this.ctx!.today));
	}

	/** 「서랍에」: a Drawer line needs a `when::` condition (Drawer AGENTS 「4-1」 1); 놓아주기 is offered first. */
	private async chooseDrawer(it: DeskItem): Promise<void> {
		const a = await askWhen(this.app, it.item.text);
		if (!a) return;
		if (a.kind === "letgo") return this.chooseLetGo(it);
		await this.exec(planDrawer(it, normalizePath(this.plugin.settings.drawerPath), this.ctx!.today, a.when));
	}

	private async chooseSplit(it: DeskItem): Promise<void> {
		const v = await promptText(this.app, "쪼개기", {
			desc: `「${it.item.text}」을(를) 더 작은 다음 행동으로 나눠요. 한 줄에 하나씩 적어요.`,
			placeholder: "예: 자료 목록 만들기\n첫 단락 쓰기",
			multiline: true,
			okText: "쪼개기",
		});
		if (!v) return;
		const parts = v.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
		if (parts.length) await this.exec(planSplit(it, parts, this.ctx!.today));
	}

	private async chooseLetGo(it: DeskItem): Promise<void> {
		const why = await promptText(this.app, "놓아주기", {
			desc: `「${it.item.text}」을(를) 하지 않기로 해요. 이유를 한 줄로 남겨요.`,
			placeholder: "예: 지금 목표와 관계없음",
			okText: "놓아주기",
		});
		if (why) await this.exec(planLetGo(it, why, this.ctx!.today));
	}

	// ── links ──

	private openGoal(id: string): void {
		void this.plugin.openPinboardGoal(id);
	}

	private async openAt(fileKey: string, line: number, e?: MouseEvent): Promise<void> {
		const f = this.fileAt(this.monthPath(fileKey));
		if (!f) {
			new Notice("이 달의 Desk Calendar 파일이 없어요.");
			return;
		}
		await this.app.workspace.getLeaf(e ? Keymap.isModEvent(e) : "tab").openFile(f, { eState: { line } });
	}

	// ── writing ──

	private pathOf(file: string, month: boolean): string {
		return month ? this.monthPath(file) : normalizePath(file);
	}

	/**
	 * Run a plan: dry-run every edit against the current file contents (so a stale view never writes
	 * half an operation), then one `vault.process` per file, then the index change log.
	 */
	async exec(plan: Plan): Promise<boolean> {
		if (this.busy) return false;
		this.busy = true;
		try {
			const texts: Record<string, string | undefined> = {};
			for (const e of plan.edits) {
				const f = this.fileAt(this.pathOf(e.file, e.month));
				if (!f) {
					if (e.month) {
						new Notice(`${e.file} Desk Calendar 파일이 없어요. 먼저 새 달을 만들어 주세요.`);
						return false;
					}
					continue;
				}
				texts[e.file] = await this.app.vault.read(f);
			}
			const dry = runPlan(plan, texts);
			if (!dry.ok) {
				new Notice(CHANGED_NOTICE);
				return false;
			}
			for (const e of plan.edits) {
				const path = this.pathOf(e.file, e.month);
				const f = this.fileAt(path);
				if (!f) {
					const base = e.create!();
					const r = e.apply(base);
					if (!r.ok) throw new Error(r.reason);
					await this.ensureFolder(path);
					await this.app.vault.create(path, r.text);
					continue;
				}
				let failed: string | null = null;
				await this.app.vault.process(f, (data) => {
					const r = e.apply(data);
					if (!r.ok) {
						failed = r.reason;
						return data;
					}
					return r.text;
				});
				if (failed) {
					new Notice(CHANGED_NOTICE);
					return false;
				}
			}
			await logDeskChange(this.plugin, plan.what);
			return true;
		} catch (err) {
			console.error("[MyLogs] Desk Calendar write failed", err);
			new Notice("MyLogs: 파일에 쓰지 못했어요. 콘솔을 확인해 주세요.");
			return false;
		} finally {
			this.busy = false;
			this.pendingReload = false;
			await this.reload();
		}
	}

	private async ensureFolder(path: string): Promise<void> {
		const folder = path.slice(0, path.lastIndexOf("/"));
		if (folder && !this.app.vault.getAbstractFileByPath(folder)) {
			try {
				await this.app.vault.createFolder(folder);
			} catch {
				// created concurrently
			}
		}
	}
}
