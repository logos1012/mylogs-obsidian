import type { WorkspaceLeaf } from "obsidian";
import type MyLogsPlugin from "../main.ts";
import { activateShop, ShopStudioView, VIEW_TYPE_SHOP } from "./view.ts";

/** 판매 스튜디오: opened from a project with `workspace: shop` (05 Project Folders AGENTS 「6-3」) or the command. */
export function registerShop(plugin: MyLogsPlugin): void {
	plugin.registerView(VIEW_TYPE_SHOP, (leaf: WorkspaceLeaf) => new ShopStudioView(leaf, plugin));
	plugin.addCommand({ id: "open-shop-studio", name: "판매 스튜디오 열기", callback: () => void activateShop(plugin) });
}

export { activateShop };
