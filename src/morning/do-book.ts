/**
 * 「아침 시작」 글쓰기 「책」: how far the book is, and what is written so far, as cards. Nothing is
 * written here: the writing is done in 「책 쓰기」, opened at the chapter.
 */

import { Notice, type TFile } from "obsidian";
import { type Chapter, chapterOf, type Manuscript } from "../book/model.ts";
import { openBook } from "../book/register.ts";
import { dayStartOf, fileOf, loadPrefs, manuscriptsOf } from "../book/store.ts";
import type MyLogsPlugin from "../main.ts";
import { activateWriting } from "../writing/register.ts";
import { cheerFor, countBook, openingWords } from "./do-board.ts";
import { chapterDone, chapterToOpen, signed, splitNote, stoppedAt, wroteBefore, wroteToday } from "./do-model.ts";
import { bar, button, stat, watchFolder } from "./do-ui.ts";
import type { DoHost } from "./do-view.ts";
import { bookProject } from "./load.ts";
import { T } from "./strings.ts";

interface Card extends Chapter {
	words: string;
}

interface Book {
	hub: string;
	m: Manuscript;
	chapters: Card[];
	/** The chapter to write now. */
	now: Card | null;
	at: { heading: string; line: string };
	/** The chapter written in last, for the day's record. */
	last: string;
}

type State = { kind: "loading" } | { kind: "none"; why: string } | ({ kind: "ready" } & Book);

/** The manuscript of the book to write, its chapters, and the one to write now. */
async function readBook(plugin: MyLogsPlugin): Promise<Book | { why: string }> {
	const { app } = plugin;
	const hub = bookProject(plugin);
	if (!hub) return { why: T.doNoBook };
	const folder = hub.slice(0, hub.lastIndexOf("/"));
	const all = manuscriptsOf(app, folder);
	const prefs = loadPrefs(plugin);
	const m = all.find((x) => x.path === prefs.folders[folder]) ?? all[0];
	if (!m) return { why: T.doNoBook };
	const chapters: Card[] = [];
	const texts = new Map<string, string>();
	for (const path of m.chapters) {
		const f: TFile | null = fileOf(app, path);
		if (!f) continue;
		const text = await app.vault.cachedRead(f);
		texts.set(path, text);
		chapters.push({ ...chapterOf(path, text), words: openingWords(text) });
	}
	// the chapter 「책 쓰기」 had open last, else the file changed last
	const mtime = (p: string) => fileOf(app, p)?.stat.mtime ?? 0;
	const kept = prefs.last[m.path] ?? "";
	const last = texts.has(kept) ? kept : ([...texts.keys()].sort((a, b) => mtime(b) - mtime(a))[0] ?? "");
	const now = chapterToOpen(chapters, last);
	if (!now) return { why: T.doNoChapter };
	return { hub, m, chapters, now, at: stoppedAt(splitNote(texts.get(now.path)!).body), last };
}

export class BookBoard {
	private s: State = { kind: "loading" };
	private el: HTMLElement | null = null;
	private unwatch: (() => void) | null = null;
	private seq = 0;
	private closed = false;

	constructor(private readonly host: DoHost) {}

	private get app() {
		return this.host.plugin.app;
	}

	draw(el: HTMLElement): void {
		this.el = el.createDiv({ cls: "mlmo-board" });
		this.paint();
		void this.load();
	}

	/** Words were added to the book today. */
	fulfilled(): boolean {
		return wroteToday(this.host.day().wrote) > 0;
	}

	/** 「끝냈어요」: the day's count is taken once more. */
	async done(): Promise<void> {
		await this.load();
	}

	close(): void {
		this.closed = true;
		this.unwatch?.();
		this.unwatch = null;
	}

	private async load(): Promise<void> {
		const seq = ++this.seq;
		try {
			const book = await readBook(this.host.plugin);
			if (seq !== this.seq || this.closed) return;
			if ("why" in book) this.s = { kind: "none", why: book.why };
			else {
				this.s = { kind: "ready", ...book };
				this.unwatch ??= watchFolder(this.app, () => (this.s.kind === "ready" ? this.s.m.path : ""), () => void this.load());
				this.count(book);
			}
		} catch (e) {
			console.error("[MyLogs] 아침 시작 글쓰기", e);
			if (seq !== this.seq || this.closed) return;
			this.s = { kind: "none", why: T.doLoadFailed };
		}
		this.paint();
		this.host.repaint();
	}

	/** The size of the book, at the start of the day and now, into the day. */
	private count(book: Book): void {
		if (this.host.again()) return;
		const now = book.chapters.reduce((n, c) => n + c.chars, 0);
		const d = this.host.day().wrote;
		const had = d?.book === book.m.path ? d : undefined;
		// 「책 쓰기」 noted the size before its first save of the day: that is earlier than any look from here
		const start = dayStartOf(this.app, this.host.date, book.m.path) ?? had?.start ?? now;
		const title = (book.chapters.find((c) => c.path === book.last) ?? book.now)?.title ?? "";
		if (had && had.start === start && had.now === now && had.title === title) return;
		this.host.change((x) => ({ ...x, wrote: { book: book.m.path, start, now, title } }));
	}

