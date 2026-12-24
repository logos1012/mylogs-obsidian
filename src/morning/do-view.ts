/**
 * 「아침 시작」 2부 inside the screen: 글쓰기 (the chapter of the book, in a text box that saves into
 * the chapter's own file), 책 읽기 (which book, which pages, three lines) and 영어 (today's cards,
 * through the 영어 스튜디오's own store, so a card answered here is a card answered there).
 *
 * 글쓰기 uses a plain text box, not the paper of 「책 쓰기」: that one is built into its own view
 * (pages, photographs, the mind map beside it). A text box has the system's own Korean input and undo.
 * What is typed is never dropped: it is written only when the file is still as it was loaded, and
 * when it is not, the words stay on the screen and go into `99 작업실/90 이전 버전/` before anything
 * else is taken in.
 */

import { Notice, setIcon, type TFile } from "obsidian";
import type MyLogsPlugin from "../main.ts";
import { type Chapter, chapterOf, type Manuscript } from "../book/model.ts";
import { ConflictError, fileOf, keepVersion, loadPrefs, manuscriptsOf, readChapters, saveText } from "../book/store.ts";
import { DAILY_NEW, INTERVALS, newCards, reviewQueue, type Card } from "../english/model.ts";
import { answerCard, type EnglishData, learnCard, loadEnglish } from "../english/store.ts";
import { fromBox, lineEnds, pagesRead, parsePage, reached, readFrom, saveKind, signed, splitNote, stoppedAt, toBox, wroteBefore, wroteToday } from "./do-model.ts";
import { bookProject } from "./load.ts";
import type { MorningDay, StepId } from "./model.ts";
import { T } from "./strings.ts";

export interface DoHost {
	plugin: MyLogsPlugin;
	date: string;
	day(): MorningDay;
	change(fn: (d: MorningDay) => MorningDay): void;
	/** Something is being done: the clock of the step runs. */
	active(): void;
	/** What the foot offers may have changed. */
	repaint(): void;
	/** 「처음부터 다시 보기」: nothing may change. */
	again(): boolean;
	say(text: string): void;
}

export const IN_SCREEN: readonly StepId[] = ["write", "read", "english"];
const SAVE_MS = 1500;
const PICK = "mylogs-morning-chapter";

type WriteState =
	| { kind: "loading" }
	| { kind: "none"; why: string }
	| {
			kind: "ready";
			folder: string;
			m: Manuscript;
			chapters: Chapter[];
			file: TFile;
			head: string;
			sep: "\n" | "\r\n";
			/** The file as loaded or saved last. */
			base: string;
			/** The text box. */
			text: string;
			/** The whole book less this chapter, as counted at load. */
			others: number;
			/** The file changed elsewhere while there are words here. */
			clash: boolean;
			/** Writing goes into this copy, not the chapter. */
			copy: string;
			status: string;
	  };

export class DoDesk {
	private write: WriteState = { kind: "loading" };
	private writeEl: HTMLElement | null = null;
	private box: HTMLTextAreaElement | null = null;
	private timer = 0;
	private composing = false;
	private saving: Promise<void> = Promise.resolve();
	/** A load is under way. */
	private loadedWrite = false;

	private eng: EnglishData | null | undefined;
	private engEl: HTMLElement | null = null;
	private revealed = false;
	private busy = false;
	private engError = "";

	private closed = false;

	constructor(private readonly host: DoHost) {}

	private get app() {
		return this.host.plugin.app;
	}

	draw(el: HTMLElement, id: StepId): void {
		if (id === "write") this.drawWrite(el);
		else if (id === "read") this.drawRead(el);
		else if (id === "english") this.drawEnglish(el);
	}

	/** The step did what it is for, whatever the clock says. */
	fulfilled(id: StepId): boolean {
		const d = this.host.day();
		if (id === "write") return wroteToday(d.wrote) > 0;
		if (id === "read") return reached(d.read, this.goal) && (d.book ?? []).some((b) => b.trim());
		if (id === "english") return !!this.eng && !this.queue().length;
		return false;
	}

