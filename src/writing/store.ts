/**
 * 글쓰기 스튜디오 — vault reads and writes. Pieces live in `{요소 폴더}/02 산출물/`.
 * The folder is made when the first piece is (Flywheel AGENTS 「2」: 처음 필요할 때 만든다).
 */

import { normalizePath, TFile, TFolder, type App } from "obsidian";
import type { MyLogsSettings } from "../settings.ts";
import { loadWheel, loadWheelCached } from "../flywheel/actions.ts";
import type { FlywheelElement } from "../flywheel/model.ts";
import { branchTopics, countNodes, parseMindmap } from "../mindmap/model.ts";
import { compareNewest, nameMatchesTitle, newPieceText, OUTPUT_DIR, parsePiece, pieceBaseName, sameText, withPiece, bodyOfPiece, type Piece } from "./model.ts";

export interface WritingHost {
	app: App;
	settings: MyLogsSettings;
}

export interface WritingData {
	element: FlywheelElement;
	pieces: Piece[];
}

/** The element whose hub says `workspace: writing` (사용자: 글쓰기). */
export async function writingElement(h: WritingHost, fresh = false): Promise<FlywheelElement | null> {
	const w = fresh ? await loadWheel(h) : await loadWheelCached(h);
	return w.elements.find((e) => e.workspace === "writing" && e.status !== "폐기" && e.folder) ?? null;
}

export const outputDir = (e: FlywheelElement) => normalizePath(`${e.folder}/${OUTPUT_DIR}`);

/** Mind maps of the 서재: `02 산출물/마인드맵/` (src/mindmap). */
export const MAPS_DIR = "마인드맵";
export const mapsDir = (e: FlywheelElement) => normalizePath(`${outputDir(e)}/${MAPS_DIR}`);

/** Is `path` a piece of this element (any `.md` under `02 산출물/`; 첨부 · 작품 · 마인드맵 excluded)? */
export function isPiecePath(e: FlywheelElement, path: string): boolean {
	const dir = outputDir(e) + "/";
	if (!path.startsWith(dir) || !path.endsWith(".md")) return false;
	const rest = path.slice(dir.length);
	return !rest.startsWith("첨부/") && !rest.startsWith("작품/") && !rest.startsWith(`${MAPS_DIR}/`);
}

function fileOf(app: App, path: string): TFile | null {
	const f = app.vault.getAbstractFileByPath(normalizePath(path));
	return f instanceof TFile ? f : null;
}

export async function loadWriting(h: WritingHost, fresh = false): Promise<WritingData | null> {
	const element = await writingElement(h, fresh);
	if (!element) return null;
	const files = h.app.vault.getMarkdownFiles().filter((f) => isPiecePath(element, f.path));
	const pieces = await Promise.all(files.map(async (f) => parsePiece(f.path, f.basename, await h.app.vault.cachedRead(f))));
	pieces.sort(compareNewest);
	return { element, pieces };
}

export async function readPiece(app: App, path: string): Promise<Piece | null> {
	const f = fileOf(app, path);
	return f ? parsePiece(f.path, f.basename, await app.vault.read(f)) : null;
}

async function ensureFolder(app: App, path: string): Promise<void> {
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
	return f.children.filter((c): c is TFile => c instanceof TFile).map((c) => c.basename);
}

/** A new empty piece written now. Returns its path. */
export async function createPiece(app: App, e: FlywheelElement, now = new Date(), prompt?: { topic: string; date: string }): Promise<string> {
	const dir = outputDir(e);
	await ensureFolder(app, dir);
	const date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
	const name = pieceBaseName(date, "", namesIn(app, dir));
	const path = `${dir}/${name}.md`;
	await app.vault.create(path, newPieceText(now, "", prompt));
	return path;
}

export class ConflictError extends Error {
	constructor() {
		super("파일이 다른 곳에서 바뀌었어요");
	}
}

/**
 * Write body + title. `expectBody` is the body the editor last synced with: when the file now holds
 * something else (edited elsewhere), nothing is written and `ConflictError` is thrown. Returns the
 * text written.
 */
export async function savePiece(app: App, path: string, body: string, title: string, expectBody: string | null): Promise<string> {
	const f = fileOf(app, path);
	if (!f) throw new Error("글 파일을 찾지 못했어요");
	let written = "";
	await app.vault.process(f, (text) => {
		if (expectBody !== null && !sameText(bodyOfPiece(text), expectBody)) throw new ConflictError();
		written = withPiece(text, body, title, new Date());
		return written;
	});
	return written;
}

/**
 * Rename the file to `YYYY-MM-DD 제목.md` when the title changed (date = the piece's date).
 * Link-aware (`fileManager.renameFile`). Returns the path after the rename.
 */
export async function renameToTitle(app: App, path: string, date: string, title: string): Promise<string> {
	const f = fileOf(app, path);
	if (!f || !date) return path;
	if (nameMatchesTitle(f.basename, date, title)) return path;
	const dir = f.parent?.path ?? "";
	const taken = namesIn(app, dir).filter((n) => n !== f.basename);
	const name = pieceBaseName(date, title, taken);
	if (name === f.basename) return path;
	const next = normalizePath(`${dir}/${name}.md`);
	await app.fileManager.renameFile(f, next);
	return next;
}

/** Move a piece to the trash (Obsidian's trash setting). */
export async function trashPiece(app: App, path: string): Promise<void> {
	const f = fileOf(app, path);
	if (f) await app.fileManager.trashFile(f);
}

export interface MapSummary {
	path: string;
	title: string;
	nodes: number;
	branches: string[];
	/** Last change, ms. */
	mtime: number;
}

/** The mind maps in `02 산출물/마인드맵/`, newest change first. */
export const listMaps = (app: App, e: FlywheelElement): Promise<MapSummary[]> => listMapsIn(app, mapsDir(e));

/** The mind maps under one folder, newest change first. */
export async function listMapsIn(app: App, folder: string): Promise<MapSummary[]> {
	const dir = folder + "/";
	const files = app.vault.getMarkdownFiles().filter((f) => f.path.startsWith(dir));
	const out = await Promise.all(
		files.map(async (f) => {
			const doc = parseMindmap(await app.vault.cachedRead(f), f.basename);
			return { path: f.path, title: doc.root.topic || f.basename, nodes: countNodes(doc.root), branches: branchTopics(doc.root), mtime: f.stat.mtime };
		}),
	);
	return out.sort((a, b) => b.mtime - a.mtime);
}
