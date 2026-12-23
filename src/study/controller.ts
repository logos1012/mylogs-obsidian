/**
 * Study controller: the state of the screen and everything the user can do. It knows no Obsidian — the
 * host (`./view.ts`, or the design preview) supplies the vault (`StudyFs`), the chat engine and a few
 * UI hooks. So the same code is what runs in Obsidian and what the tests and screenshots exercise.
 */

import { type ChatMsg, type DocTab, type Handlers, type NumberedHighlight, type Panes, type Selection, type UiState, node, renderAnswer, renderCenter, renderCrumb, renderFrame, renderHome, renderLeft, renderRight, renderToc, setCols } from "./render.ts";
import { chooseOne, closeMenu, closeTopModal, confirmBox, hasModal, openMenu, openModal, promptText, toast } from "./dialogs.ts";
import { type ImportResult, baseName, extOf, htmlBlocks, htmlTitle, importFile, kindOfFile, textBlocks } from "./import.ts";
import { KIND_BADGE, STATUS_DONE, allItems, anchorLabel, orderedHighlights, parseInline, placeLabel, plainOf, sourcesIn, type MapNode, type SourceKind, type SourceNote, type TreeFolder, type TreeSource } from "./model.ts";
import { DEFAULT_FOLLOW, DEFAULT_QUESTION, DIAGRAM_INSTRUCTIONS, STUDIO_INSTRUCTIONS, STUDY_CHAT_INSTRUCTIONS, SUMMARY_INSTRUCTIONS, buildAskPrompt, buildStudioPrompt, buildDiagramPrompt, buildSummaryPrompt } from "./prompts.ts";
import { isImage, prepareImage } from "./image.ts";
import { addLink, createThought, loadDash, removeLink, setCover } from "./dash.ts";
import { renderDash } from "./dash-render.ts";
import { openSourceBrowser } from "./browser.ts";
import { type StudioItem, type StudioKind, KIND_LABEL, listStudio, parseCards, parseQuiz } from "./studio.ts";
import { openCards, openMindmap, openQuiz } from "./studio-ui.ts";
import {
	type NotebookInfo,
	type StudyFs,
	answerHighlight,
	askOnHighlight,
	createFolder,
	createNotebook,
	dropHighlight,
	dropImage,
	importSource,
	insertImage,
	listNotebooks,
	loadNotebook,
	markHighlight,
	moveSource,
	readSource,
	renameFolder,
	renameImage,
	renameSource,
	sourcesDir,
} from "./store.ts";

export interface ChatEngine {
	available: boolean;
	/** One turn. Resolves with the answer text; rejects with a readable message. */
	ask(a: { title: string; prompt: string; instructions: string; tools: "none" | "chat" | "study"; runId?: string; recap?: string; onStep(s: string): void }): Promise<string>;
	/** One run (its id), or every run without one. */
	stop(runId?: string): void;
	/** Forget the running conversation (a new thread). */
	reset(): void;
}

export interface StudyHost {
	fs: StudyFs;
	root: string;
	today(): string;
	icon(el: HTMLElement, name: string): void;
	openFile(path: string): void;
	pickFiles(): Promise<File[]>;
	fetchHtml(url: string): Promise<string>;
	readPdf(name: string, data: ArrayBuffer): Promise<ImportResult>;
	/** Notes of the vault, for 「볼트에서 가져오기」. */
	searchNotes(query: string): { path: string; name: string }[];
	engine: ChatEngine | null;
	prefs: { get(key: string): string | undefined; set(key: string, value: string): void };
	trash(path: string): Promise<void>;
	/** Read a plain file of the vault (the hub note, for renaming). */
	setHubTitle(hub: string, title: string): Promise<void>;
	/** Pictures go to S3 (the 콘텐츠 스튜디오 bucket); the note keeps the address. */
	s3Ready(): boolean;
	uploadImage(data: ArrayBuffer, name: string, mime: string, notebook: string): Promise<string>;
	pickImages(): Promise<File[]>;
	/** An address the page can load for a vault file (the 대시보드 배경). */
	resourceUrl(path: string): string;
	/** A phone: the notebook shows one panel at a time with tabs (소스 · 목차 / 본문 / 채팅). */
	phone?: boolean;
}

const nameOf = (path: string) => path.replace(/\.md$/, "").split("/").pop() ?? path;
let msgSeq = 0;
const mid = () => `m${++msgSeq}`;
/** A finger, not a mouse (phone, tablet). */
const coarse = () => typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;

export class StudyController {
	s: UiState;
	private root: HTMLElement | null = null;
	private panes: Panes | null = null;
	private off: (() => void)[] = [];
	private hover: HTMLElement | null = null;
	private pop: HTMLElement | null = null;
	private sel: HTMLElement | null = null;
	private psel: Selection | null = null;
	private selTimer: ReturnType<typeof setTimeout> | null = null;
	private reloadTimer = 0;
	/** The block the user last clicked or dropped on: where a pasted picture goes. */
	private lastAnchor: string | null = null;
	private light: HTMLElement | null = null;
	private seq = 0;
	h: Handlers;

	constructor(readonly host: StudyHost) {
		this.s = {
			screen: "home",
			view: "dash",
			dash: null,
			coverUrl: null,
			rightTab: "chat",
			studio: [],
			studioBusy: new Set(),
			ui: this.loadUi(),
			notebooks: [],
			nb: null,
			open: new Set(),
			checked: new Set(),
			tocClosed: new Set(),
			tocMode: "doc",
			doc: null,
			spy: { item: null, sec: null },
			scope: "this",
			review: false,
			revealed: new Set(),
			leftCollapsed: false,
			rightCollapsed: false,
			phone: !!host.phone,
			pane: "left",
			tip: host.prefs.get("tipClosed") !== "1",
			srcOpen: true,
			chat: [],
			running: 0,
			ctx: null,
			canChat: !!host.engine?.available,
			statusOf: (src) => this.statusOf(src),
			summarizing: new Set(),
		};
		this.h = this.handlers();
	}

	private loadUi(): { split: number; left: number; right: number } {
		const d = { split: 0.4, left: 300, right: 390 };
		try {
			const v = JSON.parse(this.host.prefs.get("ui") ?? "{}") as Partial<typeof d>;
			return { split: Math.min(0.85, Math.max(0.12, Number(v.split) || d.split)), left: Math.min(640, Math.max(220, Number(v.left) || d.left)), right: Math.min(720, Math.max(220, Number(v.right) || d.right)) };
		} catch {
			return d;
		}
	}

	// ----------------------------------------------------------------------------------------
	// mount / unmount
	// ----------------------------------------------------------------------------------------

	async mount(root: HTMLElement): Promise<void> {
		this.root = root;
		const on = <K extends keyof DocumentEventMap>(t: K, fn: (e: DocumentEventMap[K]) => void) => {
			document.addEventListener(t, fn as EventListener);
			this.off.push(() => document.removeEventListener(t, fn as EventListener));
		};
		on("mouseup", (e) => this.onMouseUp(e));
		if (coarse()) on("selectionchange", () => this.onSelectionChange());
		on("mousedown", (e) => {
			if (!(e.target as HTMLElement).closest?.(".mst-seltool")) this.hideSel();
			if (!(e.target as HTMLElement).closest?.(".mst-pop") && !(e.target as HTMLElement).closest?.("mark[data-h]")) this.closePop();
		});
		on("mouseover", (e) => this.onHover(e));
		on("mouseout", (e) => {
			if ((e.target as HTMLElement).closest?.("[data-ref]")) this.hideHover();
		});
		on("paste", (e) => void this.onPaste(e));
		on("dragover", (e) => this.onDragOver(e));
		on("dragleave", () => this.clearDrop());
		on("drop", (e) => void this.onDrop(e));
		on("click", (e) => {
			this.hideHover();
			const blk = (e.target as HTMLElement).closest?.<HTMLElement>(".mst-item[data-anchor], .mst-figure[data-anchor]");
			if (blk && this.panes?.center.contains(blk)) this.lastAnchor = blk.dataset.anchor ?? null;
			const m = (e.target as HTMLElement).closest?.<HTMLElement>("mark[data-h]");
			const sel = window.getSelection();
			if (m && this.panes?.center.contains(m) && (!sel || sel.isCollapsed)) this.openPop(m);
		});
		on("keydown", (e) => {
			if (e.key !== "Escape") return;
			if (this.light) this.closeLight();
			else if (this.pop) this.closePop();
			else if (hasModal()) closeTopModal();
		});
		await this.refreshNotebooks();
		const last = this.host.prefs.get("lastNotebook");
		if (last && this.s.notebooks.some((n) => n.path === last)) await this.openNotebook(last);
		else this.render();
	}

	unmount(): void {
		for (const f of this.off) f();
		this.off = [];
		this.hideSel();
		this.hideHover();
		this.closePop();
		closeMenu();
		window.clearTimeout(this.reloadTimer);
		this.root = null;
	}

	async refreshNotebooks(): Promise<void> {
		this.s.notebooks = await listNotebooks(this.host.fs, this.host.root);
	}

	/** A file under the study root changed (own write or another device). */
	vaultChanged(path: string): void {
		if (!this.root || !path.startsWith(`${this.host.root}/`)) return;
		window.clearTimeout(this.reloadTimer);
		this.reloadTimer = window.setTimeout(() => void this.refreshFromVault(), 500);
	}

	private async refreshFromVault(): Promise<void> {
		if (!this.root) return;
		await this.refreshNotebooks();
		if (this.s.screen === "home") return this.render();
		const nb = this.s.nb;
		if (!nb) return;
		const info = this.s.notebooks.find((n) => n.path === nb.info.path);
		if (!info) return void (await this.goHome());
		this.s.nb = await loadNotebook(this.host.fs, info);
		if (this.s.doc && this.host.fs.exists(this.s.doc.path)) await this.loadDoc(this.s.doc.path, this.s.doc.tab, { keep: true });
		else if (this.s.doc) this.s.doc = null;
		await this.loadDashData();
		this.renderPanes();
	}