	/** Keys of the step. True when the key was used. */
	key(e: KeyboardEvent, id: StepId): boolean {
		if (id !== "english" || !this.eng || this.busy || this.host.again()) return false;
		const top = this.queue()[0];
		if (!top) return false;
		if (e.key === " " && !this.revealed) {
			this.reveal();
			return true;
		}
		if (this.revealed && (e.key === "1" || e.key === "2")) {
			void this.answer(top, e.key === "2");
			return true;
		}
		return false;
	}

	/** Before the step is left: what was typed is written. */
	async leave(): Promise<void> {
		window.clearTimeout(this.timer);
		this.take();
		await this.save(true);
	}

	close(): void {
		this.closed = true;
		void this.leave();
	}

	// ───────────────────────── 글쓰기 ─────────────────────────

	private drawWrite(el: HTMLElement): void {
		this.writeEl = el.createDiv({ cls: "mlmo-write" });
		const w = this.write;
		// nothing unsaved here: the file may have been written in 「책 쓰기」 meanwhile
		const clean = w.kind === "ready" && !w.copy && !w.clash && this.mine(w) === w.base;
		if (!this.loadedWrite && (w.kind !== "ready" || clean)) void this.loadWrite(w.kind === "ready" ? w.file.path : "", true);
		this.paintWrite();
	}

	private pick(m: Manuscript): string {
		try {
			const raw = this.app.loadLocalStorage(PICK) as unknown;
			const v = (typeof raw === "string" ? JSON.parse(raw) : raw) as Record<string, string> | null;
			return v?.[m.path] ?? "";
		} catch {
			return "";
		}
	}
	private setPick(m: Manuscript, path: string): void {
		let v: Record<string, string> = {};
		try {
			const raw = this.app.loadLocalStorage(PICK) as unknown;
			v = ((typeof raw === "string" ? JSON.parse(raw) : raw) as Record<string, string> | null) ?? {};
		} catch {
			// a broken note of the last chapter is simply written again
		}
		this.app.saveLocalStorage(PICK, JSON.stringify({ ...v, [m.path]: path }));
	}

	/** `quiet`: a look at the file again; it gives way to anything typed meanwhile. */
	private async loadWrite(want = "", quiet = false): Promise<void> {
		const was = this.write.kind === "ready" ? this.write.text : null;
		const typedSince = () => quiet && was !== null && !!this.box?.isConnected && this.box.value !== was;
		this.loadedWrite = true;
		try {
			const hub = bookProject(this.host.plugin);
			if (!hub) return void this.setWrite({ kind: "none", why: T.doNoBook });
			const folder = hub.slice(0, hub.lastIndexOf("/"));
			const all = manuscriptsOf(this.app, folder);
			const m = all.find((x) => x.path === loadPrefs(this.host.plugin).folders[folder]) ?? all[0];
			if (!m) return void this.setWrite({ kind: "none", why: T.doNoBook });
			const chapters = await readChapters(this.app, m);
			// the chapter chosen here, else the one 「책 쓰기」 was in, else the one changed last
			const latest = [...m.chapters].sort((a, b) => (fileOf(this.app, b)?.stat.mtime ?? 0) - (fileOf(this.app, a)?.stat.mtime ?? 0))[0];
			const path = [want, this.pick(m), loadPrefs(this.host.plugin).last[m.path], latest].find((p) => p && chapters.some((c) => c.path === p));
			const file = path ? fileOf(this.app, path) : null;
			if (!file) return void this.setWrite({ kind: "none", why: T.doNoChapter });
			const base = await this.app.vault.read(file);
			const { head, body } = splitNote(base);
			const sep = lineEnds(body);
			if (!sep) return void this.setWrite({ kind: "none", why: T.doMixed });
			const total = chapters.reduce((n, c) => n + c.chars, 0);
			const mine = chapterOf(file.path, base).chars;
			if (this.closed || typedSince()) return;
			if (!this.host.again()) {
				const title = chapters.find((c) => c.path === file.path)?.title ?? "";
				this.host.change((d) => (d.wrote?.book === m.path ? { ...d, wrote: { ...d.wrote, now: total, title } } : { ...d, wrote: { book: m.path, start: total, now: total, title } }));
			}
			this.setWrite({ kind: "ready", folder, m, chapters, file, head, sep, base, text: toBox(body), others: total - mine, clash: false, copy: "", status: "" });
		} catch (e) {
			console.error("[MyLogs] 아침 시작 글쓰기", e);
			if (!typedSince()) this.setWrite({ kind: "none", why: T.doLoadFailed });
		} finally {
			this.loadedWrite = false;
		}
	}

