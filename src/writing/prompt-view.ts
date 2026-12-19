/**
 * 글쓰기 서재 「주제」 — 하루 한 주제를 받고, 정해진 시간 동안 준비하고, 정해진 시간 동안 쓴다.
 *
 *   받음     오늘의 주제(내장 생성기 또는 AI 대기 주제). 하루 한 번 「다른 주제」.
 *   준비     타이머(기본 10분) + 갈래별 생각 질문 · 개요 (99 작업실/주제 기록.md에 그대로 저장)
 *   쓰기     타이머(기본 40분). 새 글(`prompt:` frontmatter)이 열리고, 글 위에 주제 · 남은 시간 · 준비 메모
 *   끝       준비 n분 · 쓰기 n분 · n자
 *
 * Time limits are soft: when time is up a bell rings and the clock turns red, counting the overtime.
 */

import { Menu, moment, Notice, setIcon, type App, type TFile } from "obsidian";
import type MyLogsPlugin from "../main.ts";
import type { FlywheelElement } from "../flywheel/model.ts";
import { askForm, confirmDelete } from "../ui/modals.ts";
import { tip } from "../ui/tip.ts";
import { BANK_SIZE, GENRE_DEFS, OUTLINE_LABEL } from "./prompt-bank.ts";
import { canSwap, clock, dayState, findDay, type PromptDay, type PromptNote, type PromptRecord, recentTopics, secondsLeft, spanMin, streak } from "./prompt-model.ts";
import { addQueue, dropQueued, ensureDay, finishDay, loadRecord, pieceOf, recordPath, saveNotes, setTimes, startPrep, startWriting, swapDay } from "./prompt-store.ts";
import { aiAvailable, makeAiTopics } from "./prompt-ai.ts";
import { fmtNum, type Piece, WEEKDAYS_KO } from "./model.ts";
import { ensureFonts } from "./scene.ts";

export interface PromptsHost {
	app: App;
	plugin: MyLogsPlugin;
	element(): FlywheelElement | null;
	pieces(): Piece[];
	openPiece(path: string): Promise<void>;
	/** Re-render whatever shows the panel (the 서재 body, the write banner). */
	rerender(): void;
}

const today = () => moment().format("YYYY-MM-DD");
const SAVE_MS = 700;

/** A short two-note bell (no files). */
function bell(): void {
	try {
		const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
		if (!Ctx) return;
		const ctx = new Ctx();
		const t0 = ctx.currentTime;
		for (const [f, at] of [
			[880, 0],
			[1320, 0.18],
		] as const) {
			const o = ctx.createOscillator();
			const g = ctx.createGain();
			o.type = "sine";
			o.frequency.value = f;
			g.gain.setValueAtTime(0.0001, t0 + at);
			g.gain.exponentialRampToValueAtTime(0.25, t0 + at + 0.02);
			g.gain.exponentialRampToValueAtTime(0.0001, t0 + at + 1.6);
			o.connect(g).connect(ctx.destination);
			o.start(t0 + at);
			o.stop(t0 + at + 1.7);
		}
		window.setTimeout(() => void ctx.close(), 2200);
	} catch {
		/* no sound */
	}
}

export class PromptsPanel {
	rec: PromptRecord | null = null;
	private date = today();
	private loading: Promise<void> | null = null;
	private saveTimer: number | null = null;
	private pendingNotes: { date: string; notes: PromptNote[] } | null = null;
	/** Our own writes: a `modify` of the record before this time is ours. */
	ownUntil = 0;
	private aiBusy = false;
	private open = new Set<string>();
	/** Last seconds-left seen per timer, to ring once when it crosses zero. */
	private lastLeft = new Map<string, number>();

	constructor(private readonly h: PromptsHost) {}

	private get e(): FlywheelElement | null {
		return this.h.element();
	}

	/** Load the record and make sure today has its topic. */
	async load(): Promise<void> {
		if (this.loading) return this.loading;
		this.loading = (async () => {
			const e = this.e;
			if (!e) return;
			this.date = today();
			try {
				this.mark();
				this.rec = await ensureDay(this.h.app, e, this.date);
			} catch (err) {
				new Notice(`오늘 주제를 정하지 못했어요: ${(err as Error).message}`);
				this.rec = await loadRecord(this.h.app, e).catch(() => null);
			}
		})().finally(() => (this.loading = null));
		return this.loading;
	}

