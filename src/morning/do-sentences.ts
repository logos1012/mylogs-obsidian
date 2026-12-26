/**
 * 「듣기」, sentence by sentence: the list of the lesson's sentences under the player. One sentence is
 * played and stopped at its end, repeated as often as asked. The words stay hidden until they are
 * asked for, so the ear goes first; the meaning and the notes (소리 · 패턴 · 뉘앙스) come at a second
 * tap. A cut that is off is moved by 0.2 s and a wrong word corrected, both kept in the lesson's note.
 */

import { Notice, setIcon, TFile } from "obsidian";
import type MyLogsPlugin from "../main.ts";
import { button } from "./do-ui.ts";
import { type LessonNote, nextRepeat, NUDGE, nudged, type Repeat, type Sentence, sentenceAt, spanOf, withSentence } from "./listen-model.ts";
import { T } from "./strings.ts";

export interface Player {
	seek(t: number): void;
	play(): void;
	pause(): void;
	now(): number;
	ready(): boolean;
	/** The clock of the step runs. */
	active(): void;
}

export interface PaneOn {
	/** A sentence is to become a card of 「내 말」. True when it was made. */
	card(s: Sentence): Promise<boolean>;
	/** The screen lists 핵심 표현 itself (with 「익혔어요」): the pane leaves its own list out. */
	ownKeys?: boolean;
}

/** Between two plays of the same sentence, so the repeat is heard as one. */
const GAP_MS = 450;

export class SentencePane {
	private el: HTMLElement | null = null;
	private cur = -1;
	private mode: "one" | "all" | null = null;
	private repeat: Repeat = 1;
	private left = 0;
	private span: { from: number; to: number } | null = null;
	private timer = 0;
	private all = false;
	private readonly shown = new Set<number>();
	private readonly opened = new Set<number>();
	private readonly carded = new Set<number>();
	private editing = -1;
	/** What was last measured: where the player stopped, less where it should have (seconds). */
	lastStop: number | null = null;
	/** Plays of the sentence now on, since it was asked for. */
	plays = 0;

	constructor(
		private readonly plugin: MyLogsPlugin,
		private readonly notePath: string,
		private lesson: LessonNote,
		private readonly player: Player,
		private readonly on: PaneOn,
	) {}

	get sentences(): Sentence[] {
		return this.lesson.sentences;
	}

	stop(): void {
		window.clearTimeout(this.timer);
		this.mode = null;
		this.span = null;
	}

	draw(el: HTMLElement): void {
		this.el = el;
		this.paint();
	}

	// ───────── playing ─────────

	play(i: number): void {
		const s = this.sentences[i];
		if (!s || !this.player.ready()) return;
		window.clearTimeout(this.timer);
		this.cur = i;
		this.mode = "one";
		this.left = this.repeat;
		this.plays = 0;
		this.start();
		this.paint();
		this.el?.querySelector<HTMLElement>(`.mlmo-sent-row[data-i="${i}"]`)?.scrollIntoView({ block: "nearest" });
	}

	private start(): void {
		const s = this.sentences[this.cur];
		if (!s) return;
		this.span = spanOf(s, this.lesson.seconds);
		this.plays++;
		this.player.seek(this.span.from);
		this.player.play();
		this.player.active();
	}

	/** The player's clock, many times a second while it plays. */
	tick(): void {
		const t = this.player.now();
		if (this.mode === "one" && this.span) {
			if (t < this.span.to) return;
			this.lastStop = Math.round((t - this.span.to) * 1000) / 1000;
			this.player.pause();
			if (this.repeat === 0 || --this.left > 0) {
				window.clearTimeout(this.timer);
				this.timer = window.setTimeout(() => this.mode === "one" && this.start(), GAP_MS);
				return;
			}
			this.mode = null;
			this.span = null;
			this.paintHead();
		} else if (this.mode === "all") {
			const i = sentenceAt(this.sentences, t);
			if (i !== this.cur) {
				this.cur = i;
				this.mark();
			}
		}
	}
	/** The sound came to its end by itself. */
	ended(): void {
		if (this.mode === "one") return this.tick();
		this.mode = null;
		this.paintHead();
	}

	private playAll(): void {
		if (!this.player.ready()) return;
		window.clearTimeout(this.timer);
		if (this.mode === "all") {
			this.player.pause();
			this.mode = null;
		} else {
			this.mode = "all";
			this.span = null;
			this.player.seek(this.cur >= 0 && this.sentences[this.cur] ? spanOf(this.sentences[this.cur]).from : 0);
			this.player.play();
			this.player.active();
		}
		this.paintHead();
	}

	private halt(): void {
		window.clearTimeout(this.timer);
		this.player.pause();
		this.mode = null;
		this.span = null;
		this.paintHead();
	}

