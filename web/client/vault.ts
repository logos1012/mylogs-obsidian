/**
 * The few vault files of 영어 and 책 읽기, on the phone. Reading is from what the server gave;
 * a change is sent as the one span that differs, with the hash of the text it was made from. When the
 * file says something else by then, the change is made again from what is there now.
 */

import { type FileText, spanOf } from "../shared/api.ts";
import { call, NO_REACH } from "./net.ts";
import { normalizePath, type TAbstractFile, TFile, TFolder } from "./obsidian.ts";

export async function hashOf(text: string): Promise<string> {
	const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
	return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
}
const TRIES = 4;

export class WebVault {
	private readonly texts = new Map<string, string>();
	private readonly made = new Set<string>();
	private turn: Promise<unknown> = Promise.resolve();
	private readonly date: () => string;
	constructor(files: FileText[], date: () => string) {
		this.date = date;
		this.take(files);
	}
	take(files: FileText[]): void {
		for (const f of files) this.texts.set(f.path, f.text);
	}

	getAbstractFileByPath(path: string): TAbstractFile | null {
		const p = normalizePath(path);
		if (this.texts.has(p)) return new TFile(p);
		if (this.made.has(p) || [...this.texts.keys()].some((k) => k.startsWith(`${p}/`))) return new TFolder(p);
		return null;
	}
	getMarkdownFiles(): TFile[] {
		return [...this.texts.keys()].map((p) => new TFile(p));
	}
	async cachedRead(f: TFile): Promise<string> {
		const t = this.texts.get(f.path);
		if (t === undefined) throw new Error(`no file: ${f.path}`);
		return t;
	}
	/** What is there now. */
	async read(f: TFile): Promise<string> {
		const r = await call<{ text: string | null }>("/api/read", { path: f.path, date: this.date() });
		if (r.status !== 200 || typeof r.body.text !== "string") throw new Error(r.status ? `읽지 못했어요 (${r.status})` : NO_REACH);
		this.texts.set(f.path, r.body.text);
		return r.body.text;
	}
	/** The server makes the folders a new file needs. */
	async createFolder(path: string): Promise<void> {
		this.made.add(normalizePath(path));
	}
	async create(path: string, text: string): Promise<TFile> {
		const p = normalizePath(path);
		const r = await this.send(p, null, text);
		if (r.status === 409) {
			if (typeof r.body.text === "string") this.texts.set(p, r.body.text);
			throw new Error("File already exists.");
		}
		this.done(p, r);
		return new TFile(p);
	}
	process(f: TFile, fn: (text: string) => string): Promise<string> {
		const run = this.turn.catch(() => undefined).then(async () => {
			for (let i = 0; i < TRIES; i++) {
				const before = await this.cachedRead(f);
				const after = fn(before);
				if (after === before) {
					// "nothing to change" is only true of what is there now
					if (i || (await this.read(f)) === before) return before;
					continue;
				}
				const r = await this.send(f.path, before, after);
				if (r.status !== 409) return this.done(f.path, r);
				if (typeof r.body.text !== "string") break;
				this.texts.set(f.path, r.body.text);
			}
			throw new Error("파일이 계속 바뀌고 있어요. 잠시 뒤에 다시 해 주세요.");
		});
		this.turn = run;
		return run;
	}
	private async send(path: string, before: string | null, after: string) {
		return call<{ text: string | null }>("/api/save", { path, base: before === null ? "" : await hashOf(before), ...spanOf(before ?? "", after), date: this.date() });
	}
	private done(path: string, r: { status: number; body: { text: string | null } }): string {
		if (r.status !== 200 || typeof r.body.text !== "string") throw new Error(r.status ? `저장하지 못했어요 (${r.status})` : NO_REACH);
		this.texts.set(path, r.body.text);
		return r.body.text;
	}
}