	/** Read the record without giving today's topic (the write screen's banner). */
	async peek(): Promise<void> {
		const e = this.e;
		if (!e) return;
		this.rec = await loadRecord(this.h.app, e).catch(() => this.rec);
	}

	/** Re-read after the file changed elsewhere. */
	async reread(): Promise<void> {
		const e = this.e;
		if (!e) return;
		this.rec = await loadRecord(this.h.app, e);
	}

	isRecord(path: string): boolean {
		const e = this.e;
		return !!e && path === recordPath(e);
	}

	private mark(): void {
		this.ownUntil = Date.now() + 2500;
	}

	private async run(fn: () => Promise<PromptRecord | void>, fail: string): Promise<void> {
		try {
			this.mark();
			const r = await fn();
			if (r) this.rec = r;
			else await this.reread();
		} catch (err) {
			new Notice(`${fail}: ${(err as Error).message}`);
		}
		this.h.rerender();
	}

	async flushNotes(): Promise<void> {
		if (this.saveTimer) window.clearTimeout(this.saveTimer);
		this.saveTimer = null;
		const p = this.pendingNotes;
		const e = this.e;
		this.pendingNotes = null;
		if (!p || !e) return;
		this.mark();
		try {
			this.rec = await saveNotes(this.h.app, e, p.date, p.notes);
		} catch (err) {
			new Notice(`준비 메모를 저장하지 못했어요: ${(err as Error).message}`);
		}
	}

	dispose(): void {
		void this.flushNotes();
	}

	// ─────────── 1-second tick ───────────

	tick(root: HTMLElement): void {
		if (today() !== this.date && this.rec) {
			void this.load().then(() => this.h.rerender());
			return;
		}
		const now = Date.now();
		root.querySelectorAll<HTMLElement>("[data-mlw-timer]").forEach((el) => {
			const start = el.dataset.start ?? "";
			const limit = Number(el.dataset.limit ?? "0");
			const key = el.dataset.mlwTimer ?? "";
			const left = secondsLeft(start, limit, now);
			el.setText(clock(left));
			el.toggleClass("is-over", left < 0);
			el.toggleClass("is-near", left >= 0 && left <= 60);
			const prev = this.lastLeft.get(key);
			if (prev !== undefined && prev > 0 && left <= 0) {
				bell();
				new Notice(key.endsWith(":prep") ? "준비 시간이 끝났어요. 이제 써 볼까요?" : "쓰기 시간이 끝났어요. 마무리해 주세요.");
			}
			this.lastLeft.set(key, left);
		});
	}

	// ─────────── library tab ───────────

	render(body: HTMLElement): void {
		const e = this.e;
		const rec = this.rec;
		if (!e) return;
		if (!rec) {
			body.createDiv({ cls: "mlw-empty", text: "오늘 주제를 준비하는 중…" });
			void this.load().then(() => this.h.rerender());
			return;
		}
		ensureFonts(body.ownerDocument);
		const d = findDay(rec, this.date);
		const wrap = body.createDiv({ cls: "mlwp" });
		if (d) this.renderToday(wrap, rec, d);
		this.renderInfo(wrap, rec);
		this.renderQueue(wrap, rec);
		this.renderPast(wrap, rec);
	}

	private piecePath(d: PromptDay): TFile | null {
		const e = this.e;
		if (!e) return null;
		const f = pieceOf(this.h.app, e, d);
		if (f) return f;
		// The link broke (renamed elsewhere): the piece still says which day it answered.
		const p = this.h.pieces().find((x) => x.prompt === d.topic && x.date === d.date);
		const g = p ? this.h.app.vault.getFileByPath(p.path) : null;
		return g ?? null;
	}

