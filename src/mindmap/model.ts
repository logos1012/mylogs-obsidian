/**
 * 마인드맵 — a markdown file whose outline is the map (pure, unit-tested).
 *
 *   ---
 *   type: mindmap
 *   layout: side            side (양쪽) · right (오른쪽) · left (왼쪽) · down (아래)
 *   collapsed: ["0", "0/2"] folded nodes, by child-index path from the center
 *   colors: {"1": "#e8a33d"} branch colors, by path
 *   ---
 *   # 중심 주제
 *   - 가지
 *   	- 하위 가지
 *   	  이어지는 줄 (여러 줄 노드)
 *
 * Text before the `#` heading and after the list is kept as it is.
 */

import { parseFrontmatterText, valueToString } from "../pinboard/model.ts";
import { yamlScalar } from "../projects/ops.ts";
import { toIsoDate } from "../parser.ts";

export type Layout = "side" | "right" | "left" | "down";
export const LAYOUTS: Layout[] = ["side", "right", "left", "down"];

export interface MNode {
	topic: string;
	children: MNode[];
	collapsed?: boolean;
	color?: string;
}

export interface MindmapDoc {
	root: MNode;
	layout: Layout;
	/** Frontmatter block with the `---` lines ("" when none). */
	head: string;
	/** Text between the frontmatter and the `#` heading. */
	before: string;
	/** Text after the outline. */
	after: string;
	/** The center came from a `#` heading (else the file name stands in and no heading is written). */
	hasHeading: boolean;
}

const LIST_RE = /^(\s*)[-*+](?:\s+(.*))?$/;

function splitHead(text: string): { head: string; body: string } {
	const t = text.replace(/\r\n/g, "\n");
	if (!t.startsWith("---\n")) return { head: "", body: t };
	const end = t.indexOf("\n---", 4);
	if (end < 0) return { head: "", body: t };
	const close = t.indexOf("\n", end + 4);
	const cut = close < 0 ? t.length : close + 1;
	return { head: t.slice(0, cut), body: t.slice(cut) };
}

function parseJsonish<T>(v: unknown, fallback: T): T {
	if (v && typeof v === "object") return v as T;
	const s = valueToString(v).trim();
	if (!s) return fallback;
	try {
		return JSON.parse(s) as T;
	} catch {
		return fallback;
	}
}

export function parseMindmap(text: string, fallbackTitle = "중심 주제"): MindmapDoc {
	const { head, body } = splitHead(text);
	const { data } = parseFrontmatterText(text);
	const layoutV = valueToString(data["layout"]).trim() as Layout;
	const layout = LAYOUTS.includes(layoutV) ? layoutV : "side";
	const collapsedRaw = data["collapsed"];
	const collapsed = new Set((Array.isArray(collapsedRaw) ? collapsedRaw : parseJsonish<unknown[]>(collapsedRaw, [])).map((x) => valueToString(x)));
	const colors = parseJsonish<Record<string, string>>(data["colors"], {});

	const lines = body.split("\n");
	let i = 0;
	const before: string[] = [];
	let rootTopic = "";
	let hasHeading = false;
	// before the heading / list
	for (; i < lines.length; i++) {
		const h = /^#\s+(.*)$/.exec(lines[i]);
		if (h) {
			rootTopic = h[1].trim();
			hasHeading = true;
			i++;
			break;
		}
		if (LIST_RE.test(lines[i])) break;
		before.push(lines[i]);
	}
	if (!hasHeading && i >= lines.length) {
		// no heading and no list: everything stays "before"
		return { root: { topic: fallbackTitle, children: [] }, layout, head, before: before.join("\n"), after: "", hasHeading: false };
	}
	const root: MNode = { topic: rootTopic || fallbackTitle, children: [] };
	// skip blank lines up to the list
	let j = i;
	while (j < lines.length && !lines[j].trim()) j++;
	const stack: { indent: number; node: MNode }[] = [];
	let last: { node: MNode; indent: number } | null = null;
	let started = false;
	let k = j;
	for (; k < lines.length; k++) {
		const line = lines[k];
		const m = LIST_RE.exec(line);
		if (m) {
			started = true;
			const indent = m[1].replace(/\t/g, "    ").length;
			while (stack.length && stack[stack.length - 1].indent >= indent) stack.pop();
			const node: MNode = { topic: (m[2] ?? "").trim(), children: [] };
			(stack.length ? stack[stack.length - 1].node.children : root.children).push(node);
			stack.push({ indent, node });
			last = { node, indent };
			continue;
		}
		if (!line.trim()) {
			// a blank line ends the outline unless another item follows
			let n = k + 1;
			while (n < lines.length && !lines[n].trim()) n++;
			if (n < lines.length && LIST_RE.test(lines[n])) continue;
			break;
		}
		const ind = line.match(/^\s*/)![0].replace(/\t/g, "    ").length;
		if (started && last && ind > last.indent) {
			last.node.topic += "\n" + line.trim();
			continue;
		}
		break;
	}
	if (!started) k = i; // heading only: keep the rest as "after"
	const after = lines.slice(k).join("\n").replace(/^\n+/, "");
	// collapsed / colors by path
	const walk = (n: MNode, path: string) =>
		n.children.forEach((c, idx) => {
			const p = path ? `${path}/${idx}` : String(idx);
			if (collapsed.has(p)) c.collapsed = true;
			if (typeof colors[p] === "string") c.color = colors[p];
			walk(c, p);
		});
	walk(root, "");
	return { root, layout, head, before: before.join("\n").replace(/\n+$/, ""), after, hasHeading: true };
}

