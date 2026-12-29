/**
 * 책 쓰기 (`mylogs-book`) — a project's manuscript as a book: chapters on the left, the paper in the
 * middle, 개요 · 퇴고 메모 · 쓰기 메모 · 마인드맵 · 삽화 · 도표 on the side. The writer writes; nothing here writes for them.
 *
 * Saving: every pause writes the file, only when it still holds what the paper started from. A change
 * from elsewhere on other lines is taken in; on the same lines the writer chooses and the other
 * version is put in `90 이전 버전`.
 */

import { debounce, ItemView, MarkdownRenderer, Component, Menu, Notice, Platform, requestUrl, setIcon, TFile, type TAbstractFile, type ViewStateResult, type WorkspaceLeaf } from "obsidian";
import type { EditorState } from "@codemirror/state";
import type MyLogsPlugin from "../main.ts";
import { mountAppNav } from "../ui/nav.ts";
import { pickTarget } from "../ui/mobile.ts";
import { tip } from "../ui/tip.ts";
import { fmtNum } from "../writing/model.ts";
import { MindmapEditor } from "../mindmap/editor.ts";
import { parseMindmap } from "../mindmap/model.ts";
import { createMindmap, openMindmap } from "../mindmap/view.ts";
import { mimeOf } from "../studio/s3.ts";
import { obsidianSend, s3Config } from "../studio/settings.ts";
import { canPdf } from "../writing/work/compile.ts";
import { BookEditor } from "./editor.ts";
import { BookChart } from "./chart.ts";
import { BookIllust } from "./illust.ts";
import { branchesToMarkdown, type Chapter, chapterOf, type Heading, headingAt, type Manuscript, mergeText, openingSide, outlineOf, parseBlocks, type PlacedNote, quoteRange, revisionNotes, type Side } from "./model.ts";
import { addNote, changeNote, noteTarget, removeNote } from "./state.ts";
import { type Page, type PageChapter, paginate, piecesOf, spreadOf, spreadPages } from "./pages.ts";
import { PhotoCache, PhotoError, storePhoto, withoutSignedAddress } from "./photos.ts";
import type { BookSide } from "./side-shared.ts";
import { allMaps, bookMap, ConflictError, fileOf, keepVersion, loadPrefs, manuscriptsOf, mapsFolder, noteDayStart, readChapters, resolveMap, sameMap, savePdf, savePrefs, saveText, setBookMap, today, touchUpdated, withFm } from "./store.ts";
import { chapterDone, UNWRITTEN, WRITTEN } from "../morning/do-model.ts";
import { findKoPub, koPubLoads } from "./fonts.ts";
import { BOOK_CSS, type FoundFonts, fontFaces, PRINT_CSS, TRIMS, trimVars } from "./style.ts";

export const VIEW_TYPE_BOOK = "mylogs-book";
const SAVE_MS = 900;
const FONT_PAGE = "https://www.kopus.org/biz-electronic-font2/";
const CSS_ID = "mylogs-book-type";
/** The side panels follow the typing this long after it pauses. */
const FOLLOW_MS = 200;
const NOTE_KEY = Platform.isMacOS ? "⌘⇧M" : "Ctrl+Shift+M";

export class BookView extends ItemView {
	plugin: MyLogsPlugin;
	/** Hub path of the project. */
	private project = "";
	private folder = "";
	private want = "";
	private m: Manuscript | null = null;
	private chapters: Chapter[] = [];
	private at = 0;
	private side: Side = null;
	/** The writer chose a side in this view: the width no longer decides. */
	private sidePicked = false;
	private followTimer: number | null = null;
	/** The box a 퇴고 메모 is typed in. */
	private noteBox: HTMLElement | null = null;
	private outline: Heading[] = [];
	private mapScope: "chapter" | "book" = "chapter";
	private mode: "write" | "read" = "write";
	private prefs: ReturnType<typeof loadPrefs>;

	private root!: HTMLElement;
	private els: { list?: HTMLElement; desk?: HTMLElement; paper?: HTMLElement; side?: HTMLElement; read?: HTMLElement; bar?: HTMLElement; status?: HTMLElement; count?: HTMLElement; memo?: HTMLElement; focusBar?: HTMLElement; foot?: HTMLElement; main?: HTMLElement; revs?: HTMLElement } = {};
	private ed: BookEditor | null = null;
	/** Undo history of the chapters seen, as long as their file is unchanged. */
	private states = new Map<string, EditorState>();
	private file: TFile | null = null;
	/** File text the paper started from. */
	private base = "";
	private conflict: "" | "changed" | "gone" = "";
	private timer: number | null = null;
	private saving: Promise<void> = Promise.resolve();
	private opening = false;
	private photos: PhotoCache;
	private map: { file: TFile; ed: MindmapEditor; base: string } | null = null;
	private bookMapFile: TFile | null | undefined;
	private pages: Page[] = [];
	private spread = 0;
	private readRun = 0;
	private layer: HTMLElement | null = null;
	private focusTimer: number | null = null;
	private fonts: FoundFonts | undefined;
	private hasFont = true;
	private memoComponent: Component | null = null;
	private loaded = false;
	private illust: BookIllust;
	private chart: BookChart;

	constructor(leaf: WorkspaceLeaf, plugin: MyLogsPlugin) {
		super(leaf);
		this.plugin = plugin;
		this.prefs = loadPrefs(plugin);
		this.photos = new PhotoCache(plugin.privateImages);
		this.illust = new BookIllust(plugin, this.sideHooks("illust"));
		this.chart = new BookChart(plugin, this.sideHooks("chart"));
	}

	/** The view as the 삽화 and 도표 sides see it. */
	private sideHooks(side: "illust" | "chart"): BookSide {
		return {
			project: () => this.project,
			path: () => this.file?.path ?? "",
			editor: () => this.ed,
			locked: () => !!this.conflict,
			store: (f) => this.store(f),
			shown: () => this.side === side && this.mode === "write",
			show: () => this.showSide(side),
			toggle: () => this.setSide(side),
			redraw: () => {
				this.layoutSides();
				if (this.side === side) this.renderSide();
			},
			uncover: () => this.uncover(),
		};
	}

	getViewType(): string {
		return VIEW_TYPE_BOOK;
	}
	getDisplayText(): string {
		return this.m ? `책 쓰기 · ${this.bookName}` : "책 쓰기";
	}
	getIcon(): string {
		return "book-open";
	}
	renderedPaths(): string[] {
		return [this.file?.path ?? this.project];
	}
	get projectPath(): string {
		return this.project;
	}
	private get bookName(): string {
		return this.project.slice(this.project.lastIndexOf("/") + 1).replace(/\.md$/, "");
	}
	private get chapter(): Chapter | undefined {
		return this.chapters[this.at];
	}
	private get dirty(): boolean {
		return !!this.ed && !!this.file && this.ed.text !== this.base;
	}

	getState(): Record<string, unknown> {
		return { ...super.getState(), project: this.project, chapter: this.chapter?.path ?? this.want };
	}

	async setState(state: unknown, result: ViewStateResult): Promise<void> {
		const s = (state ?? {}) as { project?: string; chapter?: string };
		if (typeof s.chapter === "string") this.want = s.chapter;
		if (typeof s.project === "string" && s.project !== this.project) {
			if (!(await this.leave())) return;
			this.project = s.project;
			this.folder = s.project.slice(0, s.project.lastIndexOf("/"));
			if (this.loaded) await this.loadBook();
		}
		await super.setState(state, result);
	}

	async onOpen(): Promise<void> {
		mountAppNav(this);
		this.contentEl.addClass("bk");
		this.paintCss();
		this.root = this.contentEl.createDiv({ cls: "bk-root" });
		const later = debounce(() => void this.refreshList(), 500, true);
		const near = (p: string) => !!this.folder && p.startsWith(this.folder + "/") && p.endsWith(".md");
		this.registerEvent(this.app.vault.on("modify", (f) => void this.modified(f)));
		this.registerEvent(this.app.vault.on("create", (f) => near(f.path) && later()));
		this.registerEvent(this.app.vault.on("rename", (f, old) => (near(f.path) || near(old)) && later()));
		this.registerEvent(
			this.app.vault.on("delete", (f) => {
				if (f === this.file) {
					this.conflict = "gone";
					this.renderConflict();
				}
				if (near(f.path)) later();
			}),
		);
		this.registerEvent(this.app.workspace.on("quit", (tasks) => tasks.addPromise(this.leave(true).then(() => undefined))));
		this.registerDomEvent(window, "blur", () => void this.flush());
		const ro = new ResizeObserver(() => this.fit());
		ro.observe(this.root);
		this.register(() => ro.disconnect());
		void this.findFont();
		this.loaded = true;
		if (this.project) await this.loadBook();
	}

