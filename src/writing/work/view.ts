/**
 * 작품 화면 (`mylogs-writing-work`) — a long piece of writing laid out like Scrivener:
 *
 *   바인더 (left)    원고 · 자료 · 휴지통 trees; drag to reorder and nest
 *   가운데           편집 (one document) · 코르크보드 (index cards) · 아웃라인 (table) · 이어 보기
 *                    (documents one after another), with an optional 참고 창 beside it
 *   인스펙터 (right) 개요 · 상태 · 라벨 · 키워드 · 목표 · 컴파일 포함 · 메모 · 스냅샷
 *
 * Writing itself goes to the focus mode (집중) like the 서재. 컴파일 makes a PDF (or markdown).
 * Files: work/model.ts.
 */

import { ItemView, MarkdownRenderer, Menu, Modal, moment, Notice, Platform, Setting, setIcon, type TAbstractFile, TFile, type ViewStateResult, type WorkspaceLeaf } from "obsidian";
import type MyLogsPlugin from "../../main.ts";
import { mountAppNav } from "../../ui/nav.ts";
import { tip } from "../../ui/tip.ts";
import { askForm, confirmDelete } from "../../ui/modals.ts";
import { countChars, fmtNum, UNTITLED } from "../model.ts";
import { type EditorDoc, type EditorIO, PieceEditor } from "../editor.ts";
import { FocusScene } from "../scene.ts";
import { focusBackgroundUrl, loadFocusPrefs, saveFocusPrefs } from "../focus-env.ts";
import { writingElement } from "../store.ts";
import type { FlywheelElement } from "../../flywheel/model.ts";
import { WRITING_CSS } from "../style.ts";
import { WORK_CSS } from "./style.ts";
import {
	type BNode,
	dailyNeeded,
	daysLeft,
	type FlatItem,
	flatten,
	labelColor,
	lineDiff,
	locate,
	type Loc,
	moveNode,
	PAGE_SIZES,
	PDF_FONTS,
	type Section,
	SECTIONS,
	STATUS_COLOR,
	STATUSES,
	type WorkDoc,
	writtenToday,
} from "./model.ts";
import {
	createDoc,
	createMapDoc,
	deleteSnapshot,
	type DocPatch,
	draftChars,
	emptyTrash,
	fileOf,
	listSnapshots,
	loadWork,
	readDoc,
	recordProgress,
	renameDoc,
	saveBinder,
	saveDoc,
	saveNotes,
	setDocMeta,
	setWorkMeta,
	type Snapshot,
	takeSnapshot,
	type Work,
} from "./store.ts";
import { canPdf, exportMarkdown, exportPdf } from "./compile.ts";
import { MindmapEditor } from "../../mindmap/editor.ts";
import { openMindmap } from "../../mindmap/view.ts";

export const VIEW_TYPE_WORK = "mylogs-writing-work";
export const VIEW_TYPE_WRITING_LIB = "mylogs-writing";

type Mode = "edit" | "cork" | "outline" | "scriv";
const MODES: [Mode, string, string, string][] = [
	["edit", "편집", "pen-line", "고른 문서 하나를 써요"],
	["cork", "코르크보드", "layout-grid", "장면을 카드로 보고 끌어서 순서를 바꿔요"],
	["outline", "아웃라인", "list-tree", "원고 전체를 표로 봐요 (개요 · 상태 · 글자 수)"],
	["scriv", "이어 보기", "rows-3", "고른 장의 문서들을 한 줄로 이어서 보고 고쳐요"],
];
const SECTION_LABEL: Record<Section, string> = { 원고: "원고", 자료: "자료", 휴지통: "휴지통" };
const SECTION_ICON: Record<Section, string> = { 원고: "book-open", 자료: "library", 휴지통: "trash-2" };
const SAVE_LOG_MS = 2500;

interface WorkViewState {
	hub?: string;
	sel?: string;
	mode?: Mode;
	binder?: boolean;
	insp?: boolean;
	ref?: string;
}

const today = () => moment().format("YYYY-MM-DD");
const docTitle = (d: WorkDoc | undefined, fallback = UNTITLED) => (d ? d.title || d.name : fallback) || UNTITLED;

function fileIcon(d: WorkDoc | undefined, hasChildren: boolean): string {
	if (!d) return "file-question";
	if (d.isMindmap) return "git-fork";
	if (!d.isMarkdown) return /\.(png|jpe?g|gif|webp|svg)$/i.test(d.path) ? "image" : /\.pdf$/i.test(d.path) ? "file-type" : "paperclip";
	return hasChildren ? "folder-open" : "file-text";
}

// ───────────────────────── view ─────────────────────────

export class WorkView extends ItemView {
	plugin: MyLogsPlugin;
	private hub = "";
	private w: Work | null = null;
	private element: FlywheelElement | null = null;
	private sel: string | null = null;
	private mode: Mode = "edit";
	private binderOpen = true;
	private inspOpen = true;
	private refPath: string | null = null;
	private collapsed = new Set<string>();
	/** Open editors by path (편집: one; 이어 보기: several). */
	private maps = new Map<string, { host: HTMLElement; ed: MindmapEditor; path: string }>();
	private editors = new Map<string, PieceEditor>();
	private scene: FocusScene | null = null;
	private styleEl: HTMLStyleElement | null = null;
	private reloadTimer: number | null = null;
	private logTimer: number | null = null;
	/** Draft total when the work was opened (이번 세션, first 분량 기록 line). */
	private openTotal = 0;
	private els: { top?: HTMLElement; binder?: HTMLElement; main?: HTMLElement; ref?: HTMLElement; insp?: HTMLElement; progress?: HTMLElement; center?: HTMLElement } = {};
	private drag: string | null = null;
	private loaded = false;

	private readonly io: EditorIO = {
		read: async (path) => this.editorDoc(await readDoc(this.app, path)),
		save: (path, body, title, expect) => saveDoc(this.app, path, body, title, expect),
		rename: (path, _date, title) => renameDoc(this.app, path, title),
	};

	constructor(leaf: WorkspaceLeaf, plugin: MyLogsPlugin) {
		super(leaf);
		this.plugin = plugin;
	}
	getViewType(): string {
		return VIEW_TYPE_WORK;
	}
	getDisplayText(): string {
		return this.w?.meta.title ?? "작품";
	}
	getIcon(): string {
		return "book-open";
	}
	renderedPaths(): string[] {
		return [this.sel ?? this.hub];
	}

	getState(): Record<string, unknown> {
		const s: WorkViewState = { hub: this.hub, mode: this.mode, binder: this.binderOpen, insp: this.inspOpen };
		if (this.sel) s.sel = this.sel;
		if (this.refPath) s.ref = this.refPath;
		return { ...super.getState(), ...s };
	}

	async setState(state: unknown, result: ViewStateResult): Promise<void> {
		const s = (state ?? {}) as WorkViewState;
		if (s.mode && MODES.some((m) => m[0] === s.mode)) this.mode = s.mode;
		if (typeof s.binder === "boolean") this.binderOpen = s.binder;
		if (typeof s.insp === "boolean") this.inspOpen = s.insp;
		this.refPath = typeof s.ref === "string" ? s.ref : null;
		if (typeof s.sel === "string") this.sel = s.sel;
		if (typeof s.hub === "string" && s.hub !== this.hub) {
			await this.closeEditors();
			this.hub = s.hub;
			this.collapsed = new Set(this.loadCollapsed());
			if (this.loaded) await this.firstLoad();
		}
		await super.setState(state, result);
	}

