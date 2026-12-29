/** 삽화 — the book's settings note, `{project}/99 작업실/삽화 설정.md`. */

import { type App, normalizePath, TFile } from "obsidian";
import { ensureFolder } from "../writing/work/store.ts";
import { type ArtSettings, parseSettings, serialiseSettings, SETTINGS_PATH } from "./illust-model.ts";

const pathOf = (folder: string) => normalizePath(`${folder}/${SETTINGS_PATH}`);

export async function readSettings(app: App, folder: string): Promise<ArtSettings> {
	const f = app.vault.getAbstractFileByPath(pathOf(folder));
	return parseSettings(f instanceof TFile ? await app.vault.read(f) : null);
}

/** Change the note as it is now (the other Mac may have written it). An unreadable note is left alone. */
export async function updateSettings(app: App, folder: string, change: (s: ArtSettings) => ArtSettings): Promise<ArtSettings> {
	const path = pathOf(folder);
	const f = app.vault.getAbstractFileByPath(path);
	let next!: ArtSettings;
	if (f instanceof TFile) {
		await app.vault.process(f, (text) => serialiseSettings((next = change(parseSettings(text)))));
	} else {
		next = change(parseSettings(null));
		await ensureFolder(app, path.slice(0, path.lastIndexOf("/")));
		await app.vault.create(path, serialiseSettings(next));
	}
	return next;
}
