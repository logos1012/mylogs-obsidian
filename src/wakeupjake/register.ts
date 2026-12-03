import type { WorkspaceLeaf } from "obsidian";
import type MyLogsPlugin from "../main.ts";
import { activateWakeUpJake, VIEW_TYPE_WJ, WakeUpJakeView } from "./view.ts";

/** View type and command of the Wake Up Jake 스튜디오 (opened from the Flywheel card of the `workspace: youtube` element). */
export function registerWakeUpJake(plugin: MyLogsPlugin): void {
	plugin.registerView(VIEW_TYPE_WJ, (leaf: WorkspaceLeaf) => new WakeUpJakeView(leaf, plugin));
	plugin.addCommand({ id: "open-wakeupjake-studio", name: "Wake Up Jake 스튜디오 열기", callback: () => void activateWakeUpJake(plugin) });
}

export { activateWakeUpJake };
