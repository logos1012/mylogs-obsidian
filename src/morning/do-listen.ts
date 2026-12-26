/**
 * 「오늘의 장면」: the expressions sent in, then one lesson a day from the list in the vault
 * (`듣기 목록.md`) with its 핵심 표현 to tick under the sentences (`../english/today.ts`). The sound is
 * the lesson's own file in the private S3 folder, read through the plugin's private-media route (kept
 * on this device once read) and played by an `<audio>` of this page, so a sentence can be cut exactly.
 * The sentences, their meaning and notes are the lesson's note (`./do-sentences.ts`).
 *
 * Lessons are made on the Mac (`tools/listen/make.py`); here a link can only be put in the queue.
 */

import { normalizePath, Notice, TFile, TFolder } from "obsidian";
import type { Card } from "../english/model.ts";
import { addAskedCard, type EnglishData, learnCard, learnExpression, markHeard } from "../english/store.ts";
import { allTicked, askedCards, HEARD_FROM, type KeyItem, keyItems, splitKeys } from "../english/today.ts";
import { ownLink } from "../studio/private-images.ts";
import { SentencePane } from "./do-sentences.ts";
import { button } from "./do-ui.ts";
import type { DoHost } from "./do-view.ts";
import { cardNotes, type Lesson, lessonAfter, lessonBefore, lessonOfDay, type LessonNote, linkState, parseLesson, parseRegistry, type Registry, REGISTRY_FILE, registrySkeleton, type Sentence, withQueued } from "./listen-model.ts";
import type { EngDay } from "./model.ts";
import { T } from "./strings.ts";

export interface ListenHost {
	host: Pick<DoHost, "plugin" | "active" | "again">;
	data(): EnglishData;
	registry(): Registry;
	/** The registry changed in the vault: read it again. */
	reload(): Promise<void>;
	eng(): EngDay | undefined;
	setEng(fn: (e: EngDay) => EngDay): void;
	/** Read the cards and the list again, after something was ticked. */
	refresh(): Promise<void>;
	/** How far the day is may have changed: the tabs and the foot, not the sound. */
	progressed(): void;
	/** Another lesson was gone to: paint the whole part again. */
	changed(): void;
}

type Why = "loading" | "no-note" | "no-audio" | "";

export class ListenPart {
	private el: HTMLElement | null = null;
	private which: "today" | "before" = "today";
	private audio: HTMLAudioElement | null = null;
	private url = "";
	private pane: SentencePane | null = null;
	/** The lesson on show, and why it cannot be played (when it cannot). */
	private of = "";
	private why: Why = "";
	private rate = 1;
	private clock = 0;
	private adding = false;
	private ticking = false;
	private moreOpen = false;
	private note: LessonNote | null = null;
	/** When the sound last ran (ms): the pause between two repeats is still listening. */
	private heardAt = 0;

	constructor(private readonly x: ListenHost) {}

	today(): Lesson | null {
		return lessonOfDay(this.x.registry().lessons, this.x.data().today, this.x.eng()?.clip);
	}
	private before(): Lesson | null {
		return lessonBefore(this.x.registry().lessons, this.today());
	}

	/** The sound and the pane are let go. */
	stop(): void {
		window.clearInterval(this.clock);
		this.clock = 0;
		this.pane?.stop();
		this.pane = null;
		if (this.audio) {
			this.audio.pause();
			this.audio.removeAttribute("src");
			this.audio.load();
		}
		this.audio = null;
		if (this.url) URL.revokeObjectURL(this.url);
		this.url = "";
		this.of = "";
		this.why = "";
		this.note = null;
	}

	sounding(): boolean {
		return !!this.audio && (!this.audio.paused || Date.now() - this.heardAt < 4000);
	}

	key(e: KeyboardEvent): boolean {
		return !!this.pane && !this.x.host.again() && this.pane.key(e);
	}

	/** For checks from outside (how exactly a sentence stopped). */
	get probe(): { pane: SentencePane | null; audio: HTMLAudioElement | null; why: string } {
		return { pane: this.pane, audio: this.audio, why: this.why };
	}

