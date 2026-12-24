import { renderProjectSchedule, type ScheduleState } from "./schedule-ui.ts";
import { mountAppNav } from "../ui/nav.ts";
import { tip } from "../ui/tip.ts";
import { loadProjectTasks, newTaskId } from "./task-actions.ts";
import { renderTaskOutline, type OutlineState } from "./outline-ui.ts";
import type { ProjectTask } from "./tasks.ts";
import { scheduleSource, type ScheduleItem } from "./schedule-dnd.ts";
import { Component, debounce, ItemView, Keymap, Menu, normalizePath, Notice, Platform, setIcon, type TAbstractFile, TFile, TFolder, type ViewStateResult, type WorkspaceLeaf } from "obsidian";
import type MyLogsPlugin from "../main.ts";
import { toIsoDate } from "../parser.ts";
import { valueToString, parseFrontmatterText } from "../pinboard/model.ts";
import { renderMilestones, type MilestoneLinks, type MilestoneUIState } from "./milestone-ui.ts";
import { saveMilestone, saveMilestoneLink } from "./milestone-actions.ts";
import { renderWorkspace } from "./workspace-ui.ts";
import { projectOwner } from "./materials-owner.ts";
import { materialsInTree, renderMaterials } from "./materials-ui.ts";
import { expandedFolders, nextAction, projectGoalLinks, toggleExpandedFolder } from "./workspace.ts";
import { connectProject, readGoals } from "../pinboard/create-actions.ts";
import type { FlywheelElement } from "../flywheel/model.ts";
import { loadWheelCached } from "../flywheel/actions.ts";
import { openFlywheelElement } from "../flywheel/register.ts";
import type { Goal } from "../pinboard/model.ts";
import { pickTarget } from "../ui/mobile.ts";
import { cleanFolder } from "../settings.ts";
import { activeRoot, aliasesOf, archiveRoot, changeStatus, completeProject, createProject, deleteProject, editProject, registryPath, setFocusProject, takenIdsAndNames } from "./actions.ts";
import { askForm, confirmDelete } from "../ui/modals.ts";
import { goalIdProblems, parseGoalIds } from "./edit.ts";
import { askComplete, askNewProject } from "./modals.ts";
import { getFmValue, withRo } from "./ops.ts";
import { renderHome } from "./home-ui.ts";
import { COVER_CREDITS, coverStart, privateText } from "./cover-model.ts";
import { canDrawCover, drawCover } from "./cover.ts";
import { type ProjectsMobileHost, renderProjectsMobile } from "./mobile.ts";
import { runProjectTarget, statusChoiceLabel } from "./mobile-targets.ts";
import { activateShop } from "../shop/view.ts";
import { bookEntry } from "../book/register.ts";
import { askChoice, type InboxListState, type InboxUiHost, type RequestState, renderInboxList, renderRequestScreen } from "../work-inbox/ui.ts";
import { isEnded, type WorkRequest } from "../work-inbox/model.ts";
import { OPEN_LIMIT, type PlanItem, projectRequests, readPlan, tomorrowLine } from "../work-inbox/plan.ts";
import { renderProjectWork } from "../work-inbox/project-work-ui.ts";
import { startProblems, startWork } from "../work-inbox/start-work.ts";
import { S as WI } from "../work-inbox/strings.ts";
import type { InboxSide } from "../work-inbox/model.ts";
import {
	columnOf,
	daysSinceUpdate,
	groupByArea,
	hubLocation,
	isStale,
	isStopped,
	KINDS,
	nameProblem,
	parseProject,
	plainSummary,
	projectHome,
	type Project,
	PROJECT_STATES,
	PROJECT_STATUSES,
	type ProjectState,
	type Scope,
	SCOPES,
	type ScopeFilter,
	STALE_DAYS,
	stateOf,
	STOPPED,
	stoppedProjects,
	timelineBars,
	timelineYears,
} from "./model.ts";

export const VIEW_TYPE_PROJECT_FOLDERS = "mylogs-project-folders";

export type ProjectsMode = "home" | "list" | "timeline" | "inbox";
const FILTERS: ScopeFilter[] = ["전체", "개인", "회사"];
/** Projects whose image is being made (kept while a view closes and reopens). */
const drawing = new Set<string>();

function todayIso(): string {
	return toIsoDate(new Date());
}

function dotDate(iso: string): string {
	return iso.replace(/-/g, ".");
}

interface Loaded {
	projects: Project[];
	texts: Map<string, string>;
	tasks: Map<string, ProjectTask[]>;
	goals: Goal[];
	elements: FlywheelElement[];
	/** Pinboard areas (for list order and the new-project suggestions). */
	pinAreas: string[];
	/** 가장 중요한 프로젝트 하나 (등록부 frontmatter `focus`), or "". */
	focus: string;
}

export class ProjectFoldersView extends ItemView {
	readonly plugin: MyLogsPlugin;
	mode: ProjectsMode = "inbox";
	/** Mode to go back to from the timeline. */
	private boardMode: "home" | "list" = "home";
	/** 개인 / 회사 / 전체 = the shared mode (`../side.ts`), not a per-view choice. */
	get filter(): ScopeFilter {
		return this.plugin.settings.sideMode;
	}
	/** Timeline year; null = the latest year with a completed project (else this year). */
	year: number | null = null;

	private rootEl!: HTMLElement;
	private data: Loaded | null = null;
	private loadSeq = 0;
	private busy = false;
	private scheduleStates = new Map<string, ScheduleState>();
	private milestoneStates = new Map<string, MilestoneUIState>();
	/** The 할 일 opened under a 마일스톤 row: one outline state each (`project id|ms`). */
	private milestoneOutlines = new Map<string, OutlineState>();
	private selectedId: string | null = null;
	/** 「중단 n」 opened (완료 column / list end): 중단 projects are folded by default. */
	private showStopped = false;
	private workspaceComponent: Component | null = null;
	/** 회사 업무함 건 화면 (id), or null. */
	private requestId: string | null = null;
	/** The 업무함 note on screen (for 「렌더 페이지 경로 복사」). */
	private shownRequestPath: string | null = null;
	private inboxState: InboxListState = { query: "", series: "", endedOpen: new Set() };
	private requestStates = new Map<string, RequestState>();
	private inboxComponent: Component | null = null;

	private scheduleRefresh = debounce(() => void this.refresh(), 300, true);

	constructor(leaf: WorkspaceLeaf, plugin: MyLogsPlugin) {
		super(leaf);
		this.plugin = plugin;
	}

	getViewType(): string {
		return VIEW_TYPE_PROJECT_FOLDERS;
	}

	/** 「플러그인 렌더 페이지 경로 복사」: 지금 그리는 파일 (src/rendered-path.ts). */
	renderedPaths(): string[] {
		if (this.requestId) return [this.shownRequestPath ?? ""];
		const p = this.selectedId ? this.data?.projects.find((x) => x.id === this.selectedId) : undefined;
		return [p?.path ?? activeRoot(this.plugin)];
	}

	getDisplayText(): string {
		if (this.requestId) return `Project Folders · ${WI.tab}`;
		return this.mode === "timeline" ? "Project Folders · 완료 타임라인" : this.mode === "inbox" ? `Project Folders · ${WI.titleFor(this.inboxSides())}` : "Project Folders";
	}

