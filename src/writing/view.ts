/**
 * 글쓰기 스튜디오 화면 (`mylogs-writing`) — Flywheel `workspace: writing` 요소(사용자: 글쓰기).
 *
 *   서재   every piece, three ways to look at them:
 *            카드   a grid: title, a few lines, date, 글자 수
 *            리스트  rows grouped by month
 *            날짜   a month calendar with the pieces written each day
 *   쓰기   one piece, Diary-like: a slim list on the left, the piece in a centered column
 *          (big title, body textarea with debounced autosave). 집중 모드 hides everything but the text.
 *
 * Files: `{요소 폴더}/02 산출물/YYYY-MM-DD 제목.md` (store.ts). The plugin never writes body text:
 * it creates empty pieces and saves what the user typed.
 */

import { ItemView, Menu, Notice, Platform, setIcon, type ViewStateResult, type WorkspaceLeaf, type TAbstractFile, TFile, moment } from "obsidian";
import type MyLogsPlugin from "../main.ts";
import { mountAppNav } from "../ui/nav.ts";
import { tip } from "../ui/tip.ts";
import { askForm, confirmDelete } from "../ui/modals.ts";
import {
	fmtNum,
	groupByMonth,
	type LibraryMode,
	monthGrid,
	monthLabel,
	monthStats,
	type Piece,
	searchPieces,
	shiftMonth,
	UNTITLED,
	WEEKDAYS_KO,
} from "./model.ts";
import { createPiece, isPiecePath, listMaps, loadWriting, type MapSummary, mapsDir, readPiece, renameToTitle, savePiece, trashPiece, type WritingData } from "./store.ts";
import { type EditorIO, PieceEditor } from "./editor.ts";
import { createWork, listWorks, type WorkSummary, worksDir } from "./work/store.ts";
import { openWork } from "./work/view.ts";
import { createMindmap, type MindmapBack, openMindmap, VIEW_TYPE_MINDMAP } from "../mindmap/view.ts";
import { WRITING_CSS } from "./style.ts";
import { PromptsPanel } from "./prompt-view.ts";
import { FocusScene } from "./scene.ts";
import { focusBackgroundUrl, loadFocusPrefs, saveFocusPrefs } from "./focus-env.ts";

export const VIEW_TYPE_WRITING = "mylogs-writing";

const LIB_MODES: [LibraryMode, string, string][] = [
	["card", "카드", "layout-grid"],
	["list", "리스트", "list"],
	["date", "날짜", "calendar-days"],
	["prompts", "주제", "lightbulb"],
	["works", "작품", "book-open"],
	["maps", "마인드맵", "git-fork"],
];
const WEEK_MONDAY = ["월", "화", "수", "목", "금", "토", "일"];

interface WritingViewState {
	screen?: "library" | "write";
	lib?: LibraryMode;
	path?: string;
	month?: string;
	side?: boolean;
}

const titleOf = (p: Pick<Piece, "title">) => p.title || UNTITLED;
const thisMonth = () => moment().format("YYYY-MM");
const today = () => moment().format("YYYY-MM-DD");

// ───────────────────────── view ─────────────────────────

export class WritingView extends ItemView {
	plugin: MyLogsPlugin;
	private readonly pieceIO: EditorIO = {
		read: (path) => readPiece(this.app, path),
		save: (path, body, title, expect) => savePiece(this.app, path, body, title, expect),
		rename: (path, date, title) => renameToTitle(this.app, path, date, title),
	};
	private d: WritingData | null = null;
	private works: WorkSummary[] = [];
	private maps: MapSummary[] = [];
	private loaded = false;
	private screen: "library" | "write" = "library";
	private lib: LibraryMode = "card";
	private q = "";
	private month = thisMonth();
	/** The focus-mode scene while it is open. */
	private scene: FocusScene | null = null;
	private sideOpen = true;
	private editor: PieceEditor | null = null;
	private styleEl: HTMLStyleElement | null = null;
	private reloadTimer: number | null = null;
	private sideEl: HTMLElement | null = null;
	private colEl: HTMLElement | null = null;
	private pendingPath: string | null = null;
	/** Above the editor: the 글쓰기 주제 of the open piece (prompt-view.ts). */
	private bannerEl: HTMLElement | null = null;
	private readonly prompts: PromptsPanel;

	constructor(leaf: WorkspaceLeaf, plugin: MyLogsPlugin) {
		super(leaf);
		this.plugin = plugin;
		this.prompts = new PromptsPanel({
			app: this.app,
			plugin,
			element: () => this.d?.element ?? null,
			pieces: () => this.d?.pieces ?? [],
			openPiece: (path) => this.openPiece(path),
			maps: () => this.maps,
			openMap: (path, timer) => openMindmap(this.plugin, path, this.leaf, { label: "주제", type: VIEW_TYPE_WRITING, state: { screen: "library", lib: "prompts" }, ...(timer ? { timer } : {}) }),
			openMapBeside: (path) => this.openMapBeside(path),
			rerender: () => this.rerenderPrompts(),
		});
	}
	getViewType(): string {
		return VIEW_TYPE_WRITING;
	}
	getDisplayText(): string {
		return "글쓰기";
	}
	getIcon(): string {
		return "pen-line";
	}
	/** 「플러그인 렌더 페이지 경로 복사」 (src/rendered-path.ts). */
	renderedPaths(): string[] {
		if (this.screen === "write" && this.editor) return [this.editor.path];
		return [this.d?.element.hubPath ?? ""];
	}

