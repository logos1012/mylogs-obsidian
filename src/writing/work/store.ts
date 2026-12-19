/**
 * 작품 — vault reads and writes. Works live in `{글쓰기 요소}/02 산출물/작품/{작품}/` (model.ts).
 * Folders are made when first needed (자료, 내보내기, 99 작업실).
 */

import { normalizePath, TFile, TFolder, type App } from "obsidian";
import type { FlywheelElement } from "../../flywheel/model.ts";
import { ConflictError, outputDir } from "../store.ts";
import { safeTitle, sameText, stampOf } from "../model.ts";
import {
	adoptLoose,
	binderMarkdown,
	binderPaths,
	type Binder,
	buildBinder,
	docBaseName,
	docBodyOf,
	DRAFT_DIR,
	fileDoc,
	mapDoc,
	flatten,
	insertNode,
	type Loc,
	LOG_FILE,
	newDocId,
	newDocText,
	newWorkText,
	parseBinderItems,
	parseDoc,
	parseLog,
	parseWorkMeta,
	pruneMissing,
	RESEARCH_DIR,
	type Section,
	SNAP_DIR,
	snapshotName,
	snapshotText,
	upsertLog,
	withDocBody,
	withDocNotes,
	type WorkDoc,
	type WorkMeta,
	WORKS_DIR,
	writeBinder,
	type LogEntry,
} from "./model.ts";
import { parseFrontmatterText, valueToString } from "../../pinboard/model.ts";
import { isMindmapText, newMindmapText, parseMindmap } from "../../mindmap/model.ts";
import { toIsoDate } from "../../parser.ts";

export const worksDir = (e: FlywheelElement) => normalizePath(`${outputDir(e)}/${WORKS_DIR}`);

export function fileOf(app: App, path: string): TFile | null {
	const f = app.vault.getAbstractFileByPath(normalizePath(path));
	return f instanceof TFile ? f : null;
}

export async function ensureFolder(app: App, path: string): Promise<void> {
	const parts = normalizePath(path).split("/");
	let cur = "";
	for (const p of parts) {
		cur = cur ? `${cur}/${p}` : p;
		const f = app.vault.getAbstractFileByPath(cur);
		if (f instanceof TFolder) continue;
		if (f) throw new Error(`폴더 자리에 파일이 있어요: ${cur}`);
		await app.vault.createFolder(cur);
	}
}

function namesIn(app: App, dir: string): string[] {
	const f = app.vault.getAbstractFileByPath(dir);
	if (!(f instanceof TFolder)) return [];
	return f.children.map((c) => (c instanceof TFile ? c.basename : c.name));
}

function filesUnder(app: App, dir: string): TFile[] {
	const f = app.vault.getAbstractFileByPath(normalizePath(dir));
	const out: TFile[] = [];
	const walk = (x: TFolder) => {
		for (const c of x.children) {
			if (c instanceof TFile) out.push(c);
			else if (c instanceof TFolder) walk(c);
		}
	};
	if (f instanceof TFolder) walk(f);
	return out;
}

// ───────────────────────── works ─────────────────────────

/** The hub of the work folder (`{폴더}/{폴더}.md`, else any root `.md` with `type: writing-work`). */
function hubOfFolder(app: App, folder: TFolder): TFile | null {
	const same = folder.children.find((c): c is TFile => c instanceof TFile && c.extension === "md" && c.basename === folder.name);
	if (same) return same;
	for (const c of folder.children) {
		if (!(c instanceof TFile) || c.extension !== "md") continue;
		if (app.metadataCache.getFileCache(c)?.frontmatter?.["type"] === "writing-work") return c;
	}
	return null;
}

export interface WorkSummary {
	meta: WorkMeta;
	docs: number;
	chars: number;
	updated: string;
}

