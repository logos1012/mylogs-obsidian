/**
 * 글쓰기 주제 — vault reads and writes of `{요소}/99 작업실/주제 기록.md` (prompt-model.ts).
 * Every change goes through `vault.process` (read → change → write) so a sync in between is not lost.
 */

import { normalizePath, TFile, TFolder, type App } from "obsidian";
import type { FlywheelElement } from "../flywheel/model.ts";
import { generatePrompt } from "./prompt-bank.ts";
import { dayMapText, emptyRecord, findDay, mapFileName, newDay, parseRecord, PROMPTS_FILE, type PromptDay, type PromptNote, type PromptRecord, type QueuedPrompt, recentTopics, serializeRecord, stampSec } from "./prompt-model.ts";
import { createPiece, mapsDir } from "./store.ts";

export const recordPath = (e: FlywheelElement) => normalizePath(`${e.folder}/${PROMPTS_FILE}`);

export async function loadRecord(app: App, e: FlywheelElement): Promise<PromptRecord> {
	const f = app.vault.getAbstractFileByPath(recordPath(e));
	return f instanceof TFile ? parseRecord(await app.vault.read(f)) : emptyRecord();
}

async function ensureFolder(app: App, path: string): Promise<void> {
	let cur = "";
	for (const p of normalizePath(path).split("/")) {
		cur = cur ? `${cur}/${p}` : p;
		const f = app.vault.getAbstractFileByPath(cur);
		if (f instanceof TFolder) continue;
		if (f) throw new Error(`폴더 자리에 파일이 있어요: ${cur}`);
		await app.vault.createFolder(cur);
	}
}

/** Read, change, write. `fn` returns false to leave the file alone. */
export async function updateRecord(app: App, e: FlywheelElement, fn: (rec: PromptRecord) => boolean | void): Promise<PromptRecord> {
	const path = recordPath(e);
	let f = app.vault.getAbstractFileByPath(path);
	if (!(f instanceof TFile)) {
		const rec = emptyRecord();
		if (fn(rec) === false) return rec;
		await ensureFolder(app, path.slice(0, path.lastIndexOf("/")));
		f = app.vault.getAbstractFileByPath(path);
		if (!(f instanceof TFile)) {
			await app.vault.create(path, serializeRecord(rec, new Date()));
			return rec;
		}
	}
	let out = emptyRecord();
	await app.vault.process(f as TFile, (text) => {
		const rec = parseRecord(text);
		out = rec;
		return fn(rec) === false ? text : serializeRecord(rec, new Date());
	});
	return out;
}

/** The next topic: the AI queue first, else the built-in generator. */
function nextTopic(rec: PromptRecord, seed: string, notGenre?: PromptDay["genre"]): PromptDay {
	const q = rec.queue.shift();
	if (q) return newDay("", q.topic, q.genre, "ai");
	const g = generatePrompt(seed, recentTopics(rec), notGenre);
	return newDay("", g.topic, g.genre, "builtin");
}

/** Today's topic, given (and written down) the first time the day is opened. */
export async function ensureDay(app: App, e: FlywheelElement, date: string): Promise<PromptRecord> {
	return updateRecord(app, e, (rec) => {
		if (findDay(rec, date)) return false;
		const d = nextTopic(rec, date);
		d.date = date;
		rec.days.unshift(d);
		return true;
	});
}

/** The day's one swap: a new topic (of another kind when it comes from the generator). */
export async function swapDay(app: App, e: FlywheelElement, date: string): Promise<PromptRecord> {
	return updateRecord(app, e, (rec) => {
		const d = findDay(rec, date);
		if (!d || d.swapped || d.writeStart || d.done) return false;
		const n = nextTopic(rec, `${date}#2`, d.genre);
		d.swapped = d.topic;
		d.topic = n.topic;
		d.genre = n.genre;
		d.source = n.source;
		d.notes = [];
		d.prepStart = "";
		// The map drawn for the old topic stays in 서재 「마인드맵」; the new topic gets its own.
		d.map = "";
		return true;
	});
}

export async function startPrep(app: App, e: FlywheelElement, date: string, now = new Date()): Promise<PromptRecord> {
	return updateRecord(app, e, (rec) => {
		const d = findDay(rec, date);
		if (!d || d.prepStart) return false;
		d.prepStart = stampSec(now);
		return true;
	});
}

