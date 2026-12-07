/**
 * The Claude API key for Study chat where 루미 cannot run. It stays in this device's local storage
 * (like the 콘텐츠 스튜디오 keys), never in data.json, which syncs with the vault.
 */

import type { App } from "obsidian";

const KEY = "mylogs-claude-api-key";

export function loadApiKey(app: App): string {
	const v = app.loadLocalStorage(KEY) as unknown;
	return typeof v === "string" ? v : "";
}

export function saveApiKey(app: App, key: string): void {
	app.saveLocalStorage(KEY, key.trim() || null);
}
