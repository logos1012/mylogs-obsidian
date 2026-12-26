/**
 * 「아침 시작」 영어 and the 영어 스튜디오's 「오늘」 (`./eng-model.ts`): 오늘의 장면 → 복습 (only on a day with a
 * card to review), and 「더 하기」 (오늘의 패턴 · 구동사 한 묶음). Cards go through the 영어 스튜디오's own store, so a card answered or studied here is
 * one answered or studied there. Sentences the user writes are looked at by the same local AI route
 * as 「영어로 뭐라고 해?」; without it the part still works, only nothing is corrected.
 */

import { Notice } from "obsidian";
import { askAvailable, checkEnglish, type Checked } from "../english/ai.ts";
import { blankRight, feelNotes, groupBlank, shownExamples } from "../english/group.ts";
import { INTERVALS, type Card } from "../english/model.ts";
import { answerCard, type EnglishData, learnCard, learnCards, loadEnglish, loadRegistry } from "../english/store.ts";
import { ListenPart } from "./do-listen.ts";
import type { Registry } from "./listen-model.ts";
import { button, watch } from "./do-ui.ts";
import type { DoHost } from "./do-view.ts";
import { examplesOf, groupOfDay, MORE_REVIEWS, morningQueue, patternOfDay, reviewsBeyond, type EngState, type Stage, stageDone, stageSkipped, stagesLeft, stagesOf, tipsOf } from "./eng-model.ts";
import type { EngDay, Fix } from "./model.ts";
import { T } from "./strings.ts";

export class EngDesk {
	private eng: EnglishData | null | undefined;
	private registry: Registry = { lessons: [], queue: [] };
	private el: HTMLElement | null = null;
	private at: Stage | null = null;
	private revealed = false;
	private busy = false;
	private error = "";
	private asking: AbortController | null = null;
	private closed = false;
	private chrome: { top: HTMLElement; foot: HTMLElement | null } | null = null;
	private readonly listen: ListenPart;
	/** One painter a part: a new part is a line here and an entry in `STAGES` (`./eng-model.ts`). */
	private readonly parts: Record<Stage, (el: HTMLElement) => void> = {
		scene: (el) => this.listen.draw(el),
		review: (el) => this.paintReview(el),
		more: (el) => this.paintMore(el),
	};

	constructor(private readonly host: DoHost) {
		this.listen = new ListenPart({
			host,
			data: () => this.eng!,
			registry: () => this.registry,
			reload: () => this.readRegistry(),
			refresh: async () => {
				this.eng = await loadEnglish(this.host.plugin);
				await this.readRegistry();
			},
			progressed: () => {
				this.paintChrome();
				this.host.repaint();
			},
			eng: () => this.day,
			setEng: (fn) => this.setEng(fn),
			changed: () => this.repaint(),
		});
	}

	private get day(): EngDay | undefined {
		return this.host.day().eng;
	}
	private setEng(fn: (e: EngDay) => EngDay): void {
		if (this.host.again()) return;
		this.host.change((d) => {
			const was = d.eng ?? {};
			const now = fn(was);
			return now === was ? d : { ...d, eng: now };
		});
	}
	private state(): EngState | null {
		const d = this.eng;
		if (!d) return null;
		return { cards: d.cards, today: d.today, reviewedToday: d.summary.known + d.summary.unknown, lessons: this.registry.lessons };
	}

	draw(el: HTMLElement): void {
		this.el = el.createDiv({ cls: "mlmo-eng" });
		if (this.eng === undefined && !this.busy) void this.load();
		this.paint();
	}

	/** Parts done or passed over, of all of them (0…1); null before the cards are read. */
	progress(): number | null {
		const x = this.state();
		if (!x) return null;
		const all = stagesOf(x, this.day).length;
		return (all - stagesLeft(x, this.day).length) / all;
	}

	fulfilled(): boolean {
		const x = this.state();
		return !!x && !stagesLeft(x, this.day).length;
	}

