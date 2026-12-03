/**
 * Study — reads and writes the notebook files. Everything goes through a narrow `StudyFs`, so the same code
 * runs on Obsidian's vault (`./view.ts`) and on a Map in the tests. Every edit of an existing note is a
 * `process` (read → change → write in one step); nothing rewrites a note it did not read first.
 */

import { type ImportResult, baseName } from "./import.ts";
import {
	MAP_FILE,
	ORIGINALS_DIR,
	SOURCES_DIR,
	STATUS_CHECK,
	STATUS_DONE,
	STATUS_PENDING,
	WORK_DIR,
	type KnowledgeMap,
	type TreeFolder,
	addHighlight,
	insertImageAfter,
	removeImageItem,
	setImageAlt,
	addThread,
	answerLast,
	buildSourceNote,
	buildTree,
	newMapText,
	nextSourceId,
	notebookHubText,
	parseMap,
	parseSource,
	removeHighlight,
	replaceSection,
	safeName,
	serializeMap,
	setFmField,
	type SourceNote,
	type SourceKind,
} from "./model.ts";

export interface FsEntry {
	path: string;
	folder: boolean;
	fm?: Record<string, unknown>;
}

export interface StudyFs {
	exists(path: string): boolean;
	read(path: string): Promise<string>;
	/** Create or overwrite. */
	write(path: string, text: string): Promise<void>;
	process(path: string, fn: (text: string) => string): Promise<void>;
	mkdir(path: string): Promise<void>;
	writeBinary(path: string, data: ArrayBuffer): Promise<void>;
	/** Everything at or below `prefix` (files and folders), with the frontmatter of notes. */
	under(prefix: string): Promise<FsEntry[]>;
	/** Rename or move, keeping links to the note (Obsidian's file manager). */
	rename(from: string, to: string): Promise<void>;
	trash(path: string): Promise<void>;
}

export interface NotebookInfo {
	path: string;
	name: string;
	title: string;
	emoji: string;
	hub: string;
	created: string;
	sources: number;
	done: number;
}

export const join = (...p: string[]) => p.filter(Boolean).join("/").replace(/\/+/g, "/");
export const sourcesDir = (nb: string) => join(nb, SOURCES_DIR);
export const mapPath = (nb: string) => join(nb, MAP_FILE);
export const originalsDir = (nb: string) => join(nb, WORK_DIR, ORIGINALS_DIR);
const baseOf = (path: string) => path.replace(/\.[^./]+$/, "").split("/").pop() ?? path;
const dirOf = (path: string) => path.slice(0, path.lastIndexOf("/"));

/** Notebooks = folders directly under the root with a hub note `{이름}/{이름}.md` (`type: study-notebook`). */
export async function listNotebooks(fs: StudyFs, root: string): Promise<NotebookInfo[]> {
	const all = await fs.under(root);
	const out: NotebookInfo[] = [];
	for (const e of all) {
		if (e.folder || e.path.split("/").length !== 3 || !e.path.endsWith(".md")) continue;
		const dir = dirOf(e.path);
		if (baseOf(e.path) !== dir.split("/").pop() || e.fm?.type !== "study-notebook") continue;
		const srcs = all.filter((x) => !x.folder && x.path.startsWith(`${sourcesDir(dir)}/`) && x.fm?.type === "study-source");
		out.push({
			path: dir,
			name: dir.split("/").pop()!,
			title: String(e.fm?.title ?? dir.split("/").pop()),
			emoji: String(e.fm?.emoji ?? "📓"),
			hub: e.path,
			created: String(e.fm?.created ?? ""),
			sources: srcs.length,
			done: srcs.filter((x) => x.fm?.status === STATUS_DONE).length,
		});
	}
	return out.sort((a, b) => b.created.localeCompare(a.created) || a.title.localeCompare(b.title, "ko"));
}

export interface NotebookData {
	info: NotebookInfo;
	tree: TreeFolder;
	map: KnowledgeMap;
	mapExists: boolean;
}

