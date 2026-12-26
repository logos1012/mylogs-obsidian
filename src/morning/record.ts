/**
 * What a morning leaves behind: the one-page report, and a few lines in the Daily Pad.
 *
 * The Daily Pad lines live in a section of their own, `## 아침 시작`. Writing again replaces only that
 * section; every other line of the page stays as it is. Plain list lines without checkboxes, so no
 * other screen counts them as 할 일. Off unless the setting is on (04 Daily Pad AGENTS names the
 * sections of a page).
 *
 * Pure module (no Obsidian imports).
 */

import { mustLeft, pieceToday, readLine, readWord, signed, wroteToday } from "./do-model.ts";
import { type MorningDay, PART_OF, type StepId, type StepLog, type StepSetting } from "./model.ts";
import { T } from "./strings.ts";
import { getSectionContent, replaceSectionContent, setFrontmatterScalar } from "../writer.ts";

export const PAD_HEADING = "아침 시작";

export function spentWord(sec: number): string {
	const m = Math.round(sec / 60);
	if (m < 1) return sec > 0 ? "1분 미만" : "";
	return m < 60 ? `${m}분` : `${Math.floor(m / 60)}시간${m % 60 ? ` ${m % 60}분` : ""}`;
}
/** Why a step was skipped, when something said so (a spoken result, older days); "" otherwise. */
export const whyWord = (l: StepLog) => (l.why === "other" && l.note ? l.note : l.why ? T.whys[l.why] : "");
const because = (l: StepLog) => (whyWord(l) ? `(${flat(whyWord(l))})` : "");

export interface Report {
	done: { id: StepId; log: StepLog }[];
	skipped: { id: StepId; log: StepLog }[];
	sec: number;
	must: string;
	book: string[];
	/** The must-do steps of the day's plan that were not done (`./do-model.ts`); they are not in `skipped`. */
	left: { id: StepId; log?: StepLog }[];
	/** 「《제목》 120→130쪽 (10쪽)」 */
	read: string;
	/** Characters written today in the book; 0 = none or not known. */
	wrote: number;
	wroteIn: string;
	/** 주제 글: characters written today, and the topic. */
	piece: number;
	pieceTopic: string;
	/** 요약 · 내 생각 of the pages read. */
	sum: string;
	think: string;
}
/** `plan`: the whole plan of the day. Without it nothing counts as 못 한 것. */
export function reportOf(day: MorningDay, plan: readonly StepSetting[] = []): Report {
	const rows = (Object.keys(PART_OF) as StepId[]).flatMap((id) => (day.log[id] ? [{ id, log: day.log[id]! }] : []));
	const left = mustLeft(plan, day);
	return {
		done: rows.filter((r) => r.log.state === "done"),
		skipped: rows.filter((r) => r.log.state === "skipped" && !left.some((l) => l.id === r.id)),
		sec: rows.reduce((n, r) => n + r.log.sec, 0),
		must: day.must?.trim() ?? "",
		book: (day.book ?? []).map((b) => b.trim()).filter(Boolean),
		left,
		read: readWord(day.read),
		wrote: wroteToday(day.wrote),
		wroteIn: day.wrote?.title?.trim() ?? "",
		piece: pieceToday(day.piece),
		pieceTopic: day.piece?.topic?.trim() ?? "",
		sum: day.read?.sum?.trim() ?? "",
		think: day.read?.think?.trim() ?? "",
	};
}

/** 「글쓰기(시간이 없어요)」, or the step alone when it was never reached. */
export const leftWord = (x: { id: StepId; log?: StepLog }) => `${T.steps[x.id]}${x.log ? because(x.log) : ""}`;

const flat = (s: string) => s.replace(/\s+/g, " ").trim();
const named = (s: string) => (flat(s) ? ` (「${flat(s)}」)` : "");

/** The lines of the section (and of 「기록 복사」). */
export function recordLines(day: MorningDay, plan: readonly StepSetting[] = []): string[] {
	const r = reportOf(day, plan);
	const took = (l: StepLog) => (spentWord(l.sec) ? ` ${spentWord(l.sec)}` : "");
	const out: string[] = [];
	if (r.must) out.push(`- ${T.must}: ${flat(r.must)}`);
	// 1부 is only seen; what was made is worth its own time
	if (r.done.length) out.push(`- ${T.done}: ${r.done.map((x) => T.steps[x.id] + (PART_OF[x.id] === 2 ? took(x.log) : "")).join(", ")}${spentWord(r.sec) ? ` (모두 ${spentWord(r.sec)})` : ""}`);
	if (r.skipped.length) out.push(`- ${T.skipped}: ${r.skipped.map((x) => `${T.steps[x.id]}${because(x.log)}`).join(", ")}`);
	if (r.left.length) out.push(`- ${T.undone}: ${r.left.map(leftWord).join(", ")}`);
	if (r.wrote) out.push(`- ${T.wrote}: ${signed(r.wrote)}자${named(r.wroteIn)}`);
	if (r.piece) out.push(`- ${T.wrotePiece}: ${signed(r.piece)}자${named(r.pieceTopic)}`);
	if (r.read) out.push(`- ${T.readBook}: ${readLine(day.read)}`);
	if (r.book.length) out.push(`- ${T.book}`, ...r.book.map((b) => `\t- ${flat(b)}`));
	return out;
}

/** The page with this morning's section, new or replaced. `text` itself when nothing changes. */
export function withRecord(text: string, day: MorningDay, today: string, plan: readonly StepSetting[] = []): string {
	const lines = recordLines(day, plan);
	if (!lines.length) return text;
	const body = lines.join("\n");
	if (getSectionContent(text, PAD_HEADING) === body) return text;
	return setFrontmatterScalar(replaceSectionContent(text, PAD_HEADING, body), "updated", today);
}
