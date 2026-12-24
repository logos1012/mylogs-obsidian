/**
 * 「참고자료」 of a 회사 project: the files are private S3 objects, the note keeps one link line each.
 *
 *   - 2026-12-24 [제안서.pdf](s3://버킷/private/projects/{id}/20261224-101530-a1b2c3-제안서.pdf) · 3.2MB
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
}
export interface MaterialLine extends Material {
	/** The whole line, without its line break. */
	raw: string;
	/** What a person wrote after the size. */
	memo: string;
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

/** `private/projects/{id}/{YYYYMMDD-HHmmss}-{random}-{name}`. Throws when the project has no usable id. */
export function materialKey(projectId: string, name: string, now: Date, random: string): string {
	const id = cut(slug(projectId), 80);
	if (!id) throw new Error("프로젝트 id가 없어요. 허브의 id를 먼저 넣어 주세요.");
	const ext = extOf(name);
	const stem = cut(slug(ext ? name.slice(0, -ext.length - 1) : name, true), 80).replace(/[-.]+$/, "") || "file";
	const stamp = `${isoDay(now).replace(/-/g, "")}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
	return `${MATERIALS_PREFIX}${id}/${stamp}-${random}-${stem}${ext ? `.${ext}` : ""}`;
}

export function sizeLabel(bytes: number): string {
	if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)}GB`;
	return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)}MB` : `${Math.max(1, Math.round(bytes / 1024))}KB`;
}

export const newMaterial = (o: { projectId: string; name: string; size: number; bucket: string; now: Date; random: string }): Material => ({
	date: isoDay(o.now),
	name: displayName(o.name),
	bucket: o.bucket,
	key: materialKey(o.projectId, o.name, o.now, o.random),
	size: sizeLabel(o.size),
});

// ───────────────────────── one line ─────────────────────────

const escapeLabel = (s: string) => s.replace(/[\\[\]*`<>|~$]|%(?=%)|=(?==)/g, "\\$&");
const unescapeLabel = (s: string) => s.replace(/\\([!-/:-@[-`{-~])/g, "$1");
/** Readable Korean stays; what would end or change the link is %-encoded. */
const encodeKey = (s: string) => s.replace(/[^\p{L}\p{M}\p{N}/._-]/gu, (c) => encodeURIComponent(c).replace(/[!'()*~]/g, (x) => `%${x.charCodeAt(0).toString(16).toUpperCase()}`));

const LINE_RE = /^[-*+] (\d{4}-\d{2}-\d{2}) \[((?:\\.|[^\\\]])+)\]\(s3:\/\/([a-z0-9][a-z0-9.-]{1,61}[a-z0-9])\/([^\s()<>]+)\)(?: · (\d+(?:\.\d+)?(?:B|KB|MB|GB)))?(?=\s|$)(.*)$/;

export function formatMaterial(m: Material): string {
	return `- ${m.date} [${escapeLabel(m.name)}](s3://${m.bucket}/${encodeKey(m.key)})${m.size ? ` · ${m.size}` : ""}`;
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
	return { date: m[1], name: unescapeLabel(m[2]), bucket: m[3], key, size: m[5] ?? "", memo: m[6].trim(), raw: line };
}

// ───────────────────────── the note ─────────────────────────

/** Newest first; the same day keeps the later line first. */
export function readMaterials(text: string): MaterialLine[] {
	const all = splitLinesKeepEol(text).map((l) => parseMaterial(stripEol(l))).filter((m): m is MaterialLine => !!m);
	return all.reverse().sort((a, b) => b.date.localeCompare(a.date));
}

export function newMaterialsNote(projectId: string, today: string): string {
	const id = /^[\p{L}\p{N}_-]+$/u.test(projectId) ? projectId : JSON.stringify(projectId);
	return `---\ntype: project-materials\nproject: ${id}\ncreated: ${today}\nupdated: ${today}\n---\n\n# 참고자료\n\n파일은 S3 비공개 폴더에 있고, 여기에는 링크만 남아요.\n`;
}

/** Add lines after the last material (and the notes indented under it), else at the end. A key already there is not added twice. */
export function addMaterials(text: string, items: Material[], today: string): string {
	const lines = splitLinesKeepEol(text);
	const parsed = lines.map((l) => parseMaterial(stripEol(l)));
	const have = new Set(parsed.filter((m) => m).map((m) => m!.key));
	const fresh = items.filter((m) => !have.has(m.key));
	if (!fresh.length) return text;
	const eol = /\r\n/.test(text) ? "\r\n" : "\n";
	let last = parsed.length - 1;
	while (last >= 0 && !parsed[last]) last--;
	let at = lines.length;
	if (last >= 0) for (at = last + 1; at < lines.length && /^[ \t]+\S/.test(lines[at]); ) at++;
	if (at > 0 && !lines[at - 1].endsWith("\n")) lines[at - 1] += eol;
	const add = fresh.map((m) => formatMaterial(m) + eol);
	if (last < 0 && at > frontmatterEnd(lines) && stripEol(lines[at - 1]).trim()) add.unshift(eol);
	lines.splice(at, 0, ...add);
	return setFrontmatterScalar(lines.join(""), "updated", today);
}

/** Take one line out, only when it is still exactly as it was read (null = it changed). */
export function dropMaterial(text: string, raw: string, today: string): string | null {
	const lines = splitLinesKeepEol(text);
	const i = lines.findIndex((l) => stripEol(l) === raw);
	if (i < 0 || !parseMaterial(raw)) return null;
	lines.splice(i, 1);
	return setFrontmatterScalar(lines.join(""), "updated", today);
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