	draw(el: HTMLElement): void {
		this.el = el;
		el.empty();
		const again = this.x.host.again();
		const today = this.today();
		const e = this.x.eng();
		if (again) return void el.createEl("p", { cls: "mlmo-text", text: e?.heard && today ? T.doClipHeard(today.title) : T.doClipNotHeard });
		el.createDiv({ cls: "mlsc-asked" });
		this.paintAsked();
		if (!today) {
			this.stop();
			el.createEl("p", { cls: "mlmo-text", text: this.x.registry().lessons.length ? T.doClipNoMore : T.doClipNoList });
			if (this.x.registry().lessons.length) this.drawPick(el, null);
			return this.drawAdd(el);
		}
		// the lesson of the day is settled the first time it is shown
		if (e?.clip !== today.id) this.x.setEng((v) => ({ ...v, clip: today.id }));
		const before = this.before();
		if (!before) this.which = "today";
		const lesson = this.which === "before" && before ? before : today;

		if (before) {
			const tabs = el.createDiv({ cls: "mlmo-eng-tabs", attr: { role: "tablist" } });
			const tab = (w: "before" | "today", text: string) => {
				const b = button(tabs, text, () => {
					this.which = w;
					this.draw(el);
				}, this.which === w ? "is-on" : "");
				b.setAttr("role", "tab");
				b.setAttr("aria-selected", String(this.which === w));
			};
			tab("before", T.doClipBefore);
			tab("today", T.doClipToday);
		}
		el.createDiv({ cls: "mlmo-clip-t", text: lesson.title || T.doClipToday });
		el.createDiv({ cls: "mlmo-clip-ctl" });
		el.createDiv({ cls: "mlmo-sent" });
		if (lesson.id === today.id) {
			el.createDiv({ cls: "mlsc-keys" });
			el.createDiv({ cls: "mlmo-acts mlmo-clip-end" });
		}
		if (this.of !== lesson.id) void this.open(lesson);
		else this.paintBody();
		if (lesson.id !== today.id) return;
		this.paintKeys();
		this.paintEnd();
		this.drawPick(el, today);
		this.drawAdd(el);
	}

	/** The lists and the end again, with the sound left as it is. */
	refresh(): void {
		this.paintAsked();
		this.paintKeys();
		this.paintEnd();
	}

	private paintEnd(): void {
		const acts = this.el?.querySelector<HTMLElement>(".mlmo-clip-end");
		const today = this.today();
		if (!acts || !today) return;
		const e = this.x.eng();
		acts.empty();
		acts.createSpan({ cls: "mlmo-muted mlmo-clip-made", text: e?.heardCards ? T.doClipCardsMade(e.heardCards) : "" });
		if (!today.heard) button(acts, T.doClipDone, () => void this.act(() => this.finish(today)), "is-main mlmo-clip-done", "check");
		else acts.createSpan({ cls: "mlmo-muted", text: today.heard === this.x.data().today ? T.doClipHeard(today.title) : T.doClipWasHeard(today.heard) });
	}

	// ───────── 익혔어요 ─────────

	private tick(el: HTMLElement, done: boolean, on: () => Promise<void>): void {
		const b = button(el, done ? T.doTicked : T.doTick, () => void this.act(on), `mlsc-tick${done ? " is-done" : ""}`);
		b.disabled = done;
	}

	private paintAsked(): void {
		const el = this.el?.querySelector<HTMLElement>(".mlsc-asked");
		if (!el) return;
		el.empty();
		const d = this.x.data();
		const asked = askedCards(d.cards, d.today);
		if (!asked.length) return;
		el.createDiv({ cls: "mlsc-h", text: T.doAskedHead });
		const list = el.createDiv({ cls: "mlsc-list" });
		for (const c of asked) this.askedRow(list, c);
	}

	private askedRow(list: HTMLElement, c: Card): void {
		const done = c.learned === this.x.data().today;
		const row = list.createDiv({ cls: `mlsc-row${done ? " is-done" : ""}` });
		const t = row.createDiv({ cls: "mlsc-t" });
		t.createDiv({ cls: "mlsc-ko", text: c.front });
		t.createDiv({ cls: "mlsc-en", text: c.back });
		for (const n of c.notes) t.createDiv({ cls: "mlsc-note", text: n });
		this.tick(row, done, () => learnCard(this.x.host.plugin, this.x.data().element, c, this.x.data().today));
	}

