/**
 * 「오늘 읽은 것 적기」 from 「책 서가」: pages, 원문, 요약 and 내 생각 of today for one book. It writes the
 * same note, record line and day record as 「아침 시작」. Closing keeps what was typed.
 * Days before today are never written here.
 */

import { Modal, moment, Notice } from "obsidian";
import type MyLogsPlugin from "../main.ts";
import { mergeInfo } from "../morning/book-info.ts";
import { hasNote, pagesRead, parsePage, readFrom } from "../morning/do-model.ts";
import { pruneDays, type Read } from "../morning/model.ts";
import { T } from "../morning/strings.ts";
import { bookKey, reachedPage, type ReadBook } from "./model.ts";
import { moveFinished, type ReadElement, writeReading } from "./store.ts";

interface Words {
	from: string;
	to: string;
	quote: string;
	sum: string;
	think: string;
}

export class ReadWriteModal extends Modal {
	private title: string;
	private at: Words = { from: "", to: "", quote: "", sum: "", think: "" };
	private dirty = false;
	/** Today's part of the note has words typed by hand: writing here would drop them. */
	private handMade = false;
	private fields: Partial<Record<keyof Words, HTMLInputElement | HTMLTextAreaElement>> = {};
	private saveButton: HTMLButtonElement | null = null;
	private warn: HTMLElement | null = null;
	private readonly date = moment().format("YYYY-MM-DD");

	constructor(
		private readonly plugin: MyLogsPlugin,
		private readonly element: ReadElement,
		private readonly books: readonly ReadBook[],
		title: string,
		private readonly saved: () => void,
	) {
		super(plugin.app);
		this.title = title;
	}

	private get book(): ReadBook | undefined {
		return this.books.find((b) => b.key === bookKey(this.title));
	}
	private get dayRead(): Read | undefined {
		return this.plugin.settings.morningDays[this.date]?.read;
	}

	/** Today as it is: the note's entry, else the morning's day record of the same book. */
	private fill(): void {
		const e = this.book?.entries.find((x) => x.date === this.date);
		const d = this.dayRead && bookKey(this.dayRead.title) === bookKey(this.title) ? this.dayRead : undefined;
		const from = e?.from || d?.from || readFrom(this.plugin.settings.morningDays, this.date, this.title) || (this.book ? reachedPage(this.book) : 0);
		const to = e?.to || d?.to || 0;
		this.at = { from: from ? String(from) : "", to: to ? String(to) : "", quote: e?.quote || d?.quote || "", sum: e?.sum || d?.sum || "", think: e?.think || d?.think || "" };
		this.handMade = !!e?.rest;
	}

	private paintFields(): void {
		for (const [k, x] of Object.entries(this.fields) as [keyof Words, HTMLInputElement][]) x.value = this.at[k];
		if (this.saveButton) this.saveButton.disabled = this.handMade;
		this.warn?.toggle(this.handMade);
	}

