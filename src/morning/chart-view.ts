/**
 * The charts of a news note (`./news-visual.ts`), as plain elements. Every value is written out as
 * the note has it, so nothing hangs on a colour or on hovering.
 */

import type { NewsChart } from "./news-visual.ts";
import { T } from "./strings.ts";

const pct = (n: number) => `${Math.round(n * 1000) / 10}%`;

/** From zero, whichever side of it the values lie. */
function scale(values: number[]): (v: number) => { left: string; width: string } {
	const min = Math.min(0, ...values);
	const span = Math.max(0, ...values) - min || 1;
	return (v) => ({ left: pct((Math.min(v, 0) - min) / span), width: pct(Math.abs(v) / span) });
}

function bars(el: HTMLElement, c: NewsChart): void {
	const at = scale(c.rows.flatMap((r) => r.values));
	const two = c.kind === "compare";
	if (two) {
		const key = el.createDiv({ cls: "mlmo-key" });
		c.series.forEach((s, i) => {
			const x = key.createSpan();
			x.createEl("i", { cls: `is-${i}` });
			x.appendText(s);
		});
	}
	const dl = el.createEl("dl", { cls: `mlmo-bars${two ? " is-two" : ""}` });
	for (const r of c.rows) {
		dl.createEl("dt", { text: r.label });
		const dd = dl.createEl("dd");
		r.values.forEach((v, i) => {
			const row = dd.createDiv({ cls: "mlmo-barrow" });
			const bar = row.createSpan({ cls: "mlmo-track", attr: { "aria-hidden": "true" } }).createEl("i", { cls: `is-${two ? i : 0}${v < 0 ? " is-minus" : ""}` });
			Object.assign(bar.style, at(v));
			const val = row.createEl("b");
			if (two) val.createSpan({ cls: "mlmo-hid", text: `${c.series[i]} ` });
			val.appendText(r.shown[i]);
		});
	}
}

const SVG = "http://www.w3.org/2000/svg";
/** Points whose value is written: both ends, the highest and the lowest, not on top of each other. */
export function labelled(values: number[]): number[] {
	const last = values.length - 1;
	if (last < 6) return values.map((_, i) => i);
	const out = [0, last];
	for (const i of [values.indexOf(Math.max(...values)), values.indexOf(Math.min(...values))]) if (out.every((x) => Math.abs(x - i) > last / 7)) out.push(i);
	return out.sort((a, b) => a - b);
}
function line(el: HTMLElement, c: NewsChart): void {
	const v = c.rows.map((r) => r.values[0]);
	const min = Math.min(...v);
	const span = Math.max(...v) - min || 1;
	const x = (i: number) => (i / (v.length - 1)) * 100;
	const y = (n: number) => 100 - ((n - min) / span) * 100;
	const box = el.createDiv({ cls: "mlmo-line", attr: { "aria-hidden": "true" } });
	const plot = box.createDiv({ cls: "mlmo-plot" });
	const svg = document.createElementNS(SVG, "svg");
	svg.setAttribute("viewBox", "0 0 100 100");
	svg.setAttribute("preserveAspectRatio", "none");
	const path = document.createElementNS(SVG, "polyline");
	path.setAttribute("points", v.map((n, i) => `${x(i)},${y(n)}`).join(" "));
	svg.append(path);
	plot.append(svg);
	const say = labelled(v);
	c.rows.forEach((r, i) => {
		const dot = plot.createEl("i", { cls: "mlmo-dot", attr: { title: `${r.label} ${r.shown[0]}` } });
		dot.style.left = pct(x(i) / 100);
		dot.style.top = pct(y(v[i]) / 100);
		if (!say.includes(i)) return;
		const end = i === 0 ? " is-first" : i === v.length - 1 ? " is-last" : "";
		const b = plot.createEl("b", { cls: `mlmo-val${end}`, text: r.shown[0] });
		b.style.left = dot.style.left;
		b.style.top = dot.style.top;
		const t = plot.createSpan({ cls: `mlmo-x${end}`, text: r.label });
		t.style.left = dot.style.left;
	});
	if (min !== 0) el.createEl("p", { cls: "mlmo-source", text: T.notFromZero });
	const ul = el.createEl("ul", { cls: "mlmo-hid" });
	for (const r of c.rows) ul.createEl("li", { text: `${r.label} ${r.shown[0]}` });
}

export function drawChart(parent: HTMLElement, c: NewsChart, link: (el: HTMLElement, text: string, url: string) => void): void {
	const fig = parent.createEl("figure", { cls: `mlmo-chart is-${c.kind}` });
	const cap = fig.createEl("figcaption");
	cap.createEl("b", { text: c.title });
	if (c.kind !== "timeline") cap.createSpan({ text: T.unit(c.unit) });
	if (c.kind === "line") line(fig, c);
	else if (c.kind === "timeline") {
		const ol = fig.createEl("ol", { cls: "mlmo-course" });
		for (const r of c.rows) {
			const li = ol.createEl("li");
			li.createEl("b", { text: r.label });
			li.createSpan({ text: r.shown[0] });
		}
	} else bars(fig, c);
	const from = fig.createEl("p", { cls: "mlmo-source" });
	from.appendText(`${T.source}: `);
	if (c.url) link(from, c.source, c.url);
	else from.appendText(c.source);
}
