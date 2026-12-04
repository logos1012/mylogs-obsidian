/**
 * 영어 스튜디오 화면 (Flywheel AGENTS 「2-2」, 설계 `12 Flywheel/99 작업실/영어 스튜디오 PRD.md`).
 *   오늘     차례가 온 복습(가리고 말하기 → 펼치기 → 알았음/몰랐음) → 새 카드 3장
 *   물어보기 「영어로 뭐라고 해?」 → 고치기 → 카드로
 *   서고     묶음별 목록·찾기, 「오늘 새 카드로」
 *   퀴즈     무작위 문제, 아무것도 쓰지 않는다
 *   현황     서고 · 복습 중 · 졸업, 단계 분포
 */

import { ItemView, Modal, Notice, Platform, setIcon, type WorkspaceLeaf } from "obsidian";
import type MyLogsPlugin from "../main.ts";
import { askAvailable, askEnglish, askNotes, type AskResult } from "./ai.ts";
import { buildQuiz, DAILY_NEW, DAILY_REVIEW_CAP, DECKS, INTERVALS, isLibrary, minReviews, newCards, normalizeAnswer, reviewQueue, stats, type Card, type DeckName, type QuizQuestion } from "./model.ts";
import { addAskedCard, answerCard, deckPath, learnCard, loadEnglish, unlearnCard, type EnglishData } from "./store.ts";
import { ENGLISH_CSS } from "./style.ts";

export const VIEW_TYPE_ENGLISH = "mylogs-english-studio";
type Tab = "today" | "ask" | "library" | "quiz" | "stats";
const TABS: [Tab, string, string][] = [
	["today", "오늘", "sun"],
	["ask", "물어보기", "message-circle-question"],
	["library", "서고", "library"],
	["quiz", "퀴즈", "shuffle"],
	["stats", "현황", "bar-chart-3"],
];
const QUIZ_SIZE = 10;

interface QuizState {
	qs: QuizQuestion[];
	i: number;
	right: number;
	/** The answer given for the current question (null = not answered yet). */
	given: string | null;
	revealed: boolean;
	/** Whether the answer just given was right. */
	lastRight?: boolean;
}

export class EnglishStudioView extends ItemView {
	plugin: MyLogsPlugin;
	private d: EnglishData | null = null;
	private tab: Tab = "today";
	private revealed = false;
	private busy = false;
	private ask = { korean: "", result: null as AskResult | null, english: "", notes: "", running: null as AbortController | null, error: "" };
	private lib = { deck: "내 말" as DeckName, q: "", onlyLibrary: false };
	private quiz: QuizState | null = null;
	private styleEl: HTMLStyleElement | null = null;
	private reloadTimer: number | null = null;

	constructor(leaf: WorkspaceLeaf, plugin: MyLogsPlugin) {
		super(leaf);
		this.plugin = plugin;
	}
	getViewType(): string {
		return VIEW_TYPE_ENGLISH;
	}
	/** 「플러그인 렌더 페이지 경로 복사」: 지금 그리는 파일 (src/rendered-path.ts). */
	renderedPaths(): string[] {
		return [this.d?.element.hubPath ?? ""];
	}

	getDisplayText(): string {
		return "영어 스튜디오";
	}
	getIcon(): string {
		return "languages";
	}

	async onOpen(): Promise<void> {
		this.styleEl = document.head.createEl("style", { attr: { id: "mylogs-english-css" } });
		this.styleEl.textContent = ENGLISH_CSS;
		this.registerEvent(
			this.app.vault.on("modify", (f) => {
				if (!this.d || this.busy) return;
				const paths = DECKS.map((x) => deckPath(this.d!.element, x));
				if (!paths.includes(f.path)) return;
				if (this.reloadTimer) window.clearTimeout(this.reloadTimer);
				this.reloadTimer = window.setTimeout(() => void this.reload(false), 600);
			}),
		);
		this.registerDomEvent(this.containerEl, "keydown", (e) => this.onKey(e));
		await this.reload(true);
	}

	async onClose(): Promise<void> {
		this.ask.running?.abort();
		this.styleEl?.remove();
		if (this.reloadTimer) window.clearTimeout(this.reloadTimer);
	}