/** Every work with its draft size. */
export async function listWorks(app: App, e: FlywheelElement): Promise<WorkSummary[]> {
	const root = app.vault.getAbstractFileByPath(worksDir(e));
	if (!(root instanceof TFolder)) return [];
	const out: WorkSummary[] = [];
	for (const c of root.children) {
		if (!(c instanceof TFolder)) continue;
		const hub = hubOfFolder(app, c);
		if (!hub) continue;
		try {
			const w = await loadWork(app, hub.path, false);
			if (!w) continue;
			const draft = flatten(w.binder.원고);
			const updated = [w.meta.updated, ...[...w.docs.values()].map((x) => x.updated)].sort().pop() ?? "";
			out.push({ meta: w.meta, docs: draft.length, chars: draftChars(w), updated });
		} catch {
			/* skip a broken work */
		}
	}
	return out.sort((a, b) => b.updated.localeCompare(a.updated) || a.meta.title.localeCompare(b.meta.title));
}

export interface Work {
	meta: WorkMeta;
	binder: Binder;
	docs: Map<string, WorkDoc>;
	log: LogEntry[];
}

export const draftChars = (w: Work) => flatten(w.binder.원고).reduce((n, it) => n + (w.docs.get(it.path)?.chars ?? 0), 0);

/**
 * Read a work. Files dropped into 원고/·자료/ by hand join the binder at the end; items whose file
 * is gone leave it. With `fix` that change is written back to the hub.
 */
export async function loadWork(app: App, hubPath: string, fix = true): Promise<Work | null> {
	const hub = fileOf(app, hubPath);
	if (!hub) return null;
	const text = await app.vault.cachedRead(hub);
	const meta = parseWorkMeta(hub.path, text);
	const resolve = (link: string) => app.metadataCache.getFirstLinkpathDest(link, hub.path)?.path ?? null;
	const binder = buildBinder(parseBinderItems(text), resolve);
	// links pointing outside the work stay (자료 can be anywhere), missing ones go
	let changed = pruneMissing(binder, (p) => !!fileOf(app, p));
	const draftFiles = filesUnder(app, `${meta.folder}/${DRAFT_DIR}`).filter((f) => f.extension === "md");
	const researchFiles = filesUnder(app, `${meta.folder}/${RESEARCH_DIR}`);
	changed = adoptLoose(binder, "원고", sortByCreated(app, draftFiles)) || changed;
	changed = adoptLoose(binder, "자료", researchFiles.map((f) => f.path)) || changed;
	if (changed && fix) await saveBinder(app, hub.path, binder);

	const docs = new Map<string, WorkDoc>();
	for (const p of binderPaths(binder)) {
		const f = fileOf(app, p);
		if (!f) continue;
		if (f.extension === "md") {
			const text = await app.vault.cachedRead(f);
			docs.set(p, isMindmapText(text) ? mapDoc(p, f.basename, parseMindmap(text, f.basename).root.topic) : parseDoc(p, f.basename, text));
		}
		else docs.set(p, fileDoc(p, f.name));
	}
	const logFile = fileOf(app, `${meta.folder}/${LOG_FILE}`);
	const log = logFile ? parseLog(await app.vault.cachedRead(logFile)) : [];
	return { meta, binder, docs, log };
}

function sortByCreated(app: App, files: TFile[]): string[] {
	const key = (f: TFile) => valueToString(app.metadataCache.getFileCache(f)?.frontmatter?.["created"]) || new Date(f.stat.ctime).toISOString();
	return files.sort((a, b) => key(a).localeCompare(key(b))).map((f) => f.path);
}

/** Write the binder into the hub's 「## 원고」「## 자료」「## 휴지통」 lists. */
export async function saveBinder(app: App, hubPath: string, binder: Binder): Promise<void> {
	const hub = fileOf(app, hubPath);
	if (!hub) throw new Error("작품 허브를 찾지 못했어요");
	const link = (p: string) => {
		const f = fileOf(app, p);
		return f ? app.fileManager.generateMarkdownLink(f, hub.path) : `[[${p}]]`;
	};
	const md = binderMarkdown(binder, link);
	await app.vault.process(hub, (text) => writeBinder(text, md));
}

