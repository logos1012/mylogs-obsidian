/**
 * My Life view (`mylogs-my-life`): one screen, a date picker and four tabs
 * (오늘 / 이번 주 / 이번 달 / 올해) over the `08 My Life/` record files.
 *
 * Read-only by design (Hermes writes the files: `08 My Life/AGENTS.md` 「1」「6」). The one
 * exception is `## 사용자 한마디` (Weekly and up), which the user writes here; the save touches only
 * that section (model `setUserNote`). Missing files are shown, never created.
 *
 * The former Diary tab (깨달음·감상 + 로그 of a month) now lives in the Diary view's material panel
 * as 「My Life에서」 (`08 My Life/AGENTS.md` 「4-6」); the header keeps a "Diary 열기" button.
 */

import {
	Component,
	ItemView,
	Keymap,
	MarkdownRenderer,
	moment,
	normalizePath,
	Notice,
	Platform,
	setIcon,
	type TAbstractFile,
	TFile,
	type ViewStateResult,
	type WorkspaceLeaf,
} from "obsidian";
import { mountAppNav } from "../ui/nav.ts";
import { tip } from "../ui/tip.ts";
import type MyLogsPlugin from "../main.ts";
import { addDays, fromIsoDate } from "../parser.ts";
import { todayIsoLocal } from "../desk/model.ts";
import { trackKeyboard } from "../ui/mobile.ts";
import {
	dailyItemsByScope,
	type DayFlow,
	dayText,
	flowSummary,
	flowUpdatedOf,
	hasUserNote,
	MY_LIFE_TABS,
	type MyLifeFile,
	type MyLifeTab,
	type MyLifeUnit,
	normalizeNote,
	parseDayFlow,
	parseMyLifeFile,
	setUserNote,
	UNIT_LABEL,
	unitPath,
	unitTitle,
	USER_NOTE_SECTION,
	userNoteOf,
	WEEK_FLOW_SECTION,
	weekDates,
	weekFlowCell,
	type WeekFlowScopeCell,
} from "./model.ts";
import {
	adoptWeekCompact,
	reduceWeekCompact,
	type WeekCompactAction,
	type WeekCompactMode,
	type WeekCompactState,
	weekFlowContentWidth,
	weekFlowModeOf,
} from "./week-compact.ts";

export const VIEW_TYPE_MY_LIFE = "mylogs-my-life";

const UNIT_HINT: Record<MyLifeUnit, string> = {
	daily: "Tear-off가 끝나면 Hermes가 그날을 쓴다",
	weekly: "일요일 자정이 지나면 Hermes가 끝난 ISO 주를 쓴다",
	monthly: "말일 자정이 지나면 Hermes가 초안을 쓰고, Desk Reset·Drawer 리뷰 뒤에 채운다",
	yearly: "12월 31일 자정이 지나면 Hermes가 초안을 쓴다",
};

const WEEKDAY_SHORT = ["월", "화", "수", "목", "금", "토", "일"];

/** What the 「이번 주 흐름」 card needs, read once per reload (never written). */
interface WeekFlowData {
	weeklyPath: string;
	weeklyText: string | null;
	days: { date: string; text: string | null }[];
}

function isTab(s: unknown): s is MyLifeTab {
	return typeof s === "string" && (MY_LIFE_TABS as readonly string[]).includes(s);
}

// ───────────────────────── 사용자 한마디 editor ─────────────────────────

/**
 * The one writable spot. Lives across re-renders of the same file so unsaved text is never lost;
 * saves on a debounce and on blur, into exactly `## 사용자 한마디`.
 */
class UserNoteEditor {
	readonly path: string;
	private readonly view: MyLifeView;
	/** Section content as last synced with the file (null = section missing). */
	base: string | null;
	dirty = false;
	conflict = false;
	private textarea: HTMLTextAreaElement | null = null;
	private statusEl: HTMLElement | null = null;
	private barEl: HTMLElement | null = null;
	private saveTimer: number | null = null;
	private saving: Promise<void> = Promise.resolve();
	private pending: string | null = null;

	constructor(view: MyLifeView, path: string, text: string) {
		this.view = view;
		this.path = path;
		this.base = userNoteOf(text);
	}

	/** Build (or rebuild) the editor inside `card`. Keeps unsaved text across rebuilds. */
	mount(card: HTMLElement): void {
		const tools = card.querySelector<HTMLElement>(".mlf-card-tools");
		this.statusEl = tools ? tools.createSpan({ cls: "mlf-save-status" }) : null;
		const body = card.createDiv({ cls: "mlf-card-body mlf-note-body" });
		this.barEl = body.createDiv({ cls: "mlf-conflict" });
		this.barEl.hide();
		const ta = body.createEl("textarea", {
			cls: "mlf-note",
			attr: { spellcheck: "false", placeholder: "이번 단위에 남길 한마디. 나만 쓰는 칸이다.", "aria-label": `${USER_NOTE_SECTION} 편집`, rows: "3" },
		});
		ta.value = this.pending ?? this.base ?? "";
		this.textarea = ta;
		ta.addEventListener("input", () => {
			this.pending = ta.value;
			this.dirty = normalizeNote(ta.value) !== (this.base ?? "");
			this.autosize();
			this.setStatus(this.dirty ? "입력 중" : "");
			this.scheduleSave();
		});
		ta.addEventListener("blur", () => void this.flush());
		ta.addEventListener("keydown", (e) => {
			if (e.key === "Escape") {
				e.preventDefault();
				void this.flush();
				ta.blur();
			}
		});
		this.autosize();
		if (this.conflict) this.showConflict();
	}