	private async reload(resetReveal: boolean): Promise<void> {
		try {
			this.d = await loadEnglish(this.plugin);
		} catch (e) {
			new Notice(`영어 스튜디오를 읽지 못했어요: ${(e as Error).message}`);
		}
		if (resetReveal) this.revealed = false;
		this.render();
	}

	/** Run a write, then read again. Errors become a notice; nothing is retried. */
	async run(fn: () => Promise<void>): Promise<void> {
		if (this.busy) return;
		this.busy = true;
		try {
			await fn();
		} catch (e) {
			new Notice((e as Error).message);
		} finally {
			this.busy = false;
		}
		this.revealed = false;
		await this.reload(false);
	}

	private render(): void {
		const root = this.contentEl;
		root.empty();
		root.addClass("mle");
		root.setAttr("tabindex", "-1");
		const d = this.d;
		const head = root.createDiv({ cls: "mle-head" });
		head.createEl("h2", { text: "영어 스튜디오" });
		if (d) {
			const min = minReviews(d.element.fields["최소"]);
			const reviewed = d.summary.known + d.summary.unknown;
			const chip = head.createDiv({ cls: `mle-chip${min !== null && reviewed >= min ? " is-ok" : ""}` });
			chip.setText(min !== null ? `오늘 복습 ${reviewed}장 · 최소 ${min}장${reviewed >= min ? " ✓" : ""}` : `오늘 복습 ${reviewed}장`);
		}
		const nav = root.createDiv({ cls: "mle-tabs" });
		for (const [t, label, icon] of TABS) {
			const b = nav.createEl("button", { cls: `mle-tab${this.tab === t ? " is-on" : ""}`, attr: { type: "button" } });
			setIcon(b.createSpan({ cls: "mle-ic" }), icon);
			b.appendText(label);
			b.addEventListener("click", () => {
				this.tab = t;
				this.revealed = false;
				this.render();
			});
		}
		const body = root.createDiv({ cls: "mle-body" });
		if (!d) {
			body.createDiv({ cls: "mle-empty", text: "Flywheel 요소 허브에 `workspace: english`가 있는 요소가 없어요. 영어 공부 허브 frontmatter에 적으면 열려요." });
			return;
		}
		if (d.missing.length) body.createDiv({ cls: "mle-warn", text: `카드 파일이 없어요: ${d.missing.map((m) => `02 산출물/${m}.md`).join(", ")}` });
		if (this.tab === "today") this.renderToday(body, d);
		else if (this.tab === "ask") this.renderAsk(body, d);
		else if (this.tab === "library") this.renderLibrary(body, d);
		else if (this.tab === "quiz") this.renderQuiz(body, d);
		else this.renderStats(body, d);
	}

	// ── 오늘 ──

	private renderToday(body: HTMLElement, d: EnglishData): void {
		const reviewed = d.summary.known + d.summary.unknown;
		const queue = reviewQueue(d.cards, d.today, reviewed);
		const due = d.cards.filter((c) => c.learned && typeof c.step === "number" && c.next && c.next <= d.today).length;
		const fresh = newCards(d.cards, d.today);
		const bar = body.createDiv({ cls: "mle-progress" });
		bar.createSpan({ text: `복습 남음 ${queue.length}장${due > queue.length ? ` (오늘 한도 ${DAILY_REVIEW_CAP}장, 나머지 ${due - queue.length}장은 내일)` : ""}` });
		bar.createSpan({ text: `새 카드 ${fresh.learned.length} / ${DAILY_NEW}` });

		if (queue.length) {
			this.reviewCard(body, queue[0], d);
			return;
		}
		if (reviewed > 0 || due === 0) body.createDiv({ cls: "mle-done", text: reviewed > 0 ? `오늘 복습 끝 — ${reviewed}장 (알았음 ${d.summary.known} · 몰랐음 ${d.summary.unknown})` : "오늘 차례가 온 복습 카드가 없어요." });
		if (fresh.candidates.length) {
			this.newCard(body, fresh.candidates[0], d, fresh.learned.length);
			return;
		}
		if (fresh.learned.length) {
			const box = body.createDiv({ cls: "mle-section" });
			box.createEl("h3", { text: `오늘 배운 카드 ${fresh.learned.length}장` });
			for (const c of fresh.learned) this.miniRow(box, c, d, fresh.learned);
			box.createDiv({ cls: "mle-muted", text: "내일 첫 복습으로 돌아와요. 더 하고 싶으면 퀴즈를 풀어 보세요." });
		}
	}

