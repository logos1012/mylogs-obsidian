/**
 * 「아침 시작」 글쓰기 「주제 글」: today's topic of the 글쓰기 스튜디오, written here and kept as a piece
 * of its 서재. Everything goes through the studio's own store (`../writing/`): the topic is the day's
 * entry of 「주제 기록」, the piece is made by `startWriting` the first time there are words, and saved
 * by `savePiece`, which writes nothing when the file holds something else than was loaded.
 */

import { normalizePath, Notice, TFile } from "obsidian";
import type { FlywheelElement } from "../flywheel/model.ts";
import { countChars, sameText } from "../writing/model.ts";
import { GENRE_DEFS } from "../writing/prompt-bank.ts";
import { canSwap, findDay, type PromptDay } from "../writing/prompt-model.ts";
import { ensureDay, ensureDayMap, finishDay, loadRecord, mapOf, pieceOf, startWriting, swapDay } from "../writing/prompt-store.ts";
import { ConflictError, createPiece, mapsDir, readPiece, savePiece, writingElement } from "../writing/store.ts";
import type { MapSource } from "./do-map.ts";
import { pieceToday, signed } from "./do-model.ts";
import { button } from "./do-ui.ts";
import type { DoHost } from "./do-view.ts";
import { T } from "./strings.ts";

const SAVE_MS = 1500;

type State =
	| { kind: "loading" }
	| { kind: "none"; why: string }
	| {
			kind: "ready";
			e: FlywheelElement;
			day: PromptDay;
			/** "" until the first words are saved. */
			path: string;
			title: string;
			/** The body as loaded or saved last. */
			base: string;
			baseTitle: string;
			text: string;
			clash: boolean;
			/** Writing goes on in a copy made after a clash: the day's own piece is not looked at again. */
			copy: boolean;
			status: string;
	  };
type Ready = Extract<State, { kind: "ready" }>;

export class TopicWrite {
	private s: State = { kind: "loading" };
	private el: HTMLElement | null = null;
	private box: HTMLTextAreaElement | null = null;
	private titleBox: HTMLInputElement | null = null;
	private timer = 0;
	private composing = false;
	private saving: Promise<void> = Promise.resolve();
	private loading = false;
	private closed = false;

	constructor(private readonly host: DoHost) {}

	private get app() {
		return this.host.plugin.app;
	}

	draw(el: HTMLElement): void {
		this.el = el.createDiv({ cls: "mlmo-write mlmo-topic" });
		const s = this.s;
		const clean = s.kind === "ready" && !s.clash && !s.copy && !this.dirty(s);
		if (!this.loading && (s.kind !== "ready" || clean)) void this.load(true);
		this.paint();
	}

	fulfilled(): boolean {
		return pieceToday(this.host.day().piece) > 0;
	}

	async leave(): Promise<void> {
		window.clearTimeout(this.timer);
		this.take();
		await this.save(true);
	}

	/** The step was finished: the day of 「주제 기록」 is, too, when something was written. */
	async done(): Promise<void> {
		await this.leave();
		const s = this.s;
		if (s.kind !== "ready" || !s.path || this.host.again()) return;
		try {
			await finishDay(this.app, s.e, this.host.date);
		} catch (e) {
			console.error("[MyLogs] 아침 시작 주제 글", e);
		}
	}

	close(): void {
		this.closed = true;
		void this.leave();
	}

	private dirty(s: Ready): boolean {
		return !sameText(s.text, s.base) || s.title.trim() !== s.baseTitle.trim();
	}

	private async load(quiet = false): Promise<void> {
		const was = this.s.kind === "ready" ? this.s.text : null;
		const typedSince = () => quiet && was !== null && !!this.box?.isConnected && this.box.value !== was;
		this.loading = true;
		try {
			const e = await writingElement(this.host.plugin);
			if (!e) return void this.set({ kind: "none", why: T.doNoWriting });
			const date = this.host.date;
			// a look at a day gone by writes nothing, not even a topic
			const rec = this.host.again() ? await loadRecord(this.app, e) : await ensureDay(this.app, e, date);
			const day = findDay(rec, date);
			if (!day) return void this.set({ kind: "none", why: T.doNoTopic });
			const f = pieceOf(this.app, e, day);
			const piece = f ? await readPiece(this.app, f.path) : null;
			if (this.closed || typedSince()) return;
			const chars = piece?.chars ?? 0;
			if (!this.host.again()) this.host.change((d) => (d.piece && d.piece.path === (piece?.path ?? "") && d.piece.topic === day.topic ? { ...d, piece: { ...d.piece, now: chars } } : { ...d, piece: { path: piece?.path ?? "", topic: day.topic, start: d.piece && !d.piece.path ? d.piece.start : chars, now: chars } }));
			this.set({ kind: "ready", e, day, path: piece?.path ?? "", title: piece?.title ?? "", base: piece?.body ?? "", baseTitle: piece?.title ?? "", text: piece?.body ?? "", clash: false, copy: false, status: "" });
		} catch (e) {
			console.error("[MyLogs] 아침 시작 주제 글", e);
			if (!typedSince()) this.set({ kind: "none", why: T.doTopicFailed });
		} finally {
			this.loading = false;
		}
	}