	private autosize(): void {
		const ta = this.textarea;
		if (!ta) return;
		ta.style.height = "auto";
		ta.style.height = `${Math.max(ta.scrollHeight + 2, 72)}px`;
	}

	/** Fresh file text (modify event / reload). */
	sync(text: string): void {
		const fresh = userNoteOf(text);
		if (fresh === this.base) return;
		if (this.dirty) {
			this.showConflict();
			return;
		}
		this.base = fresh;
		this.pending = null;
		if (this.textarea) {
			this.textarea.value = fresh ?? "";
			this.autosize();
		}
	}

	private scheduleSave(): void {
		if (this.saveTimer !== null) window.clearTimeout(this.saveTimer);
		this.saveTimer = window.setTimeout(() => {
			this.saveTimer = null;
			void this.flush();
		}, this.view.plugin.settings.autosaveDelayMs);
	}

	flush(): Promise<void> {
		if (this.saveTimer !== null) {
			window.clearTimeout(this.saveTimer);
			this.saveTimer = null;
		}
		this.saving = this.saving.then(() => this.doSave()).catch((err) => {
			console.error("[MyLogs] My Life note save failed", err);
			this.setStatus("저장 실패", true);
			new Notice(`MyLogs: '${USER_NOTE_SECTION}' 저장에 실패했어요.`);
		});
		return this.saving;
	}

	private async doSave(force = false): Promise<void> {
		if (!this.dirty || this.pending === null) return;
		if (this.conflict && !force) return;
		const f = this.view.app.vault.getAbstractFileByPath(this.path);
		if (!(f instanceof TFile)) return;
		const value = this.pending;
		this.setStatus("저장 중");
		let conflict = false;
		await this.view.app.vault.process(f, (data) => {
			if (!force && userNoteOf(data) !== this.base) {
				conflict = true;
				return data;
			}
			const out = setUserNote(data, value, todayIsoLocal());
			this.base = userNoteOf(out);
			this.dirty = normalizeNote(value) !== (this.base ?? "");
			if (!this.dirty) this.pending = null;
			return out;
		});
		if (conflict) {
			this.showConflict();
			return;
		}
		this.hideConflict();
		this.setStatus("저장됨");
		window.setTimeout(() => {
			if (this.statusEl?.getText() === "저장됨") this.setStatus("");
		}, 1600);
	}

	private setStatus(text: string, error = false): void {
		if (!this.statusEl) return;
		this.statusEl.setText(text);
		this.statusEl.toggleClass("is-error", error);
	}

	private showConflict(): void {
		this.conflict = true;
		const bar = this.barEl;
		if (!bar) return;
		bar.empty();
		bar.show();
		const icon = bar.createSpan({ cls: "mlf-conflict-icon" });
		setIcon(icon, "refresh-cw");
		bar.createSpan({ text: "파일에 새 내용이 있어요" });
		bar.createSpan({ cls: "mlf-conflict-sep", text: "·" });
		const reload = bar.createEl("button", { cls: "mlf-link-btn", text: "다시 불러오기", attr: { type: "button" } });
		reload.addEventListener("click", () => void this.reloadFromFile());
		const keep = bar.createEl("button", { cls: "mlf-link-btn is-quiet", text: "내 내용으로 저장", attr: { type: "button" } });
		keep.addEventListener("click", () => void this.keepMine());
		this.setStatus("저장 안 됨", true);
	}

	private hideConflict(): void {
		this.conflict = false;
		this.barEl?.hide();
		this.barEl?.empty();
	}

	private async reloadFromFile(): Promise<void> {
		const f = this.view.app.vault.getAbstractFileByPath(this.path);
		const text = f instanceof TFile ? await this.view.app.vault.read(f) : null;
		this.hideConflict();
		this.dirty = false;
		this.pending = null;
		this.setStatus("");
		this.base = text === null ? null : userNoteOf(text);
		if (this.textarea) {
			this.textarea.value = this.base ?? "";
			this.autosize();
		}
	}

	private async keepMine(): Promise<void> {
		this.hideConflict();
		this.dirty = true;
		this.saving = this.saving.then(() => this.doSave(true));
		await this.saving;
	}

	destroy(): void {
		if (this.saveTimer !== null) window.clearTimeout(this.saveTimer);
	}
}

// ───────────────────────── view ─────────────────────────

export class MyLifeView extends ItemView {
	readonly plugin: MyLogsPlugin;
	date: string = todayIsoLocal();
	tab: MyLifeTab = "daily";