	private renderToday(wrap: HTMLElement, rec: PromptRecord, d: PromptDay): void {
		const g = GENRE_DEFS[d.genre];
		const st = dayState(d);
		const card = wrap.createDiv({ cls: `mlwp-today is-${st}` });
		const top = card.createDiv({ cls: "mlwp-top" });
		const m = moment(d.date, "YYYY-MM-DD");
		top.createSpan({ cls: "mlwp-date", text: `오늘의 주제 · ${m.format("M월 D일")} ${WEEKDAYS_KO[m.day()]}요일` });
		top.createSpan({ cls: "mlwp-genre", text: g.label });
		if (d.source === "ai") top.createSpan({ cls: "mlwp-src", text: "AI" });
		card.createDiv({ cls: "mlwp-topic", text: d.topic });
		card.createDiv({ cls: "mlwp-hint", text: g.hint });
		if (d.swapped) card.createDiv({ cls: "mlwp-swapped", text: `바꾸기 전: ${d.swapped}` });

		const acts = card.createDiv({ cls: "mlwp-acts" });
		const btn = (text: string, icon: string, cta: boolean, fn: () => void, tipText?: string) => {
			const b = acts.createEl("button", { cls: cta ? "mod-cta" : "", attr: { type: "button" } });
			setIcon(b.createSpan({ cls: "mlw-ic" }), icon);
			b.appendText(text);
			b.addEventListener("click", fn);
			if (tipText) tip(b, tipText);
			return b;
		};
		const e = this.e!;
		const app = this.h.app;
		const swap = async () => {
			await this.flushNotes();
			const hasNotes = (findDay(this.rec ?? rec, d.date) ?? d).notes.some((n) => n.text.trim());
			if (hasNotes) {
				const ans = await confirmDelete(app, { title: "다른 주제로 바꾸기", removes: ["지금까지 쓴 준비 메모"], footer: "주제는 오늘 한 번만 바꿀 수 있어요.", cta: "바꾸기" });
				if (ans !== "delete") return;
			}
			void this.run(() => swapDay(app, e, d.date), "주제를 바꾸지 못했어요");
		};
		const write = async () => {
			await this.flushNotes();
			try {
				this.mark();
				const path = await startWriting(app, e, d.date);
				await this.reread();
				await this.h.openPiece(path);
			} catch (err) {
				new Notice(`글을 열지 못했어요: ${(err as Error).message}`);
			}
		};

		if (st === "given") {
			btn(`준비 시작 · ${rec.prepMin}분`, "timer", true, () => void this.run(() => startPrep(app, e, d.date), "준비를 시작하지 못했어요"), "생각 질문에 답하고 개요를 잡아요");
			btn("준비 없이 쓰기", "pen-line", false, () => void write(), `바로 ${rec.writeMin}분 쓰기를 시작해요`);
			if (canSwap(d)) btn("다른 주제 (오늘 한 번)", "shuffle", false, () => void swap());
			return;
		}
		if (st === "prep") {
			const t = card.createDiv({ cls: "mlwp-timer-row" });
			t.createSpan({ cls: "mlwp-timer-label", text: "준비" });
			const clk = t.createSpan({ cls: "mlwp-clock", attr: { "data-mlw-timer": `${d.date}:prep`, "data-start": d.prepStart, "data-limit": String(rec.prepMin) } });
			clk.setText(clock(secondsLeft(d.prepStart, rec.prepMin, Date.now())));
			this.renderPrepForm(card, d);
			card.appendChild(acts);
			btn(`쓰기 시작 · ${rec.writeMin}분`, "pen-line", true, () => void write());
			if (canSwap(d)) btn("다른 주제 (오늘 한 번)", "shuffle", false, () => void swap());
			return;
		}
		const file = this.piecePath(d);
		const piece = file ? this.h.pieces().find((p) => p.path === file.path) : undefined;
		if (st === "writing") {
			const t = card.createDiv({ cls: "mlwp-timer-row" });
			t.createSpan({ cls: "mlwp-timer-label", text: "쓰는 중" });
			const clk = t.createSpan({ cls: "mlwp-clock", attr: { "data-mlw-timer": `${d.date}:write`, "data-start": d.writeStart, "data-limit": String(rec.writeMin) } });
			clk.setText(clock(secondsLeft(d.writeStart, rec.writeMin, Date.now())));
			if (piece) t.createSpan({ cls: "mlwp-chars", text: `${fmtNum(piece.chars)}자` });
			card.appendChild(acts);
			btn("이어 쓰기", "pen-line", true, () => void write());
			btn("끝내기", "check", false, () => void this.run(() => finishDay(app, e, d.date), "끝내지 못했어요"));
		} else {
			const parts: string[] = [];
			const pm = spanMin(d.prepStart, d.writeStart);
			const wm = spanMin(d.writeStart, d.done);
			if (pm !== null) parts.push(`준비 ${pm}분`);
			if (wm !== null) parts.push(`쓰기 ${wm}분`);
			if (piece) parts.push(`${fmtNum(piece.chars)}자`);
			card.createDiv({ cls: "mlwp-done", text: `다 썼어요${parts.length ? ` · ${parts.join(" · ")}` : ""}` });
			card.appendChild(acts);
			if (file) btn("글 열기", "file-text", true, () => void this.h.openPiece(file.path));
			card.createDiv({ cls: "mlwp-faint", text: "내일 새 주제가 와요." });
		}
		if (d.notes.some((n) => n.text.trim())) this.renderNotesView(card, d, true);
	}

