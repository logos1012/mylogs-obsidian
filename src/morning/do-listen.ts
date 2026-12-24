/**
 * 「아침 시작」 영어 「듣기」: one clip a day from the list in the vault (`듣기 클립.md`), played by
 * YouTube's own embedded player. Nothing of the clip is fetched or kept here: the player is an
 * `<iframe>` of youtube-nocookie.com and is told what to do (speed, seek, captions) through the
 * messages its embed API listens to.
 */

import { Notice } from "obsidian";
import { addAskedCard, type EnglishData } from "../english/store.ts";
import { button, watch } from "./do-ui.ts";
import type { DoHost } from "./do-view.ts";
import { clipBefore, clipGone, clipOfDay, embedUrl, heardLines, loopOf, type Clip } from "./eng-model.ts";
import type { EngDay } from "./model.ts";
import { T } from "./strings.ts";

const READY_MS = 12_000;

export interface ListenHost {
	host: DoHost;
	data(): EnglishData;
	clips(): Clip[];
	eng(): EngDay | undefined;
	setEng(fn: (e: EngDay) => EngDay): void;
	/** The part is done or changed: paint the whole step again. */
	changed(): void;
}

export class ListenPart {
	private frame: HTMLIFrameElement | null = null;
	private which: "today" | "before" = "today";
	private ready = false;
	private failed = 0;
	private slow = false;
	private time = 0;
	private rate = 1;
	private cc = false;
	private loop: { from: number; to: number } | null = null;
	private busy = false;
	private timers: number[] = [];
	private el: HTMLElement | null = null;
	private readonly onMsg = (e: MessageEvent) => this.got(e);

	constructor(private readonly x: ListenHost) {}

	private get m() {
		return this.x.host.plugin.settings.morning;
	}
	today(): Clip | null {
		return clipOfDay(this.x.clips(), this.m.heard, this.m.badClips, this.x.eng());
	}
	private before(): Clip | null {
		return clipBefore(this.x.clips(), this.m.heard, this.today());
	}

	stop(): void {
		window.removeEventListener("message", this.onMsg);
		for (const t of this.timers) window.clearTimeout(t);
		this.timers = [];
		this.frame = null;
		this.ready = false;
		this.loop = null;
	}