	private set(s: State): void {
		this.s = s;
		this.paint(true);
		this.host.repaint();
		this.onState?.();
	}

	/** The topic on the screen changed (the mind map beside it follows). */
	onState: (() => void) | null = null;

	/** The day's mind map of the 글쓰기 스튜디오 (`02 산출물/마인드맵/날짜 주제`), the one its 「준비」 draws. */
	mapSource(): MapSource | null {
		const s = this.s;
		if (s.kind !== "ready") return null;
		const app = this.app;
		const date = this.host.date;
		return {
			key: `${date}|${s.day.topic}`,
			find: () => mapOf(app, s.e, s.day),
			make: async () => {
				const f = app.vault.getAbstractFileByPath(await ensureDayMap(app, s.e, date));
				return f instanceof TFile ? f : null;
			},
			aside: async (name, text) => {
				const dir = mapsDir(s.e);
				let path = normalizePath(`${dir}/${name} (아침에 그린 것).md`);
				for (let n = 2; app.vault.getAbstractFileByPath(path); n++) path = normalizePath(`${dir}/${name} (아침에 그린 것 ${n}).md`);
				return (await app.vault.create(path, text)).path;
			},
		};
	}

	private take(): void {
		const s = this.s;
		if (s.kind !== "ready") return;
		if (this.box?.isConnected) s.text = this.box.value;
		if (this.titleBox?.isConnected) s.title = this.titleBox.value;
	}

	private later(): void {
		window.clearTimeout(this.timer);
		this.timer = window.setTimeout(() => void this.save(), SAVE_MS);
	}

	private save(last = false): Promise<void> {
		this.saving = this.saving.then(() => this.saveNow(last)).catch((e) => console.error("[MyLogs] 아침 시작 주제 글", e));
		return this.saving;
	}

	private async saveNow(last: boolean): Promise<void> {
		const s = this.s;
		if (s.kind !== "ready" || this.host.again()) return;
		if (this.composing && !last) return this.later();
		if (!this.dirty(s)) return;
		const { text, title } = s;
		if (s.clash) {
			if (last) await this.setAside(s, text);
			return;
		}
		try {
			if (!s.path) {
				// no words, no piece
				if (!text.trim()) return;
				s.path = await startWriting(this.app, s.e, this.host.date);
				s.base = "";
			}
			await savePiece(this.app, s.path, text, title, s.base);
			s.base = text;
			s.baseTitle = title;
			s.status = T.doSaved(new Date());
			this.count(s, text);
		} catch (e) {
			if (e instanceof ConflictError) {
				s.clash = true;
				s.status = "";
				if (last) await this.setAside(s, text);
				else this.host.say(T.doTopicClash);
			} else {
				s.status = T.doSaveFailed;
				console.error("[MyLogs] 아침 시작 주제 글", e);
				if (last) await this.setAside(s, text);
				else this.later();
			}
		}
		this.paintHead();
	}

	private count(s: Ready, text: string): void {
		const now = countChars(text);
		const p = this.host.day().piece;
		if (p?.path === s.path && p.now === now) return;
		this.host.change((d) => ({ ...d, piece: { path: s.path, topic: s.day.topic, start: d.piece?.start ?? 0, now } }));
		this.host.repaint();
	}

	/** The words go into a piece of their own in the 서재, where they can be found. Returns its path. */
	private async copyOf(s: Ready, text: string): Promise<string> {
		const path = await createPiece(this.app, s.e, new Date(), { topic: s.day.topic, date: this.host.date });
		await savePiece(this.app, path, text, T.doTopicCopyTitle(s.title || s.day.topic), null);
		return path;
	}

	private async setAside(s: Ready, text: string): Promise<void> {
		if (!text.trim()) return;
		try {
			const path = await this.copyOf(s, text);
			s.base = text;
			s.baseTitle = s.title;
			new Notice(T.doTopicAside(path), 15000);
		} catch (e) {
			console.error("[MyLogs] 아침 시작 주제 글", e);
			new Notice(T.doAsideFailed, 0);
		}
	}

	private async takeTheirs(): Promise<void> {
		const s = this.s;
		if (s.kind !== "ready") return;
		this.take();
		await this.setAside(s, s.text);
		await this.load();
	}

	private async goOnInCopy(): Promise<void> {
		const s = this.s;
		if (s.kind !== "ready") return;
		this.take();
		try {
			s.path = await this.copyOf(s, s.text);
			s.title = T.doTopicCopyTitle(s.title || s.day.topic);
			s.base = s.text;
			s.baseTitle = s.title;
			s.clash = false;
			s.copy = true;
			s.status = T.doSaved(new Date());
			this.paint(true);
		} catch (e) {
			console.error("[MyLogs] 아침 시작 주제 글", e);
			new Notice(T.doAsideFailed, 0);
		}
	}

