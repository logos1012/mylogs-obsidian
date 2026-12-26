/** What the screens of 「아침 시작」 need from `obsidian`, in a browser. The build puts it in the module's place. */

import momentLib from "moment";
import { ICONS } from "./icons.ts";
import { call } from "./net.ts";

export const moment = momentLib;
export const Platform = { isMobile: true, isPhone: true, isTablet: false, isMobileApp: false, isDesktop: false, isDesktopApp: false, isIosApp: false, isAndroidApp: false, isMacOS: false, isWin: false, isLinux: false, isSafari: true };

export const normalizePath = (p: string) =>
	p
		.replace(/[\u00A0\u202F]/g, " ")
		.replace(/\\/g, "/")
		.replace(/\/{2,}/g, "/")
		.replace(/^\/+|\/+$/g, "")
		.normalize("NFC") || "/";

export class TAbstractFile {
	readonly path: string;
	constructor(path: string) {
		this.path = path;
	}
	get name(): string {
		return this.path.slice(this.path.lastIndexOf("/") + 1);
	}
}
export class TFile extends TAbstractFile {
	get extension(): string {
		return this.name.slice(this.name.lastIndexOf(".") + 1);
	}
	get basename(): string {
		return this.name.replace(/\.[^.]+$/, "");
	}
}
export class TFolder extends TAbstractFile {
	children: TAbstractFile[] = [];
}

export function setIcon(el: HTMLElement, name: string): void {
	const d = ICONS[name];
	if (!d) console.warn("no icon", name);
	el.innerHTML = d ? `<svg xmlns="http://www.w3.org/2000/svg" class="svg-icon" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>` : "";
}

/** A word at the top of the screen for a few seconds. */
export class Notice {
	readonly messageEl: HTMLElement;
	readonly noticeEl: HTMLElement;
	constructor(text: string, ms = 5000) {
		let box = document.getElementById("mw-notices");
		if (!box) {
			box = document.createElement("div");
			box.id = "mw-notices";
			box.setAttribute("role", "status");
			document.body.appendChild(box);
		}
		this.noticeEl = this.messageEl = document.createElement("div");
		this.messageEl.className = "mw-notice";
		this.messageEl.textContent = text;
		this.messageEl.addEventListener("click", () => this.hide());
		box.appendChild(this.messageEl);
		if (ms) window.setTimeout(() => this.hide(), ms);
	}
	setMessage(text: string): this {
		this.messageEl.textContent = text;
		return this;
	}
	hide(): void {
		this.messageEl.remove();
	}
}
export class Scope {
	register(): void {}
	unregister(): void {}
}

export function debounce<A extends unknown[]>(fn: (...a: A) => void, ms = 0, again = false): (...a: A) => void {
	let t = 0;
	return (...a) => {
		if (t && !again) return;
		window.clearTimeout(t);
		t = window.setTimeout(() => {
			t = 0;
			fn(...a);
		}, ms);
	};
}

/** Only the book searches ask for an address, and the server makes that address itself from the title. */
export async function requestUrl(o: { url: string } | string): Promise<{ status: number; json: unknown; text: string }> {
	const u = new URL(typeof o === "string" ? o : o.url);
	const item = u.pathname === "/shop/wproduct.aspx";
	const from = u.hostname === "www.googleapis.com" ? "google" : u.hostname === "openlibrary.org" ? "openlibrary" : u.hostname === "www.aladin.co.kr" ? (item ? "aladin-item" : "aladin") : "";
	const title = from === "google" ? (u.searchParams.get("q") ?? "").replace(/^(intitle|isbn):/, "") : (u.searchParams.get(from === "aladin" ? "SearchWord" : from === "aladin-item" ? "ItemId" : u.searchParams.has("isbn") ? "isbn" : "title") ?? "");
	if (!from) return { status: 0, json: null, text: "" };
	const r = await call(`/api/books?${new URLSearchParams({ from, title })}`);
	// 알라딘 answers with a page: it is read here, on the phone, by the plugin's own parser
	const html = (r.body as { html?: unknown } | null)?.html;
	return { status: r.status, json: r.body, text: typeof html === "string" ? html : "" };
}

/* Names some module around the screens asks for; none of them is ever drawn here. */
class Nothing {
	constructor() {
		throw new Error("not on the web");
	}
}
export {
	Nothing as AbstractInputSuggest,
	Nothing as App,
	Nothing as Component,
	Nothing as FileSystemAdapter,
	Nothing as FileView,
	Nothing as FuzzySuggestModal,
	Nothing as ItemView,
	Nothing as MarkdownRenderer,
	Nothing as MarkdownView,
	Nothing as Menu,
	Nothing as Modal,
	Nothing as Plugin,
	Nothing as PluginSettingTab,
	Nothing as Setting,
	Nothing as SuggestModal,
};
export const setTooltip = () => undefined;
export const parseYaml = () => ({});