	private setWrite(s: WriteState): void {
		this.write = s;
		this.paintWrite(true);
		this.host.repaint();
	}

	/** The screen's own text, as a file. */
	private mine(w: Extract<WriteState, { kind: "ready" }>): string {
		return w.head + fromBox(w.text, w.sep);
	}

	private take(): void {
		const w = this.write;
		if (w.kind === "ready" && this.box && this.box.isConnected) w.text = this.box.value;
	}

	private later(): void {
		window.clearTimeout(this.timer);
		this.timer = window.setTimeout(() => void this.save(), SAVE_MS);
	}

	/** Write what is in the box, when it is safe to. `last`: the step is being left. */
	private save(last = false): Promise<void> {
		this.saving = this.saving.then(() => this.saveNow(last)).catch((e) => console.error("[MyLogs] 아침 시작 글쓰기", e));
		return this.saving;
	}

	private async saveNow(last: boolean): Promise<void> {
		const w = this.write;
		if (w.kind !== "ready" || this.host.again()) return;
		if (this.composing && !last) return this.later();
		const mine = this.mine(w);
		if (mine === w.base) return;
		if (w.clash) {
			// left with both sides changed: the words go beside the chapter, where they can be found
			if (last) await this.setAside(w, mine);
			return;
		}
		try {
			const disk = await this.app.vault.read(w.file);
			const kind = saveKind(w.base, disk, mine);
			if (kind === "conflict") throw new ConflictError();
			if (kind === "write") await saveText(this.app, w.file, mine, w.base);
			w.base = mine;
			w.status = T.doSaved(new Date());
			if (!w.copy) this.count(w, mine);
		} catch (e) {
			if (e instanceof ConflictError) {
				w.clash = true;
				w.status = "";
				if (last) await this.setAside(w, mine);
				else this.host.say(T.doClash);
			} else {
				w.status = T.doSaveFailed;
				console.error("[MyLogs] 아침 시작 글쓰기", e);
				if (last) await this.setAside(w, mine);
				else this.later();
			}
		}
		this.paintWriteHead();
	}

	private async setAside(w: Extract<WriteState, { kind: "ready" }>, mine: string): Promise<void> {
		try {
			const path = await keepVersion(this.app, w.folder, w.file.basename, mine);
			w.base = mine;
			new Notice(T.doAside(path), 15000);
		} catch (e) {
			console.error("[MyLogs] 아침 시작 글쓰기", e);
			new Notice(T.doAsideFailed, 0);
		}
	}

	private count(w: Extract<WriteState, { kind: "ready" }>, mine: string): void {
		const now = w.others + chapterOf(w.file.path, mine).chars;
		const title = w.chapters.find((c) => c.path === w.file.path)?.title ?? "";
		if (this.host.day().wrote?.now === now && this.host.day().wrote?.title === title) return;
		this.host.change((d) => (d.wrote ? { ...d, wrote: { ...d.wrote, now, title } } : d));
		this.host.repaint();
	}

