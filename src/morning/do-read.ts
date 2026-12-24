/**
 * 「아침 시작」 책 읽기: the book is read elsewhere (밀리의 서재), and here is where it is noted: which
 * book, from which page to which, passages copied from it (원문), what the pages said (요약) and what
 * the reader makes of it (내 생각). The book can be looked up by its title (`./book-info.ts`): ISBN,
 * 지은이, 출판사, 쪽수, so that the same book is meant every day and the pages say how far it is.
 *
 * The day's record is the one place the words live. 「읽기 시작」 opens a small window above other
 * apps (`./do-float.ts`) that writes into the same record; while it is open the boxes here only show.
 * When the step is left the day is written into the book's note under the wheel's 책 읽기 element,
 * `{요소}/02 산출물/{책}.md`, and a line of it into the element's record of the month, which is how
 * the wheel counts the day.
 */

import { normalizePath, Notice, requestUrl, TFile, TFolder } from "obsidian";
import { upsertSummary } from "../english/model.ts";
import { loadWheelCached } from "../flywheel/actions.ts";
import { recordPath, recordSkeleton } from "../flywheel/wheel.ts";
import { bookFar, type BookInfo, googleUrl, infoLine, infoOfNote, openLibraryUrl, parseGoogle, parseOpenLibrary } from "./book-info.ts";
import { hasNote, notePath, pagesRead, parsePage, reached, READ_ELEMENT, READ_PREFIX, readFrom, readingElement, readRecordLine, withEntry } from "./do-model.ts";
import { FLOAT_PLACE, floatAvailable, FloatWindow } from "./do-float.ts";
import { button, watch } from "./do-ui.ts";
import type { DoHost } from "./do-view.ts";
import type { Read } from "./model.ts";
import { T } from "./strings.ts";

const KEEP_MS = 600;

/** Books of that title: Google Books first, Open Library when it has none or cannot be reached. Only the title is sent. */
export async function findBooks(title: string): Promise<{ from: "google" | "openlibrary" | ""; books: BookInfo[] }> {
	const get = async (url: string): Promise<unknown> => {
		const r = await requestUrl({ url, throw: false });
		if (r.status !== 200) throw new Error(`HTTP ${r.status}`);
		return r.json as unknown;
	};
	try {
		const books = parseGoogle(await get(googleUrl(title)));
		if (books.length) return { from: "google", books };
	} catch (e) {
		console.warn("[MyLogs] 책 찾기 Google Books", e);
	}
	try {
		const books = parseOpenLibrary(await get(openLibraryUrl(title)));
		if (books.length) return { from: "openlibrary", books };
	} catch (e) {
		console.warn("[MyLogs] 책 찾기 Open Library", e);
	}
	return { from: "", books: [] };
}

type Element = { id: string; name: string; folder: string };

export class ReadDesk {
	private el: HTMLElement | null = null;
	private float: FloatWindow;
	private timer = 0;
	private pending: Partial<Read> | null = null;
	private closed = false;
	private writing: Promise<void> = Promise.resolve();
	/** The wheel's 책 읽기 element (asked once). */
	private element: Promise<Element> | null = null;
	/** The search under the title: what it found, or that it is looking. */
	private found: { state: "busy" | "none" | "list"; books: BookInfo[] } | null = null;
	/** The book's facts as its note has them (a book picked on another device, or before). */
	private noted: { title: string; info: BookInfo | null } | null = null;

