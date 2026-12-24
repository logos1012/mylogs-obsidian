/**
 * 「미디어」 (`mylogs-media`): the files in S3 with what the vault says about them (`./model.ts`).
 *
 * The S3 list is drawn first; which note uses which file follows when the notes are read. Read only:
 * nothing is written to the vault, and there is no 지우기 (the bucket keeps no old versions).
 */

import { debounce, ItemView, Platform, setIcon, type WorkspaceLeaf } from "obsidian";
import type MyLogsPlugin from "../main.ts";
import { sizeLabel } from "../projects/materials.ts";
import { s3Link } from "../studio/private-images.ts";
import { publicUrl } from "../studio/s3.ts";
import { s3Config } from "../studio/settings.ts";
import { mountAppNav } from "../ui/nav.ts";
import { tip } from "../ui/tip.ts";
import { listNotes, MediaLibrary } from "./library.ts";
import { dayOf, filterMedia, type Kind, type MediaFile, type MediaFilter, monthsOf, NO_FILTER, ownersOf } from "./model.ts";
import { M } from "./strings.ts";
import { Thumbs } from "./thumbs.ts";
import { KIND_ICON, MediaViewer, seenBadge } from "./viewer.ts";

export const VIEW_TYPE_MEDIA = "mylogs-media";
/** Cards drawn at once. */
const PAGE = 120;
const LAYOUT_KEY = "mylogs-media-layout";
type Layout = "gallery" | "list";

export class MediaView extends ItemView {
	plugin: MyLogsPlugin;
	private readonly library: MediaLibrary;
	private thumbs!: Thumbs;
	private filter: MediaFilter = { ...NO_FILTER };
	private layout: Layout = "gallery";
	private files: MediaFile[] = [];
	private drawnAs = "";
	private shown = PAGE;
	private gone = false;
	private loading = false;
	private scanning = false;
	private again = false;

	private countEl!: HTMLElement;
	private barEl!: HTMLElement;
	private sayEl!: HTMLElement;
	private stepEl!: HTMLElement;
	private bodyEl!: HTMLElement;

	constructor(leaf: WorkspaceLeaf, plugin: MyLogsPlugin) {
		super(leaf);
		this.plugin = plugin;
		this.library = new MediaLibrary(plugin);
	}

	getViewType(): string {
		return VIEW_TYPE_MEDIA;
	}
	getDisplayText(): string {
		return M.title;
	}
	getIcon(): string {
		return "images";
	}

	async onOpen(): Promise<void> {
		this.gone = false;
		this.contentEl.empty();
		this.contentEl.addClass("mylogs-media-container");
		mountAppNav(this);
		this.layout = this.app.loadLocalStorage(LAYOUT_KEY) === "list" ? "list" : "gallery";
		this.thumbs = new Thumbs(this.plugin.privateImages, this.contentEl);
		this.frame(this.contentEl.createDiv({ cls: "mylogs-media" }));

		const later = debounce(() => void this.readNotes(), 3000, true);
		this.registerEvent(this.app.vault.on("modify", () => later()));
		this.registerEvent(this.app.vault.on("create", () => later()));
		this.registerEvent(this.app.vault.on("delete", () => later()));
		this.registerEvent(this.app.vault.on("rename", () => later()));
		this.registerDomEvent(window, "online", () => void this.readAll());
		this.compute();
		void this.readAll();
	}

	async onClose(): Promise<void> {
		this.gone = true;
		this.thumbs.close();
		this.contentEl.empty();
	}

	settingsChanged(): void {
		if (this.gone) return;
		if (!this.library.lists.length) void this.readAll();
		else this.compute(true);
	}

	// ── reading ──

	private async readAll(): Promise<void> {
		if (this.loading || this.gone) return;
		if (this.library.missing()) return this.compute(true);
		this.loading = true;
		this.say();
		this.thumbs.forgive();
		const notes = this.readNotes();
		try {
			await this.library.readLists();
		} finally {
			this.loading = false;
		}
		if (this.gone) return;
		this.compute(true);
		await notes;
	}