	/** ← → : the sentence before and after; ↓ : this one again; ↑ : show or hide its words. */
	key(e: KeyboardEvent): boolean {
		if (!this.sentences.length || this.editing >= 0 || e.metaKey || e.ctrlKey || e.altKey) return false;
		const at = e.target as HTMLElement | null;
		if (at && /^(INPUT|TEXTAREA|SELECT)$/.test(at.tagName)) return false;
		if (e.key === "ArrowRight") this.play(Math.min(this.sentences.length - 1, this.cur + 1));
		else if (e.key === "ArrowLeft") this.play(Math.max(0, this.cur - 1));
		else if (e.key === "ArrowDown") this.play(Math.max(0, this.cur));
		else if (e.key === "ArrowUp" && this.cur >= 0) this.show(this.cur);
		else return false;
		return true;
	}

	// ───────── the note ─────────

	private async keep(i: number, next: Sentence): Promise<void> {
		this.lesson = { ...this.lesson, sentences: this.sentences.map((s, j) => (j === i ? next : s)) };
		const f = this.plugin.app.vault.getAbstractFileByPath(this.notePath);
		if (!(f instanceof TFile)) return;
		try {
			await this.plugin.app.vault.process(f, (text) => withSentence(text, i, next));
		} catch (e) {
			console.error("[MyLogs] 아침 시작 듣기 교재", e);
			new Notice(T.doSentKeepFailed);
		}
	}

	private nudge(side: "lead" | "tail", by: number): void {
		const s = this.sentences[this.cur];
		if (!s) return;
		void this.keep(this.cur, nudged(s, side, by));
		this.play(this.cur);
	}

	private async card(i: number): Promise<void> {
		const s = this.sentences[i];
		if (!s || this.carded.has(i)) return;
		this.carded.add(i);
		if (!(await this.on.card(s))) this.carded.delete(i);
		this.paint();
	}

	private show(i: number): void {
		if (this.shown.has(i)) this.shown.delete(i);
		else this.shown.add(i);
		this.paint();
	}

	// ───────── drawing ─────────

	private mark(): void {
		const el = this.el;
		if (!el) return;
		for (const r of Array.from(el.querySelectorAll<HTMLElement>(".mlmo-sent-row"))) r.toggleClass("is-now", Number(r.dataset.i) === this.cur);
		if (this.mode === "all") el.querySelector<HTMLElement>(".mlmo-sent-row.is-now")?.scrollIntoView({ block: "nearest" });
	}

	private paintHead(): void {
		const head = this.el?.querySelector<HTMLElement>(".mlmo-sent-head");
		if (!head) return;
		head.empty();
		const acts = head.createDiv({ cls: "mlmo-acts" });
		const n = this.sentences.length;
		const off = !this.player.ready();
		const b = (text: string, on: () => void, cls = "", icon = "", pressed: boolean | null = null) => {
			const x = button(acts, text, on, cls, icon);
			x.disabled = off;
			if (pressed !== null) {
				x.toggleClass("is-on", pressed);
				x.setAttr("aria-pressed", String(pressed));
			}
			return x;
		};
		b(T.doSentPrev, () => this.play(Math.max(0, this.cur - 1)), "mlmo-sent-prev", "skip-back");
		if (this.mode === "one") b(T.doSentStop, () => this.halt(), "is-on mlmo-sent-stop", "square");
		else b(this.cur < 0 ? T.doSentFirst : T.doSentAgain, () => this.play(Math.max(0, this.cur)), "is-main mlmo-sent-again", "play");
		b(T.doSentNext, () => this.play(Math.min(n - 1, this.cur + 1)), "mlmo-sent-next", "skip-forward");
		b(T.doSentRepeat(this.repeat), () => {
			this.repeat = nextRepeat(this.repeat);
			if (this.mode === "one") this.left = this.repeat;
			this.paintHead();
		}, "mlmo-sent-rep", "repeat", this.repeat !== 1);
		b(T.doSentAll, () => this.playAll(), "mlmo-sent-all", this.mode === "all" ? "pause" : "list-video", this.mode === "all");
		const eye = button(acts, this.all ? T.doSentHideAll : T.doSentShowAll, () => {
			this.all = !this.all;
			this.shown.clear();
			this.paint();
		}, "mlmo-sent-eye", this.all ? "eye-off" : "eye");
		eye.setAttr("aria-pressed", String(this.all));
		head.createEl("p", { cls: "mlmo-muted", text: T.doSentSay(n) });
	}

	private paint(): void {
		const el = this.el;
		if (!el || !el.isConnected) return;
		const top = el.querySelector<HTMLElement>(".mlmo-sent-list")?.scrollTop ?? 0;
		el.empty();
		el.createDiv({ cls: "mlmo-sent-head" });
		this.paintHead();
		const list = el.createDiv({ cls: "mlmo-sent-list", attr: { role: "list", "aria-label": T.doSentList } });
		this.sentences.forEach((s, i) => this.row(list, s, i));
		list.scrollTop = top;
		this.keys(el);
	}

