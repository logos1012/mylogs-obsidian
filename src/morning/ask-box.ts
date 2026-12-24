/**
 * 「물어보기」 beside an article. The AI is called only when a question is sent, one at a time, and the
 * run belongs to this screen: closing it stops the run (what came so far is kept).
 *
 * Voice: Obsidian's Electron has no speech recognition that stays on the device (`webkitSpeechRecognition`
 * would need Google's servers), so speaking is left to the dictation of the Mac, which types into the
 * box. Reading aloud uses only voices of this device.
 */

import { setIcon } from "obsidian";
import { answerBlocks, answerSpoken, type Ask, askPrompt, askSystem, MAX_QUESTION, type WebSource } from "./ask.ts";
import { type AskState, type Hit, runAsk } from "./ask-run.ts";
import { speak } from "./brief.ts";
import { T } from "./strings.ts";

export interface AskHost {
	/** This device can run an engine. */
	canAsk(): boolean;
	asks(key: string): Ask[];
	keepAsk(x: Ask): void;
	/** Runs the engine of the settings without tools. `on` gets the whole answer so far. */
	ask(system: string, prompt: string, on: (text: string) => void, signal: AbortSignal): Promise<void>;
	/** The web may be looked up for an answer (the setting is on, and this is a computer). */
	webOn(): boolean;
	search(query: string): Promise<Hit[]>;
	readPage(url: string): Promise<string>;
	/** Open the note of the day's questions of this article's paper. */
	openNote(key: string): void;
	/** The wikis an answer can be sent to, and the one chosen last. */
	wikis(): string[];
	lastWiki(): string;
	/** Puts the answer into `raw/` of a wiki and marks it. Gives back the path. */
	toWiki(x: Ask, wiki: string): Promise<string>;
	/** For a screen reader. */
	say(text: string): void;
	speakOn(): boolean;
	setSpeak(on: boolean): void;
}
export interface Subject {
	key: string;
	/** `매일경제 2026-12-24` */
	source: string;
	article: string;
	asks: string[];
	/** The article on the web, "" when the note has no link. */
	link: string;
}

interface Run {
	key: string;
	q: string;
	text: string;
	state: AskState;
	stop: AbortController;
}