	/** 「바뀐 글 불러오기」: what was typed is put aside first, then the file is taken in. */
	private async takeTheirs(): Promise<void> {
		const w = this.write;
		if (w.kind !== "ready") return;
		this.take();
		await this.setAside(w, this.mine(w));
		await this.loadWrite(w.file.path);
	}

	/** 「사본에 이어 쓰기」: a copy with what was typed; writing goes on in it. */
	private async goOnInCopy(): Promise<void> {
		const w = this.write;
		if (w.kind !== "ready") return;
		this.take();
		const mine = this.mine(w);
		try {
			const path = await keepVersion(this.app, w.folder, w.file.basename, mine);
			const f = fileOf(this.app, path);
			if (!f) throw new Error(path);
			w.file = f;
			w.base = mine;
			w.clash = false;
			w.copy = path;
			w.status = T.doSaved(new Date());
			this.paintWrite(true);
		} catch (e) {
			console.error("[MyLogs] 아침 시작 글쓰기", e);
			new Notice(T.doAsideFailed, 0);
		}
	}

	private paintWrite(focus = false): void {
		const el = this.writeEl;
		if (!el || !el.isConnected) return;
		// first: a box taken away may still say it lost the focus, and its words belong to the state before
		this.box = null;
		el.empty();
		const w = this.write;
		if (w.kind === "loading") return void el.createEl("p", { cls: "mlmo-muted", text: T.doLoading });
		if (w.kind === "none") return void el.createEl("p", { cls: "mlmo-text", text: w.why });
		const again = this.host.again();
		el.createDiv({ cls: "mlmo-write-h" });
		el.createDiv({ cls: "mlmo-write-clash" });
		const box = el.createEl("textarea", { cls: "mlmo-write-box", attr: { "aria-label": T.doWriteBox, spellcheck: "false", placeholder: T.doWritePlace } });
		box.value = w.text;
		box.readOnly = again;
		this.box = box;
		const mine = () => this.box === box && this.write === w;
		box.addEventListener("compositionstart", () => mine() && (this.composing = true));
		box.addEventListener("compositionend", () => {
			if (!mine()) return;
			this.composing = false;
			this.typed();
		});
		box.addEventListener("input", () => mine() && this.typed());
		box.addEventListener("blur", () => {
			if (!mine()) return;
			this.composing = false;
			this.take();
			void this.save();
		});
		el.createDiv({ cls: "mlmo-muted mlmo-write-s", attr: { "aria-live": "polite" } });
		this.paintWriteHead();
		if (focus && !again) {
			box.focus({ preventScroll: true });
			box.setSelectionRange(box.value.length, box.value.length);
		}
		box.scrollTop = box.scrollHeight;
	}

	private typed(): void {
		const w = this.write;
		if (w.kind !== "ready" || !this.box || this.host.again()) return;
		w.text = this.box.value;
		this.host.active();
		if (!this.composing) this.later();
	}

