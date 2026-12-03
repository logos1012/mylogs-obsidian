/**
 * Wake Up Jake 스튜디오 — the pure part (PRD `05 Project Folders/개인/실험 영상 제작 체계 만들기/01 초안/
 * Wake Up Jake 스튜디오 PRD.md` 「4」「5-2」「5-3」, 시안 `99 작업실/Wake Up Jake 스튜디오 설계.html`).
 * No Obsidian imports, so it is unit-tested.
 *
 * Clips (`## 클립 메모`, written by the Mac mini; the studio only edits `pick` · `part` · `scene`):
 *   ### 2027-01-19
 *   - 07:42 IMG_0412 — 출근길 (clip:: 20270119-074210/IMG_0412) (len:: 1:42) (pick:: 1) (part:: 시작) (scene:: 01)
 *     - 설명: "출근길, 장면 3번용."
 *     - 클립 소리: "…"
 * Older Drive lines (`- clips/2026-12-03/IMG.mov — 0:42`) are read as 「Drive 클립」 (no playback).
 *
 * S3 (bucket of the studio settings, private prefix `wakeupjake/`):
 *   orig/{id}/{batch}/{file} · view/{id}/{batch}/{stem}.mp4 · thumb/{id}/{batch}/{stem}.jpg · memo/{id}/{batch}/memo.m4a
 */

import { addDays, dayNumber, diffDays, EXP_DAYS, isIso, weekdayOf, type Video } from "../studio/youtube-model.ts";

export const WJ_PREFIX = "wakeupjake";
export const CLIP_SEC = "클립 메모";
export const RETRO_SEC = "회고";
export const SETTLE_SEC = "결산";
export const EDIT_SEC = "편집";
/** 「기록이 끊긴 실험」: no 회고 · 클립 for more than this many days. */
export const STALE_DAYS = 3;

// ───────────────────────── clips ─────────────────────────

export interface Clip {
	kind: "s3" | "drive";
	/** `### YYYY-MM-DD` the line sits under ("" when none). */
	day: string;
	/** `HH:MM` at the start of the line ("" when none). */
	time: string;
	/** File stem (`IMG_0412`) — or the Drive file name. */
	name: string;
	/** Text after ` — ` (s3 lines). */
	title: string;
	/** `batch/stem` — the id of an S3 clip ("" for Drive lines). */
	clip: string;
	batch: string;
	stem: string;
	len: string;
	/** 구간 안 순서 (`(scene:: NN)`, 편집 탭). */
	scene: string;
	pick: boolean;
	/** 편집 구간: 시작 · 고비 · 결말 ("" = 아직 안 놓음). */
	part: string;
	/** 설명 받아쓰기 (the voice note of the batch). */
	memo: string;
	/** 클립 소리 받아쓰기. */
	sound: string;
	/** Drive path as written (`clips/2026-12-03/IMG.mov`). */
	path: string;
}

const FIELD = /\s*\(([A-Za-z_][\w-]*)::\s*([^()]*?)\s*\)/g;
const MEDIA = /\.(mov|mp4|m4v|hevc|avi|mkv|jpe?g|heic|png|webp)$/i;
const unquote = (s: string) => {
	const t = s.trim();
	return t.length >= 2 && /^["“]/.test(t) && /["”]$/.test(t) ? t.slice(1, -1) : t;
};

