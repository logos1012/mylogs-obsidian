/**
 * 글쓰기 스튜디오 model (Flywheel `workspace: writing` 요소, 사용자: 글쓰기).
 *
 *   {요소 폴더}/02 산출물/YYYY-MM-DD 제목.md     one piece = one file (Flywheel AGENTS 「3-5」 산출물)
 *
 * A piece's frontmatter: `type: writing`, `title`, `created` (`YYYY-MM-DDTHH:mm`), `updated` (ISO date).
 * The body is what the user typed; the plugin never writes body text itself.
 *
 * Pure module (no Obsidian imports) so it can be unit-tested with `node --test`.
 */

import { fromIsoDate, pad2, toIsoDate } from "../parser.ts";
import { parseFrontmatterText, valueToString } from "../pinboard/model.ts";
import { setFmValue, yamlScalar } from "../projects/ops.ts";
import { splitFrontmatter } from "../diary/model.ts";

export const OUTPUT_DIR = "02 산출물";
export const UNTITLED = "제목 없음";
export const WEEKDAYS_KO = ["일", "월", "화", "수", "목", "금", "토"];

export type LibraryMode = "card" | "list" | "date" | "prompts" | "works" | "maps";

export interface Piece {
	path: string;
	/** File name without `.md`. */
	name: string;
	/** `YYYY-MM-DD` — frontmatter `created`, else the file name date. */
	date: string;
	/** `HH:mm` from `created` ("" when unknown). */
	time: string;
	/** Display title ("" when the piece has none). */
	title: string;
	body: string;
	updated: string;
	/** Characters without whitespace. */
	chars: number;
	excerpt: string;
	/** The 글쓰기 주제 this piece was written for (frontmatter `prompt`), "" when none. */
	prompt?: string;
}

// ───────────────────────── names ─────────────────────────

/** A title made safe for a file name (no `/\:*?"<>|#^[]`, no leading dots, ≤ 60 chars). */
export function safeTitle(title: string): string {
	const s = title
		.replace(/[\\/:*?"<>|#^[\]]/g, " ")
		.replace(/\s+/g, " ")
		.trim()
		.replace(/^\.+/, "")
		.slice(0, 60)
		.trim();
	return s || UNTITLED;
}

/** `YYYY-MM-DD 제목` (+ ` 2`, ` 3` … when the name is taken; `taken` = names without `.md`, compared case-insensitively). */
export function pieceBaseName(date: string, title: string, taken: Iterable<string>): string {
	const base = `${date} ${safeTitle(title)}`;
	const set = new Set([...taken].map((n) => n.toLowerCase()));
	if (!set.has(base.toLowerCase())) return base;
	for (let i = 2; ; i++) {
		const name = `${base} ${i}`;
		if (!set.has(name.toLowerCase())) return name;
	}
}

/** The date at the start of a file name (`2026-01-09 …`), or "". */
export function dateOfName(name: string): string {
	const m = /^(\d{4}-\d{2}-\d{2})(?:\s|$)/.exec(name);
	return m && fromIsoDate(m[1]) ? m[1] : "";
}

/** The title part of a file name (`2026-01-09 아침 산책` → `아침 산책`; untitled names → ""). */
export function titleOfName(name: string): string {
	const t = name.replace(/^\d{4}-\d{2}-\d{2}\s*/, "").trim();
	return t === UNTITLED || new RegExp(`^${UNTITLED} \\d+$`).test(t) ? "" : t;
}

/** Does the file name already match this title (ignoring a ` N` collision suffix)? */
export function nameMatchesTitle(name: string, date: string, title: string): boolean {
	const want = `${date} ${safeTitle(title)}`.toLowerCase();
	const have = name.toLowerCase();
	return have === want || new RegExp(`^${want.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} \\d+$`).test(have);
}

// ───────────────────────── stamps ─────────────────────────

/** `YYYY-MM-DDTHH:mm` in local time. */
export function stampOf(d: Date): string {
	return `${toIsoDate(d)}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

/** A new piece: frontmatter only, empty body. `prompt` = the day's 글쓰기 주제 it answers. */
export function newPieceText(now: Date, title = "", prompt?: { topic: string; date: string }): string {
	const p = prompt ? `prompt: ${yamlScalar(prompt.topic.replace(/\s+/g, " "))}\nprompt_date: ${prompt.date}\n` : "";
	return `---\ntype: writing\ntitle: ${title ? yamlScalar(title) : '""'}\n${p}created: ${stampOf(now)}\nupdated: ${toIsoDate(now)}\n---\n\n`;
}

// ───────────────────────── reading ─────────────────────────

/** Characters that are not whitespace (Korean writers count 「공백 제외」). */
export function countChars(s: string): number {
	return s.replace(/\s/g, "").length;
}

/** Words separated by whitespace. */
export function countWords(s: string): number {
	const t = s.trim();
	return t ? t.split(/\s+/).length : 0;
}

/** Plain text of a markdown body for previews: no images, links shown as their text, no markup. */
export function plainText(body: string): string {
	return body
		.replace(/!\[\[[^\]]*\]\]/g, " ")
		.replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
		.replace(/\[\[([^\]|]*\|)?([^\]]*)\]\]/g, "$2")
		.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
		.replace(/^#{1,6}\s+/gm, "")
		.replace(/^>\s?/gm, "")
		.replace(/^\s*[-*+]\s+(\[.\]\s+)?/gm, "")
		.replace(/[*_~`]/g, "")
		.replace(/\s+/g, " ")
		.trim();
}

export function excerptOf(body: string, max = 160): string {
	const p = plainText(body);
	return p.length > max ? p.slice(0, max).trimEnd() + "…" : p;
}

