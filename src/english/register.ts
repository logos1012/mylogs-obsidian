import type { WorkspaceLeaf } from "obsidian";
import type MyLogsPlugin from "../main.ts";
import { activateEnglish, EnglishStudioView, VIEW_TYPE_ENGLISH } from "./view.ts";

/** View type and command of the 영어 스튜디오 (opened from the Flywheel card of the `workspace: english` element). */
export function registerEnglish(plugin: MyLogsPlugin): void {
	plugin.registerView(VIEW_TYPE_ENGLISH, (leaf: WorkspaceLeaf) => new EnglishStudioView(leaf, plugin));
	plugin.addCommand({ id: "open-english-studio", name: "영어 스튜디오 열기", callback: () => void activateEnglish(plugin) });
}

export { activateEnglish };
