/**
 * Desk Calendar write operations (drag & drop allocation, let-go choices, index, Wall/Drawer).
 *
 * Every function is a pure `text → text` transform for ONE file. They touch only the lines they
 * are about and leave every other byte as it was. Lines are located by the index and content they
 * had when the view rendered them (inside the section they belong to); if the line is gone or
 * different, the transform fails instead of guessing, and the view re-renders.
 *
 * Pure module (no Obsidian imports) so it can be unit-tested with `node --test`.
 */

import { hasWorkTag, setSide, type Side, withWorkTag } from "../side.ts";
import { replaceContent, setFields, setLead, strikeContent, TIME_LEAD_RE } from "../line-edit.ts";
import { frontmatterEnd, parseItem, splitLinesKeepEol, stripEol, TASK_LINE_RE } from "../parser.ts";
import { detectEol, findSection, locateLine, setFrontmatterScalar } from "../writer.ts";
import { type DeskItem, isoWeekNo, mmdd, mondayOf, monthKey, type MonthData, normKey, parseMonthFile } from "./model.ts";
import { formatNewLine } from "../wall/edit.ts";
import { drawerTemplate, putItem } from "../drawer/ops.ts";

export type EditResult = { ok: true; text: string } | { ok: false; reason: string };

const fail = (reason: string): EditResult => ({ ok: false, reason });

// ───────────────────────── single-line transforms ─────────────────────────

