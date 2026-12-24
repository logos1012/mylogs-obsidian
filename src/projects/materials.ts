/**
 * 「참고자료」 of a project or a 업무함 건: the files are private S3 objects, the note keeps one link line each.
 *
 *   - 2026-12-24 [제안서.pdf](s3://버킷/private/projects/{id}/20261224-101530-a1b2c3-제안서.pdf) · 3.2MB
 *
 * A folder is a `## 이름` heading in that note and the lines under it; lines before the first heading are
 * in no folder. The S3 key does not know the folder, so links outlive every move and rename.
 * In a project a folder named after a numbered place (`## 40 회의`, `## 10 자료/입찰 공고`) is that place in
 * 「작업 자료」 (`./materials-places.ts`). A line that ends in `%%정리 전%%` waits for the AI to pick one;
 * what the AI says about a file is one note under it: `    - AI 요약: …`.
 *
 * Pure: keys, lines and note text. Presigned addresses never come through here.
 */

import { frontmatterEnd, splitLinesKeepEol, stripEol } from "../parser.ts";
import { isPrivateKey, PRIVATE_PREFIX } from "../studio/s3.ts";
import { setFrontmatterScalar } from "../writer.ts";

export const MATERIALS_NOTE = "99 작업실/10 자료/참고자료.md";
export const MATERIALS_PREFIX = `${PRIVATE_PREFIX}projects/`;
/** Up to here a file goes up in one request; above it, in pieces. */
export const ONE_SHOT_BYTES = 16 * 1024 * 1024;
export const MAX_BYTES = 5 * 1024 * 1024 * 1024;

export interface Material {
	/** `YYYY-MM-DD` */
	date: string;
	/** The name shown, as the file was called. */
	name: string;
	bucket: string;
	key: string;
	/** As written: `3.2MB`. */
	size: string;
	/** The folder's name; "" or absent (also in values stored before folders) = in no folder. */
	folder?: string;
	/** `%%정리 전%%`: the AI may file it by itself. Taken away once it is filed, moved or given up on. */
	wait?: boolean;
}
export interface MaterialLine extends Material {
	/** The whole line, without its line break. */
	raw: string;
	/** What a person wrote after the size. */
	memo: string;
	/** The AI's one line, without its label (`readMaterials` only). */
	ai?: string;
}

const pad = (n: number) => String(n).padStart(2, "0");
const isoDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const cut = (s: string, n: number) => [...s].slice(0, n).join("");
/** Letters, digits, `_` and `-` (and `.` where given); everything else becomes one `-`. */
const slug = (s: string, dots = false) => s.normalize("NFC").replace(dots ? /[^\p{L}\p{M}\p{N}._-]+/gu : /[^\p{L}\p{M}\p{N}_-]+/gu, "-").replace(/-{2,}/g, "-").replace(/^[-.]+|[-.]+$/g, "");

export function extOf(name: string): string {
	return /[^.\s/]\.([A-Za-z0-9]{1,10})$/.exec(name)?.[1].toLowerCase() ?? "";
}

/** The name as shown: one line, no control or direction-changing characters. */
export function displayName(name: string): string {
	return name.normalize("NFC").replace(/[\p{Cc}\u2028\u2029]+/gu, " ").replace(/\p{Cs}/gu, "").replace(/[\u202a-\u202e\u2066-\u2069]/g, "").trim() || "파일";
}

/** The S3 folder of the 업무함 건s, under `private/projects/` (the only place the AWS key may use). */
const INBOX_DIR = "inbox";
/** Throws when the project has no usable id. */
export function projectDir(id: string): string {
	const s = cut(slug(id), 80);
	if (!s) throw new Error("프로젝트 id가 없어요. 허브의 id를 먼저 넣어 주세요.");
	// A slug never starts with `-`, so a project called `inbox` cannot meet the 업무함 or another project.
	return s === INBOX_DIR ? `-${s}` : s;
}
/** `inbox/{건 id}`. Throws when the 건 has no usable id. */
export function requestDir(id: string): string {
	const s = cut(slug(id), 80);
	if (!s) throw new Error("이 건에 id가 없어요. 노트의 id를 먼저 넣어 주세요.");
	return `${INBOX_DIR}/${s}`;
}