	async onClose(): Promise<void> {
		this.illust.dispose();
		this.chart.dispose();
		await this.leave(true);
		this.exitFocus();
		this.closeMap();
		this.ed?.destroy();
		this.ed = null;
		this.photos.clear();
		this.memoComponent?.unload();
		if (this.focusTimer) window.clearTimeout(this.focusTimer);
		if (this.followTimer) window.clearTimeout(this.followTimer);
	}

	// ─────────── 원고 ───────────

	private async loadBook(): Promise<void> {
		const all = manuscriptsOf(this.app, this.folder);
		const chosen = this.prefs.folders[this.folder];
		this.m = all.find((x) => this.want.startsWith(x.path + "/")) ?? all.find((x) => x.path === chosen) ?? all[0] ?? null;
		this.bookMapFile = undefined;
		this.render();
		if (!this.m) return;
		this.chapters = await readChapters(this.app, this.m);
		const last = this.want || this.prefs.last[this.m.path];
		this.at = Math.max(0, this.chapters.findIndex((c) => c.path === last));
		this.want = "";
		(this.leaf as unknown as { updateHeader?: () => void }).updateHeader?.();
		await this.openChapter(this.at, true);
	}

	private async refreshList(): Promise<void> {
		if (!this.m) return void (this.project && this.loadBook());
		const now = manuscriptsOf(this.app, this.folder).find((x) => x.path === this.m!.path);
		if (!now) return;
		this.m = now;
		const chapters = await readChapters(this.app, now);
		const cur = this.file?.path;
		this.chapters = chapters;
		const i = chapters.findIndex((c) => c.path === cur);
		if (i >= 0) this.at = i;
		this.countNow();
		this.renderList();
	}

	private async pickManuscript(ev: MouseEvent): Promise<void> {
		const menu = new Menu();
		for (const x of manuscriptsOf(this.app, this.folder))
			menu.addItem((i) =>
				i
					.setTitle(`${x.name} (${x.chapters.length})`)
					.setChecked(x.path === this.m?.path)
					.onClick(async () => {
						if (x.path === this.m?.path || !(await this.leave())) return;
						this.prefs.folders[this.folder] = x.path;
						savePrefs(this.plugin, this.prefs);
						this.want = "";
						await this.loadBook();
					}),
			);
		menu.showAtMouseEvent(ev);
	}

	async openChapter(i: number, force = false): Promise<void> {
		const c = this.chapters[i];
		if (!c || this.opening) return;
		if (this.mode === "read" && !force) return this.goChapterPage(i);
		if (!force && i === this.at) return this.ed?.focus();
		this.opening = true;
		try {
			if (!force && !(await this.leave())) return;
			this.dropNoteBox();
			const f = fileOf(this.app, c.path);
			if (!f) return void new Notice("꼭지 파일을 찾지 못했어요");
			const text = await this.app.vault.read(f);
			if (this.file && this.ed?.state && this.file !== f) this.states.set(this.file.path, this.ed.state);
			this.file = f;
			this.base = text;
			this.at = i;
			this.conflict = "";
			this.chapters[i] = chapterOf(f.path, text);
			this.ed?.open(text, this.states.get(f.path));
			this.setStatus("");
			this.countNow();
			this.renderList();
			this.renderFoot();
			this.renderConflict();
			this.renderSide();
			if (this.els.desk) this.els.desk.scrollTop = 0;
			if (this.states.has(f.path)) this.ed?.view?.dispatch({ scrollIntoView: true });
			this.prefs.last[this.m!.path] = f.path;
			savePrefs(this.plugin, this.prefs);
			this.app.workspace.requestSaveLayout();
			if (!Platform.isMobile && !force) this.ed?.focus();
		} finally {
			this.opening = false;
		}
	}

	private step(d: 1 | -1): void {
		void this.openChapter(this.at + d);
	}

	// ─────────── 저장 ───────────

	private changed(): void {
		this.countNow();
		if (this.conflict) return;
		this.setStatus("쓰는 중");
		this.schedule();
	}

	private schedule(ms = SAVE_MS): void {
		if (this.timer) window.clearTimeout(this.timer);
		this.timer = window.setTimeout(() => void this.flush(), ms);
	}

	/** Save now. Nothing is written when nothing changed. */
	private flush(): Promise<void> {
		if (this.timer) window.clearTimeout(this.timer);
		this.timer = null;
		this.saving = this.saving.then(() => this.write()).catch((e: Error) => {
			this.setStatus("저장 못 함");
			new Notice(`저장하지 못했어요. 쓴 글은 화면에 그대로 있어요: ${e.message}`, 8000);
			this.schedule(5000);
		});
		return this.saving;
	}

	private async write(): Promise<void> {
		const ed = this.ed;
		const f = this.file;
		if (!ed || !f || this.conflict || !this.dirty) return;
		for (let attempt = 0; attempt < 3; attempt++) {
			let text = ed.text;
			const dated = touchUpdated(text);
			// not in the middle of a syllable; the date can wait for the next save
			if (dated !== text && !ed.composing) {
				ed.apply(dated);
				text = ed.text;
			}
			try {
				const before = this.base;
				await saveText(this.app, f, text, before);
				this.noteStart(f.path, before);
				this.base = text;
				this.setStatus(this.dirty ? "쓰는 중" : "저장됨");
				if (this.dirty) this.schedule();
				return;
			} catch (e) {
				if (!(e instanceof ConflictError)) {
					this.setStatus("저장 못 함");
					new Notice(`저장하지 못했어요. 쓴 글은 화면에 그대로 있어요: ${(e as Error).message}`, 8000);
					this.schedule(5000);
					return;
				}
				if (!(await this.takeIn(f))) return;
				if (!this.dirty) return;
			}
		}
		this.schedule();
	}

	/**
	 * Bring a change from elsewhere onto the paper. False when it touches the same lines as unsaved words.
	 * Runs only inside the save queue, and reads the file after waiting for the syllable being typed:
	 * merging an older reading would take back words saved in the meantime.
	 */
	private async takeIn(f: TFile): Promise<boolean> {
		const ed = this.ed!;
		for (let i = 0; ed.composing && i < 50; i++) await sleep(100);
		if (ed.composing) {
			this.schedule();
			return false;
		}
		const theirs = await this.app.vault.read(f);
		if (theirs === this.base) return true;
		const merged = mergeText(this.base, ed.text, theirs);
		if (merged === null) {
			this.conflict = "changed";
			this.setStatus("");
			this.renderConflict();
			return false;
		}
		ed.apply(merged);
		this.base = theirs;
		return true;
	}

	private async modified(f: TAbstractFile): Promise<void> {
		if (!(f instanceof TFile)) return;
		if (this.map && f === this.map.file) {
			const text = await this.app.vault.read(f);
			if (this.map?.file === f && text !== this.map.base) {
				this.map.base = text;
				this.map.ed.load(text);
			}
			return;
		}
		if (f === this.file && this.ed) {
			// after any save under way, which may be the cause of this event
			this.saving = this.saving.then(async () => {
				if (f !== this.file || !this.ed || this.conflict) return;
				const before = this.base;
				if (!(await this.takeIn(f)) || this.base === before) return;
				this.countNow();
				if (this.side === "memo") this.renderSide();
				if (this.dirty) this.schedule();
			}).catch(() => this.schedule());
			return;
		}
		const i = this.chapters.findIndex((c) => c.path === f.path);
		if (i >= 0) {
			this.chapters[i] = chapterOf(f.path, await this.app.vault.cachedRead(f));
			this.renderList();
		}
	}