const LIST_PREFIX_RE = /^(\s*[-*+]\s+)(.*)$/;
const CHECKBOX_BODY_RE = /^\[(.)\](?:\s+(.*))?$/;
const WEEK_LIST_RE = /(\s*)(→|->)(\s*)(W\d{1,2}(?:\s*,\s*W\d{1,2})*)/;
const DATE_LIST_RE = /(\s*)(→|->)(\s*)(\d{1,2}\/\d{1,2}(?:\s*,\s*\d{1,2}\/\d{1,2})*)/;
const MOVED_FIELD_RE = /\(\s*moved\s*::\s*(\d*)\s*\)/;
/** Trailing tags and `(key:: value)` fields at the end of a body. */
const DECOR_RE = /^([\s\S]*?)((?:\s+(?:#[^\s#()[\],.]+|\(\s*[A-Za-z_][\w-]*\s*::[^)]*\)))*)(\s*)$/;

/** Split a body into content and its trailing tags/fields (`decor`). */
export function splitDecor(body: string): { head: string; decor: string; trail: string } {
	const m = DECOR_RE.exec(body)!;
	return { head: m[1], decor: m[2], trail: m[3] };
}

/** Insert `piece` (e.g. ` → W44`) at the end of the content, before the trailing tags/fields. */
export function insertBeforeDecor(body: string, piece: string): string {
	const { head, decor, trail } = splitDecor(body);
	return head.replace(/\s+$/, "") + piece + decor + trail;
}

function splitLine(line: string): { prefix: string; body: string } | null {
	const m = LIST_PREFIX_RE.exec(line);
	return m ? { prefix: m[1], body: m[2] } : null;
}

/** Apply a body transform to a list line, keeping its indentation and marker. */
function mapBody(line: string, fn: (body: string) => string): string {
	const p = splitLine(line);
	return p ? p.prefix + fn(p.body) : line;
}

export function setCheckbox(line: string, ch: string): string {
	const m = TASK_LINE_RE.exec(line);
	return m ? m[1] + ch + m[3] : line;
}

/** The text after the checkbox, e.g. `강의 1강 촬영 → 10/06 #test`. */
export function taskRest(line: string): string {
	const p = splitLine(line);
	if (!p) return line.trim();
	const cm = CHECKBOX_BODY_RE.exec(p.body);
	return cm ? (cm[2] ?? "") : p.body;
}

function collapse(s: string): string {
	return s.replace(/[ \t]{2,}/g, " ").trim();
}

/** Remove `→ W..` and `→ MM/DD, …` assignments from a body. */
export function stripAssign(body: string): string {
	return collapse(body.replace(WEEK_LIST_RE, " ").replace(DATE_LIST_RE, " "));
}

/** Add a week to `→ W..` (or append ` → Wnn`). Week numbers are written zero-padded. */
export function addWeekAssign(line: string, weekNo: number): string {
	const w = `W${String(weekNo).padStart(2, "0")}`;
	return mapBody(line, (body) => {
		const m = WEEK_LIST_RE.exec(body);
		if (m) {
			const list = m[4].split(",").map((x) => x.trim());
			if (list.some((x) => +x.slice(1) === weekNo)) return body;
			const next = [...list, w].join(", ");
			return body.slice(0, m.index) + m[1] + m[2] + m[3] + next + body.slice(m.index + m[0].length);
		}
		return insertBeforeDecor(body, ` → ${w}`);
	});
}

function sortDates(list: string[]): string[] {
	const months = new Set(list.map((x) => +x.split("/")[0]));
	const wrap = months.has(12) && months.has(1);
	const key = (x: string) => {
		const [m, d] = x.split("/").map((n) => +n);
		return (wrap && m === 1 ? 13 : m) * 100 + d;
	};
	return [...list].sort((a, b) => key(a) - key(b));
}

function sameMd(a: string, b: string): boolean {
	const [am, ad] = a.split("/").map((n) => +n);
	const [bm, bd] = b.split("/").map((n) => +n);
	return am === bm && ad === bd;
}

/** Rewrite the `→ MM/DD, …` list of a line. `fn` gets and returns the list (MM/DD strings). */
function editDateList(line: string, fn: (list: string[]) => string[]): string {
	return mapBody(line, (body) => {
		const m = DATE_LIST_RE.exec(body);
		const list = m ? m[4].split(",").map((x) => x.trim()) : [];
		const next = fn(list);
		if (m) {
			if (!next.length) return collapseEnds(body.slice(0, m.index) + body.slice(m.index + m[0].length));
			return body.slice(0, m.index) + m[1] + m[2] + m[3] + next.join(", ") + body.slice(m.index + m[0].length);
		}
		if (!next.length) return body;
		return insertBeforeDecor(body, ` → ${next.join(", ")}`);
	});
}

function collapseEnds(s: string): string {
	return s.replace(/[ \t]{2,}/g, " ").replace(/\s+$/, "");
}

/** Remove a week from `→ W..`; the arrow goes too when the list becomes empty. */
export function removeWeekAssign(line: string, weekNo: number): string {
	return mapBody(line, (body) => {
		const m = WEEK_LIST_RE.exec(body);
		if (!m) return body;
		const list = m[4].split(",").map((x) => x.trim()).filter((x) => +x.slice(1) !== weekNo);
		if (!list.length) return collapseEnds(body.slice(0, m.index) + body.slice(m.index + m[0].length));
		return body.slice(0, m.index) + m[1] + m[2] + m[3] + list.join(", ") + body.slice(m.index + m[0].length);
	});
}

/** Add a date (ISO) to an allocation line's `→ MM/DD` list, keeping it in date order. */
export function addDateAssign(line: string, iso: string): string {
	const md = mmdd(iso);
	return editDateList(line, (list) => (list.some((x) => sameMd(x, md)) ? list : sortDates([...list, md])));
}

/** Remove a date from the `→` list; the arrow goes too when the list becomes empty. */
export function removeDateAssign(line: string, iso: string): string {
	const md = mmdd(iso);
	return editDateList(line, (list) => list.filter((x) => !sameMd(x, md)));
}

/** Replace one date with another in the `→` list. */
export function replaceDateAssign(line: string, oldIso: string, newIso: string): string {
	const o = mmdd(oldIso);
	const n = mmdd(newIso);
	return editDateList(line, (list) => {
		const out = list.filter((x) => !sameMd(x, o));
		return out.some((x) => sameMd(x, n)) ? sortDates(out) : sortDates([...out, n]);
	});
}

/** The current `(moved:: n)` count of a line (0 if none). */
export function movedCount(line: string): number {
	const m = MOVED_FIELD_RE.exec(line);
	return m && m[1] ? parseInt(m[1], 10) : 0;
}

/** Set `(moved:: n)` in place, or add it at the end of the content. */
export function setMoved(line: string, n: number): string {
	return mapBody(line, (body) => {
		if (MOVED_FIELD_RE.test(body)) return body.replace(MOVED_FIELD_RE, `(moved:: ${n})`);
		return insertBeforeDecor(body, ` (moved:: ${n})`);
	});
}

/** `- [ ] X #t` → `- [>] X → target #t`, optionally with `(moved:: n)`. */
export function markMoved(line: string, target: string, moved?: number): string {
	let out = setCheckbox(line, ">");
	out = mapBody(out, (body) => insertBeforeDecor(stripAssignKeepCheckbox(body), ` → ${target}`));
	if (moved !== undefined) out = setMoved(out, moved);
	return out;
}

function stripAssignKeepCheckbox(body: string): string {
	const cm = CHECKBOX_BODY_RE.exec(body);
	if (!cm) return stripAssign(body);
	return `[${cm[1]}] ${stripAssign(cm[2] ?? "")}`;
}

/** Clean a free-text field value so it can't break the `(key:: value)` syntax. */
export function cleanFieldValue(s: string): string {
	return s.replace(/[\r\n]+/g, " ").replace(/[()]/g, "").replace(/\s{2,}/g, " ").trim();
}

/** `- [ ] X #t` → `- [-] X (why:: reason) #t`. */
export function markCancelled(line: string, why: string): string {
	const out = setCheckbox(line, "-");
	const w = cleanFieldValue(why);
	return w ? mapBody(out, (body) => insertBeforeDecor(body, ` (why:: ${w})`)) : out;
}

/** A fresh copy `- [ ] text #tags (fields)` of a task line, without any `→` assignment. */
export function copyTask(line: string, moved?: number): string {
	let out = `- [ ] ${stripAssign(taskRest(line))}`;
	if (moved !== undefined) out = setMoved(out, moved);
	return out;
}

// ───────────────────────── file structure ─────────────────────────

export type Where = { kind: "during" } | { kind: "alloc"; monday: string } | { kind: "day"; date: string };

export interface LineRef {
	/** 0-based index when rendered. */
	index: number;
	/** The line (no terminator) when rendered. */
	line: string;
	where: Where;
}

export function refOf(it: DeskItem): LineRef {
	const where: Where =
		it.section === "during" ? { kind: "during" } : it.section === "alloc" ? { kind: "alloc", monday: it.monday! } : { kind: "day", date: it.date! };
	return { index: it.index, line: it.line, where };
}

function isHeadingLine(s: string): boolean {
	return /^#{1,6}\s/.test(s.trim());
}

interface Range {
	heading: number;
	start: number;
	end: number;
}

/** The [start, end) body range under a section heading (until the next heading). */
function bodyRange(lines: string[], heading: number): Range {
	let end = lines.length;
	for (let j = heading + 1; j < lines.length; j++) {
		if (isHeadingLine(stripEol(lines[j]))) {
			end = j;
			break;
		}
	}
	return { heading, start: heading + 1, end };
}

function monthOfText(year: number, month: number) {
	return { year, month };
}

function findRange(text: string, lines: string[], ym: { year: number; month: number }, where: Where): Range | null {
	const data = parseMonthFile(text, ym.year, ym.month);
	let heading = -1;
	if (where.kind === "during") heading = data.duringHeadingIndex;
	else if (where.kind === "alloc") heading = data.weeks.get(where.monday)?.allocHeadingIndex ?? -1;
	else heading = data.dayHeadingIndex.get(where.date) ?? -1;
	return heading < 0 ? null : bodyRange(lines, heading);
}

/** Replace one rendered line, verifying it is still there (inside its section). */
export function editLine(text: string, year: number, month: number, ref: LineRef, fn: (line: string) => string): EditResult {
	const lines = splitLinesKeepEol(text);
	const r = findRange(text, lines, monthOfText(year, month), ref.where);
	if (!r) return fail("section-missing");
	const idx = locateLine(lines, { index: ref.index, line: ref.line, scope: { start: r.start, end: r.end } });
	if (idx === -1) return fail("line-changed");
	const cur = stripEol(lines[idx]);
	const next = fn(cur);
	lines[idx] = next + lines[idx].slice(cur.length);
	return { ok: true, text: lines.join("") };
}

/** Delete one rendered line (verified like `editLine`). */
export function removeLine(text: string, year: number, month: number, ref: LineRef): EditResult {
	const lines = splitLinesKeepEol(text);
	const r = findRange(text, lines, monthOfText(year, month), ref.where);
	if (!r) return fail("section-missing");
	const idx = locateLine(lines, { index: ref.index, line: ref.line, scope: { start: r.start, end: r.end } });
	if (idx === -1) return fail("line-changed");
	const hadEol = /\n$/.test(lines[idx]);
	lines.splice(idx, 1);
	// Removing the last line of a file without a final newline: drop the newline before it.
	if (!hadEol && idx > 0 && idx === lines.length) lines[idx - 1] = stripEol(lines[idx - 1]);
	return { ok: true, text: lines.join("") };
}

/** Insert `newLines` after the last non-blank line of a body range (or right after its heading). */
function insertInRange(text: string, lines: string[], r: Range, newLines: string[]): string {
	const eol = detectEol(text);
	let at = r.heading;
	for (let i = r.end - 1; i >= r.start; i--) {
		if (stripEol(lines[i]).trim()) {
			at = i;
			break;
		}
	}
	const prevHasEol = /\n$/.test(lines[at]);
	if (!prevHasEol) lines[at] = lines[at] + eol;
	const block = newLines.map((l, k) => (k === newLines.length - 1 && !prevHasEol ? l : l + eol));
	lines.splice(at + 1, 0, ...block);
	return lines.join("");
}

/** Append lines at the end of the 이달 중 (인박스), the 이번 주 box or a day section. */
export function appendLines(text: string, year: number, month: number, where: Where, newLines: string[]): EditResult {
	const lines = splitLinesKeepEol(text);
	const r = findRange(text, lines, monthOfText(year, month), where);
	if (!r) return fail("section-missing");
	return { ok: true, text: insertInRange(text, lines, r, newLines) };
}

/** Items (with current indices) of a section, for duplicate/pair checks inside a transform. */
export function sectionItems(text: string, year: number, month: number, where: Where): DeskItem[] {
	const data = parseMonthFile(text, year, month);
	if (where.kind === "during") return data.during;
	if (where.kind === "alloc") return data.weeks.get(where.monday)?.alloc ?? [];
	return data.days.get(where.date) ?? [];
}

/** Chain transforms; stops at the first failure. */
export function chain(text: string, ...steps: ((t: string) => EditResult)[]): EditResult {
	let cur = text;
	for (const s of steps) {
		const r = s(cur);
		if (!r.ok) return r;
		cur = r.text;
	}
	return { ok: true, text: cur };
}

export function touchUpdated(text: string, today: string): EditResult {
	return { ok: true, text: setFrontmatterScalar(text, "updated", today) };
}

// ───────────────────────── plans (one edit per file) ─────────────────────────

/** One file's part of an operation. `file` is a month key (`2026-10`) or a vault path for other files. */
export interface FileEdit {
	file: string;
	/** True when `file` is a month key of a Desk Calendar month file. */
	month: boolean;
	/** Create the file with this content when it doesn't exist (non-month files only). */
	create?: () => string;
	apply: (text: string) => EditResult;
}

export interface Plan {
	/** Human-readable summary for the index change log. */
	what: string;
	edits: FileEdit[];
}

function ymOf(key: string): { year: number; month: number } {
	return { year: +key.slice(0, 4), month: +key.slice(5, 7) };
}

/** Merge edits for the same file into one sequential edit (one atomic write per file). */
export function mergeEdits(edits: FileEdit[]): FileEdit[] {
	const out: FileEdit[] = [];
	for (const e of edits) {
		const prev = out.find((x) => x.file === e.file && x.month === e.month);
		if (!prev) {
			out.push({ ...e });
			continue;
		}
		const a = prev.apply;
		const b = e.apply;
		prev.apply = (t) => chain(t, a, b);
		prev.create = prev.create ?? e.create;
	}
	return out;
}

function monthEdit(key: string, today: string, ...steps: ((t: string, y: number, m: number) => EditResult)[]): FileEdit {
	const { year, month } = ymOf(key);
	return {
		file: key,
		month: true,
		apply: (t) => chain(t, ...steps.map((s) => (x: string) => s(x, year, month)), (x) => touchUpdated(x, today)),
	};
}

function finish(what: string, edits: FileEdit[]): Plan {
	return { what, edits: mergeEdits(edits) };
}

/**
 * DnD 1: 이달 중 item → a week's 이번 주 할 일. Adds `→ Wnn` to the original and appends a copy
 * (without the arrow) to the week's `### 이번 주` in `allocFile` (the file of the week's Monday).
 */
export function planAssignWeek(src: DeskItem, monday: string, weekNo: number, allocFile: string, today: string): Plan {
	const ref = refOf(src);
	const copy = copyTask(src.line);
	return finish(`이달 중 「${src.item.text}」 → W${String(weekNo).padStart(2, "0")} 배정`, [
		monthEdit(src.file, today, (t, y, m) => editLine(t, y, m, ref, (l) => addWeekAssign(l, weekNo))),
		monthEdit(allocFile, today, (t, y, m) => {
			// Already in the box (same text): only the arrow is needed.
			if (sectionItems(t, y, m, { kind: "alloc", monday }).some((x) => x.key === src.key)) return { ok: true, text: t };
			return appendLines(t, y, m, { kind: "alloc", monday }, [copy]);
		}),
	]);
}

/**
 * 이번 주 할 일 → another week (a wrong week fixed). One week per task: the line leaves its old box,
 * a copy goes to the new one, and the 이달 중 (인박스) parent's `→ W…` changes week. A line already
 * put on dates is unassigned from them first.
 */
export function planMoveWeek(alloc: DeskItem, during: DeskItem | null, monday: string, weekNo: number, allocFile: string, today: string): Plan {
	if (alloc.assign.length) return finish("", [{ file: alloc.file, month: true, apply: () => fail("assigned-days") }]);
	const ref = refOf(alloc);
	const oldNo = alloc.monday ? isoWeekNo(alloc.monday) : 0;
	const copy = copyTask(alloc.line);
	const edits: FileEdit[] = [
		monthEdit(alloc.file, today, (t, y, m) => removeLine(t, y, m, ref)),
		monthEdit(allocFile, today, (t, y, m) => {
			if (sectionItems(t, y, m, { kind: "alloc", monday }).some((x) => x.key === alloc.key)) return { ok: true, text: t };
			return appendLines(t, y, m, { kind: "alloc", monday }, [copy]);
		}),
	];
	if (during) {
		const dref = refOf(during);
		edits.push(monthEdit(during.file, today, (t, y, m) => editLine(t, y, m, dref, (l) => addWeekAssign(removeWeekAssign(l, oldNo), weekNo))));
	}
	return finish(`「${alloc.item.text}」 W${String(oldNo).padStart(2, "0")} → W${String(weekNo).padStart(2, "0")} 옮김`, edits);
}

/** An open (scheduled) task line. */
function isOpenTaskItem(x: DeskItem): boolean {
	return x.item.kind === "task" && x.item.status === "scheduled";
}

/**
 * DnD 2: 이번 주 할 일 item → a day of the same week. Adds the date and appends a copy to the day.
 *
 * `moveFrom` (the item's paired copies, `pairedCopies`) makes it a move: the open day copies on
 * other dates go away with their dates, so a task already on 11/25 dropped on 11/28 ends up only on
 * 11/28 (2026-11-30, 기본은 옮기기). Done / moved copies stay as the record. Without `moveFrom` the
 * date is added to the others (⌥ drag: 여러 날 배정).
 */
export function planAssignDay(src: DeskItem, date: string, today: string, moveFrom?: DeskItem[]): Plan {
	const ref = refOf(src);
	const copy = copyTask(src.line);
	const dayFile = date.slice(0, 7);
	const leaving = (moveFrom ?? []).filter((x) => x.section === "day" && !!x.date && x.date !== date && isOpenTaskItem(x) && src.assign.includes(x.date));
	const gone = leaving.map((x) => x.date!);
	const edits: FileEdit[] = [
		monthEdit(src.file, today, (t, y, m) => editLine(t, y, m, ref, (l) => addDateAssign(gone.reduce((acc, d) => removeDateAssign(acc, d), l), date))),
		...leaving.map((x) => {
			const xref = refOf(x);
			return monthEdit(x.file, today, (t, y, m) => removeLine(t, y, m, xref));
		}),
		monthEdit(dayFile, today, (t, y, m) => {
			const items = sectionItems(t, y, m, { kind: "day", date });
			if (items.some((x) => x.key === src.key && x.item.kind === "task" && x.item.status === "scheduled")) return { ok: true, text: t };
			return appendLines(t, y, m, { kind: "day", date }, [copy]);
		}),
	];
	const what = gone.length
		? `이번 주 할 일 「${src.item.text}」 ${gone.map(mmdd).join(", ")} → ${mmdd(date)} 옮김`
		: `이번 주 할 일 「${src.item.text}」 → ${mmdd(date)} 배정`;
	return finish(what, edits);
}

/**
 * 이번 주 할 일의 날짜 칩 「×」: take one date off the line. The open copy on that day goes too; a
 * done / moved copy stays as the record (and keeps the date, so the chip is not offered for it).
 */
export function planRemoveDate(src: DeskItem, date: string, copies: DeskItem[], today: string): Plan {
	const ref = refOf(src);
	const onDay = copies.filter((x) => x.section === "day" && x.date === date);
	if (onDay.some((x) => !isOpenTaskItem(x))) return finish("", [{ file: src.file, month: true, apply: () => fail("day-closed") }]);
	const edits: FileEdit[] = [monthEdit(src.file, today, (t, y, m) => editLine(t, y, m, ref, (l) => removeDateAssign(l, date)))];
	for (const x of onDay) {
		const xref = refOf(x);
		edits.push(monthEdit(x.file, today, (t, y, m) => removeLine(t, y, m, xref)));
	}
	return finish(`이번 주 할 일 「${src.item.text}」 ${mmdd(date)} 배정 취소`, edits);
}

/**
 * DnD 3 and 「다른 날」: the original becomes `[>] … → MM/DD (moved:: n+1)`, a copy with the same
 * count goes to the new day, and the paired allocation (if any, same week) swaps the old date for
 * the new one.
 */
export function planMoveDay(src: DeskItem, newDate: string, alloc: DeskItem | null, today: string): Plan {
	const ref = refOf(src);
	const n = movedCount(src.line) + 1;
	const copy = copyTask(src.line, n);
	const oldDate = src.date!;
	const edits: FileEdit[] = [
		monthEdit(src.file, today, (t, y, m) => editLine(t, y, m, ref, (l) => markMoved(l, mmdd(newDate), n))),
		monthEdit(newDate.slice(0, 7), today, (t, y, m) => appendLines(t, y, m, { kind: "day", date: newDate }, [copy])),
	];
	if (alloc) {
		const aref = refOf(alloc);
		edits.push(monthEdit(alloc.file, today, (t, y, m) => editLine(t, y, m, aref, (l) => replaceDateAssign(l, oldDate, newDate))));
	}
	return finish(`「${src.item.text}」 ${mmdd(oldDate)} → ${mmdd(newDate)} 옮김 (moved:: ${n})`, edits);
}

/**
 * DnD 4: a day item back onto its week's 이번 주 할 일. Removes the day line and that date from the
 * paired allocation. A day-only item (no pair) is moved into the box as an unassigned item.
 */
export function planUnassign(src: DeskItem, alloc: DeskItem | null, monday: string, allocFile: string, today: string): Plan {
	const ref = refOf(src);
	const date = src.date!;
	const edits: FileEdit[] = [monthEdit(src.file, today, (t, y, m) => removeLine(t, y, m, ref))];
	if (alloc) {
		const aref = refOf(alloc);
		edits.push(monthEdit(alloc.file, today, (t, y, m) => editLine(t, y, m, aref, (l) => removeDateAssign(l, date))));
	} else {
		const copy = copyTask(src.line);
		edits.push(monthEdit(allocFile, today, (t, y, m) => appendLines(t, y, m, { kind: "alloc", monday }, [copy])));
	}
	return finish(`「${src.item.text}」 ${mmdd(date)} 배정 취소`, edits);
}

/** An 인박스 (이달 중) 일정 that can still be put on a day: a scheduled plain event line. */
export function isOpenInboxEvent(it: DeskItem): boolean {
	return it.section === "during" && it.item.kind === "event" && it.item.status === "scheduled" && it.item.checkbox === null;
}

/**
 * The day-cell copy of an open event line: the same plain line (time lead, `#행사`, tags and
 * fields kept, no checkbox), top level. `  - 동창회 #행사 #회사` → `- 동창회 #행사 #회사`. (An open
 * event has no `→`: a plain line with one is a moved event.)
 */
export function copyEvent(line: string): string {
	const p = splitLine(line);
	return `- ${collapse(p ? p.body : line)}`;
}

/**
 * `- 동창회 #행사` → `- 동창회 → 11/12 #행사`: the 인박스 line keeps its form and gets the day it
 * went to (the parser reads a plain line with `→` as a moved event, like 「다른 날」's `[>] … → MM/DD`).
 */
export function markEventSent(line: string, target: string): string {
	return mapBody(line, (body) => insertBeforeDecor(body, ` → ${target}`));
}

/**
 * DnD: an 인박스 일정 → a day. Events have no 이번 주 할 일 step: the copy goes straight to
 * `### YYYY-MM-DD` (same line, no checkbox) and the 인박스 line is marked `→ MM/DD` (moved event).
 * A same-text open event already on that day is not copied twice.
 */
export function planAssignEventDay(src: DeskItem, date: string, today: string): Plan {
	if (!isOpenInboxEvent(src)) return finish("", [{ file: src.file, month: true, apply: () => fail("not-open-event") }]);
	const ref = refOf(src);
	const copy = copyEvent(src.line);
	const dayFile = date.slice(0, 7);
	return finish(`인박스 일정 「${src.item.text}」 → ${mmdd(date)} 배정`, [
		monthEdit(src.file, today, (t, y, m) => editLine(t, y, m, ref, (l) => markEventSent(l, mmdd(date)))),
		monthEdit(dayFile, today, (t, y, m) => {
			const items = sectionItems(t, y, m, { kind: "day", date });
			if (items.some((x) => x.key === src.key && x.item.kind === "event" && x.item.status === "scheduled")) return { ok: true, text: t };
			return appendLines(t, y, m, { kind: "day", date }, [copy]);
		}),
	]);
}

/** What the 인박스 input adds: 할 일 or 일정 (행사·약속). 메모 is not offered. */
export type InboxKind = "task" | "event";

/**
 * The `## 이달 중` line for typed text, in the same format as the other undated entries
 * (`formatNewLine` without a date, as the Wall Calendar and 루미 `schedule_add` write it):
 * `- [ ] 내용 [#회사]` for a 할 일, `- 내용 [#회사] #행사` for an 일정 (`#행사` keeps an undated
 * event an event). One line; a pasted list marker / checkbox is dropped. "" when empty.
 */
export function inboxLine(text: string, kind: InboxKind, side: Side): string {
	const body = text
		.replace(/[\r\n]+/g, " ")
		.trim()
		.replace(/^[-*+]\s+(\[.\]\s+)?/, "")
		.replace(/\s+/g, " ")
		.trim();
	if (!body) return "";
	return formatNewLine({ kind, text: setSide(body, side) });
}

/**
 * 인박스에 직접 추가: one line at the end of `## 이달 중` of `monthKey` (+ `updated`). Fails with
 * `empty-text`, `section-missing`, or `duplicate` (an open item of the same kind and text is
 * already in the 인박스).
 */
export function planAddDuring(monthKeyStr: string, text: string, kind: InboxKind, side: Side, today: string): Plan {
	const line = inboxLine(text, kind, side);
	const label = kind === "task" ? "할 일" : "일정";
	if (!line) return finish("", [{ file: monthKeyStr, month: true, apply: () => fail("empty-text") }]);
	const parsed = parseItem(line.replace(/^\s*[-*+]\s+/, ""));
	return finish(`인박스에 ${label} 추가: 「${parsed.text}」`, [monthEdit(monthKeyStr, today, duringAddStep(line, line))]);
}

/**
 * The 인박스 append step shared by `planAddDuring` and `planAddWeekTask`: refuses `section-missing`
 * and `duplicate` (an open item of the same kind and text as `line` is already in `## 이달 중`),
 * then appends `written` (`line` itself, or `line` with its `→ Wnn`).
 */
function duringAddStep(line: string, written: string): (t: string, y: number, m: number) => EditResult {
	const parsed = parseItem(line.replace(/^\s*[-*+]\s+/, ""));
	const key = normKey(parsed.text);
	return (t, y, m) => {
		const data = parseMonthFile(t, y, m);
		if (data.duringHeadingIndex < 0) return fail("section-missing");
		if (data.during.some((x) => x.key === key && x.item.kind === parsed.kind && x.item.status === "scheduled")) return fail("duplicate");
		return appendLines(t, y, m, { kind: "during" }, [written]);
	};
}

/**
 * 주 칸 「+ 추가」: a new 할 일 written exactly as if it had been typed into the 인박스 and then
 * dragged onto that week (`planAddDuring` + `planAssignWeek`):
 *   - `## 이달 중` of `inboxMonth` (the month on screen) gets `- [ ] 내용 → Wnn [#회사]`;
 *   - the week's `### 이번 주` in `allocFile` (`allocFileOf(monday)`, maybe the month before) gets
 *     the copy `- [ ] 내용 [#회사]` (`copyTask`, no arrow) — not twice when the same text is there.
 * Fails `empty-text`, `duplicate`, or `section-missing` (no 인박스, or no 이번 주 for that week).
 * Same file: one merged write (`mergeEdits`).
 */
export function planAddWeekTask(inboxMonth: string, monday: string, allocFile: string, text: string, side: Side, today: string): Plan {
	const line = inboxLine(text, "task", side);
	if (!line) return finish("", [{ file: inboxMonth, month: true, apply: () => fail("empty-text") }]);
	const weekNo = isoWeekNo(monday);
	const parsed = parseItem(line.replace(/^\s*[-*+]\s+/, ""));
	const key = normKey(parsed.text);
	const copy = copyTask(line);
	return finish(`이번 주 할 일에 추가: 「${parsed.text}」 → W${String(weekNo).padStart(2, "0")}`, [
		monthEdit(inboxMonth, today, duringAddStep(line, addWeekAssign(line, weekNo))),
		monthEdit(allocFile, today, (t, y, m) => {
			const data = parseMonthFile(t, y, m);
			const week = data.weeks.get(monday);
			if (!week || week.allocHeadingIndex < 0) return fail("section-missing");
			if ((week.alloc ?? []).some((x) => x.key === key)) return { ok: true, text: t };
			return appendLines(t, y, m, { kind: "alloc", monday }, [copy]);
		}),
	]);
}

/**
 * The 인박스 lines that still wait for a place: an open 할 일 not put in any week, or an open
 * 인박스 일정 (주 보기's 「인박스」 list).
 */
export function isUnassignedInbox(it: DeskItem): boolean {
	return (it.item.kind === "task" && it.item.status === "scheduled" && !it.item.assignWeek.length) || isOpenInboxEvent(it);
}

/**
 * An 인박스 line already handed on: a 할 일 with `→ Wnn` (any state), or an 일정 sent to a day
 * (`- 동창회 → 11/12 #행사`). Its copy lives in the week / on the day, so the month 인박스 hides it
 * unless 「배정된 일도 보기」 is on. The line stays in the file.
 */
export function isAssignedInbox(it: DeskItem): boolean {
	if (it.section !== "during" || it.item.kind === null) return false;
	if (it.item.kind === "task") return it.item.assignWeek.length > 0;
	return it.item.kind === "event" && it.item.checkbox === null && it.item.status === "moved" && /^\d{1,2}\/\d{1,2}/.test(it.item.movedTo.trim());
}

/** The 인박스 as the month view lists it: everything, or all but the assigned lines (and how many were left out). */
export function inboxShown(during: DeskItem[], showAssigned: boolean): { shown: DeskItem[]; hidden: number } {
	if (showAssigned) return { shown: during, hidden: 0 };
	const shown = during.filter((it) => !isAssignedInbox(it));
	return { shown, hidden: during.length - shown.length };
}

/** 「놓아주기」: `[-]` + `(why:: …)`. */
export function planLetGo(src: DeskItem, why: string, today: string): Plan {
	const ref = refOf(src);
	return finish(`「${src.item.text}」 놓아줌 (why:: ${cleanFieldValue(why)})`, [
		monthEdit(src.file, today, (t, y, m) => editLine(t, y, m, ref, (l) => markCancelled(l, why))),
	]);
}

/** 「쪼개기」: `[>] … → 쪼갬` and the smaller tasks appended to the same day. */
export function planSplit(src: DeskItem, parts: string[], today: string): Plan {
	const ref = refOf(src);
	const date = src.date!;
	const work = hasWorkTag(src.item.raw);
	const lines = parts.map((p) => p.trim().replace(/^[-*+]\s+(\[.\]\s+)?/, "")).filter(Boolean).map((p) => `- [ ] ${work ? withWorkTag(p) : p}`);
	return finish(`「${src.item.text}」 쪼갬 → ${lines.length}개`, [
		monthEdit(src.file, today, (t, y, m) => editLine(t, y, m, ref, (l) => markMoved(l, "쪼갬")), (t, y, m) => appendLines(t, y, m, { kind: "day", date }, lines)),
	]);
}

/**
 * 「서랍에」 (Drawer AGENTS 「4-1」 second entrance): `[>] … → Drawer` here, and a full Drawer line in
 * `## 보류` — `(when:: 조건) (from:: Desk Calendar YYYY-MM-DD) (added::) (reviewed::)` — plus the
 * 「변경 기록」 line. `when` is the condition the user gave ("" → `미정`, the user insisted).
 * A line with the same text already in the Drawer only gains the source (「4-1」 2).
 */
export function planDrawer(src: DeskItem, drawerPath: string, today: string, when = ""): Plan {
	const ref = refOf(src);
	return finish(`「${src.item.text}」 서랍으로 (→ Drawer)`, [
		monthEdit(src.file, today, (t, y, m) => editLine(t, y, m, ref, (l) => markMoved(l, "Drawer"))),
		{
			file: drawerPath,
			month: false,
			create: () => drawerTemplate(today),
			apply: (t) => {
				const r = putItem(t, { text: src.item.text, when, from: [`Desk Calendar ${src.date}`], section: "보류", tags: src.item.tags, test: src.item.test }, today);
				return r.ok ? { ok: true, text: r.text } : r;
			},
		},
	]);
}

/** 「미래로」: `[>] … → Wall Calendar (moved:: n+1)` and the line under `## YYYY-MM` in the Wall Calendar. */
export function planFuture(src: DeskItem, targetMonth: string, wallPath: string, today: string): Plan {
	const ref = refOf(src);
	const n = movedCount(src.line) + 1;
	const copy = copyTask(src.line, n);
	const year = +targetMonth.slice(0, 4);
	return finish(`「${src.item.text}」 미래로 → Wall Calendar ${targetMonth} (moved:: ${n})`, [
		monthEdit(src.file, today, (t, y, m) => editLine(t, y, m, ref, (l) => markMoved(l, "Wall Calendar", n))),
		{
			file: wallPath,
			month: false,
			create: () => wallYearSkeleton(year, today),
			apply: (t) => ({ ok: true, text: setFrontmatterScalar(appendUnderWallMonth(t, targetMonth, copy), "updated", today) }),
		},
	]);
}

/**
 * 「다른 달로」 (2026-11-30): an 인박스 (`## 이달 중`) line to another month that has a Desk file —
 * `[>] … → [[{targetLink}#이달 중]] (moved:: n+1)` here, the copy at the end of that month's 이달 중.
 * Only unassigned 인박스 lines: one with `→ Wnn` must leave its week first.
 */
export function planToDeskMonth(src: DeskItem, targetMonth: string, targetLink: string, today: string): Plan {
	const ref = refOf(src);
	const n = movedCount(src.line) + 1;
	const copy = copyTask(src.line, n);
	const { year, month } = ymOf(targetMonth);
	return finish(`「${src.item.text}」 다른 달로 → ${targetMonth} 이달 중 (moved:: ${n})`, [
		monthEdit(src.file, today, (t, y, m) => editLine(t, y, m, ref, (l) => markMoved(l, `[[${targetLink}#이달 중]]`, n))),
		monthEdit(targetMonth, today, (t) => appendLines(t, year, month, { kind: "during" }, [copy])),
	]);
}

/** Toggle `[ ]` ↔ `[x]` of a day item (verified like the other edits). */
export function planToggle(src: DeskItem, today: string): Plan {
	const ref = refOf(src);
	const to = src.item.status === "done" ? " " : "x";
	return finish(`「${src.item.text}」 ${to === "x" ? "완료" : "완료 취소"}`, [
		monthEdit(src.file, today, (t, y, m) =>
			editLine(t, y, m, ref, (l) => {
				const mm = TASK_LINE_RE.exec(l);
				return mm && (mm[2] === " " || mm[2] === "x" || mm[2] === "X") ? setCheckbox(l, to) : l;
			}),
		),
	]);
}

// ───────────────────────── 수정 / 삭제 ─────────────────────────

/**
 * The copies paired with an item by the 3-step allocation (「3-3」: 짝은 내용 글자가 같은지로 맞춘다):
 * 이달 중 `→ Wnn` ↔ that week's 이번 주 line ↔ its `→ MM/DD` day lines. Excludes `src`.
 */
export function pairedCopies(src: DeskItem, months: Iterable<MonthData>): DeskItem[] {
	const all: DeskItem[] = [];
	for (const m of months) {
		all.push(...m.during);
		for (const w of m.weeks.values()) all.push(...(w.alloc ?? []));
		for (const d of m.days.values()) all.push(...d);
	}
	const same = (a: DeskItem, b: DeskItem) => a.file === b.file && a.index === b.index;
	const linked = (a: DeskItem, b: DeskItem): boolean => {
		if (a.key !== b.key) return false;
		const pair = (x: DeskItem, y: DeskItem) =>
			(x.section === "during" && y.section === "alloc" && !!y.monday && x.item.assignWeek.includes(isoWeekNo(y.monday))) ||
			(x.section === "alloc" && y.section === "day" && !!y.date && x.monday === y.monday && x.assign.includes(y.date));
		return pair(a, b) || pair(b, a);
	};
	const seen: DeskItem[] = [src];
	const queue = [src];
	while (queue.length) {
		const cur = queue.shift()!;
		for (const x of all) {
			if (seen.some((s) => same(s, x)) || !linked(cur, x)) continue;
			seen.push(x);
			queue.push(x);
		}
	}
	return seen.slice(1);
}

export interface DeskChange {
	/** New content text (copies follow: 한쪽 내용을 고치면 다른 쪽도 똑같이 고친다). */
	text?: string;
	/** New time (`HH:MM`, "" removes). This line only. */
	time?: string;
	/** goal / project follow to the copies; other fields (why, from, moved) stay on this line. */
	fields?: Record<string, string | undefined>;
	/** Day items only: move the line to another day (ISO). A correction, not a postponement: no `[>]`, no `moved`. */
	date?: string;
}

const SHARED_FIELDS = ["goal", "project"];

/** 수정: one line (and its paired copies' text / goal / project), every other part kept as written. */
export function planEdit(src: DeskItem, c: DeskChange, copies: DeskItem[], alloc: DeskItem | null, today: string): Plan {
	const ref = refOf(src);
	const shared: Record<string, string | undefined> = {};
	for (const k of SHARED_FIELDS) if (c.fields?.[k] !== undefined) shared[k] = c.fields[k];
	const own = (l: string) =>
		mapBody(l, (body) => {
			let b = body;
			if (c.text !== undefined) b = replaceContent(b, c.text, TIME_LEAD_RE);
			if (c.time !== undefined) b = setLead(b, c.time, TIME_LEAD_RE);
			if (c.fields) b = setFields(b, c.fields);
			return b;
		});
	const copy = (l: string) =>
		mapBody(l, (body) => {
			let b = body;
			if (c.text !== undefined) b = replaceContent(b, c.text, TIME_LEAD_RE);
			return setFields(b, shared);
		});
	const label = c.text !== undefined && c.text.trim() !== src.item.text ? `「${src.item.text}」 → 「${c.text.trim()}」` : `「${src.item.text}」`;
	const edits: FileEdit[] = [];
	const moving = c.date !== undefined && src.section === "day" && c.date !== src.date;
	if (c.text !== undefined && !c.text.trim()) edits.push({ file: src.file, month: true, apply: () => fail("empty-text") });
	if (moving) {
		const newLine = own(src.line);
		edits.push(monthEdit(src.file, today, (t, y, m) => removeLine(t, y, m, ref)));
		edits.push(monthEdit(c.date!.slice(0, 7), today, (t, y, m) => appendLines(t, y, m, { kind: "day", date: c.date! }, [newLine.replace(/^\s+/, "")])));
		if (alloc) {
			const aref = refOf(alloc);
			const sameWeek = alloc.monday === mondayOf(c.date!);
			edits.push(
				monthEdit(alloc.file, today, (t, y, m) => editLine(t, y, m, aref, (l) => (sameWeek ? replaceDateAssign(l, src.date!, c.date!) : removeDateAssign(l, src.date!)))),
			);
		}
	} else {
		edits.push(monthEdit(src.file, today, (t, y, m) => editLine(t, y, m, ref, own)));
	}
	if (c.text !== undefined || Object.keys(shared).length) {
		for (const x of copies) {
			if (moving && alloc && x.file === alloc.file && x.index === alloc.index) {
				// The allocation's date list is rewritten above; chain its text edit after that.
				const xref = refOf(x);
				edits.push(monthEdit(x.file, today, (t, y, m) => editLine(t, y, m, { ...xref, line: allocAfterMove(x.line, src.date!, c.date!, alloc) }, copy)));
				continue;
			}
			const xref = refOf(x);
			edits.push(monthEdit(x.file, today, (t, y, m) => editLine(t, y, m, xref, copy)));
		}
	}
	const more = copies.length && c.text !== undefined ? ` (짝 ${copies.length}줄도)` : "";
	const moved = moving ? `, ${mmdd(src.date!)} → ${mmdd(c.date!)}` : "";
	return finish(`${label} 수정${moved}${more}`, edits);
}

/** 개인 ↔ 회사: `#회사` on this line and its paired copies (`../side.ts`). Pairs match by text, not tags. */
export function planSetSide(src: DeskItem, side: Side, copies: DeskItem[], today: string): Plan {
	const to = (l: string) => mapBody(l, (b) => setSide(b, side));
	const edits: FileEdit[] = [src, ...copies].map((x) => {
		const ref = refOf(x);
		return monthEdit(x.file, today, (t, y, m) => editLine(t, y, m, ref, to));
	});
	return finish(`「${src.item.text}」 → ${side} 일`, edits);
}

function allocAfterMove(line: string, oldIso: string, newIso: string, alloc: DeskItem): string {
	return alloc.monday === mondayOf(newIso) ? replaceDateAssign(line, oldIso, newIso) : removeDateAssign(line, oldIso);
}

/** The copies `planDelete` removes with an 이번 주 / 인박스 line: open ones, plus closed ones with `withDone`. */
export function deleteCascade(src: DeskItem, months: Iterable<MonthData>, withDone = false): DeskItem[] {
	if (src.section === "day") return [];
	const down = pairedCopies(src, months).filter((x) => (src.section === "during" ? x.section !== "during" : x.section === "day"));
	return down.filter((x) => withDone || isOpenTaskItem(x) || x.section === "alloc");
}

/**
 * 삭제: remove the line. The `→` that pointed at it goes too (a day line's date in its 이번 주 line;
 * an 이번 주 line's week in its 이달 중 line). The copies further down go with it (2026-11-30: 지운 일의
 * 날짜 칸 사본이 남지 않게): open day copies always, done / moved ones only with `withDone` (they
 * are the record). `cascade: false` keeps the old behaviour (copies left as they are).
 */
export function planDelete(src: DeskItem, months: Iterable<MonthData>, today: string, opts: { cascade?: boolean; withDone?: boolean } = {}): Plan {
	const ref = refOf(src);
	const list = [...months];
	const edits: FileEdit[] = [monthEdit(src.file, today, (t, y, m) => removeLine(t, y, m, ref))];
	if (opts.cascade !== false) {
		for (const x of deleteCascade(src, list, opts.withDone)) {
			const xref = refOf(x);
			edits.push(monthEdit(x.file, today, (t, y, m) => removeLine(t, y, m, xref)));
		}
	}
	if (src.section === "day") {
		const alloc = findPairAllocIn(src, list);
		if (alloc) {
			const aref = refOf(alloc);
			edits.push(monthEdit(alloc.file, today, (t, y, m) => editLine(t, y, m, aref, (l) => removeDateAssign(l, src.date!))));
		}
	} else if (src.section === "alloc" && src.monday) {
		const no = isoWeekNo(src.monday);
		for (const m of list) {
			for (const d of m.during) {
				if (d.key !== src.key || !d.item.assignWeek.includes(no)) continue;
				const dref = refOf(d);
				edits.push(monthEdit(d.file, today, (t, y, mm) => editLine(t, y, mm, dref, (l) => removeWeekAssign(l, no))));
			}
		}
	}
	const at = src.section === "day" ? mmdd(src.date!) : src.section === "alloc" ? "이번 주 할 일" : "이달 중";
	const n = opts.cascade !== false ? deleteCascade(src, list, opts.withDone).length : 0;
	return finish(`「${src.item.text}」 삭제 (${at}${n ? `, 사본 ${n}줄도` : ""})`, edits);
}

function findPairAllocIn(it: DeskItem, months: MonthData[]): DeskItem | null {
	if (!it.date || !it.monday) return null;
	for (const data of months) {
		const hit = data.weeks.get(it.monday)?.alloc?.find((a) => a.key === it.key && a.assign.includes(it.date!));
		if (hit) return hit;
	}
	return null;
}

/** 행사 취소 (「3-4」): `- ~~14:00 회의~~ #회사`. */
export function planCancelEvent(src: DeskItem, today: string): Plan {
	const ref = refOf(src);
	return finish(`「${src.item.text}」 행사 취소`, [
		monthEdit(src.file, today, (t, y, m) => editLine(t, y, m, ref, (l) => mapBody(l, (b) => strikeContent(b, TIME_LEAD_RE)))),
	]);
}

/** Run a plan against in-memory texts (tests, and the view's dry run before writing). */
export function runPlan(plan: Plan, files: Record<string, string | undefined>): { ok: true; files: Record<string, string> } | { ok: false; file: string; reason: string } {
	const out: Record<string, string> = {};
	for (const e of plan.edits) {
		const cur = files[e.file] ?? (e.create ? e.create() : undefined);
		if (cur === undefined) return { ok: false, file: e.file, reason: "file-missing" };
		const r = e.apply(cur);
		if (!r.ok) return { ok: false, file: e.file, reason: r.reason };
		out[e.file] = r.text;
	}
	return { ok: true, files: out };
}

// ───────────────────────── other files ─────────────────────────

export function wallYearSkeleton(year: number, today: string): string {
	const months = Array.from({ length: 12 }, (_, i) => `## ${monthKey(year, i + 1)}\n`).join("\n");
	return `---\ntype: wall-calendar\nyear: ${year}\nupdated: ${today}\n---\n\n# ${year} Wall Calendar\n\n${months}`;
}

/** Append a line at the end of `## YYYY-MM` in a Wall Calendar year file (adding the heading in order if missing). */
export function appendUnderWallMonth(text: string, ym: string, line: string): string {
	const eol = detectEol(text);
	const lines = splitLinesKeepEol(text);
	const sec = findSection(text, ym);
	if (sec) {
		return insertInRange(text, lines, bodyRange(lines, sec.headingIndex), [line]);
	}
	// Insert a new `## ym` section before the first later month heading, else at the end.
	const fm = frontmatterEnd(lines);
	for (let i = fm; i < lines.length; i++) {
		const m = /^##\s+(\d{4}-\d{2})\s*$/.exec(stripEol(lines[i]));
		if (m && m[1] > ym) {
			lines.splice(i, 0, `## ${ym}${eol}`, `${line}${eol}`, eol);
			return lines.join("");
		}
	}
	let base = text;
	if (base.length && !base.endsWith("\n")) base += eol;
	return base + eol + `## ${ym}` + eol + line + eol;
}

// ───────────────────────── Desk Calendar Index ─────────────────────────

export const CHANGELOG_HEADING = "변경 기록";

/** Prepend `- YYYY-MM-DD: what (플러그인)` to `## 변경 기록` and set `updated`. */
export function prependChangeLog(text: string, today: string, what: string): string {
	const entry = `- ${today}: ${what.replace(/[\r\n]+/g, " ")} (플러그인)`;
	const eol = detectEol(text);
	const lines = splitLinesKeepEol(text);
	const sec = findSection(text, CHANGELOG_HEADING);
	let out: string;
	if (!sec) {
		let base = text;
		if (base.length && !base.endsWith("\n")) base += eol;
		out = base + eol + `## ${CHANGELOG_HEADING}` + eol + eol + entry + eol;
	} else {
		const r = bodyRange(lines, sec.headingIndex);
		let at = -1;
		for (let i = r.start; i < r.end; i++) {
			if (/^\s*[-*+]\s/.test(stripEol(lines[i]))) {
				at = i;
				break;
			}
		}
		if (at !== -1) {
			lines.splice(at, 0, entry + eol);
			out = lines.join("");
		} else {
			out = insertInRange(text, lines, r, [entry]);
		}
	}
	return setFrontmatterScalar(out, "updated", today);
}