	private renderPrepForm(card: HTMLElement, d: PromptDay): void {
		const g = GENRE_DEFS[d.genre];
		const form = card.createDiv({ cls: "mlwp-prep" });
		const labels = [...g.prep.map((q) => q.label), OUTLINE_LABEL];
		const asks = new Map(g.prep.map((q) => [q.label, q.ask]));
		asks.set(OUTLINE_LABEL, "쓸 순서를 서너 줄로. 처음 · 가운데 · 끝에 무엇을 둘까?");
		// Notes under other labels (from a swapped genre, or typed in the file) stay, shown after.
		const extra = d.notes.filter((n) => !labels.includes(n.label)).map((n) => n.label);
		const boxes: { label: string; ta: HTMLTextAreaElement }[] = [];
		const collect = (): PromptNote[] => boxes.map((b) => ({ label: b.label, text: b.ta.value }));
		for (const label of [...labels, ...extra]) {
			const box = form.createDiv({ cls: `mlwp-q${label === OUTLINE_LABEL ? " is-outline" : ""}` });
			box.createDiv({ cls: "mlwp-q-label", text: label });
			const ask = asks.get(label);
			if (ask) box.createDiv({ cls: "mlwp-q-ask", text: ask });
			const ta = box.createEl("textarea", { cls: "mlwp-q-ta", attr: { rows: label === OUTLINE_LABEL ? "5" : "2", spellcheck: "false" } });
			ta.value = d.notes.find((n) => n.label === label)?.text ?? "";
			const fit = () => {
				ta.style.height = "auto";
				if (ta.scrollHeight) ta.style.height = `${ta.scrollHeight + 2}px`;
			};
			window.requestAnimationFrame(fit);
			ta.addEventListener("input", () => {
				fit();
				this.pendingNotes = { date: d.date, notes: collect() };
				if (this.saveTimer) window.clearTimeout(this.saveTimer);
				this.saveTimer = window.setTimeout(() => void this.flushNotes(), SAVE_MS);
			});
			ta.addEventListener("blur", () => void this.flushNotes());
			boxes.push({ label, ta });
		}
	}

	private renderNotesView(parent: HTMLElement, d: PromptDay, collapsed: boolean): void {
		const det = parent.createEl("details", { cls: "mlwp-notes" });
		det.open = !collapsed;
		det.createEl("summary", { text: "준비 메모" });
		for (const n of d.notes) {
			if (!n.text.trim()) continue;
			const b = det.createDiv({ cls: "mlwp-note" });
			b.createDiv({ cls: "mlwp-q-label", text: n.label });
			b.createDiv({ cls: "mlwp-note-text", text: n.text });
		}
	}