	draw(el: HTMLElement): void {
		this.stop();
		this.el = el;
		el.empty();
		const again = this.x.host.again();
		const today = this.today();
		const e = this.x.eng();
		if (!this.x.clips().length) return void el.createEl("p", { cls: "mlmo-text", text: T.doClipNoList });
		if (!today) return void el.createEl("p", { cls: "mlmo-text", text: T.doClipNoMore });
		if (again) return void el.createEl("p", { cls: "mlmo-text", text: e?.heard ? T.doClipHeard(today.title) : T.doClipNotHeard });
		// the clip of the day is settled the first time it is shown
		if (e?.clip !== today.id) this.x.setEng((v) => ({ ...v, clip: today.id }));
		const before = this.before();
		if (!before) this.which = "today";
		const clip = this.which === "before" && before ? before : today;

		if (before) {
			const tabs = el.createDiv({ cls: "mlmo-eng-tabs", attr: { role: "tablist" } });
			const tab = (w: "before" | "today", text: string) => {
				const b = button(tabs, text, () => {
					this.which = w;
					this.failed = 0;
					this.draw(el);
				}, this.which === w ? "is-on" : "");
				b.setAttr("role", "tab");
				b.setAttr("aria-selected", String(this.which === w));
			};
			tab("before", T.doClipBefore);
			tab("today", T.doClipToday);
		}
		el.createDiv({ cls: "mlmo-clip-t", text: clip.title || T.doClipToday });
		if (this.failed) {
			const box = el.createDiv({ cls: "mlmo-write-clash", attr: { role: "alert" } });
			box.createEl("p", { text: T.doClipGone(this.failed) });
			if (clip.id === today.id) button(box.createDiv({ cls: "mlmo-acts" }), T.doClipNext, () => void this.next(today), "is-main mlmo-clip-next");
			return;
		}
		const wrap = el.createDiv({ cls: "mlmo-clip" });
		this.ready = false;
		this.slow = false;
		this.time = 0;
		this.rate = 1;
		this.cc = false;
		const f = wrap.createEl("iframe", { attr: { src: embedUrl(clip.id), title: clip.title || "YouTube", allow: "autoplay; encrypted-media; picture-in-picture; fullscreen", allowfullscreen: "true", referrerpolicy: "strict-origin-when-cross-origin" } });
		this.frame = f;
		window.addEventListener("message", this.onMsg);
		const hello = () => this.frame === f && !this.ready && this.send({ event: "listening", id: 1, channel: "widget" });
		f.addEventListener("load", () => {
			hello();
			for (const ms of [400, 1200, 3000]) this.timers.push(window.setTimeout(hello, ms));
		});
		this.timers.push(
			window.setTimeout(() => {
				if (this.frame !== f || this.ready) return;
				this.slow = true;
				this.paintCtl(clip, today);
			}, READY_MS),
		);
		el.createDiv({ cls: "mlmo-clip-ctl" });
		this.paintCtl(clip, today);
		if (clip.id !== today.id) return;

		el.createEl("label", { cls: "mlmo-read-l", text: T.doClipNotes, attr: { for: "mlmo-clip-notes" } });
		const notes = el.createEl("textarea", { cls: "mlmo-read-box mlmo-clip-notes", attr: { id: "mlmo-clip-notes", placeholder: T.doClipNotesHint, spellcheck: "false" } });
		notes.value = e?.heardLines ?? "";
		watch(notes, { typed: () => this.x.setEng((v) => (v.heardLines === notes.value ? v : { ...v, heardLines: notes.value })) });
		const acts = el.createDiv({ cls: "mlmo-acts" });
		button(acts, T.doClipCards, () => void this.cards(today, notes), "mlmo-clip-cards", "plus");
		acts.createSpan({ cls: "mlmo-muted mlmo-clip-made", text: e?.heardCards ? T.doClipCardsMade(e.heardCards) : "" });
		if (!e?.heard) button(acts, T.doClipDone, () => this.heard(today), "is-main mlmo-clip-done", "check");
		else acts.createSpan({ cls: "mlmo-muted", text: T.doClipHeard(today.title) });
	}

	private send(o: Record<string, unknown>): void {
		this.frame?.contentWindow?.postMessage(JSON.stringify(o), "https://www.youtube-nocookie.com");
	}
	private cmd(func: string, ...args: unknown[]): void {
		this.send({ event: "command", func, args });
	}

	private got(e: MessageEvent): void {
		if (!this.frame || e.source !== this.frame.contentWindow || !/^https:\/\/www\.youtube(-nocookie)?\.com$/.test(e.origin)) return;
		type Msg = { event?: string; info?: unknown };
		let d: Msg;
		try {
			d = (typeof e.data === "string" ? JSON.parse(e.data) : e.data) as Msg;
		} catch {
			return;
		}
		if (!d || typeof d !== "object") return;
		if (d.event === "onReady" || d.event === "initialDelivery" || d.event === "infoDelivery") {
			if (!this.ready) {
				this.ready = true;
				this.slow = false;
				this.repaintCtl();
			}
		}
		if (d.event === "onError") {
			const code = Number(d.info);
			if (clipGone(code)) {
				this.failed = code;
				if (this.el) this.draw(this.el);
			}
			return;
		}
		const info = d.info as { currentTime?: unknown; playbackRate?: unknown; playerState?: unknown } | null;
		if (!info || typeof info !== "object") return;
		if (typeof info.playbackRate === "number" && info.playbackRate !== this.rate) {
			this.rate = info.playbackRate;
			this.repaintCtl();
		}
		if (info.playerState === 1) this.x.host.active();
		if (typeof info.currentTime === "number") {
			this.time = info.currentTime;
			if (this.loop && this.time >= this.loop.to) this.cmd("seekTo", this.loop.from, true);
		}
	}

