import type { WorkspaceLeaf } from "obsidian";
import type MyLogsPlugin from "../main.ts";
import { ReadingView, VIEW_TYPE_READING } from "./view.ts";

/** Open 「책 서가」: the tab already showing it, else in `from` (the Flywheel tab). */
export async function activateReading(plugin: MyLogsPlugin, from?: WorkspaceLeaf): Promise<boolean> {
	const { workspace } = plugin.app;
	let leaf = workspace.getLeavesOfType(VIEW_TYPE_READING)[0];
	if (!leaf) {
		leaf = from ?? workspace.getLeaf("tab");
		await leaf.setViewState({ type: VIEW_TYPE_READING, active: true });
	}
	await workspace.revealLeaf(leaf);
	return true;
}

export function registerReading(plugin: MyLogsPlugin): void {
	plugin.registerView(VIEW_TYPE_READING, (leaf: WorkspaceLeaf) => new ReadingView(leaf, plugin));
	plugin.addCommand({ id: "open-reading-shelf", name: "책 서가 열기", callback: () => void activateReading(plugin) });
}