	private renderInfo(wrap: HTMLElement, rec: PromptRecord): void {
		const e = this.e!;
		const row = wrap.createDiv({ cls: "mlwp-info" });
		const s = streak(rec, this.date);
		row.createSpan({ cls: "mlw-chip", text: s ? `연속 ${s}일` : "오늘부터 1일" });
		const time = row.createEl("button", { cls: "mlwp-link", attr: { type: "button" } });
		setIcon(time.createSpan({ cls: "mlw-ic" }), "timer");
		time.appendText(`준비 ${rec.prepMin}분 · 쓰기 ${rec.writeMin}분`);
		tip(time, "시간 바꾸기");
		time.addEventListener("click", async () => {
			const v = await askForm(this.h.app, {
				title: "주제 글쓰기 시간",
				desc: "시간이 지나도 막지는 않아요. 종이 울리고 시계가 빨개지며 넘긴 시간을 세요.",
				fields: [
					{ key: "prep", label: "준비(분)", type: "text", value: String(rec.prepMin) },
					{ key: "write", label: "쓰기(분)", type: "text", value: String(rec.writeMin) },
				],
				cta: "저장",
				validate: (x) => ["prep", "write"].filter((k) => !/^\d{1,3}$/.test(x[k] ?? "") || +x[k] < 1).map((k) => `${k === "prep" ? "준비" : "쓰기"} 시간은 1~999분 숫자로 적어 주세요.`),
			});
			if (!v) return;
			void this.run(() => setTimes(this.h.app, e, +v.prep, +v.write), "시간을 바꾸지 못했어요");
		});
		row.createDiv({ cls: "mlw-spacer" });
		const ai = row.createEl("button", { cls: "mlwp-ai", attr: { type: "button" } });
		setIcon(ai.createSpan({ cls: "mlw-ic" }), "sparkles");
		ai.appendText(this.aiBusy ? "AI가 주제를 만드는 중…" : "AI로 주제 만들기");
		ai.disabled = this.aiBusy;
		tip(ai, "최근 글을 보고 새 주제 7개를 「대기 주제」에 넣어요. 다음 날부터 하나씩 주어져요.");
		ai.addEventListener("click", () => void this.makeAi());
	}

	private async makeAi(): Promise<void> {
		const e = this.e;
		if (!e || this.aiBusy) return;
		if (!aiAvailable(this.h.plugin)) {
			new Notice("이 기기에서는 AI를 쓸 수 없어요. 컴퓨터에서는 루미가, 폰에서는 설정의 Claude API 키가 있어야 해요.");
			return;
		}
		this.aiBusy = true;
		this.h.rerender();
		try {
			const rec = this.rec ?? (await loadRecord(this.h.app, e));
			const recent = this.h
				.pieces()
				.slice(0, 8)
				.map((p) => ({ title: p.title, excerpt: p.excerpt }));
			const items = await makeAiTopics(this.h.plugin, { recent, avoid: [...recentTopics(rec, 60), ...rec.queue.map((q) => q.topic)] });
			this.mark();
			const before = rec.queue.length;
			this.rec = await addQueue(this.h.app, e, items);
			new Notice(`AI 주제 ${Math.max(0, this.rec.queue.length - before)}개를 대기 주제에 넣었어요.`);
		} catch (err) {
			new Notice(`AI 주제를 만들지 못했어요: ${(err as Error).message}`);
		} finally {
			this.aiBusy = false;
			this.h.rerender();
		}
	}

	private renderQueue(wrap: HTMLElement, rec: PromptRecord): void {
		if (!rec.queue.length) return;
		const e = this.e!;
		const sec = wrap.createDiv({ cls: "mlwp-sec" });
		const h = sec.createDiv({ cls: "mlwp-sec-h" });
		h.createSpan({ text: `대기 주제 ${rec.queue.length}개` });
		h.createSpan({ cls: "mlwp-faint", text: "위에서부터 하루에 하나씩 주어져요" });
		for (const q of rec.queue) {
			const r = sec.createDiv({ cls: "mlwp-row is-queued" });
			r.createSpan({ cls: "mlwp-genre", text: GENRE_DEFS[q.genre].label });
			r.createSpan({ cls: "mlwp-row-topic", text: q.topic });
			const x = r.createEl("button", { cls: "clickable-icon", attr: { type: "button", "aria-label": "빼기" } });
			setIcon(x, "x");
			x.addEventListener("click", () => void this.run(() => dropQueued(this.h.app, e, q.topic), "빼지 못했어요"));
		}
	}

