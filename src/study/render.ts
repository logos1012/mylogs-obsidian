/**
 * Study screens as plain DOM (no Obsidian import, so the design preview can load this file). The view
 * (`./view.ts`) owns the state and the vault; this file only draws it and reports what the user did.
 *
 *   home      노트북 카드
 *   notebook  왼쪽 소스 + 목차 · 가운데 정리본 / 원문 / 내 주석 · 오른쪽 채팅
 */

import {
	KIND_BADGE,
	STATUS_CHECK,
	STATUS_DONE,
	activeNode,
	allItems,
	anchorOrder,
	anchorLabel,
	flatNodes,
	placeLabel,
	parseInline,
	sameSrc,
	sourcesIn,
	type Highlight,
	type MapNode,
	type SourceKind,
	type SourceNote,
	type SumItem,
	type TreeFolder,
	type TreeSource,
} from "./model.ts";
import type { DashData } from "./dash.ts";
import type { StudioItem, StudioKind } from "./studio.ts";
import { renderStudio } from "./studio-ui.ts";
import type { NotebookData, NotebookInfo } from "./store.ts";

export type DocTab = "sum" | "raw" | "notes";
export type NumberedHighlight = Highlight & { n: number; lost: boolean };

export interface DocState {
	path: string;
	name: string;
	note: SourceNote;
	tab: DocTab;
	hls: NumberedHighlight[];
	/** Raw block to show (and mark) after a citation click. */
	rawFocus: string | null;
}

export interface Selection {
	anchor: string;
	start: number;
	end: number;
	text: string;
}

export interface ChatMsg {
	id: string;
	role: "user" | "ai" | "quote" | "think" | "error";
	text: string;
	hid?: string;
	/** Where an answer's `[[#^id|label]]` chips point (a source note name; empty = the open note). */
	step?: string;
	/** The question this answer belongs to, when other turns came in between. */
	re?: string;
}

export type ChatContext = { kind: "sel"; sel: Selection } | { kind: "hl"; hid: string } | null;

export interface UiState {
	screen: "home" | "notebook";
	/** Inside a notebook: the 대시보드 (전체를 보는 곳) or 공부 (읽고 묻는 곳). */
	view: "dash" | "study";
	dash: DashData | null;
	/** The right column: the chat, or the 스튜디오 (마인드맵 · 브리핑 · 플래시카드 · 퀴즈). */
	rightTab: "chat" | "studio";
	studio: StudioItem[];
	/** Kinds being made right now. */
	studioBusy: Set<StudioKind>;
	/** `cover:` of the hub as an address the page can load. */
	coverUrl: string | null;
	/** Sizes the user dragged: share of the 소스 panel in the left column (0.15~0.85), column widths in px. */
	ui: { split: number; left: number; right: number };
	notebooks: NotebookInfo[];
	nb: NotebookData | null;
	open: Set<string>;
	checked: Set<string>;
	tocClosed: Set<string>;
	/** Left panel 목차: the open source's own sections, or the notebook's whole 지식 체계. */
	tocMode: "doc" | "map";
	doc: DocState | null;
	/** What the reader is looking at now (updated by scrolling). */
	spy: { item: string | null; sec: string | null };
	scope: "this" | "checked";
	review: boolean;
	revealed: Set<string>;
	leftCollapsed: boolean;
	rightCollapsed: boolean;
	/** Phone layout: one panel at a time, picked by the tabs under the bar. */
	phone: boolean;
	pane: "left" | "center" | "right";
	tip: boolean;
	srcOpen: boolean;
	chat: ChatMsg[];
	/** Runs going on at once (questions, 정리, 도식, 조사). */
	running: number;
	ctx: ChatContext;
	canChat: boolean;
	/** Source note name → status, for the 「정리 전」 marks in the 목차. */
	statusOf: (src: string) => string | null;
	summarizing: Set<string>;
}

export interface Handlers {
	icon(el: HTMLElement, name: string): void;
	// home
	openNotebook(path: string): void;
	newNotebook(): void;
	notebookMenu(e: MouseEvent, nb: NotebookInfo): void;
	home(): void;
	// notebook chrome
	showView(v: "dash" | "study"): void;
	saveUi(): void;
	openHub(): void;
	openMapFile(): void;
	toggleLeft(): void;
	toggleRight(): void;
	// sources
	toggleSrcOpen(): void;
	toggleFolder(path: string): void;
	openSource(path: string, tab?: DocTab, anchor?: string): void;
	checkSource(path: string): void;
	checkFolder(folder: TreeFolder): void;
	checkAll(): void;
	addSources(folder?: string): void;
	/** The 소스 모아 보기 popup: search, filter, select, open. */
	browseSources(filter?: { track?: string; status?: string }): void;
	newFolder(parent: string): void;
	sourceMenu(e: MouseEvent, s: TreeSource): void;
	folderMenu(e: MouseEvent, f: TreeFolder): void;
	moveSource(path: string, folder: string): void;
	// toc
	tocToggle(key: string): void;
	setTocMode(mode: "doc" | "map"): void;
	tocOpen(n: MapNode): void;
	// doc
	setTab(t: DocTab): void;
	showRaw(anchor: string): void;
	closeTip(): void;
	toggleReview(): void;
	reveal(hid: string): void;
	gotoHighlight(hid: string): void;
	askAbout(hid: string): void;
	dropHighlight(hid: string): void;
	summarize(path: string): void;
	scrolled(): void;
	// pictures
	insertImage(after: string, e: MouseEvent): void;
	openImage(url: string, alt: string): void;
	imageAlt(id: string): void;
	imageDrop(id: string): void;
	stopRun(id: string): void;
	// dashboard
	continueStudy(): void;
	newThought(): void;
	openFile(path: string): void;
	linkNote(): void;
	unlinkNote(target: string): void;
	pickCover(): void;
	openMapView(n?: MapNode): void;
	// studio
	setRightTab(t: "chat" | "studio"): void;
	openMindmap(): void;
	studioMake(kind: StudioKind): void;
	studioOpen(item: StudioItem): void;
	studioDelete(item: StudioItem): void;
	// chat
	send(text: string): void;
	clearCtx(): void;
	toggleScope(): void;
	clearChat(): void;
	citeClick(note: string, id: string): void;
	chatCtxClick(hid: string): void;
	retry(hid: string): void;
}

