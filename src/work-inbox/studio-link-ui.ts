/** 「스튜디오에서 만들기」 and the steps of the video, drawn from what the app wrote (`./studio-link.ts`). */

import { Notice, Platform, setIcon } from "obsidian";
import { STUDIO_APP_URL, type StudioWork } from "./studio-link.ts";
import { STUDIO_ROOM } from "./studio-room.ts";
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

/** Opens the app. false: not a Mac, so it only says where the app is. */
export async function openStudioApp(): Promise<boolean> {
	if (!here()) {
		new Notice(S.studioMacOnly);
		return false;
	}
	await openStudio(STUDIO_APP_URL);
	return true;
}

export function studioButton(parent: HTMLElement, s: StudioWork, small = false): void {
	if (!here()) {
		if (!small) parent.createDiv({ cls: "pf-workspace-muted", text: S.studioMacOnly });
		return;
	}
	const b = parent.createEl("button", { cls: `wi-studio-btn ${small ? "is-small" : "is-big"}`, attr: { type: "button" } });
	if (!small) b.createEl("img", { cls: "wi-studio-room", attr: { src: STUDIO_ROOM, alt: "", draggable: "false" } });
	const text = b.createSpan({ cls: "wi-studio-text" });
	text.createSpan({ cls: "wi-studio-title", text: S.studioOpen });
	const now = s.steps.find((x) => x.state === "now")?.text || s.stage;
	if (!small && now) text.createSpan({ cls: "wi-studio-now", text: S.studioStep(now) });
	setIcon(b.createSpan({ cls: "wi-studio-play", attr: { "aria-hidden": "true" } }), "play");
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
