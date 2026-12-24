/**
 * 매일경제 · AI 뉴스 on the screen: one overview of cards, one slide per article, the small news last.
 * Everything shown is in the note as it is (`./news.ts`); long parts stay closed until opened.
 */

import { setIcon } from "obsidian";
import { AskDesk, type AskHost } from "./ask-box.ts";
import { askKey } from "./ask.ts";
import { dateWord, type NewsRead } from "./brief.ts";
import { drawChart } from "./chart-view.ts";
import { cardLine, hasMore, isCourse, type NewsGroup, type NewsItem, type NewsLink, type NewsPart, type Para } from "./news.ts";
import { figures, mainFigure, sentences, splitDash, splitMark, startDate } from "./news-text.ts";
import type { NewsNumber, NewsPicture } from "./news-visual.ts";
import { T } from "./strings.ts";

export type NewsKind = "maeil" | "ainews";
type Slide = (el: HTMLElement) => void;
export interface NewsHost extends AskHost {
	/** To another slide of this step. */
	goSlide(n: number): void;
	/** The address of a private picture, "" when it can't be had. */
	picture(link: string): Promise<string>;
	/** What to say when the paper is not today's. */
	late(el: HTMLElement, n: NewsRead): void;
}

export class NewsDesk {
	readonly ask: AskDesk;
	/** Parts opened by hand stay open on coming back. */
	private readonly opened = new Set<string>();
	private readonly host: NewsHost;
	constructor(host: NewsHost) {
		this.host = host;
		this.ask = new AskDesk(host);
	}

	slides(kind: NewsKind, n: NewsRead): Slide[] {
		const { items, groups } = n.news;
		const full = items.filter(hasMore);
		const small = kind === "ainews" ? groups : [];
		return [
			(el) => this.overview(el, kind, n, full),
			...full.map((x, i): Slide => (el) => this.article(el, kind, n, x, `${i + 1}/${full.length}`)),
			...(small.length ? [((el) => this.small(el, kind, n, small)) as Slide] : []),
		];
	}

	private kicker(el: HTMLElement, kind: NewsKind, n: NewsRead, more: string[] = []): HTMLElement {
		const k = el.createDiv({ cls: "mlmo-kicker" });
		k.createSpan({ text: [T.steps[kind], n.date ? dateWord(n.date) : "", ...more].filter(Boolean).join(" · ") });
		return k;
	}
	private chips(el: HTMLElement, words: string[]): void {
		for (const w of words) el.createSpan({ cls: "mlmo-chip", text: w });
	}

	// ───────── overview ─────────