/** `private/projects/{dir}/{YYYYMMDD-HHmmss}-{random}-{name}`; `dir` from `projectDir` or `requestDir`. */
export function materialKey(dir: string, name: string, now: Date, random: string): string {
	const ext = extOf(name);
	const stem = cut(slug(ext ? name.slice(0, -ext.length - 1) : name, true), 80).replace(/[-.]+$/, "") || "file";
	const stamp = `${isoDay(now).replace(/-/g, "")}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
	return `${MATERIALS_PREFIX}${dir}/${stamp}-${random}-${stem}${ext ? `.${ext}` : ""}`;
}

export function sizeLabel(bytes: number): string {
	if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)}GB`;
	return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)}MB` : `${Math.max(1, Math.round(bytes / 1024))}KB`;
}

export const newMaterial = (o: { dir: string; folder?: string; wait?: boolean; name: string; size: number; bucket: string; now: Date; random: string }): Material => ({
	date: isoDay(o.now),
	name: displayName(o.name),
	bucket: o.bucket,
	key: materialKey(o.dir, o.name, o.now, o.random),
	size: sizeLabel(o.size),
	...(o.folder ? { folder: o.folder } : {}),
	...(o.wait ? { wait: true } : {}),
});

// ───────────────────────── one line ─────────────────────────

const escapeLabel = (s: string) => s.replace(/[\\[\]*`<>|~$]|%(?=%)|=(?==)/g, "\\$&");
const unescapeLabel = (s: string) => s.replace(/\\([!-/:-@[-`{-~])/g, "$1");
/** Readable Korean stays; what would end or change the link is %-encoded. */
export const encodeKey = (s: string) => s.replace(/[^\p{L}\p{M}\p{N}/._-]/gu, (c) => encodeURIComponent(c).replace(/[!'()*~]/g, (x) => `%${x.charCodeAt(0).toString(16).toUpperCase()}`));

const LINE_RE = /^[-*+] (\d{4}-\d{2}-\d{2}) \[((?:\\.|[^\\\]])+)\]\(s3:\/\/([a-z0-9][a-z0-9.-]{1,61}[a-z0-9])\/([^\s()<>]+)\)(?: · (\d+(?:\.\d+)?(?:B|KB|MB|GB)))?(?=\s|$)(.*)$/;

/** An Obsidian comment: not shown when the note is read. */
const WAIT = "%%정리 전%%";
const noWait = (line: string) => line.replace(/[ \t]*%%정리 전%%/g, "");

export function formatMaterial(m: Material): string {
	return `- ${m.date} [${escapeLabel(m.name)}](s3://${m.bucket}/${encodeKey(m.key)})${m.size ? ` · ${m.size}` : ""}${m.wait ? ` ${WAIT}` : ""}`;
}

/** null for any other line, and for a link outside `private/projects/`. */
export function parseMaterial(line: string): MaterialLine | null {
	const m = LINE_RE.exec(line);
	if (!m) return null;
	let key: string;
	try {
		key = decodeURIComponent(m[4]);
	} catch {
		return null;
	}
	if (!key.startsWith(MATERIALS_PREFIX) || !isPrivateKey(key)) return null;
	const wait = m[6].includes(WAIT);
	return { date: m[1], name: unescapeLabel(m[2]), bucket: m[3], key, size: m[5] ?? "", memo: (wait ? noWait(m[6]) : m[6]).trim(), raw: line, ...(wait ? { wait } : {}) };
}

// ───────────────────────── the note ─────────────────────────

/** Longest folder name taken. */
const NAME_MAX = 60;

/** One line, no control, direction-changing or invisible characters. May be "". */
export function cleanFolderName(name: string): string {
	return name.normalize("NFC").replace(/[\p{Cc}\s]+/gu, " ").replace(/\p{Cs}|[\u200b\u2060\u202a-\u202e\u2066-\u2069]/gu, "").replace(/ {2,}/g, " ").trim();
}
/** Why this name cannot be a (new) folder's, or null. */
export function folderProblem(name: string, taken: string[]): string | null {
	const n = cleanFolderName(name);
	if (!n) return "폴더 이름을 적어 주세요.";
	if ([...n].length > NAME_MAX) return `폴더 이름은 ${NAME_MAX}자까지 쓸 수 있어요.`;
	return taken.includes(n) ? "같은 이름의 폴더가 있어요. 다른 이름을 적어 주세요." : null;
}

const plain = (s: string) => s.replace(/[\\[\]*`<>|~$#^]|%(?=%)|=(?==)/g, "\\$&");
const headLine = (name: string) => `## ${plain(cleanFolderName(name))}`;
const headName = (s: string) => cleanFolderName(unescapeLabel(s.replace(/(^|[ \t]+)#+[ \t]*$/, "")));

interface Section {
	/** "" = in no folder. */
	folder: string;
	/** Its heading line, -1 for the top of the note. */
	head: number;
	from: number;
	to: number;
}

/** Only `##` at the line start, outside code, opens a folder. A `#` after one ends it. */
function sectionsOf(lines: string[]): Section[] {
	const out: Section[] = [{ folder: "", head: -1, from: frontmatterEnd(lines), to: lines.length }];
	let fence = "";
	for (let i = out[0].from; i < lines.length; i++) {
		const s = stripEol(lines[i]);
		const f = /^(`{3,}|~{3,})(.*)$/.exec(s);
		if (fence) {
			if (f && f[1][0] === fence[0] && f[1].length >= fence.length && !f[2].trim()) fence = "";
			continue;
		}
		if (f && !(f[1][0] === "`" && f[2].includes("`"))) {
			fence = f[1];
			continue;
		}
		const h = /^(##?)(?:[ \t]+(.*))?$/.exec(s);
		const last = out[out.length - 1];
		if (!h || (h[1] === "#" && !last.folder)) continue;
		last.to = i;
		out.push({ folder: h[1] === "##" ? headName(h[2] ?? "") : "", head: i, from: i + 1, to: lines.length });
	}
	return out;
}

/** Folder names in the order of the note, empty folders too. Two headings with one name are one folder. */
export const readFolders = (text: string): string[] => [...new Set(sectionsOf(splitLinesKeepEol(text)).map((s) => s.folder))].filter(Boolean);

/** Newest first; the same day keeps the later line first. */
export function readMaterials(text: string): (MaterialLine & { folder: string })[] {
	const lines = splitLinesKeepEol(text);
	const all = sectionsOf(lines).flatMap((s) => lines.slice(s.from, s.to).flatMap((l, i) => {
		const m = parseMaterial(stripEol(l));
		if (!m) return [];
		const ai = aiLine(lines, s.from + i, s.to);
		return [{ ...m, folder: s.folder, ...(ai < 0 ? {} : { ai: unescapeLabel(AI_RE.exec(stripEol(lines[ai]))![1]) }) }];
	}));
	return all.reverse().sort((a, b) => b.date.localeCompare(a.date));
}

export function newMaterialsNote(id: string, today: string, kind: "project" | "request" = "project"): string {
	const v = /^[\p{L}\p{N}_-]+$/u.test(id) ? id : JSON.stringify(id);
	return `---\ntype: ${kind}-materials\n${kind}: ${v}\ncreated: ${today}\nupdated: ${today}\n---\n\n# 참고자료\n\n파일은 S3 비공개 폴더에 있고, 여기에는 링크만 남아요.\n`;
}

// ───────────────────────── changing the note ─────────────────────────
// Every change is planned on the newest text; null = what it was about is no longer there.

const isBlank = (l: string | undefined) => l !== undefined && !l.trim();
const eolOf = (text: string) => (/\r\n/.test(text) ? "\r\n" : "\n");
const done = (lines: string[], today: string) => setFrontmatterScalar(lines.join(""), "updated", today);

/** The end of a material: its line and the notes indented under it (after an empty line too). */
function blockEnd(lines: string[], i: number, to: number): number {
	let end = i + 1;
	for (let j = end; j < to; j++) {
		if (isBlank(lines[j])) continue;
		if (!(j === end ? /^[ \t]+\S/ : /^(?: {2,}|\t)\s*\S/).test(lines[j])) break;
		end = j + 1;
	}
	return end;
}

const AI_RE = /^[ \t]+[-*+] AI 요약: (.*)$/;
/** The AI's line under the material at `i`, or -1. */
function aiLine(lines: string[], i: number, to: number): number {
	for (let j = i + 1, end = blockEnd(lines, i, to); j < end; j++) if (AI_RE.test(stripEol(lines[j]))) return j;
	return -1;
}
const eolAt = (l: string) => l.slice(stripEol(l).length);

/** Put whole lines in at `at`, set apart by empty lines unless they go on a list. */
function insert(lines: string[], at: number, add: string[], eol: string, onList: boolean): void {
	const block = add.map((l) => (l.endsWith("\n") ? l : l + eol));
	if (at > 0 && !lines[at - 1].endsWith("\n")) lines[at - 1] += eol;
	if (!onList) {
		if (at > frontmatterEnd(lines) && !isBlank(lines[at - 1])) block.unshift(eol);
		if (at < lines.length && !isBlank(lines[at])) block.push(eol);
	}
	lines.splice(at, 0, ...block);
}
/** After the last line with text in `s`. */
function endOfText(lines: string[], s: Section): number {
	let at = s.to;
	while (at > s.from && isBlank(lines[at - 1])) at--;
	return at;
}
/** After the last material of the folder, else after its text. */
function insertMaterials(lines: string[], folder: string, add: string[], eol: string): void {
	const own = sectionsOf(lines).filter((s) => s.folder === folder);
	for (const s of [...own].reverse()) {
		for (let i = s.to - 1; i >= s.from; i--) if (parseMaterial(stripEol(lines[i]))) return insert(lines, blockEnd(lines, i, s.to), add, eol, true);
	}
	insert(lines, endOfText(lines, own[0]), add, eol, false);
}
/** Lines were taken out at `at`: do not leave two empty lines where there was one on each side. */
function closeGap(lines: string[], at: number): void {
	if (at > 0 && isBlank(lines[at - 1]) && isBlank(lines[at])) lines.splice(at, 1);
}

/** The note with a `## folder` for `folder`, at its end when it was not there. */
const withFolder = (text: string, folder: string, today: string) => (readFolders(text).includes(folder) ? text : addFolder(text, folder, today));

/**
 * Add lines to their folders; a folder that is gone (or renamed) = in no folder, unless `make` says it may be
 * written again (a numbered place). A key already there is not added twice.
 */
export function addMaterials(text: string, items: Material[], today: string, make: (folder: string) => boolean = () => false): string {
	const have = new Set(readMaterials(text).map((m) => m.key));
	for (const m of items) if (m.folder && !have.has(m.key) && make(m.folder)) text = withFolder(text, m.folder, today);
	const lines = splitLinesKeepEol(text);
	const folders = readFolders(text);
	const groups = new Map<string, string[]>();
	for (const m of items) {
		if (have.has(m.key)) continue;
		const folder = m.folder && folders.includes(m.folder) ? m.folder : "";
		groups.set(folder, [...(groups.get(folder) ?? []), formatMaterial(m)]);
	}
	if (!groups.size) return text;
	for (const [folder, add] of groups) insertMaterials(lines, folder, add, eolOf(text));
	return done(lines, today);
}

type Where = Pick<MaterialLine, "raw" | "folder">;
/** The line exactly as it was read, in the folder it was read in. */
function find(lines: string[], m: Where): { at: number; to: number } | null {
	if (!parseMaterial(m.raw)) return null;
	for (const s of sectionsOf(lines)) {
		if (s.folder !== (m.folder ?? "")) continue;
		for (let i = s.from; i < s.to; i++) if (stripEol(lines[i]) === m.raw) return { at: i, to: s.to };
	}
	return null;
}

/** Take one line out, only when it is still exactly as it was read. */
export function dropMaterial(text: string, m: Where, today: string): string | null {
	const lines = splitLinesKeepEol(text);
	const f = find(lines, m);
	if (!f) return null;
	const ai = aiLine(lines, f.at, f.to);
	if (ai >= 0) lines.splice(ai, 1);
	lines.splice(f.at, 1);
	return done(lines, today);
}

/** Move a line and the notes indented under it. `to` "" = out of its folder. Moved by hand = no longer waiting for the AI. */
export function moveMaterial(text: string, m: Where, to: string, today: string): string | null {
	const lines = splitLinesKeepEol(text);
	const f = find(lines, m);
	if (!f || (to && !readFolders(text).includes(to))) return null;
	if (to === (m.folder ?? "")) return text;
	const block = lines.splice(f.at, blockEnd(lines, f.at, f.to) - f.at);
	block[0] = noWait(block[0]);
	closeGap(lines, f.at);
	insertMaterials(lines, to, block, eolOf(text));
	return done(lines, today);
}

/** An unclosed code block would swallow the headings after it: never save that. */
function withFolders(text: string, want: string[]): string {
	if (JSON.stringify(readFolders(text)) !== JSON.stringify(want)) throw new Error("노트에 닫히지 않은 코드 칸이 있어요. 노트를 열어 먼저 고쳐 주세요.");
	return text;
}

/** A new folder at the end of the note. Throws when the name cannot be used. */
export function addFolder(text: string, name: string, today: string): string {
	const folders = readFolders(text);
	const why = folderProblem(name, folders);
	if (why) throw new Error(why);
	const lines = splitLinesKeepEol(text);
	insert(lines, lines.length, [headLine(name)], eolOf(text), false);
	return withFolders(done(lines, today), [...folders, cleanFolderName(name)]);
}

export function renameFolder(text: string, from: string, to: string, today: string): string | null {
	const folders = readFolders(text);
	if (!from || !folders.includes(from)) return null;
	if (cleanFolderName(to) === from) return text;
	const why = folderProblem(to, folders);
	if (why) throw new Error(why);
	const lines = splitLinesKeepEol(text);
	for (const s of sectionsOf(lines)) if (s.folder === from) lines[s.head] = headLine(to) + lines[s.head].slice(stripEol(lines[s.head]).length);
	return done(lines, today);
}

/** Take the heading away; everything under it goes to the top part of the note, in no folder. */
export function removeFolder(text: string, name: string, today: string): string | null {
	const folders = readFolders(text);
	if (!name || !folders.includes(name)) return null;
	const lines = splitLinesKeepEol(text);
	const eol = eolOf(text);
	for (let s; (s = sectionsOf(lines).find((x) => x.folder === name)); ) {
		const body = lines.slice(s.from, endOfText(lines, s));
		while (isBlank(body[0])) body.shift();
		lines.splice(s.head, s.to - s.head);
		closeGap(lines, s.head);
		if (!body.length) continue;
		const top = sectionsOf(lines)[0];
		const at = endOfText(lines, top);
		let last = at - 1;
		while (last >= top.from && !parseMaterial(stripEol(lines[last]))) last--;
		insert(lines, at, body, eol, last >= top.from && blockEnd(lines, last, top.to) === at && !!parseMaterial(stripEol(body[0])));
	}
	return withFolders(done(lines, today), folders.filter((f) => f !== name));
}

// ───────────────────────── filed by the AI ─────────────────────────

/** The line of `key` in `folder`, whatever else was written on it meanwhile. */
function findKey(lines: string[], key: string, folder: string): { at: number; to: number; m: MaterialLine } | null {
	for (const s of sectionsOf(lines)) {
		if (s.folder !== folder) continue;
		for (let i = s.from; i < s.to; i++) {
			const m = parseMaterial(stripEol(lines[i]));
			if (m?.key === key) return { at: i, to: s.to, m };
		}
	}
	return null;
}

/** Every change of 「정리 전」 on lines in no folder. Lines moved or taken out meanwhile are left alone. */
export function setWaiting(text: string, keys: string[], on: boolean, today: string): string {
	const lines = splitLinesKeepEol(text);
	let n = 0;
	for (const key of keys) {
		const f = findKey(lines, key, "");
		if (!f || !!f.m.wait === on) continue;
		const l = lines[f.at];
		lines[f.at] = on ? `${stripEol(l).trimEnd()} ${WAIT}${eolAt(l)}` : noWait(l);
		n++;
	}
	return n ? done(lines, today) : text;
}

/**
 * What the AI decided, on the newest text: only a line still in no folder and still waiting (null = the user was
 * faster). `summary` replaces the AI's own earlier line; notes of a person are not touched. `to` "" = it stays there.
 */
export function fileByAi(text: string, key: string, to: string, summary: string, today: string): string | null {
	const lines = splitLinesKeepEol(text);
	const f = findKey(lines, key, "");
	if (!f?.m.wait) return null;
	const eol = eolOf(text);
	lines[f.at] = noWait(lines[f.at]);
	const old = aiLine(lines, f.at, f.to);
	const last = eolAt(lines[old < 0 ? f.at : old]) || eol;
	if (summary) {
		if (old < 0 && !eolAt(lines[f.at])) lines[f.at] += eol;
		lines.splice(old < 0 ? f.at + 1 : old, old < 0 ? 0 : 1, `    - AI 요약: ${plain(summary)}${last}`);
	}
	const next = done(lines, today);
	if (!to) return next;
	const m = readMaterials(next).find((x) => x.key === key && !x.folder);
	return m ? moveMaterial(withFolder(next, to, today), m, to, today) : null;
}

/** 「되돌리기」: out of the folder the AI chose, without the AI's line, and not waiting again. */
export function undoAi(text: string, key: string, folder: string, today: string): string | null {
	const lines = splitLinesKeepEol(text);
	const f = findKey(lines, key, folder);
	if (!f) return null;
	const ai = aiLine(lines, f.at, f.to);
	if (ai >= 0) lines.splice(ai, 1);
	lines[f.at] = noWait(lines[f.at]);
	const next = done(lines, today);
	return folder ? moveMaterial(next, { raw: stripEol(lines[f.at]), folder }, "", today) : next;
}

/** Take away the heading of `folder` when nothing at all is under it. */
export function dropEmptyFolder(text: string, folder: string, today: string): string {
	const lines = splitLinesKeepEol(text);
	const own = sectionsOf(lines).filter((s) => folder && s.folder === folder);
	if (!own.length || own.some((s) => lines.slice(s.from, s.to).some((l) => !isBlank(l)))) return text;
	return removeFolder(text, folder, today) ?? text;
}

// ───────────────────────── opening ─────────────────────────

const MEDIA = /^(mp4|m4v|mov|webm|avi|mkv|mp3|m4a|aac|wav|ogg|flac)$/;
/** What a browser shows by itself. The rest (한글 · 오피스 · html …) downloads. */
const INLINE = /^(pdf|png|jpe?g|gif|webp|mp4|m4v|mov|webm|mp3|m4a|aac|wav|ogg|flac)$/;

/** Seconds a temporary address lives: 5 minutes, 1 hour for video and audio (they load while playing). */
export const expiresFor = (key: string): number => (MEDIA.test(extOf(key)) ? 3600 : 300);

/** Content-Disposition with the original file name. */
export function dispositionFor(m: Pick<Material, "name" | "key">): string {
	const ext = extOf(m.key);
	const name = ext && extOf(m.name) !== ext ? `${m.name}.${ext}` : m.name;
	const star = encodeURIComponent(name.replace(/[\\/]/g, "_")).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
	return `${INLINE.test(ext) ? "inline" : "attachment"}; filename="file${ext ? `.${ext}` : ""}"; filename*=UTF-8''${star}`;
}