	getIcon(): string {
		return "folder-kanban";
	}

	getState(): Record<string, unknown> {
		return { ...super.getState(), mode: this.mode, year: this.year, projectId: this.selectedId, requestId: this.requestId };
	}

	async setState(state: unknown, result: ViewStateResult): Promise<void> {
		if (!this.canNavigate()) return;
		const s = (state ?? {}) as { mode?: unknown; filter?: unknown; year?: unknown; projectId?: unknown; requestId?: unknown };
		if (typeof s.requestId === "string") this.requestId = s.requestId;
		else if (s.requestId === null) this.requestId = null;
		if (typeof s.projectId === "string") this.selectedId = s.projectId;
		else if (s.projectId === null) this.selectedId = null;
		// Tabs saved before 0.81.0 say 「kanban」.
		if (s.mode === "kanban") this.mode = "home";
		else if (s.mode === "home" || s.mode === "list" || s.mode === "timeline" || s.mode === "inbox") this.mode = s.mode;
		if (this.mode === "home" || this.mode === "list") this.boardMode = this.mode;
		if (typeof s.year === "number") this.year = s.year;
		await super.setState(state, result);
		this.render();
	}

	/** Switch screens (used by the commands). */
	async show(mode: ProjectsMode): Promise<void> {
		this.setMode(mode);
	}

	private setMode(mode: ProjectsMode): void {
		if (!this.canNavigate()) return;
		this.selectedId = null;
		this.requestId = null;
		this.mode = mode;
		if (mode === "home" || mode === "list") this.boardMode = mode;
		this.render();
		(this.leaf as unknown as { updateHeader?: () => void }).updateHeader?.();
		this.app.workspace.requestSaveLayout();
	}

	// ── paths ──

	private watched(path: string): boolean {
		const roots = [activeRoot(this.plugin), archiveRoot(this.plugin), cleanFolder(this.plugin.settings.deskCalendarFolder), cleanFolder(this.plugin.settings.wallCalendarFolder), cleanFolder(this.plugin.settings.pinboardFolder), cleanFolder(this.plugin.settings.flywheelPath), ...this.plugin.workInbox.roots().map((x) => x.root)];
		// 건 화면의 할 일은 Daily Pad 줄도 보여 준다.
		if (this.requestId) roots.push(cleanFolder(this.plugin.settings.dailyPadFolder));
		return roots.some((r) => path === r || path.startsWith(`${r}/`));
	}

	// ── lifecycle ──

	async onOpen(): Promise<void> {
		this.contentEl.empty();
		this.contentEl.addClass("mylogs-projects-container");
		this.rootEl = this.contentEl.createDiv({ cls: "mylogs-projects" });
		mountAppNav(this);
		const viewport = this.contentEl.ownerDocument.defaultView?.visualViewport;
		if (viewport) {
			const keepEditorVisible = () => this.rootEl.querySelector(".pf-ms-editor:focus-within")?.scrollIntoView({ block: "nearest" });
			viewport.addEventListener("resize", keepEditorVisible);
			this.register(() => viewport.removeEventListener("resize", keepEditorVisible));
		}
		this.registerEvent(
			this.app.metadataCache.on("changed", (f) => {
				if (this.watched(f.path)) this.scheduleRefresh();
			}),
		);
		const onFile = (f: TAbstractFile, old?: string) => {
			if (this.watched(f.path) || (old && this.watched(old))) this.scheduleRefresh();
		};
		this.registerEvent(this.app.vault.on("delete", (f) => onFile(f)));
		this.registerEvent(this.app.vault.on("rename", (f, old) => onFile(f, old)));
		this.registerEvent(this.app.vault.on("create", (f) => onFile(f)));
		this.registerEvent(this.app.vault.on("modify", (f) => onFile(f)));
		await this.refresh();
	}

	async onClose(): Promise<void> {
		this.rootEl?.empty();
	}

	/** Re-read the hubs and re-render (waits while a write or a drag is in progress). */
	async refresh(): Promise<void> {
		if (!this.rootEl) return;
		if (this.scheduleLocked() || this.busy || this.rootEl.querySelector(".pf-ms-editor, .pf-ms-remove") || [...this.milestoneStates.values()].some(s => s.busy)) {
			return;
		}
		const seq = ++this.loadSeq;
		const data = await this.loadData();
		if (seq !== this.loadSeq) return;
		this.data = data;
		this.render();
	}

	private async loadData(): Promise<Loaded> {
		const act = activeRoot(this.plugin);
		const arc = archiveRoot(this.plugin);
		const projects: Project[] = [];
		const texts = new Map<string, string>();
		for (const f of this.app.vault.getMarkdownFiles()) {
			const loc = hubLocation(f.path, act, arc);
			if (!loc) continue;
			const text = await this.app.vault.read(f);
			const fm = parseFrontmatterText(text);
			const p = parseProject(fm.data, fm.body, loc, f.path);
			if (p) { projects.push(p); texts.set(p.id, text); }
		}
		const pin = cleanFolder(this.plugin.settings.pinboardFolder);
		const pinAreas: string[] = [];
		for (const f of this.app.vault.getMarkdownFiles()) {
			if (!f.path.startsWith(`${pin}/`)) continue;
			const a = valueToString(this.app.metadataCache.getFileCache(f)?.frontmatter?.area);
			if (a && !pinAreas.includes(a)) pinAreas.push(a);
		}
		const goals = (await readGoals(this.plugin)).map(x => x.goal);
		const elements = (await loadWheelCached(this.plugin)).elements;
		const tasks = new Map<string, ProjectTask[]>();
		for (const p of projects) if (p.id === this.selectedId) tasks.set(p.id, await loadProjectTasks(this.plugin, p, texts.get(p.id)!));
		const reg = this.app.vault.getAbstractFileByPath(registryPath(this.plugin));
		const focus = reg instanceof TFile ? getFmValue(await this.app.vault.read(reg), "focus") : "";
		return { projects, pinAreas, texts, goals, elements, tasks, focus };
	}

	private async run(fn: () => Promise<unknown>): Promise<void> {
		if (this.busy) return;
		this.busy = true;
		this.rootEl.addClass("is-busy");
		try {
			await fn();
		} catch (e) {
			new Notice(e instanceof Error ? e.message : String(e));
		} finally {
			this.busy = false;
			this.rootEl.removeClass("is-busy");
			await this.refresh();
		}
	}

	// ── actions ──

	async newProject(): Promise<void> {
		if (!this.canNavigate()) return;
		const projects = this.data?.projects ?? [];
		const areas = [...new Set([...(this.data?.pinAreas ?? []), ...projects.map((p) => p.area).filter(Boolean)])];
		const input = await askNewProject(this.app, {
			areas,
			taken: await takenIdsAndNames(this.plugin, projects),
			scope: this.filter === "전체" ? undefined : (this.filter as Scope),
		});
		if (!input) return;
		await this.run(async () => {
			const hub = await createProject(this.plugin, input);
			const f = hub ? this.app.vault.getAbstractFileByPath(normalizePath(hub)) : null;
			if (f instanceof TFile) { const fm = parseFrontmatterText(await this.app.vault.read(f)); this.selectedId = valueToString(fm.data.id); }
		});
	}

