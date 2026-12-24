/** Small pieces the in-screen steps share. */

import { setIcon } from "obsidian";

export function button(el: HTMLElement, text: string, on: () => void, cls = "", icon = ""): HTMLButtonElement {
	const b = el.createEl("button", { cls: `mlmo-btn ${cls}`.trim(), attr: { type: "button" } });
	if (icon) setIcon(b.createSpan({ attr: { "aria-hidden": "true" } }), icon);
	b.createSpan({ text });
	b.addEventListener("click", on);
	return b;
}

/** A text box that tells when its words changed (once a Korean syllable is whole) and when it is left. */
export function watch(box: HTMLTextAreaElement | HTMLInputElement, on: { typed(): void; left?(): void }): void {
	let composing = false;
	box.addEventListener("compositionstart", () => (composing = true));
	box.addEventListener("compositionend", () => {
		composing = false;
		on.typed();
	});
	box.addEventListener("input", () => !composing && on.typed());
	box.addEventListener("blur", () => {
		composing = false;
		on.typed();
		on.left?.();
	});
}
