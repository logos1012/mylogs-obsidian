import { Platform } from "obsidian";

/**
 * A hover card for list items (2026-11-30): lists show one line (제목); resting the mouse on an item
 * shows the whole thing — 제목, 세부 and a few meta rows. Desktop only: on a phone a tap opens the
 * item's own popover / sheet, which already shows everything.
 */

export interface HoverContent {
	title: string;
	detail?: string;
	/** Small label/value rows (프로젝트, 시각, 출처 …). Empty values are skipped. */
	rows?: [string, string][];
}

let card: HTMLElement | null = null;
let timer = 0;

export function hideHoverCard(): void {
	window.clearTimeout(timer);
	card?.remove();
	card = null;
}

function show(anchor: HTMLElement, c: HoverContent): void {
	hideHoverCard();
	if (!anchor.isConnected) return;
	const doc = anchor.doc;
	const el = doc.body.createDiv({ cls: "mylogs-hovercard", attr: { role: "tooltip" } });
	el.createDiv({ cls: "mylogs-hc-title", text: c.title });
	if (c.detail) el.createDiv({ cls: "mylogs-hc-detail", text: c.detail });
	const rows = (c.rows ?? []).filter(([, v]) => v && v.trim());
	if (rows.length) {
		const dl = el.createDiv({ cls: "mylogs-hc-rows" });
		for (const [k, v] of rows) {
			const r = dl.createDiv({ cls: "mylogs-hc-row" });
			r.createSpan({ cls: "mylogs-hc-k", text: k });
			r.createSpan({ cls: "mylogs-hc-v", text: v });
		}
	}
	const r = anchor.getBoundingClientRect();
	const vw = doc.documentElement.clientWidth;
	const vh = doc.documentElement.clientHeight;
	const w = Math.min(340, vw - 24);
	el.style.maxWidth = `${w}px`;
	const bw = Math.min(el.offsetWidth, w);
	const left = Math.max(12, Math.min(r.left, vw - bw - 12));
	const below = r.bottom + 6 + el.offsetHeight < vh - 12;
	el.style.left = `${left}px`;
	el.style.top = `${below ? r.bottom + 6 : Math.max(12, r.top - 6 - el.offsetHeight)}px`;
	card = el;
}

/**
 * Show `content()` after a short rest on `el`. Leaving, pressing, dragging or scrolling hides it.
 * Returns `el`.
 */
export function hoverCard<T extends HTMLElement>(el: T, content: () => HoverContent | null, delay = 350): T {
	if (Platform.isMobile) return el;
	el.addEventListener("mouseenter", () => {
		window.clearTimeout(timer);
		timer = window.setTimeout(() => {
			const c = content();
			if (c) show(el, c);
		}, delay);
	});
	for (const ev of ["mouseleave", "mousedown", "dragstart", "wheel"] as const) el.addEventListener(ev, hideHoverCard, { passive: true });
	return el;
}
