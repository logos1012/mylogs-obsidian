/**
 * The files 영어 and 책 읽기 use, and nothing else: which ones the phone gets, which ones it may
 * change, and what a change may do. There is no way to name any other file.
 */

import { createHash } from "node:crypto";
import { DECKS, parseDeck } from "../../src/english/model.ts";
import { recordPath } from "../../src/flywheel/wheel.ts";
import { logPath, readWheel, type Wheel, wheelFile } from "../../src/flywheel/store.ts";
import type { FlywheelElement } from "../../src/flywheel/model.ts";
import { noteName, READ_ELEMENT, READ_OUT, readingElement } from "../../src/morning/do-model.ts";
import { parseLesson, parseRegistry, REGISTRY_FILE } from "../../src/morning/listen-model.ts";
import { parseFrontmatterText } from "../../src/pinboard/model.ts";
import { applySpan, type FileText, type Save } from "../shared/api.ts";
import { Changed, cleanPath, type Disk } from "./disk.ts";
import { keepEntries, keepLines } from "./guard.ts";

export const hashOf = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");

type Kind = "deck" | "record" | "registry" | "lesson" | "log" | "note" | "read-record";
/** A new file no longer than this; a change adds no more than this. */
const MOST = 200_000;

export interface Known {
	/** What the web wrote for the day (or began from), so it can be told from what Obsidian wrote. */
	get(date: string, path: string): string[];
	set(date: string, path: string, text: string): Promise<void>;
}

export class Steps {
	private readonly disk: Disk;
	private readonly root: () => string;
	private readonly known: Known;
	private readonly notesIn: (folder: string) => Promise<string[]>;
	/** `notesIn`: the Markdown files right in a folder (vault paths). */
	constructor(disk: Disk, flywheelRoot: () => string, known: Known, notesIn: (folder: string) => Promise<string[]>) {
		this.disk = disk;
		this.root = flywheelRoot;
		this.known = known;
		this.notesIn = notesIn;
	}

	private wheel(): Promise<Wheel> {
		return readWheel({ read: (p) => this.disk.read(p) }, this.root());
	}
	private english = (w: Wheel) => w.elements.find((e) => e.workspace === "english" && e.status !== "폐기" && e.folder) ?? null;
	private reading = (w: Wheel): Pick<FlywheelElement, "id" | "name" | "folder"> => readingElement(w.elements) ?? { id: "", name: "책 읽기", folder: READ_ELEMENT };

	/** The folder of the 영어 element, as the wheel says; "" when there is none. */
	async englishFolder(): Promise<string> {
		return this.english(await this.wheel())?.folder ?? "";
	}

	/** Path → what it is. Only files named here can be asked for. */
	private async allowed(date: string): Promise<{ all: Map<string, Kind | "">; reading: string }> {
		const w = await this.wheel();
		const all = new Map<string, Kind | "">([[wheelFile(w.root), ""], ...w.elements.map((e): [string, ""] => [e.hubPath, ""])]);
		const ym = date.slice(0, 7);
		all.set(logPath(w.root, ym), "log");
		const e = this.english(w);
		if (e) {
			for (const d of DECKS) all.set(`${e.folder}/${READ_OUT}/${d}.md`, "deck");
			all.set(recordPath(e, ym), "record");
			const list = `${e.folder}/${REGISTRY_FILE}`;
			all.set(list, "registry");
			for (const l of parseRegistry(await this.disk.read(list)).lessons) if (l.note.startsWith(`${e.folder}/${READ_OUT}/`) && cleanPath(l.note)) all.set(l.note, "lesson");
		}
		const r = this.reading(w);
		if (r.id) all.set(recordPath(r, ym), "read-record");
		for (const p of await this.notesIn(`${r.folder}/${READ_OUT}`)) if (!all.has(p)) all.set(p, "note");
		return { all, reading: `${r.folder}/${READ_OUT}` };
	}

	async files(date: string): Promise<FileText[]> {
		const { all } = await this.allowed(date);
		const out = await Promise.all(
			[...all].map(async ([path, kind]) => {
				const text = await this.disk.read(path).catch(() => null);
				// a note in that folder that is not a reading note is none of the web's business
				return text === null || (kind === "note" && !isReading(text)) ? null : { path, text };
			}),
		);
		return out.filter((x): x is FileText => !!x);
	}

	async one(path: string, date: string): Promise<string | null> {
		const { all, reading } = await this.allowed(date);
		if (!cleanPath(path) || !(all.has(path) || newNote(path, reading))) throw new Refused("path");
		const text = await this.disk.read(path);
		if (text !== null && !isKnownNote(all, path, text)) throw new Refused("path");
		return text;
	}

	/** Returns the text that is there now. Throws `Changed` when the file says something else than the change was made from. */
	async save(s: Save): Promise<string> {
		const { all, reading } = await this.allowed(s.date);
		const path = cleanPath(s.path);
		const kind = path ? all.get(path) || (newNote(path, reading) ? "note" : "") : "";
		if (!kind) throw new Refused("path");
		if (typeof s.put !== "string" || s.put.length > 2_000_000 || typeof s.base !== "string") throw new Refused("change");
		let mine = "";
		const now = await this.disk.change(path, (before) => {
			if ((before === null ? "" : hashOf(before)) !== s.base) throw new Changed(before);
			let after = applySpan(before ?? "", s);
			if (after === null) throw new Refused("change");
			const why = wrong(kind, before, after);
			if (why) throw new Refused(why);
			if (kind === "note") ({ text: after, mine } = keepEntries(before, after, s.date, this.known.get(s.date, path)));
			else if (kind === "read-record") ({ text: after, mine } = keepLines(before, after, s.date, this.known.get(s.date, path)));
			return after;
		});
		if (mine) await this.known.set(s.date, path, mine);
		return now ?? "";
	}
}

export class Refused extends Error {}

const isReading = (text: string) => parseFrontmatterText(text).data.type === "reading-note";
const isKnownNote = (all: Map<string, Kind | "">, path: string, text: string) => (all.has(path) && all.get(path) !== "note") || isReading(text);
/** A book's note the way the step names it, right in the reading folder. */
function newNote(path: string, folder: string): boolean {
	if (!path.startsWith(`${folder}/`) || !path.endsWith(".md")) return false;
	const name = path.slice(folder.length + 1, -3);
	return !!name && noteName(name) === name;
}

/** A change these steps never make: "" when it is fine. */
export function wrong(kind: Kind, before: string | null, after: string): string {
	if (after.length > (before?.length ?? 0) + MOST) return "too long";
	if (before && after.length < before.length * 0.5 && before.length > 400) return "too much gone";
	const type = parseFrontmatterText(after).data.type;
	const was = before === null ? undefined : parseFrontmatterText(before).data.type;
	if (before !== null && type !== was) return "type";
	if (kind === "note") return type === "reading-note" ? "" : "type";
	if (kind === "deck") {
		const ids = new Set(parseDeck("내 말", after).map((c) => c.id));
		return parseDeck("내 말", before).every((c) => ids.has(c.id)) ? "" : "cards gone";
	}
	if (kind === "registry") {
		const a = parseRegistry(before);
		const b = parseRegistry(after);
		return a.lessons.length <= b.lessons.length && a.queue.every((q) => b.queue.includes(q)) ? "" : "list";
	}
	if (kind === "lesson") {
		const a = parseLesson(before);
		const b = parseLesson(after);
		return before !== null && a && b && a.sentences.length === b.sentences.length && a.audio === b.audio ? "" : "lesson";
	}
	return "";
}
