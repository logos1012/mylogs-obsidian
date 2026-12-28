/**
 * 책으로 보기 — chapters cut into real pages. The same page elements are shown on screen and
 * printed to PDF, so a line never lands on another page in the PDF.
 */

import { type Block, type Figure, isHidden, layoutOf, parseFigure, withoutNotes } from "./model.ts";
import { escapeHtml, inlineHtml } from "../writing/work/model.ts";

/** One thing to place on a page. `split`: may be cut between two lines. `keep`: stays with what follows. */
export interface Piece {
	html: string;
	split?: boolean;
	keep?: boolean;
	/** Picture target; its `<img data-pic>` gets a `src` before the pages are cut. */
	pic?: string;
}

const inline = (s: string) => inlineHtml(s.replace(/<!--.*?-->|%%.*?%%/g, "").replace(/<br\s*\/?>/gi, " "), () => null);
const cells = (row: string) =>
	row
		.trim()
		.replace(/^\||\|$/g, "")
		.split(/(?<!\\)\|/)
		.map((c) => inline(c.replace(/\\\|/g, "|").trim()));

const INLINE_PIC = /!\[\[[^\]]+\]\]|!\[[^\]]*\]\((?:<[^>]+>|[^)\s]+)\)/g;
const figurePiece = (f: Figure): Piece => ({ html: `<figure style="width:${f.width}%"><img data-pic="${escapeHtml(f.target)}" alt="">${f.caption ? `<figcaption>${inline(f.caption)}</figcaption>` : ""}</figure>`, pic: f.target });

/** A chapter as printable pieces (pure). */
export function piecesOf(text: string, part = ""): Piece[] {
	// 퇴고 메모 leave no trace: not even the space a hidden line would take
	const lines = withoutNotes(text.split(/\r\n|\n/));
	const { blocks, seps } = layoutOf(lines);
	const shown = blocks.filter((b) => !isHidden(b.kind) && !(b.kind === "blank" && seps.has(b.from)));
	while (shown.length && shown[shown.length - 1].kind === "blank") shown.pop();
	const out: Piece[] = [];
	const first = shown.findIndex((b) => b.kind !== "blank");
	shown.forEach((b: Block, i) => {
		if (i < first) return;
		const line = lines[b.from];
		const body = () => inline(line.slice(b.mark ?? 0).trim());
		switch (b.kind) {
			case "blank":
				if (shown[i - 1]?.kind !== "heading") out.push({ html: `<div class="bk-gap"></div>` });
				break;
			case "heading": {
				const sub = b.level === 2 && isSubtitle(blocks, b);
				const cls = b.level === 1 ? "bk-h1" : sub ? "bk-sub" : b.level === 2 ? "bk-h2" : "bk-h3";
				out.push({ html: `<div class="${cls}"${b.level === 1 && part ? ` data-part="${escapeHtml(part)}"` : ""}>${body()}</div>`, keep: true });
				break;
			}
			case "para": {
				if (inline(line.trim())) out.push({ html: `<p class="bk-p">${inline(line.trim())}</p>`, split: true });
				// a picture in the middle of a sentence is printed under it
				for (const m of line.match(INLINE_PIC) ?? []) {
					const f = parseFigure(m);
					if (f) out.push(figurePiece(f));
				}
				break;
			}
			case "quote":
				out.push({ html: `<p class="bk-quote">${body()}</p>`, split: true });
				break;
			case "list": {
				const num = /^\s*(\d+)[.)]/.exec(line)?.[1];
				out.push({ html: `<p class="bk-li" style="--lv:${b.level ?? 0}"><span class="bk-bullet">${num ? `${num}.` : "·"}</span>${body()}</p>`, split: true });
				break;
			}
			case "hr":
				out.push({ html: `<div class="bk-hr"></div>` });
				break;
			case "figure":
				out.push(figurePiece(b.fig!));
				break;
			case "slot":
				out.push({ html: `<figure><div class="bk-empty">그림${b.label ? `: ${escapeHtml(b.label)}` : ""}</div></figure>` });
				break;
			case "table": {
				const rows = lines.slice(b.from, b.to + 1);
				out.push({ html: `<table><thead><tr>${cells(rows[0]).map((c) => `<th>${c}</th>`).join("")}</tr></thead><tbody>${rows.slice(2).map((r) => `<tr>${cells(r).map((c) => `<td>${c}</td>`).join("")}</tr>`).join("")}</tbody></table>` });
				break;
			}
			case "code":
				out.push({ html: `<pre class="bk-code">${escapeHtml(lines.slice(b.from + 1, b.to).join("\n"))}</pre>` });
				break;
			case "box": {
				const inner = lines.slice(b.from + 1, b.to + 1).map((l) => plainQuote(l)).filter((l) => l.trim());
				const title = /^\s*>\s*\[![^\]]+\][+-]?\s*(.+)$/.exec(line)?.[1] ?? "";
				out.push({ html: `<div class="bk-box">${title ? `<div class="bk-box-t">${inline(title)}</div>` : ""}${inner.map((l) => `<div>${inline(l)}</div>`).join("")}</div>` });
				break;
			}
		}
	});
	return out;
}