/** Lines of `## heading` as [index, line] pairs, HTML comments skipped ([] when the section is missing). */
function sectionRows(text: string, heading: string): { lines: string[]; rows: number[] } {
	const lines = text.split(/\r?\n/);
	const rows: number[] = [];
	let i = lines.findIndex((l) => l.trim() === `## ${heading}`);
	if (i < 0) return { lines, rows };
	let inC = false;
	for (i++; i < lines.length; i++) {
		const l = lines[i];
		if (!inC && /^#{1,2}\s/.test(l)) break;
		if (inC) {
			if (l.includes("-->")) inC = false;
			continue;
		}
		if (l.includes("<!--")) {
			if (!l.slice(l.indexOf("<!--")).includes("-->")) inC = true;
			continue;
		}
		rows.push(i);
	}
	return { lines, rows };
}

export function parseClipLine(line: string, day = ""): Clip | null {
	const m = /^[-*+]\s+(.*)$/.exec(line);
	if (!m) return null;
	const fields: Record<string, string> = {};
	const body = m[1]
		.replace(FIELD, (_, k: string, v: string) => {
			fields[k] = v.trim();
			return "";
		})
		.trim();
	const base: Clip = { kind: "s3", day, time: "", name: "", title: "", clip: "", batch: "", stem: "", len: fields.len ?? "", scene: fields.scene ?? "", pick: !!fields.pick && fields.pick !== "0", part: fields.part ?? "", memo: "", sound: "", path: "" };
	if (fields.clip) {
		const [batch, ...rest] = fields.clip.split("/");
		const stem = rest.join("/");
		let b = body;
		const t = /^(\d{1,2}:\d{2})\s+/.exec(b);
		if (t) b = b.slice(t[0].length);
		const dash = b.indexOf(" — ");
		const name = (dash >= 0 ? b.slice(0, dash) : b).trim() || stem;
		return { ...base, time: t ? t[1].padStart(5, "0") : "", name, title: dash >= 0 ? b.slice(dash + 3).trim() : "", clip: fields.clip, batch, stem };
	}
	const dash = body.indexOf(" — ");
	const path = (dash >= 0 ? body.slice(0, dash) : body).trim();
	if (!MEDIA.test(path)) return null;
	return { ...base, kind: "drive", name: path.split("/").pop() ?? path, path, len: base.len || (dash >= 0 ? body.slice(dash + 3).trim() : "") };
}

/** Every clip of a note, in note order. */
export function parseClips(text: string): Clip[] {
	const { lines, rows } = sectionRows(text, CLIP_SEC);
	const out: Clip[] = [];
	let day = "";
	let cur: Clip | null = null;
	for (const i of rows) {
		const l = lines[i];
		const h = /^###\s+(.+?)\s*$/.exec(l);
		if (h) {
			day = isIso(h[1]) ? h[1] : "";
			cur = null;
			continue;
		}
		const sub = /^\s+[-*+]\s+(설명|클립 소리)\s*:\s*(.*)$/.exec(l);
		if (sub && cur) {
			if (sub[1] === "설명") cur.memo = unquote(sub[2]);
			else cur.sound = unquote(sub[2]);
			continue;
		}
		if (/^\s/.test(l)) continue;
		cur = parseClipLine(l, day);
		if (cur) out.push(cur);
	}
	return out;
}

/** Set (or remove with "") one `(key:: value)` at the end of a line; other text untouched. */
export function setLineField(line: string, key: string, value: string): string {
	const re = new RegExp(`\\s*\\(${key}::\\s*[^()]*?\\s*\\)`);
	if (re.test(line)) return value ? line.replace(re, ` (${key}:: ${value})`) : line.replace(re, "");
	return value ? `${line.replace(/\s+$/, "")} (${key}:: ${value})` : line;
}

export const PARTS = ["시작", "고비", "결말"] as const;
export type ClipChange = { scene?: string; pick?: boolean; part?: string };

/** `scene` (order, "" = none) · `pick` · `part` on the line of `clip`; the rest of the note is unchanged. */
export function editClip(text: string, clip: string, change: ClipChange): string {
	const { lines, rows } = sectionRows(text, CLIP_SEC);
	const at = rows.find((i) => /^[-*+]\s/.test(lines[i]) && new RegExp(`\\(clip::\\s*${clip.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\)`).test(lines[i]));
	if (at === undefined) throw new Error(`클립을 찾지 못했어요: ${clip}`);
	let l = lines[at];
	if (change.scene !== undefined) l = setLineField(l, "scene", normalizeScene(change.scene));
	if (change.pick !== undefined) l = setLineField(l, "pick", change.pick ? "1" : "");
	if (change.part !== undefined) l = setLineField(l, "part", (PARTS as readonly string[]).includes(change.part) ? change.part : "");
	if (l === lines[at]) return text;
	lines[at] = l;
	return lines.join("\n");
}

/** Several clip edits in one write. */
export function editClips(text: string, changes: { clip: string; change: ClipChange }[]): string {
	return changes.reduce((t, c) => editClip(t, c.clip, c.change), text);
}

/** ★ clips of one 편집 구간 in order (`scene`, then day · time); `part` "" = ★ not placed yet. */
export function partClips(clips: Clip[], part: string): Clip[] {
	const n = (c: Clip) => (/^\d+$/.test(c.scene) ? Number(c.scene) : 9999);
	return clips
		.filter((c) => c.pick && (part ? c.part === part : !(PARTS as readonly string[]).includes(c.part)))
		.sort((a, b) => n(a) - n(b) || `${a.day} ${a.time}`.localeCompare(`${b.day} ${b.time}`));
}

/** Renumber a 구간 after moving `clip` by `dir` (−1 up, +1 down): `scene` 01…n for every clip of the 구간. */
export function reorderPart(clips: Clip[], part: string, clip: string, dir: -1 | 1): { clip: string; change: ClipChange }[] {
	const xs = partClips(clips, part);
	const i = xs.findIndex((c) => c.clip === clip);
	const j = i + dir;
	if (i >= 0 && j >= 0 && j < xs.length) [xs[i], xs[j]] = [xs[j], xs[i]];
	return xs.map((c, k) => ({ clip: c.clip, change: { scene: String(k + 1).padStart(2, "0") } })).filter((x, k) => xs[k].scene !== x.change.scene);
}

/** `3` → `03`; "" stays "". */
export const normalizeScene = (s: string) => {
	const t = s.trim();
	return /^\d+$/.test(t) ? t.padStart(2, "0") : t;
};

export const clipKeys = (id: string, c: Pick<Clip, "batch" | "stem">) => ({
	view: `${WJ_PREFIX}/view/${id}/${c.batch}/${c.stem}.mp4`,
	thumb: `${WJ_PREFIX}/thumb/${id}/${c.batch}/${c.stem}.jpg`,
});
export const origPrefix = (id: string) => `${WJ_PREFIX}/orig/${id}/`;
export const viewPrefix = (id: string) => `${WJ_PREFIX}/view/${id}/`;

/** Originals in S3 that have no note line yet (just uploaded / being processed). */
export function pendingClips(id: string, origKeys: string[], known: Iterable<string>): { clip: string; batch: string; name: string }[] {
	const have = new Set(known);
	const out: { clip: string; batch: string; name: string }[] = [];
	for (const k of origKeys) {
		const rest = k.startsWith(origPrefix(id)) ? k.slice(origPrefix(id).length) : "";
		const [batch, file] = rest.split("/");
		if (!batch || !file) continue;
		const stem = file.replace(/\.[^.]+$/, "");
		const clip = `${batch}/${stem}`;
		if (!have.has(clip)) out.push({ clip, batch, name: file });
	}
	return out;
}

/** Clips grouped by day, newest day first (lines without a day last). */
export function clipsByDay(clips: Clip[]): [string, Clip[]][] {
	const m = new Map<string, Clip[]>();
	for (const c of clips) m.set(c.day, [...(m.get(c.day) ?? []), c]);
	return [...m.entries()].sort((a, b) => (b[0] || "0").localeCompare(a[0] || "0"));
}

export const fmtBytes = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? `${Math.round(n / 1e6)} MB` : n > 0 ? `${Math.max(1, Math.round(n / 1e3))} KB` : "0");