	private deckBadge(el: HTMLElement, c: Card): void {
		const b = el.createDiv({ cls: "mle-badges" });
		b.createSpan({ cls: `mle-deck d-${DECKS.indexOf(c.deck)}`, text: c.deck });
		if (c.learned) b.createSpan({ cls: "mle-step", text: c.step === "졸업" ? "졸업" : `${Number(c.step) + 1}단계 · 다음 ${INTERVALS[Number(c.step)]}일` });
		else b.createSpan({ cls: "mle-step", text: "새 카드" });
	}

	notes(el: HTMLElement, c: Card): void {
		if (!c.notes.length) return;
		const ul = el.createEl("ul", { cls: "mle-notes" });
		for (const n of c.notes) ul.createEl("li", { text: n });
	}

	private reviewCard(body: HTMLElement, c: Card, d: EnglishData): void {
		const card = body.createDiv({ cls: "mle-card" });
		this.deckBadge(card, c);
		card.createDiv({ cls: "mle-front", text: c.front });
		if (!this.revealed) {
			card.createDiv({ cls: "mle-hint", text: "영어로 소리 내 말해 본 뒤 펼쳐요." });
			const b = card.createEl("button", { cls: "mod-cta mle-big", text: "정답 보기", attr: { type: "button" } });
			if (!Platform.isMobile) b.appendText("  (Space)");
			b.addEventListener("click", () => {
				this.revealed = true;
				this.render();
			});
			return;
		}
		card.createDiv({ cls: "mle-back", text: c.back });
		this.notes(card, c);
		const row = card.createDiv({ cls: "mle-answer" });
		const no = row.createEl("button", { cls: "mle-no", attr: { type: "button" } });
		no.setText(`몰랐음${Platform.isMobile ? "" : "  (1)"}`);
		const yes = row.createEl("button", { cls: "mle-yes mod-cta", attr: { type: "button" } });
		yes.setText(`알았음${Platform.isMobile ? "" : "  (2)"}`);
		no.addEventListener("click", () => void this.answer(c, false, d));
		yes.addEventListener("click", () => void this.answer(c, true, d));
		const s = typeof c.step === "number" ? c.step : 0;
		row.createDiv({ cls: "mle-muted mle-ladder", text: `알았음 → ${s >= 5 ? "졸업" : `${INTERVALS[s + 1]}일 뒤`} · 몰랐음 → ${INTERVALS[Math.max(0, s - 1)]}일 뒤` });
	}

	private async answer(c: Card, known: boolean, d: EnglishData): Promise<void> {
		const newToday = d.cards.filter((x) => x.learned === d.today).length;
		await this.run(async () => {
			const r = await answerCard(this.plugin, d.element, c, known, newToday, d.today);
			if (r.checked) new Notice(`영어 공부 오늘 수행 ✓ (복습 ${r.reviewed}장)`);
		});
	}

	private newCard(body: HTMLElement, c: Card, d: EnglishData, done: number): void {
		const card = body.createDiv({ cls: "mle-card is-new" });
		card.createDiv({ cls: "mle-kicker", text: `새 카드 ${done + 1} / ${DAILY_NEW}` });
		this.deckBadge(card, c);
		card.createDiv({ cls: "mle-front", text: c.front });
		card.createDiv({ cls: "mle-back", text: c.back });
		this.notes(card, c);
		const row = card.createDiv({ cls: "mle-answer" });
		const b = row.createEl("button", { cls: "mod-cta mle-big", text: "익혔어요 — 복습에 넣기", attr: { type: "button" } });
		b.addEventListener("click", () => void this.run(() => learnCard(this.plugin, d.element, c, d.today)));
		row.createDiv({ cls: "mle-muted", text: "넣으면 내일 첫 복습으로 돌아와요. 다른 카드는 「서고」에서 골라 「오늘 새 카드로」." });
	}