	private async moveTo(p: Project, to: ProjectState, review = false): Promise<void> {
		if (!this.canNavigate()) return;
		if (p.archived || (columnOf(p) === to && !review)) return;
		if (to === "완료") return this.complete(p);
		if (to === STOPPED) return this.stop(p);
		await this.run(() => changeStatus(this.plugin, p, to, { review }));
	}

	private async complete(p: Project): Promise<void> {
		if (!this.canNavigate() || p.archived) return;
		const ans = await askComplete(this.app, { title: p.title, started: p.started });
		if (!ans) return;
		await this.run(() => completeProject(this.plugin, p, ans));
	}

	/** 「중단하기」: the 완료 path with `status: 중단` and a required reason. */
	private async stop(p: Project): Promise<void> {
		if (!this.canNavigate() || p.archived) return;
		const ans = await askComplete(this.app, { title: p.title, started: p.started, stop: true });
		if (!ans) return;
		await this.run(() => completeProject(this.plugin, p, { ...ans, end: STOPPED }));
	}

	/** Sub Goal ids in Pinboard (for the goals field). */
	private subGoalIds(): string[] {
		const pin = cleanFolder(this.plugin.settings.pinboardFolder);
		const out: string[] = [];
		for (const f of this.app.vault.getMarkdownFiles()) {
			if (!f.path.startsWith(`${pin}/`)) continue;
			const fm = this.app.metadataCache.getFileCache(f)?.frontmatter;
			if (valueToString(fm?.type) === "sub-goal" && valueToString(fm?.id)) out.push(valueToString(fm?.id));
		}
		return out.sort();
	}

	private async editInfo(p: Project): Promise<void> {
		if (!this.canNavigate()) return;
		if (p.archived) return;
		const projects = this.data?.projects ?? [];
		const taken = await takenIdsAndNames(this.plugin, projects.filter((x) => x.id !== p.id));
		const areas = [...new Set([...(this.data?.pinAreas ?? []), ...projects.map((x) => x.area).filter(Boolean)])];
		const known = this.subGoalIds();
		const v = await askForm(this.app, {
			title: `「${p.title}」 정보 수정`,
			desc: "허브, 등록부 행, updated를 함께 고치고 월별 로그·로그 인덱스에 기록해요. 이름이나 개인/회사를 바꾸면 폴더와 파일 이름도 옮겨요. id는 그대로예요.",
			fields: [
				{ key: "name", label: "이름", type: "text", value: p.title },
				{ key: "aliases", label: "별칭", type: "text", value: await aliasesOf(this.plugin, p), desc: "쉼표로 구분" },
				{ key: "summary", label: "한 문장 설명", type: "text", value: p.summary },
				{ key: "scope", label: "개인 / 회사", type: "select", value: p.scope, options: SCOPES.map((x) => [x, x] as [string, string]) },
				{ key: "area", label: "area", type: "text", value: p.area, list: areas },
				{ key: "kind", label: "유형", type: "select", value: p.kind, options: [["", "고르기"], ...KINDS.map((k) => [k, k] as [string, string])] },
				{ key: "goals", label: "목표 (Sub Goal id)", type: "text", value: p.goals.join(", "), desc: `쉼표로 구분. Pinboard Sub Goal에도 연결을 적어요.${known.length ? ` 있는 id: ${known.join(", ")}` : ""}` },
			],
			validate: (x) => {
				const out: string[] = [];
				const np = nameProblem(x.name);
				if (np) out.push(np);
				if (x.name !== p.title && x.name !== p.name && taken.names.includes(x.name)) out.push(`이미 있는 프로젝트 이름이에요: ${x.name}`);
				if (!x.summary) out.push("한 문장 설명을 적어 주세요.");
				if (!x.area) out.push("area를 적어 주세요.");
				if (!(KINDS as readonly string[]).includes(x.kind)) out.push("유형을 골라 주세요.");
				out.push(...goalIdProblems(parseGoalIds(x.goals), known.length ? known : null));
				return out;
			},
		});
		if (!v) return;
		await this.run(() => editProject(this.plugin, p, { name: v.name, aliases: v.aliases, summary: v.summary, scope: v.scope as Scope, area: v.area, kind: v.kind, goals: v.goals }));
	}

	private async remove(p: Project): Promise<void> {
		if (!this.canNavigate()) return;
		if (p.archived) return;
		const folder = this.app.vault.getAbstractFileByPath(normalizePath(p.folder));
		let count = 0;
		const walk = (f: TAbstractFile) => {
			if (f instanceof TFile) count++;
			else if (f instanceof TFolder) f.children.forEach(walk);
		};
		if (folder) walk(folder);
		const notes = [`등록부(Project Folders Index.md)의 ${p.id} 행을 지우고 「변경 기록」에 남겨요.`];
		if (p.goals.length) notes.push(`Pinboard Sub Goal ${p.goals.join(", ")}의 projects·project_ids에서 이 프로젝트를 빼요.`);
		notes.push("Desk Calendar·Wall Calendar·Daily Pad의 (project:: …) 줄은 바꾸지 않아요.");
		const ans = await confirmDelete(this.app, {
			title: "프로젝트 삭제",
			removes: [`${p.folder}/ (폴더째, 파일 ${count}개)`, `등록부 행: ${p.id} · ${p.title}`],
			notes,
			footer: "폴더는 휴지통으로 가서 되살릴 수 있어요. 잘못 만든 프로젝트, 중복, 테스트 데이터를 지울 때 써요.",
			alt: { label: "중단하고 보관 (기록 남김)", desc: "하지 않기로 한 프로젝트면 지우지 말고 이유를 적어 중단하고 Archive Box에 보관할 수 있어요." },
		});
		if (ans === "alt") return this.stop(p);
		if (ans === "delete") await this.run(() => deleteProject(this.plugin, p));
	}

	private openHub(p: Project, e?: MouseEvent): void {
		if (!this.canNavigate()) return;
		const f = this.app.vault.getAbstractFileByPath(p.path);
		if (f instanceof TFile) void this.app.workspace.getLeaf(e ? Keymap.isModEvent(e) : false).openFile(f);
	}

	// ── rendering ──

	/** The outline saves as you go (`./outline-ui.ts`): only a save in flight holds a refresh back. */
	private scheduleLocked(): boolean { return [...this.scheduleStates.values()].some(s => s.busy); }

	canNavigate(): boolean {
		if (this.scheduleLocked() || this.busy || [...this.milestoneStates.values()].some(s => s.busy || s.editor || s.removing)) {
			new Notice("편집 중인 할 일·마일스톤을 먼저 저장하거나 취소해 주세요.");
			this.rootEl?.querySelector<HTMLTextAreaElement>(".pf-ms-editor textarea")?.focus();
			return false;
		}
		return true;
	}

