/** 구조: the thoughts under each other. A thought keeps its element, so nothing jumps when another one changes. */

import type { Node } from "../shared/diff.ts";
import { COLORS, el, words } from "./dom.ts";

interface Row {
	box: HTMLElement;
	line: HTMLElement;
	text: HTMLElement;
	fold: HTMLButtonElement;
	kids: HTMLElement;
	said: string;
}
export class OutlineView {
	readonly el = el("div", "nl-out");
	private readonly list = el("div", "nl-list");
	private readonly saidBox = el("details", "nl-said");
	private readonly more = el("button", "nl-more");
	private readonly rows = new Map<number, Row>();
	private readonly folded: Set<number>;
	private far: number[] = [];

	constructor(folded: Set<number>) {
		this.folded = folded;
		this.more.hidden = true;
		this.more.addEventListener("click", () => {
			const row = this.rows.get(this.far[0]);
			row?.line.scrollIntoView({ block: "center", behavior: "smooth" });
			this.more.hidden = true;
		});
		this.el.append(this.list, this.saidBox);
		this.el.addEventListener("scroll", () => !this.more.hidden && this.look(), { passive: true });
	}
	get chip(): HTMLElement {
		return this.more;
	}

	show(nodes: readonly Node[], said: readonly string[], glow: boolean): void {
		const hold = this.hold();
		const seen = new Set<number>();
		const changed: number[] = [];
		const put = (into: HTMLElement, ns: readonly Node[], depth: number, color: string) => {
			let at = into.firstElementChild;
			ns.forEach((n, i) => {
				const tint = depth ? color : COLORS[i % COLORS.length];
				const row = this.rows.get(n.id) ?? this.make(n.id);
				seen.add(n.id);
				if (row.box === at) at = at.nextElementSibling;
				else into.insertBefore(row.box, at);
				row.box.dataset.depth = String(Math.min(depth, 5));
				row.box.style.setProperty("--tint", tint);
				row.box.classList.toggle("is-plain", !!n.plain);
				row.box.classList.toggle("is-done", !!n.done);
				if (row.said !== n.text) {
					words(row.text, n.text);
					row.said = n.text;
				}
				put(row.kids, n.children, depth + 1, tint);
				row.box.classList.toggle("has-kids", !!n.children.length);
				this.paintFold(row, n.id);
				if (glow && n.change) changed.push(n.id);
			});
			while (at) {
				const next = at.nextElementSibling;
				at.remove();
				at = next;
			}
		};
		put(this.list, nodes, 0, COLORS[0]);
		for (const id of [...this.rows.keys()]) if (!seen.has(id)) this.rows.delete(id);
		this.showSaid(said);
		hold();
		if (glow) this.light(changed);
	}
	private showSaid(said: readonly string[]): void {
		this.saidBox.hidden = !said.length;
		const open = this.saidBox.open;
		this.saidBox.replaceChildren(el("summary", "", `말한 그대로 ${said.length}`), ...said.map((s) => el("p", "", s)));
		this.saidBox.open = open;
	}
	private make(id: number): Row {
		const box = el("div", "nl-item");
		const line = el("div", "nl-line");
		const fold = el("button", "nl-fold", "", { "aria-label": "접기 · 펴기" });
		const text = el("div", "nl-text");
		const kids = el("div", "nl-kids");
		line.append(fold, text);
		box.append(line, kids);
		const row: Row = { box, line, text, fold, kids, said: "" };
		line.addEventListener("click", () => {
			if (!box.classList.contains("has-kids") || String(getSelection() ?? "")) return;
			if (!this.folded.delete(id)) this.folded.add(id);
			this.paintFold(row, id);
		});
		this.rows.set(id, row);
		return row;
	}
	private paintFold(row: Row, id: number): void {
		const shut = this.folded.has(id) && row.box.classList.contains("has-kids");
		row.box.classList.toggle("is-shut", shut);
		row.fold.setAttribute("aria-expanded", String(!shut));
	}
	/** Remember the first thought on the screen, and put it back where it was. */
	private hold(): () => void {
		const top = this.el.getBoundingClientRect().top;
		if (this.el.scrollTop < 4) return () => undefined;
		const on = [...this.rows].map(([id, r]) => ({ id, y: r.line.getBoundingClientRect() })).filter((x) => x.y.height && x.y.bottom > top);
		on.sort((a, b) => a.y.top - b.y.top);
		return () => {
			const kept = on.find((x) => this.rows.get(x.id)?.line.isConnected);
			if (kept) this.el.scrollTop += this.rows.get(kept.id)!.line.getBoundingClientRect().top - kept.y.top;
		};
	}
	private light(ids: number[]): void {
		const shown = new Set<number>();
		for (const id of ids) {
			let box = this.rows.get(id)?.box;
			// folded away: the outermost thought it is folded into shines
			for (let up = box?.parentElement?.closest<HTMLElement>(".nl-item"); up; up = up.parentElement?.closest<HTMLElement>(".nl-item")) if (up.classList.contains("is-shut")) box = up;
			const hit = [...this.rows].find(([, r]) => r.box === box);
			if (!hit) continue;
			shown.add(hit[0]);
			const line = hit[1].line;
			line.classList.remove("is-new");
			void line.offsetWidth;
			line.classList.add("is-new");
			setTimeout(() => line.classList.remove("is-new"), 4200);
		}
		this.far = [...shown];
		this.look();
	}
	/** A changed thought out of sight: a small button says where. */
	private look(): void {
		const b = this.el.getBoundingClientRect();
		const ys = this.far.map((id) => ({ id, r: this.rows.get(id)?.line.getBoundingClientRect() })).filter((x) => x.r?.height);
		const seen = ys.some((x) => x.r!.bottom > b.top + 8 && x.r!.top < b.bottom - 8);
		this.more.hidden = seen || !ys.length;
		if (!this.more.hidden) this.more.textContent = ys[0].r!.top < b.top ? "↑ 바뀐 곳 보기" : "↓ 바뀐 곳 보기";
	}
}
