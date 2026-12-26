/**
 * 「책 서가」 (`mylogs-reading`): what the wheel's 책 읽기 card opens. The books being read with their
 * covers, the books of a year piled up one by one, and each book's days with what was written of them.
 */

import { debounce, ItemView, moment, Notice, setIcon, type TAbstractFile, TFile, type WorkspaceLeaf } from "obsidian";
import type MyLogsPlugin from "../main.ts";
import { loadWheelCached, wheelRoot } from "../flywheel/actions.ts";
import { activateFlywheel, openFlywheelElement } from "../flywheel/register.ts";
import { bookFar, infoLine, mergeInfo } from "../morning/book-info.ts";
import { fillBook } from "../morning/book-lookup.ts";
import { readingElement } from "../morning/do-model.ts";
import { T } from "../morning/strings.ts";
import { findByName } from "../name-match.ts";
import { mountAppNav } from "../ui/nav.ts";
import { drawCover, TONES } from "./cover.ts";
import { bookKey, bookTone, booksOfYear, collectBooks, finishedOn, lastDate, ofTheDay, pagesOfEntry, piles, reachedPage, type ReadBook, readingNow, type YearBook, yearsOf } from "./model.ts";
import { createFinished, loadNotes, loadReadLines, markFinished, moveFinished, NO_ELEMENT, type ReadElement } from "./store.ts";
import { BookPickModal } from "./pick-modal.ts";
import { ReadWriteModal } from "./write-modal.ts";

export const VIEW_TYPE_READING = "mylogs-reading";

const day = (iso: string) => moment(iso, "YYYY-MM-DD");
const WEEK = ["일", "월", "화", "수", "목", "금", "토"];
const dayWord = (iso: string) => `${day(iso).format("M월 D일")} (${WEEK[day(iso).day()]})`;
/** Books in one pile before the next one begins. */
const PILE = 12;

export class ReadingView extends ItemView {
	plugin: MyLogsPlugin;
	private rootEl!: HTMLElement;
	private books: ReadBook[] = [];
	private element: ReadElement = NO_ELEMENT;
	/** The book on show (its key); "" = the shelf. */
	private shown = "";
	private year = 0;
	private query = "";
	private seq = 0;

	constructor(leaf: WorkspaceLeaf, plugin: MyLogsPlugin) {
		super(leaf);
		this.plugin = plugin;
	}
	getViewType(): string {
		return VIEW_TYPE_READING;
	}
	getDisplayText(): string {
		return "책 서가";
	}
	getIcon(): string {
		return "book-open";
	}
	/** 「플러그인 렌더 페이지 경로 복사」. */
	renderedPaths(): string[] {
		const b = this.books.find((x) => x.key === this.shown);
		return [b?.path || this.element.folder];
	}

	async onOpen(): Promise<void> {
		this.contentEl.empty();
		this.contentEl.addClass("mylogs-reading-container");
		this.rootEl = this.contentEl.createDiv({ cls: "mlrd" });
		mountAppNav(this);
		const later = debounce(() => void this.refresh(), 500, true);
		const watch = (f: TAbstractFile, old?: string) => {
			const root = `${wheelRoot(this.plugin.settings)}/`.normalize("NFC");
			if ([f.path, old ?? ""].some((p) => p.normalize("NFC").startsWith(root))) later();
		};
		this.registerEvent(this.app.vault.on("modify", (f) => watch(f)));
		this.registerEvent(this.app.vault.on("create", (f) => watch(f)));
		this.registerEvent(this.app.vault.on("delete", (f) => watch(f)));
		this.registerEvent(this.app.vault.on("rename", (f, old) => watch(f, old)));
		await this.refresh();
	}
	async onClose(): Promise<void> {
		this.contentEl.empty();
	}

	async refresh(): Promise<void> {
		const seq = ++this.seq;
		try {
			const wheel = await loadWheelCached(this.plugin).catch(() => null);
			const element = (wheel && readingElement(wheel.elements)) || NO_ELEMENT;
			const [notes, lines] = await Promise.all([loadNotes(this.app, element), loadReadLines(this.app, element)]);
			if (seq !== this.seq) return;
			const s = this.plugin.settings;
			// a book marked before it had a note: the note is there now
			const left = await moveFinished(this.app, notes, s.morning.readFinished);
			if (left) {
				s.morning.readFinished = left;
				await this.plugin.saveSettingsQuiet();
			}
			if (seq !== this.seq) return;
			this.element = element;
			this.books = collectBooks({ notes, lines, days: s.morningDays, current: { title: s.morning.readTitle, info: s.morning.readBook && bookKey(s.morning.readBook.title) === bookKey(s.morning.readTitle) ? s.morning.readBook : null }, finished: s.morning.readFinished });
			// just finished and no longer named: its picked facts (cover, pages) stay with it until another is picked
			const picked = s.morning.readBook;
			const last = picked && !s.morning.readTitle ? this.books.find((b) => b.key === bookKey(picked.title)) : undefined;
			if (last) last.info = mergeInfo(picked, last.info);
			this.render();
			void this.fillCover(seq);
		} catch (e) {
			console.error("[MyLogs] 책 서가", e);
			this.rootEl.empty();
			this.rootEl.createDiv({ cls: "mlrd-empty", text: "책 서가를 읽지 못했어요. 콘솔을 확인해 주세요." });
		}
	}

