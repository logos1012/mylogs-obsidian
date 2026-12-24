/** 「스튜디오에서 만들기」 and the steps of the video, drawn from what the app wrote (`./studio-link.ts`). */

import { Notice, Platform, setIcon } from "obsidian";
import type { StudioWork } from "./studio-link.ts";
import { S } from "./strings.ts";

/** The app is on the Mac only. */
const here = () => Platform.isDesktopApp && Platform.isMacOS;

async function openStudio(url: string): Promise<void> {
	try {
		const { shell } = (window as unknown as { require(m: string): { shell: { openExternal(u: string): Promise<void> } } }).require("electron");
		await shell.openExternal(url);
	} catch {
		new Notice(S.studioFailed);
	}
}

export function studioButton(parent: HTMLElement, s: StudioWork, small = false): void {
	if (!here()) {
		if (!small) parent.createDiv({ cls: "pf-workspace-muted", text: S.studioMacOnly });
		return;
	}
	const b = parent.createEl("button", { cls: small ? "pf-btn wi-studio-small" : "pf-btn mod-cta wi-studio-open", attr: { type: "button" } });
	setIcon(b.createSpan({ cls: "wi-studio-ic" }), "clapperboard");
	b.createSpan({ text: S.studioOpen });
	b.addEventListener("click", () => void openStudio(s.url));
}

export function renderStudio(parent: HTMLElement, s: StudioWork): void {
	const box = parent.createDiv({ cls: "wi-studio" });
	studioButton(box, s);
	if (s.steps.length) {
		const ol = box.createEl("ol", { cls: "wi-studio-steps", attr: { "aria-label": S.studioSteps } });
		for (const x of s.steps) {
			const li = ol.createEl("li", { cls: `wi-studio-step${x.state ? ` is-${x.state}` : ""}`, attr: x.state === "now" ? { "aria-current": "step" } : {} });
			if (x.state === "done") setIcon(li.createSpan({ cls: "wi-studio-mark", attr: { "aria-label": S.studioDone } }), "check");
			li.createSpan({ text: x.text });
		}
	} else if (s.stage) box.createDiv({ cls: "pf-workspace-muted", text: S.studioNow(s.stage) });
	if (s.updated) box.createDiv({ cls: "wi-studio-time", text: S.studioUpdated(s.updated) });
}