	async onOpen(): Promise<void> {
		this.styleEl = document.head.createEl("style", { attr: { id: "mylogs-writing-work-css" } });
		this.styleEl.textContent = WRITING_CSS + WORK_CSS;
		mountAppNav(this);
		const inWork = (p: string) => !!this.w && (p.startsWith(this.w.meta.folder + "/") || this.w.docs.has(p));
		const onFile = (f: TAbstractFile, kind: "modify" | "create" | "delete") => {
			if (!this.w || !(f instanceof TFile) || !inWork(f.path)) return;
			if (kind === "modify") {
				const ed = this.editors.get(f.path);
				if (ed) void this.checkExternal(ed, f);
				const maps = [...this.maps.values()].filter((m) => m.path === f.path);
				if (maps.length) void this.app.vault.read(f).then((text) => maps.forEach((m) => m.ed.load(text)));
			}
			if (kind === "delete") this.dropEditor(f.path);
			this.scheduleReload();
		};
		this.registerEvent(this.app.vault.on("modify", (f) => onFile(f, "modify")));
		this.registerEvent(this.app.vault.on("create", (f) => onFile(f, "create")));
		this.registerEvent(this.app.vault.on("delete", (f) => onFile(f, "delete")));
		this.registerEvent(
			this.app.vault.on("rename", (f, old) => {
				if (!this.w) return;
				this.renamed(old, f.path);
				if (inWork(f.path) || inWork(old)) this.scheduleReload();
			}),
		);
		this.registerDomEvent(this.containerEl, "keydown", (ev) => {
			if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === "s") {
				ev.preventDefault();
				for (const ed of this.editors.values()) void ed.flush();
			}
		});
		this.loaded = true;
		if (this.hub) await this.firstLoad();
		else this.render();
	}

	async onClose(): Promise<void> {
		this.scene?.destroy();
		this.scene = null;
		await this.closeEditors();
		this.closeMaps();
		await this.saveLog();
		this.styleEl?.remove();
		if (this.reloadTimer) window.clearTimeout(this.reloadTimer);
		if (this.logTimer) window.clearTimeout(this.logTimer);
	}

	private async firstLoad(): Promise<void> {
		this.element = await writingElement(this.plugin);
		await this.reload();
		if (this.w) {
			this.openTotal = draftChars(this.w);
			if (!this.sel || !this.w.docs.has(this.sel)) this.sel = flatten(this.w.binder.원고)[0]?.path ?? null;
			(this.leaf as unknown as { updateHeader?: () => void }).updateHeader?.();
		}
		this.render();
	}

	private async reload(): Promise<void> {
		try {
			this.w = await loadWork(this.app, this.hub);
		} catch (e) {
			new Notice(`작품을 읽지 못했어요: ${(e as Error).message}`);
		}
		// live text of open editors wins over the cached file
		if (this.w) for (const [p, ed] of this.editors) this.liveDoc(p, ed.body, ed.title);
	}

	private scheduleReload(): void {
		if (this.reloadTimer) window.clearTimeout(this.reloadTimer);
		this.reloadTimer = window.setTimeout(async () => {
			this.reloadTimer = null;
			await this.reload();
			this.refresh();
		}, 400);
	}

	/** Re-render what does not hold the user's typing. */
	private refresh(): void {
		if (!this.w) return this.render();
		if (this.sel && !this.w.docs.has(this.sel)) this.sel = null;
		this.renderBinder();
		this.renderProgress();
		const active = this.containerEl.ownerDocument.activeElement;
		if (this.els.insp && !this.els.insp.contains(active)) this.renderInspector();
		if ((this.mode === "cork" || this.mode === "outline") && this.els.main && !this.els.main.contains(active)) this.renderMain();
		// a live map is kept as is: moving it would end the node being typed
		else if (this.mode === "edit" && !this.scene && (!this.sel || (!this.editors.has(this.sel) && !this.maps.has(`main:${this.sel}`)))) this.renderMain();
		if (this.refPath && this.els.ref && !this.w.docs.has(this.refPath)) this.renderRef();
	}

	private async checkExternal(ed: PieceEditor, f: TFile): Promise<void> {
		const text = await this.app.vault.read(f);
		const d = this.editorDoc(await readDoc(this.app, f.path));
		if (d && this.editors.get(f.path) === ed) ed.external(d, text);
	}

	private editorDoc(d: WorkDoc | null): EditorDoc | null {
		if (!d) return null;
		const m = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2}))?/.exec(d.created);
		return { path: d.path, date: m?.[1] ?? "", time: m?.[2] ?? "", body: d.body, title: d.rawTitle };
	}

	private liveDoc(path: string, body: string, title: string): void {
		const d = this.w?.docs.get(path);
		if (!d) return;
		d.body = body;
		d.chars = countChars(body);
		if (title.trim()) d.title = title.trim();
	}

	// ─────────── editor host ───────────

	pieceSaved(_path: string): void {
		this.queueLog();
		this.scheduleReload();
	}

	pieceRenamed(old: string, next: string): void {
		this.renamed(old, next);
		this.app.workspace.requestSaveLayout();
		this.scheduleReload();
	}

	pieceTyping(path: string, body: string): void {
		const ed = this.editors.get(path);
		this.liveDoc(path, body, ed?.title ?? "");
		this.renderProgress();
		this.updateFocusNav();
		const row = this.els.binder?.querySelector<HTMLElement>(`[data-path="${CSS.escape(path)}"] .mlww-b-title`);
		if (row && ed) row.setText(ed.title.trim() || docTitle(this.w?.docs.get(path)));
	}

	remountEditor(): void {
		if (this.scene) return this.mountFocusEditor();
		if (this.mode === "edit" || this.mode === "scriv") this.renderMain();
	}

	private renamed(old: string, next: string): void {
		const ed = this.editors.get(old);
		if (ed) {
			ed.path = next;
			this.editors.delete(old);
			this.editors.set(next, ed);
		}
		if (this.sel === old) this.sel = next;
		if (this.refPath === old) this.refPath = next;
		if (this.collapsed.delete(old)) this.collapsed.add(next);
		const w = this.w;
		if (w) {
			const walk = (ns: BNode[]) => ns.forEach((n) => ((n.path = n.path === old ? next : n.path), walk(n.children)));
			for (const s of SECTIONS) walk(w.binder[s]);
			const d = w.docs.get(old);
			if (d) {
				w.docs.delete(old);
				d.path = next;
				w.docs.set(next, d);
			}
		}
	}

	private dropEditor(path: string): void {
		const ed = this.editors.get(path);
		if (!ed) return;
		ed.dispose();
		this.editors.delete(path);
		if (this.scene && this.sel === path) {
			this.scene.destroy();
			this.scene = null;
		}
	}

	private async closeEditors(): Promise<void> {
		for (const ed of this.editors.values()) {
			await ed.flush();
			await ed.commitTitle();
			ed.dispose();
		}
		this.editors.clear();
	}

	private conflictBlocks(): boolean {
		for (const ed of this.editors.values())
			if (ed.conflict) {
				new Notice("문서가 다른 곳에서 바뀌었어요. 편집 칸 위 막대에서 어느 쪽을 남길지 먼저 골라 주세요.");
				return true;
			}
		return false;
	}

	// ─────────── progress ───────────

	private todayWritten(total: number): number {
		const w = this.w!;
		return w.log.length ? writtenToday(w.log, today(), total) : Math.max(0, total - this.openTotal);
	}

	private queueLog(): void {
		if (this.logTimer) window.clearTimeout(this.logTimer);
		this.logTimer = window.setTimeout(() => void this.saveLog(), SAVE_LOG_MS);
	}

	private async saveLog(): Promise<void> {
		if (this.logTimer) window.clearTimeout(this.logTimer);
		this.logTimer = null;
		const w = this.w;
		if (!w) return;
		try {
			await recordProgress(this.app, w, draftChars(w), this.openTotal);
		} catch {
			/* the log is a convenience */
		}
	}

	private renderProgress(): void {
		const el = this.els.progress;
		const w = this.w;
		if (!el || !w) return;
		el.empty();
		const total = draftChars(w);
		const day = this.todayWritten(total);
		const session = Math.max(0, total - this.openTotal);
		const need = dailyNeeded(w.meta.target, total, today(), w.meta.deadline, day);
		const goal = need || w.meta.session;
		const t = el.createDiv({ cls: "mlww-prog-today" });
		t.createSpan({ cls: "mlww-prog-n", text: `오늘 ${fmtNum(day)}자` });
		if (goal) {
			t.createSpan({ cls: "mlw-faint", text: ` / ${fmtNum(goal)}` });
			const bar = el.createDiv({ cls: "mlww-bar" });
			bar.createDiv({ cls: `mlww-bar-fill${day >= goal ? " is-done" : ""}`, attr: { style: `width:${Math.min(100, (day / goal) * 100)}%` } });
		}
		if (w.meta.target) {
			const all = el.createDiv({ cls: "mlww-prog-all" });
			all.setText(`${fmtNum(total)} / ${fmtNum(w.meta.target)}자`);
		} else el.createDiv({ cls: "mlww-prog-all", text: `원고 ${fmtNum(total)}자` });
		const lines = [`원고 ${fmtNum(total)}자 (공백 제외)`, `오늘 ${fmtNum(day)}자 · 이번 세션 ${fmtNum(session)}자`];
		if (w.meta.target) lines.push(`작품 목표 ${fmtNum(w.meta.target)}자 · ${Math.floor((total / w.meta.target) * 100)}%`);
		if (w.meta.deadline) lines.push(`마감 ${w.meta.deadline} · ${daysLeft(today(), w.meta.deadline)}일 남음${need ? ` · 하루 ${fmtNum(need)}자씩` : ""}`);
		else if (w.meta.session) lines.push(`세션 목표 ${fmtNum(w.meta.session)}자`);
		lines.push("누르면 목표를 정해요");
		tip(el, lines.join("\n"));
	}

	// ─────────── actions ───────────

	private flat(section: Section = "원고"): FlatItem[] {
		return this.w ? flatten(this.w.binder[section]) : [];
	}

	async select(path: string | null, mode?: Mode): Promise<void> {
		if (path === this.sel && (!mode || mode === this.mode)) return;
		if (this.conflictBlocks()) return;
		if (this.scene) await this.exitFocus();
		await this.closeEditors();
		this.sel = path;
		if (mode) this.mode = mode;
		this.renderBody();
		this.app.workspace.requestSaveLayout();
	}

	private async setMode(m: Mode): Promise<void> {
		if (m === this.mode) return;
		if (this.conflictBlocks()) return;
		await this.closeEditors();
		this.mode = m;
		this.render();
		this.app.workspace.requestSaveLayout();
	}

	private async addDoc(loc: Loc, open = true): Promise<void> {
		const w = this.w;
		if (!w) return;
		try {
			for (const ed of this.editors.values()) await ed.flush();
			if (loc.parent) this.collapsed.delete(loc.parent);
			const path = await createDoc(this.app, w, "", loc);
			await this.reload();
			if (open) await this.select(path, this.mode === "outline" || this.mode === "cork" ? this.mode : "edit");
			else this.refresh();
			if (open && this.mode === "edit") window.setTimeout(() => this.containerEl.querySelector<HTMLTextAreaElement>(".mlww-main .mlw-title")?.focus(), 60);
		} catch (e) {
			new Notice(`문서를 만들지 못했어요: ${(e as Error).message}`);
		}
	}

	private async addMap(loc: Loc): Promise<void> {
		const w = this.w;
		if (!w) return;
		const v = await askForm(this.app, {
			title: "새 마인드맵",
			desc: "자료에 마인드맵을 하나 둬요. 인물 관계, 세계관, 줄거리 가지치기에 좋아요.",
			fields: [{ key: "title", label: "중심 주제", type: "text", value: "", placeholder: "예: 인물 관계" }],
			cta: "만들기",
			validate: (x) => (!x.title ? ["주제를 적어 주세요."] : []),
		});
		if (!v) return;
		try {
			if (loc.parent) this.collapsed.delete(loc.parent);
			const path = await createMapDoc(this.app, w, v.title, loc);
			await this.reload();
			await this.select(path, "edit");
		} catch (e) {
			new Notice(`마인드맵을 만들지 못했어요: ${(e as Error).message}`);
		}
	}

	private async openMapFull(path: string): Promise<void> {
		for (const m of this.maps.values()) m.ed.flush();
		await openMindmap(this.plugin, path, this.leaf, { label: this.w?.meta.title ?? "작품", type: VIEW_TYPE_WORK, state: this.getState() });
	}

	/**
	 * A live mind map in the edit area (`main`) or the reference pane (`ref`). The map outlives
	 * re-renders: its element is moved into the new container, so selection and zoom stay.
	 */
	private mountMap(box: HTMLElement, d: WorkDoc, slot: "main" | "ref"): void {
		const key = `${slot}:${d.path}`;
		for (const [k, m] of this.maps)
			if (k.startsWith(`${slot}:`) && k !== key) {
				m.ed.destroy();
				this.maps.delete(k);
			}
		const have = this.maps.get(key);
		if (have) {
			box.appendChild(have.host);
			return;
		}
		const host = box.createDiv({ cls: "mlww-map" });
		const path = d.path;
		const ed = new MindmapEditor(
			{
				app: this.app,
				fallbackTitle: () => d.name,
				backgroundUrl: (t) => focusBackgroundUrl(this.app, this.element, t),
				changed: (text) => void this.saveMap(path, text),
				toolbarStart: (bar) => {
					const t = bar.createSpan({ cls: "mlmm-title", text: docTitle(this.w?.docs.get(path) ?? d) });
					tip(t, path);
				},
				moreMenu: (m) => {
					m.addItem((i) => i.setTitle("크게 열기").setIcon("maximize-2").onClick(() => void this.openMapFull(path)));
					m.addItem((i) => i.setTitle("마크다운으로 열기").setIcon("file-text").onClick(() => void this.app.workspace.openLinkText(path, "", "tab")));
				},
			},
			host,
		);
		this.maps.set(key, { host, ed, path });
		const f = fileOf(this.app, path);
		if (f) void this.app.vault.read(f).then((text) => ed.load(text));
	}

	private async saveMap(path: string, text: string): Promise<void> {
		const f = fileOf(this.app, path);
		if (!f) return;
		await this.app.vault.process(f, () => text);
		const center = /^#\s+(.+)$/m.exec(text.replace(/^---\n[\s\S]*?\n---\n?/, ""))?.[1]?.trim();
		const d = this.w?.docs.get(path);
		if (d && center && center !== d.title) {
			d.title = center;
			this.renderBinder();
		}
		// the other pane showing the same map
		for (const m of this.maps.values()) if (m.path === path && m.ed.lastText !== text) m.ed.load(text);
	}

	private closeMaps(): void {
		for (const m of this.maps.values()) m.ed.destroy();
		this.maps.clear();
	}

	/** Where 「새 문서」 goes: after the selected one (same parent), else the end of 원고. */
	private nextLoc(asChild = false): Loc {
		const w = this.w!;
		const l = this.sel ? locate(w.binder, this.sel) : null;
		if (l && l.section !== "휴지통") {
			if (asChild) return { section: l.section, parent: l.node.path, index: l.node.children.length };
			return { section: l.section, parent: l.parent, index: l.index + 1 };
		}
		return { section: "원고", parent: null, index: w.binder.원고.length };
	}

	private async move(path: string, to: Loc): Promise<void> {
		const w = this.w;
		if (!w) return;
		if (!moveNode(w.binder, path, to)) return;
		if (to.parent) this.collapsed.delete(to.parent);
		this.renderBinder();
		if (this.mode === "cork" || this.mode === "outline") this.renderMain();
		try {
			await saveBinder(this.app, w.meta.path, w.binder);
		} catch (e) {
			new Notice(`바인더를 저장하지 못했어요: ${(e as Error).message}`);
		}
	}

	private async toTrash(path: string): Promise<void> {
		const w = this.w;
		if (!w) return;
		const l = locate(w.binder, path);
		if (!l || l.section === "휴지통") return;
		if (this.sel === path) {
			const flat = this.flat(l.section);
			const i = flat.findIndex((x) => x.path === path);
			const next = flat.slice(i + 1).find((x) => !this.isUnder(x.path, path)) ?? flat[i - 1];
			await this.select(next?.path ?? null);
		}
		await this.move(path, { section: "휴지통", parent: null, index: w.binder.휴지통.length });
		new Notice(`「${docTitle(w.docs.get(path))}」을 휴지통으로 옮겼어요. 파일은 그대로 있어요.`);
	}

	private isUnder(path: string, ancestor: string): boolean {
		const l = this.w ? locate(this.w.binder, ancestor) : null;
		const has = (ns: BNode[]): boolean => ns.some((n) => n.path === path || has(n.children));
		return !!l && has(l.node.children);
	}

	private async emptyTrash(): Promise<void> {
		const w = this.w;
		if (!w || !w.binder.휴지통.length) return;
		const paths = flatten(w.binder.휴지통).map((x) => x.path);
		const ans = await confirmDelete(this.app, { title: "휴지통 비우기", removes: paths, footer: "파일은 Obsidian 휴지통으로 가서 되살릴 수 있어요." });
		if (ans !== "delete") return;
		for (const p of paths) this.dropEditor(p);
		const n = await emptyTrash(this.app, w);
		new Notice(`${n}개 문서를 휴지통으로 보냈어요.`);
		await this.reload();
		this.render();
	}

	private async patchDoc(path: string, patch: DocPatch): Promise<void> {
		const d = this.w?.docs.get(path);
		if (d) Object.assign(d, patch.target === "" ? { ...patch, target: 0 } : patch);
		try {
			await setDocMeta(this.app, path, patch);
		} catch (e) {
			new Notice(`저장하지 못했어요: ${(e as Error).message}`);
		}
	}

	private async renameAsk(path: string): Promise<void> {
		const d = this.w?.docs.get(path);
		if (!d || !d.isMarkdown) return;
		const v = await askForm(this.app, { title: "이름 바꾸기", fields: [{ key: "t", label: "제목", type: "text", value: d.rawTitle || d.name }], cta: "바꾸기" });
		if (!v) return;
		const ed = this.editors.get(path);
		if (ed) {
			ed.title = v.t;
			await ed.flush(true);
			await ed.commitTitle();
			this.remountEditor();
			return;
		}
		await setDocMeta(this.app, path, { title: v.t });
		const next = await renameDoc(this.app, path, v.t);
		if (next !== path) this.renamed(path, next);
		this.scheduleReload();
	}

	private docMenu(ev: MouseEvent, path: string): void {
		const w = this.w;
		if (!w) return;
		const d = w.docs.get(path);
		const l = locate(w.binder, path);
		const m = new Menu();
		if (d?.isMarkdown) m.addItem((i) => i.setTitle("편집").setIcon("pen-line").onClick(() => void this.select(path, "edit")));
		if (d?.isMindmap) {
			m.addItem((i) => i.setTitle("마인드맵 고치기").setIcon("git-fork").onClick(() => void this.select(path, "edit")));
			m.addItem((i) => i.setTitle("마인드맵 크게 열기").setIcon("maximize-2").onClick(() => void this.openMapFull(path)));
		}
		m.addItem((i) => i.setTitle("참고 창에 열기").setIcon("columns-2").onClick(() => this.openRef(path)));
		if (l && l.section !== "휴지통") {
			m.addSeparator();
			m.addItem((i) => i.setTitle("아래에 새 문서").setIcon("file-plus").onClick(() => void this.addDoc({ section: l.section, parent: l.parent, index: l.index + 1 })));
			m.addItem((i) => i.setTitle("안에 새 문서").setIcon("folder-plus").onClick(() => void this.addDoc({ section: l.section, parent: path, index: l.node.children.length })));
			if (l.section === "자료") m.addItem((i) => i.setTitle("아래에 새 마인드맵").setIcon("git-fork").onClick(() => void this.addMap({ section: l.section, parent: l.parent, index: l.index + 1 })));
		}
		if (d?.isMarkdown) {
			m.addSeparator();
			m.addItem((i) => i.setTitle("이름 바꾸기").setIcon("text-cursor-input").onClick(() => void this.renameAsk(path)));
			for (const s of STATUSES)
				m.addItem((i) =>
					i
						.setTitle(`상태: ${s}`)
						.setChecked(d.status === s)
						.onClick(() => void this.patchDoc(path, { status: d.status === s ? "" : s }).then(() => this.refreshAll())),
				);
			if (l?.section === "원고") m.addItem((i) => i.setTitle("컴파일에 넣기").setChecked(d.compile).onClick(() => void this.patchDoc(path, { compile: !d.compile }).then(() => this.refreshAll())));
		}
		m.addSeparator();
		m.addItem((i) => i.setTitle("마크다운 파일로 열기").setIcon("file-text").onClick(() => void this.app.workspace.openLinkText(path, "", "tab")));
		if (l?.section === "휴지통") {
			m.addItem((i) => i.setTitle("원고로 되돌리기").setIcon("undo-2").onClick(() => void this.move(path, { section: "원고", parent: null, index: w.binder.원고.length })));
		} else m.addItem((i) => i.setTitle("휴지통으로").setIcon("trash-2").setWarning(true).onClick(() => void this.toTrash(path)));
		m.showAtMouseEvent(ev);
	}

	private refreshAll(): void {
		this.renderBinder();
		this.renderInspector();
		if (this.mode === "cork" || this.mode === "outline") this.renderMain();
	}

	private async settings(): Promise<void> {
		const w = this.w;
		if (!w) return;
		const v = await askForm(this.app, {
			title: "작품 정보와 목표",
			fields: [
				{ key: "title", label: "제목", type: "text", value: w.meta.title },
				{ key: "author", label: "지은이", type: "text", value: w.meta.author, desc: "PDF 표지에 나와요" },
				{ key: "status", label: "상태", type: "select", value: w.meta.status, options: ["구상 중", "쓰는 중", "퇴고 중", "완성", "쉼"].map((x) => [x, x]) },
				{ key: "target", label: "작품 목표 (글자 수)", type: "text", value: w.meta.target ? String(w.meta.target) : "", placeholder: "예: 80000", desc: "공백을 뺀 글자 수" },
				{ key: "deadline", label: "마감일", type: "date", value: w.meta.deadline, desc: "정하면 하루에 몇 자씩 쓰면 되는지 보여 줘요" },
				{ key: "session", label: "하루 목표 (글자 수)", type: "text", value: w.meta.session ? String(w.meta.session) : "", desc: "마감일이 없을 때 오늘 목표로 써요" },
			],
			validate: (x) => [x.target && !/^\d[\d,]*$/.test(x.target) ? "작품 목표는 숫자로 적어 주세요." : "", x.session && !/^\d[\d,]*$/.test(x.session) ? "하루 목표는 숫자로 적어 주세요." : ""].filter(Boolean),
		});
		if (!v) return;
		const n = (s: string) => (s ? Number(s.replace(/,/g, "")) : "");
		await setWorkMeta(this.app, w.meta.path, { title: v.title || w.meta.title, author: v.author, status: v.status, target: n(v.target), deadline: v.deadline, session: n(v.session) });
		await this.reload();
		(this.leaf as unknown as { updateHeader?: () => void }).updateHeader?.();
		this.render();
	}

	private async backToLibrary(): Promise<void> {
		if (this.conflictBlocks()) return;
		if (this.scene) await this.exitFocus();
		await this.closeEditors();
		await this.saveLog();
		await this.leaf.setViewState({ type: VIEW_TYPE_WRITING_LIB, state: { screen: "library", lib: "works" }, active: true });
	}

	// ─────────── render ───────────

	private render(): void {
		const root = this.contentEl;
		root.empty();
		root.addClass("mlw", "mlww");
		root.toggleClass("is-mobile", Platform.isMobile);
		this.els = {};
		if (!this.w) {
			const box = root.createDiv({ cls: "mlw-empty" });
			box.createEl("p", { text: this.hub ? "작품 파일을 찾지 못했어요." : "열 작품이 없어요." });
			const b = box.createEl("button", { text: "서재로", attr: { type: "button" } });
			b.addEventListener("click", () => void this.backToLibrary());
			return;
		}
		this.renderTop(root);
		const body = root.createDiv({ cls: "mlww-body" });
		this.els.center = body;
		this.renderBody();
	}

	private renderTop(root: HTMLElement): void {
		const w = this.w!;
		const top = root.createDiv({ cls: "mlww-top" });
		this.els.top = top;
		const back = top.createEl("button", { cls: "mlw-back", attr: { type: "button" } });
		setIcon(back.createSpan({ cls: "mlw-ic" }), "arrow-left");
		back.appendText("서재");
		back.addEventListener("click", () => void this.backToLibrary());
		const bt = top.createEl("button", { cls: "clickable-icon", attr: { type: "button", "aria-label": this.binderOpen ? "바인더 닫기" : "바인더 열기" } });
		setIcon(bt, this.binderOpen ? "panel-left-close" : "panel-left-open");
		bt.addEventListener("click", () => {
			this.binderOpen = !this.binderOpen;
			this.render();
			this.app.workspace.requestSaveLayout();
		});
		const title = top.createDiv({ cls: "mlww-title", text: w.meta.title, attr: { role: "button", tabindex: "0" } });
		tip(title, "작품 정보와 목표");
		title.addEventListener("click", () => void this.settings());

		const seg = top.createDiv({ cls: "mlw-seg mlww-modes", attr: { role: "tablist" } });
		for (const [m, label, icon, desc] of MODES) {
			const b = seg.createEl("button", { cls: `mlw-seg-btn${this.mode === m ? " is-on" : ""}`, attr: { type: "button", role: "tab", "aria-selected": String(this.mode === m) } });
			setIcon(b.createSpan({ cls: "mlw-ic" }), icon);
			b.createSpan({ cls: "mlww-mode-label", text: label });
			tip(b, desc);
			b.addEventListener("click", () => void this.setMode(m));
		}
		top.createDiv({ cls: "mlw-spacer" });
		const prog = top.createDiv({ cls: "mlww-prog", attr: { role: "button", tabindex: "0" } });
		prog.addEventListener("click", () => void this.settings());
		this.els.progress = prog;
		this.renderProgress();

		const focus = top.createEl("button", { cls: "mlw-focus-btn", attr: { type: "button" } });
		setIcon(focus.createSpan({ cls: "mlw-ic" }), "maximize-2");
		focus.appendText("집중");
		tip(focus, "고른 문서를 풍경 속 엽서에서 써요. 다음 장면으로 바로 넘어갈 수 있어요.");
		focus.addEventListener("click", () => void this.enterFocus(focus));
		const comp = top.createEl("button", { cls: "mlww-compile", attr: { type: "button" } });
		setIcon(comp.createSpan({ cls: "mlw-ic" }), "book-down");
		comp.appendText("컴파일");
		tip(comp, "원고를 한 권의 PDF로 엮어요 (마크다운도 돼요)");
		comp.addEventListener("click", () => void this.compile());
		const ins = top.createEl("button", { cls: "clickable-icon", attr: { type: "button", "aria-label": this.inspOpen ? "인스펙터 닫기" : "인스펙터 열기" } });
		setIcon(ins, this.inspOpen ? "panel-right-close" : "panel-right-open");
		ins.addEventListener("click", () => {
			this.inspOpen = !this.inspOpen;
			this.render();
			this.app.workspace.requestSaveLayout();
		});
		const more = top.createEl("button", { cls: "clickable-icon", attr: { type: "button", "aria-label": "더 보기" } });
		setIcon(more, "more-horizontal");
		more.addEventListener("click", (ev) => {
			const m = new Menu();
			m.addItem((i) => i.setTitle("작품 정보와 목표").setIcon("target").onClick(() => void this.settings()));
			m.addItem((i) => i.setTitle("참고 창").setIcon("columns-2").setChecked(!!this.refPath).onClick(() => (this.refPath ? this.closeRef() : this.openRef(this.firstRefCandidate()))));
			m.addSeparator();
			m.addItem((i) => i.setTitle("작품 허브 파일 열기").setIcon("file-text").onClick(() => void this.app.workspace.openLinkText(w.meta.path, "", "tab")));
			m.addItem((i) => i.setTitle("분량 기록 보기").setIcon("bar-chart-3").onClick(() => this.showLog()));
			m.showAtMouseEvent(ev);
		});
	}

	private renderBody(): void {
		const body = this.els.center;
		if (!body) return;
		body.empty();
		body.toggleClass("no-binder", !this.binderOpen);
		body.toggleClass("no-insp", !this.inspOpen);
		this.els.binder = this.binderOpen ? body.createDiv({ cls: "mlww-binder" }) : undefined;
		const mid = body.createDiv({ cls: `mlww-mid${this.refPath ? " has-ref" : ""}` });
		this.els.main = mid.createDiv({ cls: `mlww-main is-${this.mode}` });
		this.els.ref = this.refPath ? mid.createDiv({ cls: "mlww-ref" }) : undefined;
		this.els.insp = this.inspOpen ? body.createDiv({ cls: "mlww-insp" }) : undefined;
		this.renderBinder();
		this.renderMain();
		this.renderRef();
		this.renderInspector();
		// top bar mode buttons reflect the mode
		this.els.top?.querySelectorAll(".mlww-modes .mlw-seg-btn").forEach((b, i) => b.toggleClass("is-on", MODES[i][0] === this.mode));
	}

	// ─────────── binder ───────────

	private loadCollapsed(): string[] {
		const raw = this.app.loadLocalStorage(`mylogs-work-collapsed:${this.hub}`) as unknown;
		try {
			const v = typeof raw === "string" ? JSON.parse(raw) : raw;
			return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
		} catch {
			return [];
		}
	}

	private saveCollapsed(): void {
		this.app.saveLocalStorage(`mylogs-work-collapsed:${this.hub}`, JSON.stringify([...this.collapsed]));
	}

	private renderBinder(): void {
		const el = this.els.binder;
		const w = this.w;
		if (!el || !w) return;
		const scroll = el.scrollTop;
		el.empty();
		for (const s of SECTIONS) {
			if (s === "휴지통" && !w.binder.휴지통.length) continue;
			const sec = el.createDiv({ cls: `mlww-b-sec is-${s}` });
			const h = sec.createDiv({ cls: "mlww-b-h" });
			setIcon(h.createSpan({ cls: "mlw-ic" }), SECTION_ICON[s]);
			h.createSpan({ cls: "mlww-b-h-label", text: SECTION_LABEL[s] });
			const n = flatten(w.binder[s]).length;
			if (s === "원고") h.createSpan({ cls: "mlww-b-count", text: `${n}` });
			if (s !== "휴지통") {
				const add = h.createEl("button", { cls: "clickable-icon mlww-b-add", attr: { type: "button", "aria-label": s === "원고" ? "새 문서" : "새 자료 노트" } });
				setIcon(add, "plus");
				add.addEventListener("click", (e) => {
					e.stopPropagation();
					const loc = { section: s, parent: null, index: w.binder[s].length };
					if (s !== "자료") return void this.addDoc(loc);
					const m = new Menu();
					m.addItem((i) => i.setTitle("새 자료 노트").setIcon("file-plus").onClick(() => void this.addDoc(loc)));
					m.addItem((i) => i.setTitle("새 마인드맵").setIcon("git-fork").onClick(() => void this.addMap(loc)));
					m.showAtMouseEvent(e);
				});
			} else {
				const clear = h.createEl("button", { cls: "mlww-b-clear", text: "비우기", attr: { type: "button" } });
				clear.addEventListener("click", () => void this.emptyTrash());
			}
			// drop on the header → end of the section
			this.dropTarget(h, () => ({ section: s, parent: null, index: w.binder[s].length }));
			const tree = sec.createDiv({ cls: "mlww-b-tree" });
			this.renderNodes(tree, w.binder[s], s, null, 0);
			if (s === "원고" && !w.binder.원고.length) {
				const e = tree.createDiv({ cls: "mlww-b-empty", text: "＋ 첫 문서 만들기", attr: { role: "button" } });
				e.addEventListener("click", () => void this.addDoc({ section: "원고", parent: null, index: 0 }));
			}
		}
		el.scrollTop = scroll;
	}

	private renderNodes(tree: HTMLElement, nodes: BNode[], section: Section, parent: string | null, depth: number): void {
		const w = this.w!;
		nodes.forEach((n, index) => {
			const d = w.docs.get(n.path);
			const has = n.children.length > 0;
			const open = !this.collapsed.has(n.path);
			const row = tree.createDiv({
				cls: `mlww-b-row${n.path === this.sel ? " is-sel" : ""}${d && !d.compile && section === "원고" && d.isMarkdown ? " is-excluded" : ""}`,
				attr: { "data-path": n.path, draggable: "true", role: "treeitem", tabindex: "0", "aria-expanded": has ? String(open) : "" },
			});
			row.style.paddingLeft = `${6 + depth * 16}px`;
			const tw = row.createSpan({ cls: `mlww-b-twisty${has ? "" : " is-leaf"}` });
			if (has) {
				setIcon(tw, open ? "chevron-down" : "chevron-right");
				tw.addEventListener("click", (e) => {
					e.stopPropagation();
					if (open) this.collapsed.add(n.path);
					else this.collapsed.delete(n.path);
					this.saveCollapsed();
					this.renderBinder();
				});
			}
			setIcon(row.createSpan({ cls: "mlww-b-icon" }), fileIcon(d, has));
			const live = this.editors.get(n.path)?.title.trim();
			row.createSpan({ cls: `mlww-b-title${d?.title || live ? "" : " is-untitled"}`, text: live || docTitle(d) });
			if (d?.label) row.createSpan({ cls: "mlww-b-label", attr: { "data-color": labelColor(d.label) } });
			if (d?.status) row.createSpan({ cls: "mlww-b-status", attr: { "data-color": STATUS_COLOR[d.status] ?? "" } });
			if (d?.isMarkdown && section === "원고") row.createSpan({ cls: "mlww-b-n", text: d.chars ? fmtNum(d.chars) : "" });
			tip(row, `${docTitle(d)}${d?.synopsis ? `\n${d.synopsis}` : ""}${d?.isMarkdown ? `\n${fmtNum(d.chars)}자${d.status ? ` · ${d.status}` : ""}${d.label ? ` · ${d.label}` : ""}` : ""}`);
			row.addEventListener("click", () => {
				if (d?.isMindmap) void this.select(n.path, "edit");
				else if (d && !d.isMarkdown) this.openRef(n.path);
				else void this.select(n.path);
			});
			row.addEventListener("dblclick", () => {
				if (d?.isMarkdown && this.mode !== "edit") void this.select(n.path, "edit");
			});
			row.addEventListener("contextmenu", (e) => {
				e.preventDefault();
				this.docMenu(e, n.path);
			});
			row.addEventListener("keydown", (e) => {
				if (e.key === "Enter") void this.select(n.path);
				if (e.key === "ArrowDown" || e.key === "ArrowUp") {
					e.preventDefault();
					const rows = [...(this.els.binder?.querySelectorAll<HTMLElement>(".mlww-b-row") ?? [])];
					const i = rows.indexOf(row);
					rows[e.key === "ArrowDown" ? i + 1 : i - 1]?.focus();
				}
			});
			// drag & drop: before / inside / after
			row.addEventListener("dragstart", (e) => {
				this.drag = n.path;
				e.dataTransfer?.setData("text/plain", n.path);
				if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
				row.addClass("is-dragging");
			});
			row.addEventListener("dragend", () => {
				this.drag = null;
				row.removeClass("is-dragging");
				this.els.binder?.querySelectorAll(".drop-before,.drop-after,.drop-in").forEach((x) => x.removeClass("drop-before", "drop-after", "drop-in"));
			});
			const zone = (e: DragEvent): "before" | "after" | "in" => {
				const r = row.getBoundingClientRect();
				const y = (e.clientY - r.top) / r.height;
				if (section === "휴지통") return y < 0.5 ? "before" : "after";
				return y < 0.28 ? "before" : y > 0.72 ? (has && open ? "in" : "after") : "in";
			};
			row.addEventListener("dragover", (e) => {
				if (!this.drag || this.drag === n.path || this.isUnder(n.path, this.drag)) return;
				e.preventDefault();
				const z = zone(e);
				row.toggleClass("drop-before", z === "before");
				row.toggleClass("drop-after", z === "after");
				row.toggleClass("drop-in", z === "in");
			});
			row.addEventListener("dragleave", () => row.removeClass("drop-before", "drop-after", "drop-in"));
			row.addEventListener("drop", (e) => {
				const from = this.drag;
				if (!from || from === n.path || this.isUnder(n.path, from)) return;
				e.preventDefault();
				const z = zone(e);
				row.removeClass("drop-before", "drop-after", "drop-in");
				const to: Loc = z === "in" ? { section, parent: n.path, index: n.children.length } : { section, parent, index: z === "before" ? index : index + 1 };
				void this.move(from, to);
			});
			if (has && open) this.renderNodes(tree, n.children, section, n.path, depth + 1);
		});
	}

	private dropTarget(el: HTMLElement, loc: () => Loc): void {
		el.addEventListener("dragover", (e) => {
			if (!this.drag) return;
			e.preventDefault();
			el.addClass("drop-in");
		});
		el.addEventListener("dragleave", () => el.removeClass("drop-in"));
		el.addEventListener("drop", (e) => {
			el.removeClass("drop-in");
			if (!this.drag) return;
			e.preventDefault();
			void this.move(this.drag, loc());
		});
	}

	// ─────────── main area ───────────

	/** The container the corkboard and 이어 보기 show: the selection when it has children, else its parent. */
	private container(): { section: Section; parent: string | null; nodes: BNode[]; title: string; self: string | null } {
		const w = this.w!;
		const l = this.sel ? locate(w.binder, this.sel) : null;
		if (l && l.node.children.length) return { section: l.section, parent: l.node.path, nodes: l.node.children, title: docTitle(w.docs.get(l.node.path)), self: l.node.path };
		if (l && l.parent) {
			const p = locate(w.binder, l.parent)!;
			return { section: l.section, parent: l.parent, nodes: p.node.children, title: docTitle(w.docs.get(l.parent)), self: l.parent };
		}
		const section = l?.section ?? "원고";
		return { section, parent: null, nodes: w.binder[section], title: SECTION_LABEL[section], self: null };
	}

	private renderMain(): void {
		const el = this.els.main;
		if (!el || !this.w) return;
		const scroll = el.scrollTop;
		el.empty();
		if (this.mode === "edit") this.renderEdit(el);
		else if (this.mode === "cork") this.renderCork(el);
		else if (this.mode === "outline") this.renderOutline(el);
		else this.renderScriv(el);
		if (this.mode !== "edit") el.scrollTop = scroll;
	}

	private editorFor(d: WorkDoc, opts: ConstructorParameters<typeof PieceEditor>[3] = {}): PieceEditor | null {
		let ed = this.editors.get(d.path);
		if (ed) return ed;
		const doc = this.editorDoc(d);
		if (!doc) return null;
		ed = new PieceEditor(this, this.io, doc, opts);
		this.editors.set(d.path, ed);
		return ed;
	}

	private crumbs(path: string): string {
		const w = this.w!;
		const out: string[] = [];
		let l = locate(w.binder, path);
		while (l?.parent) {
			out.unshift(docTitle(w.docs.get(l.parent)));
			l = locate(w.binder, l.parent);
		}
		if (l) out.unshift(SECTION_LABEL[l.section]);
		return out.join(" › ");
	}

	private renderEdit(el: HTMLElement): void {
		const w = this.w!;
		const d = this.sel ? w.docs.get(this.sel) : undefined;
		if (!d) {
			const e = el.createDiv({ cls: "mlw-empty" });
			e.createEl("p", { text: "왼쪽 바인더에서 문서를 고르세요." });
			const b = e.createEl("button", { cls: "mod-cta", text: "새 문서", attr: { type: "button" } });
			b.addEventListener("click", () => void this.addDoc(this.nextLoc()));
			return;
		}
		if (d.isMindmap) return this.mountMap(el.createDiv({ cls: "mlww-mapbox" }), d, "main");
		if (!d.isMarkdown) return this.renderFilePreview(el.createDiv({ cls: "mlww-filebox" }), d);
		const col = el.createDiv({ cls: "mlw-col mlww-col" });
		const c = this.crumbs(d.path);
		const ed = this.editorFor(d, { meta: c, placeholder: "이 장면을 써 보세요." });
		ed?.mount(col);
		if (ed && d.target) this.docTargetBar(col, d);
		this.editNav(el, d.path);
	}

	private docTargetBar(col: HTMLElement, d: WorkDoc): void {
		const meta = col.querySelector(".mlw-meta");
		if (!meta) return;
		const t = meta.createSpan({ cls: "mlww-doc-target" });
		const fill = () => {
			t.empty();
			const pct = Math.min(100, (d.chars / d.target) * 100);
			const bar = t.createSpan({ cls: "mlww-bar is-mini" });
			bar.createSpan({ cls: `mlww-bar-fill${d.chars >= d.target ? " is-done" : ""}`, attr: { style: `width:${pct}%` } });
			t.createSpan({ text: `목표 ${fmtNum(d.target)}자` });
		};
		fill();
	}

	/** ← 이전 · 다음 → under the editor. */
	private editNav(el: HTMLElement, path: string): void {
		const flat = this.flat("원고").filter((x) => this.w!.docs.get(x.path)?.isMarkdown);
		const i = flat.findIndex((x) => x.path === path);
		if (i < 0) return;
		const nav = el.createDiv({ cls: "mlww-editnav" });
		const prev = flat[i - 1];
		const next = flat[i + 1];
		if (prev) {
			const b = nav.createEl("button", { cls: "mlww-navbtn", attr: { type: "button" } });
			setIcon(b.createSpan({ cls: "mlw-ic" }), "arrow-left");
			b.appendText(docTitle(this.w!.docs.get(prev.path)));
			b.addEventListener("click", () => void this.select(prev.path));
		}
		nav.createDiv({ cls: "mlw-spacer" });
		const add = nav.createEl("button", { cls: "mlww-navbtn", attr: { type: "button" } });
		setIcon(add.createSpan({ cls: "mlw-ic" }), "plus");
		add.appendText("다음 장면 만들기");
		add.addEventListener("click", () => void this.addDoc(this.nextLoc()));
		if (next) {
			const b = nav.createEl("button", { cls: "mlww-navbtn", attr: { type: "button" } });
			b.appendText(docTitle(this.w!.docs.get(next.path)));
			setIcon(b.createSpan({ cls: "mlw-ic" }), "arrow-right");
			b.addEventListener("click", () => void this.select(next.path));
		}
	}

	private renderFilePreview(el: HTMLElement, d: WorkDoc): void {
		const f = fileOf(this.app, d.path);
		if (!f) return;
		const url = this.app.vault.getResourcePath(f);
		if (/\.(png|jpe?g|gif|webp|svg|avif)$/i.test(f.path)) el.createEl("img", { cls: "mlww-img", attr: { src: url, alt: f.name } });
		else if (/\.pdf$/i.test(f.path)) el.createEl("iframe", { cls: "mlww-pdf", attr: { src: url } });
		else {
			const b = el.createEl("button", { text: `${f.name} 열기`, attr: { type: "button" } });
			b.addEventListener("click", () => void this.app.workspace.openLinkText(f.path, "", "tab"));
		}
	}

	// 코르크보드
	private renderCork(el: HTMLElement): void {
		const w = this.w!;
		const c = this.container();
		const head = el.createDiv({ cls: "mlww-cork-h" });
		head.createSpan({ cls: "mlww-cork-title", text: c.title });
		head.createSpan({ cls: "mlw-faint", text: `카드 ${c.nodes.length}장 · ${fmtNum(c.nodes.reduce((n, x) => n + (w.docs.get(x.path)?.chars ?? 0), 0))}자` });
		if (c.self) {
			const up = head.createEl("button", { cls: "mlww-navbtn", attr: { type: "button" } });
			setIcon(up.createSpan({ cls: "mlw-ic" }), "corner-left-up");
			up.appendText("위로");
			up.addEventListener("click", () => void this.select(locate(w.binder, c.self!)?.parent ?? null));
		}
		const grid = el.createDiv({ cls: "mlww-cards" });
		c.nodes.forEach((n, index) => {
			const d = w.docs.get(n.path);
			const card = grid.createDiv({ cls: `mlww-card${n.path === this.sel ? " is-sel" : ""}`, attr: { draggable: "true", tabindex: "0", "data-path": n.path } });
			if (d?.label) card.createDiv({ cls: "mlww-card-label", attr: { "data-color": labelColor(d.label) } });
			const top = card.createDiv({ cls: "mlww-card-top" });
			setIcon(top.createSpan({ cls: "mlww-card-ic" }), fileIcon(d, n.children.length > 0));
			top.createSpan({ cls: `mlww-card-title${d?.title ? "" : " is-untitled"}`, text: docTitle(d) });
			const syn = card.createEl("textarea", { cls: "mlww-card-syn", attr: { placeholder: d?.isMarkdown ? (d.body ? "" : "개요를 적어 보세요") : "", rows: "5", spellcheck: "false" } });
			syn.value = d?.synopsis ?? "";
			if (!d?.synopsis && d?.body) syn.setAttr("placeholder", d.body.replace(/\s+/g, " ").slice(0, 140));
			syn.disabled = !d?.isMarkdown;
			syn.addEventListener("click", (e) => e.stopPropagation());
			syn.addEventListener("blur", () => {
				if (d && syn.value.trim() !== d.synopsis) void this.patchDoc(n.path, { synopsis: syn.value.trim() }).then(() => this.renderInspector());
			});
			const foot = card.createDiv({ cls: "mlww-card-foot" });
			if (d?.status) foot.createSpan({ cls: "mlww-pill", text: d.status, attr: { "data-color": STATUS_COLOR[d.status] ?? "" } });
			if (d?.label) foot.createSpan({ cls: "mlww-card-lab", text: d.label });
			foot.createDiv({ cls: "mlw-spacer" });
			if (n.children.length) foot.createSpan({ cls: "mlw-faint", text: `${n.children.length}장 ·` });
			if (d?.isMarkdown) foot.createSpan({ cls: "mlw-faint", text: `${fmtNum(d.chars)}자` });
			card.addEventListener("click", () => {
				this.sel = n.path;
				grid.querySelectorAll(".mlww-card").forEach((x) => x.toggleClass("is-sel", x === card));
				this.renderBinder();
				this.renderInspector();
				this.app.workspace.requestSaveLayout();
			});
			card.addEventListener("dblclick", () => {
				if (n.children.length) void this.select(n.path);
				else if (d?.isMarkdown) void this.select(n.path, "edit");
				else if (d) this.openRef(n.path);
			});
			card.addEventListener("contextmenu", (e) => {
				e.preventDefault();
				this.docMenu(e, n.path);
			});
			card.addEventListener("dragstart", (e) => {
				this.drag = n.path;
				e.dataTransfer?.setData("text/plain", n.path);
				card.addClass("is-dragging");
			});
			card.addEventListener("dragend", () => {
				this.drag = null;
				card.removeClass("is-dragging");
				grid.querySelectorAll(".drop-before,.drop-after").forEach((x) => x.removeClass("drop-before", "drop-after"));
			});
			const side = (e: DragEvent) => {
				const r = card.getBoundingClientRect();
				return e.clientX - r.left < r.width / 2 ? "before" : "after";
			};
			card.addEventListener("dragover", (e) => {
				if (!this.drag || this.drag === n.path) return;
				e.preventDefault();
				const s = side(e);
				card.toggleClass("drop-before", s === "before");
				card.toggleClass("drop-after", s === "after");
			});
			card.addEventListener("dragleave", () => card.removeClass("drop-before", "drop-after"));
			card.addEventListener("drop", (e) => {
				const from = this.drag;
				if (!from || from === n.path) return;
				e.preventDefault();
				card.removeClass("drop-before", "drop-after");
				void this.move(from, { section: c.section, parent: c.parent, index: side(e) === "before" ? index : index + 1 });
			});
		});
		if (c.section !== "휴지통") {
			const add = grid.createDiv({ cls: "mlww-card is-add", attr: { role: "button", tabindex: "0" } });
			setIcon(add.createSpan({ cls: "mlw-ic" }), "plus");
			add.createSpan({ text: "카드 추가" });
			add.addEventListener("click", () => void this.addDoc({ section: c.section, parent: c.parent, index: c.nodes.length }, false).then(() => this.renderMain()));
		}
	}

	// 아웃라인
	private renderOutline(el: HTMLElement): void {
		const w = this.w!;
		const table = el.createEl("table", { cls: "mlww-ol" });
		const hr = table.createEl("thead").createEl("tr");
		for (const [t, cls] of [
			["제목", "c-title"],
			["개요", "c-syn"],
			["상태", "c-st"],
			["라벨", "c-lab"],
			["글자 수", "c-n"],
			["목표", "c-tg"],
			["컴파일", "c-cp"],
		])
			hr.createEl("th", { cls, text: t });
		const tb = table.createEl("tbody");
		const items = this.flat("원고");
		let total = 0;
		for (const it of items) {
			const d = w.docs.get(it.path);
			if (!d) continue;
			total += d.chars;
			const tr = tb.createEl("tr", { cls: `${it.path === this.sel ? "is-sel" : ""}${d.compile ? "" : " is-excluded"}`, attr: { "data-path": it.path } });
			const tt = tr.createEl("td", { cls: "c-title" });
			tt.style.paddingLeft = `${8 + it.depth * 18}px`;
			setIcon(tt.createSpan({ cls: "mlww-b-icon" }), fileIcon(d, it.hasChildren));
			const a = tt.createSpan({ cls: `mlww-ol-title${d.title ? "" : " is-untitled"}`, text: docTitle(d), attr: { role: "button", tabindex: "0" } });
			a.addEventListener("click", () => void this.select(it.path, "edit"));
			const syn = tr.createEl("td", { cls: "c-syn" });
			const sIn = syn.createEl("textarea", { cls: "mlww-ol-syn", attr: { rows: "1", placeholder: "—", spellcheck: "false" } });
			sIn.value = d.synopsis;
			sIn.disabled = !d.isMarkdown;
			sIn.addEventListener("blur", () => {
				if (sIn.value.trim() !== d.synopsis) void this.patchDoc(it.path, { synopsis: sIn.value.trim() }).then(() => this.renderInspector());
			});
			const st = tr.createEl("td", { cls: "c-st" });
			const pill = st.createSpan({ cls: `mlww-pill${d.status ? "" : " is-empty"}`, text: d.status || "—", attr: { "data-color": STATUS_COLOR[d.status] ?? "", role: "button" } });
			pill.addEventListener("click", (e) => this.statusMenu(e, d));
			const lab = tr.createEl("td", { cls: "c-lab" });
			const lp = lab.createSpan({ cls: "mlww-lab", attr: { role: "button" } });
			if (d.label) lp.createSpan({ cls: "mlww-b-label", attr: { "data-color": labelColor(d.label) } });
			lp.appendText(d.label || "—");
			lp.addEventListener("click", (e) => this.labelMenu(e, d));
			tr.createEl("td", { cls: "c-n", text: d.isMarkdown ? fmtNum(d.chars) : "" });
			const tg = tr.createEl("td", { cls: "c-tg" });
			if (d.target) {
				const bar = tg.createDiv({ cls: "mlww-bar is-mini" });
				bar.createDiv({ cls: `mlww-bar-fill${d.chars >= d.target ? " is-done" : ""}`, attr: { style: `width:${Math.min(100, (d.chars / d.target) * 100)}%` } });
				tip(tg, `${fmtNum(d.chars)} / ${fmtNum(d.target)}자`);
			}
			const cp = tr.createEl("td", { cls: "c-cp" });
			const cb = cp.createEl("input", { attr: { type: "checkbox", "aria-label": "컴파일에 넣기" } });
			cb.checked = d.compile;
			cb.disabled = !d.isMarkdown;
			cb.addEventListener("change", () => void this.patchDoc(it.path, { compile: cb.checked }).then(() => tr.toggleClass("is-excluded", !cb.checked)));
			tr.addEventListener("click", (e) => {
				if ((e.target as HTMLElement).closest("textarea,input,.mlww-pill,.mlww-lab,.mlww-ol-title")) return;
				this.sel = it.path;
				tb.querySelectorAll("tr").forEach((x) => x.toggleClass("is-sel", x === tr));
				this.renderBinder();
				this.renderInspector();
			});
			tr.addEventListener("contextmenu", (e) => {
				e.preventDefault();
				this.docMenu(e, it.path);
			});
		}
		const ft = table.createEl("tfoot").createEl("tr");
		ft.createEl("td", { text: `문서 ${items.length}개` });
		ft.createEl("td");
		ft.createEl("td");
		ft.createEl("td");
		ft.createEl("td", { cls: "c-n", text: fmtNum(total) });
		ft.createEl("td");
		ft.createEl("td");
		if (!items.length) el.createDiv({ cls: "mlw-empty", text: "원고에 문서가 없어요." });
	}

	private statusMenu(ev: MouseEvent, d: WorkDoc): void {
		const m = new Menu();
		for (const s of ["", ...STATUSES])
			m.addItem((i) =>
				i
					.setTitle(s || "없음")
					.setChecked(d.status === s)
					.onClick(() => void this.patchDoc(d.path, { status: s }).then(() => this.refreshAll())),
			);
		m.showAtMouseEvent(ev);
	}

	private labels(): string[] {
		const s = new Set<string>();
		for (const d of this.w?.docs.values() ?? []) if (d.label) s.add(d.label);
		return [...s].sort();
	}

	private labelMenu(ev: MouseEvent, d: WorkDoc): void {
		const m = new Menu();
		m.addItem((i) => i.setTitle("없음").setChecked(!d.label).onClick(() => void this.patchDoc(d.path, { label: "" }).then(() => this.refreshAll())));
		for (const l of this.labels()) m.addItem((i) => i.setTitle(l).setChecked(d.label === l).onClick(() => void this.patchDoc(d.path, { label: l }).then(() => this.refreshAll())));
		m.addSeparator();
		m.addItem((i) =>
			i
				.setTitle("새 라벨…")
				.setIcon("plus")
				.onClick(async () => {
					const v = await askForm(this.app, { title: "새 라벨", desc: "예: 회상, 주인공 시점, 복선", fields: [{ key: "l", label: "라벨", type: "text", value: "" }], cta: "붙이기" });
					if (v?.l) {
						await this.patchDoc(d.path, { label: v.l });
						this.refreshAll();
					}
				}),
		);
		m.showAtMouseEvent(ev);
	}

	// 이어 보기
	private renderScriv(el: HTMLElement): void {
		const w = this.w!;
		const c = this.container();
		const items: FlatItem[] = [];
		if (c.self) items.push({ path: c.self, depth: 0, hasChildren: true });
		items.push(...flatten(c.nodes, c.self ? 1 : 0));
		const docs = items.map((it) => w.docs.get(it.path)).filter((d): d is WorkDoc => !!d && d.isMarkdown);
		const head = el.createDiv({ cls: "mlww-cork-h" });
		head.createSpan({ cls: "mlww-cork-title", text: c.title });
		head.createSpan({ cls: "mlw-faint", text: `${docs.length}개 문서 · ${fmtNum(docs.reduce((n, d) => n + d.chars, 0))}자` });
		const col = el.createDiv({ cls: "mlw-col mlww-col mlww-scriv" });
		for (const d of docs) {
			const seg = col.createDiv({ cls: `mlww-seg-doc${d.path === this.sel ? " is-sel" : ""}`, attr: { "data-path": d.path } });
			const ed = this.editorFor(d, { meta: this.crumbs(d.path), minHeight: 80, placeholder: "…" });
			ed?.mount(seg);
			seg.addEventListener("focusin", () => {
				if (this.sel === d.path) return;
				this.sel = d.path;
				col.querySelectorAll(".mlww-seg-doc").forEach((x) => x.toggleClass("is-sel", x === seg));
				this.renderBinder();
				this.renderInspector();
			});
		}
		if (!docs.length) col.createDiv({ cls: "mlw-empty", text: "이어 볼 문서가 없어요." });
	}

	// ─────────── reference pane ───────────

	private firstRefCandidate(): string {
		const w = this.w!;
		return flatten(w.binder.자료)[0]?.path ?? this.flat("원고").find((x) => x.path !== this.sel)?.path ?? this.sel ?? "";
	}

	openRef(path: string): void {
		if (!path) {
			new Notice("참고 창에 열 문서가 없어요.");
			return;
		}
		const had = !!this.refPath;
		this.refPath = path;
		if (had && this.els.ref) this.renderRef();
		else this.renderBody();
		this.app.workspace.requestSaveLayout();
	}

	private closeRef(): void {
		this.refPath = null;
		this.renderBody();
		this.app.workspace.requestSaveLayout();
	}

	private renderRef(): void {
		const el = this.els.ref;
		const w = this.w;
		if (!el || !w || !this.refPath) return;
		el.empty();
		const head = el.createDiv({ cls: "mlww-ref-h" });
		const sel = head.createEl("select", { cls: "dropdown mlww-ref-pick" });
		for (const s of SECTIONS)
			for (const it of flatten(w.binder[s])) {
				const o = sel.createEl("option", { text: `${s === "원고" ? "" : s + " · "}${"  ".repeat(it.depth)}${docTitle(w.docs.get(it.path))}`, attr: { value: it.path } });
				if (it.path === this.refPath) o.selected = true;
			}
		sel.addEventListener("change", () => this.openRef(sel.value));
		const open = head.createEl("button", { cls: "clickable-icon", attr: { type: "button", "aria-label": "편집으로 열기" } });
		setIcon(open, "pen-line");
		open.addEventListener("click", () => {
			const d = w.docs.get(this.refPath!);
			if (d?.isMarkdown) void this.select(d.path, "edit");
			else void this.app.workspace.openLinkText(this.refPath!, "", "tab");
		});
		const close = head.createEl("button", { cls: "clickable-icon", attr: { type: "button", "aria-label": "참고 창 닫기" } });
		setIcon(close, "x");
		close.addEventListener("click", () => this.closeRef());
		const body = el.createDiv({ cls: "mlww-ref-body" });
		const d = w.docs.get(this.refPath);
		if (!d) {
			body.createDiv({ cls: "mlw-faint", text: "문서를 찾지 못했어요." });
			return;
		}
		if (d.isMindmap) return this.mountMap(body.createDiv({ cls: "mlww-mapbox is-ref" }), d, "ref");
		if (!d.isMarkdown) return this.renderFilePreview(body, d);
		body.createEl("h2", { cls: "mlww-ref-title", text: docTitle(d) });
		if (d.synopsis) body.createDiv({ cls: "mlww-ref-syn", text: d.synopsis });
		const md = body.createDiv({ cls: "markdown-rendered mlww-ref-md" });
		void MarkdownRenderer.render(this.app, d.body || "*(빈 문서)*", md, d.path, this);
	}

	// ─────────── inspector ───────────

	private renderInspector(): void {
		const el = this.els.insp;
		const w = this.w;
		if (!el || !w) return;
		el.empty();
		const d = this.sel ? w.docs.get(this.sel) : undefined;
		if (!d) {
			this.renderWorkInspector(el);
			return;
		}
		const h = el.createDiv({ cls: "mlww-i-h" });
		setIcon(h.createSpan({ cls: "mlw-ic" }), fileIcon(d, !!locate(w.binder, d.path)?.node.children.length));
		h.createSpan({ cls: "mlww-i-title", text: docTitle(d) });
		if (!d.isMarkdown) {
			el.createDiv({ cls: "mlw-faint", text: d.path });
			return;
		}
		const field = (label: string) => {
			const f = el.createDiv({ cls: "mlww-i-f" });
			f.createDiv({ cls: "mlww-i-l", text: label });
			return f;
		};
		// 개요
		const syn = field("개요").createEl("textarea", { cls: "mlww-i-syn", attr: { rows: "4", placeholder: "이 장면에서 일어나는 일을 한두 줄로", spellcheck: "false" } });
		syn.value = d.synopsis;
		syn.addEventListener("blur", () => {
			if (syn.value.trim() !== d.synopsis) void this.patchDoc(d.path, { synopsis: syn.value.trim() }).then(() => (this.mode === "cork" || this.mode === "outline") && this.renderMain());
		});
		// 상태 · 라벨
		const row = el.createDiv({ cls: "mlww-i-row" });
		const stF = row.createDiv({ cls: "mlww-i-f" });
		stF.createDiv({ cls: "mlww-i-l", text: "상태" });
		const st = stF.createEl("select", { cls: "dropdown" });
		for (const s of ["", ...STATUSES]) st.createEl("option", { text: s || "—", attr: { value: s } });
		st.value = d.status;
		st.addEventListener("change", () => void this.patchDoc(d.path, { status: st.value }).then(() => this.refreshAll()));
		const lbF = row.createDiv({ cls: "mlww-i-f" });
		lbF.createDiv({ cls: "mlww-i-l", text: "라벨" });
		const lb = lbF.createEl("input", { attr: { type: "text", placeholder: "예: 회상", list: "mlww-labels" } });
		const dl = lbF.createEl("datalist", { attr: { id: "mlww-labels" } });
		for (const l of this.labels()) dl.createEl("option", { attr: { value: l } });
		lb.value = d.label;
		lb.addEventListener("change", () => void this.patchDoc(d.path, { label: lb.value.trim() }).then(() => this.refreshAll()));
		// 키워드
		const kw = field("키워드").createEl("input", { attr: { type: "text", placeholder: "쉼표로 나눠요: 바다, 아버지" } });
		kw.value = d.keywords.join(", ");
		kw.addEventListener("change", () => {
			const list = kw.value
				.split(/\s*,\s*/)
				.map((x) => x.trim())
				.filter(Boolean);
			void this.patchDoc(d.path, { keywords: list });
		});
		// 목표 · 컴파일
		const row2 = el.createDiv({ cls: "mlww-i-row" });
		const tgF = row2.createDiv({ cls: "mlww-i-f" });
		tgF.createDiv({ cls: "mlww-i-l", text: "문서 목표 (자)" });
		const tg = tgF.createEl("input", { attr: { type: "number", min: "0", step: "100", placeholder: "—" } });
		tg.value = d.target ? String(d.target) : "";
		tg.addEventListener("change", () => {
			const n = Math.max(0, Math.round(Number(tg.value) || 0));
			void this.patchDoc(d.path, { target: n || "" }).then(() => this.refreshAll());
		});
		const cpF = row2.createDiv({ cls: "mlww-i-f mlww-i-check" });
		const cpL = cpF.createEl("label");
		const cp = cpL.createEl("input", { attr: { type: "checkbox" } });
		cp.checked = d.compile;
		cpL.appendText(" 컴파일에 넣기");
		cp.addEventListener("change", () => void this.patchDoc(d.path, { compile: cp.checked }).then(() => this.refreshAll()));
		const prog = el.createDiv({ cls: "mlww-i-prog" });
		prog.setText(`${fmtNum(d.chars)}자${d.target ? ` / ${fmtNum(d.target)}자 · ${Math.floor((d.chars / d.target) * 100)}%` : ""}`);
		if (d.target) {
			const bar = prog.createDiv({ cls: "mlww-bar" });
			bar.createDiv({ cls: `mlww-bar-fill${d.chars >= d.target ? " is-done" : ""}`, attr: { style: `width:${Math.min(100, (d.chars / d.target) * 100)}%` } });
		}
		// 메모
		const notesF = field("메모");
		tip(notesF.querySelector(".mlww-i-l") as HTMLElement, "문서 끝 %% 메모 %% 안에 저장돼요. 읽기 화면과 컴파일에는 나오지 않아요.");
		const notes = notesF.createEl("textarea", { cls: "mlww-i-notes", attr: { rows: "6", placeholder: "고칠 것, 떠오른 것", spellcheck: "false" } });
		notes.value = d.notes;
		let nt: number | null = null;
		const saveN = () => {
			if (nt) window.clearTimeout(nt);
			nt = null;
			if (notes.value.replace(/\s+$/, "") === d.notes) return;
			d.notes = notes.value.replace(/\s+$/, "");
			void (async () => {
				await this.editors.get(d.path)?.flush();
				await saveNotes(this.app, d.path, d.notes);
			})();
		};
		notes.addEventListener("input", () => {
			if (nt) window.clearTimeout(nt);
			nt = window.setTimeout(saveN, 1200);
		});
		notes.addEventListener("blur", saveN);
		// 스냅샷
		const snapF = field("스냅샷");
		const sb = snapF.createDiv({ cls: "mlww-i-snapbar" });
		const take = sb.createEl("button", { attr: { type: "button" } });
		setIcon(take.createSpan({ cls: "mlw-ic" }), "camera");
		take.appendText("지금 찍기");
		tip(take, "지금 본문을 따로 보관해요. 나중에 비교하거나 되돌릴 수 있어요.");
		take.addEventListener("click", () => void this.snapshot(d, ""));
		const named = sb.createEl("button", { cls: "clickable-icon", attr: { type: "button", "aria-label": "이름 붙여 찍기" } });
		setIcon(named, "tag");
		named.addEventListener("click", async () => {
			const v = await askForm(this.app, { title: "스냅샷 이름", fields: [{ key: "n", label: "이름", type: "text", value: "", placeholder: "예: 퇴고 전" }], cta: "찍기" });
			if (v) await this.snapshot(d, v.n);
		});
		const list = snapF.createDiv({ cls: "mlww-i-snaps" });
		void this.renderSnapshots(list, d);
	}

	private renderWorkInspector(el: HTMLElement): void {
		const w = this.w!;
		const h = el.createDiv({ cls: "mlww-i-h" });
		setIcon(h.createSpan({ cls: "mlw-ic" }), "book-open");
		h.createSpan({ cls: "mlww-i-title", text: w.meta.title });
		const total = draftChars(w);
		const lines: [string, string][] = [
			["상태", w.meta.status],
			["원고", `${this.flat("원고").length}개 문서 · ${fmtNum(total)}자`],
		];
		if (w.meta.target) lines.push(["목표", `${fmtNum(w.meta.target)}자 · ${Math.floor((total / w.meta.target) * 100)}%`]);
		if (w.meta.deadline) lines.push(["마감", `${w.meta.deadline} (${daysLeft(today(), w.meta.deadline)}일 남음)`]);
		for (const [k, v] of lines) {
			const r = el.createDiv({ cls: "mlww-i-kv" });
			r.createSpan({ cls: "mlww-i-l", text: k });
			r.createSpan({ text: v });
		}
		const b = el.createEl("button", { text: "작품 정보와 목표", attr: { type: "button" } });
		b.addEventListener("click", () => void this.settings());
	}

	private async snapshot(d: WorkDoc, label: string): Promise<void> {
		const w = this.w;
		if (!w) return;
		const ed = this.editors.get(d.path);
		if (ed) await ed.flush();
		try {
			await takeSnapshot(this.app, w, d, ed ? ed.body : d.body, label);
			new Notice("스냅샷을 찍었어요.");
			this.renderInspector();
		} catch (e) {
			new Notice(`스냅샷을 찍지 못했어요: ${(e as Error).message}`);
		}
	}

	private async renderSnapshots(list: HTMLElement, d: WorkDoc): Promise<void> {
		const w = this.w;
		if (!w) return;
		const snaps = await listSnapshots(this.app, w, d);
		list.empty();
		if (!snaps.length) {
			list.createDiv({ cls: "mlw-faint mlww-i-none", text: "아직 없어요." });
			return;
		}
		for (const s of snaps) {
			const r = list.createDiv({ cls: "mlww-snap" });
			const m = moment(s.at, ["YYYY-MM-DDTHH:mm", "YYYY-MM-DD HHmm"]);
			const t = r.createDiv({ cls: "mlww-snap-t" });
			t.createSpan({ text: m.isValid() ? m.format("M월 D일 HH:mm") : s.at });
			if (s.name) t.createSpan({ cls: "mlww-snap-name", text: s.name });
			t.createSpan({ cls: "mlw-faint", text: ` · ${fmtNum(countChars(s.body))}자` });
			const acts = r.createDiv({ cls: "mlww-snap-acts" });
			const cmp = acts.createEl("button", { text: "비교", attr: { type: "button" } });
			cmp.addEventListener("click", () => {
				const ed = this.editors.get(d.path);
				new SnapshotModal(this, d, s, ed ? ed.body : d.body).open();
			});
			const del = acts.createEl("button", { cls: "clickable-icon", attr: { type: "button", "aria-label": "스냅샷 지우기" } });
			setIcon(del, "x");
			del.addEventListener("click", async () => {
				await deleteSnapshot(this.app, s.path);
				r.remove();
			});
		}
	}

	/** Put a snapshot's text back (the current text is kept as a snapshot first). */
	async restoreSnapshot(d: WorkDoc, s: Snapshot): Promise<void> {
		const w = this.w;
		if (!w) return;
		const ed = this.editors.get(d.path);
		if (ed) await ed.flush();
		const cur = ed ? ed.body : ((await readDoc(this.app, d.path))?.body ?? d.body);
		await takeSnapshot(this.app, w, d, cur, "되돌리기 전");
		const title = ed ? ed.title : d.rawTitle;
		await saveDoc(this.app, d.path, s.body, title, null);
		if (ed) {
			ed.dispose();
			this.editors.delete(d.path);
		}
		await this.reload();
		this.renderBody();
		new Notice("스냅샷으로 되돌렸어요. 바로 전 글은 「되돌리기 전」 스냅샷으로 남겼어요.");
	}

	private showLog(): void {
		const w = this.w;
		if (!w) return;
		new LogModal(this, w).open();
	}

	// ─────────── focus mode ───────────

	async enterFocus(from?: HTMLElement): Promise<void> {
		const w = this.w;
		if (!w || this.scene) return;
		if (this.conflictBlocks()) return;
		let d = this.sel ? w.docs.get(this.sel) : undefined;
		if (!d?.isMarkdown) {
			const first = this.flat("원고").find((x) => w.docs.get(x.path)?.isMarkdown);
			d = first ? w.docs.get(first.path) : undefined;
		}
		if (!d) {
			new Notice("집중해서 쓸 문서를 먼저 고르세요.");
			return;
		}
		// 집중 모드는 한 문서만: 다른 편집기는 닫는다
		for (const [p, ed] of [...this.editors]) {
			if (p === d.path) continue;
			await ed.flush();
			await ed.commitTitle();
			ed.dispose();
			this.editors.delete(p);
		}
		this.sel = d.path;
		const r = from?.getBoundingClientRect();
		const scene = new FocusScene(
			this.containerEl.ownerDocument,
			{
				prefs: loadFocusPrefs(this.app),
				savePrefs: (p) => saveFocusPrefs(this.app, p),
				backgroundUrl: (t) => focusBackgroundUrl(this.app, this.element, t),
				requestExit: () => void this.exitFocus(),
				date: today(),
			},
			r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null,
		);
		this.scene = scene;
		if (this.els.main) this.els.main.empty();
		this.mountFocusEditor();
		scene.open();
	}

	private mountFocusEditor(): void {
		const scene = this.scene;
		const w = this.w;
		if (!scene || !w || !this.sel) return;
		const d = w.docs.get(this.sel);
		if (!d) return;
		const ed = this.editorFor(d);
		if (!ed) return;
		ed.dispose();
		scene.slot.empty();
		ed.mount(scene.slot, scene);
		const nav = scene.slot.createDiv({ cls: "mlww-fnav" });
		this.fillFocusNav(nav);
	}

	private updateFocusNav(): void {
		const nav = this.scene?.slot.querySelector<HTMLElement>(".mlww-fnav");
		if (nav) this.fillFocusNav(nav);
	}

	private fillFocusNav(nav: HTMLElement): void {
		const w = this.w!;
		nav.empty();
		const flat = this.flat("원고").filter((x) => w.docs.get(x.path)?.isMarkdown);
		const i = flat.findIndex((x) => x.path === this.sel);
		const prev = flat[i - 1];
		const next = flat[i + 1];
		const pb = nav.createEl("button", { cls: "mlww-fnav-btn", attr: { type: "button", "aria-label": "이전 장면" } });
		pb.setText("← 이전");
		pb.disabled = !prev;
		pb.addEventListener("click", () => prev && void this.focusGo(prev.path));
		const total = draftChars(w);
		const day = this.todayWritten(total);
		const need = dailyNeeded(w.meta.target, total, today(), w.meta.deadline, day) || w.meta.session;
		nav.createSpan({ cls: "mlww-fnav-mid", text: `${i + 1} / ${flat.length} · 오늘 ${fmtNum(day)}자${need ? ` / ${fmtNum(need)}` : ""}` });
		const nb = nav.createEl("button", { cls: "mlww-fnav-btn", attr: { type: "button", "aria-label": next ? "다음 장면" : "다음 장면 만들기" } });
		nb.setText(next ? "다음 →" : "+ 새 장면");
		nb.addEventListener("click", () => void (next ? this.focusGo(next.path) : this.focusNew()));
	}

	private async focusGo(path: string): Promise<void> {
		const ed = this.sel ? this.editors.get(this.sel) : undefined;
		if (ed) {
			if (ed.conflict) return void this.conflictBlocks();
			await ed.flush();
			await ed.commitTitle();
			ed.dispose();
			this.editors.delete(ed.path);
		}
		this.sel = path;
		this.mountFocusEditor();
		this.app.workspace.requestSaveLayout();
	}

	private async focusNew(): Promise<void> {
		const w = this.w;
		if (!w) return;
		const ed = this.sel ? this.editors.get(this.sel) : undefined;
		if (ed) await ed.flush();
		const path = await createDoc(this.app, w, "", this.nextLoc());
		await this.reload();
		await this.focusGo(path);
	}

	async exitFocus(): Promise<void> {
		const scene = this.scene;
		if (!scene || scene.isClosed) return;
		const ed = this.sel ? this.editors.get(this.sel) : undefined;
		if (ed) {
			await ed.flush();
			await ed.commitTitle();
			ed.dispose();
		}
		const closing = scene.close();
		this.scene = null;
		this.mode = "edit";
		this.renderBody();
		await closing;
	}

	// ─────────── compile ───────────

	private async compile(): Promise<void> {
		const w = this.w;
		if (!w) return;
		for (const ed of this.editors.values()) await ed.flush();
		new CompileModal(this, w).open();
	}

	async runCompile(format: "pdf" | "md"): Promise<void> {
		const w = this.w;
		if (!w) return;
		const note = new Notice(format === "pdf" ? "PDF를 만드는 중…" : "마크다운으로 엮는 중…", 0);
		try {
			const path = format === "pdf" ? await exportPdf(this.app, w) : await exportMarkdown(this.app, w);
			note.hide();
			const f = fileOf(this.app, path);
			new Notice(`「${path.split("/").pop()}」을 만들었어요.`);
			if (f) await this.app.workspace.getLeaf("tab").openFile(f);
		} catch (e) {
			note.hide();
			new Notice(`컴파일하지 못했어요: ${(e as Error).message}`);
		}
	}

	get work(): Work | null {
		return this.w;
	}

	async patchDocPublic(path: string, patch: DocPatch): Promise<void> {
		await this.patchDoc(path, patch);
	}

	async saveWorkMeta(patch: Record<string, string | number | boolean>): Promise<void> {
		const w = this.w;
		if (!w) return;
		await setWorkMeta(this.app, w.meta.path, patch);
		await this.reload();
	}
}

