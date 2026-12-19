/**
 * The text editor shared by the 글쓰기 서재 (one piece) and 작품 (one document): big title + body,
 * debounced autosave, conflict bar, and the focus-mode postcard. Where and how the text is stored
 * is the caller's (`EditorIO`).
 */

import { moment, Notice, type App } from "obsidian";
import { tip } from "../ui/tip.ts";
import { AutoGrow } from "../ui/autogrow.ts";
import { countChars, countWords, fmtNum, sameText, WEEKDAYS_KO } from "./model.ts";
import { ConflictError } from "./store.ts";
import { FocusScene, InkMirror } from "./scene.ts";
import { themeDef } from "./focus-model.ts";

const SAVE_DEBOUNCE_MS = 900;

/** What the editor shows of a file. */
export interface EditorDoc {
	path: string;
	date: string;
	time: string;
	body: string;
	title: string;
}

/** Reads and writes for one kind of file. `save` throws `ConflictError` when the body changed elsewhere. */
export interface EditorIO {
	read(path: string): Promise<EditorDoc | null>;
	save(path: string, body: string, title: string, expectBody: string | null): Promise<string>;
	/** Rename the file after its title; returns the path after. */
	rename(path: string, date: string, title: string): Promise<string>;
}

export interface EditorHost {
	app: App;
	pieceSaved(path: string): void;
	pieceRenamed(old: string, next: string): void;
	remountEditor(): void;
	/** Every keystroke (live counts). */
	pieceTyping?(path: string, body: string): void;
}

export interface EditorOptions {
	placeholder?: string;
	minHeight?: number;
	/** Replaces the date line under the title. */
	meta?: string;
}


/** One open piece. Lives across re-renders so unsaved text is never lost. */
export class PieceEditor {
	path: string;
	date: string;
	time: string;
	/** Body / title as last synced with the file. */
	baseBody: string;
	baseTitle: string;
	body: string;
	title: string;
	conflict = false;
	/** Text of our last write (a `modify` carrying it is ours). */
	lastWritten: string | null = null;
	private timer: number | null = null;
	private saving: Promise<void> = Promise.resolve();
	private statusEl: HTMLElement | null = null;
	private countEl: HTMLElement | null = null;
	private barEl: HTMLElement | null = null;
	private ta: HTMLTextAreaElement | null = null;
	private grow: AutoGrow | null = null;

	constructor(
		private readonly view: EditorHost,
		private readonly io: EditorIO,
		p: EditorDoc,
		private readonly opts: EditorOptions = {},
	) {
		this.path = p.path;
		this.date = p.date;
		this.time = p.time;
		this.baseBody = this.body = p.body;
		this.baseTitle = this.title = p.title;
	}

	get dirty(): boolean {
		return !sameText(this.body, this.baseBody) || this.title.trim() !== this.baseTitle.trim();
	}

	/**
	 * Build the fields inside `col`. With `card` the piece is written on the focus-mode postcard
	 * (handwriting, ruled lines, ink fading in); otherwise the plain column.
	 */
	mount(col: HTMLElement, card?: FocusScene): void {
		const pc = !!card;
		const bar = col.createDiv({ cls: "mlw-conflict" });
		this.barEl = bar;
		this.renderConflict();

		const title = col.createEl("textarea", { cls: pc ? "mlwf-title" : "mlw-title", attr: { rows: "1", placeholder: "제목", spellcheck: "false", ...(pc ? {} : { "aria-label": "제목" }) } });
		title.value = this.title;
		const fitTitle = () => {
			title.style.height = "auto";
			// a hidden tab measures 0: leave it at its natural height then
			if (title.scrollHeight) title.style.height = `${title.scrollHeight}px`;
		};
		window.requestAnimationFrame(fitTitle);
		title.addEventListener("input", () => {
			this.title = title.value.replace(/\n/g, " ");
			if (title.value.includes("\n")) title.value = this.title;
			fitTitle();
			this.changed();
		});
		title.addEventListener("keydown", (e) => {
			if (e.key === "Enter" && !e.isComposing) {
				e.preventDefault();
				this.ta?.focus();
			}
		});
		title.addEventListener("blur", () => void this.commitTitle());

		const d = this.date ? moment(this.date, "YYYY-MM-DD") : null;
		if (pc) {
			const mood = col.createDiv({ cls: "mlwf-mood" });
			const setMood = () => mood.setText(`${d ? d.format("YYYY년 M월 D일") + ", " : ""}${themeDef(card.theme).mood}`);
			setMood();
			card.root.addEventListener("mlwf-theme", setMood);
		} else {
			const meta = col.createDiv({ cls: "mlw-meta" });
			if (this.opts.meta) meta.createSpan({ text: this.opts.meta });
			else meta.createSpan({ text: d ? `${d.format("YYYY년 M월 D일")} (${WEEKDAYS_KO[d.day()]})${this.time ? ` ${this.time}` : ""}` : "날짜 없음" });
			this.countEl = meta.createSpan({ cls: "mlw-count" });
			this.statusEl = meta.createSpan({ cls: "mlw-status" });
		}

		const host = pc ? col.createDiv({ cls: "mlwf-paper" }) : col;
		const mirror = pc ? host.createDiv({ cls: "mlwf-mirror mlwf-text", attr: { "aria-hidden": "true" } }) : null;
		const ta = host.createEl("textarea", { cls: pc ? "mlwf-body mlwf-text" : "mlw-body", attr: { placeholder: pc ? "마음에 있는 말을 천천히 적어 보세요." : this.opts.placeholder ?? "쓰고 싶은 것을 쓰세요.", spellcheck: "false", ...(pc ? {} : { "aria-label": "본문" }) } });
		ta.value = this.body;
		this.ta = ta;
		this.grow?.dispose();
		this.grow = new AutoGrow(ta, { minHeight: pc ? 320 : this.opts.minHeight ?? 360 });
		if (mirror) new InkMirror(ta, mirror);
		ta.addEventListener("input", () => {
			this.body = ta.value;
			this.changed();
			this.view.pieceTyping?.(this.path, this.body);
		});
		ta.addEventListener("blur", () => void this.flush());
		if (!pc)
			ta.addEventListener("keydown", (e) => {
				if (e.key === "Escape") {
					e.preventDefault();
					void this.flush();
					ta.blur();
				}
			});
		if (pc) {
			const foot = col.createDiv({ cls: "mlwf-foot" });
			this.countEl = foot.createSpan({ cls: "mlw-count" });
			this.statusEl = foot.createSpan({ cls: "mlw-status" });
			// Fonts arrive late and change line wrapping: size again when they do.
			const refit = () => {
				fitTitle();
				this.grow?.fit();
			};
			card.root.addEventListener("mlwf-font", () => window.setTimeout(refit, 60));
			void col.ownerDocument.fonts?.ready.then(refit);
			window.setTimeout(refit, 1200);
		}
		this.updateCount();
		if (!this.body && !this.title) window.setTimeout(() => title.focus(), pc ? 900 : 30);
		else if (pc) window.setTimeout(() => this.focusEnd(), 900);
	}

