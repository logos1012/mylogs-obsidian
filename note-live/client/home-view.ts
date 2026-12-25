/** The first screen: every note as a picture. Its own drawn sheet, or a small pencil map of its big branches. */

import type { Card } from "../shared/api.ts";
import { el } from "./dom.ts";

const NS = "http://www.w3.org/2000/svg";
const cut = (s: string, n: number) => {
	const c = [...s.replace(/\*\*|==|`|\[\[|\]\]/g, "").replace(/\s+/g, " ").trim()];
	return c.length > n ? `${c.slice(0, n - 1).join("").trim()}…` : c.join("");
};
function part(tag: string, attrs: Record<string, string | number>, text = ""): SVGElement {
	const e = document.createElementNS(NS, tag);
	for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
	if (text) e.textContent = text;
	return e;
}
/** The branches around the title, left and right by turns; the hand shakes the same way every time. */
function smallMap(c: Card): SVGElement {
	const svg = part("svg", { viewBox: "0 0 300 300", class: "nl-mini", "aria-hidden": "true" });
	let n = 0;
	const seed = [...c.title].reduce((a, x) => a + x.codePointAt(0)!, 7);
	const off = (by: number) => Math.sin(seed + ++n * 78.2) * by;
	const line = (d: string, w = 1.8, o = 1) => svg.append(part("path", { d, fill: "none", stroke: "#3c3c42", "stroke-width": w, "stroke-linecap": "round", opacity: o }));
	const box = (x: number, y: number, w: number, h: number, fill: string) => {
		const at = (by: number) => `M${x + off(by)} ${y + off(by)}L${x + w + off(by)} ${y + off(by)}L${x + w + off(by)} ${y + h + off(by)}L${x + off(by)} ${y + h + off(by)}Z`;
		svg.append(part("path", { d: at(1.5), fill }));
		line(at(2), 1.8);
		line(at(3), 1, 0.5);
	};
	const write = (s: string, x: number, y: number, size: number) => svg.append(part("text", { x, y, "font-size": size, "text-anchor": "middle", fill: "#2c2c30" }, s));
	const rows = Math.ceil(c.branches.length / 2);
	c.branches.forEach((b, i) => {
		const left = i % 2 === 0;
		// above and below the title, never beside it
		const row = Math.floor(i / 2);
		const y = rows === 1 ? 62 : rows === 2 ? [58, 242][row] : [36, 92, 252][row];
		const x = left ? 78 : 222;
		line(`M150 150Q${150 + off(8)} ${y} ${x} ${y}`);
		box(x - 66, y - 18, 132, 36, "#f5f3ec");
		write(cut(b, 9), x, y + 7, 22);
	});
	const title = cut(c.title || "빈 노트", 13);
	const w = Math.min(270, 50 + [...title].length * 17);
	box(150 - w / 2, 127, w, 48, "#ffe48a");
	write(title, 150, 160, 28);
	return svg;
}
const dayOf = (day: string) => {
	const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
	return m ? `${m[1] === String(new Date().getFullYear()) ? "" : `${m[1]}. `}${Number(m[2])}. ${Number(m[3])}.` : "";
};

export class HomeView {
	readonly el = el("div", "nl-home");
	private readonly grid = el("div", "nl-cards");
	private readonly go: (name: string) => void;
	private shown = "";

	constructor(go: (name: string) => void, fresh: () => void) {
		this.go = go;
		const add = el("button", "nl-pic-draw nl-home-new", "+ 새 노트");
		add.addEventListener("click", fresh);
		this.el.append(this.grid, add);
	}
	async refresh(): Promise<void> {
		try {
			const r = await fetch("/api/home");
			if (r.ok) this.show(((await r.json()) as { cards: Card[] }).cards);
		} catch {
			// the line says that the mini is not reached
		}
	}
	private show(cards: Card[]): void {
		const key = JSON.stringify(cards);
		if (key === this.shown) return;
		this.shown = key;
		this.grid.replaceChildren(
			...cards.map((c) => {
				const b = el("button", c.name ? "nl-card" : "nl-card is-now");
				const pic = el("div", "nl-card-pic");
				pic.append(c.picture ? el("img", "", "", { src: `/picture/${c.picture}`, alt: "", loading: "lazy" }) : smallMap(c));
				b.append(pic, el("b", "", cut(c.title || (c.count ? "제목 없는 노트" : "빈 노트"), 40)), el("small", "", [c.name ? "" : "지금 쓰는 노트", dayOf(c.day), c.count ? `생각 ${c.count}개` : ""].filter(Boolean).join(" · ")));
				b.addEventListener("click", () => this.go(c.name));
				return b;
			}),
		);
	}
}
