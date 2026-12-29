/**
 * 책 쓰기 — the editing rules, without a screen (CodeMirror state only, unit-tested).
 *
 * The document is the whole file. The parts that are not in the book (frontmatter, 쓰기 메모,
 * comments) are hidden and locked: no typing, cutting or select-all on the paper can change them.
 */

import { isolateHistory } from "@codemirror/commands";
import { EditorSelection, EditorState, type Extension, type StateCommand, type Text, type TransactionSpec } from "@codemirror/state";
import { type Block, type Layout, layoutOf, type Note, noteText, parseNote, placesOf, quoteSelection, slotLabel } from "./model.ts";

export interface DocInfo {
	layout: Layout;
	/** Per line (0-based): 1 = the cursor cannot stand here (hidden, separator, picture). */
	blocked: Uint8Array;
	blockOf: (line: number) => Block | undefined;
}

const cache = new WeakMap<Text, DocInfo>();

export function docInfo(doc: Text): DocInfo {
	const hit = cache.get(doc);
	if (hit) return hit;
	const lines: string[] = [];
	for (const l of doc.iterLines()) lines.push(l);
	const layout = layoutOf(lines);
	const blocked = new Uint8Array(lines.length);
	const at: (Block | undefined)[] = new Array(lines.length);
	for (const b of layout.blocks) {
		for (let i = b.from; i <= b.to; i++) at[i] = b;
		if (b.kind === "figure" || b.kind === "slot") blocked[b.from] = 1;
	}
	for (const h of layout.hidden) for (let i = h.from; i <= h.to; i++) blocked[i] = 1;
	for (const s of layout.seps) blocked[s] = 1;
	const info: DocInfo = { layout, blocked, blockOf: (i) => at[i] };
	cache.set(doc, info);
	return info;
}

/** Locked character ranges: each hidden part with the line breaks that keep it apart from the text. */
export function lockedRanges(doc: Text): { from: number; to: number }[] {
	return docInfo(doc).layout.hidden.map((h) => ({ from: Math.max(0, doc.line(h.from + 1).from - 1), to: Math.min(doc.length, doc.line(h.to + 1).to + 1) }));
}

/** The nearest place the cursor may stand, looking `dir` first. */
export function standAt(doc: Text, pos: number, dir: 1 | -1): number {
	const { blocked } = docInfo(doc);
	const at = doc.lineAt(pos).number - 1;
	if (!blocked[at]) return pos;
	const look = (d: 1 | -1): number | null => {
		for (let i = at + d; i >= 0 && i < blocked.length; i += d) if (!blocked[i]) return d > 0 ? doc.line(i + 1).from : doc.line(i + 1).to;
		return null;
	};
	return look(dir) ?? look(dir === 1 ? -1 : 1) ?? pos;
}

/** Is there anywhere to write? (A chapter of memos only has no line of its own yet.) */
export function endPlace(state: EditorState): TransactionSpec {
	const doc = state.doc;
	const { blocked, layout } = docInfo(doc);
	let last = blocked.length - 1;
	while (last >= 0 && blocked[last] && layout.seps.has(last)) last--;
	if (last >= 0 && !blocked[last]) return { selection: { anchor: doc.line(last + 1).to }, scrollIntoView: true };
	// the text ends with a picture or a memo: open an empty line after it
	let have = 0;
	while (have < doc.lines && !doc.line(doc.lines - have).text.trim()) have++;
	const insert = "\n".repeat(Math.max(1, 2 - have));
	return { changes: { from: doc.length, insert }, selection: { anchor: doc.length + insert.length }, filter: false, scrollIntoView: true, userEvent: "input" };
}

