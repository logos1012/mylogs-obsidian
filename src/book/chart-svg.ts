/**
 * 도표 — the chart drawn by code, in a hand-drawn line-art look next to the illustrations (pure,
 * unit-tested). One list of shapes and words, written out as SVG or painted on a canvas; the wobble
 * is seeded by the data, so the same data gives the same picture.
 */

import { type ChartKind, formatValue, type Point } from "./chart-model.ts";

export interface ChartInput {
	chart: ChartKind;
	title: string;
	takeaway: string;
	rows: Point[];
	/** The row in the accent colour, -1 none. */
	highlight: number;
	source: string;
}

export interface Look {
	accent: string;
	/** `hand`: the handwriting font is in. `plain`: the system font draws (smaller, it is wider). */
	font: "hand" | "plain";
}

export type Item =
	| { t: "path"; d: string; stroke?: string; width?: number; fill?: string; /** Drawn only inside this path. */ clip?: string }
	| { t: "text"; x: number; y: number; text: string; size: number; anchor: "start" | "middle" | "end"; fill: string };

export interface Scene {
	width: number;
	height: number;
	items: Item[];
	family: string;
}

export const WIDTH = 1200;
export const HEIGHT = 800;
export const INK = "#23201d";
const SOFT = "#6d6760";
const WHITE = "#ffffff";
const MARGIN = 72;

export const HAND_FAMILY = "'Nanum Pen Script', 'Gaegu', 'Apple SD Gothic Neo', sans-serif";
export const PLAIN_FAMILY = "'Gaegu', 'Apple SD Gothic Neo', 'Malgun Gothic', sans-serif";

// ───────────────────────── 흔들림 ─────────────────────────

export function seedOf(text: string): number {
	let h = 2166136261;
	for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
	return h >>> 0;
}

/** -1 … 1, the same run for the same seed. */
export function random(seed: number): () => number {
	let a = seed;
	return () => {
		a = (a + 0x6d2b79f5) | 0;
		let t = Math.imul(a ^ (a >>> 15), 1 | a);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return (((t ^ (t >>> 14)) >>> 0) / 4294967296) * 2 - 1;
	};
}

type XY = [number, number];
const n = (v: number) => String(Math.round(v * 10) / 10);
const at = ([x, y]: XY) => `${n(x)} ${n(y)}`;

/** Through the points with a slight tremble, as a hand draws it. */
export function wobble(points: XY[], r: () => number, amount = 1.8): string {
	let d = `M ${at([points[0][0] + r() * amount * 0.5, points[0][1] + r() * amount * 0.5])}`;
	for (let i = 1; i < points.length; i++) {
		const [ax, ay] = points[i - 1];
		const [bx, by] = points[i];
		const len = Math.hypot(bx - ax, by - ay) || 1;
		const steps = Math.max(1, Math.ceil(len / 90));
		const [nx, ny] = [-(by - ay) / len, (bx - ax) / len];
		for (let k = 1; k <= steps; k++) {
			const mid = (k - 0.5) / steps;
			const end = k / steps;
			const bow = r() * amount * 1.4;
			const jit = k === steps ? amount * 0.5 : amount;
			d += ` Q ${at([ax + (bx - ax) * mid + nx * bow, ay + (by - ay) * mid + ny * bow])} ${at([ax + (bx - ax) * end + r() * jit, ay + (by - ay) * end + r() * jit])}`;
		}
	}
	return d;
}

const polygon = (points: XY[]) => `M ${points.map(at).join(" L ")} Z`;

// ───────────────────────── 글자 ─────────────────────────

