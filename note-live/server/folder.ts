/** The folder of the notes, and all that may be done in it. Shared by the server and the `note` command. */

import { createHash, randomBytes } from "node:crypto";
import { mkdir, readdir, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Changed, cleanPath, Disk } from "../../web/server/disk.ts";
import { bodyOf, freshNote, isEmpty, keepName, linkOf, readNote, sameNote, setLink, setView, touch, type View, withBody } from "../shared/outline.ts";
import { before, type Versions } from "./history.ts";

export const NOW = "지금 노트.md";
export const KEPT = "보관";
export const revOf = (text: string | null): string => (text === null ? "" : createHash("sha256").update(text).digest("hex").slice(0, 16));
const markOf = (text: string): string => revOf(bodyOf(text));
const plain = (text: string): string => setLink(text, null).replace(/\n*$/, "\n");
/** The running note is what became of this kept file, and the file still says what it said then. */
export function goesOn(now: string, name: string, there: string): boolean {
	const link = linkOf(now);
	return link?.name === name && (bodyOf(there) === bodyOf(now) || (link.mark === markOf(there) && sameNote(now, there)));
}
export { Changed };

export interface Kept {
	name: string;
	title: string;
	at: number;
}

export class Folder {
	readonly root: string;
	private readonly disk: Disk;
	private readonly before: string;
	constructor(root: string, data: string) {
		this.root = root;
		this.before = join(data, "kept-before");
		this.disk = new Disk(root);
	}
	now = (): Promise<string | null> => this.disk.read(NOW);

	/** The whole text, when the file still is what the writer saw (`base` null: whatever is there). */
	write(text: string, base: string | null): Promise<string | null> {
		return this.disk.change(NOW, (now) => {
			if (base !== null && revOf(now) !== base) throw new Changed(now);
			// who writes the whole file may have left the line out, or have an older one
			const link = linkOf(now);
			return now !== null && link && !isEmpty(text) ? setLink(text, sameNote(now, text) ? link : null) : text;
		});
	}
	view = (view: View): Promise<string | null> => this.disk.change(NOW, (now) => (now === null ? freshNote("", view, new Date()) : readNote(now).view === view ? now : setView(now, view)));
	async back(v: Versions): Promise<string | null> {
		await this.disk.change(NOW, (now) => {
			const body = before(v, now);
			return body === null ? now : withBody(now ?? "", body, new Date());
		});
		return this.tieAgain();
	}
	async redo(v: Versions): Promise<string | null> {
		await this.disk.change(NOW, (now) => (now !== null && v.undone.length && bodyOf(now) === v.past[v.past.length - 1] ? withBody(now, v.undone[v.undone.length - 1], new Date()) : now));
		return this.tieAgain();
	}

	/** The kept file with just these words; "" = none. */
	private async twin(text: string): Promise<string> {
		const body = bodyOf(text);
		for (const k of await this.list()) {
			const there = await this.readKept(k.name).catch(() => null);
			if (there !== null && bodyOf(there) === body) return k.name;
		}
		return "";
	}
	/** A text into 보관 as a file of its own; no file that is there is written over. Returns the name, "" when there is nothing to keep. */
	async aside(text: string | null): Promise<string> {
		if (text === null || isEmpty(text)) return "";
		const had = await this.twin(text);
		if (had) return had;
		const at = new Date();
		for (let n = 1; n < 100; n++) {
			const name = keepName(text, at, n);
			if ((await this.disk.read(`${KEPT}/${name}`)) !== null) continue;
			await this.disk.change(`${KEPT}/${name}`, (now) => {
				if (now !== null) throw new Changed(now);
				return plain(text);
			});
			return name;
		}
		throw new Error("names");
	}
	/** The running note into 보관: into the file it came from, or a new one, which it goes on from then on. */
	async keep(): Promise<string> {
		const text = await this.now();
		if (text === null || isEmpty(text)) return "";
		const link = linkOf(text);
		const there = link ? await this.readKept(link.name).catch(() => null) : null;
		let name = "";
		if (link && there !== null && goesOn(text, link.name, there)) {
			name = link.name;
			if (bodyOf(there) !== bodyOf(text)) {
				await this.spare(name, there);
				await this.disk.change(`${KEPT}/${name}`, (now) => {
					if (now !== there) throw new Changed(now);
					return plain(text);
				});
			}
		}
		name ||= await this.aside(text);
		await this.tie(text, name);
		return name;
	}
	/** What a kept file said before it is written over, outside the vault. Nothing is written over without it. */
	private async spare(name: string, text: string): Promise<void> {
		await mkdir(this.before, { recursive: true, mode: 0o700 });
		await writeFile(join(this.before, `${Date.now()}-${randomBytes(2).toString("hex")} ${name}`.slice(0, 120)), text, { mode: 0o600, flag: "wx" });
	}
	/** Write down which file the running note goes on from. Its words may have grown since `text`. */
	private async tie(text: string, name: string): Promise<void> {
		const link = { name, mark: markOf(text) };
		for (let i = 0; ; i++) {
			try {
				await this.disk.change(NOW, (now) => (now !== null && !isEmpty(now) && sameNote(now, text) ? setLink(now, link) : now));
				return;
			} catch (e) {
				if (!(e instanceof Changed) || i > 4) throw e;
			}
		}
	}
	/** After a step back or forward the words may be those of another note. */
	private async tieAgain(): Promise<string | null> {
		const text = await this.now();
		if (text === null) return null;
		const link = linkOf(text);
		const there = link ? await this.readKept(link.name).catch(() => null) : null;
		if (link && there !== null && bodyOf(there) === bodyOf(text)) return text;
		const twin = isEmpty(text) ? "" : await this.twin(text);
		if (!twin && link && there !== null && goesOn(text, link.name, there)) return text;
		return this.disk.change(NOW, (now) => (now === text ? setLink(text, twin ? { name: twin, mark: markOf(text) } : null) : now));
	}
	/** A note that was emptied by hand is another note from here on. */
	async untie(): Promise<void> {
		await this.disk.change(NOW, (now) => (now?.trim() && isEmpty(now) ? setLink(now, null) : now));
	}
	/** Keep the running note, then put another in its place. */
	private async replace(next: (now: string | null) => Promise<string>): Promise<{ kept: string }> {
		const kept = await this.keep();
		const text = await this.now();
		// something was said while it was kept: that is not lost, and nothing is replaced
		if (text !== null && !isEmpty(text) && bodyOf((await this.readKept(kept || "-.md")) ?? "") !== bodyOf(text)) throw new Changed(text);
		const other = await next(text);
		await this.disk.change(NOW, (now) => {
			if (now !== text) throw new Changed(now);
			return other;
		});
		return { kept };
	}
	fresh = (title: string): Promise<{ kept: string }> => this.replace(async (now) => freshNote(title, now === null ? "구조" : readNote(now).view, new Date()));
	/** Go on with a kept note: its file stays, and is written again when the note is kept. */
	open = (name: string): Promise<{ kept: string }> =>
		this.replace(async () => {
			// read after the running note was kept: it may be this very file
			const text = await this.readKept(name);
			if (text === null) throw new Error("none");
			return setLink(touch(text, new Date()), { name, mark: markOf(text) });
		});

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
