/**
 * 글쓰기 주제 기록 — `{글쓰기 요소}/99 작업실/주제 기록.md` (pure, unit-tested).
 *
 *   ---
 *   type: writing-prompts
 *   prep: 10                 준비 시간(분)
 *   write: 40                쓰기 시간(분)
 *   updated: 2026-01-09
 *   ---
 *   # 글쓰기 주제
 *
 *   ## 대기 주제             AI가 만든 주제 — 다음 날(또는 바꾸기)부터 위에서 하나씩 쓴다
 *   - 버스 정류장의 아침 (genre:: scene)
 *
 *   ## 2026-01-09            하루 한 주제, 최근 날이 위
 *   - topic:: 성실함은 재능인가, 선택인가
 *   - genre:: opinion
 *   - source:: builtin        builtin | ai
 *   - swapped:: 처음 받은 주제   (하루 한 번 바꾼 기록)
 *   - prep_start:: 2026-01-09T21:03
 *   - write_start:: 2026-01-09T21:12
 *   - done:: 2026-01-09T21:52
 *   - piece:: [[12 Flywheel/글쓰기/02 산출물/2026-01-09 제목]]
 *   - map:: [[12 Flywheel/글쓰기/02 산출물/마인드맵/2026-01-09 주제]]   준비 때 그린 마인드맵
 *
 *   ### 개요                  예전 준비 메모 (0.75 — 지금은 마인드맵으로 준비해요. 남은 메모는 그대로 보여요)
 *   …
 *
 * The plugin writes topics, times and the links; old 준비 메모 are the user's own text, kept as typed
 * (a line starting with `#` is stored with a leading `\` so it cannot become a heading).
 */

import { parseFrontmatterText, valueToString } from "../pinboard/model.ts";
import { pad2, toIsoDate } from "../parser.ts";
import { type Genre, genreOf, GENRES } from "./prompt-bank.ts";
import { newMindmapText, setFmRaw, yamlScalar } from "../mindmap/model.ts";

export const PROMPTS_FILE = "99 작업실/주제 기록.md";
export const DEFAULT_PREP_MIN = 10;
export const DEFAULT_WRITE_MIN = 40;
const QUEUE_H = "대기 주제";

export interface QueuedPrompt {
	topic: string;
	genre: Genre;
}

export interface PromptNote {
	label: string;
	text: string;
}

export interface PromptDay {
	date: string;
	topic: string;
	genre: Genre;
	source: "builtin" | "ai";
	swapped: string;
	prepStart: string;
	writeStart: string;
	done: string;
	/** Link target inside `[[ ]]` (no alias), "" when no piece yet. */
	piece: string;
	/** The day's mind map, link target inside `[[ ]]` (no alias), "" when none yet. */
	map: string;
	notes: PromptNote[];
}

export interface PromptRecord {
	prepMin: number;
	writeMin: number;
	queue: QueuedPrompt[];
	/** Newest first. */
	days: PromptDay[];
}

export type DayState = "given" | "prep" | "writing" | "done";

export function emptyRecord(): PromptRecord {
	return { prepMin: DEFAULT_PREP_MIN, writeMin: DEFAULT_WRITE_MIN, queue: [], days: [] };
}

export function newDay(date: string, topic: string, genre: Genre, source: "builtin" | "ai"): PromptDay {
	return { date, topic, genre, source, swapped: "", prepStart: "", writeStart: "", done: "", piece: "", map: "", notes: [] };
}

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();
const minutes = (v: unknown, d: number) => {
	const n = Number(valueToString(v));
	return Number.isFinite(n) && n >= 1 && n <= 600 ? Math.round(n) : d;
};

