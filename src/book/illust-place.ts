/** 삽화 — what a picture is about and where it goes on the paper (pure, unit-tested). */

import type { EditorState, TransactionSpec } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { figureLine, isHidden, parseFigure, plainLine, slotLabel, type Block } from "./model.ts";
import { docInfo, fillSlot, insertBlock } from "./state.ts";
import { SUBJECT_MAX } from "./illust-model.ts";

/** `paragraph`: under the block the cursor is in. `empty`: on the empty line the cursor is on. */
export type PlaceKind = "paragraph" | "empty" | "slot" | "figure";

export interface Anchor {
	kind: PlaceKind;
	/** Line number from 0 and its text when the dialog opened. */
	line: number;
	text: string;
	/** `empty`: the nearest written lines around it, to know the spot again on a paper opened anew. */
	above?: string;
	below?: string;
}

const WORDS = new Set(["para", "list", "quote", "table", "box", "heading"]);

/** Lines of a paragraph; list items and quote lines that follow each other are one. */
function groupOf(blocks: Block[], i: number): { from: number; to: number } {
	const kind = blocks[i].kind;
	let a = i;
	let b = i;
	if (kind === "list" || kind === "quote") {
		while (blocks[a - 1]?.kind === kind) a--;
		while (blocks[b + 1]?.kind === kind) b++;
	}
	return { from: blocks[a].from, to: blocks[b].to };
}