	private items(): KeyItem[] {
		const n = this.note;
		return n && n.id === this.today()?.id ? keyItems(n.keys, n.sentences, this.x.data().cards) : [];
	}

	private paintKeys(): void {
		const el = this.el?.querySelector<HTMLElement>(".mlsc-keys");
		if (!el) return;
		el.empty();
		const items = this.items();
		if (!items.length) return;
		const { first, rest } = splitKeys(items);
		el.createDiv({ cls: "mlsc-h", text: T.doKeysHead(first.filter((x) => x.done).length, first.length) });
		const list = el.createDiv({ cls: "mlsc-list" });
		for (const x of first) this.keyRow(list, x);
		if (!rest.length) return;
		const more = el.createEl("details", { cls: "mlsc-more" });
		more.open = this.moreOpen;
		more.addEventListener("toggle", () => (this.moreOpen = more.open));
		more.createEl("summary", { text: T.doKeysMore(rest.length) });
		const extra = more.createDiv({ cls: "mlsc-list" });
		for (const x of rest) this.keyRow(extra, x);
	}

	private keyRow(list: HTMLElement, x: KeyItem): void {
		const lesson = this.today()!;
		const s = x.sentence;
		const row = list.createDiv({ cls: `mlsc-row${x.done ? " is-done" : ""}` });
		const t = row.createDiv({ cls: "mlsc-t" });
		t.createDiv({ cls: "mlsc-en", text: x.key.en });
		t.createDiv({ cls: "mlsc-ko", text: x.key.ko });
		if (s) {
			const ex = t.createEl("button", { cls: "mlsc-ex", attr: { type: "button", "aria-label": T.doSentPlayN(x.key.ex) } });
			ex.createSpan({ text: s.text });
			if (s.ko) ex.createSpan({ cls: "mlsc-note", text: s.ko });
			ex.addEventListener("click", () => this.pane?.play(x.key.ex - 1));
		}
		const notes = [s ? `예: ${s.text}${s.ko ? ` (${s.ko})` : ""}` : "", T.doClipFrom(lesson.title, lesson.id)].filter(Boolean);
		this.tick(row, x.done, () => learnExpression(this.x.host.plugin, this.x.data().element, x.key.ko, x.key.en, notes, this.x.data().today));
	}

	/** One write at a time; then everything is read again and the lists painted. */
	private async act(fn: () => Promise<void>): Promise<void> {
		if (this.ticking || this.x.host.again()) return;
		this.ticking = true;
		try {
			await fn();
			this.x.host.active();
			await this.x.refresh();
			await this.settle();
		} catch (e) {
			console.error("[MyLogs] 영어 오늘의 장면", e);
			new Notice(T.doEngSaveFailed);
		}
		this.ticking = false;
		this.refresh();
		this.x.progressed();
	}

	/** Everything of today's ticked: the lesson is finished. */
	private async settle(): Promise<void> {
		const lesson = this.today();
		const d = this.x.data();
		if (!lesson || lesson.heard || !allTicked(askedCards(d.cards, d.today), this.items())) return;
		await this.finish(lesson);
		await this.x.refresh();
	}

	private async finish(lesson: Lesson): Promise<void> {
		const d = this.x.data();
		await markHeard(this.x.host.plugin, d.element, lesson.id, d.today);
		this.x.setEng((v) => ({ ...v, clip: lesson.id, heard: true }));
		new Notice(T.doSceneEnded);
	}

	// ───────── 회차 고르기 ─────────

	/** Any lesson can be gone to, at any time; with no other one, how to get one. */
	private drawPick(el: HTMLElement, now: Lesson | null): void {
		const { lessons } = this.x.registry();
		const next = lessonAfter(lessons, now);
		if (lessons.length < 2) {
			el.createEl("p", { cls: "mlmo-muted mlmo-clip-only", text: T.doClipOnlyOne });
			this.drawOpenList(el);
			if (now) return;
		}
		const row = el.createDiv({ cls: "mlmo-acts mlmo-clip-pick" });
		const list = row.createEl("select", { cls: "mlmo-clip-list", attr: { "aria-label": T.doClipPick } });
		if (!now) list.createEl("option", { value: "", text: T.doClipPick });
		lessons.forEach((c, i) => list.createEl("option", { value: c.id, text: T.doClipOption(i + 1, c.title, !!c.heard) }));
		list.value = now?.id ?? "";
		list.addEventListener("change", () => this.goTo(list.value));
		if (now && next) button(row, T.doClipNext, () => this.goTo(next.id), "mlmo-clip-next", "arrow-right");
	}