	/** Save before moving on. False = stay here (something still needs the writer). */
	private async leave(closing = false): Promise<boolean> {
		if (!this.ed || !this.file) return true;
		if (this.ed.uploading && !closing) {
			new Notice("사진을 올리는 중이에요. 끝나면 이동해 주세요.");
			return false;
		}
		this.ed.settle();
		await this.flush();
		if (!this.dirty) return true;
		if (!closing) {
			new Notice(this.conflict ? "먼저 위에서 어느 글을 남길지 골라 주세요." : "아직 저장하지 못한 글이 있어요.");
			return false;
		}
		await this.rescue();
		return true;
	}

	/** The screen is going away with words the file could not take: keep them as a version. */
	private async rescue(): Promise<void> {
		try {
			const path = await keepVersion(this.app, this.folder, this.file!.basename, this.ed!.text);
			new Notice(`저장하지 못한 글을 따로 두었어요: ${path}`, 15000);
		} catch (e) {
			new Notice(`쓴 글을 저장하지 못했어요: ${(e as Error).message}`, 15000);
		}
	}

	private renderConflict(): void {
		const bar = this.els.bar;
		if (!bar) return;
		bar.empty();
		bar.toggle(!!this.conflict);
		if (!this.conflict) return;
		const btn = (text: string, fn: () => Promise<void>) => {
			const b = bar.createEl("button", { text, attr: { type: "button" } });
			b.addEventListener("click", () => void fn().catch((e: Error) => new Notice(`저장하지 못했어요: ${e.message}`)));
		};
		const done = () => {
			this.conflict = "";
			this.renderConflict();
			this.countNow();
			this.renderSide();
			this.setStatus("저장됨");
		};
		if (this.conflict === "gone") {
			bar.createSpan({ text: "이 꼭지 파일이 없어졌어요. 쓴 글은 화면에 있어요." });
			btn("파일 다시 만들기", async () => {
				const text = this.ed!.text;
				const path = this.file!.path;
				this.file = await this.app.vault.create(path, text);
				this.base = text;
				done();
			});
			return;
		}
		bar.createSpan({ text: "같은 곳이 다른 데서도 바뀌었어요. 고르지 않은 글은 「이전 버전」에 남겨요." });
		btn("화면의 글 남기기", async () => {
			const theirs = await this.app.vault.read(this.file!);
			await keepVersion(this.app, this.folder, this.file!.basename, theirs);
			const mine = this.ed!.text;
			await saveText(this.app, this.file!, mine, theirs);
			this.base = mine;
			done();
		});
		btn("파일의 글 가져오기", async () => {
			const theirs = await this.app.vault.read(this.file!);
			await keepVersion(this.app, this.folder, this.file!.basename, this.ed!.text);
			this.ed!.apply(theirs, true);
			this.base = theirs;
			done();
		});
	}

	private setStatus(s: string): void {
		this.els.status?.setText(s);
	}

	/** For 「아침 시작」: how long the book was before today's first save. */
	private noteStart(path: string, before: string): void {
		if (!this.m) return;
		const others = this.chapters.reduce((n, c) => n + (c.path === path ? 0 : c.chars), 0);
		noteDayStart(this.app, today(), this.m.path, others + chapterOf(path, before).chars);
	}

	/** The chapter's own `status`: written, or still being written. */
	private markWritten(on: boolean): void {
		this.ed?.rewrite((t) => withFm(t, "status", on ? WRITTEN : UNWRITTEN));
		void this.flush();
	}

	/** Go to a chapter of the book that is open (「아침 시작」). */
	async showChapter(path: string): Promise<void> {
		const i = this.chapters.findIndex((c) => c.path === path);
		if (i < 0) this.want = path;
		else if (i !== this.at) await this.openChapter(i);
	}

	private countNow(): void {
		if (!this.ed || !this.file) return;
		const c = chapterOf(this.file.path, this.ed.text);
		this.chapters[this.at] = c;
		this.els.count?.setText(c.target ? `${fmtNum(c.chars)} / ${fmtNum(c.target)}자` : `${fmtNum(c.chars)}자`);
		const row = this.els.list?.querySelector<HTMLElement>(`[data-i="${this.at}"]`);
		row?.querySelector(".bk-li-n")?.setText(fmtNum(c.chars));
		row?.querySelector(".bk-li-t")?.setText(c.title);
		this.els.list?.querySelector(".bk-list-sum")?.setText(this.sumText());
		if (this.els.memo) this.els.memo.setText(c.memos ? `메모 ${c.memos}` : "메모");
		if (this.els.revs) this.els.revs.setText(c.notes ? `퇴고 ${c.notes}` : "퇴고");
	}

	private sumText(): string {
		return `모두 ${fmtNum(this.chapters.reduce((n, c) => n + c.chars, 0))}자`;
	}

	// ─────────── 화면 ───────────

	private render(): void {
		const root = this.root;
		this.closeMap();
		this.dropNoteBox();
		this.ed?.destroy();
		this.ed = null;
		this.file = null;
		this.states.clear();
		root.empty();
		this.els = {};
		root.toggleClass("is-mobile", Platform.isMobile);
		const top = root.createDiv({ cls: "bk-top" });
		const btn = (parent: HTMLElement, icon: string, label: string, hint: string, fn: (e: MouseEvent) => void, cls = "") => {
			const b = parent.createEl("button", { cls: `bk-btn ${cls}`, attr: { type: "button", "aria-label": label || hint } });
			if (icon) setIcon(b.createSpan({ cls: "bk-ic" }), icon);
			const t = label ? b.createSpan({ cls: "bk-btn-t", text: label }) : null;
			if (hint) tip(b, hint);
			b.addEventListener("click", fn);
			return { b, t };
		};
		btn(top, "arrow-left", "프로젝트", "", () => void this.back());
		if (!this.m) {
			root.createDiv({ cls: "bk-none", text: "원고 폴더가 없어요. 「00 프롤로그.md」처럼 번호를 붙인 글이 세 개 넘게 든 폴더를 두면 열려요." });
			return;
		}
		btn(top, "panel-left", "", "꼭지 목록", () => {
			this.prefs.list = !this.prefs.list;
			savePrefs(this.plugin, this.prefs);
			this.layoutSides();
		});
		const many = manuscriptsOf(this.app, this.folder).length > 1;
		const name = btn(top, "", many ? `${this.m.name} ▾` : this.m.name, "", (e) => many && void this.pickManuscript(e), "bk-name");
		name.b.disabled = !many;
		top.createDiv({ cls: "bk-gap-x" });
		this.els.status = top.createSpan({ cls: "bk-status" });
		this.els.count = top.createSpan({ cls: "bk-count" });
		tip(this.els.count, "책에 들어가는 글자 수 (공백 포함, 메모 빼고)");
		const tools = top.createDiv({ cls: "bk-tools" });
		btn(tools, "list-tree", "개요", "이 장의 소제목", () => this.setSide("outline"), "is-write is-outline");
		btn(tools, "image", "사진", "커서가 있는 문단 아래에 넣어요. 끌어 놓거나 붙여넣어도 돼요", () => void this.ed?.choosePhoto(), "is-write");
		const draw = btn(tools, "palette", "삽화", "커서가 있는 문단(또는 고른 글)으로 삽화를 만들어요", () => this.illust.button(), "is-write is-illust");
		draw.b.addEventListener("mousedown", (e) => e.preventDefault());
		const chart = btn(tools, "bar-chart-3", "도표", "통계를 찾아 도표로 만들어 넣어요", () => this.chart.button(), "is-write is-chart");
		chart.b.addEventListener("mousedown", (e) => e.preventDefault());
		const memo = btn(tools, "sticky-note", "메모", "책에 안 들어가는 쓰기 메모", () => this.setSide("memo"), "is-write is-memo");
		this.els.memo = memo.t!;
		const ask = btn(tools, "message-square-plus", "", `커서가 있는 문단에 퇴고 메모 (${NOTE_KEY})`, () => this.askNote(), "is-write");
		// the selection on the paper is what the note quotes
		ask.b.addEventListener("mousedown", (e) => e.preventDefault());
		const revs = btn(tools, "list-checks", "퇴고", "고칠 곳 목록", () => this.setSide("revs"), "is-write is-revs");
		this.els.revs = revs.t!;
		btn(tools, "git-fork", "마인드맵", "", () => this.setSide("map"), "is-write is-map");
		btn(tools, "book-open", "책으로 보기", "", () => void this.toggleRead(), "is-read-btn");
		btn(tools, "maximize", "집중", "종이만 남겨요. Esc로 돌아와요", () => this.enterFocus(), "is-write");
		btn(tools, "more-horizontal", "", "더 보기", (e) => this.moreMenu(e));

		this.els.bar = root.createDiv({ cls: "bk-conflict" });
		this.els.bar.hide();
		const main = root.createDiv({ cls: "bk-main" });
		this.els.main = main;
		this.els.list = main.createDiv({ cls: "bk-list" });
		const desk = main.createDiv({ cls: "bk-desk" });
		this.els.desk = desk;
		if (!this.hasFont) this.renderFontHint();
		const paper = desk.createDiv({ cls: "bk-paper" });
		this.els.paper = paper;
		const sheet = paper.createDiv({ cls: "bk-sheet bk-type" });
		this.ed = new BookEditor(
			{
				changed: () => this.changed(),
				picture: (t) => this.pictureUrl(t, this.file?.path ?? ""),
				store: (f) => this.store(f),
				choose: () => this.chooseFile(),
				pasted: withoutSignedAddress,
				notice: (s) => void new Notice(s),
				part: () => this.chapter?.part ?? "",
				moved: (docChanged) => this.follow(docChanged),
				figureTools: (bar, el, f) => {
					this.illust.figureTools(bar, el, f);
					this.chart.figureTools(bar, el, f);
				},
				slotTools: (el) => this.illust.slotTools(el),
			},
			sheet,
		);
		// the empty paper under the text is the end of the text
		paper.addEventListener("mousedown", (e) => {
			if (e.target !== paper) return;
			e.preventDefault();
			this.ed?.focusEnd();
		});
		this.els.foot = desk.createDiv({ cls: "bk-foot" });
		this.els.side = main.createDiv({ cls: "bk-side" });
		this.els.read = main.createDiv({ cls: "bk-read", attr: { tabindex: "-1" } });
		this.els.read.addEventListener("keydown", (e) => this.readKey(e));
		root.onkeydown = (e) => this.key(e);
		this.layoutSides();
		this.fit();
	}