	private ctl: { clip: Clip; today: Clip } | null = null;
	private repaintCtl(): void {
		if (this.ctl) this.paintCtl(this.ctl.clip, this.ctl.today);
	}
	private paintCtl(clip: Clip, today: Clip): void {
		this.ctl = { clip, today };
		const el = this.el?.querySelector<HTMLElement>(".mlmo-clip-ctl");
		if (!el) return;
		el.empty();
		const acts = el.createDiv({ cls: "mlmo-acts" });
		const on = (b: HTMLButtonElement, v: boolean) => {
			b.toggleClass("is-on", v);
			b.setAttr("aria-pressed", String(v));
			b.disabled = !this.ready;
		};
		on(button(acts, T.doClipPlay, () => this.cmd("playVideo"), "", "play"), false);
		on(button(acts, T.doClipRestart, () => {
			this.loop = null;
			this.cmd("seekTo", 0, true);
			this.cmd("playVideo");
			this.repaintCtl();
		}, "", "rotate-ccw"), false);
		on(button(acts, T.doClipSlowRate, () => {
			this.rate = this.rate === 0.75 ? 1 : 0.75;
			this.cmd("setPlaybackRate", this.rate);
			this.repaintCtl();
		}, "mlmo-clip-rate"), this.rate === 0.75);
		on(button(acts, T.doClipLoop, () => {
			this.loop = this.loop ? null : loopOf(this.time);
			if (this.loop) {
				this.cmd("seekTo", this.loop.from, true);
				this.cmd("playVideo");
			}
			this.repaintCtl();
		}, "mlmo-clip-loop", "repeat"), !!this.loop);
		on(button(acts, T.doClipCc, () => {
			this.cc = !this.cc;
			if (this.cc) {
				this.cmd("loadModule", "captions");
				this.cmd("setOption", "captions", "track", { languageCode: "en" });
			} else this.cmd("unloadModule", "captions");
			this.repaintCtl();
		}, "mlmo-clip-cc", "captions"), this.cc);
		el.createEl("p", { cls: "mlmo-muted", text: this.slow ? T.doClipSlow : clip.id === today.id ? T.doClipSay : T.doClipBeforeSay });
		if (this.slow && clip.id === today.id) button(el.createDiv({ cls: "mlmo-acts" }), T.doClipNext, () => void this.next(today), "mlmo-clip-next");
	}

	/** The clip would not play: it is put aside for good and the next one is the day's. */
	private async next(today: Clip): Promise<void> {
		const m = this.m;
		if (!m.badClips.includes(today.id)) m.badClips = [...m.badClips, today.id];
		this.x.setEng((v) => ({ ...v, clip: undefined, bad: [...(v.bad ?? []), today.id] }));
		this.failed = 0;
		this.slow = false;
		await this.x.host.plugin.saveSettingsQuiet().catch((e) => console.error("[MyLogs] 아침 시작", e));
		this.x.changed();
	}

	private heard(today: Clip): void {
		const m = this.m;
		if (!m.heard.includes(today.id)) m.heard = [...m.heard, today.id];
		this.x.setEng((v) => ({ ...v, clip: today.id, heard: true }));
		void this.x.host.plugin.saveSettingsQuiet().catch((e) => console.error("[MyLogs] 아침 시작", e));
		this.x.changed();
	}

	/** Each line of the box becomes a card of 「내 말」, studied today. */
	private async cards(today: Clip, box: HTMLTextAreaElement): Promise<void> {
		if (this.busy) return;
		const lines = heardLines(box.value);
		if (!lines.length) return void new Notice(T.doClipNoLines);
		this.busy = true;
		const d = this.x.data();
		let made = 0;
		try {
			for (const l of lines) {
				await addAskedCard(this.x.host.plugin, d.element, l.ko || T.doClipFront(today.title), l.en, [T.doClipFrom(today.title, today.id)], d.today, "듣기");
				made++;
			}
		} catch (e) {
			console.error("[MyLogs] 아침 시작 듣기", e);
			new Notice(T.doEngSaveFailed);
		}
		this.busy = false;
		if (!made) return;
		// the lines that became cards leave the box; the rest stay to try again
		const rest = heardLines(box.value).slice(made).map((l) => (l.ko ? `${l.en} — ${l.ko}` : l.en)).join("\n");
		this.x.setEng((v) => ({ ...v, heardLines: rest, heardCards: (v.heardCards ?? 0) + made }));
		new Notice(T.doClipCardsMade(made));
		box.value = rest;
		this.el?.querySelector(".mlmo-clip-made")?.setText(T.doClipCardsMade(this.x.eng()?.heardCards ?? made));
	}
}
