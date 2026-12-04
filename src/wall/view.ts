import { renderRequestBadge } from "../work-inbox/badge.ts";
import { loadProjectBacklog, type BacklogGroup } from "../projects/backlog.ts";
import { HIDDEN_TAGS } from "../ui/tags.ts";
import { splitTitle, joinTitle, TITLE_SOFT_MAX } from "../title.ts";
import { hideHoverCard, hoverCard } from "../ui/hovercard.ts";
import { itemHover } from "../ui/item-hover.ts";
import { isPicked, pickedSchedule, scheduleSource, scheduleTarget, selectSchedule, selectedSchedule, togglePicked, type ScheduleItem } from "../projects/schedule-dnd.ts";
import { taskLabel } from "../projects/tasks.ts";
import { asSide, inputSide, lineSide, projectRef, type ScopeLookup, setSide, shows, type Side } from "../side.ts";
import { type DeskItem, isoWeekNo, mondayOf, type MonthData, parseMonthFile } from "../desk/model.ts";
import { planDelete, planLetGo, planToggle } from "../desk/ops.ts";
import { DESK_INDEX_FILE, runDeskPlan } from "../desk/actions.ts";
import { toggleLinkedProjectTask } from "../projects/task-actions.ts";
import { mountAppNav } from "../ui/nav.ts";
import { ItemPopover } from "../ui/popover.ts";
import { tip } from "../ui/tip.ts";
import { debounce, ItemView, Keymap, Menu, normalizePath, Notice, Platform, TAbstractFile, TFile, TFolder, type ViewStateResult, WorkspaceLeaf } from "obsidian";
import type MyLogsPlugin from "../main.ts";
import { loadMilestoneCalendar, renderMilestoneMarkers, renderMilestoneIssues, watchesMilestoneProjects, type MilestoneCalendar } from "../projects/milestone-calendar-ui.ts";
import { pad2, toIsoDate } from "../parser.ts";
import { groupPlan, isActiveProject, placeLine, type MsBucket, type PlanProject } from "../plan/structure.ts";
import { linkFlow, pickLink } from "../plan/ui.ts";
import { shortLabel } from "../projects/milestone-timeline-model.ts";
import { addPlannedTask } from "../projects/plan-actions.ts";
import { addToWallInbox, inboxBody, type InboxLine, parseWallInbox, removeFromWallInbox } from "./inbox.ts";
import { openInboxAdd } from "../desk/modals.ts";
import { deskOtherMonth, deskToMonth, type DeskLineCtx } from "../desk/item-actions.ts";
import { inboxLine, prependChangeLog } from "../desk/ops.ts";
import { withoutWorkTag } from "../side.ts";
import { pairedCopies } from "../desk/ops.ts";
import type { MilestoneMarker } from "../projects/milestone-calendar.ts";
import { setFrontmatterScalar } from "../writer.ts";
import {
	addIndexChange,
	cancelWallEvent,
	cancelWallTask,
	deleteWallItem,
	deskLineFor,
	deskLink,
	editWallItem,
	type EditResult,
	formatNewLine,
	insertIntoDesk,
	insertIntoMonth,
	setWallSide,
	markSentToDesk,
	moveWallItem,
	type NewKind,
	normalizeDateInput,
	toggleWallTask,
	type WallTarget,
} from "./edit.ts";
import { MonthPickerModal, TextPromptModal } from "./modals.ts";
import { askForm, confirmDelete } from "../ui/modals.ts";
import { enableTouchMenus } from "../ui/mobile.ts";
import { contentText, getField } from "../line-edit.ts";
import { itemSortKey, parseWallYear, splitWallBody, WALL_DATE_RE, type WallItem, type WallLine, wallYearSkeleton } from "./parse.ts";

/** Wall is month planning: 후보 projects' tasks count too (Desk 주 보기: 진행 · 대기). */
const WALL_BACKLOG = ["후보", "진행", "대기"];

export const VIEW_TYPE_WALL_CALENDAR = "mylogs-wall-calendar";
export const INDEX_FILE = "Wall Calendar Index.md";
const DRAG_MIME = "application/x-mylogs-wall-item";
/** A Wall 인박스 line being dragged onto a month / project cell. */
const INBOX_MIME = "application/x-mylogs-wall-inbox";
/** A Desk 인박스 task (shown in Wall) being dragged to another month. */
const DESK_TASK_MIME = "application/x-mylogs-wall-desk-task";

const KIND_LABEL: Record<string, string> = { task: "할 일", event: "행사", note: "메모" };
const WEEKDAYS = "일월화수목금토"; // Date.getDay() order; display only (TODO i18n)
const TAG_HUES: Record<string, number> = { 회사: 215, 가족: 350, 건강: 150 };
const FALLBACK_HUES = [30, 270, 190, 95, 320, 50];

function tagHue(tag: string): number {
	if (tag in TAG_HUES) return TAG_HUES[tag];
	let s = 0;
	for (const ch of tag) s += ch.codePointAt(0) ?? 0;
	return FALLBACK_HUES[s % FALLBACK_HUES.length];
}

/** `iso` + `n` days (local calendar). */
function addDaysIso(iso: string, n: number): string {
	const d = new Date(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10) + n);
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function todayIso(): string {
	return toIsoDate(new Date());
}

function isoToDate(iso: string): Date {
	return new Date(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10), 12);
}

function weekday(iso: string): string {
	return WEEKDAYS[isoToDate(iso).getDay()];
}

type MonthState = "past" | "now" | "upcoming" | "later";
/** A task on the Wall: its own line, or the month's Desk task (best copy). */
type RItem = { kind: "wall"; l: WallLine } | { kind: "desk"; it: DeskItem };
/** One project in one month: its ◆ and its tasks by 마일스톤. */
interface ProjectMonth { project: PlanProject; markers: MilestoneMarker[]; buckets: MsBucket<RItem>[]; count: number }
/** `ended`: still-open tasks of projects no longer 진행 (완료 · 보관 · 대기 …) — they get no row of their own. */
interface MonthModel { events: WallLine[]; projects: ProjectMonth[]; unlinked: RItem[]; ended: RItem[]; broken: WallLine[]; loose: MilestoneMarker[] }
interface MonthRow { month: number; shown: WallLine[]; hasHeading: boolean }

export class WallCalendarView extends ItemView {
	readonly plugin: MyLogsPlugin;
	year: number = new Date().getFullYear();
	private rootEl!: HTMLElement;
	private text: string | null = null;
	private loadSeq = 0;
	private busy = false;
	private milestones: MilestoneCalendar = { markers: [], issues: [] };
	/** 개인 / 회사 of each line (by index), and per month how many 예정 lines the mode folded away. */
	private sides = new Map<number, Side>();
	/** 배정 안 된 프로젝트 할 일 (to put on a month). */
	private backlog: BacklogGroup[] = [];
	/** Per month (1–12) with a Desk file: its tasks, each once (날짜 > 이번 주 > 인박스), on the shown side. */
	private deskTasks = new Map<number, DeskItem[]>();
	/** The Desk month files read for them (a delete also clears the → marks pointing at the line). */
	private deskMonths = new Map<number, MonthData>();
	/** Tasks of the other side's projects (개인 / 회사 mode), shown as a count. */
	private backlogFolded = 0;
	/** `## 인박스` of this year's Wall file (always the current year), on the shown side. */
	private inbox: InboxLine[] = [];
	private inboxFolded = 0;

	private hidden = new Map<number, number>();
	/** Month whose inline add form is open (kept across re-renders). */
	private addOpen: number | null = null;
	/** 로드맵 cells / 달력 project groups opened (this session). */
	private openCells = new Set<string>();
	/** Cells open by default (2026-11-30); 「할 일 접기」 folds them all. */
	private expandAll = true;

	private scheduleReload = debounce(() => void this.reload(), 250, true);

	constructor(leaf: WorkspaceLeaf, plugin: MyLogsPlugin) {
		super(leaf);
		this.plugin = plugin;
	}

	getViewType(): string {
		return VIEW_TYPE_WALL_CALENDAR;
	}

	/** 「플러그인 렌더 페이지 경로 복사」: 지금 그리는 파일 (src/rendered-path.ts). */
	renderedPaths(): string[] {
		return [this.yearPath()];
	}

	getDisplayText(): string {
		return `Wall Calendar · ${this.year}`;
	}

	getIcon(): string {
		return "calendar-range";
	}

	getState(): Record<string, unknown> {
		return { ...super.getState(), year: this.year };
	}

	async setState(state: unknown, result: ViewStateResult): Promise<void> {
		const y = (state as { year?: number } | null)?.year;
		if (typeof y === "number" && y > 1900 && y < 3000 && y !== this.year) await this.goTo(y);
		await super.setState(state, result);
	}

	// ── paths ──

	private folder(): string {
		return this.plugin.settings.wallCalendarFolder;
	}

	/** The Wall 인박스 lives in this year's file whichever year is shown. */
	private inboxPath(): string {
		return this.yearPath(new Date().getFullYear());
	}

	yearPath(year = this.year): string {
		return normalizePath(`${this.folder()}/${year}.md`);
	}

	private indexPath(): string {
		return normalizePath(`${this.folder()}/${INDEX_FILE}`);
	}

	private file(path: string): TFile | null {
		const f = this.app.vault.getAbstractFileByPath(path);
		return f instanceof TFile ? f : null;
	}

	private availableYears(): number[] {
		const out = new Set<number>([new Date().getFullYear(), this.year]);
		for (const m of this.milestones.markers) out.add(Number(m.date.slice(0, 4)));
		const dir = this.app.vault.getAbstractFileByPath(normalizePath(this.folder()));
		if (dir instanceof TFolder) {
			for (const c of dir.children) {
				const m = /^(\d{4})\.md$/.exec(c.name);
				if (c instanceof TFile && m) out.add(parseInt(m[1], 10));
			}
		}
		return [...out].sort((a, b) => a - b);
	}

	// ── lifecycle ──

	/** Scroll to this month on the next render (open, back to this year). */
	private scrollToNow = true;

	async onOpen(): Promise<void> {
		this.contentEl.empty();
		this.contentEl.addClass("mylogs-wall-calendar-container");
		this.rootEl = this.contentEl.createDiv({ cls: "mylogs-wall-calendar" });
		mountAppNav(this);
		if (Platform.isMobile) this.register(enableTouchMenus(this.contentEl));
		const onFile = (f: TAbstractFile, old?: string) => {
			const p = this.yearPath();
			// Desk month files too: their tasks show under 「할 일」 and leave the 인박스 when assigned.
			const desk = normalizePath(this.plugin.settings.deskCalendarFolder) + "/";
			const ip = this.inboxPath();
			if (f.path === p || old === p || f.path === ip || old === ip || f.path.startsWith(desk) || watchesMilestoneProjects(this.plugin, f.path) || (old && watchesMilestoneProjects(this.plugin, old))) this.scheduleReload();
		};
		this.registerEvent(this.app.vault.on("modify", (f) => onFile(f)));
		this.registerEvent(this.app.vault.on("create", (f) => onFile(f)));
		this.registerEvent(this.app.vault.on("delete", (f) => onFile(f)));
		this.registerEvent(this.app.vault.on("rename", (f, old) => onFile(f, old)));
		await this.reload();
	}

	async onClose(): Promise<void> {
		this.contentEl.empty();
	}

	async refreshAll(): Promise<void> {
		await this.reload();
	}

	async goTo(year: number): Promise<void> {
		if (year === this.year) return;
		this.year = year;
		this.scrollToNow = year === new Date().getFullYear();
		this.addOpen = null;
		await this.reload();
		(this.leaf as unknown as { updateHeader?: () => void }).updateHeader?.();
		this.app.workspace.requestSaveLayout();
	}

	private async reload(): Promise<void> {
		const seq = ++this.loadSeq;
		const f = this.file(this.yearPath());
		const text = f ? await this.app.vault.read(f) : null;
		const milestones = await loadMilestoneCalendar(this.plugin);
		// Both sides are read; the other side's tasks show as a count.
		const all = await loadProjectBacklog(this.plugin, WALL_BACKLOG, "전체", true);
		// Read even while 「할 일」 is off, so the toggle redraws at once.
		const deskTasks = await this.loadDeskTasks(milestones.scopeOf);
		const ip = this.inboxPath();
		const inboxFile = ip === this.yearPath() ? f : this.file(ip);
		const inboxText = ip === this.yearPath() ? text : inboxFile ? await this.app.vault.read(inboxFile) : null;
		if (seq !== this.loadSeq) return;
		const mode = this.plugin.settings.sideMode;
		this.backlog = all.filter((g) => shows(g.scope, mode));
		this.deskTasks = deskTasks;
		this.backlogFolded = all.filter((g) => !this.backlog.includes(g)).reduce((n, g) => n + g.tasks.length, 0);
		const inbox = inboxText === null ? [] : parseWallInbox(inboxText).lines.filter((l) => l.item.kind === "task" && l.item.status === "scheduled");
		this.inbox = inbox.filter((l) => shows(l.side, mode));
		this.inboxFolded = inbox.length - this.inbox.length;
		this.text = text;
		this.milestones = { ...milestones, markers: milestones.markers.filter((m) => shows(asSide(m.scope), mode)) };
		// Project sync must not erase a calendar task the user is currently typing.
		if (this.addOpen !== null && this.rootEl.querySelector(".wc-addform")) return;
		this.render();
	}

