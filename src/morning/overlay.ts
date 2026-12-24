/**
 * 「아침 시작」의 화면. One thing at a time over the whole window; 2부 opens the screens that are
 * already there and this one shrinks to a small bar with the timer.
 *
 * What was done is written into the day (`MorningDay`) at every step, so closing at any time is fine:
 * opening again goes on from there. The day is the one it was started on, also past midnight.
 */

import { type App, Notice, Platform, Scope, setIcon } from "obsidian";
import type MyLogsPlugin from "../main.ts";
import { findKoPub, koPubLoads } from "../book/fonts.ts";
import { fontFaces, type FoundFonts } from "../book/style.ts";
import { MorningMusic } from "./audio.ts";
import { dateWord, type Morning, mustPicks, mustWorkPicks, type NewsRead, todaySentences } from "./brief.ts";
import { byTime, type Due, type GoalLine, type Line, scheduleOf, workCount, type WorkPart, workRows } from "./collect.ts";
import { type Ask, type AskDay, asksOf } from "./ask.ts";
import type { Hit } from "./ask-run.ts";
import { signed } from "./do-model.ts";
import { DoDesk, IN_SCREEN } from "./do-view.ts";
import { MorningMedia, veilFor } from "./media.ts";
import { elapsed, END_ROOM, type Mode, type MorningDay, nextStep, PART_OF, planOf, resumeAt, type Room, ROOM_OF, secondsLeft, seenSteps, type SkipWhy, START_ROOM, type StepId, stepProgress, type StepSetting, totalMinutes } from "./model.ts";
import { NewsDesk } from "./news-view.ts";
import { recordLines, reportOf, spentWord, whyWord } from "./record.ts";
import { canRecord, isEmpty, mergeResult, parseResult, type SpokenResult } from "./result.ts";
import { T } from "./strings.ts";
import { MORNING_CSS } from "./style.ts";

/** What the screen needs from the plugin (`./register.ts`). */
export interface MorningHost {
	plugin: MyLogsPlugin;
	load(date: string): Promise<Morning>;
	day(date: string): MorningDay;
	/** Change a day and save it. */
	change(date: string, fn: (d: MorningDay) => MorningDay): MorningDay;
	/** Open the screen of a 2부 step. */
	openStep(id: StepId): Promise<void>;
	/** The short record in the Daily Pad: what to say about it. */
	record(date: string): Promise<string>;
	/** 「물어보기」: this device can run 루미's engine. */
	canAsk(): boolean;
	ask(system: string, prompt: string, on: (text: string) => void, signal: AbortSignal): Promise<void>;
	/** The questions of a day, kept with their answers. */
	asks(): AskDay;
	keepAsk(date: string, x: Ask): void;
	/** 「물어보기」 may look things up on the web, and how. */
	webOn(): boolean;
	search(query: string): Promise<Hit[]>;
	readPage(url: string): Promise<string>;
	/** Open the note of a day's questions (`key` says which paper). */
	openAskNote(date: string, key: string): Promise<void>;
	wikis(): string[];
	lastWiki(): string;
	toWiki(date: string, x: Ask, wiki: string): Promise<string>;
	/** The screen is gone. */
	closed(): void;
}

const CSS_ID = "mylogs-morning-css";
const PREFS = "mylogs-morning";
/** Fewer seconds than this in a 2부 step is not doing it. */
const SHORT = 60;
const SAVE_EVERY = 60;
/** Room left under 「물어보기」, above the foot of the stage. */
const ASK_GAP = 14;

type Page = "start" | "step" | "report" | "paste";
type Slide = (el: HTMLElement) => void;

export class MorningOverlay {
	private readonly app: App;
	private readonly doc = document;
	private readonly root: HTMLElement;
	private readonly top: HTMLElement;
	private readonly stage: HTMLElement;
	private readonly foot: HTMLElement;
	private readonly live: HTMLElement;
	private bar: HTMLElement | null = null;
	private bgs: HTMLElement[] = [];
	private bgOn = 0;
	private room: Room | 0 = 0;
	/** Today's own picture: "" when there is none, and then the rooms take turns. */
	private readonly dayPicture: Promise<string>;
	private dayOn = false;
	private readonly news: NewsDesk;
	private readAloud = false;
	/** What is drawn: the same place drawn again keeps its scroll. */
	private drawn = "";
	private readonly media: MorningMedia;
	private readonly music: MorningMusic;
	private readonly scope = new Scope();
	private scoped = false;
	private readonly before: Element | null;
	private readonly timer: number;
	private closed = false;
	private ownFull = false;

	private data: Morning | null = null;
	private page: Page = "start";
	/** 「회사 업무」 unfolded (for as long as the screen is up). */
	private workOpen = false;
	private from: Page = "start";
	private step: StepId | null = null;
	private slide = 0;
	private asking = false;
	/** 2부: the clock of the step runs. */
	private running = false;
	private rang = false;
	private sized: ResizeObserver | null = null;
	/** 「처음부터 다시 보기」: the steps of today shown once more; the record and the clock stay as they are. */
	private again = false;
	private last = Date.now();
	private unsaved = 0;
	private padWord = "";
	private segTimer = 0;

	constructor(
		private readonly host: MorningHost,
		readonly date: string,
	) {
		this.app = host.plugin.app;
		this.before = this.doc.activeElement;
		this.paintCss();
		this.media = new MorningMedia(host.plugin.privateImages, host.plugin.settings.studio.s3Bucket.trim());
		this.music = new MorningMusic((t) => this.media.track(t));
		const prefs = this.app.loadLocalStorage(PREFS) as { on?: unknown; volume?: unknown; speak?: unknown } | null;
		this.readAloud = prefs?.speak === true;
		if (typeof prefs?.on === "boolean") this.music.on = prefs.on;
		if (typeof prefs?.volume === "number" && prefs.volume >= 0 && prefs.volume <= 1) this.music.volume = prefs.volume;

		this.dayPicture = this.media.day(date).then(async (url) => (url && (await this.drawable(url)) ? url : ""));
		this.news = new NewsDesk({
			goSlide: (n) => {
				this.slide = n;
				this.asking = false;
				this.render();
			},
			picture: (link) => this.media.news(link),
			late: (el, n) => this.lateNews(el, n),
			canAsk: () => host.canAsk(),
			asks: (key) => asksOf(host.asks(), date, key),
			keepAsk: (x) => host.keepAsk(date, x),
			ask: (system, prompt, on, signal) => host.ask(system, prompt, on, signal),
			webOn: () => host.webOn(),
			search: (q) => host.search(q),
			readPage: (url) => host.readPage(url),
			openNote: (key) => {
				// the note opens behind this screen: the screen steps aside, and comes back where it was
				this.close();
				void host.openAskNote(date, key);
			},
			wikis: () => host.wikis(),
			lastWiki: () => host.lastWiki(),
			toWiki: (x, wiki) => host.toWiki(date, x, wiki),
			say: (text) => this.say(text),
			speakOn: () => this.readAloud,
			setSpeak: (on) => {
				this.readAloud = on;
				this.savePrefs();
			},
		});

		this.root = this.doc.body.createDiv({ cls: "mlmo", attr: { role: "dialog", "aria-modal": "true", "aria-label": T.title } });
		for (let i = 0; i < 2; i++) this.bgs.push(this.root.createDiv({ cls: "mlmo-bg", attr: { "aria-hidden": "true" } }));
		this.root.createDiv({ cls: "mlmo-shade" });
		this.top = this.root.createDiv({ cls: "mlmo-top" });
		this.stage = this.root.createDiv({ cls: "mlmo-stage" });
		this.stage.addEventListener("scroll", () => this.fitAsk(), { passive: true });
		this.sized = new ResizeObserver(() => this.fitAsk());
		this.sized.observe(this.stage);
		this.foot = this.root.createDiv({ cls: "mlmo-foot" });
		this.live = this.root.createDiv({ cls: "mlmo-live", attr: { "aria-live": "polite" } });
		this.root.addEventListener("keydown", (e) => this.onKey(e));
		this.takeKeys(true);
		this.timer = window.setInterval(() => this.tick(), 1000);
		this.render();
		// the music is there from the first moment (2026-12-25); where no sound may start without a
		// click, the first click or key anywhere on the screen starts it
		this.music.play("morning");
		const wake = () => this.music.wake();
		this.root.addEventListener("pointerdown", wake, { capture: true });
		this.root.addEventListener("keydown", wake, { capture: true });
		void this.findFont();
		void this.media.keep(date);
		void this.refresh();
	}