	// ----------------------------------------------------------------------------------------
	// render
	// ----------------------------------------------------------------------------------------

	render(): void {
		if (!this.root) return;
		// A key put in the settings after Study opened turns chat on at the next render.
		this.s.canChat = !!this.host.engine?.available;
		this.root.classList.toggle("is-phone", this.s.phone);
		if (this.s.screen === "home") {
			this.panes = null;
			renderHome(this.root, this.s, this.h);
			return;
		}
		this.panes = renderFrame(this.root, this.s, this.h);
		this.renderPanes();
	}

	renderPanes(): void {
		if (!this.panes) return;
		if (this.panes.dash) return renderDash(this.panes.dash, this.s, this.h);
		setCols(this.panes.grid, this.s);
		renderLeft(this.panes.left, this.s, this.h);
		this.renderCenter();
		renderRight(this.panes.right, this.s, this.h);
	}

	private renderCenter(): void {
		if (!this.panes || this.panes.dash) return;
		renderCenter(this.panes.center, this.s, this.h);
		this.afterCenter();
	}

	private renderLeft(): void {
		if (this.panes && !this.panes.dash) renderLeft(this.panes.left, this.s, this.h);
	}

	private renderRight(): void {
		if (this.panes && !this.panes.dash) renderRight(this.panes.right, this.s, this.h);
	}

	private renderTocOnly(): void {
		if (this.panes?.dash) return;
		const toc = this.panes?.left.querySelector<HTMLElement>(".mst-toc");
		if (toc) renderToc(toc, this.s, this.h);
		const crumb = this.panes?.center.querySelector<HTMLElement>(".mst-crumb");
		if (crumb) renderCrumb(crumb, this.s);
	}

	private afterCenter(): void {
		const rd = this.reader();
		if (!rd) return;
		const want = this.pendingScroll;
		this.pendingScroll = null;
		if (want) {
			const el = rd.querySelector<HTMLElement>(`#it-${CSS.escape(want.id)}, #sec-${CSS.escape(want.id)}, #raw-${CSS.escape(want.id)}`);
			if (el) this.scrollTo(el, want.center);
		}
	}

	private pendingScroll: { id: string; center: boolean } | null = null;

	private reader(): HTMLElement | null {
		return this.panes?.center.querySelector<HTMLElement>(".mst-reader") ?? null;
	}

	private scrollTo(el: HTMLElement, center = false): void {
		const rd = this.reader();
		if (!rd) return;
		const top = el.getBoundingClientRect().top - rd.getBoundingClientRect().top + rd.scrollTop - (center ? rd.clientHeight / 3 : 70);
		rd.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
	}

	// ----------------------------------------------------------------------------------------
	// notebooks and documents
	// ----------------------------------------------------------------------------------------

	private statusOf(src: string): string | null {
		const nb = this.s.nb;
		if (!nb) return null;
		const base = nameOf(src);
		const hit = sourcesIn(nb.tree).find((x) => x.name === base || x.path === src);
		return hit?.status ?? null;
	}

	private findByName(name: string): TreeSource | null {
		const nb = this.s.nb;
		if (!nb) return null;
		const base = nameOf(name);
		return sourcesIn(nb.tree).find((x) => x.name === base || x.path === name) ?? null;
	}

	async goHome(): Promise<void> {
		this.s.screen = "home";
		this.s.nb = null;
		this.s.doc = null;
		this.s.chat = [];
		this.s.ctx = null;
		this.host.prefs.set("lastNotebook", "");
		await this.refreshNotebooks();
		this.render();
	}

	async openNotebook(path: string): Promise<void> {
		await this.refreshNotebooks();
		const info = this.s.notebooks.find((n) => n.path === path);
		if (!info) return;
		const mySeq = ++this.seq;
		const nb = await loadNotebook(this.host.fs, info);
		if (mySeq !== this.seq) return;
		this.s.nb = nb;
		this.s.screen = "notebook";
		this.s.view = "dash";
		this.s.dash = null;
		this.s.checked = new Set(sourcesIn(nb.tree).map((x) => x.path));
		this.s.open = new Set(nb.tree.children.filter((c): c is TreeFolder => c.type === "folder").map((c) => c.path));
		this.s.doc = null;
		this.s.chat = [];
		this.s.ctx = null;
		this.s.scope = "this";
		this.host.prefs.set("lastNotebook", path);
		this.host.engine?.reset();
		const all = sourcesIn(nb.tree);
		const last = this.host.prefs.get("lastSource");
		const first = all.find((x) => x.path === last) ?? all.find((x) => x.status === STATUS_DONE) ?? all[0];
		if (first) await this.loadDoc(first.path, "sum");
		this.render();
		await this.loadDashData();
		if (mySeq === this.seq && this.s.view === "dash") this.renderPanes();
	}

	private async loadDashData(): Promise<void> {
		const nb = this.s.nb;
		if (!nb) return;
		try {
			const d = await loadDash(this.host.fs, nb);
			if (this.s.nb !== nb) return;
			this.s.studio = await listStudio(this.host.fs, nb.info.path);
			this.s.dash = d;
			this.s.coverUrl = d.cover ? this.host.resourceUrl(d.cover) : null;
		} catch (e) {
			console.error("[MyLogs] Study 대시보드", e);
		}
	}

	private async loadDoc(path: string, tab: DocTab, o: { keep?: boolean; raw?: string | null } = {}): Promise<void> {
		const { text, note } = await readSource(this.host.fs, path);
		const prev = this.s.doc;
		this.s.doc = {
			path,
			name: nameOf(path),
			note,
			tab,
			hls: orderedHighlights(text, note) as NumberedHighlight[],
			rawFocus: o.raw ?? (o.keep && prev?.path === path ? prev.rawFocus : null),
		};
		if (!o.keep || prev?.path !== path) this.s.spy = { item: null, sec: null };
		this.s.spy = this.s.spy.item || this.s.spy.sec ? this.s.spy : this.firstSpy(note);
	}

	private firstSpy(note: SourceNote): { item: string | null; sec: string | null } {
		const sec = note.sections[0];
		return { item: sec?.items[0]?.id ?? note.loose[0]?.id ?? null, sec: sec?.id ?? null };
	}

	async openSource(path: string, tab: DocTab = "sum", anchor?: string, o: { raw?: string } = {}): Promise<void> {
		this.closePop();
		const fromDash = this.s.view === "dash";
		this.s.view = "study";
		this.s.pane = "center";
		this.host.prefs.set("lastSource", path);
		const newDoc = this.s.doc?.path !== path;
		await this.loadDoc(path, tab, { raw: o.raw });
		if (anchor) {
			this.pendingScroll = { id: anchor, center: tab === "raw" };
			const d = this.s.doc!;
			const sec = d.note.sections.find((x) => x.id === anchor || x.items.some((i) => i.id === anchor));
			this.s.spy = { item: anchor, sec: sec?.id ?? null };
		} else if (o.raw) this.pendingScroll = { id: o.raw, center: true };
		else if (newDoc) {
			const rd = this.reader();
			if (rd) rd.scrollTop = 0;
		}
		if (fromDash) {
			this.render();
			return;
		}
		this.renderLeft();
		if (newDoc && this.panes) this.panes.center.replaceChildren();
		this.renderCenter();
		if (this.panes && !this.panes.dash) setCols(this.panes.grid, this.s);
	}

	/** Re-read the open note (after a write), keeping the place. */
	private async reloadDoc(): Promise<void> {
		const d = this.s.doc;
		if (!d) return;
		await this.loadDoc(d.path, d.tab, { keep: true });
		this.renderCenter();
		this.renderTocOnly();
	}

	// ----------------------------------------------------------------------------------------
	// selection, highlights
	// ----------------------------------------------------------------------------------------

	private selectionInfo(): (Selection & { rect: DOMRect }) | null {
		const sel = window.getSelection();
		const d = this.s.doc;
		const rd = this.reader();
		if (!sel || sel.isCollapsed || !sel.rangeCount || !d || !rd || d.tab === "notes") return null;
		const r = sel.getRangeAt(0);
		const startEl = r.startContainer.nodeType === 3 ? r.startContainer.parentElement : (r.startContainer as HTMLElement);
		const row = startEl?.closest<HTMLElement>("[data-anchor]");
		const tx = row?.querySelector<HTMLElement>(".mst-tx");
		if (!row || !tx || !rd.contains(row) || !tx.contains(r.startContainer)) return null;
		const pre = document.createRange();
		pre.selectNodeContents(tx);
		pre.setEnd(r.startContainer, r.startOffset);
		const start = pre.toString().length;
		let end = tx.textContent!.length;
		if (tx.contains(r.endContainer)) {
			const p2 = document.createRange();
			p2.selectNodeContents(tx);
			p2.setEnd(r.endContainer, r.endOffset);
			end = p2.toString().length;
		}
		const full = tx.textContent ?? "";
		const raw = full.slice(start, end);
		const lead = raw.length - raw.trimStart().length;
		const text = raw.trim();
		if (text.length < 2) return null;
		return { anchor: row.dataset.anchor!, start: start + lead, end: start + lead + text.length, text, rect: r.getBoundingClientRect() };
	}

	private onMouseUp(e: MouseEvent): void {
		if ((e.target as HTMLElement).closest?.(".mst-seltool, .mst-pop, .mst-modal, .mst-menu")) return;
		setTimeout(() => this.showSelTool(), 10);
	}

	/**
	 * Touch screens select by long-press and handles, with no mouseup: follow the selection instead, once it
	 * settles. A selection that collapses (a tap on the bar does that) leaves the bar alone; a tap elsewhere
	 * hides it through mousedown.
	 */
	private onSelectionChange(): void {
		if (this.selTimer) clearTimeout(this.selTimer);
		this.selTimer = setTimeout(() => {
			this.selTimer = null;
			const sel = window.getSelection();
			if (sel && !sel.isCollapsed) this.showSelTool();
		}, 350);
	}

