import type { WorkspaceLeaf } from "obsidian";
import type MyLogsPlugin from "../main.ts";
import { StudyView, VIEW_TYPE_STUDY } from "./view.ts";

/** Open (or reveal) the Study view. */
export async function activateStudy(plugin: MyLogsPlugin, from?: WorkspaceLeaf): Promise<StudyView | null> {
	const { workspace } = plugin.app;
	let leaf = workspace.getLeavesOfType(VIEW_TYPE_STUDY)[0];
	if (!leaf) {
		leaf = from ?? workspace.getLeaf("tab");
		await leaf.setViewState({ type: VIEW_TYPE_STUDY, active: true });
	}
	await workspace.revealLeaf(leaf);
	return leaf.view instanceof StudyView ? leaf.view : null;
}

/** View type, ribbon icon and command of Study. */
export function registerStudy(plugin: MyLogsPlugin): void {
	plugin.registerView(VIEW_TYPE_STUDY, (leaf: WorkspaceLeaf) => new StudyView(leaf, plugin));
	plugin.addRibbonIcon("graduation-cap", "Study 열기", () => void activateStudy(plugin));
	plugin.addCommand({ id: "open-study", name: "Study 열기", callback: () => void activateStudy(plugin) });
}