const plainQuote = (l: string) => l.replace(/^\s*>\s?/, "").replace(/^\s*[-*+]\s+/, "· ");

/** The `##` right under the chapter title is its subtitle. */
export function isSubtitle(blocks: Block[], b: Block): boolean {
	for (let i = blocks.indexOf(b) - 1; i >= 0; i--) {
		if (blocks[i].kind === "blank" || blocks[i].note) continue;
		return blocks[i].kind === "heading" && blocks[i].level === 1;
	}
	return false;
}

export interface PageChapter {
	path: string;
	title: string;
	pieces: Piece[];
}

export interface Page {
	el: HTMLElement;
	chapter: number;
	no: number;
}

/** Line boxes of `el` as [top, bottom] pairs, first to last. */
function lineBoxes(el: HTMLElement): { top: number; bottom: number }[] {
	const r = el.ownerDocument.createRange();
	r.selectNodeContents(el);
	const lines: { top: number; bottom: number }[] = [];
	for (const q of Array.from(r.getClientRects())) {
		if (!q.height) continue;
		const last = lines[lines.length - 1];
		// same line when the boxes overlap by more than half
		if (last && Math.min(last.bottom, q.bottom) - Math.max(last.top, q.top) > Math.min(q.height, last.bottom - last.top) / 2) {
			last.top = Math.min(last.top, q.top);
			last.bottom = Math.max(last.bottom, q.bottom);
		} else if (!last || q.top > last.top) lines.push({ top: q.top, bottom: q.bottom });
	}
	return lines;
}

/** Cut `el` so that its first `keep` lines stay; returns the rest as a new element. */
function cutAfter(el: HTMLElement, lines: { top: number; bottom: number }[], keep: number): HTMLElement {
	const doc = el.ownerDocument;
	const mid = (lines[keep].top + lines[keep].bottom) / 2;
	const walker = doc.createTreeWalker(el, 4 /* text */);
	const r = doc.createRange();
	const cut = doc.createRange();
	outer: for (let n = walker.nextNode() as Text | null; n; n = walker.nextNode() as Text | null) {
		if (n.parentElement?.closest(".bk-bullet")) continue;
		r.selectNodeContents(n);
		const box = r.getBoundingClientRect();
		if (box.bottom < mid) continue;
		// first character of this node on the line
		let lo = 0;
		let hi = n.length - 1;
		const on = (i: number) => {
			r.setStart(n!, i);
			r.setEnd(n!, i + 1);
			const b = Array.from(r.getClientRects()).pop();
			return !!b && b.bottom > mid;
		};
		if (!on(hi)) continue;
		while (lo < hi) {
			const m = (lo + hi) >> 1;
			if (on(m)) hi = m;
			else lo = m + 1;
		}
		if (/[\uDC00-\uDFFF]/.test(n.data[lo] ?? "")) lo--;
		cut.setStart(n, lo);
		break outer;
	}
	cut.setEnd(el, el.childNodes.length);
	const rest = el.cloneNode(false) as HTMLElement;
	rest.appendChild(cut.extractContents());
	el.classList.add("is-cut");
	rest.classList.remove("is-cut");
	rest.classList.add("is-more");
	return rest;
}

