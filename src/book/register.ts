import { setIcon, type WorkspaceLeaf } from "obsidian";
import type MyLogsPlugin from "../main.ts";
import { manuscriptsOf } from "./store.ts";
import { BookView, VIEW_TYPE_BOOK } from "./view.ts";

/** 「책 쓰기」: opened from a project that has a manuscript folder. */
export function registerBook(plugin: MyLogsPlugin): void {
	plugin.registerView(VIEW_TYPE_BOOK, (leaf: WorkspaceLeaf) => new BookView(leaf, plugin));
}

/** Open the book of a project (its hub path), or go to the tab already showing it; at `chapter` when one is named. */
export async function openBook(plugin: MyLogsPlugin, project: string, chapter = ""): Promise<void> {
	const ws = plugin.app.workspace;
	const open = ws.getLeavesOfType(VIEW_TYPE_BOOK).find((l) => (l.getViewState().state as { project?: string } | undefined)?.project === project);
	const leaf = open ?? ws.getLeaf("tab");
	if (!open) await leaf.setViewState({ type: VIEW_TYPE_BOOK, active: true, state: { project, ...(chapter ? { chapter } : {}) } });
	await ws.revealLeaf(leaf);
	// a tab that was there already (and may only now have been loaded)
	if (open && chapter && leaf.view instanceof BookView) await leaf.view.showChapter(chapter);
}

/** The 「책 쓰기」 button on a project's page, when it has a folder of numbered chapters. */
export function bookEntry(plugin: MyLogsPlugin, root: HTMLElement, p: { path: string; folder: string; archived: boolean }): void {
	const head = root.querySelector<HTMLElement>(".pf-workspace-head");
	if (!head || p.archived || !manuscriptsOf(plugin.app, p.folder).length) return;
	const b = head.createEl("button", { cls: "pf-btn mod-cta pf-shop-entry", attr: { type: "button" } });
	setIcon(b.createSpan({ cls: "pf-ic" }), "book-open");
	b.appendText(" 책 쓰기");
	b.addEventListener("click", () => void openBook(plugin, p.path));
}