	/** One reading at a time; a change meanwhile is read right after. */
	private async readNotes(): Promise<void> {
		if (this.gone || this.library.missing()) return;
		if (this.scanning) {
			this.again = true;
			return;
		}
		this.scanning = true;
		this.step(0, 0);
		// Obsidian knows its files only after the layout is ready.
		await new Promise<void>((r) => this.app.workspace.onLayoutReady(() => r()));
		try {
			do {
				this.again = false;
				await this.library.readNotes(
					(done, all) => this.step(done, all),
					() => this.gone,
				);
			} while (this.again && !this.gone);
		} finally {
			this.scanning = false;
		}
		if (this.gone) return;
		this.stepEl.empty();
		this.compute();
	}

	private step(done: number, all: number): void {
		// Small re-readings after an edit say nothing.
		if (!this.gone && (!this.library.scan || all > 500)) this.stepEl.setText(M.scanning(done, all));
	}

	/** Put lists and notes together; the cards are drawn anew only when something changed. */
	private compute(force = false): void {
		this.files = this.library.missing() ? [] : this.library.files();
		const as = JSON.stringify([this.files, this.library.scan?.unread.length ?? -1]);
		if (!force && as === this.drawnAs) return;
		this.drawnAs = as;
		this.bar();
		this.say();
		this.body();
	}

	// ── the frame ──

	private frame(root: HTMLElement): void {
		const head = root.createDiv({ cls: "mlm-head" });
		const t = head.createDiv({ cls: "mlm-titles" });
		t.createDiv({ cls: "mlm-eyebrow", text: M.eyebrow });
		const line = t.createDiv({ cls: "mlm-title-line" });
		line.createEl("h1", { text: M.title });
		this.countEl = line.createSpan({ cls: "mlm-count", attr: { role: "status" } });

		const seg = head.createDiv({ cls: "mlm-seg", attr: { role: "group", "aria-label": M.layout } });
		for (const [id, icon] of [["gallery", "layout-grid"], ["list", "list"]] as const) {
			const b = seg.createEl("button", { attr: { type: "button", "aria-pressed": String(this.layout === id) } });
			setIcon(b.createSpan({ cls: "mlm-ico" }), icon);
			b.createSpan({ text: M[id] });
			b.addEventListener("click", () => {
				if (this.layout === id) return;
				this.layout = id;
				this.app.saveLocalStorage(LAYOUT_KEY, id);
				seg.querySelectorAll("button").forEach((x) => x.setAttr("aria-pressed", String(x === b)));
				this.body();
			});
		}
		const re = head.createEl("button", { cls: "mlm-icon-btn", attr: { type: "button", "aria-label": M.refresh } });
		setIcon(re, "refresh-cw");
		re.addEventListener("click", () => void this.readAll());

		const find = root.createDiv({ cls: "mlm-find" });
		setIcon(find.createSpan({ cls: "mlm-ico" }), "search");
		const q = find.createEl("input", { attr: { type: "search", placeholder: M.search, "aria-label": M.search } });
		const type = debounce(() => this.choose({ query: q.value }), 180, true);
		q.addEventListener("input", () => type());

		this.barEl = root.createDiv({ cls: "mlm-bar" });
		this.sayEl = root.createDiv({ cls: "mlm-says", attr: { role: "status" } });
		this.stepEl = root.createDiv({ cls: "mlm-step" });
		this.bodyEl = root.createDiv({ cls: "mlm-body" });
	}

	private choose(change: Partial<MediaFilter>): void {
		this.filter = { ...this.filter, ...change };
		this.shown = PAGE;
		this.bar();
		this.say();
		this.body();
	}

	/** The files of the side now shown: the numbers in the bar must match what a click brings. */
	private ofSide(): MediaFile[] {
		return filterMedia(this.files, { ...NO_FILTER, side: this.plugin.settings.sideMode }, new Date());
	}