	// ── state helpers ──

	private monthState(month: number): MonthState {
		const now = new Date();
		const diff = this.year * 12 + month - (now.getFullYear() * 12 + now.getMonth() + 1);
		if (diff < 0) return "past";
		if (diff === 0) return "now";
		return this.year === now.getFullYear() ? "upcoming" : "later";
	}

	/** Past months are a record: AGENTS.md 「흐름」 4 — 지난달 칸은 고치지 않는다. */
	private editable(month: number): boolean {
		return this.text !== null && this.monthState(month) !== "past";
	}

	// ── render ──

	private render(): void {
		const root = this.rootEl;
		const scroll = this.contentEl.scrollTop;
		root.empty();
		const sheet = root.createDiv({ cls: "wc-sheet" });
		const binding = sheet.createDiv({ cls: "wc-binding", attr: { "aria-hidden": "true" } });
		for (let i = 0; i < 30; i++) binding.createEl("i");
		this.renderHead(sheet);
		renderMilestoneIssues(sheet, this.milestones.issues, path => void this.plugin.openProjectAt(path));
		this.renderShowToggles(sheet);
		if (this.text !== null) this.renderBacklog(sheet);

		if (this.text === null) {
			const empty = sheet.createDiv({ cls: "wc-missing" });
			empty.createSpan({ text: `${this.year}년 Wall Calendar가 아직 없어요.` });
			const b = tip(empty.createEl("button", { cls: "mod-cta", text: `${this.year}년 달력 만들기`, attr: { type: "button" } }), "마일스톤은 프로젝트에서 읽어 표시해요. 달력 파일은 자동으로 만들지 않아요.");
			b.addEventListener("click", () => void this.createYearFile());
		}

		const wy = parseWallYear(this.text ?? wallYearSkeleton(this.year, todayIso()), this.year);
		const mode = this.plugin.settings.sideMode;
		const scopeOf = this.milestones.scopeOf;
		const show = this.plugin.settings.wallShow;
		const hidePast = this.plugin.settings.wallHidePast;
		const rows: MonthRow[] = [];
		for (const sec of wy.months) {
			for (const l of sec.lines) this.sides.set(l.index, lineSide(l.line, scopeOf));
			if (hidePast && this.monthState(sec.month) === "past") continue;
			const side = sec.lines.filter((l) => shows(this.sides.get(l.index)!, mode));
			// The folded count is the other side's lines only (not what 보기 turned off).
			this.hidden.set(sec.month, sec.lines.filter((l) => l.item.status === "scheduled").length - side.filter((l) => l.item.status === "scheduled").length);
			const hideDone = this.plugin.settings.wallHideDone;
			const shown = side.filter((l) => (l.item.kind === "event" ? show.event : l.item.kind === "task" ? show.task : true) && !(hideDone && l.item.status === "done"));
			rows.push({ month: sec.month, shown, hasHeading: sec.headingIndex !== -1 });
		}
		if (!rows.length) sheet.createDiv({ cls: "wc-empty", text: "이 해의 달은 모두 지났어요. 「지난 달」을 켜면 보여요." });
		else if (this.plugin.settings.wallLayout === "roadmap") this.renderRoadmap(sheet, rows);
		else {
			const grid = sheet.createDiv({ cls: "wc-months" });
			for (const r of rows) this.renderMonth(grid, r.month, r.shown, r.hasHeading);
		}

		const global = wy.issues.filter((x) => x.month === undefined);
		if (global.length) {
			const box = sheet.createDiv({ cls: "wc-issues" });
			box.createEl("h3", { text: `형식 확인 필요 ${global.length}` });
			const ul = box.createEl("ul");
			for (const x of global) {
				const li = ul.createEl("li");
				li.createSpan({ cls: "wc-ln", text: x.line ? `${x.line}번째 줄` : "빠진 제목" });
				li.createEl("code", { text: x.raw });
				li.createSpan({ cls: "wc-why", text: x.why });
			}
		}
		this.renderLegend(sheet);
		this.contentEl.scrollTop = scroll;
		if (this.scrollToNow) {
			const head = sheet.querySelector<HTMLElement>(".wc-road-mh.is-now");
			const wrap = sheet.querySelector<HTMLElement>(".wc-road-wrap");
			if (head && wrap) {
				this.scrollToNow = false;
				window.requestAnimationFrame(() => {
					const name = wrap.querySelector<HTMLElement>(".wc-road-corner")?.offsetWidth ?? 0;
					wrap.scrollLeft = Math.max(0, head.offsetLeft - name - 8);
				});
			}
			const now = sheet.querySelector<HTMLElement>(".wc-month.is-now");
			if (now) {
				this.scrollToNow = false;
				// Open on this month (most of all on a phone, where months stack in one column).
				window.requestAnimationFrame(() => {
					const top = now.getBoundingClientRect().top - this.contentEl.getBoundingClientRect().top + this.contentEl.scrollTop;
					this.contentEl.scrollTop = Math.max(0, top - 12);
				});
			}
		}
	}

	private renderHead(sheet: HTMLElement): void {
		const head = sheet.createDiv({ cls: "wc-masthead" });
		const yb = head.createDiv({ cls: "wc-yearblock" });
		yb.createDiv({ cls: "wc-eyebrow", text: "Wall Calendar · 미래 기록" });
		const row = yb.createDiv({ cls: "wc-yearrow" });
		const prev = row.createEl("button", { cls: "wc-navbtn", text: "‹", attr: { type: "button", "aria-label": "이전 해" } });
		prev.addEventListener("click", () => void this.goTo(this.year - 1));
		const h1 = row.createEl("h1");
		h1.createSpan({ text: String(this.year) });
		h1.createSpan({ cls: "wc-dot" });
		const next = row.createEl("button", { cls: "wc-navbtn", text: "›", attr: { type: "button", "aria-label": "다음 해" } });
		next.addEventListener("click", () => void this.goTo(this.year + 1));
		const sel = row.createEl("select", { cls: "dropdown wc-yearsel", attr: { "aria-label": "연도 고르기" } });
		for (const y of this.availableYears()) {
			const o = sel.createEl("option", { text: String(y), value: String(y) });
			if (y === this.year) o.selected = true;
		}
		sel.addEventListener("change", () => void this.goTo(parseInt(sel.value, 10)));

		const t = todayIso();
		const tb = head.createDiv({ cls: "wc-todaybox" });
		tb.createSpan({ cls: "wc-tl", text: "오늘" });
		tb.createSpan({ cls: "wc-td", text: `${+t.slice(0, 4)}년 ${+t.slice(5, 7)}월 ${+t.slice(8, 10)}일 (${weekday(t)})` });
		const thisYear = new Date().getFullYear();
		if (this.year !== thisYear) {
			const b = tb.createEl("button", { cls: "wc-linkbtn", text: "올해로", attr: { type: "button" } });
			b.addEventListener("click", () => void this.goTo(thisYear));
		}

	}

	/** 보기: 마일스톤 · 이벤트 · 할 일 on or off (remembered). */
	/** 보기 bar under the year: what months show, and whether past months do. Redraws here only (no reload). */
	private renderShowToggles(parent: HTMLElement): void {
		const box = parent.createDiv({ cls: "wc-show", attr: { role: "group", "aria-label": "보기" } });
		const s = this.plugin.settings;
		const button = (on: boolean, label: string, help: string, flip: () => void, parent: HTMLElement = box, cls = "wc-show-btn") => {
			const b = parent.createEl("button", { cls: `${cls}${on ? " is-on" : ""}`, text: label, attr: { type: "button", "aria-pressed": String(on) } });
			tip(b, help);
			b.addEventListener("click", () => {
				flip();
				this.render();
				void this.plugin.saveSettingsQuiet();
			});
		};
		const toggle = (key: keyof typeof s.wallShow, label: string, help: string) => button(s.wallShow[key], label, help, () => (s.wallShow[key] = !s.wallShow[key]));
		const road = s.wallLayout === "roadmap";
		// 보기 전환: one segmented control — the chosen side is filled, so it reads as 「지금 이 보기」 (2026-11-30).
		const seg = box.createDiv({ cls: "wc-layout-seg", attr: { role: "group", "aria-label": "보기" } });
		button(road, "▤ 로드맵", "프로젝트를 행, 달을 열로 봐요. 칸에는 그달의 ◆ 마일스톤과 할 일. 「할 일 접기」로 진행(n/m)만 남겨요", () => (s.wallLayout = "roadmap"), seg, "wc-layout-btn");
		button(!road, "▦ 달력", "달 카드로 봐요. 칸 안은 일정 · 프로젝트별 묶음 · 연결 안 됨으로 나뉘어요", () => (s.wallLayout = "months"), seg, "wc-layout-btn");
		box.createSpan({ cls: "wc-show-sep" });
		{
			const b = box.createEl("button", { cls: `wc-show-btn${this.expandAll ? " is-on" : ""}`, text: this.expandAll ? "할 일 접기" : "할 일 펼치기", attr: { type: "button" } });
			tip(b, road ? "모든 칸의 할 일을 펼치거나 접어요" : "모든 달의 프로젝트 묶음을 펼치거나 접어요");
			b.addEventListener("click", () => {
				this.expandAll = !this.expandAll;
				this.openCells.clear();
				this.render();
			});
		}
		box.createSpan({ cls: "wc-show-sep" });
		toggle("milestone", "◆ 마일스톤", "프로젝트 마일스톤");
		toggle("event", "● 이벤트", "일정 · 약속 · 행사");
		toggle("task", "□ 할 일", "할 일. Desk가 있는 달은 Desk의 인박스 · 이번 주 · 날짜 할 일도 보여요");
		box.createSpan({ cls: "wc-show-sep" });
		button(!s.wallHidePast, "지난 달", "지난 달을 보이거나 숨겨요", () => (s.wallHidePast = !s.wallHidePast));
		button(!s.wallHideDone, "✓ 완료", "끝낸 할 일 · 달성한 마일스톤을 보이거나 숨겨요", () => (s.wallHideDone = !s.wallHideDone));
	}

	/** One Desk task on the Wall (read only here; open Desk to plan it): title only, the rest on hover. */
	private deskTaskLi(ol: HTMLElement, it: DeskItem): void {
		const li = ol.createEl("li", { cls: `wc-item k-task s-${it.item.status}${it.side === "회사" ? " is-work" : ""} is-desk` });
		li.createSpan({ cls: "wc-sym" });
		const t = li.createSpan({ cls: "wc-t" });
		const where = it.date ? `${+it.date.slice(5, 7)}/${+it.date.slice(8, 10)}` : it.monday ? `W${String(isoWeekNo(it.monday)).padStart(2, "0")}` : "";
		if (where) t.createSpan({ cls: "wc-where", text: `${where} ` });
		t.appendText(splitTitle(it.item.text).title);
		hoverCard(li, () => itemHover(it.item, [["Desk", it.date ?? (it.monday ? `W${String(isoWeekNo(it.monday)).padStart(2, "0")} 이번 주` : "인박스")]], (id) => this.milestones.titleOf?.(id)));
		li.addEventListener("click", () => this.openDeskTaskMenu(li, it));
		// An unassigned Desk 인박스 task can be dragged to another month (2026-11-30).
		if (!Platform.isMobile && this.deskMovable(it)) {
			li.draggable = true;
			li.addClass("is-draggable");
			li.addEventListener("dragstart", (e) => {
				hideHoverCard();
				e.dataTransfer?.setData(DESK_TASK_MIME, JSON.stringify({ file: it.file, index: it.index, line: it.line }));
				if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
				this.rootEl.addClass("is-inbox-drag");
			});
			li.addEventListener("dragend", () => this.rootEl.removeClass("is-inbox-drag"));
		}
	}

	/** A Desk line 「다른 달로」 can take: an open 인박스 line with no week / day yet. */
	private deskMovable(it: DeskItem): boolean {
		return it.item.status === "scheduled" && it.section === "during" && !it.item.assignWeek.length && !it.item.assignRaw.length;
	}

	private deskCtx(it: DeskItem): DeskLineCtx {
		return { host: this.plugin, it, months: [...this.deskMonths.values()], today: todayIso() };
	}

	private renderRItems(ol: HTMLElement, month: number, items: RItem[]): void {
		for (const x of items) x.kind === "wall" ? this.renderItem(ol, month, x.l) : this.deskTaskLi(ol, x.it);
	}

	private rStatus(x: RItem): string {
		return x.kind === "wall" ? x.l.item.status : x.it.item.status;
	}

	/** 「할 일 n/m」 of a cell: 놓아줌 and 옮김 (→ Desk) count in neither. */
	private rProgress(items: RItem[]): { done: number; total: number } {
		const live = items.filter((x) => this.rStatus(x) === "scheduled" || this.rStatus(x) === "done");
		return { done: live.filter((x) => this.rStatus(x) === "done").length, total: live.length };
	}