	private overview(el: HTMLElement, kind: NewsKind, n: NewsRead, full: NewsItem[]): void {
		const { lead, also, items, groups } = n.news;
		const late = n.state !== "today";
		this.kicker(el, kind, n);
		el.createEl("h1", { cls: "is-mid", text: late ? (n.state === "none" ? T.newsNone : T.newsLate[kind]) : `${T.steps[kind]} ${T.atAGlance}` });
		if (late) this.host.late(el, n);
		if (!items.length) {
			// an early note with other headings: its own lines
			if (lead.length) {
				const ul = el.createEl("ul", { cls: "mlmo-rows mlmo-text" });
				for (const x of lead) ul.createEl("li").createSpan({ cls: "is-t", text: x });
			} else if (n.date) el.createEl("p", { text: T.newsOdd });
			this.groups(el, groups);
			return;
		}
		const cards = el.createDiv({ cls: "mlmo-cards" });
		items.forEach((x, i) => {
			const at = full.indexOf(x);
			const { mark, title } = splitMark(x.title);
			const b = cards.createEl("button", { cls: "mlmo-card", attr: { type: "button" } });
			b.disabled = at < 0;
			if (x.picture) this.picture(b, x.picture, true);
			const top = b.createSpan({ cls: "mlmo-card-top" });
			top.createSpan({ cls: "mlmo-no", text: String(i + 1) });
			this.chips(top, [...(mark ? [mark] : []), ...x.marks]);
			b.createEl("b", { text: splitDash(title).head });
			const say = cardLine(x);
			if (say) this.emphasised(b.createSpan({ cls: "mlmo-card-t" }), say);
			b.addEventListener("click", () => this.host.goSlide(at + 1));
		});
		if (also.length) {
			el.createEl("h2", { text: T.also });
			const ul = el.createEl("ul", { cls: "mlmo-also" });
			for (const x of also) ul.createEl("li", { text: x.replace(/\s*\((?:공식|언론|주장)[^)]*\)$/, "") });
		}
		if (kind === "maeil") {
			const parts = el.createDiv({ cls: "mlmo-parts" });
			if (lead.length) this.fold(parts, `${n.date}|lead`, T.leadAll, "", (x) => lead.forEach((l) => this.prose(x, l)));
			for (const g of groups) this.fold(parts, `${n.date}|${g.title}`, g.title, g.items.map((x) => x.title).join(" · "), (x) => this.groupItems(x, g.items));
		}
	}

	// ───────── article ─────────

	private article(el: HTMLElement, kind: NewsKind, n: NewsRead, x: NewsItem, count: string): void {
		const { mark, title } = splitMark(x.title);
		const { head, rest } = splitDash(title);
		const k = this.kicker(el, kind, n, [count]);
		this.chips(k, [...(mark ? [mark] : []), ...x.marks]);
		el.createEl("h1", { cls: "is-mid", text: head });
		if (rest) el.createEl("p", { cls: "mlmo-sub", text: rest });
		const cols = el.createDiv({ cls: "mlmo-cols" });
		const main = cols.createDiv({ cls: "mlmo-main" });
		if (x.pictures.length > 1) this.gallery(main, x.pictures);
		else if (x.picture) this.picture(main, x.picture);
		if (x.gist.length) {
			const box = main.createDiv({ cls: "mlmo-gist" });
			x.gist.forEach((g) => this.points(box, sentences(g)));
		}
		if (x.number) this.numbers(main, x.number);
		for (const c of x.charts) drawChart(main, c, (e, t, u) => this.link(e, t, u));
		const key = askKey(kind, n.date, x.title);
		const parts = main.createDiv({ cls: "mlmo-parts" });
		for (const p of x.parts) this.part(parts, `${key}|${p.kind}`, p);
		if (x.links.length) this.fold(parts, `${key}|from`, T.links(x.links.length), "", (b) => this.links(b, x.links));
		this.ask.draw(cols, { key, source: `${T.steps[kind]} ${n.date}`, article: x.raw, asks: x.asks, link: x.links[0]?.url ?? "" });
	}

	/** Sentences apart, each with its own figure in front. The first one leads. */
	private points(el: HTMLElement, list: string[]): void {
		const [first, ...rest] = list;
		if (!el.hasChildNodes() && first) this.emphasised(el.createEl("p", { cls: "mlmo-first" }), first);
		else if (first) rest.unshift(first);
		if (!rest.length) return;
		const ul = el.createEl("ul", { cls: "mlmo-points" });
		for (const s of rest) {
			const f = mainFigure(s);
			const li = ul.createEl("li", { cls: f ? "" : "is-plain" });
			// said again in the sentence, so a screen reader hears it once
			if (f) li.createEl("b", { cls: "mlmo-fig", text: f, attr: { "aria-hidden": "true" } });
			this.emphasised(li.createSpan(), s);
		}
	}
	/** The text as it is, its figures bold. */
	private emphasised(el: HTMLElement, s: string): void {
		let from = 0;
		for (const f of figures(s)) {
			el.appendText(s.slice(from, f.at));
			el.createEl("strong", { text: f.text });
			from = f.at + f.text.length;
		}
		el.appendText(s.slice(from));
	}
	/** A long paragraph in short ones: two sentences at a time, ①②③ each on its own. */
	private prose(el: HTMLElement, text: string, label = ""): void {
		const list = sentences(text);
		if (label) el.createEl("h3", { text: label });
		let open: HTMLElement | null = null;
		let n = 0;
		for (const s of list) {
			const own = /^[①-⑨]/.test(s);
			if (!open || own || n >= 2) {
				open = el.createEl("p", { cls: own ? "is-item" : "" });
				n = 0;
			} else open.appendText(" ");
			this.emphasised(open, s);
			n = own ? 2 : n + 1;
		}
	}
	private paras(el: HTMLElement, list: Para[]): void {
		for (const p of list) this.prose(el, p.text, p.label);
	}

	private part(el: HTMLElement, id: string, p: NewsPart): void {
		const flat = p.paras.flatMap((x) => sentences(x.text));
		const peek = p.steps.length ? p.steps.map((s) => s.title).join(" · ") : (flat[0] ?? "");
		this.fold(el, id, T.newsParts[p.kind], peek, (b) => {
			if (p.kind === "before" && isCourse(flat)) this.course(b, flat);
			else this.paras(b, p.paras);
			if (!p.steps.length) return;
			const ol = b.createEl("ol", { cls: "mlmo-steps" });
			for (const s of p.steps) {
				const li = ol.createEl("li");
				li.createEl("h3", { text: s.title });
				this.paras(li, s.paras);
			}
		});
	}
	/** Sentences along the dates they start from. */
	private course(el: HTMLElement, list: string[]): void {
		const ol = el.createEl("ol", { cls: "mlmo-course" });
		for (const s of list) {
			const li = ol.createEl("li");
			li.createEl("b", { text: startDate(s), attr: { "aria-hidden": "true" } });
			this.emphasised(li.createSpan(), s);
		}
	}

	/** A part that opens on demand: its name and the beginning of what it says. */
	private fold(el: HTMLElement, id: string, name: string, peek: string, draw: (body: HTMLElement) => void): HTMLElement {
		const box = el.createDiv({ cls: "mlmo-fold" });
		const b = box.createEl("button", { attr: { type: "button" } });
		b.createEl("b", { text: name });
		b.createSpan({ cls: "mlmo-peek", text: peek });
		setIcon(b.createSpan({ cls: "mlmo-turn", attr: { "aria-hidden": "true" } }), "chevron-down");
		const body = box.createDiv({ cls: "mlmo-fold-in" });
		const paint = () => {
			const on = this.opened.has(id);
			box.toggleClass("is-open", on);
			b.setAttr("aria-expanded", String(on));
			body.hidden = !on;
			if (on && !body.hasChildNodes()) draw(body);
		};
		b.addEventListener("click", () => {
			if (!this.opened.delete(id)) this.opened.add(id);
			paint();
		});
		paint();
		return b;
	}

	private link(el: HTMLElement, text: string, url: string): void {
		const a = el.createEl("a", { text, href: url, attr: { target: "_blank", rel: "noopener noreferrer" } });
		a.addEventListener("click", (e) => {
			e.preventDefault();
			window.open(url, "_blank", "noopener");
		});
	}
	private links(el: HTMLElement, list: NewsLink[]): void {
		const ul = el.createEl("ul", { cls: "mlmo-links" });
		for (const l of list) this.link(ul.createEl("li"), l.text, l.url);
	}

	/** From the private folder only. The place is kept while it is read; without it the text stands alone. */
	private picture(el: HTMLElement, p: NewsPicture, small = false): void {
		const fig = el.createEl(small ? "span" : "figure", { cls: `mlmo-pic${small ? " is-small" : ""}${p.shot ? " is-shot" : ""}` });
		const frame = fig.createSpan({ cls: "mlmo-pic-in" });
		void this.host.picture(p.link).then((url) => {
			if (!url) return fig.remove();
			const img = frame.createEl("img", { attr: { alt: small ? "" : p.caption, src: url } });
			img.addEventListener("error", () => fig.remove());
		});
		if (small) return;
		this.caption(fig.createEl("figcaption"), p);
	}
	private caption(cap: HTMLElement, p: NewsPicture): void {
		cap.empty();
		cap.createSpan({ text: p.caption });
		cap.appendText(` · ${T.source}: `);
		this.link(cap, p.source, p.url);
	}

	/**
	 * Several pictures of one article: one large, the others in a row under it. A small one comes
	 * forward when pressed; the large one shows whole (not cut to 16:9) when pressed. A picture that
	 * can't be had leaves the row, and the row itself when one is left.
	 */
	private gallery(el: HTMLElement, list: NewsPicture[]): void {
		const fig = el.createEl("figure", { cls: "mlmo-pic mlmo-gallery" });
		const frame = fig.createEl("button", { cls: "mlmo-pic-in", attr: { type: "button", "aria-pressed": "false", title: T.picWhole } });
		const cap = fig.createEl("figcaption");
		const row = fig.createDiv({ cls: "mlmo-thumbs", attr: { role: "group", "aria-label": T.picMore } });
		const got = new Map<NewsPicture, string>();
		const thumbs = new Map<NewsPicture, HTMLButtonElement>();
		let now: NewsPicture | null = null;
		const show = (p: NewsPicture) => {
			const url = got.get(p);
			if (!url) return;
			now = p;
			fig.toggleClass("is-shot", !!p.shot);
			frame.empty();
			frame.createEl("img", { attr: { alt: p.caption, src: url } });
			this.caption(cap, p);
			for (const [q, b] of thumbs) b.setAttr("aria-pressed", String(q === p));
			row.hidden = thumbs.size < 2;
		};
		frame.addEventListener("click", () => {
			const on = !fig.hasClass("is-whole");
			fig.toggleClass("is-whole", on);
			frame.setAttr("aria-pressed", String(on));
			frame.setAttr("title", on ? T.picCut : T.picWhole);
		});
		const gone = (p: NewsPicture) => {
			got.delete(p);
			thumbs.get(p)?.remove();
			thumbs.delete(p);
			const next = list.find((q) => got.has(q));
			if (!got.size && asked === list.length) fig.remove();
			else if (now === p || !now) next ? show(next) : undefined;
			row.hidden = thumbs.size < 2;
		};
		let asked = 0;
		row.hidden = true;
		list.forEach((p, i) => {
			const b = row.createEl("button", { cls: `mlmo-thumb${p.shot ? " is-shot" : ""}`, attr: { type: "button", "aria-pressed": "false", "aria-label": T.picNo(i + 1, p.caption), title: p.caption } });
			thumbs.set(p, b);
			b.addEventListener("click", () => show(p));
			void this.host.picture(p.link).then((url) => {
				asked++;
				if (!url) return gone(p);
				got.set(p, url);
				const img = b.createEl("img", { attr: { alt: "", src: url } });
				img.addEventListener("error", () => gone(p));
				// in the order of the note: the first one that came leads until an earlier one comes
				if (!now || list.indexOf(p) < list.indexOf(now)) show(p);
				else row.hidden = thumbs.size < 2;
			});
		});
	}

	// ───────── small news ─────────

	private small(el: HTMLElement, kind: NewsKind, n: NewsRead, groups: NewsGroup[]): void {
		this.kicker(el, kind, n);
		el.createEl("h1", { cls: "is-mid", text: T.newsRest });
		this.groups(el, groups);
	}
	private groups(el: HTMLElement, groups: NewsGroup[]): void {
		if (!groups.length) return;
		const box = el.createDiv({ cls: "mlmo-groups" });
		for (const g of groups) {
			const s = box.createEl("section");
			s.createEl("h2", { text: g.title });
			const parts = s.createDiv({ cls: "mlmo-parts" });
			for (const x of g.items) {
				const { head, rest } = splitDash(x.title);
				if (!x.paras.length && !rest && !x.picture && !x.number && !x.chart) parts.createEl("p", { text: head });
				else {
					const b = this.fold(parts, `${g.title}|${x.title}`, head, "", (body) => {
						if (x.picture) this.picture(body, x.picture);
						if (x.number) this.numbers(body, x.number);
						if (x.chart) drawChart(body, x.chart, (e, t, u) => this.link(e, t, u));
						if (rest) this.prose(body, rest);
						this.groupBody(body, x);
					});
					// something to see in front of every title that has it: the picture, else the first figure, else a sign of the chart
					const mark = x.number ? () => this.figureThumb(b, x.number!.rows[0].value) : x.chart ? () => this.chartThumb(b) : () => undefined;
					if (x.picture) this.thumb(b, x.picture, mark);
					else mark();
				}
			}
		}
	}
	/** The picture of a small item, small, in front of its title. Not there when it can't be had. */
	private thumb(b: HTMLElement, p: NewsPicture, instead: () => void): void {
		const box = createSpan({ cls: `mlmo-thumb is-item${p.shot ? " is-shot" : ""}`, attr: { "aria-hidden": "true" } });
		b.prepend(box);
		b.addClass("has-thumb");
		const off = () => {
			box.remove();
			b.removeClass("has-thumb");
			instead();
		};
		void this.host.picture(p.link).then((url) => {
			if (!url) return off();
			box.createEl("img", { attr: { alt: "", src: url } }).addEventListener("error", off);
		});
	}
	/** The first figure of an item where its picture would be. Said again in the box, so not read twice. */
	private figureThumb(b: HTMLElement, value: string): void {
		const box = createSpan({ cls: `mlmo-thumb is-item is-figure${value.length > 5 ? (value.length > 8 ? " is-longer" : " is-long") : ""}`, text: value, attr: { "aria-hidden": "true" } });
		b.prepend(box);
		b.addClass("has-thumb");
	}
	private chartThumb(b: HTMLElement): void {
		const box = createSpan({ cls: "mlmo-thumb is-item is-sign", attr: { "aria-hidden": "true" } });
		setIcon(box, "bar-chart-3");
		b.prepend(box);
		b.addClass("has-thumb");
	}
	/** Figures as the note writes them, large, each with what it counts; the source under them. */
	private numbers(el: HTMLElement, n: NewsNumber): void {
		const fig = el.createEl("figure", { cls: "mlmo-nums" });
		if (n.title) fig.createEl("b", { cls: "mlmo-nums-t", text: n.title });
		const dl = fig.createEl("dl");
		for (const r of n.rows) {
			const d = dl.createDiv();
			d.createEl("dt", { text: r.label });
			d.createEl("dd", { text: r.value });
		}
		const cap = fig.createEl("figcaption");
		cap.appendText(`${T.source}: `);
		if (n.url) this.link(cap, n.source, n.url);
		else cap.appendText(n.source);
	}
	private groupItems(el: HTMLElement, items: NewsGroup["items"]): void {
		for (const x of items) {
			el.createEl("h3", { text: x.title });
			this.groupBody(el, x);
		}
	}
	private groupBody(el: HTMLElement, x: NewsGroup["items"][number]): void {
		this.paras(el, x.paras);
		if (x.links.length || x.mark) {
			const row = el.createDiv({ cls: "mlmo-linkrow" });
			this.chips(row, x.mark ? [x.mark] : []);
			for (const l of x.links) this.link(row, l.text, l.url);
		}
	}
}