	/** Resolve by stable id first; paths may change when a project is renamed or archived. */
	async openProject(idOrPath: string): Promise<boolean> {
		if (!this.canNavigate()) return false;
		await this.refresh();
		const matches = this.data?.projects.filter(p => p.id === idOrPath || p.path === idOrPath) ?? [];
		if (matches.length !== 1 || !matches[0].id) { new Notice("프로젝트를 하나로 찾지 못했어요. 등록부와 허브 id를 확인해 주세요."); return false; }
		// The 건 화면 and the 업무함 list are drawn before a project: leave them first.
		this.requestId = null;
		if (this.mode === "inbox") this.mode = this.boardMode;
		this.selectedId = matches[0].id;
		this.milestoneStates.set(matches[0].path, { open: true });
		await this.refresh(); this.contentEl.scrollTop = 0;
		this.rootEl.querySelector<HTMLElement>(".pf-workspace h1")?.focus();
		this.app.workspace.requestSaveLayout();
		return true;
	}

	private async connectGoal(p: Project, g?: Goal, link = true): Promise<void> {
		if (!this.canNavigate() || p.archived) return;
		if (!g) {
			const connected = projectGoalLinks(p, this.data!.goals);
			const options = this.data!.goals.filter(g => g.type === "sub-goal" && !connected.some(l => l.id === g.id && !l.oneSided));
			if (!options.length) { new Notice("연결할 하위 목표가 없어요. Pinboard에서 먼저 만들어 주세요."); return; }
			const picked = await pickTarget(this.app, "연결할 하위 목표", options.map(goal => ({ label: goal.title, sub: goal.id, goal })));
			if (!picked) return; g = picked.goal;
		} else if (!link) {
			const answer = await askForm(this.app, { title: "목표 연결 해제", desc: `「${g.title}」와 연결만 해제합니다. 목표·프로젝트·자료는 지우지 않아요.`, fields: [], cta: "연결 해제" });
			if (!answer) return;
		}
		const goal = g;
		await this.run(() => connectProject(this.plugin, goal, p.path, link, todayIso()));
	}

	/** 루미: the project open in the workspace. */
	lumiItem(): string | undefined {
		return this.selectedId ? this.data?.projects.find((p) => p.id === this.selectedId)?.title : undefined;
	}

	private renderProject(root: HTMLElement, p: Project, d: Loaded): void {
		root.empty();
		this.workspaceComponent = this.addChild(new Component());
		let schedule = this.scheduleStates.get(p.id);
		if (!schedule) { schedule = { month: todayIso().slice(0, 7) }; this.scheduleStates.set(p.id, schedule); }
		const choose = (item: ScheduleItem) => schedule?.select?.(item);
		const navigate = (fn: () => void) => { if (this.canNavigate()) fn(); };
		renderWorkspace(root, p, {
			app: this.app, component: this.workspaceComponent, goals: d.goals, elements: d.elements, paths: this.app.vault.getFiles().map(f => f.path), text: d.texts.get(p.id) ?? "",
			back: () => navigate(() => { this.selectedId = null; this.render(); this.app.workspace.requestSaveLayout(); }),
			raw: () => this.openHub(p), edit: () => void this.editInfo(p), remove: () => void this.remove(p),
			stop: () => void this.stop(p),
			menu: (m) => this.extraMenu(m, p),
			status: () => navigate(() => { void (async () => { const picked = await pickTarget(this.app, "프로젝트 상태", PROJECT_STATES.map((status) => ({ label: status === "완료" || status === STOPPED ? statusChoiceLabel(status) : status, status }))); if (picked) await this.moveTo(p, picked.status); })(); }),
			goal: id => navigate(() => { void this.plugin.openPinboardGoal(id); }),
			link: () => void this.connectGoal(p), unlink: g => void this.connectGoal(p, g, false), repair: g => void this.connectGoal(p, g),
			file: path => navigate(() => { const f = this.app.vault.getAbstractFileByPath(path); if (f instanceof TFile) void this.app.workspace.getLeaf("tab").openFile(f); else new Notice(`파일을 찾지 못했어요: ${path}`); }),
			wheel: e => navigate(() => { void openFlywheelElement(this.plugin, e.id); }),
			work: el => this.renderWork(el, p, d),
			materials: el => renderMaterials(el, this.plugin, projectOwner(p), this.workspaceComponent!),
			filed: materialsInTree(this.plugin, projectOwner(p), this.workspaceComponent),
			milestones: el => { let ms = this.milestoneStates.get(p.path); if (!ms) { ms = { open: true }; this.milestoneStates.set(p.path, ms); } renderMilestones(el, p, ms, (change, expected) => saveMilestone(this.plugin, p, expected, change, todayIso()), () => this.refresh(), m => choose({kind:"milestone",projectPath:p.path,projectId:p.id,line:m.line,title:m.text,source:p.milestoneSource??"",date:m.due}), (el,m) => scheduleSource(el,this.plugin,{kind:"milestone",projectPath:p.path,projectId:p.id,line:m.line,title:m.text,source:p.milestoneSource??"",date:m.due}), this.milestoneLinks(p, d, choose)); },
			// Hubs without an `id` would all share "" — fall back to the hub path.
			expanded: expandedFolders(this.plugin.settings.projectFolderExpanded, p.id || p.path),
			folder: (path, open) => {
				const st = this.plugin.settings;
				st.projectFolderExpanded = toggleExpandedFolder(st.projectFolderExpanded, p.id || p.path, path, open);
				// Quiet save: a settings refresh would redraw every view for a fold.
				void this.plugin.saveSettingsQuiet();
			},
			schedule: (el, cal) => renderProjectSchedule(el, this.plugin, p, d.tasks.get(p.id) ?? [], schedule!, () => this.refresh(), d.texts.get(p.id) ?? "", cal),
		});
		this.shopEntry(root, p);
		bookEntry(this.plugin, root, p);
	}

	/** 「지금 하는 업무」: drawn when the 업무함 notes are read (at once when they already are). */
	private renderWork(parent: HTMLElement, p: Project, d: Loaded): void {
		const slot = parent.createDiv();
		const draw = (requests: WorkRequest[]) => renderProjectWork(slot, {
			requests, projectId: p.id, plan: readPlan(d.texts.get(p.id) ?? ""), today: todayIso(), readOnly: p.archived,
			open: (id) => void this.openRequest(id),
			start: (item) => void this.startWork(p, item),
		});
		const snap = this.plugin.workInbox.peek();
		if (snap) return draw(snap.requests);
		void this.plugin.workInbox.load().then((s) => { if (slot.isConnected) draw(s.requests); });
	}

	/** 예비 플랜의 업무 하나를 업무함에 열고 그 건 화면으로 간다. */
	private async startWork(p: Project, item: PlanItem): Promise<void> {
		if (!this.canNavigate()) return;
		const side = p.scope === "회사" ? "회사" : "개인";
		const snap = await this.plugin.workInbox.load();
		const openCount = snap.requests.filter((r) => r.side === side && !r.weekly && !isEnded(r.status)).length;
		const today = todayIso();
		const v = await askForm(this.app, {
			title: WI.startTitle,
			desc: WI.startDesc(side === "개인" ? openCount : 0, OPEN_LIMIT),
			fields: [
				{ key: "title", label: WI.startName, type: "text", value: item.title },
				{ key: "outcome", label: WI.startOutcome, type: "text", value: "", placeholder: WI.startOutcomeEx },
				{ key: "due", label: WI.startDue, type: "date", value: "", desc: WI.startDueDesc },
			],
			cta: WI.startThis,
			validate: (x) => startProblems({ title: x.title, outcome: x.outcome, due: x.due }, today),
		});
		if (!v) return;
		let id = "";
		await this.run(async () => { id = await startWork(this.plugin, this.plugin.workInbox, p, { title: v.title, outcome: v.outcome, due: v.due, item }, today); });
		if (!id) return;
		new Notice(WI.started(v.title.trim()));
		await this.openRequest(id);
	}