	/**
	 * A month, structured (2026-11-30): 일정 (events · notes), each project's ◆ and tasks by 마일스톤,
	 * and the tasks no project claims. Tasks are the Wall lines and the month's Desk tasks.
	 */
	private monthModel(month: number, shown: WallLine[]): MonthModel {
		const s = this.plugin.settings;
		const plan = this.milestones.plan;
		const ok = shown.filter((l) => l.item.ok);
		const events = ok.filter((l) => l.item.kind !== "task");
		// A Wall task sent on (→ Desk / another month) shows where it went, not twice.
		const tasks: RItem[] = [...ok.filter((l) => l.item.kind === "task" && l.item.status !== "moved").map((l) => ({ kind: "wall" as const, l })), ...(s.wallShow.task ? (this.deskTasks.get(month) ?? []).filter((it) => !(s.wallHideDone && it.item.status === "done")).map((it) => ({ kind: "desk" as const, it })) : [])];
		const markers = s.wallShow.milestone ? this.milestones.markers.filter((m) => !m.metric && m.date.startsWith(`${this.year}-${pad2(month)}-`) && !(s.wallHideDone && m.done)) : [];
		const g = groupPlan(tasks, (x) => (x.kind === "wall" ? x.l.line : x.it.line), plan);
		// Only 진행 projects get a row (2026-11-30): a 완료 · 보관 · 대기 project's ◆ and done tasks drop
		// out; its still-open tasks go to 「끝난 프로젝트」 so nothing open disappears.
		const active = g.projects.filter((pb) => isActiveProject(pb.project));
		const ended = g.projects.filter((pb) => !isActiveProject(pb.project)).flatMap((pb) => pb.buckets.flatMap((b) => b.items)).filter((x) => this.rStatus(x) === "scheduled");
		const byId = new Map<string, ProjectMonth>(active.map((pb) => [pb.project.id, { project: pb.project, markers: [], buckets: pb.buckets, count: pb.count }]));
		const loose: MilestoneMarker[] = [];
		for (const m of markers) {
			const p = plan?.projects.find((x) => x.id === m.projectId);
			if (p && !isActiveProject(p)) continue;
			if (!p) { loose.push(m); continue; }
			let pm = byId.get(p.id);
			if (!pm) byId.set(p.id, (pm = { project: p, markers: [], buckets: [], count: 0 }));
			pm.markers.push(m);
		}
		const projects = [...byId.values()].sort((a, b) => Number(a.project.scope !== "회사") - Number(b.project.scope !== "회사") || a.project.title.localeCompare(b.project.title, "ko"));
		return { events, projects, unlinked: g.unlinked, ended, broken: shown.filter((l) => !l.item.ok), loose };
	}

	/** A cell's tasks: the 「할 일 n/m」 chip, and when open the list by 마일스톤. */
	/**
	 * A cell's ◆ and tasks (2026-11-30): while open, a ◆ due this month that has tasks here heads
	 * those tasks (one place, its own menu), a ◆ with none stands alone, and tasks for a ◆ of another
	 * month sit under a quiet 「◆ 제목 → M/D」. Folded: every ◆ and the 「할 일 n/m」 chip.
	 */
	private renderCellTasks(cell: HTMLElement, key: string, month: number, buckets: MsBucket<RItem>[], markers: MilestoneMarker[] = []): void {
		const items = buckets.flatMap((b) => b.items);
		const open = this.expandAll || this.openCells.has(key);
		const openProject = (path: string) => void this.plugin.openProjectAt(path);
		// Folded: the ◆ first, then the 「할 일 n/m」 chip. Open: the chip, then ◆ and tasks by date.
		if (!open || !items.length) renderMilestoneMarkers(cell, markers, todayIso(), openProject, true, this.plugin);
		if (!items.length) return;
		const p = this.rProgress(items);
		const chip = cell.createEl("button", { cls: `wc-road-chip${open ? " is-open" : ""}${p.total && p.done === p.total ? " is-full" : ""}`, text: p.total ? `할 일 ${p.done}/${p.total}` : `할 일 ${items.length}`, attr: { type: "button", "aria-expanded": String(open) } });
		tip(chip, open ? "접기" : "이 달의 할 일을 마일스톤별로 펼쳐요");
		chip.addEventListener("click", (e) => {
			e.stopPropagation();
			if (this.expandAll) { this.expandAll = false; for (const k of this.allCellKeys) this.openCells.add(k); }
			if (open) this.openCells.delete(key);
			else this.openCells.add(key);
			this.render();
		});
		this.allCellKeys.add(key);
		if (!open) return;
		this.renderMsEntries(cell, month, buckets, markers);
	}

	/** A task's date for ordering: its day, else its week's Monday, else none. */
	private rDate(x: RItem): string {
		return (x.kind === "wall" ? x.l.item.start : (x.it.date ?? x.it.monday)) ?? "9999-99-99";
	}

	/**
	 * ◆ and their tasks in date order (2026-11-30): a ◆ due this month by its date (heading its tasks
	 * when it has some here), a group for another month's ◆ by its earliest task, 「마일스톤 없음」 last.
	 */
	private renderMsEntries(where: HTMLElement, month: number, buckets: MsBucket<RItem>[], markers: MilestoneMarker[]): void {
		const live = buckets.filter((b) => b.items.length);
		const headed = new Set(live.filter((b) => b.milestone).map((b) => b.milestone!.line));
		const many = live.length > 1;
		type Entry = { at: string; order: number; draw: () => void };
		const entries: Entry[] = [];
		for (const m of markers) if (!headed.has(m.line)) entries.push({ at: m.date, order: 0, draw: () => renderMilestoneMarkers(where, [m], todayIso(), (path: string) => void this.plugin.openProjectAt(path), true, this.plugin) });
		for (const b of live) {
			const mk = b.milestone ? markers.find((x) => x.line === b.milestone!.line) : undefined;
			const first = b.items.map((x) => this.rDate(x)).sort()[0];
			entries.push({
				at: mk ? mk.date : b.milestone ? first : "9999-99-99~",
				order: mk ? 0 : 1,
				draw: () => {
					if (many || b.milestone) this.msHeader(where, b, markers);
					this.renderRItems(where.createEl("ol", { cls: "wc-items wc-road-items" }), month, b.items);
				},
			});
		}
		entries.sort((a, b) => a.at.localeCompare(b.at) || a.order - b.order);
		for (const e of entries) e.draw();
	}

	/** The head of a 마일스톤's tasks: its ◆ when due in this cell's month, else 「◆ 제목 → M/D」 (quiet). */
	private msHeader(where: HTMLElement, b: MsBucket<RItem>, markers: MilestoneMarker[]): void {
		if (!b.milestone) {
			where.createDiv({ cls: "wc-road-ms is-none", text: "마일스톤 없음" });
			return;
		}
		const m = b.milestone;
		const mk = markers.find((x) => x.line === m.line);
		if (mk) {
			const head = where.createDiv({ cls: "wc-road-ms is-here" });
			renderMilestoneMarkers(head, [mk], todayIso(), (path: string) => void this.plugin.openProjectAt(path), true, this.plugin);
			return;
		}
		const el = where.createDiv({ cls: "wc-road-ms is-elsewhere" });
		el.createSpan({ cls: "wc-road-ms-t", text: `◆ ${shortLabel(m.title, 20)}` });
		if (m.due) el.createSpan({ cls: "wc-road-ms-due", text: `→ ${+m.due.slice(5, 7)}/${+m.due.slice(8, 10)}` });
		tip(el, `${m.title}${m.due ? `\n목표일 ${m.due} (다른 달)` : "\n목표일 없음"} · 이 할 일들은 이 마일스톤을 위한 것`);
	}
	private allCellKeys = new Set<string>();

	/**
	 * 로드맵 (제안 1): 진행 중인 프로젝트가 행, 달이 열. 칸 = 그달의 ◆ + 할 일 진행 (누르면 마일스톤별로
	 * 펼침). 아래에 「연결 안 됨」 · 「일정」 행. Every cell is a drop target for its month.
	 */
	private renderRoadmap(sheet: HTMLElement, rows: MonthRow[]): void {
		const mode = this.plugin.settings.sideMode;
		const today = todayIso();
		const open = (path: string) => void this.plugin.openProjectAt(path);
		const models = rows.map((r) => ({ ...r, state: this.monthState(r.month), model: this.monthModel(r.month, r.shown) }));
		const projects = new Map<string, PlanProject>();
		for (const md of models) for (const pm of md.model.projects) projects.set(pm.project.id, pm.project);
		for (const p of this.milestones.plan?.projects ?? []) if (!p.archived && p.status === "진행" && shows(p.scope, mode)) projects.set(p.id, p);
		const order = [...projects.values()].sort((a, b) => Number(a.scope !== "회사") - Number(b.scope !== "회사") || Number(a.status !== "진행") - Number(b.status !== "진행") || a.title.localeCompare(b.title, "ko"));
		const wrap = sheet.createDiv({ cls: "wc-road-wrap" });
		const grid = wrap.createDiv({ cls: "wc-road" });
		grid.style.setProperty("--cols", String(models.length));
		grid.createDiv({ cls: "wc-road-corner", text: "프로젝트" });
		for (const md of models) {
			const h = grid.createDiv({ cls: `wc-road-mh is-${md.state}` });
			const t = h.createDiv({ cls: "wc-road-mtitle" });
			t.createSpan({ cls: "wc-mnum", text: String(md.month) });
			t.createSpan({ cls: "wc-mwol", text: "월" });
			if (md.state === "now") t.createSpan({ cls: "wc-nowmark", text: "이번 달" });
			const folded = this.hidden.get(md.month) ?? 0;
			if (folded && mode !== "전체") {
				const other = mode === "개인" ? "회사" : "개인";
				tip(t.createSpan({ cls: `ml-side-hidden is-${other === "회사" ? "work" : "personal"}`, text: `${other} ${folded}` }), `${other} 일 ${folded}개는 ${mode} 모드에서 접어 두었어요`);
			}
			if (this.editable(md.month) && md.hasHeading) {
				const add = t.createEl("button", { cls: "wc-add", text: "+", attr: { type: "button", "aria-label": `${md.month}월에 추가`, title: "이 달에 추가" } });
				add.addEventListener("click", () => {
					this.addOpen = this.addOpen === md.month ? null : md.month;
					this.render();
				});
			}
			if (this.addOpen === md.month) this.renderAddForm(h, md.month);
			this.wireMonthDrop(h, md.month, md.hasHeading);
			this.wireInboxDrop(h, md.month, null);
		}
		let scope = "";
		for (const p of order) {
			if (mode === "전체" && p.scope !== scope) {
				scope = p.scope;
				grid.createDiv({ cls: `wc-road-sep${scope === "회사" ? " is-work" : ""}`, text: scope });
			}
			const name = grid.createDiv({ cls: `wc-road-name${p.scope === "회사" ? " is-work" : ""}` });
			const b = name.createEl("button", { cls: "wc-road-project", text: p.title, attr: { type: "button" } });
			tip(b, `${p.scope} · ${p.status} · 프로젝트 열기`);
			b.addEventListener("click", () => open(p.path));
			const ms = p.milestones.filter((m) => !m.metric);
			if (ms.length) name.createSpan({ cls: "wc-road-pmeta", text: `◆ ${ms.filter((m) => m.done).length}/${ms.length}${p.status !== "진행" ? ` · ${p.status}` : ""}` });
			else if (p.status !== "진행") name.createSpan({ cls: "wc-road-pmeta", text: p.status });
			for (const md of models) {
				const cell = grid.createDiv({ cls: `wc-road-cell is-${md.state}${p.scope === "회사" ? " is-work" : ""}` });
				this.wireMonthDrop(cell, md.month, md.hasHeading);
				this.wireInboxDrop(cell, md.month, p);
				const pm = md.model.projects.find((x) => x.project.id === p.id);
				if (!pm) continue;
				this.renderCellTasks(cell, `${p.id}:${md.month}`, md.month, pm.buckets, pm.markers);
			}
		}
		if (this.inbox.length || models.some((md) => md.model.unlinked.length || md.model.loose.length)) {
			const name = grid.createDiv({ cls: "wc-road-name is-unlinked" });
			tip(name.createSpan({ cls: "wc-road-project", text: "연결 안 됨" }), "어느 프로젝트에도 이어지지 않은 할 일. 할 일을 누르고 「프로젝트에 잇기」로 붙여요");
			for (const md of models) {
				const cell = grid.createDiv({ cls: `wc-road-cell is-${md.state} is-unlinked` });
				this.wireMonthDrop(cell, md.month, md.hasHeading);
				this.wireInboxDrop(cell, md.month, null);
				renderMilestoneMarkers(cell, md.model.loose, today, open, true, this.plugin);
				this.renderCellTasks(cell, `-:${md.month}`, md.month, [{ items: md.model.unlinked }]);
			}
		}
		if (models.some((md) => md.model.ended.length)) {
			const name = grid.createDiv({ cls: "wc-road-name is-unlinked" });
			tip(name.createSpan({ cls: "wc-road-project", text: "끝난 프로젝트" }), "완료 · 보관 · 대기로 바꾼 프로젝트에 아직 남은 할 일. 놓아주거나 다른 프로젝트에 이어요");
			for (const md of models) {
				const cell = grid.createDiv({ cls: `wc-road-cell is-${md.state} is-unlinked` });
				this.wireMonthDrop(cell, md.month, md.hasHeading);
				this.renderCellTasks(cell, `~:${md.month}`, md.month, [{ items: md.model.ended }]);
			}
		}
		if (models.some((md) => md.model.events.length || md.model.broken.length)) {
			const name = grid.createDiv({ cls: "wc-road-name is-events" });
			tip(name.createSpan({ cls: "wc-road-project", text: "일정" }), "날짜가 정해진 일정 · 행사 · 메모 (Wall Calendar 줄)");
			for (const md of models) {
				const cell = grid.createDiv({ cls: `wc-road-cell is-${md.state} is-events` });
				this.wireMonthDrop(cell, md.month, md.hasHeading);
				const dated = md.model.events.filter((l) => l.item.start !== null).sort((a, b) => (itemSortKey(a.item) < itemSortKey(b.item) ? -1 : itemSortKey(a.item) > itemSortKey(b.item) ? 1 : a.index - b.index));
				const undated = md.model.events.filter((l) => l.item.start === null);
				if (dated.length || undated.length) this.renderItems(cell.createEl("ol", { cls: "wc-items wc-road-items" }), md.month, [...dated, ...undated]);
				if (md.model.broken.length) {
					cell.createDiv({ cls: "wc-sub is-warn" }).createSpan({ text: "형식 확인 필요" });
					this.renderItems(cell.createEl("ol", { cls: "wc-items is-undated" }), md.month, md.model.broken);
				}
			}
		}
		if (!order.length && !grid.querySelector(".wc-road-name")) wrap.createDiv({ cls: "wc-empty", text: "진행 중인 프로젝트도, 이 해에 적힌 일도 없어요." });
	}