	/** One row of a card list. Clicking the text opens the card as a popup (←/→ walk through `list`). */
	private miniRow(el: HTMLElement, c: Card, d: EnglishData, list: Card[] = [c]): void {
		const r = el.createDiv({ cls: "mle-row" });
		const t = r.createDiv({ cls: "mle-row-t", attr: { role: "button", tabindex: "0", "aria-label": `카드 열기: ${c.front}` } });
		t.createDiv({ cls: "mle-row-front", text: c.front });
		t.createDiv({ cls: "mle-row-back", text: c.back });
		const open = () => new CardModal(this, list, Math.max(0, list.indexOf(c)), d).open();
		t.addEventListener("click", open);
		t.addEventListener("keydown", (e) => {
			if (e.key === "Enter" || e.key === " ") {
				e.preventDefault();
				open();
			}
		});
		const s = r.createDiv({ cls: "mle-row-s" });
		s.createSpan({ cls: `mle-deck d-${DECKS.indexOf(c.deck)}`, text: c.deck });
		if (isLibrary(c)) {
			s.createSpan({ cls: "mle-step", text: "서고" });
			const b = s.createEl("button", { cls: "mle-mini", text: "오늘 새 카드로", attr: { type: "button" } });
			b.addEventListener("click", () => void this.run(() => learnCard(this.plugin, d.element, c, d.today)));
		} else if (c.step === "졸업") s.createSpan({ cls: "mle-step is-grad", text: "졸업" });
		else {
			s.createSpan({ cls: "mle-step", text: `${Number(c.step) + 1}단계 · ${c.next ?? ""}` });
			if (c.learned === d.today && c.step === 0) {
				const u = s.createEl("button", { cls: "mle-mini", text: "서고로 되돌리기", attr: { type: "button" } });
				u.addEventListener("click", () => void this.run(() => unlearnCard(this.plugin, d.element, c)));
			}
		}
	}

	private onKey(e: KeyboardEvent): void {
		if (this.tab !== "today" || !this.d || this.busy) return;
		if ((e.target as HTMLElement)?.closest("input, textarea")) return;
		const reviewed = this.d.summary.known + this.d.summary.unknown;
		const top = reviewQueue(this.d.cards, this.d.today, reviewed)[0];
		if (!top) return;
		if (e.key === " " && !this.revealed) {
			e.preventDefault();
			this.revealed = true;
			this.render();
		} else if (this.revealed && (e.key === "1" || e.key === "2")) {
			e.preventDefault();
			void this.answer(top, e.key === "2", this.d);
		}
	}

	// ── 물어보기 ──

	private renderAsk(body: HTMLElement, d: EnglishData): void {
		const box = body.createDiv({ cls: "mle-section" });
		box.createEl("h3", { text: "영어로 뭐라고 해?" });
		if (!askAvailable(this.plugin)) box.createDiv({ cls: "mle-warn", text: "AI는 데스크톱 앱에서만 쓸 수 있어요. 모바일에서는 루미에게 물어도 돼요." });
		const ta = box.createEl("textarea", { cls: "mle-input", attr: { rows: "3", placeholder: "하고 싶은 말을 한국어로 적어요. 예: 발제문은 내일 마무리할게" } });
		ta.value = this.ask.korean;
		ta.addEventListener("input", () => (this.ask.korean = ta.value));
		ta.addEventListener("keydown", (e) => {
			if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) void this.doAsk(d);
		});
		const row = box.createDiv({ cls: "mle-answer" });
		const go = row.createEl("button", { cls: "mod-cta", text: this.ask.running ? "만드는 중…" : "영어로", attr: { type: "button" } });
		go.disabled = !!this.ask.running || !askAvailable(this.plugin);
		go.addEventListener("click", () => void this.doAsk(d));
		if (this.ask.running) {
			const stop = row.createEl("button", { text: "멈추기", attr: { type: "button" } });
			stop.addEventListener("click", () => this.ask.running?.abort());
		}
		if (this.ask.error) box.createDiv({ cls: "mle-warn", text: this.ask.error });

