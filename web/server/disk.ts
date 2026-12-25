/**
 * Writing in the vault: read, compare, write beside, swap. A file that says something else than the
 * change was made from is never written over (`changed`). One write at a time for a file.
 */

import { randomBytes } from "node:crypto";
import { lstat, mkdir, open, readFile, realpath, rename, unlink, writeFile } from "node:fs/promises";
import { basename, dirname, join, sep } from "node:path";

export class Changed extends Error {
	readonly now: string | null;
	constructor(now: string | null) {
		super("changed");
		this.now = now;
	}
}

/** A vault path as this program writes it: no way out of the vault, nothing hidden, one spelling. */
export function cleanPath(path: unknown): string {
	if (typeof path !== "string" || !path || path.length > 600 || path !== path.normalize("NFC") || /[\u0000-\u001f\\]/.test(path)) return "";
	return path.split("/").every((s) => s && !s.startsWith(".") && s === s.trim()) ? path : "";
}

export class Disk {
	readonly root: string;
	private readonly turns = new Map<string, Promise<unknown>>();
	constructor(root: string) {
		this.root = root;
	}

	/** The place on disk; throws when a link on the way leads out of the vault. */
	private async place(path: string): Promise<string> {
		const p = cleanPath(path);
		if (!p) throw new Error("bad path");
		const root = await realpath(this.root);
		const full = join(root, p);
		// the nearest folder that is there must be inside
		let dir = dirname(full);
		for (;;) {
			const real = await realpath(dir).catch(() => null);
			if (real) {
				if (real !== root && !real.startsWith(root + sep)) throw new Error("outside");
				break;
			}
			dir = dirname(dir);
		}
		const s = await lstat(full).catch(() => null);
		if (s && !s.isFile()) throw new Error("not a file");
		return full;
	}

	async read(path: string): Promise<string | null> {
		const full = await this.place(path);
		return readFile(full, "utf8").catch((e: NodeJS.ErrnoException) => {
			if (e.code === "ENOENT") return null;
			throw e;
		});
	}

	/** Change a file: `fn` gets what is there now and gives the new text (null or the same = leave it). Returns the text there after. */
	change(path: string, fn: (now: string | null) => string | null): Promise<string | null> {
		const last = this.turns.get(path) ?? Promise.resolve();
		const run = last.catch(() => undefined).then(() => this.write(path, fn));
		this.turns.set(path, run);
		void run.catch(() => undefined).finally(() => this.turns.get(path) === run && this.turns.delete(path));
		return run;
	}

	private async write(path: string, fn: (now: string | null) => string | null): Promise<string | null> {
		const full = await this.place(path);
		const before = await this.read(path);
		const after = fn(before);
		if (after === null || after === before) return before;
		if (before === null) {
			await mkdir(dirname(full), { recursive: true });
			// "wx": a file that came meanwhile is not written over
			await writeFile(full, after, { encoding: "utf8", flag: "wx" }).catch(async (e: NodeJS.ErrnoException) => {
				throw e.code === "EEXIST" ? new Changed(await this.read(path)) : e;
			});
			return after;
		}
		const temp = join(dirname(full), `.${basename(full).slice(0, 40)}.${randomBytes(4).toString("hex")}.tmp`);
		try {
			const h = await open(temp, "wx", (await lstat(full)).mode & 0o777);
			try {
				await h.writeFile(after, "utf8");
				await h.sync();
			} finally {
				await h.close();
			}
			// Obsidian, or the sync, may have written while the new text was put down
			const now = await this.read(path);
			if (now !== before) throw new Changed(now);
			await rename(temp, full);
		} catch (e) {
			await unlink(temp).catch(() => undefined);
			throw e;
		}
		return after;
	}
}
