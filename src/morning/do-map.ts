/**
 * 「아침 시작」 글쓰기 · 주제 글: the mind map beside the text.
 *
 * The same map as in 「책 쓰기」 (a chapter's `map`, or the map of the whole book) and in the 글쓰기
 * 스튜디오 (the day's map of the topic): the same files, drawn with the same editor (`../mindmap`).
 * Nothing new is stored but which side was open.
 */

import { Notice, type TFile } from "obsidian";
import { ConflictError, sameMap, saveText } from "../book/store.ts";
import { MindmapEditor } from "../mindmap/editor.ts";
import { type MapSidePrefs as Prefs, parseMapSide } from "./do-model.ts";
import type { DoHost } from "./do-view.ts";
import { button } from "./do-ui.ts";
import { T } from "./strings.ts";

const PREFS = "mylogs-morning-map";

export interface MapSource {
	/** Which text the map belongs to: another key is another map. */
	key: string;
	/** More than one map to choose from (「이 꼭지」 · 「책 전체」). */
	scopes?: readonly { id: string; label: string }[];
	find(scope: string): TFile | null;
	/** Make the map and tie it to the text. */
	make(scope: string): Promise<TFile | null>;
	/** A drawing that could not be saved over a map changed elsewhere: kept here. Returns its path. */
	aside(name: string, text: string): Promise<string>;
}

export class MapSide {
	private wrap: HTMLElement | null = null;
	private bar: HTMLElement | null = null;
	private pane: HTMLElement | null = null;
	private src: () => MapSource | null = () => null;
	private map: { file: TFile; ed: MindmapEditor; base: string; key: string } | null = null;
	private shown = "";
	private busy = false;

	constructor(private readonly host: DoHost) {}

	private get app() {
		return this.host.plugin.app;
	}
	private get prefs(): Prefs {
		return parseMapSide(this.app.loadLocalStorage(PREFS));
	}
	private setPrefs(p: Partial<Prefs>): void {
		this.app.saveLocalStorage(PREFS, JSON.stringify({ ...this.prefs, ...p }));
	}

	/** `wrap` holds the text (already drawn into it); the bar goes above it and the map beside it. */
	mount(wrap: HTMLElement, src: () => MapSource | null): void {
		this.shut();
		this.wrap = wrap;
		this.src = src;
		this.bar = createDiv({ cls: "mlmo-map-bar" });
		wrap.prepend(this.bar);
		this.pane = wrap.createDiv({ cls: "mlmo-map" });
		this.paint();
	}

	/** The text beside changed (another chapter, the topic loaded): the map follows. */
	refresh(): void {
		if (!this.wrap?.isConnected) return;
		const s = this.src();
		const key = s ? `${s.key}|${this.scopeOf(s)}` : "";
		if (key !== this.shown) this.paint();
	}

	/** The step is left or the screen closes: what was drawn is written. */
	shut(): void {
		// flush() inside destroy() writes through `changed`, which needs `this.map` still set
		this.map?.ed.destroy();
		this.map = null;
		this.shown = "";
	}

	private scopeOf(s: MapSource): string {
		const all = s.scopes ?? [];
		const want = this.prefs.scope;
		return all.find((x) => x.id === want)?.id ?? all[0]?.id ?? "";
	}

	private toggle(): void {
		this.setPrefs({ open: !this.prefs.open });
		this.paint();
		if (!this.prefs.open) this.wrap?.querySelector<HTMLElement>("textarea")?.focus({ preventScroll: true });
	}

