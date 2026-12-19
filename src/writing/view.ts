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

import { ItemView, Menu, normalizePath, Notice, Platform, setIcon, type ViewStateResult, type WorkspaceLeaf, type TAbstractFile, TFile, moment } from "obsidian";
import type MyLogsPlugin from "../main.ts";
import { mountAppNav } from "../ui/nav.ts";
import { tip } from "../ui/tip.ts";
import { confirmDelete } from "../ui/modals.ts";
import { AutoGrow } from "../ui/autogrow.ts";
import {
	countChars,
	countWords,
	fmtNum,
	groupByMonth,
	type LibraryMode,
	monthGrid,
	monthLabel,
	monthStats,
	type Piece,
	sameText,
	searchPieces,
	shiftMonth,
	UNTITLED,
	WEEKDAYS_KO,
} from "./model.ts";
import { ConflictError, createPiece, isPiecePath, loadWriting, readPiece, renameToTitle, savePiece, trashPiece, type WritingData } from "./store.ts";
import { WRITING_CSS } from "./style.ts";
import { FocusScene, InkMirror } from "./scene.ts";
import { parsePrefs, type FocusPrefs, type FocusTheme, themeDef } from "./focus-model.ts";

export const VIEW_TYPE_WRITING = "mylogs-writing";

const SAVE_DEBOUNCE_MS = 900;
const PREFS_KEY = "mylogs-writing-focus";
const BG_DIR = "99 작업실/배경";
const LIB_MODES: [LibraryMode, string, string][] = [
	["card", "카드", "layout-grid"],
	["list", "리스트", "list"],
	["date", "날짜", "calendar-days"],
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

// ───────────────────────── editor ─────────────────────────

/** One open piece. Lives across re-renders so unsaved text is never lost. */
class PieceEditor {
	path: string;
	date: string;
	time: string;
	/** Body / title as last synced with the file. */
	baseBody: string;
	baseTitle: string;
	body: string;
	title: string;
	conflict = false;
	/** Text of our last write (a `modify` carrying it is ours). */
	lastWritten: string | null = null;
	private timer: number | null = null;
	private saving: Promise<void> = Promise.resolve();
	private statusEl: HTMLElement | null = null;
	private countEl: HTMLElement | null = null;
	private barEl: HTMLElement | null = null;
	private ta: HTMLTextAreaElement | null = null;
	private grow: AutoGrow | null = null;

	constructor(
		private readonly view: WritingView,
		p: Piece,
	) {
		this.path = p.path;
		this.date = p.date;
		this.time = p.time;
		this.baseBody = this.body = p.body;
		this.baseTitle = this.title = p.title;
	}

	get dirty(): boolean {
		return !sameText(this.body, this.baseBody) || this.title.trim() !== this.baseTitle.trim();
	}

	/**
	 * Build the fields inside `col`. With `card` the piece is written on the focus-mode postcard
	 * (handwriting, ruled lines, ink fading in); otherwise the plain column.
	 */
	mount(col: HTMLElement, card?: FocusScene): void {
		const pc = !!card;
		const bar = col.createDiv({ cls: "mlw-conflict" });
		this.barEl = bar;
		this.renderConflict();

		const title = col.createEl("textarea", { cls: pc ? "mlwf-title" : "mlw-title", attr: { rows: "1", placeholder: pc ? "제목" : "제목", spellcheck: "false", "aria-label": "제목" } });
		title.value = this.title;
		const fitTitle = () => {
			title.style.height = "auto";
			title.style.height = `${title.scrollHeight}px`;
		};
		window.requestAnimationFrame(fitTitle);
		title.addEventListener("input", () => {
			this.title = title.value.replace(/\n/g, " ");
			if (title.value.includes("\n")) title.value = this.title;
			fitTitle();
			this.changed();
		});
		title.addEventListener("keydown", (e) => {
			if (e.key === "Enter" && !e.isComposing) {
				e.preventDefault();
				this.ta?.focus();
			}
		});
		title.addEventListener("blur", () => void this.commitTitle());

		const d = this.date ? moment(this.date, "YYYY-MM-DD") : null;
		if (pc) {
			const mood = col.createDiv({ cls: "mlwf-mood" });
			const setMood = () => mood.setText(`${d ? d.format("YYYY년 M월 D일") + ", " : ""}${themeDef(card.theme).mood}`);
			setMood();
			card.root.addEventListener("mlwf-theme", setMood);
		} else {
			const meta = col.createDiv({ cls: "mlw-meta" });
			meta.createSpan({ text: d ? `${d.format("YYYY년 M월 D일")} (${WEEKDAYS_KO[d.day()]})${this.time ? ` ${this.time}` : ""}` : "날짜 없음" });
			this.countEl = meta.createSpan({ cls: "mlw-count" });
			this.statusEl = meta.createSpan({ cls: "mlw-status" });
		}

		const host = pc ? col.createDiv({ cls: "mlwf-paper" }) : col;
		const mirror = pc ? host.createDiv({ cls: "mlwf-mirror mlwf-text", attr: { "aria-hidden": "true" } }) : null;
		const ta = host.createEl("textarea", { cls: pc ? "mlwf-body mlwf-text" : "mlw-body", attr: { placeholder: pc ? "마음에 있는 말을 천천히 적어 보세요." : "쓰고 싶은 것을 쓰세요.", spellcheck: "false", "aria-label": "본문" } });
		ta.value = this.body;
		this.ta = ta;
		this.grow?.dispose();
		this.grow = new AutoGrow(ta, { minHeight: pc ? 320 : 360 });
		if (mirror) new InkMirror(ta, mirror);
		ta.addEventListener("input", () => {
			this.body = ta.value;
			this.changed();
		});
		ta.addEventListener("blur", () => void this.flush());
		if (!pc)
			ta.addEventListener("keydown", (e) => {
				if (e.key === "Escape") {
					e.preventDefault();
					void this.flush();
					ta.blur();
				}
			});
		if (pc) {
			const foot = col.createDiv({ cls: "mlwf-foot" });
			this.countEl = foot.createSpan({ cls: "mlw-count" });
			this.statusEl = foot.createSpan({ cls: "mlw-status" });
			// Fonts arrive late and change line wrapping: size again when they do.
			const refit = () => {
				fitTitle();
				this.grow?.fit();
			};
			card.root.addEventListener("mlwf-font", () => window.setTimeout(refit, 60));
			void col.ownerDocument.fonts?.ready.then(refit);
			window.setTimeout(refit, 1200);
		}
		this.updateCount();
		if (!this.body && !this.title) window.setTimeout(() => title.focus(), pc ? 900 : 30);
		else if (pc) window.setTimeout(() => this.focusEnd(), 900);
	}

	/** Caret at the end of the body. */
	focusEnd(): void {
		const ta = this.ta;
		if (!ta) return;
		ta.focus();
		ta.setSelectionRange(ta.value.length, ta.value.length);
	}

	focusBody(): void {
		this.ta?.focus();
	}

	dispose(): void {
		if (this.timer) window.clearTimeout(this.timer);
		this.grow?.dispose();
		this.grow = null;
	}

	private changed(): void {
		this.updateCount();
		if (this.conflict) return;
		this.setStatus(this.dirty ? "입력 중" : "");
		if (this.timer) window.clearTimeout(this.timer);
		this.timer = window.setTimeout(() => void this.flush(), SAVE_DEBOUNCE_MS);
	}

	private updateCount(): void {
		if (!this.countEl) return;
		const c = countChars(this.body);
		this.countEl.setText(`${fmtNum(c)}자`);
		tip(this.countEl, `공백 포함 ${fmtNum(this.body.length)}자 · 공백 제외 ${fmtNum(c)}자 · ${fmtNum(countWords(this.body))}단어`);
	}

	private setStatus(s: string): void {
		this.statusEl?.setText(s);
	}

	/** Save now (queued after a save in flight). */
	flush(force = false): Promise<void> {
		if (this.timer) {
			window.clearTimeout(this.timer);
			this.timer = null;
		}
		this.saving = this.saving.then(async () => {
			if ((!this.dirty && !force) || (this.conflict && !force)) return;
			const body = this.body;
			const title = this.title;
			this.setStatus("저장 중…");
			try {
				this.lastWritten = await savePiece(this.view.app, this.path, body, title, force ? null : this.baseBody);
				this.baseBody = body;
				this.baseTitle = title;
				this.conflict = false;
				this.renderConflict();
				this.setStatus(this.dirty ? "입력 중" : "저장됨");
				this.view.pieceSaved(this.path);
			} catch (e) {
				if (e instanceof ConflictError) {
					this.conflict = true;
					this.renderConflict();
					this.setStatus("");
				} else {
					this.setStatus("저장 실패");
					new Notice(`글을 저장하지 못했어요: ${(e as Error).message}`);
				}
			}
		});
		return this.saving;
	}

	/** Save, then rename the file to `YYYY-MM-DD 제목.md`. */
	async commitTitle(): Promise<void> {
		await this.flush();
		if (this.conflict) return;
		try {
			const next = await renameToTitle(this.view.app, this.path, this.date, this.title);
			if (next !== this.path) this.view.pieceRenamed(this.path, next);
		} catch (e) {
			new Notice(`파일 이름을 바꾸지 못했어요: ${(e as Error).message}`);
		}
	}

	/** The file changed and it was not us. */
	external(p: Piece, text: string): void {
		if (this.lastWritten !== null && sameText(text, this.lastWritten)) return;
		if (sameText(p.body, this.baseBody) && p.title.trim() === this.baseTitle.trim()) return;
		if (!this.dirty) {
			this.baseBody = this.body = p.body;
			this.baseTitle = this.title = p.title;
			this.view.remountEditor();
			return;
		}
		this.conflict = true;
		this.renderConflict();
	}

	private renderConflict(): void {
		const bar = this.barEl;
		if (!bar) return;
		bar.empty();
		bar.toggle(this.conflict);
		if (!this.conflict) return;
		bar.createSpan({ text: "이 글이 다른 곳에서 바뀌었어요. 저장을 멈췄어요." });
		const take = bar.createEl("button", { text: "파일 내용 불러오기", attr: { type: "button" } });
		take.addEventListener("click", () => void this.takeFile());
		const mine = bar.createEl("button", { cls: "mod-warning", text: "내 글로 덮어쓰기", attr: { type: "button" } });
		mine.addEventListener("click", () => void this.flush(true));
	}

	private async takeFile(): Promise<void> {
		const p = await readPiece(this.view.app, this.path);
		if (!p) return;
		this.baseBody = this.body = p.body;
		this.baseTitle = this.title = p.title;
		this.conflict = false;
		this.view.remountEditor();
	}
}

// ───────────────────────── view ─────────────────────────

export class WritingView extends ItemView {
	plugin: MyLogsPlugin;
	private d: WritingData | null = null;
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

	constructor(leaf: WorkspaceLeaf, plugin: MyLogsPlugin) {
		super(leaf);
		this.plugin = plugin;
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
		if (s.lib === "card" || s.lib === "list" || s.lib === "date") this.lib = s.lib;
		if (typeof s.month === "string" && /^\d{4}-\d{2}$/.test(s.month)) this.month = s.month;
		if (typeof s.side === "boolean") this.sideOpen = s.side;
		if (s.screen === "write" && typeof s.path === "string") {
			this.pendingPath = s.path;
			if (this.loaded) await this.openPiece(s.path);
		}
		await super.setState(state, result);
	}

	async onOpen(): Promise<void> {
		this.styleEl = document.head.createEl("style", { attr: { id: "mylogs-writing-css" } });
		this.styleEl.textContent = WRITING_CSS;
		mountAppNav(this);
		const onFile = (f: TAbstractFile, kind: "modify" | "create" | "delete") => {
			const e = this.d?.element;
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
			this.editor = new PieceEditor(this, p);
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
		h.createSpan({ cls: "mlw-chip", text: `전체 ${d.pieces.length}편 · 이번 달 ${st.pieces}편 · ${fmtNum(st.chars)}자` });
		const add = head.createEl("button", { cls: "mod-cta mlw-new", attr: { type: "button" } });
		setIcon(add.createSpan({ cls: "mlw-ic" }), "plus");
		add.appendText("새 글");
		add.addEventListener("click", () => void this.newPiece());

		const bar = wrap.createDiv({ cls: "mlw-bar" });
		const seg = bar.createDiv({ cls: "mlw-seg", attr: { role: "tablist" } });
		for (const [m, label, icon] of LIB_MODES) {
			const b = seg.createEl("button", { cls: `mlw-seg-btn${this.lib === m ? " is-on" : ""}`, attr: { type: "button", role: "tab", "aria-selected": String(this.lib === m) } });
			setIcon(b.createSpan({ cls: "mlw-ic" }), icon);
			b.appendText(label);
			b.addEventListener("click", () => {
				this.lib = m;
				this.render();
				this.app.workspace.requestSaveLayout();
			});
		}
		if (this.lib !== "date") {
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
		this.editor.mount(col);
	}

	// ─────────── focus mode ───────────

	private loadPrefs(): FocusPrefs {
		const raw = this.app.loadLocalStorage(PREFS_KEY) as unknown;
		try {
			return parsePrefs(typeof raw === "string" ? JSON.parse(raw) : raw);
		} catch {
			return parsePrefs(null);
		}
	}

	/** The theme picture `{요소}/99 작업실/배경/{설원|별밤|비}.(jpg|jpeg|png|webp)`. */
	private backgroundUrl(t: FocusTheme): string | null {
		const e = this.d?.element;
		if (!e) return null;
		for (const ext of ["jpg", "jpeg", "png", "webp"]) {
			const f = this.app.vault.getAbstractFileByPath(normalizePath(`${e.folder}/${BG_DIR}/${themeDef(t).image}.${ext}`));
			if (f instanceof TFile) return this.app.vault.getResourcePath(f);
		}
		return null;
	}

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
				prefs: this.loadPrefs(),
				savePrefs: (p) => this.app.saveLocalStorage(PREFS_KEY, JSON.stringify(p)),
				backgroundUrl: (t) => this.backgroundUrl(t),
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
