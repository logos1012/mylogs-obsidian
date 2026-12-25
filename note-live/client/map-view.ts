/** 마인드맵: the same thoughts around the title. Drag, pinch, tap to fold. */

import type { Node } from "../shared/diff.ts";
import { COLORS, el, words } from "./dom.ts";
import { type Box, type Laid, type Place, tall, wide } from "./layout.ts";

const ROOT = -1;
const MOVE_MS = 420;
const NS = "http://www.w3.org/2000/svg";
interface Spot {
	box: HTMLElement;
	text: HTMLElement;
	said: string;
	from: Place | null;
	to: Place;
	w: number;
	h: number;
}
/** A line as a hand draws it: gone over twice, neither time quite straight, and the same way every time. */
function byHand(d: string, seed: number): string {
	const off = (i: number, by: number) => (Math.sin(seed * 12.9 + i * 78.2) * by);
	// straight parts get a slight bend
	const bent = d.replace(/([\d.-]+) ([\d.-]+)L([\d.-]+) ([\d.-]+)/g, (_, a, b, x, y) => `${a} ${b}Q${((+a + +x) / 2 + off(9, 2.4)).toFixed(1)} ${((+b + +y) / 2).toFixed(1)} ${x} ${y}`);
	let i = 0;
	return bent + bent.replace(/-?[\d.]+/g, (v) => (+v + off(i++, 1.5)).toFixed(1));
}
export class MapView {
	readonly el = el("div", "nl-map");
	private readonly world = el("div", "nl-world");
	private readonly svg = document.createElementNS(NS, "svg");
	private readonly spots = new Map<number, Spot>();
	private readonly paths = new Map<number, SVGPathElement>();
	private readonly folded: Set<number>;
	private side = new Map<number, -1 | 1>();
	private laid: Laid = { at: new Map(), links: [] };
	private x = 0;
	private y = 0;
	private scale = 1;
	/** The user moved it: it stays where they put it. */
	private own = false;
	private onOwn: () => void = () => undefined;
	private run = 0;
	private nodes: readonly Node[] = [];
	private title = "";
	private upright = true;

	constructor(folded: Set<number>, onOwn: () => void) {
		this.folded = folded;
		this.onOwn = onOwn;
		this.world.append(this.svg);
		this.el.append(this.world);
		this.hands();
		new ResizeObserver(() => {
			if (!this.el.clientWidth) return;
			if (this.upright !== this.isUpright()) this.show(this.title, this.nodes, false);
			else if (!this.own) this.fit(false);
		}).observe(this.el);
	}
	get moved(): boolean {
		return this.own;
	}
	private isUpright = () => this.el.clientWidth < 640 && this.el.clientHeight > this.el.clientWidth * 0.9;

	show(title: string, nodes: readonly Node[], glow: boolean): void {
		this.title = title;
		this.nodes = nodes;
		if (!this.el.clientWidth) return;
		this.upright = this.isUpright();
		this.el.classList.toggle("is-upright", this.upright);
		const seen = new Set<number>([ROOT]);
		const lit: HTMLElement[] = [];
		this.spot(ROOT, title, 0, COLORS[0], 0, false);
		const build = (n: Node, depth: number, tint: string, hidden: boolean): { box: Box; changed: boolean } => {
			seen.add(n.id);
			const shut = this.folded.has(n.id) && n.children.length > 0;
			const spot = this.spot(n.id, n.text, depth, tint, shut ? total(n.children) : 0, !!n.done);
			let changed = !!n.change;
			const kids: Box[] = [];
			if (shut || hidden) {
				for (const k of n.children) if (deep(k)) changed = true;
			} else for (const k of n.children) kids.push(build(k, depth + 1, tint, false).box);
			if (glow && changed) lit.push(spot.box);
			return { box: { id: n.id, w: spot.box.offsetWidth, h: spot.box.offsetHeight, kids }, changed };
		};
		const root: Box = { id: ROOT, w: 0, h: 0, kids: nodes.map((n, i) => build(n, 1, COLORS[i % COLORS.length], false).box) };
		const r = this.spots.get(ROOT)!.box;
		root.w = r.offsetWidth;
		root.h = r.offsetHeight;
		const out = (this.upright ? tall : wide)(root, this.side);
		this.side = out.side;
		this.laid = out;
		for (const [id, s] of [...this.spots]) {
			if (seen.has(id) && out.at.has(id)) continue;
			s.box.remove();
			this.spots.delete(id);
		}
		const up = new Map(out.links.map((l) => [l.to, l.from]));
		for (const [id, to] of out.at) {
			const s = this.spots.get(id)!;
			s.w = s.box.offsetWidth;
			s.h = s.box.offsetHeight;
			// a new thought grows out of the one it hangs on
			let from: Place | null = s.from ? s.to : null;
			if (!from && up.has(id)) {
				const p = this.spots.get(up.get(id)!)!;
				from = p.from ?? to;
				s.box.classList.add("is-born");
				setTimeout(() => s.box.classList.remove("is-born"), MOVE_MS);
			}
			s.from = from ?? to;
			s.to = to;
			s.box.dataset.side = to.side < 0 ? "l" : "r";
		}
		for (const b of lit) {
			b.classList.remove("is-new");
			void b.offsetWidth;
			b.classList.add("is-new");
			setTimeout(() => b.classList.remove("is-new"), 4200);
		}
		this.move(glow || this.run > 0);
		if (!this.own) this.fit(glow);
	}
	private spot(id: number, text: string, depth: number, tint: string, folded: number, done: boolean): Spot {
		let s = this.spots.get(id);
		if (!s) {
			const box = el("div", "nl-node");
			const t = el("span");
			box.append(t);
			box.dataset.id = String(id);
			s = { box, text: t, said: "", from: null, to: { x: 0, y: 0, side: 1, depth }, w: 0, h: 0 };
			this.spots.set(id, s);
			this.world.append(box);
		}
		if (s.said !== text) {
			words(s.text, text);
			s.said = text;
		}
		s.box.dataset.depth = String(Math.min(depth, 3));
		s.box.style.setProperty("--tint", tint);
		s.box.classList.toggle("is-done", done);
		if (folded) s.box.dataset.more = `+${folded}`;
		else delete s.box.dataset.more;
		return s;
	}