	/**
	 * A Desk task shown on Wall: the same choices as on Desk (완료 · 놓아주기 · 삭제), and 「Desk에서
	 * 보기」 opens its week (주 보기 shows every task; the month level hides plain tasks).
	 */
	private openDeskTaskMenu(anchor: HTMLElement, it: DeskItem): void {
		const menu = new ItemPopover();
		menu.title = it.item.text;
		menu.badge = it.item.status === "done" ? "할 일 · 완료" : "할 일";
		menu.row("자리", it.date ? `Desk ${it.date}` : it.monday ? `Desk W${String(isoWeekNo(it.monday)).padStart(2, "0")} 이번 주 할 일` : `Desk ${it.file} 인박스`);
		const project = getField(it.line, "project");
		if (project) menu.row("프로젝트", this.milestones.titleOf?.(project) ?? project, () => void this.plugin.openProjectAt(project));
		const placed = placeLine(it.line, this.milestones.plan);
		if (placed.milestone) menu.row("마일스톤", `◆ ${placed.milestone.title}${placed.milestone.due ? ` · ${placed.milestone.due}` : ""}`);
		const today = todayIso();
		if (it.item.status === "scheduled" && !placed.milestone) {
			menu.addItem((i) =>
				i.setTitle(placed.project ? "마일스톤에 잇기…" : "프로젝트에 잇기…").setIcon("link").setHint("어느 마일스톤 · 프로젝트의 일인지 붙여요. 연결은 프로젝트 허브에 적혀요").onClick(async () => {
					const months = [...this.deskMonths.values()];
					const all = [it, ...pairedCopies(it, months).filter((x) => !(x.file === it.file && x.index === it.index))];
					const lines = all.map((x) => ({ path: normalizePath(`${this.plugin.settings.deskCalendarFolder}/${x.file.slice(0, 4)}/${x.file}.md`), index: x.index, line: x.line }));
					if (await linkFlow(this.plugin, this.milestones.plan, this.plugin.settings.sideMode, it.item.text, lines, today)) await this.reload();
				}),
			);
		}
		const run = async (fn: () => Promise<unknown>) => {
			try {
				await fn();
			} catch (e) {
				new Notice(e instanceof Error ? e.message : String(e));
			}
			await this.reload();
		};
		if (it.item.status === "scheduled" || it.item.status === "done") {
			menu.addItem((i) =>
				i.setTitle(it.item.status === "done" ? "완료 취소" : "완료").setIcon("check").onClick(() =>
					void run(async () => {
						const path = normalizePath(`${this.plugin.settings.deskCalendarFolder}/${it.file.slice(0, 4)}/${it.file}.md`);
						if (!(await toggleLinkedProjectTask(this.plugin, path, it.index, it.line, today))) await runDeskPlan(this.plugin, planToggle(it, today));
					}),
				),
			);
		}
		if (this.deskMovable(it))
			menu.addItem((i) => i.setTitle("다른 달로…").setIcon("calendar-clock").setHint("그 달 인박스(Desk가 있으면 「이달 중」, 없으면 Wall)로 옮겨요").onClick(() => void run(() => deskOtherMonth(this.deskCtx(it)))));
		const week = it.date ? mondayOf(it.date) : (it.monday ?? null);
		menu.addItem((i) => i.setTitle(week ? "Desk 주 보기에서 열기" : "Desk에서 열기").setIcon("calendar-days").onClick(() => void (week ? this.plugin.openDeskWeek(week) : this.plugin.openDeskMonth(it.file))));
		if (it.item.status === "scheduled") {
			menu.addSeparator();
			menu.addItem((i) =>
				i.setTitle("놓아주기…").setIcon("circle-slash").setHint("하지 않기로 해요. 이유를 한 줄 남겨요").onClick(async () => {
					const v = await askForm(this.app, { title: `놓아주기 · ${it.item.text}`, fields: [{ key: "why", label: "이유", type: "text", value: "" }], validate: (x) => (x.why.trim() ? [] : ["이유를 한 줄 적어 주세요."]), cta: "놓아주기" });
					if (v) await run(() => runDeskPlan(this.plugin, planLetGo(it, v.why.trim(), today)));
				}),
			);
		}
		menu.addItem((i) =>
			i.setTitle("삭제…").setIcon("trash-2").setWarning(true).onClick(async () => {
				const ans = await confirmDelete(this.app, { title: "할 일 삭제", removes: [`Desk ${it.file} · ${it.date ?? "이번 주 / 인박스"}`, it.line.trim()], notes: ["같은 할 일의 이번 주 · 인박스 줄에 남은 → 표시도 함께 정리해요."], footer: "잘못 넣은 줄, 중복, 테스트 데이터를 지울 때 써요." });
				if (ans !== "delete") return;
				await run(() => runDeskPlan(this.plugin, planDelete(it, [...this.deskMonths.values()], today)));
			}),
		);
		menu.show(anchor);
	}

	/**
	 * Desk month files of this year: each task once, the most planned copy (날짜 > 이번 주 > 인박스),
	 * across files too (2026-11-30): a week whose Monday is in the month before (W49 = 11/30~12/06)
	 * keeps its 「이번 주」 line in that earlier file while the 인박스 line is in the later one. Copies
	 * pair by `(task::)`, or by the same text when the 인박스 line's `→ Wnn` is that week. A task shows
	 * in its home month: a day line in its date's month, a week line in the month holding most of the
	 * week (its Thursday), an 인박스 line in its file's month.
	 */
	private async loadDeskTasks(scopeOf: ScopeLookup | undefined): Promise<Map<number, DeskItem[]>> {
		const out = new Map<number, DeskItem[]>();
		const mode = this.plugin.settings.sideMode;
		const all: { it: DeskItem; m: number }[] = [];
		for (let m = 1; m <= 12; m++) {
			const ym = this.ym(m);
			const f = this.file(normalizePath(`${this.plugin.settings.deskCalendarFolder}/${this.year}/${ym}.md`));
			if (!f) continue;
			const md = parseMonthFile(await this.app.vault.cachedRead(f), this.year, m);
			this.deskMonths.set(m, md);
			for (const it of [...[...md.days.values()].flat(), ...[...md.weeks.values()].flatMap((w) => w.alloc ?? []), ...md.during]) {
				if (it.item.kind !== "task" || (it.item.status !== "scheduled" && it.item.status !== "done")) continue;
				it.side = lineSide(it.item.raw, scopeOf);
				if (!shows(it.side, mode)) continue;
				all.push({ it, m });
			}
		}
		const rank = (it: DeskItem) => (it.section === "day" ? 0 : it.section === "alloc" ? 1 : 2);
		const idOf = (it: DeskItem) => getField(it.line, "task") ?? "";
		// The group of a copy: its task id, else its text in its file — a week line joins the 인박스
		// line of the next file that points at its week.
		const groupOf = (x: { it: DeskItem; m: number }): string => {
			const id = idOf(x.it);
			if (id) return `id:${id}`;
			if (x.it.section === "alloc" && x.it.monday) {
				const no = isoWeekNo(x.it.monday);
				const next = all.find((y) => y.m === x.m + 1 && y.it.section === "during" && !idOf(y.it) && y.it.key === x.it.key && y.it.item.assignWeek.includes(no));
				if (next) return `k:${next.m}:${x.it.key}`;
			}
			return `k:${x.m}:${x.it.key}`;
		};
		const best = new Map<string, { it: DeskItem; m: number }>();
		for (const x of all) {
			const g = groupOf(x);
			const cur = best.get(g);
			if (!cur || rank(x.it) < rank(cur.it)) best.set(g, x);
		}
		const home = (x: { it: DeskItem; m: number }): number => {
			const d = x.it.section === "day" ? x.it.date : x.it.section === "alloc" && x.it.monday ? addDaysIso(x.it.monday, 3) : null;
			return d && +d.slice(0, 4) === this.year ? +d.slice(5, 7) : x.m;
		};
		for (const x of best.values()) {
			const m = home(x);
			if (!out.has(m)) out.set(m, []);
			out.get(m)!.push(x.it);
		}
		for (const list of out.values()) list.sort((a, b) => (a.date ?? a.monday ?? "9").localeCompare(b.date ?? b.monday ?? "9"));
		return out;
	}

	/** Symbol legend, at the bottom of the sheet: reference, not something to read first. */
	private renderLegend(sheet: HTMLElement): void {
		const lg = sheet.createDiv({ cls: "wc-legend" });
		const leg = (cls: string, label: string) => {
			const s = lg.createSpan({ cls: `wc-lg ${cls}` });
			s.createSpan({ cls: "wc-sym" });
			s.createSpan({ text: label });
		};
		leg("k-task s-scheduled", "할 일");
		leg("k-task s-done", "완료");
		leg("k-task s-moved", "옮김 (→)");
		leg("k-task s-cancelled", "놓아줌");
		leg("k-event s-scheduled", "행사");
		leg("k-note s-scheduled", "메모");
		lg.createSpan({ cls: "ml-milestone-legend", text: "◆ 마일스톤 · 프로젝트의 목표일" });
		tip(lg, "항목을 누르면 자세한 내용과 할 수 있는 일(완료·옮기기·수정·삭제)이 나와요 · 다른 달로 끌어 옮길 수 있어요");
	}