	private bar(): void {
		const files = this.ofSide();
		const el = this.barEl;
		const back = (el.ownerDocument.activeElement as HTMLElement | null)?.closest<HTMLElement>("[data-at]")?.dataset.at;
		el.empty();
		const f = this.filter;
		const kinds = el.createDiv({ cls: "mlm-chips", attr: { role: "group", "aria-label": M.kindLabel } });
		const count = (k: Kind) => files.filter((x) => x.kind === k).length;
		for (const k of ["", "photo", "video", "audio", "doc"] as const) {
			// sound is rare: shown when there is some
			if (k === "audio" && !count(k) && f.kind !== k) continue;
			const b = kinds.createEl("button", { text: k ? M.kinds[k] : M.all, attr: { type: "button", "aria-pressed": String(f.kind === k), "data-at": `kind-${k}` } });
			b.addEventListener("click", () => this.choose({ kind: k }));
		}
		const select = (at: string, label: string, value: string, options: [string, string][], set: (v: string) => void) => {
			const s = el.createEl("select", { cls: "dropdown", attr: { "aria-label": label, "data-at": at } });
			for (const [v, text] of options) s.createEl("option", { value: v, text });
			// chosen before, gone from the list now: still say what is chosen
			if (!options.some(([v]) => v === value)) s.createEl("option", { value, text: value.slice(value.indexOf(":") + 1) });
			s.value = value;
			s.toggleClass("is-set", !!value);
			s.addEventListener("change", () => set(s.value));
		};
		const owners = ownersOf(files).map(({ id, owner, count: n }): [string, string] => [id, `${owner.type === "none" ? M.noOwner : owner.name} (${n})`]);
		select("owner", M.ownerLabel, f.owner, [["", M.allOwners], ...owners], (owner) => this.choose({ owner }));
		select("seen", M.seenLabel, f.visibility, [["", M.seenAll], ["public", M.open], ["private", M.closed]], (v) => this.choose({ visibility: v as MediaFilter["visibility"] }));
		select("period", M.periodLabel, f.period, [["", M.allPeriods], ["7", M.lastDays(7)], ["30", M.lastDays(30)], ...monthsOf(files).map((m): [string, string] => [m, M.month(m)])], (period) => this.choose({ period }));
		const un = el.createEl("button", { cls: "mlm-unused", attr: { type: "button", "aria-pressed": String(f.unused), "data-at": "unused" } });
		setIcon(un.createSpan({ cls: "mlm-ico" }), "unlink");
		const n = files.filter((x) => x.use === "unused").length;
		un.createSpan({ text: n ? `${M.unused} ${n}` : M.unused });
		tip(un, M.unusedHelp);
		un.addEventListener("click", () => this.choose({ unused: !f.unused }));
		if (back) el.querySelector<HTMLElement>(`[data-at="${back}"]`)?.focus();
	}

	private unread(): number {
		return this.library.scan?.unread.length ?? 0;
	}

	private say(): void {
		const el = this.sayEl;
		el.empty();
		const line = (text: string, cls = "") => el.createEl("p", { cls, text });
		const missing = this.library.missing();
		if (missing) return void line(M.needKeys(missing), "is-problem");
		if (this.loading && !this.files.length) line(M.loading);
		for (const p of listNotes(this.library.lists)) line(p, "is-problem");
		const side = this.plugin.settings.sideMode;
		if (side !== "전체") line(M.sideOnly(side));
		if (!this.filter.unused) return;
		if (this.unread()) line(M.unusedUnread(this.unread()), "is-problem");
		else if (!this.library.scan) line(M.unusedWait);
		else {
			line(M.unusedHelp);
			line(M.unusedLeft);
		}
	}

	// ── the files ──

