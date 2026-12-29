/** 책 쓰기 — vault reads and writes. */

import { type App, normalizePath, Platform, TFile } from "obsidian";
import type MyLogsPlugin from "../main.ts";
import { ConflictError } from "../writing/store.ts";
import { ensureFolder, fileOf } from "../writing/work/store.ts";
import { printHtml } from "../writing/work/compile.ts";
import { parseMindmap, serializeMindmap, setFmRaw } from "../mindmap/model.ts";
import { setFrontmatterScalar } from "../writer.ts";
import { getFmValue } from "../projects/ops.ts";
import { type Chapter, chapterOf, dayStartIn, findManuscripts, linkTarget, type Manuscript, type Side, withDayStart } from "./model.ts";
import { type Trim, TRIMS } from "./style.ts";

export { ConflictError, fileOf };

export const MAPS_DIR = "마인드맵";
const EXPORT_DIR = "내보내기";

export const manuscriptsOf = (app: App, project: string): Manuscript[] =>
	findManuscripts(app.vault.getMarkdownFiles().map((f) => ({ path: f.path, mtime: f.stat.mtime })), project);

export async function readChapters(app: App, m: Manuscript): Promise<Chapter[]> {
	const out: Chapter[] = [];
	for (const p of m.chapters) {
		const f = fileOf(app, p);
		if (f) out.push(chapterOf(p, await app.vault.cachedRead(f)));
	}
	return out;
}

/** Write `text` only when the file still holds `expect`; otherwise nothing is written and `ConflictError` is thrown. */
export async function saveText(app: App, f: TFile, text: string, expect: string): Promise<void> {
	await app.vault.process(f, (cur) => {
		if (cur !== expect) throw new ConflictError();
		return text;
	});
}

const two = (n: number) => String(n).padStart(2, "0");

/** Put a version aside in the project's `99 작업실/90 이전 버전/` (Project AGENTS 「메모 수정 요청과 버전」). */
export async function keepVersion(app: App, project: string, name: string, text: string, now = new Date()): Promise<string> {
	const dir = normalizePath(`${project}/99 작업실/90 이전 버전`);
	await ensureFolder(app, dir);
	const when = `${two(now.getMonth() + 1)}-${two(now.getDate())} ${two(now.getHours())}시${two(now.getMinutes())}분`;
	const taken = app.vault.getFiles().filter((f) => f.path.startsWith(`${dir}/${name}_v`)).map((f) => Number(/_v(\d+) /.exec(f.name.slice(name.length))?.[1] ?? 0));
	const path = `${dir}/${name}_v${Math.max(0, ...taken) + 1} (${when}).md`;
	await app.vault.create(path, text);
	return path;
}

// ───────────────────────── 마인드맵 ─────────────────────────

/** frontmatter as written elsewhere; a file without any gets a block (empty value = take the key out). */
export function withFm(text: string, key: string, value: string): string {
	const crlf = text.includes("\r\n");
	if (!value) {
		const lines = text.split(/(?<=\n)/);
		const end = lines.findIndex((l, i) => i > 0 && /^---\s*$/.test(l));
		if (!/^\uFEFF?---\s*$/.test(lines[0] ?? "") || end < 0) return text;
		return lines.filter((l, i) => !(i > 0 && i < end && l.startsWith(`${key}:`))).join("");
	}
	if (/^\uFEFF?---\r?\n[\s\S]*?\n---/.test(text)) return setFrontmatterScalar(text, key, value);
	const nl = crlf ? "\r\n" : "\n";
	return `---${nl}${key}: ${value}${nl}---${nl}${nl}${text}`;
}

export const mapsFolder = (m: Manuscript) => normalizePath(`${m.path.slice(0, m.path.lastIndexOf("/"))}/${MAPS_DIR}`);

export const resolveMap = (app: App, target: string, from: string): TFile | null => (target ? app.metadataCache.getFirstLinkpathDest(target, from) : null);

/** Every mind map in the vault, the ones under this project first, latest first. */
export function allMaps(app: App, project: string): TFile[] {
	const near = (f: TFile) => (f.path.startsWith(project + "/") ? 0 : 1);
	return app.vault
		.getMarkdownFiles()
		.filter((f) => app.metadataCache.getFileCache(f)?.frontmatter?.type === "mindmap")
		.sort((a, b) => near(a) - near(b) || b.stat.mtime - a.stat.mtime);
}