const guard: Extension = [
	EditorState.changeFilter.of((tr) => {
		const doc = tr.startState.doc;
		const locked = lockedRanges(doc);
		if (locked.length) {
			// the file's own edges have no line break to hold the lock: nothing goes before the frontmatter or on a last memo line
			const { hidden } = docInfo(doc).layout;
			const top = hidden[0].from === 0;
			const bottom = hidden[hidden.length - 1].to === doc.lines - 1;
			let edge = false;
			tr.changes.iterChanges((from, to, _f, _t, ins) => {
				if (ins.length && ((top && from === 0 && to === 0) || (bottom && from === doc.length))) edge = true;
			});
			if (edge) return false;
		}
		return locked.length ? locked.flatMap((r) => [r.from, r.to]) : true;
	}),
	EditorState.transactionFilter.of((tr) => {
		if (!tr.selection && !tr.docChanged) return tr;
		const doc = tr.newDoc;
		const sel = tr.newSelection;
		const old = tr.changes.mapPos(tr.startState.selection.main.head, 1);
		const pointer = tr.isUserEvent("select.pointer");
		let moved = false;
		const ranges = sel.ranges.map((r) => {
			let anchor: number, head: number;
			if (r.empty) {
				// one step forward from the end of a paragraph crosses the separator; anything else (End, a click) stays
				const at = doc.lineAt(r.head).number - 1;
				const step = !pointer && r.head > old && (r.head - old === 1 || !docInfo(doc).layout.seps.has(at));
				anchor = head = standAt(doc, r.head, step || tr.docChanged ? 1 : -1);
			} else {
				anchor = standAt(doc, r.anchor, r.anchor < r.head ? 1 : -1);
				head = standAt(doc, r.head, r.anchor < r.head ? -1 : 1);
				if (anchor < head !== r.anchor < r.head) anchor = head;
			}
			if (anchor === r.anchor && head === r.head) return r;
			moved = true;
			return EditorSelection.range(anchor, head);
		});
		return moved ? [tr, { selection: EditorSelection.create(ranges, sel.mainIndex), sequential: true }] : tr;
	}),
];

// ───────────────────────── 퇴고 메모 ─────────────────────────

/** Last line (from 0) of the 퇴고 메모 written right under line `i`; `i` itself when there is none. */
function afterNotes(doc: Text, i: number): number {
	const { blockOf } = docInfo(doc);
	while (blockOf(i + 1)?.note) i++;
	return i;
}

/** The paragraph a note made at `pos` belongs to (lines from 0), null when nothing is written yet. */
export function noteTarget(doc: Text, pos: number): { from: number; to: number } | null {
	const { blockOf, layout } = docInfo(doc);
	const hidden = (i: number) => layout.hidden.some((h) => i >= h.from && i <= h.to);
	let i = doc.lineAt(Math.min(pos, doc.length)).number - 1;
	while (i >= 0 && (blockOf(i)?.kind === "blank" || hidden(i))) i--;
	const b = blockOf(i);
	if (!b) return null;
	let to = b.to;
	// a comment line inside a quotation would cut it in two
	if (b.kind === "quote") while (blockOf(to + 1)?.kind === "quote") to++;
	return { from: b.from, to };
}

/** A note changes hidden lines on purpose (`filter: false`), as one step to undo. */
const noteChange = (changes: { from: number; to?: number; insert?: string }): TransactionSpec => ({ changes, filter: false, userEvent: "input.revision", annotations: isolateHistory.of("full") });

/**
 * What the note keeps of a selection starting at `pos`: only what lies in the paragraph it starts
 * in, and which appearance of those words it was.
 */
function quoted(doc: Text, pos: number, selected: string): Pick<Note, "quote" | "tail" | "nth"> {
	const all = selected.replace(/\r\n/g, "\n");
	pos += all.length - all.trimStart().length;
	const at = noteTarget(doc, pos);
	if (!at) return { quote: "" };
	const { blockOf } = docInfo(doc);
	let first = at.from;
	if (blockOf(first)?.kind === "quote") while (blockOf(first - 1)?.kind === "quote") first--;
	const start = doc.line(first + 1).from;
	const end = doc.line(at.to + 1).to;
	const q = quoteSelection(all.trimStart().slice(0, Math.max(0, end - pos)));
	const places = placesOf(doc.sliceString(start, end), q.quote);
	const mine = places.findIndex((i) => i >= pos - start);
	return mine > 0 ? { ...q, nth: mine + 1 } : q;
}

