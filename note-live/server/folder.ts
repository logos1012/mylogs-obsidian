/** The folder of the notes, and all that may be done in it. Shared by the server and the `note` command. */

import { createHash } from "node:crypto";
import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { Changed, cleanPath, Disk } from "../../web/server/disk.ts";
import { bodyOf, freshNote, isEmpty, keepName, readNote, setView, touch, type View, withBody } from "../shared/outline.ts";
import { before, type Versions } from "./history.ts";

export const NOW = "지금 노트.md";
export const KEPT = "보관";
export const revOf = (text: string | null): string => (text === null ? "" : createHash("sha256").update(text).digest("hex").slice(0, 16));
export { Changed };

export interface Kept {
	name: string;
	title: string;
	at: number;
}

export class Folder {
	readonly root: string;
	private readonly disk: Disk;
	constructor(root: string) {
		this.root = root;
		this.disk = new Disk(root);
	}
	now = (): Promise<string | null> => this.disk.read(NOW);

	/** The whole text, when the file still is what the writer saw (`base` null: whatever is there). */
	write(text: string, base: string | null): Promise<string | null> {
		return this.disk.change(NOW, (now) => {
			if (base !== null && revOf(now) !== base) throw new Changed(now);
			return text;
		});
	}
	view = (view: View): Promise<string | null> => this.disk.change(NOW, (now) => (now === null ? freshNote("", view, new Date()) : readNote(now).view === view ? now : setView(now, view)));
	back(v: Versions): Promise<string | null> {
		return this.disk.change(NOW, (now) => {
			const body = before(v, now);
			return body === null ? now : withBody(now ?? "", body, new Date());
		});
	}
	redo(v: Versions): Promise<string | null> {
		return this.disk.change(NOW, (now) => (now !== null && v.undone.length && bodyOf(now) === v.past[v.past.length - 1] ? withBody(now, v.undone[v.undone.length - 1], new Date()) : now));
	}

	/** A copy into 보관; the same words are not put there twice. Returns the name, "" when there is nothing to keep. */
	async keep(text: string | null): Promise<string> {
		if (text === null || isEmpty(text)) return "";
		const at = new Date();
		for (let n = 1; n < 100; n++) {
			const name = keepName(text, at, n);
			const there = await this.disk.read(`${KEPT}/${name}`);
			if (there !== null && bodyOf(there) === bodyOf(text)) return name;
			if (there !== null) continue;
			await this.disk.change(`${KEPT}/${name}`, (now) => {
				if (now !== null) throw new Changed(now);
				return text.endsWith("\n") ? text : `${text}\n`;
			});
			return name;
		}
		throw new Error("names");
	}
	/** Keep the running note, then put another in its place. */
	private async replace(next: (now: string | null) => string): Promise<{ kept: string }> {
		const text = await this.now();
		const kept = await this.keep(text);
		await this.disk.change(NOW, (now) => {
			if (now !== text) throw new Changed(now);
			return next(now);
		});
		return { kept };
	}
	fresh = (title: string): Promise<{ kept: string }> => this.replace((now) => freshNote(title, now === null ? "구조" : readNote(now).view, new Date()));
	async open(name: string): Promise<{ kept: string }> {
		const text = await this.readKept(name);
		if (text === null) throw new Error("none");
		return this.replace(() => touch(text, new Date()));
	}

	readKept(name: string): Promise<string | null> {
		if (name.includes("/") || !name.endsWith(".md") || !cleanPath(name)) throw new Error("bad path");
		return this.disk.read(`${KEPT}/${name}`);
	}
	async list(): Promise<Kept[]> {
		const dir = join(this.root, KEPT);
		const names = await readdir(dir).catch(() => [] as string[]);
		const out: Kept[] = [];
		for (const raw of names) {
			const name = raw.normalize("NFC");
			if (!name.endsWith(".md") || !cleanPath(name)) continue;
			const s = await stat(join(dir, raw)).catch(() => null);
			if (s?.isFile()) out.push({ name, title: name.replace(/\.md$/, ""), at: s.mtimeMs });
		}
		return out.sort((a, b) => b.at - a.at).slice(0, 200);
	}
}