	private paint(): void {
		const wrap = this.wrap;
		const bar = this.bar;
		const pane = this.pane;
		if (!wrap || !bar || !pane || !wrap.isConnected) return;
		const open = this.prefs.open;
		const s = this.src();
		wrap.toggleClass("is-map", open);
		bar.empty();
		button(bar, open ? T.mapClose : T.mapOpen, () => this.toggle(), `is-plain mlmo-map-btn${open ? " is-on" : ""}`, open ? "panel-right-close" : "git-fork").setAttr("aria-expanded", String(open));
		this.shut();
		pane.empty();
		pane.hidden = !open;
		if (!open) return;
		const head = pane.createDiv({ cls: "mlmo-map-h" });
		button(head, T.mapBack, () => this.toggle(), "is-plain mlmo-map-back", "arrow-left");
		if (!s) return void pane.createEl("p", { cls: "mlmo-muted mlmo-map-none", text: T.mapWait });
		const scope = this.scopeOf(s);
		this.shown = `${s.key}|${scope}`;
		if (s.scopes && s.scopes.length > 1) {
			const seg = head.createDiv({ cls: "mlmo-map-seg", attr: { role: "group", "aria-label": T.mapWhich } });
			for (const x of s.scopes) {
				const b = seg.createEl("button", { cls: `mlmo-btn is-plain${x.id === scope ? " is-on" : ""}`, text: x.label, attr: { type: "button", "aria-pressed": String(x.id === scope) } });
				b.addEventListener("click", () => {
					if (x.id === scope) return;
					this.setPrefs({ scope: x.id });
					this.paint();
				});
			}
		}
		const f = s.find(scope);
		if (!f) {
			const box = pane.createDiv({ cls: "mlmo-map-none" });
			box.createEl("p", { cls: "mlmo-muted", text: T.mapNone });
			button(box, T.mapMake, () => void this.make(s, scope), "is-main mlmo-map-make", "plus");
			return;
		}
		head.createSpan({ cls: "mlmo-muted mlmo-map-name", text: f.basename });
		void this.show(pane, f, this.shown);
	}

	private async make(s: MapSource, scope: string): Promise<void> {
		if (this.busy) return;
		this.busy = true;
		try {
			const f = await s.make(scope);
			if (!f) new Notice(T.mapMakeFailed);
		} catch (e) {
			console.error("[MyLogs] 아침 시작 마인드맵", e);
			new Notice(T.mapMakeFailed);
		} finally {
			this.busy = false;
		}
		this.paint();
	}

	private async show(pane: HTMLElement, f: TFile, key: string): Promise<void> {
		const el = pane.createDiv({ cls: "mlmo-map-body" });
		let text: string;
		try {
			text = await this.app.vault.read(f);
		} catch (e) {
			console.error("[MyLogs] 아침 시작 마인드맵", e);
			return void el.createEl("p", { cls: "mlmo-muted", text: T.mapReadFailed });
		}
		if (!el.isConnected || this.shown !== key) return;
		const ed = new MindmapEditor({ app: this.app, fallbackTitle: () => f.basename, changed: (t) => void this.save(t) }, el);
		this.map = { file: f, ed, base: text, key };
		ed.load(text);
	}

	private async save(text: string): Promise<void> {
		const m = this.map;
		if (!m || sameMap(m.base, text)) return;
		const before = m.base;
		m.base = text;
		this.host.active();
		try {
			await saveText(this.app, m.file, text, before);
		} catch (e) {
			if (!(e instanceof ConflictError)) {
				console.error("[MyLogs] 아침 시작 마인드맵", e);
				m.base = before;
				return void new Notice(T.mapSaveFailed);
			}
			// the map changed elsewhere: what was drawn here is kept beside it, and theirs is shown
			const s = this.src();
			let kept = "";
			try {
				kept = s ? await s.aside(m.file.basename, text) : "";
			} catch (x) {
				console.error("[MyLogs] 아침 시작 마인드맵", x);
			}
			try {
				m.base = await this.app.vault.read(m.file);
				if (this.map === m) m.ed.load(m.base);
			} catch (x) {
				console.error("[MyLogs] 아침 시작 마인드맵", x);
			}
			new Notice(kept ? T.mapClash(kept) : T.mapClashLost, 15000);
		}
	}
}