	private rootEl!: HTMLElement;
	private headerEl!: HTMLElement;
	private tabsEl!: HTMLElement;
	private bodyEl!: HTMLElement;
	private renderChild: Component | null = null;
	private note: UserNoteEditor | null = null;
	private loadSeq = 0;
	private reloadTimer: number | null = null;
	/** Compact/expand state for 「이번 주 흐름」; lives only as long as this view. */
	private weekCompact: WeekCompactState | null = null;
	private weekFlowMode: WeekCompactMode | null = null;
	private weekFlowRo: ResizeObserver | null = null;
	private weekFlowData: WeekFlowData | null = null;

	constructor(leaf: WorkspaceLeaf, plugin: MyLogsPlugin) {
		super(leaf);
		this.plugin = plugin;
	}

	getViewType(): string {
		return VIEW_TYPE_MY_LIFE;
	}

	/** 「플러그인 렌더 페이지 경로 복사」: 지금 그리는 파일 (src/rendered-path.ts). */
	renderedPaths(): string[] {
		return [this.pathOf(this.tab)];
	}

	getDisplayText(): string {
		return `My Life · ${this.date}`;
	}

	getIcon(): string {
		return "book-open";
	}

	getState(): Record<string, unknown> {
		return { ...super.getState(), date: this.date, tab: this.tab };
	}

	async setState(state: unknown, result: ViewStateResult): Promise<void> {
		const s = (state as { date?: string; tab?: string } | null) ?? {};
		let changed = false;
		if (s.date && fromIsoDate(s.date) && s.date !== this.date) {
			this.date = s.date;
			changed = true;
		}
		if (isTab(s.tab) && s.tab !== this.tab) {
			this.tab = s.tab;
			changed = true;
		}
		if (changed && this.rootEl) await this.reload();
		await super.setState(state, result);
	}

	// ── paths ──

	folder(): string {
		return this.plugin.settings.myLifePath || "08 My Life";
	}

	pathOf(unit: MyLifeUnit, date = this.date): string {
		return normalizePath(unitPath(this.folder(), unit, date));
	}

	private fileAt(path: string): TFile | null {
		const f = this.app.vault.getAbstractFileByPath(path);
		return f instanceof TFile ? f : null;
	}

	private async readAt(path: string): Promise<string | null> {
		const f = this.fileAt(path);
		return f ? this.app.vault.read(f) : null;
	}

	private showsWeekFlow(): boolean {
		return this.tab === "daily" && this.plugin.settings.myLifeShowWeekFlow !== false;
	}

	/** Does a vault event at `path` concern what is on screen? On 오늘, also the week's 7 Dailies and its Weekly. */
	private watches(path: string): boolean {
		if (path === this.pathOf(this.tab)) return true;
		if (!this.showsWeekFlow()) return false;
		if (path === this.pathOf("weekly")) return true;
		return weekDates(this.date).some((d) => path === this.pathOf("daily", d));
	}

	private async readWeekFlow(): Promise<WeekFlowData> {
		const weeklyPath = this.pathOf("weekly");
		const dates = weekDates(this.date);
		const [weeklyText, ...texts] = await Promise.all([this.readAt(weeklyPath), ...dates.map((d) => this.readAt(this.pathOf("daily", d)))]);
		return { weeklyPath, weeklyText, days: dates.map((date, i) => ({ date, text: texts[i] })) };
	}

	// ── lifecycle ──

	async onOpen(): Promise<void> {
		this.contentEl.empty();
		this.contentEl.addClass("mylogs-my-life-container");
		this.rootEl = this.contentEl.createDiv({ cls: "mylogs-my-life" });
		mountAppNav(this);
		if (Platform.isMobile) this.register(trackKeyboard(this.contentEl));
		this.headerEl = this.rootEl.createDiv({ cls: "mlf-top" });
		this.tabsEl = this.rootEl.createDiv({ cls: "mlf-tabs", attr: { role: "tablist" } });
		this.bodyEl = this.rootEl.createDiv({ cls: "mlf-body" });
		const onFile = (f: TAbstractFile, old?: string) => {
			if (this.watches(f.path) || (old && this.watches(old))) this.scheduleReload();
		};
		this.registerEvent(this.app.vault.on("modify", (f) => onFile(f)));
		this.registerEvent(this.app.vault.on("create", (f) => onFile(f)));
		this.registerEvent(this.app.vault.on("delete", (f) => onFile(f)));
		this.registerEvent(this.app.vault.on("rename", (f, old) => onFile(f, old)));
		await this.reload();
	}

	async onClose(): Promise<void> {
		this.weekFlowRo?.disconnect();
		this.weekFlowRo = null;
		if (this.reloadTimer !== null) window.clearTimeout(this.reloadTimer);
		await this.note?.flush();
		this.note?.destroy();
		this.note = null;
		if (this.renderChild) this.removeChild(this.renderChild);
	}

