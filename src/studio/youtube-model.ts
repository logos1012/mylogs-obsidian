/**
 * Wake Up Jake 스튜디오 (유튜브) — the pure part (PRD `05 Project Folders/개인/실험 영상 제작 체계 만들기/01 초안/
 * Wake Up Jake 스튜디오 PRD.md` 「9」). No Obsidian imports, so it is unit-tested.
 *
 * Notes are the source of truth; the screen only reads and writes them:
 *   실험 노트       <실험 폴더>/{YYYY-MM} {title}.md        `type: experiment`  (stage 아이디어 → 기획 → 진행 → 편집 → 공개 → 결산)
 *   하고 싶은 말    <말 폴더>/{YYYY-MM-DD} {title}.md      `type: talk`        (stage 아이디어 → 쓰는 중 → 녹화 → 편집 → 공개)
 *
 * Where things live in a note:
 *   - 던진 말: `## 던진 말`, one `- YYYY-MM-DD: "…"` line per throw, verbatim.
 *   - 기획 질문 (②): a `## 기획 질문` section right after `## 던진 말`. One `### 질문 (by:: AI|나|고정)` per
 *     question, the user's answer verbatim under it — the same format as the 원고's `## 질문` (draft.ts).
 *     The third question is fixed (`YT_Q3`).
 *   - 기획 한 장 (v2, PRD 「9-1」): 한 줄 (A가 B를 한다) · 남는 감정 (`- 들어갈 때:` / `- 나갈 때:`) · 판 ·
 *     두 갈래 (`- 최선:` / `- 최악:`) · 꼭 찍을 것 · 약속 (`### 제목 후보` · `### 썸네일 구상` · `### 첫 15초`),
 *     frontmatter `daily_min`. The AI drafts only empty 칸 from 던진 말 + 답.
 *   - 꼭 찍을 것: `## 꼭 찍을 것`, one shot per line: `- [ ] 01 첫 책 고르기 — 설명 (day:: 1)`.
 *     The 필수 장면 shared by every experiment live in one board file (`../wakeupjake/required.ts`).
 *   - Images (required-shot frames, thumbnails) are never in the vault: S3 addresses only.
 *
 * HTML comments inside a section are template hints: ignored when reading, kept when writing.
 */

import { formatDraftQuestions, parseDraftQuestions, pickQuestions, provisionalTitle, type DraftQuestion } from "./draft.ts";
import { type FmValue, readFm, safeTitle, setFm } from "./model.ts";

// ───────────────────────── kinds · stages ─────────────────────────

export type VideoKind = "exp" | "talk";
export const EXP_STAGES = ["아이디어", "기획", "진행", "편집", "공개", "결산"] as const;
export const TALK_STAGES = ["아이디어", "쓰는 중", "녹화", "편집", "공개"] as const;
export const stagesOf = (k: VideoKind): readonly string[] => (k === "exp" ? EXP_STAGES : TALK_STAGES);
export const KIND_LABEL: Record<VideoKind, string> = { exp: "실험", talk: "하고 싶은 말" };
/** 2026-12-04: 「올바른 AI 사용」 뺌 (AI를 전면에 내세우지 않는다). */
export const PILLARS = ["증강 루틴", "시대 읽기"] as const;
export const NO_PILLAR = "없음";

/** Experiments last 30 days (day 1 … 30). */
export const EXP_DAYS = 30;
/** Editing time wanted between the end of an experiment and its publish date. */
export const EDIT_DAYS = 5;
/** 「하루 부담」 warning, minutes. */
export const LOAD_WARN_MIN = 120;

export const YT_Q3 = "그래서 이게 30~40대 직장인 삶과 무슨 관계지?";

export const SEC = {
	thrown: "던진 말",
	qa: "기획 질문",
	one: "한 줄",
	feel: "남는 감정",
	rules: "판",
	ways: "두 갈래",
	shots: "꼭 찍을 것",
	/** 약속: 제목 후보 · 썸네일 구상 · 첫 15초 (A×B로 「어? 뭐지?」, 감정은 말하지 않는다). */
	title: "약속",
	retro: "회고",
	written: "써 놓은 것",
	order: "말할 순서",
	edit: "편집",
	settle: "결산",
	publish: "발행",
} as const;

/** Section order of each template (missing sections are inserted at their template place). */
export const EXP_SECTIONS = ["던진 말", "기획 질문", "한 줄", "남는 감정", "판", "두 갈래", "꼭 찍을 것", "약속", "회고", "클립 메모", "편집", "결산", "발행"];
export const TALK_SECTIONS = ["던진 말", "기획 질문", "써 놓은 것", "한 줄", "남는 감정", "말할 순서", "꼭 찍을 것", "약속", "클립 메모", "편집", "발행"];
export const sectionsOf = (k: VideoKind) => (k === "exp" ? EXP_SECTIONS : TALK_SECTIONS);

export const EXP_FM_ORDER = ["type", "id", "title", "series", "pillar", "stage", "plan_by", "start", "end", "publish", "clips", "daily_min", "thumbnail", "youtube", "channels", "project", "updated"];
export const TALK_FM_ORDER = ["type", "id", "title", "stage", "publish", "thumbnail", "youtube", "sources", "project", "updated"];
export const fmOrderOf = (k: VideoKind) => (k === "exp" ? EXP_FM_ORDER : TALK_FM_ORDER);

/** The frontmatter keys the screen and 루미 may set. */
export type VideoField = "title" | "stage" | "publish" | "start" | "end" | "plan_by" | "daily_min" | "pillar" | "series" | "thumbnail" | "youtube";

// ───────────────────────── dates (ISO, calendar days) ─────────────────────────

const ISO = /^\d{4}-\d{2}-\d{2}$/;
export const isIso = (s: string) => ISO.test(s) && !Number.isNaN(utc(s));
function utc(iso: string): number {
	const [y, m, d] = iso.split("-").map(Number);
	return Date.UTC(y, m - 1, d);
}
const fromUtc = (t: number) => new Date(t).toISOString().slice(0, 10);
export const addDays = (iso: string, n: number) => fromUtc(utc(iso) + n * 864e5);
/** `b − a` in days. */
export const diffDays = (a: string, b: string) => Math.round((utc(b) - utc(a)) / 864e5);
/** 0 = Sunday … 6 = Saturday. */
export const weekdayOf = (iso: string) => new Date(utc(iso)).getUTCDay();
export const ymOf = (iso: string) => iso.slice(0, 7);
export function addMonths(ym: string, n: number): string {
	const [y, m] = ym.split("-").map(Number);
	const t = y * 12 + (m - 1) + n;
	return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`;
}
export const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];
/** `12/4 (금)`. */
export const mdw = (iso: string) => (isIso(iso) ? `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))} (${WEEKDAYS[weekdayOf(iso)]})` : "");
export const md = (iso: string) => (isIso(iso) ? `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}` : "");

/** Every day of a month view: whole weeks, Sunday first. */
export function monthGrid(ym: string): string[] {
	const first = `${ym}-01`;
	const start = addDays(first, -weekdayOf(first));
	const last = addDays(`${addMonths(ym, 1)}-01`, -1);
	const end = addDays(last, 6 - weekdayOf(last));
	const out: string[] = [];
	for (let d = start; d <= end; d = addDays(d, 1)) out.push(d);
	return out;
}

/** Days of a month falling on the given weekdays (발행 요일). */
export function weekdaysIn(ym: string, days: number[]): string[] {
	const out: string[] = [];
	for (let d = `${ym}-01`; ymOf(d) === ym; d = addDays(d, 1)) if (days.includes(weekdayOf(d))) out.push(d);
	return out;
}

// ───────────────────────── sections (comment-aware, minimal edits) ─────────────────────────

interface Span {
	heading: string;
	/** Line index of `## heading`. */
	at: number;
	/** Exclusive end (next `#`/`##` heading or end of file). */
	end: number;
}