	/** Caret at the end of the body. */
	focusEnd(): void {
		const ta = this.ta;
		if (!ta) return;
		ta.focus();
		ta.setSelectionRange(ta.value.length, ta.value.length);
	}

	focusBody(): void {
		this.ta?.focus();
	}

	dispose(): void {
		if (this.timer) window.clearTimeout(this.timer);
		this.grow?.dispose();
		this.grow = null;
	}

	private changed(): void {
		this.updateCount();
		if (this.conflict) return;
		this.setStatus(this.dirty ? "입력 중" : "");
		if (this.timer) window.clearTimeout(this.timer);
		this.timer = window.setTimeout(() => void this.flush(), SAVE_DEBOUNCE_MS);
	}

	private updateCount(): void {
		if (!this.countEl) return;
		const c = countChars(this.body);
		this.countEl.setText(`${fmtNum(c)}자`);
		tip(this.countEl, `공백 포함 ${fmtNum(this.body.length)}자 · 공백 제외 ${fmtNum(c)}자 · ${fmtNum(countWords(this.body))}단어`);
	}

	private setStatus(s: string): void {
		this.statusEl?.setText(s);
	}

	/** Save now (queued after a save in flight). */
	flush(force = false): Promise<void> {
		if (this.timer) {
			window.clearTimeout(this.timer);
			this.timer = null;
		}
		this.saving = this.saving.then(async () => {
			if ((!this.dirty && !force) || (this.conflict && !force)) return;
			const body = this.body;
			const title = this.title;
			this.setStatus("저장 중…");
			try {
				this.lastWritten = await this.io.save(this.path, body, title, force ? null : this.baseBody);
				this.baseBody = body;
				this.baseTitle = title;
				this.conflict = false;
				this.renderConflict();
				this.setStatus(this.dirty ? "입력 중" : "저장됨");
				this.view.pieceSaved(this.path);
			} catch (e) {
				if (e instanceof ConflictError) {
					this.conflict = true;
					this.renderConflict();
					this.setStatus("");
				} else {
					this.setStatus("저장 실패");
					new Notice(`글을 저장하지 못했어요: ${(e as Error).message}`);
				}
			}
		});
		return this.saving;
	}

	/** Save, then rename the file to `YYYY-MM-DD 제목.md`. */
	async commitTitle(): Promise<void> {
		await this.flush();
		if (this.conflict) return;
		try {
			const next = await this.io.rename(this.path, this.date, this.title);
			if (next !== this.path) this.view.pieceRenamed(this.path, next);
		} catch (e) {
			new Notice(`파일 이름을 바꾸지 못했어요: ${(e as Error).message}`);
		}
	}

	/** The file changed and it was not us. */
	external(p: EditorDoc, text: string): void {
		if (this.lastWritten !== null && sameText(text, this.lastWritten)) return;
		if (sameText(p.body, this.baseBody) && p.title.trim() === this.baseTitle.trim()) return;
		if (!this.dirty) {
			this.baseBody = this.body = p.body;
			this.baseTitle = this.title = p.title;
			this.view.remountEditor();
			return;
		}
		this.conflict = true;
		this.renderConflict();
	}

	private renderConflict(): void {
		const bar = this.barEl;
		if (!bar) return;
		bar.empty();
		bar.toggle(this.conflict);
		if (!this.conflict) return;
		bar.createSpan({ text: "이 글이 다른 곳에서 바뀌었어요. 저장을 멈췄어요." });
		const take = bar.createEl("button", { text: "파일 내용 불러오기", attr: { type: "button" } });
		take.addEventListener("click", () => void this.takeFile());
		const mine = bar.createEl("button", { cls: "mod-warning", text: "내 글로 덮어쓰기", attr: { type: "button" } });
		mine.addEventListener("click", () => void this.flush(true));
	}

	private async takeFile(): Promise<void> {
		const p = await this.io.read(this.path);
		if (!p) return;
		this.baseBody = this.body = p.body;
		this.baseTitle = this.title = p.title;
		this.conflict = false;
		this.view.remountEditor();
	}
}