	onOpen(): void {
		this.modalEl.addClass("mylogs-modal", "mlrd-write");
		const el = this.contentEl;
		el.createEl("h2", { text: "오늘 읽은 것" });
		const title = el.createEl("input", { cls: "mlrd-write-title", attr: { type: "text", placeholder: T.doReadTitle, "aria-label": T.doReadTitle, maxlength: "120" } });
		title.value = this.title;
		title.addEventListener("change", () => {
			this.title = title.value.trim().replace(/\s+/g, " ");
			// words already typed stay; an untouched form shows that book's day
			if (!this.dirty) {
				this.fill();
				this.paintFields();
			}
		});
		const pages = el.createDiv({ cls: "mlrd-write-pages" });
		const input = (k: "from" | "to", word: string) => {
			this.fields[k] = pages.createEl("input", { attr: { type: "text", inputmode: "numeric", placeholder: word, "aria-label": word, maxlength: "5" } });
		};
		input("from", T.doReadFrom);
		pages.createSpan({ text: "→" });
		input("to", T.doReadTo);
		pages.createSpan({ text: T.doPage });
		const area = (k: "quote" | "sum" | "think", word: string, hint: string) => {
			el.createEl("label", { text: word, attr: { for: `mlrd-${k}` } });
			this.fields[k] = el.createEl("textarea", { attr: { id: `mlrd-${k}`, placeholder: hint, rows: k === "quote" ? "4" : "7", spellcheck: "false" } });
		};
		area("quote", T.doReadQuote, T.doReadQuoteHint);
		area("sum", T.doReadSum, T.doReadSumHint(this.plugin.settings.morning.readGoal));
		area("think", T.doReadThink, T.doReadThinkHint);
		for (const [k, x] of Object.entries(this.fields) as [keyof Words, HTMLInputElement][]) {
			x.addEventListener("input", () => {
				this.at[k] = x.value;
				this.dirty = true;
			});
		}
		this.warn = el.createEl("p", { cls: "mlrd-write-warn", text: "이 날 칸에 직접 적은 다른 글이 있어서 여기서는 고치지 않아요. 노트를 열어 고쳐 주세요." });
		const foot = el.createDiv({ cls: "mlrd-write-foot" });
		foot.createSpan({ cls: "mlrd-muted", text: "창을 닫아도 저장돼요." });
		this.saveButton = foot.createEl("button", { cls: "mod-cta", text: "남기기", attr: { type: "button" } });
		this.saveButton.addEventListener("click", () => {
			if (!this.title) return void title.focus();
			this.close();
		});
		this.fill();
		this.paintFields();
		window.setTimeout(() => (this.title ? this.fields.sum : title)?.focus(), 0);
	}

	onClose(): void {
		this.contentEl.empty();
		if (this.dirty && !this.handMade) void this.save();
	}

	private async save(): Promise<void> {
		const title = this.title.trim();
		if (!title) return void new Notice("책 제목이 없어서 저장하지 못했어요.", 10000);
		const s = this.plugin.settings;
		const day = s.morningDays[this.date] ?? { log: {} };
		const same = !!day.read && bookKey(day.read.title) === bookKey(title);
		// the day record holds one book: another book's day there stays
		const free = !day.read || (!hasNote(day.read) && !pagesRead(day.read));
		const r: Read = { title, from: parsePage(this.at.from) ?? 0, to: parsePage(this.at.to) ?? 0, quote: this.at.quote, sum: this.at.sum, think: this.at.think };
		if (!hasNote(r) && !pagesRead(r)) return;
		const info = mergeInfo(s.morning.readBook && bookKey(s.morning.readBook.title) === bookKey(title) ? s.morning.readBook : null, this.book?.info);
		try {
			const path = await writeReading(this.app, this.element, r, this.date, info, same ? day.read!.title : "");
			const marked = !!(this.book?.finished || s.morning.readFinished[bookKey(title)]);
			const left = path ? await moveFinished(this.app, [{ key: bookKey(title), path }], s.morning.readFinished) : null;
			if (left) s.morning.readFinished = left;
			if (same || free) {
				const note = path || (same ? day.read!.note : "");
				s.morningDays = pruneDays({ ...s.morningDays, [this.date]: { ...day, read: { ...r, ...(note ? { note } : {}) } } }, this.date);
				// words about a finished book do not make it the one being read again
				if (!marked) s.morning.readTitle = title;
			}
			if (same || free || left) await this.plugin.saveSettingsQuiet();
			new Notice("남겼어요.");
		} catch (e) {
			console.error("[MyLogs] 책 서가", e);
			// the words are not lost with the window
			const words = [r.quote, r.sum, r.think].filter(Boolean).join("\n\n");
			await navigator.clipboard.writeText(words).catch(() => undefined);
			new Notice("독서 노트에 적지 못했어요. 쓴 글은 복사해 두었어요.", 15000);
		}
		this.saved();
	}
}
