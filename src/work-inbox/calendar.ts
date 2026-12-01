/**
 * 회사 업무함 ↔ 달력 줄 (`(request:: R-…)`): 할 일의 정본은 Desk · Wall · Daily Pad의 달력 줄 하나다
 * (05 AGENTS 「11-5」). 여기서는 그 줄들을 찾기만 한다 — 쓰기는 `./actions.ts`가 기존 달력 코드로.
 *
 * Pure module (no Obsidian imports).
 */

import { parseMonthFile, type DeskItem } from "../desk/model.ts";
import { type ItemStatus, LIST_LINE_RE, parseItem, splitLinesKeepEol, stripEol } from "../parser.ts";
import { parseWallYear } from "../wall/parse.ts";
import { splitTitle } from "../title.ts";
import { requestIdOf } from "./model.ts";

export type CalSource = "desk" | "wall" | "pad";

export interface CalRef {
	id: string;
	source: CalSource;
	/** Vault path of the file. */
	path: string;
	/** 0-based line index. */
	index: number;
	/** The line as written. */
	line: string;
	/** 제목 (the line's content before ` — `, fields stripped). */
	title: string;
	status: ItemStatus;
	/** The checkbox char, or null for a plain list line. */
	checkbox: string | null;
	/** The day (ISO), or "" when only the month / week is known. */
	date: string;
	/** `YYYY-MM` the line belongs to. */
	month: string;
	/** Where, for people: `Desk 12/04`, `Desk W49 이번 주`, `Wall 12월`, `Daily Pad 12/01 · 회사 할 일`. */
	where: string;
	/** Obsidian link target (path without .md + `#heading`) to open that 칸. */
	anchor: string;
	/** Desk: the month key and section of the item. */
	deskKey?: string;
	deskSection?: DeskItem["section"];
	/** Wall: the month (1–12) of the line, 0 = `## 인박스`. */
	wallMonth?: number;
	/** Daily Pad: the section heading. */
	padSection?: string;
}

function md(d: string): string {
	return `${+d.slice(5, 7)}/${d.slice(8, 10)}`;
}
function noExt(p: string): string {
	return p.replace(/\.md$/, "");
}

/** Desk month file → the lines with `(request::)` (all three sections). */
export function scanDesk(text: string, year: number, month: number, path: string): CalRef[] {
	const m = parseMonthFile(text, year, month);
	const key = m.key;
	const out: CalRef[] = [];
	const push = (it: DeskItem, where: string, anchor: string, date: string) => {
		const id = requestIdOf(it.item.fields);
		if (!id) return;
		out.push({
			id, source: "desk", path, index: it.index, line: it.line, title: splitTitle(it.item.text).title,
			status: it.item.status, checkbox: it.item.checkbox, date, month: (date || key).slice(0, 7), where, anchor,
			deskKey: key, deskSection: it.section,
		});
	};
	for (const it of m.during) push(it, `Desk ${month}월 이달 중`, `${noExt(path)}#이달 중`, "");
	for (const w of m.weeks.values()) for (const it of w.alloc ?? []) push(it, `Desk W${w.no} 이번 주`, `${noExt(path)}#W${w.no}`, "");
	for (const [date, items] of m.days) for (const it of items) push(it, `Desk ${md(date)}`, `${noExt(path)}#${date}`, date);
	return out;
}

/** Wall year file → the lines with `(request::)` (달 섹션과 `## 인박스`). */
export function scanWall(text: string, year: number, path: string): CalRef[] {
	const y = parseWallYear(text, year);
	const out: CalRef[] = [];
	const seen = new Set<number>();
	for (const sec of y.months) {
		for (const l of sec.lines) {
			const id = requestIdOf(l.item.fields);
			if (!id) continue;
			seen.add(l.index);
			const month = `${year}-${String(l.month).padStart(2, "0")}`;
			out.push({
				id, source: "wall", path, index: l.index, line: l.line, title: splitTitle(l.item.text).title,
				status: l.item.status, checkbox: l.item.checkbox, date: l.item.start ?? "", month,
				where: l.item.start ? `Wall ${md(l.item.start)}` : `Wall ${l.month}월`, anchor: `${noExt(path)}#${month}`, wallMonth: l.month,
			});
		}
	}
	// `## 인박스` and anything outside the month sections.
	let heading = "";
	splitLinesKeepEol(text).map(stripEol).forEach((line, i) => {
		const h = /^##\s+(.+?)\s*$/.exec(line);
		if (h && !line.startsWith("###")) heading = h[1];
		if (seen.has(i)) return;
		const lm = LIST_LINE_RE.exec(line);
		if (!lm) return;
		const it = parseItem(lm[3]);
		const id = requestIdOf(it.fields);
		if (!id) return;
		out.push({
			id, source: "wall", path, index: i, line, title: splitTitle(it.text).title, status: it.status, checkbox: it.checkbox,
			date: "", month: `${year}`, where: `Wall ${heading || year}`, anchor: `${noExt(path)}#${heading}`, wallMonth: 0,
		});
	});
	return out;
}

/** Daily Pad file → the lines with `(request::)` (any section). */
export function scanPad(text: string, date: string, path: string): CalRef[] {
	const out: CalRef[] = [];
	let heading = "";
	let fence = false;
	splitLinesKeepEol(text).map(stripEol).forEach((line, i) => {
		if (/^\s*(```|~~~)/.test(line)) fence = !fence;
		if (fence) return;
		const h = /^##\s+(.+?)\s*$/.exec(line);
		if (h && !line.startsWith("###")) {
			heading = h[1];
			return;
		}
		const lm = LIST_LINE_RE.exec(line);
		if (!lm) return;
		const it = parseItem(lm[3]);
		const id = requestIdOf(it.fields);
		if (!id) return;
		out.push({
			id, source: "pad", path, index: i, line, title: splitTitle(it.text).title, status: it.status, checkbox: it.checkbox,
			date, month: date.slice(0, 7), where: `Daily Pad ${md(date)}${heading ? ` · ${heading}` : ""}`,
			anchor: `${noExt(path)}${heading ? `#${heading}` : ""}`, padSection: heading,
		});
	});
	return out;
}

/** Order: 날짜(없으면 그 달의 끝) 순. */
export function sortRefs(refs: CalRef[]): CalRef[] {
	const k = (r: CalRef) => r.date || `${r.month}-99`;
	return [...refs].sort((a, b) => k(a).localeCompare(k(b)) || a.path.localeCompare(b.path) || a.index - b.index);
}

/** The open (`[ ]`) task lines among `refs`. */
export function openRefs(refs: CalRef[]): CalRef[] {
	return refs.filter((r) => r.checkbox !== null && r.status === "scheduled");
}
