/**
 * 작품 (long-form work, Scrivener-like) — pure model. No Obsidian imports, unit-tested.
 *
 *   {요소}/02 산출물/작품/{작품}/
 *     {작품}.md                     허브 (type: writing-work). 「## 원고」「## 자료」「## 휴지통」 중첩 목록 = 바인더
 *     원고/{제목}.md                 문서 하나 = 장 · 장면 하나 (type: writing-doc)
 *     자료/                          자료 노트 · 파일
 *     내보내기/                      컴파일한 PDF · md
 *     99 작업실/분량 기록.md          하루 끝 글자 수 (`- YYYY-MM-DD N`)
 *     99 작업실/스냅샷/{문서 id}/     문서의 지난 판
 *
 * A document's 메모 (inspector notes) is kept at the end of its body in an Obsidian comment
 * (`%% 메모 … %%`): hidden when reading, never compiled, travels with the file.
 */

import { parseFrontmatterText, valueToString } from "../../pinboard/model.ts";
import { setFmValue, yamlScalar } from "../../projects/ops.ts";
import { fromIsoDate, toIsoDate } from "../../parser.ts";
import { bodyOfPiece, countChars, safeTitle, stampOf, withPiece } from "../model.ts";

export const WORKS_DIR = "작품";
export const DRAFT_DIR = "원고";
export const RESEARCH_DIR = "자료";
export const EXPORT_DIR = "내보내기";
export const WORKROOM = "99 작업실";
export const LOG_FILE = "99 작업실/분량 기록.md";
export const SNAP_DIR = "99 작업실/스냅샷";

export type Section = "원고" | "자료" | "휴지통";
export const SECTIONS: Section[] = ["원고", "자료", "휴지통"];

export const STATUSES = ["구상", "초고", "퇴고", "완성"] as const;
export type DocStatus = (typeof STATUSES)[number] | "";
export const STATUS_COLOR: Record<string, string> = { 구상: "purple", 초고: "orange", 퇴고: "blue", 완성: "green" };
const LABEL_COLORS = ["red", "orange", "yellow", "green", "cyan", "blue", "purple", "pink"];

/** A stable color for a label name. */
export function labelColor(label: string): string {
	let h = 0;
	for (const ch of label) h = (h * 31 + ch.codePointAt(0)!) >>> 0;
	return LABEL_COLORS[h % LABEL_COLORS.length];
}

// ───────────────────────── binder ─────────────────────────

/** One binder item: a file (by vault path) and the items under it. */
export interface BNode {
	path: string;
	children: BNode[];
}

export type Binder = Record<Section, BNode[]>;

export const emptyBinder = (): Binder => ({ 원고: [], 자료: [], 휴지통: [] });

/** Parsed list item: the raw link text (before resolution) and its depth. */
export interface RawItem {
	section: Section;
	depth: number;
	link: string;
}

const SECTION_RE = /^##\s+(원고|자료|휴지통)\s*$/;

/** List items under 「## 원고」「## 자료」「## 휴지통」 (wikilinks or markdown links, tab or space indented). */
export function parseBinderItems(text: string): RawItem[] {
	const out: RawItem[] = [];
	let section: Section | null = null;
	let curSection: Section | null = null;
	let indents: number[] = [];
	let inFm = false;
	text.replace(/\r\n/g, "\n")
		.split("\n")
		.forEach((line, i) => {
			if (i === 0 && line.trim() === "---") {
				inFm = true;
				return;
			}
			if (inFm) {
				if (line.trim() === "---") inFm = false;
				return;
			}
			const h = SECTION_RE.exec(line);
			if (h) {
				section = h[1] as Section;
				return;
			}
			if (/^#{1,6}\s/.test(line)) {
				section = null;
				return;
			}
			if (!section) return;
			const m = /^(\s*)[-*+]\s+(.*)$/.exec(line);
			if (!m) return;
			const indent = m[1].replace(/\t/g, "    ").length;
			// depth from relative indentation (works for tabs, 2 or 4 spaces)
			if (curSection !== section) {
				indents = [];
				curSection = section;
			}
			while (indents.length && indents[indents.length - 1] >= indent) indents.pop();
			const depth = indents.length;
			indents.push(indent);
			const wl = /\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]/.exec(m[2]);
			const ml = /\[[^\]]*\]\(([^)]+)\)/.exec(m[2]);
			const link = wl ? wl[1].trim() : ml ? decodeURIComponent(ml[1].trim().replace(/^<|>$/g, "")) : "";
			if (link) out.push({ section, depth, link });
		});
	return out;
}