export async function saveNotes(app: App, e: FlywheelElement, date: string, notes: PromptNote[]): Promise<PromptRecord> {
	return updateRecord(app, e, (rec) => {
		const d = findDay(rec, date);
		if (!d) return false;
		const same = JSON.stringify(d.notes.filter((n) => n.text.trim())) === JSON.stringify(notes.filter((n) => n.text.trim()));
		if (same) return false;
		d.notes = notes;
		return true;
	});
}

/** Start writing: a new piece answering the topic (or the one already made). Returns its path. */
export async function startWriting(app: App, e: FlywheelElement, date: string, now = new Date()): Promise<string> {
	const rec = await loadRecord(app, e);
	const d = findDay(rec, date);
	if (!d) throw new Error("오늘 주제를 찾지 못했어요.");
	if (d.piece) {
		const f = app.metadataCache.getFirstLinkpathDest(d.piece, recordPath(e));
		if (f) return f.path;
	}
	const path = await createPiece(app, e, now, { topic: d.topic, date });
	await updateRecord(app, e, (r) => {
		const x = findDay(r, date);
		if (!x) return false;
		if (!x.writeStart) x.writeStart = stampSec(now);
		x.piece = path.replace(/\.md$/, "");
		return true;
	});
	return path;
}

export async function finishDay(app: App, e: FlywheelElement, date: string, now = new Date()): Promise<PromptRecord> {
	return updateRecord(app, e, (rec) => {
		const d = findDay(rec, date);
		if (!d || d.done) return false;
		d.done = stampSec(now);
		return true;
	});
}

export async function setTimes(app: App, e: FlywheelElement, prepMin: number, writeMin: number): Promise<PromptRecord> {
	return updateRecord(app, e, (rec) => {
		rec.prepMin = prepMin;
		rec.writeMin = writeMin;
		return true;
	});
}

export async function addQueue(app: App, e: FlywheelElement, items: QueuedPrompt[]): Promise<PromptRecord> {
	return updateRecord(app, e, (rec) => {
		const have = new Set([...rec.queue.map((q) => q.topic), ...recentTopics(rec, 400)]);
		const add = items.filter((q) => !have.has(q.topic));
		if (!add.length) return false;
		rec.queue.push(...add);
		return true;
	});
}

export async function dropQueued(app: App, e: FlywheelElement, topic: string): Promise<PromptRecord> {
	return updateRecord(app, e, (rec) => {
		const i = rec.queue.findIndex((q) => q.topic === topic);
		if (i < 0) return false;
		rec.queue.splice(i, 1);
		return true;
	});
}

/** The piece file of a day, if it still exists. */
export function pieceOf(app: App, e: FlywheelElement, d: PromptDay): TFile | null {
	if (!d.piece) return null;
	return app.metadataCache.getFirstLinkpathDest(d.piece, recordPath(e));
}

/** The day's mind map, if it still exists. A broken link falls back to the map that says it is this day's. */
export function mapOf(app: App, e: FlywheelElement, d: PromptDay): TFile | null {
	if (d.map) {
		const f = app.metadataCache.getFirstLinkpathDest(d.map, recordPath(e));
		if (f) return f;
	}
	const dir = mapsDir(e) + "/";
	for (const f of app.vault.getMarkdownFiles()) {
		if (!f.path.startsWith(dir)) continue;
		const fm = app.metadataCache.getFileCache(f)?.frontmatter;
		if (fm && String(fm["prompt_date"] ?? "") === d.date && String(fm["prompt"] ?? "").trim() === d.topic.trim()) return f;
	}
	return null;
}

/** The day's mind map: the one already drawn, or a new one with the topic in the center. Returns its path. */
export async function ensureDayMap(app: App, e: FlywheelElement, date: string, now = new Date()): Promise<string> {
	const rec = await loadRecord(app, e);
	const d = findDay(rec, date);
	if (!d) throw new Error("오늘 주제를 찾지 못했어요.");
	let file = mapOf(app, e, d);
	if (!file) {
		const dir = mapsDir(e);
		await ensureFolder(app, dir);
		const base = mapFileName(d);
		let path = normalizePath(`${dir}/${base}.md`);
		for (let n = 2; app.vault.getAbstractFileByPath(path); n++) path = normalizePath(`${dir}/${base} ${n}.md`);
		file = await app.vault.create(path, dayMapText(d, now));
	}
	const link = file.path.replace(/\.md$/, "");
	if (d.map !== link)
		await updateRecord(app, e, (r) => {
			const x = findDay(r, date);
			if (!x || x.map === link) return false;
			x.map = link;
			return true;
		});
	return file.path;
}
