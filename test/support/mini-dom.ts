import type { PageNode } from "../../src/morning/aladin.ts";

/** Enough of a parsed page for the book parsers, from the short HTML the tests make up (Node has no DOMParser). */
class Node_ implements PageNode {
	readonly tag: string;
	readonly attrs: Record<string, string>;
	readonly kids: (Node_ | string)[] = [];
	constructor(tag: string, attrs: Record<string, string> = {}) {
		this.tag = tag;
		this.attrs = attrs;
	}
	get textContent(): string {
		return this.kids.map((k) => (typeof k === "string" ? k : k.textContent)).join("");
	}
	getAttribute(name: string): string | null {
		return this.attrs[name.toLowerCase()] ?? null;
	}
	querySelectorAll(selector: string): Node_[] {
		const m = /^([a-z]*)(?:\.([\w-]+))?(?:\[([\w-]+)="([^"]*)"\])?$/i.exec(selector);
		if (!m) throw new Error(`selector the test page cannot do: ${selector}`);
		const [, tag, cls, attr, value] = m;
		const is = (n: Node_) => (!tag || n.tag === tag) && (!cls || (n.attrs.class ?? "").split(/\s+/).includes(cls)) && (!attr || n.attrs[attr] === value);
		return this.kids.flatMap((k) => (typeof k === "string" ? [] : [...(is(k) ? [k] : []), ...k.querySelectorAll(selector)]));
	}
	querySelector(selector: string): Node_ | null {
		return this.querySelectorAll(selector)[0] ?? null;
	}
}

const VOID = new Set(["img", "input", "meta", "br", "link"]);
const plain = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

export function miniPage(html: string): PageNode {
	const root = new Node_("#root");
	const open = [root];
	for (const [part] of html.matchAll(/<[^>]*>|[^<]+/g)) {
		const top = open[open.length - 1];
		if (part.startsWith("</")) {
			const at = open.map((n) => n.tag).lastIndexOf(part.slice(2, -1).trim().toLowerCase());
			if (at > 0) open.length = at;
		} else if (part.startsWith("<")) {
			const tag = /^<([a-z0-9]+)/i.exec(part)?.[1].toLowerCase();
			if (!tag) continue;
			const attrs = Object.fromEntries([...part.matchAll(/([\w-]+)="([^"]*)"/g)].map((a) => [a[1].toLowerCase(), plain(a[2])]));
			const node = new Node_(tag, attrs);
			top.kids.push(node);
			if (!VOID.has(tag)) open.push(node);
		} else top.kids.push(plain(part));
	}
	return root;
}