	/** 건을 「끝」으로 바꾼 뒤: 같은 프로젝트에 열린 업무가 없으면 예비 플랜 맨 위를 묻는다. */
	private async askNextWork(r: WorkRequest): Promise<void> {
		await this.refresh();
		const p = this.data?.projects.find((x) => x.id === r.project);
		if (!p || p.archived) return;
		const item = readPlan(this.data?.texts.get(p.id) ?? "")[0];
		const snap = await this.plugin.workInbox.load();
		if (!item || projectRequests(snap.requests, p.id).open.length) return;
		if ((await askChoice(this.app, WI.nextQ, WI.nextDesc(item.title, p.title), [{ label: WI.nextLater }, { label: WI.nextYes, cta: true }])) === 1) await this.startWork(p, item);
	}

	/** `workspace: shop` (05 AGENTS 「6-3」): a way into the 판매 스튜디오 under the title. */
	private shopEntry(root: HTMLElement, p: Project): void {
		const f = this.app.vault.getAbstractFileByPath(p.path);
		const fm = f instanceof TFile ? this.app.metadataCache.getFileCache(f)?.frontmatter : undefined;
		if (fm?.workspace !== "shop") return;
		const head = root.querySelector(".pf-workspace-head");
		if (!head) return;
		const b = head.createEl("button", { cls: "pf-btn mod-cta pf-shop-entry", attr: { type: "button" } });
		setIcon(b.createSpan({ cls: "pf-ic" }), "store");
		b.appendText(" 판매 스튜디오 — 상품 카드 · 소재 A/B · 성과");
		b.addEventListener("click", () => void activateShop(this.plugin, p.path));
	}

	/** 마일스톤 ↔ 할 일 (0.51.0): the hub text and 할 일 the workspace already loaded. */
	private milestoneLinks(p: Project, d: Loaded, choose: (item: ScheduleItem) => void): MilestoneLinks | undefined {
		const hubText = d.texts.get(p.id), tasks = d.tasks.get(p.id);
		if (hubText === undefined || !tasks) return undefined;
		return {
			hubText, tasks,
			save: (change, expected) => saveMilestoneLink(this.plugin, p, expected, change, todayIso()),
			outline: (el, keys, msId) => {
				const key = `${p.id}|${msId}`;
				let st = this.milestoneOutlines.get(key);
				if (!st) { st = {}; this.milestoneOutlines.set(key, st); }
				st.hideDone = this.plugin.settings.projectScheduleHideDone !== false;
				renderTaskOutline(el, this.plugin, p, tasks, hubText, st, () => this.refresh(), choose, { keys });
			},
			askTitle: async milestone => (await askForm(this.app, { title: "+ 할 일", desc: `마일스톤 「${milestone}」에 연결된 새 묶음을 「할 일」에 추가해요. 하위 할 일은 펼친 칸에서 바로 적을 수 있어요.`, fields: [{ key: "title", label: "할 일", type: "text", value: "", placeholder: "예: 자사몰 세팅" }], cta: "추가", validate: v => (v.title?.trim() ? [] : ["할 일 내용을 적어 주세요."]) }))?.title ?? null,
			pick: (title, items) => pickTarget(this.app, title, items),
			newTaskId,
		};
	}

	private render(): void {
		if (!this.rootEl) return;
		if (this.scheduleLocked() || this.rootEl.querySelector(".pf-ms-editor, .pf-ms-remove") || [...this.milestoneStates.values()].some(s => s.busy)) return;
		if (this.workspaceComponent) { this.removeChild(this.workspaceComponent); this.workspaceComponent = null; }
		if (this.inboxComponent) { this.removeChild(this.inboxComponent); this.inboxComponent = null; }
		if (this.requestId) return this.renderRequest();
		if (this.mode === "inbox" && this.data) return this.renderInbox();
		if (this.selectedId && this.data) {
			const matches = this.data.projects.filter(p => p.id === this.selectedId);
			if (matches.length === 1) return this.renderProject(this.rootEl, matches[0], this.data);
			this.selectedId = null; new Notice("프로젝트가 삭제되었거나 현재 경로에서 찾을 수 없어요.");
		}
		if (Platform.isMobile) return renderProjectsMobile(this.mobileHost());
		const root = this.rootEl;
		if (!root) return;
		root.empty();
		const d = this.data;
		if (!d) return;
		this.renderTop(root, d);
		if (this.mode === "timeline") this.renderTimeline(root, d);
		else if (this.mode === "list" || (this.mode === "inbox" && this.boardMode === "list")) this.renderList(root, d);
		else this.renderHome(root, d);
		const foot = root.createDiv({ cls: "pf-foot" });
		foot.appendText(`원본: ${activeRoot(this.plugin)}/<개인|회사>/ · 완료: ${archiveRoot(this.plugin)}/ · 허브 ${d.projects.length}개`);
	}

	/** What the mobile layout (`./mobile.ts`) may use: the desktop pieces, and the kanban drop's call. */
	private mobileHost(): ProjectsMobileHost {
		const d = (): Loaded => this.data!;
		return {
			app: this.app,
			contentEl: this.contentEl,
			rootEl: this.rootEl,
			mode: this.mode === "inbox" ? this.boardMode : this.mode,
			loaded: () => !!this.data,
			groups: () => groupByArea(d().projects, this.filter, d().pinAreas),
			renderTop: (root) => this.renderTop(root, d()),
			renderHome: (root) => this.renderHome(root, d()),
			renderList: (root) => this.renderList(root, d()),
			renderTimeline: (root) => this.renderTimeline(root, d()),
			renderCard: (parent, p, showStatus) => this.renderCard(parent, p, todayIso(), showStatus),
			footText: () => `원본: ${activeRoot(this.plugin)}/<개인|회사>/ · 완료: ${archiveRoot(this.plugin)}/ · 허브 ${d().projects.length}개`,
			// The same call as the kanban column drop (dropZone).
			move: (t, p) => runProjectTarget(t, p, { moveTo: (x, st) => this.moveTo(x, st) }),
			register: (cb) => this.register(cb),
			canNavigate: () => this.canNavigate(),
		};
	}

	private btn(parent: HTMLElement, text: string, onClick: () => void, o: { icon?: string; cls?: string; active?: boolean; label?: string } = {}): HTMLButtonElement {
		const b = parent.createEl("button", { cls: `pf-btn${o.cls ? ` ${o.cls}` : ""}${o.active ? " is-active" : ""}`, attr: { type: "button" } });
		if (o.label) b.setAttr("aria-label", o.label);
		if (o.active !== undefined) b.setAttr("aria-pressed", String(o.active));
		if (o.icon) setIcon(b.createSpan({ cls: "pf-btn-icon" }), o.icon);
		if (text) b.appendText(text);
		b.addEventListener("click", onClick);
		return b;
	}

