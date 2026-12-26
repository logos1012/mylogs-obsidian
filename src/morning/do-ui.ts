/** Small pieces the in-screen steps share. */

import { type App, setIcon, type TAbstractFile } from "obsidian";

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

/** A number with what it counts under it. */
export function stat(el: HTMLElement, value: string, name: string, cls = ""): void {
	const box = el.createDiv({ cls: `mlmo-stat ${cls}`.trim() });
	box.createDiv({ cls: "mlmo-stat-v", text: value });
	box.createDiv({ cls: "mlmo-stat-n", text: name });
}

export function bar(el: HTMLElement, ratio: number, name: string): void {
	const pct = Math.floor(Math.min(1, Math.max(0, ratio)) * 100);
	const box = el.createDiv({ cls: "mlmo-meter", attr: { role: "progressbar", "aria-label": name, "aria-valuemin": "0", "aria-valuemax": "100", "aria-valuenow": String(pct) } });
	box.createDiv().style.width = `${pct}%`;
}

/** Call `again` (once things settle) when a file under `folder()` changes. Returns how to stop. */
export function watchFolder(app: App, folder: () => string, again: () => void): () => void {
	let timer = 0;
	const seen = (f: TAbstractFile, old?: unknown) => {
		const root = folder();
		if (!root || ![f.path, typeof old === "string" ? old : ""].some((p) => p.startsWith(`${root}/`))) return;
		window.clearTimeout(timer);
		timer = window.setTimeout(again, 400);
	};
	const refs = [app.vault.on("modify", seen), app.vault.on("create", seen), app.vault.on("delete", seen), app.vault.on("rename", seen)];
	return () => {
		window.clearTimeout(timer);
		for (const r of refs) app.vault.offref(r);
	};
}
