/**
 * Study 스튜디오: 소스에서 만든 학습 자료(플래시카드 · 퀴즈 · 브리핑)와 마인드맵.
 * 자료는 노트북의 `03 스튜디오/`에 마크다운으로 남는다(루미가 \`study_studio_write\`로 쓰고, 화면이 읽어서 보여 준다).
 * 이 파일은 그 형식을 만들고 읽는다. Obsidian에 의존하지 않는다(테스트 가능).
 *
 *   카드     - **Q.** 질문
 *              **A.** 답 [[노트#^앵커|라벨]]
 *   퀴즈     ### 1. 질문
 *            - [ ] 보기      - [x] 정답
 *            > 해설 [[노트#^앵커|라벨]]
 *   브리핑   일반 마크다운
 */

import { type MapNode, SOURCES_DIR, safeName, splitFrontmatter } from "./model.ts";
import { type StudyFs, freePath, join } from "./store.ts";

export const STUDIO_DIR = "03 스튜디오";
export type StudioKind = "cards" | "quiz" | "brief";
export const KIND_LABEL: Record<StudioKind, string> = { cards: "플래시카드", quiz: "퀴즈", brief: "브리핑" };

export interface Ref {
	note: string;
	id: string;
	label: string;
}

export interface Card {
	q: string;
	a: string;
	refs: Ref[];
}

export interface QuizItem {
	q: string;
	options: string[];
	answer: number;
	why: string;
	refs: Ref[];
}

export interface StudioItem {
	path: string;
	kind: StudioKind;
	title: string;
	source: string;
	created: string;
	count: number;
}