/** The map of the whole book names its manuscript folder in its own frontmatter: `book: "[[…]]"` → `book: 원고 폴더 이름`. */
export function bookMap(app: App, m: Manuscript, project: string): TFile | null {
	return allMaps(app, project).find((f) => f.path.startsWith(project + "/") && linkTarget(String(app.metadataCache.getFileCache(f)?.frontmatter?.book ?? "")) === m.name) ?? null;
}

export async function setBookMap(app: App, f: TFile, name: string | null): Promise<void> {
	await app.vault.process(f, (t) => {
		const doc = parseMindmap(t, f.basename);
		const head = setFmRaw(doc.head || "---\ntype: mindmap\n---\n", "book", name === null ? null : JSON.stringify(name));
		return doc.head ? head + t.replace(/\r\n/g, "\n").slice(doc.head.length) : head + t;
	});
}

/** Do two map texts say the same thing? (Opening a map re-dates and re-indents it; that alone is no edit.) */
export function sameMap(a: string, b: string): boolean {
	const plain = (t: string) =>
		serializeMindmap(parseMindmap(t), null)
			.replace(/^updated\s*:.*\n/m, "")
			.replace(/^colors\s*:.*\n/m, "");
	return plain(a) === plain(b);
}

// ───────────────────────── 하루의 시작 분량 ─────────────────────────

const DAY = "mylogs-book-day";

/** The size of the book before this device's first save of `date`; null when 「책 쓰기」 saved nothing that day. */
export const dayStartOf = (app: App, date: string, book: string): number | null => dayStartIn(app.loadLocalStorage(DAY), date, book);

export function noteDayStart(app: App, date: string, book: string, chars: number): void {
	const next = withDayStart(app.loadLocalStorage(DAY), date, book, chars);
	if (next) app.saveLocalStorage(DAY, next);
}

// ───────────────────────── PDF ─────────────────────────

export const today = (d = new Date()) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;

/** `updated:` follows a day's first save, when the file keeps one. */
export const touchUpdated = (text: string): string => (getFmValue(text, "updated") ? setFrontmatterScalar(text, "updated", today()) : text);

const inch = (mm: number) => mm / 25.4;

export async function savePdf(app: App, m: Manuscript, name: string, html: string, files: Map<string, ArrayBuffer>, trim: Trim): Promise<string> {
	const bytes = await printHtml(html, { pageSize: { width: inch(trim.w), height: inch(trim.h) }, margins: { top: 0, bottom: 0, left: 0, right: 0 }, printBackground: true, preferCSSPageSize: false }, files);
	const dir = normalizePath(`${m.path.slice(0, m.path.lastIndexOf("/"))}/${EXPORT_DIR}`);
	await ensureFolder(app, dir);
	const now = new Date();
	const base = `${name.replace(/[\\/:*?"<>|#^[\]]/g, " ").replace(/\s+/g, " ").trim() || "책"} ${today(now)} ${two(now.getHours())}${two(now.getMinutes())}`;
	let path = `${dir}/${base}.pdf`;
	for (let i = 2; app.vault.getAbstractFileByPath(path); i++) path = `${dir}/${base} ${i}.pdf`;
	await app.vault.createBinary(path, bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
	return path;
}

// ───────────────────────── 이 기기의 선택 ─────────────────────────

const PREFS = "mylogs-book";
export interface BookPrefs {
	trim: string;
	/** Paper zoom, percent. */
	zoom: number;
	list: boolean;
	/** Side panel last chosen; null = closed, absent = never chosen. */
	side?: Side;
	/** Chosen manuscript folder by project folder. */
	folders: Record<string, string>;
	/** Last chapter by manuscript folder. */
	last: Record<string, string>;
}

export function loadPrefs(plugin: MyLogsPlugin): BookPrefs {
	const d: BookPrefs = { trim: "신국판", zoom: 130, list: !Platform.isMobile, folders: {}, last: {} };
	try {
		const raw = plugin.app.loadLocalStorage(PREFS) as unknown;
		const v = (typeof raw === "string" ? JSON.parse(raw) : raw) as Partial<BookPrefs> | null;
		const out = { ...d, ...(v ?? {}) };
		if (!TRIMS[out.trim]) out.trim = d.trim;
		if (!(out.zoom >= 80 && out.zoom <= 220)) out.zoom = d.zoom;
		if (out.side !== undefined && ![null, "outline", "memo", "revs", "map", "illust"].includes(out.side)) delete out.side;
		return out;
	} catch {
		return d;
	}
}
export const savePrefs = (plugin: MyLogsPlugin, p: BookPrefs) => plugin.app.saveLocalStorage(PREFS, JSON.stringify(p));
