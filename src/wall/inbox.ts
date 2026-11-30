/**
 * Wall 인박스 (2026-11-30): `## 인박스` in the Wall year file — 할 일 with no month and no project yet.
 * The user adds lines here from the Wall view; dragging one onto a project row × month makes it
 * that project's task in that month, onto 「연결 안 됨」 / a month card moves it to that month.
 * AI does not write here (root 「7-4」 still sends undated work to Drawer).
 */
import { frontmatterEnd, parseItem, splitLinesKeepEol, stripEol, type ParsedItem } from "../parser.ts";
import { hasWorkTag, type Side } from "../side.ts";
import { MONTH_HEAD_RE, WALL_INBOX_HEAD } from "./parse.ts";

export interface InboxLine {
	/** 0-based line index in the file. */
	index: number;
	/** The whole line, without EOL. */
	line: string;
	item: ParsedItem;
	side: Side;
}

export interface WallInbox {
	/** Index of `## 인박스`, -1 when the file has none. */
	headingIndex: number;
	lines: InboxLine[];
}

const LIST_RE = /^\s*[-*+]\s+(.*)$/;

export function parseWallInbox(text: string): WallInbox {
	const lines = splitLinesKeepEol(text);
	let headingIndex = -1;
	const out: InboxLine[] = [];
	let inside = false;
	for (let i = frontmatterEnd(lines); i < lines.length; i++) {
		const line = stripEol(lines[i]);
		const s = line.trim();
		if (s.startsWith("#")) {
			inside = s === WALL_INBOX_HEAD && headingIndex === -1;
			if (inside) headingIndex = i;
			continue;
		}
		if (!inside) continue;
		const m = LIST_RE.exec(line);
		if (!m) continue;
		out.push({ index: i, line, item: parseItem(m[1].trim()), side: hasWorkTag(m[1]) ? "회사" : "개인" });
	}
	return { headingIndex, lines: out };
}

/** End (exclusive) of the section starting at `head`: the next heading, without trailing blank lines. */
function sectionEnd(lines: string[], head: number): number {
	let end = lines.length;
	for (let i = head + 1; i < lines.length; i++) {
		if (stripEol(lines[i]).trim().startsWith("#")) {
			end = i;
			break;
		}
	}
	while (end > head + 1 && !stripEol(lines[end - 1]).trim()) end--;
	return end;
}

function eolOf(lines: string[]): string {
	const m = /\r?\n$/.exec(lines[0] ?? "");
	return m ? m[0] : "\n";
}

/**
 * Append `line` (a whole `- [ ] …` line) to `## 인박스`. Without the section it is made right before
 * the first `## YYYY-MM` (or at the end of the file).
 */
export function addToWallInbox(text: string, line: string): string {
	const lines = splitLinesKeepEol(text);
	const nl = eolOf(lines);
	const inbox = parseWallInbox(text);
	if (inbox.headingIndex !== -1) {
		const end = sectionEnd(lines, inbox.headingIndex);
		lines.splice(end, 0, line + nl);
		return lines.join("");
	}
	let at = lines.findIndex((l, i) => i >= frontmatterEnd(lines) && MONTH_HEAD_RE.test(stripEol(l).trim()));
	if (at === -1) {
		if (lines.length && !/\n$/.test(lines[lines.length - 1])) lines[lines.length - 1] += nl;
		lines.push(nl, WALL_INBOX_HEAD + nl, line + nl);
		return lines.join("");
	}
	lines.splice(at, 0, WALL_INBOX_HEAD + nl, line + nl, nl);
	return lines.join("");
}

/**
 * Remove one inbox line: at `index` when it still reads `line`, else the first exact match inside the
 * section (the file moved under us). null when it is gone.
 */
export function removeFromWallInbox(text: string, index: number, line: string): string | null {
	const lines = splitLinesKeepEol(text);
	const inbox = parseWallInbox(text);
	const hit = inbox.lines.find((l) => l.index === index && l.line === line) ?? inbox.lines.find((l) => l.line === line);
	if (!hit) return null;
	lines.splice(hit.index, 1);
	return lines.join("");
}

/** A body for the calendar / hub: the line without its `- [ ] ` marker. */
export function inboxBody(line: string): string {
	return line.replace(/^\s*[-*+]\s+(\[.\]\s+)?/, "").trim();
}