	private showSelTool(): void {
		this.hideSel();
		const si = this.selectionInfo();
		if (!si) return;
		this.psel = { anchor: si.anchor, start: si.start, end: si.end, text: si.text };
		const bar = node(document.body, "div", "mst-seltool");
		const mk = (label: string, cls: string, on: () => void) => {
			const b = node(bar, "button", cls, label);
			b.type = "button";
			b.addEventListener("mousedown", (ev) => ev.preventDefault());
			b.addEventListener("click", () => {
				const s = this.psel;
				this.hideSel();
				window.getSelection()?.removeAllRanges();
				if (s) {
					this.psel = s;
					on();
				}
			});
		};
		if (this.s.canChat) {
			mk("채팅으로 설명", "is-pri", () => void this.explain(this.psel!, null));
			mk("질문 쓰기", "", () => this.startAsk(this.psel!));
		}
		mk("형광펜", "", () => void this.markOnly(this.psel!));
		this.sel = bar;
		bar.style.left = `${Math.max(8, Math.min(window.innerWidth - bar.offsetWidth - 8, si.rect.left + si.rect.width / 2 - bar.offsetWidth / 2))}px`;
		// On touch the system's own copy menu sits above the selection: go below it.
		bar.style.top = coarse() ? `${Math.min(window.innerHeight - 52, si.rect.bottom + 14)}px` : `${Math.max(8, si.rect.top - 46)}px`;
	}

	private hideSel(): void {
		this.sel?.remove();
		this.sel = null;
	}

	private startAsk(sel: Selection): void {
		this.s.ctx = { kind: "sel", sel };
		this.s.rightCollapsed = false;
		this.s.pane = "right";
		if (this.panes) setCols(this.panes.grid, this.s);
		this.renderRight();
	}

	private async markOnly(sel: Selection): Promise<void> {
		const d = this.s.doc;
		if (!d) return;
		try {
			const hid = await markHighlight(this.host.fs, d.path, sel.anchor, sel.start, sel.end, this.host.today());
			await this.reloadDoc();
			this.pulse(hid);
			toast("형광펜을 칠했어요. 나중에 이 자리에 질문을 달 수 있어요.");
		} catch (e) {
			toast(e instanceof Error ? e.message : String(e));
		}
	}

	private pulse(hid: string): void {
		setTimeout(() => {
			const m = this.panes?.center.querySelector<HTMLElement>(`mark[data-h="${hid}"]`);
			if (!m) return;
			m.classList.add("is-pulse");
			setTimeout(() => m.classList.remove("is-pulse"), 2600);
		}, 60);
	}

	private closePop(): void {
		this.pop?.remove();
		this.pop = null;
		this.panes?.center.querySelectorAll("mark.is-on").forEach((m) => m.classList.remove("is-on"));
	}

	private openPop(mark: HTMLElement): void {
		this.closePop();
		const d = this.s.doc;
		const hl = d?.hls.find((x) => x.id === mark.dataset.h);
		if (!d || !hl) return;
		mark.classList.add("is-on");
		const pop = node(document.body, "div", "mst-pop");
		const hd = node(pop, "div", "mst-pop-h");
		node(hd, "span", "mst-nn", String(hl.n));
		node(hd, "span", "", `내 주석 · ${hl.date}`);
		node(pop, "div", "mst-nq", hl.text);
		if (!hl.thread.length) node(pop, "div", "mst-qa-empty", "질문 없이 표시만 해 둔 형광펜이에요.");
		for (const t of hl.thread) {
			const qa = node(pop, "div", "mst-qa");
			node(qa, "div", "mst-q", t.q);
			const a = node(qa, "div", "mst-a");
			if (t.a) renderAnswer(a, t.a, this.h, d.name);
			else node(a, "span", "mst-muted", "아직 답이 없어요");
		}
		const acts = node(pop, "div", "mst-pop-acts");
		const add = (label: string, on: () => void) => {
			const b = node(acts, "button", "mst-pill", label);
			b.type = "button";
			b.addEventListener("click", () => {
				this.closePop();
				on();
			});
		};
		if (this.s.canChat) add("이어서 묻기", () => this.h.askAbout(hl.id));
		add("내 주석에서 보기", () => this.h.setTab("notes"));
		add("지우기", () => void this.h.dropHighlight(hl.id));
		this.pop = pop;
		const r = mark.getBoundingClientRect();
		const w = 380;
		pop.style.left = `${Math.max(8, Math.min(window.innerWidth - w - 8, r.left))}px`;
		let y = r.bottom + 8;
		if (y + pop.offsetHeight > window.innerHeight - 8) y = Math.max(8, r.top - pop.offsetHeight - 8);
		pop.style.top = `${y}px`;
	}

	private onHover(e: MouseEvent): void {
		const t = e.target as HTMLElement;
		const chip = t.closest?.<HTMLElement>(".mst-chip[data-ref], .mst-cite[data-ref]");
		if (chip) this.showHover(chip);
	}

	private showHover(chip: HTMLElement): void {
		this.hideHover();
		const d = this.s.doc;
		const id = chip.dataset.ref!;
		const src = chip.dataset.src;
		const own = !src || (d && nameOf(src) === d.name);
		const block = own ? d?.note.raw.find((r) => r.id === id) : null;
		const card = node(document.body, "div", "mst-hcard");
		node(card, "div", "mst-hcard-s", `${own ? (d?.note.title ?? "") : src} · 원문 ${block?.label ?? anchorLabel(id)}`);
		node(card, "div", "", block ? plainOf(parseInline(block.md)).slice(0, 320) : "누르면 그 소스의 원문이 열려요.");
		node(card, "div", "mst-hcard-f", "클릭하면 원문의 이 위치가 열려요");
		this.hover = card;
		const r = chip.getBoundingClientRect();
		card.style.left = `${Math.max(8, Math.min(window.innerWidth - 360, r.left))}px`;
		let y = r.bottom + 8;
		if (y + card.offsetHeight > window.innerHeight - 8) y = Math.max(8, r.top - card.offsetHeight - 8);
		card.style.top = `${y}px`;
	}

	private hideHover(): void {
		this.hover?.remove();
		this.hover = null;
	}

	// ----------------------------------------------------------------------------------------
	// chat
	// ----------------------------------------------------------------------------------------

	private scopePaths(): string[] {
		const nb = this.s.nb;
		if (!nb) return [];
		return sourcesIn(nb.tree).filter((x) => this.s.checked.has(x.path)).map((x) => x.path);
	}

	private promptFor(question: string, sel: Selection | null, hid?: string): string {
		const nb = this.s.nb!;
		const d = this.s.doc;
		const refs = sel && d ? [...allItems(d.note)].find((i) => i.id === sel.anchor)?.refs.map((r) => r.id) ?? [] : [];
		const thread = hid ? d?.hls.find((x) => x.id === hid)?.thread ?? [] : [];
		const h = hid ? d?.hls.find((x) => x.id === hid) : null;
		return buildAskPrompt({
			notebookTitle: nb.info.title,
			notebookPath: nb.info.path,
			docPath: d?.path ?? null,
			scope: this.s.scope,
			checkedPaths: this.scopePaths(),
			selection: sel ? { anchor: sel.anchor, text: sel.text, refs } : h ? { anchor: h.anchor, text: h.text, refs: [] } : null,
			thread,
			question,
		});
	}

	private async runEngine(prompt: string, tools: "none" | "chat" | "study", step: string, instructions?: string): Promise<string> {
		const eng = this.host.engine;
		if (!eng?.available) throw new Error("채팅은 데스크톱의 루미, 또는 설정의 Claude API 키로 돼요.");
		const think = { id: mid(), role: "think" as const, text: step };
		this.s.chat.push(think);
		this.s.running++;
		this.renderRight();
		try {
			return await eng.ask({
				runId: think.id,
				recap: tools === "study" ? undefined : this.recap(),
				title: `[Study] ${this.s.nb?.info.title ?? ""}`,
				prompt,
				instructions: instructions ?? (tools === "study" ? SUMMARY_INSTRUCTIONS : STUDY_CHAT_INSTRUCTIONS),
				tools,
				onStep: (t) => {
					think.text = t;
					this.renderRight();
				},
			});
		} finally {
			this.s.chat = this.s.chat.filter((m) => m !== think);
			this.s.running--;
		}
	}

	/** The last few turns, for a run that starts on a fresh thread because another run is going. */
	private recap(): string {
		const turns = this.s.chat.filter((m) => m.role === "user" || m.role === "ai").slice(-6);
		if (!turns.length) return "";
		return `(같은 노트북에서 나눈 최근 대화. 참고만 한다)\n${turns.map((m) => `${m.role === "user" ? "사용자" : "Study"}: ${m.text.slice(0, 500)}`).join("\n")}`;
	}

	/** An answer (or error) goes after the question it belongs to; when other turns came in between, it says which. */
	private reply(userId: string, m: ChatMsg): void {
		const at = this.s.chat.findIndex((x) => x.id === userId);
		const q = at >= 0 ? this.s.chat[at] : null;
		const later = at >= 0 && this.s.chat.slice(at + 1).some((x) => x.role === "user" || x.role === "ai" || x.role === "error");
		if (q && later) m.re = q.text.length > 60 ? `${q.text.slice(0, 60)}…` : q.text;
		this.s.chat.push(m);
	}

	stopRun(id: string): void {
		this.host.engine?.stop(id);
	}

