/**
 * 「미디어」: the files in S3 and what the vault says about them, put together each time the screen opens.
 * Nothing is stored: no index file, no database, no copy in the vault.
 *
 *   S3 list   key, size, date (`listObjects`)
 *   notes     the file's own name, its owner, 개인 / 회사, AI 요약, where it is used
 *
 * 「안 쓰는 파일」 may lead to a file being thrown away, so every doubt counts as used: a link in any
 * spelling (%-encoded, JSON, frontmatter, code, canvas), the file's name alone, a link to its folder, a
 * page it belongs to, a fresh upload, a note that could not be read.
 *
 * Pure: no Obsidian, no network. Presigned addresses never come through here.
 */

import { encodeKey, extOf, projectDir, readMaterials, requestDir } from "../projects/materials.ts";
import type { S3Object } from "../studio/s3.ts";
import { shows, type Side, type SideMode } from "../side.ts";

export const PROJECTS_PREFIX = "private/projects/";
export const WAKE_PREFIX = "wakeupjake/";
const WAKE_READABLE = /^wakeupjake\/(view|thumb|meta)\//;

export type SourceId = "public" | "projects" | "wake";
export interface Source {
	id: SourceId;
	prefix: string;
}
export type Kind = "photo" | "video" | "audio" | "doc";

// ───────────────────────── the S3 list ─────────────────────────

export interface Listed {
	id: SourceId;
	prefix: string;
	items: S3Object[];
	/** The list stopped at the limit: there are more files than shown. */
	cut: boolean;
	/** Why it could not be read, "" when it was. `items` then may be an earlier list. */
	problem: string;
}

/** Files read per folder. */
export const LIST_MAX = 5000;

/** `prefix`: the upload folder of the settings (public). */
export function sourcesOf(prefix: string): Source[] {
	const own = prefix && !prefix.startsWith("private") && !prefix.startsWith("wakeupjake") ? [{ id: "public" as const, prefix: `${prefix}/` }] : [];
	return [...own, { id: "projects", prefix: PROJECTS_PREFIX }, { id: "wake", prefix: WAKE_PREFIX }];
}

/** Why a folder could not be listed, in plain words. S3's own message names the AWS user: never shown. */
export function listProblem(e: unknown): string {
	const m = e instanceof Error ? e.message : "";
	const status = Number(/\((\d{3})\)/.exec(m)?.[1] ?? 0);
	if (/InvalidAccessKeyId|SignatureDoesNotMatch/.test(m)) return "S3 키가 맞지 않아요. 설정 › 콘텐츠 스튜디오에서 확인해 주세요";
	if (/RequestTimeTooSkewed/.test(m)) return "이 기기의 시계가 맞지 않아요";
	if (status === 403) return "이 기기의 S3 키로는 목록을 볼 수 없어요 (403)";
	if (status) return `S3가 목록을 주지 않았어요 (${status}). 버킷과 리전을 확인해 주세요`;
	return "S3에 연결하지 못했어요. 인터넷 연결을 확인해 주세요";
}

/** Every folder by itself: one that fails keeps its earlier list and does not stop the others. */
export function listSources(sources: Source[], list: (prefix: string, max: number) => Promise<S3Object[]>, before: Listed[] = [], max = LIST_MAX): Promise<Listed[]> {
	return Promise.all(
		sources.map(async ({ id, prefix }) => {
			try {
				const items = await list(prefix, max);
				return { id, prefix, items, cut: items.length >= max, problem: "" };
			} catch (e) {
				const old = before.find((x) => x.id === id);
				return { id, prefix, items: old?.items ?? [], cut: old?.cut ?? false, problem: listProblem(e) };
			}
		}),
	);
}

// ───────────────────────── one note ─────────────────────────

export interface NoteScan {
	path: string;
	/** Text from each S3 folder name on, longer than any key: the key's end is known only from the list. */
	tails: string[];
	/** File names written anywhere, small letters. */
	names: string[];
	/** Lines of a 참고자료 note. */
	materials: { key: string; name: string; ai: string }[];
}