	private body(): void {
		const el = this.bodyEl;
		const now = new Date();
		const found = filterMedia(this.files, { ...this.filter, side: this.plugin.settings.sideMode }, now);
		const back = (el.ownerDocument.activeElement as HTMLElement | null)?.closest<HTMLElement>("[data-key]")?.dataset.key;
		const top = this.contentEl.scrollTop;
		this.thumbs.reset();
		el.empty();
		this.countEl.setText(this.files.length ? M.count(found.length, this.files.length) : "");
		if (!found.length) return this.none(el);

		let month = "";
		let list: HTMLElement | null = null;
		found.slice(0, this.shown).forEach((f, i) => {
			const m = dayOf(f.modified).slice(0, 7);
			if (!list || m !== month) {
				month = m;
				if (m) el.createEl("h2", { text: M.month(m) });
				list = el.createEl("ul", { cls: this.layout === "gallery" ? "mlm-grid" : "mlm-list" });
			}
			this.card(list.createEl("li"), f, () => this.openFile(found, i));
		});
		const rest = found.length - this.shown;
		if (rest > 0) {
			const more = el.createEl("button", { cls: "mlm-more", text: M.more(Math.min(PAGE, rest)), attr: { type: "button" } });
			more.addEventListener("click", () => {
				const from = this.shown;
				this.shown += PAGE;
				this.body();
				el.querySelectorAll<HTMLElement>("[data-key]")[from]?.focus();
			});
		}
		this.contentEl.scrollTop = top;
		if (back) this.focusOn(back);
	}

	private none(el: HTMLElement): void {
		if (this.library.missing() || (this.loading && !this.files.length)) return;
		const any = this.files.length > 0;
		if (!any && this.library.lists.some((l) => l.problem)) return;
		// not known yet: the lines above say so
		if (this.filter.unused && (this.unread() || !this.library.scan)) return;
		const box = el.createDiv({ cls: "mlm-empty" });
		const f = this.filter;
		const other = !!(f.query || f.kind || f.owner || f.visibility || f.period);
		box.createEl("p", { text: !any ? M.empty : f.unused && !other ? M.noUnused : M.noMatch });
		if (!any || !(other || f.unused)) return;
		const b = box.createEl("button", { text: M.reset, attr: { type: "button" } });
		b.addEventListener("click", () => {
			const q = this.contentEl.querySelector<HTMLInputElement>(".mlm-find input");
			if (q) q.value = "";
			this.choose({ ...NO_FILTER });
			q?.focus();
		});
	}

	private card(li: HTMLElement, f: MediaFile, open: () => void): void {
		const c = s3Config(this.plugin);
		const b = li.createEl("button", { cls: "mlm-card", attr: { type: "button", "data-key": f.key } });
		const pic = b.createSpan({ cls: "mlm-pic" });
		const box = pic.createSpan({ cls: "mlm-thumb", attr: { "aria-hidden": "true" } });
		setIcon(box.createSpan({ cls: "mlm-thumb-ico" }), KIND_ICON[f.kind]);
		if (f.ext && f.kind === "doc") box.createSpan({ cls: "mlm-ext", text: f.ext.toUpperCase() });
		if (f.thumbKey) this.thumbs.add(box, { key: f.thumbKey, src: f.open ? publicUrl(c, f.thumbKey) : s3Link(c.bucket, f.thumbKey) });
		if (f.kind === "video" && f.thumbKey) setIcon(pic.createSpan({ cls: "mlm-play", attr: { "aria-hidden": "true" } }), "play");
		const text = b.createSpan({ cls: "mlm-text" });
		text.createSpan({ cls: "mlm-name", text: f.name });
		if (f.ai) text.createSpan({ cls: "mlm-ai", text: f.ai });
		const meta = text.createSpan({ cls: "mlm-meta" });
		seenBadge(meta, f.open);
		if (f.owner.name) meta.createSpan({ cls: "mlm-owner", text: f.owner.name });
		meta.createSpan({ text: `${M.kinds[f.kind]} · ${sizeLabel(f.size)} · ${dayOf(f.modified).slice(5).replace("-", ".")}` });
		if (!f.viewKey) meta.createSpan({ text: M.noPreview });
		if (f.use === "unused") meta.createSpan({ cls: "mlm-off", text: M.unused });
		if (!Platform.isMobile) b.setAttr("title", f.name);
		b.addEventListener("click", open);
	}

	private openFile(files: MediaFile[], at: number): void {
		new MediaViewer(this.plugin, files, at, (key) => this.focusOn(key)).open();
	}

	private focusOn(key: string): void {
		if (this.gone) return;
		for (const b of Array.from(this.bodyEl.querySelectorAll<HTMLElement>("[data-key]"))) if (b.dataset.key === key) return b.focus({ preventScroll: true });
	}
}
