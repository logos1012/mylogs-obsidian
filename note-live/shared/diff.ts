/** What changed between two readings of the note: a thought keeps its id, so the screen can move it instead of drawing anew (pure). */

import type { Item } from "./outline.ts";

export type Change = "new" | "edited" | "moved";
export interface Node {
	id: number;
	text: string;
	plain?: boolean;
	done?: boolean;
	change?: Change;
	children: Node[];
}
export interface Counts {
	added: number;
	edited: number;
	moved: number;
	gone: number;
}

interface Flat {
	path: string;
	text: string;
	parent: number;
	at: number;
}
const pairs = (s: string) => {
	const t = s.replace(/\s+/g, "");
	const out = new Map<string, number>();
	for (let i = 0; i < Math.max(1, t.length - 1); i++) out.set(t.slice(i, i + 2), (out.get(t.slice(i, i + 2)) ?? 0) + 1);
	return out;
};
/** 0…1: how much of the words two lines share. */
export function alike(a: string, b: string): number {
	const x = pairs(a);
	const y = pairs(b);
	let same = 0;
	let all = 0;
	for (const [k, n] of x) same += Math.min(n, y.get(k) ?? 0);
	for (const n of [...x.values(), ...y.values()]) all += n;
	return all ? (2 * same) / all : 1;
}

export function follow(before: readonly Node[], items: readonly Item[], newId: () => number): { nodes: Node[]; counts: Counts } {
	const old: (Flat & { node: Node; used: boolean })[] = [];
	const flatOld = (ns: readonly Node[], path: string, parent: number) =>
		ns.forEach((n, at) => {
			old.push({ path: `${path}\n${n.text}`, text: n.text, parent, at, node: n, used: false });
			flatOld(n.children, `${path}\n${n.text}`, n.id);
		});
	flatOld(before, "", 0);
	const now: (Flat & { item: Item; up: number; id: number; change?: Change })[] = [];
	const flatNew = (is: readonly Item[], path: string, up: number) =>
		is.forEach((item, at) => {
			const me = now.push({ path: `${path}\n${item.text}`, text: item.text, parent: 0, at, item, up, id: 0 }) - 1;
			flatNew(item.children, `${path}\n${item.text}`, me);
		});
	flatNew(items, "", -1);

	const byPath = new Map<string, typeof old>();
	const byText = new Map<string, typeof old>();
	for (const o of old) {
		byPath.set(o.path, [...(byPath.get(o.path) ?? []), o]);
		byText.set(o.text, [...(byText.get(o.text) ?? []), o]);
	}
	const take = (n: (typeof now)[number], o: (typeof old)[number]) => {
		o.used = true;
		n.id = o.node.id;
	};
	// the same words in the same place, then the same words elsewhere
	for (const n of now) {
		const o = byPath.get(n.path)?.find((x) => !x.used);
		if (o) take(n, o);
	}
	const parentOf = (n: (typeof now)[number]) => (n.up < 0 ? 0 : now[n.up].id);
	for (const n of now) {
		if (n.id) continue;
		const o = byText.get(n.text)?.find((x) => !x.used);
		if (o) take(n, o);
	}
	// other words where a line went away: the same thought, said better
	for (const n of now) {
		if (n.id) continue;
		const near = old.filter((o) => !o.used && o.parent === parentOf(n)).map((o) => ({ o, s: alike(o.text, n.text) + (o.at === n.at ? 0.15 : 0) }));
		const best = near.sort((a, b) => b.s - a.s)[0];
		if (best && best.s >= 0.35) {
			take(n, best.o);
			n.change = "edited";
		}
	}
	for (const n of now) {
		if (!n.id) {
			n.id = newId();
			n.change = "new";
		}
	}
	const was = new Map(old.map((o) => [o.node.id, o]));
	const moved = new Set<number>();
	for (const n of now) {
		const o = was.get(n.id);
		if (o && !n.change && o.parent !== parentOf(n)) n.change = "moved";
		else if (o && !n.change && !!o.node.done !== !!n.item.done) n.change = "edited";
		if (n.change === "moved") moved.add(n.id);
	}
	let i = 0;
	const build = (is: readonly Item[]): Node[] =>
		is.map((item) => {
			const n = now[i++];
			const node: Node = { id: n.id, text: item.text, children: [] };
			if (item.plain) node.plain = true;
			if (item.done) node.done = true;
			if (n.change) node.change = n.change;
			node.children = build(item.children);
			return node;
		});
	const nodes = build(items);
	const of = (c: Change) => now.filter((n) => n.change === c).length;
	return { nodes, counts: { added: of("new"), edited: of("edited"), moved: moved.size, gone: old.filter((o) => !o.used).length } };
}

export function sayCounts(c: Counts): string {
	return [c.added && `${c.added}개 더함`, c.edited && `${c.edited}개 고침`, c.moved && `${c.moved}개 옮김`, c.gone && `${c.gone}개 뺌`].filter(Boolean).join(" · ");
}