// ───────────────────────── modals ─────────────────────────

class SnapshotModal extends Modal {
	constructor(
		private readonly view: WorkView,
		private readonly d: WorkDoc,
		private readonly s: Snapshot,
		private readonly current: string,
	) {
		super(view.app);
	}

	onOpen(): void {
		this.modalEl.addClass("mylogs-modal", "mlww-snap-modal");
		const m = moment(this.s.at, ["YYYY-MM-DDTHH:mm", "YYYY-MM-DD HHmm"]);
		this.setTitle(`스냅샷 ${m.isValid() ? m.format("M월 D일 HH:mm") : this.s.at}${this.s.name ? ` · ${this.s.name}` : ""}`);
		const el = this.contentEl;
		const legend = el.createDiv({ cls: "mlww-diff-legend" });
		legend.createSpan({ cls: "is-del", text: "스냅샷에만 있음" });
		legend.createSpan({ cls: "is-add", text: "지금 글에만 있음" });
		const box = el.createDiv({ cls: "mlww-diff" });
		const diff = lineDiff(this.s.body, this.current);
		if (diff.every((x) => x.type === "same")) box.createDiv({ cls: "mlw-faint", text: "지금 글과 같아요." });
		for (const x of diff) box.createDiv({ cls: `mlww-diff-l is-${x.type}`, text: x.text || " " });
		new Setting(el)
			.addButton((b) => b.setButtonText("닫기").onClick(() => this.close()))
			.addButton((b) =>
				b
					.setButtonText("이 스냅샷으로 되돌리기")
					.setWarning()
					.onClick(async () => {
						this.close();
						await this.view.restoreSnapshot(this.d, this.s);
					}),
			);
	}

