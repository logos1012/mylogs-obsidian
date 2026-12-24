/**
 * 회사 업무함 (2026-12-01): 양식·첨부가 오가는 회사 업무 요청. 건 하나 = 노트 하나 + 파일 폴더.
 * 데이터 형식: `05 Project Folders/AGENTS.md` 「11」 (요청서 「1. 데이터 형식」이 이번 구현의 정본).
 *
 * 노트 (`type: work-request`) · 등록부 (`회사 업무함 Index.md`) 읽기와 줄 단위 고치기.
 * Pure module (no Obsidian imports) so it can be unit-tested with `node --test`.
 */

import { parseFrontmatterText } from "../pinboard/model.ts";
import { fromIsoDate, splitLinesKeepEol, stripEol } from "../parser.ts";
import { setFrontmatterScalar } from "../writer.ts";
import { readStudio, type StudioWork } from "./studio-link.ts";

export const REQUEST_TYPE = "work-request";
/** 업무함은 둘 (2026-12-01): 회사 · 개인. 형식은 같고 등록부만 따로다. */
export type InboxSide = "회사" | "개인";
export const INBOX_SIDES: InboxSide[] = ["회사", "개인"];
export const REGISTRY_FILES: Record<InboxSide, string> = { 회사: "회사 업무함 Index.md", 개인: "개인 업무함 Index.md" };
/** 회사 업무함 등록부 (옛 이름). */
export const REGISTRY_FILE = REGISTRY_FILES.회사;
export const RECEIVED_DIR = "받은 파일";
export const SUBMITTED_DIR = "제출본";
/** 작성하려고 내가 모은 자료 (05 AGENTS 「11-2」). 받은 파일과 달리 원본 보존 대상이 아니다. */
export const REFS_DIR = "관련 자료";
/** 메모로 고쳐 달라고 한 판 · 지난 판 (05 AGENTS 「11-2」). 제출본에는 최종 파일만 둔다. */
export const OLD_DIR = "이전 버전";
export const WEEKLY_DIR = "매주";

export const ONE_OFF_STATUSES = ["접수", "작성 중", "제출", "끝", "취소"] as const;
export const WEEKLY_STATUSES = ["진행", "끝"] as const;
export type RequestStatus = (typeof ONE_OFF_STATUSES)[number] | (typeof WEEKLY_STATUSES)[number];

/** 단발 건 본문 섹션 (순서 고정). */
export const ONE_OFF_SECTIONS = ["요청 요약", "작성할 것", "작성 요령", "할 일", "지난 건", "메모", "원문"] as const;
/** 매주 노트 본문 섹션. */
export const WEEKLY_SECTIONS = ["요청 요약", "작성 요령", "기록"] as const;

/** `R-YYYYMMDD-N`. */
export const REQUEST_ID_RE = /^R-\d{8}-\d+$/;

export interface WeeklyRecord {
	/** `### YYYY-MM-DD` (ISO). */
	date: string;
	/** The 칸's lines below the heading (trimmed of blank edges). */
	body: string;
	requester: string;
	due: string;
}

export interface WorkRequest {
	/** 어느 업무함 (폴더로 정해진다). */
	side: InboxSide;
	path: string;
	/** The 건 folder (the note's parent). */
	folder: string;
	id: string;
	title: string;
	requester: string;
	source: string;
	received: string;
	due: string;
	status: string;
	series: string;
	repeat: string;
	project: string;
	updated: string;
	weekly: boolean;
	/** Body sections by heading (`## 요청 요약` → its text). */
	sections: Map<string, string>;
	/** 매주 노트: `## 기록` 칸, 최신 먼저. */
	records: WeeklyRecord[];
	/** What the video app wrote in this note (`studio_ep`), else null. */
	studio: StudioWork | null;
	/** Format problems found while reading (shown, never auto-fixed). */
	issues: string[];
}

function str(v: unknown): string {
	if (v === null || v === undefined) return "";
	if (Array.isArray(v)) return v.map(str).filter(Boolean).join(", ");
	return String(v).trim();
}

function iso(v: unknown): string {
	const s = str(v).slice(0, 10);
	return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : "";
}