// ───────────────────────── 회고 (기록 탭) ─────────────────────────

export interface RetroEntry {
	date: string;
	lines: string[];
}

/** `## 회고` → `### YYYY-MM-DD` groups, newest first, the lines verbatim (bullets removed). */
export function retroEntries(sec: string): RetroEntry[] {
	const out: RetroEntry[] = [];
	let cur: RetroEntry | null = null;
	for (const l of sec.split("\n")) {
		const h = /^###\s+(.+?)\s*$/.exec(l);
		if (h) {
			cur = { date: h[1], lines: [] };
			out.push(cur);
		} else if (l.trim() && !/^\s*[-*]\s+파일:/.test(l)) {
			if (!cur) {
				cur = { date: "", lines: [] };
				out.push(cur);
			}
			cur.lines.push(l.replace(/^\s*[-*]\s+/, "").trim());
		}
	}
	return out.sort((a, b) => (b.date || "0").localeCompare(a.date || "0"));
}

/** Latest `### YYYY-MM-DD` under 회고 or 클립 메모 ("" when none). */
export function lastLog(v: Pick<Video, "sec">): string {
	let last = "";
	for (const h of [RETRO_SEC, CLIP_SEC])
		for (const m of (v.sec[h] ?? "").matchAll(/^###\s+(\d{4}-\d{2}-\d{2})\s*$/gm)) if (isIso(m[1]) && m[1] > last) last = m[1];
	return last;
}

/** 진행 중 실험 with nothing logged for more than STALE_DAYS (counted from the start when nothing yet). */
export function isStale(v: Video, today: string): boolean {
	if (v.kind !== "exp" || v.stage !== "진행") return false;
	const from = lastLog(v) || v.start;
	return !!from && diffDays(from, today) > STALE_DAYS;
}

// ───────────────────────── cards · placeholder · slots ─────────────────────────

/** 예시 썸네일 (brand frame + title, drawn in the DOM): only when `thumbnail` is empty. */
export function placeholder(v: Pick<Video, "kind" | "title" | "thumbnail" | "stage" | "start">, today: string): { title: string; day: string } | null {
	if (v.thumbnail) return null;
	const n = v.kind === "exp" && v.stage === "진행" ? dayNumber(v as Video, today) : null;
	return { title: v.title || "제목 없음", day: n !== null && n >= 1 ? `DAY ${Math.min(n, EXP_DAYS)} / ${EXP_DAYS}` : "" };
}

export const ACTIVE_EXP = ["기획", "진행", "편집"];
export const EXP_GROUPS = ["편집", "진행", "기획", "아이디어"] as const;
export const DONE_STAGES = ["공개", "결산"];

/** 「동시 진행」: experiments in 기획 · 진행 · 편집. */
export const activeCount = (videos: Video[]) => videos.filter((v) => v.kind === "exp" && ACTIVE_EXP.includes(v.stage)).length;

/** This week's (Mon–Sun) publishing days. */
export function weekSlots(today: string, publishDays: number[]): string[] {
	const mon = addDays(today, -((weekdayOf(today) + 6) % 7));
	const out: string[] = [];
	for (let i = 0; i < 7; i++) {
		const d = addDays(mon, i);
		if (publishDays.includes(weekdayOf(d))) out.push(d);
	}
	return out;
}

/** The first publishing day from `today` on with nothing set to publish (within `horizon` days). */
export function nextEmptySlot(videos: Video[], today: string, publishDays: number[], horizon = 120): string {
	if (!publishDays.length) return "";
	const taken = new Set(videos.map((v) => v.publish).filter(Boolean));
	for (let i = 0; i <= horizon; i++) {
		const d = addDays(today, i);
		if (publishDays.includes(weekdayOf(d)) && !taken.has(d)) return d;
	}
	return "";
}

// ───────────────────────── rhythm (settings) ─────────────────────────

/** 2026-12-04 사용자 결정: 유튜브는 주 2편 화·목, 동시 8개 안팎. */
export const RHYTHM = { publishDays: [2, 4], target: 8, version: 2 } as const;

/**
 * Saved 유튜브 settings that still hold the old defaults (월·수·금, 12) move to the new rhythm once
 * (`rhythm: 2` marks it). Anything the user set differently is kept.
 */
export function migrateRhythm<T extends { publishDays: number[]; target: number; rhythm?: number }>(saved: Partial<{ publishDays: number[]; target: number; rhythm: number }> | undefined, y: T): T {
	if (!saved || (saved.rhythm ?? 0) >= RHYTHM.version) return { ...y, rhythm: RHYTHM.version };
	const days = [...y.publishDays].sort().join(",") === "1,3,5" ? [...RHYTHM.publishDays] : y.publishDays;
	return { ...y, publishDays: days, target: y.target === 12 ? RHYTHM.target : y.target, rhythm: RHYTHM.version };
}

/** `archive.py` command for 「원본 정리」. */
export const archiveCommand = (id: string) => `python3 ~/Documents/video/tools/wakeupjake-inbox/archive.py ${id} --nas`;
export const canArchive = (v: Pick<Video, "stage">) => DONE_STAGES.includes(v.stage);

// ───────────────────────── 기록 탭: 날짜별 회고 + 클립 ─────────────────────────

export interface DayLog {
	date: string;
	retro: string[];
	clips: Clip[];
}

/** 회고 and clips of the same day side by side, newest day first (no-date entries last). */
export function dayLogs(retro: RetroEntry[], clips: Clip[]): DayLog[] {
	const m = new Map<string, DayLog>();
	const at = (d: string) => m.get(d) ?? (m.set(d, { date: d, retro: [], clips: [] }), m.get(d)!);
	for (const r of retro) at(r.date).retro.push(...r.lines);
	for (const c of clips) at(c.day).clips.push(c);
	return [...m.values()].sort((a, b) => (b.date || "0").localeCompare(a.date || "0"));
}