	/** 「책 쓰기」 at a chapter; without a book, the 글쓰기 스튜디오. */
	private open(chapter: string): void {
		const s = this.s;
		this.host.open(async () => {
			if (s.kind === "ready") return openBook(this.host.plugin, s.hub, chapter);
			const hub = bookProject(this.host.plugin);
			if (hub) return openBook(this.host.plugin, hub);
			new Notice(T.noBook);
			await activateWriting(this.host.plugin);
		});
	}

	private paint(): void {
		const el = this.el;
		if (!el || !el.isConnected) return;
		el.empty();
		el.createEl("p", { cls: "mlmo-cheer", text: cheerFor(this.host.date, T.cheers) });
		const s = this.s;
		if (s.kind === "loading") return void el.createEl("p", { cls: "mlmo-muted", text: T.doLoading });
		if (s.kind === "none") {
			el.createEl("p", { cls: "mlmo-text", text: s.why });
			button(el.createDiv({ cls: "mlmo-acts" }), T.doStudio, () => this.open(""), "is-main mlmo-studio", "pen-line");
			return;
		}

		const c = s.now!;
		const now = el.createDiv({ cls: "mlmo-now" });
		now.createDiv({ cls: "mlmo-now-k", text: T.boardChapterNow });
		now.createDiv({ cls: "mlmo-now-t", text: c.title });
		now.createDiv({ cls: "mlmo-muted", text: T.doChapterChars(c.chars, c.target) });
		if (s.at.heading || s.at.line) now.createDiv({ cls: "mlmo-muted mlmo-now-at", text: T.doStopped(s.at.heading, s.at.line) });
		button(now.createDiv({ cls: "mlmo-acts" }), T.doStudio, () => this.open(c.path), "is-main mlmo-studio", "pen-line");

		const count = countBook(s.chapters, chapterDone);
		const d = this.host.day();
		const stats = el.createDiv({ cls: "mlmo-stats" });
		if (count.ratio !== null) stat(stats, `${Math.floor(count.ratio * 100)}%`, T.boardRatio);
		stat(stats, T.boardChars(count.chars), count.target ? T.boardOfTarget(count.target) : T.boardAllChars);
		stat(stats, `${count.done} / ${count.total}`, T.boardChaptersDone);
		stat(stats, T.boardChars(wroteToday(d.wrote), true), T.boardToday, "is-today");
		const before = wroteBefore(this.host.plugin.settings.morningDays, this.host.date, d.wrote);
		if (before) el.createEl("p", { cls: "mlmo-muted mlmo-before", text: T.doWroteBefore(before.date, this.host.date, signed(before.chars)) });
		if (count.ratio !== null) bar(el, count.ratio, T.boardRatio);

		el.createEl("h2", { text: T.boardSoFar });
		for (const p of count.parts) {
			const part = el.createDiv({ cls: "mlmo-part" });
			const head = part.createDiv({ cls: "mlmo-part-h" });
			if (p.name) head.createSpan({ cls: "mlmo-part-n", text: p.name });
			head.createSpan({ cls: "mlmo-muted", text: T.boardPart(p.done, p.chapters.length, p.chars, p.target) });
			// one mark a chapter, filled as far as the chapter is
			const marks = part.createDiv({ cls: "mlmo-marks", attr: { "aria-hidden": "true" } });
			for (const x of p.chapters) {
				const full = chapterDone(x) ? 1 : x.target ? Math.min(1, x.chars / x.target) : 0;
				const i = marks.createEl("i", { cls: chapterDone(x) ? "is-done" : "", attr: { title: `${x.title} · ${T.doChapterChars(x.chars, x.target)}` } });
				i.createEl("b").style.width = `${Math.round(full * 100)}%`;
			}
			const has = p.chapters.filter((x) => x.words || chapterDone(x));
			if (!has.length) continue;
			const cards = part.createDiv({ cls: "mlmo-cards" });
			for (const x of has) {
				const b = cards.createEl("button", { cls: `mlmo-card${x.path === c.path ? " is-now" : ""}`, attr: { type: "button" } });
				b.createSpan({ cls: "mlmo-card-t", text: x.title });
				if (x.words) b.createSpan({ cls: "mlmo-card-x", text: x.words });
				b.createSpan({ cls: "mlmo-card-m", text: `${chapterDone(x) ? T.boardDone : T.boardWriting} · ${T.doChapterChars(x.chars, x.target)}` });
				b.addEventListener("click", () => this.open(x.path));
			}
		}
		if (!s.chapters.some((x) => x.words || chapterDone(x))) el.createEl("p", { cls: "mlmo-muted", text: T.boardNothing });
	}
}