	private scheduleReload(): void {
		if (this.reloadTimer !== null) window.clearTimeout(this.reloadTimer);
		this.reloadTimer = window.setTimeout(() => {
			this.reloadTimer = null;
			void this.reload();
		}, 250);
	}

	/** Re-render everything (settings changed). */
	async refresh(): Promise<void> {
		await this.reload();
	}

	async goTo(date: string): Promise<void> {
		if (!fromIsoDate(date) || date === this.date) return;
		await this.note?.flush();
		this.date = date;
		await this.reload();
		(this.leaf as unknown as { updateHeader?: () => void }).updateHeader?.();
		this.app.workspace.requestSaveLayout();
	}

	async showTab(tab: MyLifeTab): Promise<void> {
		if (tab === this.tab) return;
		await this.note?.flush();
		this.tab = tab;
		await this.reload();
		this.app.workspace.requestSaveLayout();
	}

	/** The 오늘 tab for `date` (from the Diary view or another view). */
	async openDaily(date: string): Promise<void> {
		if (!fromIsoDate(date)) return;
		if (date === this.date && this.tab === "daily") return;
		await this.note?.flush();
		this.tab = "daily";
		this.date = date;
		await this.reload();
		(this.leaf as unknown as { updateHeader?: () => void }).updateHeader?.();
		this.app.workspace.requestSaveLayout();
	}

	private async reload(): Promise<void> {
		const seq = ++this.loadSeq;
		this.renderHeader();
		this.renderTabs();
		const path = this.pathOf(this.tab);
		const [text, flow] = await Promise.all([this.readAt(path), this.showsWeekFlow() ? this.readWeekFlow() : Promise.resolve(null)]);
		if (seq !== this.loadSeq) return;
		this.resetBody();
		if (flow) this.renderWeekFlow(flow);
		if (text === null) this.renderMissing(this.tab, path);
		else this.renderUnit(this.tab, path, text);
	}

	private resetBody(): void {
		this.bodyEl.empty();
		if (this.renderChild) this.removeChild(this.renderChild);
		this.renderChild = this.addChild(new Component());
	}

	// ── header ──

	private renderHeader(): void {
		const h = this.headerEl;
		h.empty();
		const today = todayIsoLocal();
		const d = moment(this.date, "YYYY-MM-DD");
		const titles = h.createDiv({ cls: "mlf-titles" });
		titles.createDiv({ cls: "mlf-eyebrow", text: "My Life" });
		const h1 = titles.createEl("h1", { cls: "mlf-title" });
		h1.createSpan({ cls: "mlf-title-main", text: d.format("LL") });
		const wd = d.isoWeekday();
		h1.createSpan({ cls: `mlf-weekday wd-${wd}`, text: d.format("dddd") });
		const rel = this.date === today ? "오늘" : this.date === addDays(today, -1) ? "어제" : this.date === addDays(today, 1) ? "내일" : "";
		if (rel) h1.createSpan({ cls: `mlf-rel${rel === "오늘" ? " is-today" : ""}`, text: rel });

		const nav = h.createDiv({ cls: "mlf-nav" });
		const prev = nav.createEl("button", { cls: "mlf-btn mlf-btn-icon", text: "◀", attr: { type: "button", "aria-label": "이전 날" } });
		prev.addEventListener("click", () => void this.goTo(addDays(this.date, -1)));
		const todayBtn = nav.createEl("button", { cls: "mlf-btn", text: "오늘", attr: { type: "button" } });
		todayBtn.toggleClass("is-active", this.date === today);
		todayBtn.addEventListener("click", () => void this.goTo(todayIsoLocal()));
		const next = nav.createEl("button", { cls: "mlf-btn mlf-btn-icon", text: "▶", attr: { type: "button", "aria-label": "다음 날" } });
		next.addEventListener("click", () => void this.goTo(addDays(this.date, 1)));
		const picker = nav.createEl("input", { cls: "mlf-date-input", attr: { type: "date", "aria-label": "날짜 고르기" } });
		picker.value = this.date;
		picker.addEventListener("change", () => {
			if (fromIsoDate(picker.value)) void this.goTo(picker.value);
		});
		const pad = nav.createEl("button", { cls: "mlf-btn mlf-pad-btn", attr: { type: "button", "aria-label": "같은 날짜의 Daily Pad 열기" } });
		const padIcon = pad.createSpan({ cls: "mlf-btn-ico" });
		setIcon(padIcon, "notebook-pen");
		pad.createSpan({ text: "Daily Pad 열기" });
		pad.addEventListener("click", () => void this.plugin.openDailyPadAt(this.date));
		const diary = nav.createEl("button", { cls: "mlf-btn mlf-diary-btn", attr: { type: "button", "aria-label": "Diary 화면 열기 (내가 쓰는 글)" } });
		const diaryIcon = diary.createSpan({ cls: "mlf-btn-ico" });
		setIcon(diaryIcon, "feather");
		diary.createSpan({ text: "Diary 열기" });
		diary.addEventListener("click", () => void this.plugin.activateDiary());
		const open = nav.createEl("button", { cls: "mlf-btn mlf-btn-icon mlf-open-file", attr: { type: "button", "aria-label": "마크다운 파일 열기" } });
		setIcon(open, "file-text");
		open.addEventListener("click", (e) => {
			const f = this.fileAt(this.pathOf(this.tab));
			if (f) void this.app.workspace.getLeaf(Keymap.isModEvent(e)).openFile(f);
			else new Notice("아직 이 단위의 My Life 파일이 없어요.");
		});
	}