	private key(e: KeyboardEvent): void {
		const mod = e.metaKey || e.ctrlKey;
		// by key position, and also mid-syllable: a Korean keyboard is composing most of the time
		if (mod && e.shiftKey && !e.altKey && e.code === "KeyM") {
			e.preventDefault();
			e.stopPropagation();
			this.askNote();
			return;
		}
		if (e.isComposing) return;
		if (mod && e.key.toLowerCase() === "s") {
			e.preventDefault();
			this.ed?.settle();
			void this.flush();
		} else if (mod && e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
			e.preventDefault();
			e.stopPropagation();
			this.step(e.key === "ArrowUp" ? -1 : 1);
		} else if (e.key === "Escape" && this.layer) {
			e.preventDefault();
			e.stopPropagation();
			this.exitFocus();
		}
	}

	private async back(): Promise<void> {
		if (!(await this.leave())) return;
		await this.plugin.openProjectAt(this.project);
	}

	private moreMenu(e: MouseEvent): void {
		const m = new Menu();
		if (canPdf()) {
			m.addItem((i) => i.setTitle("책 전체를 PDF로 저장").setIcon("file-down").onClick(() => void this.pdf(true)));
			m.addItem((i) => i.setTitle("이 꼭지를 PDF로 저장").setIcon("file-down").onClick(() => void this.pdf(false)));
			m.addSeparator();
		}
		for (const [k, t] of Object.entries(TRIMS))
			m.addItem((i) =>
				i
					.setTitle(t.label)
					.setChecked(this.prefs.trim === k)
					.onClick(() => {
						this.prefs.trim = k;
						savePrefs(this.plugin, this.prefs);
						this.fit();
						if (this.mode === "read") void this.openRead();
					}),
			);
		m.addSeparator();
		for (const [d, label, icon] of [[15, "종이 크게", "zoom-in"], [-15, "종이 작게", "zoom-out"]] as const)
			m.addItem((i) =>
				i
					.setTitle(label)
					.setIcon(icon)
					.onClick(() => {
						this.prefs.zoom = Math.min(220, Math.max(85, this.prefs.zoom + d));
						savePrefs(this.plugin, this.prefs);
						this.fit();
					}),
			);
		m.addSeparator();
		const c = this.chapter;
		if (c && this.ed && !this.conflict) m.addItem((i) => i.setTitle(chapterDone(c) ? "아직 쓰는 중으로" : "이 꼭지 다 썼어요").setIcon(chapterDone(c) ? "rotate-ccw" : "check").onClick(() => this.markWritten(!chapterDone(c))));
		m.addItem((i) => i.setTitle("삽화 설정").setIcon("palette").onClick(() => this.illust.openSettings()));
		m.addItem((i) => i.setTitle("파일로 열기").setIcon("file-text").onClick(() => this.file && void this.app.workspace.getLeaf("tab").openFile(this.file)));
		m.showAtMouseEvent(e);
	}

	/** Paper zoom for the room there is; on a narrow screen the page margins go and the type stays readable. */
	private fit(): void {
		const desk = this.els.desk;
		if (!desk) return;
		this.sideForWidth();
		const t = TRIMS[this.prefs.trim];
		const width = desk.clientWidth;
		this.root.toggleClass("is-tight", this.root.clientWidth < 900);
		if (!width) return;
		const mm = 96 / 25.4;
		// by the whole view, not the desk: the list leaves the desk when narrow, which would flip it back
		const narrow = this.root.clientWidth < 820;
		const scale = narrow ? 1.3 : Math.min(this.prefs.zoom / 100, (width - 40) / (t.w * mm));
		this.root.toggleClass("is-narrow", narrow);
		this.els.paper!.style.cssText = `${trimVars(t)}--zoom:${scale.toFixed(4)};`;
		this.ed?.view?.requestMeasure();
		if (this.mode === "read") this.showSpread();
	}

	private layoutSides(): void {
		const root = this.root;
		root.toggleClass("has-list", this.prefs.list);
		root.toggleClass("has-side", !!this.side && this.mode === "write");
		root.toggleClass("is-reading", this.mode === "read");
		root.toggleClass("has-slim-side", this.side === "outline" || this.side === "revs");
		root.toggleClass("has-illust-side", this.side === "illust" || this.side === "chart");
		const art = root.querySelector(".is-illust");
		art?.toggleClass("is-on", this.side === "illust");
		art?.toggleClass("has-dot", this.illust.pending);
		const chart = root.querySelector(".is-chart");
		chart?.toggleClass("is-on", this.side === "chart");
		chart?.toggleClass("has-dot", this.chart.pending);
		root.querySelector(".is-outline")?.toggleClass("is-on", this.side === "outline");
		root.querySelector(".is-revs")?.toggleClass("is-on", this.side === "revs");
		root.querySelector(".is-memo")?.toggleClass("is-on", this.side === "memo");
		root.querySelector(".is-map")?.toggleClass("is-on", this.side === "map");
		root.querySelector(".is-read-btn .bk-btn-t")?.setText(this.mode === "read" ? "쓰기로" : "책으로 보기");
	}

	private renderList(): void {
		const el = this.els.list;
		if (!el) return;
		const scroll = el.scrollTop;
		el.empty();
		let part = "";
		this.chapters.forEach((c, i) => {
			if (c.part !== part) {
				part = c.part;
				if (part) el.createDiv({ cls: "bk-list-part", text: part });
			}
			const b = el.createEl("button", { cls: `bk-list-row${i === this.at ? " is-on" : ""}`, attr: { type: "button", "data-i": String(i) } });
			if (i === this.at) b.setAttr("aria-current", "true");
			b.createSpan({ cls: "bk-li-t", text: c.title });
			b.createSpan({ cls: "bk-li-n", text: fmtNum(c.chars) });
			b.addEventListener("click", () => {
				void this.openChapter(i);
				if (this.root.hasClass("is-narrow")) {
					this.prefs.list = false;
					this.layoutSides();
				}
			});
		});
		el.createDiv({ cls: "bk-list-sum", text: this.sumText() });
		el.scrollTop = scroll;
	}