/** Write a new note under the paragraph at `pos`, after the ones already there. */
export function addNote(state: EditorState, pos: number, text: string, selected = ""): TransactionSpec | null {
	const doc = state.doc;
	// a drag may begin on the line break before the words
	const sel = selected.replace(/\r\n/g, "\n");
	const lead = sel.length - sel.trimStart().length;
	const at = noteTarget(doc, sel.trim() ? pos + lead : pos);
	if (!at || !text.trim()) return null;
	const line = doc.line(afterNotes(doc, at.to) + 1);
	return noteChange({ from: line.to, insert: `${state.lineBreak}${noteText({ text, done: false, ...quoted(doc, pos, selected) })}` });
}

/** The line of a note seen as `raw` at line `n` (from 0): it may have moved since. */
function findNote(doc: Text, n: number, raw: string) {
	const { blockOf } = docInfo(doc);
	const is = (i: number) => i >= 0 && i < doc.lines && !!blockOf(i)?.note && doc.line(i + 1).text === raw;
	for (let d = 0; d < doc.lines; d++) for (const i of [n - d, n + d]) if (is(i)) return doc.line(i + 1);
	return null;
}

export function changeNote(state: EditorState, n: number, raw: string, change: Partial<Note>): TransactionSpec | null {
	const line = findNote(state.doc, n, raw);
	if (!line || (change.text !== undefined && !change.text.trim())) return null;
	return noteChange({ from: line.from, to: line.to, insert: noteText({ ...parseNote(raw)!, ...change }) });
}

/** Take the note's line out, with one line break: exactly what `addNote` put in. */
export function removeNote(state: EditorState, n: number, raw: string): TransactionSpec | null {
	const line = findNote(state.doc, n, raw);
	if (!line) return null;
	return noteChange(line.number > 1 ? { from: line.from - 1, to: line.to } : { from: line.from, to: Math.min(state.doc.length, line.to + 1) });
}

/**
 * Join line `cur` (from 0) to the paragraph `prev` when only 퇴고 메모 lie between them: the words
 * move up, the notes stay under the joined paragraph.
 */
function joinAcross(state: EditorState, prev: number, cur: number): TransactionSpec | "stay" | null {
	const doc = state.doc;
	const { blocked, layout, blockOf } = docInfo(doc);
	let notes = false;
	for (let i = prev + 1; i < cur; i++) {
		const b = blockOf(i)!;
		if (!blocked[i] || (b.kind !== "blank" && !b.note)) return null;
		notes ||= !!b.note;
	}
	if (!notes) return null;
	const a = blockOf(prev)!.kind;
	const b = blockOf(cur)!.kind;
	if (!["para", "list", "quote", "heading", "blank"].includes(a) || (b !== "para" && b !== "blank")) return "stay";
	const top = doc.line(prev + 1);
	const line = doc.line(cur + 1);
	const last = line.number === doc.lines;
	const next = last ? 0 : line.number + (layout.seps.has(cur + 1) && line.number + 1 < doc.lines ? 2 : 1);
	const out = last ? { from: line.from - 1, to: line.to } : { from: line.from, to: doc.line(next).from };
	return { changes: [{ from: top.to, insert: line.text }, out], selection: { anchor: top.to }, filter: false, scrollIntoView: true, userEvent: "delete" };
}

/** The nearest line without a block in the way, going `d` from line `i`; -1 when there is none. */
function openLine(doc: Text, i: number, d: 1 | -1): number {
	const { blocked } = docInfo(doc);
	for (i += d; i >= 0 && i < blocked.length; i += d) if (!blocked[i]) return i;
	return -1;
}