	/** The book being read has no cover: looked for once, shown when it surely is that book. */
	private async fillCover(seq: number): Promise<void> {
		const title = this.plugin.settings.morning.readTitle;
		const book = this.books.find((b) => b.key === bookKey(title));
		if (!book) return;
		const info = await fillBook(this.plugin, title, book.info);
		if (!info || seq !== this.seq) return;
		book.info = info;
		this.render();
	}

	private write(title: string): void {
		new ReadWriteModal(this.plugin, this.element, this.books, title, () => void this.refresh()).open();
	}

	private button(el: HTMLElement, text: string, icon: string, on: () => void, cls = ""): HTMLButtonElement {
		const b = el.createEl("button", { cls: `mlrd-btn ${cls}`.trim(), attr: { type: "button" } });
		if (icon) setIcon(b.createSpan({ cls: "mlrd-ic", attr: { "aria-hidden": "true" } }), icon);
		b.createSpan({ text });
		b.addEventListener("click", on);
		return b;
	}

	private finishButton(el: HTMLElement, b: ReadBook, text: string, icon: string, date: string, cls = ""): void {
		const x = this.button(el, text, icon, () => {
			x.disabled = true;
			void this.finish(b, date);
		}, cls);
	}

	/** 「다 읽었어요」 (`date`) or 「다시 읽는 중으로」 (""). No question asked: it can be taken back. */
	private async finish(b: ReadBook, date: string): Promise<void> {
		const s = this.plugin.settings.morning;
		try {
			let noted = await markFinished(this.app, this.element, b.key, date);
			// nothing read and no note: only a note can keep it on the shelf once it is not the one named
			if (date && !noted && !b.entries.length) {
				noted = await createFinished(this.app, this.element, b.title, date, b.info);
				if (!noted) {
					new Notice(T.finishNoNote, 10000);
					return void (await this.refresh());
				}
			}
			const kept = { ...s.readFinished };
			if (date && !noted) kept[b.key] = date;
			else delete kept[b.key];
			s.readFinished = kept;
			// the book being read is done: none is named until the next is picked (taken back: it is again)
			const current = !!date && bookKey(s.readTitle) === b.key;
			if (current) s.readTitle = "";
			else if (!date && !s.readTitle) s.readTitle = b.title;
			await this.plugin.saveSettingsQuiet();
			if (date) new Notice([ofTheDay(T.finishCheers, date), current ? T.finishNext : ""].filter(Boolean).join(" "));
		} catch (e) {
			console.error("[MyLogs] 책 서가", e);
			new Notice(T.finishFailed, 10000);
		}
		await this.refresh();
	}

	private show(key: string): void {
		this.shown = key;
		this.render();
		this.contentEl.scrollTop = 0;
	}

	private render(): void {
		const root = this.rootEl;
		const scroll = this.contentEl.scrollTop;
		root.empty();
		const book = this.books.find((b) => b.key === this.shown);
		if (book) this.renderBook(root, book);
		else this.renderShelf(root);
		this.contentEl.scrollTop = scroll;
	}

	// ───────── the shelf ─────────

