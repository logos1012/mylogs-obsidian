/**
 * 예시 썸네일: when a video has no `thumbnail`, the Wake Up Jake brand frame (label paper, corner brackets,
 * REC dot, 「예시」 tag) with the title is drawn in the DOM. No image generation, no file.
 */

import type { Video } from "../studio/youtube-model.ts";
import { placeholder } from "./model.ts";

/** Fills `el` (a 16:9 box) with the placeholder; returns false when the video has a real thumbnail. */
export function drawPlaceholder(el: HTMLElement, v: Pick<Video, "kind" | "title" | "thumbnail" | "stage" | "start">, today: string, small = false): boolean {
	const ph = placeholder(v, today);
	if (!ph) return false;
	const box = el.createDiv({ cls: `wj-ph${small ? " is-sm" : ""}` });
	box.createSpan({ cls: "wj-ph-rec", text: "REC" });
	box.createSpan({ cls: "wj-ph-ex", text: "예시" });
	box.createSpan({ cls: "wj-ph-t", text: ph.title });
	if (ph.day) box.createSpan({ cls: "wj-ph-day", text: ph.day });
	return true;
}

/** A 16:9 thumbnail: the real one, or the placeholder. */
export function drawThumb(parent: HTMLElement, v: Pick<Video, "kind" | "title" | "thumbnail" | "stage" | "start">, today: string, cls = "", small = false): HTMLElement {
	const t = parent.createDiv({ cls: `wj-thumb ${cls}` });
	if (v.thumbnail) t.createEl("img", { attr: { src: v.thumbnail, alt: "", loading: "lazy", draggable: "false" } });
	else drawPlaceholder(t, v, today, small);
	return t;
}