const REF = /\[\[([^\]|#]*)#\^([A-Za-z0-9-]+)\|([^\]]*)\]\]/g;

export const refText = (r: Ref) => `[[${r.note}#^${r.id}|${r.label}]]`;

/** `[[노트#^앵커|라벨]]` chips at the end of a line. */
export function splitRefs(s: string): { text: string; refs: Ref[] } {
	const refs: Ref[] = [];
	const text = s.replace(REF, (_m, note: string, id: string, label: string) => {
		refs.push({ note, id, label });
		return "";
	});
	return { text: text.replace(/\s+/g, " ").trim(), refs };
}

const oneLine = (s: string) => s.replace(/\[\[|\]\]/g, "").replace(/\s*\n\s*/g, " ").trim();

function head(kind: StudioKind, title: string, source: string, created: string, count: number): string {
	return `---\ntype: study-studio\nkind: ${kind}\nsource: ${JSON.stringify(source)}\ncreated: ${created}\ncount: ${count}\n---\n# ${KIND_LABEL[kind]} · ${title.replace(/\n/g, " ")}\n\n`;
}

export function buildCardsMd(o: { title: string; source: string; created: string; cards: Card[] }): string {
	const body = o.cards.map((c) => `- **Q.** ${oneLine(c.q)}\n  **A.** ${oneLine(c.a)}${c.refs.map((r) => ` ${refText(r)}`).join("")}`);
	return `${head("cards", o.title, o.source, o.created, o.cards.length)}${body.join("\n")}\n`;
}

export function parseCards(text: string): Card[] {
	const lines = splitFrontmatter(text).body.split(/\r?\n/);
	const out: Card[] = [];
	for (let i = 0; i < lines.length; i++) {
		const q = /^-\s+\*\*Q\.\*\*\s*(.*)$/.exec(lines[i]);
		if (!q) continue;
		const a = /^\s+\*\*A\.\*\*\s*(.*)$/.exec(lines[i + 1] ?? "");
		if (!a) continue;
		const { text: at, refs } = splitRefs(a[1]);
		out.push({ q: q[1].trim(), a: at, refs });
		i++;
	}
	return out;
}

export function buildQuizMd(o: { title: string; source: string; created: string; items: QuizItem[] }): string {
	const body = o.items.map((it, n) => {
		const opts = it.options.map((t, i) => `- [${i === it.answer ? "x" : " "}] ${oneLine(t)}`);
		return `### ${n + 1}. ${oneLine(it.q)}\n${opts.join("\n")}\n> ${oneLine(it.why)}${it.refs.map((r) => ` ${refText(r)}`).join("")}`;
	});
	return `${head("quiz", o.title, o.source, o.created, o.items.length)}${body.join("\n\n")}\n`;
}

export function parseQuiz(text: string): QuizItem[] {
	const lines = splitFrontmatter(text).body.split(/\r?\n/);
	const out: QuizItem[] = [];
	let cur: QuizItem | null = null;
	for (const l of lines) {
		const h = /^###\s+\d+\.\s*(.*)$/.exec(l);
		if (h) {
			cur = { q: h[1].trim(), options: [], answer: -1, why: "", refs: [] };
			out.push(cur);
			continue;
		}
		if (!cur) continue;
		const o = /^-\s+\[([ xX])\]\s*(.*)$/.exec(l);
		if (o) {
			if (o[1] !== " ") cur.answer = cur.options.length;
			cur.options.push(o[2].trim());
			continue;
		}
		const w = /^>\s*(.*)$/.exec(l);
		if (w) {
			const { text: t, refs } = splitRefs(w[1]);
			cur.why = t;
			cur.refs = refs;
		}
	}
	return out.filter((x) => x.options.length >= 2 && x.answer >= 0);
}

export function buildBriefMd(o: { title: string; source: string; created: string; markdown: string }): string {
	return `${head("brief", o.title, o.source, o.created, 1)}${o.markdown.trim()}\n`;
}

export async function listStudio(fs: StudyFs, nb: string): Promise<StudioItem[]> {
	const out: StudioItem[] = [];
	for (const e of await fs.under(join(nb, STUDIO_DIR))) {
		if (e.folder || !e.path.endsWith(".md") || e.fm?.type !== "study-studio") continue;
		const kind = String(e.fm.kind) as StudioKind;
		if (!(kind in KIND_LABEL)) continue;
		const name = e.path.split("/").pop()!.replace(/\.md$/, "");
		out.push({ path: e.path, kind, title: name.replace(/^[^·]+·\s*/, ""), source: String(e.fm.source ?? ""), created: String(e.fm.created ?? ""), count: Number(e.fm.count) || 0 });
	}
	return out.sort((a, b) => b.created.localeCompare(a.created) || a.title.localeCompare(b.title, "ko"));
}

export async function writeStudio(fs: StudyFs, nb: string, kind: StudioKind, title: string, text: string): Promise<string> {
	const dir = join(nb, STUDIO_DIR);
	if (!fs.exists(dir)) await fs.mkdir(dir);
	const path = freePath(fs, dir, `${KIND_LABEL[kind]} · ${safeName(title, 60)}`, ".md");
	await fs.write(path, text);
	return path;
}

// ---------------------------------------------------------------------------------------------
// 마인드맵: a left-to-right tree laid out without a library
// ---------------------------------------------------------------------------------------------

export interface MmNode {
	id: string;
	title: string;
	src?: string;
	anchor?: string;
	depth: number;
	/** Index of the top-level branch (colour). */
	branch: number;
	x: number;
	y: number;
	w: number;
	h: number;
	hasKids: boolean;
	collapsed: boolean;
	children: MmNode[];
}

export interface MmLayout {
	root: MmNode;
	nodes: MmNode[];
	edges: [MmNode, MmNode][];
	width: number;
	height: number;
}

const textWidth = (t: string) => [...t].reduce((a, c) => a + (/[\u3131-\uD79D]/.test(c) ? 14 : /[A-Z0-9]/.test(c) ? 10 : 8), 0);

/** Tree → positions. `collapsed` holds ids of nodes whose children are hidden. */
export function layoutMindmap(title: string, nodes: MapNode[], collapsed: Set<string>, o: { colGap?: number; rowGap?: number; maxW?: number } = {}): MmLayout {
	const colGap = o.colGap ?? 56;
	const rowH = o.rowGap ?? 38;
	const maxW = o.maxW ?? 260;
	const all: MmNode[] = [];
	const build = (n: MapNode, depth: number, branch: number, id: string): MmNode => {
		const m: MmNode = {
			id,
			title: n.title,
			src: n.src,
			anchor: n.anchor,
			depth,
			branch,
			x: 0,
			y: 0,
			w: Math.min(maxW, Math.max(60, textWidth(n.title) + 32)),
			h: 30,
			hasKids: n.children.length > 0,
			collapsed: collapsed.has(id),
			children: [],
		};
		all.push(m);
		if (!m.collapsed) m.children = n.children.map((c, i) => build(c, depth + 1, branch, `${id}/${i}`));
		return m;
	};
	const root: MmNode = { id: "root", title, depth: 0, branch: -1, x: 0, y: 0, w: Math.min(maxW, Math.max(90, textWidth(title) + 40)), h: 40, hasKids: nodes.length > 0, collapsed: false, children: [] };
	all.push(root);
	root.children = nodes.map((c, i) => build(c, 1, i, `${i}`));
	// column x: the widest node of each depth decides the next column
	const widths: number[] = [];
	for (const n of all) widths[n.depth] = Math.max(widths[n.depth] ?? 0, n.w);
	const colX: number[] = [];
	let x = 0;
	for (let d = 0; d < widths.length; d++) {
		colX[d] = x;
		x += widths[d] + colGap;
	}
	let nextY = 0;
	const place = (n: MmNode) => {
		n.x = colX[n.depth];
		if (!n.children.length) {
			n.y = nextY;
			nextY += rowH;
			return;
		}
		n.children.forEach(place);
		n.y = (n.children[0].y + n.children[n.children.length - 1].y) / 2;
	};
	place(root);
	const edges: [MmNode, MmNode][] = [];
	for (const n of all) for (const c of n.children) edges.push([n, c]);
	const shown = all.filter((n) => n === root || edges.some(([, c]) => c === n));
	return { root, nodes: shown, edges, width: Math.max(...shown.map((n) => n.x + n.w)) + 8, height: Math.max(nextY, 40) };
}

/** The tree to draw: the 지식 체계도, or — when there is none — the sections of one source. */
export function mindmapSource(map: { title: string; nodes: MapNode[] }, doc: { title: string; name: string; sections: { title: string; id: string; items: { md: string; id: string }[] }[] } | null, scope: "map" | "doc", notebookTitle: string): { title: string; nodes: MapNode[] } {
	if (scope === "doc" && doc) {
		return {
			title: doc.title,
			nodes: doc.sections.map((s) => ({ title: s.title, src: doc.name, anchor: s.id, children: [] })),
		};
	}
	return { title: notebookTitle, nodes: map.nodes };
}

export { SOURCES_DIR };