/** Enter: a new paragraph (an empty line between), or the next item of a list / quote. */
export const enter: StateCommand = ({ state, dispatch }) => {
	const r = state.selection.main;
	const line = state.doc.lineAt(r.from);
	const b = docInfo(state.doc).blockOf(line.number - 1);
	const put = (insert: string, from = r.from, to = r.to) => {
		dispatch(state.update({ changes: { from, to, insert }, selection: { anchor: from + insert.length }, scrollIntoView: true, userEvent: "input" }));
		return true;
	};
	// at the end of a paragraph with 퇴고 메모: the new line opens under the notes, which stay with their words
	const under = r.from >= line.from && r.to === line.to && line.length > (b?.mark ?? 0) ? afterNotes(state.doc, line.number - 1) : line.number - 1;
	if (under >= line.number) {
		const end = state.doc.line(under + 1).to;
		const li = b?.kind === "list" ? /^(\s*)([-*+]|(\d+)([.)]))(\s+)(\[.\]\s+)?/.exec(line.text)! : null;
		const nl = state.lineBreak;
		const insert = li ? `${nl}${li[1]}${li[3] ? `${Number(li[3]) + 1}${li[4]}` : li[2]}${li[5]}${li[6] ? "[ ] " : ""}` : b?.kind === "quote" || b?.kind === "box" ? `${nl}> ` : nl + nl;
		const changes = state.changes([{ from: r.from, to: r.to }, { from: end, insert }]);
		dispatch(state.update({ changes, selection: { anchor: changes.mapPos(end, 1) }, filter: false, scrollIntoView: true, userEvent: "input" }));
		return true;
	}
	if (b?.kind === "table" || b?.kind === "code") return put("\n");
	if (b?.kind === "box") return put("\n> ");
	if (b?.mark && r.from <= line.from + b.mark && r.empty) {
		if (line.length > b.mark) {
			// before the first word: push the line down whole
			dispatch(state.update({ changes: { from: line.from, insert: "\n\n" }, scrollIntoView: true, userEvent: "input" }));
			return true;
		}
		// an empty heading / item ends here
		return put(b.kind === "heading" ? "" : "\n", line.from, line.to);
	}
	if (b?.kind === "list") {
		const m = /^(\s*)([-*+]|(\d+)([.)]))(\s+)(\[.\]\s+)?/.exec(line.text)!;
		return put(`\n${m[1]}${m[3] ? `${Number(m[3]) + 1}${m[4]}` : m[2]}${m[5]}${m[6] ? "[ ] " : ""}`);
	}
	if (b?.kind === "quote") return put("\n> ");
	return put("\n\n");
};

/** Backspace at the start of a paragraph joins it to the one before; after a marker it takes the marker off. */
export const joinBack: StateCommand = ({ state, dispatch }) => {
	const r = state.selection.main;
	if (!r.empty) return false;
	const doc = state.doc;
	const info = docInfo(doc);
	const line = doc.lineAt(r.head);
	const b = info.blockOf(line.number - 1);
	const cut = (from: number, to: number) => {
		dispatch(state.update({ changes: { from, to }, selection: { anchor: from }, scrollIntoView: true, userEvent: "delete.backward" }));
		return true;
	};
	if (b?.mark && r.head > line.from && r.head <= line.from + b.mark && b.kind !== "box") return cut(line.from, r.head);
	if (r.head !== line.from || line.number === 1) return false;
	const above = line.number - 2;
	if (!info.blocked[above]) return false;
	const prev = openLine(doc, line.number - 1, -1);
	const across = prev < 0 ? null : joinAcross(state, prev, line.number - 1);
	if (across) {
		if (across !== "stay") dispatch(state.update(across));
		return true;
	}
	if (!info.layout.seps.has(above)) return true; // a picture or a memo is above: nothing to join
	if (above === 0) return true;
	return info.blocked[above - 1] ? true : cut(doc.line(above).to, line.from);
};

/** Delete at the end of a paragraph joins the next one. */
export const joinNext: StateCommand = ({ state, dispatch }) => {
	const r = state.selection.main;
	if (!r.empty) return false;
	const doc = state.doc;
	const info = docInfo(doc);
	const line = doc.lineAt(r.head);
	if (r.head !== line.to || line.number === doc.lines) return false;
	const below = line.number;
	if (!info.blocked[below]) return false;
	const after = openLine(doc, line.number - 1, 1);
	const across = after < 0 ? null : joinAcross(state, line.number - 1, after);
	if (across) {
		if (across !== "stay") dispatch(state.update(across));
		return true;
	}
	if (!info.layout.seps.has(below) || below + 1 >= doc.lines || info.blocked[below + 1]) return true;
	const next = doc.line(below + 2);
	const mark = info.blockOf(below + 1)?.mark ?? 0;
	dispatch(state.update({ changes: { from: line.to, to: next.from + mark }, userEvent: "delete.forward" }));
	return true;
};