	/**
	 * 배정 안 된 프로젝트 할 일: drag one onto a month, or tap it and then the month. It goes to that
	 * month's Desk 「이달 중」 when the Desk file exists, else to this Wall month (`changeProjectTask`).
	 */
	private renderBacklog(sheet: HTMLElement): void {
		const box = sheet.createDiv({ cls: "wc-backlog" });
		const head = box.createDiv({ cls: "wc-backlog-head" });
		tip(head.createEl("h3", { text: "인박스" }), "「미정」은 달 · 프로젝트를 아직 정하지 않은 할 일(Wall 올해 파일 「## 인박스」). 로드맵의 프로젝트 행 × 달 칸에 놓으면 그 프로젝트 할 일이 되어 그 달로, 「연결 안 됨」이나 달 카드에 놓으면 프로젝트 없이 그 달로 가요. 아래 프로젝트 묶음은 허브에 있지만 아직 달이 없는 할 일이에요");
		const mode = this.plugin.settings.sideMode;
		const add = head.createEl("button", { cls: "wc-backlog-add", text: "＋ 추가", attr: { type: "button" } });
		tip(add, `할 일만 적어 인박스(미정)에 넣어요. ${this.inboxPath()}의 「## 인박스」에 들어가요. 프로젝트와 달은 나중에 끌어서 정해요`);
		add.addEventListener("click", () => this.openInboxAddForm());
		const folded = this.backlogFolded + this.inboxFolded;
		if (folded && mode !== "전체") {
			const other = mode === "개인" ? "회사" : "개인";
			tip(head.createSpan({ cls: `ml-side-hidden is-${other === "회사" ? "work" : "personal"}`, text: `${other} ${folded}` }), `${other} 할 일 ${folded}개는 ${mode} 모드에서 접어 두었어요`);
		}
		if (this.inbox.length) this.renderInboxLines(box);
		if (!this.backlog.length && !this.inbox.length) box.createDiv({ cls: "wc-backlog-empty", text: `${mode === "전체" ? "" : `${mode} `}인박스가 비었어요.` });
		const chosen = selectedSchedule(this.plugin);
		const picked = pickedSchedule(this.plugin);
		if (chosen?.kind === "task") {
			const bar = head.createDiv({ cls: "wc-backlog-chosen" });
			bar.createSpan({ text: picked.length > 1 ? `${picked.length}개 — 달을 고르세요` : `「${chosen.title}」 — 달을 고르세요` });
			const x = bar.createEl("button", { text: "취소", attr: { type: "button" } });
			x.addEventListener("click", () => {
				selectSchedule(this.plugin, null);
				this.render();
			});
		}
		for (const g of this.backlog) {
			const row = box.createDiv({ cls: "wc-backlog-group" });
			const name = row.createEl("button", { cls: "wc-backlog-project", text: g.project, attr: { type: "button" } });
			name.addEventListener("click", () => void this.plugin.openProjectAt(g.projectPath));
			const list = row.createDiv({ cls: "wc-backlog-tasks" });
			for (const t of g.tasks) {
				const item: ScheduleItem = { kind: "task", projectPath: g.projectPath, projectId: g.projectId, title: taskLabel(t), task: t };
				const kids = t.group ? this.groupSize(g, t) : 0;
				const b = list.createEl("button", { cls: `wc-backlog-task${t.group ? " is-group" : ""}`, text: `□ ${taskLabel(t)}${kids ? ` · 하위 ${kids}` : ""}`, attr: { type: "button" } });
				const on = picked.length ? isPicked(this.plugin, item) : chosen?.kind === "task" && (chosen.task.key ?? chosen.task.id) === (t.key ?? t.id);
				if (on) b.addClass("is-chosen");
				// Shift / ⌘ click (a tap on a phone) adds to the pick; a plain click picks just this one.
				b.addEventListener("click", (e) => {
					if (e.shiftKey || e.metaKey || e.ctrlKey || Platform.isMobile) {
						if (!picked.length && chosen?.kind === "task" && (chosen.task.key ?? chosen.task.id) !== (t.key ?? t.id)) togglePicked(this.plugin, chosen);
						togglePicked(this.plugin, item);
					} else selectSchedule(this.plugin, on ? null : item);
					this.render();
				});
				scheduleSource(b, this.plugin, item);
			}
		}
	}

	// ── Wall 인박스 (`## 인박스`, 2026-11-30) ──

	/** 「＋ 추가」: 할 일 only; the 회사 일 switch starts from the mode (개인 · 회사 alike). */
	private openInboxAddForm(): void {
		const path = this.inboxPath();
		openInboxAdd(this.app, {
			side: inputSide(this.plugin.settings.sideMode),
			kind: "task",
			taskOnly: true,
			title: "인박스에 할 일 추가",
			hint: "달 · 프로젝트는 아직 정하지 않아도 돼요. 로드맵의 프로젝트 행 × 달 칸으로 끌어 놓을 때 정해져요.",
			submit: async (v) => {
				const line = inboxLine(v.text, "task", v.side);
				if (!line) {
					new Notice("내용을 적어 주세요.");
					return false;
				}
				const f = this.file(path);
				if (!f) {
					new Notice(`${path} 파일이 없어요. 올해 Wall Calendar 파일을 먼저 만들어 주세요.`);
					return false;
				}
				try {
					await this.app.vault.process(f, (d) => setFrontmatterScalar(addToWallInbox(d, line), "updated", todayIso()));
				} catch (err) {
					console.error("[MyLogs] Wall 인박스 추가 실패", err);
					new Notice("MyLogs: 인박스에 넣지 못했어요.");
					return false;
				}
				await this.logIndex(`인박스에 추가: ${inboxBody(line)}`);
				const mode = this.plugin.settings.sideMode;
				new Notice(`인박스에 넣었어요.${shows(v.side, mode) ? "" : `\n${v.side} 일이라 지금 「${mode}」 모드에서는 안 보여요.`}`, shows(v.side, mode) ? undefined : 8000);
				await this.reload();
				return true;
			},
		});
	}

	/** 「미정」: the 인박스 lines — drag onto a month / project cell, or tap for the menu. */
	private renderInboxLines(box: HTMLElement): void {
		const row = box.createDiv({ cls: "wc-backlog-group is-inbox" });
		tip(row.createSpan({ cls: "wc-backlog-project is-inbox", text: "미정" }), "달 · 프로젝트를 아직 정하지 않은 할 일");
		const list = row.createDiv({ cls: "wc-backlog-tasks" });
		for (const l of this.inbox) {
			const b = list.createEl("button", { cls: `wc-backlog-task wc-inbox-task${l.side === "회사" ? " is-work" : ""}`, text: `□ ${splitTitle(l.item.text).title}`, attr: { type: "button" } });
			hoverCard(b, () => itemHover(l.item, [["자리", "Wall 인박스 · 달 · 프로젝트 미정"]]));
			if (!Platform.isMobile) {
				b.draggable = true;
				b.addEventListener("dragstart", (e) => {
					e.dataTransfer?.setData(INBOX_MIME, JSON.stringify({ index: l.index, line: l.line }));
					if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
					this.rootEl.addClass("is-inbox-drag");
				});
				b.addEventListener("dragend", () => this.rootEl.removeClass("is-inbox-drag"));
			}
			b.addEventListener("click", (e) => this.inboxMenu(e, l));
		}
	}

	private inboxMenu(e: MouseEvent, l: InboxLine): void {
		const m = new Menu();
		const body = inboxBody(l.line);
		m.addItem((i) =>
			i.setTitle("프로젝트에 넣기…").setIcon("folder-kanban").onClick(async () => {
				const pick = await pickLink(this.app, this.milestones.plan, this.plugin.settings.sideMode, `「${splitTitle(l.item.text).title}」 — 어느 마일스톤 · 프로젝트의 일인가요?`);
				if (pick) await this.inboxMove(l, null, { path: pick.project.path, title: pick.project.title, msLine: pick.ms?.line ?? null });
			}),
		);
		m.addItem((i) =>
			i.setTitle("달로 보내기…").setIcon("calendar").onClick(async () => {
				const month = await new MonthPickerModal(this.app, { title: `「${splitTitle(l.item.text).title}」 — 어느 달?`, year: this.year, disabled: (mm) => this.monthState(mm) === "past" }).ask();
				if (month !== null) await this.inboxMove(l, month, null);
			}),
		);
		m.addSeparator();
		m.addItem((i) =>
			i.setTitle("삭제").setIcon("trash-2").onClick(async () => {
				const ans = await confirmDelete(this.app, { title: "인박스에서 삭제", removes: [`${this.inboxPath()} · 인박스`, l.line.trim()], footer: "잘못 넣은 줄, 중복을 지울 때 써요. 미룰 일은 Drawer로 보내요." });
				if (ans !== "delete") return;
				if (await this.removeInboxLine(l)) await this.logIndex(`인박스에서 삭제: ${body}`);
				await this.reload();
			}),
		);
		m.showAtMouseEvent(e);
	}

	/** Drop target for 인박스 lines: `project` given = that project's task in `month`, null = the month only. */
	private wireInboxDrop(cell: HTMLElement, month: number, project: PlanProject | null): void {
		if (Platform.isMobile || this.monthState(month) === "past") return;
		cell.addEventListener("dragover", (e) => {
			if (!e.dataTransfer?.types.includes(INBOX_MIME) && !e.dataTransfer?.types.includes(DESK_TASK_MIME)) return;
			e.preventDefault();
			e.dataTransfer.dropEffect = "move";
			cell.addClass("is-drop");
		});
		cell.addEventListener("dragleave", (e) => {
			if (!cell.contains(e.relatedTarget as Node | null)) cell.removeClass("is-drop");
		});
		cell.addEventListener("drop", (e) => {
			const deskRaw = e.dataTransfer?.getData(DESK_TASK_MIME);
			if (deskRaw) {
				e.preventDefault();
				e.stopPropagation();
				cell.removeClass("is-drop");
				this.rootEl.removeClass("is-inbox-drag");
				void this.deskTaskDrop(deskRaw, month);
				return;
			}
			const raw = e.dataTransfer?.getData(INBOX_MIME);
			if (!raw) return;
			e.preventDefault();
			e.stopPropagation();
			cell.removeClass("is-drop");
			this.rootEl.removeClass("is-inbox-drag");
			let ref: { index: number; line: string };
			try {
				ref = JSON.parse(raw) as { index: number; line: string };
			} catch {
				return;
			}
			const l = this.inbox.find((x) => x.index === ref.index && x.line === ref.line) ?? this.inbox.find((x) => x.line === ref.line);
			if (!l) return;
			void this.inboxMove(l, month, project ? { path: project.path, title: project.title, msLine: null } : null);
		});
	}

	/**
	 * Move an 인박스 line out:
	 *  - `project` → a hub row of that project (마일스톤 when `msLine`), put on `month` when given
	 *    (Desk 「이달 중」 when that month has a Desk file, else the Wall month) — `addPlannedTask`.
	 *    The project's `scope` decides 개인 / 회사, so the line's `#회사` is dropped.
	 *  - no project → the line itself to `month`: Desk 「이달 중」 when the Desk file exists, else the
	 *    Wall month section.
	 * The destination is written first; the 인박스 line is removed after it.
	 */
	private async inboxMove(l: InboxLine, month: number | null, project: { path: string; title: string; msLine: number | null } | null): Promise<void> {
		if (this.busy) return;
		const body = inboxBody(l.line);
		const today = todayIso();
		const ym = month === null ? null : this.ym(month);
		if (month !== null && this.monthState(month) === "past") {
			new Notice("지난 달에는 넣지 않아요.");
			return;
		}
		this.busy = true;
		let what = "";
		let removed = false;
		try {
			if (project) {
				await addPlannedTask(this.plugin, project.path, project.msLine, withoutWorkTag(body), ym, today);
				what = `인박스 → ${project.title}${ym ? ` · ${ym}` : ""}: ${body}`;
			} else if (ym !== null && month !== null) {
				const line = `- [ ] ${body}`;
				const deskPath = normalizePath(`${this.plugin.settings.deskCalendarFolder}/${ym.slice(0, 4)}/${ym}.md`);
				const desk = this.file(deskPath);
				if (desk) {
					let ok = false;
					await this.app.vault.process(desk, (d) => {
						const r = insertIntoDesk(d, line, null);
						ok = r.ok;
						return r.ok ? setFrontmatterScalar(r.text, "updated", today) : d;
					});
					if (!ok) throw new Error(`${deskPath}에 「## 이달 중」이 없어요.`);
					const idx = this.file(normalizePath(`${this.plugin.settings.deskCalendarFolder}/${DESK_INDEX_FILE}`));
					if (idx) await this.app.vault.process(idx, (d) => prependChangeLog(d, today, `Wall 인박스에서 ${ym} 인박스로: ${body}`));
					what = `인박스 → Desk ${ym} 이달 중: ${body}`;
				} else {
					const wall = this.file(this.yearPath());
					if (!wall) throw new Error(`${this.yearPath()} 파일이 없어요.`);
					const same = this.yearPath() === this.inboxPath();
					let err = "";
					await this.app.vault.process(wall, (d) => {
						const r = insertIntoMonth(d, this.year, month, line);
						if (!r.ok) {
							err = this.reasonText(r.reason);
							return d;
						}
						let out = r.text;
						if (same) {
							const cut = removeFromWallInbox(out, l.index, l.line);
							if (cut !== null) {
								out = cut;
								removed = true;
							}
						}
						return setFrontmatterScalar(out, "updated", today);
					});
					if (err) throw new Error(err);
					what = `인박스 → ${ym}: ${body}`;
				}
			} else return;
		} catch (err) {
			console.error("[MyLogs] Wall 인박스 옮기기 실패", err);
			new Notice(err instanceof Error ? err.message : String(err));
			this.busy = false;
			await this.reload();
			return;
		}
		this.busy = false;
		if (!removed && !(await this.removeInboxLine(l))) new Notice(`옮겼지만 인박스 줄을 지우지 못했어요. ${this.inboxPath()}의 「## 인박스」를 확인해 주세요.`, 8000);
		await this.logIndex(what);
		new Notice(project ? `「${splitTitle(body).title}」 → ${project.title}${ym ? ` · ${month}월` : " (프로젝트 인박스)"}` : `「${splitTitle(body).title}」 → ${month}월`, 3000);
		await this.reload();
	}