	// ── 회사 업무함 ──

	/** 업무함 sides of the current 개인 / 회사 / 전체 mode. */
	private inboxSides(): InboxSide[] {
		return this.filter === "전체" ? ["회사", "개인"] : [this.filter];
	}

	/** The 건 화면 (`../work-inbox/ui.ts`): from a calendar badge, the 업무함 list or 루미. */
	async openRequest(id: string): Promise<boolean> {
		if (!this.canNavigate()) return false;
		this.plugin.workInbox.invalidateAll();
		const snap = await this.plugin.workInbox.load();
		if (!snap.byId.has(id)) { new Notice(WI.notFoundLong(id), 6000); return false; }
		this.selectedId = null;
		this.requestId = id;
		this.render();
		this.contentEl.scrollTop = 0;
		(this.leaf as unknown as { updateHeader?: () => void }).updateHeader?.();
		this.app.workspace.requestSaveLayout();
		return true;
	}

	private inboxHost(): InboxUiHost {
		const component = new Component();
		this.inboxComponent = this.addChild(component);
		return {
			app: this.app,
			settings: this.plugin.settings,
			component,
			store: this.plugin.workInbox,
			today: todayIso,
			rerender: () => this.render(),
			openRequest: (id) => void this.openRequest(id),
			backToList: () => {
				this.requestId = null;
				this.mode = "inbox";
				this.render();
				(this.leaf as unknown as { updateHeader?: () => void }).updateHeader?.();
				this.app.workspace.requestSaveLayout();
			},
			openProject: (id) => void this.openProject(id),
			projectTitle: (id) => this.data?.projects.find((p) => p.id === id)?.title ?? "",
			afterFinish: (r) => this.askNextWork(r),
			canNavigate: () => this.canNavigate(),
		};
	}

	/** Render after the inbox notes are read (the first time, a short 「불러오는 중」). */
	private withSnapshot(draw: (snap: NonNullable<ReturnType<MyLogsPlugin["workInbox"]["peek"]>>) => void): void {
		const snap = this.plugin.workInbox.peek();
		if (snap) return draw(snap);
		this.rootEl.empty();
		this.rootEl.createDiv({ cls: "pf-empty", text: "업무함을 읽는 중…" });
		void this.plugin.workInbox.load().then(() => this.render());
	}

	private renderInbox(): void {
		this.withSnapshot((snap) => {
			const root = this.rootEl;
			root.empty();
			if (this.data) this.renderTop(root, this.data);
			renderInboxList(root, this.inboxHost(), snap, this.inboxState, this.inboxSides());
		});
	}

	private renderRequest(): void {
		this.withSnapshot((snap) => {
			const id = this.requestId!;
			const r = snap.byId.get(id);
			if (!r) {
				this.requestId = null;
				new Notice(WI.notFoundLong(id), 6000);
				this.render();
				return;
			}
			this.shownRequestPath = r.path;
			const root = this.rootEl;
			root.empty();
			let st = this.requestStates.get(id);
			if (!st) { st = { rawOpen: false, oldOpen: false }; this.requestStates.set(id, st); }
			renderRequestScreen(root, this.inboxHost(), snap, r, st);
		});
	}

	private renderTop(root: HTMLElement, d: Loaded): void {
		const top = root.createDiv({ cls: "pf-top" });
		const left = top.createDiv();
		const inbox = this.mode === "inbox";
		left.createDiv({ cls: "pf-eyebrow", text: this.mode === "timeline" ? "Projects · 완료 타임라인" : inbox ? WI.eyebrow : "Projects · 프로젝트 폴더" });
		left.createEl("h1", { text: this.mode === "timeline" ? "완료한 프로젝트" : inbox ? WI.titleFor(this.inboxSides()) : "Project Folders" });
		const right = top.createDiv({ cls: "pf-right" });
		const row = right.createDiv({ cls: "pf-controls" });

		if (this.mode === "timeline") {
			this.btn(row, "프로젝트로", () => this.setMode("home"), { icon: "arrow-left" });
		} else {
			const seg = row.createDiv({ cls: "pf-seg", attr: { role: "group", "aria-label": "보기" } });
			// 업무함: 모드를 따라 회사 / 개인 / 둘 다.
			this.btn(seg, WI.tab, () => this.setMode("inbox"), { icon: "inbox", active: this.mode === "inbox" });
			this.btn(seg, "프로젝트", () => this.setMode("home"), { icon: "folder-kanban", active: this.mode !== "inbox" });
		}
		const seg2 = row.createDiv({ cls: "pf-seg", attr: { role: "group", "aria-label": "개인 / 회사" } });
		for (const f of FILTERS) {
			this.btn(
				seg2,
				f,
				() => {
					if (!this.canNavigate()) return;
					void this.plugin.setSideMode(f);
				},
				{ active: this.filter === f },
			);
		}
		const row2 = right.createDiv({ cls: "pf-controls" });
		this.btn(row2, "새 프로젝트", () => void this.newProject(), { icon: "plus", cls: "pf-btn-primary" });

		if (this.mode === "list") {
			const live = d.projects.filter((p) => !p.archived && (this.filter === "전체" || p.scope === this.filter));
			const stale = live.filter((p) => isStale(p, todayIso())).length;
			if (stale) {
				const bar = root.createDiv({ cls: "pf-notice" });
				setIcon(bar.createSpan({ cls: "pf-notice-icon" }), "hourglass");
				bar.appendText(`진행 중인데 ${STALE_DAYS}일 넘게 갱신이 없는 프로젝트가 ${stale}개 있어요. 카드에서 계속 / 보류 / 중단을 골라 주세요.`);
			}
		}
	}

	private renderEmpty(parent: HTMLElement): void {
		const e = parent.createDiv({ cls: "pf-empty" });
		e.createDiv({ cls: "pf-empty-title", text: "아직 프로젝트가 없어요" });
		e.createEl("p", { text: "새 프로젝트를 만들면 템플릿으로 폴더가 생기고 등록부에 올라가요." });
		this.btn(e, "새 프로젝트", () => void this.newProject(), { icon: "plus", cls: "pf-btn-primary" });
	}

	// ── kanban ──

	private renderHome(root: HTMLElement, d: Loaded): void {
		if (!d.projects.length) return this.renderEmpty(root);
		// The 업무함 notes give each card its current work; the screen comes first when they are not read yet.
		const snap = this.plugin.workInbox.peek();
		if (!snap) void this.plugin.workInbox.load().then(() => { if (this.mode === "home") this.render(); });
		renderHome(root, projectHome(d.projects, this.filter, d.focus), {
			today: todayIso(),
			cover: (p) => this.coverUrl(p),
			drawing: (p) => drawing.has(p.id),
			canDraw: canDrawCover(this.plugin),
			now: (p) => {
				const text = d.texts.get(p.id) ?? "";
				const r = projectRequests(snap?.requests ?? [], p.id).open[0];
				if (r) return { label: WI.nowWork, text: r.title, sub: tomorrowLine(r) ? `${WI.tomorrow}: ${tomorrowLine(r)}` : "", requestId: r.id };
				const plan = readPlan(text)[0];
				if (plan) return { label: "다음 업무 후보", text: plan.title };
				const next = nextAction(text);
				return next ? { label: "다음 액션", text: next } : null;
			},
			open: (p) => void this.openProject(p.id),
			openRequest: (id) => void this.openRequest(id),
			menu: (e, p) => this.cardMenu(e, p),
			draw: (p) => void this.drawImage(p),
			pickFocus: () => void this.pickFocus(),
			timeline: () => this.setMode("timeline"),
			list: () => this.setMode("list"),
		});
	}