const printed = (state: EditorState, from: number, to: number): string => {
	const out: string[] = [];
	for (let n = from; n <= to; n++) {
		const words = plainLine(state.doc.line(n + 1).text.replace(/^\s{0,3}(#{1,6}\s+|>\s?(\[![^\]]*\][+-]?)?|[-*+]\s+|\d+[.)]\s+)/, ""));
		if (words) out.push(words);
	}
	return out.join("\n");
};

/** The paragraph at (or just above) a line, "" when there is none. Memos and notes are never taken. */
function paragraphAt(state: EditorState, line: number): { text: string; line: number } {
	const blocks = docInfo(state.doc).layout.blocks;
	let i = blocks.findIndex((b) => line >= b.from && line <= b.to);
	while (i >= 0 && !WORDS.has(blocks[i].kind)) i--;
	if (i < 0) return { text: "", line };
	const g = groupOf(blocks, i);
	return { text: printed(state, g.from, g.to), line: g.to };
}

const clip = (s: string) => ([...s].length > SUBJECT_MAX ? `${[...s].slice(0, SUBJECT_MAX).join("")}…` : s);

/** An empty line of the paper the writer can stand on (not one that goes with a memo or a comment). */
function emptySpot(state: EditorState, i: number): boolean {
	const { blockOf, layout } = docInfo(state.doc);
	return blockOf(i)?.kind === "blank" && !state.doc.line(i + 1).text.trim() && !layout.hidden.some((h) => i >= h.from && i <= h.to);
}

/** The nearest written line going `d` from line `i`, "" at the edge. */
function neighbour(state: EditorState, i: number, d: 1 | -1): string {
	for (i += d; i >= 0 && i < state.doc.lines; i += d) {
		const text = state.doc.line(i + 1).text;
		if (text.trim()) return text;
	}
	return "";
}

/**
 * Where a picture asked for now goes: on the empty line the cursor is on, else under the block the
 * cursor is in. Never somewhere the writer is not: no walking up past blanks, memos or comments.
 */
function anchorAt(state: EditorState, line: number): Anchor {
	const doc = state.doc;
	if (emptySpot(state, line)) return { kind: "empty", line, text: "", above: neighbour(state, line, -1), below: neighbour(state, line, 1) };
	const blocks = docInfo(doc).layout.blocks;
	const i = blocks.findIndex((b) => line >= b.from && line <= b.to);
	const last = i < 0 ? line : groupOf(blocks, i).to;
	return { kind: "paragraph", line: last, text: doc.line(last + 1).text };
}

/** 「삽화」 button: what it is about (the selected words, else the paragraph at or above the cursor) and where it goes. */
export function subjectAt(state: EditorState): { subject: string; anchor: Anchor } {
	const r = state.selection.main;
	const doc = state.doc;
	const first = doc.lineAt(r.from).number - 1;
	let lastLine = doc.lineAt(r.to > r.from && doc.lineAt(r.to).from === r.to ? r.to - 1 : r.to).number - 1;
	// a drag often ends on the empty line under the words
	while (!r.empty && lastLine > first && !doc.line(lastLine + 1).text.trim()) lastLine--;
	let subject = paragraphAt(state, lastLine).text;
	if (!r.empty) {
		const blocks = docInfo(doc).layout.blocks;
		const picked: string[] = [];
		for (let n = first; n <= lastLine; n++) {
			const b = blocks.find((x) => n >= x.from && n <= x.to);
			if (!b || isHidden(b.kind) || !WORDS.has(b.kind)) continue;
			const line = doc.line(n + 1);
			const words = plainLine(doc.sliceString(Math.max(r.from, line.from), Math.min(r.to, line.to)).replace(/^\s{0,3}(#{1,6}\s+|>\s?|[-*+]\s+|\d+[.)]\s+)/, ""));
			if (words) picked.push(words);
		}
		if (picked.length) subject = picked.join("\n");
	}
	return { subject: clip(subject), anchor: anchorAt(state, lastLine) };
}

/** An empty `[그림: …]` place or a picture at `pos`: its words and the paragraph above it. */
export function subjectOfLine(state: EditorState, pos: number): { subject: string; wish: string; anchor: Anchor; target: string; caption: string } | null {
	const line = state.doc.lineAt(Math.min(pos, state.doc.length));
	const n = line.number - 1;
	const fig = parseFigure(line.text);
	const slot = slotLabel(line.text);
	if (!fig && slot === null) return null;
	const above = n > 0 ? paragraphAt(state, n - 1).text : "";
	return { subject: clip(above), wish: slot ?? "", anchor: { kind: fig ? "figure" : "slot", line: n, text: line.text }, target: fig?.target ?? "", caption: fig?.caption ?? "" };
}

/**
 * Where the anchor is now; null when its line was changed or removed and the writer has to say again.
 * `mapped` is the position that followed the edits while the same paper stayed open: when that line is
 * no longer the one, only a single identical line elsewhere (the paragraph was moved) is taken.
 */
export function findPlace(state: EditorState, a: Anchor, mapped?: number): number | null {
	if (a.kind === "empty") return findEmpty(state, a, mapped);
	const target = a.kind === "figure" ? parseFigure(a.text)?.target : undefined;
	const same = (text: string): boolean => (a.kind === "figure" ? parseFigure(text)?.target === target : text === a.text);
	if (mapped !== undefined) {
		const line = state.doc.lineAt(Math.min(mapped, state.doc.length));
		if (same(line.text)) return line.from;
	}
	// an empty line names no place
	if (!a.text.trim()) return null;
	const found: number[] = [];
	for (let n = 1; n <= state.doc.lines; n++) if (same(state.doc.line(n).text)) found.push(n);
	if (!found.length || (mapped !== undefined && found.length > 1)) return null;
	const nearest = found.reduce((x, y) => (Math.abs(y - 1 - a.line) < Math.abs(x - 1 - a.line) ? y : x));
	return state.doc.line(nearest).from;
}

/**
 * An empty line has no words to be known by. While the paper stays open its followed position is the
 * only truth: written on or deleted (`mapped` < 0), the writer is asked again. On a paper opened anew
 * it must be the one empty stretch between the same two written lines.
 */
function findEmpty(state: EditorState, a: Anchor, mapped?: number): number | null {
	if (mapped !== undefined) {
		if (mapped < 0) return null;
		const line = state.doc.lineAt(Math.min(mapped, state.doc.length));
		return emptySpot(state, line.number - 1) ? line.from : null;
	}
	const stretches: number[][] = [];
	for (let i = 0; i < state.doc.lines; i++) {
		if (!emptySpot(state, i) || neighbour(state, i, -1) !== a.above || neighbour(state, i, 1) !== a.below) continue;
		const now = stretches[stretches.length - 1];
		if (now && !state.doc.sliceString(state.doc.line(now[now.length - 1] + 1).to, state.doc.line(i + 1).from).trim()) now.push(i);
		else stretches.push([i]);
	}
	if (stretches.length !== 1) return null;
	return state.doc.line(stretches[0].reduce((x, y) => (Math.abs(y - a.line) < Math.abs(x - a.line) ? y : x)) + 1).from;
}

/** Put the picture at its place: into the slot, over the old picture, on the empty line, or after the paragraph. */
export function placePicture(state: EditorState, kind: PlaceKind, pos: number, link: string, caption: string): TransactionSpec | null {
	const line = state.doc.lineAt(Math.min(pos, state.doc.length));
	if (kind === "figure") {
		const old = parseFigure(line.text);
		if (!old) return null;
		return { changes: { from: line.from, to: line.to, insert: figureLine({ form: "md", target: link, caption, width: old.width }) }, userEvent: "input.photo" };
	}
	const md = figureLine({ form: "md", target: link, caption, width: 100 });
	return kind === "slot" ? fillSlot(state, line.from, md) : insertBlock(state, md, line.from);
}

/**
 * The picture arrives while the writer may be typing elsewhere: the cursor stays and the paper only
 * shows the place. It moves (as `spec` says) when the change is right under it.
 */
export function keepingCursor(state: EditorState, spec: TransactionSpec, pos: number): TransactionSpec {
	const sel = state.selection.main;
	const at = state.doc.lineAt(sel.head);
	let under = !at.text.trim() && at.from === state.doc.lineAt(pos).from;
	state.changes(spec.changes).iterChangedRanges((from, to) => (under ||= from !== to && sel.from <= to && sel.to >= from));
	return under ? spec : { ...spec, selection: undefined, scrollIntoView: false, effects: EditorView.scrollIntoView(pos, { y: "center" }) };
}