	/** The note with the links. Not on the web, which has no tabs to open it in. */
	private drawOpenList(el: HTMLElement): void {
		const app = this.x.host.plugin.app;
		if (!app.workspace) return;
		const path = normalizePath(`${this.x.data().element.folder}/${REGISTRY_FILE}`);
		button(el.createDiv({ cls: "mlmo-acts" }), T.doClipOpenList, () => {
			// the screen covers the tabs: it is closed first, and goes on from here when opened again
			el.closest(".mlmo")?.querySelector<HTMLElement>(".mlmo-close")?.click();
			void app.workspace.openLinkText(path, "", true);
		}, "is-plain mlmo-clip-list-open", "arrow-up-right");
	}

	private goTo(id: string): void {
		if (!id) return;
		this.which = "today";
		this.x.setEng((v) => (v.clip === id ? v : { ...v, clip: id }));
		this.x.changed();
	}

	/** The lesson's note and its sound. */
	private async open(lesson: Lesson): Promise<void> {
		this.stop();
		this.of = lesson.id;
		this.why = "loading";
		this.paintBody();
		const plugin = this.x.host.plugin;
		const f = lesson.note ? plugin.app.vault.getAbstractFileByPath(normalizePath(lesson.note)) : null;
		const note: LessonNote | null = f instanceof TFile ? parseLesson(await plugin.app.vault.cachedRead(f)) : null;
		if (this.of !== lesson.id) return;
		if (!note) {
			this.why = "no-note";
			return this.paintBody();
		}
		this.note = note;
		this.paintKeys();
		const link = ownLink(note.audio, plugin.settings.studio.s3Bucket.trim());
		let blob: Blob | null = null;
		try {
			if (link) blob = await plugin.privateImages.load(link);
		} catch (e) {
			console.error("[MyLogs] 아침 시작 듣기 음성", e);
		}
		if (this.of !== lesson.id) return;
		if (!blob) {
			this.why = "no-audio";
			return this.paintBody();
		}
		this.url = URL.createObjectURL(blob.type.startsWith("audio/") ? blob : new Blob([blob], { type: "audio/mp4" }));
		const audio = new Audio();
		audio.preload = "auto";
		audio.src = this.url;
		audio.playbackRate = this.rate;
		this.audio = audio;
		const ready = () => audio.readyState >= 1;
		const pane = new SentencePane(
			plugin,
			normalizePath(lesson.note),
			note,
			{
				seek: (t) => (audio.currentTime = t),
				play: () => void audio.play().catch((err) => console.error("[MyLogs] 아침 시작 듣기", err)),
				pause: () => audio.pause(),
				now: () => audio.currentTime,
				ready,
				active: () => this.x.host.active(),
			},
			{ card: (s) => this.card(lesson, s), ownKeys: lesson.id === this.today()?.id },
		);
		this.pane = pane;
		// `timeupdate` comes four times a second: too coarse to stop at the end of a sentence
		this.clock = window.setInterval(() => {
			if (this.audio !== audio || audio.paused) return;
			this.heardAt = Date.now();
			pane.tick();
		}, 20);
		audio.addEventListener("ended", () => pane.ended());
		audio.addEventListener("playing", () => this.x.host.active());
		audio.addEventListener("loadedmetadata", () => this.audio === audio && this.paintBody());
		audio.addEventListener("error", () => {
			if (this.audio !== audio) return;
			this.pane?.stop();
			this.pane = null;
			this.why = "no-audio";
			this.paintBody();
		});
		this.why = "";
		this.paintBody();
	}