	private navButtons(el: HTMLElement): void {
		el.empty();
		const go = (d: 1 | -1) => {
			const c = this.chapters[this.at + d];
			const b = el.createEl("button", { cls: "bk-step", attr: { type: "button" } });
			if (!c) b.disabled = true;
			b.setText(c ? (d < 0 ? `← ${c.title}` : `${c.title} →`) : "");
			b.addEventListener("click", () => this.step(d));
		};
		go(-1);
		el.createSpan({ cls: "bk-step-n", text: `${this.at + 1} / ${this.chapters.length}` });
		go(1);
	}

	private renderFoot(): void {
		if (this.els.foot) this.navButtons(this.els.foot);
		if (this.els.focusBar) this.navButtons(this.els.focusBar);
	}

	// ─────────── 집중 ───────────

	/** Only the paper, over the whole window. The live editor moves with it, so nothing typed is lost. */
	private enterFocus(): void {
		if (this.layer) return;
		const doc = this.contentEl.ownerDocument;
		const top = this.els.desk?.scrollTop ?? 0;
		this.layer = doc.body.createDiv({ cls: "bk-focus" });
		this.layer.appendChild(this.root);
		this.els.focusBar = this.layer.createDiv({ cls: "bk-focus-bar" });
		this.renderFoot();
		this.layer.addEventListener("mousemove", () => this.wakeFocusBar());
		this.wakeFocusBar();
		this.fit();
		if (this.els.desk) this.els.desk.scrollTop = top;
		this.ed?.focus();
		this.ed?.view?.dispatch({ scrollIntoView: true });
	}

	private wakeFocusBar(): void {
		this.layer?.addClass("is-awake");
		if (this.focusTimer) window.clearTimeout(this.focusTimer);
		this.focusTimer = window.setTimeout(() => this.layer?.removeClass("is-awake"), 1800);
	}

	private exitFocus(): void {
		if (!this.layer) return;
		const top = this.els.desk?.scrollTop ?? 0;
		this.contentEl.appendChild(this.root);
		this.layer.remove();
		this.layer = null;
		this.els.focusBar = undefined;
		this.fit();
		if (this.els.desk) this.els.desk.scrollTop = top;
		this.ed?.focus();
	}

	// ─────────── 옆 칸: 개요 · 퇴고 · 메모 · 마인드맵 ───────────

	private setSide(s: Side): void {
		this.sidePicked = true;
		this.side = this.side === s ? null : s;
		this.prefs.side = this.side;
		savePrefs(this.plugin, this.prefs);
		this.layoutSides();
		this.renderSide();
		this.fit();
	}

	private sideForWidth(): void {
		const width = this.root.clientWidth;
		if (this.sidePicked || !width) return;
		const side = openingSide(this.prefs.side, width);
		if (side === this.side) return;
		this.side = side;
		this.layoutSides();
		this.renderSide();
	}

	private renderSide(): void {
		const el = this.els.side;
		if (!el) return;
		if (this.side === "map") {
			void this.renderMap(el);
			return;
		}
		this.closeMap();
		el.empty();
		this.memoComponent?.unload();
		this.memoComponent = null;
		if (!this.ed || !this.file) return;
		if (this.side === "outline") return this.renderOutline(el);
		if (this.side === "illust") return this.illust.render(el, (title) => this.sideHead(el, title));
		if (this.side === "chart") return this.chart.render(el, (title) => this.sideHead(el, title));
		if (this.side === "revs") return this.renderRevs(el);
		if (this.side !== "memo") return;
		this.memoComponent = new Component();
		this.memoComponent.load();
		this.sideHead(el, "쓰기 메모");
		const box = el.createDiv({ cls: "bk-memos" });
		const lines = this.ed.text.split(/\r\n|\n/);
		const memos = parseBlocks(lines).filter((b) => b.kind === "memo");
		if (!memos.length) box.createDiv({ cls: "bk-muted", text: "메모가 없어요." });
		memos.forEach((b, i) => {
			const d = box.createEl("details", { cls: "bk-memo" });
			d.open = i === 0;
			d.createEl("summary", { text: b.label ?? "메모" });
			const md = lines.slice(b.from + 1, b.to + 1).map((l) => l.replace(/^\s{0,3}>\s?/, "")).join("\n");
			void MarkdownRenderer.render(this.app, md, d.createDiv({ cls: "bk-memo-body" }), this.file!.path, this.memoComponent!);
		});
	}

	/** 개요 and 퇴고 are read from the text: redraw after a pause, and move the mark with the cursor. */
	private follow(docChanged: boolean): void {
		if (this.side === "illust") return this.illust.follow();
		if (this.side === "chart") return this.chart.follow();
		if (!docChanged) return this.markHere();
		if (this.side !== "outline" && this.side !== "revs") return;
		if (this.followTimer) window.clearTimeout(this.followTimer);
		this.followTimer = window.setTimeout(() => {
			// a note being edited in the panel is not pulled from under the writer
			if (this.els.side?.querySelector(".bk-rev-edit")) return;
			if (this.side === "outline" || this.side === "revs") this.renderSide();
		}, FOLLOW_MS);
	}

	private renderOutline(el: HTMLElement): void {
		const scroll = el.querySelector(".bk-outline")?.scrollTop ?? 0;
		this.sideHead(el, "개요");
		const box = el.createDiv({ cls: "bk-outline" });
		const lines = this.ed!.text.split(/\r\n|\n/);
		this.outline = outlineOf(lines);
		if (!this.outline.length) box.createDiv({ cls: "bk-muted", text: "이 장에는 아직 소제목이 없어요. # 로 시작하는 줄이 여기에 모여요." });
		const top = Math.min(...this.outline.map((h) => h.level));
		this.outline.forEach((h, i) => {
			const b = box.createEl("button", { cls: `bk-ol-row is-h${h.level}`, text: h.title, attr: { type: "button" } });
			b.style.setProperty("--depth", String(h.level - top));
			b.addEventListener("click", () => this.jump(() => this.ed!.view!.state.doc.line(this.outline[i].line + 1).to));
		});
		box.scrollTop = scroll;
		this.markHere();
	}

	private markHere(): void {
		if (this.side !== "outline" || !this.ed) return;
		const here = headingAt(this.outline, this.ed.cursorLine);
		this.els.side?.querySelectorAll(".bk-ol-row").forEach((r, i) => r.toggleClass("is-on", i === here));
	}

	/** Go to a place on the paper; a side lying over the paper gets out of the way. */
	private jump(where: () => number): void {
		if (!this.ed?.view) return;
		const pos = where();
		if (this.root.hasClass("is-tight")) {
			this.sidePicked = true;
			this.side = null;
			this.layoutSides();
			this.renderSide();
		}
		this.ed.goTo(pos);
	}

	/** Open the 삽화 or 도표 side whatever is there now (a slot or a picture asked for it). */
	private showSide(side: "illust" | "chart"): void {
		this.exitFocus();
		if (this.mode === "read") void this.toggleRead();
		if (this.side !== side) return this.setSide(side);
		this.renderSide();
	}

	/** A side lying over the paper gets out of the way. */
	private uncover(): void {
		if (!this.root.hasClass("is-tight") || !this.side) return;
		this.sidePicked = true;
		this.side = null;
		this.layoutSides();
		this.renderSide();
	}

	// ─────────── 퇴고 메모 ───────────