	private async setFocus(p: Project | null): Promise<void> {
		if (!this.canNavigate()) return;
		await this.run(() => setFocusProject(this.plugin, p));
	}

	private async pickFocus(): Promise<void> {
		const list = projectHome(this.data?.projects ?? [], this.filter).active;
		const picked = await pickTarget(this.app, "가장 중요한 프로젝트 (하나만)", list.map((p) => ({ label: p.title, sub: p.summary, p })));
		if (picked) await this.setFocus(picked.p);
	}

	/** 「이미지 만들기」: 넣을 내용과 비용을 보여 주고, 고른 뒤에만 그린다. */
	private async drawImage(p: Project): Promise<void> {
		if (drawing.has(p.id)) return;
		const v = await askForm(this.app, {
			title: this.coverUrl(p) ? "이미지 다시 만들기" : "이미지 만들기",
			desc: `「${p.title}」 카드에 쓸 그림 한 장이에요. 아래 글이 Higgsfield로 보내지고 ${COVER_CREDITS}이 들어요. 1~2분 걸려요.${this.coverUrl(p) ? " 지금 그림은 이전 버전 폴더에 남아요." : ""}`,
			fields: [{ key: "what", label: "무엇을 그릴까요?", type: "textarea", value: coverStart(p, plainSummary(p)), desc: p.scope === "회사" ? "물건이나 장면으로 적으면 잘 나와요. 회사 프로젝트는 회색과 차가운 톤이에요. 사람 이름이나 연락처는 적지 마세요." : "물건이나 장면으로 적으면 잘 나와요. 화풍은 Flywheel 카드와 같아요." }],
			cta: "그리기",
			validate: (x) => (!x.what?.trim() ? ["그릴 내용을 적어 주세요."] : privateText(x.what) ? ["이메일이나 전화번호는 빼 주세요. 이 글은 밖으로 보내져요."] : []),
		});
		if (!v || drawing.has(p.id)) return;
		drawing.add(p.id);
		this.render();
		try {
			await drawCover(this.plugin, p, v.what);
			new Notice(`「${p.title}」 이미지를 만들었어요.`);
		} catch (e) {
			new Notice(e instanceof Error ? e.message : String(e), 10000);
		} finally {
			drawing.delete(p.id);
			await this.refresh();
		}
	}

	/** Items the card menu and the project screen's ⋯ share. */
	private extraMenu(menu: Menu, p: Project): void {
		const focused = this.data?.focus === p.id;
		menu.addItem((i) => i.setTitle(focused ? "가장 중요한 프로젝트에서 내리기" : "가장 중요한 프로젝트로").setIcon("star").onClick(() => void this.setFocus(focused ? null : p)));
		if (canDrawCover(this.plugin)) menu.addItem((i) => i.setTitle(this.coverUrl(p) ? "이미지 다시 만들기…" : "이미지 만들기…").setIcon("image-plus").setDisabled(drawing.has(p.id)).onClick(() => void this.drawImage(p)));
	}

	/**
	 * 중단 projects: one folded line 「중단 n」 (2026-11-30); opened, their cards dimmed. Not mixed
	 * into the 완료 cards and never counted as finished.
	 */
	private renderStopped(parent: HTMLElement, stopped: Project[], today: string, showStatus: boolean): void {
		if (!stopped.length) return;
		const box = parent.createDiv({ cls: `pf-stopped${this.showStopped ? " is-open" : ""}` });
		const head = box.createEl("button", { cls: "pf-stopped-head", attr: { type: "button", "aria-expanded": String(this.showStopped) } });
		setIcon(head.createSpan({ cls: "pf-btn-icon" }), this.showStopped ? "chevron-down" : "chevron-right");
		head.appendText(`중단 ${stopped.length}`);
		tip(head, this.showStopped ? "중단한 프로젝트를 접어요" : "하지 않기로 하고 보관한 프로젝트예요. 완료로 세지 않아요.");
		head.addEventListener("click", () => {
			if (!this.canNavigate()) return;
			this.showStopped = !this.showStopped;
			this.render();
		});
		if (!this.showStopped) return;
		const list = box.createDiv({ cls: showStatus ? "pf-grid pf-stopped-cards" : "pf-stopped-cards" });
		for (const p of stopped) this.renderCard(list, p, today, showStatus);
	}

	// ── card ──

	private coverUrl(p: Project): string | null {
		if (!p.cover) return null;
		const f = this.app.vault.getAbstractFileByPath(normalizePath(`${p.folder}/${p.cover}`));
		return f instanceof TFile ? this.app.vault.getResourcePath(f) : null;
	}

	private renderCard(parent: HTMLElement, p: Project, today: string, showStatus: boolean): void {
		const stale = isStale(p, today);
		const stopped = isStopped(p);
		const card = parent.createDiv({ cls: `pf-card${stale ? " is-stale" : ""}${p.archived ? " is-archived" : ""}${stopped ? " is-stopped" : ""}` });
		const cover = this.coverUrl(p);
		if (cover) card.createDiv({ cls: "pf-cover" }).createEl("img", { attr: { src: cover, alt: "", loading: "lazy" } });

		const meta = card.createDiv({ cls: "pf-meta" });
		meta.createSpan({ cls: `pf-scope is-${p.scope === "회사" ? "work" : "personal"}`, text: p.scope || "?" });
		if (showStatus) meta.createSpan({ cls: `pf-status st-${stateOf(p)}`, text: stateOf(p) });
		if (p.kind) meta.createSpan({ cls: "pf-kind", text: p.kind });

		const name = card.createEl("h3", { cls: "pf-name" }).createEl("button", { text: p.title, attr: { type: "button", title: "프로젝트 관리" } });
		name.addEventListener("click", () => void this.openProject(p.id));

		if (p.archived && p.result) card.createDiv({ cls: "pf-result", text: p.result });

		if (p.goals.length) {
			const chips = card.createDiv({ cls: "pf-chips" });
			for (const g of p.goals) { const chip = chips.createEl("button", { cls: "pf-chip", text: this.data?.goals.find(x => x.id === g)?.title ?? g, attr: { type: "button" } }); chip.addEventListener("click", () => { if (this.canNavigate()) void this.plugin.openPinboardGoal(g); }); }
		}

		let ms = this.milestoneStates.get(p.path);
		if (!ms) { ms = { open: false }; this.milestoneStates.set(p.path, ms); }
		renderMilestones(card, p, ms, (change, expected) => saveMilestone(this.plugin, p, expected, change, todayIso()), () => this.refresh(), m => { void this.openProject(p.id).then(ok => { if(ok)this.scheduleStates.get(p.id)?.select?.({kind:"milestone",projectPath:p.path,projectId:p.id,line:m.line,title:m.text,source:p.milestoneSource??"",date:m.due}); }); }, (el,m) => scheduleSource(el,this.plugin,{kind:"milestone",projectPath:p.path,projectId:p.id,line:m.line,title:m.text,source:p.milestoneSource??"",date:m.due}));

		const foot = card.createDiv({ cls: "pf-card-foot" });
		if (p.archived && p.completed) foot.createSpan({ text: `${stopped ? "중단" : "완료"} ${dotDate(p.completed)}` });
		else {
			const days = daysSinceUpdate(p, today);
			foot.createSpan({ text: p.updated ? `갱신 ${dotDate(p.updated)}` : "갱신 기록 없음" });
			if (days !== null && days > 0) foot.createSpan({ cls: "pf-ago", text: `${days}일 전` });
		}

		if (stale) {
			const ask = card.createDiv({ cls: "pf-stale" });
			ask.createDiv({ cls: "pf-stale-q", text: `${daysSinceUpdate(p, today)}일째 갱신이 없어요. 어떻게 할까요?` });
			const btns = ask.createDiv({ cls: "pf-stale-btns" });
			this.btn(btns, "계속", () => void this.moveTo(p, "진행", true), { label: "계속 진행 (갱신일 기록)" });
			this.btn(btns, "보류", () => void this.moveTo(p, "보류", true));
			this.btn(btns, "중단", () => void this.stop(p), { label: "중단하고 보관 (이유를 적어요)" });
		}

		card.addEventListener("contextmenu", (e) => {
			e.preventDefault();
			this.cardMenu(e, p);
		});
	}