		const r = this.ask.result;
		if (r) {
			const res = body.createDiv({ cls: "mle-card" });
			res.createDiv({ cls: "mle-front", text: this.ask.korean.trim() });
			const en = res.createEl("textarea", { cls: "mle-input mle-back-edit", attr: { rows: "2" } });
			en.value = this.ask.english;
			en.addEventListener("input", () => (this.ask.english = en.value));
			res.createDiv({ cls: "mle-label", text: "카드 아래 메모 (한 줄에 하나, 고쳐도 돼요)" });
			const nt = res.createEl("textarea", { cls: "mle-input", attr: { rows: String(Math.max(3, this.ask.notes.split("\n").length)) } });
			nt.value = this.ask.notes;
			nt.addEventListener("input", () => (this.ask.notes = nt.value));
			const act = res.createDiv({ cls: "mle-answer" });
			const add = act.createEl("button", { cls: "mod-cta mle-big", text: "카드로", attr: { type: "button" } });
			add.addEventListener("click", () =>
				void this.run(async () => {
					const id = await addAskedCard(this.plugin, d.element, this.ask.korean, this.ask.english, this.ask.notes.split("\n"), d.today);
					new Notice(`「내 말」에 카드를 넣었어요 (${id}). 내일 첫 복습이에요.`);
					this.ask = { korean: "", result: null, english: "", notes: "", running: null, error: "" };
				}),
			);
			const again = act.createEl("button", { text: "다시 만들기", attr: { type: "button" } });
			again.addEventListener("click", () => void this.doAsk(d));
			act.createDiv({ cls: "mle-muted", text: "한국어는 적은 그대로 카드 앞면이 돼요." });
		}