/** A new work with one empty document. Returns the hub path. */
export async function createWork(app: App, e: FlywheelElement, title: string, target = 0, deadline = ""): Promise<string> {
	const root = worksDir(e);
	await ensureFolder(app, root);
	const name = docBaseName(title, namesIn(app, root));
	const folder = `${root}/${name}`;
	await ensureFolder(app, `${folder}/${DRAFT_DIR}`);
	const now = new Date();
	const docPath = `${folder}/${DRAFT_DIR}/${safeTitle("")}.md`;
	await app.vault.create(docPath, newDocText("", now, newDocId()));
	const hubPath = `${folder}/${name}.md`;
	await app.vault.create(hubPath, newWorkText(title.trim() || name, now, `[[${DRAFT_DIR}/${safeTitle("")}]]`, target, deadline));
	return hubPath;
}

/** Work settings in the hub frontmatter (empty string = remove the value). */
export async function setWorkMeta(app: App, hubPath: string, patch: Record<string, string | number | boolean>): Promise<void> {
	const hub = fileOf(app, hubPath);
	if (!hub) return;
	await app.fileManager.processFrontMatter(hub, (fm: Record<string, unknown>) => {
		for (const [k, v] of Object.entries(patch)) fm[k] = v === "" ? "" : v;
		fm["updated"] = toIsoDate(new Date());
	});
}

// ───────────────────────── documents ─────────────────────────

/** A new document in 원고/ (or 자료/ for the 자료 section) placed at `loc`. Returns its path. */
export async function createDoc(app: App, w: Work, title: string, loc: Loc): Promise<string> {
	const dir = `${w.meta.folder}/${loc.section === "자료" ? RESEARCH_DIR : DRAFT_DIR}`;
	await ensureFolder(app, dir);
	const name = docBaseName(title, namesIn(app, dir));
	const path = normalizePath(`${dir}/${name}.md`);
	await app.vault.create(path, newDocText(title, new Date(), newDocId(), loc.section === "자료" ? "note" : "doc"));
	insertNode(w.binder, path, loc);
	await saveBinder(app, w.meta.path, w.binder);
	return path;
}

/** A new mind map in 자료/ placed at `loc`. Returns its path. */
export async function createMapDoc(app: App, w: Work, title: string, loc: Loc): Promise<string> {
	const dir = `${w.meta.folder}/${RESEARCH_DIR}`;
	await ensureFolder(app, dir);
	const name = docBaseName(title || "마인드맵", namesIn(app, dir));
	const path = normalizePath(`${dir}/${name}.md`);
	await app.vault.create(path, newMindmapText(title || name, new Date()));
	insertNode(w.binder, path, loc);
	await saveBinder(app, w.meta.path, w.binder);
	return path;
}

export async function readDoc(app: App, path: string): Promise<WorkDoc | null> {
	const f = fileOf(app, path);
	if (!f) return null;
	return f.extension === "md" ? parseDoc(f.path, f.basename, await app.vault.read(f)) : fileDoc(f.path, f.name);
}

/** Write the body (메모 kept). Throws `ConflictError` when the body changed elsewhere. */
export async function saveDoc(app: App, path: string, body: string, title: string, expectBody: string | null): Promise<string> {
	const f = fileOf(app, path);
	if (!f) throw new Error("문서 파일을 찾지 못했어요");
	let written = "";
	await app.vault.process(f, (text) => {
		if (expectBody !== null && !sameText(docBodyOf(text), expectBody)) throw new ConflictError();
		written = withDocBody(text, body, title, new Date());
		return written;
	});
	return written;
}

export async function saveNotes(app: App, path: string, notes: string): Promise<void> {
	const f = fileOf(app, path);
	if (f) await app.vault.process(f, (text) => withDocNotes(text, notes, new Date()));
}

/** Rename the file after its title (same folder, link-aware). Returns the path after. */
export async function renameDoc(app: App, path: string, title: string): Promise<string> {
	const f = fileOf(app, path);
	if (!f) return path;
	const want = safeTitle(title);
	if (f.basename === want || f.basename.replace(/ \d+$/, "") === want) return path;
	const dir = f.parent?.path ?? "";
	const name = docBaseName(title, namesIn(app, dir).filter((n) => n !== f.basename));
	if (name === f.basename) return path;
	const next = normalizePath(`${dir ? dir + "/" : ""}${name}.${f.extension}`);
	await app.fileManager.renameFile(f, next);
	return next;
}

