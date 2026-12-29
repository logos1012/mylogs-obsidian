/**
 * 책 쓰기 — 「위로」·「아래로」 on a picture (pure, unit-tested). A picture moves past the next thing
 * seen on the paper: a whole block (list and quotation as one), with its 퇴고 메모. Memos and comments
 * are not on the paper, so they are passed along with it, never entered or split from their words.
 */

import { isolateHistory } from "@codemirror/commands";
import { type EditorState, Text, type TransactionSpec } from "@codemirror/state";
import { changedSpan } from "./model.ts";
import { docInfo, standAt } from "./state.ts";

export type Direction = -1 | 1;

/** Lines from 0, both inclusive, 퇴고 메모 included. */
interface Unit {
	from: number;
	to: number;
}

/** What is seen on the paper, in order. */
function units(state: EditorState): Unit[] {
	const { layout } = docInfo(state.doc);
	const out: Unit[] = [];
	let kind = "";
	for (const b of layout.blocks) {
		const last = out[out.length - 1];
		if (b.note && last && last.to === b.from - 1) {
			last.to = b.to;
			continue;
		}
		if (b.kind === "blank" || layout.hidden.some((h) => b.from >= h.from && b.from <= h.to)) continue;
		if ((b.kind === "list" || b.kind === "quote") && kind === b.kind && last.to === b.from - 1) last.to = b.to;
		else out.push({ from: b.from, to: b.to });
		kind = b.kind;
	}
	return out;
}

/** Where to go: before line `at` of the file, or into the empty space at its end. */
type Target = { at: number } | "end" | null;

function target(state: EditorState, i: number, list: Unit[], dir: Direction): Target {
	const { layout, blocked, blockOf } = docInfo(state.doc);
	const me = list[i];
	const other = list[i + dir];
	/** The last memo or comment between two lines, -1 when there is none. */
	const hiddenIn = (from: number, to: number) => layout.blocks.reduce((at, b) => (b.from > from && b.from < to && layout.hidden.some((h) => b.from >= h.from && b.from <= h.to) && b.kind !== "blank" ? b.to : at), -1);
	if (dir === 1) {
		if (other) return { at: other.to + 1 };
		// nothing more to see, but the text may go on under a memo
		return hiddenIn(me.to, state.doc.lines) >= 0 ? "end" : null;
	}
	if (!other) return null;
	const memo = hiddenIn(other.to, me.from);
	// an empty line between the memo and the picture: go back above the memo first
	for (let k = memo + 1; memo >= 0 && k < me.from; k++) if (!blocked[k] && blockOf(k)?.kind === "blank") return { at: other.to + 1 };
	return { at: other.from };
}

interface Line {
	text: string;
	/** Its line before the move, -1 for a new one. */
	was: number;
}

const blank = (l: Line | undefined) => !!l && !l.text.trim();
const fresh = (): Line => ({ text: "", was: -1 });

function unitAt(state: EditorState, pos: number): { list: Unit[]; i: number } {
	const n = state.doc.lineAt(Math.min(pos, state.doc.length)).number - 1;
	const list = units(state);
	return { list, i: docInfo(state.doc).blockOf(n)?.kind === "figure" ? list.findIndex((u) => u.from === n) : -1 };
}

export function canMoveFigure(state: EditorState, pos: number, dir: Direction): boolean {
	const { list, i } = unitAt(state, pos);
	return i >= 0 && target(state, i, list, dir) !== null;
}

/**
 * The picture at `pos` one step up or down as one change to undo, with where it lands. The writer's
 * cursor stays on its own line. Null when there is nowhere to go.
 */
export function moveFigure(state: EditorState, pos: number, dir: Direction): { spec: TransactionSpec; pos: number } | null {
	const { list, i } = unitAt(state, pos);
	const to = i < 0 ? null : target(state, i, list, dir);
	if (to === null) return null;
	const me = list[i];
	const lines: Line[] = [];
	for (let n = 0; n < state.doc.lines; n++) lines.push({ text: state.doc.line(n + 1).text, was: n });
	const seg = lines.splice(me.from, me.to - me.from + 1);

	// close the gap: one blank line, and no quotation running into a memo
	const above = lines[me.from - 1];
	const below = lines[me.from];
	// a blank left at the very top of the file goes too
	if (blank(below) && (blank(above) || !above)) lines.splice(me.from, 1);
	else if (above?.text.startsWith(">") && below?.text.startsWith(">")) lines.splice(me.from, 0, fresh());

	let at: number;
	if (to === "end") {
		const { layout, blockOf } = docInfo(state.doc);
		const floor = layout.hidden.length ? layout.hidden[layout.hidden.length - 1].to : -1;
		const empties = lines.filter((l) => l.was > floor && blank(l) && blockOf(l.was)?.kind === "blank");
		// take the last empty line when one stays above; else leave the one there is and go under it
		if (empties.length >= 2) {
			at = lines.indexOf(empties[empties.length - 1]);
			lines.splice(at, lines.length - at);
		} else {
			if (empties.length === 1 || !blank(lines[lines.length - 1])) lines.push(fresh());
			at = lines.length;
		}
		lines.push(...seg, fresh(), fresh());
	} else {
		at = to.at > me.to ? to.at - (state.doc.lines - lines.length) : to.at;
		const add = [...seg];
		if (at > 0 && !blank(lines[at - 1])) add.unshift(fresh());
		if (at < lines.length && !blank(lines[at])) add.push(fresh());
		lines.splice(at, 0, ...add);
	}

	const next = Text.of(lines.map((l) => l.text));
	const span = changedSpan(state.doc.toString(), next.toString());
	if (!span) return null;
	const landed = next.line(lines.indexOf(seg[0]) + 1).from;
	const head = state.selection.main.head;
	const was = state.doc.lineAt(head);
	let line = -1;
	for (let n = was.number - 1; line < 0 && n >= 0; n--) line = lines.findIndex((l) => l.was === n);
	const spot = next.line(Math.max(0, line) + 1);
	const cursor = standAt(next, Math.min(spot.to, spot.from + (head - was.from)), 1);
	return {
		// memos are crossed on purpose: the locks are not asked
		spec: { changes: { from: span.from, to: span.aTo, insert: next.slice(span.from, span.bTo) }, selection: { anchor: cursor }, filter: false, userEvent: "move.figure", annotations: isolateHistory.of("full") },
		pos: landed,
	};
}