	private renderTabs(): void {
		const el = this.tabsEl;
		el.empty();
		for (const tab of MY_LIFE_TABS) {
			const b = el.createEl("button", {
				cls: `mlf-tab${tab === this.tab ? " is-active" : ""}`,
				attr: { type: "button", role: "tab", "aria-selected": tab === this.tab ? "true" : "false" },
			});
			b.createSpan({ cls: "mlf-tab-label", text: UNIT_LABEL[tab] });
			b.createSpan({ cls: "mlf-tab-sub", text: unitTitle(tab, this.date) });
			b.addEventListener("click", () => void this.showTab(tab));
		}
	}

	// ── 이번 주 흐름 (오늘 tab, read-only, compact by default) ──

	private renderWeekFlow(data: WeekFlowData): void {
		this.weekFlowData = data;
		this.weekFlowMode = weekFlowModeOf(weekFlowContentWidth(this.rootEl));
		this.ensureWeekFlowObserver();
		this.paintWeekFlow(data);
	}

	private ensureWeekFlowObserver(): void {
		if (this.weekFlowRo || !this.rootEl) return;
		this.weekFlowRo = new ResizeObserver(() => {
			const mode = weekFlowModeOf(weekFlowContentWidth(this.rootEl));
			if (mode === this.weekFlowMode) return;
			this.weekFlowMode = mode;
			if (this.weekFlowData && this.showsWeekFlow()) this.paintWeekFlow(this.weekFlowData);
		});
		this.weekFlowRo.observe(this.rootEl);
	}

	private patchWeekCompact(action: WeekCompactAction): void {
		if (!this.weekCompact || !this.weekFlowData) return;
		this.weekCompact = reduceWeekCompact(this.weekCompact, action);
		this.paintWeekFlow(this.weekFlowData);
	}