	/** A Desk 인박스 task dropped on month `month`: 「다른 달로」 (`deskToMonth`). */
	private async deskTaskDrop(raw: string, month: number): Promise<void> {
		let ref: { file: string; index: number; line: string };
		try {
			ref = JSON.parse(raw) as { file: string; index: number; line: string };
		} catch {
			return;
		}
		const m = +ref.file.slice(0, 4) === this.year ? this.deskMonths.get(+ref.file.slice(5, 7)) : undefined;
		const it = m?.during.find((x) => x.index === ref.index && x.line === ref.line) ?? m?.during.find((x) => x.line === ref.line);
		if (!it) {
			new Notice("할 일 원본이 바뀌었어요. 다시 끌어 주세요.");
			await this.reload();
			return;
		}
		const ym = this.ym(month);
		if (ym === it.file) return;
		if (await deskToMonth(this.deskCtx(it), ym)) new Notice(`「${splitTitle(it.item.text).title}」 → ${month}월`, 2500);
		await this.reload();
	}

	private async removeInboxLine(l: InboxLine): Promise<boolean> {
		const f = this.file(this.inboxPath());
		if (!f) return false;
		let ok = false;
		await this.app.vault.process(f, (d) => {
			const cut = removeFromWallInbox(d, l.index, l.line);
			ok = cut !== null;
			return cut === null ? d : setFrontmatterScalar(cut, "updated", todayIso());
		});
		return ok;
	}

	/** How many 하위 할 일 a 묶음 in the 인박스 would take to the month. */
	private groupSize(g: BacklogGroup, t: { id: string; key?: string }): number {
		return g.children?.[t.key ?? t.id] ?? 0;
	}

	private renderMonth(grid: HTMLElement, month: number, lines: WallLine[], hasHeading: boolean): void {
		const state = this.monthState(month);
		const cell = grid.createEl("section", { cls: `wc-month is-${state}`, attr: { "aria-label": `${this.year}년 ${month}월` } });
		this.wireInboxDrop(cell, month, null);
		if (state !== "past" && this.text !== null && this.backlog.length)
			scheduleTarget(cell, this.plugin, { kind: "month", month: this.ym(month) }, () => this.reload(), (it) => {
				const ym = this.ym(month);
				const desk = this.file(normalizePath(`${this.plugin.settings.deskCalendarFolder}/${ym.slice(0, 4)}/${ym}.md`));
				new Notice(`「${it.title}」 → ${month}월${desk ? " (Desk 인박스)" : ""}`, 2500);
			});
		if (state === "now") cell.addClass("is-upcoming");
		const head = cell.createDiv({ cls: "wc-mhead" });
		const title = head.createDiv({ cls: "wc-mtitle" });
		title.createSpan({ cls: "wc-mnum", text: String(month) });
		title.createSpan({ cls: "wc-mwol", text: "월" });
		const meta = title.createDiv({ cls: "wc-mmeta" });
		if (state === "now") meta.createSpan({ cls: "wc-nowmark", text: "이번 달" });
		const live = lines.filter((l) => l.item.status === "scheduled").length;
		if (live) meta.createSpan({ cls: "wc-cnt", text: `예정 ${live}` });
		const folded = this.hidden.get(month) ?? 0;
		const mode = this.plugin.settings.sideMode;
		if (folded && mode !== "전체") {
			const other = mode === "개인" ? "회사" : "개인";
			tip(meta.createSpan({ cls: `ml-side-hidden is-${other === "회사" ? "work" : "personal"}`, text: `${other} ${folded}` }), `${other} 일 ${folded}개는 ${mode} 모드에서 접어 두었어요`);
		}
		if (this.editable(month) && hasHeading) {
			const add = meta.createEl("button", { cls: "wc-add", text: "+", attr: { type: "button", "aria-label": `${month}월에 추가`, title: "이 달에 추가" } });
			add.addEventListener("click", () => {
				this.addOpen = this.addOpen === month ? null : month;
				this.render();
			});
		}
		this.renderMini(head, month, lines);

		const body = cell.createDiv({ cls: "wc-mbody" });
		const model = this.monthModel(month, lines);
		const today = todayIso();
		const open = (path: string) => void this.plugin.openProjectAt(path);
		if (this.addOpen === month) this.renderAddForm(body, month);
		const empty = !model.events.length && !model.projects.length && !model.unlinked.length && !model.ended.length && !model.broken.length && !model.loose.length;
		if (empty && this.addOpen !== month) {
			const e = body.createDiv({ cls: "wc-empty" });
			e.createSpan({ text: !hasHeading ? `## ${this.year}-${pad2(month)} 제목이 없어요` : state === "past" ? "적힌 일이 없던 달" : "아직 비어 있어요" });
		}
		// 일정: dated, then 이달 중.
		const dated = model.events.filter((l) => l.item.start !== null).sort((a, b) => (itemSortKey(a.item) < itemSortKey(b.item) ? -1 : itemSortKey(a.item) > itemSortKey(b.item) ? 1 : a.index - b.index));
		const undated = model.events.filter((l) => l.item.start === null);
		if (dated.length) this.renderItems(body.createEl("ol", { cls: "wc-items" }), month, dated);
		if (undated.length) {
			body.createDiv({ cls: "wc-sub" }).createSpan({ text: "이달 중" });
			this.renderItems(body.createEl("ol", { cls: "wc-items is-undated" }), month, undated);
		}
		renderMilestoneMarkers(body, model.loose, today, open, true, this.plugin);
		// 프로젝트별 묶음: one folding row each (◆ · 할 일 n/m); open = its ◆ and tasks by 마일스톤.
		for (const pm of model.projects) {
			const key = `${pm.project.id}:${month}`;
			const det = body.createEl("details", { cls: `wc-pgroup${pm.project.scope === "회사" ? " is-work" : ""}` });
			det.open = this.expandAll || this.openCells.has(key);
			this.allCellKeys.add(key);
			det.addEventListener("toggle", () => {
				if (det.open) this.openCells.add(key);
				else {
					// Closing one while all are open: keep the others open.
					if (this.expandAll) { this.expandAll = false; for (const k of this.allCellKeys) this.openCells.add(k); }
					this.openCells.delete(key);
				}
			});
			const sum = det.createEl("summary");
			sum.createSpan({ cls: "wc-pgroup-name", text: pm.project.title });
			const ms = pm.markers.filter((m) => !m.done).length;
			if (pm.markers.length) tip(sum.createSpan({ cls: "wc-pgroup-ms", text: `◆ ${ms || "✓"}` }), pm.markers.map((m) => `${m.date.slice(5).replace("-", "/")} ${m.title}${m.done ? " ✓" : ""}`).join("\n"));
			const items = pm.buckets.flatMap((b) => b.items);
			if (items.length) {
				const p = this.rProgress(items);
				sum.createSpan({ cls: `ml-plan-progress${p.total && p.done === p.total ? " is-full" : ""}`, text: p.total ? `할 일 ${p.done}/${p.total}` : `할 일 ${items.length}` });
			}
			this.renderMsEntries(det, month, pm.buckets, pm.markers);
		}
		if (model.unlinked.length) {
			tip(body.createDiv({ cls: "wc-sub is-unlinked" }).createSpan({ text: `연결 안 됨 ${model.unlinked.length}` }), "어느 프로젝트에도 이어지지 않은 할 일. 누르고 「프로젝트에 잇기」로 붙여요");
			this.renderRItems(body.createEl("ol", { cls: "wc-items wc-road-items" }), month, model.unlinked);
		}
		if (model.ended.length) {
			tip(body.createDiv({ cls: "wc-sub is-unlinked" }).createSpan({ text: `끝난 프로젝트 ${model.ended.length}` }), "완료 · 보관 · 대기로 바꾼 프로젝트에 아직 남은 할 일");
			this.renderRItems(body.createEl("ol", { cls: "wc-items wc-road-items" }), month, model.ended);
		}
		if (model.broken.length) {
			body.createDiv({ cls: "wc-sub is-warn" }).createSpan({ text: "형식 확인 필요" });
			this.renderItems(body.createEl("ol", { cls: "wc-items is-undated" }), month, model.broken);
		}
		this.wireMonthDrop(cell, month, hasHeading, false);
	}

	/**
	 * A month's drop target: an 인박스 task (→ that month) and a Wall line dragged from another month.
	 * `backlog` false when the caller already wired the 인박스 drop.
	 */
	private wireMonthDrop(cell: HTMLElement, month: number, hasHeading: boolean, backlog = true): void {
		const state = this.monthState(month);
		if (backlog && state !== "past" && this.text !== null && this.backlog.length)
			scheduleTarget(cell, this.plugin, { kind: "month", month: this.ym(month) }, () => this.reload(), (it) => {
				const ym = this.ym(month);
				const desk = this.file(normalizePath(`${this.plugin.settings.deskCalendarFolder}/${ym.slice(0, 4)}/${ym}.md`));
				new Notice(`「${it.title}」 → ${month}월${desk ? " (Desk 인박스)" : ""}`, 2500);
			});
		if (!(this.editable(month) && hasHeading)) return;
		cell.addEventListener("dragover", (e) => {
			if (!e.dataTransfer?.types.includes(DRAG_MIME)) return;
			e.preventDefault();
			e.dataTransfer.dropEffect = "move";
			cell.addClass("is-drop");
		});
		cell.addEventListener("dragleave", (e) => {
			if (!cell.contains(e.relatedTarget as Node | null)) cell.removeClass("is-drop");
		});
		cell.addEventListener("drop", (e) => {
			cell.removeClass("is-drop");
			const raw = e.dataTransfer?.getData(DRAG_MIME);
			if (!raw) return;
			e.preventDefault();
			try {
				const t = JSON.parse(raw) as WallTarget & { year: number };
				if (t.year !== this.year || t.month === month) return;
				void this.moveItem(t, month);
			} catch {
				/* ignore foreign drops */
			}
		});
	}

	private renderMini(head: HTMLElement, month: number, lines: WallLine[]): void {
		const marks = new Map<number, Set<string>>();
		for (const { item } of lines) {
			if (!item.start || item.status === "cancelled") continue;
			const s = isoToDate(item.start);
			const e = isoToDate(item.end ?? item.start);
			for (const d = new Date(s); d <= e; d.setDate(d.getDate() + 1)) {
				if (d.getFullYear() !== this.year || d.getMonth() + 1 !== month) continue;
				const set = marks.get(d.getDate()) ?? new Set<string>();
				set.add(`k-${item.kind}`);
				if (item.status === "scheduled") set.add("live");
				marks.set(d.getDate(), set);
			}
		}
		const mini = head.createDiv({ cls: "wc-mini", attr: { "aria-label": "날짜 배정 달력" } });
		const milestoneDays = new Set(this.milestones.markers.filter(m => !m.metric && m.date.startsWith(`${this.year}-${pad2(month)}-`)).map(m => Number(m.date.slice(8))));
		for (let i = 0; i < 7; i++) mini.createEl("i", { cls: i === 0 ? "sun" : i === 6 ? "sat" : "", text: WEEKDAYS[i] });
		const first = new Date(this.year, month - 1, 1, 12);
		for (let i = 0; i < first.getDay(); i++) mini.createSpan();
		const days = new Date(this.year, month, 0).getDate();
		const today = todayIso();
		for (let d = 1; d <= days; d++) {
			const wd = (first.getDay() + d - 1) % 7;
			const c = mini.createSpan({ text: String(d), attr: {tabindex:"0",role:"button","aria-label":`${this.year}-${pad2(month)}-${pad2(d)}에 배정`} });
			scheduleTarget(c, this.plugin, {kind:"day",date:`${this.year}-${pad2(month)}-${pad2(d)}`}, () => this.reload());
			if (wd === 0) c.addClass("sun");
			if (wd === 6) c.addClass("sat");
			const m = marks.get(d);
			if (m) c.addClass("has", ...m);
			if (milestoneDays.has(d)) c.addClass("has-milestone");
			if (`${this.year}-${pad2(month)}-${pad2(d)}` === today) c.addClass("today");
		}
	}

	private renderItems(ol: HTMLElement, month: number, lines: WallLine[]): void {
		for (const l of lines) this.renderItem(ol, month, l);
	}

