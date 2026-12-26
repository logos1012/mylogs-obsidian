/** 「다른 책이에요」 from 「책 서가」: which book the one being read is, by its title or ISBN. */

import { Modal } from "obsidian";
import type MyLogsPlugin from "../main.ts";
import type { FoundBook } from "../morning/aladin.ts";
import { infoLine } from "../morning/book-info.ts";
import { books, declineBook } from "../morning/book-lookup.ts";
import { T } from "../morning/strings.ts";
import { bookKey } from "./model.ts";

export class BookPickModal extends Modal {
	private seq = 0;

	constructor(
		private readonly plugin: MyLogsPlugin,
		private readonly bookTitle: string,
		private readonly picked: () => void,
	) {
		super(plugin.app);
	}

	onOpen(): void {
		this.modalEl.addClass("mylogs-modal", "mlrd-write", "mlrd-pick");
		const el = this.contentEl;
		el.createEl("h2", { text: "어느 책인가요?" });
		const row = el.createDiv({ cls: "mlrd-pick-row" });
		const input = row.createEl("input", { attr: { type: "search", placeholder: "책 제목이나 ISBN", "aria-label": "책 제목이나 ISBN", maxlength: "120" } });
		input.value = this.bookTitle;
		const go = row.createEl("button", { cls: "mod-cta", text: "찾기", attr: { type: "button" } });
		const list = el.createDiv({ cls: "mlrd-pick-list", attr: { "aria-live": "polite" } });
		const say = (text: string) => list.createDiv({ cls: "mlrd-muted", text });
		const search = async () => {
			const q = input.value.trim();
			if (!q) return;
			const seq = ++this.seq;
			list.empty();
			say(T.doBookFinding);
			const r = await books.find(q);
			if (seq !== this.seq) return;
			list.empty();
			if (!r.books.length) return void say(r.down ? T.doBookLookupDown : T.doBookNoMatch);
			for (const b of r.books.slice(0, 6)) this.row(list, b);
		};
		go.addEventListener("click", () => void search());
		input.addEventListener("keydown", (e) => {
			if (e.key !== "Enter" || e.isComposing) return;
			e.preventDefault();
			void search();
		});
		const none = el.createEl("button", { text: T.doBookNone, attr: { type: "button" } });
		none.addEventListener("click", () => {
			const s = this.plugin.settings.morning;
			if (s.readBook && bookKey(s.readBook.title) === bookKey(this.bookTitle)) s.readBook = null;
			declineBook(this.plugin, this.bookTitle);
			void this.keep();
		});
		void search();
	}

	private row(list: HTMLElement, b: FoundBook): void {
		const it = list.createEl("button", { cls: "mlrd-pick-book", attr: { type: "button" } });
		if (b.cover) it.createEl("img", { attr: { src: b.cover, alt: "", loading: "lazy", referrerpolicy: "no-referrer" } });
		const t = it.createDiv();
		t.createEl("b", { text: b.title });
		t.createDiv({ cls: "mlrd-muted", text: [b.tag, infoLine(b)].filter(Boolean).join(" · ") });
		it.addEventListener("click", () => {
			it.disabled = true;
			void books.detail(b).then((info) => {
				this.plugin.settings.morning.readBook = { ...info, title: this.bookTitle };
				return this.keep();
			});
		});
	}

	private async keep(): Promise<void> {
		this.close();
		await this.plugin.saveSettingsQuiet().catch((e) => console.error("[MyLogs] 책 서가", e));
		this.picked();
	}

	onClose(): void {
		this.seq++;
		this.contentEl.empty();
	}
}