	// ───────── the day ─────────

	private get day(): MorningDay {
		return this.host.day(this.date);
	}
	private change(fn: (d: MorningDay) => MorningDay): void {
		this.host.change(this.date, fn);
		this.unsaved = 0;
	}
	/** 글쓰기 · 책 읽기 · 영어, done in this screen (`./do-view.ts`). */
	private deskOf: DoDesk | null = null;
	private get desk(): DoDesk {
		return (this.deskOf ??= new DoDesk({
			plugin: this.host.plugin,
			date: this.date,
			day: () => this.day,
			// the seconds not kept yet stay counted
			change: (fn) => void this.host.change(this.date, fn),
			active: () => {
				if (this.running || !this.step) return;
				this.run(true);
				this.renderFoot();
				this.paintRun();
			},
			repaint: () => {
				if (this.closed) return;
				this.renderFoot();
			},
			// 2부 is worked on whenever it is open, also on a second look and after it was finished
			again: () => false,
			say: (text) => this.say(text),
			left: (id) => this.minutes(id) * 60 - this.spent(id),
		}));
	}
	private inside(id: StepId | null): id is StepId {
		return !!id && IN_SCREEN.includes(id);
	}
	private plan(mode: Mode = this.day.mode ?? "all"): StepSetting[] {
		return planOf(this.host.plugin.settings.morning, this.date, mode, this.day.later);
	}
	private minutes(id: StepId): number {
		return this.host.plugin.settings.morning.steps.find((s) => s.id === id)?.minutes ?? 0;
	}
	/** Seconds on a step so far, with those not saved yet. */
	private spent(id: StepId): number {
		const d = this.day;
		return (d.log[id]?.sec ?? d.spent?.[id] ?? 0) + (id === this.step ? this.unsaved : 0);
	}
	private keepTime(): void {
		const id = this.step;
		const more = this.unsaved;
		if (!id || !more) return;
		this.change((d) => (d.log[id] ? { ...d, log: { ...d.log, [id]: { ...d.log[id]!, sec: d.log[id]!.sec + more } } } : { ...d, spent: { ...d.spent, [id]: (d.spent?.[id] ?? 0) + more } }));
	}

	/** Read the notes (again). The slide on show changes only when what it says did. */
	async refresh(): Promise<void> {
		const was = this.data;
		const now = await this.host.load(this.date);
		if (this.closed) return;
		this.data = now;
		if (was && JSON.stringify(was) === JSON.stringify(now)) return;
		if (this.page !== "step" || !this.step || PART_OF[this.step] !== 1) return;
		// a change elsewhere in the vault leaves an article, and a question being typed, alone
		if (was && (this.step === "maeil" || this.step === "ainews") && (this.news.ask.typing() || (!was.failed?.length && JSON.stringify(was[this.step]) === JSON.stringify(now[this.step])))) return;
		if (was && this.step === "must" && this.stage.contains(this.doc.activeElement)) return;
		const focused = this.root.contains(this.doc.activeElement);
		this.render(focused);
		if (was) this.say(T.refreshed);
	}

	// ───────── moving ─────────

	private start(mode: Mode): void {
		if (!this.plan(mode).length) return;
		this.again = false;
		this.change((d) => ({ ...d, mode, finished: undefined }));
		void this.goFull();
		const at = resumeAt(this.plan(), this.day);
		if (at) this.go(at);
		else void this.finish();
	}

	/** The steps to walk: the plan, or when looking again the ones done today. */
	private path(): StepSetting[] {
		return this.again ? seenSteps(this.plan("all"), this.day) : this.plan();
	}

	private lookAgain(): void {
		this.again = true;
		if (!this.recorded) this.recorded = this.dayKey();
		const first = this.path()[0];
		if (!first) return void (this.again = false);
		void this.goFull();
		this.go(first.id);
	}

	private go(id: StepId, slide = 0): void {
		this.keepTime();
		void this.deskOf?.leave();
		// 1부 counts while it is looked at; a 2부 step already in the day's record starts its clock with the first thing done
		this.running = PART_OF[id] === 1 ? !this.again : this.inside(id) && !this.day.log[id];
		this.rang = false;
		this.step = id;
		this.slide = slide;
		this.asking = false;
		this.page = "step";
		if (!this.again) this.change((d) => ({ ...d, at: id }));
		this.music.play(PART_OF[id] === 1 ? "morning" : "focus");
		this.expand();
		this.render();
	}

	private onward(): void {
		const id = this.step;
		if (!id) return;
		void this.deskOf?.leave();
		if (this.again) {
			const path = this.path();
			const after = path[path.findIndex((s) => s.id === id) + 1];
			if (after) return this.go(after.id);
			// the end of a second look: the record of the day, not written again
			this.again = false;
			this.step = null;
			this.music.play("morning");
			this.page = "report";
			this.render();
			return void this.recordAgain();
		}
		const next = nextStep(this.plan(), this.day, id);
		if (next) this.go(next);
		else void this.finish();
	}

	private done(): void {
		const id = this.step;
		if (!id) return;
		this.keepTime();
		this.change((d) => (d.log[id]?.state === "done" ? d : { ...d, log: { ...d.log, [id]: { state: "done", sec: d.log[id]?.sec ?? Math.round(d.spent?.[id] ?? 0) } } }));
		if (this.inside(id)) void this.deskOf?.done(id);
		this.onward();
	}

	private skip(why: SkipWhy, note?: string): void {
		const id = this.step;
		if (!id) return;
		this.keepTime();
		this.change((d) => ({ ...d, log: { ...d.log, [id]: { state: "skipped", sec: d.log[id]?.sec ?? Math.round(d.spent?.[id] ?? 0), why, ...(note ? { note } : {}) } } }));
		this.onward();
	}

	/** → · Enter · 「다음」 */
	private next(): void {
		const id = this.step;
		if (this.page !== "step" || !id) return;
		if (PART_OF[id] === 2 && this.inside(id) && this.day.log[id]) return this.day.log[id]!.state === "done" || this.desk.fulfilled(id) ? this.done() : this.onward();
		if (this.again && PART_OF[id] === 2) return this.onward();
		if (PART_OF[id] === 2) return this.day.log[id] ? this.onward() : this.spent(id) >= SHORT || (this.inside(id) && this.desk.fulfilled(id)) ? this.done() : this.ask(true);
		if (this.slide < this.slides(id).length - 1) {
			this.slide++;
			this.asking = false;
			return this.render();
		}
		if (this.day.log[id]) return this.onward();
		if (id === "must" && !this.day.must?.trim()) return this.ask(true);
		const news = id === "maeil" || id === "ainews" ? this.data?.[id] : null;
		// an old paper is not today's briefing
		if (news && news.state !== "today") return this.skip("other", news.state === "none" ? T.noPaper : T.notYet);
		this.done();
	}

	private prev(): void {
		const id = this.step;
		if (this.page !== "step" || !id) return;
		if (this.slide > 0) {
			this.slide--;
			this.asking = false;
			return this.render();
		}
		const plan = this.path();
		const back = plan[plan.findIndex((s) => s.id === id) - 1];
		if (back) this.go(back.id, PART_OF[back.id] === 1 ? this.slides(back.id).length - 1 : 0);
	}