	/** 드래그 → 「채팅으로 설명」 / 「질문 쓰기」: mark, save the question, ask, save the answer. */
	async explain(sel: Selection, question: string | null): Promise<void> {
		const d = this.s.doc;
		if (!d) return;
		const q = question?.trim() || DEFAULT_QUESTION;
		let hid: string;
		try {
			hid = await markHighlight(this.host.fs, d.path, sel.anchor, sel.start, sel.end, this.host.today());
			await askOnHighlight(this.host.fs, d.path, hid, q);
		} catch (e) {
			toast(e instanceof Error ? e.message : String(e));
			return;
		}
		await this.reloadDoc();
		this.pulse(hid);
		this.s.ctx = null;
		this.s.chat.push({ id: mid(), role: "quote", text: sel.text, hid }, { id: mid(), role: "user", text: q });
		// On the phone the answer lands in the 채팅 tab: go there to see it coming.
		if (this.s.phone) {
			this.s.rightCollapsed = false;
			this.s.pane = "right";
			if (this.panes) setCols(this.panes.grid, this.s);
		}
		await this.answerFor(hid, q, sel);
	}

	private async answerFor(hid: string, q: string, sel: Selection | null): Promise<void> {
		const d = this.s.doc!;
		try {
			const hl = d.hls.find((x) => x.id === hid);
			const prior = hl ? hl.thread.filter((t) => t.a) : [];
			const prompt = this.promptFor(q, sel, hid).replace(/이 글에 대해 이미 나눈 대화:[\s\S]*?\n\n질문:/, prior.length ? "$&" : "질문:");
			const text = await this.runEngine(prompt, "chat", "정리본과 원문에서 근거를 찾는 중…");
			await answerHighlight(this.host.fs, d.path, hid, text);
			this.s.chat.push({ id: mid(), role: "ai", text, hid });
			await this.reloadDoc();
			this.renderRight();
			this.pulse(hid);
		} catch (e) {
			this.s.chat.push({ id: mid(), role: "error", text: `답을 받지 못했어요: ${e instanceof Error ? e.message : String(e)} 「내 주석」에서 다시 물을 수 있어요.` });
			this.renderRight();
		}
	}

	private async followUp(hid: string, q: string): Promise<void> {
		const d = this.s.doc;
		if (!d) return;
		this.s.chat.push({ id: mid(), role: "quote", text: d.hls.find((x) => x.id === hid)?.text ?? "", hid }, { id: mid(), role: "user", text: q });
		this.s.ctx = null;
		await askOnHighlight(this.host.fs, d.path, hid, q);
		await this.reloadDoc();
		await this.answerFor(hid, q, null);
	}

	private async askFree(q: string): Promise<void> {
		if (!this.s.nb) return;
		const um = { id: mid(), role: "user" as const, text: q };
		this.s.chat.push(um);
		try {
			const text = await this.runEngine(this.promptFor(q, null), "chat", this.s.scope === "this" ? "이 소스에서 찾는 중…" : `체크한 소스 ${this.s.checked.size}개에서 찾는 중…`);
			this.reply(um.id, { id: mid(), role: "ai", text });
		} catch (e) {
			this.reply(um.id, { id: mid(), role: "error", text: e instanceof Error ? e.message : String(e) });
		}
		this.renderRight();
	}

	async summarize(path: string): Promise<void> {
		const nb = this.s.nb;
		if (!nb || this.s.summarizing.has(path)) return;
		const note = this.s.doc?.path === path ? this.s.doc.note : (await readSource(this.host.fs, path)).note;
		this.s.summarizing.add(path);
		this.renderCenter();
		const um = { id: mid(), role: "user" as const, text: `「${note.title}」 정리본을 만들어 줘` };
		this.s.chat.push(um);
		try {
			const text = await this.runEngine(buildSummaryPrompt({ notebookTitle: nb.info.title, notebookPath: nb.info.path, docPath: path, title: note.title }), "study", "원문을 읽고 정리본을 만드는 중…");
			this.reply(um.id, { id: mid(), role: "ai", text: text || "정리본을 만들었어요." });
		} catch (e) {
			this.reply(um.id, { id: mid(), role: "error", text: `정리하지 못했어요: ${e instanceof Error ? e.message : String(e)}` });
		}
		this.s.summarizing.delete(path);
		await this.refreshFromVault();
		this.renderRight();
	}

	// ----------------------------------------------------------------------------------------
	// 스튜디오
	// ----------------------------------------------------------------------------------------

	private async studioMake(kind: StudioKind): Promise<void> {
		const nb = this.s.nb;
		if (!nb || this.s.studioBusy.has(kind)) return;
		const paths = this.s.scope === "this" ? (this.s.doc ? [this.s.doc.path] : []) : this.scopePaths();
		if (!paths.length) return toast("대상 소스를 먼저 열거나 체크해 주세요.");
		const list = sourcesIn(nb.tree);
		const sources = paths.slice(0, 6).map((p) => ({ path: p, title: list.find((x) => x.path === p)?.name ?? nameOf(p) }));
		if (paths.length > sources.length) toast("한 번에 소스 6개까지 만들어요. 앞의 6개로 만들게요.");
		this.s.studioBusy.add(kind);
		this.renderRight();
		const label = KIND_LABEL[kind];
		const um = { id: mid(), role: "user" as const, text: `${label} 만들기 · ${sources.map((x) => x.title).join(", ")}` };
		this.s.chat.push(um);
		try {
			const text = await this.runEngine(buildStudioPrompt({ kind, notebookTitle: nb.info.title, notebookPath: nb.info.path, sources }), "study", label + "를 만드는 중…", STUDIO_INSTRUCTIONS);
			this.reply(um.id, { id: mid(), role: "ai", text: text || label + "를 만들었어요." });
			toast(label + "를 만들었어요. 스튜디오 탭에서 열 수 있어요.");
		} catch (e) {
			this.reply(um.id, { id: mid(), role: "error", text: label + "를 만들지 못했어요: " + (e instanceof Error ? e.message : String(e)) });
		}
		this.s.studioBusy.delete(kind);
		this.s.studio = await listStudio(this.host.fs, nb.info.path);
		this.renderRight();
	}

	private async studioOpen(item: StudioItem): Promise<void> {
		if (item.kind === "brief") return this.host.openFile(item.path);
		let text = "";
		try {
			text = await this.host.fs.read(item.path);
		} catch {
			return toast("파일을 읽지 못했어요.");
		}
		if (item.kind === "cards") openCards(item, parseCards(text), this.h);
		else openQuiz(item, parseQuiz(text), this.h);
	}

	private async studioDelete(item: StudioItem): Promise<void> {
		if (!(await confirmBox({ title: "이 자료를 지울까요?", text: item.title + " (" + KIND_LABEL[item.kind] + ")를 휴지통으로 옮겨요.", ok: "지우기" }))) return;
		await this.host.trash(item.path);
		if (this.s.nb) this.s.studio = await listStudio(this.host.fs, this.s.nb.info.path);
		this.renderRight();
	}

	// ----------------------------------------------------------------------------------------
	// 대시보드
	// ----------------------------------------------------------------------------------------

	async showView(v: "dash" | "study"): Promise<void> {
		if (this.s.view === v) return;
		this.closePop();
		this.s.view = v;
		if (v === "study" && !this.s.doc) {
			const all = this.s.nb ? sourcesIn(this.s.nb.tree) : [];
			const first = all.find((x) => x.status === STATUS_DONE) ?? all[0];
			if (first) await this.loadDoc(first.path, "sum");
		}
		if (v === "dash") await this.loadDashData();
		this.render();
	}

	private async continueStudy(): Promise<void> {
		const nb = this.s.nb;
		if (!nb) return;
		const all = sourcesIn(nb.tree);
		const last = this.host.prefs.get("lastSource");
		const t = all.find((x) => x.path === last) ?? all.find((x) => x.status === STATUS_DONE) ?? all[0];
		if (!t) return void this.h.addSources();
		await this.openSource(t.path);
	}

	private async openMapView(n?: MapNode): Promise<void> {
		if (n?.src) {
			this.tocOpen(n);
			return;
		}
		await this.showView("study");
	}

	private browseSources(filter?: { track?: string; status?: string }): void {
		if (!this.s.nb) return;
		openSourceBrowser({
			s: this.s,
			filter,
			onOpen: (p) => void this.openSource(p),
			onApply: (paths) => {
				this.s.checked = new Set(paths);
				this.s.scope = paths.size ? "checked" : "this";
				this.renderLeft();
				this.renderRight();
				toast(paths.size ? "질문 범위: 소스 " + paths.size + "개" : "질문 범위: 지금 보는 소스");
			},
		});
	}

	private async newThought(): Promise<void> {
		const nb = this.s.nb;
		if (!nb) return;
		const title = await promptText({ title: "새 생각", label: "무엇에 대한 생각인가요?", placeholder: "예: 토큰 비용에서 작업 비용으로", ok: "만들기", note: "02 노트/에 내 말로 적는 노트가 만들어져요." });
		if (!title?.trim()) return;
		const src = this.s.doc ? [this.s.doc.path] : [];
		const path = await createThought(this.host.fs, nb, title.trim(), this.host.today(), src);
		await this.loadDashData();
		this.renderPanes();
		this.host.openFile(path);
	}

	private linkNoteDialog(): void {
		const nb = this.s.nb;
		if (!nb) return;
		let picked: { path: string; name: string } | null = null;
		let reason!: HTMLInputElement;
		openModal({
			title: "다른 글과 연결",
			body: (el) => {
				node(el, "p", "mst-lead", "이 공부와 이어지는 볼트의 글을 골라요. 허브 노트의 「연결」에 기록돼서, 그 글에서도 이 노트북이 보여요.");
				const q = node(el, "input");
				q.type = "text";
				q.placeholder = "노트 이름 검색";
				const list = node(el, "div");
				list.style.margin = "8px 0";
				const draw = () => {
					list.replaceChildren();
					for (const n of this.host.searchNotes(q.value.trim()).slice(0, 30)) {
						const r = node(list, "div", "mst-srow" + (picked?.path === n.path ? " is-active" : ""));
						node(r, "span", "mst-nm", n.path);
						r.addEventListener("click", () => {
							picked = n;
							draw();
						});
					}
					if (!list.childElementCount) node(list, "div", "mst-note", "찾은 노트가 없어요.");
				};
				q.addEventListener("input", draw);
				draw();
				reason = node(el, "input");
				reason.type = "text";
				reason.placeholder = "왜 이어지나요? (한 줄, 선택)";
			},
			actions: [
				{ label: "취소" },
				{
					label: "연결하기",
					primary: true,
					run: async () => {
						if (!picked) return false;
						await addLink(this.host.fs, nb.info.hub, picked.path, reason.value);
						await this.loadDashData();
						this.renderPanes();
						return true;
					},
				},
			],
		});
	}