		const asked = d.cards.filter((c) => c.from === "물어보기").sort((a, b) => b.id.localeCompare(a.id, undefined, { numeric: true })).slice(0, 10);
		if (asked.length) {
			const list = body.createDiv({ cls: "mle-section" });
			list.createEl("h3", { text: "최근에 물어본 것" });
			for (const c of asked) this.miniRow(list, c, d, asked);
		}
	}

	private async doAsk(d: EnglishData): Promise<void> {
		const korean = this.ask.korean.trim();
		if (!korean || this.ask.running) return;
		const ctl = new AbortController();
		this.ask.running = ctl;
		this.ask.error = "";
		this.render();
		try {
			const patterns = d.cards.filter((c) => c.deck === "패턴");
			const r = await askEnglish(this.plugin, korean, patterns, ctl.signal);
			const pat = r.pattern ? patterns.find((p) => p.id === r.pattern)?.back : undefined;
			this.ask.result = r;
			this.ask.english = r.english;
			this.ask.notes = askNotes(r, pat).join("\n");
		} catch (e) {
			this.ask.error = (e as Error).message;
		} finally {
			this.ask.running = null;
		}
		this.render();
	}

	// ── 서고 ──

	private renderLibrary(body: HTMLElement, d: EnglishData): void {
		const bar = body.createDiv({ cls: "mle-filter" });
		for (const deck of DECKS) {
			const n = d.cards.filter((c) => c.deck === deck).length;
			const b = bar.createEl("button", { cls: `mle-pill${this.lib.deck === deck ? " is-on" : ""}`, text: `${deck} ${n}`, attr: { type: "button" } });
			b.addEventListener("click", () => {
				this.lib.deck = deck;
				this.render();
			});
		}
		const only = bar.createEl("label", { cls: "mle-check" });
		const cb = only.createEl("input", { attr: { type: "checkbox" } });
		cb.checked = this.lib.onlyLibrary;
		only.appendText(" 서고만");
		cb.addEventListener("change", () => {
			this.lib.onlyLibrary = cb.checked;
			this.render();
		});
		const q = body.createEl("input", { cls: "mle-search", attr: { type: "search", placeholder: "찾기 (한국어 · 영어 · 메모)" } });
		q.value = this.lib.q;
		q.addEventListener("input", () => {
			this.lib.q = q.value;
			window.clearTimeout(this.searchTimer);
			this.searchTimer = window.setTimeout(() => {
				const pos = q.selectionStart;
				this.render();
				const again = this.contentEl.querySelector<HTMLInputElement>(".mle-search");
				again?.focus();
				if (again && pos !== null) again.setSelectionRange(pos, pos);
			}, 250);
		});
		const needle = this.lib.q.trim().toLowerCase();
		const list = d.cards.filter((c) => c.deck === this.lib.deck && (!this.lib.onlyLibrary || isLibrary(c)) && (!needle || [c.front, c.back, ...c.notes].join(" ").toLowerCase().includes(needle)));
		const box = body.createDiv({ cls: "mle-list" });
		const MAX = 150;
		let section = "";
		for (const c of list.slice(0, MAX)) {
			if (c.section !== section) {
				section = c.section;
				if (section) box.createDiv({ cls: "mle-sec-h", text: section });
			}
			this.miniRow(box, c, d, list);
		}
		if (list.length > MAX) box.createDiv({ cls: "mle-muted", text: `${list.length}장 중 ${MAX}장만 보여요. 찾기로 좁혀 보세요.` });
		if (!list.length) box.createDiv({ cls: "mle-empty", text: "맞는 카드가 없어요." });
	}
	private searchTimer = 0;

	// ── 퀴즈 ──

	private renderQuiz(body: HTMLElement, d: EnglishData): void {
		const q = this.quiz;
		if (!q || !q.qs.length) {
			const box = body.createDiv({ cls: "mle-section mle-center" });
			box.createEl("h3", { text: "퀴즈" });
			const studied = d.cards.filter((c) => !isLibrary(c)).length;
			box.createDiv({ cls: "mle-muted", text: `배운 카드 ${studied}장에서 무작위로 내요${studied < QUIZ_SIZE ? ". 아직 적어서 서고 카드로 채워요" : ""}. 복습 일정·기록에는 아무것도 남지 않아요.` });
			const b = box.createEl("button", { cls: "mod-cta mle-big", text: `${QUIZ_SIZE}문제 시작`, attr: { type: "button" } });
			b.addEventListener("click", () => this.startQuiz(d, QUIZ_SIZE));
			return;
		}
		if (q.i >= q.qs.length) {
			const box = body.createDiv({ cls: "mle-section mle-center" });
			box.createDiv({ cls: "mle-score", text: `${q.right} / ${q.qs.length}` });
			const row = box.createDiv({ cls: "mle-answer mle-center" });
			const more = row.createEl("button", { cls: "mod-cta", text: `${QUIZ_SIZE}문제 더`, attr: { type: "button" } });
			more.addEventListener("click", () => this.startQuiz(d, QUIZ_SIZE));
			const one = row.createEl("button", { text: "한 문제 더", attr: { type: "button" } });
			one.addEventListener("click", () => this.startQuiz(d, 1));
			return;
		}
		const cur = q.qs[q.i];
		const c = cur.card;
		const card = body.createDiv({ cls: "mle-card" });
		card.createDiv({ cls: "mle-kicker", text: `${q.i + 1} / ${q.qs.length} · ${cur.kind === "speak" ? "말해 보기" : cur.kind === "choice" ? "고르기" : "빈칸"}` });
		this.deckBadge(card, c);
		card.createDiv({ cls: "mle-front", text: c.front });
		const answered = q.given !== null || q.revealed;

		if (cur.kind === "speak") {
			if (!q.revealed) {
				card.createDiv({ cls: "mle-hint", text: "영어로 말해 보고 펼쳐요." });
				const b = card.createEl("button", { cls: "mod-cta mle-big", text: "정답 보기", attr: { type: "button" } });
				b.addEventListener("click", () => {
					q.revealed = true;
					this.render();
				});
			} else if (q.given === null) {
				this.correctBox(card, c, null);
				const row = card.createDiv({ cls: "mle-answer" });
				const no = row.createEl("button", { cls: "mle-no", text: "못 했어요", attr: { type: "button" } });
				const yes = row.createEl("button", { cls: "mle-yes mod-cta", text: "맞았어요", attr: { type: "button" } });
				no.addEventListener("click", () => this.grade(false, "x"));
				yes.addEventListener("click", () => this.grade(true, "o"));
			}
		} else if (cur.kind === "choice") {
			const opts = card.createDiv({ cls: "mle-options" });
			for (const o of cur.options ?? []) {
				const isRight = o === c.back;
				const cls = !answered ? "" : isRight ? " is-right" : o === q.given ? " is-wrong" : " is-dim";
				const b = opts.createEl("button", { cls: `mle-option${cls}`, text: o, attr: { type: "button" } });
				b.disabled = answered;
				b.addEventListener("click", () => this.grade(isRight, o));
			}
		} else {
			card.createDiv({ cls: "mle-sentence", text: cur.sentence ?? "" });
			if (!answered) {
				const inp = card.createEl("input", { cls: "mle-search", attr: { type: "text", placeholder: "빈칸에 들어갈 말 (Enter)" } });
				window.setTimeout(() => inp.focus(), 0);
				const submit = () => this.grade(normalizeAnswer(inp.value) === normalizeAnswer(cur.answer ?? ""), inp.value.trim() || "(빈칸)");
				inp.addEventListener("keydown", (e) => {
					if (e.key === "Enter" && !e.isComposing) submit();
				});
				const row = card.createDiv({ cls: "mle-answer" });
				const b = row.createEl("button", { cls: "mod-cta", text: "확인", attr: { type: "button" } });
				b.addEventListener("click", submit);
				const skip = row.createEl("button", { text: "모르겠어요", attr: { type: "button" } });
				skip.addEventListener("click", () => this.grade(false, "(모름)"));
			}
		}

		if (q.given !== null) {
			const right = q.lastRight;
			const verdict = card.createDiv({ cls: `mle-verdict ${right ? "is-right" : "is-wrong"}`, text: right ? "정답!" : "틀렸어요" });
			if (!right && cur.kind === "blank") {
				const pair = card.createDiv({ cls: "mle-pair" });
				pair.createDiv({ cls: "mle-given", text: `내 답: ${q.given}` });
				pair.createDiv({ cls: "mle-right", text: `정답: ${cur.answer}` });
			}
			if (cur.kind !== "speak") this.correctBox(card, c, cur.kind === "blank" ? cur.answer ?? null : null);
			verdict.setAttr("role", "status");
			const row = card.createDiv({ cls: "mle-answer" });
			const next = row.createEl("button", { cls: "mod-cta mle-big", text: q.i + 1 >= q.qs.length ? "결과 보기" : "다음 문제", attr: { type: "button" } });
			next.addEventListener("click", () => {
				q.i++;
				q.given = null;
				q.revealed = false;
				this.render();
			});
			window.setTimeout(() => next.focus(), 0);
		}
	}

	/** The right answer, large, with the card's notes under it. */
	private correctBox(el: HTMLElement, c: Card, phrase: string | null): void {
		const box = el.createDiv({ cls: "mle-correct" });
		box.createDiv({ cls: "mle-label", text: "정답" });
		if (phrase) box.createDiv({ cls: "mle-back mle-phrase", text: phrase });
		box.createDiv({ cls: "mle-back", text: c.back });
		this.notes(box, c);
	}

	private startQuiz(d: EnglishData, n: number): void {
		this.quiz = { qs: buildQuiz(d.cards, n, Math.random), i: 0, right: 0, given: null, revealed: false };
		this.render();
	}

	private grade(right: boolean, given: string): void {
		const q = this.quiz;
		if (!q || q.given !== null) return;
		q.given = given;
		q.lastRight = right;
		if (right) q.right++;
		this.render();
	}

	// ── 현황 ──

	private renderStats(body: HTMLElement, d: EnglishData): void {
		const s = stats(d.cards, d.today);
		const grid = body.createDiv({ cls: "mle-stats" });
		for (const [label, n] of [["서고", s.library], ["복습 중", s.studying], ["졸업", s.graduated], ["오늘 차례", s.due]] as [string, number][]) {
			const t = grid.createDiv({ cls: "mle-stat" });
			t.createDiv({ cls: "mle-stat-n", text: String(n) });
			t.createDiv({ cls: "mle-stat-l", text: label });
		}
		const ladder = body.createDiv({ cls: "mle-section" });
		ladder.createEl("h3", { text: "단계 (다음 복습까지)" });
		const max = Math.max(1, ...s.byStep);
		s.byStep.forEach((n, i) => {
			const r = ladder.createDiv({ cls: "mle-bar-row" });
			r.createSpan({ cls: "mle-bar-l", text: `${i + 1}단계 · ${INTERVALS[i]}일` });
			const b = r.createDiv({ cls: "mle-bar" });
			b.createDiv({ cls: "mle-bar-fill" }).style.width = `${(n / max) * 100}%`;
			r.createSpan({ cls: "mle-bar-n", text: String(n) });
		});
		const decks = body.createDiv({ cls: "mle-section" });
		decks.createEl("h3", { text: "묶음" });
		for (const deck of DECKS) {
			const cs = d.cards.filter((c) => c.deck === deck);
			const x = stats(cs, d.today);
			decks.createDiv({ cls: "mle-row-back", text: `${deck} — ${cs.length}장 · 서고 ${x.library} · 복습 중 ${x.studying} · 졸업 ${x.graduated}` });
		}
		body.createDiv({ cls: "mle-muted", text: "알았음이면 한 단계 위로, 몰랐음이면 한 단계 아래로. 6단계(60일)에서 알았음이면 졸업." });
	}
}

