/**
 * 「이미지」: the running note as one hand-drawn sheet, drawn by Higgsfield (credits) or by Claude in code
 * (sketch.ts). Only when a button is pressed: this is where words of a note leave this Mac.
 * No sheet is ever deleted here. The pictures stay in `data/pictures/`, outside the vault, and are served by this app only.
 */

import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { How, Picture, Pictures } from "../shared/api.ts";
import { bodyOf, type Item, NO_TITLE, readNote } from "../shared/outline.ts";
import { sheetOf, sketch } from "./sketch.ts";

const MODEL = "nano_banana_3";
const PARAMS = ["--aspect_ratio", "3:4", "--resolution", "2k", "--output_format", "jpg"];
/** What one sheet costs with these parameters (`higgsfield generate cost`). */
const COST = 0.75;
const MOST_WORDS = 3000;
const WAIT_MS = 5 * 60_000;

/** Words that are not to leave this Mac, and what is sent in their place (`hide` in config.json). */
export type Hide = Record<string, string>;

/** The lines of the note that are sent: title and tree. 「말한 그대로」 is never sent. */
export function wordsOf(text: string, hide: Hide = {}): string {
	const note = readNote(text);
	const out = note.title === NO_TITLE ? [] : [note.title];
	const put = (items: readonly Item[], depth: number) => {
		for (const i of items) {
			out.push(`${"  ".repeat(depth)}- ${i.done ? "(완료) " : ""}${i.text.replace(/\s*\n\s*/g, " ")}`);
			put(i.children, depth + 1);
		}
	};
	put(note.items, 0);
	let words = out.join("\n").replace(/!?\[\[(?:[^\]|]*\|)?([^\]]+)\]\]/g, "$1").replace(/!?\[([^\]]+)\]\([^)\s]*\)/g, "$1").replace(/\*\*|==|`/g, "");
	for (const [from, to] of Object.entries(hide).sort((a, b) => b[0].length - a[0].length)) if (from) words = words.replaceAll(from, to);
	return words;
}

export const promptOf = (words: string): string => `A single hand-drawn visual summary sheet (sketchnote) on off-white drawing paper with subtle grain, portrait. Dark graphite pencil, loose double strokes, boxes drawn twice by hand, curved pencil arrows between related parts, a few simple pencil doodles that fit the words, and bright yellow highlighter on the title and on the most important item only. No other colours. Clear reading order from top to bottom, generous empty space, nothing cut off at the edges.

All writing is Korean in neat, clearly legible handwriting. Use only the lines between the marks below: the first line is the title, the indentation shows what belongs to what. Copy every number, time, unit and name exactly, character by character. Put each line in once. Do not add, translate, explain or invent any text, number, date, name or advice.

<<<
${words}
>>>`;

/** The address of the picture in what the command printed, whatever the shape around it. */
export function resultOf(printed: string): string {
	const all = printed.match(/https:\/\/[^\s"'<>\\]+/g) ?? [];
	return all.find((u) => /\.(jpe?g|png|webp)(\?|$)/i.test(u)) ?? "";
}

const idOf = (text: string) => createHash("sha256").update(bodyOf(text)).digest("hex").slice(0, 16);
const NAME = /^\d{13}-[0-9a-f]{16}\.(jpg|svg)$/;

export class Studio {
	private readonly dir: string;
	private readonly command: string;
	/** The file that is there once someone logged in and chose who pays; "" = not looked at. */
	private readonly login: string;
	private readonly claude: string;
	private readonly font: string;
	private readonly hide: Hide;
	private busy: How | "" = "";
	private error = "";
	private readonly changed: () => void;
	/** Bodies seen before (the history of the running note): tells which note an older sheet belongs to. */
	private readonly past: () => readonly string[];
	private titles: Record<string, string> | null = null;
	constructor(o: { past?: () => readonly string[]; data: string; command: string; login?: string; claude?: string; font?: string; hide?: Hide; changed: () => void }) {
		this.dir = join(o.data, "pictures");
		this.command = o.command;
		this.login = o.login ?? "";
		this.claude = o.claude ?? "";
		this.font = o.font ?? "";
		this.hide = o.hide ?? {};
		this.changed = o.changed;
		this.past = o.past ?? (() => []);
	}
	/** The title a sheet's note had when it was drawn, by the id in the name of the sheet. */
	private async titled(): Promise<Record<string, string>> {
		this.titles ??= await readFile(join(this.dir, "titles.json"), "utf8")
			.then((t) => JSON.parse(t) as Record<string, string>)
			.catch(() => ({}));
		const out = { ...this.titles };
		for (const body of this.past()) out[idOf(body)] ??= readNote(body).title;
		return out;
	}
	private async remember(id: string, title: string): Promise<void> {
		// what the history still knows is written down with it, before it is forgotten there
		const names = await this.names();
		const all = await this.titled();
		this.titles = Object.fromEntries(Object.entries({ ...all, [id]: title }).filter(([k]) => k === id || names.some((n) => n.slice(14, 30) === k)));
		await mkdir(this.dir, { recursive: true, mode: 0o700 });
		const file = join(this.dir, "titles.json");
		await writeFile(`${file}.part`, JSON.stringify(this.titles), { mode: 0o600 });
		await rename(`${file}.part`, file);
	}
	/** Which sheets are of the note with this text, the newest first. */
	async finder(): Promise<(text: string) => string[]> {
		const names = await this.names();
		const titles = await this.titled();
		return (text) => {
			const id = idOf(text);
			const title = readNote(text).title;
			return names.filter((n) => n.slice(14, 30) === id || (title !== NO_TITLE && titles[n.slice(14, 30)] === title));
		};
	}
	private names = async (): Promise<string[]> => (await readdir(this.dir).catch(() => [] as string[])).filter((n) => NAME.test(n)).sort().reverse();

	async state(text: string | null): Promise<Pictures> {
		const names = await this.names();
		const now = text === null ? "" : idOf(text);
		const mine = new Set(text === null ? [] : (await this.finder())(text));
		const pictures: Picture[] = names.map((name) => ({ how: name.endsWith("svg") ? "code" : "higgsfield", name, at: Number(name.slice(0, 13)), same: name.slice(14, 30) === now, mine: mine.has(name) }));
		return { ready: existsSync(this.command) && (!this.login || existsSync(this.login)), code: !!this.claude && existsSync(this.claude), busy: this.busy, error: this.error, cost: COST, pictures };
	}
	async read(name: string): Promise<Buffer | null> {
		if (!NAME.test(name)) return null;
		const bytes = await readFile(join(this.dir, name)).catch(() => null);
		if (!bytes || !name.endsWith(".svg")) return bytes;
		const s = JSON.parse(bytes.toString("utf8")) as { inner: string; height: number };
		// a picture may not fetch anything: the font goes in with it
		return Buffer.from(sheetOf(s.inner, s.height, this.font ? (await readFile(this.font)).toString("base64") : ""));
	}

	/** Starts one sheet and comes back at once; false when one is being drawn or there is nothing to draw. */
	start(text: string, how: How): boolean {
		const words = wordsOf(text, how === "code" ? {} : this.hide);
		if (this.busy || !words.trim() || words.length > MOST_WORDS) return false;
		this.busy = how;
		this.error = "";
		this.changed();
		const id = idOf(text);
		void this.remember(id, readNote(text).title)
			.catch(() => undefined)
			.then(() => (how === "code" ? this.code(words, id) : this.draw(words, id)))
			.catch((e: unknown) => {
				this.error = e instanceof Failed ? e.why : "failed";
				console.error(`picture ${this.error}`);
			})
			.finally(() => {
				this.busy = "";
				this.changed();
			});
		return true;
	}
	private async code(words: string, id: string): Promise<void> {
		const s = await sketch(this.claude, join(this.dir, "../sketch"), words).catch((e: Error) => {
			throw new Failed(["words", "claude-login"].includes(e.message) ? e.message : "failed");
		});
		await this.put(Buffer.from(JSON.stringify(s)), id, "svg");
	}
	private async draw(words: string, id: string): Promise<void> {
		const printed = await new Promise<string>((ok, no) => {
			execFile(this.command, ["generate", "create", MODEL, "--prompt", promptOf(words), ...PARAMS, "--wait", "--wait-timeout", "4m", "--json"], { timeout: WAIT_MS, maxBuffer: 4_000_000 }, (e, out, err) => {
				if (!e) return ok(out);
				// only the kind of failure: the words of the note are in the arguments
				const said = `${out}\n${err}`;
				no(new Failed(/log(ged)? ?in|auth|session|workspace|unauthori[sz]ed|401|token/i.test(said) ? "login" : /credit|insufficient|402/i.test(said) ? "credits" : "failed"));
			});
		});
		const url = resultOf(printed);
		if (!url) throw new Failed("failed");
		const r = await fetch(url, { signal: AbortSignal.timeout(60_000) });
		if (!r.ok) throw new Failed("failed");
		const bytes = Buffer.from(await r.arrayBuffer());
		if (bytes.length < 1000 || bytes.length > 40_000_000 || bytes.readUInt16BE(0) !== 0xffd8) throw new Failed("failed");
		await this.put(bytes, id, "jpg");
	}
	private async put(bytes: Buffer, id: string, kind: "jpg" | "svg"): Promise<void> {
		await mkdir(this.dir, { recursive: true, mode: 0o700 });
		const name = `${Date.now()}-${id}.${kind}`;
		await writeFile(join(this.dir, `${name}.part`), bytes, { mode: 0o600 });
		await rename(join(this.dir, `${name}.part`), join(this.dir, name));
	}
}
class Failed extends Error {
	readonly why: Pictures["error"];
	constructor(why: Pictures["error"]) {
		super(why);
		this.why = why;
	}
}