	private async unlinkNote(target: string): Promise<void> {
		const nb = this.s.nb;
		if (!nb) return;
		await removeLink(this.host.fs, nb.info.hub, target);
		await this.loadDashData();
		this.renderPanes();
	}

	private async pickCover(): Promise<void> {
		const nb = this.s.nb;
		if (!nb) return;
		const f = (await this.host.pickImages())[0];
		if (!f) return;
		try {
			const p = await prepareImage(f, 2400);
			const rel = "99 작업실/대시보드 배경." + p.ext;
			const dir = nb.info.path + "/99 작업실";
			if (!this.host.fs.exists(dir)) await this.host.fs.mkdir(dir);
			await this.host.fs.writeBinary(nb.info.path + "/" + rel, p.data);
			await setCover(this.host.fs, nb.info.hub, rel);
			await this.loadDashData();
			this.renderPanes();
			toast("배경을 바꿨어요.");
		} catch (e) {
			toast(e instanceof Error ? e.message : String(e));
		}
	}

	// ----------------------------------------------------------------------------------------
	// pictures in the 정리본
	// ----------------------------------------------------------------------------------------

	private imageTarget(): string | null {
		const d = this.s.doc;
		if (!d || d.tab !== "sum") return null;
		const ids = new Set([...d.note.loose.map((i) => i.id), ...d.note.sections.flatMap((s) => [s.id, ...s.items.map((i) => i.id)])]);
		if (this.lastAnchor && ids.has(this.lastAnchor)) return this.lastAnchor;
		if (this.s.spy.item && ids.has(this.s.spy.item)) return this.s.spy.item;
		return d.note.sections[0]?.id ?? d.note.loose[0]?.id ?? null;
	}

	private insertMenu(e: MouseEvent, after: string): void {
		this.lastAnchor = after;
		openMenu({ x: e.clientX, y: e.clientY }, [
			{ label: "이미지 파일 올리기", icon: "upload", run: () => void this.pickAndInsert(after) },
			{ label: "클립보드의 이미지 붙여넣기", icon: "clipboard-paste", run: () => void this.pasteFromClipboard(after) },
			...(this.s.canChat ? [{ label: "도식 만들기 (루미)", icon: "sparkles", run: () => this.diagramDialog(after) } as const] : []),
		], this.host.icon);
	}

	private async pickAndInsert(after: string): Promise<void> {
		const files = (await this.host.pickImages()).filter(isImage);
		if (files.length) await this.addImages(files, after);
	}

	private async pasteFromClipboard(after: string): Promise<void> {
		try {
			const items = await navigator.clipboard.read();
			const files: File[] = [];
			for (const it of items) for (const type of it.types) if (type.startsWith("image/")) files.push(new File([await it.getType(type)], `image.${type.split("/")[1]}`, { type }));
			if (!files.length) return toast("클립보드에 이미지가 없어요. 화면을 캡처해서 클립보드에 복사한 뒤 다시 눌러 주세요 (Mac: ⌃⌘⇧4).");
			await this.addImages(files, after);
		} catch {
			toast("클립보드를 읽지 못했어요. 정리본 글 위에서 ⌘V로 붙여넣어 보세요.");
		}
	}

	private async onPaste(e: ClipboardEvent): Promise<void> {
		const t = e.target as HTMLElement | null;
		if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
		if (!this.panes || this.s.view !== "study" || !this.panes.center.isConnected || hasModal()) return;
		const files = [...(e.clipboardData?.files ?? [])].filter(isImage);
		if (!files.length) return;
		const after = this.imageTarget();
		if (!after) return;
		e.preventDefault();
		await this.addImages(files, after);
	}

	private clearDrop(): void {
		this.panes?.center.querySelectorAll(".is-dropimg").forEach((x) => x.classList.remove("is-dropimg"));
	}

	private dropRow(e: DragEvent): HTMLElement | null {
		if (!e.dataTransfer?.types.includes("Files")) return null;
		const row = (e.target as HTMLElement).closest?.<HTMLElement>(".mst-item[data-anchor], .mst-figure[data-anchor], .mst-sec");
		return row && this.s.view === "study" && this.panes?.center.contains(row) && this.s.doc?.tab === "sum" ? row : null;
	}

	private onDragOver(e: DragEvent): void {
		const row = this.dropRow(e);
		this.clearDrop();
		if (!row) return;
		e.preventDefault();
		row.classList.add("is-dropimg");
	}

	private async onDrop(e: DragEvent): Promise<void> {
		const row = this.dropRow(e);
		this.clearDrop();
		if (!row) return;
		const files = [...(e.dataTransfer?.files ?? [])].filter(isImage);
		if (!files.length) return;
		e.preventDefault();
		await this.addImages(files, row.dataset.anchor ?? row.dataset.sec ?? "");
	}

	/** Shrink, upload to S3, put into the 정리본 after `after` (one after the other, in order). */
	private async addImages(files: File[], after: string): Promise<void> {
		const d = this.s.doc;
		const nb = this.s.nb;
		if (!d || !nb) return;
		if (!this.host.s3Ready()) return toast("그림은 S3에 올려요. 설정 › 콘텐츠 스튜디오에서 S3 버킷과 키를 먼저 넣어 주세요.", 7000);
		toast(`그림 ${files.length}개를 올리는 중…`, 30000);
		let anchor = after;
		let last = "";
		for (const f of files) {
			try {
				const p = await prepareImage(f);
				const stem = baseName(f.name || "image");
				const url = await this.host.uploadImage(p.data, `${stem}.${p.ext}`, p.mime, nb.info.name);
				const alt = /^(image|스크린샷|screenshot|화면 기록|pasted)/i.test(stem) ? "" : stem;
				const id = await insertImage(this.host.fs, d.path, anchor, { url, alt });
				anchor = id;
				last = id;
			} catch (e) {
				toast(`${f.name}: ${e instanceof Error ? e.message : String(e)}`, 9000);
			}
		}
		await this.reloadDoc();
		if (!last) return;
		this.lastAnchor = last;
		this.pendingScroll = { id: last, center: true };
		this.afterCenter();
		toast(files.length === 1 ? "그림을 넣었어요. 캡션은 그림 위의 ✎로 고칠 수 있어요." : `그림 ${files.length}개를 넣었어요.`);
		if (files.length === 1) void this.h.imageAlt(last);
	}

	openImage(url: string, alt: string): void {
		this.closeLight();
		const o = node(document.body, "div", "mst-light");
		const img = node(o, "img");
		img.src = url;
		if (alt) node(o, "div", "mst-light-cap", alt);
		o.addEventListener("click", () => this.closeLight());
		this.light = o;
	}

	private closeLight(): void {
		this.light?.remove();
		this.light = null;
	}

	private diagramDialog(after: string): void {
		let area!: HTMLTextAreaElement;
		openModal({
			title: "도식 만들기",
			body: (el) => {
				node(el, "p", "mst-lead", "루미가 이 자리의 내용과 근거 원문을 읽고 도식(SVG)을 그려요. 그림으로 바꿔 S3에 올리고 정리본의 이 자리 아래에 넣어요. 소스에 있는 내용만 그려요.");
				area = node(el, "textarea");
				area.placeholder = "예: 토큰 비용에서 작업 비용으로 바뀌는 흐름을 단계 도식으로\n비워 두면 루미가 이 자리에 가장 알맞은 구조를 골라요.";
				node(el, "div", "mst-note", "그린 SVG는 99 작업실/도식/에 남아서 나중에 고쳐 다시 그릴 수 있어요.");
				setTimeout(() => area.focus(), 30);
			},
			actions: [
				{ label: "취소" },
				{
					label: "만들기",
					primary: true,
					run: () => {
						void this.makeDiagram(after, area.value.trim());
					},
				},
			],
		});
	}

	private async makeDiagram(after: string, brief: string): Promise<void> {
		const nb = this.s.nb;
		const d = this.s.doc;
		if (!nb || !d) return;
		if (!this.host.s3Ready()) return toast("그림은 S3에 올려요. 설정 › 콘텐츠 스튜디오에서 S3 버킷과 키를 먼저 넣어 주세요.", 7000);
		const where = after.startsWith("g") ? `${placeLabel(d.note, after)} 절의 맨 위` : `「${plainOf(parseInline(allItems(d.note).find((i) => i.id === after)?.md ?? "")).slice(0, 60)}」 문단 아래`;
		const before = new Set(allItems(d.note).filter((i) => i.image).map((i) => i.id));
		this.s.rightCollapsed = false;
		this.s.pane = "right";
		const um = { id: mid(), role: "user" as const, text: `도식 만들기 · ${where}${brief ? `\n${brief}` : ""}` };
		this.s.chat.push(um);
		try {
			const text = await this.runEngine(buildDiagramPrompt({ notebookTitle: nb.info.title, notebookPath: nb.info.path, docPath: d.path, after, where, brief }), "study", "도식을 구상하고 그리는 중…", DIAGRAM_INSTRUCTIONS);
			this.reply(um.id, { id: mid(), role: "ai", text: text || "도식을 넣었어요." });
		} catch (e) {
			this.reply(um.id, { id: mid(), role: "error", text: `도식을 만들지 못했어요: ${e instanceof Error ? e.message : String(e)}` });
		}
		await this.refreshFromVault();
		const now = this.s.doc ? allItems(this.s.doc.note).filter((i) => i.image && !before.has(i.id)) : [];
		if (now.length) {
			this.pendingScroll = { id: now[now.length - 1].id, center: true };
			this.afterCenter();
		}
		this.renderPanes();
	}

