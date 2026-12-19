/** Focus-mode settings and pictures shared by the 서재 and 작품 screens. */

import { normalizePath, TFile, type App } from "obsidian";
import type { FlywheelElement } from "../flywheel/model.ts";
import { parsePrefs, type FocusPrefs, type FocusTheme, themeDef } from "./focus-model.ts";

const PREFS_KEY = "mylogs-writing-focus";
const BG_DIR = "99 작업실/배경";

export function loadFocusPrefs(app: App): FocusPrefs {
	const raw = app.loadLocalStorage(PREFS_KEY) as unknown;
	try {
		return parsePrefs(typeof raw === "string" ? JSON.parse(raw) : raw);
	} catch {
		return parsePrefs(null);
	}
}

export function saveFocusPrefs(app: App, p: FocusPrefs): void {
	app.saveLocalStorage(PREFS_KEY, JSON.stringify(p));
}

/** The theme picture `{요소}/99 작업실/배경/{설원|별밤|비}.(jpg|jpeg|png|webp)`. */
export function focusBackgroundUrl(app: App, e: FlywheelElement | null | undefined, t: FocusTheme): string | null {
	if (!e) return null;
	for (const ext of ["jpg", "jpeg", "png", "webp"]) {
		const f = app.vault.getAbstractFileByPath(normalizePath(`${e.folder}/${BG_DIR}/${themeDef(t).image}.${ext}`));
		if (f instanceof TFile) return app.vault.getResourcePath(f);
	}
	return null;
}