	private renderShelf(root: HTMLElement): void {
		this.shown = "";
		const today = moment().format("YYYY-MM-DD");
		const bar = root.createDiv({ cls: "mlrd-bar" });
		this.button(bar, "Flywheel", "arrow-left", () => void activateFlywheel(this.plugin), "is-plain");
		bar.createDiv({ cls: "mlrd-gap" });
		if (this.element.id) this.button(bar, "요소 정보", "info", () => void openFlywheelElement(this.plugin, this.element.id), "is-plain");
		this.button(bar, "오늘 읽은 것 적기", "pen-line", () => this.write(this.plugin.settings.morning.readTitle), "mod-cta");
		root.createEl("h1", { text: "책 서가" });
		if (!this.books.length) {
			root.createDiv({ cls: "mlrd-empty", text: "아직 적은 책이 없어요. 「아침 시작」의 책 읽기나 위의 「오늘 읽은 것 적기」로 첫 권을 올려요." });
			return;
		}

		const now = readingNow(this.books, today, this.plugin.settings.morning.readTitle);
		if (now.length) {
			root.createEl("h2", { text: "지금 읽는 책" });
			const row = root.createDiv({ cls: "mlrd-now" });
			for (const b of now) {
				const card = row.createEl("button", { cls: "mlrd-card", attr: { type: "button", "aria-label": `${b.title} 열기` } });
				this.cover(card, b);
				card.createDiv({ cls: "mlrd-card-t", text: b.title });
				const page = reachedPage(b);
				const far = bookFar(b.info, page);
				if (far !== null) card.createDiv({ cls: "mlrd-far" }).createEl("i").style.width = `${far}%`;
				card.createDiv({ cls: "mlrd-muted", text: [page ? `${page}쪽까지` : "", far !== null ? `${far}%` : "", lastDate(b) ? day(lastDate(b)).format("M/D") : ""].filter(Boolean).join(" · ") });
				card.addEventListener("click", () => this.show(b.key));
			}
		}
		this.renderYear(root, today);
		this.renderFind(root);
	}

	private cover(el: HTMLElement, b: ReadBook, cls = ""): void {
		drawCover(el, { key: b.key, title: b.title, author: b.info?.author, cover: b.info?.cover }, cls);
	}

	private renderYear(root: HTMLElement, today: string): void {
		const years = yearsOf(this.books);
		if (!years.length) return;
		const thisYear = +today.slice(0, 4);
		if (!years.includes(thisYear)) years.unshift(thisYear);
		if (!years.includes(this.year)) this.year = thisYear;
		const list = booksOfYear(this.books, this.year);
		const done = list.filter((x) => x.done).length;

		const head = root.createDiv({ cls: "mlrd-year" });
		head.createEl("h2", { text: this.year === thisYear ? "올해 쌓은 책" : `${this.year}년에 쌓은 책` });
		const chips = head.createDiv({ cls: "mlrd-years", attr: { role: "group", "aria-label": "연도" } });
		for (const y of years) {
			const c = chips.createEl("button", { cls: `mlrd-chip${y === this.year ? " is-on" : ""}`, text: `${y}`, attr: { type: "button", "aria-pressed": String(y === this.year) } });
			c.addEventListener("click", () => {
				this.year = y;
				this.render();
			});
		}
		const sum = root.createDiv({ cls: "mlrd-count" });
		sum.createEl("b", { text: `${list.length}권` });
		sum.createSpan({ text: `다 읽음 ${done} · 읽는 중 ${list.length - done} · 읽은 날 ${new Set(list.flatMap((x) => x.book.entries.filter((e) => e.date.startsWith(`${this.year}`)).map((e) => e.date))).size}일 · ${list.reduce((n, x) => n + x.pages, 0).toLocaleString("ko-KR")}쪽` });

		if (!list.length) return void root.createDiv({ cls: "mlrd-empty", text: "이 해에는 아직 쌓인 책이 없어요." });
		const floor = root.createDiv({ cls: "mlrd-floor" });
		for (const pile of piles(list, PILE)) {
			const col = floor.createDiv({ cls: "mlrd-pile", attr: { role: "list" } });
			// the first book taken up lies at the bottom (the column is drawn upward)
			for (const x of pile) this.spine(col, x);
		}
		const legend = root.createDiv({ cls: "mlrd-legend mlrd-muted" });
		legend.createSpan({ cls: "mlrd-key" });
		legend.createSpan({ text: "다 읽음" });
		legend.createSpan({ cls: "mlrd-key is-reading" });
		legend.createSpan({ text: "읽는 중 (쪽수를 모르는 책 포함)" });
	}

	private spine(col: HTMLElement, x: YearBook): void {
		const b = x.book;
		const s = col.createEl("button", { cls: `mlrd-spine mlrd-t${bookTone(b.key, TONES)}${x.done ? "" : " is-reading"}`, attr: { type: "button", role: "listitem", title: `${b.title} · ${x.days}일 · ${x.pages}쪽 · ${x.done ? "다 읽음" : "읽는 중"}` } });
		s.style.height = `${Math.min(50, 26 + Math.round(x.pages / 15))}px`;
		s.style.width = `${82 + (bookTone(`${b.key}w`, 7) * 3)}%`;
		s.createSpan({ cls: "mlrd-spine-t", text: b.title });
		s.addEventListener("click", () => this.show(b.key));
	}