export type DocPatch = Partial<{ synopsis: string; status: string; label: string; keywords: string[]; target: number | ""; compile: boolean; title: string; id: string }>;

/** Inspector fields (frontmatter through Obsidian, so YAML stays valid). */
export async function setDocMeta(app: App, path: string, patch: DocPatch): Promise<void> {
	const f = fileOf(app, path);
	if (!f || f.extension !== "md") return;
	await app.fileManager.processFrontMatter(f, (fm: Record<string, unknown>) => {
		for (const [k, v] of Object.entries(patch)) fm[k] = v;
		fm["updated"] = toIsoDate(new Date());
	});
}

/** Files in 휴지통 go to Obsidian's trash; the section empties. */
export async function emptyTrash(app: App, w: Work): Promise<number> {
	const paths = flatten(w.binder.휴지통).map((x) => x.path);
	for (const p of paths) {
		const f = fileOf(app, p);
		if (f) await app.fileManager.trashFile(f);
	}
	w.binder.휴지통 = [];
	await saveBinder(app, w.meta.path, w.binder);
	return paths.length;
}

// ───────────────────────── progress ─────────────────────────

/** Today's total in `99 작업실/분량 기록.md` (only when it changed). */
export async function recordProgress(app: App, w: Work, total: number, startIfNew: number): Promise<void> {
	const today = toIsoDate(new Date());
	const cur = w.log.find((e) => e.date === today);
	if (cur && cur.total === total) return;
	if (!cur && !w.log.length && total === startIfNew) return; // nothing written yet: no file
	const path = normalizePath(`${w.meta.folder}/${LOG_FILE}`);
	const f = fileOf(app, path);
	if (f) await app.vault.process(f, (t) => upsertLog(t, today, total, startIfNew));
	else {
		await ensureFolder(app, path.slice(0, path.lastIndexOf("/")));
		await app.vault.create(path, upsertLog("", today, total, startIfNew));
	}
	const f2 = fileOf(app, path);
	if (f2) w.log = parseLog(await app.vault.read(f2));
}

// ───────────────────────── snapshots ─────────────────────────

export interface Snapshot {
	path: string;
	at: string;
	name: string;
	body: string;
}

/** The doc's id (made and saved when missing). */
async function docId(app: App, d: WorkDoc): Promise<string> {
	if (d.id) return d.id;
	const id = newDocId();
	await setDocMeta(app, d.path, { id });
	d.id = id;
	return id;
}

const snapDir = (w: Work, id: string) => normalizePath(`${w.meta.folder}/${SNAP_DIR}/${id}`);

export async function takeSnapshot(app: App, w: Work, d: WorkDoc, body: string, label = ""): Promise<string> {
	const id = await docId(app, d);
	const dir = snapDir(w, id);
	await ensureFolder(app, dir);
	const now = new Date();
	const name = docBaseName(snapshotName(now, label), namesIn(app, dir));
	const path = `${dir}/${name}.md`;
	await app.vault.create(path, snapshotText(d.title, body, now, label));
	return path;
}

export async function listSnapshots(app: App, w: Work, d: WorkDoc): Promise<Snapshot[]> {
	if (!d.id) return [];
	const out: Snapshot[] = [];
	for (const f of filesUnder(app, snapDir(w, d.id))) {
		if (f.extension !== "md") continue;
		const text = await app.vault.cachedRead(f);
		const { data, body } = parseFrontmatterText(text);
		out.push({ path: f.path, at: valueToString(data["at"]) || f.basename, name: valueToString(data["name"]), body: body.replace(/^\n+/, "").replace(/\s+$/, "") });
	}
	return out.sort((a, b) => b.at.localeCompare(a.at) || b.path.localeCompare(a.path));
}

export async function deleteSnapshot(app: App, path: string): Promise<void> {
	const f = fileOf(app, path);
	if (f) await app.fileManager.trashFile(f);
}

export const nowStamp = () => stampOf(new Date());
export type { Section };