function parentOf(path: string): string {
	const i = path.lastIndexOf("/");
	return i < 0 ? "" : path.slice(0, i);
}

/** `## 제목` sections of a body (level-2 only; deeper headings stay inside). */
export function bodySections(body: string): Map<string, string> {
	const out = new Map<string, string>();
	let name: string | null = null;
	let buf: string[] = [];
	const flush = () => {
		if (name !== null) out.set(name, buf.join("\n").replace(/^\s*\n/, "").replace(/\s+$/, ""));
	};
	let fence = false;
	for (const line of body.split(/\r?\n/)) {
		if (/^\s*(```|~~~)/.test(line)) fence = !fence;
		const m = !fence ? /^##\s+(.+?)\s*$/.exec(line) : null;
		if (m && !line.startsWith("###")) {
			flush();
			name = m[1];
			buf = [];
		} else if (name !== null) buf.push(line);
	}
	flush();
	return out;
}

/** `- 요청자: …` / `- 마감: …` inside a 매주 칸. */
function recordField(body: string, key: string): string {
	const re = new RegExp(`^\\s*[-*+]\\s+(?:\\*\\*)?${key}(?:\\*\\*)?\\s*[:：]\\s*(.+)$`);
	for (const l of body.split("\n")) {
		const m = re.exec(l);
		if (m) return m[1].replace(/\*\*/g, "").trim();
	}
	return "";
}

/** `## 기록` → `### YYYY-MM-DD` 칸들, 최신 먼저. */
export function weeklyRecords(section: string): WeeklyRecord[] {
	const out: WeeklyRecord[] = [];
	let cur: { date: string; lines: string[] } | null = null;
	const flush = () => {
		if (!cur) return;
		const body = cur.lines.join("\n").replace(/^\s*\n/, "").replace(/\s+$/, "");
		const dueRaw = recordField(body, "마감");
		out.push({ date: cur.date, body, requester: recordField(body, "요청자"), due: /^\d{4}-\d{2}-\d{2}/.test(dueRaw) ? dueRaw.slice(0, 10) : dueRaw });
	};
	for (const line of section.split("\n")) {
		const m = /^###\s+(\d{4}-\d{2}-\d{2})\b/.exec(line);
		if (m) {
			flush();
			cur = { date: m[1], lines: [] };
		} else if (cur) cur.lines.push(line);
	}
	flush();
	return out.sort((a, b) => b.date.localeCompare(a.date));
}

/** A note → WorkRequest, or null when it isn't `type: work-request`. */
export function parseRequestNote(path: string, text: string, side: InboxSide = "회사"): WorkRequest | null {
	const fm = parseFrontmatterText(text);
	if (str(fm.data.type) !== REQUEST_TYPE) return null;
	const d = fm.data;
	const repeat = str(d.repeat);
	const weekly = repeat === "매주";
	const sections = bodySections(fm.body);
	const name = path.split("/").pop()!.replace(/\.md$/, "");
	const r: WorkRequest = {
		side,
		path,
		folder: parentOf(path),
		id: str(d.id),
		title: str(d.title) || name,
		requester: str(d.requester),
		source: str(d.source),
		received: iso(d.received),
		due: iso(d.due),
		status: str(d.status),
		series: str(d.series),
		repeat,
		project: str(d.project),
		updated: iso(d.updated),
		weekly,
		sections,
		records: weekly ? weeklyRecords(sections.get("기록") ?? "") : [],
		studio: readStudio(str(d.studio_ep), str(d.studio_stage), sections.get("요청 요약") ?? ""),
		issues: [],
	};
	if (!REQUEST_ID_RE.test(r.id)) r.issues.push(`id 형식이 R-YYYYMMDD-N이 아니에요: ${r.id || "(없음)"}`);
	const allowed: readonly string[] = weekly ? WEEKLY_STATUSES : ONE_OFF_STATUSES;
	if (!allowed.includes(r.status)) r.issues.push(`상태 「${r.status || "(없음)"}」는 ${allowed.join(" · ")} 중 하나여야 해요`);
	return r;
}

export function statusesFor(r: Pick<WorkRequest, "weekly">): readonly string[] {
	return r.weekly ? WEEKLY_STATUSES : ONE_OFF_STATUSES;
}

/** 끝 · 취소 = 끝남 (단발). 매주 노트는 「매주」 표에 그대로 있다. */
export function isEnded(status: string): boolean {
	return status === "끝" || status === "취소";
}

/** Days from `today` to `due` (negative = 지남), or null without a due date. */
export function daysLeft(due: string, today: string): number | null {
	if (!due || !today) return null;
	const a = fromIsoDate(today);
	const b = fromIsoDate(due);
	if (!a || !b) return null;
	return Math.round((b.getTime() - a.getTime()) / 86_400_000);
}

/** `D-3` · `D-day` · `D+2` (지남). */
export function dLabel(due: string, today: string): string {
	const n = daysLeft(due, today);
	if (n === null) return "";
	return n === 0 ? "D-day" : n > 0 ? `D-${n}` : `D+${-n}`;
}

/** The 마감 that matters for a 매주 노트: the newest 칸's. */
export function effectiveDue(r: WorkRequest): string {
	if (!r.weekly) return r.due;
	const d = r.records[0]?.due ?? "";
	return /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : "";
}
export function effectiveReceived(r: WorkRequest): string {
	return r.weekly ? (r.records[0]?.date ?? "") : r.received;
}

/** 진행 중: 마감이 빠른 순, 마감 없는 건은 아래 (then 접수일, then title). */
export function sortActive(list: WorkRequest[]): WorkRequest[] {
	return [...list].sort((a, b) => {
		const da = effectiveDue(a), db = effectiveDue(b);
		if (da && db && da !== db) return da.localeCompare(db);
		if (!!da !== !!db) return da ? -1 : 1;
		return (effectiveReceived(b) || "").localeCompare(effectiveReceived(a) || "") || a.title.localeCompare(b.title);
	});
}

/** 끝남: 연도별 (접수일의 연도, 없으면 id의 연도), 최신 먼저. */
export function groupEndedByYear(list: WorkRequest[]): [string, WorkRequest[]][] {
	const by = new Map<string, WorkRequest[]>();
	for (const r of list) {
		const y = (r.received || r.id.slice(2, 6) || "????").slice(0, 4);
		(by.get(y) ?? by.set(y, []).get(y)!).push(r);
	}
	return [...by.entries()]
		.sort((a, b) => b[0].localeCompare(a[0]))
		.map(([y, rs]) => [y, rs.sort((a, b) => (b.received || b.id).localeCompare(a.received || a.id))]);
}

/** 검색: 제목 · 요청자 · series (공백으로 나눈 낱말 모두). */
export function matchesQuery(r: WorkRequest, q: string): boolean {
	const words = q.toLowerCase().split(/\s+/).filter(Boolean);
	if (!words.length) return true;
	const hay = `${r.title} ${r.requester} ${r.series} ${r.id}`.toLowerCase();
	return words.every((w) => hay.includes(w));
}

/** 같은 series, 최신순 (자기 자신 제외). */
export function sameSeries(all: WorkRequest[], r: WorkRequest): WorkRequest[] {
	if (!r.series) return [];
	return all
		.filter((x) => x !== r && x.id !== r.id && x.series === r.series)
		.sort((a, b) => (effectiveReceived(b) || b.id).localeCompare(effectiveReceived(a) || a.id));
}

// ───────────────────────── 노트 고치기 ─────────────────────────

/** 상태: frontmatter `status`와 `updated`만 바꾼다 (다른 줄·본문 그대로). */
export function setNoteStatus(text: string, status: string, today: string): string {
	return setFrontmatterScalar(setFrontmatterScalar(text, "status", status), "updated", today);
}

// ───────────────────────── 등록부 ─────────────────────────

export type RegistryTable = "진행 중" | "매주" | "끝남";
export const REGISTRY_TABLES: RegistryTable[] = ["진행 중", "매주", "끝남"];

export interface RegistryRow {
	table: RegistryTable;
	/** 0-based line index. */
	index: number;
	cells: string[];
	/** Header name → cell. */
	get(col: string): string;
}

export interface Registry {
	team: string;
	rows: RegistryRow[];
	headers: Map<RegistryTable, string[]>;
}

function splitRow(line: string): string[] | null {
	const t = line.trim();
	if (!t.startsWith("|")) return null;
	const inner = t.replace(/^\|/, "").replace(/\|\s*$/, "");
	return inner.split("|").map((c) => c.trim());
}
function isSeparator(cells: string[]): boolean {
	return cells.length > 0 && cells.every((c) => /^:?-{2,}:?$/.test(c));
}

interface TableBlock {
	table: RegistryTable;
	headingIndex: number;
	/** Header line index, or -1 when the section has no table. */
	headerIndex: number;
	headers: string[];
	/** Data row line indexes. */
	rows: number[];
	/** Line index of the section's end (next `## ` or EOF). */
	end: number;
}

function tableBlocks(lines: string[]): TableBlock[] {
	const out: TableBlock[] = [];
	for (let i = 0; i < lines.length; i++) {
		const m = /^##\s+(.+?)\s*$/.exec(lines[i]);
		if (!m || lines[i].startsWith("###")) continue;
		const name = m[1] as RegistryTable;
		if (!REGISTRY_TABLES.includes(name)) continue;
		let end = lines.length;
		for (let j = i + 1; j < lines.length; j++) if (/^##\s/.test(lines[j]) && !lines[j].startsWith("###")) { end = j; break; }
		const b: TableBlock = { table: name, headingIndex: i, headerIndex: -1, headers: [], rows: [], end };
		for (let j = i + 1; j < end; j++) {
			const cells = splitRow(lines[j]);
			if (!cells) continue;
			if (b.headerIndex === -1) {
				b.headerIndex = j;
				b.headers = cells;
				continue;
			}
			if (isSeparator(cells)) continue;
			b.rows.push(j);
		}
		out.push(b);
	}
	return out;
}

export function parseRegistry(text: string): Registry {
	const lines = splitLinesKeepEol(text).map(stripEol);
	const blocks = tableBlocks(lines);
	const rows: RegistryRow[] = [];
	const headers = new Map<RegistryTable, string[]>();
	for (const b of blocks) {
		headers.set(b.table, b.headers);
		for (const idx of b.rows) {
			const cells = splitRow(lines[idx])!;
			rows.push({ table: b.table, index: idx, cells, get: (col) => cells[b.headers.indexOf(col)] ?? "" });
		}
	}
	let team = "";
	for (const l of lines) {
		const m = /^\s*[-*+]\s+팀명\s*[:：]\s*(.*)$/.exec(l);
		if (m) { team = m[1].trim(); break; }
	}
	return { team, rows, headers };
}

function rowLine(cells: string[]): string {
	return `| ${cells.map((c) => c.replace(/\|/g, "／")).join(" | ")} |`;
}

/** 「로」 or 「으로」 after a Korean word (받침 → 으로, ㄹ 받침 → 로). */
export function ro(word: string): string {
	const c = word.trim().slice(-1).charCodeAt(0);
	if (c < 0xac00 || c > 0xd7a3) return "(으)로";
	const jong = (c - 0xac00) % 28;
	return jong === 0 || jong === 8 ? "로" : "으로";
}

/** A registry row (by header names) made from the note — used when the row is missing. */
export function rowFromNote(r: WorkRequest, headers: string[], vaultFolder: string): string[] {
	const v: Record<string, string> = {
		id: r.id,
		제목: r.title,
		이름: r.title,
		요청자: r.requester,
		접수: r.received,
		마감: r.due,
		"최근 접수": effectiveReceived(r),
		"최근 마감": effectiveDue(r),
		상태: r.status,
		series: r.series,
		경로: vaultFolder,
	};
	return headers.map((h) => v[h] ?? "");
}

export type RegistryEdit = { ok: true; text: string; moved: boolean; added: boolean } | { ok: false; reason: string };

/**
 * 상태 바꾸기의 등록부 몫: 그 행의 상태 칸, 단발 건이 끝·취소가 되면 「진행 중」→「끝남」(되돌리면 반대),
 * 「변경 기록」 맨 위에 한 줄, frontmatter `updated`. 행이 없으면 노트(정본)로 행을 만든다.
 */
export function registrySetStatus(text: string, r: WorkRequest, status: string, today: string, what: string): RegistryEdit {
	const eol = text.includes("\r\n") ? "\r\n" : "\n";
	let lines = splitLinesKeepEol(text).map(stripEol);
	let blocks = tableBlocks(lines);
	const want: RegistryTable = r.weekly ? "매주" : isEnded(status) ? "끝남" : "진행 중";
	const target = blocks.find((b) => b.table === want);
	if (!target || target.headerIndex === -1) return { ok: false, reason: `등록부에 「${want}」 표가 없어요` };
	let found: { b: TableBlock; idx: number } | null = null;
	for (const b of blocks) for (const idx of b.rows) if ((splitRow(lines[idx])![b.headers.indexOf("id")] ?? splitRow(lines[idx])![0]) === r.id) found = found ?? { b, idx };
	let added = false;
	let moved = false;
	let cells: string[];
	if (found) {
		cells = splitRow(lines[found.idx])!;
		const si = found.b.headers.indexOf("상태");
		if (si < 0) return { ok: false, reason: "등록부 표에 「상태」 칸이 없어요" };
		while (cells.length < found.b.headers.length) cells.push("");
		cells[si] = status;
		if (found.b.table === want) {
			lines[found.idx] = rowLine(cells);
		} else {
			// Same columns in 진행 중 / 끝남; map by header names to be safe.
			const byName = new Map(found.b.headers.map((h, i) => [h, cells[i] ?? ""]));
			cells = target.headers.map((h) => byName.get(h) ?? "");
			lines.splice(found.idx, 1);
			moved = true;
			blocks = tableBlocks(lines);
			const t2 = blocks.find((b) => b.table === want)!;
			const at = t2.rows.length ? t2.rows[t2.rows.length - 1] + 1 : t2.headerIndex + 2;
			lines.splice(at, 0, rowLine(cells));
		}
	} else {
		cells = rowFromNote({ ...r, status }, target.headers, r.folder);
		const at = target.rows.length ? target.rows[target.rows.length - 1] + 1 : target.headerIndex + 2;
		lines.splice(at, 0, rowLine(cells));
		added = true;
	}
	let out = lines.join(eol) + (/\r?\n$/.test(text) ? eol : "");
	out = prependRegistryLog(out, today, what + (added ? " · 등록부에 없던 행을 노트로 만듦" : ""));
	out = setFrontmatterScalar(out, "updated", today);
	return { ok: true, text: out, moved, added };
}

/** `## 변경 기록` 맨 위에 `- YYYY-MM-DD: 내용 (플러그인)`. 섹션이 없으면 끝에 만든다. */
export function prependRegistryLog(text: string, today: string, what: string): string {
	const eol = text.includes("\r\n") ? "\r\n" : "\n";
	const lines = splitLinesKeepEol(text).map(stripEol);
	const entry = `- ${today}: ${what.replace(/[\r\n]+/g, " ")} (플러그인)`;
	const h = lines.findIndex((l) => /^##\s+변경 기록\s*$/.test(l));
	if (h < 0) {
		while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
		lines.push("", "## 변경 기록", entry, "");
		return lines.join(eol);
	}
	let at = h + 1;
	while (at < lines.length && !lines[at].trim()) at++;
	if (at >= lines.length || /^##\s/.test(lines[at])) at = h + 1;
	lines.splice(at, 0, entry);
	return lines.join(eol) + (/\r?\n$/.test(text) ? eol : "");
}

// ───────────────────────── 달력 줄의 (request::) ─────────────────────────

/** `(request:: R-…)` of a parsed line's fields. */
export function requestIdOf(fields: [string, string][]): string {
	return fields.find(([k]) => k === "request")?.[1]?.trim() ?? "";
}

const REQUEST_FIELD_RE = /\s*\(\s*request\s*::\s*[^)]*\)/g;
/** The line text without its `(request:: …)` (display only — the file keeps it). */
export function stripRequestField(s: string): string {
	return s.replace(REQUEST_FIELD_RE, "");
}
/** `(request:: id)` in a raw line, or "". */
export function requestIdInLine(line: string): string {
	const m = /\(\s*request\s*::\s*([^)]*?)\s*\)/.exec(line);
	return m ? m[1] : "";
}