	private move(soft: boolean): void {
		const run = ++this.run;
		const start = performance.now();
		const still = !soft || matchMedia("(prefers-reduced-motion: reduce)").matches;
		const colors = new Map(this.nodes.map((n, i) => [n.id, COLORS[i % COLORS.length]]));
		const draw = (t: number) => {
			const e = 1 - (1 - t) ** 3;
			const at = new Map<number, { x: number; y: number }>();
			for (const [id, s] of this.spots) {
				const f = s.from ?? s.to;
				const x = f.x + (s.to.x - f.x) * e;
				const y = f.y + (s.to.y - f.y) * e;
				at.set(id, { x, y });
				s.box.style.transform = `translate(${(x - s.w / 2).toFixed(1)}px, ${(y - s.h / 2).toFixed(1)}px)`;
			}
			const seen = new Set<number>();
			for (const l of this.laid.links) {
				const a = this.spots.get(l.from);
				const b = this.spots.get(l.to);
				if (!a || !b) continue;
				seen.add(l.to);
				let p = this.paths.get(l.to);
				if (!p) {
					p = document.createElementNS(NS, "path");
					this.svg.append(p);
					this.paths.set(l.to, p);
				}
				p.setAttribute("stroke", colors.get(l.branch) ?? COLORS[0]);
				p.setAttribute("stroke-width", l.from === ROOT ? "1.9" : "1.45");
				p.setAttribute("d", byHand(this.line(a, b, at.get(l.from)!, at.get(l.to)!, l.from === ROOT), l.to));
			}
			for (const [id, p] of [...this.paths]) {
				if (seen.has(id)) continue;
				p.remove();
				this.paths.delete(id);
			}
		};
		const end = () => {
			if (run !== this.run) return;
			for (const s of this.spots.values()) s.from = s.to;
			draw(1);
			this.run = 0;
		};
		if (still) return end();
		draw(0);
		const step = (now: number) => {
			if (run !== this.run) return;
			const t = Math.min(1, (now - start) / MOVE_MS);
			if (t >= 1) return end();
			draw(t);
			requestAnimationFrame(step);
		};
		requestAnimationFrame(step);
		// a page that is not looked at gets no frames
		setTimeout(end, MOVE_MS + 300);
	}
	private line(a: Spot, b: Spot, p: { x: number; y: number }, q: { x: number; y: number }, trunk: boolean): string {
		const s = b.to.side;
		const n = (v: number) => v.toFixed(1);
		const inner = q.x - (s * b.w) / 2;
		if (!this.upright) {
			const x = p.x + (s * a.w) / 2 - (trunk ? s * 8 : 0);
			const mid = (x + inner) / 2;
			return `M${n(x)} ${n(p.y)}C${n(mid)} ${n(p.y)} ${n(mid)} ${n(q.y)} ${n(inner)} ${n(q.y)}`;
		}
		if (trunk) {
			// up or down the middle, then out to the branch
			const lane = s * 4;
			const turn = q.y + (q.y < p.y ? 14 : -14);
			return `M${n(lane)} ${n(p.y)}L${n(lane)} ${n(turn)}Q${n(lane)} ${n(q.y)} ${n(inner)} ${n(q.y)}`;
		}
		const x = p.x - (s * a.w) / 2 + s * 7;
		const y = p.y + a.h / 2;
		return `M${n(x)} ${n(y)}L${n(x)} ${n(Math.max(y, q.y - 8))}Q${n(x)} ${n(q.y)} ${n(inner)} ${n(q.y)}`;
	}