/** The body as the editor shows it (no frontmatter, no blank lines on top, LF). */
export function bodyOfPiece(text: string): string {
	return splitFrontmatter(text.replace(/\r\n/g, "\n")).body.replace(/^\n+/, "");
}

/** Read one piece file. `name` is the file name without `.md`. */
export function parsePiece(path: string, name: string, text: string): Piece {
	const { data } = parseFrontmatterText(text);
	const created = valueToString(data["created"]);
	const m = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}):(\d{2}))?/.exec(created);
	const date = (m && fromIsoDate(m[1]) ? m[1] : "") || dateOfName(name);
	const time = m && m[2] ? `${m[2]}:${m[3]}` : "";
	const fmTitle = valueToString(data["title"]).trim();
	const body = bodyOfPiece(text);
	const h1 = /^# (.+)$/m.exec(body);
	const title = fmTitle || titleOfName(name) || (h1 ? h1[1].trim() : "");
	return {
		path,
		name,
		date,
		time,
		title,
		body,
		updated: valueToString(data["updated"]),
		chars: countChars(body),
		excerpt: excerptOf(body),
		prompt: valueToString(data["prompt"]).trim(),
	};
}

/** Save the editor text: replace the body, set `title` and bump `updated`. Other frontmatter stays. */
export function withPiece(text: string, body: string, title: string, now: Date): string {
	let { head } = splitFrontmatter(text.replace(/\r\n/g, "\n"));
	if (!head) head = `---\ntype: writing\ncreated: ${stampOf(now)}\n---\n`;
	const b = body.replace(/\r\n/g, "\n").replace(/\s+$/, "");
	let out = `${head}\n${b}${b ? "\n" : ""}`;
	out = setFmValue(out, "title", title.trim() ? yamlScalar(title.trim()) : '""');
	return setFmValue(out, "updated", toIsoDate(now));
}

/** Same text, modulo line endings and trailing whitespace. */
export function sameText(a: string, b: string): boolean {
	const n = (s: string) => s.replace(/\r\n/g, "\n").replace(/\s+$/, "");
	return n(a) === n(b);
}

// ───────────────────────── library ─────────────────────────

/** Newest first: date, then time, then name. */
export function compareNewest(a: Piece, b: Piece): number {
	return b.date.localeCompare(a.date) || b.time.localeCompare(a.time) || b.name.localeCompare(a.name);
}

/** Pieces whose title or body contains every word of `q` (case-insensitive). */
export function searchPieces(pieces: Piece[], q: string): Piece[] {
	const words = q.toLowerCase().split(/\s+/).filter(Boolean);
	if (!words.length) return pieces;
	return pieces.filter((p) => {
		const hay = `${p.title}\n${p.body}`.toLowerCase();
		return words.every((w) => hay.includes(w));
	});
}

export interface MonthGroup {
	month: string;
	pieces: Piece[];
}

/** Group (already sorted) pieces by `YYYY-MM`, keeping order. */
export function groupByMonth(pieces: Piece[]): MonthGroup[] {
	const out: MonthGroup[] = [];
	for (const p of pieces) {
		const month = p.date.slice(0, 7) || "날짜 없음";
		const last = out[out.length - 1];
		if (last && last.month === month) last.pieces.push(p);
		else out.push({ month, pieces: [p] });
	}
	return out;
}

/** `2026년 1월` for `2026-01`. */
export function monthLabel(month: string): string {
	const m = /^(\d{4})-(\d{2})$/.exec(month);
	return m ? `${m[1]}년 ${+m[2]}월` : month;
}

/** `YYYY-MM` shifted by `n` months. */
export function shiftMonth(month: string, n: number): string {
	const [y, m] = month.split("-").map(Number);
	const d = new Date(y, m - 1 + n, 1);
	return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`;
}

export interface CalendarCell {
	/** `YYYY-MM-DD`. */
	iso: string;
	day: number;
	inMonth: boolean;
	pieces: Piece[];
}

/** A month grid (weeks start on Sunday or Monday), with the pieces written each day. */
export function monthGrid(month: string, pieces: Piece[], weekStartsMonday = true): CalendarCell[][] {
	const [y, m] = month.split("-").map(Number);
	const first = new Date(y, m - 1, 1);
	const lead = weekStartsMonday ? (first.getDay() + 6) % 7 : first.getDay();
	const start = new Date(y, m - 1, 1 - lead);
	const byDay = new Map<string, Piece[]>();
	for (const p of pieces) {
		if (!p.date) continue;
		const arr = byDay.get(p.date) ?? [];
		arr.push(p);
		byDay.set(p.date, arr);
	}
	for (const arr of byDay.values()) arr.sort((a, b) => a.time.localeCompare(b.time) || a.name.localeCompare(b.name));
	const weeks: CalendarCell[][] = [];
	const cur = new Date(start);
	do {
		const week: CalendarCell[] = [];
		for (let i = 0; i < 7; i++) {
			const iso = toIsoDate(cur);
			week.push({ iso, day: cur.getDate(), inMonth: cur.getMonth() === m - 1, pieces: byDay.get(iso) ?? [] });
			cur.setDate(cur.getDate() + 1);
		}
		weeks.push(week);
	} while (cur.getMonth() === m - 1);
	return weeks;
}

export interface MonthStats {
	pieces: number;
	days: number;
	chars: number;
}

export function monthStats(month: string, pieces: Piece[]): MonthStats {
	const inMonth = pieces.filter((p) => p.date.startsWith(month));
	return {
		pieces: inMonth.length,
		days: new Set(inMonth.map((p) => p.date)).size,
		chars: inMonth.reduce((n, p) => n + p.chars, 0),
	};
}

/** `1,234` */
export function fmtNum(n: number): string {
	return n.toLocaleString("en-US");
}