// ---------------------------------------------------------------------------------------------
// tiny DOM helpers
// ---------------------------------------------------------------------------------------------

export function node<K extends keyof HTMLElementTagNameMap>(parent: Element | null, tag: K, cls = "", text = ""): HTMLElementTagNameMap[K] {
	const e = document.createElement(tag);
	if (cls) e.className = cls;
	if (text) e.textContent = text;
	parent?.appendChild(e);
	return e;
}

export const div = (p: Element | null, cls = "", text = "") => node(p, "div", cls, text);
export const span = (p: Element | null, cls = "", text = "") => node(p, "span", cls, text);

export function btn(p: Element, h: Handlers, icon: string, cls: string, label: string, title: string, on: (e: MouseEvent) => void): HTMLButtonElement {
	const b = node(p, "button", cls);
	b.type = "button";
	if (icon) h.icon(node(b, "span", "mst-ic"), icon);
	if (label) node(b, "span", "", label);
	if (title) b.title = title;
	b.addEventListener("click", on);
	return b;
}

export const iconBtn = (p: Element, h: Handlers, icon: string, title: string, on: (e: MouseEvent) => void, cls = "") => btn(p, h, icon, `mst-ib ${cls}`.trim(), "", title, on);

export function badge(p: Element, kind: SourceKind): HTMLElement {
	const k = KIND_BADGE[kind] ?? KIND_BADGE.text;
	const b = span(p, "mst-kb", k.label);
	b.style.setProperty("--k", k.color);
	return b;
}

export function checkbox(p: Element, state: "all" | "some" | "none", on: () => void): HTMLElement {
	const c = span(p, `mst-cb${state === "all" ? " is-on" : state === "some" ? " is-mid" : ""}`);
	c.textContent = state === "all" ? "✓" : state === "some" ? "–" : "";
	c.addEventListener("click", (e) => {
		e.stopPropagation();
		on();
	});
	return c;
}

/** Inline markdown (bold, highlight) into elements; the text nodes concatenate to the shown text. */
export function renderInline(parent: HTMLElement, md: string, numberOf: (hid: string) => number | null = () => null): void {
	const segs = parseInline(md);
	segs.forEach((s, i) => {
		let host: HTMLElement = parent;
		if (s.hl !== null) {
			const m = node(parent, "mark");
			m.dataset.h = s.hl;
			const n = numberOf(s.hl);
			if (n) m.dataset.n = String(n);
			if (segs[i + 1]?.hl !== s.hl) m.dataset.last = "1";
			host = m;
		}
		if (s.bold) host = node(host, "strong");
		host.appendChild(document.createTextNode(s.text));
	});
}