	private row(list: HTMLElement, s: Sentence, i: number): void {
		const now = i === this.cur;
		const row = list.createDiv({ cls: `mlmo-sent-row${now ? " is-now" : ""}`, attr: { role: "listitem", "data-i": String(i) } });
		const main = row.createDiv({ cls: "mlmo-sent-main" });
		const play = main.createEl("button", { cls: "mlmo-sent-play", attr: { type: "button", "aria-label": T.doSentPlayN(i + 1) } });
		setIcon(play.createSpan({ attr: { "aria-hidden": "true" } }), "play");
		play.createSpan({ cls: "mlmo-sent-n", text: String(i + 1) });
		play.addEventListener("click", () => this.play(i));
		const seen = this.all || this.shown.has(i);
		if (this.editing === i) {
			const inp = main.createEl("input", { cls: "mlmo-sent-edit", attr: { type: "text", "aria-label": T.doSentFix, spellcheck: "false" } });
			inp.value = s.text;
			let over = false;
			const save = (keepIt: boolean) => {
				if (over) return;
				over = true;
				const v = inp.value.replace(/\s+/g, " ").trim();
				this.editing = -1;
				if (keepIt && v && v !== s.text) void this.keep(i, { ...s, text: v, fixed: true });
				this.paint();
			};
			inp.addEventListener("keydown", (e) => {
				if (e.isComposing) return;
				if (e.key === "Enter" || e.key === "Escape") {
					e.preventDefault();
					e.stopPropagation();
					save(e.key === "Enter");
				}
			});
			inp.addEventListener("blur", () => save(true));
			window.setTimeout(() => inp.focus(), 0);
		} else {
			const text = main.createEl("button", { cls: `mlmo-sent-text${seen ? "" : " is-hidden"}`, attr: { type: "button", "aria-label": seen ? s.text : T.doSentShowN(i + 1) } });
			text.setText(seen ? s.text : T.doSentHidden);
			text.addEventListener("click", () => (this.all ? this.play(i) : this.show(i)));
		}
		const tools = main.createDiv({ cls: "mlmo-sent-tools" });
		const tool = (icon: string, word: string, on: () => void, pressed = false) => {
			const x = tools.createEl("button", { cls: `mlmo-sent-tool${pressed ? " is-on" : ""}`, attr: { type: "button", "aria-label": word, title: word, "aria-pressed": String(pressed) } });
			setIcon(x, icon);
			x.addEventListener("click", on);
			return x;
		};
		const open = this.opened.has(i);
		const has = !!(s.ko || s.sound || s.pattern || s.nuance || s.check);
		if (has)
			tool("message-circle-question", T.doSentExplain, () => {
				if (open) this.opened.delete(i);
				else {
					this.opened.add(i);
					this.shown.add(i);
				}
				this.paint();
			}, open);
		if (seen) tool("pencil", T.doSentFix, () => {
			this.editing = i;
			this.paint();
		});
		tool(this.carded.has(i) ? "check" : "plus", this.carded.has(i) ? T.doSentCarded : T.doSentCard, () => void this.card(i), this.carded.has(i));

		if (now) {
			const fit = row.createDiv({ cls: "mlmo-sent-fit" });
			fit.createSpan({ cls: "mlmo-muted", text: T.doSentCut });
			const nb = (text: string, side: "lead" | "tail", by: number) => {
				const x = fit.createEl("button", { cls: "mlmo-sent-nudge", text, attr: { type: "button" } });
				x.addEventListener("click", () => this.nudge(side, by));
			};
			nb(T.doSentLeadMore, "lead", -NUDGE);
			nb(T.doSentLeadLess, "lead", NUDGE);
			nb(T.doSentTailLess, "tail", -NUDGE);
			nb(T.doSentTailMore, "tail", NUDGE);
			if (s.lead || s.tail) fit.createSpan({ cls: "mlmo-muted", text: T.doSentMoved(s.lead ?? 0, s.tail ?? 0) });
		}
		if (!open || !has) return;
		const box = row.createDiv({ cls: "mlmo-sent-ex" });
		const line = (word: string, v: string | undefined) => {
			if (!v) return;
			const p = box.createEl("p");
			p.createEl("b", { text: word });
			p.appendText(v);
		};
		line(T.doSentKo, s.ko);
		line(T.doSentSound, s.sound);
		line(T.doSentPattern, s.pattern);
		line(T.doSentNuance, s.nuance);
		line(T.doSentCheck, s.check);
	}

	/** 핵심 표현, at the end. */
	private keys(el: HTMLElement): void {
		const keys = this.lesson.keys;
		if (!keys.length || this.on.ownKeys) return;
		const box = el.createEl("details", { cls: "mlmo-sent-keys" });
		box.createEl("summary", { text: T.doSentKeys(keys.length) });
		const ul = box.createEl("ul");
		for (const k of keys) {
			const li = ul.createEl("li");
			li.createEl("b", { text: k.en });
			li.appendText(` — ${k.ko}`);
			li.createSpan({ cls: "mlmo-sent-kind", text: k.kind });
			if (k.ex > 0 && this.sentences[k.ex - 1]) {
				const go = li.createEl("button", { cls: "mlmo-sent-nudge", text: T.doSentKeyAt(k.ex), attr: { type: "button" } });
				go.addEventListener("click", () => this.play(k.ex - 1));
			}
		}
	}
}