	onClose(): void {
		this.contentEl.empty();
	}
}

class LogModal extends Modal {
	constructor(
		view: WorkView,
		private readonly w: Work,
	) {
		super(view.app);
	}

	onOpen(): void {
		this.modalEl.addClass("mylogs-modal");
		this.setTitle("분량 기록");
		const el = this.contentEl;
		const log = this.w.log;
		if (!log.length) {
			el.createEl("p", { cls: "mlw-faint", text: "아직 기록이 없어요. 원고를 쓰면 하루 끝 글자 수가 남아요." });
			return;
		}
		const rows = log.map((e, i) => ({ date: e.date, total: e.total, day: e.total - (i ? log[i - 1].total : (e.start ?? e.total)) })).slice(-30);
		const max = Math.max(1, ...rows.map((r) => Math.max(0, r.day)));
		const chart = el.createDiv({ cls: "mlww-log" });
		for (const r of rows) {
			const c = chart.createDiv({ cls: "mlww-log-col" });
			const bar = c.createDiv({ cls: "mlww-log-bar" });
			bar.style.height = `${Math.max(2, (Math.max(0, r.day) / max) * 120)}px`;
			tip(c, `${r.date}\n이날 ${fmtNum(r.day)}자 · 누적 ${fmtNum(r.total)}자`);
			c.createDiv({ cls: "mlww-log-d", text: r.date.slice(8) });
		}
		el.createEl("p", { cls: "mlw-faint", text: `파일: ${this.w.meta.folder}/99 작업실/분량 기록.md` });
	}