/** A chat answer: paragraphs, bullets, **bold**, and `[[#^id|label]]` chips. */
export function renderAnswer(parent: HTMLElement, text: string, h: Handlers, note: string): void {
	const CHIP = /\[\[([^\]|#]*)#\^([A-Za-z0-9-]+)\|?([^\]]*)\]\]/g;
	for (const raw of text.split(/\n+/)) {
		if (!raw.trim()) continue;
		const bullet = /^\s*[-*]\s+/.test(raw);
		const line = div(parent, bullet ? "mst-li" : "mst-p");
		const body = raw.replace(/^\s*[-*]\s+/, "");
		let last = 0;
		const emit = (s: string) => {
			if (!s) return;
			const tmp = div(null);
			renderInline(tmp, s);
			while (tmp.firstChild) line.appendChild(tmp.firstChild);
		};
		for (const m of body.matchAll(CHIP)) {
			emit(body.slice(last, m.index));
			const src = m[1].trim() || note;
			const c = span(line, "mst-cite", m[3] || anchorLabel(m[2]));
			c.dataset.ref = m[2];
			c.dataset.src = src;
			c.addEventListener("click", () => h.citeClick(src, m[2]));
			last = (m.index ?? 0) + m[0].length;
		}
		emit(body.slice(last));
	}
}

// ---------------------------------------------------------------------------------------------
// home
// ---------------------------------------------------------------------------------------------

const CARD_BG = ["#2b3a55", "#3c2f4f", "#27403a", "#4a3a2a"];

export function renderHome(root: HTMLElement, s: UiState, h: Handlers): void {
	root.replaceChildren();
	const page = div(root, "mst-home");
	div(page, "mst-home-title", "스터디 노트북");
	div(page, "mst-home-sub", "자료를 넣고, 그 자료만 근거로 읽고 묻고 형광펜으로 남겨요.");
	const grid = div(page, "mst-grid");
	const add = div(grid, "mst-card is-new");
	h.icon(div(add, "mst-card-plus"), "plus");
	div(add, "mst-card-new", "새 노트북 만들기");
	add.addEventListener("click", () => h.newNotebook());
	s.notebooks.forEach((nb, i) => {
		const c = div(grid, "mst-card");
		c.style.setProperty("--card", CARD_BG[i % CARD_BG.length]);
		div(c, "mst-card-emoji", nb.emoji);
		iconBtn(c, h, "more-vertical", "메뉴", (e) => {
			e.stopPropagation();
			h.notebookMenu(e, nb);
		}, "mst-card-more");
		div(c, "mst-card-title", nb.title);
		div(c, "mst-card-meta", `${nb.created.replace(/-/g, ". ")} · 소스 ${nb.sources}개${nb.done ? ` · 정리 ${nb.done}` : ""}`);
		c.addEventListener("click", () => h.openNotebook(nb.path));
	});
	if (!s.notebooks.length) div(page, "mst-empty", "아직 노트북이 없어요. 「새 노트북 만들기」로 시작하세요.");
}

// ---------------------------------------------------------------------------------------------
// notebook frame
// ---------------------------------------------------------------------------------------------

export interface Panes {
	left: HTMLElement;
	center: HTMLElement;
	right: HTMLElement;
	grid: HTMLElement;
	/** Only in the 대시보드 view: the page itself. */
	dash?: HTMLElement;
}

export function renderFrame(root: HTMLElement, s: UiState, h: Handlers): Panes {
	root.replaceChildren();
	const bar = div(root, "mst-bar");
	iconBtn(bar, h, "arrow-left", "노트북 목록", () => h.home());
	span(bar, "mst-bar-emoji", s.nb?.info.emoji ?? "");
	span(bar, "mst-bar-title", s.nb?.info.title ?? "");
	const tabs = div(bar, "mst-vtabs");
	for (const [v, label, icon] of [["dash", "대시보드", "layout-dashboard"], ["study", "공부", "book-open"]] as const) {
		const b = btn(tabs, h, icon, "mst-vtab" + (s.view === v ? " is-on" : ""), label, "", () => h.showView(v));
		b.type = "button";
	}
	div(bar, "mst-grow");
	btn(bar, h, "map", "mst-pill is-sm", "지식 체계도 파일", "", () => h.openMapFile());
	btn(bar, h, "external-link", "mst-pill is-sm", "Obsidian에서 열기", "", () => h.openHub());
	if (s.view === "dash") {
		const dash = div(root, "mst-dash");
		return { left: dash, center: dash, right: dash, grid: dash, dash };
	}
	if (s.phone) phoneTabs(root, s, h);
	const grid = div(root, "mst-nb");
	setCols(grid, s);
	const left = div(grid, "mst-panel mst-left");
	const center = div(grid, "mst-panel mst-center");
	const right = div(grid, "mst-panel mst-right");
	if (!s.phone) {
		colHandle(grid, s, h, "left");
		colHandle(grid, s, h, "right");
	}
	return { left, center, right, grid };
}

/** Phone: the three panels don't fit side by side, so tabs pick the one that fills the screen. */
const PHONE_TABS = [["left", "목차", "list-tree"], ["center", "본문", "book-open-text"], ["right", "채팅", "message-square"]] as const;

function phoneTabs(root: HTMLElement, s: UiState, h: Handlers): void {
	const bar = div(root, "mst-ptabs");
	bar.setAttribute("role", "tablist");
	for (const [p, label, icon] of PHONE_TABS) {
		const b = btn(bar, h, icon, "mst-ptab", label, "", () => {
			s.pane = p;
			const grid = root.querySelector<HTMLElement>(".mst-nb");
			if (grid) setCols(grid, s);
		});
		b.type = "button";
		b.dataset.pane = p;
		b.setAttribute("role", "tab");
		if (p === "right" && s.running) span(b, "mst-vtab-n", String(s.running));
	}
}

export function setCols(grid: HTMLElement, s: UiState): void {
	if (s.phone) {
		grid.classList.add("is-phone");
		grid.dataset.pane = s.pane;
		const tabs = grid.parentElement?.querySelector(".mst-ptabs");
		tabs?.querySelectorAll<HTMLElement>(".mst-ptab").forEach((b) => {
			const on = b.dataset.pane === s.pane;
			b.classList.toggle("is-on", on);
			b.setAttribute("aria-selected", String(on));
		});
		return;
	}
	grid.style.setProperty("--cs", s.leftCollapsed ? "52px" : s.ui.left + "px");
	grid.style.setProperty("--cr", s.rightCollapsed ? "52px" : s.ui.right + "px");
	grid.classList.toggle("no-lh", s.leftCollapsed);
	grid.classList.toggle("no-rh", s.rightCollapsed);
}

/** The strip between two columns: drag to widen or narrow the column next to it. */
function colHandle(grid: HTMLElement, s: UiState, h: Handlers, side: "left" | "right"): void {
	const hd = div(grid, "mst-colh is-" + side);
	hd.title = "끌어서 너비 조정 (더블클릭: 처음 너비)";
	hd.addEventListener("dblclick", () => {
		s.ui[side] = side === "left" ? 300 : 390;
		setCols(grid, s);
		h.saveUi();
	});
	hd.addEventListener("pointerdown", (e) => {
		e.preventDefault();
		hd.setPointerCapture(e.pointerId);
		const x0 = e.clientX;
		const w0 = s.ui[side];
		const move = (ev: PointerEvent) => {
			const dx = ev.clientX - x0;
			s.ui[side] = Math.round(Math.max(220, Math.min(side === "left" ? 640 : 720, w0 + (side === "left" ? dx : -dx))));
			setCols(grid, s);
		};
		const up = () => {
			hd.removeEventListener("pointermove", move);
			hd.removeEventListener("pointerup", up);
			h.saveUi();
		};
		hd.addEventListener("pointermove", move);
		hd.addEventListener("pointerup", up);
	});
}

// ---------------------------------------------------------------------------------------------
// left: sources + 목차
// ---------------------------------------------------------------------------------------------

function folderState(f: TreeFolder, checked: Set<string>): "all" | "some" | "none" {
	const l = sourcesIn(f);
	if (!l.length) return "none";
	const n = l.filter((x) => checked.has(x.path)).length;
	return n === 0 ? "none" : n === l.length ? "all" : "some";
}

function treeRows(parent: HTMLElement, f: TreeFolder, depth: number, s: UiState, h: Handlers): void {
	for (const c of f.children) {
		if (c.type === "folder") {
			const open = s.open.has(c.path);
			const row = div(parent, "mst-frow");
			row.style.paddingLeft = `${6 + depth * 14}px`;
			row.dataset.folder = c.path;
			iconBtn(row, h, open ? "chevron-down" : "chevron-right", "", () => h.toggleFolder(c.path), "is-sm");
			h.icon(span(row, "mst-ic mst-folder-ic"), "folder");
			span(row, "mst-nm", c.name).addEventListener("click", () => h.toggleFolder(c.path));
			span(row, "mst-cnt", String(sourcesIn(c).length));
			iconBtn(row, h, "more-horizontal", "폴더 메뉴", (e) => h.folderMenu(e, c), "is-sm mst-more");
			checkbox(row, folderState(c, s.checked), () => h.checkFolder(c));
			row.addEventListener("dragover", (e) => {
				e.preventDefault();
				row.classList.add("is-drop");
			});
			row.addEventListener("dragleave", () => row.classList.remove("is-drop"));
			row.addEventListener("drop", (e) => {
				e.preventDefault();
				row.classList.remove("is-drop");
				const p = e.dataTransfer?.getData("text/plain");
				if (p) h.moveSource(p, c.path);
			});
			if (open) treeRows(parent, c, depth + 1, s, h);
		} else {
			const on = s.doc?.path === c.path;
			const row = div(parent, `mst-srow${on ? " is-active" : ""}`);
			row.style.paddingLeft = `${12 + depth * 14 + (depth ? 8 : 0)}px`;
			row.draggable = true;
			row.addEventListener("dragstart", (e) => e.dataTransfer?.setData("text/plain", c.path));
			badge(row, c.kind);
			const nm = span(row, "mst-nm", c.name);
			nm.title = c.name;
			const done = c.status === STATUS_DONE;
			const dot = span(row, `mst-dot${done ? " is-done" : c.status === STATUS_CHECK ? " is-check" : ""}`);
			dot.title = c.status;
			iconBtn(row, h, "more-horizontal", "소스 메뉴", (e) => h.sourceMenu(e, c), "is-sm mst-more");
			checkbox(row, s.checked.has(c.path) ? "all" : "none", () => h.checkSource(c.path));
			row.addEventListener("click", () => h.openSource(c.path));
		}
	}
}

export function renderLeft(el: HTMLElement, s: UiState, h: Handlers): void {
	el.replaceChildren();
	el.classList.toggle("is-col", s.leftCollapsed);
	const head = div(el, "mst-ph");
	div(head, "mst-ph-t", "소스 · 목차");
	if (!s.leftCollapsed) iconBtn(head, h, "folder-plus", "새 폴더", () => h.newFolder(s.nb ? `${s.nb.info.path}/01 자료` : ""));
	if (!s.phone) iconBtn(head, h, "panel-left", "패널 접기", () => h.toggleLeft());
	if (s.leftCollapsed || !s.nb) return;
	const split = div(el, "mst-lsplit");
	split.style.setProperty("--split", String(s.ui.split));
	// sources
	const srcs = sourcesIn(s.nb.tree);
	const sw = div(split, `mst-srcwrap${s.srcOpen ? "" : " is-min"}`);
	const sh = div(sw, "mst-shead");
	const toggle = span(sh, "mst-shead-t");
	h.icon(span(toggle, "mst-ic"), s.srcOpen ? "chevron-down" : "chevron-right");
	span(toggle, "", `소스 ${srcs.length}`);
	toggle.addEventListener("click", () => h.toggleSrcOpen());
	div(sh, "mst-grow");
	iconBtn(sh, h, "maximize-2", "소스 모아 보기 (크게 · 검색 · 선택)", () => h.browseSources(), "is-sm");
	btn(sh, h, "plus", "mst-pill is-xs", "추가", "", () => h.addSources());
	if (s.srcOpen) {
		const nChecked = srcs.filter((x) => s.checked.has(x.path)).length;
		const all = div(sw, "mst-allrow");
		span(all, "mst-nm", "질문 범위: 모두 선택");
		checkbox(all, !srcs.length ? "none" : nChecked === srcs.length ? "all" : nChecked ? "some" : "none", () => h.checkAll());
		const body = div(sw, "mst-pbody");
		if (srcs.length || s.nb.tree.children.length) treeRows(body, s.nb.tree, 0, s, h);
		else {
			const e = div(body, "mst-empty");
			div(e, "", "소스를 추가해 보세요.");
			btn(e, h, "plus", "mst-pill", "소스 추가", "", () => h.addSources());
		}
	}
	if (s.srcOpen) rowHandle(split, s, h);
	// 목차
	const tw = div(split, "mst-tocwrap");
	const th = div(tw, "mst-shead");
	const tabs = div(th, "mst-vtabs is-sm mst-toctabs");
	for (const [mode, label] of [["doc", "이 소스 목차"], ["map", "전체 지식 체계"]] as const) {
		btn(tabs, h, "", `mst-vtab${s.tocMode === mode ? " is-on" : ""}`, label, "", () => h.setTocMode(mode));
	}
	div(th, "mst-grow");
	iconBtn(th, h, "file-text", "지식 체계도 파일 열기", () => h.openMapFile(), "is-sm");
	const tb = div(tw, "mst-pbody mst-toc");
	renderToc(tb, s, h);
}

/** The strip between 소스 and 목차: drag up or down. */
function rowHandle(split: HTMLElement, s: UiState, h: Handlers): void {
	const hd = div(split, "mst-rowh");
	hd.title = "끌어서 위아래 크기 조정 (더블클릭: 처음 비율)";
	hd.addEventListener("dblclick", () => {
		s.ui.split = 0.4;
		split.style.setProperty("--split", "0.4");
		h.saveUi();
	});
	hd.addEventListener("pointerdown", (e) => {
		e.preventDefault();
		hd.setPointerCapture(e.pointerId);
		const box = split.getBoundingClientRect();
		const move = (ev: PointerEvent) => {
			const v = Math.max(0.12, Math.min(0.85, (ev.clientY - box.top) / box.height));
			s.ui.split = Math.round(v * 1000) / 1000;
			split.style.setProperty("--split", String(s.ui.split));
		};
		const up = () => {
			hd.removeEventListener("pointermove", move);
			hd.removeEventListener("pointerup", up);
			h.saveUi();
		};
		hd.addEventListener("pointermove", move);
		hd.addEventListener("pointerup", up);
	});
}

function tocKey(path: MapNode[], n: MapNode): string {
	return [...path, n].map((x) => x.title).join(">");
}

function hlCountFor(s: UiState, n: MapNode): number {
	const d = s.doc;
	if (!d || !n.src || !sameSrc(n.src, d.name)) return 0;
	const items = allItems(d.note);
	return d.hls.filter((h) => {
		if (!n.anchor) return true;
		if (h.anchor === n.anchor) return true;
		const sec = d.note.sections.find((x) => x.id === n.anchor);
		return !!sec && sec.items.some((i) => i.id === h.anchor) && items.length > 0;
	}).length;
}

export function renderToc(host: HTMLElement, s: UiState, h: Handlers): void {
	const top = host.scrollTop;
	host.replaceChildren();
	if (s.tocMode === "map") renderMapToc(host, s, h);
	else renderDocToc(host, s, h);
	host.scrollTop = top;
	// Keep the row for what is being read in sight (the list is rebuilt on every change).
	const on = host.querySelector<HTMLElement>(".mst-trow.is-on");
	if (!on) return;
	const row = on.getBoundingClientRect();
	const box = host.getBoundingClientRect();
	if (row.top < box.top) host.scrollTop -= box.top - row.top + 8;
	else if (row.bottom > box.bottom) host.scrollTop += row.bottom - box.bottom + 8;
}

/** The open source's own 목차: the sections of its 정리본. */
function renderDocToc(host: HTMLElement, s: UiState, h: Handlers): void {
	const d = s.doc;
	if (!d) return void div(host, "mst-troot", "소스를 고르면 그 소스의 목차가 여기에 나타나요.");
	div(host, "mst-troot mst-ttitle", d.note.title || d.name);
	if (!d.note.sections.length) return void div(host, "mst-troot", "이 소스는 아직 정리 전이라 목차가 없어요.");
	d.note.sections.forEach((sec, i) => {
		const row = div(host, `mst-trow${s.spy.sec === sec.id ? " is-on" : ""}`);
		row.style.paddingLeft = "12px";
		span(row, "mst-tnum", `${i + 1}`);
		// The heading text can carry its own number and time range: "3. 제목 · 02:00 ~ 05:00".
		span(row, "mst-tt", sec.title.replace(/^\d+\.\s*/, "").replace(/\s·\s[^·]*\d[^·]*$/, ""));
		const ids = new Set([sec.id, ...sec.items.map((x) => x.id)]);
		const c = d.hls.filter((x) => ids.has(x.anchor)).length;
		if (c) span(row, "mst-bd", `주석 ${c}`);
		row.addEventListener("click", () => h.openSource(d.path, "sum", sec.id));
	});
}

/** The notebook's whole 지식 체계. Groups under the top level start closed unless they hold the open source. */
function renderMapToc(host: HTMLElement, s: UiState, h: Handlers): void {
	const map = s.nb?.map;
	const d = s.doc;
	if (!map || !map.nodes.length) return void div(host, "mst-troot", "정리된 소스가 생기면 지식 체계가 여기에 나타나요.");
	const act = d ? activeNode(map.nodes, d.name, [s.spy.item ?? "", s.spy.sec ?? ""].filter(Boolean), anchorOrder(d.note)) : null;
	const actPath = new Set(act ? [...act.path, act.node] : []);
	div(host, "mst-troot", `${map.title || s.nb?.info.title || ""} · 전체 구성`);
	const walk = (nodes: MapNode[], depth: number, path: MapNode[]) => {
		for (const n of nodes) {
			const key = tocKey(path, n);
			const has = n.children.length > 0;
			// `tocClosed` holds what the user flipped from the default (open at the top, closed below).
			const flipped = s.tocClosed.has(key);
			const closed = depth === 0 || actPath.has(n) ? flipped : !flipped;
			const isAct = act?.node === n;
			const dim = !!n.src && (s.statusOf(n.src) ?? "") !== STATUS_DONE;
			const row = div(host, `mst-trow${has ? " is-grp" : ""}${isAct ? " is-on" : ""}${has && actPath.has(n) ? " is-path" : ""}${dim ? " is-dim" : ""}`);
			row.style.paddingLeft = `${6 + depth * 16}px`;
			const chev = span(row, "mst-tchev");
			if (has) {
				h.icon(chev, closed ? "chevron-right" : "chevron-down");
				chev.addEventListener("click", (e) => {
					e.stopPropagation();
					h.tocToggle(key);
				});
			}
			span(row, "mst-tt", n.title);
			const c = hlCountFor(s, n);
			if (c) span(row, "mst-bd", `주석 ${c}`);
			if (dim && n.src) span(row, "mst-pd", "정리 전");
			// A source opens on click (the arrow folds it); a plain group folds.
			row.addEventListener("click", () => (has && !n.src ? h.tocToggle(key) : h.tocOpen(n)));
			if (has && !closed) walk(n.children, depth + 1, [...path, n]);
		}
	};
	walk(map.nodes, 0, []);
}

// ---------------------------------------------------------------------------------------------
// center: 정리본 · 원문 · 내 주석
// ---------------------------------------------------------------------------------------------

function crumbOf(s: UiState): string[] {
	const d = s.doc;
	const map = s.nb?.map;
	if (!d || !map) return [];
	const a = activeNode(map.nodes, d.name, [s.spy.item ?? "", s.spy.sec ?? ""].filter(Boolean), anchorOrder(d.note));
	return a ? [...a.path, a.node].map((n) => n.title) : [d.note.title || d.name];
}

export function renderCrumb(el: HTMLElement, s: UiState): void {
	el.replaceChildren();
	const parts = crumbOf(s);
	parts.forEach((t, i) => {
		if (i) span(el, "mst-sep", "›");
		span(el, i === parts.length - 1 ? "mst-crumb-last" : "", t);
	});
}

function refChips(parent: HTMLElement, refs: { id: string; label: string }[], h: Handlers): void {
	const box = div(parent, "mst-chips");
	for (const r of refs) {
		const c = node(box, "button", "mst-chip", r.label);
		c.type = "button";
		c.dataset.ref = r.id;
		c.addEventListener("click", () => h.showRaw(r.id));
	}
}

/** The hover button between blocks: 「＋ 그림」. */
function insZone(parent: HTMLElement, after: string, h: Handlers): void {
	const z = div(parent, "mst-ins");
	const b = node(z, "button", "mst-ins-btn");
	b.type = "button";
	h.icon(node(b, "span", "mst-ic"), "image-plus");
	node(b, "span", "", "그림 넣기");
	b.title = "이 아래에 이미지나 도식을 넣어요";
	b.addEventListener("click", (e) => h.insertImage(after, e));
}

function imageRow(parent: HTMLElement, it: SumItem, h: Handlers): void {
	const fig = div(parent, "mst-figure");
	fig.id = `it-${it.id}`;
	fig.dataset.anchor = it.id;
	const img = node(fig, "img", "mst-img");
	img.src = it.image!.url;
	img.alt = it.image!.alt;
	img.loading = "lazy";
	img.addEventListener("click", () => h.openImage(it.image!.url, it.image!.alt));
	img.addEventListener("error", () => {
		img.replaceWith(div(null, "mst-img-bad", "그림을 불러오지 못했어요. 주소가 막혔거나 S3 공개 설정을 확인해 주세요."));
	});
	if (it.image!.alt) div(fig, "mst-cap", it.image!.alt);
	if (it.refs.length) refChips(fig, it.refs, h);
	const act = div(fig, "mst-figact");
	iconBtn(act, h, "pencil", "캡션 고치기", () => h.imageAlt(it.id), "is-sm");
	iconBtn(act, h, "trash-2", "그림 지우기", () => h.imageDrop(it.id), "is-sm");
}

function itemRow(parent: HTMLElement, it: SumItem, d: DocState, h: Handlers): void {
	if (it.image) {
		imageRow(parent, it, h);
		insZone(parent, it.id, h);
		return;
	}
	const row = div(parent, `mst-item${it.depth ? ` is-d${it.depth}` : ""}${it.bullet ? "" : " is-para"}`);
	row.id = `it-${it.id}`;
	row.dataset.anchor = it.id;
	const tx = div(row, "mst-tx");
	renderInline(tx, it.md, (id) => d.hls.find((x) => x.id === id)?.n ?? null);
	if (it.refs.length) refChips(row, it.refs, h);
	insZone(parent, it.id, h);
}

function whereChips(parent: HTMLElement, s: UiState, h: Handlers): void {
	const d = s.doc;
	const map = s.nb?.map;
	if (!d || !map?.nodes.length) return;
	const hits = flatNodes(map.nodes).filter((x) => x.node.src && sameSrc(x.node.src, d.name));
	if (!hits.length) return;
	const w = div(parent, "mst-where");
	span(w, "", "이 소스가 놓인 곳 · ");
	const seen = new Set<string>();
	for (const x of hits) {
		const label = x.path.length ? x.path.map((n) => n.title).join(" › ") : x.node.title;
		if (seen.has(label)) continue;
		seen.add(label);
		const c = span(w, "mst-wc", label);
		c.addEventListener("click", () => h.tocOpen(x.node));
	}
}

function sumView(host: HTMLElement, s: UiState, h: Handlers): void {
	const d = s.doc!;
	const n = d.note;
	const doc = div(host, "mst-doc");
	if (s.tip && n.sections.length + n.loose.length > 0) {
		const tip = div(doc, "mst-tip");
		h.icon(span(tip, "mst-ic"), "highlighter");
		span(tip, "mst-grow", "글을 드래그해 보세요. 채팅이 근거를 찾아 설명하고, 그 답이 이 자리에 형광펜 주석으로 남아요.");
		iconBtn(tip, h, "x", "닫기", () => h.closeTip(), "is-sm");
	}
	if (n.fm.status === STATUS_CHECK) div(doc, "mst-warn", "변환 확인 필요 · 글자를 완전히 읽지 못했을 수 있어요. 원문과 비교해 보세요.");
	const meta = div(doc, "mst-meta");
	span(meta, "", `${n.fm.id ?? ""} · ${(KIND_BADGE[(n.fm.kind as SourceKind) ?? "text"] ?? KIND_BADGE.text).label}`);
	if (n.fm.captured) span(meta, "", `가져온 날 ${n.fm.captured}`);
	if (n.fm.origin) span(meta, "", String(n.fm.origin).split("/").pop() ?? "");
	div(doc, "mst-h1", n.title || d.name);
	if (n.tldr) {
		const t = div(doc, "mst-tldr");
		const lab = /^\*\*([^*]+)\*\*\s*/.exec(n.tldr);
		div(t, "mst-tldr-l", lab ? lab[1] : "요약");
		for (const para of n.tldr.replace(/^\*\*[^*]+\*\*\s*/, "").split(/\n+/)) {
			if (para.trim()) renderInline(div(t, "mst-tldr-p"), para);
		}
	}
	whereChips(doc, s, h);
	for (const it of n.loose) itemRow(doc, it, d, h);
	n.sections.forEach((sec, i) => {
		const box = div(doc, "mst-sec");
		box.id = `sec-${sec.id}`;
		box.dataset.sec = sec.id;
		const hd = div(box, "mst-sec-h");
		span(hd, "mst-sn", String(i + 1));
		span(hd, "mst-sec-t", sec.title);
		if (sec.range) span(hd, "mst-rng", sec.range);
		insZone(box, sec.id, h);
		for (const it of sec.items) itemRow(box, it, d, h);
	});
}

function rawView(host: HTMLElement, s: UiState, h: Handlers): void {
	const d = s.doc!;
	const doc = div(host, "mst-doc");
	if (d.rawFocus && d.note.sections.length) {
		const b = btn(doc, h, "arrow-left", "mst-back", "정리본으로 돌아가기", "", () => h.setTab("sum"));
		b.type = "button";
	}
	const meta = div(doc, "mst-meta");
	span(meta, "", "원문");
	span(meta, "", `${d.note.raw.length}줄`);
	if (!d.note.raw.length) div(doc, "mst-empty", "읽어 낸 원문이 없어요.");
	for (const r of d.note.raw) {
		const row = div(doc, `mst-raw${d.rawFocus === r.id ? " is-cited" : ""}`);
		row.id = `raw-${r.id}`;
		row.dataset.anchor = r.id;
		span(row, "mst-rlabel", r.label);
		const tx = div(row, "mst-tx");
		renderInline(tx, r.md, (id) => d.hls.find((x) => x.id === id)?.n ?? null);
	}
}

function notesView(host: HTMLElement, s: UiState, h: Handlers): void {
	const d = s.doc!;
	const wrap = div(host, "mst-notes");
	const tool = div(wrap, "mst-ntool");
	span(tool, "mst-ntool-t", `내 주석 ${d.hls.length}`);
	div(tool, "mst-grow");
	span(tool, "", "복습 모드 (질문만 보기)");
	const tg = span(tool, `mst-tg${s.review ? " is-on" : ""}`);
	tg.addEventListener("click", () => h.toggleReview());
	if (!d.hls.length) div(wrap, "mst-empty", "아직 주석이 없어요. 정리본이나 원문에서 글을 드래그해 질문해 보세요.");
	for (const hl of d.hls) {
		const card = div(wrap, "mst-ncard");
		const hd = div(card, "mst-nh");
		span(hd, "mst-nn", String(hl.n));
		span(hd, "", hl.lost ? "본문에서 표시가 사라졌어요" : `${placeLabel(d.note, hl.anchor)} · ${hl.date}`);
		const q = div(card, "mst-nq", hl.text);
		q.addEventListener("click", () => h.gotoHighlight(hl.id));
		if (!hl.thread.length) div(card, "mst-qa-empty", "질문 없이 표시만 해 둔 형광펜이에요.");
		const hide = s.review && !s.revealed.has(hl.id);
		for (const t of hl.thread) {
			const qa = div(card, "mst-qa");
			div(qa, "mst-q", t.q);
			if (!hide) {
				const a = div(qa, "mst-a");
				if (t.a) renderAnswer(a, t.a, h, d.name);
				else {
					span(a, "mst-muted", "아직 답이 없어요 · ");
					const r = span(a, "mst-link", "다시 묻기");
					r.addEventListener("click", () => h.retry(hl.id));
				}
			}
		}
		if (hide && hl.thread.length) btn(card, h, "eye", "mst-pill is-sm", "답 보기", "", () => h.reveal(hl.id));
		const act = div(card, "mst-nact");
		btn(act, h, "arrow-up-right", "mst-pill is-sm", "본문에서 보기", "", () => h.gotoHighlight(hl.id));
		if (s.canChat) btn(act, h, "sparkles", "mst-pill is-sm", "이어서 묻기", "", () => h.askAbout(hl.id));
		iconBtn(act, h, "trash-2", "주석 지우기", () => h.dropHighlight(hl.id), "is-sm");
	}
}

function emptyDoc(host: HTMLElement, s: UiState, h: Handlers): void {
	const d = s.doc!;
	const e = div(host, "mst-empty is-big");
	h.icon(div(e, "mst-empty-ic"), "file-text");
	div(e, "mst-empty-t", "아직 정리되지 않은 소스예요");
	div(e, "mst-empty-d", `「${d.note.title || d.name}」는 가져오기까지만 끝났어요. 루미가 원문을 읽고 목차에 맞춰 구조화한 정리본을 만들면 여기서 읽을 수 있어요.`);
	const row = div(e, "mst-row");
	if (s.canChat) {
		const busy = s.summarizing.has(d.path);
		const b = btn(row, h, "sparkles", "mst-pill is-pri", busy ? "정리하는 중…" : "루미에게 정리 맡기기", "", () => h.summarize(d.path));
		b.disabled = busy;
	}
	btn(row, h, "", "mst-pill", "원문 보기", "", () => h.setTab("raw"));
}

export function renderCenter(el: HTMLElement, s: UiState, h: Handlers): void {
	const old = el.querySelector<HTMLElement>(".mst-reader");
	const keep = old ? old.scrollTop : 0;
	el.replaceChildren();
	const d = s.doc;
	if (!d) {
		const e = div(el, "mst-empty is-big");
		h.icon(div(e, "mst-empty-ic"), "book-open");
		div(e, "mst-empty-t", s.nb && sourcesIn(s.nb.tree).length ? "읽을 소스를 고르세요" : "소스를 추가하세요");
		div(e, "mst-empty-d", s.nb && sourcesIn(s.nb.tree).length ? "왼쪽에서 소스를 누르면 정리본이 여기에 열려요." : "PDF, HWPX, PPTX, XLSX, DOCX, 웹사이트, 자막, 텍스트를 넣을 수 있어요.");
		if (!s.nb || !sourcesIn(s.nb.tree).length) btn(e, h, "plus", "mst-pill is-pri", "소스 추가", "", () => h.addSources());
		return;
	}
	const head = div(el, "mst-mhead");
	const crumb = div(head, "mst-crumb");
	renderCrumb(crumb, s);
	const seg = div(head, "mst-seg");
	const tabs: [DocTab, string][] = [["sum", "정리본"], ["raw", "원문"], ["notes", `내 주석${d.hls.length ? ` ${d.hls.length}` : ""}`]];
	for (const [t, label] of tabs) {
		const b = node(seg, "button", d.tab === t ? "is-on" : "", label);
		b.type = "button";
		b.addEventListener("click", () => h.setTab(t));
	}
	const rd = div(el, "mst-reader");
	if (d.tab === "sum") {
		if (d.note.sections.length || d.note.loose.length) sumView(rd, s, h);
		else emptyDoc(rd, s, h);
	} else if (d.tab === "raw") rawView(rd, s, h);
	else notesView(rd, s, h);
	rd.scrollTop = keep;
	rd.addEventListener("scroll", () => h.scrolled(), { passive: true });
}

// ---------------------------------------------------------------------------------------------
// right: chat
// ---------------------------------------------------------------------------------------------

export function renderRight(el: HTMLElement, s: UiState, h: Handlers): void {
	const prevInput = el.querySelector<HTMLTextAreaElement>(".mst-ci");
	const draft = prevInput?.value ?? "";
	const hadFocus = !!prevInput && document.activeElement === prevInput;
	el.replaceChildren();
	el.classList.toggle("is-col", s.rightCollapsed);
	const head = div(el, "mst-ph");
	if (s.rightCollapsed) div(head, "mst-ph-t", "채팅");
	else {
		const tabs = div(head, "mst-vtabs is-sm");
		for (const [t, label, icon] of [["chat", "채팅", "message-square"], ["studio", "스튜디오", "sparkles"]] as const) {
			const b = btn(tabs, h, icon, "mst-vtab" + (s.rightTab === t ? " is-on" : ""), label, "", () => h.setRightTab(t));
			b.type = "button";
			if (t === "chat" && s.running) span(b, "mst-vtab-n", String(s.running));
		}
	}
	div(head, "mst-grow");
	if (!s.rightCollapsed && s.rightTab === "chat" && s.chat.length) iconBtn(head, h, "eraser", "대화 지우기 (주석은 남아요)", () => h.clearChat());
	if (!s.phone) iconBtn(head, h, "panel-right", "패널 접기", () => h.toggleRight());
	if (s.rightCollapsed) return;
	if (s.rightTab === "studio") {
		renderStudio(div(el, "mst-rbody mst-studio"), s, h);
		return;
	}
	const body = div(el, "mst-rbody");
	if (!s.canChat) {
		const e = div(body, "mst-hint");
		div(e, "", "채팅은 데스크톱에서는 루미(Claude Code · Codex)로, 휴대폰·태블릿에서는 설정 「Claude API 키」로 동작해요. 읽기와 형광펜 표시는 키 없이도 돼요.");
	} else if (!s.chat.length) {
		const hint = div(body, "mst-hint");
		h.icon(div(hint, "mst-hint-ic"), "highlighter");
		div(hint, "", "가운데 정리본에서 글을 드래그하고");
		div(hint, "", "「채팅으로 설명」을 누르면");
		div(hint, "", "여기서 근거를 찾아 설명하고,");
		const l = div(hint);
		span(l, "", "본문에 ");
		span(l, "mst-hint-b", "형광펜 주석");
		span(l, "", "으로 남겨요.");
	}
	for (const m of s.chat) {
		if (m.role === "quote") {
			const hl = s.doc?.hls.find((x) => x.id === m.hid);
			const q = div(body, "mst-qcard");
			div(q, "mst-qcard-s", `선택한 글${hl && s.doc ? ` · ${placeLabel(s.doc.note, hl.anchor)}` : ""}`);
			div(q, "", m.text);
			if (m.hid) q.addEventListener("click", () => h.chatCtxClick(m.hid!));
		} else if (m.role === "user") div(body, "mst-um", m.text);
		else if (m.role === "think") {
			const t = div(body, "mst-think");
			const dots = span(t, "mst-dots");
			for (let i = 0; i < 3; i++) span(dots, "");
			span(t, "mst-think-t", m.text);
			iconBtn(t, h, "square", "이 작업 멈추기", () => h.stopRun(m.id), "is-sm");
		} else if (m.role === "error") div(body, "mst-err", m.text);
		else {
			const a = div(body, "mst-am");
			if (m.re) div(a, "mst-re", `질문: ${m.re}`);
			renderAnswer(a, m.text, h, s.doc?.name ?? "");
			if (m.hid) {
				const hl = s.doc?.hls.find((x) => x.id === m.hid);
				if (hl) {
					const n = div(a, "mst-anote");
					h.icon(span(n, "mst-ic"), "highlighter");
					span(n, "", `본문 주석 ${hl.n}번으로 달렸어요 · 보기`);
					n.addEventListener("click", () => h.chatCtxClick(m.hid!));
				}
			}
		}
	}
	body.scrollTop = body.scrollHeight;
	if (!s.canChat) return;
	const comp = div(el, "mst-composer");
	if (s.ctx) {
		const c = div(comp, "mst-ctx");
		const label = s.ctx.kind === "sel" ? `선택한 글: ${s.ctx.sel.text}` : "주석에 이어서 질문 중";
		span(c, "mst-ctx-t", label);
		iconBtn(c, h, "x", "해제", () => h.clearCtx(), "is-sm");
	}
	const box = div(comp, "mst-cbox");
	const input = node(box, "textarea", "mst-ci");
	input.rows = 1;
	input.placeholder = s.ctx ? "이 글에 대해 질문하세요… (비우고 Enter: 바로 설명)" : "소스에 대해 질문하세요…";
	input.value = draft;
	const grow = () => {
		input.style.height = "auto";
		input.style.height = `${Math.min(140, input.scrollHeight)}px`;
	};
	input.addEventListener("input", grow);
	input.addEventListener("keydown", (e) => {
		if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
			e.preventDefault();
			const v = input.value;
			input.value = "";
			h.send(v);
		}
	});
	const sc = btn(box, h, "", "mst-scope", s.scope === "this" ? "이 소스" : `체크한 소스 ${s.checked.size}개`, "질문 범위", () => h.toggleScope());
	sc.type = "button";
	const send = btn(box, h, "arrow-up", "mst-send", "", s.running ? `보내기 (지금 ${s.running}개 진행 중이어도 바로 물어요)` : "보내기", () => {
		const v = input.value;
		input.value = "";
		h.send(v);
	});
	send.type = "button";
	div(el, "mst-disc", "Study는 틀릴 수 있어요. 번호를 누르면 원문 위치가 열려요.");
	grow();
	if (hadFocus || s.ctx) input.focus();
}