	private cardMenu(e: MouseEvent, p: Project): void {
		const menu = new Menu();
		menu.addItem(i => i.setTitle("프로젝트 관리").setIcon("folder-kanban").onClick(() => void this.openProject(p.id)));
		menu.addItem((i) =>
			i
				.setTitle("원문 열기")
				.setIcon("file-text")
				.onClick(() => this.openHub(p)),
		);
		if (!p.archived) {
			this.extraMenu(menu, p);
			menu.addItem((i) => i.setTitle("정보 수정…").setIcon("pencil").onClick(() => void this.editInfo(p)));
			menu.addItem((i) =>
				i
					.setTitle("삭제…")
					.setIcon("trash-2")
					.setWarning(true)
					.onClick(() => void this.remove(p)),
			);
			menu.addSeparator();
			for (const st of PROJECT_STATUSES) {
				menu.addItem((i) =>
					i
						.setTitle(st === "완료" ? "완료하고 보관…" : `${withRo(st)}`)
						.setChecked(columnOf(p) === st)
						.onClick(() => void this.moveTo(p, st)),
				);
			}
			menu.addItem((i) => i.setTitle("중단하기…").setIcon("circle-slash").onClick(() => void this.stop(p)));
		}
		menu.showAtMouseEvent(e);
	}

	// ── list ──

	private renderList(root: HTMLElement, d: Loaded): void {
		if (!d.projects.length) return this.renderEmpty(root);
		const today = todayIso();
		const groups = groupByArea(d.projects, this.filter, d.pinAreas);
		const stopped = stoppedProjects(d.projects, this.filter);
		if (!groups.length && !stopped.length) root.createDiv({ cls: "pf-empty" }).createDiv({ cls: "pf-empty-title", text: `${this.filter} 프로젝트가 없어요` });
		for (const g of groups) {
			const sec = root.createDiv({ cls: "pf-area" });
			const h = sec.createEl("h2", { cls: "pf-area-name" });
			h.appendText(g.area);
			h.createSpan({ cls: "pf-col-count", text: String(g.projects.length) });
			const grid = sec.createDiv({ cls: "pf-grid" });
			for (const p of g.projects) this.renderCard(grid, p, today, true);
		}
		// 중단: folded at the end, not inside the area groups.
		this.renderStopped(root.createDiv({ cls: "pf-stopped-section" }), stopped, today, true);
	}

	// ── 완료 타임라인 ──

	private renderTimeline(root: HTMLElement, d: Loaded): void {
		const years = timelineYears(d.projects);
		const thisYear = new Date().getFullYear();
		const year = this.year ?? (years.length ? years[years.length - 1] : thisYear);
		const nav = root.createDiv({ cls: "pf-tl-nav" });
		this.btn(nav, "", () => this.goYear(year - 1), { icon: "chevron-left", label: "이전 해" });
		nav.createSpan({ cls: "pf-tl-year", text: `${year}` });
		this.btn(nav, "", () => this.goYear(year + 1), { icon: "chevron-right", label: "다음 해" });
		if (years.length) nav.createSpan({ cls: "pf-tl-years", text: `완료가 있는 해: ${years.join(", ")}` });

		const tl = root.createDiv({ cls: "pf-tl" });
		const axis = tl.createDiv({ cls: "pf-tl-axis" });
		for (let m = 1; m <= 12; m++) axis.createDiv({ cls: "pf-tl-month", text: `${m}월` });
		const body = tl.createDiv({ cls: "pf-tl-body" });
		const grid = body.createDiv({ cls: "pf-tl-grid" });
		for (let m = 0; m < 12; m++) grid.createDiv();
		const today = todayIso();
		if (Number(today.slice(0, 4)) === year) {
			const [, mm, dd] = today.split("-").map(Number);
			const pos = mm - 1 + (dd - 1) / new Date(year, mm, 0).getDate();
			const now = body.createDiv({ cls: "pf-tl-now", attr: { title: `오늘 ${dotDate(today)}` } });
			now.style.left = `${(pos / 12) * 100}%`;
		}
		const bars = timelineBars(d.projects, year, this.filter);
		if (!bars.length) {
			body.createDiv({ cls: "pf-tl-empty", text: `${year}년에 완료한 프로젝트가 없어요` });
			return;
		}
		for (const b of bars) {
			const p = b.project;
			const row = body.createDiv({ cls: "pf-tl-row" });
			const bar = row.createDiv({ cls: `pf-tl-bar${b.clippedStart ? " is-clip-start" : ""}${b.clippedEnd ? " is-clip-end" : ""}`, attr: { title: "프로젝트 관리", role: "button", tabindex: "0" } });
			bar.style.left = `${(b.from / 12) * 100}%`;
			bar.style.width = `${((b.to - b.from) / 12) * 100}%`;
			bar.addEventListener("click", () => void this.openProject(p.id));
			bar.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); void this.openProject(p.id); } });
			const cover = this.coverUrl(p);
			if (cover) bar.createEl("img", { cls: "pf-tl-cover", attr: { src: cover, alt: "", loading: "lazy" } });
			const txt = bar.createDiv({ cls: "pf-tl-txt" });
			const name = txt.createDiv({ cls: "pf-tl-name" });
			name.createSpan({ cls: `pf-scope is-${p.scope === "회사" ? "work" : "personal"}`, text: p.scope });
			name.appendText(p.title);
			txt.createDiv({ cls: "pf-tl-result", text: p.result || "한 줄 결과 없음" });
			txt.createDiv({ cls: "pf-tl-dates", text: `${p.started ? dotDate(p.started) : "?"} ~ ${dotDate(p.completed)}` });
		}
	}

	private goYear(y: number): void {
		this.year = y;
		this.render();
		this.app.workspace.requestSaveLayout();
	}
}