	onClose(): void {
		this.contentEl.empty();
	}
}

class CompileModal extends Modal {
	private format: "pdf" | "md" = canPdf() ? "pdf" : "md";

	constructor(
		private readonly view: WorkView,
		private readonly w: Work,
	) {
		super(view.app);
	}

	onOpen(): void {
		this.modalEl.addClass("mylogs-modal", "mlww-compile-modal");
		this.setTitle("컴파일 — 원고를 한 권으로");
		this.render();
	}

	private render(): void {
		const el = this.contentEl;
		el.empty();
		const w = this.w;
		const m = w.meta;
		new Setting(el).setName("형식").addDropdown((d) => {
			if (canPdf()) d.addOption("pdf", "PDF (책 모양)");
			d.addOption("md", "마크다운 (.md 한 파일)");
			d.setValue(this.format).onChange((v) => {
				this.format = v as "pdf" | "md";
				this.render();
			});
		});
		const save = (patch: Record<string, string | number | boolean>) => void this.view.saveWorkMeta(patch);
		if (this.format === "pdf") {
			new Setting(el).setName("판형").addDropdown((d) => {
				for (const [k, v] of Object.entries(PAGE_SIZES)) d.addOption(k, v.label);
				d.setValue(m.pageSize).onChange((v) => ((m.pageSize = v), save({ compile_page: v })));
			});
			new Setting(el).setName("글꼴").addDropdown((d) => {
				for (const [k, v] of Object.entries(PDF_FONTS)) d.addOption(k, v.label);
				d.setValue(m.font).onChange((v) => ((m.font = v), save({ compile_font: v })));
			});
			new Setting(el)
				.setName("글자 크기 · 줄 간격")
				.addDropdown((d) => {
					for (const s of ["9.5", "10", "10.5", "11", "12", "13"]) d.addOption(s, `${s}pt`);
					d.setValue(String(m.fontSize)).onChange((v) => ((m.fontSize = Number(v)), save({ compile_size: Number(v) })));
				})
				.addDropdown((d) => {
					for (const s of ["1.5", "1.65", "1.8", "2"]) d.addOption(s, `${s}배`);
					d.setValue(String(m.lineHeight)).onChange((v) => ((m.lineHeight = Number(v)), save({ compile_line: Number(v) })));
				});
			new Setting(el).setName("차례 넣기").addToggle((t) => t.setValue(m.toc).onChange((v) => ((m.toc = v), save({ compile_toc: v }))));
		}
		new Setting(el)
			.setName("문서 제목을 장 제목으로")
			.setDesc("맨 위 문서는 새 쪽에서 시작해요")
			.addToggle((t) => t.setValue(m.titles).onChange((v) => ((m.titles = v), save({ compile_titles: v }))));
		new Setting(el).setName("지은이").addText((t) => t.setValue(m.author).onChange((v) => ((m.author = v), save({ author: v }))));

		el.createDiv({ cls: "mlww-i-l mlww-cp-h", text: "넣을 문서" });
		const list = el.createDiv({ cls: "mlww-cp-list" });
		let n = 0;
		let chars = 0;
		for (const it of flatten(w.binder.원고)) {
			const d = w.docs.get(it.path);
			if (!d?.isMarkdown) continue;
			const r = list.createEl("label", { cls: "mlww-cp-row" });
			r.style.paddingLeft = `${4 + it.depth * 16}px`;
			const cb = r.createEl("input", { attr: { type: "checkbox" } });
			cb.checked = d.compile;
			r.createSpan({ text: docTitle(d) });
			r.createSpan({ cls: "mlw-faint", text: ` ${fmtNum(d.chars)}자` });
			cb.addEventListener("change", () => {
				d.compile = cb.checked;
				void this.view.patchDocPublic(d.path, { compile: cb.checked });
				this.render();
			});
			if (d.compile) {
				n++;
				chars += d.chars;
			}
		}
		const foot = new Setting(el).setDesc(`${n}개 문서 · ${fmtNum(chars)}자 → ${w.meta.folder.split("/").pop()}/내보내기/`);
		foot.addButton((b) => b.setButtonText("닫기").onClick(() => this.close()));
		foot.addButton((b) =>
			b
				.setButtonText(this.format === "pdf" ? "PDF 만들기" : "마크다운 만들기")
				.setCta()
				.setDisabled(!n)
				.onClick(async () => {
					this.close();
					await this.view.runCompile(this.format);
				}),
		);
		if (!canPdf()) el.createEl("p", { cls: "mlw-faint", text: "PDF는 데스크톱 앱에서 만들 수 있어요." });
	}

	onClose(): void {
		this.contentEl.empty();
	}
}

export async function openWork(plugin: MyLogsPlugin, hub: string, leaf?: WorkspaceLeaf): Promise<void> {
	const ws = plugin.app.workspace;
	const l = leaf ?? ws.getLeaf("tab");
	await l.setViewState({ type: VIEW_TYPE_WORK, state: { hub }, active: true });
	await ws.revealLeaf(l);
}