	// ----------------------------------------------------------------------------------------
	// adding sources
	// ----------------------------------------------------------------------------------------

	private async importOne(file: File, folder: string): Promise<{ path: string; notes: string[] }> {
		const nb = this.s.nb!;
		const data = await file.arrayBuffer();
		const kind = kindOfFile(file.name);
		if (!kind) throw new Error(`지원하지 않는 형식이에요: .${extOf(file.name)}`);
		const result = kind === "pdf" ? await this.host.readPdf(file.name, data) : await importFile(file.name, data);
		const r = await importSource(this.host.fs, { notebook: nb.info.path, folder, origin: file.name, result, original: kind === "md" || kind === "text" ? undefined : data, today: this.host.today() });
		return { path: r.path, notes: result.notes };
	}

	private convertDialog(rows: { name: string; kind: SourceKind | null; run: () => Promise<{ path: string; notes: string[] }> }[], folder: string): void {
		const done: string[] = [];
		const els: { st: HTMLElement; bar: HTMLElement }[] = [];
		openModal({
			title: "소스를 변환하는 중",
			body: (el) => {
				node(el, "p", "mst-lead", `원본은 99 작업실/원본/에 두고, 읽은 글은 마크다운 노트로 만들어 ${folder.split("/").pop() ?? ""} 폴더에 넣어요.`);
				for (const r of rows) {
					const row = node(el, "div", "mst-convrow");
					const k = r.kind ? KIND_BADGE[r.kind] : null;
					const kb = node(row, "span", "mst-kb", k?.label ?? "?");
					kb.style.setProperty("--k", k?.color ?? "#9aa0a6");
					const info = node(row, "div", "mst-info");
					node(info, "b", "", r.name);
					els.push({ bar: node(info, "div"), st: node(info, "div", "mst-st", "읽는 중…") });
				}
			},
			actions: [{ label: "닫기", primary: true }],
		});
		void (async () => {
			for (const [i, r] of rows.entries()) {
				try {
					const out = await r.run();
					done.push(out.path);
					els[i].st.textContent = out.notes.length ? out.notes.join(" ") : "가져왔어요";
					els[i].st.className = `mst-st ${out.notes.length ? "is-warn" : "is-ok"}`;
				} catch (e) {
					els[i].st.textContent = e instanceof Error ? e.message : String(e);
					els[i].st.className = "mst-st is-bad";
				}
			}
			await this.reloadTree(folder);
			if (done.length) {
				this.s.open.add(folder);
				for (const p of done) this.s.checked.add(p);
				await this.openSource(done[0], "sum");
				toast(`소스 ${done.length}개를 가져왔어요. 「루미에게 정리 맡기기」로 정리본을 만들 수 있어요.`);
			}
		})();
	}

	private async reloadTree(openFolder?: string): Promise<void> {
		const nb = this.s.nb;
		if (!nb) return;
		await this.refreshNotebooks();
		const info = this.s.notebooks.find((n) => n.path === nb.info.path) ?? nb.info;
		this.s.nb = await loadNotebook(this.host.fs, info);
		if (openFolder) this.s.open.add(openFolder);
		this.renderLeft();
		this.renderTocOnly();
	}

	private pickFolder(): Promise<string | null> {
		const nb = this.s.nb!;
		const base = sourcesDir(nb.info.path);
		const items: { label: string; value: string; depth: number }[] = [{ label: "01 자료 (맨 위)", value: base, depth: 0 }];
		const walk = (f: TreeFolder, depth: number) => {
			for (const c of f.children) if (c.type === "folder") {
				items.push({ label: c.name, value: c.path, depth });
				walk(c, depth + 1);
			}
		};
		walk(nb.tree, 1);
		return chooseOne({ title: "폴더로 이동", items, ok: "이동" });
	}

	addSources(folderHint?: string): void {
		const nb = this.s.nb;
		if (!nb) return;
		const base = sourcesDir(nb.info.path);
		let folder = folderHint && folderHint.startsWith(base) ? folderHint : this.defaultFolder();
		const folders: { path: string; label: string }[] = [{ path: base, label: "01 자료 (맨 위)" }];
		const walk = (f: TreeFolder, depth: number) => {
			for (const c of f.children) if (c.type === "folder") {
				folders.push({ path: c.path, label: `${"　".repeat(depth)}${c.name}` });
				walk(c, depth + 1);
			}
		};
		walk(nb.tree, 0);
		const start = (files: File[], dlg: { close(): void }) => {
			if (!files.length) return;
			dlg.close();
			const target = folder;
			this.convertDialog(
				files.map((f) => ({ name: f.name, kind: kindOfFile(f.name), run: () => this.importOne(f, target) })),
				target,
			);
		};
		openModal({
			title: "소스 추가",
			body: (el, close) => {
				node(el, "p", "mst-lead", "소스를 추가하면 그 내용만 근거로 읽고 물어요. 변환된 글은 볼트의 마크다운 노트로, 원본은 99 작업실에 보관돼요.");
				const drop = node(el, "div", "mst-drop");
				node(node(drop, "div", "mst-drop-ic"), "span", "", "↑");
				node(drop, "b", "", "파일을 여기로 끌어 놓거나 눌러서 고르세요");
				node(drop, "span", "mst-fmts", "PDF · HWPX · PPTX · XLSX · DOCX · MD · TXT · 자막(VTT·SRT)");
				const choose = async () => start(await this.host.pickFiles(), { close });
				drop.addEventListener("click", () => void choose());
				drop.addEventListener("dragover", (e) => {
					e.preventDefault();
					drop.classList.add("is-over");
				});
				drop.addEventListener("dragleave", () => drop.classList.remove("is-over"));
				drop.addEventListener("drop", (e) => {
					e.preventDefault();
					drop.classList.remove("is-over");
					start([...(e.dataTransfer?.files ?? [])], { close });
				});
				const row = node(el, "div", "mst-srcbtns");
				const b = (icon: string, label: string, on: () => void) => {
					const x = node(row, "button", "mst-pill");
					x.type = "button";
					this.host.icon(node(x, "span", "mst-ic"), icon);
					node(x, "span", "", label);
					x.addEventListener("click", () => {
						close();
						on();
					});
				};
				b("globe", "웹사이트", () => this.urlDialog(folder));
				b("text", "복사한 텍스트", () => this.textDialog(folder));
				b("vault", "볼트에서 가져오기", () => this.vaultDialog(folder));
				node(el, "div", "mst-note", "영상은 자막 파일(.vtt, .srt)로 넣어요. 구형 HWP는 한글에서 HWPX로 저장해서 올려 주세요.");
			},
			left: (el) => {
				node(el, "span", "", "저장할 폴더");
				const sel = node(el, "select");
				for (const f of folders) {
					const o = node(sel, "option", "", f.label);
					o.value = f.path;
					if (f.path === folder) o.selected = true;
				}
				sel.addEventListener("change", () => (folder = sel.value));
			},
			actions: [{ label: "닫기", primary: true }],
		});
	}

	private defaultFolder(): string {
		const nb = this.s.nb!;
		const base = sourcesDir(nb.info.path);
		const cur = this.s.doc?.path;
		if (cur) return cur.slice(0, cur.lastIndexOf("/"));
		return base;
	}