/** Build trees from parsed items; `resolve` turns a link into a vault path (null = drop it). */
export function buildBinder(items: RawItem[], resolve: (link: string) => string | null): Binder {
	const b = emptyBinder();
	const seen = new Set<string>();
	const stacks: Record<Section, BNode[]> = { 원고: [], 자료: [], 휴지통: [] };
	for (const it of items) {
		const path = resolve(it.link);
		if (!path || seen.has(path)) continue;
		seen.add(path);
		const node: BNode = { path, children: [] };
		const stack = stacks[it.section];
		const depth = Math.min(it.depth, stack.length);
		stack.length = depth;
		if (depth === 0) b[it.section].push(node);
		else stack[depth - 1].children.push(node);
		stack.push(node);
	}
	return b;
}

/** Every path in the binder. */
export function binderPaths(b: Binder): Set<string> {
	const s = new Set<string>();
	const walk = (ns: BNode[]) => ns.forEach((n) => (s.add(n.path), walk(n.children)));
	for (const sec of SECTIONS) walk(b[sec]);
	return s;
}

/** Add files that are not in the binder yet to the end of a section (files dropped in by hand). */
export function adoptLoose(b: Binder, section: Section, paths: string[]): boolean {
	const have = binderPaths(b);
	let changed = false;
	for (const p of paths)
		if (!have.has(p)) {
			b[section].push({ path: p, children: [] });
			changed = true;
		}
	return changed;
}

/** Drop items whose file is gone. */
export function pruneMissing(b: Binder, exists: (path: string) => boolean): boolean {
	let changed = false;
	const walk = (ns: BNode[]): BNode[] =>
		ns.flatMap((n) => {
			if (!exists(n.path)) {
				changed = true;
				return walk(n.children);
			}
			n.children = walk(n.children);
			return [n];
		});
	for (const s of SECTIONS) b[s] = walk(b[s]);
	return changed;
}

/** The binder sections as markdown (tabs), with `link(path)` giving each item's link. */
export function binderMarkdown(b: Binder, link: (path: string) => string): Record<Section, string> {
	const out = {} as Record<Section, string>;
	for (const s of SECTIONS) {
		const lines: string[] = [];
		const walk = (ns: BNode[], d: number) => ns.forEach((n) => (lines.push(`${"\t".repeat(d)}- ${link(n.path)}`), walk(n.children, d + 1)));
		walk(b[s], 0);
		out[s] = lines.join("\n");
	}
	return out;
}