	/** A small box for one note about the paragraph the cursor is in. */
	private askNote(): void {
		const ed = this.ed;
		const main = this.els.main;
		const state = ed?.view?.state;
		if (!ed || !main || !state || !this.file || this.mode !== "write") return;
		const r = state.selection.main;
		const pos = r.from;
		if (!noteTarget(state.doc, pos)) return void new Notice("메모할 문단이 없어요. 글을 먼저 써 주세요.");
		const selected = state.sliceDoc(r.from, r.to);
		this.dropNoteBox();
		const box = main.createDiv({ cls: "bk-ask" });
		this.noteBox = box;
		box.createSpan({ cls: "bk-ask-t", text: "퇴고 메모" });
		const input = box.createEl("input", { attr: { type: "text", placeholder: "고칠 점을 적고 Enter", "aria-label": "퇴고 메모" } });
		const x = box.createEl("button", { cls: "clickable-icon", attr: { type: "button", "aria-label": "그만두기" } });
		setIcon(x, "x");
		const done = () => {
			this.dropNoteBox();
			ed.focus();
		};
		x.addEventListener("click", done);
		input.addEventListener("keydown", (e) => {
			e.stopPropagation();
			if (e.isComposing) return;
			if (e.key === "Escape") {
				e.preventDefault();
				done();
			} else if (e.key === "Enter") {
				e.preventDefault();
				if (input.value.trim() && ed.view) ed.run(addNote(ed.view.state, ed.noting ?? pos, input.value, selected));
				done();
			}
		});
		ed.setNoting(pos);
		input.focus();
	}

	private dropNoteBox(): void {
		if (!this.noteBox) return;
		this.noteBox.remove();
		this.noteBox = null;
		this.ed?.setNoting(null);
	}

	private renderRevs(el: HTMLElement): void {
		const scroll = el.querySelector(".bk-revs")?.scrollTop ?? 0;
		this.sideHead(el, "퇴고");
		const box = el.createDiv({ cls: "bk-revs" });
		const lines = this.ed!.text.split(/\r\n|\n/);
		const notes = revisionNotes(lines);
		if (!notes.length) box.createDiv({ cls: "bk-muted", text: `메모가 없어요. 고칠 문단에 커서를 두고 ${NOTE_KEY} 를 눌러요.` });
		for (const n of notes) this.revRow(box, n, lines[n.line]);
		box.scrollTop = scroll;
	}

	private revRow(box: HTMLElement, n: PlacedNote, raw: string): void {
		const row = box.createDiv({ cls: `bk-rev${n.done ? " is-done" : ""}` });
		const check = row.createEl("input", { attr: { type: "checkbox", "aria-label": "고쳤음" } });
		check.checked = n.done;
		const write = (spec: (state: EditorState) => Parameters<BookEditor["run"]>[0]) => {
			const state = this.ed?.view?.state;
			if (!state) return;
			this.ed!.run(spec(state));
			this.renderSide(); // rows hold the line as it was
		};
		check.addEventListener("change", () => write((s) => changeNote(s, n.line, raw, { done: check.checked })));
		const go = row.createEl("button", { cls: "bk-rev-go", attr: { type: "button" } });
		go.createSpan({ cls: "bk-rev-text", text: n.text });
		if (n.where) go.createSpan({ cls: "bk-rev-where", text: n.where });
		go.addEventListener("click", () => {
			const at = n.at;
			if (!at) return;
			this.jump(() => {
				const doc = this.ed!.view!.state.doc;
				const r = quoteRange(this.ed!.text.split(/\r\n|\n/), n);
				return r ? doc.line(r.from.line + 1).from + r.from.ch : doc.line(at.to + 1).to;
			});
		});
		// pointing at a row makes its words on the paper stand out
		const point = (on: boolean) => this.els.paper?.querySelectorAll<HTMLElement>(`.bk-hl[data-note="${n.line}"]`).forEach((h) => h.toggleClass("is-pointed", on));
		row.addEventListener("mouseenter", () => point(true));
		row.addEventListener("mouseleave", () => point(false));
		const tool = (icon: string, label: string, fn: () => void) => {
			const b = row.createEl("button", { cls: "clickable-icon bk-rev-tool", attr: { type: "button", "aria-label": label } });
			setIcon(b, icon);
			b.addEventListener("click", fn);
		};
		tool("pencil", "메모 고치기", () => {
			if (!go.isConnected) return;
			const input = createEl("input", { cls: "bk-rev-edit", attr: { type: "text", "aria-label": "메모 고치기" } });
			input.value = n.text;
			go.replaceWith(input);
			let over = false;
			const end = (keep: boolean) => {
				if (over) return;
				over = true;
				input.removeClass("bk-rev-edit");
				if (keep && input.value.trim() && input.value !== n.text) write((s) => changeNote(s, n.line, raw, { text: input.value }));
				else this.renderSide();
			};
			input.addEventListener("keydown", (e) => {
				e.stopPropagation();
				if (e.isComposing || (e.key !== "Enter" && e.key !== "Escape")) return;
				e.preventDefault();
				end(e.key === "Enter");
			});
			// leaving the box keeps what was typed
			input.addEventListener("blur", () => window.setTimeout(() => input.isConnected && end(true)));
			input.focus();
		});
		tool("trash-2", "메모 지우기", () => write((s) => removeNote(s, n.line, raw)));
	}

	private sideHead(el: HTMLElement, title: string): HTMLElement {
		const h = el.createDiv({ cls: "bk-side-head" });
		if (title) h.createSpan({ cls: "bk-side-t", text: title });
		const x = h.createEl("button", { cls: "clickable-icon bk-side-x", attr: { type: "button", "aria-label": "닫기" } });
		setIcon(x, "x");
		x.addEventListener("click", () => this.setSide(this.side));
		return h;
	}

	private currentMap(): TFile | null {
		if (!this.m || !this.file) return null;
		if (this.mapScope === "book") return (this.bookMapFile ??= bookMap(this.app, this.m, this.folder));
		return resolveMap(this.app, this.chapter?.map ?? "", this.file.path);
	}

	private async renderMap(el: HTMLElement): Promise<void> {
		const f = this.currentMap();
		if (this.map && f && this.map.file === f && el.querySelector(".bk-map")) return;
		this.closeMap();
		this.memoComponent?.unload();
		this.memoComponent = null;
		el.empty();
		const head = this.sideHead(el, "");
		const seg = createDiv({ cls: "bk-seg" });
		head.prepend(seg);
		for (const [k, label] of [["chapter", "이 꼭지"], ["book", "책 전체"]] as const) {
			const b = seg.createEl("button", { text: label, cls: this.mapScope === k ? "is-on" : "", attr: { type: "button" } });
			b.addEventListener("click", () => {
				if (this.mapScope === k) return;
				this.mapScope = k;
				this.renderSide();
			});
		}
		if (!f) {
			const box = el.createDiv({ cls: "bk-map-none" });
			box.createDiv({ cls: "bk-muted", text: this.mapScope === "book" ? "책 전체 마인드맵이 없어요." : "이 꼭지에 연결한 마인드맵이 없어요." });
			for (const [t, fn] of [["새로 만들기", () => this.newMap()], ["있는 것 연결", () => this.linkMap()]] as const) {
				const b = box.createEl("button", { text: t, attr: { type: "button" } });
				b.addEventListener("click", () => void fn().catch((e: Error) => new Notice(`마인드맵을 연결하지 못했어요: ${e.message}`)));
			}
			return;
		}
		const more = head.createEl("button", { cls: "clickable-icon", attr: { type: "button", "aria-label": "마인드맵 메뉴" } });
		setIcon(more, "more-horizontal");
		head.insertBefore(more, head.querySelector(".bk-side-x"));
		more.addEventListener("click", (e) => {
			const m = new Menu();
			m.addItem((i) => i.setTitle("크게 열기").setIcon("maximize-2").onClick(() => void openMindmap(this.plugin, f.path)));
			m.addItem((i) => i.setTitle("다른 마인드맵 연결").setIcon("link").onClick(() => void this.linkMap()));
			m.addItem((i) => i.setTitle("연결 풀기").setIcon("unlink").onClick(() => void this.attach(null)));
			m.showAtMouseEvent(e);
		});
		const host = el.createDiv({ cls: "bk-map" });
		const foot = el.createDiv({ cls: "bk-map-foot" });
		foot.createSpan({ cls: "bk-muted", text: "글에 넣기" });
		const add = (label: string, hint: string, all: boolean) => {
			const b = foot.createEl("button", { text: label, attr: { type: "button" } });
			tip(b, hint);
			b.addEventListener("click", () => this.applyMap(all));
		};
		add("고른 가지", "가지를 누르고(⇧ 여러 개) 넣으면, 커서가 있는 문단 아래에 소제목과 목록으로 들어가요", false);
		add("전체", "모든 가지를 커서가 있는 문단 아래에 넣어요", true);
		const text = await this.app.vault.read(f);
		if (!host.isConnected) return;
		const ed = new MindmapEditor({ app: this.app, fallbackTitle: () => f.basename, changed: (t) => void this.saveMap(t) }, host);
		this.map = { file: f, ed, base: text };
		ed.load(text);
	}