/** `[[target|alias]]` → `target` ("" when no link). */
const linkTarget = (v: string) => /\[\[([^\]|#]+)(?:[#|][^\]]*)?\]\]/.exec(v)?.[1].trim() ?? "";

const FIELD_RE = /^- ([a-z_]+)::\s?(.*)$/;
const QUEUE_RE = /^- (.+?)(?:\s+\(genre::\s*([a-z]+)\))?\s*$/;

export function parseRecord(text: string): PromptRecord {
	const rec = emptyRecord();
	const t = text.replace(/\r\n/g, "\n");
	const { data } = parseFrontmatterText(t);
	rec.prepMin = minutes(data["prep"], DEFAULT_PREP_MIN);
	rec.writeMin = minutes(data["write"], DEFAULT_WRITE_MIN);
	const body = t.startsWith("---\n") ? t.slice(t.indexOf("\n---", 4) + 4) : t;
	let section: "none" | "queue" | "day" = "none";
	let day: PromptDay | null = null;
	let note: PromptNote | null = null;
	const endNote = () => {
		if (note && day) {
			note.text = note.text.replace(/^\n+|\s+$/g, "");
			day.notes.push(note);
		}
		note = null;
	};
	for (const line of body.split("\n")) {
		const h2 = /^## (.+)$/.exec(line);
		if (h2) {
			endNote();
			const title = h2[1].trim();
			if (title === QUEUE_H) {
				section = "queue";
				day = null;
			} else if (/^\d{4}-\d{2}-\d{2}$/.test(title)) {
				section = "day";
				day = newDay(title, "", "essay", "builtin");
				rec.days.push(day);
			} else {
				section = "none";
				day = null;
			}
			continue;
		}
		if (section === "queue") {
			const m = QUEUE_RE.exec(line);
			if (m && m[1].trim()) rec.queue.push({ topic: m[1].trim(), genre: genreOf(m[2] ?? "") });
			continue;
		}
		if (section !== "day" || !day) continue;
		const h3 = /^### (.+)$/.exec(line);
		if (h3) {
			endNote();
			note = { label: h3[1].trim(), text: "" };
			continue;
		}
		if (note) {
			note.text += (note.text ? "\n" : "") + line.replace(/^\\(#)/, "$1");
			continue;
		}
		const f = FIELD_RE.exec(line);
		if (!f) continue;
		const v = f[2].trim();
		switch (f[1]) {
			case "topic":
				day.topic = v;
				break;
			case "genre":
				day.genre = genreOf(v);
				break;
			case "source":
				day.source = v === "ai" ? "ai" : "builtin";
				break;
			case "swapped":
				day.swapped = v;
				break;
			case "prep_start":
				day.prepStart = v;
				break;
			case "write_start":
				day.writeStart = v;
				break;
			case "done":
				day.done = v;
				break;
			case "piece":
				day.piece = linkTarget(v);
				break;
			case "map":
				day.map = linkTarget(v);
				break;
		}
	}
	endNote();
	rec.days = rec.days.filter((d) => d.topic);
	rec.days.sort((a, b) => b.date.localeCompare(a.date));
	return rec;
}

export function serializeRecord(rec: PromptRecord, now: Date): string {
	const out: string[] = [
		"---",
		"type: writing-prompts",
		`prep: ${rec.prepMin}`,
		`write: ${rec.writeMin}`,
		`updated: ${toIsoDate(now)}`,
		"---",
		"# 글쓰기 주제",
		"",
		"글쓰기 서재 「주제」가 쓰는 파일이에요. 하루에 주제 하나, 준비 때 그린 마인드맵, 쓴 글이 남아요.",
		"",
		`## ${QUEUE_H}`,
		"",
	];
	for (const q of rec.queue) out.push(`- ${oneLine(q.topic)} (genre:: ${q.genre})`);
	if (rec.queue.length) out.push("");
	const days = [...rec.days].sort((a, b) => b.date.localeCompare(a.date));
	for (const d of days) {
		out.push(`## ${d.date}`, "");
		out.push(`- topic:: ${oneLine(d.topic)}`, `- genre:: ${d.genre}`, `- source:: ${d.source}`);
		if (d.swapped) out.push(`- swapped:: ${oneLine(d.swapped)}`);
		if (d.prepStart) out.push(`- prep_start:: ${d.prepStart}`);
		if (d.writeStart) out.push(`- write_start:: ${d.writeStart}`);
		if (d.done) out.push(`- done:: ${d.done}`);
		if (d.piece) out.push(`- piece:: [[${d.piece}]]`);
		if (d.map) out.push(`- map:: [[${d.map}]]`);
		out.push("");
		for (const n of d.notes) {
			const text = n.text.replace(/\r\n/g, "\n").replace(/\s+$/, "");
			if (!text.trim()) continue;
			out.push(`### ${oneLine(n.label)}`, "");
			out.push(...text.split("\n").map((l) => (/^#/.test(l) ? `\\${l}` : l)));
			out.push("");
		}
	}
	return out.join("\n").replace(/\n+$/, "\n");
}

// ───────────────────────── days ─────────────────────────

/** File name (no extension) of a day's mind map: `2026-01-09 주제` (characters a file name can't hold become spaces). */
export function mapFileName(d: Pick<PromptDay, "date" | "topic">): string {
	const t = d.topic.replace(/[\\/:*?"<>|#^[\]]/g, " ").replace(/\s+/g, " ").trim();
	const short = t.length > 40 ? `${t.slice(0, 40).trim()}…` : t;
	return `${d.date} ${short || "주제"}`.trim();
}

/** A new mind map for the day: the topic in the center, and `prompt` · `prompt_date` so it still knows its day if the link breaks. */
export function dayMapText(d: Pick<PromptDay, "date" | "topic">, now: Date): string {
	const text = newMindmapText(oneLine(d.topic), now);
	const end = text.indexOf("\n---\n", 4) + 5;
	let head = text.slice(0, end);
	head = setFmRaw(head, "prompt", yamlScalar(oneLine(d.topic)));
	head = setFmRaw(head, "prompt_date", d.date);
	return head + text.slice(end);
}

export function dayState(d: PromptDay): DayState {
	if (d.done) return "done";
	if (d.writeStart) return "writing";
	if (d.prepStart) return "prep";
	return "given";
}

export function findDay(rec: PromptRecord, date: string): PromptDay | null {
	return rec.days.find((d) => d.date === date) ?? null;
}

/** Topics given lately (to keep the generator from repeating them), newest first. */
export function recentTopics(rec: PromptRecord, n = 90): string[] {
	const out: string[] = [];
	for (const d of rec.days.slice(0, n)) {
		out.push(d.topic);
		if (d.swapped) out.push(d.swapped);
	}
	return out;
}

/** The day can still swap its topic: once, and only before writing starts. */
export function canSwap(d: PromptDay): boolean {
	return !d.swapped && !d.writeStart && !d.done;
}

/** Days in a row with a finished (or written) topic, ending today — or yesterday when today isn't done yet. */
export function streak(rec: PromptRecord, today: string): number {
	const wrote = new Set(rec.days.filter((d) => d.done || d.piece).map((d) => d.date));
	const day = new Date(`${today}T12:00:00`);
	if (!wrote.has(today)) day.setDate(day.getDate() - 1);
	let n = 0;
	while (wrote.has(toIsoDate(day))) {
		n++;
		day.setDate(day.getDate() - 1);
	}
	return n;
}

// ───────────────────────── time ─────────────────────────

/** `YYYY-MM-DDTHH:mm:ss` local. */
export function stampSec(d: Date): string {
	return `${toIsoDate(d)}T${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

/** ms since epoch of a stored stamp (local time), NaN when bad. */
export function stampMs(s: string): number {
	const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(s.trim());
	if (!m) return NaN;
	return new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] ?? 0)).getTime();
}

/** Seconds left of `limitMin` since `start` (negative = over time). */
export function secondsLeft(start: string, limitMin: number, nowMs: number): number {
	const s = stampMs(start);
	if (!Number.isFinite(s)) return limitMin * 60;
	return Math.round(limitMin * 60 - (nowMs - s) / 1000);
}

/** `12:05`, `-03:10` → shown as `+03:10` over. */
export function clock(sec: number): string {
	const a = Math.abs(sec);
	const h = Math.floor(a / 3600);
	const m = Math.floor((a % 3600) / 60);
	const s = a % 60;
	const body = h ? `${h}:${pad2(m)}:${pad2(s)}` : `${pad2(m)}:${pad2(s)}`;
	return sec < 0 ? `+${body}` : body;
}

/** Whole minutes between two stamps ("" when either is missing). */
export function spanMin(a: string, b: string): number | null {
	const x = stampMs(a);
	const y = stampMs(b);
	if (!Number.isFinite(x) || !Number.isFinite(y) || y < x) return null;
	return Math.round((y - x) / 60000);
}

// ───────────────────────── AI topics ─────────────────────────

/**
 * Topics from an AI answer: one per line, `갈래 | 주제` (갈래 = id or Korean label). Bullets and
 * numbering are tolerated; lines without a usable topic are skipped; duplicates of `avoid` dropped.
 */
export function parseAiTopics(answer: string, avoid: Iterable<string> = []): QueuedPrompt[] {
	const seen = new Set([...avoid].map((s) => s.trim()));
	const out: QueuedPrompt[] = [];
	for (const raw of answer.split("\n")) {
		const line = raw.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, "").trim();
		const m = /^([^|]{1,12})\|\s*(.+)$/.exec(line);
		if (!m) continue;
		const g = m[1].trim();
		const topic = oneLine(m[2].replace(/^["「『]|["」』]$/g, ""));
		const known = (GENRES as string[]).includes(g) || ["에세이", "생각", "묘사", "상상", "편지"].includes(g);
		if (!known || topic.length < 4 || topic.length > 80 || seen.has(topic)) continue;
		seen.add(topic);
		out.push({ topic, genre: genreOf(g) });
	}
	return out;
}