	private urlDialog(folder: string): void {
		let area!: HTMLTextAreaElement;
		openModal({
			title: "웹사이트 주소",
			body: (el) => {
				node(el, "p", "mst-lead", "주소를 붙여 넣으세요. 여러 개는 한 줄에 하나씩.");
				area = node(el, "textarea");
				area.placeholder = "https://";
				node(el, "div", "mst-note", "본문만 읽어 마크다운으로 저장해요. 로그인이 필요한 페이지는 「복사한 텍스트」로 넣어 주세요.");
			},
			actions: [
				{ label: "취소" },
				{
					label: "가져오기",
					primary: true,
					run: () => {
						const urls = area.value.split(/\s+/).map((u) => u.trim()).filter((u) => /^https?:\/\//.test(u));
						if (!urls.length) return false;
						const nb = this.s.nb!;
						this.convertDialog(
							urls.map((u) => ({
								name: u,
								kind: "url" as SourceKind,
								run: async () => {
									const html = await this.host.fetchHtml(u);
									const blocks = htmlBlocks(html);
									const result: ImportResult = { kind: "url", title: htmlTitle(html) || u.replace(/^https?:\/\//, ""), blocks, check: !blocks.length, notes: blocks.length ? [] : ["본문을 읽지 못했어요. 「복사한 텍스트」로 넣어 보세요."] };
									const r = await importSource(this.host.fs, { notebook: nb.info.path, folder, origin: u, result, today: this.host.today() });
									return { path: r.path, notes: result.notes };
								},
							})),
							folder,
						);
						return true;
					},
				},
			],
		});
	}

	private textDialog(folder: string): void {
		let title!: HTMLInputElement;
		let body!: HTMLTextAreaElement;
		openModal({
			title: "복사한 텍스트 붙여넣기",
			body: (el) => {
				title = node(el, "input");
				title.type = "text";
				title.placeholder = "제목";
				title.style.marginBottom = "10px";
				body = node(el, "textarea");
				body.placeholder = "여기에 붙여 넣으세요";
			},
			actions: [
				{ label: "취소" },
				{
					label: "넣기",
					primary: true,
					run: () => {
						if (!body.value.trim()) return false;
						const nb = this.s.nb!;
						const t = title.value.trim() || "붙여넣은 텍스트";
						this.convertDialog(
							[
								{
									name: t,
									kind: "text",
									run: async () => {
										const blocks = textBlocks(body.value, false);
										const result: ImportResult = { kind: "text", title: t, blocks, check: false, notes: [] };
										const r = await importSource(this.host.fs, { notebook: nb.info.path, folder, origin: "붙여넣은 텍스트", result, today: this.host.today() });
										return { path: r.path, notes: [] };
									},
								},
							],
							folder,
						);
						return true;
					},
				},
			],
		});
	}

	private vaultDialog(folder: string): void {
		const picked = new Set<string>();
		openModal({
			title: "볼트에서 가져오기",
			body: (el) => {
				node(el, "p", "mst-lead", "볼트의 노트를 소스로 만들어요. 노트 내용을 복사해 가져오고 원본 노트는 그대로 둬요.");
				const q = node(el, "input");
				q.type = "text";
				q.placeholder = "노트 이름 검색";
				const list = node(el, "div");
				list.style.marginTop = "8px";
				const draw = () => {
					list.replaceChildren();
					const hits = this.host.searchNotes(q.value.trim()).slice(0, 40);
					if (!hits.length) node(list, "div", "mst-note", "찾은 노트가 없어요.");
					for (const n of hits) {
						const r = node(list, "div", "mst-srow");
						const cb = node(r, "span", `mst-cb${picked.has(n.path) ? " is-on" : ""}`, picked.has(n.path) ? "✓" : "");
						node(r, "span", "mst-nm", n.path);
						r.addEventListener("click", () => {
							if (picked.has(n.path)) picked.delete(n.path);
							else picked.add(n.path);
							cb.className = `mst-cb${picked.has(n.path) ? " is-on" : ""}`;
							cb.textContent = picked.has(n.path) ? "✓" : "";
						});
					}
				};
				q.addEventListener("input", draw);
				draw();
			},
			actions: [
				{ label: "취소" },
				{
					label: "가져오기",
					primary: true,
					run: () => {
						if (!picked.size) return false;
						const nb = this.s.nb!;
						this.convertDialog(
							[...picked].map((p) => ({
								name: p,
								kind: "md" as SourceKind,
								run: async () => {
									const text = await this.host.fs.read(p);
									const result: ImportResult = { kind: "md", title: baseName(p.split("/").pop() ?? p), blocks: textBlocks(text, true), check: false, notes: [] };
									const r = await importSource(this.host.fs, { notebook: nb.info.path, folder, origin: p, result, today: this.host.today() });
									return { path: r.path, notes: [] };
								},
							})),
							folder,
						);
						return true;
					},
				},
			],
		});
	}

	// ----------------------------------------------------------------------------------------
	// handlers
	// ----------------------------------------------------------------------------------------

	private handlers(): Handlers {
		const self = this;
		const at = (e: MouseEvent) => ({ x: e.clientX, y: e.clientY });
		return {
			icon: (el, name) => this.host.icon(el, name),
			openNotebook: (p) => void self.openNotebook(p),
			newNotebook: () => void self.newNotebook(),
			notebookMenu: (e, nb) => self.notebookMenu(e, nb),
			home: () => void self.goHome(),
			showView: (v) => void self.showView(v),
			saveUi: () => self.host.prefs.set("ui", JSON.stringify(self.s.ui)),
			openHub: () => self.s.nb && self.host.openFile(self.s.nb.info.hub),
			browseSources: (f) => self.browseSources(f),
			continueStudy: () => void self.continueStudy(),
			newThought: () => void self.newThought(),
			openFile: (p) => self.host.openFile(p),
			linkNote: () => self.linkNoteDialog(),
			unlinkNote: (t) => void self.unlinkNote(t),
			pickCover: () => void self.pickCover(),
			openMapView: (n) => void self.openMapView(n),
			setRightTab: (t) => {
				self.s.rightTab = t;
				self.renderRight();
			},
			openMindmap: () => openMindmap(self.s, self.h),
			studioMake: (kind) => void self.studioMake(kind),
			studioOpen: (item) => void self.studioOpen(item),
			studioDelete: (item) => void self.studioDelete(item),
			openMapFile: () => self.s.nb && self.host.openFile(`${self.s.nb.info.path}/00 지식 체계도.md`),
			toggleLeft: () => {
				self.s.leftCollapsed = !self.s.leftCollapsed;
				self.renderPanes();
			},
			toggleRight: () => {
				self.s.rightCollapsed = !self.s.rightCollapsed;
				self.renderPanes();
			},
			toggleSrcOpen: () => {
				self.s.srcOpen = !self.s.srcOpen;
				self.renderLeft();
			},
			toggleFolder: (p) => {
				if (self.s.open.has(p)) self.s.open.delete(p);
				else self.s.open.add(p);
				self.renderLeft();
			},
			openSource: (p, tab, anchor) => void self.openSource(p, tab ?? "sum", anchor),
			checkSource: (p) => {
				if (self.s.checked.has(p)) self.s.checked.delete(p);
				else self.s.checked.add(p);
				self.renderLeft();
				self.renderRight();
			},
			checkFolder: (f) => {
				const l = sourcesIn(f);
				const all = l.every((x) => self.s.checked.has(x.path));
				for (const x of l) if (all) self.s.checked.delete(x.path);
				else self.s.checked.add(x.path);
				self.renderLeft();
				self.renderRight();
			},
			checkAll: () => {
				const l = self.s.nb ? sourcesIn(self.s.nb.tree) : [];
				const all = l.every((x) => self.s.checked.has(x.path));
				self.s.checked = new Set(all ? [] : l.map((x) => x.path));
				self.renderLeft();
				self.renderRight();
			},
			addSources: (f) => self.addSources(f),
			newFolder: (parent) => void self.newFolder(parent),
			sourceMenu: (e, s) => self.sourceMenu(at(e), s),
			folderMenu: (e, f) => self.folderMenu(at(e), f),
			moveSource: (p, f) => void self.doMove(p, f),
			tocToggle: (k) => {
				if (self.s.tocClosed.has(k)) self.s.tocClosed.delete(k);
				else self.s.tocClosed.add(k);
				self.renderTocOnly();
			},
			tocOpen: (n) => self.tocOpen(n),
			setTocMode: (mode) => {
				self.s.tocMode = mode;
				self.renderLeft();
			},
			setTab: (t) => {
				const d = self.s.doc;
				if (!d) return;
				self.closePop();
				d.tab = t;
				if (t !== "raw") d.rawFocus = null;
				self.renderCenter();
			},
			showRaw: (id) => {
				const d = self.s.doc;
				if (d) void self.openSource(d.path, "raw", undefined, { raw: id });
			},
			closeTip: () => {
				self.s.tip = false;
				self.host.prefs.set("tipClosed", "1");
				self.renderCenter();
			},
			toggleReview: () => {
				self.s.review = !self.s.review;
				self.renderCenter();
			},
			reveal: (id) => {
				self.s.revealed.add(id);
				self.renderCenter();
			},
			gotoHighlight: (id) => void self.gotoHighlight(id),
			askAbout: (id) => {
				self.s.ctx = { kind: "hl", hid: id };
				self.s.rightCollapsed = false;
				self.s.pane = "right";
				self.renderPanes();
			},
			dropHighlight: async (id) => {
				const d = self.s.doc;
				if (!d) return;
				await dropHighlight(self.host.fs, d.path, id);
				self.s.chat = self.s.chat.filter((m) => m.hid !== id);
				await self.reloadDoc();
				self.renderRight();
				toast("주석을 지웠어요. 본문 글은 그대로예요.");
			},
			summarize: (p) => void self.summarize(p),
			scrolled: () => self.onScroll(),
			insertImage: (after, e) => self.insertMenu(e, after),
			openImage: (url, alt) => self.openImage(url, alt),
			imageAlt: async (id) => {
				const d = self.s.doc;
				const cur = d ? allItems(d.note).find((i) => i.id === id)?.image?.alt ?? "" : "";
				const alt = await promptText({ title: "그림 캡션", value: cur, ok: "저장", note: "그림 아래에 보이는 한 줄 설명이에요." });
				if (alt === null || !d) return;
				await renameImage(self.host.fs, d.path, id, alt);
				await self.reloadDoc();
			},
			stopRun: (id) => self.stopRun(id),
			imageDrop: async (id) => {
				const d = self.s.doc;
				if (!d) return;
				if (!(await confirmBox({ title: "그림을 지울까요?", text: "정리본에서 그림 줄이 빠져요. S3에 올라간 파일은 그대로 남아요.", ok: "지우기" }))) return;
				await dropImage(self.host.fs, d.path, id);
				await self.reloadDoc();
			},
			send: (text) => void self.send(text),
			clearCtx: () => {
				self.s.ctx = null;
				self.renderRight();
			},
			toggleScope: () => {
				self.s.scope = self.s.scope === "this" ? "checked" : "this";
				self.renderRight();
				toast(self.s.scope === "this" ? "질문 범위: 지금 보는 소스 하나" : `질문 범위: 체크한 소스 ${self.s.checked.size}개`);
			},
			clearChat: () => {
				self.s.chat = [];
				self.host.engine?.reset();
				self.renderRight();
			},
			citeClick: (note, id) => {
				const t = self.findByName(note);
				if (!t) return toast(`소스를 찾지 못했어요: ${note}`);
				void self.openSource(t.path, "raw", undefined, { raw: id });
			},
			chatCtxClick: (id) => void self.gotoHighlight(id),
			retry: (id) => {
				const hl = self.s.doc?.hls.find((x) => x.id === id);
				const last = hl?.thread[hl.thread.length - 1];
				if (!hl || !last) return;
				self.s.rightCollapsed = false;
				self.s.pane = "right";
				self.renderPanes();
				self.s.chat.push({ id: mid(), role: "quote", text: hl.text, hid: id }, { id: mid(), role: "user", text: last.q });
				void self.answerFor(id, last.q, null);
			},
		};
	}

	private async send(text: string): Promise<void> {
		const t = text.trim();
		const ctx = this.s.ctx;
		if (ctx?.kind === "sel") {
			this.s.ctx = null;
			await this.explain(ctx.sel, t || null);
		} else if (ctx?.kind === "hl") {
			this.s.ctx = null;
			await this.followUp(ctx.hid, t || DEFAULT_FOLLOW);
		} else if (t) await this.askFree(t);
		else this.renderRight();
	}

	private onScroll(): void {
		const rd = this.reader();
		const d = this.s.doc;
		if (!rd || !d || d.tab !== "sum") return;
		const line = rd.getBoundingClientRect().top + rd.clientHeight * 0.34;
		let item: string | null = null;
		let sec: string | null = null;
		rd.querySelectorAll<HTMLElement>(".mst-item").forEach((el) => {
			if (el.getBoundingClientRect().top <= line) {
				item = el.dataset.anchor ?? null;
				sec = el.closest<HTMLElement>(".mst-sec")?.dataset.sec ?? null;
			}
		});
		if (!item) {
			const first = rd.querySelector<HTMLElement>(".mst-item");
			item = first?.dataset.anchor ?? null;
			sec = first?.closest<HTMLElement>(".mst-sec")?.dataset.sec ?? null;
		}
		if (item !== this.s.spy.item || sec !== this.s.spy.sec) {
			this.s.spy = { item, sec };
			this.renderTocOnly();
		}
	}

	private async gotoHighlight(hid: string): Promise<void> {
		this.closePop();
		const d = this.s.doc;
		const hl = d?.hls.find((x) => x.id === hid);
		if (!d || !hl) return;
		const inSum = d.note.sections.some((s) => s.items.some((i) => i.id === hl.anchor)) || d.note.loose.some((i) => i.id === hl.anchor);
		const tab: DocTab = inSum ? "sum" : "raw";
		if (d.tab !== tab) {
			d.tab = tab;
			d.rawFocus = null;
			this.renderCenter();
		}
		setTimeout(() => {
			const m = this.panes?.center.querySelector<HTMLElement>(`mark[data-h="${hid}"]`);
			if (m) {
				this.scrollTo(m, true);
				this.pulse(hid);
			}
		}, 30);
	}

	private tocOpen(n: MapNode): void {
		if (!n.src) return toast("이 항목에는 아직 연결된 소스가 없어요.");
		const t = this.findByName(n.src);
		if (!t) return toast(`소스를 찾지 못했어요: ${n.src}`);
		void this.openSource(t.path, "sum", n.anchor);
	}

	// -- notebooks / folders / sources: menus and actions ------------------------------------

	private async newNotebook(): Promise<void> {
		let title!: HTMLInputElement;
		let emoji!: HTMLInputElement;
		openModal({
			title: "새 노트북",
			small: true,
			body: (el) => {
				title = node(el, "input");
				title.type = "text";
				title.placeholder = "노트북 이름 (예: re:Invent 2026)";
				node(el, "div", "mst-note", "13 Study/ 아래에 폴더가 만들어지고, 소스·지식 체계도·원본이 그 안에 쌓여요.");
				emoji = node(el, "input");
				emoji.type = "text";
				emoji.value = "📓";
				emoji.style.marginTop = "10px";
				emoji.style.width = "80px";
				title.addEventListener("keydown", (e) => {
					if (e.key === "Enter" && !e.isComposing) (el.parentElement?.querySelector(".mst-pill.is-pri") as HTMLElement | null)?.click();
				});
				setTimeout(() => title.focus(), 30);
			},
			actions: [
				{ label: "취소" },
				{
					label: "만들기",
					primary: true,
					run: async () => {
						const t = title.value.trim();
						if (!t) return false;
						const info = await createNotebook(this.host.fs, this.host.root, t, emoji.value.trim() || "📓", this.host.today());
						await this.refreshNotebooks();
						await this.openNotebook(info.path);
						this.addSources();
						return true;
					},
				},
			],
		});
	}

	private notebookMenu(e: MouseEvent, nb: NotebookInfo): void {
		openMenu({ x: e.clientX, y: e.clientY }, [
			{ label: "Obsidian에서 열기", icon: "external-link", run: () => this.host.openFile(nb.hub) },
			{
				label: "이름 바꾸기",
				icon: "pencil",
				run: async () => {
					const t = await promptText({ title: "노트북 이름", value: nb.title, ok: "저장" });
					if (!t) return;
					await this.host.setHubTitle(nb.hub, t);
					await this.refreshNotebooks();
					this.render();
				},
			},
			"-",
			{
				label: "삭제",
				icon: "trash-2",
				danger: true,
				run: async () => {
					if (!(await confirmBox({ title: "노트북을 삭제할까요?", text: `「${nb.title}」 폴더와 안의 소스, 주석, 원본이 모두 휴지통으로 가요.`, ok: "삭제" }))) return;
					await this.host.trash(nb.path);
					await this.refreshNotebooks();
					this.render();
				},
			},
		], this.host.icon);
	}

	private async newFolder(parent: string): Promise<void> {
		const name = await promptText({ title: "새 폴더", label: "소스를 나눠 담을 폴더예요. 실제 폴더가 만들어져요.", ok: "만들기" });
		if (!name) return;
		try {
			const p = await createFolder(this.host.fs, parent || sourcesDir(this.s.nb!.info.path), name);
			await this.reloadTree(p);
		} catch (e) {
			toast(e instanceof Error ? e.message : String(e));
		}
	}

	private async doMove(path: string, folder: string): Promise<void> {
		try {
			const to = await moveSource(this.host.fs, path, folder);
			if (this.s.doc?.path === path) this.s.doc.path = to;
			this.s.checked.delete(path);
			this.s.checked.add(to);
			await this.reloadTree(folder);
			toast("옮겼어요. 파일도 같이 이동하고 링크는 유지돼요.");
		} catch (e) {
			toast(e instanceof Error ? e.message : String(e));
		}
	}

	private sourceMenu(at: { x: number; y: number }, s: TreeSource): void {
		openMenu(at, [
			{
				label: "이름 바꾸기",
				icon: "pencil",
				run: async () => {
					const t = await promptText({ title: "소스 이름", value: s.name, ok: "저장", note: "노트 파일 이름도 같이 바뀌고, 다른 노트의 링크는 Obsidian이 따라가요." });
					if (!t) return;
					try {
						const to = await renameSource(this.host.fs, s.path, t);
						if (this.s.doc?.path === s.path) await this.loadDoc(to, this.s.doc.tab, { keep: true });
						this.s.checked.delete(s.path);
						this.s.checked.add(to);
						await this.reloadTree();
						this.renderCenter();
					} catch (e) {
						toast(e instanceof Error ? e.message : String(e));
					}
				},
			},
			{
				label: "폴더로 이동…",
				icon: "folder",
				run: async () => {
					const f = await this.pickFolder();
					if (f) await this.doMove(s.path, f);
				},
			},
			{ label: "Obsidian에서 열기", icon: "external-link", run: () => this.host.openFile(s.path) },
			{
				label: "원본 파일 열기",
				icon: "file-text",
				run: async () => {
					const { note } = await readSource(this.host.fs, s.path);
					const o = note.fm.origin ?? "";
					if (o && !/^https?:\/\//.test(o)) this.host.openFile(`${this.s.nb!.info.path}/${o}`);
					else if (o) window.open(o);
					else toast("원본 파일 기록이 없어요.");
				},
			},
			...(this.s.canChat ? [{ label: "정리본 다시 만들기", icon: "sparkles", run: () => void this.summarize(s.path) } as const] : []),
			"-",
			{
				label: "소스 지우기",
				icon: "trash-2",
				danger: true,
				run: async () => {
					if (!(await confirmBox({ title: "소스를 지울까요?", text: `「${s.name}」 노트와 거기 달린 주석이 휴지통으로 가요. 지식 체계도의 연결은 끊긴 채로 남아요.`, ok: "지우기" }))) return;
					await this.host.trash(s.path);
					this.s.checked.delete(s.path);
					if (this.s.doc?.path === s.path) this.s.doc = null;
					await this.reloadTree();
					this.renderCenter();
				},
			},
		], this.host.icon);
	}

	private folderMenu(at: { x: number; y: number }, f: TreeFolder): void {
		openMenu(at, [
			{
				label: "폴더 이름 바꾸기",
				icon: "pencil",
				run: async () => {
					const t = await promptText({ title: "폴더 이름", value: f.name, ok: "저장" });
					if (!t) return;
					try {
						const to = await renameFolder(this.host.fs, f.path, t);
						if (this.s.doc?.path.startsWith(`${f.path}/`)) this.s.doc.path = to + this.s.doc.path.slice(f.path.length);
						this.s.open.delete(f.path);
						this.s.open.add(to);
						await this.reloadTree();
					} catch (e) {
						toast(e instanceof Error ? e.message : String(e));
					}
				},
			},
			{ label: "하위 폴더 만들기", icon: "folder-plus", run: () => void this.newFolder(f.path) },
			{ label: "여기에 소스 추가", icon: "plus", run: () => this.addSources(f.path) },
			"-",
			{
				label: "폴더 지우기",
				icon: "trash-2",
				danger: true,
				run: async () => {
					const n = sourcesIn(f).length;
					if (!(await confirmBox({ title: "폴더를 지울까요?", text: `「${f.name}」 폴더와 안의 소스 ${n}개가 휴지통으로 가요.`, ok: "지우기" }))) return;
					await this.host.trash(f.path);
					if (this.s.doc?.path.startsWith(`${f.path}/`)) this.s.doc = null;
					await this.reloadTree();
					this.renderCenter();
				},
			},
		], this.host.icon);
	}
}