	private paintWeekFlow(data: WeekFlowData): void {
		const today = todayIsoLocal();
		const mode = weekFlowModeOf(weekFlowContentWidth(this.rootEl));
		this.weekFlowMode = mode;
		this.weekCompact = adoptWeekCompact(
			this.weekCompact,
			mode,
			data.days.map((d) => d.date),
			today,
		);
		const compact = this.weekCompact;
		const collapsed = this.plugin.settings.myLifeWeekFlowCollapsed === true;

		const card = this.bodyEl.createDiv({ cls: `mlf-card mlf-week-flow${collapsed ? " is-collapsed" : ""}` });
		const head = card.createDiv({ cls: "mlf-card-head" });
		const toggle = head.createEl("button", {
			cls: "mlf-card-toggle",
			attr: { type: "button", "aria-label": `${WEEK_FLOW_SECTION} 접기/펼치기`, "aria-expanded": collapsed ? "false" : "true" },
		});
		setIcon(toggle.createSpan({ cls: "mlf-chevron" }), "chevron-down");
		toggle.createEl("h3", { cls: "mlf-card-title", text: WEEK_FLOW_SECTION });
		head.createDiv({ cls: "mlf-card-tools" }).createSpan({ cls: "mlf-card-hint", text: unitTitle("weekly", this.date) });
		toggle.addEventListener("click", () => {
			const now = !card.hasClass("is-collapsed");
			card.toggleClass("is-collapsed", now);
			toggle.setAttr("aria-expanded", now ? "false" : "true");
			this.plugin.settings.myLifeWeekFlowCollapsed = now;
			// Quiet save: a fold must not redraw every view.
			void this.plugin.saveSettingsQuiet();
		});

		const body = card.createDiv({ cls: "mlf-card-body mlf-wf-body" });
		const mdWait: Promise<void>[] = [];

		// 1) 오늘까지 흐름 — clamped to 4 lines; one 「전체 보기」 opens both rows.
		const flow = body.createDiv({ cls: `mlf-wf-flow${compact.summaryOpen ? " is-open" : ""}` });
		const fh = flow.createDiv({ cls: "mlf-wf-flow-head" });
		fh.createEl("h4", { cls: "mlf-wf-flow-title", text: "오늘까지 흐름" });
		const summary = data.weeklyText === null ? null : flowSummary(data.weeklyText);
		const at = summary !== null && data.weeklyText !== null ? flowUpdatedOf(data.weeklyText) : null;
		if (at) fh.createSpan({ cls: "mlf-wf-at", text: at, attr: { title: "Weekly flow_updated_at (KST)" } });
		const moreBtn = fh.createEl("button", {
			cls: "mlf-wf-more-btn",
			attr: {
				type: "button",
				"aria-expanded": compact.summaryOpen ? "true" : "false",
				hidden: "true",
			},
			text: compact.summaryOpen ? "접기" : "전체 보기",
		});
		moreBtn.addEventListener("click", () => this.patchWeekCompact({ type: "toggle-summary" }));
		if (summary === null) {
			flow.createDiv({ cls: "mlf-card-none mlf-wf-empty", text: "아직 이번 주 흐름 요약이 없어요. 매일 저녁 Tear-off가 써 줘요." });
		} else if (summary.kind === "legacy") {
			const md = flow.createDiv({ cls: "mlf-md mlf-wf-flow-md markdown-rendered" });
			mdWait.push(this.renderMarkdown(md, summary.text, data.weeklyPath));
		} else {
			const rows = flow.createDiv({ cls: "mlf-wf-sum" });
			for (const [scope, label, text] of [
				["personal", "개인", summary.personal],
				["company", "회사", summary.company],
			] as const) {
				const row = rows.createDiv({ cls: `mlf-wf-sum-row is-${scope}` });
				row.createSpan({ cls: "mlf-wf-sum-label", text: label });
				if (text === null) {
					row.createDiv({ cls: "mlf-wf-sum-text is-none" }).createSpan({ cls: "mlf-wf-none", text: "—", attr: { "aria-label": "없음" } });
				} else {
					const md = row.createDiv({ cls: "mlf-wf-sum-text mlf-md markdown-rendered" });
					mdWait.push(this.renderMarkdown(md, text, data.weeklyPath));
				}
			}
		}
		if (summary !== null) {
			if (compact.summaryOpen) moreBtn.removeAttribute("hidden");
			else {
				void Promise.all(mdWait.slice()).then(() => {
					const texts = flow.querySelectorAll<HTMLElement>(".mlf-wf-sum-text:not(.is-none), .mlf-wf-flow-md");
					const overflows = Array.from(texts).some((el) => el.scrollHeight > el.clientHeight + 1);
					if (overflows) moreBtn.removeAttribute("hidden");
				});
			}
		}

		// 2) 요일별: compact cells; click a header or cell to expand (one day at a time).
		const dayFlow = data.weeklyText === null ? new Map<string, DayFlow>() : parseDayFlow(data.weeklyText);
		const grid = body.createDiv({ cls: "mlf-wf-grid" });
		grid.createDiv({ cls: "mlf-wf-rowlabel mlf-wf-r-personal", text: "개인" });
		grid.createDiv({ cls: "mlf-wf-rowlabel mlf-wf-r-company", text: "회사" });

		data.days.forEach(({ date, text }, i) => {
			const future = date > today;
			const expanded = compact.expandedDay === date;
			const cls = ["mlf-wf-col", `wd-${i + 1}`, `col-${i + 1}`];
			if (date === today) cls.push("is-today");
			if (date === this.date) cls.push("is-selected");
			if (future) cls.push("is-future");
			if (expanded) cls.push("is-expanded");
			const col = grid.createDiv({ cls: cls.join(" ") });
			const [, mm, dd] = date.split("-");
			const label = `${mm}/${dd} (${WEEKDAY_SHORT[i]})`;

			const hd = col.createDiv({ cls: "mlf-wf-head" });
			const btn = hd.createEl("button", {
				cls: "mlf-wf-date",
				attr: {
					type: "button",
					"aria-expanded": expanded ? "true" : "false",
					"aria-label": future
						? `${label} · 아직 오지 않은 날`
						: expanded
							? `${label} 접기`
							: `${label} 펼치기`,
					...(date === this.date ? { "aria-current": "date" } : {}),
				},
			});
			btn.createSpan({ cls: "mlf-wf-wd", text: WEEKDAY_SHORT[i] });
			btn.createSpan({ cls: "mlf-wf-md", text: `${mm}/${dd}` });
			if (date === today) btn.createSpan({ cls: "mlf-wf-today", text: "오늘" });
			if (!future) setIcon(btn.createSpan({ cls: "mlf-wf-exp", attr: { "aria-hidden": "true" } }), "chevron-down");

			const personal = col.createDiv({ cls: "mlf-wf-cell mlf-wf-personal" });
			const company = col.createDiv({ cls: "mlf-wf-cell mlf-wf-company" });
			personal.createSpan({ cls: "mlf-wf-scope", text: "개인" });
			company.createSpan({ cls: "mlf-wf-scope", text: "회사" });

			if (future) {
				// Future: dimmed and empty, even if a file exists; the date does not expand or navigate.
				btn.disabled = true;
				return;
			}

			const items = text === null ? null : dailyItemsByScope(text);
			const cell = weekFlowCell(dayFlow.get(date), items);
			const full = weekFlowCell(dayFlow.get(date), items, Number.POSITIVE_INFINITY);
			const haru = text === null ? null : dayText(text);
			this.renderWeekFlowScope(personal, cell.personal, data.weeklyPath);
			this.renderWeekFlowScope(company, cell.company, data.weeklyPath);

			tip(btn, expanded ? "접기" : "펼쳐서 전체 보기");
			const onToggle = (e: MouseEvent) => {
				const t = e.target as HTMLElement;
				if (t.closest("a")) return;
				if (t.closest("button") && !t.closest("button.mlf-wf-date")) return;
				if (t.closest(".mlf-wf-detail")) return;
				e.preventDefault();
				this.patchWeekCompact({ type: "toggle-day", date });
			};
			btn.addEventListener("click", onToggle);
			personal.addEventListener("click", onToggle);
			company.addEventListener("click", onToggle);

			if (expanded && mode === "narrow") {
				this.renderWeekFlowDetail(col, { date, label, cell: full, haru, weeklyPath: data.weeklyPath });
			}
		});

		if (compact.expandedDay && mode === "wide") {
			const i = data.days.findIndex((d) => d.date === compact.expandedDay);
			if (i >= 0) {
				const { date, text } = data.days[i];
				const items = text === null ? null : dailyItemsByScope(text);
				const full = weekFlowCell(dayFlow.get(date), items, Number.POSITIVE_INFINITY);
				const [, mm, dd] = date.split("-");
				this.renderWeekFlowDetail(body, {
					date,
					label: `${mm}/${dd} (${WEEKDAY_SHORT[i]})`,
					cell: full,
					haru: text === null ? null : dayText(text),
					weeklyPath: data.weeklyPath,
				});
			}
		}

		const old = this.bodyEl.querySelector(":scope > .mlf-week-flow");
		this.bodyEl.prepend(card);
		if (old && old !== card) old.remove();
	}

