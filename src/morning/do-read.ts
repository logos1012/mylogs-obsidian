/**
 * 「아침 시작」 책 읽기: the book is read elsewhere (밀리의 서재), and here is where it is noted: which
 * book, from which page to which, what the pages said (요약) and what the reader makes of it (내 생각).
 *
 * The day's record is the one place the words live. 「읽기 시작」 opens a small window above other
 * apps (`./do-float.ts`) that writes into the same record; while it is open the boxes here only show.
 * When the step is left the day is written into the book's note, `08 My Life/독서/{책}.md`.
 */

import { normalizePath, Notice, TFile, TFolder } from "obsidian";
import { hasNote, notePath, pagesRead, parsePage, reached, readFrom, withEntry } from "./do-model.ts";
import { FLOAT_PLACE, floatAvailable, FloatWindow } from "./do-float.ts";
import { button, watch } from "./do-ui.ts";
import type { DoHost } from "./do-view.ts";
import type { Read } from "./model.ts";
import { T } from "./strings.ts";

const KEEP_MS = 600;

export class ReadDesk {
	private el: HTMLElement | null = null;
	private float: FloatWindow;
	private timer = 0;
	private pending: Partial<Read> | null = null;
	private closed = false;
	private writing: Promise<void> = Promise.resolve();

	constructor(private readonly host: DoHost) {
		const app = host.plugin.app;
		this.float = new FloatWindow(
			{ load: () => app.loadLocalStorage(FLOAT_PLACE) as unknown, save: (v) => app.saveLocalStorage(FLOAT_PLACE, v) },
			{
				text: (m) => {
					this.put({ from: parsePage(m.from) ?? 0, to: parsePage(m.to) ?? 0, sum: m.sum, think: m.think }, true);
					this.host.active();
					this.mirror();
				},
				done: () => {
					this.flush();
					this.repaint(true);
				},
				closed: () => {
					this.flush();
					this.repaint();
				},
			},
		);
	}

	private get app() {
		return this.host.plugin.app;
	}
	private get goal(): number {
		return this.host.plugin.settings.morning.readGoal;
	}
	/** The day as it will be once what was typed is kept. */
	private now(): Read {
		const s = this.host.plugin.settings.morning;
		const d = this.host.day().read;
		return { title: d?.title ?? s.readTitle, from: d?.from ?? 0, to: d?.to ?? 0, sum: d?.sum ?? "", think: d?.think ?? "", ...(d?.note ? { note: d.note } : {}), ...this.pending };
	}

	fulfilled(): boolean {
		const d = this.host.day();
		const r = this.now();
		return reached(r, this.goal) && !!((r.sum ?? "").trim() || (r.think ?? "").trim() || (d.book ?? []).some((b) => b.trim()));
	}

	/** Keep what changed; `soon`: a little later, so that every letter is not a save. */
	private put(next: Partial<Read>, soon = false): void {
		if (this.host.again()) return;
		this.pending = { ...this.pending, ...next };
		window.clearTimeout(this.timer);
		if (soon) this.timer = window.setTimeout(() => this.flush(), KEEP_MS);
		else this.flush();
	}

	private flush(): void {
		window.clearTimeout(this.timer);
		const p = this.pending;
		this.pending = null;
		if (!p || this.host.again()) return;
		const s = this.host.plugin.settings.morning;
		const was = this.host.day().read;
		const next: Read = { title: was?.title ?? s.readTitle, from: was?.from ?? 0, to: was?.to ?? 0, sum: was?.sum ?? "", think: was?.think ?? "", ...(was?.note ? { note: was.note } : {}), ...p };
		next.title = next.title.trim().replace(/\s+/g, " ");
		const same = was && was.title === next.title && was.from === next.from && was.to === next.to && (was.sum ?? "") === next.sum && (was.think ?? "") === next.think;
		// only what was typed: a title and a page carried over are not a record yet
		const empty = !was && !next.to && !next.sum && !next.think && next.title === s.readTitle && next.from === (readFrom(this.host.plugin.settings.morningDays, this.host.date, next.title) ?? 0);
		if (same || empty) return;
		this.host.change((d) => ({ ...d, read: next }));
		if (next.title !== s.readTitle) {
			s.readTitle = next.title;
			void this.host.plugin.saveSettingsQuiet().catch((e) => console.error("[MyLogs] 아침 시작", e));
		}
		this.host.repaint();
	}