	/** The line above the box, the warning and the line under it; the box itself is left alone. */
	private paintWriteHead(): void {
		const el = this.writeEl;
		const w = this.write;
		if (!el || !el.isConnected || w.kind !== "ready") return;
		const d = this.host.day();
		const head = el.querySelector<HTMLElement>(".mlmo-write-h");
		if (head) {
			head.empty();
			const row = head.createDiv({ cls: "mlmo-write-row" });
			const sel = row.createEl("select", { cls: "mlmo-write-pick", attr: { "aria-label": T.doChapter } });
			for (const c of w.chapters) sel.createEl("option", { text: c.title, value: c.path }).selected = c.path === w.file.path || (!!w.copy && c.path === this.pick(w.m));
			sel.disabled = this.host.again() || w.clash;
			sel.addEventListener("change", () => void this.switchTo(sel.value));
			const ch = chapterOf(w.file.path, w.base);
			row.createSpan({ cls: "mlmo-write-n", text: T.doChapterChars(ch.chars, ch.target) });
			const before = wroteBefore(this.host.plugin.settings.morningDays, this.host.date, d.wrote);
			row.createSpan({ cls: "mlmo-write-n is-today", text: T.doWrote(signed(wroteToday(d.wrote))) });
			if (before) row.createSpan({ cls: "mlmo-write-n", text: T.doWroteBefore(before.date, this.host.date, signed(before.chars)) });
			const at = stoppedAt(splitNote(w.base).body);
			if (at.heading || at.line) head.createDiv({ cls: "mlmo-muted mlmo-write-at", text: T.doStopped(at.heading, at.line) });
			if (w.copy) head.createDiv({ cls: "mlmo-write-copy", text: T.doInCopy(w.copy) });
		}
		const clash = el.querySelector<HTMLElement>(".mlmo-write-clash");
		if (clash) {
			clash.empty();
			clash.hidden = !w.clash;
			if (w.clash) {
				clash.setAttr("role", "alert");
				clash.createEl("p", { text: T.doClash });
				const acts = clash.createDiv({ cls: "mlmo-acts" });
				this.button(acts, T.doTakeTheirs, () => void this.takeTheirs());
				this.button(acts, T.doGoOnCopy, () => void this.goOnInCopy(), "is-main");
			}
		}
		const s = el.querySelector<HTMLElement>(".mlmo-write-s");
		if (s) s.setText(this.host.again() ? T.doReadOnly : w.status || T.doAutoSave);
	}

	private async switchTo(path: string): Promise<void> {
		const w = this.write;
		if (w.kind !== "ready" || path === w.file.path) return;
		await this.leave();
		this.setPick(w.m, path);
		await this.loadWrite(path);
	}

	// ───────────────────────── 책 읽기 ─────────────────────────

	private get goal(): number {
		return this.host.plugin.settings.morning.readGoal;
	}

	private drawRead(el: HTMLElement): void {
		const again = this.host.again();
		const s = this.host.plugin.settings.morning;
		const d = this.host.day();
		const box = el.createDiv({ cls: "mlmo-read" });
		const title = box.createEl("input", { cls: "mlmo-read-t", attr: { type: "text", placeholder: T.doReadTitle, "aria-label": T.doReadTitle, maxlength: "120" } });
		title.value = d.read?.title ?? s.readTitle;
		const pages = box.createDiv({ cls: "mlmo-read-p" });
		const num = (word: string, v: number) => {
			const x = pages.createEl("input", { attr: { type: "text", inputmode: "numeric", placeholder: word, "aria-label": word, maxlength: "5" } });
			x.value = v > 0 ? String(v) : "";
			return x;
		};
		const carried = readFrom(this.host.plugin.settings.morningDays, this.host.date, title.value);
		const from = num(T.doReadFrom, d.read?.from || carried || 0);
		pages.createSpan({ text: "→", attr: { "aria-hidden": "true" } });
		const to = num(T.doReadTo, d.read?.to ?? 0);
		pages.createSpan({ text: T.doPage });
		const mark = pages.createSpan({ cls: "mlmo-read-m", attr: { "aria-live": "polite" } });
		const paint = () => {
			const r = this.host.day().read;
			const n = pagesRead(r);
			mark.setText(reached(r, this.goal) ? T.doReadReached(n, this.goal) : T.doReadSoFar(n, this.goal));
			mark.toggleClass("is-done", reached(r, this.goal));
		};
		const save = () => {
			if (again) return;
			const next = { title: title.value.trim().replace(/\s+/g, " "), from: parsePage(from.value) ?? 0, to: parsePage(to.value) ?? 0 };
			const was = this.host.day().read;
			if (!was && !next.title && !next.from && !next.to) return;
			if (was && was.title === next.title && was.from === next.from && was.to === next.to) return;
			// only what was typed: the page carried over from the day before is not a record yet
			if (!was && !next.to && next.title === s.readTitle && next.from === (carried ?? 0)) return;
			this.host.change((x) => ({ ...x, read: next }));
			if (next.title !== s.readTitle) {
				s.readTitle = next.title;
				void this.host.plugin.saveSettingsQuiet().catch((e) => console.error("[MyLogs] 아침 시작", e));
			}
			if (next.from || next.to) this.host.active();
			paint();
			this.host.repaint();
		};
		for (const x of [title, from, to]) {
			x.disabled = again;
			x.addEventListener("blur", save);
			x.addEventListener("change", save);
			x.addEventListener("keydown", (e) => {
				if (e.key !== "Enter" || e.isComposing) return;
				e.preventDefault();
				e.stopPropagation();
				save();
				(x === title ? from : x === from ? to : el.querySelector<HTMLElement>(".mlmo-three input"))?.focus();
			});
		}
		paint();

		const three = el.createDiv({ cls: "mlmo-three", attr: { role: "group", "aria-label": T.book } });
		const have = d.book ?? [];
		const inputs = [0, 1, 2].map((i) => {
			const x = three.createEl("input", { attr: { type: "text", placeholder: T.bookLine(i + 1), "aria-label": `${T.book} ${T.bookLine(i + 1)}`, maxlength: "400" } });
			x.value = have[i] ?? "";
			x.disabled = again;
			return x;
		});
		const keep = () => {
			if (again) return;
			const lines = inputs.map((x) => x.value.trim());
			if (lines.join("\n") === [0, 1, 2].map((i) => this.host.day().book?.[i] ?? "").join("\n")) return;
			this.host.change((x) => ({ ...x, book: lines.some(Boolean) ? lines : undefined }));
			this.host.repaint();
		};
		inputs.forEach((x, i) => {
			x.addEventListener("blur", keep);
			x.addEventListener("change", keep);
			x.addEventListener("keydown", (e) => {
				if (e.key !== "Enter" || e.isComposing) return;
				e.preventDefault();
				e.stopPropagation();
				keep();
				inputs[i + 1]?.focus();
			});
		});
	}