	private renderItem(ol: HTMLElement, month: number, l: WallLine): void {
		const it = l.item;
		const kind = it.kind ?? "plain";
		const li = ol.createEl("li", { cls: `wc-item k-${kind} s-${it.status}` });
		if (this.sides.get(l.index) === "회사") li.addClass("is-work");
		if (it.problems.length) li.addClass("is-flag");
		const target: WallTarget = { month, index: l.index, line: l.line };
		const canEdit = this.editable(month);

		// Symbol / checkbox
		const toggleable = canEdit && kind === "task" && (it.status === "scheduled" || it.status === "done");
		const sym = li.createEl(toggleable ? "button" : "span", {
			cls: "wc-sym",
			attr: { title: KIND_LABEL[kind] ?? "형식 확인", "aria-label": KIND_LABEL[kind] ?? "형식 확인" },
		});
		if (toggleable) {
			sym.setAttr("type", "button");
			sym.setAttr("role", "checkbox");
			sym.setAttr("aria-checked", it.status === "done" ? "true" : "false");
			sym.addEventListener("click", (e) => {
				e.stopPropagation();
				void this.toggleProjectAware(month, target);
			});
		}

		// Date
		if (it.start) {
			const [big, small] = this.dateLabel(it, month);
			const d = li.createSpan({ cls: "wc-d" });
			d.createEl("b", { text: big });
			d.createEl("small", { text: small });
		} else if (it.time) {
			const d = li.createSpan({ cls: "wc-d" });
			d.createEl("small", { text: it.time });
		}

		const body = li.createSpan({ cls: "wc-body" });
		// 제목만 한 줄 (`제목 — 세부`, 2026-11-30); the whole line is on hover and in the popover.
		const parts = splitTitle(it.text);
		body.createSpan({ cls: "wc-t", text: parts.title });
		if (parts.detail) li.addClass("has-detail");
		hoverCard(li, () => (li.hasClass("is-dragging") ? null : itemHover(it, it.start ? [["날짜", `${it.start}${it.end && it.end !== it.start ? ` ~ ${it.end}` : ""}`]] : [])));
		// Only what the user reads at a glance: date, text, tags. Fields (goal, project, from, why, →)
		// are in the item popover (click).
		if (it.problems.length) tip(body.createSpan({ cls: "wc-qmark", text: "형식 확인" }), it.problems.join(" · "));
		const chips = body.createSpan({ cls: "wc-chips" });
		renderRequestBadge(chips, it.fields, "wc-req");
		// #회사 is the blue bar (is-work); #마감 a red badge (`../ui/tags.ts`).
		for (const t of it.tags) {
			if (HIDDEN_TAGS.has(t)) continue;
			if (t === "마감") {
				chips.createSpan({ cls: "wc-chip mylogs-due", text: "마감" });
				continue;
			}
			const c = chips.createSpan({ cls: "wc-chip is-tag", text: `#${t}` });
			c.style.setProperty("--h", String(tagHue(t)));
		}
		if (it.test && this.plugin.settings.showTestMarkers) chips.createSpan({ cls: "wc-testmark", text: "TEST", attr: { title: "#test 테스트 데이터" } });

		li.addEventListener("click", (e) => this.openMenu(e, month, l, target, li));
		li.addEventListener("contextmenu", (e) => {
			e.preventDefault();
			this.openMenu(e, month, l, target, li);
		});
		if (canEdit) {
			li.draggable = true;
			li.addEventListener("dragstart", (e) => {
				e.dataTransfer?.setData(DRAG_MIME, JSON.stringify({ ...target, year: this.year }));
				e.dataTransfer?.setData("text/plain", l.line);
				if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
				li.addClass("is-dragging");
				this.rootEl.addClass("is-dragging");
			});
			li.addEventListener("dragend", () => {
				li.removeClass("is-dragging");
				this.rootEl.removeClass("is-dragging");
			});
		}
	}

	private dateLabel(it: WallItem, month: number): [string, string] {
		const s = it.start!;
		const sm = +s.slice(5, 7);
		const sd = +s.slice(8, 10);
		const sLabel = sm !== month ? `${sm}/${sd}` : String(sd);
		let big = sLabel;
		let small = weekday(s);
		if (it.end && it.end !== s) {
			const em = +it.end.slice(5, 7);
			const ed = +it.end.slice(8, 10);
			big = em === sm ? `${sLabel}–${ed}` : `${sLabel}–${em}/${ed}`;
			small = `${weekday(s)}–${weekday(it.end)}`;
		}
		if (it.time) small += ` ${it.time}`;
		return [big, small];
	}

	private ym(month: number): string {
		return `${this.year}-${pad2(month)}`;
	}

	// ── menu ──

	private openMenu(e: MouseEvent, month: number, l: WallLine, target: WallTarget, anchor: HTMLElement): void {
		if ((e.target as HTMLElement).closest("a")) return;
		const it = l.item;
		const menu = new ItemPopover();
		menu.title = splitTitle(it.text).title || l.line.trim();
		if (splitTitle(it.text).detail) menu.sub = splitTitle(it.text).detail;
		menu.badge = [KIND_LABEL[it.kind ?? "note"] ?? "형식 확인", it.status === "scheduled" ? "" : it.status === "cancelled" && it.kind === "task" ? "놓아줌" : it.status === "cancelled" ? "취소" : it.status === "done" ? "완료" : "옮김"].filter(Boolean).join(" · ");
		if (it.start) menu.row("날짜", `${it.start}${it.end && it.end !== it.start ? ` ~ ${it.end}` : ""}${it.time ? ` ${it.time}` : ""}`);
		else menu.row("날짜", `${month}월 중`);
		if (it.movedTo) menu.row("보낸 곳", /Desk Calendar|^\d{4}-\d{2}$/.test(it.movedTo) ? "Desk Calendar" : it.movedTo);
		const goal = getField(l.line, "goal");
		if (goal) menu.row("목표", goal, () => void this.plugin.openPinboardGoal(goal));
		const project = getField(l.line, "project");
		if (project) menu.row("프로젝트", this.milestones.titleOf?.(project) ?? project, () => void this.plugin.openProjectAt(project));
		const placed = placeLine(l.line, this.milestones.plan);
		if (placed.milestone) menu.row("마일스톤", `◆ ${placed.milestone.title}${placed.milestone.due ? ` · ${placed.milestone.due}` : ""}`);
		menu.row("이유", getField(l.line, "why"));
		menu.row("출처", getField(l.line, "from"));
		if (it.problems.length) menu.row("형식 확인", it.problems.join(" · "));
		const canEdit = this.editable(month);
		const now = new Date();
		const isCurrent = this.year === now.getFullYear() && month === now.getMonth() + 1;
		if (canEdit && it.kind === "task" && (it.status === "scheduled" || it.status === "done")) {
			menu.addItem((m) =>
				m
					.setTitle(it.status === "done" ? "완료 취소" : "완료")
					.setIcon("check")
					.onClick(() => void this.toggleProjectAware(month, target)),
			);
		}
		if (canEdit && it.ok && it.kind === "task" && it.status === "scheduled" && !placed.milestone) {
			menu.addItem((m) =>
				m.setTitle(placed.project ? "마일스톤에 잇기…" : "프로젝트에 잇기…").setIcon("link").setHint("어느 마일스톤 · 프로젝트의 일인지 붙여요. 연결은 프로젝트 허브에 적혀요").onClick(async () => {
					if (await linkFlow(this.plugin, this.milestones.plan, this.plugin.settings.sideMode, it.text, [{ path: this.yearPath(), index: l.index, line: l.line }], todayIso())) await this.reload();
				}),
			);
		}
		if (canEdit && it.ok && !projectRef(l.line)) {
			const other: Side = this.sides.get(l.index) === "회사" ? "개인" : "회사";
			menu.addItem((m) => m.setTitle(`${other} 일로`).setIcon("arrow-left-right").onClick(() => void this.apply(`「${it.text}」 → ${other} 일`, (data) => setWallSide(data, this.year, target, other))));
		}
		if (canEdit && isCurrent && it.status === "scheduled" && it.ok) {
			menu.addItem((m) => m.setTitle("Desk Calendar로 보내기").setIcon("arrow-right").onClick(() => void this.sendToDesk(month, l, target)));
		}
		if (canEdit && it.ok && it.status !== "moved") {
			menu.addItem((m) =>
				m
					.setTitle("다른 달로 옮기기…")
					.setIcon("calendar-range")
					.onClick(async () => {
						const to = await new MonthPickerModal(this.app, {
							title: `${it.text} → 몇 월로?`,
							year: this.year,
							disabled: (mm) => mm === month || !this.editable(mm),
						}).ask();
						if (to) await this.moveItem({ ...target }, to);
					}),
			);
		}
		if (canEdit && it.status === "scheduled" && it.kind === "task") {
			menu.addItem((m) =>
				m
					.setTitle("놓아주기 (취소)…")
					.setIcon("x")
					.setSection("danger")
					.onClick(async () => {
						const why = await new TextPromptModal(this.app, {
							title: "놓아주는 이유",
							desc: `「${it.text}」을(를) 하지 않기로 해요. 이유를 한 줄로 남겨요.`,
							placeholder: "예: 지금 목표와 관계없음",
							cta: "놓아주기",
						}).ask();
						if (why === null) return;
						await this.apply(`${this.ym(month)} 할 일 놓아줌: ${it.text}`, (d) => cancelWallTask(d, this.year, target, why));
					}),
			);
		}
		if (canEdit && it.status === "scheduled" && it.kind === "event") {
			menu.addItem((m) =>
				m
					.setTitle("행사 취소 (취소선)")
					.setIcon("x")
					.setSection("danger")
					.onClick(() => void this.apply(`${this.ym(month)} 행사 취소: ${it.text}`, (d) => cancelWallEvent(d, this.year, target))),
			);
		}
		if (canEdit && it.kind !== null) {
			menu.addSeparator();
			menu.addItem((m) => m.setTitle("수정…").setIcon("pencil").onClick(() => void this.editItem(month, l, target)));
			menu.addItem((m) =>
				m
					.setTitle("삭제…")
					.setIcon("trash-2")
					.setWarning(true)
					.onClick(() => void this.deleteItem(month, l, target)),
			);
		}
		menu.addSeparator();
		menu.addItem((m) =>
			m
				.setTitle("파일에서 보기")
				.setIcon("file-text")
				.onClick(() => {
					const f = this.file(this.yearPath());
					if (!f) return;
					void this.app.workspace.getLeaf(Keymap.isModEvent(e)).openFile(f, { eState: { line: l.index } });
				}),
		);
		if (!canEdit) menu.sub = "지난 달은 기록으로 남겨요 (읽기 전용)";
		menu.show(anchor);
	}

	// ── edit / delete ──

	private async editItem(month: number, l: WallLine, target: WallTarget): Promise<void> {
		const it = l.item;
		const body = l.line.replace(/^\s*[-*+]\s+/, "");
		const months: [string, string][] = [];
		for (let m = 1; m <= 12; m++) if (this.editable(m)) months.push([String(m), `${m}월`]);
		const hasWhy = it.status === "cancelled" || !!getField(body, "why");
		const oldDate = splitWallBody(body).date.trim();
		const v = await askForm(this.app, {
			title: `${KIND_LABEL[it.kind ?? "note"] ?? "항목"} 수정`,
			desc: "날짜나 달을 바꾸면 그 자리로 옮겨요.",
			fields: [
				{ key: "title", label: "제목", type: "text", value: splitTitle(contentText(body, WALL_DATE_RE)).title, desc: `한눈에 보이게 한 줄로 (${TITLE_SOFT_MAX}자 안팎). 달력에는 제목만 보여요.` },
				{ key: "detail", label: "세부", type: "textarea", value: splitTitle(contentText(body, WALL_DATE_RE)).detail, placeholder: "장소·연락처·메모 (선택). 마우스를 올리면 보여요." },
				...(it.kind !== "note"
					? [{ key: "date", label: "날짜", type: "text" as const, value: oldDate, desc: "비우면 ‘이달 중’", placeholder: `${pad2(month)}/DD` }]
					: []),
				{ key: "month", label: "달", type: "select", value: String(month), options: months },
				{ key: "goal", label: "목표", type: "text", value: getField(body, "goal"), placeholder: "연결할 목표 (선택)" },
				{ key: "project", label: "프로젝트", type: "text", value: getField(body, "project"), placeholder: "연결할 프로젝트 (선택)" },
				...(hasWhy ? [{ key: "why", label: "이유", type: "text" as const, value: getField(body, "why") }] : []),
			],
			validate: (x) => {
				const out: string[] = [];
				if (!x.title) out.push("제목을 적어 주세요.");
				// An unchanged date follows a new month by itself (same day), like 「다른 달로 옮기기」.
				if (x.date && x.date !== oldDate) {
					const n = normalizeDateInput(x.date, this.year, +x.month);
					if (!n.ok) out.push(n.reason);
				}
				if (hasWhy && it.status === "cancelled" && it.kind === "task" && !x.why) out.push("놓아준 할 일에는 이유가 있어야 해요.");
				return out;
			},
		});
		if (!v) return;
		v.text = joinTitle(v.title, v.detail);
		const toMonth = +v.month;
		let date: string | undefined;
		if (it.kind !== "note" && v.date !== oldDate) {
			if (v.date) {
				const n = normalizeDateInput(v.date, this.year, toMonth);
				if (!n.ok) return void new Notice(n.reason);
				date = n.date;
			} else date = "";
		}
		const fields: Record<string, string> = { goal: v.goal, project: v.project };
		if (hasWhy) fields.why = v.why;
		const what = `${this.ym(month)}${toMonth !== month ? ` → ${this.ym(toMonth)}` : ""} 수정: ${it.text}${v.text !== it.text ? ` → ${v.text}` : ""}`;
		const res = editWallItem(this.text ?? "", this.year, target, { text: v.text, date, month: toMonth, fields });
		if (!res.ok && res.reason === "need-date") {
			new Notice(`${toMonth}월에는 같은 날이 없어요. 날짜를 새로 적어 주세요.`);
			return;
		}
		await this.apply(what, (d) => editWallItem(d, this.year, target, { text: v.text, date, month: toMonth, fields }));
	}