	async leave(): Promise<void> {
		this.take();
		this.flush();
		await this.writeNote();
	}

	async done(): Promise<void> {
		this.float.close();
		await this.leave();
	}

	close(): void {
		this.closed = true;
		this.take();
		this.float.close();
		this.flush();
		void this.writeNote();
	}

	/** The boxes on the screen, when they are the ones being typed in. */
	private take(): void {
		const el = this.el;
		if (!el || !el.isConnected || this.float.open || this.host.again()) return;
		const v = (c: string) => el.querySelector<HTMLInputElement | HTMLTextAreaElement>(c)?.value;
		const title = v(".mlmo-read-t");
		if (title === undefined) return;
		this.pending = { ...this.pending, title, from: parsePage(v(".mlmo-read-from") ?? "") ?? 0, to: parsePage(v(".mlmo-read-to") ?? "") ?? 0, sum: v(".mlmo-read-sum") ?? "", think: v(".mlmo-read-think") ?? "" };
	}

	/** The day into the book's note: a new note, a new entry on top, or today's entry again. */
	private writeNote(): Promise<void> {
		this.writing = this.writing
			.then(async () => {
				const r = this.host.day().read;
				if (this.host.again() || !hasNote(r)) return;
				const path = normalizePath(notePath(r!.title));
				if (!path) return;
				const date = this.host.date;
				const f = this.app.vault.getAbstractFileByPath(path);
				if (f instanceof TFile) await this.app.vault.process(f, (text) => withEntry(text, r!, date));
				else {
					const dir = path.slice(0, path.lastIndexOf("/"));
					let cur = "";
					for (const part of dir.split("/")) {
						cur = cur ? `${cur}/${part}` : part;
						if (!(this.app.vault.getAbstractFileByPath(cur) instanceof TFolder)) await this.app.vault.createFolder(cur);
					}
					await this.app.vault.create(path, withEntry(null, r!, date));
				}
				if (r!.note !== path) this.host.change((d) => (d.read ? { ...d, read: { ...d.read, note: path } } : d));
			})
			.catch((e) => {
				console.error("[MyLogs] 아침 시작 독서 노트", e);
				new Notice(T.doNoteFailed, 10000);
			});
		return this.writing;
	}

	private async openFloat(): Promise<void> {
		this.take();
		this.flush();
		const r = this.now();
		const ok = await this.float.show(
			{ title: r.title, from: r.from ? String(r.from) : "", to: r.to ? String(r.to) : "", sum: r.sum ?? "", think: r.think ?? "", left: this.host.left("read"), goal: this.goal },
			{ name: T.doFloatName, from: T.doReadFrom, to: T.doReadTo, page: T.doPage, sum: T.doReadSum, think: T.doReadThink, done: T.doFloatDone, fold: T.doFloatFold, close: T.doFloatClose, saved: T.doFloatSaved, noTitle: T.doFloatNoTitle },
		);
		if (this.closed) return void this.float.close();
		if (!ok) new Notice(T.doFloatFailed, 8000);
		else this.host.active();
		this.repaint();
	}

	draw(el: HTMLElement): void {
		this.el = el.createDiv({ cls: "mlmo-read" });
		this.paint();
	}

	private repaint(focus = false): void {
		if (this.closed) return;
		this.paint(focus);
		this.host.repaint();
	}

	/** While the window is open: show here what is typed there. */
	private mirror(): void {
		const el = this.el;
		if (!el || !el.isConnected) return;
		const r = this.now();
		const set = (c: string, v: string) => {
			const x = el.querySelector<HTMLInputElement | HTMLTextAreaElement>(c);
			if (x && x.value !== v) x.value = v;
		};
		set(".mlmo-read-from", r.from ? String(r.from) : "");
		set(".mlmo-read-to", r.to ? String(r.to) : "");
		set(".mlmo-read-sum", r.sum ?? "");
		set(".mlmo-read-think", r.think ?? "");
		this.mark();
	}

