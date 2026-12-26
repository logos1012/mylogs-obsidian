/**
 * 「아침 시작」 책 읽기: the book is read elsewhere (밀리의 서재), and here is what gets it read: the book
 * being read with its cover, a word of encouragement, 「읽기 시작」, and the pages from and to. The book
 * can be looked up by its title (`./book-info.ts`) and is found again among the books already read,
 * however roughly the name is typed (`../name-match.ts`).
 *
 * 원문 · 요약 · 내 생각 are written in the small window that 「읽기 시작」 opens above other apps
 * (`./do-float.ts`) or in 「책 서가」 (`../reading/view.ts`). Where there is no such window (a phone)
 * the three boxes unfold here.
 *
 * The day's record holds the words while the step is open. They are written into the book's note
 * under the wheel's 책 읽기 element, `{요소}/02 산출물/{책}.md`, and a line of the day into the element's
 * record of the month, which is how the wheel counts the day (`../reading/store.ts`).
 */

import { Notice } from "obsidian";
import { loadWheelCached } from "../flywheel/actions.ts";
import { findByName } from "../name-match.ts";
import { drawCover } from "../reading/cover.ts";
import { bookKey, collectBooks, finishedOn, hasWords, lastDate, ofTheDay, pagesOfEntry, type ReadBook } from "../reading/model.ts";
import { findNote, loadNotes, moveFinished, NO_ELEMENT, type ReadElement, writeReading } from "../reading/store.ts";
import type { FoundBook } from "./aladin.ts";
import { bookFar, type BookInfo, infoLine, infoOfNote, isbnOfQuery, mergeInfo } from "./book-info.ts";
import { books, declineBook, fillBook } from "./book-lookup.ts";
import { pagesRead, parsePage, reached, readFrom, readingElement } from "./do-model.ts";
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
	/** The wheel's 책 읽기 element (asked once). */
	private element: Promise<ReadElement> | null = null;
	/** The search under the title: what it found, or that it is looking. `of`: the title asked about. */
	private found: { state: "busy" | "none" | "down" | "list"; books: FoundBook[]; of: string } | null = null;
	/** The book's facts as its note has them (a book picked on another device, or before). */
	private noted: { title: string; info: BookInfo | null } | null = null;
	/** The books already noted, to find one by a rough name. */
	private known: ReadBook[] = [];
	/** What the book notes say was read today. */
	private filed = { pages: 0, words: false };
	/** No window to write in: the boxes are unfolded here. */
	private unfolded = false;
	/** The title the day's line in the record was last written under. */
	private lined = "";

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
					this.repaint();
					void this.writeNote().then(() => this.look());
				},
				closed: () => {
					this.flush();
					this.repaint();
					if (!this.closed) void this.writeNote().then(() => this.look());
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

	private where(): Promise<ReadElement> {
		this.element ??= loadWheelCached(this.host.plugin)
			.then((w) => readingElement(w.elements))
			.catch(() => null)
			.then((e) => e ?? NO_ELEMENT);
		return this.element;
	}

	/** The facts of the book now named: the one picked from the search, with what its note says. */
	private info(title: string): BookInfo | null {
		const b = this.host.plugin.settings.morning.readBook;
		const t = title.trim().replace(/\s+/g, " ");
		return mergeInfo(b && t && b.title === t ? b : null, this.noted && this.noted.title === t ? this.noted.info : null);
	}
	private async readNoted(title: string): Promise<void> {
		const t = title.trim().replace(/\s+/g, " ");
		if (!t || this.noted?.title === t) return;
		this.noted = { title: t, info: null };
		const f = findNote(this.app, await this.where(), t);
		const info = f ? infoOfNote(await this.app.vault.cachedRead(f), t) : null;
		if (this.noted?.title !== t) return;
		if (info) {
			this.noted = { title: t, info };
			if (!this.closed && !this.float.open) this.paintInfo();
		}
		// no cover yet: looked for once, quietly
		if (this.closed || this.host.again() || this.now().title.trim() !== t) return;
		if (!(await fillBook(this.host.plugin, t, this.info(t)))) return;
		if (!this.closed && !this.float.open) this.paintInfo();
	}

	/** The pages of the day, and words about them: in the book's note, or on the way into it. */
	fulfilled(): boolean {
		const d = this.host.day();
		const r = this.now();
		const pages = Math.max(pagesRead(r), this.filed.pages);
		return pages >= Math.max(1, this.goal) && (this.filed.words || !!((r.sum ?? "").trim() || (r.think ?? "").trim() || (d.book ?? []).some((b) => b.trim())));
	}

	/** Read the book notes again: what was written elsewhere (「책 서가」, another device) counts too. */
	private async look(): Promise<void> {
		const notes = await loadNotes(this.app, await this.where());
		const days = notes.flatMap((b) => b.entries.filter((e) => e.date === this.host.date));
		const was = this.fulfilled();
		this.known = collectBooks({ notes, lines: [], days: this.host.plugin.settings.morningDays, finished: this.host.plugin.settings.morning.readFinished });
		this.filed = { pages: days.reduce((n, e) => n + pagesOfEntry(e), 0), words: days.some(hasWords) };
		if (this.closed) return;
		this.paintMine();
		if (this.known.length) this.el?.querySelector<HTMLElement>(".mlmo-read-first")?.setText(T.doReadNext);
		if (was !== this.fulfilled()) this.host.repaint();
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
		// a title corrected: its line in the record is written over, not left behind
		if (was && was.title !== next.title && !this.lined) this.lined = was.title;
		this.host.change((d) => ({ ...d, read: next }));
		// only a title that changed: a day's book marked finished in 「책 서가」 is not named again
		if (next.title !== s.readTitle && next.title !== was?.title) {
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

	/** The boxes on the screen, when they are the ones being typed in (some are not there until unfolded). */
	private take(): void {
		const el = this.el;
		if (!el || !el.isConnected || this.float.open || this.host.again()) return;
		const v = (c: string) => el.querySelector<HTMLInputElement | HTMLTextAreaElement>(c)?.value;
		const title = v(".mlmo-read-t");
		if (title === undefined) return;
		const next: Partial<Read> = { title, from: parsePage(v(".mlmo-read-from") ?? "") ?? 0, to: parsePage(v(".mlmo-read-to") ?? "") ?? 0 };
		for (const k of ["quote", "sum", "think"] as const) {
			const x = v(`.mlmo-read-${k}`);
			if (x !== undefined) next[k] = x;
		}
		this.pending = { ...this.pending, ...next };
	}

	/** The day into the book's note and its line into the wheel's record. */
	private writeNote(): Promise<void> {
		this.writing = this.writing
			.then(async () => {
				const r = this.host.day().read;
				if (this.host.again() || !r) return;
				const path = await writeReading(this.app, await this.where(), r, this.host.date, this.info(r.title), this.lined);
				this.lined = r.title;
				const s = this.host.plugin.settings.morning;
				const left = path ? await moveFinished(this.app, [{ key: bookKey(r.title), path }], s.readFinished) : null;
				if (left) {
					s.readFinished = left;
					await this.host.plugin.saveSettingsQuiet();
				}
				if (path && r.note !== path) this.host.change((d) => (d.read ? { ...d, read: { ...d.read, note: path } } : d));
			})
			.catch((e) => {
				console.error("[MyLogs] 아침 시작 독서 노트", e);
				new Notice(T.doNoteFailed, 10000);
			});
		return this.writing;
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
		this.found = { state: "busy", books: [], of: title };
		this.paintInfo();
		let list: FoundBook[] = [];
		let down = false;
		try {
			({ books: list, down } = await books.find(title));
		} catch (e) {
			down = true;
			console.error("[MyLogs] 책 찾기", e);
		}
		if (this.closed) return;
		this.found = list.length ? { state: "list", books: list.slice(0, 6), of: title } : { state: down ? "down" : "none", books: [], of: title };
		this.paintInfo();
	}

	private async pick(b: FoundBook): Promise<void> {
		this.found = { state: "busy", books: [], of: this.now().title.trim() };
		this.paintInfo();
		const info = await books.detail(b);
		if (this.closed) return;
		const s = this.host.plugin.settings.morning;
		// the title stays the reader's own (it names the note); a number typed gives way to the book's
		const typed = this.now().title.trim().replace(/\s+/g, " ");
		const title = !typed || isbnOfQuery(typed) ? info.title : typed;
		s.readBook = { ...info, title };
		this.found = null;
		if (title !== typed) {
			// the box may still hold the number, and is read again as it goes
			const x = this.el?.querySelector<HTMLInputElement>(".mlmo-read-t");
			if (x) x.value = title;
			this.put({ title });
		}
		void this.host.plugin.saveSettingsQuiet().catch((e) => console.error("[MyLogs] 아침 시작", e));
		this.repaint();
	}

	/** 「여기 없어요」: what was filled in for this book is taken away and not filled in again. */
	private none(): void {
		const s = this.host.plugin.settings.morning;
		const title = this.now().title.trim().replace(/\s+/g, " ");
		this.found = null;
		if (s.readBook && title && s.readBook.title === title) {
			s.readBook = null;
			declineBook(this.host.plugin, title);
			void this.host.plugin.saveSettingsQuiet().catch((e) => console.error("[MyLogs] 아침 시작", e));
		}
		this.repaint();
	}

	/** A book read before, picked by a rough name: its title as it was, and its facts. */
	private resume(b: ReadBook): void {
		const x = this.el?.querySelector<HTMLInputElement>(".mlmo-read-t");
		if (x) x.value = b.title;
		this.found = null;
		if (b.info) {
			this.host.plugin.settings.morning.readBook = { ...b.info, title: b.title };
			void this.host.plugin.saveSettingsQuiet().catch((e) => console.error("[MyLogs] 아침 시작", e));
		}
		// picked by hand: the one being read, even when the day's record has it already
		if (this.host.plugin.settings.morning.readTitle !== b.title && !this.host.again()) {
			this.host.plugin.settings.morning.readTitle = b.title;
			void this.host.plugin.saveSettingsQuiet().catch((e) => console.error("[MyLogs] 아침 시작", e));
		}
		this.pending = { ...this.pending, title: b.title };
		const carried = readFrom(this.host.plugin.settings.morningDays, this.host.date, b.title);
		if (carried && !this.now().to) this.pending.from = carried;
		this.flush();
		this.repaint();
	}

	/** The books already read whose name is like what is in the title box. */
	private paintMine(): void {
		const box = this.el?.querySelector<HTMLElement>(".mlmo-read-mine");
		if (!box) return;
		box.empty();
		if (this.host.again() || this.float.open) return;
		const typed = this.el!.querySelector<HTMLInputElement>(".mlmo-read-t")?.value.trim() ?? "";
		const recent = [...this.known].sort((a, b) => lastDate(b).localeCompare(lastDate(a)));
		const same = typed && recent.some((b) => b.title === typed);
		// unasked, only books not finished are offered; a finished one is still found by its name
		const like = same ? [] : (typed ? findByName(recent, typed, (b) => b.title) : recent.filter((b) => !finishedOn(b))).slice(0, 3);
		if (!like.length) return;
		box.createSpan({ cls: "mlmo-muted", text: typed ? T.doBookMine : T.doBookRecent });
		for (const b of like) {
			const it = box.createEl("button", { cls: "mlmo-read-again", text: b.title, attr: { type: "button" } });
			it.addEventListener("click", () => this.resume(b));
		}
	}

	private paintCover(): void {
		const box = this.el?.querySelector<HTMLElement>(".mlmo-read-cover");
		if (!box) return;
		box.empty();
		const title = this.now().title.trim();
		if (!title) return;
		const b = this.info(title);
		drawCover(box, { key: bookKey(title), title, ...(b ? { author: b.author, cover: b.cover } : {}) });
	}

	/** Under the title: the book that is meant, or the books to pick from. */
	private paintInfo(): void {
		this.paintCover();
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
				t.createDiv({ cls: "mlmo-muted", text: [b.tag, infoLine(b)].filter(Boolean).join(" · ") });
				it.addEventListener("click", () => void this.pick(b));
			}
			const no = button(box, T.doBookNone, () => this.none(), "mlmo-read-nopick");
			no.setAttr("aria-label", T.doBookNone);
			return;
		}
		const b = this.info(r.title);
		if (b) {
			const row = box.createDiv({ cls: "mlmo-read-is" });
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
		if (found?.state === "none" || found?.state === "down") box.createSpan({ cls: "mlmo-muted", text: found.state === "down" ? T.doBookLookupDown : T.doBookNoMatch });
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
		if (!ok) {
			this.unfolded = true;
			new Notice(T.doFloatFailed, 8000);
		}
		else this.host.active();
		this.repaint();
	}

	draw(el: HTMLElement): void {
		this.el = el.createDiv({ cls: "mlmo-read" });
		// a button under a box would be drawn anew as the box is left, and the click lost
		this.el.addEventListener("mousedown", (e) => {
			if ((e.target as HTMLElement).closest(".mlmo-read-info button, .mlmo-read-mine button")) e.preventDefault();
		});
		this.paint();
		void this.look().catch((e) => console.error("[MyLogs] 아침 시작 독서 노트", e));
	}

	private repaint(focus = false): void {
		if (this.closed) return;
		this.paint(focus);
		this.host.repaint();
	}

	/** While the window is open: show here the pages typed there. */
	private mirror(): void {
		const el = this.el;
		if (!el || !el.isConnected) return;
		const r = this.now();
		const set = (c: string, v: string) => {
			const x = el.querySelector<HTMLInputElement>(c);
			if (x && x.value !== v) x.value = v;
		};
		set(".mlmo-read-from", r.from ? String(r.from) : "");
		set(".mlmo-read-to", r.to ? String(r.to) : "");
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
		const float = floatAvailable();
		const r = this.now();

		const now = el.createDiv({ cls: "mlmo-read-now" });
		now.createDiv({ cls: "mlmo-read-cover" });
		const side = now.createDiv({ cls: "mlmo-read-side" });
		const title = side.createEl("input", { cls: "mlmo-read-t", attr: { type: "text", placeholder: T.doReadTitle, "aria-label": T.doReadTitle, maxlength: "120" } });
		title.value = r.title;
		side.createDiv({ cls: "mlmo-read-mine" });
		side.createDiv({ cls: "mlmo-read-info", attr: { "aria-live": "polite" } });
		void this.readNoted(r.title);
		if (!r.title) side.createEl("p", { cls: "mlmo-muted mlmo-read-first", text: this.known.length ? T.doReadNext : T.doReadFirst });

		el.createEl("p", { cls: "mlmo-read-cheer", text: ofTheDay(T.readCheers, this.host.date) });

		if (!again) {
			const go = el.createDiv({ cls: "mlmo-read-go" });
			if (out) button(go, T.doFloatBack, () => this.float.close(), "mlmo-read-float", "arrow-down-left");
			else
				button(go, T.doReadStart, () => {
					this.host.active();
					if (float) void this.openFloat();
					else el.querySelector<HTMLInputElement>(".mlmo-read-to")?.scrollIntoView({ block: "center", behavior: "smooth" });
				}, "is-main mlmo-read-start", "book-open");
			go.createEl("p", { cls: "mlmo-muted", text: out ? T.doFloatOut : float ? T.doFloatSay : T.doFloatNone });
		}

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

		const keep = () => {
			if (locked) return;
			this.take();
			this.flush();
			this.mark();
			// the title may be another book now
			const t = this.now().title.trim();
			if (this.found && this.found.state !== "busy" && this.found.of !== t) this.found = null;
			this.paintInfo();
			void this.readNoted(t);
		};
		for (const x of [title, from, to]) {
			x.disabled = locked;
			x.addEventListener("blur", keep);
			x.addEventListener("change", keep);
			x.addEventListener("keydown", (e) => {
				if (e.key !== "Enter" || e.isComposing) return;
				e.preventDefault();
				e.stopPropagation();
				keep();
				if (x === title) from.focus();
				else if (x === from) to.focus();
				else x.blur();
			});
		}
		title.addEventListener("input", () => this.paintMine());

		// 원문 · 요약 · 내 생각 are written elsewhere; here only the way there
		const way = el.createDiv({ cls: "mlmo-read-way" });
		if (!again && !out)
			button(way, this.unfolded ? T.doReadFold : T.doReadWrite, () => {
				if (float) return void this.openFloat();
				this.take();
				this.flush();
				this.unfolded = !this.unfolded;
				this.repaint(this.unfolded);
			}, "is-plain mlmo-read-write", "pencil");
		if ((r.sum ?? "").trim() || (r.think ?? "").trim() || this.filed.words) way.createSpan({ cls: "mlmo-muted", text: T.doReadKept });

		let sum: HTMLTextAreaElement | null = null;
		if (this.unfolded && !float) {
			const area = (cls: string, k: "quote" | "sum" | "think", word: string, hint: string) => {
				el.createEl("label", { cls: "mlmo-read-l", text: word, attr: { for: cls } });
				const x = el.createEl("textarea", { cls: `mlmo-read-box ${cls}`, attr: { id: cls, placeholder: hint, spellcheck: "false" } });
				x.value = r[k] ?? "";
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
						this.put({ [k]: x.value }, true);
						this.host.active();
					},
					left: keep,
				});
				return x;
			};
			area("mlmo-read-quote", "quote", T.doReadQuote, T.doReadQuoteHint);
			sum = area("mlmo-read-sum", "sum", T.doReadSum, T.doReadSumHint(this.goal));
			area("mlmo-read-think", "think", T.doReadThink, T.doReadThinkHint);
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
		this.paintMine();
		if (focus) sum?.focus({ preventScroll: true });
	}
}