	fit(soft: boolean): void {
		this.own = false;
		this.onOwn();
		let [l, t, r, b] = [Infinity, Infinity, -Infinity, -Infinity];
		for (const s of this.spots.values()) {
			l = Math.min(l, s.to.x - s.w / 2);
			r = Math.max(r, s.to.x + s.w / 2);
			t = Math.min(t, s.to.y - s.h / 2);
			b = Math.max(b, s.to.y + s.h / 2);
		}
		if (!Number.isFinite(l)) return;
		const W = this.el.clientWidth;
		const H = this.el.clientHeight;
		this.scale = Math.max(0.3, Math.min((W - 24) / (r - l), (H - 74) / (b - t), 1.2));
		this.x = W / 2 - ((l + r) / 2) * this.scale;
		// room below for the short messages
		this.y = (H - 46) / 2 - ((t + b) / 2) * this.scale;
		this.paint(soft);
	}
	private paint(soft: boolean): void {
		this.world.classList.toggle("is-soft", soft);
		this.world.style.transform = `translate(${this.x}px, ${this.y}px) scale(${this.scale})`;
	}
	private zoom(by: number, cx: number, cy: number): void {
		const next = Math.max(0.2, Math.min(3, this.scale * by));
		this.x = cx - ((cx - this.x) * next) / this.scale;
		this.y = cy - ((cy - this.y) * next) / this.scale;
		this.scale = next;
	}
	private hands(): void {
		const on = new Map<number, { x: number; y: number }>();
		let far = false;
		let first = { x: 0, y: 0 };
		const mid = () => {
			const ps = [...on.values()];
			const r = this.el.getBoundingClientRect();
			const x = ps.reduce((a, p) => a + p.x, 0) / ps.length - r.left;
			const y = ps.reduce((a, p) => a + p.y, 0) / ps.length - r.top;
			return { x, y, d: ps.length > 1 ? Math.hypot(ps[0].x - ps[1].x, ps[0].y - ps[1].y) : 0 };
		};
		this.el.addEventListener("pointerdown", (e) => {
			this.el.setPointerCapture(e.pointerId);
			if (!on.size) {
				far = false;
				first = { x: e.clientX, y: e.clientY };
			} else far = true;
			on.set(e.pointerId, { x: e.clientX, y: e.clientY });
		});
		this.el.addEventListener("pointermove", (e) => {
			if (!on.has(e.pointerId)) return;
			if (!far && Math.hypot(e.clientX - first.x, e.clientY - first.y) < 8) return;
			const a = mid();
			on.set(e.pointerId, { x: e.clientX, y: e.clientY });
			if (!far) {
				far = true;
				return;
			}
			const b = mid();
			this.x += b.x - a.x;
			this.y += b.y - a.y;
			if (a.d && b.d) this.zoom(b.d / a.d, b.x, b.y);
			this.own = true;
			this.onOwn();
			this.paint(false);
		});
		const up = (e: PointerEvent) => {
			const was = on.delete(e.pointerId);
			if (!was || on.size || far || e.type !== "pointerup") return;
			const hit = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>(".nl-node");
			const id = Number(hit?.dataset.id);
			if (!hit || id === ROOT || !this.has(this.nodes, id)) return;
			if (!this.folded.delete(id)) this.folded.add(id);
			this.show(this.title, this.nodes.map(quiet), true);
		};
		this.el.addEventListener("pointerup", up);
		this.el.addEventListener("pointercancel", up);
		this.el.addEventListener(
			"wheel",
			(e) => {
				e.preventDefault();
				const r = this.el.getBoundingClientRect();
				this.zoom(Math.exp(-e.deltaY / 400), e.clientX - r.left, e.clientY - r.top);
				this.own = true;
				this.onOwn();
				this.paint(false);
			},
			{ passive: false },
		);
		this.el.addEventListener("gesturestart", (e) => e.preventDefault());
	}
	private has = (ns: readonly Node[], id: number): boolean => ns.some((n) => (n.id === id ? n.children.length > 0 : this.has(n.children, id)));
}
const total = (ns: readonly Node[]): number => ns.reduce((n, k) => n + 1 + total(k.children), 0);
const deep = (n: Node): boolean => !!n.change || n.children.some(deep);
const quiet = (n: Node): Node => ({ ...n, change: undefined, children: n.children.map(quiet) });