	private renderFind(root: HTMLElement): void {
		root.createEl("h2", { text: "모든 책" });
		const input = root.createEl("input", { cls: "mlrd-find", attr: { type: "search", placeholder: "책 찾기", "aria-label": "책 찾기" } });
		input.value = this.query;
		const list = root.createDiv({ cls: "mlrd-list" });
		const paint = () => {
			list.empty();
			const all = [...this.books].sort((a, b) => lastDate(b).localeCompare(lastDate(a)));
			const hits = this.query.trim() ? findByName(all, this.query, (b) => b.title) : all;
			for (const b of hits) {
				const it = list.createEl("button", { cls: "mlrd-item", attr: { type: "button" } });
				it.createSpan({ cls: "mlrd-item-t", text: b.title });
				it.createSpan({ cls: "mlrd-muted", text: [b.info?.author, lastDate(b) ? day(lastDate(b)).format("YYYY. M. D.") : "", finishedOn(b) ? "다 읽음" : ""].filter(Boolean).join(" · ") });
				it.addEventListener("click", () => this.show(b.key));
			}
			if (!hits.length) list.createDiv({ cls: "mlrd-muted", text: "그런 이름의 책이 없어요." });
		};
		// only the list is drawn again: the box keeps the syllable being typed
		input.addEventListener("input", () => {
			this.query = input.value;
			paint();
		});
		paint();
	}

	// ───────── one book ─────────

	private renderBook(root: HTMLElement, b: ReadBook): void {
		const bar = root.createDiv({ cls: "mlrd-bar" });
		this.button(bar, "서가", "arrow-left", () => this.show(""), "is-plain");
		bar.createDiv({ cls: "mlrd-gap" });
		const file = b.path ? this.app.vault.getAbstractFileByPath(b.path) : null;
		if (file instanceof TFile) this.button(bar, "노트 열기", "file-text", () => void this.app.workspace.getLeaf("tab").openFile(file), "is-plain");
		// only the book being read now has a place for facts picked here
		if (b.key === bookKey(this.plugin.settings.morning.readTitle))
			this.button(bar, b.info ? T.doBookOther : "책 찾기", "search", () => new BookPickModal(this.plugin, b.title, () => void this.refresh()).open(), "is-plain");
		this.button(bar, "오늘 읽은 것 적기", "pen-line", () => this.write(b.title), "mod-cta");

		const head = root.createDiv({ cls: "mlrd-book" });
		this.cover(head, b, "is-big");
		const t = head.createDiv({ cls: "mlrd-book-side" });
		t.createEl("h1", { text: b.title });
		if (b.info) t.createDiv({ cls: "mlrd-muted", text: infoLine(b.info) });
		const pages = b.entries.reduce((n, e) => n + pagesOfEntry(e), 0);
		const done = finishedOn(b);
		t.createDiv({ cls: "mlrd-stats", text: [b.entries.length ? `읽은 날 ${b.entries.length}일` : "아직 읽은 날이 없어요", pages ? `${pages}쪽` : "", reachedPage(b) ? `${reachedPage(b)}쪽까지` : ""].filter(Boolean).join(" · ") });
		const far = bookFar(b.info, reachedPage(b));
		if (far !== null) t.createDiv({ cls: "mlrd-far" }).createEl("i").style.width = `${far}%`;
		const end = t.createDiv({ cls: "mlrd-finish" });
		if (done) {
			end.createSpan({ cls: "mlrd-finished", text: T.finishedAt(day(done).format("YYYY. M. D.")) });
			// reached by its pages alone: there is no mark to take back
			if (b.finished) this.finishButton(end, b, T.finishUndo, "rotate-ccw", "", "is-plain");
		} else {
			this.finishButton(end, b, T.finishBook, "check", moment().format("YYYY-MM-DD"));
		}

		const flow = root.createDiv({ cls: "mlrd-days" });
		for (const e of b.entries) {
			const sec = flow.createEl("section", { cls: "mlrd-day" });
			const h = sec.createDiv({ cls: "mlrd-day-h" });
			h.createEl("h2", { text: `${e.date.slice(0, 4)}년 ${dayWord(e.date)}` });
			if (e.from && e.to) h.createSpan({ cls: "mlrd-pages", text: `${e.from}→${e.to}쪽` });
			if (e.quote) for (const q of e.quote.split(/\n[ \t]*\n+/)) sec.createEl("blockquote", { text: q.trim() });
			for (const [word, text] of [["요약", e.sum], ["내 생각", e.think]] as const) {
				if (!text) continue;
				sec.createEl("h3", { text: word });
				sec.createDiv({ cls: "mlrd-text", text });
			}
			if (e.rest) sec.createDiv({ cls: "mlrd-text", text: e.rest });
			if (!e.quote && !e.sum && !e.think && !e.rest) sec.createDiv({ cls: "mlrd-muted", text: "쪽수만 남긴 날이에요." });
		}
	}
}
