/**
 * 「아침 시작」 글쓰기 「주제 글」: today's topic of the 글쓰기 스튜디오, how much has been written, and
 * the pieces of the 서재 as cards under their topics. Nothing is written here: the writing is done in
 * the studio, opened at the piece. The one thing made from here is what the studio makes itself (the
 * day's topic in 「주제 기록」, and the day's piece when 「스튜디오에서 쓰기」 is pressed).
 */

import type { FlywheelElement } from "../flywheel/model.ts";
import type MyLogsPlugin from "../main.ts";
import { monthLabel, type Piece, UNTITLED } from "../writing/model.ts";
import { GENRE_DEFS } from "../writing/prompt-bank.ts";
import { canSwap, findDay, type PromptDay } from "../writing/prompt-model.ts";
import { ensureDay, finishDay, loadRecord, pieceOf, startWriting, swapDay } from "../writing/prompt-store.ts";
import { activateWriting } from "../writing/register.ts";
import { loadWriting } from "../writing/store.ts";
import { VIEW_TYPE_WRITING } from "../writing/view.ts";
import { byTopic, cheerFor, countPieces, wroteOn } from "./do-board.ts";
import { pieceToday, signed } from "./do-model.ts";
import { button, stat, watchFolder } from "./do-ui.ts";
import type { DoHost } from "./do-view.ts";
import { T } from "./strings.ts";

type State =
	| { kind: "loading" }
	| { kind: "none"; why: string }
	| {
			kind: "ready";
			e: FlywheelElement;
			day: PromptDay | null;
			/** The day's piece, "" before it is made. */
			path: string;
			pieces: Piece[];
	  };

/** A piece on the screen of the 글쓰기 스튜디오. */
async function openPiece(plugin: MyLogsPlugin, path: string): Promise<void> {
	await activateWriting(plugin);
	const leaf = plugin.app.workspace.getLeavesOfType(VIEW_TYPE_WRITING)[0];
	await leaf?.setViewState({ type: VIEW_TYPE_WRITING, active: true, state: { screen: "write", path } });
}

export class TopicBoard {
	private s: State = { kind: "loading" };
	private el: HTMLElement | null = null;
	private unwatch: (() => void) | null = null;
	private seq = 0;
	private closed = false;

	constructor(private readonly host: DoHost) {}

	private get app() {
		return this.host.plugin.app;
	}

	draw(el: HTMLElement): void {
		this.el = el.createDiv({ cls: "mlmo-board" });
		this.paint();
		void this.load();
	}

	/** Something was written in the 서재 today. */
	fulfilled(): boolean {
		return this.s.kind === "ready" && wroteOn(this.s.pieces, this.host.date);
	}

	/** 「끝냈어요」: the day of 「주제 기록」 is finished too, when its piece has words. */
	async done(): Promise<void> {
		await this.load();
		const s = this.s;
		if (s.kind !== "ready" || !s.pieces.some((p) => p.path === s.path && p.chars > 0) || this.host.again()) return;
		try {
			await finishDay(this.app, s.e, this.host.date);
		} catch (e) {
			console.error("[MyLogs] 아침 시작 주제 글", e);
		}
	}

	close(): void {
		this.closed = true;
		this.unwatch?.();
		this.unwatch = null;
	}

	private async load(): Promise<void> {
		const seq = ++this.seq;
		try {
			const data = await loadWriting(this.host.plugin);
			if (!data) {
				if (seq !== this.seq || this.closed) return;
				this.s = { kind: "none", why: T.doNoWriting };
			} else {
				const e = data.element;
				const date = this.host.date;
				let rec = await loadRecord(this.app, e);
				// only when the day has no topic yet: writing the record again would bring us back here
				if (!findDay(rec, date) && !this.host.again()) rec = await ensureDay(this.app, e, date);
				const day = findDay(rec, date);
				const f = day ? pieceOf(this.app, e, day) : null;
				if (seq !== this.seq || this.closed) return;
				this.s = { kind: "ready", e, day, path: f?.path ?? "", pieces: data.pieces };
				this.unwatch ??= watchFolder(this.app, () => e.folder, () => void this.load());
				this.count();
			}
		} catch (e) {
			console.error("[MyLogs] 아침 시작 주제 글", e);
			if (seq !== this.seq || this.closed) return;
			this.s = { kind: "none", why: T.doTopicFailed };
		}
		this.paint();
		this.host.repaint();
	}

