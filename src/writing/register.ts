import type { WorkspaceLeaf } from "obsidian";
import type MyLogsPlugin from "../main.ts";
import { activateWriting, VIEW_TYPE_WRITING, WritingView } from "./view.ts";
import { VIEW_TYPE_WORK, WorkView } from "./work/view.ts";

/** View type and command of the 글쓰기 스튜디오 (opened from the Flywheel card of the `workspace: writing` element). */
export function registerWriting(plugin: MyLogsPlugin): void {
	plugin.registerView(VIEW_TYPE_WRITING, (leaf: WorkspaceLeaf) => new WritingView(leaf, plugin));
	plugin.registerView(VIEW_TYPE_WORK, (leaf: WorkspaceLeaf) => new WorkView(leaf, plugin));
	plugin.addCommand({ id: "open-writing-studio", name: "글쓰기 스튜디오 열기", callback: () => void activateWriting(plugin) });
}

export { activateWriting };
