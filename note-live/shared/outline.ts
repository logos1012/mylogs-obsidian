/**
 * 「생각 노트」: a markdown file, read as a tree of thoughts (pure).
 *
 *   ---
 *   view: 구조            구조 · 마인드맵
 *   updated: 2026-01-05 07:10
 *   ---
 *   # 제목
 *   - 큰 갈래
 *     - 그 아래 생각
 *
 *   ## 말한 그대로        (optional, last) the words as they were said; folded, never in the map
 *
 * A voice assistant writes this file, so the reader takes whatever comes: no line with words in it
 * is dropped, and nothing here throws.
 */

export type View = "구조" | "마인드맵";
export interface Item {
	text: string;
	/** A line that is not a list line or a heading: shown without a dot. */
	plain?: boolean;
	done?: boolean;
	children: Item[];
}
export interface Note {
	view: View;
	title: string;
	items: Item[];
	said: string[];
}

export const NO_TITLE = "새 생각";
export const SAID = "말한 그대로";
const MARK = /^([-*+•·▪◦‣]|\d{1,3}[.)])(?:\s+(.*))?$/;
const HEAD = /^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/;

/** The lines of the block at the top and where the body begins. A block that was never closed ends at the first line that is no `key: value`. */
function headOf(lines: string[]): { keys: string[]; from: number; closed: boolean } {
	let at = 0;
	while (at < lines.length && !lines[at].trim()) at++;
	if (!/^---\s*$/.test(lines[at] ?? "")) return { keys: [], from: 0, closed: false };
	const keys: string[] = [];
	for (let i = at + 1; i < lines.length; i++) {
		if (/^(---|\.\.\.)\s*$/.test(lines[i])) return { keys, from: i + 1, closed: true };
		if (lines[i].trim() && !(/^\s*[^\s:#-][^:]{0,40}:/.test(lines[i]) || (keys.length && /^\s*- /.test(lines[i]) && /:\s*$|^\s*- /.test(keys[keys.length - 1])))) return { keys, from: i, closed: false };
		keys.push(lines[i]);
	}
	return { keys, from: lines.length, closed: false };
}
const split = (text: string) => text.replace(/^\uFEFF/, "").normalize("NFC").split(/\r\n|\r|\n/);
const VIEW_KEY = /^\s*(view|보기)\s*:\s*(.*)$/i;

export function viewOf(word: string): View {
	return /맵|map/i.test(word) ? "마인드맵" : "구조";
}
const width = (s: string) => {
	let n = 0;
	for (const c of s) n = c === "\t" ? n + 4 - (n % 4) : n + 1;
	return n;
};

export function readNote(text: string): Note {
	const lines = split(text);
	const head = headOf(lines);
	const note: Note = { view: viewOf(head.keys.map((k) => VIEW_KEY.exec(k)?.[2]).find((v) => v !== undefined) ?? ""), title: "", items: [], said: [] };
	/** Headings above the line that is read, by level. */
	let heads: { level: number; item: Item }[] = [];
	/** List lines above it, by indent. */
	let list: { indent: number; item: Item }[] = [];
	let last: { item: Item; indent: number } | null = null;
	let said = false;
	let fence = false;
	const under = () => (heads.length ? heads[heads.length - 1].item.children : note.items);

	for (const raw of lines.slice(head.from)) {
		const line = raw.trim();
		if (/^(```|~~~)/.test(line)) {
			fence = !fence;
			continue;
		}
		const h = fence ? null : HEAD.exec(raw);
		if (h) {
			const level = h[1].length;
			const words = h[2].trim();
			list = [];
			last = null;
			if (level <= 2) said = false;
			if (words.replace(/[\s:「」"]/g, "") === SAID.replace(/\s/g, "")) {
				said = true;
				continue;
			}
			if (said) {
				note.said.push(words);
				continue;
			}
			if (level === 1 && !note.title) {
				note.title = words;
				heads = [];
				continue;
			}
			heads = heads.filter((x) => x.level < level);
			const item: Item = { text: words, children: [] };
			under().push(item);
			heads.push({ level, item });
			continue;
		}
		if (said) {
			const words = line.replace(/^>\s?/, "");
			if (words) note.said.push(MARK.exec(words)?.[2] ?? words);
			continue;
		}
		if (!line) {
			last = null;
			continue;
		}
		if (/^([-*_])(\s*\1){2,}$/.test(line) || /^<!--.*-->$/.test(line)) continue;
		const indent = width(/^\s*/.exec(raw)![0]);
		const m = MARK.exec(line);
		if (m) {
			const box = /^\[([ xX])\]\s*(.*)$/.exec(m[2] ?? "");
			const item: Item = { text: (box ? box[2] : m[2] ?? "").trim(), children: [] };
			if (box && box[1] !== " ") item.done = true;
			while (list.length && list[list.length - 1].indent >= indent) list.pop();
			(list.length ? list[list.length - 1].item.children : under()).push(item);
			list.push({ indent, item });
			last = { item, indent };
			continue;
		}
		// a line that goes on under its list line
		if (last && indent > last.indent) {
			last.item.text = `${last.item.text}\n${line}`.trim();
			continue;
		}
		const item: Item = { text: line.replace(/^>\s?/, ""), plain: true, children: [] };
		if (!item.text) continue;
		list = [];
		under().push(item);
		last = { item, indent };
	}
	note.items = tidy(note.items);
	note.title ||= NO_TITLE;
	return note;
}
/** A list line without words yet (it is being written) is left out unless something hangs on it. */
const tidy = (items: Item[]): Item[] =>
	items.flatMap((i) => {
		const children = tidy(i.children);
		return i.text || children.length ? [{ ...i, text: i.text || "…", children }] : [];
	});

export const count = (items: readonly Item[]): number => items.reduce((n, i) => n + 1 + count(i.children), 0);
export const isEmpty = (text: string | null): boolean => {
	if (!text?.trim()) return true;
	const n = readNote(text);
	return !n.items.length && !n.said.length;
};

/** The words of the file without the block at the top: what counts as a version. */
export function bodyOf(text: string): string {
	const lines = split(text);
	return lines.slice(headOf(lines).from).join("\n").trim();
}

/** Put a key into the block at the top; the rest of the file stays as it is. */
function setKey(text: string, key: RegExp, name: string, value: string): string {
	const lines = split(text);
	const head = headOf(lines);
	if (!head.keys.length && !head.closed) return `---\n${name}: ${value}\n---\n${lines.slice(head.from).join("\n").replace(/^\n+/, "")}`;
	let found = false;
	const keys = head.keys.filter((k) => k.trim()).flatMap((k) => (key.test(k) ? (found ? [] : ((found = true), [`${name}: ${value}`])) : [k]));
	if (!found) keys.push(`${name}: ${value}`);
	return ["---", ...keys, "---", ...lines.slice(head.from)].join("\n");
}
const two = (n: number) => String(n).padStart(2, "0");
export const dayOf = (d: Date) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
export const stampOf = (d: Date) => `${dayOf(d)} ${two(d.getHours())}:${two(d.getMinutes())}`;
export const setView = (text: string, view: View): string => setKey(text, VIEW_KEY, "view", view);
export const touch = (text: string, now: Date): string => setKey(text, /^\s*updated\s*:/, "updated", stampOf(now));
/**
 * `kept: 2026-01-05 제목.md | 1a2b3c…` in the block at the top: the file in 보관 that the running note goes on
 * from, and the mark of the words that were in that file then.
 */
export interface Link {
	name: string;
	mark: string;
}
const LINK_KEY = /^\s*kept\s*:\s*(.*)$/;
export function linkOf(text: string | null): Link | null {
	const v = headOf(split(text ?? "")).keys.map((k) => LINK_KEY.exec(k)?.[1]).find((x) => x !== undefined);
	const m = /^(.+\.md)\s*\|\s*([0-9a-f]{16})\s*$/.exec(v ?? "");
	return m ? { name: m[1].trim(), mark: m[2] } : null;
}
export function setLink(text: string, link: Link | null): string {
	if (link) return setKey(text, LINK_KEY, "kept", `${link.name} | ${link.mark}`);
	const lines = split(text);
	const head = headOf(lines);
	if (!head.keys.some((k) => LINK_KEY.test(k))) return text;
	return ["---", ...head.keys.filter((k) => !LINK_KEY.test(k)), "---", ...lines.slice(head.from)].join("\n");
}
/** Two texts are the same note, now and before: the same title, or enough of the same thoughts under another one. */
export function sameNote(a: string, b: string): boolean {
	const [x, y] = [readNote(a), readNote(b)];
	if (x.title === y.title && x.title !== NO_TITLE) return true;
	const words = (n: Note): Set<string> => {
		const out = new Set(n.said);
		const walk = (l: readonly Item[]): void => l.forEach((i) => (out.add(i.text), walk(i.children)));
		walk(n.items);
		return out;
	};
	const [p, q] = [words(x), words(y)];
	const both = [...p].filter((w) => q.has(w)).length;
	return both > 0 && both * 3 >= Math.min(p.size, q.size);
}

/** An older body under the block that is there now: going back does not turn the view. */
export function withBody(text: string, body: string, now: Date): string {
	const lines = split(setView(text, readNote(text).view));
	return touch(`${lines.slice(0, headOf(lines).from).join("\n")}\n${body}\n`, now);
}
export const freshNote = (title: string, view: View, now: Date): string => `---\nview: ${view}\nupdated: ${stampOf(now)}\n---\n# ${title.replace(/\s+/g, " ").trim() || NO_TITLE}\n`;

/** `보관/2026-01-05 제목.md` */
export function keepName(text: string, now: Date, n = 1): string {
	const title = readNote(text).title.normalize("NFC").replace(/[\\/:*?"<>|#^[\]\u0000-\u001f]/g, " ").replace(/\s+/g, " ").replace(/^[. ]+|[. ]+$/g, "");
	return `${dayOf(now)} ${[...(title || NO_TITLE)].slice(0, 50).join("").trim()}${n > 1 ? ` (${n})` : ""}.md`;
}
