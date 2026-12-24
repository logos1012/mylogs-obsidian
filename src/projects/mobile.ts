/**
 * Project Folders on a phone (계획 「11. 모바일」): the first screen (`./home-ui.ts`) in one
 * column; the list view is the same cards full width; the timeline scrolls sideways (CSS).
 * Cards are the desktop renderer; status change is a picker (`projectStatusTargets` → `moveTo`,
 * the call the card menu makes), the card menu opens from ⋯ or a long press.
 *
 * Reached only through `ProjectFoldersView.render()`'s `Platform.isMobile` dispatch.
 */

import type { App } from "obsidian";
import { enableTouchMenus, menuEventAt, moreButton, pickTarget } from "../ui/mobile.ts";
import type { AreaGroup, Project } from "./model.ts";
import { type ProjectTarget, projectStatusTargets } from "./mobile-targets.ts";

export interface ProjectsMobileHost {
	app: App;
	contentEl: HTMLElement;
	rootEl: HTMLElement;
	mode: "home" | "list" | "timeline";
	/** false while nothing is loaded yet. */
	loaded(): boolean;
	groups(): AreaGroup[];
	renderTop(root: HTMLElement): void;
	renderHome(root: HTMLElement): void;
	renderList(root: HTMLElement): void;
	renderTimeline(root: HTMLElement): void;
	renderCard(parent: HTMLElement, p: Project, showStatus: boolean): void;
	footText(): string;
	move(t: ProjectTarget, p: Project): Promise<unknown>;
	register(cb: () => void): void;
	canNavigate(): boolean;
}

const installed = new WeakSet<HTMLElement>();

export function renderProjectsMobile(h: ProjectsMobileHost): void {
	const root = h.rootEl;
	if (!root) return; // render() before onOpen (setState)
	root.empty();
	if (!h.loaded()) return;
	if (!installed.has(root)) {
		installed.add(root);
		root.addClass("pf-m");
		h.register(enableTouchMenus(h.contentEl));
	}
	h.renderTop(root);
	if (h.mode === "timeline") h.renderTimeline(root);
	else if (h.mode === "list") {
		h.renderList(root);
		const cards = Array.from(root.querySelectorAll<HTMLElement>(".pf-area .pf-grid > .pf-card"));
		const projects = h.groups().flatMap((g) => g.projects);
		if (cards.length === projects.length) cards.forEach((c, i) => wireCard(h, c, projects[i]));
	} else {
		h.renderHome(root);
	}
	root.createDiv({ cls: "pf-foot", text: h.footText() });
}

/** 「상태」 (picker → `moveTo`) and ⋯ (the card menu) on a card. */
function wireCard(h: ProjectsMobileHost, card: HTMLElement, p: Project): void {
	const row = card.createDiv({ cls: "pf-m-actions" });
	const targets = projectStatusTargets(p);
	if (targets.length) {
		const b = row.createEl("button", { cls: "pf-m-status", text: "상태 바꾸기", attr: { type: "button" } });
		b.addEventListener("click", async (e) => {
			e.stopPropagation();
			if (!h.canNavigate()) return;
			const t = await pickTarget(h.app, `「${p.title}」 상태`, targets);
			if (t) await h.move(t, p);
		});
	}
	moreButton(row, (e) => card.dispatchEvent(menuEventAt(e.clientX, e.clientY)), "프로젝트 메뉴");
}