function outline(nodes: MNode[], depth: number, out: string[]): void {
	for (const n of nodes) {
		const pad = "\t".repeat(depth);
		const [first, ...rest] = n.topic.split("\n");
		out.push(`${pad}-${first ? " " + first : ""}`);
		for (const r of rest) out.push(`${pad}  ${r}`);
		outline(n.children, depth + 1, out);
	}
}

/** Paths of folded nodes and branch colors. */
export function nodeState(root: MNode): { collapsed: string[]; colors: Record<string, string> } {
	const collapsed: string[] = [];
	const colors: Record<string, string> = {};
	const walk = (n: MNode, path: string) =>
		n.children.forEach((c, idx) => {
			const p = path ? `${path}/${idx}` : String(idx);
			if (c.collapsed && c.children.length) collapsed.push(p);
			if (c.color) colors[p] = c.color;
			walk(c, p);
		});
	walk(root, "");
	return { collapsed, colors };
}

/** Replace (or add, or remove when `value` is null) one frontmatter key; block values under it go too. */
export function setFmRaw(head: string, key: string, value: string | null): string {
	if (!head) {
		if (value === null) return head;
		head = "---\n---\n";
	}
	const lines = head.replace(/\n$/, "").split("\n");
	const end = lines.lastIndexOf("---");
	const re = new RegExp(`^${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*:`);
	let at = -1;
	for (let i = 1; i < end; i++) if (re.test(lines[i])) at = i;
	if (at >= 0) {
		let stop = at + 1;
		while (stop < end && /^(\s+\S|\s*-\s)/.test(lines[stop])) stop++;
		lines.splice(at, stop - at, ...(value === null ? [] : [`${key}: ${value}`]));
	} else if (value !== null) lines.splice(end, 0, `${key}: ${value}`);
	return lines.join("\n") + "\n";
}

export function serializeMindmap(doc: MindmapDoc, now: Date | null = new Date()): string {
	const st = nodeState(doc.root);
	let head = doc.head || "---\ntype: mindmap\n---\n";
	head = setFmRaw(head, "layout", doc.layout);
	head = setFmRaw(head, "collapsed", st.collapsed.length ? JSON.stringify(st.collapsed) : null);
	head = setFmRaw(head, "colors", Object.keys(st.colors).length ? JSON.stringify(st.colors) : null);
	if (now && /\nupdated\s*:/.test(head)) head = setFmRaw(head, "updated", toIsoDate(now));
	const out: string[] = [];
	if (doc.before.trim()) out.push(doc.before.replace(/\n+$/, ""), "");
	out.push(`# ${doc.root.topic.replace(/\n/g, " ")}`, "");
	const items: string[] = [];
	outline(doc.root.children, 0, items);
	if (items.length) out.push(...items, "");
	if (doc.after.trim()) out.push(doc.after.replace(/\s+$/, ""), "");
	return head + out.join("\n").replace(/\n{3,}/g, "\n\n");
}

export function newMindmapText(title: string, now: Date, layout: Layout = "side"): string {
	return `---\ntype: mindmap\nlayout: ${layout}\ncreated: ${toIsoDate(now)}\nupdated: ${toIsoDate(now)}\n---\n# ${title.trim() || "중심 주제"}\n\n`;
}

export function countNodes(root: MNode): number {
	return root.children.reduce((n, c) => n + 1 + countNodes(c), 0);
}

/** First-level branch topics (for cards). */
export function branchTopics(root: MNode, max = 6): string[] {
	return root.children.slice(0, max).map((c) => c.topic.split("\n")[0]);
}

export function isMindmapText(text: string): boolean {
	const { data } = parseFrontmatterText(text);
	return valueToString(data["type"]).trim() === "mindmap";
}

// ───────────────────────── Mind Elixir data ─────────────────────────

export interface MeNode {
	id: string;
	topic: string;
	children?: MeNode[];
	expanded?: boolean;
	branchColor?: string;
	root?: boolean;
}

export const LAYOUT_DIRECTION: Record<Layout, 0 | 1 | 2 | 3> = { left: 0, right: 1, side: 2, down: 3 };

export function toMe(root: MNode): MeNode {
	let n = 0;
	const conv = (x: MNode, isRoot = false): MeNode => {
		const o: MeNode = { id: isRoot ? "root" : `n${++n}`, topic: x.topic, children: x.children.map((c) => conv(c)) };
		if (isRoot) o.root = true;
		if (x.collapsed && x.children.length) o.expanded = false;
		if (x.color) o.branchColor = x.color;
		return o;
	};
	return conv(root, true);
}

export function fromMe(n: MeNode): MNode {
	const o: MNode = { topic: (n.topic ?? "").replace(/\r/g, "").trim(), children: (n.children ?? []).map(fromMe) };
	if (n.expanded === false && o.children.length) o.collapsed = true;
	if (n.branchColor) o.color = n.branchColor;
	return o;
}

/** `yamlScalar` re-export for callers that write titles. */
export { yamlScalar };