	getState(): Record<string, unknown> {
		const s: WritingViewState = { screen: this.screen, lib: this.lib, month: this.month, side: this.sideOpen };
		if (this.editor) s.path = this.editor.path;
		return { ...super.getState(), ...s };
	}

	async setState(state: unknown, result: ViewStateResult): Promise<void> {
		const s = (state ?? {}) as WritingViewState;
		if (s.lib === "card" || s.lib === "list" || s.lib === "date" || s.lib === "prompts" || s.lib === "works" || s.lib === "maps") this.lib = s.lib;
		if (typeof s.month === "string" && /^\d{4}-\d{2}$/.test(s.month)) this.month = s.month;
		if (typeof s.side === "boolean") this.sideOpen = s.side;
		if (s.screen === "write" && typeof s.path === "string") {
			this.pendingPath = s.path;
			if (this.loaded) await this.openPiece(s.path);
		} else if (this.loaded && s.screen === "library" && this.screen === "library") {
			if (this.lib === "prompts") await this.prompts.load();
			this.render();
		}
		await super.setState(state, result);
	}

	async onOpen(): Promise<void> {
		this.styleEl = document.head.createEl("style", { attr: { id: "mylogs-writing-css" } });
		this.styleEl.textContent = WRITING_CSS;
		mountAppNav(this);
		const onFile = (f: TAbstractFile, kind: "modify" | "create" | "delete") => {
			const e = this.d?.element;
			if (f instanceof TFile && this.prompts.isRecord(f.path)) {
				if (Date.now() > this.prompts.ownUntil) void this.prompts.reread().then(() => this.rerenderPrompts());
				return;
			}
			if (e && f instanceof TFile && f.path.startsWith(worksDir(e) + "/") && this.screen === "library" && this.lib === "works") return this.scheduleReload();
			if (e && f instanceof TFile && f.path.startsWith(mapsDir(e) + "/")) return this.screen === "library" && (this.lib === "maps" || this.lib === "prompts") ? this.scheduleReload() : undefined;
			if (!e || !(f instanceof TFile) || !isPiecePath(e, f.path)) return;
			if (kind === "modify" && this.editor && f.path === this.editor.path) void this.checkExternal(f);
			this.scheduleReload();
		};
		this.registerEvent(this.app.vault.on("modify", (f) => onFile(f, "modify")));
		this.registerEvent(this.app.vault.on("create", (f) => onFile(f, "create")));
		this.registerEvent(
			this.app.vault.on("delete", (f) => {
				if (this.editor && f.path === this.editor.path) {
					this.scene?.destroy();
					this.scene = null;
					this.editor.dispose();
					this.editor = null;
					this.screen = "library";
					new Notice("열려 있던 글이 지워졌어요.");
				}
				onFile(f, "delete");
			}),
		);
		this.registerEvent(
			this.app.vault.on("rename", (f, old) => {
				if (this.editor && old === this.editor.path) this.editor.path = f.path;
				const e = this.d?.element;
				if (e && (isPiecePath(e, f.path) || isPiecePath(e, old))) this.scheduleReload();
			}),
		);
		this.registerDomEvent(this.containerEl, "keydown", (ev) => {
			if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === "s" && this.editor) {
				ev.preventDefault();
				void this.editor.flush();
			}
		});
		this.registerInterval(window.setInterval(() => this.prompts.tick(this.contentEl), 1000));
		await this.reload();
		this.loaded = true;
		if (this.pendingPath) await this.openPiece(this.pendingPath);
		else this.render();
	}

	async onClose(): Promise<void> {
		this.scene?.destroy();
		this.scene = null;
		await this.editor?.flush();
		this.editor?.dispose();
		this.styleEl?.remove();
		if (this.reloadTimer) window.clearTimeout(this.reloadTimer);
	}

	private async reload(): Promise<void> {
		try {
			this.d = await loadWriting(this.plugin);
			this.works = this.d ? await listWorks(this.app, this.d.element) : [];
			this.maps = this.d ? await listMaps(this.app, this.d.element) : [];
			if (this.d) await (this.screen === "library" && this.lib === "prompts" ? this.prompts.load() : this.prompts.peek());
		} catch (e) {
			new Notice(`글쓰기 스튜디오를 읽지 못했어요: ${(e as Error).message}`);
		}
	}

	private scheduleReload(): void {
		if (this.reloadTimer) window.clearTimeout(this.reloadTimer);
		this.reloadTimer = window.setTimeout(async () => {
			this.reloadTimer = null;
			await this.reload();
			if (this.screen === "write" && this.editor) this.renderSide();
			else this.render();
		}, 500);
	}

	private async checkExternal(f: TFile): Promise<void> {
		const ed = this.editor;
		if (!ed) return;
		const text = await this.app.vault.read(f);
		const p = await readPiece(this.app, f.path);
		if (p && this.editor === ed) ed.external(p, text);
	}

	/** Called by the editor after a save (the side list shows title + 글자 수). */
	pieceSaved(_path: string): void {
		this.scheduleReload();
	}

	pieceRenamed(_old: string, next: string): void {
		if (this.editor) this.editor.path = next;
		this.app.workspace.requestSaveLayout();
		this.scheduleReload();
	}

	/** The 주제 panel changed: redraw the 서재 body, or just the banner over the editor. */
	private rerenderPrompts(): void {
		if (this.screen === "write" && this.editor) {
			const b = this.bannerEl;
			if (!b) return;
			b.empty();
			const p = this.d?.pieces.find((x) => x.path === this.editor?.path);
			this.prompts.renderBanner(b, this.editor.path, p?.prompt ?? "");
			return;
		}
		if (this.screen !== "library" || this.lib !== "prompts") return;
		this.render();
	}

	/** A mind map in the pane beside this one (the one already open there, else a new split); the writing keeps the focus. */
	private async openMapBeside(path: string): Promise<void> {
		const ws = this.app.workspace;
		let found: WorkspaceLeaf | null = null;
		ws.iterateRootLeaves((l) => {
			if (!found && l !== this.leaf && l.view.getViewType() === VIEW_TYPE_MINDMAP && (l.view as unknown as { file?: TFile | null }).file?.path === path) found = l;
		});
		if (found) {
			await ws.revealLeaf(found);
			return;
		}
		const leaf = ws.createLeafBySplit(this.leaf, "vertical");
		await leaf.setViewState({ type: VIEW_TYPE_MINDMAP, state: { file: path }, active: false });
	}

	remountEditor(): void {
		if (this.screen === "write") this.renderCol();
	}

	// ─────────── actions ───────────

	async newPiece(): Promise<void> {
		const e = this.d?.element;
		if (!e) return;
		if (this.blockedByConflict()) return;
		try {
			await this.editor?.flush();
			const path = await createPiece(this.app, e);
			await this.reload();
			await this.openPiece(path);
		} catch (err) {
			new Notice(`새 글을 만들지 못했어요: ${(err as Error).message}`);
		}
	}

	/** The open piece has unsaved text the file disagrees with: leaving would lose it. */
	private blockedByConflict(): boolean {
		if (!this.editor?.conflict) return false;
		new Notice("이 글이 다른 곳에서 바뀌었어요. 위 막대에서 어느 쪽을 남길지 먼저 골라 주세요.");
		return true;
	}

	async openPiece(path: string): Promise<void> {
		this.pendingPath = null;
		// The postcard belongs to the piece that was open: leave focus mode before switching.
		if (this.scene && this.editor?.path !== path) await this.exitFocus();
		if (this.editor && this.editor.path !== path) {
			if (this.blockedByConflict()) return;
			await this.editor.flush();
			this.editor.dispose();
			this.editor = null;
		}
		if (!this.editor) {
			const p = await readPiece(this.app, path);
			if (!p) {
				new Notice("글 파일을 찾지 못했어요.");
				this.screen = "library";
				this.render();
				return;
			}
			this.editor = new PieceEditor(this, this.pieceIO, p);
		}
		this.screen = "write";
		this.render();
		this.app.workspace.requestSaveLayout();
	}

	private async backToLibrary(): Promise<void> {
		if (this.blockedByConflict()) return;
		if (this.editor) {
			await this.editor.commitTitle();
			this.editor.dispose();
			this.editor = null;
		}
		this.screen = "library";
		await this.reload();
		this.render();
		this.app.workspace.requestSaveLayout();
	}

	private async deletePiece(path: string): Promise<void> {
		const p = this.d?.pieces.find((x) => x.path === path);
		const ans = await confirmDelete(this.app, {
			title: "글 삭제",
			removes: [path],
			footer: "파일은 휴지통으로 가서 되살릴 수 있어요.",
		});
		if (ans !== "delete") return;
		if (this.editor?.path === path) {
			this.editor.dispose();
			this.editor = null;
			this.screen = "library";
		}
		await trashPiece(this.app, path);
		new Notice(`「${p ? titleOf(p) : path}」을 휴지통으로 보냈어요.`);
		await this.reload();
		this.render();
	}

	private pieceMenu(ev: MouseEvent, p: Piece): void {
		const m = new Menu();
		m.addItem((i) => i.setTitle("열기").setIcon("pen-line").onClick(() => void this.openPiece(p.path)));
		m.addItem((i) => i.setTitle("마크다운 파일로 열기").setIcon("file-text").onClick(() => void this.app.workspace.openLinkText(p.path, "", "tab")));
		m.addSeparator();
		m.addItem((i) => i.setTitle("삭제").setIcon("trash-2").setWarning(true).onClick(() => void this.deletePiece(p.path)));
		m.showAtMouseEvent(ev);
	}

	// ─────────── render ───────────

	private render(): void {
		const root = this.contentEl;
		root.empty();
		root.addClass("mlw");
		root.toggleClass("is-write", this.screen === "write");
		root.toggleClass("is-mobile", Platform.isMobile);
		this.sideEl = this.colEl = null;
		if (!this.d) {
			const box = root.createDiv({ cls: "mlw-empty" });
			box.createEl("p", { text: "글쓰기 스튜디오를 열 Flywheel 요소가 없어요." });
			box.createEl("p", { cls: "mlw-faint", text: "Flywheel 요소 허브 frontmatter에 `workspace: writing`을 넣으면 그 요소의 `02 산출물/`이 글 서재가 돼요." });
			return;
		}
		if (this.screen === "write" && this.editor) this.renderWrite(root);
		else this.renderLibrary(root);
	}

	private renderLibrary(root: HTMLElement): void {
		const d = this.d!;
		const wrap = root.createDiv({ cls: "mlw-lib" });
		const head = wrap.createDiv({ cls: "mlw-head" });
		const h = head.createDiv({ cls: "mlw-h" });
		h.createEl("h2", { text: "글쓰기" });
		const st = monthStats(thisMonth(), d.pieces);
		if (this.lib === "works") h.createSpan({ cls: "mlw-chip", text: `작품 ${this.works.length}편 · ${fmtNum(this.works.reduce((n, x) => n + x.chars, 0))}자` });
		else if (this.lib === "maps") h.createSpan({ cls: "mlw-chip", text: `마인드맵 ${this.maps.length}개` });
		else if (this.lib === "prompts") h.createSpan({ cls: "mlw-chip", text: `받은 주제 ${this.prompts.rec?.days.length ?? 0}개 · 주제로 쓴 글 ${d.pieces.filter((p) => p.prompt).length}편` });
		else h.createSpan({ cls: "mlw-chip", text: `전체 ${d.pieces.length}편 · 이번 달 ${st.pieces}편 · ${fmtNum(st.chars)}자` });
		const add = head.createEl("button", { cls: "mod-cta mlw-new", attr: { type: "button" } });
		setIcon(add.createSpan({ cls: "mlw-ic" }), "plus");
		add.appendText(this.lib === "works" ? "새 작품" : this.lib === "maps" ? "새 마인드맵" : "새 글");
		add.addEventListener("click", () => void (this.lib === "works" ? this.newWork() : this.lib === "maps" ? this.newMap() : this.newPiece()));

		const bar = wrap.createDiv({ cls: "mlw-bar" });
		const seg = bar.createDiv({ cls: "mlw-seg", attr: { role: "tablist" } });
		for (const [m, label, icon] of LIB_MODES) {
			const b = seg.createEl("button", { cls: `mlw-seg-btn${this.lib === m ? " is-on" : ""}`, attr: { type: "button", role: "tab", "aria-selected": String(this.lib === m) } });
			setIcon(b.createSpan({ cls: "mlw-ic" }), icon);
			b.appendText(label);
			b.addEventListener("click", async () => {
				this.lib = m;
				if (m === "prompts") await this.prompts.load();
				this.render();
				this.app.workspace.requestSaveLayout();
			});
		}
		if (this.lib !== "date" && this.lib !== "prompts" && this.lib !== "works" && this.lib !== "maps") {
			const search = bar.createEl("input", { cls: "mlw-search", attr: { type: "search", placeholder: "제목·본문 찾기" } });
			search.value = this.q;
			search.addEventListener("input", () => {
				this.q = search.value;
				const pos = search.selectionStart;
				this.renderLibBody(body);
				search.focus();
				if (pos !== null) search.setSelectionRange(pos, pos);
			});
		}
		const body = wrap.createDiv({ cls: "mlw-lib-body" });
		this.renderLibBody(body);
	}

	private renderLibBody(body: HTMLElement): void {
		body.empty();
		if (this.lib === "works") return this.renderWorks(body);
		if (this.lib === "maps") return this.renderMaps(body);
		if (this.lib === "prompts") return this.prompts.render(body);
		const all = this.d!.pieces;
		if (!all.length) {
			const e = body.createDiv({ cls: "mlw-empty" });
			e.createEl("p", { text: "아직 쓴 글이 없어요." });
			const b = e.createEl("button", { cls: "mod-cta", text: "첫 글 쓰기", attr: { type: "button" } });
			b.addEventListener("click", () => void this.newPiece());
			return;
		}
		if (this.lib === "date") return this.renderDate(body, all);
		const pieces = searchPieces(all, this.q);
		if (!pieces.length) {
			body.createDiv({ cls: "mlw-empty", text: "찾는 글이 없어요." });
			return;
		}
		if (this.lib === "card") this.renderCards(body, pieces);
		else this.renderList(body, pieces);
	}

	// ─────────── 마인드맵 ───────────

	private mapBack(): MindmapBack {
		return { label: "서재", type: VIEW_TYPE_WRITING, state: { screen: "library", lib: "maps" } };
	}

	private renderMaps(body: HTMLElement): void {
		if (!this.maps.length) {
			const e = body.createDiv({ cls: "mlw-empty" });
			e.createEl("p", { text: "생각을 가지로 펼쳐 보는 곳이에요." });
			e.createEl("p", { cls: "mlw-faint", text: "Tab으로 하위 생각, Enter로 옆 생각을 바로 이어 가요. 파일은 마크다운 목록이라 어디서나 읽혀요." });
			const b = e.createEl("button", { cls: "mod-cta", text: "첫 마인드맵 만들기", attr: { type: "button" } });
			b.addEventListener("click", () => void this.newMap());
			return;
		}
		const grid = body.createDiv({ cls: "mlw-cards mlw-works" });
		for (const m of this.maps) {
			const c = grid.createDiv({ cls: "mlw-card mlw-work mlw-map", attr: { tabindex: "0", role: "button" } });
			const top = c.createDiv({ cls: "mlw-work-top" });
			setIcon(top.createSpan({ cls: "mlw-ic" }), "git-fork");
			top.createSpan({ cls: "mlw-work-status", text: `${m.nodes}개 생각` });
			c.createDiv({ cls: "mlw-card-title", text: m.title });
			const chips = c.createDiv({ cls: "mlw-map-chips" });
			for (const t of m.branches) chips.createSpan({ cls: "mlw-map-chip", text: t || "·" });
			if (!m.branches.length) chips.createSpan({ cls: "mlw-faint", text: "아직 가지가 없어요" });
			c.createDiv({ cls: "mlw-card-foot" }).createSpan({ text: `고친 날 ${moment(m.mtime).format("YYYY-MM-DD")}` });
			const open = () => void openMindmap(this.plugin, m.path, this.leaf, this.mapBack());
			c.addEventListener("click", open);
			c.addEventListener("keydown", (e) => {
				if (e.key === "Enter") open();
			});
			c.addEventListener("contextmenu", (e) => {
				e.preventDefault();
				const menu = new Menu();
				menu.addItem((i) => i.setTitle("열기").setIcon("git-fork").onClick(open));
				menu.addItem((i) => i.setTitle("새 탭에서 열기").setIcon("file-plus").onClick(() => void openMindmap(this.plugin, m.path)));
				menu.addItem((i) => i.setTitle("마크다운으로 열기").setIcon("file-text").onClick(() => void this.app.workspace.openLinkText(m.path, "", "tab")));
				menu.addSeparator();
				menu.addItem((i) =>
					i
						.setTitle("지우기")
						.setIcon("trash-2")
						.setWarning(true)
						.onClick(async () => {
							const f = this.app.vault.getAbstractFileByPath(m.path);
							if (!(f instanceof TFile)) return;
							const ans = await confirmDelete(this.app, { title: "마인드맵 지우기", removes: [m.path], footer: "파일은 휴지통으로 가서 되살릴 수 있어요." });
							if (ans !== "delete") return;
							await this.app.fileManager.trashFile(f);
						}),
				);
				menu.showAtMouseEvent(e);
			});
		}
	}

	async newMap(): Promise<void> {
		const e = this.d?.element;
		if (!e) return;
		const v = await askForm(this.app, {
			title: "새 마인드맵",
			desc: "가운데 들어갈 주제를 적어 주세요. 나중에 바꿔도 돼요.",
			fields: [{ key: "title", label: "중심 주제", type: "text", value: "", placeholder: "예: 다음 책 구상" }],
			cta: "만들기",
			validate: (x) => (!x.title ? ["주제를 적어 주세요."] : []),
		});
		if (!v) return;
		await createMindmap(this.plugin, mapsDir(e), v.title, { leaf: this.leaf, back: this.mapBack() });
	}

	// ─────────── 작품 ───────────

	private renderWorks(body: HTMLElement): void {
		if (!this.works.length) {
			const e = body.createDiv({ cls: "mlw-empty" });
			e.createEl("p", { text: "긴 글(소설 · 에세이집 · 책)을 장과 장면으로 나눠 쓰는 곳이에요." });
			e.createEl("p", { cls: "mlw-faint", text: "바인더로 구성하고, 코르크보드 · 아웃라인으로 기획하고, 집중 모드로 써요. 다 쓰면 PDF 한 권으로 엮어요." });
			const b = e.createEl("button", { cls: "mod-cta", text: "첫 작품 만들기", attr: { type: "button" } });
			b.addEventListener("click", () => void this.newWork());
			return;
		}
		const grid = body.createDiv({ cls: "mlw-cards mlw-works" });
		for (const w of this.works) {
			const c = grid.createDiv({ cls: "mlw-card mlw-work", attr: { tabindex: "0", role: "button" } });
			const top = c.createDiv({ cls: "mlw-work-top" });
			setIcon(top.createSpan({ cls: "mlw-ic" }), "book-open");
			top.createSpan({ cls: "mlw-work-status", text: w.meta.status });
			c.createDiv({ cls: "mlw-card-title", text: w.meta.title });
			const info = c.createDiv({ cls: "mlw-card-text" });
			info.createDiv({ text: `${w.docs}개 문서 · ${fmtNum(w.chars)}자` });
			if (w.meta.deadline) info.createDiv({ text: `마감 ${w.meta.deadline}` });
			if (w.meta.target) {
				const pct = Math.min(100, (w.chars / w.meta.target) * 100);
				const bar = c.createDiv({ cls: "mlw-work-bar" });
				bar.createDiv({ cls: "mlw-work-fill", attr: { style: `width:${pct}%` } });
				c.createDiv({ cls: "mlw-card-foot" }).createSpan({ text: `목표 ${fmtNum(w.meta.target)}자 · ${Math.floor(pct)}%` });
			} else c.createDiv({ cls: "mlw-card-foot" }).createSpan({ text: w.updated ? `고친 날 ${w.updated}` : "" });
			const open = () => void openWork(this.plugin, w.meta.path, this.leaf);
			c.addEventListener("click", open);
			c.addEventListener("keydown", (e) => {
				if (e.key === "Enter") open();
			});
			c.addEventListener("contextmenu", (e) => {
				e.preventDefault();
				const m = new Menu();
				m.addItem((i) => i.setTitle("열기").setIcon("book-open").onClick(open));
				m.addItem((i) => i.setTitle("새 탭에서 열기").setIcon("file-plus").onClick(() => void openWork(this.plugin, w.meta.path)));
				m.addItem((i) => i.setTitle("작품 허브 파일 열기").setIcon("file-text").onClick(() => void this.app.workspace.openLinkText(w.meta.path, "", "tab")));
				m.showAtMouseEvent(e);
			});
		}
	}

	async newWork(): Promise<void> {
		const e = this.d?.element;
		if (!e) return;
		const v = await askForm(this.app, {
			title: "새 작품",
			desc: "작품마다 폴더가 하나 생겨요. 목표와 마감은 나중에 정해도 돼요.",
			fields: [
				{ key: "title", label: "제목", type: "text", value: "", placeholder: "예: 바다의 시간" },
				{ key: "target", label: "목표 글자 수", type: "text", value: "", placeholder: "예: 80000 (공백 제외)" },
				{ key: "deadline", label: "마감일", type: "date", value: "" },
			],
			cta: "만들기",
			validate: (x) => [!x.title ? "제목을 적어 주세요." : "", x.target && !/^\d[\d,]*$/.test(x.target) ? "목표는 숫자로 적어 주세요." : ""].filter(Boolean),
		});
		if (!v) return;
		try {
			const hub = await createWork(this.app, e, v.title, v.target ? Number(v.target.replace(/,/g, "")) : 0, v.deadline);
			await openWork(this.plugin, hub, this.leaf);
		} catch (err) {
			new Notice(`작품을 만들지 못했어요: ${(err as Error).message}`);
		}
	}

	private dateLabel(p: Piece): string {
		if (!p.date) return "";
		const m = moment(p.date, "YYYY-MM-DD");
		return p.date === today() ? "오늘" : m.year() === moment().year() ? m.format("M월 D일") : m.format("YYYY. M. D.");
	}

	private renderCards(body: HTMLElement, pieces: Piece[]): void {
		const grid = body.createDiv({ cls: "mlw-cards" });
		for (const p of pieces) {
			const c = grid.createDiv({ cls: "mlw-card", attr: { tabindex: "0", role: "button" } });
			c.createDiv({ cls: `mlw-card-title${p.title ? "" : " is-untitled"}`, text: titleOf(p) });
			if (p.prompt) c.createDiv({ cls: "mlw-card-prompt", text: `주제 · ${p.prompt}` });
			c.createDiv({ cls: "mlw-card-text", text: p.excerpt || "(빈 글)" });
			const f = c.createDiv({ cls: "mlw-card-foot" });
			f.createSpan({ text: this.dateLabel(p) });
			f.createSpan({ text: `${fmtNum(p.chars)}자` });
			c.addEventListener("click", () => void this.openPiece(p.path));
			c.addEventListener("keydown", (e) => {
				if (e.key === "Enter") void this.openPiece(p.path);
			});
			c.addEventListener("contextmenu", (e) => {
				e.preventDefault();
				this.pieceMenu(e, p);
			});
		}
	}

	private renderList(body: HTMLElement, pieces: Piece[]): void {
		for (const g of groupByMonth(pieces)) {
			const sec = body.createDiv({ cls: "mlw-month" });
			const mh = sec.createDiv({ cls: "mlw-month-h" });
			mh.createSpan({ text: monthLabel(g.month) });
			mh.createSpan({ cls: "mlw-faint", text: `${g.pieces.length}편 · ${fmtNum(g.pieces.reduce((n, p) => n + p.chars, 0))}자` });
			for (const p of g.pieces) {
				const r = sec.createDiv({ cls: "mlw-row", attr: { tabindex: "0", role: "button" } });
				const day = r.createDiv({ cls: "mlw-row-day" });
				if (p.date) {
					const m = moment(p.date, "YYYY-MM-DD");
					day.createDiv({ cls: "mlw-row-d", text: m.format("D") });
					day.createDiv({ cls: "mlw-row-w", text: WEEKDAYS_KO[m.day()] });
				}
				const main = r.createDiv({ cls: "mlw-row-main" });
				main.createDiv({ cls: `mlw-row-title${p.title ? "" : " is-untitled"}`, text: titleOf(p) });
				if (p.excerpt) main.createDiv({ cls: "mlw-row-text", text: p.excerpt });
				r.createDiv({ cls: "mlw-row-n", text: `${fmtNum(p.chars)}자` });
				r.addEventListener("click", () => void this.openPiece(p.path));
				r.addEventListener("keydown", (e) => {
					if (e.key === "Enter") void this.openPiece(p.path);
				});
				r.addEventListener("contextmenu", (e) => {
					e.preventDefault();
					this.pieceMenu(e, p);
				});
			}
		}
	}

	private renderDate(body: HTMLElement, pieces: Piece[]): void {
		const nav = body.createDiv({ cls: "mlw-cal-nav" });
		const prev = nav.createEl("button", { cls: "clickable-icon", attr: { type: "button", "aria-label": "이전 달" } });
		setIcon(prev, "chevron-left");
		nav.createSpan({ cls: "mlw-cal-title", text: monthLabel(this.month) });
		const next = nav.createEl("button", { cls: "clickable-icon", attr: { type: "button", "aria-label": "다음 달" } });
		setIcon(next, "chevron-right");
		if (this.month !== thisMonth()) {
			const t = nav.createEl("button", { cls: "mlw-cal-today", text: "이번 달", attr: { type: "button" } });
			t.addEventListener("click", () => this.goMonth(thisMonth(), body));
		}
		const st = monthStats(this.month, pieces);
		nav.createSpan({ cls: "mlw-faint mlw-cal-stats", text: `${st.pieces}편 · ${st.days}일 · ${fmtNum(st.chars)}자` });
		prev.addEventListener("click", () => this.goMonth(shiftMonth(this.month, -1), body));
		next.addEventListener("click", () => this.goMonth(shiftMonth(this.month, 1), body));

		const cal = body.createDiv({ cls: "mlw-cal" });
		for (const w of WEEK_MONDAY) cal.createDiv({ cls: "mlw-cal-wd", text: w });
		const t = today();
		for (const week of monthGrid(this.month, pieces, true)) {
			for (const c of week) {
				const cell = cal.createDiv({ cls: `mlw-cal-cell${c.inMonth ? "" : " is-out"}${c.iso === t ? " is-today" : ""}${c.pieces.length ? " has-pieces" : ""}` });
				cell.createDiv({ cls: "mlw-cal-day", text: String(c.day) });
				const shown = Platform.isMobile ? 1 : 3;
				for (const p of c.pieces.slice(0, shown)) {
					const it = cell.createDiv({ cls: `mlw-cal-item${p.title ? "" : " is-untitled"}`, text: titleOf(p), attr: { role: "button", tabindex: "0" } });
					tip(it, `${titleOf(p)} · ${fmtNum(p.chars)}자`);
					it.addEventListener("click", (e) => {
						e.stopPropagation();
						void this.openPiece(p.path);
					});
					it.addEventListener("contextmenu", (e) => {
						e.preventDefault();
						e.stopPropagation();
						this.pieceMenu(e, p);
					});
				}
				if (c.pieces.length > shown) {
					const more = cell.createDiv({ cls: "mlw-cal-more", text: `+${c.pieces.length - shown}` });
					more.addEventListener("click", (e) => {
						e.stopPropagation();
						this.dayMenu(e, c.pieces);
					});
				}
			}
		}
	}

	private dayMenu(ev: MouseEvent, pieces: Piece[]): void {
		const m = new Menu();
		for (const p of pieces) m.addItem((i) => i.setTitle(`${titleOf(p)} · ${fmtNum(p.chars)}자`).onClick(() => void this.openPiece(p.path)));
		m.showAtMouseEvent(ev);
	}

	private goMonth(month: string, body: HTMLElement): void {
		this.month = month;
		this.renderLibBody(body);
		this.app.workspace.requestSaveLayout();
	}

	// ─────────── write ───────────

	private renderWrite(root: HTMLElement): void {
		const layout = root.createDiv({ cls: `mlw-write${this.sideOpen ? "" : " is-side-closed"}` });
		this.sideEl = layout.createDiv({ cls: "mlw-side" });
		const main = layout.createDiv({ cls: "mlw-main" });
		const top = main.createDiv({ cls: "mlw-top" });
		const back = top.createEl("button", { cls: "mlw-back", attr: { type: "button" } });
		setIcon(back.createSpan({ cls: "mlw-ic" }), "arrow-left");
		back.appendText("서재");
		back.addEventListener("click", () => void this.backToLibrary());
		const sideBtn = top.createEl("button", { cls: "clickable-icon mlw-side-btn", attr: { type: "button", "aria-label": this.sideOpen ? "글 목록 닫기" : "글 목록 열기" } });
		setIcon(sideBtn, this.sideOpen ? "panel-left-close" : "panel-left-open");
		sideBtn.addEventListener("click", () => {
			this.sideOpen = !this.sideOpen;
			layout.toggleClass("is-side-closed", !this.sideOpen);
			setIcon(sideBtn, this.sideOpen ? "panel-left-close" : "panel-left-open");
			sideBtn.setAttr("aria-label", this.sideOpen ? "글 목록 닫기" : "글 목록 열기");
			this.app.workspace.requestSaveLayout();
		});
		top.createDiv({ cls: "mlw-spacer" });
		const add = top.createEl("button", { cls: "clickable-icon", attr: { type: "button", "aria-label": "새 글" } });
		setIcon(add, "plus");
		add.addEventListener("click", () => void this.newPiece());
		const focus = top.createEl("button", { cls: "mlw-focus-btn", attr: { type: "button" } });
		setIcon(focus.createSpan({ cls: "mlw-ic" }), "maximize-2");
		focus.appendText("집중");
		tip(focus, "눈 · 별 · 비 풍경 속 엽서에 글만 남겨요 (음악 · 타자 소리)");
		focus.addEventListener("click", () => void this.enterFocus(focus));
		const more = top.createEl("button", { cls: "clickable-icon", attr: { type: "button", "aria-label": "더 보기" } });
		setIcon(more, "more-horizontal");
		more.addEventListener("click", (ev) => {
			const p = this.d?.pieces.find((x) => x.path === this.editor?.path);
			const ed = this.editor;
			if (!ed) return;
			const m = new Menu();
			m.addItem((i) => i.setTitle("마크다운 파일로 열기").setIcon("file-text").onClick(() => void this.app.workspace.openLinkText(ed.path, "", "tab")));
			m.addSeparator();
			m.addItem((i) => i.setTitle("이 글 삭제").setIcon("trash-2").setWarning(true).onClick(() => void this.deletePiece(p?.path ?? ed.path)));
			m.showAtMouseEvent(ev);
		});
		this.colEl = main.createDiv({ cls: "mlw-col" });
		this.renderSide();
		this.renderCol();
	}

	private renderCol(): void {
		if (this.scene && this.editor) {
			this.scene.slot.empty();
			this.editor.mount(this.scene.slot, this.scene);
			return;
		}
		const col = this.colEl;
		if (!col || !this.editor) return;
		col.empty();
		this.bannerEl = col.createDiv({ cls: "mlwp-banner-slot" });
		this.rerenderPrompts();
		this.editor.mount(col);
	}

	// ─────────── focus mode ───────────

	/** Open the scene growing out of `from` (the 집중 button). */
	async enterFocus(from?: HTMLElement): Promise<void> {
		const ed = this.editor;
		if (!ed || this.scene) return;
		if (this.blockedByConflict()) return;
		await ed.flush();
		const r = from?.getBoundingClientRect();
		const scene = new FocusScene(
			this.containerEl.ownerDocument,
			{
				prefs: loadFocusPrefs(this.app),
				savePrefs: (p) => saveFocusPrefs(this.app, p),
				backgroundUrl: (t) => focusBackgroundUrl(this.app, this.d?.element, t),
				requestExit: () => void this.exitFocus(),
				date: ed.date,
			},
			r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null,
		);
		this.scene = scene;
		this.colEl?.empty();
		ed.dispose();
		ed.mount(scene.slot, scene);
		scene.open();
	}

	async exitFocus(): Promise<void> {
		const scene = this.scene;
		const ed = this.editor;
		if (!scene || scene.isClosed) return;
		if (ed) {
			await ed.flush();
			await ed.commitTitle();
		}
		const closing = scene.close();
		this.scene = null;
		if (ed && this.colEl) {
			ed.dispose();
			this.renderCol();
		}
		await closing;
		this.renderSide();
	}

	private renderSide(): void {
		const side = this.sideEl;
		if (!side || !this.d) return;
		side.empty();
		const h = side.createDiv({ cls: "mlw-side-h" });
		h.createSpan({ text: `글 ${this.d.pieces.length}편` });
		const list = side.createDiv({ cls: "mlw-side-list" });
		const cur = this.editor?.path;
		for (const g of groupByMonth(this.d.pieces)) {
			list.createDiv({ cls: "mlw-side-month", text: monthLabel(g.month) });
			for (const p of g.pieces) {
				const it = list.createDiv({ cls: `mlw-side-item${p.path === cur ? " is-on" : ""}`, attr: { role: "button", tabindex: "0" } });
				const live = p.path === cur && this.editor ? this.editor.title : p.title;
				it.createDiv({ cls: `mlw-side-title${live ? "" : " is-untitled"}`, text: live || UNTITLED });
				const meta = it.createDiv({ cls: "mlw-side-meta" });
				meta.createSpan({ text: this.dateLabel(p) });
				meta.createSpan({ text: `${fmtNum(p.chars)}자` });
				it.addEventListener("click", () => void this.openPiece(p.path));
				it.addEventListener("contextmenu", (e) => {
					e.preventDefault();
					this.pieceMenu(e, p);
				});
			}
		}
	}
}

export async function activateWriting(plugin: MyLogsPlugin, from?: WorkspaceLeaf): Promise<void> {
	const ws = plugin.app.workspace;
	let leaf = ws.getLeavesOfType(VIEW_TYPE_WRITING)[0];
	if (!leaf) {
		leaf = from ?? ws.getLeaf("tab");
		await leaf.setViewState({ type: VIEW_TYPE_WRITING, active: true });
	}
	await ws.revealLeaf(leaf);
}