	private renderWeekFlowDetail(
		parent: HTMLElement,
		opts: {
			date: string;
			label: string;
			cell: { personal: WeekFlowScopeCell; company: WeekFlowScopeCell };
			haru: string | null;
			weeklyPath: string;
		},
	): void {
		const panel = parent.createDiv({ cls: "mlf-wf-detail", attr: { id: `mlf-wf-detail-${opts.date}` } });
		const ph = panel.createDiv({ cls: "mlf-wf-detail-head" });
		ph.createSpan({ cls: "mlf-wf-detail-title", text: `${opts.label} 펼친 날` });
		const open = ph.createEl("button", {
			cls: "mlf-wf-open-daily clickable-icon",
			attr: { type: "button", "aria-label": `${opts.label} 오늘 탭 열기`, title: "오늘 탭 열기" },
		});
		setIcon(open, "arrow-up-right");
		open.addEventListener("click", (e) => {
			e.stopPropagation();
			void this.openDaily(opts.date);
		});
		const x = ph.createEl("button", { cls: "mlf-wf-detail-close clickable-icon", attr: { type: "button", "aria-label": "닫기" } });
		setIcon(x, "x");
		x.addEventListener("click", (e) => {
			e.stopPropagation();
			this.patchWeekCompact({ type: "close-day" });
		});

		for (const [scope, label, c] of [
			["personal", "개인", opts.cell.personal],
			["company", "회사", opts.cell.company],
		] as const) {
			const row = panel.createDiv({ cls: `mlf-wf-detail-row is-${scope}` });
			row.createSpan({ cls: "mlf-wf-scope-label", text: label });
			this.renderWeekFlowScope(row, c, opts.weeklyPath);
		}

		if (opts.haru !== null) {
			const fold = panel.createEl("details", { cls: "mlf-wf-haru-fold" });
			fold.createEl("summary", { text: "하루" });
			const md = fold.createDiv({ cls: "mlf-md markdown-rendered" });
			void this.renderMarkdown(md, opts.haru, this.pathOf("daily", opts.date));
		}
	}

	private renderWeekFlowScope(el: HTMLElement, c: WeekFlowScopeCell, weeklyPath: string): void {
		el.addClass(`is-${c.kind}`);
		const box = el.createDiv({ cls: "mlf-wf-content" });
		if (c.kind === "flow") {
			box.addClass("mlf-md", "markdown-rendered");
			void this.renderMarkdown(box, c.text, weeklyPath);
		} else if (c.kind === "items") {
			const ul = box.createEl("ul", { cls: "mlf-wf-items" });
			for (const it of c.items) ul.createEl("li", { text: it });
			if (c.more > 0) box.createDiv({ cls: "mlf-wf-more", text: `외 ${c.more}건` });
		} else {
			box.createSpan({ cls: "mlf-wf-none", text: "—", attr: { "aria-label": "없음" } });
		}
	}
	// ── missing ──

	private renderMissing(unit: MyLifeUnit, path: string): void {
		this.dropNote();
		const card = this.bodyEl.createDiv({ cls: "mlf-empty" });
		tip(card.createDiv({ cls: "mlf-empty-title", text: "아직 정리되지 않았어요" }), `${UNIT_HINT[unit]}. 이 화면은 파일을 만들지 않아요.`);
	}

	// ── unit (오늘 / 이번 주 / 이번 달 / 올해) ──