	private putOff(): void {
		const id = this.step;
		if (!id) return;
		this.keepTime();
		const next = this.plan().find((s) => s.id !== id && !this.day.log[s.id]);
		this.change((d) => ({ ...d, later: [...(d.later ?? []).filter((x) => x !== id), id] }));
		new Notice(T.laterDone);
		if (next) this.go(next.id);
	}

	private async finish(): Promise<void> {
		this.keepTime();
		this.running = false;
		this.step = null;
		this.change((d) => ({ ...d, finished: true, at: undefined, spent: undefined }));
		this.music.play("morning");
		this.page = "report";
		this.expand();
		this.render();
		this.padWord = await this.host.record(this.date);
		this.recorded = this.dayKey();
		if (this.closed) return;
		const el = this.stage.querySelector(".mlmo-pad");
		if (el) el.textContent = this.padWord;
	}

	/** What the day's record is written from. */
	private recorded = "";
	private dayKey(): string {
		const d = this.day;
		return JSON.stringify([d.log, d.wrote, d.piece, d.read, d.must]);
	}
	/** More was done after the day was finished: its record is written again (the same lines, changed). */
	private async recordAgain(): Promise<void> {
		if (!this.day.finished || this.recorded === this.dayKey()) return;
		this.recorded = this.dayKey();
		const word = await this.host.record(this.date);
		if (this.closed) return;
		this.padWord = word;
		const el = this.stage.querySelector(".mlmo-pad");
		if (el) el.textContent = word;
	}

	private ask(on: boolean): void {
		this.asking = on;
		this.renderFoot();
		(on ? this.foot.querySelector<HTMLElement>("button") : this.stage.querySelector<HTMLElement>("h1"))?.focus();
	}

	// ───────── 2부 ─────────

	private async openScreen(): Promise<void> {
		const id = this.step;
		if (!id) return;
		// what was typed here is in the file before the other screen reads it
		await this.deskOf?.leave();
		this.run(true);
		this.shrink();
		try {
			await this.host.openStep(id);
		} catch (e) {
			console.error("[MyLogs] 아침 시작", e);
			new Notice(T.openFailed);
			this.back();
		}
	}

	private run(on: boolean): void {
		this.last = Date.now();
		this.running = on;
	}

	private shrink(): void {
		this.root.hidden = true;
		this.takeKeys(false);
		this.bar?.remove();
		const id = this.step!;
		const bar = this.doc.body.createDiv({ cls: "mlmo-bar", attr: { role: "region", "aria-label": T.title } });
		bar.toggleClass("is-phone", Platform.isPhone);
		bar.createSpan({ cls: "mlmo-bar-t", text: T.steps[id] });
		bar.createSpan({ cls: "mlmo-bar-c", attr: { role: "timer", "aria-label": T.timer } });
		this.soundButton(bar, "is-ic");
		const back = bar.createEl("button", { text: T.back, attr: { type: "button" } });
		back.addEventListener("click", () => this.back());
		const fin = bar.createEl("button", { cls: "is-main", text: T.finish, attr: { type: "button" } });
		fin.addEventListener("click", () => this.done());
		this.bar = bar;
		this.paintClock();
	}

	private expand(): void {
		this.bar?.remove();
		this.bar = null;
		this.root.hidden = false;
		this.takeKeys(true);
	}

	private back(): void {
		this.expand();
		this.render();
	}

	/** Called for 「아침 시작」 while it is open already. */
	show(): void {
		if (this.bar) this.back();
		else this.stage.querySelector<HTMLElement>("h1")?.focus();
	}

	private tick(): void {
		const now = Date.now();
		const sec = elapsed(this.last, now);
		this.last = now;
		// the music steps back for a voice: the focus timer's, the news being read, a listening lesson
		this.music.hush(!!this.doc.querySelector(".mlwf") || this.news.ask.speaking || !!this.deskOf?.sounding());
		if (this.page !== "step" || !this.step || !this.running) return;
		// 1부 counts only while it is looked at
		if (PART_OF[this.step] === 1 && this.doc.hidden) return;
		this.unsaved += sec;
		if (this.unsaved >= SAVE_EVERY) this.keepTime();
		this.paintClock();
		this.paintLeft();
		this.paintProg();
		if (PART_OF[this.step] === 2 && !this.rang && !this.day.log[this.step] && this.spent(this.step) >= this.minutes(this.step) * 60) {
			this.rang = true;
			new Notice(T.timeUp(T.steps[this.step]), 8000);
		}
	}

	private paintClock(): void {
		const id = this.step;
		if (!id || PART_OF[id] !== 2) return;
		const left = Math.round(this.minutes(id) * 60 - this.spent(id));
		const abs = Math.abs(left);
		const text = `${left < 0 ? "+" : ""}${Math.floor(abs / 60)}:${String(abs % 60).padStart(2, "0")}`;
		for (const el of [this.stage.querySelector(".mlmo-clock"), this.bar?.querySelector(".mlmo-bar-c")])
			if (el) {
				el.textContent = text;
				el.classList.toggle("is-over", left < 0);
			}
		const over = this.stage.querySelector<HTMLElement>(".mlmo-over");
		if (over) over.hidden = left >= 0;
	}

	private secondsLeft(): number {
		const id = this.step;
		return Math.max(0, secondsLeft(this.plan(), this.day) - (id && !this.day.log[id] && this.spent(id) < this.minutes(id) * 60 ? this.unsaved : 0));
	}
	/** The segment of the step on show: as full as the step is. */
	private paintProg(): void {
		const seg = this.top.querySelector<HTMLElement>(".mlmo-prog-line i.is-now");
		const id = this.step;
		if (!seg || !id) return;
		const part = PART_OF[id];
		const n = part === 1 ? this.slides(id).length : 0;
		const own = part === 1 ? (n > 1 ? (this.slide + 1) / n : null) : this.inside(id) ? this.desk.progress(id) : null;
		const p = this.again || this.day.log[id] ? null : stepProgress({ own, spent: this.spent(id), minutes: this.minutes(id), part });
		seg.style.setProperty("--p", `${Math.round((p ?? 1) * 100)}%`);
	}
	/** A segment was tapped: its name shows where the step's name is, for a moment. */
	private nameSeg(word: string): void {
		const el = this.top.querySelector<HTMLElement>(".mlmo-prog-text > span");
		if (!el) return;
		const was = el.dataset.was ?? el.textContent ?? "";
		el.dataset.was = was;
		el.textContent = word;
		window.clearTimeout(this.segTimer);
		this.segTimer = window.setTimeout(() => {
			if (el.isConnected) el.textContent = was;
			delete el.dataset.was;
		}, 2500);
		this.say(word);
	}

	private paintLeft(): void {
		const el = this.top.querySelector(".mlmo-left");
		const text = T.left(Math.round(this.secondsLeft() / 60));
		if (el && el.textContent !== text) el.textContent = text;
	}

	// ───────── drawing ─────────