	private paintBody(): void {
		const el = this.el;
		if (!el || !el.isConnected) return;
		const ctl = el.querySelector<HTMLElement>(".mlmo-clip-ctl");
		const sent = el.querySelector<HTMLElement>(".mlmo-sent");
		if (!ctl || !sent) return;
		ctl.empty();
		sent.empty();
		if (this.why || !this.pane || !this.audio) return void sent.createEl("p", { cls: "mlmo-muted mlmo-sent-none", text: T.doLessonNone[this.why || "loading"] });
		const audio = this.audio;
		const acts = ctl.createDiv({ cls: "mlmo-acts" });
		const slow = button(acts, T.doClipSlowRate, () => {
			this.rate = this.rate === 0.75 ? 1 : 0.75;
			audio.playbackRate = this.rate;
			this.paintBody();
		}, `mlmo-clip-rate${this.rate === 0.75 ? " is-on" : ""}`, "gauge");
		slow.setAttr("aria-pressed", String(this.rate === 0.75));
		ctl.createEl("p", { cls: "mlmo-muted", text: this.which === "before" ? T.doClipBeforeSay : T.doClipSay });
		this.pane.draw(sent);
	}

	private async card(lesson: Lesson, s: Sentence): Promise<boolean> {
		const d = this.x.data();
		try {
			await addAskedCard(this.x.host.plugin, d.element, s.ko || T.doClipFront(lesson.title), s.text, [...cardNotes(s), T.doClipFrom(lesson.title, lesson.id)], d.today, HEARD_FROM);
		} catch (e) {
			console.error("[MyLogs] 아침 시작 듣기", e);
			new Notice(T.doEngSaveFailed);
			return false;
		}
		this.x.setEng((v) => ({ ...v, heardCards: (v.heardCards ?? 0) + 1 }));
		this.el?.querySelector(".mlmo-clip-made")?.setText(T.doClipCardsMade(this.x.eng()?.heardCards ?? 1));
		new Notice(T.doClipCardsMade(1));
		await this.x.refresh();
		this.refresh();
		return true;
	}

	// ───────── 링크 넣기 ─────────

	private drawAdd(el: HTMLElement): void {
		const box = el.createEl("details", { cls: "mlmo-clip-add" });
		const q = this.x.registry().queue.length;
		box.createEl("summary", { text: q ? T.doLinkHeadN(q) : T.doLinkHead });
		box.createEl("p", { cls: "mlmo-muted", text: T.doLinkSay });
		const row = box.createDiv({ cls: "mlmo-acts" });
		const inp = row.createEl("input", { cls: "mlmo-clip-link", attr: { type: "text", placeholder: T.doLinkPlace, "aria-label": T.doLinkHead, inputmode: "url" } });
		const say = box.createEl("p", { cls: "mlmo-muted mlmo-clip-link-say", attr: { "aria-live": "polite" } });
		const add = () => void this.addLink(inp, say);
		button(row, T.doLinkAdd, add, "mlmo-clip-link-add", "plus");
		inp.addEventListener("keydown", (e) => {
			if (e.key !== "Enter" || e.isComposing) return;
			e.preventDefault();
			e.stopPropagation();
			add();
		});
	}

	private async addLink(inp: HTMLInputElement, say: HTMLElement): Promise<void> {
		if (this.adding || !inp.value.trim()) return;
		this.adding = true;
		try {
			await this.x.reload();
			const st = linkState(inp.value, this.x.registry());
			if (st.kind === "bad") return void say.setText(T.doLinkBad);
			if (st.kind === "have") return void say.setText(T.doLinkHave(st.lesson.title, st.lesson.added));
			if (st.kind === "queued") return void say.setText(T.doLinkQueued);
			const app = this.x.host.plugin.app;
			const path = normalizePath(`${this.x.data().element.folder}/${REGISTRY_FILE}`);
			const f = app.vault.getAbstractFileByPath(path);
			if (f instanceof TFile) await app.vault.process(f, (text) => (linkState(st.id, parseRegistry(text)).kind === "new" ? withQueued(text, st.id) : text));
			else {
				const dir = path.slice(0, path.lastIndexOf("/"));
				if (!(app.vault.getAbstractFileByPath(dir) instanceof TFolder)) await app.vault.createFolder(dir);
				await app.vault.create(path, withQueued(registrySkeleton(this.x.data().today), st.id));
			}
			inp.value = "";
			await this.x.reload();
			say.setText(T.doLinkAdded);
		} catch (e) {
			console.error("[MyLogs] 아침 시작 듣기 링크", e);
			say.setText(T.doLinkFailed);
		} finally {
			this.adding = false;
		}
	}
}