const NOTES = /^(md|canvas|base|json|jsonl|html?|txt|csv|tsv|svg|xml|ya?ml)$/;
const CODE = /^(js|mjs|cjs|ts|tsx|jsx|css|py|sh)$/;
/** Bigger code files are bundles, not something a person wrote a link in. */
const CODE_MAX = 300_000;
export const isScanned = (f: { path: string; size: number }) => NOTES.test(extOf(f.path)) || (CODE.test(extOf(f.path)) && f.size <= CODE_MAX);

/** S3 keys end at 1024 bytes. */
const TAIL = 1100;
const NAME_MAX = 200;
const FILE_EXT = /\.(?:png|jpe?g|gif|webp|svg|bmp|avif|heic|heif|tiff?|mp4|m4v|mov|webm|avi|mkv|mp3|m4a|aac|wav|ogg|flac|pdf|hwpx?|docx?|xlsx?|pptx?|zip|html?|csv|txt|md|json)(?![\p{L}\p{N}])/giu;
const NAME_STOP = /[\s/\\()<>[\]{}"'`|*?:,;=&#]/;

function decodeRuns(s: string): string {
	return s.replace(/(?:%[0-9a-f]{2})+/gi, (x) => {
		try {
			return decodeURIComponent(x);
		} catch {
			return x;
		}
	});
}
/** The text as written, and as it reads without %-encoding (twice too), JSON, HTML and Markdown escapes. */
function readings(text: string): string[] {
	const raw = text.normalize("NFC");
	let s = raw;
	if (s.includes("\\")) s = s.replace(/\\u([0-9a-f]{4})/gi, (_, h: string) => String.fromCharCode(parseInt(h, 16))).replace(/\\([!-/:-@[-`{-~])/g, "$1");
	if (s.includes("&")) s = s.replace(/&amp;/g, "&").replace(/&#x2f;|&#47;/gi, "/");
	if (s.includes("%")) s = decodeRuns(decodeRuns(s));
	return s === raw ? [raw] : [raw, s.normalize("NFC")];
}

/** File names, found from their ending backwards: a long line without spaces costs nothing. */
function namesIn(s: string, out: Set<string>): void {
	for (const m of s.matchAll(FILE_EXT)) {
		let from = m.index;
		while (from > 0 && m.index - from < NAME_MAX && !NAME_STOP.test(s[from - 1])) from--;
		if (from < m.index) out.add(s.slice(from, m.index + m[0].length).toLowerCase());
	}
}

/** What one file of the vault says about S3 files; null when nothing. `roots`: the S3 folder names. */
export function scanNote(path: string, text: string, roots: string[]): NoteScan | null {
	const tails = new Set<string>();
	const names = new Set<string>();
	for (const s of readings(text)) {
		for (const root of roots) {
			for (let i = s.indexOf(root); i >= 0; i = s.indexOf(root, i + root.length)) {
				const end = s.indexOf("\n", i);
				tails.add(s.slice(i, Math.min(end < 0 ? s.length : end, i + TAIL)));
			}
		}
		namesIn(s, names);
	}
	if (!tails.size && !names.size) return null;
	const materials = tails.size && path.endsWith(".md") && text.includes(`/${PROJECTS_PREFIX}`) ? readMaterials(text).map((m) => ({ key: m.key.normalize("NFC"), name: m.name, ai: m.ai ?? "" })) : [];
	// A cut-out string keeps the whole note in memory; a copy does not.
	return JSON.parse(JSON.stringify({ path, tails: [...tails], names: [...names], materials })) as NoteScan;
}

// ───────────────────────── reading the vault ─────────────────────────

export interface VaultFile {
	path: string;
	mtime: number;
	size: number;
}
/** Kept while the app is open: a note is read again only when it changed. */
export type ScanCache = Map<string, { mtime: number; size: number; scan: NoteScan | null }>;
export interface VaultScan {
	notes: NoteScan[];
	/** Paths that could not be read. */
	unread: string[];
}

/** null when `stopped`. */
export async function scanVault<T extends VaultFile>(files: T[], read: (f: T) => Promise<string>, roots: string[], cache: ScanCache, o: { step?: (done: number, all: number) => void; stopped?: () => boolean; lanes?: number } = {}): Promise<VaultScan | null> {
	const list = files.filter(isScanned);
	const now = new Set(list.map((f) => f.path));
	for (const p of [...cache.keys()]) if (!now.has(p)) cache.delete(p);
	const fresh = list.filter((f) => {
		const c = cache.get(f.path);
		return !c || c.mtime !== f.mtime || c.size !== f.size;
	});
	const unread: string[] = [];
	let next = 0;
	let done = 0;
	const lane = async () => {
		while (next < fresh.length && !o.stopped?.()) {
			const f = fresh[next++];
			try {
				cache.set(f.path, { mtime: f.mtime, size: f.size, scan: scanNote(f.path, await read(f), roots) });
			} catch {
				cache.delete(f.path);
				unread.push(f.path);
			}
			if (++done % 100 === 0) {
				o.step?.(done, fresh.length);
				await new Promise((r) => setTimeout(r, 0)); // the screen stays usable
			}
		}
	};
	await Promise.all(Array.from({ length: o.lanes ?? 8 }, lane));
	if (o.stopped?.()) return null;
	return { notes: list.flatMap((f) => cache.get(f.path)?.scan ?? []), unread };
}

// ───────────────────────── whose file ─────────────────────────

/** A project or a 업무함 건 of the vault. */
export interface Place {
	type: "project" | "request";
	id: string;
	name: string;
	side: Side;
	/** Its note. */
	path: string;
	/** Notes under it are its own; "" when it has no folder to itself. */
	folder: string;
}
export interface Places {
	list: Place[];
	diaryRoot: string;
	/** Folders whose first subfolder is a thing of its own (Flywheel 요소, Study 노트북). */
	rooms: string[];
}

export type OwnerType = "project" | "request" | "book" | "diary" | "room" | "wake" | "plugin" | "none";
export interface Owner {
	type: OwnerType;
	name: string;
	/** "" = not known. */
	side: Side | "";
}
const NOBODY: Owner = { type: "none", name: "", side: "" };
export const WAKE_NAME = "Wake Up Jake";
export const DIARY_NAME = "일기";
/** 「아침 시작」's pictures and music (`../morning/media.ts`): used by the plugin itself, so no note links to them. */
export const MORNING_PREFIX = "private/projects/morning/";
export const MORNING_NAME = "아침 시작";
/** One picture for each day of the year (`0101.jpg` … `1231.jpg`): one row in the list, not 365. */
export const MORNING_DAYS = `${MORNING_PREFIX}day/`;
export const DAYS_NAME = "날마다 바뀌는 배경";
/** Pictures that go with the news notes (`docs/news-visual-format.md`). The notes link to them, so they are judged like any other file. */
export const NEWS_PREFIX = "private/projects/news/";
export const NEWS_NAME = "뉴스 그림";

const under = (path: string, dir: string) => !!dir && path.startsWith(`${dir}/`);

function ownerOfPath(path: string, places: Places): Owner {
	const p = places.list.filter((x) => x.path === path || under(path, x.folder)).sort((a, b) => b.folder.length - a.folder.length)[0];
	if (p) return { type: p.type, name: p.name, side: p.side };
	if (under(path, places.diaryRoot)) return { type: "diary", name: DIARY_NAME, side: "개인" };
	for (const r of places.rooms) {
		const rest = under(path, r) ? path.slice(r.length + 1).split("/") : [];
		if (rest.length > 1) return { type: "room", name: rest[0], side: "" };
	}
	return NOBODY;
}

const dirOf = (fn: (id: string) => string, id: string) => {
	try {
		return fn(id).normalize("NFC");
	} catch {
		return "";
	}
};
/** From the key alone, so a file of a project nobody linked yet still has its owner. */
function ownerOfKey(key: string, dirs: Map<string, Place>): Owner {
	if (key.startsWith(WAKE_PREFIX)) return { type: "wake", name: WAKE_NAME, side: "개인" };
	if (!key.startsWith(PROJECTS_PREFIX)) return NOBODY;
	if (key.startsWith(MORNING_PREFIX)) return { type: "plugin", name: MORNING_NAME, side: "" };
	if (key.startsWith(NEWS_PREFIX)) return { type: "plugin", name: NEWS_NAME, side: "" };
	const [a, b] = key.slice(PROJECTS_PREFIX.length).split("/");
	if (a === "diary") return { type: "diary", name: DIARY_NAME, side: "개인" };
	const p = dirs.get(a === "inbox" ? `inbox/${b}` : a);
	if (a === "inbox") return { type: "request", name: p?.name ?? b, side: p?.side ?? "" };
	return { type: b === "book" ? "book" : "project", name: p?.name ?? a, side: p?.side ?? "" };
}

// ───────────────────────── together ─────────────────────────

/** How sure a use is: the link itself, only the file's name, or a link to its folder. */
export interface NoteUse {
	path: string;
	by: "link" | "name" | "folder";
}
/** Not linked, yet not said to be unused. */
export type Hold = "scan" | "unread" | "recent" | "waiting" | "app" | "plugin" | "page" | "name" | "folder";

export interface MediaFile {
	key: string;
	source: SourceId;
	/** Anyone with the address can see it. */
	open: boolean;
	/** The file's own name where a note says it, else from the key. */
	name: string;
	ext: string;
	kind: Kind;
	size: number;
	/** ISO time. */
	modified: string;
	/** What can be shown of it: itself, a smaller copy, or "" (only the name). */
	viewKey: string;
	/** A picture small enough for the list, or "". */
	thumbKey: string;
	owner: Owner;
	ai: string;
	uses: NoteUse[];
	/** The web page it belongs to (its key), or "". */
	page: string;
	use: "used" | "unused" | Hold;
	/** This row stands for so many files. */
	many?: number;
}

const PHOTO = /^(png|jpe?g|gif|webp|svg|bmp|avif|heic|heif|tiff?)$/;
/** Every screen can draw these. */
const DRAWN = /^(png|jpe?g|gif|webp|svg|bmp|avif)$/;
const VIDEO = /^(mp4|m4v|mov|webm|avi|mkv)$/;
const AUDIO = /^(mp3|m4a|aac|wav|ogg|flac)$/;
export const kindOf = (ext: string): Kind => (PHOTO.test(ext) ? "photo" : VIDEO.test(ext) ? "video" : AUDIO.test(ext) ? "audio" : "doc");
export const canDraw = (key: string) => DRAWN.test(extOf(key));
/** A bigger picture is not read for the list. */
export const THUMB_BYTES = 16 * 1024 * 1024;

const baseOf = (key: string) => key.slice(key.lastIndexOf("/") + 1);
/** Without the time (and, in private folders, the random part) the upload put in front. */
export function nameFromKey(key: string): string {
	const base = baseOf(key);
	// every page is called `index.html`: its folder is its name
	if (/^index\.html?$/i.test(base)) return key.split("/").slice(-2).join("/");
	const m = key.startsWith("private/") ? /^(\d{4})(\d{2})(\d{2})-\d{6}-(?:[0-9a-f]{8}|[0-9a-f]{6})(?:-(.+)|(\.\w+))$/.exec(base) : /^\d{8}-\d{6}-()()(.+)$/.exec(base);
	if (!m) return base;
	return key.startsWith("private/") ? m[4] || `${m[1]}-${m[2]}-${m[3]}${m[5]}` : m[3];
}

/** `…/2026/12/`: many unrelated files share it, so a mention of it says nothing about one of them. */
const isCommon = (rest: string) => rest.split("/").filter(Boolean).every((s) => /^(\d{4}|\d{2}|diary|inbox)$/.test(s));

interface Entry {
	o: S3Object;
	source: SourceId;
	viewKey: string;
	thumbKey: string;
}

/**
 * Wake Up Jake keeps the original (`orig/` · `inbox/`), a small copy (`view/`), a still (`thumb/`) and
 * facts (`meta/`) of one take: one row. `.json` is for the app.
 */
function wakeEntries(items: S3Object[]): Entry[] {
	const takes = new Map<string, Partial<Record<"file" | "view" | "thumb", S3Object>>>();
	for (const o of items) {
		if (extOf(o.key) === "json") continue;
		const parts = o.key.slice(WAKE_PREFIX.length).split("/");
		const part = parts[0] === "view" || parts[0] === "thumb" ? parts[0] : "file";
		const stem = parts.slice(-2).join("/").replace(/\.[^./]*$/, "");
		// two originals may share a name (`IMG_1.heic`, `IMG_1.mov`)
		const id = takes.get(stem)?.[part] ? `${stem}\n${o.key}` : stem;
		takes.set(id, { ...takes.get(id), [part]: o });
	}
	return [...takes.values()].map((t) => {
		const o = (t.file ?? t.view ?? t.thumb)!;
		return { o, source: "wake" as const, viewKey: t.view?.key ?? (WAKE_READABLE.test(o.key) ? o.key : t.thumb?.key ?? ""), thumbKey: t.thumb?.key ?? "" };
	});
}

export interface BuildInput {
	lists: Listed[];
	/** null = the notes are still being read. */
	scan: VaultScan | null;
	places: Places;
	now: Date;
	/** Keys S3 has that this device has not written in their note yet. */
	waiting?: ReadonlySet<string>;
}

const RECENT_MS = 24 * 3600_000;

/** What may follow a folder's name when the folder itself is meant (`…/report/`, `…/report)`, `…/report/*`). */
const FOLDER_END = /^\/?(?:$|[^\p{L}\p{M}\p{N}/_-])/u;

/** Which notes use which file, by what was written. */
function findUses(entries: Entry[], roots: string[], notes: NoteScan[]): Map<Entry, NoteUse[]> {
	const keys = new Map<string, Entry>();
	const names = new Map<string, Entry[]>();
	const folders = new Map<string, Entry[]>();
	const push = (m: Map<string, Entry[]>, k: string, e: Entry) => void (m.get(k)?.push(e) ?? m.set(k, [e]));
	for (const e of entries) {
		for (const k of [e.o.key, e.viewKey, e.thumbKey]) if (k) keys.set(k.normalize("NFC"), e);
		const key = e.o.key.normalize("NFC");
		// `+` for a space, as some tools write addresses
		if (key.includes(" ")) keys.set(key.replace(/ /g, "+"), e);
		const name = baseOf(key).toLowerCase().split(NAME_STOP).pop()!;
		// so common that the name says nothing about this one
		if (!/^index\.html?$/.test(name)) push(names, name, e);
		const root = roots.find((r) => key.startsWith(r)) ?? "";
		for (let i = key.lastIndexOf("/"); i > root.length; i = key.lastIndexOf("/", i - 1)) if (!isCommon(key.slice(root.length, i))) push(folders, key.slice(0, i), e);
	}
	const longest = Math.max(0, ...[...keys.keys(), ...folders.keys()].map((k) => k.length));
	const uses = new Map<Entry, Map<string, NoteUse["by"]>>();
	const add = (e: Entry, path: string, by: NoteUse["by"]) => {
		const u = uses.get(e) ?? new Map<string, NoteUse["by"]>();
		if (u.get(path) !== "link") u.set(path, by);
		uses.set(e, u);
	};
	for (const n of notes) {
		for (const name of n.names) for (const e of names.get(name) ?? []) add(e, n.path, "name");
		for (const t of n.tails) {
			let hit = false;
			let folder: Entry[] | undefined;
			// Where a key ends in the text is not marked: every key the text begins with counts.
			for (let to = Math.min(t.length, longest); to > 0; to--) {
				const part = t.slice(0, to);
				const e = keys.get(part);
				if (e) {
					add(e, n.path, "link");
					hit = true;
				}
				if (!folder && FOLDER_END.test(t.slice(to, to + 3))) folder = folders.get(part);
			}
			if (!hit) for (const e of folder ?? []) add(e, n.path, "folder");
		}
	}
	const rank = { link: 0, folder: 1, name: 2 };
	return new Map([...uses].map(([e, u]) => [e, [...u].map(([path, by]) => ({ path, by })).sort((a, b) => rank[a.by] - rank[b.by] || a.path.localeCompare(b.path, "ko"))]));
}

const RANK: Record<OwnerType, number> = { request: 0, project: 1, book: 1, room: 2, diary: 3, wake: 4, plugin: 5, none: 9 };

/** Newest first. */
export function buildMedia({ lists, scan, places, now, waiting }: BuildInput): MediaFile[] {
	const entries = lists.flatMap((l): Entry[] =>
		l.id === "wake" ? wakeEntries(l.items) : l.items.map((o) => ({ o, source: l.id, viewKey: o.key, thumbKey: canDraw(o.key) && o.size <= THUMB_BYTES ? o.key : "" })),
	);
	const roots = lists.map((l) => l.prefix);
	const notes = scan?.notes ?? [];
	const uses = findUses(entries, roots, notes);
	const said = new Map(notes.flatMap((n) => n.materials.map((m) => [m.key, m] as const)));
	const dirs = new Map<string, Place>();
	for (const p of places.list) {
		const d = dirOf(p.type === "project" ? projectDir : requestDir, p.id);
		if (d && !dirs.has(d)) dirs.set(d, p);
	}
	const isPage = (key: string) => /^html?$/.test(extOf(key));
	const pages = entries
		.filter((e) => isPage(e.o.key))
		.map((e) => ({ key: e.o.key, dir: e.o.key.slice(0, e.o.key.lastIndexOf("/") + 1) }))
		.filter((p) => !isCommon(p.dir.slice((roots.find((r) => p.dir.startsWith(r)) ?? "").length)))
		.sort((a, b) => b.dir.length - a.dir.length);

	const ownerOf = (e: Entry, page: Entry | undefined): Owner => {
		const own = ownerOfKey(e.o.key.normalize("NFC"), dirs);
		if (own.type !== "none") return own;
		const from = (uses.get(e) ?? []).concat(page ? (uses.get(page) ?? []) : []).filter((u) => u.by === "link");
		return from.map((u) => ownerOfPath(u.path, places)).sort((a, b) => RANK[a.type] - RANK[b.type])[0] ?? NOBODY;
	};
	const holdOf = (e: Entry, u: NoteUse[], page: string): MediaFile["use"] => {
		if (u.some((x) => x.by === "link")) return "used";
		if (e.source === "wake") return "app";
		if (e.o.key.startsWith(MORNING_PREFIX)) return "plugin";
		if (page) return "page";
		if (u.length) return u[0].by === "folder" ? "folder" : "name";
		if (waiting?.has(e.o.key)) return "waiting";
		if (!scan) return "scan";
		if (scan.unread.length) return "unread";
		// an unreadable date counts as fresh
		return now.getTime() - Date.parse(e.o.modified) >= RECENT_MS ? "unused" : "recent";
	};

	const byKey = new Map(entries.map((e) => [e.o.key, e]));
	const files = entries
		.map((e): MediaFile => {
			const { o, source, viewKey, thumbKey } = e;
			const m = said.get(o.key.normalize("NFC"));
			const page = isPage(o.key) ? "" : (pages.find((p) => o.key.startsWith(p.dir))?.key ?? "");
			const u = uses.get(e) ?? [];
			const ext = extOf(o.key);
			return { key: o.key, source, open: source === "public", name: m?.name || nameFromKey(o.key), ext, kind: kindOf(ext), size: o.size, modified: o.modified, viewKey, thumbKey, owner: ownerOf(e, byKey.get(page)), ai: m?.ai ?? "", uses: u, page, use: holdOf(e, u, page) };
		});
	return foldDays(files, now)
		.sort((a, b) => b.modified.localeCompare(a.modified) || a.key.localeCompare(b.key));
}

/** The daily backgrounds as one row, shown by today's picture. */
function foldDays(files: MediaFile[], now: Date): MediaFile[] {
	const days = files.filter((f) => f.key.startsWith(MORNING_DAYS));
	if (days.length < 2) return files;
	const today = `${MORNING_DAYS}${pad(now.getMonth() + 1)}${pad(now.getDate())}.`;
	const face = days.find((f) => f.key.startsWith(today)) ?? days[0];
	const newest = days.map((f) => f.modified).sort().pop()!;
	const row: MediaFile = { ...face, name: `${DAYS_NAME} ${days.length}장`, size: days.reduce((n, f) => n + f.size, 0), modified: newest, uses: [], use: "plugin", many: days.length };
	return [...files.filter((f) => !f.key.startsWith(MORNING_DAYS)), row];
}

/** The link a person may keep: the plain public address, or `s3://…` (never a temporary address). */
export const linkOf = (f: Pick<MediaFile, "open" | "key">, bucket: string, publicUrl: (key: string) => string): string => (f.open ? publicUrl(f.key) : `s3://${bucket}/${encodeKey(f.key)}`);

// ───────────────────────── choosing ─────────────────────────

export interface MediaFilter {
	query: string;
	kind: Kind | "";
	/** `ownerId`, "" = all. */
	owner: string;
	side: SideMode;
	visibility: "public" | "private" | "";
	/** "" · `7` · `30` (days) · `YYYY-MM`. */
	period: string;
	unused: boolean;
}
export const NO_FILTER: MediaFilter = { query: "", kind: "", owner: "", side: "전체", visibility: "", period: "", unused: false };

const pad = (n: number) => String(n).padStart(2, "0");
/** `YYYY-MM-DD` on this device's calendar, "" when there is none. */
export function dayOf(iso: string): string {
	const d = new Date(iso);
	return Number.isNaN(d.getTime()) ? "" : `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
/** A book is its project's. */
export const ownerId = (o: Owner) => (o.type === "none" ? "none" : `${o.type === "book" ? "project" : o.type}:${o.name}`);

/** Owners there are, most files first; "no owner" last. */
export function ownersOf(files: MediaFile[]): { id: string; owner: Owner; count: number }[] {
	const m = new Map<string, { id: string; owner: Owner; count: number }>();
	for (const f of files) {
		const id = ownerId(f.owner);
		const x = m.get(id);
		if (x) x.count++;
		else m.set(id, { id, owner: f.owner, count: 1 });
	}
	return [...m.values()].sort((a, b) => Number(a.id === "none") - Number(b.id === "none") || b.count - a.count || a.owner.name.localeCompare(b.owner.name, "ko"));
}
/** Months there are, newest first. */
export const monthsOf = (files: MediaFile[]): string[] => [...new Set(files.map((f) => dayOf(f.modified).slice(0, 7)))].filter(Boolean).sort().reverse();

const plain = (s: string) => s.normalize("NFC").toLowerCase();

/** Every word must be in the name, the AI 요약, the owner's name or the key. */
export function filterMedia(files: MediaFile[], f: MediaFilter, now: Date): MediaFile[] {
	const words = plain(f.query).split(/\s+/).filter(Boolean);
	const days = /^\d{1,3}$/.test(f.period) ? Number(f.period) : 0;
	const since = days ? dayOf(new Date(now.getFullYear(), now.getMonth(), now.getDate() - days + 1).toISOString()) : "";
	return files.filter((x) => {
		if (f.unused && x.use !== "unused") return false;
		if (f.kind && x.kind !== f.kind) return false;
		if (f.owner && ownerId(x.owner) !== f.owner) return false;
		// no mark is 개인, as everywhere in MyLogs
		// a file whose owner is not known is shown on both sides: hiding it would lose it
		if (x.owner.side && !shows(x.owner.side, f.side)) return false;
		if (f.visibility && x.open !== (f.visibility === "public")) return false;
		const day = dayOf(x.modified);
		if (f.period && (since ? day < since : !day.startsWith(f.period))) return false;
		if (!words.length) return true;
		const text = plain(`${x.name}\n${x.ai}\n${x.owner.name}\n${x.key}`);
		return words.every((w) => text.includes(w));
	});
}