	private async saveMap(text: string): Promise<void> {
		const m = this.map;
		if (!m || sameMap(m.base, text)) return;
		const before = m.base;
		m.base = text;
		try {
			await saveText(this.app, m.file, text, before);
		} catch (e) {
			if (!(e instanceof ConflictError)) return void new Notice(`마인드맵을 저장하지 못했어요: ${(e as Error).message}`);
			const kept = await keepVersion(this.app, this.folder, m.file.basename, text);
			m.base = await this.app.vault.read(m.file);
			m.ed.load(m.base);
			new Notice(`마인드맵이 다른 곳에서 바뀌어 새로 불러왔어요. 방금 그린 것: ${kept}`, 12000);
		}
	}

	private closeMap(): void {
		const m = this.map;
		if (!m) return;
		// flush() inside destroy() still needs `this.map`
		m.ed.destroy();
		this.map = null;
	}

	private async newMap(): Promise<void> {
		if (!this.m || !this.chapter) return;
		const title = this.mapScope === "book" ? this.bookName : this.chapter.title;
		const f = await createMindmap(this.plugin, mapsFolder(this.m), title, { open: false, layout: "right" });
		if (f) await this.attach(f);
	}

	private async linkMap(): Promise<void> {
		const maps = allMaps(this.app, this.folder);
		if (!maps.length) return void new Notice("볼트에 마인드맵이 아직 없어요.");
		const pick = await pickTarget(this.app, "마인드맵 고르기", maps.map((f) => ({ label: f.path.startsWith(this.folder + "/") ? f.basename : `${f.basename} — ${f.parent?.name ?? ""}`, f })));
		if (pick) await this.attach(pick.f);
	}

	/** Remember the link in frontmatter: the chapter's `map`, or `book` on the map of the whole book. */
	private async attach(f: TFile | null): Promise<void> {
		if (!this.m || !this.file) return;
		if (this.mapScope === "book") {
			const old = this.currentMap();
			this.closeMap();
			if (old && old !== f) await setBookMap(this.app, old, null);
			if (f) await setBookMap(this.app, f, this.m.name);
			this.bookMapFile = f;
		} else {
			if (this.conflict) return void new Notice("먼저 위에서 어느 글을 남길지 골라 주세요.");
			this.closeMap();
			const link = f ? JSON.stringify(`[[${this.app.metadataCache.fileToLinktext(f, this.file.path)}]]`) : "";
			this.ed!.rewrite((t) => withFm(t, "map", link));
			await this.flush();
		}
		this.renderSide();
	}

	private applyMap(all: boolean): void {
		const m = this.map;
		if (!m || !this.ed) return;
		m.ed.flush();
		const nodes = all ? parseMindmap(m.ed.lastText).root.children : m.ed.picked();
		const md = branchesToMarkdown(nodes);
		if (!md) return void new Notice(all ? "아직 가지가 없어요." : "넣을 가지를 먼저 눌러 주세요.");
		this.ed.insert(md);
	}

	// ─────────── 사진 ───────────

	private async store(f: File): Promise<string> {
		const id = String(this.app.metadataCache.getCache(this.project)?.frontmatter?.id ?? "");
		return storePhoto(s3Config(this.plugin), obsidianSend, id, f);
	}

	private chooseFile(): Promise<File | null> {
		return new Promise((resolve) => {
			const input = createEl("input", { attr: { type: "file", accept: "image/png,image/jpeg,image/gif,image/webp" } });
			input.addEventListener("change", () => resolve(input.files?.[0] ?? null));
			input.addEventListener("cancel", () => resolve(null));
			input.click();
		});
	}

