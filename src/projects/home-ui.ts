/**
 * 프로젝트 첫 화면 (0.81.0, 칸반 대신): 가장 중요한 프로젝트 하나를 크게, 진행 중인 나머지는 이미지 카드로,
 * 쉬는 것·후보·중단은 접어서. 하나뿐인 것은 등록부 frontmatter `focus`가 정한다.
 */

import { setIcon } from "obsidian";
import { tip } from "../ui/tip.ts";
import { daysSinceUpdate, isStale, plainSummary, type Project, type ProjectHome, stateOf } from "./model.ts";

export interface HomeHost {
	today: string;
	cover(p: Project): string | null;
	/** 이미지를 그리는 중. */
	drawing(p: Project): boolean;
	/** Can this device make images? (desktop only) */
	canDraw: boolean;
	/** 지금 하는 업무 or the next step, one line each. */
	now(p: Project): { label: string; text: string; sub?: string; requestId?: string } | null;
	open(p: Project): void;
	openRequest(id: string): void;
	menu(e: MouseEvent, p: Project): void;
	draw(p: Project): void;
	pickFocus(): void;
	timeline(): void;
	list(): void;
}

export function renderHome(root: HTMLElement, home: ProjectHome, h: HomeHost): void {
	const page = root.createDiv({ cls: "ph-home" });
	if (home.focus) renderFocus(page, home.focus, h);
	else if (home.canPick) {
		const box = page.createDiv({ cls: "ph-pick" });
		box.createDiv({ text: "가장 중요한 프로젝트 하나를 골라 주세요." });
		textButton(box, "고르기", h.pickFocus, "pf-btn-primary");
	}
	if (home.active.length) {
		const sec = page.createDiv({ cls: "ph-section" });
		sec.createEl("h2", { text: home.focus ? "그다음" : "진행 중" });
		const grid = sec.createDiv({ cls: "ph-grid" });
		for (const p of home.active) renderSmall(grid, p, h);
	}
	fold(page, "쉬는 프로젝트", home.resting, h);
	fold(page, "후보", home.candidates, h);
	fold(page, "중단", home.stopped, h);
	const links = page.createDiv({ cls: "ph-links" });
	textButton(links, `완료 ${home.done}`, h.timeline);
	textButton(links, "전체 목록", h.list);
}

function textButton(parent: HTMLElement, text: string, onClick: () => void, cls = ""): HTMLButtonElement {
	const b = parent.createEl("button", { cls: `pf-btn ${cls}`, text, attr: { type: "button" } });
	b.addEventListener("click", onClick);
	return b;
}

/** Click and Enter / Space on the card itself, right-click for the menu. */
function clickable(el: HTMLElement, p: Project, h: HomeHost): void {
	el.setAttrs({ role: "button", tabindex: "0", "aria-label": `${p.title} 열기` });
	el.addEventListener("click", () => h.open(p));
	el.addEventListener("keydown", (e) => {
		if (e.target !== el || (e.key !== "Enter" && e.key !== " ")) return;
		e.preventDefault();
		h.open(p);
	});
	el.addEventListener("contextmenu", (e) => {
		e.preventDefault();
		h.menu(e, p);
	});
}

function more(parent: HTMLElement, p: Project, h: HomeHost): void {
	const b = parent.createEl("button", { cls: "clickable-icon ph-more", attr: { type: "button", "aria-label": `${p.title} 메뉴` } });
	setIcon(b, "more-horizontal");
	b.addEventListener("click", (e) => {
		e.stopPropagation();
		h.menu(e, p);
	});
}

/** The image, or a quiet empty place with 「이미지 만들기」. */
function cover(parent: HTMLElement, p: Project, h: HomeHost): void {
	const box = parent.createDiv({ cls: "ph-cover" });
	const src = h.cover(p);
	if (src) box.createEl("img", { attr: { src, alt: "", loading: "lazy", draggable: "false" } });
	if (h.drawing(p)) {
		box.createDiv({ cls: "ph-drawing", text: "이미지 그리는 중…" });
		return;
	}
	if (src) return;
	box.addClass("is-empty");
	if (!h.canDraw) return;
	const b = box.createEl("button", { cls: "pf-btn", attr: { type: "button" } });
	setIcon(b.createSpan({ cls: "pf-btn-icon" }), "image-plus");
	b.appendText("이미지 만들기");
	b.addEventListener("click", (e) => {
		e.stopPropagation();
		h.draw(p);
	});
}

function renderFocus(page: HTMLElement, p: Project, h: HomeHost): void {
	const card = page.createDiv({ cls: "ph-focus" });
	clickable(card, p, h);
	cover(card, p, h);
	const body = card.createDiv({ cls: "ph-focus-body" });
	const top = body.createDiv({ cls: "ph-top" });
	top.createSpan({ cls: "ph-eyebrow", text: "가장 중요한 프로젝트" });
	more(top, p, h);
	body.createEl("h2", { cls: "ph-focus-title", text: p.title });
	if (p.summary) body.createEl("p", { cls: "ph-summary", text: plainSummary(p) });
	const now = h.now(p);
	if (now) {
		const el = body.createEl(now.requestId ? "button" : "div", { cls: "ph-now" });
		el.createDiv({ cls: "ph-now-label", text: now.label });
		el.createDiv({ cls: "ph-now-text", text: now.text });
		if (now.sub) el.createDiv({ cls: "ph-now-sub", text: now.sub });
		if (now.requestId) {
			el.setAttr("type", "button");
			el.addEventListener("click", (e) => {
				e.stopPropagation();
				h.openRequest(now.requestId!);
			});
		}
	}
	stale(body, p, h);
}

function renderSmall(grid: HTMLElement, p: Project, h: HomeHost): void {
	const card = grid.createDiv({ cls: "ph-card" });
	clickable(card, p, h);
	cover(card, p, h);
	const top = card.createDiv({ cls: "ph-top" });
	top.createEl("h3", { text: p.title });
	more(top, p, h);
	const now = h.now(p);
	if (now) tip(card.createDiv({ cls: "ph-line", text: now.text }), `${now.label}: ${now.text}`);
	stale(card, p, h);
}

function stale(parent: HTMLElement, p: Project, h: HomeHost): void {
	if (isStale(p, h.today)) parent.createDiv({ cls: "ph-stale", text: `${daysSinceUpdate(p, h.today)}일째 갱신이 없어요` });
}

function fold(page: HTMLElement, label: string, list: Project[], h: HomeHost): void {
	if (!list.length) return;
	const d = page.createEl("details", { cls: "ph-fold" });
	d.createEl("summary", { text: `${label} ${list.length}` });
	for (const p of list) {
		const row = d.createDiv({ cls: "ph-row" });
		clickable(row, p, h);
		row.createSpan({ cls: "ph-row-name", text: p.title });
		row.createSpan({ cls: "ph-row-state", text: stateOf(p) });
		more(row, p, h);
	}
}