/** Width in em, a little generous so nothing runs into its neighbour. */
export function emWidth(text: string): number {
	let w = 0;
	for (const c of text) w += c === " " ? 0.28 : /[\x21-\x7e]/.test(c) ? (/[.,:;'!|ijl()]/.test(c) ? 0.3 : /[A-Z%MW@]/.test(c) ? 0.66 : 0.5) : 0.92;
	return w;
}

/** Break at spaces, and inside a word only when the word alone is too long. */
export function wrap(text: string, width: number, size: number): string[] {
	const max = width / size;
	const lines: string[] = [];
	let cur = "";
	for (const word of text.split(/\s+/).filter(Boolean)) {
		const next = cur ? `${cur} ${word}` : word;
		if (emWidth(next) <= max) {
			cur = next;
			continue;
		}
		if (cur) lines.push(cur);
		cur = "";
		for (const c of word) {
			if (cur && emWidth(cur + c) > max) {
				lines.push(cur);
				cur = "";
			}
			cur += c;
		}
	}
	if (cur) lines.push(cur);
	return lines;
}

/** The biggest size at which the text fits in `maxLines`; at the smallest it takes the lines it needs. */
export function fitText(text: string, width: number, size: number, min: number, maxLines: number): { lines: string[]; size: number } {
	for (let s = size; s > min; s -= 2) {
		const lines = wrap(text, width, s);
		const words = text.split(/\s+/).filter(Boolean);
		// a smaller size is better than a word cut in two
		if (lines.length <= maxLines && words.every((w) => emWidth(w) * s <= width)) return { lines, size: s };
	}
	return { lines: wrap(text, width, min), size: min };
}

/** One size for a row of labels: the smallest any of them needs. */
function fitAll(labels: string[], width: number, size: number, min: number, maxLines: number): { lines: string[][]; size: number } {
	const s = Math.min(size, ...labels.map((l) => fitText(l, width, size, min, maxLines).size));
	return { lines: labels.map((l) => wrap(l, width, s)), size: s };
}

// ───────────────────────── 그리기 ─────────────────────────

class Draw {
	items: Item[] = [];
	readonly r: () => number;
	readonly look: Look;
	/** Fonts differ: the handwriting one is small for its size. */
	readonly k: number;

	constructor(seed: number, look: Look) {
		this.r = random(seed);
		this.look = look;
		this.k = look.font === "hand" ? 1 : 0.8;
	}

	size(px: number): number {
		return Math.round(px * this.k);
	}

	text(x: number, y: number, text: string, size: number, anchor: "start" | "middle" | "end" = "middle", fill = INK): void {
		this.items.push({ t: "text", x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10, text, size, anchor, fill });
	}

	/** Lines of one label, the first at baseline `y`. */
	lines(x: number, y: number, lines: string[], size: number, anchor: "start" | "middle" | "end" = "middle", fill = INK): void {
		lines.forEach((l, i) => this.text(x, y + i * size * 1.05, l, size, anchor, fill));
	}

	/** An ink line, gone over twice. */
	line(points: XY[], width = 3, color = INK): void {
		this.items.push({ t: "path", d: wobble(points, this.r), stroke: color, width });
		this.items.push({ t: "path", d: wobble(points, this.r, 2.4), stroke: color, width: width * 0.35 });
	}

	/** Parallel strokes over a box, cut to `clip`. */
	hatch(clip: string, x: number, y: number, w: number, h: number, angle: number, gap: number, color: string, width: number): void {
		const a = (angle * Math.PI) / 180;
		const [dx, dy] = [Math.cos(a), Math.sin(a)];
		const [cx, cy] = [x + w / 2, y + h / 2];
		const half = Math.hypot(w, h) / 2;
		for (let o = -half + gap / 2; o < half; o += gap) {
			const [px, py] = [cx - dy * o, cy + dx * o];
			this.items.push({ t: "path", d: wobble([[px - dx * half, py - dy * half], [px + dx * half, py + dy * half]], this.r, 1.4), stroke: color, width, clip });
		}
	}

	bar(x: number, y: number, w: number, h: number, marked: boolean): void {
		if (w < 0.5 || h < 0.5) return;
		const box: XY[] = [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
		const clip = polygon(box);
		this.items.push({ t: "path", d: clip, fill: WHITE });
		this.hatch(clip, x, y, w, h, 45, marked ? 11 : 19, marked ? this.look.accent : SOFT, marked ? 5 : 1.6);
		for (let i = 0; i < 4; i++) this.line([box[i], box[(i + 1) % 4]]);
	}

	dot(x: number, y: number, radius: number, color: string): void {
		const ring: XY[] = Array.from({ length: 13 }, (_, i) => [x + Math.cos((i / 12) * Math.PI * 2) * radius, y + Math.sin((i / 12) * Math.PI * 2) * radius]);
		this.items.push({ t: "path", d: polygon(ring), fill: color });
		this.items.push({ t: "path", d: wobble(ring, this.r, 1), stroke: INK, width: 2.5 });
	}
}

interface Area {
	left: number;
	top: number;
	right: number;
	bottom: number;
}

const zeroRange = (values: number[]) => {
	const min = Math.min(0, ...values);
	const max = Math.max(0, ...values);
	return { min, max, span: max - min || 1 };
};

/** Upright bars and the line chart share their ground: labels under, zero where it belongs. */
function ground(d: Draw, rows: Point[], a: Area) {
	const slot = (a.right - a.left) / rows.length;
	const labels = fitAll(rows.map((r) => r.label), slot - 14, d.size(38), d.size(24), 2);
	const tall = Math.max(...labels.lines.map((l) => l.length)) * labels.size * 1.05;
	const values = rows.map((r) => formatValue(r.value, r.unit));
	const valueSize = Math.max(d.size(22), Math.min(d.size(42), ...values.map((v) => Math.floor((slot - 8) / emWidth(v)))));
	const { min, max, span } = zeroRange(rows.map((r) => r.value));
	const under = a.bottom - tall - 12 - (min < 0 ? valueSize + 10 : 0);
	const over = a.top + valueSize + 14;
	const y = (v: number) => under - ((v - min) / span) * (under - over);
	const centre = (i: number) => a.left + slot * (i + 0.5);
	rows.forEach((_, i) => d.lines(centre(i), a.bottom - tall + labels.size * 0.85, labels.lines[i], labels.size));
	return { slot, y, centre, values, valueSize, zero: y(0), max };
}

function bars(d: Draw, rows: Point[], mark: number, a: Area): void {
	const g = ground(d, rows, a);
	const w = Math.min(150, g.slot * 0.62);
	rows.forEach((r, i) => {
		const top = Math.min(g.y(r.value), g.zero);
		const h = Math.abs(g.y(r.value) - g.zero);
		d.bar(g.centre(i) - w / 2, top, w, h, i === mark);
		d.text(g.centre(i), r.value < 0 ? top + h + g.valueSize : top - 14, g.values[i], g.valueSize);
	});
	d.line([[a.left - 10, g.zero], [a.right + 10, g.zero]], 3.5);
}

function lines(d: Draw, rows: Point[], mark: number, a: Area): void {
	const g = ground(d, rows, a);
	const points: XY[] = rows.map((r, i) => [g.centre(i), g.y(r.value)]);
	d.line([[a.left - 10, g.zero], [a.right + 10, g.zero]], 2.5);
	d.line(points, 4.5);
	rows.forEach((r, i) => {
		const [x, y] = points[i];
		d.dot(x, y, i === mark ? 12 : 8, i === mark ? d.look.accent : WHITE);
		// under the point in a valley, so the line does not run through the number
		const valley = (rows[i - 1]?.value ?? r.value) > r.value && (rows[i + 1]?.value ?? r.value) > r.value && y + g.valueSize + 20 < g.zero;
		d.text(x, valley ? y + g.valueSize + 14 : y - 22, g.values[i], g.valueSize);
	});
}

function sideBars(d: Draw, rows: Point[], mark: number, a: Area): void {
	const step = (a.bottom - a.top) / rows.length;
	const column = Math.min((a.right - a.left) * 0.32, Math.max(...rows.map((r) => emWidth(r.label))) * d.size(38) + 4);
	const labels = fitAll(rows.map((r) => r.label), column, Math.min(d.size(38), Math.floor(step * 0.62)), d.size(22), 2);
	const values = rows.map((r) => formatValue(r.value, r.unit));
	const valueSize = Math.min(d.size(38), Math.max(d.size(22), Math.floor(step * 0.62)));
	const room = Math.max(...values.map(emWidth)) * valueSize + 20;
	const { min, span } = zeroRange(rows.map((r) => r.value));
	const from = a.left + column + 24 + (min < 0 ? room : 0);
	const x = (v: number) => from + ((v - min) / span) * (a.right - room - from);
	const h = Math.min(64, step * 0.66);
	rows.forEach((r, i) => {
		const mid = a.top + step * (i + 0.5);
		const left = Math.min(x(r.value), x(0));
		const w = Math.abs(x(r.value) - x(0));
		d.lines(a.left + column, mid + labels.size * 0.32 - ((labels.lines[i].length - 1) * labels.size * 1.05) / 2, labels.lines[i], labels.size, "end");
		d.bar(left, mid - h / 2, w, h, i === mark);
		if (r.value < 0) d.text(left - 12, mid + valueSize * 0.32, values[i], valueSize, "end");
		else d.text(left + w + 14, mid + valueSize * 0.32, values[i], valueSize, "start");
	});
	d.line([[x(0), a.top - 4], [x(0), a.bottom + 4]], 3.5);
}

/** Ways to fill a slice, told apart without colour. */
const FILLS: [number, number][] = [[45, 20], [-45, 12], [0, 24], [90, 10], [0, 0], [-60, 30]];

function donut(d: Draw, rows: Point[], mark: number, a: Area): void {
	const radius = Math.min((a.bottom - a.top) / 2 - 10, (a.right - a.left) * 0.24);
	const [cx, cy] = [a.left + radius + 30, (a.top + a.bottom) / 2];
	const hole = radius * 0.52;
	const total = rows.reduce((s, r) => s + r.value, 0) || 1;
	const on = (angle: number, rad: number): XY => [cx + Math.cos(angle) * rad, cy + Math.sin(angle) * rad];
	const arc = (from: number, to: number, rad: number): XY[] => {
		const steps = Math.max(2, Math.ceil(Math.abs(to - from) / 0.18));
		return Array.from({ length: steps + 1 }, (_, i) => on(from + ((to - from) * i) / steps, rad));
	};
	const slices: { from: number; to: number }[] = [];
	let angle = -Math.PI / 2;
	for (const r of rows) {
		const to = angle + (r.value / total) * Math.PI * 2;
		slices.push({ from: angle, to });
		angle = to;
	}
	const look = (i: number) => (i === mark ? { angle: 45, gap: 9, color: d.look.accent, width: 6 } : { angle: FILLS[i % FILLS.length][0], gap: FILLS[i % FILLS.length][1], color: SOFT, width: 1.8 });
	slices.forEach(({ from, to }, i) => {
		const clip = polygon([...arc(from, to, radius), ...arc(to, from, hole)]);
		const f = look(i);
		if (f.gap) d.hatch(clip, cx - radius, cy - radius, radius * 2, radius * 2, f.angle, f.gap, f.color, f.width);
	});
	d.line(arc(-Math.PI / 2, Math.PI * 1.5, radius), 3.5);
	d.line(arc(-Math.PI / 2, Math.PI * 1.5, hole), 3);
	if (rows.length > 1) for (const { from } of slices) d.line([on(from, hole), on(from, radius)], 3);

	const left = cx + radius + 70;
	const step = Math.min(96, (a.bottom - a.top) / rows.length);
	const size = Math.min(d.size(38), Math.floor(step * 0.55));
	rows.forEach((r, i) => {
		const y = cy - (step * rows.length) / 2 + step * (i + 0.5);
		const box = polygon([[left, y - 18], [left + 36, y - 18], [left + 36, y + 18], [left, y + 18]]);
		const f = look(i);
		if (f.gap) d.hatch(box, left, y - 18, 36, 36, f.angle, f.gap * 0.7, f.color, f.width * 0.8);
		d.line([[left, y - 18], [left + 36, y - 18], [left + 36, y + 18], [left, y + 18], [left, y - 18]], 2.5);
		const value = formatValue(r.value, r.unit);
		const label = fitText(`${r.label}  ${value}`, a.right - left - 56, size, d.size(22), 2);
		d.lines(left + 56, y + label.size * 0.32 - ((label.lines.length - 1) * label.size * 1.05) / 2, label.lines, label.size, "start");
	});
}

function big(d: Draw, row: Point, mark: number, a: Area): void {
	const value = formatValue(row.value, row.unit);
	const width = a.right - a.left;
	const size = Math.min(d.size(230), Math.floor(width / emWidth(value)), Math.floor((a.bottom - a.top) * 0.62));
	const label = fitText(row.label, width * 0.8, d.size(52), d.size(28), 2);
	const tall = size + 40 + label.lines.length * label.size * 1.05;
	const top = a.top + (a.bottom - a.top - tall) / 2;
	const cx = (a.left + a.right) / 2;
	const base = top + size * 0.82;
	d.text(cx, base, value, size);
	const half = Math.min(width / 2, (emWidth(value) * size) / 2);
	const color = mark === 0 ? d.look.accent : INK;
	d.line([[cx - half, base + 26], [cx + half, base + 18]], 7, color);
	d.lines(cx, base + 40 + label.size, label.lines, label.size);
}

function table(d: Draw, rows: Point[], mark: number, a: Area): void {
	const step = (a.bottom - a.top) / rows.length;
	const size = Math.min(d.size(40), Math.floor(step * 0.6));
	const width = a.right - a.left;
	const values = rows.map((r) => formatValue(r.value, r.unit));
	const column = Math.min(width * 0.45, Math.max(...values.map(emWidth)) * size + 40);
	const labels = fitAll(rows.map((r) => r.label), width - column - 40, size, d.size(20), 2);
	d.line([[a.left, a.top], [a.right, a.top]], 3.5);
	rows.forEach((_, i) => {
		const top = a.top + step * i;
		const mid = top + step / 2;
		if (i === mark) d.hatch(polygon([[a.left, top + 5], [a.right, top + 5], [a.right, top + step - 5], [a.left, top + step - 5]]), a.left, top, width, step, 45, 16, d.look.accent, 2);
		d.lines(a.left + 16, mid + labels.size * 0.32 - ((labels.lines[i].length - 1) * labels.size * 1.05) / 2, labels.lines[i], labels.size, "start");
		d.text(a.right - 16, mid + size * 0.32, values[i], size, "end");
		d.line([[a.left, top + step], [a.right, top + step]], i === rows.length - 1 ? 3.5 : 1.8, i === rows.length - 1 ? INK : SOFT);
	});
}

export function buildChart(input: ChartInput, look: Look): Scene {
	const d = new Draw(seedOf(JSON.stringify(input)), look);
	const inner = WIDTH - MARGIN * 2;

	const title = fitText(input.title.trim(), inner, d.size(68), d.size(40), 2);
	let y = MARGIN - 14 + title.size * 0.8;
	d.lines(WIDTH / 2, y, title.lines, title.size);
	y += (title.lines.length - 1) * title.size * 1.05 + 14;
	if (input.takeaway.trim()) {
		const t = fitText(input.takeaway.trim(), inner, d.size(38), d.size(28), 2);
		d.lines(WIDTH / 2, y + t.size, t.lines, t.size, "middle", SOFT);
		y += t.lines.length * t.size * 1.05 + 10;
	}
	const top = y + 28;

	const source = fitText(input.source, inner, d.size(30), d.size(22), 3);
	const sourceTall = source.lines.length * source.size * 1.05;

	// long lists make the picture taller instead of the words smaller
	const need = input.chart === "hbar" || input.chart === "table" ? input.rows.length * 58 : 0;
	const height = Math.max(HEIGHT, Math.ceil(top + need + 30 + sourceTall + MARGIN - 20));
	const area: Area = { left: MARGIN, top, right: WIDTH - MARGIN, bottom: height - (MARGIN - 20) - sourceTall - 30 };

	const { rows, highlight } = input;
	if (rows.length) {
		if (input.chart === "bar") bars(d, rows, highlight, area);
		else if (input.chart === "line") lines(d, rows, highlight, area);
		else if (input.chart === "hbar") sideBars(d, rows, highlight, area);
		else if (input.chart === "donut") donut(d, rows, highlight, area);
		else if (input.chart === "big") big(d, rows[0], highlight, area);
		else table(d, rows, highlight, area);
	}
	d.lines(MARGIN, height - (MARGIN - 20) - sourceTall + source.size * 0.85, source.lines, source.size, "start", SOFT);
	return { width: WIDTH, height, items: d.items, family: look.font === "hand" ? HAND_FAMILY : PLAIN_FAMILY };
}

/** Every word on the picture, in order. */
export const textsOf = (s: Scene): string[] => s.items.flatMap((i) => (i.t === "text" ? [i.text] : []));

// ───────────────────────── SVG와 canvas ─────────────────────────

const xml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c]!).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");

export function toSvg(s: Scene): string {
	const clips: string[] = [];
	const clipOf = (d: string) => {
		let i = clips.indexOf(d);
		if (i < 0) i = clips.push(d) - 1;
		return `c${i}`;
	};
	const body = s.items.map((i) =>
		i.t === "text"
			? `<text x="${i.x}" y="${i.y}" font-size="${i.size}" text-anchor="${i.anchor}" fill="${i.fill}">${xml(i.text)}</text>`
			: `<path d="${i.d}" fill="${i.fill ?? "none"}"${i.stroke ? ` stroke="${i.stroke}" stroke-width="${i.width ?? 1}" stroke-linecap="round" stroke-linejoin="round"` : ""}${i.clip ? ` clip-path="url(#${clipOf(i.clip)})"` : ""}/>`,
	);
	const defs = clips.map((d, i) => `<clipPath id="c${i}"><path d="${d}"/></clipPath>`).join("");
	return `<svg xmlns="http://www.w3.org/2000/svg" width="${s.width}" height="${s.height}" viewBox="0 0 ${s.width} ${s.height}" font-family="${xml(s.family)}"><rect width="100%" height="100%" fill="${WHITE}"/><defs>${defs}</defs>${body.join("")}</svg>`;
}

/** The part of a 2D canvas used here (the real one in the plugin, a recorder in tests). */
export interface Ink {
	save(): void;
	restore(): void;
	scale(x: number, y: number): void;
	fillRect(x: number, y: number, w: number, h: number): void;
	clip(path: Path2D): void;
	fill(path: Path2D): void;
	stroke(path: Path2D): void;
	fillText(text: string, x: number, y: number): void;
	fillStyle: unknown;
	strokeStyle: unknown;
	lineWidth: number;
	lineCap: string;
	lineJoin: string;
	font: string;
	textAlign: string;
}

export function paint(ctx: Ink, s: Scene, scale: number, path: (d: string) => Path2D = (d) => new Path2D(d)): void {
	ctx.save();
	ctx.scale(scale, scale);
	ctx.fillStyle = WHITE;
	ctx.fillRect(0, 0, s.width, s.height);
	for (const i of s.items) {
		ctx.save();
		if (i.t === "text") {
			ctx.font = `${i.size}px ${s.family}`;
			ctx.fillStyle = i.fill;
			ctx.textAlign = i.anchor === "middle" ? "center" : i.anchor === "end" ? "right" : "left";
			ctx.fillText(i.text, i.x, i.y);
		} else {
			if (i.clip) ctx.clip(path(i.clip));
			const p = path(i.d);
			if (i.fill) {
				ctx.fillStyle = i.fill;
				ctx.fill(p);
			}
			if (i.stroke) {
				ctx.strokeStyle = i.stroke;
				ctx.lineWidth = i.width ?? 1;
				ctx.lineCap = "round";
				ctx.lineJoin = "round";
				ctx.stroke(p);
			}
		}
		ctx.restore();
	}
	ctx.restore();
}