/**
 * Lay the chapters out inside `holder` (attached, visible size, no transform). Each chapter starts a
 * page. `tick` runs between chapters so the screen stays alive; returning false stops.
 */
export async function paginate(holder: HTMLElement, chapters: PageChapter[], opt: { book: string; fill(img: HTMLImageElement, target: string, chapter: number): Promise<void>; tick?(done: number): Promise<boolean> }): Promise<Page[]> {
	const doc = holder.ownerDocument;
	const pages: Page[] = [];
	for (let c = 0; c < chapters.length; c++) {
		const ch = chapters[c];
		let body!: HTMLElement;
		let limit = 0;
		const newPage = () => {
			const no = pages.length + 1;
			const el = doc.createElement("section");
			el.className = `bk-page bk-type ${no % 2 ? "is-right" : "is-left"}`;
			body = doc.createElement("div");
			body.className = "bk-page-body";
			const foot = doc.createElement("div");
			foot.className = "bk-page-foot";
			const num = doc.createElement("b");
			num.textContent = String(no);
			const run = doc.createTextNode(no % 2 ? ch.title : opt.book);
			foot.append(...(no % 2 ? [run, num] : [num, run]));
			el.append(body, foot);
			holder.appendChild(el);
			pages.push({ el, chapter: c, no });
			limit = body.getBoundingClientRect().bottom + 0.5;
		};
		// pictures first: their height decides the page
		const made = await Promise.all(
			ch.pieces.map(async (p) => {
				const t = doc.createElement("template");
				t.innerHTML = p.html;
				// a template's own document never loads pictures: bring the piece into this one
				const el = doc.importNode(t.content.firstElementChild as HTMLElement, true);
				const img = p.pic ? el.querySelector("img") : null;
				if (img) await opt.fill(img, p.pic!, c);
				return el;
			}),
		);
		newPage();
		for (let i = 0; i < made.length; i++) {
			let el = made[i];
			body.appendChild(el);
			while (el.getBoundingClientRect().bottom > limit) {
				if (el.classList.contains("bk-gap")) {
					el.remove();
					break;
				}
				if (ch.pieces[i].split) {
					const lines = lineBoxes(el);
					let fit = 0;
					while (fit < lines.length && lines[fit].bottom <= limit) fit++;
					// no single line alone at the foot or head of a page
					if (lines.length - fit === 1) fit--;
					if (fit >= 2 && lines.length - fit >= 1) {
						const rest = cutAfter(el, lines, fit);
						newPage();
						body.appendChild(rest);
						el = rest;
						continue;
					}
				}
				if (body.firstElementChild === el) break; // taller than a page: shown as it is
				// move it over, with the headings right above it
				const carry: HTMLElement[] = [el];
				let k = i - 1;
				while (k >= 0 && ch.pieces[k].keep && carry[0].previousElementSibling === made[k] && made[k].previousElementSibling) carry.unshift(made[k--]);
				carry.forEach((x) => x.remove());
				newPage();
				body.append(...carry);
			}
		}
		if (opt.tick && !(await opt.tick(c + 1))) break;
	}
	return pages;
}

/** Page number → spread (page 1 stands alone on the right, like a book). */
export const spreadOf = (no: number) => Math.floor(no / 2);
export const spreadPages = (spread: number, total: number): [number | null, number | null] => {
	const l = spread * 2;
	return [l >= 1 && l <= total ? l : null, l + 1 <= total ? l + 1 : null];
};