	constructor(private readonly host: DoHost) {
		const app = host.plugin.app;
		this.float = new FloatWindow(
			{ load: () => app.loadLocalStorage(FLOAT_PLACE) as unknown, save: (v) => app.saveLocalStorage(FLOAT_PLACE, v) },
			{
				text: (m) => {
					this.put({ from: parsePage(m.from) ?? 0, to: parsePage(m.to) ?? 0, quote: m.quote, sum: m.sum, think: m.think }, true);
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
		return { title: d?.title ?? s.readTitle, from: d?.from ?? 0, to: d?.to ?? 0, quote: d?.quote ?? "", sum: d?.sum ?? "", think: d?.think ?? "", ...(d?.note ? { note: d.note } : {}), ...this.pending };
	}

	private where(): Promise<Element> {
		this.element ??= loadWheelCached(this.host.plugin)
			.then((w) => readingElement(w.elements))
			.catch(() => null)
			.then((e) => e ?? { id: "", name: READ_ELEMENT.slice(READ_ELEMENT.lastIndexOf("/") + 1), folder: READ_ELEMENT });
		return this.element;
	}

	/** The facts of the book now named: the one picked from the search, else what its note says. */
	private info(title: string): BookInfo | null {
		const b = this.host.plugin.settings.morning.readBook;
		const t = title.trim().replace(/\s+/g, " ");
		if (b && t && b.title === t) return b;
		return this.noted && this.noted.title === t ? this.noted.info : null;
	}
	private async readNoted(title: string): Promise<void> {
		const t = title.trim().replace(/\s+/g, " ");
		if (!t || this.noted?.title === t) return;
		this.noted = { title: t, info: null };
		const e = await this.where();
		const f = this.app.vault.getAbstractFileByPath(normalizePath(notePath(e.folder, t)));
		const info = f instanceof TFile ? infoOfNote(await this.app.vault.cachedRead(f), t) : null;
		if (this.noted?.title !== t || !info) return;
		this.noted = { title: t, info };
		if (!this.closed && !this.float.open) this.paintInfo();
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
		const next: Read = { title: was?.title ?? s.readTitle, from: was?.from ?? 0, to: was?.to ?? 0, quote: was?.quote ?? "", sum: was?.sum ?? "", think: was?.think ?? "", ...(was?.note ? { note: was.note } : {}), ...p };
		next.title = next.title.trim().replace(/\s+/g, " ");
		const same = was && was.title === next.title && was.from === next.from && was.to === next.to && (was.quote ?? "") === next.quote && (was.sum ?? "") === next.sum && (was.think ?? "") === next.think;
		// only what was typed: a title and a page carried over are not a record yet
		const empty = !was && !next.to && !next.quote && !next.sum && !next.think && next.title === s.readTitle && next.from === (readFrom(this.host.plugin.settings.morningDays, this.host.date, next.title) ?? 0);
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
		this.pending = { ...this.pending, title, from: parsePage(v(".mlmo-read-from") ?? "") ?? 0, to: parsePage(v(".mlmo-read-to") ?? "") ?? 0, quote: v(".mlmo-read-quote") ?? "", sum: v(".mlmo-read-sum") ?? "", think: v(".mlmo-read-think") ?? "" };
	}

	/** The day into the book's note (a new note, a new entry on top, or today's entry again), and its line into the wheel's record. */
	private writeNote(): Promise<void> {
		this.writing = this.writing
			.then(async () => {
				const r = this.host.day().read;
				if (this.host.again() || !r) return;
				const e = await this.where();
				const date = this.host.date;
				if (hasNote(r)) {
					const path = normalizePath(notePath(e.folder, r.title));
					if (!path) return;
					const info = this.info(r.title);
					const f = this.app.vault.getAbstractFileByPath(path);
					if (f instanceof TFile) await this.app.vault.process(f, (text) => withEntry(text, r, date, info));
					else {
						await this.folder(path);
						await this.app.vault.create(path, withEntry(null, r, date, info));
					}
					if (r.note !== path) this.host.change((d) => (d.read ? { ...d, read: { ...d.read, note: path } } : d));
				}
				// the wheel counts a day by its line in the element's record of the month
				const line = readRecordLine(this.host.day().read);
				if (!line || !e.id) return;
				const rec = normalizePath(recordPath(e, date.slice(0, 7)));
				const rf = this.app.vault.getAbstractFileByPath(rec);
				if (rf instanceof TFile) await this.app.vault.process(rf, (text) => (text.includes(line) ? text : upsertSummary(text, date, line, READ_PREFIX)));
				else {
					await this.folder(rec);
					await this.app.vault.create(rec, upsertSummary(recordSkeleton(e, date.slice(0, 7)), date, line, READ_PREFIX));
				}
			})
			.catch((e) => {
				console.error("[MyLogs] 아침 시작 독서 노트", e);
				new Notice(T.doNoteFailed, 10000);
			});
		return this.writing;
	}

	private async folder(path: string): Promise<void> {
		let cur = "";
		for (const part of path.slice(0, path.lastIndexOf("/")).split("/")) {
			cur = cur ? `${cur}/${part}` : part;
			if (!(this.app.vault.getAbstractFileByPath(cur) instanceof TFolder)) await this.app.vault.createFolder(cur);
		}
	}

	// ───────── 책 찾기 ─────────

	private async search(): Promise<void> {
		this.take();
		this.flush();
		const title = this.now().title.trim();
		if (this.found?.state === "busy") return;
		if (!title) {
			this.el?.querySelector<HTMLInputElement>(".mlmo-read-t")?.focus();
			return void this.host.say(T.doBookNoTitle);
		}
		this.found = { state: "busy", books: [] };
		this.paintInfo();
		let books: BookInfo[] = [];
		try {
			books = (await findBooks(title)).books;
		} catch (e) {
			console.error("[MyLogs] 책 찾기", e);
		}
		if (this.closed) return;
		this.found = books.length ? { state: "list", books: books.slice(0, 6) } : { state: "none", books: [] };
		this.paintInfo();
	}

	private pick(b: BookInfo): void {
		const s = this.host.plugin.settings.morning;
		// the title stays the reader's own (it names the note); the book's facts go with it
		s.readBook = { ...b, title: this.now().title.trim().replace(/\s+/g, " ") || b.title };
		this.found = null;
		if (!this.now().title.trim()) this.put({ title: b.title });
		void this.host.plugin.saveSettingsQuiet().catch((e) => console.error("[MyLogs] 아침 시작", e));
		this.repaint();
	}

	/** Under the title: the book that is meant, or the books to pick from. */
	private paintInfo(): void {
		const box = this.el?.querySelector<HTMLElement>(".mlmo-read-info");
		if (!box) return;
		box.empty();
		const again = this.host.again();
		const r = this.now();
		const found = this.found;
		if (found?.state === "busy") return void box.createSpan({ cls: "mlmo-muted", text: T.doBookFinding });
		if (found?.state === "list") {
			box.createDiv({ cls: "mlmo-muted", text: T.doBookPick });
			const ul = box.createDiv({ cls: "mlmo-read-found", attr: { role: "list" } });
			for (const b of found.books) {
				const it = ul.createEl("button", { cls: "mlmo-read-book", attr: { type: "button", role: "listitem" } });
				if (b.cover) it.createEl("img", { attr: { src: b.cover, alt: "", loading: "lazy", referrerpolicy: "no-referrer" } });
				const t = it.createDiv();
				t.createEl("b", { text: b.title });
				t.createDiv({ cls: "mlmo-muted", text: infoLine(b) });
				it.addEventListener("click", () => this.pick(b));
			}
			const no = button(box, T.doBookNone, () => {
				this.found = null;
				this.paintInfo();
			}, "mlmo-read-nopick");
			no.setAttr("aria-label", T.doBookNone);
			return;
		}
		const b = this.info(r.title);
		if (b) {
			const row = box.createDiv({ cls: "mlmo-read-is" });
			if (b.cover) row.createEl("img", { attr: { src: b.cover, alt: "", loading: "lazy", referrerpolicy: "no-referrer" } });
			const t = row.createDiv();
			t.createDiv({ cls: "mlmo-read-facts", text: infoLine(b) });
			const far = bookFar(b, r.to || r.from || readFrom(this.host.plugin.settings.morningDays, this.host.date, r.title) || 0);
			if (far !== null) {
				const bar = t.createDiv({ cls: "mlmo-read-far", attr: { role: "img", "aria-label": T.doBookFar(far, b.pages) } });
				bar.createEl("i").style.width = `${far}%`;
				t.createSpan({ cls: "mlmo-muted", text: T.doBookFar(far, b.pages) });
			}
			if (!again && !this.float.open) button(row, T.doBookOther, () => void this.search(), "mlmo-read-find", "search");
			return;
		}
		if (again || this.float.open) return;
		if (found?.state === "none") box.createSpan({ cls: "mlmo-muted", text: T.doBookNoMatch });
		button(box, T.doBookFind, () => void this.search(), "mlmo-read-find", "search");
	}

	private async openFloat(): Promise<void> {
		this.take();
		this.flush();
		const r = this.now();
		const ok = await this.float.show(
			{ title: r.title, from: r.from ? String(r.from) : "", to: r.to ? String(r.to) : "", quote: r.quote ?? "", sum: r.sum ?? "", think: r.think ?? "", left: this.host.left("read"), goal: this.goal },
			{ name: T.doFloatName, from: T.doReadFrom, to: T.doReadTo, page: T.doPage, quote: T.doReadQuote, quoteHint: T.doReadQuoteHint, sum: T.doReadSum, think: T.doReadThink, done: T.doFloatDone, fold: T.doFloatFold, close: T.doFloatClose, saved: T.doFloatSaved, noTitle: T.doFloatNoTitle },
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
		set(".mlmo-read-quote", r.quote ?? "");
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
		el.createDiv({ cls: "mlmo-read-info", attr: { "aria-live": "polite" } });
		void this.readNoted(r.title);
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
			// the title may be another book now
			if (this.found?.state !== "busy") this.paintInfo();
			void this.readNoted(this.now().title);
		};
		const inputs = [title, from, to];
		const area = (cls: string, word: string, hint: string, v: string) => {
			el.createEl("label", { cls: "mlmo-read-l", text: word, attr: { for: cls } });
			const x = el.createEl("textarea", { cls: `mlmo-read-box ${cls}`, attr: { id: cls, placeholder: hint, spellcheck: "false" } });
			x.value = v;
			x.readOnly = locked;
			// the box is as tall as its words (from a roomy least to most of the screen)
			const fit = () => {
				x.style.height = "auto";
				x.style.height = `${Math.min(Math.max(x.scrollHeight + 4, 170), Math.round(window.innerHeight * 0.7))}px`;
			};
			window.setTimeout(fit, 0);
			watch(x, {
				typed: () => {
					fit();
					if (locked) return;
					this.put({ [cls === "mlmo-read-sum" ? "sum" : cls === "mlmo-read-quote" ? "quote" : "think"]: x.value }, true);
					this.host.active();
				},
				left: keep,
			});
			return x;
		};
		area("mlmo-read-quote", T.doReadQuote, T.doReadQuoteHint, r.quote ?? "");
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
		this.paintInfo();
		if (focus && !locked) sum.focus({ preventScroll: true });
	}
}
