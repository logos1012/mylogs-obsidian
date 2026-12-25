/**
 * What the plugin's readers need from `obsidian`, over a plain folder. The build puts this file in
 * the place of the `obsidian` module for the server (`../build.mjs`), so the readers of `src/` run
 * here unchanged. Reading only: every write of the web goes through `./files.ts`.
 */

import { existsSync, readFileSync, statSync } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import momentLib from "moment";
import { parseFrontmatterText } from "../../src/pinboard/model.ts";

export const moment = momentLib;

export const normalizePath = (p: string) =>
	p
		.replace(/[\u00A0\u202F]/g, " ")
		.replace(/\\/g, "/")
		.replace(/\/{2,}/g, "/")
		.replace(/^\/+|\/+$/g, "")
		.normalize("NFC") || "/";

export class TAbstractFile {
	readonly path: string;
	readonly name: string;
	readonly real: string;
	parent: TFolder | null = null;
	constructor(path: string, real: string) {
		this.path = path;
		this.real = real;
		this.name = path.slice(path.lastIndexOf("/") + 1);
	}
}
export class TFile extends TAbstractFile {
	get extension(): string {
		const i = this.name.lastIndexOf(".");
		return i > 0 ? this.name.slice(i + 1) : "";
	}
	get basename(): string {
		const i = this.name.lastIndexOf(".");
		return i > 0 ? this.name.slice(0, i) : this.name;
	}
	get stat(): { mtime: number; ctime: number; size: number } {
		try {
			const s = statSync(this.real);
			return { mtime: s.mtimeMs, ctime: s.ctimeMs, size: s.size };
		} catch {
			return { mtime: 0, ctime: 0, size: 0 };
		}
	}
}
export class TFolder extends TAbstractFile {
	children: TAbstractFile[] = [];
}

/** The folders asked for, listed; the text of a file is read again only when the file changed. */
export class Vault {
	readonly root: string;
	private index = new Map<string, TAbstractFile>();
	private readonly texts = new Map<string, { at: string; text: string }>();
	private listing: Promise<void> | null = null;
	private listed = 0;

	constructor(root: string) {
		this.root = root;
	}

	/** List `folders` (vault paths). A list younger than `maxAge` ms is used again. */
	async list(folders: readonly string[], maxAge = 0): Promise<void> {
		if (this.listing) return this.listing;
		if (this.index.size && Date.now() - this.listed < maxAge) return;
		this.listing = (async () => {
			const next = new Map<string, TAbstractFile>();
			await Promise.all(folders.map((f) => this.walk(normalizePath(f), next)));
			this.index = next;
			this.listed = Date.now();
		})().finally(() => (this.listing = null));
		return this.listing;
	}
	private async walk(path: string, out: Map<string, TAbstractFile>, parent: TFolder | null = null, real = join(this.root, path)): Promise<void> {
		let rows;
		try {
			rows = await readdir(real, { withFileTypes: true });
		} catch {
			return; // not there
		}
		const folder = new TFolder(path, real);
		folder.parent = parent;
		parent?.children.push(folder);
		out.set(path, folder);
		await Promise.all(
			rows.map(async (r) => {
				if (r.name.startsWith(".") || r.isSymbolicLink()) return;
				const p = `${path}/${r.name.normalize("NFC")}`;
				if (r.isDirectory()) return r.name === "node_modules" ? undefined : this.walk(p, out, folder, join(real, r.name));
				const f = new TFile(p, join(real, r.name));
				f.parent = folder;
				folder.children.push(f);
				out.set(p, f);
			}),
		);
	}

	getAbstractFileByPath(path: string): TAbstractFile | null {
		const p = normalizePath(path);
		const hit = this.index.get(p);
		if (hit) return hit;
		if (p === "/" || p.split("/").some((s) => !s || s.startsWith("."))) return null;
		const real = join(this.root, p);
		if (!existsSync(real)) return null;
		return statSync(real).isDirectory() ? new TFolder(p, real) : new TFile(p, real);
	}
	getMarkdownFiles(): TFile[] {
		return [...this.index.values()].filter((f): f is TFile => f instanceof TFile && f.extension === "md");
	}
	async cachedRead(f: TFile): Promise<string> {
		const s = await stat(f.real);
		const at = `${s.mtimeMs}|${s.size}|${s.ino}`;
		const hit = this.texts.get(f.path);
		if (hit?.at === at) return hit.text;
		const text = await readFile(f.real, "utf8");
		this.texts.set(f.path, { at, text });
		return text;
	}
	read(f: TFile): Promise<string> {
		return this.cachedRead(f);
	}
	/** The text as last read (for the frontmatter, which is asked for without waiting). */
	readNow(f: TFile): string {
		return this.texts.get(f.path)?.text ?? readFileSync(f.real, "utf8");
	}
	getResourcePath(): string {
		return "";
	}
}

export class MetadataCache {
	private readonly vault: Vault;
	constructor(vault: Vault) {
		this.vault = vault;
	}
	getFileCache(f: TFile): { frontmatter?: Record<string, unknown> } | null {
		try {
			return { frontmatter: parseFrontmatterText(this.vault.readNow(f)).data as Record<string, unknown> };
		} catch {
			return null;
		}
	}
	/** A link to a file: its path, else the one file of that name nearest to the note that links. */
	getFirstLinkpathDest(link: string, from: string): TFile | null {
		const l = normalizePath(link.split("#")[0]);
		const dir = from.slice(0, from.lastIndexOf("/"));
		for (const p of [l, `${dir}/${l}`]) {
			const f = this.vault.getAbstractFileByPath(p);
			if (f instanceof TFile) return f;
		}
		return null;
	}
}

export class App {
	readonly vault: Vault;
	readonly metadataCache: MetadataCache;
	constructor(root: string) {
		this.vault = new Vault(root);
		this.metadataCache = new MetadataCache(this.vault);
	}
}

export const Platform = { isMobile: false, isPhone: false, isDesktop: true, isDesktopApp: true, isMacOS: true };
export const debounce = <A extends unknown[]>(fn: (...a: A) => void) => fn;
export const setIcon = () => undefined;
export const setTooltip = () => undefined;
export const requestUrl = async (): Promise<never> => {
	throw new Error("not on the server");
};
export const parseYaml = (): never => {
	throw new Error("not on the server");
};

/* Names that the modules around the readers ask for. No screen is drawn on the server. */
class Nothing {
	constructor() {
		throw new Error("a screen was asked for on the server");
	}
}
export {
	Nothing as AbstractInputSuggest,
	Nothing as Component,
	Nothing as FileSystemAdapter,
	Nothing as FileView,
	Nothing as FuzzySuggestModal,
	Nothing as ItemView,
	Nothing as MarkdownRenderer,
	Nothing as MarkdownView,
	Nothing as Menu,
	Nothing as Modal,
	Nothing as Notice,
	Nothing as Plugin,
	Nothing as PluginSettingTab,
	Nothing as Scope,
	Nothing as Setting,
	Nothing as SuggestModal,
};