/** A card as a popup (서고 · 목록): read it whole before studying it. Nothing is written by reading. */
class CardModal extends Modal {
	constructor(private view: EnglishStudioView, private list: Card[], private i: number, private d: EnglishData) {
		super(view.app);
	}

	onOpen(): void {
		this.modalEl.addClass("mle-modal");
		this.scope.register([], "ArrowLeft", () => (this.go(-1), false));
		this.scope.register([], "ArrowRight", () => (this.go(1), false));
		this.draw();
	}

	onClose(): void {
		this.contentEl.empty();
	}

	private go(step: number): void {
		const n = this.i + step;
		if (n < 0 || n >= this.list.length) return;
		this.i = n;
		this.draw();
	}

	private draw(): void {
		const c = this.list[this.i];
		const el = this.contentEl;
		el.empty();
		const card = el.createDiv({ cls: "mle-card mle-pop" });
		const top = card.createDiv({ cls: "mle-pop-top" });
		const b = top.createDiv({ cls: "mle-badges" });
		b.createSpan({ cls: `mle-deck d-${DECKS.indexOf(c.deck)}`, text: c.deck });
		b.createSpan({ cls: `mle-step${c.step === "졸업" ? " is-grad" : ""}`, text: isLibrary(c) ? "서고" : c.step === "졸업" ? "졸업" : `${Number(c.step) + 1}단계 · 다음 ${c.next ?? ""}` });
		if (c.section) top.createDiv({ cls: "mle-pop-sec", text: c.section });
		card.createDiv({ cls: "mle-front", text: c.front });
		card.createDiv({ cls: "mle-divider" });
		card.createDiv({ cls: "mle-back", text: c.back });
		this.view.notes(card, c);
		if (c.sectionNotes.length) {
			const q = card.createDiv({ cls: "mle-quote" });
			for (const n of c.sectionNotes) q.createDiv({ text: n });
		}
		card.createDiv({ cls: "mle-muted mle-pop-meta", text: [c.from ? `출처 ${c.from}` : "", c.learned ? `배운 날 ${c.learned}` : "", c.id].filter(Boolean).join(" · ") });

		const foot = el.createDiv({ cls: "mle-pop-foot" });
		const prev = foot.createEl("button", { cls: "mle-nav", attr: { type: "button", "aria-label": "이전 카드" } });
		setIcon(prev, "chevron-left");
		prev.disabled = this.i === 0;
		prev.addEventListener("click", () => this.go(-1));
		foot.createSpan({ cls: "mle-muted", text: `${this.i + 1} / ${this.list.length}` });
		const next = foot.createEl("button", { cls: "mle-nav", attr: { type: "button", "aria-label": "다음 카드" } });
		setIcon(next, "chevron-right");
		next.disabled = this.i >= this.list.length - 1;
		next.addEventListener("click", () => this.go(1));
		foot.createDiv({ cls: "mle-grow" });
		const act = (text: string, fn: () => Promise<void>, cta = false) => {
			const a = foot.createEl("button", { cls: cta ? "mod-cta" : "", text, attr: { type: "button" } });
			a.addEventListener("click", () => {
				this.close();
				void this.view.run(fn);
			});
		};
		if (isLibrary(c)) act("오늘 새 카드로", () => learnCard(this.view.plugin, this.d.element, c, this.d.today), true);
		else if (c.learned === this.d.today && c.step === 0) act("서고로 되돌리기", () => unlearnCard(this.view.plugin, this.d.element, c));
	}
}

export async function activateEnglish(plugin: MyLogsPlugin, from?: WorkspaceLeaf): Promise<void> {
	const ws = plugin.app.workspace;
	let leaf = ws.getLeavesOfType(VIEW_TYPE_ENGLISH)[0];
	if (!leaf) {
		leaf = from ?? ws.getLeaf("tab");
		await leaf.setViewState({ type: VIEW_TYPE_ENGLISH, active: true });
	}
	await ws.revealLeaf(leaf);
}
