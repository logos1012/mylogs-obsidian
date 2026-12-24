import type { WorkspaceLeaf } from "obsidian";
import type MyLogsPlugin from "../main.ts";
import { MediaView, VIEW_TYPE_MEDIA } from "./view.ts";

/** View type, ribbon icon and command of 미디어. */
export function registerMedia(plugin: MyLogsPlugin): void {
	plugin.registerView(VIEW_TYPE_MEDIA, (leaf: WorkspaceLeaf) => new MediaView(leaf, plugin));
	plugin.addRibbonIcon("images", "미디어 열기", () => void plugin.activateView(VIEW_TYPE_MEDIA));
	plugin.addCommand({ id: "open-media", name: "미디어 열기", callback: () => void plugin.activateView(VIEW_TYPE_MEDIA) });
}

/** Settings or the 개인 / 회사 switch changed. */
export function refreshMedia(plugin: MyLogsPlugin): void {
	for (const leaf of plugin.app.workspace.getLeavesOfType(VIEW_TYPE_MEDIA)) if (leaf.view instanceof MediaView) leaf.view.settingsChanged();
}