	// ───────────────────────── 영어 ─────────────────────────

	private reviewed(): number {
		return this.eng ? this.eng.summary.known + this.eng.summary.unknown : 0;
	}
	/** Today's reviews still to do, as the 영어 스튜디오 counts them. */
	private queue(): Card[] {
		return this.eng ? reviewQueue(this.eng.cards, this.eng.today, this.reviewed()) : [];
	}

	private drawEnglish(el: HTMLElement): void {
		this.engEl = el.createDiv({ cls: "mlmo-eng" });
		if (this.eng === undefined && !this.busy) void this.loadEng();
		this.paintEng();
	}

	private async loadEng(): Promise<void> {
		this.busy = true;
		try {
			this.eng = await loadEnglish(this.host.plugin);
			this.engError = "";
		} catch (e) {
			console.error("[MyLogs] 아침 시작 영어", e);
			this.engError = T.doEngFailed;
		}
		this.busy = false;
		if (this.closed) return;
		this.paintEng();
		this.host.repaint();
	}

	private reveal(): void {
		this.revealed = true;
		this.host.active();
		this.paintEng();
	}

	private async answer(c: Card, known: boolean): Promise<void> {
		const d = this.eng;
		if (!d || this.busy || this.host.again()) return;
		this.busy = true;
		try {
			const r = await answerCard(this.host.plugin, d.element, c, known, d.cards.filter((x) => x.learned === d.today).length, d.today);
			if (r.checked) new Notice(T.doEngChecked(r.reviewed));
			this.revealed = false;
		} catch (e) {
			console.error("[MyLogs] 아침 시작 영어", e);
			new Notice(T.doEngSaveFailed);
		}
		this.busy = false;
		await this.loadEng();
	}

	private async learn(c: Card): Promise<void> {
		const d = this.eng;
		if (!d || this.busy || this.host.again()) return;
		this.busy = true;
		try {
			await learnCard(this.host.plugin, d.element, c, d.today);
			this.host.active();
		} catch (e) {
			console.error("[MyLogs] 아침 시작 영어", e);
			new Notice(T.doEngSaveFailed);
		}
		this.busy = false;
		await this.loadEng();
	}