const hhmm = (d: Date) => `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
const waitWord = (s: AskState) => (s.now === "search" ? T.askSearching(s.what) : s.now === "read" ? T.askReading(s.what) : T.askWait);

const synth = (): SpeechSynthesis | null => (typeof window !== "undefined" && "speechSynthesis" in window ? window.speechSynthesis : null);
/** A Korean voice that is on this device. */
const localVoice = () => synth()?.getVoices().find((v) => v.localService && /^ko/i.test(v.lang)) ?? null;

export class AskDesk {
	private run: Run | null = null;
	private error: { key: string; q: string; why: string } | null = null;
	private readonly drafts = new Map<string, string>();
	private box: { el: HTMLElement; of: Subject } | null = null;
	private talking = false;
	private closed = false;
	/** 「위키에 넣기」: the answer a wiki is being chosen for. */
	private wikiFor: Ask | null = null;
	private wikiBusy = false;
	private readonly host: AskHost;

	constructor(host: AskHost) {
		this.host = host;
		// the list of voices comes late the first time
		synth()?.getVoices();
	}

	get speaking(): boolean {
		return this.talking && !!synth()?.speaking;
	}
	/** Someone is typing here: the page must not be drawn anew. */
	typing(): boolean {
		return !!this.box?.el.isConnected && !!this.box.el.querySelector("textarea:focus");
	}

	// ───────── the run ─────────

	async send(of: Subject, question: string): Promise<void> {
		const q = question.trim().slice(0, MAX_QUESTION);
		if (!q || this.run || this.closed || !this.host.canAsk()) return;
		this.hush();
		const run: Run = { key: of.key, q, text: "", state: { now: "think" }, stop: new AbortController() };
		this.run = run;
		this.error = null;
		this.drafts.delete(of.key);
		this.redraw(true);
		let why = "";
		let web: WebSource[] = [];
		let noWeb = false;
		const host = this.host;
		const webOn = host.webOn();
		const past = host.asks(of.key);
		try {
			const got = await runAsk({
				web: webOn,
				prompt: (found, note) => askPrompt({ source: of.source, article: of.article, past, question: q, web: found, note }),
				tools: {
					llm: async (prompt, on, signal) => {
						let all = "";
						await host.ask(askSystem(webOn), prompt, (t) => on((all = t)), signal);
						return all;
					},
					search: (query) => host.search(query),
					read: (url) => host.readPage(url),
				},
				on: (text) => {
					run.text = text;
					this.paintRun();
				},
				state: (s) => {
					run.state = s;
					// a new pass starts: what the last one wrote was a wish to search, not an answer
					if (s.now !== "think") run.text = "";
					this.paintRun();
				},
				signal: run.stop.signal,
			});
			run.text = got.text;
			web = got.web;
			noWeb = got.noWeb;
		} catch (e) {
			why = e instanceof Error && e.message ? e.message : T.askFailed;
		}
		if (this.run !== run) return;
		this.run = null;
		const cut = run.stop.signal.aborted;
		if (run.text.trim()) this.host.keepAsk({ key: of.key, q, a: run.text.trim(), ...(cut || why ? { cut: true } : {}), at: hhmm(new Date()), ...(of.link ? { link: of.link } : {}), ...(web.length ? { web } : {}), ...(noWeb ? { noWeb: true } : {}) });
		else if (!cut) this.error = { key: of.key, q, why: why || T.askEmpty };
		else this.drafts.set(of.key, q);
		if (this.closed) return;
		this.redraw();
		if (cut) return;
		this.host.say(run.text.trim() ? T.askCame : T.askFailed);
		if (run.text.trim() && !why && this.host.speakOn()) this.read(run.text);
	}

	/** Stop the run; what came so far is kept. */
	stop(): void {
		this.run?.stop.abort();
	}
	close(): void {
		const run = this.run;
		this.closed = true;
		this.hush();
		if (!run) return;
		run.stop.abort();
		// the engine may take a while to let go: the answer so far is saved now
		this.run = null;
		if (run.text.trim()) this.host.keepAsk({ key: run.key, q: run.q, a: run.text.trim(), cut: true });
	}

	// ───────── aloud ─────────

	private read(text: string): void {
		const s = synth();
		const voice = localVoice();
		if (!s || !voice) return;
		s.cancel();
		this.talking = true;
		for (const part of answerSpoken(text).split("\n").map(speak).filter(Boolean)) {
			const u = new SpeechSynthesisUtterance(part);
			u.voice = voice;
			u.lang = voice.lang;
			s.speak(u);
		}
	}
	hush(): void {
		if (this.talking) synth()?.cancel();
		this.talking = false;
	}

	// ───────── drawing ─────────

	draw(parent: HTMLElement, of: Subject): void {
		const el = parent.createEl("section", { cls: "mlmo-ask", attr: { "aria-label": T.ask } });
		this.box = { el, of };
		// the keys of the screen (← → M Esc Enter) stay away from this box while someone types
		el.addEventListener("keydown", (e) => {
			if (!(e.target instanceof HTMLTextAreaElement) || e.key === "Tab") return;
			e.stopPropagation();
			// a syllable is being put together: the keys belong to the input method
			if (e.isComposing || e.keyCode === 229) return;
			if (e.key === "Escape") {
				e.preventDefault();
				e.target.blur();
				el.closest<HTMLElement>(".mlmo")?.querySelector<HTMLElement>("h1")?.focus({ preventScroll: true });
			} else if (e.key === "Enter" && !e.shiftKey) {
				e.preventDefault();
				void this.send(of, e.target.value);
			}
		});
		this.fill();
	}

	private redraw(focus = false): void {
		if (!this.box?.el.isConnected) return;
		const had = focus || this.box.el.contains(document.activeElement);
		this.fill();
		if (had) this.box.el.querySelector<HTMLElement>("textarea")?.focus({ preventScroll: true });
		this.toEnd();
	}
	private toEnd(): void {
		const log = this.box?.el.querySelector(".mlmo-ask-log");
		if (log) log.scrollTop = log.scrollHeight;
	}

	private link(el: HTMLElement, text: string, url: string): void {
		const a = el.createEl("a", { text, href: url, attr: { target: "_blank", rel: "noopener noreferrer" } });
		a.addEventListener("click", (e) => {
			e.preventDefault();
			window.open(url, "_blank", "noopener");
		});
	}
	/** Under a kept answer: where the web part comes from, and 「위키에 넣기」. */
	private under(a: HTMLElement, x: Ask): void {
		if (x.web?.length) {
			a.createDiv({ cls: "mlmo-from is-web", text: T.askSources });
			const ul = a.createEl("ul", { cls: "mlmo-src" });
			for (const w of x.web) {
				const li = ul.createEl("li");
				li.createSpan({ text: `[${w.n}] ` });
				this.link(li, w.title || w.url, w.url);
			}
		}
		if (x.noWeb) a.createEl("p", { cls: "mlmo-muted", text: T.askNoWeb });
		if (x.cut) return;
		const row = a.createDiv({ cls: "mlmo-wiki" });
		if (x.wiki) {
			row.createSpan({ cls: "mlmo-muted", text: T.toWikiDone(x.wiki.split("/raw/")[0].split("/").pop() ?? "") });
			return;
		}
		if (this.wikiFor !== x) {
			const b = row.createEl("button", { cls: "mlmo-pick mlmo-towiki", text: T.toWiki, attr: { type: "button" } });
			b.addEventListener("click", () => {
				this.wikiFor = x;
				this.fill();
				this.box?.el.querySelector<HTMLElement>(".mlmo-wiki select")?.focus();
			});
			return;
		}
		const wikis = this.host.wikis();
		if (!wikis.length) {
			row.createSpan({ cls: "mlmo-muted", text: T.toWikiNone });
			return;
		}
		const pick = row.createEl("select", { attr: { "aria-label": T.toWikiPick } });
		for (const w of wikis) pick.createEl("option", { text: w, value: w });
		if (wikis.includes(this.host.lastWiki())) pick.value = this.host.lastWiki();
		const go = row.createEl("button", { cls: "mlmo-pick mlmo-wikigo", text: T.toWikiGo, attr: { type: "button" } });
		const no = row.createEl("button", { cls: "mlmo-pick is-plain", text: T.cancel, attr: { type: "button" } });
		go.disabled = pick.disabled = this.wikiBusy;
		no.addEventListener("click", () => {
			this.wikiFor = null;
			this.fill();
		});
		go.addEventListener("click", () => {
			if (this.wikiBusy) return;
			this.wikiBusy = true;
			go.disabled = true;
			const wiki = pick.value;
			void this.host.toWiki(x, wiki).then(
				() => this.host.say(T.toWikiDone(wiki)),
				(e) => this.host.say(e instanceof Error && e.message ? e.message : T.toWikiFailed),
			).finally(() => {
				this.wikiBusy = false;
				this.wikiFor = null;
				if (!this.closed && this.box?.el.isConnected) this.fill();
			});
		});
	}

	private answer(el: HTMLElement, text: string): void {
		el.empty();
		let from = "";
		let ul: HTMLElement | null = null;
		for (const b of answerBlocks(text)) {
			if (b.from !== from) {
				from = b.from;
				ul = null;
				if (from) el.createDiv({ cls: `mlmo-from is-${from}`, text: from === "note" ? T.fromNote : from === "web" ? T.fromWeb : T.fromOwn });
			}
			if (b.kind === "li") (ul ??= el.createEl("ul")).createEl("li", { text: b.text });
			else {
				ul = null;
				el.createEl("p", { text: b.text });
			}
		}
	}
	private paintRun(): void {
		const el = this.box?.el.querySelector<HTMLElement>(".mlmo-a.is-now");
		if (!el || !this.run) return;
		const log = el.closest(".mlmo-ask-log")!;
		const low = log.scrollHeight - log.scrollTop - log.clientHeight < 60;
		if (this.run.text) this.answer(el, this.run.text);
		else {
			el.empty();
			el.createEl("p", { cls: "mlmo-muted mlmo-wait", text: waitWord(this.run.state) });
		}
		if (low) this.toEnd();
	}

	private fill(): void {
		const { el, of } = this.box!;
		const { host } = this;
		el.empty();
		const past = host.asks(of.key);
		const run = this.run;
		const mine = run?.key === of.key ? run : null;
		const error = this.error?.key === of.key ? this.error : null;

		const head = el.createDiv({ cls: "mlmo-ask-h" });
		head.createEl("h2", { text: T.ask });
		const tools = head.createDiv({ cls: "mlmo-ask-tools" });
		if (past.some((x) => !x.cut)) {
			const b = tools.createEl("button", { cls: "mlmo-ic mlmo-asknote", attr: { type: "button", "aria-label": T.askNote, title: T.askNoteTip } });
			setIcon(b, "file-text");
			b.addEventListener("click", () => host.openNote(of.key));
		}
		if (host.canAsk() && localVoice()) {
			const on = host.speakOn();
			const b = tools.createEl("button", { cls: "mlmo-ic mlmo-speak", attr: { type: "button", "aria-pressed": String(on), "aria-label": T.speak, title: on ? T.speakOff : T.speakOn } });
			setIcon(b, on ? "ear" : "ear-off");
			b.addEventListener("click", () => {
				host.setSpeak(!on);
				if (on) this.hush();
				this.fill();
				el.querySelector<HTMLElement>(".mlmo-speak")?.focus();
			});
		}

		if (past.length || mine || error) {
			const log = el.createDiv({ cls: "mlmo-ask-log" });
			const turn = (q: string) => {
				log.createDiv({ cls: "mlmo-q", text: q });
				return log.createDiv({ cls: "mlmo-a" });
			};
			for (const x of past) {
				const a = turn(x.q);
				this.answer(a, x.a);
				if (x.cut) a.createEl("p", { cls: "mlmo-muted", text: T.askCut });
				this.under(a, x);
			}
			if (mine) {
				const a = turn(mine.q);
				a.addClass("is-now");
				if (mine.text) this.answer(a, mine.text);
				else a.createEl("p", { cls: "mlmo-muted mlmo-wait", text: waitWord(mine.state) });
			}
			if (error) {
				const a = turn(error.q);
				a.createEl("p", { cls: "mlmo-unknown", text: error.why });
				const b = a.createEl("button", { cls: "mlmo-pick", text: T.askAgain, attr: { type: "button" } });
				b.addEventListener("click", () => void this.send(of, error.q));
			}
		}
		if (!host.canAsk()) {
			el.createEl("p", { cls: "mlmo-muted", text: T.askDesktop });
			return;
		}

		const form = el.createDiv({ cls: "mlmo-ask-in" });
		const box = form.createEl("textarea", { attr: { rows: "2", placeholder: past.length ? T.askMore : T.askPlace, "aria-label": T.ask, maxlength: String(MAX_QUESTION) } });
		box.value = this.drafts.get(of.key) ?? "";
		const go = form.createEl("button", { cls: `mlmo-ic mlmo-send${run ? " is-stop" : ""}`, attr: { type: "button", "aria-label": run ? T.askStop : T.askSend, title: run ? T.askStop : T.askSend } });
		setIcon(go, run ? "square" : "arrow-up");
		const paint = () => (go.disabled = !run && !box.value.trim());
		box.addEventListener("input", () => {
			this.drafts.set(of.key, box.value);
			paint();
		});
		go.addEventListener("click", () => (run ? this.stop() : void this.send(of, box.value)));
		paint();
		el.createEl("p", { cls: "mlmo-hint", text: run && !mine ? T.askBusy : T.askVoice });
	}
}