/**
 * Put a block (picture, branches of a mind map) after the paragraph at `pos`, or on the empty line
 * there. Nothing already written is replaced.
 */
export function insertBlock(state: EditorState, md: string, pos = state.selection.main.head): TransactionSpec {
	const doc = state.doc;
	const { blocked, blockOf, layout } = docInfo(doc);
	const hidden = (i: number) => layout.hidden.some((h) => i >= h.from && i <= h.to);
	// written with `\n`; a CRLF file splits an inserted string by its own break only
	const own = (text: string) => text.replace(/\n/g, state.lineBreak);
	const asked = doc.lineAt(Math.min(pos, doc.length));
	const n = asked.number - 1;
	// an empty line or a picture at `pos` is the place itself: walking up from it could pass a memo
	const here = !hidden(n) && ["blank", "figure", "slot"].includes(blockOf(n)?.kind ?? "");
	const line = here ? asked : doc.lineAt(standAt(doc, asked.from === pos ? pos : Math.min(pos, doc.length), -1));
	if (!here && blocked[line.number - 1]) {
		// nowhere to stand: after everything
		const gap = doc.length ? "\n\n" : "";
		return { changes: { from: doc.length, insert: own(`${gap}${md}\n\n`) }, selection: { anchor: doc.length + gap.length + md.length + 2 }, filter: false, userEvent: "input.block", scrollIntoView: true };
	}
	const b = blockOf(line.number - 1);
	// inside a table, code or box: after its last line
	const last = b && b.to > b.from ? b.to : line.number - 1;
	const under = afterNotes(doc, last);
	const end = doc.line(under + 1);
	const empty = !line.text.trim() && under === last;
	const from = empty ? line.from : end.to;
	const rest = doc.sliceString(end.to);
	const before = !empty ? "\n\n" : line.number > 1 && doc.line(line.number - 1).text.trim() ? "\n" : "";
	let after = !rest.trim() ? "\n".repeat(Math.max(0, 2 - (rest.match(/\n/g)?.length ?? 0))) : rest.startsWith("\n\n") || /^\n[ \t]+\n/.test(rest) ? "" : "\n";
	// only memos and comments follow the line written on: an empty one stays under the picture
	if (empty && rest.trim() && !layout.blocks.some((x) => x.from > under && x.kind !== "blank" && !hidden(x.from))) after += "\n\n";
	// past the notes, or right under a memo, is next to a locked line: placed on purpose
	const onPurpose = under > last || (empty && line.number > 1 && hidden(line.number - 2));
	const changes = { from, to: end.to, insert: own(before + md + after) };
	const written = from + before.length + md.length;
	if (!onPurpose) return { changes, selection: { anchor: written }, userEvent: "input.block", scrollIntoView: true };
	// nothing moves the cursor off the picture's line when the locks are not asked
	const made = state.update({ changes, filter: false }).newDoc;
	return { changes, selection: { anchor: standAt(made, written, 1) }, userEvent: "input.block", scrollIntoView: true, filter: false };
}

/** Replace a `[그림: …]` line with a picture. Null when the slot is not there any more. */
export function fillSlot(state: EditorState, pos: number, md: string): TransactionSpec | null {
	const line = state.doc.lineAt(Math.min(pos, state.doc.length));
	if (slotLabel(line.text) === null) return null;
	return { changes: { from: line.from, to: line.to, insert: md }, userEvent: "input.photo" };
}

export function bookState(doc: string, sep: "\n" | "\r\n", extra: Extension = []): EditorState {
	// Split by the file's own separator only, so any other odd break stays in the text as it is.
	const text = EditorState.create({ extensions: EditorState.lineSeparator.of(sep) }).toText(doc);
	const s = EditorState.create({ doc: text, extensions: [EditorState.lineSeparator.of(sep), guard, extra] });
	return s;
}

/** The file text of a state (byte for byte what `bookState` was given when nothing was edited). */
export const fileText = (s: EditorState): string => s.sliceDoc();
