/** 삽화 — the book's settings note, `{project}/99 작업실/삽화 설정.md`. */

import { type App, normalizePath, TFile } from "obsidian";
import { ensureFolder } from "../writing/work/store.ts";
import { type ArtSettings, parseSettings, serialiseSettings, SETTINGS_PATH } from "./illust-model.ts";

const pathOf = (folder: string, name: string) => normalizePath(`${folder}/${name}`);

export async function readNote<T>(app: App, folder: string, name: string, parse: (note: string | null) => T): Promise<T> {
	const f = app.vault.getAbstractFileByPath(pathOf(folder, name));
	return parse(f instanceof TFile ? await app.vault.read(f) : null);
}

/** Change a small note as it is now (the other Mac may have written it). One that cannot be parsed is left alone. */
export async function updateNote<T>(app: App, folder: string, name: string, parse: (note: string | null) => T, serialise: (v: T) => string, change: (v: T) => T): Promise<T> {
	const path = pathOf(folder, name);
	const f = app.vault.getAbstractFileByPath(path);
	let next!: T;
	if (f instanceof TFile) {
		await app.vault.process(f, (text) => serialise((next = change(parse(text)))));
	} else {
		next = change(parse(null));
		await ensureFolder(app, path.slice(0, path.lastIndexOf("/")));
		await app.vault.create(path, serialise(next));
	}
	return next;
}

export const readSettings = (app: App, folder: string): Promise<ArtSettings> => readNote(app, folder, SETTINGS_PATH, parseSettings);

export const updateSettings = (app: App, folder: string, change: (s: ArtSettings) => ArtSettings): Promise<ArtSettings> => updateNote(app, folder, SETTINGS_PATH, parseSettings, serialiseSettings, change);