	private renderPast(wrap: HTMLElement, rec: PromptRecord): void {
		const past = rec.days.filter((d) => d.date !== this.date);
		const sec = wrap.createDiv({ cls: "mlwp-sec" });
		const h = sec.createDiv({ cls: "mlwp-sec-h" });
		h.createSpan({ text: "지난 주제" });
		if (!past.length) {
			sec.createDiv({ cls: "mlwp-faint", text: `주제는 매일 하나씩 와요. 내장 주제만 ${BANK_SIZE}개가 넘고, 단어 조합으로 수천 가지가 더 만들어져요.` });
			return;
		}
		for (const d of past.slice(0, 60)) {
			const st = dayState(d);
			const file = this.piecePath(d);
			const piece = file ? this.h.pieces().find((p) => p.path === file.path) : undefined;
			const r = sec.createDiv({ cls: `mlwp-row is-${st}${file ? "" : " no-piece"}`, attr: { role: "button", tabindex: "0" } });
			const m = moment(d.date, "YYYY-MM-DD");
			r.createSpan({ cls: "mlwp-row-date", text: m.year() === moment().year() ? m.format("M/D") : m.format("YY/M/D") });
			r.createSpan({ cls: "mlwp-genre", text: GENRE_DEFS[d.genre].label });
			r.createSpan({ cls: "mlwp-row-topic", text: d.topic });
			r.createSpan({ cls: "mlwp-row-st", text: piece ? `${fmtNum(piece.chars)}자` : st === "prep" ? "준비만" : st === "given" ? "안 씀" : "" });
			const hasNotes = d.notes.some((n) => n.text.trim());
			const notesBox = r.parentElement!.createDiv({ cls: "mlwp-row-notes" });
			if (this.open.has(d.date) && hasNotes) this.renderNotesView(notesBox, d, false);
			const go = () => {
				if (file) void this.h.openPiece(file.path);
				else if (hasNotes) {
					if (this.open.has(d.date)) this.open.delete(d.date);
					else this.open.add(d.date);
					this.h.rerender();
				}
			};
			r.addEventListener("click", go);
			r.addEventListener("keydown", (ev) => {
				if (ev.key === "Enter") go();
			});
			r.addEventListener("contextmenu", (ev) => {
				ev.preventDefault();
				const menu = new Menu();
				if (file) menu.addItem((i) => i.setTitle("글 열기").setIcon("pen-line").onClick(() => void this.h.openPiece(file.path)));
				if (hasNotes) menu.addItem((i) => i.setTitle(this.open.has(d.date) ? "준비 메모 닫기" : "준비 메모 보기").setIcon("notebook-pen").onClick(go));
				menu.addItem((i) => i.setTitle("주제 기록 파일 열기").setIcon("file-text").onClick(() => void this.h.app.workspace.openLinkText(recordPath(this.e!), "", "tab")));
				menu.showAtMouseEvent(ev);
			});
		}
	}

	// ─────────── write screen banner ───────────

	/** The day whose piece is `path` (today's or a past one). */
	dayOfPiece(path: string): PromptDay | null {
		if (!this.rec) return null;
		for (const d of this.rec.days) if (this.piecePath(d)?.path === path) return d;
		return null;
	}

	/** Above the editor of a piece written for a topic: the topic, the clock, 준비 메모, 끝내기. */
	renderBanner(col: HTMLElement, path: string, prompt: string): void {
		const d = this.dayOfPiece(path);
		const topic = d?.topic || prompt;
		if (!topic) return;
		const rec = this.rec;
		const bar = col.createDiv({ cls: "mlwp-banner" });
		const row = bar.createDiv({ cls: "mlwp-banner-row" });
		row.createSpan({ cls: "mlwp-banner-k", text: d ? `${GENRE_DEFS[d.genre].label} · 주제` : "주제" });
		row.createSpan({ cls: "mlwp-banner-topic", text: topic });
		if (!d || !rec) return;
		const st = dayState(d);
		if (st === "writing") {
			const clk = row.createSpan({ cls: "mlwp-clock is-small", attr: { "data-mlw-timer": `${d.date}:write`, "data-start": d.writeStart, "data-limit": String(rec.writeMin) } });
			clk.setText(clock(secondsLeft(d.writeStart, rec.writeMin, Date.now())));
			tip(clk, `쓰기 ${rec.writeMin}분 중 남은 시간`);
			const fin = row.createEl("button", { cls: "mlwp-fin", attr: { type: "button" } });
			setIcon(fin.createSpan({ cls: "mlw-ic" }), "check");
			fin.appendText("끝내기");
			fin.addEventListener("click", () => void this.run(() => finishDay(this.h.app, this.e!, d.date), "끝내지 못했어요"));
		} else if (st === "done") {
			row.createSpan({ cls: "mlwp-banner-done", text: "다 씀" });
		}
		if (d.notes.some((n) => n.text.trim())) this.renderNotesView(bar, d, true);
	}
}