	private async deleteItem(month: number, l: WallLine, target: WallTarget): Promise<void> {
		const it = l.item;
		const notes: string[] = [];
		if (it.movedTo) notes.push(`이 줄은 ${it.movedTo}(으)로 보낸 기록이에요. 보낸 곳에 옮겨 적은 줄은 지우지 않고 그대로 남아요.`);
		if (it.goal) notes.push(`목표 ${it.goal}에 연결된 줄이에요. 목표 노트는 바꾸지 않아요.`);
		const task = it.kind === "task" && it.status === "scheduled";
		const event = it.kind === "event" && it.status === "scheduled";
		const ans = await confirmDelete(this.app, {
			title: `${KIND_LABEL[it.kind ?? "note"] ?? "항목"} 삭제`,
			removes: [`${this.yearPath()} · ${this.ym(month)}`, l.line.trim()],
			notes,
			footer: "잘못 넣은 줄, 중복, 테스트 데이터를 지울 때 써요.",
			alt: task
				? { label: "놓아주기 (기록 남김)", desc: "하지 않기로 한 일이면 지우지 말고 이유와 함께 놓아주기로 남길 수 있어요." }
				: event
					? { label: "행사 취소 (취소선)", desc: "취소된 행사면 지우지 말고 취소 표시로 남길 수 있어요." }
					: undefined,
		});
		if (ans === "delete") {
			await this.apply(`${this.ym(month)} 삭제: ${l.line.trim()}`, (d) => deleteWallItem(d, this.year, target));
		} else if (ans === "alt" && task) {
			const why = await new TextPromptModal(this.app, { title: "놓아주는 이유", desc: `「${it.text}」을(를) 하지 않기로 해요. 이유를 한 줄로 남겨요.`, placeholder: "예: 지금 목표와 관계없음", cta: "놓아주기" }).ask();
			if (why === null) return;
			await this.apply(`${this.ym(month)} 할 일 놓아줌: ${it.text}`, (d) => cancelWallTask(d, this.year, target, why));
		} else if (ans === "alt" && event) {
			await this.apply(`${this.ym(month)} 행사 취소: ${it.text}`, (d) => cancelWallEvent(d, this.year, target));
		}
	}

	// ── add form ──

	private renderAddForm(body: HTMLElement, month: number): void {
		const form = body.createEl("form", { cls: "wc-addform" });
		let kind: NewKind = "task";
		const kinds = form.createDiv({ cls: "wc-kinds", attr: { role: "radiogroup" } });
		const btns: Record<NewKind, HTMLButtonElement> = {} as Record<NewKind, HTMLButtonElement>;
		const row = form.createDiv({ cls: "wc-addrow" });
		const date = row.createEl("input", { cls: "wc-addate", attr: { type: "text", placeholder: `${pad2(month)}/DD`, "aria-label": "날짜 (MM/DD, 비우면 이달 중)", inputmode: "numeric" } });
		tip(date, "비우면 ‘이달 중’ · 기간은 10/15~10/17 · 시각은 10/15 14:00");
		const text = row.createEl("input", { cls: "wc-addtext", attr: { type: "text", placeholder: "제목 — 세부(선택)", "aria-label": "내용" } });
		const setKind = (k: NewKind) => {
			kind = k;
			for (const [kk, b] of Object.entries(btns)) {
				b.toggleClass("is-active", kk === k);
				b.setAttr("aria-checked", kk === k ? "true" : "false");
			}
			date.toggle(k !== "note");
		};
		for (const k of ["task", "event", "note"] as NewKind[]) {
			const b = kinds.createEl("button", { cls: `wc-kind k-${k}`, attr: { type: "button", role: "radio" } });
			b.createSpan({ cls: "wc-sym" });
			b.createSpan({ text: KIND_LABEL[k] });
			b.addEventListener("click", () => setKind(k));
			btns[k] = b;
		}
		setKind("task");
		// 개인 / 회사: the mode's side by default (전체 → 개인), changeable here.
		let side: Side = inputSide(this.plugin.settings.sideMode);
		const sideSeg = kinds.createDiv({ cls: "mylogs-side-switch wc-addside", attr: { role: "radiogroup", "aria-label": "개인 / 회사" } });
		const sideBtns = (["개인", "회사"] as Side[]).map((x) => {
			const b = sideSeg.createEl("button", { cls: "mylogs-side-btn", text: x, attr: { type: "button", role: "radio", "data-side": x } });
			b.addEventListener("click", () => {
				side = x;
				for (const o of sideBtns) o.toggleClass("is-active", o.dataset.side === x);
			});
			b.toggleClass("is-active", x === side);
			return b;
		});
		const actions = form.createDiv({ cls: "wc-addactions" });
		const cancel = actions.createEl("button", { text: "닫기", attr: { type: "button" } });
		cancel.addEventListener("click", () => {
			this.addOpen = null;
			this.render();
		});
		actions.createEl("button", { cls: "mod-cta", text: "추가", attr: { type: "submit" } });
		const close = (e: KeyboardEvent) => {
			if (e.key === "Escape") {
				this.addOpen = null;
				this.render();
			}
		};
		date.addEventListener("keydown", close);
		text.addEventListener("keydown", close);
		form.addEventListener("submit", (e) => {
			e.preventDefault();
			const t = text.value.trim();
			if (!t) {
				text.focus();
				return;
			}
			let d = "";
			if (kind !== "note" && date.value.trim()) {
				const n = normalizeDateInput(date.value, this.year, month);
				if (!n.ok) {
					new Notice(n.reason);
					date.focus();
					return;
				}
				d = n.date;
			}
			const line = setSide(formatNewLine({ kind, date: d, text: t }), side);
			this.addOpen = null;
			void this.apply(`${this.ym(month)}에 ${KIND_LABEL[kind]} 추가: ${t}`, (data) => insertIntoMonth(data, this.year, month, line));
		});
		window.setTimeout(() => text.focus(), 0);
	}

	private async toggleProjectAware(month: number, target: WallTarget): Promise<void> {
  if(this.busy)return; this.busy=true;let handled=false;
  try{handled=await toggleLinkedProjectTask(this.plugin,this.yearPath(),target.index,target.line,todayIso());}
  catch(e){handled=true;new Notice(e instanceof Error?e.message:String(e));}
  finally{this.busy=false;}
  if(handled)await this.reload();else await this.apply(`${this.ym(month)} 할 일 완료 표시`,d=>toggleWallTask(d,this.year,target));
 }

	// ── edits ──

	/**
	 * Apply one edit to the year file atomically (also bumps its frontmatter `updated`), then
	 * log it in the index. Returns false (and tells the user) when the line moved away.
	 */
	private async apply(what: string, fn: (data: string) => EditResult): Promise<boolean> {
		const f = this.file(this.yearPath());
		if (!f) {
			new Notice(`${this.yearPath()} 파일이 없어요.`);
			return false;
		}
		if (this.busy) return false;
		this.busy = true;
		let res: EditResult = { ok: false, reason: "not-run" };
		try {
			await this.app.vault.process(f, (data) => {
				res = fn(data);
				return res.ok ? setFrontmatterScalar(res.text, "updated", todayIso()) : data;
			});
		} catch (err) {
			console.error("[MyLogs] Wall Calendar edit failed", err);
			new Notice("MyLogs: Wall Calendar를 저장하지 못했어요.");
			this.busy = false;
			return false;
		}
		this.busy = false;
		const r = res as EditResult;
		if (!r.ok) {
			new Notice(this.reasonText(r.reason));
			await this.reload();
			return false;
		}
		await this.logIndex(what);
		await this.reload();
		return true;
	}

	private reasonText(reason: string): string {
		switch (reason) {
			case "not-found":
				return "이 줄을 찾지 못했어요. 파일이 바뀌어서 다시 불러왔어요.";
			case "no-month":
				return "이 달의 ## YYYY-MM 제목이 파일에 없어요.";
			case "not-toggleable":
			case "not-cancellable":
			case "not-scheduled":
				return "이 항목은 지금 상태에서 바꿀 수 없어요.";
			case "need-date":
				return "그 달에는 같은 날이 없어요. 날짜를 새로 적어 주세요.";
			case "empty-text":
				return "내용이 비어 있어요.";
			default:
				return `바꾸지 못했어요 (${reason}).`;
		}
	}

	private async logIndex(what: string): Promise<void> {
		const f = this.file(this.indexPath());
		if (!f) {
			console.warn(`[MyLogs] ${this.indexPath()} not found; index not updated.`);
			return;
		}
		try {
			await this.app.vault.process(f, (d) => addIndexChange(d, todayIso(), what));
		} catch (err) {
			console.error("[MyLogs] index update failed", err);
			new Notice("MyLogs: Wall Calendar Index.md를 갱신하지 못했어요.");
		}
	}

	private async moveItem(t: WallTarget, toMonth: number): Promise<void> {
		const text = this.text;
		if (text === null) return;
		const label = parseWallYear(text, this.year).months[t.month - 1].lines.find((l) => l.line === t.line)?.item.text ?? t.line;
		const what = `${this.ym(t.month)} → ${this.ym(toMonth)} 옮김: ${label}`;
		// Dry run to see whether a new date is needed.
		const dry = moveWallItem(text, this.year, t, toMonth);
		let newDate: string | undefined;
		if (!dry.ok && dry.reason === "need-date") {
			const ans = await new TextPromptModal(this.app, {
				title: `${toMonth}월의 새 날짜`,
				desc: `${toMonth}월에는 같은 날이 없어요. 새 날짜를 MM/DD로 적거나, 비워 두면 ‘이달 중’으로 옮겨요.`,
				placeholder: `${pad2(toMonth)}/DD`,
				cta: "옮기기",
				allowEmpty: true,
			}).ask();
			if (ans === null) return;
			if (ans) {
				const n = normalizeDateInput(ans, this.year, toMonth);
				if (!n.ok) {
					new Notice(n.reason);
					return;
				}
				newDate = n.date;
			} else newDate = "";
		}
		await this.apply(what, (d) => moveWallItem(d, this.year, t, toMonth, newDate));
	}

	private async sendToDesk(month: number, l: WallLine, t: WallTarget): Promise<void> {
		const deskFolder = this.plugin.settings.deskCalendarFolder;
		const link = deskLink(deskFolder, this.year, month);
		const deskFile = this.file(normalizePath(`${link}.md`));
		if (!deskFile) {
			new Notice(`${link}.md 파일이 없어요. Desk Calendar 달 파일을 먼저 만들어 주세요.`);
			return;
		}
		const it = l.item;
		const deskLine = deskLineFor(l.line.replace(/^\s*[-*+]\s+/, ""), it);
		const day = it.start && it.start.slice(0, 7) === this.ym(month) ? it.start : null;
		// Dry runs on the current texts so we never write half of the move.
		const deskNow = await this.app.vault.read(deskFile);
		const dryDesk = insertIntoDesk(deskNow, deskLine, day);
		if (!dryDesk.ok) {
			new Notice(dryDesk.reason === "no-day" ? `Desk Calendar에 ### ${day} 제목이 없어요.` : "Desk Calendar에 ## 이달 중 섹션이 없어요.");
			return;
		}
		if (this.text === null || !markSentToDesk(this.text, this.year, t, link).ok) {
			new Notice(this.reasonText("not-found"));
			await this.reload();
			return;
		}
		let deskOk = false;
		try {
			await this.app.vault.process(deskFile, (d) => {
				const r = insertIntoDesk(d, deskLine, day);
				deskOk = r.ok;
				return r.ok ? setFrontmatterScalar(r.text, "updated", todayIso()) : d;
			});
		} catch (err) {
			console.error("[MyLogs] Desk Calendar insert failed", err);
		}
		if (!deskOk) {
			new Notice("Desk Calendar에 넣지 못했어요.");
			return;
		}
		const ok = await this.apply(`${this.ym(month)} Desk Calendar로 보냄: ${it.text}`, (d) => markSentToDesk(d, this.year, t, link));
		if (ok) new Notice(`Desk Calendar ${this.ym(month)}에 넣었어요.`);
		else new Notice(`Desk Calendar에는 넣었지만 Wall Calendar 줄을 바꾸지 못했어요. ${this.yearPath()}을 확인해 주세요.`);
		// TODO(MyLogs Plugin 계획.md 「기본 방침」 5): Desk Calendar Index.md update (Desk Calendar view's job).
	}

	private async createYearFile(): Promise<void> {
		const path = this.yearPath();
		if (this.file(path)) return;
		try {
			const dir = normalizePath(this.folder());
			if (!this.app.vault.getAbstractFileByPath(dir)) await this.app.vault.createFolder(dir);
			await this.app.vault.create(path, wallYearSkeleton(this.year, todayIso()));
		} catch (err) {
			console.error("[MyLogs] create year file failed", err);
			new Notice(`MyLogs: 파일을 만들지 못했어요 (${path})`);
			return;
		}
		await this.logIndex(`${this.year}.md 만듦`);
		await this.reload();
	}
}