export async function loadNotebook(fs: StudyFs, info: NotebookInfo): Promise<NotebookData> {
	const base = sourcesDir(info.path);
	const all = await fs.under(base);
	const tree = buildTree(
		base,
		all.filter((e) => e.folder).map((e) => e.path),
		all.filter((e) => !e.folder && e.path.endsWith(".md") && e.fm?.type === "study-source").map((e) => ({ path: e.path, name: baseOf(e.path), fm: e.fm ?? {} })),
	);
	const mp = mapPath(info.path);
	const mapExists = fs.exists(mp);
	const map = mapExists ? parseMap(await fs.read(mp)) : { title: info.title, version: "1", nodes: [], links: [] };
	return { info, tree, map, mapExists };
}

export async function readSource(fs: StudyFs, path: string): Promise<{ text: string; note: SourceNote }> {
	const text = await fs.read(path);
	return { text, note: parseSource(text) };
}

async function mkdirs(fs: StudyFs, path: string): Promise<void> {
	let acc = "";
	for (const part of path.split("/").filter(Boolean)) {
		acc = acc ? `${acc}/${part}` : part;
		if (!fs.exists(acc)) await fs.mkdir(acc);
	}
}

/** `name.ext`, `name 2.ext`, … the first one that is free. */
export function freePath(fs: StudyFs, dir: string, name: string, ext: string): string {
	let path = join(dir, `${name}${ext}`);
	for (let n = 2; fs.exists(path); n++) path = join(dir, `${name} ${n}${ext}`);
	return path;
}

export async function createNotebook(fs: StudyFs, root: string, title: string, emoji: string, today: string): Promise<NotebookInfo> {
	const name = safeName(title);
	let dir = join(root, name);
	for (let n = 2; fs.exists(dir); n++) dir = join(root, `${name} ${n}`);
	const dirName = dir.split("/").pop()!;
	await mkdirs(fs, sourcesDir(dir));
	await mkdirs(fs, originalsDir(dir));
	await fs.write(join(dir, `${dirName}.md`), notebookHubText(title, emoji, today));
	await fs.write(mapPath(dir), newMapText(title, today));
	return { path: dir, name: dirName, title, emoji, hub: join(dir, `${dirName}.md`), created: today, sources: 0, done: 0 };
}

export async function createFolder(fs: StudyFs, parent: string, name: string): Promise<string> {
	const path = join(parent, safeName(name));
	if (fs.exists(path)) throw new Error(`같은 이름의 폴더가 있어요: ${safeName(name)}`);
	await mkdirs(fs, path);
	return path;
}

export interface ImportInput {
	notebook: string;
	/** Folder (`…/01 자료/키노트`) the note goes into. */
	folder: string;
	/** The file name as the user knows it (`보고서.pdf`) or a web address. */
	origin: string;
	result: ImportResult;
	/** The original file, kept in `99 작업실/원본/`. */
	original?: ArrayBuffer;
	today: string;
	/** Overrides the title taken from the file name. */
	title?: string;
}

export interface ImportedNote {
	path: string;
	id: string;
}

export async function importSource(fs: StudyFs, o: ImportInput): Promise<ImportedNote> {
	const src = sourcesDir(o.notebook);
	const folder = o.folder.startsWith(src) ? o.folder : src;
	await mkdirs(fs, folder);
	const ids = (await fs.under(src)).map((e) => String(e.fm?.id ?? ""));
	const id = nextSourceId(ids);
	let origin = o.origin;
	if (o.original) {
		const ext = /\.[^./]+$/.exec(o.origin)?.[0] ?? "";
		const stem = safeName(baseName(o.origin));
		const dir = originalsDir(o.notebook);
		await mkdirs(fs, dir);
		const path = freePath(fs, dir, `${id} ${stem}`, ext);
		await fs.writeBinary(path, o.original);
		origin = path.slice(o.notebook.length + 1);
	}
	const title = (o.title ?? o.result.title).trim() || "제목 없음";
	const path = freePath(fs, folder, safeName(title), ".md");
	await fs.write(path, buildSourceNote({ id, title, kind: o.result.kind as SourceKind, origin, captured: o.today, status: o.result.check ? STATUS_CHECK : STATUS_PENDING, raw: o.result.blocks }));
	return { path, id };
}

export async function moveSource(fs: StudyFs, path: string, toFolder: string): Promise<string> {
	const name = path.split("/").pop()!;
	let to = join(toFolder, name);
	if (to === path) return path;
	if (fs.exists(to)) to = freePath(fs, toFolder, baseOf(name), ".md");
	await mkdirs(fs, toFolder);
	await fs.rename(path, to);
	return to;
}

