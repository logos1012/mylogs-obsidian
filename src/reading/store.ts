/**
 * The vault side of the book notes: where they are, reading them all, and writing one day into a
 * book's note and the wheel's record (the same way for 「아침 시작」 and 「책 서가」).
 */

import { type App, normalizePath, TFile, TFolder } from "obsidian";
import { recordPath, recordSkeleton, RECORD_DIR } from "../flywheel/wheel.ts";
import type { BookInfo } from "../morning/book-info.ts";
import { hasNote, notePath, READ_ELEMENT, READ_OUT, readRecordLine, withEntry } from "../morning/do-model.ts";
import type { Read } from "../morning/model.ts";
import { bookKey, parseBookNote, parseReadLines, type ReadBook, type ReadEntry, upsertReadLine, finishedNote, moveKept, withFinished } from "./model.ts";

export interface ReadElement {
	id: string;
	name: string;
	folder: string;
}
export const NO_ELEMENT: ReadElement = { id: "", name: READ_ELEMENT.slice(READ_ELEMENT.lastIndexOf("/") + 1), folder: READ_ELEMENT };

/** The Markdown files under a folder (NFC on both sides: a synced drive may hand names back in NFD). */
function filesIn(app: App, folder: string): TFile[] {
	const pre = `${folder.normalize("NFC")}/`;
	return app.vault.getMarkdownFiles().filter((f) => f.path.normalize("NFC").startsWith(pre));
}

/** The note of that book: the file of its name, else one whose name differs only in spacing, case or NFD. */
export function findNote(app: App, e: ReadElement, title: string): TFile | null {
	const path = notePath(e.folder, title);
	if (!path) return null;
	const at = app.vault.getAbstractFileByPath(normalizePath(path));
	if (at instanceof TFile) return at;
	const key = bookKey(title);
	const folder = `${e.folder}/${READ_OUT}`.normalize("NFC");
	return filesIn(app, folder).find((f) => f.path.slice(0, f.path.lastIndexOf("/")).normalize("NFC") === folder && bookKey(f.path.slice(f.path.lastIndexOf("/") + 1, -3)) === key) ?? null;
}

export async function loadNotes(app: App, e: ReadElement): Promise<ReadBook[]> {
	const all = await Promise.all(filesIn(app, `${e.folder}/${READ_OUT}`).map(async (f) => parseBookNote(f.path, await app.vault.cachedRead(f))));
	return all.filter((b): b is ReadBook => !!b);
}

export async function loadReadLines(app: App, e: ReadElement): Promise<{ title: string; entry: ReadEntry }[]> {
	const all = await Promise.all(filesIn(app, `${e.folder}/${RECORD_DIR}`).map(async (f) => parseReadLines(await app.vault.cachedRead(f))));
	return all.flat();
}

async function makeFolder(app: App, path: string): Promise<void> {
	let cur = "";
	for (const part of path.slice(0, path.lastIndexOf("/")).split("/")) {
		cur = cur ? `${cur}/${part}` : part;
		if (!(app.vault.getAbstractFileByPath(cur) instanceof TFolder)) await app.vault.createFolder(cur);
	}
}

/**
 * The day into the book's note (a new note, a new entry on top, or that day's entry again) when it
 * has words, and its line into the element's record of the month. Returns the note's path ("" when
 * none was written). `was`: the title the day's line was written under before.
 */
export async function writeReading(app: App, e: ReadElement, r: Read, date: string, info: BookInfo | null, was = ""): Promise<string> {
	let path = "";
	if (hasNote(r)) {
		const f = findNote(app, e, r.title);
		if (f) {
			path = f.path;
			await app.vault.process(f, (text) => withEntry(text, r, date, info));
		} else {
			path = normalizePath(notePath(e.folder, r.title));
			if (!notePath(e.folder, r.title)) return "";
			await makeFolder(app, path);
			await app.vault.create(path, withEntry(null, r, date, info));
		}
	}
	// the wheel counts a day by its line in the element's record of the month
	const line = readRecordLine(path ? { ...r, note: path } : r);
	if (!line || !e.id) return path;
	const rec = normalizePath(recordPath(e, date.slice(0, 7)));
	const title = r.title.trim();
	const rf = app.vault.getAbstractFileByPath(rec);
	if (rf instanceof TFile) await app.vault.process(rf, (text) => (text.includes(line) ? text : upsertReadLine(text, date, line, title, was)));
	else {
		await makeFolder(app, rec);
		await app.vault.create(rec, upsertReadLine(recordSkeleton(e, date.slice(0, 7)), date, line, title, was));
	}
	return path;
}

/**
 * 「다 읽었어요」 (`date`) or taking it back ("") in the book's notes. False when the book has none:
 * a note is only made for words, so the caller keeps the day in the settings until there is one.
 */
export async function markFinished(app: App, e: ReadElement, key: string, date: string): Promise<boolean> {
	const notes = (await loadNotes(app, e)).filter((n) => n.key === key);
	// taking it back clears every note of the book; marking needs one
	for (const n of date ? notes.slice(0, 1) : notes) {
		const f = app.vault.getAbstractFileByPath(n.path);
		if (f instanceof TFile) await app.vault.process(f, (text) => withFinished(text, date));
	}
	return notes.length > 0;
}

/**
 * A finished book with no day and no note: its note is made. False when it cannot be (the title
 * names no file, or a file of that name is there already and is not this book's note).
 */
export async function createFinished(app: App, e: ReadElement, title: string, date: string, info: BookInfo | null): Promise<boolean> {
	const path = notePath(e.folder, title);
	if (!path || findNote(app, e, title)) return false;
	await makeFolder(app, normalizePath(path));
	await app.vault.create(normalizePath(path), finishedNote(title, date, info));
	return true;
}

/** The finished days kept in the settings, into the notes that exist by now (`moveKept`). */
export function moveFinished(app: App, notes: readonly { key: string; path: string }[], kept: Record<string, string>): Promise<Record<string, string> | null> {
	return moveKept(notes, kept, async (path, edit) => {
		const f = app.vault.getAbstractFileByPath(path);
		return f instanceof TFile ? app.vault.process(f, edit) : null;
	});
}