/** Replace the three section bodies in the hub text (missing sections are added at the end). Other text stays. */
export function writeBinder(text: string, md: Record<Section, string>): string {
	const lines = text.replace(/\r\n/g, "\n").split("\n");
	const out: string[] = [];
	const done = new Set<Section>();
	let i = 0;
	if (lines[0]?.trim() === "---") {
		out.push(lines[0]);
		i = 1;
		for (; i < lines.length; i++) {
			out.push(lines[i]);
			if (lines[i].trim() === "---") {
				i++;
				break;
			}
		}
	}
	for (; i < lines.length; i++) {
		const h = SECTION_RE.exec(lines[i]);
		if (!h) {
			out.push(lines[i]);
			continue;
		}
		const sec = h[1] as Section;
		out.push(lines[i]);
		if (md[sec]) out.push(md[sec]);
		done.add(sec);
		// skip the old list (until the next heading), keep one blank line
		let j = i + 1;
		while (j < lines.length && !/^#{1,6}\s/.test(lines[j])) j++;
		out.push("");
		i = j - 1;
	}
	let res = out.join("\n").replace(/\n{3,}/g, "\n\n");
	for (const s of SECTIONS)
		if (!done.has(s)) {
			res = res.replace(/\s*$/, "\n\n");
			res += `## ${s}\n${md[s] ? md[s] + "\n" : ""}`;
		}
	return res.replace(/\s*$/, "\n");
}

export interface Loc {
	section: Section;
	/** Parent path, or null for the section root. */
	parent: string | null;
	index: number;
}

/** Where a path sits. */
export function locate(b: Binder, path: string): (Loc & { node: BNode; siblings: BNode[] }) | null {
	for (const section of SECTIONS) {
		const walk = (ns: BNode[], parent: string | null): (Loc & { node: BNode; siblings: BNode[] }) | null => {
			for (let i = 0; i < ns.length; i++) {
				if (ns[i].path === path) return { section, parent, index: i, node: ns[i], siblings: ns };
				const r = walk(ns[i].children, ns[i].path);
				if (r) return r;
			}
			return null;
		};
		const r = walk(b[section], null);
		if (r) return r;
	}
	return null;
}

function childList(b: Binder, section: Section, parent: string | null): BNode[] | null {
	if (parent === null) return b[section];
	const l = locate(b, parent);
	return l ? l.node.children : null;
}

function contains(n: BNode, path: string): boolean {
	return n.path === path || n.children.some((c) => contains(c, path));
}

/** Move `path` (with its children) to `to`. Returns false when impossible (into itself). */
export function moveNode(b: Binder, path: string, to: Loc): boolean {
	const from = locate(b, path);
	if (!from) return false;
	if (to.parent && contains(from.node, to.parent)) return false;
	const dest = childList(b, to.section, to.parent);
	if (!dest) return false;
	from.siblings.splice(from.index, 1);
	let idx = to.index;
	if (dest === from.siblings && from.index < idx) idx--;
	dest.splice(Math.max(0, Math.min(idx, dest.length)), 0, from.node);
	return true;
}

/** Insert a new item. */
export function insertNode(b: Binder, path: string, to: Loc): boolean {
	const dest = childList(b, to.section, to.parent);
	if (!dest) return false;
	dest.splice(Math.max(0, Math.min(to.index, dest.length)), 0, { path, children: [] });
	return true;
}

/** Remove an item; its children move up into its place. */
export function removeNode(b: Binder, path: string): boolean {
	const l = locate(b, path);
	if (!l) return false;
	l.siblings.splice(l.index, 1, ...l.node.children);
	return true;
}

export interface FlatItem {
	path: string;
	depth: number;
	hasChildren: boolean;
}

/** Items in reading order with depth. */
export function flatten(ns: BNode[], depth = 0, out: FlatItem[] = []): FlatItem[] {
	for (const n of ns) {
		out.push({ path: n.path, depth, hasChildren: n.children.length > 0 });
		flatten(n.children, depth + 1, out);
	}
	return out;
}

// ───────────────────────── documents ─────────────────────────

export interface WorkDoc {
	path: string;
	name: string;
	id: string;
	/** Display title (frontmatter title, else the file name). */
	title: string;
	/** Frontmatter title as written ("" when none). */
	rawTitle: string;
	synopsis: string;
	status: DocStatus;
	label: string;
	keywords: string[];
	target: number;
	compile: boolean;
	created: string;
	updated: string;
	/** Text without the 메모 block. */
	body: string;
	notes: string;
	chars: number;
	isMarkdown: boolean;
	/** A `type: mindmap` note (src/mindmap): shown as a live map, never compiled or counted. */
	isMindmap?: boolean;
}

const NOTES_RE = /\n*%%\s*메모\s*\n([\s\S]*?)\n?%%\s*$/;

/** Body text and the 메모 block at its end. */
export function splitNotes(body: string): { body: string; notes: string } {
	const m = NOTES_RE.exec(body);
	if (!m) return { body, notes: "" };
	return { body: body.slice(0, m.index), notes: m[1].replace(/\s+$/, "") };
}

export function joinNotes(body: string, notes: string): string {
	const b = body.replace(/\s+$/, "");
	const n = notes.replace(/\s+$/, "");
	if (!n) return b;
	return `${b}${b ? "\n\n" : ""}%% 메모\n${n}\n%%`;
}

function listOf(v: unknown): string[] {
	if (Array.isArray(v)) return v.map((x) => valueToString(x).trim()).filter(Boolean);
	const s = valueToString(v).trim();
	return s ? s.split(/\s*,\s*/).filter(Boolean) : [];
}

export function parseDoc(path: string, name: string, text: string): WorkDoc {
	const { data } = parseFrontmatterText(text);
	const raw = bodyOfPiece(text);
	const { body, notes } = splitNotes(raw);
	const created = valueToString(data["created"]);
	const status = valueToString(data["status"]).trim();
	const compileV = data["compile"];
	const target = Number(valueToString(data["target"]).replace(/[^\d]/g, ""));
	return {
		path,
		name,
		id: valueToString(data["id"]).trim(),
		title: valueToString(data["title"]).trim() || name,
		rawTitle: valueToString(data["title"]).trim(),
		synopsis: valueToString(data["synopsis"]).trim(),
		status: (STATUSES as readonly string[]).includes(status) ? (status as DocStatus) : "",
		label: valueToString(data["label"]).trim(),
		keywords: listOf(data["keywords"]),
		target: isFinite(target) && target > 0 ? target : 0,
		compile: !(compileV === false || valueToString(compileV).trim() === "false"),
		created,
		updated: valueToString(data["updated"]),
		body,
		notes,
		chars: countChars(body),
		isMarkdown: true,
	};
}

/** A file in the binder that is not markdown (PDF, image…). */
export function fileDoc(path: string, name: string): WorkDoc {
	return { path, name, id: "", title: name, rawTitle: "", synopsis: "", status: "", label: "", keywords: [], target: 0, compile: false, created: "", updated: "", body: "", notes: "", chars: 0, isMarkdown: false };
}

/** A mind map note in the binder (title = its center topic, else the file name). */
export function mapDoc(path: string, name: string, center: string): WorkDoc {
	return { ...fileDoc(path, name), title: center.trim() || name, isMindmap: true };
}

/** A short random id for snapshots (`D-` + 6 base36). */
export function newDocId(rand: () => number = Math.random): string {
	let s = "";
	for (let i = 0; i < 6; i++) s += Math.floor(rand() * 36).toString(36);
	return `D-${s}`;
}

export function newDocText(title: string, now: Date, id: string, kind: "doc" | "note" = "doc"): string {
	return [
		"---",
		`type: ${kind === "doc" ? "writing-doc" : "writing-note"}`,
		`id: ${id}`,
		`title: ${title.trim() ? yamlScalar(title.trim()) : '""'}`,
		'synopsis: ""',
		'status: ""',
		'label: ""',
		"keywords: []",
		'target: ""',
		`compile: ${kind === "doc" ? "true" : "false"}`,
		`created: ${stampOf(now)}`,
		`updated: ${toIsoDate(now)}`,
		"---",
		"",
		"",
	].join("\n");
}

/** Save the editor text: body replaced, 메모 kept, `title` and `updated` set. */
export function withDocBody(text: string, body: string, title: string, now: Date): string {
	const { notes } = splitNotes(bodyOfPiece(text));
	return withPiece(text, joinNotes(body, notes), title, now);
}

/** Replace only the 메모 block. */
export function withDocNotes(text: string, notes: string, now: Date): string {
	const { body } = splitNotes(bodyOfPiece(text));
	const { data } = parseFrontmatterText(text);
	return withPiece(text, joinNotes(body, notes), valueToString(data["title"]), now);
}

/** The body the editor compares with (text without 메모). */
export function docBodyOf(text: string): string {
	return splitNotes(bodyOfPiece(text)).body;
}

/** `{제목}` file name (+ ` 2` when taken). */
export function docBaseName(title: string, taken: Iterable<string>): string {
	const base = safeTitle(title);
	const set = new Set([...taken].map((n) => n.toLowerCase()));
	if (!set.has(base.toLowerCase())) return base;
	for (let i = 2; ; i++) if (!set.has(`${base} ${i}`.toLowerCase())) return `${base} ${i}`;
}

// ───────────────────────── work hub ─────────────────────────

export interface WorkMeta {
	path: string;
	folder: string;
	title: string;
	status: string;
	target: number;
	deadline: string;
	session: number;
	author: string;
	created: string;
	updated: string;
	/** Compile settings. */
	pageSize: string;
	font: string;
	fontSize: number;
	lineHeight: number;
	titles: boolean;
	toc: boolean;
}

export const PAGE_SIZES: Record<string, { label: string; size: string | { width: number; height: number } }> = {
	A4: { label: "A4 (210×297)", size: "A4" },
	A5: { label: "A5 (148×210)", size: "A5" },
	신국판: { label: "신국판 (152×225)", size: { width: 5.984, height: 8.858 } },
	B6: { label: "B6 (128×182)", size: { width: 5.039, height: 7.165 } },
};
export const PDF_FONTS: Record<string, { label: string; family: string; google: string }> = {
	명조: { label: "명조 (Noto Serif KR)", family: "'Noto Serif KR', 'Gowun Batang', serif", google: "Noto+Serif+KR:wght@400;700" },
	바탕: { label: "고운 바탕", family: "'Gowun Batang', serif", google: "Gowun+Batang:wght@400;700" },
	고딕: { label: "고딕 (Noto Sans KR)", family: "'Noto Sans KR', sans-serif", google: "Noto+Sans+KR:wght@400;700" },
	손글씨: { label: "펜 손글씨", family: "'Nanum Pen Script', cursive", google: "Nanum+Pen+Script" },
};

const num = (v: unknown, d: number) => {
	const n = Number(valueToString(v).replace(/[^\d.]/g, ""));
	return isFinite(n) && n > 0 ? n : d;
};

export function parseWorkMeta(path: string, text: string): WorkMeta {
	const { data } = parseFrontmatterText(text);
	const folder = path.slice(0, path.lastIndexOf("/"));
	const fname = path.slice(path.lastIndexOf("/") + 1).replace(/\.md$/, "");
	const bool = (k: string, d: boolean) => (data[k] === undefined || valueToString(data[k]) === "" ? d : !(data[k] === false || valueToString(data[k]) === "false"));
	const ps = valueToString(data["compile_page"]).trim();
	const font = valueToString(data["compile_font"]).trim();
	const deadline = valueToString(data["deadline"]).trim();
	return {
		path,
		folder,
		title: valueToString(data["title"]).trim() || fname,
		status: valueToString(data["status"]).trim() || "쓰는 중",
		target: num(data["target"], 0),
		deadline: fromIsoDate(deadline) ? deadline : "",
		session: num(data["session"], 0),
		author: valueToString(data["author"]).trim(),
		created: valueToString(data["created"]),
		updated: valueToString(data["updated"]),
		pageSize: PAGE_SIZES[ps] ? ps : "A5",
		font: PDF_FONTS[font] ? font : "명조",
		fontSize: num(data["compile_size"], 10.5),
		lineHeight: num(data["compile_line"], 1.8),
		titles: bool("compile_titles", true),
		toc: bool("compile_toc", true),
	};
}

export function newWorkText(title: string, now: Date, firstDocLink: string, target = 0, deadline = ""): string {
	return [
		"---",
		"type: writing-work",
		`title: ${yamlScalar(title)}`,
		"status: 쓰는 중",
		`target: ${target > 0 ? target : '""'}`,
		`deadline: ${deadline || '""'}`,
		'session: ""',
		'author: ""',
		`created: ${stampOf(now)}`,
		`updated: ${toIsoDate(now)}`,
		"---",
		`# ${title}`,
		"",
		"## 원고",
		`- ${firstDocLink}`,
		"",
		"## 자료",
		"",
		"## 휴지통",
		"",
	].join("\n");
}

export function setWorkField(text: string, key: string, value: string): string {
	return setFmValue(text, key, value === "" ? '""' : /^\d+(\.\d+)?$/.test(value) || /^\d{4}-\d{2}-\d{2}$/.test(value) || value === "true" || value === "false" ? value : yamlScalar(value));
}

// ───────────────────────── progress ─────────────────────────

export interface LogEntry {
	date: string;
	total: number;
	/** Total at the start of the first logged day (only on the first line). */
	start?: number;
}

export function parseLog(text: string): LogEntry[] {
	const out: LogEntry[] = [];
	for (const line of text.split(/\r?\n/)) {
		const m = /^\s*-\s+(\d{4}-\d{2}-\d{2})\s+([\d,]+)(?:\s*\(start::\s*([\d,]+)\))?/.exec(line);
		if (!m) continue;
		const e: LogEntry = { date: m[1], total: +m[2].replace(/,/g, "") };
		if (m[3]) e.start = +m[3].replace(/,/g, "");
		out.push(e);
	}
	return out.sort((a, b) => a.date.localeCompare(b.date));
}

/** Set today's total (the first time ever, `start` = the total before today's writing). */
export function upsertLog(text: string, date: string, total: number, startIfNew: number): string {
	const entries = parseLog(text);
	const i = entries.findIndex((e) => e.date === date);
	if (i >= 0) entries[i].total = total;
	else entries.push(entries.length ? { date, total } : { date, total, start: startIfNew });
	entries.sort((a, b) => a.date.localeCompare(b.date));
	const head = "# 분량 기록\n\n하루가 끝날 때의 원고 글자 수(공백 제외). 글쓰기 스튜디오가 적는다.\n\n";
	return head + entries.map((e) => `- ${e.date} ${e.total}${e.start !== undefined ? ` (start:: ${e.start})` : ""}`).join("\n") + "\n";
}

/** Characters written today: total now − the total at the end of the last earlier day (or `start`). */
export function writtenToday(entries: LogEntry[], today: string, totalNow: number): number {
	const before = entries.filter((e) => e.date < today);
	const base = before.length ? before[before.length - 1].total : (entries.find((e) => e.date === today)?.start ?? totalNow);
	return Math.max(0, totalNow - base);
}

/** Days from `today` to `deadline`, both counted (0 when past). */
export function daysLeft(today: string, deadline: string): number {
	const a = fromIsoDate(today);
	const b = fromIsoDate(deadline);
	if (!a || !b) return 0;
	return Math.max(0, Math.round((b.getTime() - a.getTime()) / 86400000) + 1);
}

/** Characters a day still needed to reach `target` by `deadline` (0 when done or no deadline). */
export function dailyNeeded(target: number, total: number, today: string, deadline: string, writtenTodaySoFar = 0): number {
	const d = daysLeft(today, deadline);
	if (!target || !d || total >= target) return 0;
	return Math.ceil((target - (total - writtenTodaySoFar)) / d);
}

// ───────────────────────── snapshots ─────────────────────────

/** `YYYY-MM-DD HHmm` (+ ` 이름`). */
export function snapshotName(now: Date, label = ""): string {
	const p = (n: number) => String(n).padStart(2, "0");
	const base = `${toIsoDate(now)} ${p(now.getHours())}${p(now.getMinutes())}`;
	const l = safeTitle(label);
	return label.trim() && l !== "제목 없음" ? `${base} ${l}` : base;
}

export function snapshotText(docTitle: string, body: string, now: Date, label = ""): string {
	return `---\ntype: writing-snapshot\nof: ${yamlScalar(docTitle)}\nat: ${stampOf(now)}\nname: ${label.trim() ? yamlScalar(label.trim()) : '""'}\n---\n\n${body.replace(/\s+$/, "")}\n`;
}

export interface DiffLine {
	type: "same" | "add" | "del";
	text: string;
}

/** Line diff (LCS). Large inputs fall back to "all removed / all added". */
export function lineDiff(a: string, b: string): DiffLine[] {
	const A = a.replace(/\r\n/g, "\n").split("\n");
	const B = b.replace(/\r\n/g, "\n").split("\n");
	const n = A.length;
	const m = B.length;
	if (n * m > 4_000_000) return [...A.map((t) => ({ type: "del" as const, text: t })), ...B.map((t) => ({ type: "add" as const, text: t }))];
	const L: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
	for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = A[i] === B[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
	const out: DiffLine[] = [];
	let i = 0;
	let j = 0;
	while (i < n && j < m) {
		if (A[i] === B[j]) {
			out.push({ type: "same", text: A[i] });
			i++;
			j++;
		} else if (L[i + 1][j] >= L[i][j + 1]) out.push({ type: "del", text: A[i++] });
		else out.push({ type: "add", text: B[j++] });
	}
	while (i < n) out.push({ type: "del", text: A[i++] });
	while (j < m) out.push({ type: "add", text: B[j++] });
	return out;
}

// ───────────────────────── compile ─────────────────────────

export interface CompilePart {
	path: string;
	title: string;
	depth: number;
	body: string;
}

/** Body ready for the manuscript: Obsidian comments (`%% … %%`) removed, outer blank lines trimmed. */
export function cleanForCompile(body: string): string {
	return body
		.replace(/%%[\s\S]*?%%/g, "")
		.replace(/\n{3,}/g, "\n\n")
		.trim();
}

/** The draft in order as parts (documents with `compile: false` are skipped). */
export function compileParts(items: FlatItem[], docs: Map<string, WorkDoc>): CompilePart[] {
	const out: CompilePart[] = [];
	for (const it of items) {
		const d = docs.get(it.path);
		if (!d || !d.isMarkdown || !d.compile) continue;
		out.push({ path: it.path, title: d.title, depth: it.depth, body: cleanForCompile(d.body) });
	}
	return out;
}

/** One markdown manuscript. */
export function compileMarkdown(meta: Pick<WorkMeta, "title" | "author" | "titles">, parts: CompilePart[]): string {
	const lines = [`# ${meta.title}`, ""];
	if (meta.author) lines.push(meta.author, "");
	for (const p of parts) {
		if (meta.titles) lines.push(`${"#".repeat(Math.min(6, p.depth + 2))} ${p.title}`, "");
		const shift = meta.titles ? Math.min(5, p.depth + 2) : 1;
		if (p.body) lines.push(p.body.replace(/^(#{1,6})(?=\s)/gm, (h) => "#".repeat(Math.min(6, h.length + shift))), "");
	}
	return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim() + "\n";
}

/** `{작품} YYYY-MM-DD HHmm` */
export function exportBaseName(title: string, now: Date): string {
	const p = (n: number) => String(n).padStart(2, "0");
	return `${safeTitle(title)} ${toIsoDate(now)} ${p(now.getHours())}${p(now.getMinutes())}`;
}

export function escapeHtml(s: string): string {
	return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

export interface PdfHtmlInput {
	meta: WorkMeta;
	/** Parts with their body already rendered to HTML. */
	parts: { title: string; depth: number; html: string }[];
	date: string;
}

/** The whole book as one HTML page for printing (title page, 차례, chapters on new pages). */
export function bookHtml({ meta, parts, date }: PdfHtmlInput): string {
	const font = PDF_FONTS[meta.font] ?? PDF_FONTS["명조"];
	const toc = meta.toc && meta.titles ? parts.filter((p) => p.depth <= 1) : [];
	const body: string[] = [];
	body.push(`<section class="title-page"><h1>${escapeHtml(meta.title)}</h1>${meta.author ? `<p class="author">${escapeHtml(meta.author)}</p>` : ""}<p class="date">${escapeHtml(date)}</p></section>`);
	if (toc.length) {
		body.push(`<section class="toc"><h2>차례</h2><ol>${toc.map((p) => `<li class="d${p.depth}"><a href="#p${parts.indexOf(p)}">${escapeHtml(p.title)}</a></li>`).join("")}</ol></section>`);
	}
	parts.forEach((p, i) => {
		const tag = `h${Math.min(6, p.depth + 2)}`;
		const cls = p.depth === 0 ? "part chapter" : "part";
		body.push(`<section class="${cls}" id="p${i}">${meta.titles ? `<${tag} class="ptitle">${escapeHtml(p.title)}</${tag}>` : ""}<div class="text">${p.html}</div></section>`);
	});
	return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>${escapeHtml(meta.title)}</title>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=${font.google}&display=swap">
<style>
html, body { margin: 0; padding: 0; }
body { font-family: ${font.family}; font-size: ${meta.fontSize}pt; line-height: ${meta.lineHeight}; color: #1a1a1a; word-break: keep-all; overflow-wrap: break-word; -webkit-print-color-adjust: exact; }
.title-page { padding-top: 32vh; text-align: center; page-break-after: always; }
.title-page h1 { font-size: 2.4em; margin: 0 0 .6em; line-height: 1.3; font-weight: 700; }
.title-page .author { font-size: 1.15em; margin: 0 0 3em; }
.title-page .date { font-size: .85em; color: #777; margin: 0; }
.toc { page-break-after: always; padding-top: 18vh; }
.toc h2 { font-size: 1.3em; text-align: center; margin-bottom: 2em; letter-spacing: .3em; }
.toc ol { list-style: none; padding: 0; margin: 0 auto; max-width: 80%; }
.toc li { padding: .35em 0; border-bottom: 1px dotted #bbb; }
.toc li.d1 { padding-left: 1.5em; font-size: .92em; }
.toc a { color: inherit; text-decoration: none; }
.part.chapter { page-break-before: always; padding-top: 14vh; }
.part.chapter:first-of-type { page-break-before: auto; }
.ptitle { font-weight: 700; line-height: 1.4; margin: 1.6em 0 1em; }
h2.ptitle { font-size: 1.6em; margin: 0 0 2em; text-align: center; }
h3.ptitle { font-size: 1.2em; }
h4.ptitle, h5.ptitle, h6.ptitle { font-size: 1.05em; }
.text p { margin: 0 0 .9em; text-align: justify; }
.text img { max-width: 100%; display: block; margin: 1em auto; }
.text blockquote { margin: 1em 1.5em; color: #444; }
.text hr { border: none; text-align: center; margin: 1.6em 0; }
.text hr::after { content: "* * *"; letter-spacing: .5em; color: #666; }
.text h1, .text h2, .text h3 { font-size: 1.1em; }
</style></head><body>${body.join("\n")}</body></html>`;
}

// ───────────────────────── markdown → HTML (prose) ─────────────────────────

const IMG_EXT = /\.(png|jpe?g|gif|webp|svg|avif|bmp)$/i;

/** Inline markdown of one (already HTML-escaped-free) line. `img(target)` gives a src for `![[x.png]]`. */
export function inlineHtml(s: string, img: (target: string) => string | null): string {
	const slots: string[] = [];
	const keep = (html: string) => `\u0000${slots.push(html) - 1}\u0000`;
	let t = s
		// code first (no formatting inside)
		.replace(/`([^`]+)`/g, (_, c: string) => keep(`<code>${escapeHtml(c)}</code>`))
		// embeds
		.replace(/!\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]*))?\]\]/g, (_, target: string, alt?: string) => {
			const src = IMG_EXT.test(target.trim()) ? img(target.trim()) : null;
			return src ? keep(`<img src="${escapeHtml(src)}" alt="${escapeHtml(alt && !/^\d+(x\d+)?$/.test(alt) ? alt : "")}">`) : "";
		})
		.replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g, (_, alt: string, url: string) => {
			const u = url.replace(/^<|>$/g, "");
			const src = /^(https?:|data:)/.test(u) ? u : IMG_EXT.test(u) ? img(decodeURIComponent(u)) : null;
			return src ? keep(`<img src="${escapeHtml(src)}" alt="${escapeHtml(alt)}">`) : "";
		})
		// links → their text
		.replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, (_, _t: string, a: string) => a)
		.replace(/\[\[([^\]]+)\]\]/g, (_, t: string) => t.replace(/#.*$/, "").split("/").pop() ?? t)
		.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, a: string) => a);
	t = escapeHtml(t)
		.replace(/\*\*\*(.+?)\*\*\*/g, "<strong><em>$1</em></strong>")
		.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
		.replace(/__(.+?)__/g, "<strong>$1</strong>")
		.replace(/(^|[^*])\*(?!\s)(.+?)\*(?!\*)/g, "$1<em>$2</em>")
		.replace(/(^|[^\w])_(?!\s)(.+?)_(?!\w)/g, "$1<em>$2</em>")
		.replace(/~~(.+?)~~/g, "<del>$1</del>")
		.replace(/==(.+?)==/g, "<mark>$1</mark>");
	return t.replace(/\u0000(\d+)\u0000/g, (_, i: string) => slots[+i]);
}

/**
 * Prose markdown to HTML for the book: paragraphs (single line breaks kept), headings, `---`,
 * quotes, lists, bold / italic / strike / highlight, images. Links become their text.
 */
export function mdToHtml(md: string, img: (target: string) => string | null = () => null): string {
	const lines = md.replace(/\r\n/g, "\n").split("\n");
	const out: string[] = [];
	let para: string[] = [];
	let list: { tag: "ul" | "ol"; items: string[] } | null = null;
	let quote: string[] | null = null;
	const flushPara = () => {
		if (para.length) out.push(`<p>${para.map((l) => inlineHtml(l, img)).join("<br>")}</p>`);
		para = [];
	};
	const flushList = () => {
		if (list) out.push(`<${list.tag}>${list.items.map((i) => `<li>${inlineHtml(i, img)}</li>`).join("")}</${list.tag}>`);
		list = null;
	};
	const flushQuote = () => {
		if (quote) out.push(`<blockquote>${mdToHtml(quote.join("\n"), img)}</blockquote>`);
		quote = null;
	};
	const flushAll = () => {
		flushPara();
		flushList();
		flushQuote();
	};
	for (const raw of lines) {
		const line = raw.replace(/\s+$/, "");
		const q = /^>\s?(.*)$/.exec(line);
		if (q) {
			flushPara();
			flushList();
			(quote ??= []).push(q[1]);
			continue;
		}
		if (quote) flushQuote();
		if (!line.trim()) {
			flushPara();
			flushList();
			continue;
		}
		const h = /^(#{1,6})\s+(.*)$/.exec(line);
		if (h) {
			flushAll();
			const n = Math.min(6, h[1].length + 2);
			out.push(`<h${n}>${inlineHtml(h[2], img)}</h${n}>`);
			continue;
		}
		if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
			flushAll();
			out.push("<hr>");
			continue;
		}
		const li = /^\s*(?:([-*+])|(\d+)[.)])\s+(?:\[[ xX>-]\]\s+)?(.*)$/.exec(line);
		if (li) {
			flushPara();
			const tag = li[1] ? "ul" : "ol";
			if (list && list.tag !== tag) flushList();
			(list ??= { tag, items: [] }).items.push(li[3]);
			continue;
		}
		if (list) flushList();
		para.push(line.trim());
	}
	flushAll();
	return out.join("\n");
}