interface Scan {
	lines: string[];
	spans: Span[];
	/** Per line: inside (or starting/ending) an HTML comment. */
	comment: boolean[];
	/** First line after the frontmatter. */
	bodyAt: number;
}

function scan(text: string): Scan {
	const lines = text.replace(/^﻿/, "").split(/\r?\n/);
	let bodyAt = 0;
	if (lines[0]?.trim() === "---") {
		const e = lines.findIndex((l, i) => i > 0 && l.trim() === "---");
		if (e > 0) bodyAt = e + 1;
	}
	const spans: Span[] = [];
	const comment: boolean[] = lines.map(() => false);
	let inC = false;
	let fence = false;
	for (let i = bodyAt; i < lines.length; i++) {
		const l = lines[i];
		if (inC) {
			comment[i] = true;
			if (l.includes("-->")) inC = false;
			continue;
		}
		if (l.includes("<!--")) {
			comment[i] = true;
			const rest = l.slice(l.indexOf("<!--") + 4);
			if (!rest.includes("-->")) inC = true;
			continue;
		}
		if (/^\s*(```|~~~)/.test(l)) fence = !fence;
		if (fence) continue;
		const h = /^(#{1,2})\s+(.+?)\s*$/.exec(l);
		if (h) {
			if (spans.length) spans[spans.length - 1].end = i;
			if (h[1] === "##") spans.push({ heading: h[2], at: i, end: lines.length });
			else if (spans.length) spans[spans.length - 1].end = i;
		}
	}
	return { lines, spans, comment, bodyAt };
}

export const stripComments = (s: string) => s.replace(/<!--[\s\S]*?(-->|$)/g, "");
const trimLines = (ls: string[]) => {
	let a = 0;
	let b = ls.length;
	while (a < b && !ls[a].trim()) a++;
	while (b > a && !ls[b - 1].trim()) b--;
	return ls.slice(a, b);
};

/** A section's raw lines (comments included), or null when there is no such section. */
export function sectionLines(text: string, heading: string): string[] | null {
	const s = scan(text);
	const sp = s.spans.find((x) => x.heading === heading);
	return sp ? s.lines.slice(sp.at + 1, sp.end) : null;
}

/** A section's text without template hints, trimmed ("" when missing). */
export function sectionText(text: string, heading: string): string {
	const ls = sectionLines(text, heading);
	return ls ? trimLines(stripComments(ls.join("\n")).split("\n").map((l) => l.replace(/\s+$/, ""))).join("\n") : "";
}

/**
 * Put `value` as a section's content: the section's comment lines stay (first), everything else is
 * replaced. A missing section is inserted at its template place (`order`). Other lines are untouched.
 */
export function setSectionText(text: string, heading: string, value: string, order: string[]): string {
	const s = scan(text);
	const val = trimLines(value.replace(/\r\n/g, "\n").split("\n")).map(escapeHeading);
	const sp = s.spans.find((x) => x.heading === heading);
	const lines = [...s.lines];
	if (sp) {
		const keep = lines.slice(sp.at + 1, sp.end).filter((_, i) => s.comment[sp.at + 1 + i]);
		lines.splice(sp.at + 1, sp.end - sp.at - 1, ...keep, ...val, "");
		return finish(lines);
	}
	return finish(insertSection(s, lines, heading, val, order));
}

/** A line of user text that looks like a heading would split the note: `\` keeps it a plain line. */
const escapeHeading = (l: string) => (/^#{1,2}\s/.test(l) ? `\\${l}` : l);
const finish = (lines: string[]) => lines.join("\n").replace(/\n{3,}$/, "\n\n").replace(/\n*$/, "\n");

function insertSection(s: Scan, lines: string[], heading: string, val: string[], order: string[]): string[] {
	const pos = order.indexOf(heading);
	let at = -1;
	for (let p = pos - 1; p >= 0 && at < 0; p--) {
		const prev = s.spans.find((x) => x.heading === order[p]);
		if (prev) at = prev.end;
	}
	for (let p = pos + 1; pos >= 0 && p < order.length && at < 0; p++) {
		const next = s.spans.find((x) => x.heading === order[p]);
		if (next) at = next.at;
	}
	if (at < 0) at = lines.length;
	const block = [`## ${heading}`, ...val, ""];
	if (at > 0 && lines[at - 1]?.trim()) block.unshift("");
	if (at < lines.length && !block[block.length - 1].trim() && !lines[at]?.trim()) block.pop();
	lines.splice(at, 0, ...block);
	return lines;
}

// ───────────────────────── shots ─────────────────────────

export interface Shot {
	done: boolean;
	/** `01` (as written; "" when the line has no number). */
	num: string;
	title: string;
	desc: string;
	/** `1` · `5-7` · `매주` · `아무 때나` · "". */
	day: string;
	/** `필수` or "". */
	need: string;
	sb: string;
	job: string;
	/** Other `(key:: value)` fields, kept in order. */
	extra: [string, string][];
	/** The line as it is in the file (identity for edits). */
	raw: string;
	/** Indentation before `- [ ]`. */
	indent: string;
}

const SHOT_LINE = /^(\s*)[-*+]\s+\[([ xX])\]\s?(.*)$/;
const TAIL_FIELD = /\s*\(([A-Za-z_][\w-]*)::\s*([^()]*?)\s*\)\s*$/;
const KNOWN = ["day", "need", "sb", "job"] as const;

export function parseShotLine(line: string): Shot | null {
	const m = SHOT_LINE.exec(line);
	if (!m) return null;
	let rest = m[3];
	const fields: [string, string][] = [];
	for (let f = TAIL_FIELD.exec(rest); f; f = TAIL_FIELD.exec(rest)) {
		fields.unshift([f[1], f[2]]);
		rest = rest.slice(0, f.index);
	}
	rest = rest.trim();
	const n = /^(\d{1,3})\s+/.exec(rest);
	const num = n ? n[1] : "";
	if (n) rest = rest.slice(n[0].length);
	const dash = rest.indexOf(" — ");
	const title = (dash >= 0 ? rest.slice(0, dash) : rest).trim();
	const desc = dash >= 0 ? rest.slice(dash + 3).trim() : "";
	const get = (k: string) => fields.find((x) => x[0] === k)?.[1] ?? "";
	return {
		done: m[2] !== " ",
		num,
		title,
		desc,
		day: get("day"),
		need: get("need"),
		sb: get("sb"),
		job: get("job"),
		extra: fields.filter((x) => !(KNOWN as readonly string[]).includes(x[0])),
		raw: line,
		indent: m[1],
	};
}

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();
const fieldSafe = (s: string) => oneLine(s).replace(/[()]/g, "");

export function formatShot(s: Pick<Shot, "done" | "num" | "title" | "desc" | "day" | "need" | "sb" | "job" | "extra"> & { indent?: string }): string {
	const head = [s.num, oneLine(s.title)].filter(Boolean).join(" ");
	const desc = oneLine(s.desc);
	const f: string[] = [];
	if (s.day.trim()) f.push(`(day:: ${fieldSafe(s.day)})`);
	if (s.need.trim()) f.push(`(need:: ${fieldSafe(s.need)})`);
	if (s.sb.trim()) f.push(`(sb:: ${s.sb.trim()})`);
	if (s.job.trim()) f.push(`(job:: ${fieldSafe(s.job)})`);
	for (const [k, v] of s.extra) f.push(`(${k}:: ${v})`);
	return `${s.indent ?? ""}- [${s.done ? "x" : " "}] ${head}${desc ? ` — ${desc}` : ""}${f.length ? ` ${f.join(" ")}` : ""}`;
}

/** Shot lines of `## 꼭 찍을 것` (comments skipped). */
export function parseShots(text: string): Shot[] {
	const s = scan(text);
	const out: Shot[] = [];
	for (const sp of s.spans.filter((x) => x.heading === SEC.shots)) {
		for (let i = sp.at + 1; i < sp.end; i++) {
			if (s.comment[i]) continue;
			const sh = parseShotLine(s.lines[i]);
			if (sh) out.push(sh);
		}
	}
	return out;
}

function shotLineIndex(s: Scan, raw: string, num: string): number {
	const spans = s.spans.filter((x) => x.heading === SEC.shots);
	const idx: number[] = [];
	for (const sp of spans) for (let i = sp.at + 1; i < sp.end; i++) if (!s.comment[i] && parseShotLine(s.lines[i])) idx.push(i);
	const exact = idx.find((i) => s.lines[i] === raw);
	if (exact !== undefined) return exact;
	if (num) {
		const byNum = idx.filter((i) => parseShotLine(s.lines[i])!.num === num);
		if (byNum.length === 1) return byNum[0];
	}
	throw new Error("그 장면 줄을 찾지 못했어요. 노트가 바뀌었을 수 있어요 — 화면을 새로 열어 주세요.");
}

/** Change one shot line (found by its raw text, else by number). `null` removes it. */
export function editShot(text: string, ref: Pick<Shot, "raw" | "num">, change: Partial<Shot> | null): string {
	const s = scan(text);
	const i = shotLineIndex(s, ref.raw, ref.num);
	const lines = [...s.lines];
	if (change === null) lines.splice(i, 1);
	else lines[i] = formatShot({ ...parseShotLine(lines[i])!, ...change });
	return finish(lines);
}

/** Next free shot number, two digits. */
export function nextShotNum(shots: Shot[]): string {
	const max = shots.reduce((m, s) => Math.max(m, Number(s.num) || 0), 0);
	return String(max + 1).padStart(2, "0");
}

/** Add a shot after the last shot line (or as the section's first line; the section is made when missing). */
export function addShot(text: string, kind: VideoKind, shot: Omit<Shot, "raw" | "indent" | "extra" | "done" | "num"> & { num?: string; done?: boolean }): string {
	const s = scan(text);
	const num = shot.num ?? nextShotNum(parseShots(text));
	const line = formatShot({ done: !!shot.done, num, title: shot.title, desc: shot.desc, day: shot.day, need: shot.need, sb: shot.sb, job: shot.job, extra: [] });
	const sp = s.spans.find((x) => x.heading === SEC.shots);
	if (!sp) return setSectionText(text, SEC.shots, line, sectionsOf(kind));
	const lines = [...s.lines];
	let at = sp.at + 1;
	for (let i = sp.at + 1; i < sp.end; i++) if (s.comment[i] || (lines[i].trim() && parseShotLine(lines[i]))) at = i + 1;
	lines.splice(at, 0, line);
	return finish(lines);
}

// ───────────────────────── 찍을 날 ─────────────────────────

export type DaySpec = { kind: "day"; from: number; to: number } | { kind: "weekly" } | { kind: "any" } | { kind: "none" };

export function parseDay(raw: string): DaySpec {
	const t = raw.replace(/\s+/g, "");
	if (!t) return { kind: "none" };
	if (t === "매주") return { kind: "weekly" };
	if (t === "아무때나" || t === "언제든") return { kind: "any" };
	const r = /^(\d{1,3})(?:[-~](\d{1,3}))?(?:일차?)?$/.exec(t);
	if (r) {
		const a = Number(r[1]);
		const b = r[2] ? Number(r[2]) : a;
		return { kind: "day", from: Math.min(a, b), to: Math.max(a, b) };
	}
	return { kind: "none" };
}

/** Is a shot with this `day` due on day `n` of the experiment? 매주 = days 7, 14, 21, 28. */
export function dueOn(day: string, n: number): boolean {
	const d = parseDay(day);
	if (d.kind === "day") return n >= d.from && n <= d.to;
	if (d.kind === "weekly") return n > 0 && n % 7 === 0;
	return false;
}

/** `1` · `5-7` · `매주` · `아무 때나` · "" (the AI's or the user's words → a value the screen understands). */
export function normalizeDay(raw: string): string {
	const d = parseDay(raw);
	if (d.kind === "day") return d.from === d.to ? String(d.from) : `${d.from}-${d.to}`;
	if (d.kind === "weekly") return "매주";
	if (d.kind === "any") return "아무 때나";
	return "";
}

export function dayLabel(day: string): string {
	const d = parseDay(day);
	if (d.kind === "day") return d.from === d.to ? `${d.from}일차` : `${d.from}~${d.to}일차`;
	if (d.kind === "weekly") return "매주";
	if (d.kind === "any") return "아무 때나";
	return day.trim();
}

// ───────────────────────── a note → a video ─────────────────────────

export interface ThrownLine {
	date: string;
	text: string;
}

export interface Video {
	path: string;
	kind: VideoKind;
	id: string;
	title: string;
	series: string;
	pillar: string;
	stage: string;
	planBy: string;
	start: string;
	end: string;
	publish: string;
	dailyMin: number | null;
	thumbnail: string;
	youtube: string;
	clips: string;
	sources: string[];
	project: string;
	updated: string;
	thrown: ThrownLine[];
	/** 기획 질문 (exp): AI 1·2 then the fixed one. */
	qa: DraftQuestion[];
	/** Text of each known section, template hints removed. */
	sec: Record<string, string>;
	shots: Shot[];
}

const str = (v: FmValue | undefined) => (Array.isArray(v) ? v.join(", ") : (v ?? "")).trim();
const list = (v: FmValue | undefined) => (Array.isArray(v) ? v : v ? [v] : []).map((x) => x.trim()).filter(Boolean);
const date = (v: FmValue | undefined) => {
	const s = str(v);
	return isIso(s) ? s : "";
};

export function kindOfType(type: string): VideoKind | null {
	return type === "experiment" ? "exp" : type === "talk" ? "talk" : null;
}

export function parseThrown(sec: string): ThrownLine[] {
	const out: ThrownLine[] = [];
	for (const l of sec.split("\n")) {
		const m = /^\s*[-*+]\s+(.*)$/.exec(l);
		if (m) {
			const d = /^(\d{4}-\d{2}-\d{2})\s*:\s*(.*)$/.exec(m[1]);
			out.push(d ? { date: d[1], text: unquoteThrown(d[2]) } : { date: "", text: unquoteThrown(m[1]) });
		} else if (l.trim() && out.length) out[out.length - 1].text += `\n${l.trim()}`;
		else if (l.trim()) out.push({ date: "", text: l.trim() });
	}
	return out;
}
const unquoteThrown = (s: string) => {
	const t = s.trim();
	return t.length >= 2 && t.startsWith('"') && t.endsWith('"') ? t.slice(1, -1) : t;
};

export function parseVideo(path: string, text: string): Video | null {
	const fm = readFm(text);
	const kind = kindOfType(str(fm.type));
	if (!kind) return null;
	const sec: Record<string, string> = {};
	for (const h of sectionsOf(kind)) sec[h] = sectionText(text, h);
	const qaLines = sectionLines(text, SEC.qa);
	const n = Number(str(fm.daily_min));
	const base = path.split("/").pop()!.replace(/\.md$/i, "");
	return {
		path,
		kind,
		id: str(fm.id),
		title: str(fm.title) || base.replace(/^\d{4}-\d{2}(-\d{2})?\s+/, ""),
		series: str(fm.series),
		pillar: str(fm.pillar),
		stage: str(fm.stage) || "아이디어",
		planBy: date(fm.plan_by),
		start: date(fm.start),
		end: date(fm.end),
		publish: date(fm.publish),
		dailyMin: str(fm.daily_min) && Number.isFinite(n) && n >= 0 ? n : null,
		thumbnail: str(fm.thumbnail),
		youtube: str(fm.youtube),
		clips: str(fm.clips),
		sources: list(fm.sources),
		project: str(fm.project),
		updated: str(fm.updated),
		thrown: parseThrown(sec[SEC.thrown] ?? ""),
		qa: normalizeYtQuestions(qaLines ? parseDraftQuestions(stripComments(qaLines.join("\n")).split("\n")) : []),
		sec,
		shots: parseShots(text),
	};
}

/** At most two of AI · 나, then the fixed question, exactly once. */
export function normalizeYtQuestions(qs: DraftQuestion[]): DraftQuestion[] {
	const same = (t: string) => t.replace(/\s/g, "") === YT_Q3.replace(/\s/g, "");
	const fixed = qs.find((q) => q.by === "고정" || same(q.text));
	const rest = qs.filter((q) => q !== fixed && q.text.trim() && !same(q.text)).slice(0, 2);
	return [...rest, { text: YT_Q3, by: "고정", answer: fixed?.answer ?? "" }];
}

export function setQuestionsText(text: string, qs: DraftQuestion[], kind: VideoKind = "exp"): string {
	return setSectionText(text, SEC.qa, formatDraftQuestions(normalizeYtQuestions(qs)).join("\n"), sectionsOf(kind));
}

// ───────────────────────── 남는 감정 · 두 갈래 (labeled lines) ─────────────────────────

export const FEEL_LABELS = ["들어갈 때", "나갈 때"] as const;
export const WAY_LABELS = ["최선", "최악"] as const;

/** `- 라벨: 값` lines → values by label (other lines → `rest`). */
export function parseLabeled(sec: string, labels: readonly string[]): { values: Record<string, string>; rest: string } {
	const values: Record<string, string> = Object.fromEntries(labels.map((l) => [l, ""]));
	const rest: string[] = [];
	let cur = "";
	for (const l of sec.split("\n")) {
		const m = /^\s*[-*+]\s+([^:：]+?)\s*[:：]\s*(.*)$/.exec(l);
		if (m && labels.includes(m[1].trim())) {
			cur = m[1].trim();
			values[cur] = m[2].trim();
		} else if (cur && /^\s+\S/.test(l)) values[cur] += `\n${l.trim()}`;
		else {
			cur = "";
			if (l.trim()) rest.push(l);
		}
	}
	return { values, rest: rest.join("\n") };
}

/** Values back to `- 라벨: 값` lines (empty ones dropped); `rest` (lines that were not labeled) kept after. */
export function formatLabeled(values: Record<string, string>, labels: readonly string[], rest = ""): string {
	const out: string[] = [];
	for (const l of labels) {
		const v = (values[l] ?? "").trim();
		if (v) out.push(`- ${l}: ${v.split("\n").join("\n  ")}`);
	}
	if (rest.trim()) out.push(rest.trim());
	return out.join("\n");
}

// ───────────────────────── frontmatter ─────────────────────────

/** Set frontmatter keys (other lines untouched), `updated` = today. `daily_min` stays a bare number. */
export function setVideoFm(text: string, kind: VideoKind, patch: Partial<Record<VideoField | "updated", string>>, today: string): string {
	const p: Record<string, FmValue | null> = {};
	for (const [k, v] of Object.entries(patch)) p[k] = v ?? "";
	p.updated = today;
	const out = setFm(text, p, fmOrderOf(kind));
	return out.replace(/^daily_min: "(\d+)"$/m, "daily_min: $1");
}

/** Title → frontmatter `title` and the note's `# ` heading. */
export function setTitleText(text: string, kind: VideoKind, title: string, today: string): string {
	const t = setVideoFm(text, kind, { title }, today);
	const s = scan(t);
	const lines = [...s.lines];
	for (let i = s.bodyAt; i < lines.length; i++) {
		if (s.comment[i]) continue;
		if (/^#(\s|$)/.test(lines[i])) {
			lines[i] = `# ${title}`;
			return finish(lines);
		}
		if (/^##\s/.test(lines[i])) break;
	}
	return t;
}

// ───────────────────────── new notes ─────────────────────────

/** `X-YYYYMM-NN`, one more than the month's highest. */
export function newExpId(today: string, taken: Iterable<string>): string {
	const pre = `X-${today.slice(0, 4)}${today.slice(5, 7)}-`;
	let max = 0;
	for (const id of taken) if (id.startsWith(pre)) max = Math.max(max, Number(id.slice(pre.length)) || 0);
	return `${pre}${String(max + 1).padStart(2, "0")}`;
}

/** `T-YYYYMMDD-N`. */
export function newTalkId(today: string, taken: Iterable<string>): string {
	const pre = `T-${today.replace(/-/g, "")}-`;
	let max = 0;
	for (const id of taken) if (id.startsWith(pre)) max = Math.max(max, Number(id.slice(pre.length)) || 0);
	return `${pre}${max + 1}`;
}

export const fileStem = (kind: VideoKind, today: string, title: string) => `${kind === "exp" ? today.slice(0, 7) : today} ${safeTitle(title)}`;

/** `- YYYY-MM-DD: "…"` — the user's words as said (later lines indented under the bullet). */
export const thrownLine = (today: string, thrown: string) => `- ${today}: "${thrown.replace(/\r\n/g, "\n").trim().split("\n").join("\n  ")}"`;

export const FALLBACK_TEMPLATE: Record<VideoKind, string> = {
	exp: ["---", "type: experiment", "id:", "title:", "series: 한 달 실험", "pillar:", "stage: 아이디어", "plan_by:", "start:", "end:", "publish:", "daily_min:", "thumbnail:", "youtube:", "channels: [유튜브]", "updated:", "---", "", "# ", "", ...EXP_SECTIONS.filter((h) => h !== SEC.qa).flatMap((h) => [`## ${h}`, ""])].join("\n"),
	talk: ["---", "type: talk", "id:", "title:", "stage: 아이디어", "publish:", "thumbnail:", "youtube:", "sources: []", "updated:", "---", "", "# ", "", ...TALK_SECTIONS.filter((h) => h !== SEC.qa).flatMap((h) => [`## ${h}`, ""])].join("\n"),
};

/** A new note from the template (or the built-in one): id · title · updated, `# title`, the thrown line. */
export function newVideoText(template: string | null, kind: VideoKind, o: { id: string; title: string; today: string; thrown: string }): string {
	let t = template?.trim() ? template : FALLBACK_TEMPLATE[kind];
	t = setVideoFm(t, kind, { title: o.title }, o.today);
	t = setFm(t, { id: o.id }, fmOrderOf(kind));
	t = setTitleText(t, kind, o.title, o.today);
	const s = scan(t);
	if (!s.lines.slice(s.bodyAt).some((l) => /^#\s/.test(l) || l.trim() === "#")) {
		const lines = [...s.lines];
		lines.splice(s.bodyAt, 0, "", `# ${o.title}`);
		t = finish(lines);
	}
	return setSectionText(t, SEC.thrown, thrownLine(o.today, o.thrown), sectionsOf(kind));
}

export const titleFromThrown = (thrown: string) => provisionalTitle(thrown);

// ───────────────────────── 약속: 제목 · 썸네일 · 첫 15초 ─────────────────────────

export interface TitleParts {
	titles: string;
	thumb: string;
	hook: string;
}
const TITLE_SUBS: [keyof TitleParts, string][] = [["titles", "제목 후보"], ["thumb", "썸네일 구상"], ["hook", "첫 15초"]];

export function parseTitleParts(sec: string): TitleParts {
	const out: TitleParts = { titles: "", thumb: "", hook: "" };
	const lines = sec.split("\n");
	let cur: keyof TitleParts | null = null;
	const loose: string[] = [];
	const buf: Record<string, string[]> = { titles: [], thumb: [], hook: [] };
	for (const l of lines) {
		const h = /^###\s+(.+?)\s*$/.exec(l);
		if (h) {
			cur = TITLE_SUBS.find((x) => x[1] === h[1])?.[0] ?? null;
			if (!cur) loose.push(l);
			continue;
		}
		(cur ? buf[cur] : loose).push(l);
	}
	out.titles = trimLines([...loose, ...buf.titles]).join("\n");
	out.thumb = trimLines(buf.thumb).join("\n");
	out.hook = trimLines(buf.hook).join("\n");
	return out;
}

export function formatTitleParts(p: TitleParts): string {
	const out: string[] = [];
	for (const [k, label] of TITLE_SUBS) {
		const v = p[k].trim();
		if (!v) continue;
		out.push(`### ${label}`, ...v.split("\n"), "");
	}
	return trimLines(out).join("\n");
}

export const titleCandidates = (sec: string) =>
	parseTitleParts(sec)
		.titles.split("\n")
		.map((l) => l.replace(/^\s*[-*+]\s+/, "").trim())
		.filter(Boolean);

// ───────────────────────── 일차 · 경고 ─────────────────────────

/** Day number of a running experiment (start = day 1); null without a start. */
export function dayNumber(v: Pick<Video, "start">, today: string): number | null {
	return v.start ? diffDays(v.start, today) + 1 : null;
}

export const isRunning = (v: Video) => v.kind === "exp" && v.stage === "진행";
const PLANNING_STAGES = ["아이디어", "기획"];

export function warnings(v: Video, today: string): string[] {
	const w: string[] = [];
	if (v.kind === "exp") {
		if (v.stage === "진행" && !v.start) w.push("시작일 없음");
		const n = dayNumber(v, today);
		if (v.stage === "진행" && n !== null && n > EXP_DAYS) w.push(`${EXP_DAYS}일 지남 — 편집으로?`);
		if (v.stage === "진행" && n !== null && n < 1) w.push("아직 시작 전");
		if (PLANNING_STAGES.includes(v.stage) && v.planBy && v.planBy < today) w.push("기획 마감 지남");
		if (v.start && v.publish && diffDays(addDays(v.start, EXP_DAYS - 1), v.publish) < EDIT_DAYS) w.push(`편집 ${EDIT_DAYS}일이 안 남음`);
	}
	if (v.publish && !v.thumbnail && !["공개", "결산"].includes(v.stage) && diffDays(today, v.publish) <= 14) w.push("썸네일 없음");
	return w;
}

// ───────────────────────── 발행 달력 ─────────────────────────

export interface YtPlanSettings {
	spanDays: number;
	planLeadDays: number;
}

/**
 * Dropping a card on a day: `publish`, and for an experiment not yet 진행 also `start = publish − span`
 * and `plan_by = start − lead`. `conflicts` lists the values that would be overwritten (ask first).
 */
export function publishPlan(v: Video, publish: string, s: YtPlanSettings): { patch: Partial<Record<VideoField, string>>; conflicts: string[] } {
	const patch: Partial<Record<VideoField, string>> = { publish };
	const conflicts: string[] = [];
	if (v.kind === "exp" && PLANNING_STAGES.includes(v.stage)) {
		const start = addDays(publish, -s.spanDays);
		const planBy = addDays(start, -s.planLeadDays);
		patch.start = start;
		patch.plan_by = planBy;
		if (v.start && v.start !== start) conflicts.push(`시작 ${v.start} → ${start}`);
		if (v.planBy && v.planBy !== planBy) conflicts.push(`기획 마감 ${v.planBy} → ${planBy}`);
	}
	return { patch, conflicts };
}

export interface MonthSummary {
	pubExp: number;
	pubTalk: number;
	running: number;
	planning: number;
	late: Video[];
	noThumb: Video[];
	next: Video | null;
}

export function monthSummary(videos: Video[], ym: string, today: string): MonthSummary {
	const inMonth = videos.filter((v) => v.publish && ymOf(v.publish) === ym);
	const next = videos.filter((v) => v.publish && v.publish >= today && !["공개", "결산"].includes(v.stage)).sort((a, b) => a.publish.localeCompare(b.publish))[0] ?? null;
	return {
		pubExp: inMonth.filter((v) => v.kind === "exp").length,
		pubTalk: inMonth.filter((v) => v.kind === "talk").length,
		running: videos.filter(isRunning).length,
		planning: videos.filter((v) => v.kind === "exp" && ["기획", "진행"].includes(v.stage)).length,
		late: videos.filter((v) => v.kind === "exp" && v.planBy && v.planBy < today && PLANNING_STAGES.includes(v.stage)),
		noThumb: videos.filter((v) => v.publish && !v.thumbnail),
		next,
	};
}

// ───────────────────────── 오늘 찍을 것 ─────────────────────────

export interface DueShot {
	video: Video;
	shot: Shot;
	day: number;
}

/** Unchecked shots due today in running experiments; 아무 때나 counted apart. */
export function todayShots(videos: Video[], today: string): { due: DueShot[]; anytime: DueShot[] } {
	const due: DueShot[] = [];
	const anytime: DueShot[] = [];
	for (const v of videos.filter(isRunning)) {
		const n = dayNumber(v, today);
		if (n === null || n < 1) continue;
		for (const shot of v.shots) {
			if (shot.done) continue;
			const d = parseDay(shot.day);
			if (d.kind === "any") anytime.push({ video: v, shot, day: n });
			else if (dueOn(shot.day, n)) due.push({ video: v, shot, day: n });
		}
	}
	return { due, anytime };
}

// ───────────────────────── 라인업 ─────────────────────────

export interface LineupRow {
	video: Video;
	start: string;
	/** Last day (start + 29). */
	end: string;
	tight: boolean;
}

export function lineup(videos: Video[]): { rows: LineupRow[]; from: string; to: string } | null {
	const rows = videos
		.filter((v) => v.kind === "exp" && v.start)
		.map((v) => {
			const end = addDays(v.start, EXP_DAYS - 1);
			return { video: v, start: v.start, end, tight: !!v.publish && diffDays(end, v.publish) < EDIT_DAYS };
		})
		.sort((a, b) => a.start.localeCompare(b.start));
	if (!rows.length) return null;
	const from = rows[0].start;
	const to = rows.reduce((m, r) => [m, r.end, r.video.publish].filter(Boolean).sort().at(-1)!, from);
	return { rows, from, to };
}

/** 하루 부담: the busiest day's sum of `daily_min` over experiments (아이디어 · 기획 · 진행) running that day. */
export function dailyLoad(videos: Video[]): { max: number; day: string } {
	const act = videos.filter((v) => v.kind === "exp" && v.start && v.dailyMin && ["아이디어", "기획", "진행"].includes(v.stage));
	let max = 0;
	let day = "";
	for (const v of act) {
		for (let i = 0; i < EXP_DAYS; i++) {
			const d = addDays(v.start, i);
			const sum = act.reduce((a, x) => a + (d >= x.start && d <= addDays(x.start, EXP_DAYS - 1) ? x.dailyMin ?? 0 : 0), 0);
			if (sum > max || (sum === max && d < day)) {
				max = sum;
				day = d;
			}
		}
	}
	return { max, day };
}

/** 기둥 균형: experiments published in the month by `pillar`. */
export function pillarBalance(videos: Video[], ym: string): [string, number][] {
	const inMonth = videos.filter((v) => v.kind === "exp" && v.publish && ymOf(v.publish) === ym);
	const keys = [...PILLARS, NO_PILLAR];
	return keys.map((k) => [k, inMonth.filter((v) => (k === NO_PILLAR ? !(PILLARS as readonly string[]).includes(v.pillar) : v.pillar === k)).length]);
}

export interface SlotStatus {
	slots: number;
	videos: number;
	ready: number;
	planning: number;
	idea: number;
	empty: number;
}

/** A month's 발행 자리 (발행 요일) and how far its videos are planned. */
export function slotStatus(videos: Video[], ym: string, publishDays: number[]): SlotStatus {
	const inMonth = videos.filter((v) => v.publish && ymOf(v.publish) === ym);
	const slots = weekdaysIn(ym, publishDays).length;
	let ready = 0;
	let planning = 0;
	let idea = 0;
	for (const v of inMonth) {
		const st = stagesOf(v.kind).indexOf(v.stage);
		if (v.kind === "exp" ? st >= 1 : st >= 2) ready++;
		else if (v.kind === "exp" ? !!(v.sec[SEC.one] || v.qa.some((q) => q.answer.trim())) : st === 1) planning++;
		else idea++;
	}
	return { slots, videos: inMonth.length, ready, planning, idea, empty: Math.max(0, slots - inMonth.length) };
}

// ───────────────────────── 기획 점검 ─────────────────────────

export interface Check {
	label: string;
	ok: boolean;
	/** Needed for 「기획 완료」. */
	required: boolean;
	note?: string;
}

export function planChecks(v: Video): Check[] {
	const feel = parseLabeled(v.sec[SEC.feel] ?? "", FEEL_LABELS).values;
	const ways = parseLabeled(v.sec[SEC.ways] ?? "", WAY_LABELS).values;
	const titles = titleCandidates(v.sec[SEC.title] ?? "").length;
	const one = { label: "한 줄 (A가 B를 한다)", ok: !!v.sec[SEC.one], required: true };
	const feelC = { label: "남는 감정 (들어갈 때 · 나갈 때)", ok: !!(feel["들어갈 때"] && feel["나갈 때"]), required: false };
	const shots = { label: "꼭 찍을 것", ok: v.shots.length > 0, required: false, note: v.shots.length ? `${v.shots.length}개` : "" };
	const promise = { label: "약속 — 제목 후보", ok: titles > 0, required: false, note: titles ? `${titles}개` : "" };
	if (v.kind === "exp")
		return [
			one,
			feelC,
			{ label: "판 (언제 · 얼마나 · 무엇은 안 하는지)", ok: !!v.sec[SEC.rules], required: false },
			{ label: "두 갈래 (최선 · 최악)", ok: !!(ways["최선"] && ways["최악"]), required: false },
			shots,
			promise,
		];
	return [one, feelC, { label: "말할 순서", ok: !!v.sec[SEC.order], required: false }, shots, promise];
}

/** 「기획 완료」 needs only 한 줄 (2026-12-04: 칸 채우기를 강제하지 않는다). */
export const planReady = (v: Video) => planChecks(v).every((c) => c.ok || !c.required);

/** The user's two checks under the 기획 한 장 (판단은 사용자). */
export const PLAN_HINTS = [
	"약속(제목 · 썸네일 · 첫 15초)은 A가 B를 한다로 「어? 뭐지?」만 — 감정은 말하지 않고, AI가 앞에 나오지 않는다",
	"두 갈래 어느 쪽으로 끝나도 「남는 감정」이 남는다",
] as const;

// ───────────────────────── AI prompts (desktop, through 루미's engine) ─────────────────────────

export const YT_SYSTEM = [
	"너는 MyLogs Wake Up Jake 스튜디오의 유튜브 기획 조수다.",
	"채널: Wake Up Jake — 30~40대 직장인의 한 달 실험과 삶. AI를 팔지 않고 라이프 스타일을 판다: 제목 · 썸네일 · 첫 15초에 AI를 앞세우지 않는다. 영상 하나 = 한 달 실험의 결과(10~15분), 또는 실험 사이의 자유 주제.",
	"기획은 「기획 한 장」 여섯 칸: 한 줄(A가 B를 한다) · 남는 감정(시청자가 들어갈 때 공감 / 다 보고 나갈 때 남는 감정) · 판(언제 · 얼마나 · 무엇은 안 하는지) · 두 갈래(최선 / 최악, 결말은 미룬다) · 꼭 찍을 것 · 약속(제목 · 썸네일 · 첫 15초).",
	"소재로 쓰지 않는 것: 가족 사생활의 세부, 회사 내부 일, 커머스, 확인 안 된 사실.",
	"사실·숫자·사례·인물·기간·결과를 지어내지 않는다. 주어진 입력에 없는 것은 쓰지 않는다. 사용자의 말을 옮길 때는 따옴표로.",
	"볼트를 뒤지거나 파일을 읽고 쓰지 않는다. 이 메시지에 주어진 입력만 쓴다.",
	"출력은 요청한 JSON 하나만. 코드 블록이나 설명 없이.",
].join("\n");

const fence = (s: string) => `<<<\n${s.trim() || "(비어 있음)"}\n>>>`;
const qaText = (qa: DraftQuestion[]) => normalizeYtQuestions(qa).map((q, i) => `${i + 1}. ${q.text}\n   답: ${q.answer.trim() || "(비어 있음)"}`).join("\n");
const thrownText = (v: Pick<Video, "thrown">) => v.thrown.map((t) => t.text).join("\n");

export function promptYtQuestions(v: Pick<Video, "title" | "thrown">, avoid: string[], count: 1 | 2): string {
	return [
		`영상 제목: ${v.title}`,
		`던진 말:\n${fence(thrownText(v))}`,
		"",
		`이 던진 말로 「기획 한 장」을 채우려고 한다. 던진 말에 빠진 것만 묻는 질문 ${count === 1 ? "하나" : "두 개"}를 만들어.`,
		"- 빠지기 쉬운 것: 판(하루 언제 · 얼마나 · 무엇은 안 하는지), 두 갈래 중 최악(중간에 그만두거나 아무것도 안 바뀌면?), 시작 장면.",
		"- 짧은 한 문장, 반말 구어 좋음. 던진 말에 이미 답이 있는 것은 묻지 않는다.",
		"- 하지 않는 것: 추상 질문(\"어떤 의미가 있나요?\"), 사례·경험·예시를 청하는 질문, 독자 유형 라벨.",
		`- "${YT_Q3}"는 따로 붙으니 만들지 않는다.`,
		avoid.length ? `- 피할 질문(이미 있거나 버린 것, 비슷한 것도):\n${avoid.map((q) => `  - ${q}`).join("\n")}` : "",
		count === 1 ? 'JSON: {"questions": ["질문"]}' : 'JSON: {"questions": ["질문 1", "질문 2"]}',
	]
		.filter((x) => x !== "")
		.join("\n");
}

export function ytQuestionsReply(r: { questions?: unknown }, avoid: string[], count: number): string[] {
	return pickQuestions(r.questions, [...avoid, YT_Q3], count).filter((q) => q.replace(/\s/g, "") !== YT_Q3.replace(/\s/g, ""));
}

/** The 칸 the AI may draft (only when empty). 꼭 찍을 것 has its own 「제안」. */
export const AI_BRIEF_OF: Record<VideoKind, readonly string[]> = {
	exp: [SEC.one, SEC.feel, SEC.rules, SEC.ways, SEC.title],
	talk: [SEC.one, SEC.feel, SEC.order, SEC.title],
};
/** Empty 칸 the AI may draft for `v` (약속 counts as empty when it has no 제목 후보). */
export const briefEmpty = (v: Video) => AI_BRIEF_OF[v.kind].filter((h) => (h === SEC.title ? !parseTitleParts(v.sec[h] ?? "").titles.trim() : !v.sec[h]));

export function promptBrief(v: Video, want: string[]): string {
	const known = sectionsOf(v.kind)
		.filter((h) => ![SEC.thrown, SEC.qa, "회고", "클립 메모", SEC.edit, SEC.settle, SEC.publish].includes(h) && !want.includes(h) && v.sec[h])
		.map((h) => `${h}:\n${fence(v.sec[h])}`);
	const J: Record<string, string> = {
		[SEC.one]: `"${SEC.one}": ["후보 1", "후보 2", "후보 3"]`,
		[SEC.feel]: `"${SEC.feel}": {"들어갈 때": "…", "나갈 때": "…"}`,
		[SEC.rules]: `"${SEC.rules}": ["…"]`,
		[SEC.ways]: `"${SEC.ways}": {"최선": "…", "최악": "…"}`,
		[SEC.order]: `"${SEC.order}": ["…"]`,
		[SEC.title]: `"${SEC.title}": {"제목 후보": ["…"], "썸네일 구상": "…", "첫 15초": "…"}`,
	};
	return [
		`영상 제목: ${v.title} (${v.kind === "exp" ? "한 달 실험" : "자유 주제"})`,
		`던진 말:\n${fence(thrownText(v))}`,
		`기획 질문과 사용자의 답:\n${qaText(v.qa)}`,
		...known,
		v.dailyMin ? `매일 드는 시간: ${v.dailyMin}분` : "",
		"",
		`기획 한 장의 빈 칸만 초안으로 채워: ${want.join(", ")}.`,
		"- 재료는 위 입력뿐. 입력에 없는 사실·숫자·사례·결과를 만들지 않는다. 사용자의 표현을 그대로 살리고, 옮길 때는 따옴표로.",
		want.includes(SEC.one) ? `- "${SEC.one}": 「A가 B를 한다」 후보 3개. A와 B가 어긋날수록 "왜?"가 떠오른다. AI를 앞세우지 않는다.` : "",
		want.includes(SEC.feel) ? `- "${SEC.feel}": 들어갈 때 = 시청자가 "나도 그래" 하는 지점, 나갈 때 = 다 보고 남는 감정(교훈 말고 감정). 각 한 문장.` : "",
		want.includes(SEC.rules) ? `- "${SEC.rules}": 규칙·제약 1~4개(언제 · 얼마나 · 무엇은 안 하는지). 숫자는 입력에 있을 때만.` : "",
		want.includes(SEC.ways) ? `- "${SEC.ways}": 최선 / 최악으로 끝나는 모습 각 한 줄. 결말을 정하지 않는다. 어느 쪽이어도 남는 감정이 남게.` : "",
		want.includes(SEC.order) ? `- "${SEC.order}": 말할 순서 세 덩어리.` : "",
		want.includes(SEC.title) ? `- "${SEC.title}": 제목 후보 3개 · 썸네일 구상 한 줄 · 첫 15초 대사. 한 줄의 A×B로 「어? 뭐지?」만 만든다. 감정이나 결론은 말하지 않는다. AI를 앞세우지 않는다.` : "",
		`JSON: {${want.map((h) => J[h] ?? `"${h}": ["…"]`).join(", ")}}`,
	]
		.filter((x) => x !== "")
		.join("\n");
}

const textOf = (x: unknown) => (typeof x === "string" ? x.replace(/\s+/g, " ").trim() : "");
const itemsOf = (x: unknown, max = 6) => (Array.isArray(x) ? x : typeof x === "string" ? x.split("\n") : []).map(textOf).map((t) => t.replace(/^[-*·•]\s*/, "")).filter(Boolean).slice(0, max);
const objOf = (x: unknown) => (x && typeof x === "object" && !Array.isArray(x) ? (x as Record<string, unknown>) : {});

/** The AI's draft → section text for the wanted (empty) 칸 only. */
export function briefReply(r: Record<string, unknown>, want: string[]): Record<string, string> {
	const out: Record<string, string> = {};
	for (const h of want) {
		const x = r[h];
		let t = "";
		if (h === SEC.feel || h === SEC.ways) {
			const labels = h === SEC.feel ? FEEL_LABELS : WAY_LABELS;
			const o = objOf(x);
			t = formatLabeled(Object.fromEntries(labels.map((l) => [l, textOf(o[l])])), labels);
		} else if (h === SEC.title) {
			const o = objOf(x);
			t = formatTitleParts({ titles: itemsOf(o["제목 후보"], 5).map((s) => `- ${s}`).join("\n"), thumb: textOf(o["썸네일 구상"]), hook: textOf(o["첫 15초"]) });
		} else {
			const items = itemsOf(x, h === SEC.one ? 3 : 6);
			t = items.map((s) => `- ${s}`).join("\n");
		}
		if (t) out[h] = t;
	}
	return out;
}

export interface ShotIdea {
	title: string;
	desc: string;
	day: string;
}

export function promptShots(v: Video, required: string[] = []): string {
	return [
		`실험 제목: ${v.title}`,
		`한 줄: ${v.sec[SEC.one] || "(비어 있음)"}`,
		`판: ${v.sec[SEC.rules] || "(비어 있음)"}`,
		`두 갈래: ${v.sec[SEC.ways] || "(비어 있음)"}`,
		`던진 말:\n${fence(thrownText(v))}`,
		`이미 있는 꼭 찍을 것:\n${v.shots.map((s) => `- ${s.num} ${s.title}${s.desc ? ` — ${s.desc}` : ""}${s.day ? ` (day ${s.day})` : ""}`).join("\n") || "(없음)"}`,
		required.length ? `모든 실험에 늘 찍는 필수 장면(겹치지 않게):\n${required.map((t) => `- ${t}`).join("\n")}` : "",
		"",
		"이 실험에서만 필요한 「꼭 찍을 것」 3~5개를 제안해. 이게 없으면 영상이 안 되는 장면만. 이미 있는 것 · 필수 장면과 겹치지 않게.",
		"- 혼자 휴대폰으로 찍을 수 있는 한 컷. 무엇이 화면에 보이는지 구체적으로. 사람·장소·결과를 지어내지 않는다.",
		`- title: 짧은 이름(15자 안팎). desc: 화면에 보이는 것 한 문장. day: 찍을 날 — 1~${EXP_DAYS} 사이 숫자, 범위("5-7"), "매주", "아무 때나" 중 하나.`,
		'JSON: {"shots": [{"title": "…", "desc": "…", "day": "1"}]}',
	]
		.filter((x) => x !== "")
		.join("\n");
}

export function shotsReply(r: { shots?: unknown }, existing: Shot[]): ShotIdea[] {
	const seen = new Set(existing.map((s) => s.title.replace(/\s/g, "")));
	const out: ShotIdea[] = [];
	for (const x of Array.isArray(r.shots) ? r.shots : []) {
		if (!x || typeof x !== "object") continue;
		const o = x as Record<string, unknown>;
		const title = textOf(o.title).replace(/[()]/g, "").slice(0, 40);
		if (!title || seen.has(title.replace(/\s/g, ""))) continue;
		seen.add(title.replace(/\s/g, ""));
		out.push({ title, desc: textOf(o.desc).replace(/[()]/g, ""), day: normalizeDay(String(o.day ?? "")) || "아무 때나" });
		if (out.length >= 5) break;
	}
	return out;
}

// ───────────────────────── 필수 장면 그림 (Higgsfield) ─────────────────────────

export const SB_MODEL = "nano_banana_flash";
export const SB_COST_HINT = "약 1.5크레딧/장";

export function storyboardPrompt(shot: Pick<Shot, "title" | "desc">): string {
	const what = [shot.title.trim(), shot.desc.trim()].filter(Boolean).join(": ");
	return `Single film storyboard frame, 16:9. Loose graphite pencil sketch with light gray marker shading, simple readable composition like a director's storyboard, white paper. ${what}. Absolutely no text, no letters, no words, no captions, no signs.`;
}

export function higgsArgs(ref: string): string[] {
	return ["generate", "create", SB_MODEL, "--aspect_ratio", "16:9", "--wait", "--json", ...(ref.trim() ? ["--image", ref.trim()] : [])];
}

const IMG_URL = /^https:\/\/\S+\.(png|jpe?g|webp)(\?\S*)?$/i;

/** The CLI's `--json` output → the image address (first image URL without `_min`) and its job id. */
export function parseHiggsOutput(out: string): { url: string; job: string } | null {
	let data: unknown;
	const t = out.trim();
	try {
		data = JSON.parse(t);
	} catch {
		const a = t.search(/[[{]/);
		if (a < 0) return null;
		try {
			data = JSON.parse(t.slice(a));
		} catch {
			return null;
		}
	}
	let found: { url: string; job: string } | null = null;
	const walk = (node: unknown, id: string): void => {
		if (found) return;
		if (typeof node === "string") {
			if (IMG_URL.test(node) && !node.includes("_min")) found = { url: node, job: id };
			return;
		}
		if (Array.isArray(node)) {
			for (const x of node) walk(x, id);
			return;
		}
		if (node && typeof node === "object") {
			const o = node as Record<string, unknown>;
			const own = typeof o.id === "string" ? o.id : typeof o.job_id === "string" ? o.job_id : id;
			// The answer repeats the request (`params.medias[].url` = the reference picture we sent): the result comes first, the request never.
			if (typeof o.result_url === "string") walk(o.result_url, own);
			for (const [k, v] of Object.entries(o)) if (k !== "params" && k !== "medias") walk(v, own);
		}
	};
	walk(data, "");
	return found;
}

/** S3 key of a 필수 장면 frame or thumbnail: `{prefix}/youtube/{id}/{what}-{stamp}.{ext}`. */
export function youtubeKey(prefix: string, videoId: string, what: string, ext: string, now = new Date()): string {
	const k = new Date(now.getTime() + 9 * 3600_000).toISOString(); // Asia/Seoul
	const stamp = `${k.slice(0, 10).replace(/-/g, "")}-${k.slice(11, 19).replace(/:/g, "")}`;
	const safe = (s: string) => s.normalize("NFC").replace(/[^\p{L}\p{N}._-]+/gu, "-").replace(/-+/g, "-").replace(/^-|-$/g, "") || "x";
	return `${prefix ? `${prefix}/` : ""}youtube/${safe(videoId)}/${safe(what)}-${stamp}.${ext.toLowerCase().replace(/^\./, "") || "png"}`;
}

export const extOfUrl = (url: string) => /\.(png|jpe?g|webp)(\?|$)/i.exec(url)?.[1].toLowerCase().replace("jpeg", "jpg") ?? "png";