	private renderUnit(unit: MyLifeUnit, path: string, text: string): void {
		const file = parseMyLifeFile(text, unit);
		this.renderMeta(file, unit);
		const collapsed = new Set(this.plugin.settings.myLifeCollapsed[unit] ?? []);
		const cards = this.bodyEl.createDiv({ cls: "mlf-cards" });
		const writable = hasUserNote(unit);
		for (const s of file.sections) {
			if (writable && s.name === USER_NOTE_SECTION) {
				this.renderNoteCard(cards, path, text, collapsed.has(s.name), unit);
				continue;
			}
			const card = cards.createDiv({ cls: `mlf-card${collapsed.has(s.name) ? " is-collapsed" : ""}${s.empty ? " is-empty" : ""}` });
			this.renderCardHead(card, s.name, unit, s.empty ? "비어 있음" : "");
			const body = card.createDiv({ cls: "mlf-card-body" });
			if (s.empty) body.createDiv({ cls: "mlf-card-none", text: "아직 없음" });
			else {
				const md = body.createDiv({ cls: "mlf-md markdown-rendered" });
				void this.renderMarkdown(md, s.content, path);
			}
		}
		if (!writable) this.dropNote();
	}

	private renderMeta(file: MyLifeFile, unit: MyLifeUnit): void {
		const meta = this.bodyEl.createDiv({ cls: "mlf-meta" });
		const line = meta.createDiv({ cls: "mlf-meta-title" });
		line.createEl("h2", { cls: "mlf-file-title", text: file.title || unitTitle(unit, this.date) });
		if (file.sample) line.createSpan({ cls: "mlf-badge mlf-badge-sample", text: "샘플", attr: { title: "가상 데이터 (sample: true / #sample)" } });
		else if (file.status) line.createSpan({ cls: `mlf-badge mlf-badge-status is-${file.status === "초안" ? "draft" : "done"}`, text: file.status });
		const stats = file.stats.filter((s) => s.key !== "status"); // status is the badge above
		if (stats.length) {
			const row = meta.createDiv({ cls: "mlf-stats" });
			for (const s of stats) {
				const st = row.createDiv({ cls: "mlf-stat" });
				st.createSpan({ cls: "mlf-stat-value", text: s.value });
				st.createSpan({ cls: "mlf-stat-label", text: s.label });
			}
		}
		const by = String(file.frontmatter.written_by ?? "").trim();
		const at = String(file.frontmatter.written_at ?? "").trim();
		if (by || at) meta.createDiv({ cls: "mlf-written", text: [by, at].filter(Boolean).join(" · ") });
	}

	private renderCardHead(card: HTMLElement, name: string, unit: MyLifeUnit, hint: string): HTMLElement {
		const head = card.createDiv({ cls: "mlf-card-head" });
		const toggle = head.createEl("button", { cls: "mlf-card-toggle", attr: { type: "button", "aria-label": `${name} 접기/펼치기` } });
		const chev = toggle.createSpan({ cls: "mlf-chevron" });
		setIcon(chev, "chevron-down");
		const title = toggle.createEl("h3", { cls: "mlf-card-title", text: name });
		if (hint) tip(title, hint);
		head.createDiv({ cls: "mlf-card-tools" });
		toggle.addEventListener("click", () => {
			const now = !card.hasClass("is-collapsed");
			card.toggleClass("is-collapsed", now);
			void this.rememberCollapsed(unit, name, now);
		});
		return head;
	}

	private async rememberCollapsed(unit: MyLifeUnit, name: string, collapsed: boolean): Promise<void> {
		const s = this.plugin.settings;
		const list = new Set(s.myLifeCollapsed[unit] ?? []);
		if (collapsed) list.add(name);
		else list.delete(name);
		s.myLifeCollapsed = { ...s.myLifeCollapsed, [unit]: [...list] };
		// Plain save: a settings refresh would redraw every view for a fold.
		await this.plugin.saveData(s);
	}

	private renderNoteCard(parent: HTMLElement, path: string, text: string, collapsed: boolean, unit: MyLifeUnit): void {
		const card = parent.createDiv({ cls: `mlf-card mlf-card-note${collapsed ? " is-collapsed" : ""}` });
		this.renderCardHead(card, USER_NOTE_SECTION, unit, "내가 쓰는 칸");
		if (this.note && this.note.path !== path) this.dropNote();
		if (!this.note) this.note = new UserNoteEditor(this, path, text);
		this.note.mount(card);
		this.note.sync(text);
	}

	private dropNote(): void {
		if (!this.note) return;
		void this.note.flush();
		this.note.destroy();
		this.note = null;
	}

	private async renderMarkdown(el: HTMLElement, content: string, sourcePath: string): Promise<void> {
		if (!this.renderChild) return;
		await MarkdownRenderer.render(this.app, content, el, sourcePath, this.renderChild);
		el.addEventListener("click", (e) => {
			const a = (e.target as HTMLElement).closest("a");
			if (!a || !a.hasClass("internal-link")) return;
			e.preventDefault();
			const href = a.getAttr("data-href") ?? a.getAttr("href") ?? "";
			void this.app.workspace.openLinkText(href, sourcePath, Keymap.isModEvent(e));
		});
	}
}
