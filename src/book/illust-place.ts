/** 삽화 — what a picture is about and where it goes on the paper (pure, unit-tested). */

import type { EditorState, TransactionSpec } from "@codemirror/state";
import { figureLine, isHidden, parseFigure, plainLine, slotLabel, type Block } from "./model.ts";
import { docInfo, fillSlot, insertBlock } from "./state.ts";
import { SUBJECT_MAX } from "./illust-model.ts";

export type PlaceKind = "paragraph" | "slot" | "figure";

export interface Anchor {
	kind: PlaceKind;
	/** Line number from 0 and its text when the dialog opened. */
	line: number;
	text: string;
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

/** 「삽화」 button: the selected words, else the paragraph the cursor is in. */
export function subjectAt(state: EditorState): { subject: string; anchor: Anchor } {
	const r = state.selection.main;
	const doc = state.doc;
	const lastLine = doc.lineAt(r.to > r.from && doc.lineAt(r.to).from === r.to ? r.to - 1 : r.to).number - 1;
	const at = paragraphAt(state, lastLine);
	let subject = at.text;
	if (!r.empty) {
		const blocks = docInfo(doc).layout.blocks;
		const first = doc.lineAt(r.from).number - 1;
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
	const line = at.text ? at.line : lastLine;
	return { subject: clip(subject), anchor: { kind: "paragraph", line, text: doc.line(line + 1).text } };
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
 * Where the anchor is now. `mapped` is the position that followed the edits, when the same paper is
 * still open; without it (or when that line is no longer the one) the same line is looked for.
 * Null: the place is gone.
 */
export function findPlace(state: EditorState, a: Anchor, mapped?: number): number | null {
	const target = a.kind === "figure" ? parseFigure(a.text)?.target : undefined;
	const same = (text: string): boolean => (a.kind === "figure" ? parseFigure(text)?.target === target : text === a.text);
	if (mapped !== undefined) {
		const line = state.doc.lineAt(Math.min(mapped, state.doc.length));
		// a paragraph may have been rewritten: the place after it still holds
		if (a.kind === "paragraph" || same(line.text)) return line.from;
	}
	// an empty line names no place
	if (!a.text.trim()) return null;
	let best: number | null = null;
	let far = Infinity;
	for (let n = 1; n <= state.doc.lines; n++) {
		const line = state.doc.line(n);
		const d = Math.abs(n - 1 - a.line);
		if (d < far && same(line.text)) {
			best = line.from;
			far = d;
		}
	}
	return best;
}

/** Put the picture at its place: into the slot, over the old picture, or after the paragraph. */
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