	private mark(): void {
		const m = this.el?.querySelector<HTMLElement>(".mlmo-read-m");
		if (!m) return;
		const r = this.now();
		const n = pagesRead(r);
		m.setText(reached(r, this.goal) ? T.doReadReached(n, this.goal) : T.doReadSoFar(n, this.goal));
		m.toggleClass("is-done", reached(r, this.goal));
	}

	private paint(focus = false): void {
		const el = this.el;
		if (!el || !el.isConnected) return;
		el.empty();
		const again = this.host.again();
		const out = this.float.open;
		const locked = again || out;
		const s = this.host.plugin.settings.morning;
		const r = this.now();

		const title = el.createEl("input", { cls: "mlmo-read-t", attr: { type: "text", placeholder: T.doReadTitle, "aria-label": T.doReadTitle, maxlength: "120" } });
		title.value = r.title;
		const pages = el.createDiv({ cls: "mlmo-read-p" });
		const num = (cls: string, word: string, v: number) => {
			const x = pages.createEl("input", { cls, attr: { type: "text", inputmode: "numeric", placeholder: word, "aria-label": word, maxlength: "5" } });
			x.value = v > 0 ? String(v) : "";
			return x;
		};
		const carried = readFrom(this.host.plugin.settings.morningDays, this.host.date, title.value);
		const from = num("mlmo-read-from", T.doReadFrom, r.from || carried || 0);
		pages.createSpan({ text: "→", attr: { "aria-hidden": "true" } });
		const to = num("mlmo-read-to", T.doReadTo, r.to);
		pages.createSpan({ text: T.doPage });
		pages.createSpan({ cls: "mlmo-read-m", attr: { "aria-live": "polite" } });
		if (!again && floatAvailable()) {
			if (out) button(pages, T.doFloatBack, () => this.float.close(), "mlmo-read-float", "arrow-down-left");
			else button(pages, T.doFloatOpen, () => void this.openFloat(), "is-main mlmo-read-float", "book-open");
		}
		if (out) el.createEl("p", { cls: "mlmo-read-out", text: T.doFloatOut });
		else if (!again && !floatAvailable()) el.createEl("p", { cls: "mlmo-muted", text: T.doFloatNone });
		else if (!again) el.createEl("p", { cls: "mlmo-muted", text: s.readTitle || r.title ? T.doFloatSay : T.doReadFirst });

		const keep = () => {
			if (locked) return;
			this.take();
			this.flush();
			this.mark();
		};
		const inputs = [title, from, to];
		const area = (cls: string, word: string, hint: string, v: string) => {
			el.createEl("label", { cls: "mlmo-read-l", text: word, attr: { for: cls } });
			const x = el.createEl("textarea", { cls: `mlmo-read-box ${cls}`, attr: { id: cls, placeholder: hint, spellcheck: "false" } });
			x.value = v;
			x.readOnly = locked;
			watch(x, {
				typed: () => {
					if (locked) return;
					this.put({ [cls === "mlmo-read-sum" ? "sum" : "think"]: x.value }, true);
					this.host.active();
				},
				left: keep,
			});
			return x;
		};
		const sum = area("mlmo-read-sum", T.doReadSum, T.doReadSumHint(this.goal), r.sum ?? "");
		area("mlmo-read-think", T.doReadThink, T.doReadThinkHint, r.think ?? "");
		for (const x of inputs) {
			x.disabled = locked;
			x.addEventListener("blur", keep);
			x.addEventListener("change", keep);
			x.addEventListener("keydown", (e) => {
				if (e.key !== "Enter" || e.isComposing) return;
				e.preventDefault();
				e.stopPropagation();
				keep();
				(x === title ? from : x === from ? to : sum).focus();
			});
		}
		const old = (this.host.day().book ?? []).filter((b) => b.trim());
		if (old.length) {
			el.createEl("label", { cls: "mlmo-read-l", text: T.book });
			const ul = el.createEl("ul", { cls: "mlmo-eng-notes" });
			for (const b of old) ul.createEl("li", { text: b });
		}
		const note = this.host.day().read?.note;
		if (note) el.createEl("p", { cls: "mlmo-muted mlmo-read-note", text: T.doNoteAt(note) });
		this.mark();
		if (focus && !locked) sum.focus({ preventScroll: true });
	}
}
