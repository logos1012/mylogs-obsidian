/** Where the thoughts of the map go (pure). Sizes in, places out; the title is at 0,0 (its middle). */

export interface Box {
	id: number;
	w: number;
	h: number;
	kids: Box[];
}
export interface Place {
	x: number;
	y: number;
	/** -1 = to the left of the title, 1 = to the right. */
	side: -1 | 1;
	depth: number;
}
export interface Link {
	from: number;
	to: number;
	branch: number;
}
export interface Laid {
	at: Map<number, Place>;
	links: Link[];
}
const GAP = 10;
const sum = (ns: number[]) => ns.reduce((a, b) => a + b, 0);

/** Which side each branch is on: where it was, else the lighter side; all anew when it leans too far. */
export function sides(branches: readonly { id: number; h: number }[], was: ReadonlyMap<number, -1 | 1>): Map<number, -1 | 1> {
	const fill = (keep: boolean) => {
		const out = new Map<number, -1 | 1>();
		const load = { l: 0, r: 0 };
		const add = (b: { id: number; h: number }, s: -1 | 1) => {
			out.set(b.id, s);
			if (s < 0) load.l += b.h + 24;
			else load.r += b.h + 24;
		};
		if (keep) for (const b of branches) if (was.has(b.id)) add(b, was.get(b.id)!);
		for (const b of branches) if (!out.has(b.id)) add(b, load.l <= load.r ? -1 : 1);
		return { out, load };
	};
	const a = fill(true);
	const lean = Math.abs(a.load.l - a.load.r);
	const b = fill(false);
	return lean > 220 && lean > Math.abs(b.load.l - b.load.r) * 1.8 ? b.out : a.out;
}

/** Wide screen: every level one step further out. */
export function wide(root: Box, was: ReadonlyMap<number, -1 | 1>): Laid & { side: Map<number, -1 | 1> } {
	const at = new Map<number, Place>([[root.id, { x: 0, y: 0, side: 1, depth: 0 }]]);
	const links: Link[] = [];
	const tall = (b: Box): number => Math.max(b.h, b.kids.length ? sum(b.kids.map(tall)) + GAP * (b.kids.length - 1) : 0);
	const side = sides(root.kids.map((k) => ({ id: k.id, h: tall(k) })), was);
	const put = (b: Box, edge: number, y: number, s: -1 | 1, depth: number, branch: number) => {
		at.set(b.id, { x: edge + (s * b.w) / 2, y, side: s, depth });
		let top = y - (sum(b.kids.map(tall)) + GAP * Math.max(0, b.kids.length - 1)) / 2;
		for (const k of b.kids) {
			const h = tall(k);
			links.push({ from: b.id, to: k.id, branch });
			put(k, edge + s * (b.w + 34), top + h / 2, s, depth + 1, branch);
			top += h + GAP;
		}
	};
	for (const s of [-1, 1] as const) {
		const mine = root.kids.filter((k) => side.get(k.id) === s);
		let top = -(sum(mine.map(tall)) + 22 * Math.max(0, mine.length - 1)) / 2;
		for (const k of mine) {
			const h = tall(k);
			links.push({ from: root.id, to: k.id, branch: k.id });
			put(k, s * (root.w / 2 + 52), top + h / 2, s, 1, k.id);
			top += h + 22;
		}
	}
	return { at, links, side };
}

/** Upright phone: the title in the middle, the branches in two columns above and below it, their thoughts hanging under them. */
export function tall(root: Box, was: ReadonlyMap<number, -1 | 1>): Laid & { side: Map<number, -1 | 1> } {
	const STEP = 16;
	const LANE = 16;
	const at = new Map<number, Place>([[root.id, { x: 0, y: 0, side: 1, depth: 0 }]]);
	const links: Link[] = [];
	const high = (b: Box): number => b.h + sum(b.kids.map((k) => 8 + high(k)));
	const side = sides(root.kids.map((k) => ({ id: k.id, h: high(k) })), was);
	const put = (b: Box, edge: number, top: number, s: -1 | 1, depth: number, branch: number): number => {
		at.set(b.id, { x: edge + (s * b.w) / 2, y: top + b.h / 2, side: s, depth });
		let y = top + b.h;
		for (const k of b.kids) {
			links.push({ from: b.id, to: k.id, branch });
			y = put(k, edge + s * STEP, y + 8, s, depth + 1, branch);
		}
		return y;
	};
	const few = root.kids.length < 3;
	for (const s of [-1, 1] as const) {
		const mine = root.kids.filter((k) => side.get(k.id) === s);
		const hs = mine.map((k) => high(k) + 22);
		const all = sum(hs);
		// above the title goes what fits best in half of the column; a column of one stands below
		let up = 0;
		if (!few && mine.length > 1) for (let i = 1, best = all; i < mine.length; i++) if (Math.abs(all - 2 * sum(hs.slice(0, i))) < best) [best, up] = [Math.abs(all - 2 * sum(hs.slice(0, i))), i];
		let y = -root.h / 2 - 26 - sum(hs.slice(0, up)) + 22;
		mine.forEach((k, i) => {
			if (i === up) y = root.h / 2 + 26;
			links.push({ from: root.id, to: k.id, branch: k.id });
			y = put(k, s * LANE, y, s, 1, k.id) + 22;
		});
	}
	return { at, links, side };
}