export async function renameSource(fs: StudyFs, path: string, title: string): Promise<string> {
	const dir = dirOf(path);
	const to = join(dir, `${safeName(title)}.md`);
	if (to === path) return path;
	if (fs.exists(to)) throw new Error("같은 이름의 소스가 이미 있어요.");
	await fs.rename(path, to);
	return to;
}

export async function renameFolder(fs: StudyFs, path: string, name: string): Promise<string> {
	const to = join(dirOf(path), safeName(name));
	if (to === path) return path;
	if (fs.exists(to)) throw new Error("같은 이름의 폴더가 있어요.");
	await fs.rename(path, to);
	return to;
}

export async function setStatus(fs: StudyFs, path: string, status: string): Promise<void> {
	await fs.process(path, (t) => setFmField(t, "status", status));
}

export async function writeSummary(fs: StudyFs, path: string, summaryMd: string): Promise<void> {
	await fs.process(path, (t) => setFmField(replaceSection(t, "정리본", summaryMd), "status", STATUS_DONE));
}

// -- 주석 ------------------------------------------------------------------------------------

export async function markHighlight(fs: StudyFs, path: string, anchor: string, start: number, end: number, today: string): Promise<string> {
	let id = "";
	await fs.process(path, (t) => {
		const r = addHighlight(t, { anchor, start, end, date: today });
		if (!r) throw new Error("그 자리에는 형광펜을 칠할 수 없어요. 이미 칠한 곳과 겹치거나 줄을 찾지 못했어요.");
		id = r.id;
		return r.text;
	});
	return id;
}

export async function askOnHighlight(fs: StudyFs, path: string, hid: string, question: string): Promise<void> {
	await fs.process(path, (t) => addThread(t, hid, question, "") ?? t);
}

export async function answerHighlight(fs: StudyFs, path: string, hid: string, answer: string): Promise<void> {
	await fs.process(path, (t) => answerLast(t, hid, answer) ?? t);
}

export async function dropHighlight(fs: StudyFs, path: string, hid: string): Promise<void> {
	await fs.process(path, (t) => removeHighlight(t, hid));
}

// -- 지식 체계도 -------------------------------------------------------------------------------

export async function saveMap(fs: StudyFs, nb: string, map: KnowledgeMap, today: string): Promise<void> {
	await fs.write(mapPath(nb), serializeMap(map, today));
}

/** Old versions of the map are kept in `99 작업실/체계도 기록/` before a rewrite. */
export async function archiveMap(fs: StudyFs, nb: string, today: string): Promise<void> {
	const mp = mapPath(nb);
	if (!fs.exists(mp)) return;
	const dir = join(nb, WORK_DIR, "체계도 기록");
	await mkdirs(fs, dir);
	const text = await fs.read(mp);
	const v = /^version:\s*(\S+)/m.exec(text)?.[1] ?? "1";
	await fs.write(freePath(fs, dir, `지식 체계도 v${v} ${today}`, ".md"), text);
}

// -- 그림 ------------------------------------------------------------------------------------

/** Put an uploaded picture into the 정리본 after an item (or at the top of a section). Returns its item id. */
export async function insertImage(fs: StudyFs, path: string, after: string, img: { url: string; alt: string; refs?: string[] }): Promise<string> {
	let id = "";
	await fs.process(path, (t) => {
		const r = insertImageAfter(t, after, img);
		if (!r) throw new Error("정리본에서 그 자리를 찾지 못했어요. 정리본이 아직 없거나 자리 표시가 바뀌었을 수 있어요.");
		id = r.id;
		return r.text;
	});
	return id;
}

export async function dropImage(fs: StudyFs, path: string, id: string): Promise<void> {
	await fs.process(path, (t) => removeImageItem(t, id) ?? t);
}

export async function renameImage(fs: StudyFs, path: string, id: string, alt: string): Promise<void> {
	await fs.process(path, (t) => setImageAlt(t, id, alt) ?? t);
}

/** The SVG a 도식 was drawn from is kept (not shown) so it can be edited and redrawn later. */
export async function saveDiagram(fs: StudyFs, nb: string, name: string, svg: string): Promise<string> {
	const dir = join(nb, WORK_DIR, "도식");
	await mkdirs(fs, dir);
	const path = freePath(fs, dir, safeName(name, 60), ".svg");
	await fs.write(path, svg);
	return path;
}
