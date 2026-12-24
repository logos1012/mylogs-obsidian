/**
 * 「아침 시작」 글쓰기 「책」: the chapter of the book, in a text box that saves into the chapter's own file.
 *
 * A plain text box, not the paper of 「책 쓰기」: that one is built into its own view (pages,
 * photographs, the mind map beside it). A text box has the system's own Korean input and undo.
 * What is typed is never dropped: it is written only when the file is still as it was loaded, and
 * when it is not, the words stay on the screen and go into `99 작업실/90 이전 버전/` before anything
 * else is taken in.
 */

import { Notice, setIcon, type TFile } from "obsidian";
import { type Chapter, chapterOf, type Manuscript } from "../book/model.ts";
import { ConflictError, fileOf, keepVersion, loadPrefs, manuscriptsOf, readChapters, saveText } from "../book/store.ts";
import { fromBox, lineEnds, saveKind, signed, splitNote, stoppedAt, toBox, wroteBefore, wroteToday } from "./do-model.ts";
import type { DoHost } from "./do-view.ts";
import { bookProject } from "./load.ts";
import { T } from "./strings.ts";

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

export class BookWrite {
	private write: WriteState = { kind: "loading" };
	private writeEl: HTMLElement | null = null;
	private box: HTMLTextAreaElement | null = null;
	private timer = 0;
	private composing = false;
	private saving: Promise<void> = Promise.resolve();
	/** A load is under way. */
	private loadedWrite = false;
	private closed = false;

	constructor(private readonly host: DoHost) {}

	private get app() {
		return this.host.plugin.app;
	}

	draw(el: HTMLElement): void {
		this.drawWrite(el);
	}

	fulfilled(): boolean {
		return wroteToday(this.host.day().wrote) > 0;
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

	private button(el: HTMLElement, text: string, on: () => void, cls = "", icon = ""): HTMLButtonElement {
		const b = el.createEl("button", { cls: `mlmo-btn ${cls}`.trim(), attr: { type: "button" } });
		if (icon) setIcon(b.createSpan({ attr: { "aria-hidden": "true" } }), icon);
		b.createSpan({ text });
		b.addEventListener("click", on);
		return b;
	}
}