	private render(focus = true): void {
		const news = this.page === "step" && (this.step === "maeil" || this.step === "ainews");
		this.root.toggleClass("is-wide", news);
		this.root.toggleClass("is-do", this.page === "step" && this.inside(this.step));
		const place = `${this.page}|${this.step}|${this.slide}`;
		const top = place === this.drawn ? this.stage.scrollTop : 0;
		if (place !== this.drawn) this.news.ask.hush();
		this.drawn = place;
		this.paintBack(this.page === "start" ? START_ROOM : this.page === "report" ? END_ROOM : this.page === "paste" ? this.room || START_ROOM : ROOM_OF[this.step!]);
		this.renderTop();
		this.stage.empty();
		const el = this.stage.createDiv({ cls: "mlmo-slide" });
		if (this.page === "start") this.drawStart(el);
		else if (this.page === "report") this.drawReport(el);
		else if (this.page === "paste") this.drawPaste(el);
		else {
			const id = this.step!;
			const slides = this.slides(id);
			this.slide = Math.min(this.slide, slides.length - 1);
			slides[this.slide](el);
		}
		this.stage.scrollTop = top;
		this.fitAsk();
		// the heading settles a moment later, when its font is in
		window.setTimeout(() => !this.closed && this.fitAsk(), 350);
		this.renderFoot();
		this.paintClock();
		const h = el.querySelector<HTMLElement>("h1");
		h?.setAttr("tabindex", "-1");
		if (focus && this.page !== "paste" && !this.root.contains(this.doc.activeElement?.closest(".mlmo-write") ?? null)) h?.focus({ preventScroll: true });
		if (this.page === "step" && this.slide === 0) {
			const plan = this.plan();
			this.say(`${T.stepCount(plan.findIndex((s) => s.id === this.step) + 1, plan.length)}, ${T.steps[this.step!]}`);
		}
	}

	/**
	 * 「물어보기」 beside an article reaches down to the foot of the stage: as the article scrolls and
	 * the panel sticks to the top, the room the heading left is given to it.
	 */
	private fitAsk(): void {
		const el = this.stage.querySelector<HTMLElement>(".mlmo-ask");
		const cols = el?.parentElement;
		if (!el || !cols) return;
		if (this.doc.defaultView?.getComputedStyle(el).position !== "sticky") {
			// one column: the panel is as long as its talk
			el.style.height = el.style.maxHeight = "";
			return;
		}
		const stage = this.stage.getBoundingClientRect();
		// stuck, the panel sits under the padding of the stage
		const stuck = stage.top + (parseFloat(this.doc.defaultView?.getComputedStyle(this.stage).paddingTop ?? "") || 0);
		const h = `${Math.max(260, Math.round(stage.bottom - Math.max(cols.getBoundingClientRect().top, stuck) - ASK_GAP))}px`;
		if (el.style.height !== h) el.style.height = el.style.maxHeight = h;
	}

	private say(text: string): void {
		this.live.setText(text);
	}

	private title(el: HTMLElement, kicker: string, text: string, mid = false): HTMLElement {
		if (kicker) el.createDiv({ cls: "mlmo-kicker", text: kicker });
		return el.createEl("h1", { cls: mid ? "is-mid" : "", text });
	}

	private button(el: HTMLElement, text: string, on: () => void, cls = "", icon = ""): HTMLButtonElement {
		const b = el.createEl("button", { cls: `mlmo-btn ${cls}`.trim(), attr: { type: "button" } });
		if (icon) setIcon(b.createSpan({ attr: { "aria-hidden": "true" } }), icon);
		b.createSpan({ text });
		b.addEventListener("click", on);
		return b;
	}
	private iconButton(el: HTMLElement, icon: string, word: string, on: () => void, cls = "mlmo-ic"): HTMLButtonElement {
		const b = el.createEl("button", { cls, attr: { type: "button", "aria-label": word, title: word } });
		setIcon(b, icon);
		b.addEventListener("click", on);
		return b;
	}

	private soundButton(el: HTMLElement, cls = "mlmo-ic"): void {
		const b = this.iconButton(el, "music", "", () => this.toggleMusic(), `${cls} mlmo-sound`);
		this.paintSound(b);
	}
	private paintSound(b: HTMLElement): void {
		const on = this.music.on;
		setIcon(b, on ? "volume-2" : "volume-x");
		b.setAttr("aria-label", on ? T.musicOff : T.musicOn);
		b.setAttr("title", on ? T.musicOff : T.musicOn);
	}
	private toggleMusic(): void {
		this.music.setOn(!this.music.on);
		this.savePrefs();
		for (const b of this.doc.querySelectorAll<HTMLElement>(".mlmo-sound")) this.paintSound(b);
	}
	private savePrefs(): void {
		this.app.saveLocalStorage(PREFS, { on: this.music.on, volume: this.music.volume, speak: this.readAloud });
	}

	private renderTop(): void {
		const el = this.top;
		el.empty();
		if (this.page === "step" && this.step) {
			const plan = this.plan();
			const d = this.day;
			const box = el.createDiv({ cls: "mlmo-prog" });
			const line = box.createDiv({ cls: "mlmo-prog-line", attr: { "aria-hidden": "true" } });
			plan.forEach((s, i) => {
				const seg = line.createEl("i");
				if (i && PART_OF[s.id] !== PART_OF[plan[i - 1].id]) seg.addClass("is-part");
				const now = s.id === this.step;
				if (now) seg.addClass("is-now");
				// a step looked at once more keeps what the day says of it
				if (d.log[s.id] && (!now || this.again)) seg.addClass(`is-${d.log[s.id]!.state}`);
				const word = `${T.steps[s.id]}${now ? ` · ${T.progNow}` : d.log[s.id] ? ` · ${d.log[s.id]!.state === "done" ? T.done : T.skipped}` : ""}`;
				seg.setAttr("title", word);
				seg.addEventListener("click", () => this.nameSeg(word));
			});
			this.paintProg();
			const text = box.createDiv({ cls: "mlmo-prog-text" });
			text.createSpan({ text: `${this.again ? T.againOn : T.parts[PART_OF[this.step]]} · ${T.steps[this.step]}` });
			if (!this.again) {
				text.createSpan({ cls: "mlmo-left" });
				this.paintLeft();
			}
		}
		const tools = el.createDiv({ cls: "mlmo-tools" });
		if (this.page !== "report") {
			this.soundButton(tools);
			const vol = tools.createEl("input", { cls: "mlmo-vol", attr: { type: "range", min: "0", max: "1", step: "0.05", "aria-label": T.volume } });
			vol.value = String(this.music.volume);
			vol.addEventListener("input", () => this.music.setVolume(Number(vol.value)));
			vol.addEventListener("change", () => this.savePrefs());
		}
		const x = this.iconButton(tools, "x", T.close, () => this.close(), "mlmo-ic mlmo-close");
		x.setAttr("title", T.closeTip);
	}

	private renderFoot(): void {
		const el = this.foot;
		el.empty();
		el.toggleClass("is-empty", this.page !== "step");
		if (this.page !== "step" || !this.step) {
			if (this.page === "report") this.reportFoot(el);
			if (this.page === "start" && !Platform.isMobile) el.createSpan({ cls: "mlmo-muted", text: T.keys });
			return;
		}
		if (this.asking) {
			const box = el.createDiv({ cls: "mlmo-why", attr: { role: "group", "aria-label": T.skipAsk } });
			box.createSpan({ text: T.skipAsk });
			for (const why of ["time", "need", "already"] as const) this.button(box, T.whys[why], () => this.skip(why));
			this.button(box, T.cancel, () => this.ask(false), "is-plain");
			return;
		}
		const first = this.slide === 0 && this.path()[0]?.id === this.step;
		this.button(el, T.prev, () => this.prev(), "mlmo-prev", "arrow-left").disabled = first;
		el.createSpan({ cls: "is-gap" });
		if (!this.day.log[this.step]) this.button(el, T.skip, () => this.ask(true), "is-plain mlmo-skip");
		if (PART_OF[this.step] === 1 || this.day.log[this.step]) this.button(el, T.next, () => this.next(), "is-main mlmo-next");
		else if (this.spent(this.step) > 0 || this.running || this.inside(this.step)) this.button(el, T.finish, () => this.done(), `mlmo-finish${this.inside(this.step) && this.desk.fulfilled(this.step) ? " is-main" : ""}`, "check");
	}