	key(e: KeyboardEvent): boolean {
		const x = this.state();
		if (x && !this.busy && this.at === "scene") return this.listen.key(e);
		if (!x || this.busy || this.host.again() || this.at !== "review") return false;
		const top = morningQueue(x.cards, x.today, x.reviewedToday, this.day)[0];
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

	async leave(): Promise<void> {
		this.asking?.abort();
		this.listen.stop();
	}
	close(): void {
		this.closed = true;
		void this.leave();
	}

	private async readRegistry(): Promise<void> {
		if (this.eng) this.registry = await loadRegistry(this.host.plugin, this.eng.element, this.eng.today);
	}

	/** The vault changed under the screen: read again, without stopping the sound. */
	async sync(): Promise<void> {
		if (this.busy || this.eng === undefined) return;
		this.eng = await loadEnglish(this.host.plugin);
		await this.readRegistry();
		if (this.closed) return;
		if (this.at === "scene") {
			this.listen.refresh();
			this.paintChrome();
		} else if (this.at === "review") this.paint();
		else this.paintChrome();
	}

	/** Read again the next time it is drawn (the screen was left). */
	forget(): void {
		this.eng = undefined;
		this.closed = false;
	}

	private async load(): Promise<void> {
		this.busy = true;
		try {
			this.eng = await loadEnglish(this.host.plugin);
			this.error = "";
			await this.readRegistry();
		} catch (e) {
			console.error("[MyLogs] 아침 시작 영어", e);
			this.error = T.doEngFailed;
		}
		this.busy = false;
		if (this.closed) return;
		this.repaint();
	}

	private repaint(): void {
		this.paint();
		this.host.repaint();
	}

	/** The part on show: the one chosen, else the first one left. */
	sounding(): boolean {
		return this.at === "scene" && this.listen.sounding();
	}

	private stage(x: EngState): Stage {
		const all = stagesOf(x, this.day);
		// 복습 goes away when its last card was answered in the 영어 스튜디오
		if (this.at && (this.at === "more" || all.includes(this.at))) return this.at;
		return (this.at = stagesLeft(x, this.day)[0] ?? all[0]);
	}
	private go(s: Stage): void {
		this.asking?.abort();
		this.at = s;
		this.revealed = false;
		this.repaint();
	}
	/** On to the next part left; the last one stays, with nothing left to do. */
	private onward(): void {
		const x = this.state();
		if (!x) return;
		const all = stagesOf(x, this.day);
		const at = this.at ?? all[0];
		const i = all.indexOf(at);
		const left = stagesLeft(x, this.day);
		this.go([...all.slice(i + 1), ...all.slice(0, i)].find((s) => left.includes(s)) ?? at);
	}
	private skip(s: Stage): void {
		this.setEng((e) => (e.skip?.includes(s) ? e : { ...e, skip: [...(e.skip ?? []), s] }));
		this.onward();
	}

	private paint(): void {
		const el = this.el;
		if (!el || !el.isConnected) return;
		this.listen.stop();
		el.empty();
		if (this.error) return void el.createEl("p", { cls: "mlmo-text", text: this.error });
		if (this.eng === undefined) return void el.createEl("p", { cls: "mlmo-muted", text: T.doLoading });
		const x = this.state();
		if (!x) return void el.createEl("p", { cls: "mlmo-text", text: T.doNoEnglish });
		const now = this.stage(x);
		const top = el.createDiv({ cls: "mlmo-eng-top" });
		const body = el.createDiv({ cls: `mlmo-eng-body is-${now}` });
		this.chrome = { top, foot: this.host.again() ? null : el.createDiv({ cls: "mlmo-acts mlmo-eng-foot" }) };
		this.paintChrome();
		this.parts[now](body);
	}

	/** The tabs, the count and the foot: painted again without touching what is on show. */
	private paintChrome(): void {
		const c = this.chrome;
		const x = this.state();
		if (!c || !x || !c.top.isConnected) return;
		const now = this.stage(x);
		c.top.empty();
		const tabs = c.top.createDiv({ cls: "mlmo-eng-tabs", attr: { role: "tablist", "aria-label": T.doEngParts } });
		const all = stagesOf(x, this.day);
		[...all, "more" as const].forEach((s, i) => {
			const done = s !== "more" && stageDone(s, x, this.day);
			const skipped = !done && stageSkipped(s, this.day);
			const label = s === "more" ? T.doEngStage[s] : `${i + 1}. ${T.doEngStage[s]}${done ? " ✓" : skipped ? ` (${T.doEngSkipped})` : ""}`;
			const b = button(tabs, label, () => this.go(s), `${s === now ? "is-on" : ""} ${done ? "is-done" : ""}`.trim());
			b.setAttr("role", "tab");
			b.setAttr("aria-selected", String(s === now));
		});
		const left = stagesLeft(x, this.day);
		c.top.createDiv({ cls: "mlmo-muted mlmo-eng-n", text: now === "more" ? T.doEngMoreSay : left.length ? T.doEngLeft(all.length - left.length, all.length, T.doEngAbout[now]) : T.doEngAllDone });
		const foot = c.foot;
		if (!foot) return;
		foot.empty();
		if (now === "more") return;
		if (!stageDone(now, x, this.day) && !stageSkipped(now, this.day)) button(foot, T.doEngSkip, () => this.skip(now), "is-plain mlmo-eng-skip");
		else if (left.some((s) => s !== now)) button(foot, T.doEngNext, () => this.onward(), "mlmo-eng-next", "arrow-right");
	}

	private paintMore(el: HTMLElement): void {
		this.paintPattern(el.createDiv({ cls: "mlmo-eng-part is-pattern" }));
		this.paintPhrasal(el.createDiv({ cls: "mlmo-eng-part is-phrasal" }));
	}

	private notes(el: HTMLElement, lines: string[]): void {
		if (!lines.length) return;
		const ul = el.createEl("ul", { cls: "mlmo-eng-notes" });
		for (const n of lines) ul.createEl("li", { text: n });
	}

	private examples(el: HTMLElement, list: { en: string; ko: string }[]): void {
		if (!list.length) return;
		const ul = el.createEl("ul", { cls: "mlmo-eng-ex" });
		for (const e of list) {
			const li = ul.createEl("li");
			li.createSpan({ cls: "is-en", text: e.en });
			if (e.ko) li.createSpan({ cls: "is-ko", text: e.ko });
		}
	}

	private async run(fn: () => Promise<void>): Promise<void> {
		if (this.busy || this.host.again() || !this.eng) return;
		this.busy = true;
		try {
			await fn();
			this.host.active();
		} catch (e) {
			console.error("[MyLogs] 아침 시작 영어", e);
			new Notice(T.doEngSaveFailed);
		}
		this.busy = false;
		await this.load();
	}

	// ───────────────────────── 2. 복습 ─────────────────────────

	private reveal(): void {
		this.revealed = true;
		this.host.active();
		this.paint();
	}

	private answer(c: Card, known: boolean): Promise<void> {
		const d = this.eng!;
		return this.run(async () => {
			const r = await answerCard(this.host.plugin, d.element, c, known, d.cards.filter((x) => x.learned === d.today).length, d.today);
			if (r.checked) new Notice(T.doEngChecked(r.reviewed));
			this.revealed = false;
			this.setEng((e) => ({ ...e, reviewed: (e.reviewed ?? 0) + 1 }));
		});
	}

	private paintReview(el: HTMLElement): void {
		const x = this.state()!;
		const d = this.eng!;
		const queue = morningQueue(x.cards, x.today, x.reviewedToday, this.day);
		const mine = this.day?.reviewed ?? 0;
		if (this.host.again()) return void el.createEl("p", { cls: "mlmo-text", text: x.reviewedToday ? T.doEngSoFar(x.reviewedToday, d.summary.known, d.summary.unknown) : T.doEngNoneDone });
		const top = queue[0];
		if (!top) {
			el.createEl("p", { cls: "mlmo-text mlmo-eng-end", text: mine || x.reviewedToday ? T.doEngDone(x.reviewedToday, d.summary.known, d.summary.unknown) : T.doEngNone });
			const more = reviewsBeyond(x.cards, x.today, x.reviewedToday, this.day);
			if (more > 0)
				button(el.createDiv({ cls: "mlmo-acts" }), T.doEngMore(Math.min(more, MORE_REVIEWS), more), () => {
					this.setEng((e) => ({ ...e, more: (e.more ?? 0) + MORE_REVIEWS }));
					this.repaint();
				}, "mlmo-eng-more");
			return;
		}
		const card = el.createDiv({ cls: "mlmo-eng-card" });
		card.createDiv({ cls: "mlmo-eng-deck", text: `${T.doEngLeftCards(queue.length)} · ${top.deck}${typeof top.step === "number" ? ` · ${top.step + 1}단계` : ""}` });
		card.createDiv({ cls: "mlmo-eng-front", text: top.front });
		if (!this.revealed) {
			card.createEl("p", { cls: "mlmo-muted", text: T.doEngSay });
			button(card.createDiv({ cls: "mlmo-acts" }), T.doEngShow, () => this.reveal(), "is-main mlmo-eng-show");
			return;
		}
		card.createDiv({ cls: "mlmo-eng-back", text: top.back });
		this.notes(card, top.notes);
		const acts = card.createDiv({ cls: "mlmo-acts" });
		button(acts, T.doEngNo, () => void this.answer(top, false), "mlmo-eng-no").disabled = this.busy;
		button(acts, T.doEngYes, () => void this.answer(top, true), "is-main mlmo-eng-yes").disabled = this.busy;
		const s = typeof top.step === "number" ? top.step : 0;
		card.createEl("p", { cls: "mlmo-muted", text: T.doEngLadder(s >= INTERVALS.length - 1 ? "" : String(INTERVALS[s + 1]), String(INTERVALS[Math.max(0, s - 1)])) });
	}

	// ───────────────────────── AI: 내가 쓴 문장 ─────────────────────────

	private fixLine(el: HTMLElement, f: Fix): void {
		const box = el.createDiv({ cls: `mlmo-eng-fix ${f.ok ? "is-ok" : "is-fixed"}` });
		box.createDiv({ cls: "mlmo-eng-fix-h", text: f.ok ? T.doEngOk : T.doEngFixed });
		if (!f.ok) box.createDiv({ cls: "mlmo-eng-fix-en", text: f.fixed });
		if (f.ko) box.createDiv({ cls: "mlmo-muted", text: f.ko });
		if (f.note) box.createDiv({ cls: "mlmo-eng-fix-n", text: f.note });
	}

	private async check(sentences: string[], use: string[], keep: (r: Checked[]) => void, status: HTMLElement): Promise<void> {
		if (this.asking || this.host.again()) return;
		const ac = new AbortController();
		this.asking = ac;
		status.setText(T.doEngChecking);
		try {
			const r = await checkEnglish(this.host.plugin, sentences, use, ac.signal);
			if (ac.signal.aborted || this.closed) return;
			keep(r);
			this.host.active();
		} catch (e) {
			if (!ac.signal.aborted) {
				console.error("[MyLogs] 아침 시작 영어", e);
				new Notice(T.doEngCheckFailed(e instanceof Error ? e.message : ""), 8000);
			}
		} finally {
			if (this.asking === ac) this.asking = null;
		}
		if (!this.closed) this.paint();
	}

	// ───────────────────────── 더 하기: 오늘의 패턴 ─────────────────────────

	private paintPattern(el: HTMLElement): void {
		const x = this.state()!;
		const p = patternOfDay(x.cards, x.today);
		if (!p) return void el.createEl("p", { cls: "mlmo-text", text: T.doEngNoPattern });
		const c = p.card;
		const card = el.createDiv({ cls: "mlmo-eng-card" });
		card.createDiv({ cls: "mlmo-eng-deck", text: p.done ? T.doEngPatternDone : T.doEngPatternNew });
		card.createDiv({ cls: "mlmo-eng-front is-en", text: c.back });
		card.createDiv({ cls: "mlmo-eng-mean", text: c.front });
		this.examples(card, examplesOf(c));
		this.notes(card, tipsOf(c).map((t) => `팁: ${t}`));
		if (this.host.again()) return;

		const mine = el.createDiv({ cls: "mlmo-eng-mine" });
		mine.createEl("p", { cls: "mlmo-eng-ask", text: T.doEngMine });
		const have = this.day?.mine ?? [];
		const fixes = this.day?.fixes ?? [];
		const inputs = [0, 1, 2].map((i) => {
			const row = mine.createDiv({ cls: "mlmo-eng-row" });
			const inp = row.createEl("input", { cls: "mlmo-eng-in", attr: { type: "text", lang: "en", placeholder: T.doEngMineLine(i + 1), "aria-label": T.doEngMineLine(i + 1), maxlength: "300", spellcheck: "false", autocapitalize: "sentences" } });
			inp.value = have[i] ?? "";
			const f = fixes.find((v) => v.mine === inp.value.trim() && v.mine);
			if (f) this.fixLine(row, f);
			return inp;
		});
		const keep = () => {
			const lines = inputs.map((v) => v.value);
			if (lines.join("\n") !== [0, 1, 2].map((i) => have[i] ?? "").join("\n")) this.setEng((e) => ({ ...e, mine: lines }));
		};
		inputs.forEach((inp, i) => {
			watch(inp, { typed: () => this.host.active(), left: keep });
			inp.addEventListener("keydown", (e) => {
				if (e.key !== "Enter" || e.isComposing) return;
				e.preventDefault();
				e.stopPropagation();
				(inputs[i + 1] ?? inp).focus();
				if (!inputs[i + 1]) inp.blur();
			});
		});
		const status = mine.createDiv({ cls: "mlmo-muted mlmo-eng-st", attr: { "aria-live": "polite" } });
		const acts = mine.createDiv({ cls: "mlmo-acts" });
		if (askAvailable(this.host.plugin)) {
			button(acts, T.doEngCheck, () => {
				keep();
				const lines = inputs.map((v) => v.value.trim()).filter(Boolean);
				if (!lines.length) return void status.setText(T.doEngWriteFirst);
				void this.check(lines, [c.back], (r) => this.setEng((e) => ({ ...e, fixes: r })), status);
			}, "mlmo-eng-check", "sparkles").disabled = !!this.asking;
		} else status.setText(T.doEngNoAi);
		if (!p.done) button(acts, T.doEngLearn, () => {
			keep();
			void this.run(() => learnCard(this.host.plugin, this.eng!.element, c, this.eng!.today));
		}, "is-main mlmo-eng-learn", "check").disabled = this.busy;
	}

	// ───────────────────────── 더 하기: 구동사 한 묶음 ─────────────────────────

	private paintPhrasal(el: HTMLElement): void {
		const x = this.state()!;
		const g = groupOfDay(x);
		if (!g) return void el.createEl("p", { cls: "mlmo-text", text: T.doEngNoPhrasal });
		const e = this.day;
		const checked = !!e?.checked || g.done;
		el.createDiv({ cls: "mlmo-eng-deck", text: T.doEngGroup(g.key, g.cards.length, g.done) });
		const list = el.createDiv({ cls: "mlmo-eng-group" });
		for (const c of g.cards) {
			const card = list.createDiv({ cls: "mlmo-eng-card is-small" });
			card.createDiv({ cls: "mlmo-eng-front is-en", text: c.back });
			card.createDiv({ cls: "mlmo-eng-mean", text: c.front });
			const n = feelNotes(c);
			this.notes(card, n.feel);
			this.examples(card, shownExamples(c, checked));
			if (checked) this.notes(card, n.tips.map((s) => `팁: ${s}`));
		}
		if (this.host.again()) return;
		const quiz = el.createDiv({ cls: "mlmo-eng-mine" });
		quiz.createEl("p", { cls: "mlmo-eng-ask", text: T.doEngBlanks });
		const blanks = g.cards.flatMap((c) => {
			const b = groupBlank(c);
			return b ? [{ c, ...b }] : [];
		});
		const inputs = blanks.map((b) => {
			const row = quiz.createDiv({ cls: "mlmo-eng-row" });
			row.createDiv({ cls: "mlmo-eng-blank", text: b.sentence });
			const inp = row.createEl("input", { cls: "mlmo-eng-in", attr: { type: "text", lang: "en", placeholder: T.doEngBlank, "aria-label": b.sentence, maxlength: "60", spellcheck: "false", autocapitalize: "off" } });
			inp.value = e?.blanks?.[b.c.id] ?? "";
			if (e?.checked) {
				const right = blankRight(inp.value, b.answer, b.c.back);
				row.createDiv({ cls: `mlmo-eng-fix ${right ? "is-ok" : "is-fixed"}`, text: right ? T.doEngRight : T.doEngWrong(b.answer) });
			}
			return inp;
		});
		const keep = () => {
			const v = Object.fromEntries(blanks.map((b, i) => [b.c.id, inputs[i].value]));
			if (JSON.stringify(v) !== JSON.stringify(e?.blanks ?? {})) this.setEng((d) => ({ ...d, blanks: v }));
		};
		inputs.forEach((inp, i) => {
			watch(inp, { typed: () => this.host.active(), left: keep });
			inp.addEventListener("keydown", (ev) => {
				if (ev.key !== "Enter" || ev.isComposing) return;
				ev.preventDefault();
				ev.stopPropagation();
				(inputs[i + 1] ?? inp).focus();
				if (!inputs[i + 1]) inp.blur();
			});
		});
		const acts = quiz.createDiv({ cls: "mlmo-acts" });
		if (blanks.length && !e?.checked)
			button(acts, T.doEngBlankCheck, () => {
				keep();
				this.setEng((d) => ({ ...d, checked: true }));
				this.host.active();
				this.paint();
			}, "mlmo-eng-check");
		if (!g.done) button(acts, T.doEngLearnAll(g.cards.length), () => {
			keep();
			void this.run(() => learnCards(this.host.plugin, this.eng!.element, "구동사", g.cards.map((c) => c.id), this.eng!.today));
		}, "is-main mlmo-eng-learn", "check").disabled = this.busy;
	}
}
