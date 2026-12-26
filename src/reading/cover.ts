/** A book's cover: the picture at its address, or one drawn with the title when there is none. */

import { bookTone } from "./model.ts";

export const TONES = 8;

/** `el` gets one child: `.mlbk-cover`. The picture is shown from its address; nothing is saved. */
export function drawCover(el: HTMLElement, b: { key: string; title: string; author?: string; cover?: string }, cls = ""): HTMLElement {
	const box = el.createDiv({ cls: `mlbk-cover mlbk-t${bookTone(b.key, TONES)} ${cls}`.trim(), attr: { role: "img", "aria-label": b.title } });
	const drawn = () => {
		box.empty();
		box.createDiv({ cls: "mlbk-cover-t", text: b.title });
		if (b.author) box.createDiv({ cls: "mlbk-cover-a", text: b.author });
	};
	if (!b.cover) {
		drawn();
		return box;
	}
	const img = box.createEl("img", { attr: { src: b.cover, alt: "", loading: "lazy", referrerpolicy: "no-referrer" } });
	img.addEventListener("error", drawn);
	return box;
}