	private vaultPicture(target: string, from: string): TFile | null {
		let t = target;
		try {
			t = decodeURIComponent(target);
		} catch {
			/* a plain name with % in it */
		}
		return this.app.metadataCache.getFirstLinkpathDest(t.replace(/#.*$/, ""), from);
	}

	private async pictureUrl(target: string, from: string): Promise<string> {
		if (target.startsWith("s3://")) return (await this.photos.get(target)).url;
		if (/^(https?|data):/i.test(target)) return target;
		const f = this.vaultPicture(target, from);
		if (!f) throw new PhotoError("사진 파일을 찾지 못했어요");
		return this.app.vault.getResourcePath(f);
	}

	private async pictureBytes(target: string, from: string): Promise<{ data: ArrayBuffer; ext: string }> {
		const ext = (s: string) => /\.([a-z0-9]{2,5})(?:[?#]|$)/i.exec(s)?.[1].toLowerCase() ?? "png";
		if (target.startsWith("s3://")) return { data: await (await this.photos.get(target)).blob.arrayBuffer(), ext: ext(target) };
		if (/^https?:/i.test(target)) {
			const r = await requestUrl({ url: target, throw: false });
			if (r.status !== 200) throw new PhotoError("사진을 불러오지 못했어요");
			return { data: r.arrayBuffer, ext: ext(target) };
		}
		const f = this.vaultPicture(target, from);
		if (!f) throw new PhotoError("사진 파일을 찾지 못했어요");
		return { data: await this.app.vault.readBinary(f), ext: f.extension };
	}

	// ─────────── 책으로 보기 · PDF ───────────

	/** Cut chapters into pages. `null` when another run started. */
	private async makePages(which: number[], run: number): Promise<{ pages: Page[]; failed: number; holder: HTMLElement } | null> {
		const doc = this.contentEl.ownerDocument;
		await Promise.all(["400 10px", "700 10px"].flatMap((w) => ["Batang", "Dotum"].map((k) => doc.fonts.load(`${w} "MyLogs KoPub ${k}"`, "가").catch(() => []))));
		await doc.fonts.ready;
		const holder = this.root.createDiv({ cls: "bk-holder" });
		holder.style.cssText = trimVars(TRIMS[this.prefs.trim]);
		let failed = 0;
		const input: PageChapter[] = [];
		for (const i of which) {
			const c = this.chapters[i];
			const f = fileOf(this.app, c.path);
			const text = f === this.file ? this.ed!.text : f ? await this.app.vault.cachedRead(f) : "";
			const now = chapterOf(c.path, text);
			input.push({ path: c.path, title: now.title, pieces: piecesOf(text, now.part) });
		}
		const pages = await paginate(holder, input, {
			book: this.bookName,
			fill: async (img, target, i) => {
				try {
					const src = await this.pictureUrl(target, input[i].path);
					await new Promise<void>((ok, no) => {
						img.onload = () => ok();
						img.onerror = () => no(new Error());
						img.src = src;
					});
				} catch {
					failed++;
					const box = createDiv({ cls: "bk-empty", text: "사진을 불러오지 못했어요" });
					img.replaceWith(box);
				}
			},
			tick: async () => {
				await sleep(0);
				return run === this.readRun;
			},
		});
		if (run !== this.readRun) {
			holder.remove();
			return null;
		}
		return { pages, failed, holder };
	}

	private async toggleRead(): Promise<void> {
		if (this.mode === "read") {
			this.readRun++;
			this.mode = "write";
			this.pages = [];
			this.els.read?.empty();
			this.layoutSides();
			this.renderList();
			this.fit();
			this.ed?.focus();
			return;
		}
		this.ed?.settle();
		this.dropNoteBox();
		void this.flush();
		this.mode = "read";
		this.layoutSides();
		await this.openRead();
	}

	private async openRead(): Promise<void> {
		const el = this.els.read;
		if (!el) return;
		const run = ++this.readRun;
		el.empty();
		el.createDiv({ cls: "bk-muted bk-read-wait", text: "쪽을 나누는 중" });
		const made = await this.makePages(this.chapters.map((_, i) => i), run);
		if (!made || this.mode !== "read") return;
		this.pages = made.pages;
		made.pages.forEach((p) => p.el.remove());
		made.holder.remove();
		this.spread = spreadOf(this.pages.find((p) => p.chapter === this.at)?.no ?? 1);
		this.showSpread();
		el.focus({ preventScroll: true });
	}

	private goChapterPage(i: number): void {
		const p = this.pages.find((x) => x.chapter === i);
		if (!p) return;
		this.spread = spreadOf(p.no);
		this.showSpread();
	}

	private turn(d: 1 | -1): void {
		const max = spreadOf(this.pages.length);
		const next = Math.min(max, Math.max(0, this.spread + d));
		if (next === this.spread) return;
		this.spread = next;
		this.showSpread();
	}

	private readKey(e: KeyboardEvent): void {
		const d = e.key === "ArrowLeft" || e.key === "PageUp" ? -1 : e.key === "ArrowRight" || e.key === "PageDown" || e.key === " " ? 1 : 0;
		if (d && !e.metaKey && !e.altKey) {
			e.preventDefault();
			this.turn(d);
		} else if (e.key === "Escape") {
			e.preventDefault();
			void this.toggleRead();
		}
	}

	private showSpread(): void {
		const el = this.els.read;
		if (!el || !this.pages.length) return;
		const t = TRIMS[this.prefs.trim];
		const mm = 96 / 25.4;
		el.empty();
		const both = spreadPages(this.spread, this.pages.length);
		// one page at a time when two would be too small to read
		const single = el.clientWidth < 760;
		const shown = both.map((no) => (no ? this.pages[no - 1] : null));
		const cols = single ? 1 : 2;
		const nums = shown.filter((p): p is Page => !!p);
		const area = el.createDiv({ cls: `bk-spread${single ? " is-single" : ""}` });
		const w = t.w * mm;
		const h = t.h * mm;
		const scale = single ? Math.min(1.6, (el.clientWidth - 24) / w) : Math.min(1.6, (el.clientWidth - 90) / (w * cols), Math.max(0.35, (el.clientHeight - 84) / h));
		for (const p of single ? nums : shown) {
			const slot = area.createDiv({ cls: `bk-spread-page${p ? "" : " is-none"}` });
			slot.style.width = `${w * scale}px`;
			slot.style.height = `${h * scale}px`;
			if (!p) continue;
			p.el.style.cssText = `${trimVars(t)}transform:scale(${scale});transform-origin:0 0;`;
			slot.appendChild(p.el);
		}
		const foot = el.createDiv({ cls: "bk-read-foot" });
		const btn = (icon: string, label: string, d: 1 | -1, off: boolean) => {
			const b = foot.createEl("button", { cls: "clickable-icon", attr: { type: "button", "aria-label": label } });
			setIcon(b, icon);
			b.disabled = off;
			b.addEventListener("click", () => {
				this.turn(d);
				el.focus({ preventScroll: true });
			});
		};
		btn("chevron-left", "앞쪽", -1, this.spread === 0);
		foot.createSpan({ text: `${nums.map((p) => p.no).join("–")} / ${this.pages.length}쪽` });
		btn("chevron-right", "뒤쪽", 1, this.spread >= spreadOf(this.pages.length));
		const cur = nums[0]?.chapter ?? -1;
		this.els.list?.querySelectorAll<HTMLElement>(".bk-list-row").forEach((r) => r.toggleClass("is-on", Number(r.dataset.i) === cur));
	}

	private async pdf(all: boolean): Promise<void> {
		if (!this.m || !this.chapter) return;
		this.ed?.settle();
		await this.flush();
		const note = new Notice("PDF를 만드는 중이에요…", 0);
		const reading = this.mode === "read";
		let holder: HTMLElement | null = null;
		try {
			const made = await this.makePages(all ? this.chapters.map((_, i) => i) : [this.at], ++this.readRun);
			if (!made) return;
			holder = made.holder;
			if (made.failed) throw new PhotoError(`사진 ${made.failed}장을 불러오지 못해서 PDF를 만들지 않았어요`);
			const files = new Map<string, ArrayBuffer>();
			const names = new Map<string, string>();
			const paths = all ? this.chapters.map((c) => c.path) : [this.chapter.path];
			// a document that loads nothing, so the file names below are not asked for here
			const inert = document.implementation.createHTMLDocument("");
			const sheets = made.pages.map((p) => ({ chapter: p.chapter, el: inert.importNode(p.el, true) }));
			for (const p of sheets)
				for (const img of Array.from(p.el.querySelectorAll<HTMLImageElement>("img[data-pic]"))) {
					const target = img.dataset.pic!;
					const from = paths[p.chapter];
					const key = `${from}\n${target}`;
					if (!names.has(key)) {
						const { data, ext } = await this.pictureBytes(target, from);
						const name = `p${names.size}.${mimeOf(`x.${ext}`).startsWith("image/") || ext === "svg" ? ext : "png"}`;
						names.set(key, name);
						files.set(name, data);
					}
					img.setAttribute("src", names.get(key)!);
					img.removeAttribute("data-pic");
				}
			const t = TRIMS[this.prefs.trim];
			const html = `<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8"><title>${this.bookName.replace(/[<&]/g, " ")}</title><style>${fontFaces(this.fonts)}${BOOK_CSS}${PRINT_CSS}</style></head><body style="${trimVars(t)}">${sheets.map((p) => p.el.outerHTML).join("")}</body></html>`;
			const path = await savePdf(this.app, this.m, all ? this.bookName : this.chapter.title, html, files, t);
			const slots = (all ? this.chapters : [this.chapter]).reduce((n, c) => n + c.slots, 0);
			const done = new Notice(`PDF를 저장했어요 (${made.pages.length}쪽)${slots ? `\n빈 그림 칸 ${slots}개가 그대로 들어갔어요` : ""}\n눌러서 열기`, 10000);
			(done as unknown as { noticeEl?: HTMLElement }).noticeEl?.addEventListener("click", () => {
				const f = fileOf(this.app, path);
				if (f) void this.app.workspace.getLeaf("tab").openFile(f);
			});
		} catch (e) {
			new Notice(e instanceof PhotoError ? e.message : `PDF를 만들지 못했어요: ${(e as Error).message}`, 10000);
		} finally {
			note.hide();
			holder?.remove();
			if (reading && this.mode === "read") void this.openRead();
		}
	}

	// ─────────── 서체 ───────────

	private paintCss(): void {
		const doc = this.contentEl.ownerDocument;
		const el = doc.getElementById(CSS_ID) ?? doc.head.createEl("style", { attr: { id: CSS_ID } });
		el.textContent = fontFaces(this.fonts) + BOOK_CSS;
	}

	/** Is KoPub installed? Tries the known names, then asks the system for the real one. */
	private async findFont(): Promise<void> {
		const doc = this.contentEl.ownerDocument;
		this.hasFont = await koPubLoads(doc);
		if (!this.hasFont) {
			const found = await findKoPub(doc);
			if (found) {
				this.fonts = found;
				this.paintCss();
				this.hasFont = await koPubLoads(doc);
			}
		}
		this.root.querySelector(".bk-font")?.remove();
		if (!this.hasFont) this.renderFontHint();
		else this.ed?.view?.requestMeasure();
	}

	private renderFontHint(): void {
		const desk = this.els.desk;
		if (!desk || desk.querySelector(".bk-font")) return;
		const p = createDiv({ cls: "bk-font" });
		p.createSpan({ text: "KoPub 서체가 없어서 비슷한 서체로 보여요. " });
		p.createEl("a", { text: "KoPub 폰트 설치", href: FONT_PAGE });
		p.appendText(" · ");
		const again = p.createEl("a", { text: "설치했어요", href: "#" });
		again.addEventListener("click", (e) => {
			e.preventDefault();
			void this.findFont().then(() => !this.hasFont && new Notice("아직 찾지 못했어요. 설치한 뒤 Obsidian을 다시 켜면 보여요."));
		});
		desk.prepend(p);
	}
}

const sleep = (ms: number) => new Promise<void>((r) => window.setTimeout(r, ms));