	private notes(el: HTMLElement, c: Card): void {
		if (!c.notes.length) return;
		const ul = el.createEl("ul", { cls: "mlmo-eng-notes" });
		for (const n of c.notes) ul.createEl("li", { text: n });
	}

	private paintEng(): void {
		const el = this.engEl;
		if (!el || !el.isConnected) return;
		el.empty();
		if (this.engError) return void el.createEl("p", { cls: "mlmo-text", text: this.engError });
		const d = this.eng;
		if (d === undefined) return void el.createEl("p", { cls: "mlmo-muted", text: T.doLoading });
		if (d === null) return void el.createEl("p", { cls: "mlmo-text", text: T.doNoEnglish });
		const reviewed = this.reviewed();
		const queue = this.queue();
		const fresh = newCards(d.cards, d.today);
		el.createDiv({ cls: "mlmo-muted mlmo-eng-n", text: T.doEngCount(queue.length, reviewed, fresh.learned.length, DAILY_NEW) });
		if (this.host.again()) return void el.createEl("p", { cls: "mlmo-text", text: reviewed ? T.doEngSoFar(reviewed, d.summary.known, d.summary.unknown) : T.doEngNoneDone });
		const top = queue[0];
		if (top) {
			const card = el.createDiv({ cls: "mlmo-eng-card" });
			card.createDiv({ cls: "mlmo-eng-deck", text: `${top.deck} · ${typeof top.step === "number" ? `${top.step + 1}단계` : ""}` });
			card.createDiv({ cls: "mlmo-eng-front", text: top.front });
			if (!this.revealed) {
				card.createEl("p", { cls: "mlmo-muted", text: T.doEngSay });
				this.button(card.createDiv({ cls: "mlmo-acts" }), T.doEngShow, () => this.reveal(), "is-main mlmo-eng-show");
				return;
			}
			card.createDiv({ cls: "mlmo-eng-back", text: top.back });
			this.notes(card, top);
			const acts = card.createDiv({ cls: "mlmo-acts" });
			this.button(acts, T.doEngNo, () => void this.answer(top, false), "mlmo-eng-no").disabled = this.busy;
			this.button(acts, T.doEngYes, () => void this.answer(top, true), "is-main mlmo-eng-yes").disabled = this.busy;
			const s = typeof top.step === "number" ? top.step : 0;
			card.createEl("p", { cls: "mlmo-muted", text: T.doEngLadder(s >= INTERVALS.length - 1 ? "" : String(INTERVALS[s + 1]), String(INTERVALS[Math.max(0, s - 1)])) });
			return;
		}
		el.createEl("p", { cls: "mlmo-text mlmo-eng-end", text: reviewed ? T.doEngDone(reviewed, d.summary.known, d.summary.unknown) : T.doEngNone });
		const c = fresh.candidates[0];
		if (!c) return;
		const card = el.createDiv({ cls: "mlmo-eng-card is-new" });
		card.createDiv({ cls: "mlmo-eng-deck", text: T.doEngNew(fresh.learned.length + 1, DAILY_NEW, c.deck) });
		card.createDiv({ cls: "mlmo-eng-front", text: c.front });
		card.createDiv({ cls: "mlmo-eng-back", text: c.back });
		this.notes(card, c);
		this.button(card.createDiv({ cls: "mlmo-acts" }), T.doEngLearn, () => void this.learn(c), "mlmo-eng-learn").disabled = this.busy;
	}

	private button(el: HTMLElement, text: string, on: () => void, cls = "", icon = ""): HTMLButtonElement {
		const b = el.createEl("button", { cls: `mlmo-btn ${cls}`.trim(), attr: { type: "button" } });
		if (icon) setIcon(b.createSpan({ attr: { "aria-hidden": "true" } }), icon);
		b.createSpan({ text });
		b.addEventListener("click", on);
		return b;
	}
}