	private async drawable(url: string): Promise<HTMLImageElement | null> {
		const img = new Image();
		img.src = url;
		return img.decode().then(() => img, () => null);
	}

	/** Today's picture behind the whole morning; without one, the room that fits the step. */
	private paintBack(room: Room): void {
		const first = !this.room;
		if (room === this.room) return;
		this.room = room;
		// not black while the first one is read
		if (first) {
			this.bgs[this.bgOn].dataset.room = String(room);
			this.bgs[this.bgOn].addClass("is-on");
		}
		void this.dayPicture.then(async (day) => {
			if (this.closed || this.dayOn) return;
			if (day) {
				this.dayOn = true;
				this.root.style.setProperty("--veil", String(await this.veil(day)));
				return this.fade("day", day);
			}
			const url = await this.media.room(room);
			// shown once it can be drawn at once; a broken picture leaves the plain warm light
			const ok = url && (await this.drawable(url));
			if (!this.closed && this.room === room) this.fade(String(room), ok ? url : "");
		});
	}
	private fade(name: string, url: string): void {
		if (this.closed) return;
		const next = this.bgs[1 - this.bgOn];
		next.dataset.room = name;
		next.style.backgroundImage = url ? `url("${url}")` : "";
		this.bgs[this.bgOn].removeClass("is-on");
		next.addClass("is-on");
		this.bgOn = this.bgs.indexOf(next);
	}
	/** Dark enough for the brightest parts of this picture, and no darker. */
	private async veil(url: string): Promise<number> {
		try {
			const img = await this.drawable(url);
			const c = this.doc.createElement("canvas");
			c.width = 40;
			c.height = 24;
			const x = c.getContext("2d", { willReadFrequently: true })!;
			x.drawImage(img!, 0, 0, 40, 24);
			const { data } = x.getImageData(0, 0, 40, 24);
			const light: number[] = [];
			for (let i = 0; i < data.length; i += 4) light.push(0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]);
			return veilFor(light.sort((a, b) => a - b)[Math.floor(light.length * 0.96)]);
		} catch {
			return veilFor(255);
		}
	}

	// ───────── pages ─────────

	private drawStart(el: HTMLElement): void {
		const now = new Date();
		const d = this.day;
		this.title(el, dateWord(this.date), T.hello(now.getHours()));
		const all = this.plan("all");
		const brief = this.plan("brief");
		if (!all.length) {
			el.createEl("p", { text: T.noSteps });
			return;
		}
		const box = el.createDiv({ cls: "mlmo-starts" });
		const card = (cls: string, title: string, sub: string, on: () => void) => {
			const b = box.createEl("button", { cls: `mlmo-start ${cls}`.trim(), attr: { type: "button" } });
			b.createEl("b", { text: title });
			b.createSpan({ text: sub });
			b.addEventListener("click", on);
		};
		const at = d.mode ? resumeAt(this.plan(), d) : null;
		if (d.mode && at) card("is-main mlmo-resume", T.resume(T.steps[at]), T.resumeSub(this.plan().filter((s) => d.log[s.id]).length, this.plan().length), () => this.start(d.mode!));
		else if (all.some((s) => !d.log[s.id])) {
			const did = d.mode === "brief";
			card("is-main mlmo-all", did ? T.goOnAll : T.startAll, T.startAllSub(Math.round(secondsLeft(all, d) / 60)), () => this.start("all"));
			if (!did && brief.length && brief.length < all.length) {
				const min = totalMinutes(brief);
				card("mlmo-brief", min === 15 ? T.startBrief : T.startBriefReal(min), T.startBriefSub(brief.length), () => this.start("brief"));
			}
		}
		const seen = seenSteps(all, d).length;
		if (seen && !box.childElementCount) card("is-main mlmo-again", T.again, T.againSub(seen), () => this.lookAgain());
		const more = el.createDiv({ cls: "mlmo-acts" });
		if (seen && box.querySelector(".mlmo-again") === null) this.button(more, T.again, () => this.lookAgain(), "is-plain mlmo-again");
		if (Object.keys(d.log).length) this.button(more, T.seeReport, () => this.turn("report"), "is-plain mlmo-see");
		this.button(more, T.paste, () => this.turn("paste"), "is-plain mlmo-paste");
	}

	private turn(page: Page): void {
		this.from = this.page;
		this.page = page;
		this.render();
	}

	private slides(id: StepId): Slide[] {
		const m = this.data;
		const name = T.steps[id];
		if (PART_OF[id] === 2) return [(el) => this.drawDoing(el, id)];
		if (!m) return [(el) => void this.title(el, "", name)];
		if (m.failed?.includes(id))
			return [
				(el) => {
					this.title(el, "", name);
					el.createEl("p", { text: T.failed });
				},
			];
		switch (id) {
			case "vision":
				return this.visionSlides(m);
			case "goals":
				return this.goalSlides(m);
			case "week":
				return this.weekSlides(m);
			case "today":
				return [(el) => this.drawToday(el, m)];
			case "maeil":
			case "ainews":
				return this.news.slides(id, m[id]);
			default:
				return [(el) => this.drawMust(el, m)];
		}
	}

	private visionSlides(m: Morning): Slide[] {
		const s = this.host.plugin.settings;
		const { cards, affirmation } = m.vision;
		const out: Slide[] = cards.map((c, i) => (el) => {
			const f = c.image ? this.app.metadataCache.getFirstLinkpathDest(c.image, `${s.visionBoardPath}/Vision Board.md`) : null;
			if (f) {
				const img = el.createEl("img", { cls: "mlmo-photo", attr: { alt: c.title, src: this.app.vault.getResourcePath(f) } });
				img.addEventListener("error", () => img.remove());
			}
			this.title(el, cards.length > 1 ? `${T.steps.vision} ${i + 1}/${cards.length}` : T.steps.vision, c.text || c.title);
		});
		if (affirmation)
			out.push((el) => {
				this.title(el, T.steps.vision, T.affirmation, true);
				el.createDiv({ cls: "mlmo-affirm", text: affirmation });
			});
		if (!out.length)
			out.push((el) => {
				this.title(el, "", T.steps.vision);
				el.createEl("p", { text: T.noVision });
			});
		return out;
	}

	private goalSlides(m: Morning): Slide[] {
		if (!m.goals.length)
			return [
				(el) => {
					this.title(el, "", T.steps.goals);
					el.createEl("p", { text: T.noGoals });
				},
			];
		return m.goals.map((g, i) => (el) => {
			const k = el.createDiv({ cls: "mlmo-kicker", text: m.goals.length > 1 ? `${T.steps.goals} ${i + 1}/${m.goals.length}` : T.steps.goals });
			this.side(k, g.side);
			if (g.paused) k.createSpan({ text: T.paused });
			el.createEl("h1", { cls: "is-mid", text: g.title });
			if (g.now || g.target || g.due || !g.subs.length) this.goalLine(el, g, "");
			for (const x of g.subs) this.goalLine(el, x, x.title);
		});
	}
	private goalLine(el: HTMLElement, g: GoalLine, title: string): void {
		const box = el.createDiv({ cls: "mlmo-goal" });
		if (title) {
			const h = box.createDiv({ cls: "mlmo-goal-h" });
			h.createSpan({ text: title });
			if (g.dday) h.createSpan({ cls: "mlmo-goal-v", text: g.dday });
		}
		const v = box.createDiv({ cls: "mlmo-goal-v" });
		const put = (name: string, value: string) => {
			if (!value) return;
			if (v.hasChildNodes()) v.appendText(" · ");
			v.appendText(`${name} `);
			v.createEl("b", { text: value });
		};
		put(T.now, g.now);
		put(T.target, g.target);
		if (v.hasChildNodes()) v.appendText(" · ");
		v.appendText(g.due ? `${dateWord(g.due)}까지${title ? "" : ` (${g.dday})`}` : T.noDue);
		if (g.percent !== null) box.createDiv({ cls: "mlmo-meter", attr: { role: "img", "aria-label": `${g.percent}%` } }).createEl("i").style.width = `${Math.min(100, Math.max(0, g.percent))}%`;
	}

	private side(el: HTMLElement, side: string): void {
		el.createSpan({ cls: `mlmo-side${side === "회사" ? " is-work" : ""}`, text: side === "회사" ? T.work : T.personal });
	}

	/** The lists of 이번 주 · 오늘 are the person's own (회사 업무 has its block below): no 개인 mark on every row. */
	private lines(el: HTMLElement, lines: Line[], max = 6): void {
		const ul = el.createEl("ul", { cls: "mlmo-rows" });
		for (const l of lines.slice(0, max)) {
			const li = ul.createEl("li", { cls: l.done ? "is-done" : "" });
			if (l.time) li.createSpan({ cls: "is-when", text: l.time });
			li.createSpan({ cls: "is-t", text: l.title });
		}
		if (lines.length > max) ul.createEl("li", { cls: "mlmo-muted", text: T.more(lines.length - max) });
	}
	private dues(el: HTMLElement, dues: Due[], max = 5): void {
		const ul = el.createEl("ul", { cls: "mlmo-rows" });
		for (const d of dues.slice(0, max)) {
			const li = ul.createEl("li");
			li.createSpan({ cls: "is-t", text: d.project ? `${d.title} (${d.project})` : d.title });
			li.createSpan({ cls: `is-end${d.left <= 1 ? " is-near" : ""}`, text: d.left === 0 ? "오늘" : d.left < 0 ? `${-d.left}일 지남` : `D-${d.left}` });
		}
		if (dues.length > max) ul.createEl("li", { cls: "mlmo-muted", text: T.more(dues.length - max) });
	}

	/**
	 * 「회사 업무」 under the person's own lists: plain rows to get done, folded until asked for.
	 * Folded, the heading still says how many are for today and how many are late.
	 */
	private workBlock(el: HTMLElement, m: Morning, parts: readonly WorkPart[]): void {
		const seen = new Set<string>();
		const rows = parts.flatMap((p) => workRows(m.schedule, p, m.date).map((r) => ({ r, p }))).filter((x) => !seen.has(x.r.title) && !!seen.add(x.r.title));
		const undated = parts.includes("today") ? (m.schedule.undatedWork ?? 0) : 0;
		if (!rows.length && !undated) return;
		const c = workCount(rows.map((x) => x.r));
		const box = el.createDiv({ cls: "mlmo-work" });
		const head = box.createEl("button", { cls: "mlmo-work-h", attr: { type: "button", "aria-expanded": String(this.workOpen) } });
		setIcon(head.createSpan({ cls: "mlmo-work-i" }), this.workOpen ? "chevron-down" : "chevron-right");
		head.createSpan({ cls: "mlmo-work-t", text: T.workTitle });
		head.createSpan({ cls: "mlmo-work-n", text: T.workCount(rows.length + undated) });
		if (c.today) head.createSpan({ cls: "mlmo-work-c", text: T.workToday(c.today) });
		if (c.late) head.createSpan({ cls: "mlmo-work-c is-late", text: T.workLate(c.late) });
		head.addEventListener("click", () => {
			this.workOpen = !this.workOpen;
			this.render();
		});
		if (!this.workOpen) return;
		const ul = box.createEl("ul", { cls: "mlmo-rows" });
		for (const { r, p } of rows) {
			const li = ul.createEl("li", { cls: r.done ? "is-done" : "" });
			if (r.time) li.createSpan({ cls: "is-when", text: r.time });
			li.createSpan({ cls: "is-t", text: r.title });
			const late = !r.done && r.left !== null && r.left < 0;
			const when = r.left === null ? T.workNoDay : r.left < 0 ? `${-r.left}일 지남` : r.left === 0 ? "오늘" : p === "week" ? dateWord(r.date) : `D-${r.left}`;
			li.createSpan({ cls: `is-end${late ? " is-late" : !r.done && r.left === 0 ? " is-near" : ""}`, text: when });
		}
		if (undated) box.createEl("p", { cls: "mlmo-muted", text: T.undated(undated) });
	}

	private weekSlides(m: Morning): Slide[] {
		const s = scheduleOf(m.schedule, "개인");
		return [
			(el) => {
				this.title(el, T.steps.week, T.weekLines, true);
				if (!s.week.length) el.createEl("p", { text: T.weekEmpty });
				for (const d of s.week) {
					el.createEl("h2", { text: dateWord(d.date) });
					this.lines(el, [...d.lines].sort(byTime), 4);
				}
				if (s.unassigned.length) {
					el.createEl("h2", { text: T.unassigned });
					this.lines(el, s.unassigned, 5);
				}
				this.workBlock(el, m, ["week"]);
			},
			(el) => {
				this.title(el, T.steps.week, `${T.overdue} · ${T.soon}`, true);
				if (!s.overdue.length && !s.soon.length) el.createEl("p", { text: T.noDues });
				if (s.overdue.length) {
					el.createEl("h2", { text: T.overdue });
					this.dues(el, s.overdue);
				}
				if (s.soon.length) {
					el.createEl("h2", { text: T.soon });
					this.dues(el, s.soon);
				}
				this.workBlock(el, m, ["dues"]);
			},
		];
	}

	private drawToday(el: HTMLElement, m: Morning): void {
		const s = scheduleOf(m.schedule, "개인");
		this.title(el, T.steps.today, dateWord(m.date), true);
		const say = el.createDiv({ cls: "mlmo-say" });
		for (const x of todaySentences(m.schedule)) say.createEl("p", { text: x });
		if (s.today.events.length) {
			el.createEl("h2", { text: T.events });
			this.lines(el, s.today.events);
		}
		if (s.today.tasks.length) {
			el.createEl("h2", { text: T.tasks });
			this.lines(el, s.today.tasks);
		}
		if (s.inbox.length || s.undated) {
			el.createEl("h2", { text: T.inbox });
			if (s.inbox.length) this.dues(el, s.inbox, 4);
			if (s.undated) el.createEl("p", { cls: "mlmo-muted", text: T.undated(s.undated) });
		}
		this.workBlock(el, m, ["today"]);
		el.createEl("p", { cls: "mlmo-muted", text: T.calendarNote }).style.marginTop = "22px";
	}

	private lateNews(el: HTMLElement, n: NewsRead): void {
		const box = el.createDiv({ cls: "mlmo-late" });
		box.createEl("p", { text: n.date ? T.newsLast(dateWord(n.date)) : T.newsNever });
		if (n.state === "late" && this.plan().some((s) => s.id !== this.step && !this.day.log[s.id])) this.button(box, T.later, () => this.putOff(), "mlmo-later", "clock");
	}

	private drawMust(el: HTMLElement, m: Morning): void {
		this.title(el, T.steps.must, T.mustAsk);
		const input = el.createEl("input", { attr: { type: "text", placeholder: T.mustPlace, "aria-label": T.mustAsk, maxlength: "200" } });
		input.value = this.day.must ?? "";
		const picks = mustPicks(m.schedule);
		const workPicks = mustWorkPicks(m.schedule);
		const buttons: HTMLElement[] = [];
		const paint = () => buttons.forEach((b) => b.setAttr("aria-pressed", String(b.textContent === input.value.trim())));
		const save = () => {
			const v = input.value.trim();
			if (v !== (this.day.must ?? "")) this.change((d) => ({ ...d, must: v || undefined }));
		};
		input.addEventListener("input", paint);
		input.addEventListener("change", save);
		input.addEventListener("blur", save);
		input.addEventListener("keydown", (e) => {
			if (e.key !== "Enter" || e.isComposing) return;
			e.preventDefault();
			e.stopPropagation();
			save();
			this.next();
		});
		for (const [title, list, cls] of [[T.mustPick, picks, ""], [T.mustWorkPick, workPicks, " is-work"]] as const) {
			if (!list.length) continue;
			el.createEl(cls ? "h3" : "h2", { cls: cls ? "mlmo-picks-h" : "", text: title });
			const box = el.createDiv({ cls: `mlmo-picks${cls}` });
			for (const p of list) {
				const b = box.createEl("button", { cls: "mlmo-pick", text: p, attr: { type: "button" } });
				b.addEventListener("click", () => {
					input.value = p;
					save();
					paint();
				});
				buttons.push(b);
			}
		}
		paint();
	}

	/** 글쓰기 · 책 읽기 · 영어: the work itself, with a small clock above it. */
	private drawInside(el: HTMLElement, id: StepId): void {
		const head = el.createDiv({ cls: "mlmo-do-h" });
		this.title(head.createDiv({ cls: "mlmo-do-t" }), T.parts[2], T.steps[id], true);
		const side = head.createDiv({ cls: "mlmo-do-c" });
		side.createDiv({ cls: "mlmo-clock is-small", attr: { role: "timer", "aria-label": T.timer } });
		side.createDiv({ cls: "mlmo-run-at" });
		el.createEl("p", { cls: "mlmo-muted mlmo-over", text: T.over }).hidden = true;
		const say = this.day.log[id]?.state === "done" ? T.doDone : (T.doingIn[id] ?? "");
		el.createEl("p", { cls: "mlmo-muted mlmo-do-say", text: [say, this.day.must ? `${T.must}: ${this.day.must}` : ""].filter(Boolean).join("  ·  ") });
		this.desk.draw(el, id);
		if (id === "write" && Platform.isPhone) el.createEl("p", { cls: "mlmo-muted", text: T.doPhone });
		const open = { write: T.openBook, topic: T.openWriting, english: T.openEnglish }[id as string];
		if (open) this.button(el.createDiv({ cls: "mlmo-acts mlmo-do-more" }), open, () => void this.openScreen(), "is-plain mlmo-open", "arrow-up-right");
		this.paintRun();
	}
	/** 「잠시 멈춤 · 이어서」 beside the small clock. */
	private paintRun(): void {
		const at = this.stage.querySelector<HTMLElement>(".mlmo-run-at");
		const id = this.step;
		if (!at || !id) return;
		at.empty();
		this.button(at, this.running ? T.pause : T.goOn, () => {
			this.run(!this.running);
			this.paintRun();
		}, "is-plain mlmo-run", this.running ? "pause" : "play");
	}

	private drawDoing(el: HTMLElement, id: StepId): void {
		if (this.inside(id)) return this.drawInside(el, id);
		const log = this.day.log[id];
		this.title(el, T.parts[2], T.steps[id]);
		el.createEl("p", { cls: "mlmo-text", text: T.doing[id] ?? "" });
		if (this.day.must) el.createEl("p", { cls: "mlmo-muted", text: `${T.must}: ${this.day.must}` });
		el.createDiv({ cls: "mlmo-clock", attr: { role: "timer", "aria-label": T.timer } });
		el.createEl("p", { cls: "mlmo-muted mlmo-over", text: T.over }).hidden = true;
		const acts = el.createDiv({ cls: "mlmo-acts" });
		const open = { plan: T.openStudio }[id as string];
		if (open) this.button(acts, open, () => void this.openScreen(), "is-main mlmo-open", "arrow-up-right");
		if (!log && ((this.running && open) || (!this.running && this.spent(id) > 0))) {
			const word = this.running ? T.pause : this.spent(id) > 0 ? T.goOn : T.startHere;
			this.button(acts, word, () => {
				this.run(!this.running);
				this.render();
			}, "mlmo-run", this.running ? "pause" : "play");
		}
	}

	private drawReport(el: HTMLElement): void {
		const d = this.day;
		const r = reportOf(d, this.plan("all"));
		const left = this.plan("all").some((s) => !d.log[s.id]);
		this.title(el, `${T.reportTitle} · ${dateWord(this.date)}`, left ? T.reportPart : T.reportDone);
		if (r.must) {
			el.createEl("h2", { text: T.must });
			el.createEl("p", { cls: "mlmo-affirm mlmo-must", text: r.must });
		}
		const rows = (name: string, list: typeof r.done, end: (x: (typeof r.done)[number]) => string) => {
			if (!list.length) return;
			el.createEl("h2", { text: name });
			const ul = el.createEl("ul", { cls: "mlmo-rows" });
			for (const x of list) {
				const li = ul.createEl("li");
				li.createSpan({ cls: "is-t", text: T.steps[x.id] });
				li.createSpan({ cls: "is-end", text: [end(x), x.log.spoken ? T.spoken : ""].filter(Boolean).join(" · ") });
			}
		};
		if (r.done.length) {
			el.createEl("h2", { text: `${T.done}${spentWord(r.sec) ? ` · ${T.total} ${spentWord(r.sec)}` : ""}` });
			const ul = el.createEl("ul", { cls: "mlmo-rows" });
			const line = (list: typeof r.done) => {
				if (!list.length) return;
				const li = ul.createEl("li");
				li.createSpan({ cls: "is-t", text: list.map((x) => T.steps[x.id]).join(", ") });
				li.createSpan({ cls: "is-end", text: [spentWord(list.reduce((n, x) => n + x.log.sec, 0)), list.every((x) => x.log.spoken) ? T.spoken : ""].filter(Boolean).join(" · ") });
			};
			line(r.done.filter((x) => PART_OF[x.id] === 1));
			for (const x of r.done) if (PART_OF[x.id] === 2) line([x]);
		}
		if (r.left.length) {
			el.createEl("h2", { cls: "mlmo-left-h", text: T.undone });
			const ul = el.createEl("ul", { cls: "mlmo-rows mlmo-left" });
			for (const x of r.left) {
				const li = ul.createEl("li");
				li.createSpan({ cls: "is-t", text: T.steps[x.id] });
				li.createSpan({ cls: "is-end", text: x.log ? whyWord(x.log) : T.notReached });
			}
			el.createEl("p", { cls: "mlmo-muted", text: T.leftSay });
		}
		rows(T.skipped, r.skipped, (x) => whyWord(x.log));
		if (r.wrote || r.piece || r.read) {
			el.createEl("h2", { text: T.todayWork });
			const ul = el.createEl("ul", { cls: "mlmo-rows" });
			const row = (name: string, end: string) => {
				const li = ul.createEl("li");
				li.createSpan({ cls: "is-t", text: name });
				li.createSpan({ cls: "is-end", text: end });
			};
			if (r.wrote) row(`${T.wrote}${r.wroteIn ? ` · 「${r.wroteIn}」` : ""}`, `${signed(r.wrote)}자`);
			if (r.piece) row(`${T.wrotePiece}${r.pieceTopic ? ` · 「${r.pieceTopic}」` : ""}`, `${signed(r.piece)}자`);
			if (r.read) row(T.readBook, r.read);
		}
		for (const [name, text] of [[T.doReadSum, r.sum], [T.doReadThink, r.think]] as const) {
			if (!text) continue;
			el.createEl("h2", { text: name });
			el.createEl("p", { cls: "mlmo-text mlmo-report-note", text });
		}
		if (r.book.length) {
			el.createEl("h2", { text: T.book });
			const ul = el.createEl("ul", { cls: "mlmo-rows" });
			for (const b of r.book) ul.createEl("li").createSpan({ cls: "is-t", text: b });
		}
		el.createEl("p", { cls: "mlmo-muted mlmo-pad", text: this.padWord }).style.marginTop = "22px";
	}
	private reportFoot(el: HTMLElement): void {
		this.button(el, T.copy, () => {
			const text = [`${T.title} ${this.date}`, ...recordLines(this.day, this.plan("all"))].join("\n");
			void navigator.clipboard.writeText(text).then(() => new Notice(T.copied), () => new Notice(T.copyFailed));
		}, "is-plain mlmo-copy", "copy");
		el.createSpan({ cls: "is-gap" });
		if (seenSteps(this.plan("all"), this.day).length) this.button(el, T.again, () => this.lookAgain(), "is-plain mlmo-again");
		if (this.plan("all").some((s) => !this.day.log[s.id])) this.button(el, this.day.mode === "brief" ? T.goOnAll : T.goOn, () => this.start("all"), "mlmo-all");
		this.button(el, T.close, () => this.close(), "is-main mlmo-end");
	}

	private drawPaste(el: HTMLElement): void {
		this.title(el, "", T.pasteTitle, true);
		el.createEl("p", { cls: "mlmo-muted", text: T.pasteDesc });
		const box = el.createEl("textarea", { attr: { placeholder: T.pastePlace, "aria-label": T.pasteTitle, rows: "7" } });
		const acts = el.createDiv({ cls: "mlmo-acts" });
		const seen = el.createDiv({ attr: { "aria-live": "polite" } });
		let r: SpokenResult | null = null;
		const go = this.button(acts, T.pasteGo, () => void this.putResult(r), "is-main mlmo-put");
		go.disabled = true;
		this.button(acts, T.cancel, () => {
			this.page = this.from;
			this.render();
		}, "is-plain");
		const paint = () => {
			seen.empty();
			r = box.value.trim() ? parseResult(box.value, this.date) : null;
			go.disabled = !r || isEmpty(r) || (!!r.date && !canRecord(r.date, this.date));
			if (!r) return;
			if (r.date && r.date !== this.date) seen.createEl("p", { cls: "mlmo-unknown", text: canRecord(r.date, this.date) ? T.pasteOther(dateWord(r.date)) : T.pasteOld(dateWord(r.date)) });
			const lines = recordLines(mergeResult({ log: {} }, r)).map((l) => l.replace(/^\s*- /, ""));
			if (lines.length) {
				seen.createEl("h2", { text: T.pasteRead });
				const ul = seen.createEl("ul", { cls: "mlmo-rows" });
				for (const l of lines) ul.createEl("li").createSpan({ cls: "is-t", text: l });
			} else seen.createEl("p", { cls: "mlmo-muted", text: T.pasteNothing }).style.marginTop = "14px";
			if (r.unknown.length) {
				seen.createEl("h2", { text: T.pasteUnknown });
				for (const l of r.unknown) seen.createEl("p", { cls: "mlmo-unknown", text: l });
			}
		};
		box.addEventListener("input", paint);
		window.setTimeout(() => box.focus(), 0);
	}

	private async putResult(r: SpokenResult | null): Promise<void> {
		if (!r) return;
		const date = r.date || this.date;
		this.host.change(date, (d) => mergeResult(d, r));
		new Notice(T.pasted);
		this.padWord = "";
		if (date === this.date) {
			this.page = "report";
			this.render();
			this.padWord = await this.host.record(date);
			const el = this.stage.querySelector(".mlmo-pad");
			if (el) el.textContent = this.padWord;
		} else {
			await this.host.record(date);
			this.page = "start";
			this.render();
		}
	}

	// ───────── keys, focus, window ─────────

	private onKey(e: KeyboardEvent): void {
		// nothing typed here reaches the note behind
		e.stopPropagation();
		if (e.isComposing) return;
		const at = e.target as HTMLElement;
		// the mind map has its own keys (Tab · Enter · arrows · Esc): none of them is the screen's
		if (at.closest?.(".mlmo-map-body")) return;
		const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(at.tagName);
		if (e.key === "Escape") {
			e.preventDefault();
			if (this.asking) this.ask(false);
			else if (this.page === "paste") {
				this.page = this.from;
				this.render();
			} else if (this.doc.fullscreenElement && this.ownFull) this.leaveFull();
			else this.close();
			return;
		}
		if (e.key === "Tab") return this.trap(e);
		if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
		if (e.code === "KeyM") {
			e.preventDefault();
			this.toggleMusic();
		} else if (this.page !== "step") return;
		else if (this.inside(this.step) && !this.asking && !e.repeat && (!/^(BUTTON|A)$/.test(at.tagName) || !!at.closest(".mlmo-eng")) && this.desk.key(e, this.step)) e.preventDefault();
		else if (e.key === "ArrowRight") {
			e.preventDefault();
			if (!e.repeat && !this.asking) this.next();
		} else if (e.key === "ArrowLeft") {
			e.preventDefault();
			if (!e.repeat && !this.asking) this.prev();
		} else if (e.key === "Enter" && !/^(BUTTON|A)$/.test(at.tagName)) {
			e.preventDefault();
			if (e.repeat || this.asking || this.inside(this.step)) return;
			const open = this.stage.querySelector<HTMLElement>(".mlmo-acts .is-main");
			if (open && this.step && PART_OF[this.step] === 2) open.click();
			else this.next();
		}
	}

	private trap(e: KeyboardEvent): void {
		const all = [...this.root.querySelectorAll<HTMLElement>("button, input, textarea, a[href]")].filter((x) => !x.hasAttribute("disabled") && x.offsetParent !== null);
		if (!all.length) return;
		const at = all.indexOf(this.doc.activeElement as HTMLElement);
		if (e.shiftKey ? at <= 0 : at === all.length - 1) {
			e.preventDefault();
			all[e.shiftKey ? all.length - 1 : 0].focus();
		}
	}

	/** While the screen is up, Obsidian's own shortcuts wait. */
	private takeKeys(on: boolean): void {
		if (this.scoped === on) return;
		this.scoped = on;
		if (on) this.app.keymap.pushScope(this.scope);
		else this.app.keymap.popScope(this.scope);
	}

	private async goFull(): Promise<void> {
		if (Platform.isMobile || !this.doc.fullscreenEnabled || this.doc.fullscreenElement) return;
		await this.doc.documentElement.requestFullscreen().then(() => {
			this.ownFull = true;
			if (this.closed) this.leaveFull();
		}, () => undefined);
	}
	private leaveFull(): void {
		if (this.ownFull && this.doc.fullscreenElement) void this.doc.exitFullscreen().catch(() => undefined);
		this.ownFull = false;
	}

	private paintCss(fonts?: FoundFonts): void {
		const el = this.doc.getElementById(CSS_ID) ?? this.doc.head.createEl("style", { attr: { id: CSS_ID } });
		el.textContent = fontFaces(fonts) + MORNING_CSS;
	}
	private async findFont(): Promise<void> {
		if (await koPubLoads(this.doc)) return;
		const found = await findKoPub(this.doc);
		if (found && !this.closed) this.paintCss(found);
	}

	/** Always allowed; the day keeps where it stopped. */
	close(): void {
		if (this.closed) return;
		// a field being typed in saves itself on blur
		if (this.root.contains(this.doc.activeElement)) (this.doc.activeElement as HTMLElement | null)?.blur();
		this.keepTime();
		this.news.ask.close();
		this.deskOf?.close();
		if (this.day.finished && this.recorded && this.recorded !== this.dayKey()) void this.host.record(this.date);
		this.closed = true;
		this.sized?.disconnect();
		window.clearInterval(this.timer);
		this.takeKeys(false);
		this.music.stop();
		this.leaveFull();
		this.bar?.remove();
		this.root.remove();
		this.media.clear();
		this.doc.getElementById(CSS_ID)?.remove();
		if (this.before instanceof HTMLElement && this.before.isConnected) this.before.focus({ preventScroll: true });
		this.host.closed();
	}
}