	/** The size of the day's piece, at the first look and now, into the day (for the record). */
	private count(): void {
		const s = this.s;
		if (s.kind !== "ready" || !s.day || this.host.again()) return;
		const piece = s.pieces.find((p) => p.path === s.path);
		const path = piece?.path ?? "";
		const topic = s.day.topic;
		const now = piece?.chars ?? 0;
		const had = this.host.day().piece;
		// a piece made today was all written today
		const start = piece?.date === this.host.date ? 0 : had?.topic === topic && had.path === path ? had.start : now;
		if (had && had.path === path && had.topic === topic && had.start === start && had.now === now) return;
		this.host.change((d) => ({ ...d, piece: { path, topic, start, now } }));
	}

	/** The studio at today's piece, which is made now when there is none. */
	private write(): void {
		this.host.open(async () => {
			const s = this.s;
			if (s.kind !== "ready" || !s.day) return activateWriting(this.host.plugin);
			// makes the day's piece, or gives back the one there is
			await openPiece(this.host.plugin, await startWriting(this.app, s.e, this.host.date));
		});
	}

	private async swap(): Promise<void> {
		const s = this.s;
		if (s.kind !== "ready" || s.path || this.host.again()) return;
		try {
			await swapDay(this.app, s.e, this.host.date);
		} catch (e) {
			console.error("[MyLogs] 아침 시작 주제 글", e);
		}
		this.host.change((d) => ({ ...d, piece: undefined }));
		await this.load();
	}

	private paint(): void {
		const el = this.el;
		if (!el || !el.isConnected) return;
		el.empty();
		el.createEl("p", { cls: "mlmo-cheer", text: cheerFor(this.host.date, T.cheers) });
		const s = this.s;
		if (s.kind === "loading") return void el.createEl("p", { cls: "mlmo-muted", text: T.doLoading });
		if (s.kind === "none") return void el.createEl("p", { cls: "mlmo-text", text: s.why });

		const now = el.createDiv({ cls: "mlmo-now" });
		if (s.day) {
			now.createDiv({ cls: "mlmo-now-k", text: `${T.doTopicToday} · ${GENRE_DEFS[s.day.genre].label}` });
			now.createDiv({ cls: "mlmo-now-t", text: s.day.topic });
			now.createDiv({ cls: "mlmo-muted", text: GENRE_DEFS[s.day.genre].hint });
		} else now.createDiv({ cls: "mlmo-muted", text: T.doNoTopic });
		const acts = now.createDiv({ cls: "mlmo-acts" });
		button(acts, T.doStudio, () => this.write(), "is-main mlmo-studio", "pen-line");
		if (s.day && !s.path && !this.host.again() && canSwap(s.day)) button(acts, T.doTopicSwap, () => void this.swap(), "is-plain mlmo-topic-swap", "refresh-cw");

		const count = countPieces(s.pieces, this.host.date);
		const stats = el.createDiv({ cls: "mlmo-stats" });
		stat(stats, T.boardPieces(count.pieces), T.boardAllPieces);
		stat(stats, T.boardChars(count.chars), T.boardAllChars);
		stat(stats, T.boardPieces(count.thisMonth), T.boardMonth);
		stat(stats, T.boardDays(count.streak), T.boardStreak);
		const added = pieceToday(this.host.day().piece);
		if (added) stat(stats, `${signed(added)}자`, T.boardTopicToday, "is-today");
		const recent = el.createDiv({ cls: "mlmo-recent", attr: { role: "img", "aria-label": T.boardRecent(count.recent.length, count.recentDays) } });
		for (const x of count.recent) recent.createEl("i", { cls: x.on ? "is-on" : "", attr: { title: x.date } });
		el.createEl("p", { cls: "mlmo-muted mlmo-before", text: T.boardRecent(count.recent.length, count.recentDays) });

		el.createEl("h2", { text: T.boardSoFar });
		const topics = byTopic(s.pieces);
		if (!topics.length) return void el.createEl("p", { cls: "mlmo-muted", text: T.boardNothing });
		const cards = el.createDiv({ cls: "mlmo-cards" });
		for (const t of topics) {
			const card = cards.createDiv({ cls: "mlmo-topic-group" });
			card.createDiv({ cls: "mlmo-now-k", text: t.topic || T.boardNoTopic });
			for (const p of t.pieces) {
				const b = card.createEl("button", { cls: "mlmo-card", attr: { type: "button" } });
				b.createSpan({ cls: "mlmo-card-t", text: p.title || UNTITLED });
				b.createSpan({ cls: "mlmo-card-x", text: p.excerpt });
				b.createSpan({ cls: "mlmo-card-m", text: [p.date ? `${monthLabel(p.date.slice(0, 7))} ${Number(p.date.slice(8))}일` : "", T.boardChars(p.chars)].filter(Boolean).join(" · ") });
				b.addEventListener("click", () => this.host.open(() => openPiece(this.host.plugin, p.path)));
			}
		}
	}
}
