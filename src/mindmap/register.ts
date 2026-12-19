import { MarkdownView, TFile, TFolder, type WorkspaceLeaf } from "obsidian";
import type MyLogsPlugin from "../main.ts";
import { createMindmap, MindmapView, markdownOptOut, VIEW_TYPE_MINDMAP } from "./view.ts";

function isMindmapFile(plugin: MyLogsPlugin, file: TFile | null | undefined): boolean {
	if (!file || file.extension !== "md") return false;
	return plugin.app.metadataCache.getFileCache(file)?.frontmatter?.type === "mindmap";
}

/** A markdown leaf showing a `type: mindmap` note → the mind map view (unless the user asked for markdown there). */
function maybeSwitch(plugin: MyLogsPlugin, leaf: WorkspaceLeaf | null): void {
	if (!leaf) return;
	const view = leaf.view;
	if (!(view instanceof MarkdownView)) return;
	const file = view.file;
	if (!isMindmapFile(plugin, file)) return;
	const opted = markdownOptOut.get(leaf);
	if (opted === file!.path) return;
	if (opted) markdownOptOut.delete(leaf);
	void leaf.setViewState({ type: VIEW_TYPE_MINDMAP, state: { file: file!.path }, active: leaf === plugin.app.workspace.getActiveViewOfType(MarkdownView)?.leaf });
}

/** Mind map notes: view, 「새 마인드맵」 command and folder menu, and auto-open for `type: mindmap`. */
export function registerMindmap(plugin: MyLogsPlugin): void {
	plugin.registerView(VIEW_TYPE_MINDMAP, (leaf) => new MindmapView(leaf, plugin));
	const ws = plugin.app.workspace;

	plugin.addCommand({
		id: "new-mindmap",
		name: "새 마인드맵",
		callback: () => {
			const active = ws.getActiveFile();
			void createMindmap(plugin, active?.parent?.path ?? "/");
		},
	});
	plugin.addCommand({
		id: "open-as-mindmap",
		name: "이 노트를 마인드맵으로 보기",
		checkCallback: (checking) => {
			const view = ws.getActiveViewOfType(MarkdownView);
			if (!view?.file) return false;
			if (!checking) {
				markdownOptOut.delete(view.leaf);
				void view.leaf.setViewState({ type: VIEW_TYPE_MINDMAP, state: { file: view.file.path }, active: true });
			}
			return true;
		},
	});

	plugin.registerEvent(
		ws.on("file-menu", (menu, file) => {
			if (file instanceof TFolder)
				menu.addItem((i) =>
					i
						.setTitle("새 마인드맵")
						.setIcon("git-fork")
						.onClick(() => void createMindmap(plugin, file.path)),
				);
			else if (file instanceof TFile && file.extension === "md")
				menu.addItem((i) =>
					i
						.setTitle("마인드맵으로 열기")
						.setIcon("git-fork")
						.onClick(() => void ws.getLeaf("tab").setViewState({ type: VIEW_TYPE_MINDMAP, state: { file: file.path }, active: true })),
				);
		}),
	);

	/** Every markdown leaf now showing `file` (all of them when null). */
	const sweep = (file: TFile | null) =>
		ws.iterateRootLeaves((leaf) => {
			if (leaf.view instanceof MarkdownView && (!file || leaf.view.file === file)) maybeSwitch(plugin, leaf);
		});
	// the view may not hold the file yet when the event fires
	plugin.registerEvent(ws.on("file-open", (file) => window.setTimeout(() => sweep(file), 0)));
	// `type: mindmap` just added to an open note
	plugin.registerEvent(plugin.app.metadataCache.on("changed", (file) => sweep(file)));
	ws.onLayoutReady(() => sweep(null));
}

export { createMindmap, VIEW_TYPE_MINDMAP };