	private async swap(): Promise<void> {
		const s = this.s;
		if (s.kind !== "ready" || s.path || this.host.again()) return;
		this.take();
		if (s.text.trim()) return;
		try {
			await swapDay(this.app, s.e, this.host.date);
		} catch (e) {
			console.error("[MyLogs] 아침 시작 주제 글", e);
		}
		this.host.change((d) => ({ ...d, piece: undefined }));
		await this.load();
	}

	private typed(): void {
		const s = this.s;
		if (s.kind !== "ready" || this.host.again()) return;
		this.take();
		this.host.active();
		if (!this.composing) this.later();
	}

	private paint(focus = false): void {
		const el = this.el;
		if (!el || !el.isConnected) return;
		this.box = null;
		this.titleBox = null;
		el.empty();
		const s = this.s;
		if (s.kind === "loading") return void el.createEl("p", { cls: "mlmo-muted", text: T.doLoading });
		if (s.kind === "none") return void el.createEl("p", { cls: "mlmo-text", text: s.why });
		const again = this.host.again();
		const card = el.createDiv({ cls: "mlmo-topic-card" });
		card.createDiv({ cls: "mlmo-topic-k", text: `${T.doTopicToday} · ${GENRE_DEFS[s.day.genre].label}` });
		card.createDiv({ cls: "mlmo-topic-t", text: s.day.topic });
		card.createDiv({ cls: "mlmo-muted", text: GENRE_DEFS[s.day.genre].hint });
		el.createDiv({ cls: "mlmo-write-h" });
		el.createDiv({ cls: "mlmo-write-clash" });
		const title = el.createEl("input", { cls: "mlmo-topic-title", attr: { type: "text", placeholder: T.doTopicTitle, "aria-label": T.doTopicTitle, maxlength: "120" } });
		title.value = s.title;
		title.disabled = again;
		this.titleBox = title;
		const box = el.createEl("textarea", { cls: "mlmo-write-box", attr: { "aria-label": T.doTopicBox, spellcheck: "false", placeholder: T.doWritePlace } });
		box.value = s.text;
		box.readOnly = again;
		this.box = box;
		const mine = () => this.box === box && this.s === s;
		for (const x of [box, title]) {
			x.addEventListener("compositionstart", () => mine() && (this.composing = true));
			x.addEventListener("compositionend", () => {
				if (!mine()) return;
				this.composing = false;
				this.typed();
			});
			x.addEventListener("input", () => mine() && this.typed());
			x.addEventListener("blur", () => {
				if (!mine()) return;
				this.composing = false;
				this.take();
				void this.save();
			});
		}
		title.addEventListener("keydown", (e) => {
			if (e.key !== "Enter" || e.isComposing) return;
			e.preventDefault();
			e.stopPropagation();
			box.focus();
		});
		el.createDiv({ cls: "mlmo-muted mlmo-write-s", attr: { "aria-live": "polite" } });
		this.paintHead();
		if (focus && !again) {
			box.focus({ preventScroll: true });
			box.setSelectionRange(box.value.length, box.value.length);
		}
		box.scrollTop = box.scrollHeight;
	}

	private paintHead(): void {
		const el = this.el;
		const s = this.s;
		if (!el || !el.isConnected || s.kind !== "ready") return;
		const head = el.querySelector<HTMLElement>(".mlmo-write-h");
		if (head) {
			head.empty();
			const row = head.createDiv({ cls: "mlmo-write-row" });
			row.createSpan({ cls: "mlmo-write-n", text: T.doTopicChars(countChars(s.base)) });
			row.createSpan({ cls: "mlmo-write-n is-today", text: T.doWrote(signed(pieceToday(this.host.day().piece))) });
			if (!this.host.again() && !s.path && canSwap(s.day)) button(row, T.doTopicSwap, () => void this.swap(), "is-plain mlmo-topic-swap", "refresh-cw");
		}
		const clash = el.querySelector<HTMLElement>(".mlmo-write-clash");
		if (clash) {
			clash.empty();
			clash.hidden = !s.clash;
			if (s.clash) {
				clash.setAttr("role", "alert");
				clash.createEl("p", { text: T.doTopicClash });
				const acts = clash.createDiv({ cls: "mlmo-acts" });
				button(acts, T.doTakeTheirs, () => void this.takeTheirs());
				button(acts, T.doGoOnCopy, () => void this.goOnInCopy(), "is-main");
			}
		}
		const st = el.querySelector<HTMLElement>(".mlmo-write-s");
		if (st) st.setText(this.host.again() ? T.doReadOnly : s.status || (s.path ? T.doTopicAuto : T.doTopicFirst));
	}
}
