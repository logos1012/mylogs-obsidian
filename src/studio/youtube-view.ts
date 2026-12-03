/**
 * 콘텐츠 스튜디오 「유튜브」 tab (시안 `12 Flywheel/99 작업실/유튜브 탭 설계.html`, 계획 「10-0-1」).
 *
 *   오늘 찍을 것   (진행 중 실험의 오늘 장면, 누르면 체크)
 *   기획실        아이디어 풀 + 던지기 · ① 던진 말 ② 질문 ③ 기획서 ④ 찍을 장면·스토리보드 ⑤ 제목·썸네일·첫 15초 ⑥ 기획 점검
 *   라인업        기간 겹침(간트) · 하루 부담 · 기둥 균형 · 그달 발행 자리
 *   발행 달력     월 달력(일~토), 카드를 날짜로 끌면 `publish` (실험은 시작·기획 마감도)
 *   보드          실험 6칸 · 하고 싶은 말 5칸, 끌어서 `stage`
 * A video anywhere opens its 상세 (③) in a modal. Phones: everything but AI and Higgsfield (those say
 * 「데스크톱에서 이어서」); drag-and-drop has the 상세's date and stage fields as the touch path.
 */

import { type App, Menu, Modal, moment, Notice, Platform, setIcon, Setting } from "obsidian";
import type MyLogsPlugin from "../main.ts";
import { tip } from "../ui/tip.ts";
import { drawPlaceholder } from "../wakeupjake/thumb.ts";
import { askForm, confirmDelete } from "../ui/modals.ts";
import { ampAvailable } from "./amp-ai.ts";
import { chooseFiles } from "./media.ts";
import { openPath } from "./store.ts";
import type { DraftQuestion } from "./draft.ts";
import { aiBrief, aiShots, aiYtQuestions } from "./youtube-ai.ts";
import {
	addMonths,
	AI_BRIEF,
	dailyLoad,
	dayLabel,
	dayNumber,
	diffDays,
	EXP_DAYS,
	EXP_STAGES,
	formatTitleParts,
	KIND_LABEL,
	lineup,
	LOAD_WARN_MIN,
	md,
	mdw,
	monthGrid,
	monthSummary,
	normalizeDay,
	normalizeYtQuestions,
	parseTitleParts,
	pillarBalance,
	PILLARS,
	planChecks,
	planReady,
	publishPlan,
	SB_COST_HINT,
	SEC,
	type Shot,
	type ShotIdea,
	slotStatus,
	stagesOf,
	TALK_STAGES,
	todayShots,
	type Video,
	type VideoKind,
	warnings,
	weekdayOf,
	ymOf,
	YT_Q3,
	addDays,
} from "./youtube-model.ts";
import {
	createVideo,
	DESKTOP_ONLY,
	drawEmpty,
	drawShot,
	higgsAvailable,
	loadVideos,
	readVideo,
	renameVideo,
	setFields,
	setPublish,
	setQuestions,
	setSection,
	shotAdd,
	shotEdit,
	uploadThumbnail,
	editVideo,
} from "./youtube-store.ts";
import { setSectionText, sectionsOf } from "./youtube-model.ts";

export interface YtScreenHost {
	plugin: MyLogsPlugin;
	/** Our own writes should not redraw under the cursor. */
	hush(ms?: number): void;
	rerender(): void;
	refresh(): Promise<void>;
	/** The Wake Up Jake 스튜디오 opens videos in its own 상세 screen instead of the modal. */
	open?(v: Video): void;
	/** Rendered inside the Wake Up Jake 스튜디오 (no 「스튜디오로」 link). */
	embedded?: boolean;
}

type Sub = "plan" | "lineup" | "cal" | "board";
const SUBS: [Sub, string][] = [["plan", "기획실"], ["lineup", "라인업"], ["cal", "발행 달력"], ["board", "보드"]];
const DRAG = "text/x-yt";
const err = (e: unknown) => new Notice(`MyLogs: ${e instanceof Error ? e.message : String(e)}`, 10000);
const today = () => moment().format("YYYY-MM-DD");
const ymLabel = (ym: string) => `${ym.slice(0, 4)}년 ${Number(ym.slice(5, 7))}월`;
const PLAN_STAGES: Record<VideoKind, string[]> = { exp: ["아이디어", "기획"], talk: ["아이디어", "쓰는 중"] };
const EXP_STEPS = ["① 던진 말", "② 질문", "③ 기획서", "④ 찍을 장면", "⑤ 제목·썸네일", "⑥ 기획 점검"];
const TALK_STEPS = ["① 던진 말", "② 써 놓은 것", "③ 하고 싶은 말", "④ 찍을 장면", "⑤ 제목·썸네일", "⑥ 점검"];

interface Busy {
	label: string;
	start: number;
	abort: AbortController;
}

export class YoutubeScreen {
	sub: Sub = "plan";
	videos: Video[] = [];
	private month = ymOf(today());
	private luMonth = ymOf(today());
	private sel = "";
	private step = 0;
	private throwText = "";
	private throwKind: VideoKind = "exp";
	private busy: Busy | null = null;
	private timer = 0;
	private ideas: ShotIdea[] = [];
	private ideasFor = "";
	private drawing = new Set<string>();
	private showAnytime = false;
	private modal: VideoModal | null = null;

	constructor(readonly host: YtScreenHost) {}

	private get plugin() {
		return this.host.plugin;
	}

	async load(): Promise<void> {
		this.videos = await loadVideos(this.plugin);
		if (this.sel && !this.videos.some((v) => v.path === this.sel)) this.sel = "";
		this.modal?.sync(this.videos);
	}

	selected(): Video | null {
		return this.videos.find((v) => v.path === this.sel) ?? null;
	}

	lumiItem(): string {
		const v = this.sub === "plan" ? this.selected() : null;
		return v ? `유튜브 ${KIND_LABEL[v.kind]} 「${v.title}」 (${v.path})` : `유튜브 탭 — ${SUBS.find((s) => s[0] === this.sub)?.[1]}`;
	}

	/** Shots due today (the tab's number). */
	dueCount(): number {
		return todayShots(this.videos, today()).due.length;
	}

	stop(): void {
		this.busy?.abort.abort();
	}

	/** Write, then refresh; errors become a Notice. */
	private async act(fn: () => Promise<unknown>): Promise<void> {
		this.host.hush(2500);
		try {
			await fn();
		} catch (e) {
			err(e);
		}
		await this.host.refresh();
	}

	private async ai<T>(label: string, fn: (signal: AbortSignal) => Promise<T>): Promise<T | null> {
		if (!ampAvailable(this.plugin)) {
			new Notice(DESKTOP_ONLY);
			return null;
		}
		if (this.busy) return null;
		const abort = new AbortController();
		this.busy = { label, start: Date.now(), abort };
		this.host.rerender();
		this.timer = window.setInterval(() => {
			const el = document.querySelector(".st-yt-busy-t");
			if (el && this.busy) el.setText(`${this.busy.label} ${Math.round((Date.now() - this.busy.start) / 1000)}초`);
		}, 1000);
		try {
			return await fn(abort.signal);
		} catch (e) {
			if (!abort.signal.aborted) err(e);
			return null;
		} finally {
			window.clearInterval(this.timer);
			this.busy = null;
			this.host.rerender();
		}
	}

	// ───────────────────────── render ─────────────────────────

	render(root: HTMLElement): void {
		const wrap = root.createDiv({ cls: "st-yt" });
		this.renderToday(wrap);
		const nav = wrap.createDiv({ cls: "st-row st-wrap st-yt-nav" });
		const seg = nav.createDiv({ cls: "st-seg" });
		for (const [k, label] of SUBS) {
			const b = seg.createEl("button", { cls: k === this.sub ? "is-on" : "", text: label, attr: { type: "button" } });
			b.addEventListener("click", () => {
				this.sub = k;
				this.host.rerender();
			});
		}
		nav.createDiv({ cls: "st-grow" });
		if (!this.host.embedded) {
			const wj = nav.createEl("button", { cls: "st-btn is-sm", text: "Wake Up Jake 스튜디오 →", attr: { type: "button" } });
			tip(wj, "한 달 실험 카드 · 찍은 소스 · 화·목 발행 달력 (Flywheel F-12)");
			wj.addEventListener("click", () => void import("../wakeupjake/view.ts").then((m) => m.activateWakeUpJake(this.plugin)));
		}
		nav.createSpan({ cls: "st-chip-k is-exp", text: "● 실험" });
		nav.createSpan({ cls: "st-chip-k is-talk", text: "● 하고 싶은 말" });
		if (this.busy) {
			const b = wrap.createDiv({ cls: "st-banner st-row" });
			b.createSpan({ cls: "st-grow st-yt-busy-t", text: `${this.busy.label} ${Math.round((Date.now() - this.busy.start) / 1000)}초` });
			const stop = b.createEl("button", { cls: "st-btn is-sm", text: "멈추기", attr: { type: "button" } });
			stop.addEventListener("click", () => this.busy?.abort.abort());
		}
		if (this.sub === "plan") this.renderPlan(wrap);
		else if (this.sub === "lineup") this.renderLineup(wrap);
		else if (this.sub === "cal") this.renderCalendar(wrap);
		else this.renderBoard(wrap);
	}

	// ── 오늘 찍을 것 ──

	private renderToday(wrap: HTMLElement): void {
		const { due, anytime } = todayShots(this.videos, today());
		if (!due.length && !anytime.length) return;
		const box = wrap.createDiv({ cls: "st-yt-today" });
		const h = box.createDiv({ cls: "st-row st-wrap" });
		h.createEl("h3", { text: "오늘 찍을 것" });
		h.createSpan({ cls: "st-faint st-small", text: "누르면 찍음으로 체크돼요" });
		h.createDiv({ cls: "st-grow" });
		if (anytime.length) {
			const any = h.createEl("button", { cls: `st-btn is-sm is-ghost${this.showAnytime ? " is-on" : ""}`, text: `언제든 ${anytime.length}`, attr: { type: "button" } });
			tip(any, "찍을 날이 「아무 때나」인 장면");
			any.addEventListener("click", () => {
				this.showAnytime = !this.showAnytime;
				this.host.rerender();
			});
		}
		const row = box.createDiv({ cls: "st-yt-shots" });
		for (const d of [...due, ...(this.showAnytime ? anytime : [])]) {
			const b = row.createEl("button", { cls: "st-yt-due", attr: { type: "button" } });
			setIcon(b.createSpan({ cls: "st-yt-box" }), "square");
			b.createSpan({ cls: "st-yt-due-t", text: `${d.shot.num ? `${d.shot.num} ` : ""}${d.shot.title}` });
			b.createSpan({ cls: "st-faint st-tiny", text: `${d.video.title} · ${d.day}일차` });
			if (d.shot.need === "필수") b.createSpan({ cls: "st-yt-need", text: "필수" });
			b.addEventListener("click", () => void this.act(() => shotEdit(this.plugin, d.video.path, d.shot, { done: true })));
		}
	}

	// ── shared bits ──

	private thumb(parent: HTMLElement, v: Video, cls = ""): HTMLElement {
		const t = parent.createDiv({ cls: `st-yt-thumb k-${v.kind}${v.thumbnail ? "" : " is-empty"} ${cls}` });
		if (v.thumbnail) t.createEl("img", { attr: { src: v.thumbnail, alt: "", loading: "lazy", draggable: "false" } });
		else drawPlaceholder(t, v, today(), true);
		t.createSpan({ cls: "st-yt-dot" });
		return t;
	}

	private stageChip(parent: HTMLElement, v: Video, withKind = false): void {
		parent.createSpan({ cls: `st-yt-chip k-${v.kind}`, text: withKind ? `${KIND_LABEL[v.kind]} · ${v.stage}` : v.stage });
	}

	private draggable(el: HTMLElement, v: Video): void {
		if (Platform.isMobile) return;
		el.draggable = true;
		el.addEventListener("dragstart", (ev) => {
			ev.dataTransfer?.setData(DRAG, v.path);
			ev.dataTransfer?.setData("text/plain", v.title);
			el.addClass("is-dragging");
		});
		el.addEventListener("dragend", () => el.removeClass("is-dragging"));
	}

	private dropTarget(el: HTMLElement, onDrop: (path: string) => void): void {
		el.addEventListener("dragover", (ev) => {
			if (!ev.dataTransfer?.types.includes(DRAG)) return;
			ev.preventDefault();
			el.addClass("is-drop");
		});
		el.addEventListener("dragleave", () => el.removeClass("is-drop"));
		el.addEventListener("drop", (ev) => {
			const p = ev.dataTransfer?.getData(DRAG);
			el.removeClass("is-drop");
			if (!p) return;
			ev.preventDefault();
			onDrop(p);
		});
	}

	openDetail(v: Video): void {
		if (this.host.open) return this.host.open(v);
		this.modal = new VideoModal(this.plugin.app, this, v);
		this.modal.onClosed = () => (this.modal = null);
		this.modal.open();
	}

	/** Show `v` in the 기획 flow (the Wake Up Jake 상세 「기획」 tab sets this before `renderFlow`). */
	select(v: Video, step?: number): void {
		if (this.sel !== v.path) this.step = 0;
		this.sel = v.path;
		if (step !== undefined) this.step = step;
	}

	openPlan(v: Video): void {
		this.sub = "plan";
		this.sel = v.path;
		this.step = 0;
		this.host.rerender();
	}

	/** 발행일 (drop, 상세, 루미 uses the store directly): for experiments not yet 진행, ask before overwriting start/plan_by. */
	async applyPublish(v: Video, date: string): Promise<void> {
		if (date === v.publish) return;
		const plan = publishPlan(v, date, this.plugin.settings.youtube);
		let overwrite = true;
		if (date && plan.conflicts.length) {
			const a = await askChoice(this.plugin.app, `「${v.title}」 발행일 ${mdw(date)}`, ["시작일·기획 마감이 이미 있어요. 새 발행일에 맞춰 바꿀까요?", ...plan.conflicts], [
				["over", "바꾸기", true],
				["keep", "발행일만"],
			]);
			if (!a) return;
			overwrite = a === "over";
		}
		await this.act(async () => {
			const nv = await setPublish(this.plugin, v.path, date, overwrite);
			if (!date) new Notice(`「${v.title}」 발행일을 비웠어요.`);
			else new Notice(`「${v.title}」 발행일 ${mdw(date)}${nv.kind === "exp" && plan.patch.start && overwrite ? ` → 시작 ${md(nv.start)}, 기획 마감 ${md(nv.planBy)}` : ""}`, 6000);
		});
	}

	// ───────────────────────── ⓪ 기획실 ─────────────────────────

	renderPlan(wrap: HTMLElement): void {
		const grid = wrap.createDiv({ cls: "st-yt-plan" });
		const pool = grid.createDiv({ cls: "st-yt-pool" });
		this.renderThrow(pool);
		const ideas = this.videos.filter((v) => PLAN_STAGES[v.kind].includes(v.stage)).sort((a, b) => b.updated.localeCompare(a.updated) || a.title.localeCompare(b.title));
		pool.createEl("h4", { cls: "st-small st-muted", text: `아이디어 풀 · ${ideas.length}` });
		if (!ideas.length) pool.createDiv({ cls: "st-faint st-small", text: "위에 한 줄을 던지면 여기에 쌓여요." });
		for (const v of ideas) {
			const c = pool.createDiv({ cls: `st-yt-card is-pool${v.path === this.sel ? " is-sel" : ""}` });
			const said = v.thrown[0]?.text ?? "";
			c.createDiv({ cls: "st-yt-say", text: said ? `"${said.split("\n")[0]}"` : v.title });
			if (said) c.createDiv({ cls: "st-tiny st-faint st-ellipsis", text: v.title });
			const m = c.createDiv({ cls: "st-yt-meta" });
			this.stageChip(m, v, true);
			const done = this.stepDone(v).filter(Boolean).length;
			m.createSpan({ cls: "st-tiny st-faint", text: `${done}/6` });
			c.addEventListener("click", () => {
				if (this.sel !== v.path) this.step = 0;
				this.sel = v.path;
				this.host.rerender();
			});
		}
		const others = this.videos.filter((v) => !PLAN_STAGES[v.kind].includes(v.stage));
		if (others.length) {
			const more = pool.createEl("details", { cls: "st-yt-more" });
			more.createEl("summary", { cls: "st-small st-muted", text: `기획이 끝난 영상 · ${others.length}` });
			for (const v of others) {
				const a = more.createDiv({ cls: `st-yt-mini${v.path === this.sel ? " is-sel" : ""}` });
				a.createSpan({ cls: "st-grow st-ellipsis", text: v.title });
				this.stageChip(a, v);
				a.addEventListener("click", () => {
					this.sel = v.path;
					this.step = 0;
					this.host.rerender();
				});
			}
		}
		const main = grid.createDiv({ cls: "st-yt-flow" });
		const v = this.selected();
		if (!v) {
			main.createDiv({ cls: "st-empty", text: "왼쪽에서 아이디어를 고르거나, 한 줄을 던져 보세요." });
			return;
		}
		this.renderFlow(main, v);
	}

	private renderThrow(pool: HTMLElement): void {
		const box = pool.createDiv({ cls: "st-yt-throw" });
		const ta = box.createEl("textarea", { attr: { rows: "2", placeholder: this.throwKind === "exp" ? "떠오른 실험을 한 줄로 던지기" : "하고 싶은 말을 한 줄로 던지기", spellcheck: "false" } });
		ta.value = this.throwText;
		ta.addEventListener("input", () => (this.throwText = ta.value));
		const row = box.createDiv({ cls: "st-row" });
		const seg = row.createDiv({ cls: "st-seg" });
		for (const [k, label] of [["exp", "실험"], ["talk", "말"]] as [VideoKind, string][]) {
			const b = seg.createEl("button", { cls: k === this.throwKind ? "is-on" : "", text: label, attr: { type: "button" } });
			b.addEventListener("click", () => {
				this.throwKind = k;
				this.host.rerender();
			});
		}
		row.createDiv({ cls: "st-grow" });
		const go = row.createEl("button", { cls: "st-btn mod-cta is-sm", text: "던지기", attr: { type: "button" } });
		const run = () => void this.throwLine();
		go.addEventListener("click", run);
		ta.addEventListener("keydown", (ev) => {
			if (ev.key === "Enter" && !ev.shiftKey && !ev.isComposing) {
				ev.preventDefault();
				run();
			}
		});
		box.createDiv({ cls: "st-tiny st-faint", text: "⏎ 던지기 · 말 그대로 「던진 말」에 남아요" });
	}

	private async throwLine(): Promise<void> {
		const said = this.throwText.trim();
		if (!said) return void new Notice("던질 말을 적어 주세요.");
		let v: Video | null = null;
		this.host.hush(2500);
		try {
			v = await createVideo(this.plugin, this.throwKind, said);
			this.throwText = "";
		} catch (e) {
			err(e);
		}
		await this.host.refresh();
		if (!v) return;
		this.sel = v.path;
		this.step = v.kind === "exp" ? 1 : 0;
		this.host.rerender();
		if (v.kind === "exp" && ampAvailable(this.plugin)) await this.askQuestions(v);
	}

	private stepDone(v: Video): boolean[] {
		const tp = parseTitleParts(v.sec[SEC.title] ?? "");
		if (v.kind === "exp")
			return [
				v.thrown.length > 0,
				v.qa.length > 1 && v.qa.every((q) => q.answer.trim()),
				!!(v.sec[SEC.hypo] && v.sec[SEC.method]),
				v.shots.some((s) => s.need === "필수"),
				!!tp.titles.trim(),
				planReady(v) && v.stage !== "아이디어",
			];
		return [v.thrown.length > 0, !!v.sec[SEC.written] || v.sources.length > 0, !!(v.sec[SEC.say] && v.sec[SEC.order]), v.shots.length > 0, !!tp.titles.trim(), planReady(v)];
	}

	renderFlow(main: HTMLElement, v: Video): void {
		const head = main.createDiv({ cls: "st-row st-wrap st-yt-fhead" });
		const title = head.createEl("input", { cls: "st-yt-title st-grow", attr: { type: "text", "aria-label": "제목" } });
		title.value = v.title;
		title.addEventListener("change", () => {
			const t = title.value.trim();
			if (!t || t === v.title) return;
			void this.act(async () => {
				const nv = await renameVideo(this.plugin, v.path, t);
				this.sel = nv.path;
			});
		});
		this.stageChip(head, v, true);
		if (v.id) head.createSpan({ cls: "st-tiny st-faint", text: v.id });
		const open = head.createEl("button", { cls: "st-btn is-sm is-ghost", text: "노트 열기", attr: { type: "button" } });
		open.addEventListener("click", () => void openPath(this.plugin, v.path));
		const det = head.createEl("button", { cls: "st-btn is-sm is-ghost", text: "상세", attr: { type: "button" } });
		det.addEventListener("click", () => this.openDetail(v));

		const names = v.kind === "exp" ? EXP_STEPS : TALK_STEPS;
		const done = this.stepDone(v);
		const steps = main.createDiv({ cls: "st-yt-steps" });
		names.forEach((n, i) => {
			const b = steps.createEl("button", { cls: `${i === this.step ? "is-now" : done[i] ? "is-done" : ""}`, text: n, attr: { type: "button" } });
			b.addEventListener("click", () => {
				this.step = i;
				this.host.rerender();
			});
		});
		const body = main.createDiv({ cls: "st-yt-step" });
		if (v.kind === "exp") [() => this.stepThrown(body, v), () => this.stepQuestions(body, v), () => this.stepBrief(body, v), () => this.stepShots(body, v), () => this.stepTitle(body, v), () => this.stepCheck(body, v)][this.step]?.();
		else [() => this.stepThrown(body, v), () => this.stepWritten(body, v), () => this.stepSay(body, v), () => this.stepShots(body, v), () => this.stepTitle(body, v), () => this.stepCheck(body, v)][this.step]?.();
		const nav = main.createDiv({ cls: "st-row st-yt-stepnav" });
		if (this.step > 0) {
			const p = nav.createEl("button", { cls: "st-btn is-sm is-ghost", text: "‹ 이전", attr: { type: "button" } });
			p.addEventListener("click", () => {
				this.step--;
				this.host.rerender();
			});
		}
		nav.createDiv({ cls: "st-grow" });
		if (this.step < names.length - 1) {
			const n = nav.createEl("button", { cls: "st-btn is-sm mod-cta", text: `다음: ${names[this.step + 1].slice(2)} ›`, attr: { type: "button" } });
			n.addEventListener("click", () => {
				this.step++;
				this.host.rerender();
			});
		}
	}

	private sec(parent: HTMLElement, label: string, badge?: [string, string]): HTMLElement {
		const s = parent.createDiv({ cls: "st-yt-sec" });
		const h = s.createEl("h4", { text: label });
		if (badge) h.createSpan({ cls: `st-yt-badge ${badge[0]}`, text: badge[1] });
		return s;
	}

	/** A textarea bound to one section (saved on change, the user's words as typed). */
	private sectionField(parent: HTMLElement, v: Video, heading: string, o: { label?: string; badge?: [string, string]; hint?: string; rows?: number; placeholder?: string; full?: boolean } = {}): void {
		const s = this.sec(parent, o.label ?? heading, o.badge);
		if (o.full) s.addClass("is-full");
		if (o.hint) s.createDiv({ cls: "st-tiny st-muted", text: o.hint });
		const ta = s.createEl("textarea", { cls: "st-yt-ta", attr: { rows: String(o.rows ?? 3), placeholder: o.placeholder ?? "", spellcheck: "false" } });
		ta.value = v.sec[heading] ?? "";
		ta.addEventListener("change", () => void this.act(() => setSection(this.plugin, v.path, heading, ta.value)));
	}

	private stepThrown(body: HTMLElement, v: Video): void {
		const s = this.sec(body, "던진 말", ["is-me", "원문"]);
		if (!v.thrown.length) s.createDiv({ cls: "st-faint", text: "던진 말이 없어요." });
		for (const t of v.thrown) {
			const r = s.createDiv({ cls: "st-yt-thrown" });
			r.createSpan({ text: `"${t.text}"` });
			if (t.date) r.createSpan({ cls: "st-tiny st-faint", text: ` — ${t.date}` });
		}
		s.createDiv({ cls: "st-tiny st-faint", text: "말한 그대로 남겨요. 고치지 않아요." });
	}

	private stepQuestions(body: HTMLElement, v: Video): void {
		const qs = normalizeYtQuestions(v.qa);
		const ai = qs.slice(0, -1);
		const fixed = qs[qs.length - 1];
		const grid = body.createDiv({ cls: "st-yt-qa" });
		const save = (next: DraftQuestion[]) => void this.act(() => setQuestions(this.plugin, v.path, next));
		ai.forEach((q, i) => {
			const c = grid.createDiv({ cls: "st-yt-card is-q" });
			const h = c.createDiv({ cls: "st-row" });
			h.createEl("h5", { cls: "st-grow", text: q.text });
			h.createSpan({ cls: "st-yt-badge is-ai", text: q.by === "AI" ? "AI 질문" : "내 질문" });
			const re = h.createEl("button", { cls: "clickable-icon", attr: { type: "button", "aria-label": "다시 받기" } });
			setIcon(re, "refresh-cw");
			tip(re, ampAvailable(this.plugin) ? "이 질문을 버리고 새로 받기" : DESKTOP_ONLY);
			re.disabled = !!this.busy || !ampAvailable(this.plugin);
			re.addEventListener("click", () => void this.askQuestions(v, i));
			const x = h.createEl("button", { cls: "clickable-icon", attr: { type: "button", "aria-label": "빼기" } });
			setIcon(x, "x");
			x.addEventListener("click", () => save(qs.filter((_, j) => j !== i)));
			const ta = c.createEl("textarea", { cls: "st-yt-ta", attr: { rows: "3", placeholder: "답 — 말하듯 짧게", spellcheck: "false" } });
			ta.value = q.answer;
			ta.addEventListener("change", () => save(qs.map((x2, j) => (j === i ? { ...x2, answer: ta.value } : x2))));
		});
		if (ai.length < 2) {
			const c = grid.createDiv({ cls: "st-yt-card is-q is-ghost" });
			if (ampAvailable(this.plugin)) {
				const b = c.createEl("button", { cls: "st-btn mod-cta is-sm", text: ai.length ? "질문 하나 더 받기" : "질문 받기", attr: { type: "button" } });
				b.disabled = !!this.busy;
				b.addEventListener("click", () => void this.askQuestions(v));
			} else c.createDiv({ cls: "st-tiny st-faint", text: "질문 받기는 데스크톱에서 이어서. 직접 적어도 돼요." });
			const own = c.createEl("input", { cls: "st-search", attr: { type: "text", placeholder: "＋ 내 질문 (Enter)" } });
			own.addEventListener("keydown", (ev) => {
				if (ev.key !== "Enter" || ev.isComposing || !own.value.trim()) return;
				save([...ai, { text: own.value.trim(), by: "나", answer: "" }, fixed]);
			});
		}
		const c = grid.createDiv({ cls: "st-yt-card is-q" });
		const h = c.createDiv({ cls: "st-row" });
		h.createEl("h5", { cls: "st-grow", text: YT_Q3 });
		h.createSpan({ cls: "st-yt-badge is-ai", text: "고정 질문" });
		const ta = c.createEl("textarea", { cls: "st-yt-ta", attr: { rows: "3", placeholder: "답 — 말하듯 짧게", spellcheck: "false" } });
		ta.value = fixed.answer;
		ta.addEventListener("change", () => save(qs.map((x2, j) => (j === qs.length - 1 ? { ...x2, answer: ta.value } : x2))));
		body.createDiv({ cls: "st-tiny st-faint", text: "답은 적은 그대로 노트 「기획 질문」에 남아요." });
	}

	/** 질문 1·2 from the AI (`replace` = the index of the one thrown away). */
	async askQuestions(v: Video, replace?: number): Promise<void> {
		const qs = normalizeYtQuestions(v.qa);
		const ai = qs.slice(0, -1);
		const count = (replace !== undefined ? 1 : Math.max(1, 2 - ai.length)) as 1 | 2;
		const got = await this.ai("질문 만드는 중…", (signal) => aiYtQuestions(this.plugin, v, ai.map((q) => q.text), count, signal));
		if (!got) return;
		if (!got.length) return void new Notice("쓸 만한 질문이 안 나왔어요. 다시 받거나 직접 적어 주세요.");
		await this.act(async () => {
			const cur = await readVideo(this.plugin, v.path);
			const now = normalizeYtQuestions(cur.qa);
			const others = now.slice(0, -1);
			const fresh = got.map((text) => ({ text, by: "AI", answer: "" }));
			if (replace !== undefined && others[replace]) others[replace] = fresh[0];
			else for (const q of fresh) if (others.length < 2) others.push(q);
			await setQuestions(this.plugin, v.path, [...others, now[now.length - 1]]);
		});
	}

	private stepBrief(body: HTMLElement, v: Video): void {
		const top = body.createDiv({ cls: "st-row st-wrap" });
		const empty = AI_BRIEF.filter((h) => !v.sec[h]);
		const b = top.createEl("button", { cls: "st-btn is-sm", text: "✦ AI 초안 (빈 칸만)", attr: { type: "button" } });
		b.disabled = !!this.busy || !empty.length || !ampAvailable(this.plugin);
		tip(b, !ampAvailable(this.plugin) ? DESKTOP_ONLY : empty.length ? `${empty.join(" · ")}을(를) 던진 말과 답으로 채워요. 가설·방법은 쓰지 않아요.` : "AI가 채울 빈 칸이 없어요.");
		b.addEventListener("click", () => void this.draftBrief(v));
		top.createSpan({ cls: "st-tiny st-faint", text: "가설·방법은 내 말로만. AI는 한 문장·잴 것·회고 질문·예상 결말의 빈 칸만 초안을 써요." });
		const g = body.createDiv({ cls: "st-yt-brief" });
		this.sectionField(g, v, SEC.one, { badge: ["is-ai", "AI 초안 가능"], hint: "「누가 · 무엇을 한다」 한 문장. 영상의 목적지 하나만.", rows: 2, full: true });
		this.sectionField(g, v, SEC.hypo, { badge: ["is-me", "내 말"], rows: 3 });
		this.sectionField(g, v, SEC.method, { badge: ["is-me", "내 말"], hint: "한 달 동안 무엇을, 얼마나, 어떤 도구로", rows: 3 });
		this.sectionField(g, v, SEC.measure, { badge: ["is-ai", "AI 초안 가능"], hint: "무엇이 바뀌면 「달라졌다」고 할까 — 한 줄에 하나", rows: 3 });
		const dm = this.sec(g, "매일 드는 시간");
		const row = dm.createDiv({ cls: "st-row" });
		const n = row.createEl("input", { cls: "st-yt-num", attr: { type: "number", min: "0", step: "5", placeholder: "30" } });
		n.value = v.dailyMin === null ? "" : String(v.dailyMin);
		row.createSpan({ text: "분" });
		row.createSpan({ cls: "st-tiny st-muted", text: "라인업 하루 부담 계산에 쓰여요" });
		n.addEventListener("change", () => {
			const x = n.value.trim();
			if (x && !(Number(x) >= 0)) return void new Notice("분은 0 이상의 숫자로 적어 주세요.");
			void this.act(() => setFields(this.plugin, v.path, { daily_min: x ? String(Math.round(Number(x))) : "" }));
		});
		const pl = this.sec(g, "기둥");
		const sel = pl.createEl("select", { cls: "dropdown" });
		for (const p of ["", ...PILLARS]) sel.createEl("option", { value: p, text: p || "(고르지 않음)" });
		if (v.pillar && !(PILLARS as readonly string[]).includes(v.pillar)) sel.createEl("option", { value: v.pillar, text: v.pillar });
		sel.value = v.pillar;
		sel.addEventListener("change", () => void this.act(() => setFields(this.plugin, v.path, { pillar: sel.value })));
		this.sectionField(g, v, SEC.retroQ, { badge: ["is-ai", "AI 초안 가능"], hint: "음성 메모를 남길 때 답할 질문 — 답이 그대로 줄거리가 돼요", rows: 4, full: true });
		this.sectionField(g, v, SEC.ending, { badge: ["is-ai", "AI 초안 가능"], hint: "맞으면 / 틀리면 — 어느 쪽이든 영상이 되는지", rows: 3, full: true });
	}

	private async draftBrief(v: Video): Promise<void> {
		const want = AI_BRIEF.filter((h) => !v.sec[h]);
		if (!want.length) return;
		const r = await this.ai("기획서 초안 쓰는 중…", (signal) => aiBrief(this.plugin, v, [...want], signal));
		if (!r) return;
		const keys = Object.keys(r);
		if (!keys.length) return void new Notice("채울 만한 초안이 안 나왔어요.");
		await this.act(() =>
			editVideo(this.plugin, v.path, (t, cur) => {
				let out = t;
				// only sections that are still empty (the user may have typed meanwhile)
				for (const h of keys) if (!cur.sec[h]) out = setSectionText(out, h, r[h], sectionsOf(cur.kind));
				return out;
			}),
		);
		new Notice(`초안을 채웠어요: ${keys.join(" · ")}. 고쳐서 내 말로 만들어 주세요.`);
	}

	private stepWritten(body: HTMLElement, v: Video): void {
		this.sectionField(body, v, SEC.written, { hint: "2~3일 써 놓은 글 링크와 한 줄 (Daily Pad 메모 · Diary · 원고)", rows: 5, placeholder: "- [[2026-12-05]] 메모 앱 바꾼 이야기" });
		if (v.sources.length) {
			const s = this.sec(body, "sources");
			for (const x of v.sources) s.createDiv({ cls: "st-small", text: x });
		}
	}

	private stepSay(body: HTMLElement, v: Video): void {
		this.sectionField(body, v, SEC.say, { badge: ["is-me", "내 말"], hint: "한 문장", rows: 2 });
		this.sectionField(body, v, SEC.order, { hint: "세 덩어리 정도", rows: 5 });
	}

	// ── ④ 찍을 장면 · 스토리보드 ──

	stepShots(body: HTMLElement, v: Video): void {
		const top = body.createDiv({ cls: "st-row st-wrap" });
		if (v.kind === "exp") {
			const sug = top.createEl("button", { cls: "st-btn is-sm", text: "✦ 이 실험만의 장면 제안", attr: { type: "button" } });
			sug.disabled = !!this.busy || !ampAvailable(this.plugin);
			if (!ampAvailable(this.plugin)) tip(sug, DESKTOP_ONLY);
			sug.addEventListener("click", () => void this.suggestShots(v));
		}
		const empty = v.shots.filter((s) => !s.sb).length;
		const all = top.createEl("button", { cls: "st-btn is-sm", text: `빈 칸 모두 그리기${empty ? ` (${empty})` : ""}`, attr: { type: "button" } });
		all.disabled = !empty || !higgsAvailable() || this.drawing.size > 0;
		tip(all, higgsAvailable() ? `Higgsfield nano_banana_flash · ${SB_COST_HINT}${empty ? ` · 약 ${(empty * 1.5).toFixed(1)}크레딧` : ""}` : DESKTOP_ONLY);
		all.addEventListener("click", () => void this.drawAll(v));
		top.createDiv({ cls: "st-grow" });
		top.createSpan({ cls: "st-tiny st-faint", text: `${SB_COST_HINT}${v.sbRef ? " · 인물 기준 있음" : ""}` });

		if (this.ideasFor === v.path && this.ideas.length) {
			const box = body.createDiv({ cls: "st-yt-ideas" });
			box.createEl("h4", { text: "제안된 장면 — 넣을 것만 고르세요" });
			for (const idea of this.ideas) {
				const r = box.createDiv({ cls: "st-row" });
				r.createSpan({ cls: "st-grow", text: `${idea.title}${idea.desc ? ` — ${idea.desc}` : ""}` });
				r.createSpan({ cls: "st-yt-day", text: dayLabel(idea.day) });
				const ok = r.createEl("button", { cls: "st-btn is-sm mod-cta", text: "넣기", attr: { type: "button" } });
				ok.addEventListener("click", () => {
					this.ideas = this.ideas.filter((x) => x !== idea);
					void this.act(() => shotAdd(this.plugin, v.path, idea));
				});
				const no = r.createEl("button", { cls: "st-btn is-sm is-ghost", text: "버리기", attr: { type: "button" } });
				no.addEventListener("click", () => {
					this.ideas = this.ideas.filter((x) => x !== idea);
					this.host.rerender();
				});
			}
		}
		this.storyboard(body, v, true);
		this.shotForm(body, v);
	}

	/** All shots as one storyboard page: a grid of 16:9 frames. */
	storyboard(parent: HTMLElement, v: Video, editable: boolean): void {
		const sheet = parent.createDiv({ cls: `st-yt-sheet${editable ? "" : " is-mini"}` });
		const filled = v.shots.filter((s) => s.sb).length;
		const h = sheet.createDiv({ cls: "st-row st-yt-sheet-h" });
		h.createSpan({ cls: "st-grow", text: `스토리보드 · ${v.title}` });
		h.createSpan({ cls: "st-tiny st-faint", text: `그림 ${filled}/${v.shots.length} · 찍음 ${v.shots.filter((s) => s.done).length}/${v.shots.length}` });
		if (!v.shots.length) {
			sheet.createDiv({ cls: "st-faint st-small st-pad", text: "아직 장면이 없어요. 아래에서 더해 주세요." });
			return;
		}
		const grid = sheet.createDiv({ cls: "st-yt-frames" });
		for (const s of v.shots) {
			const key = `${v.path}#${s.num || s.raw}`;
			const f = grid.createDiv({ cls: `st-yt-frame${s.done ? " is-done" : ""}` });
			const top = f.createDiv({ cls: "st-yt-fh" });
			const cb = top.createEl("input", { attr: { type: "checkbox", "aria-label": "찍음" } });
			cb.checked = s.done;
			cb.addEventListener("change", () => void this.act(() => shotEdit(this.plugin, v.path, s, { done: cb.checked })));
			if (s.num) top.createSpan({ cls: "st-yt-fn", text: s.num });
			top.createSpan({ cls: "st-yt-ft st-ellipsis", text: s.title });
			const img = f.createDiv({ cls: `st-yt-img${s.sb ? "" : " is-empty"}` });
			if (this.drawing.has(key)) img.createSpan({ cls: "st-tiny", text: "그리는 중…" });
			else if (s.sb) img.createEl("img", { attr: { src: s.sb, alt: s.title, loading: "lazy", draggable: "false" } });
			else img.createSpan({ cls: "st-tiny", text: "그림 없음" });
			if (s.desc) f.createDiv({ cls: "st-yt-fd", text: s.desc });
			const foot = f.createDiv({ cls: "st-yt-ff" });
			if (s.day) foot.createSpan({ cls: "st-yt-day", text: dayLabel(s.day) });
			if (s.need === "필수") foot.createSpan({ cls: "st-yt-need", text: "필수" });
			if (s.job && s.job === v.sbRef) foot.createSpan({ cls: "st-yt-ref", text: "인물 기준" });
			if (!editable) continue;
			foot.createDiv({ cls: "st-grow" });
			if (higgsAvailable()) {
				const d = foot.createEl("button", { cls: "st-btn is-sm is-ghost", text: s.sb ? "다시 그리기" : "그리기", attr: { type: "button" } });
				d.disabled = this.drawing.size > 0;
				tip(d, `Higgsfield · ${SB_COST_HINT}`);
				d.addEventListener("click", () => void this.drawOne(v, s));
			}
			const more = foot.createEl("button", { cls: "clickable-icon", attr: { type: "button", "aria-label": "장면 메뉴" } });
			setIcon(more, "more-horizontal");
			more.addEventListener("click", (ev) => {
				const m = new Menu();
				m.addItem((i) => i.setTitle("고치기").setIcon("pencil").onClick(() => void this.editShotForm(v, s)));
				if (s.job) m.addItem((i) => i.setTitle(s.job === v.sbRef ? "인물 기준 풀기" : "이 그림을 인물 기준으로").setIcon("user").onClick(() => void this.act(() => setFields(this.plugin, v.path, { sb_ref: s.job === v.sbRef ? "" : s.job }))));
				if (s.sb) m.addItem((i) => i.setTitle("그림 열기").setIcon("image").onClick(() => window.open(s.sb)));
				m.addSeparator();
				m.addItem((i) => i.setTitle("지우기").setIcon("trash").onClick(() => void this.deleteShot(v, s)));
				m.showAtMouseEvent(ev);
			});
		}
	}

	private shotForm(body: HTMLElement, v: Video): void {
		const f = body.createDiv({ cls: "st-yt-add st-row st-wrap" });
		const t = f.createEl("input", { cls: "st-search", attr: { type: "text", placeholder: "장면 이름 (예: 책 펴는 손)" } });
		const d = f.createEl("input", { cls: "st-search st-grow", attr: { type: "text", placeholder: "설명 — 화면에 보이는 것" } });
		const day = f.createEl("input", { cls: "st-search st-yt-dayin", attr: { type: "text", placeholder: "찍을 날", list: "st-yt-days" } });
		const dl = f.createEl("datalist", { attr: { id: "st-yt-days" } });
		for (const x of ["1", "1-2", "매주", "15", "30", "아무 때나"]) dl.createEl("option", { value: x });
		const needLbl = f.createEl("label", { cls: "st-small st-row" });
		const need = needLbl.createEl("input", { attr: { type: "checkbox" } });
		needLbl.appendText("필수");
		const add = f.createEl("button", { cls: "st-btn is-sm", text: "＋ 장면", attr: { type: "button" } });
		const go = () => {
			if (!t.value.trim()) return void new Notice("장면 이름을 적어 주세요.");
			void this.act(() => shotAdd(this.plugin, v.path, { title: t.value, desc: d.value, day: normalizeDay(day.value) || day.value.trim(), need: need.checked ? "필수" : "" }));
		};
		add.addEventListener("click", go);
		for (const el of [t, d, day]) el.addEventListener("keydown", (ev) => ev.key === "Enter" && !ev.isComposing && go());
	}

	private async editShotForm(v: Video, s: Shot): Promise<void> {
		const r = await askForm(this.plugin.app, {
			title: `장면 ${s.num} 고치기`,
			fields: [
				{ key: "title", label: "이름", type: "text", value: s.title },
				{ key: "desc", label: "설명", type: "textarea", value: s.desc },
				{ key: "day", label: "찍을 날", type: "text", value: s.day, placeholder: "1 · 5-7 · 매주 · 30 · 아무 때나", list: ["1", "1-2", "매주", "30", "아무 때나"] },
				{ key: "need", label: "필수", type: "select", value: s.need, options: [["", "아님"], ["필수", "필수"]] },
			],
			cta: "저장",
			validate: (x) => (x.title?.trim() ? [] : ["이름을 적어 주세요."]),
		});
		if (!r) return;
		await this.act(() => shotEdit(this.plugin, v.path, s, { title: r.title, desc: r.desc, day: normalizeDay(r.day) || r.day.trim(), need: r.need }));
	}

	private async deleteShot(v: Video, s: Shot): Promise<void> {
		const a = await confirmDelete(this.plugin.app, { title: "장면 지우기", removes: [s.raw.trim()], footer: s.sb ? "S3의 그림 파일은 지우지 않아요(노트에서 주소만 빠져요)." : undefined });
		if (a !== "delete") return;
		await this.act(() => shotEdit(this.plugin, v.path, s, null));
	}

	private async suggestShots(v: Video): Promise<void> {
		const got = await this.ai("장면 제안 받는 중…", (signal) => aiShots(this.plugin, v, signal));
		if (!got) return;
		if (!got.length) return void new Notice("겹치지 않는 장면이 안 나왔어요.");
		this.ideas = got;
		this.ideasFor = v.path;
		this.host.rerender();
	}

	private async drawOne(v: Video, s: Shot): Promise<void> {
		if (!higgsAvailable()) return void new Notice(DESKTOP_ONLY);
		const key = `${v.path}#${s.num || s.raw}`;
		this.drawing.add(key);
		this.host.rerender();
		this.host.hush(600_000);
		try {
			await drawShot(this.plugin, v.path, s);
			new Notice(`장면 ${s.num} 그림을 넣었어요.`);
		} catch (e) {
			err(e);
		} finally {
			this.drawing.delete(key);
			this.host.hush(1500);
		}
		await this.host.refresh();
	}

	private async drawAll(v: Video): Promise<void> {
		if (!higgsAvailable()) return void new Notice(DESKTOP_ONLY);
		const todo = v.shots.filter((s) => !s.sb);
		if (!todo.length) return;
		const ok = await askChoice(this.plugin.app, "빈 칸 모두 그리기", [`그림 없는 장면 ${todo.length}개를 차례로 그려요.`, `Higgsfield nano_banana_flash · ${SB_COST_HINT} (약 ${(todo.length * 1.5).toFixed(1)}크레딧)`], [["go", "그리기", true]]);
		if (!ok) return;
		const notice = new Notice("스토리보드 그리는 중…", 0);
		this.host.hush(3_600_000);
		try {
			const r = await drawEmpty(this.plugin, v.path, (i, n, s) => {
				notice.setMessage(`스토리보드 그리는 중… ${i}/${n} · ${s.num} ${s.title}`);
				this.drawing.clear();
				this.drawing.add(`${v.path}#${s.num || s.raw}`);
				void this.host.refresh();
			});
			new Notice(`스토리보드 ${r.done}/${r.total}장을 그렸어요.`);
		} catch (e) {
			err(e);
		} finally {
			notice.hide();
			this.drawing.clear();
			this.host.hush(1500);
		}
		await this.host.refresh();
	}

	// ── ⑤ 제목·썸네일·첫 15초 ──

	private stepTitle(body: HTMLElement, v: Video): void {
		const g = body.createDiv({ cls: "st-yt-titlegrid" });
		const left = g.createDiv();
		this.thumb(left, v, "is-big");
		const row = left.createDiv({ cls: "st-row st-wrap" });
		const pick = row.createEl("button", { cls: "st-btn is-sm", text: "파일에서 고르기", attr: { type: "button" } });
		pick.addEventListener("click", () => void this.pickThumbnail(v));
		const gen = row.createEl("button", { cls: "st-btn is-sm", text: "✦ 만들기 (다음에)", attr: { type: "button" } });
		gen.disabled = true;
		tip(gen, "Higgsfield 썸네일 만들기는 다음에 넣어요.");
		if (v.thumbnail) {
			const x = row.createEl("button", { cls: "st-btn is-sm is-ghost", text: "빼기", attr: { type: "button" } });
			x.addEventListener("click", () => void this.act(() => setFields(this.plugin, v.path, { thumbnail: "" })));
		}
		left.createDiv({ cls: "st-tiny st-faint", text: "이미지는 S3에 올리고 노트에는 주소만 적어요." });
		const right = g.createDiv();
		const parts = parseTitleParts(v.sec[SEC.title] ?? "");
		const field = (label: string, key: "titles" | "thumb" | "hook", hint: string, rows: number) => {
			const s = this.sec(right, label);
			s.createDiv({ cls: "st-tiny st-muted", text: hint });
			const ta = s.createEl("textarea", { cls: "st-yt-ta", attr: { rows: String(rows), spellcheck: "false" } });
			ta.value = parts[key];
			ta.addEventListener("change", () => {
				parts[key] = ta.value;
				void this.act(() => setSection(this.plugin, v.path, SEC.title, formatTitleParts(parts)));
			});
		};
		field("제목 후보", "titles", "한 줄에 하나", 3);
		field("썸네일 구상", "thumb", "화면에 무엇을 크게 둘지", 2);
		if (v.kind === "exp") field("첫 15초", "hook", "첫 15초에 할 말", 3);
	}

	async pickThumbnail(v: Video): Promise<void> {
		const files = await chooseFiles(false);
		const f = files[0];
		if (!f) return;
		if (!/^image\//.test(f.type) && !/\.(png|jpe?g|webp|gif|heic)$/i.test(f.name)) return void new Notice("이미지 파일을 골라 주세요.");
		const n = new Notice("썸네일 올리는 중…", 0);
		await this.act(() => uploadThumbnail(this.plugin, v.path, f));
		n.hide();
	}

	// ── ⑥ 기획 점검 ──

	private stepCheck(body: HTMLElement, v: Video): void {
		const s = this.sec(body, v.kind === "exp" ? "기획 점검 — 통과하면 「기획 완료」" : "점검");
		const g = s.createDiv({ cls: "st-yt-gate" });
		for (const c of planChecks(v)) {
			const r = g.createDiv({ cls: c.ok ? "is-ok" : c.required ? "is-bad" : "is-warn" });
			r.createSpan({ text: c.ok ? "✓" : c.required ? "✕" : "!" });
			r.appendText(` ${c.label}${c.note ? ` · ${c.note}` : ""}${!c.ok && !c.required ? " (선택)" : ""}`);
		}
		if (v.kind === "exp") {
			const load = dailyLoad(this.videos);
			if (load.max > LOAD_WARN_MIN) g.createDiv({ cls: "is-warn", text: `! 라인업 하루 부담 ${Math.floor(load.max / 60)}시간 ${load.max % 60}분 (${md(load.day)}) — 시작일을 미루거나 서랍으로` });
			const row = body.createDiv({ cls: "st-row" });
			if (v.stage === "아이디어") {
				const b = row.createEl("button", { cls: "st-btn mod-cta", text: "기획 완료", attr: { type: "button" } });
				b.disabled = !planReady(v);
				tip(b, planReady(v) ? "단계를 「기획」으로 바꿔요. 달력에 놓을 수 있어요." : "✕ 항목을 먼저 채워 주세요.");
				b.addEventListener("click", () => void this.act(() => setFields(this.plugin, v.path, { stage: "기획" })));
			} else row.createSpan({ cls: "st-small st-muted", text: `단계: ${v.stage}` });
			row.createDiv({ cls: "st-grow" });
			const cal = row.createEl("button", { cls: "st-btn is-sm is-ghost", text: "발행 달력 ›", attr: { type: "button" } });
			cal.addEventListener("click", () => {
				this.sub = "cal";
				this.host.rerender();
			});
		}
	}

	// ───────────────────────── ① 발행 달력 ─────────────────────────

	renderCalendar(wrap: HTMLElement): void {
		const t = today();
		const ys = this.plugin.settings.youtube;
		const sum = monthSummary(this.videos, this.month, t);
		const stats = wrap.createDiv({ cls: "st-yt-sum" });
		const stat = (k: string, v: string, sub = "", warn = false) => {
			const b = stats.createDiv({ cls: `st-yt-stat${warn ? " is-warn" : ""}` });
			b.createDiv({ cls: "st-small st-muted", text: k });
			b.createEl("b", { text: v });
			if (sub) b.createDiv({ cls: "st-tiny st-muted st-ellipsis", text: sub });
			return b;
		};
		stat("이달 발행", `${sum.pubExp + sum.pubTalk}편`, `실험 ${sum.pubExp} · 말 ${sum.pubTalk}`);
		const run = stat("동시 진행 실험", `${sum.running} / ${ys.target}`, `기획 포함 ${sum.planning}`);
		run.createDiv({ cls: "st-yt-gauge" }).createEl("i", { attr: { style: `width:${Math.min(100, (sum.running / Math.max(1, ys.target)) * 100)}%` } });
		const late = stat("기획 마감 지남", String(sum.late.length), sum.late.map((v) => v.title).join(", "), sum.late.length > 0);
		tip(late, sum.late.map((v) => `${v.title} (${v.planBy})`).join("\n"));
		const nt = stat("썸네일 없음", String(sum.noThumb.length), "", sum.noThumb.length > 0);
		tip(nt, sum.noThumb.map((v) => `${v.title} (${v.publish})`).join("\n"));
		const nx = stat("다음 발행", sum.next ? mdw(sum.next.publish) : "—", sum.next?.title ?? "");
		if (sum.next) {
			nx.addClass("is-click");
			nx.addEventListener("click", () => this.openDetail(sum.next!));
		}

		const bar = wrap.createDiv({ cls: "st-row st-yt-calbar" });
		const prev = bar.createEl("button", { cls: "st-btn is-sm is-ghost", text: "‹", attr: { type: "button", "aria-label": "지난달" } });
		bar.createEl("h2", { text: ymLabel(this.month) });
		const next = bar.createEl("button", { cls: "st-btn is-sm is-ghost", text: "›", attr: { type: "button", "aria-label": "다음 달" } });
		prev.addEventListener("click", () => ((this.month = addMonths(this.month, -1)), this.host.rerender()));
		next.addEventListener("click", () => ((this.month = addMonths(this.month, 1)), this.host.rerender()));
		if (this.month !== ymOf(t)) {
			const now = bar.createEl("button", { cls: "st-btn is-sm is-ghost", text: "이번 달", attr: { type: "button" } });
			now.addEventListener("click", () => ((this.month = ymOf(t)), this.host.rerender()));
		}
		bar.createDiv({ cls: "st-grow" });
		bar.createSpan({ cls: "st-tiny st-faint", text: `발행 요일: ${ys.publishDays.map((d) => "일월화수목금토"[d]).join("·") || "없음"} (힌트) · 설정에서 바꿔요` });

		const lay = wrap.createDiv({ cls: "st-yt-calwrap" });
		const cal = lay.createDiv({ cls: "st-yt-cal" });
		for (const w of "일월화수목금토") cal.createDiv({ cls: "st-yt-wd", text: w });
		for (const iso of monthGrid(this.month)) {
			const pubs = this.videos.filter((v) => v.publish === iso);
			const inMonth = ymOf(iso) === this.month;
			const cell = cal.createDiv({ cls: `st-yt-day-c${inMonth ? "" : " is-other"}${iso === t ? " is-today" : ""}` });
			if (inMonth && iso >= t && !pubs.length && ys.publishDays.includes(weekdayOf(iso))) cell.addClass("is-hint");
			cell.createSpan({ cls: "st-yt-dn", text: String(Number(iso.slice(8))) });
			for (const v of pubs) {
				const c = cell.createDiv({ cls: "st-yt-ev" });
				this.thumb(c, v);
				const m = c.createDiv({ cls: "st-yt-meta" });
				this.stageChip(m, v);
				const n = v.kind === "exp" && v.stage === "진행" ? dayNumber(v, t) : null;
				if (n !== null) m.createSpan({ text: `${n}일차` });
				c.createDiv({ cls: "st-yt-evt st-ellipsis", text: v.title });
				tip(c, `${KIND_LABEL[v.kind]} · ${v.title}`);
				this.draggable(c, v);
				c.addEventListener("click", () => this.openDetail(v));
			}
			for (const v of this.videos.filter((x) => x.kind === "exp" && x.start === iso)) {
				const mk = cell.createDiv({ cls: "st-yt-mk is-start st-ellipsis", text: `▶ 시작 · ${v.title}` });
				mk.addEventListener("click", () => this.openDetail(v));
			}
			for (const v of this.videos.filter((x) => x.kind === "exp" && x.planBy === iso)) {
				const mk = cell.createDiv({ cls: "st-yt-mk is-plan st-ellipsis", text: `✎ 기획 마감 · ${v.title}` });
				mk.addEventListener("click", () => this.openDetail(v));
			}
			this.dropTarget(cell, (p) => {
				const v = this.videos.find((x) => x.path === p);
				if (v) void this.applyPublish(v, iso);
			});
		}
		const side = lay.createDiv({ cls: "st-yt-side" });
		const un = this.videos.filter((v) => !v.publish && !["공개", "결산"].includes(v.stage));
		const sh = side.createEl("h3");
		sh.appendText("날짜 없는 영상 ");
		sh.createSpan({ cls: "st-faint st-small", text: `${un.length}개` });
		side.createDiv({ cls: "st-tiny st-muted", text: Platform.isMobile ? "카드를 눌러 상세에서 발행일을 정해요." : "달력의 날짜로 끌어 놓으면 발행일이 돼요. 실험은 시작일·기획 마감도 함께. 여기로 끌어 오면 발행일을 비워요." });
		const list = side.createDiv({ cls: "st-yt-list" });
		this.dropTarget(side, (p) => {
			const v = this.videos.find((x) => x.path === p);
			if (v?.publish) void this.applyPublish(v, "");
		});
		for (const v of un) {
			const c = list.createDiv({ cls: "st-yt-card" });
			this.thumb(c, v);
			c.createDiv({ cls: "st-yt-ct", text: v.title });
			const m = c.createDiv({ cls: "st-yt-meta" });
			this.stageChip(m, v, true);
			this.draggable(c, v);
			c.addEventListener("click", () => this.openDetail(v));
		}
		const lg = wrap.createDiv({ cls: "st-row st-wrap st-tiny st-muted st-yt-legend" });
		lg.createSpan({ cls: "st-yt-mk is-start", text: "▶ 시작" });
		lg.createSpan({ text: "실험 시작일" });
		lg.createSpan({ cls: "st-yt-mk is-plan", text: "✎ 기획 마감" });
		lg.createSpan({ text: "카드를 누르면 상세" });
	}

	// ───────────────────────── ② 보드 ─────────────────────────

	private renderBoard(wrap: HTMLElement): void {
		const t = this.plugin.settings.youtube.target;
		const lane = (kind: VideoKind, stages: readonly string[], title: string, sub: string) => {
			const l = wrap.createDiv({ cls: "st-yt-lane" });
			const h = l.createEl("h3");
			h.createSpan({ cls: `st-yt-chip k-${kind}`, text: `● ${KIND_LABEL[kind]}` });
			h.appendText(` ${title} `);
			if (sub) h.createEl("b", { text: sub });
			const cols = l.createDiv({ cls: `st-yt-cols n-${stages.length}` });
			for (const st of stages) {
				const items = this.videos.filter((v) => v.kind === kind && (v.stage === st || (st === stages[0] && !stages.includes(v.stage))));
				const c = cols.createDiv({ cls: "st-yt-col" });
				const ch = c.createEl("h4");
				ch.createSpan({ text: st });
				ch.createSpan({ cls: "st-faint", text: String(items.length) });
				this.dropTarget(c, (p) => {
					const v = this.videos.find((x) => x.path === p);
					if (v && v.kind === kind && v.stage !== st) void this.act(() => setFields(this.plugin, v.path, { stage: st }));
					else if (v && v.kind !== kind) new Notice(`${KIND_LABEL[v.kind]} 영상은 그 줄의 칸으로 옮겨 주세요.`);
				});
				for (const v of items.sort((a, b) => (a.publish || "9").localeCompare(b.publish || "9"))) this.boardCard(c, v);
			}
		};
		lane("exp", EXP_STAGES, "한 달 실험 — 동시 진행", `${this.videos.filter((v) => v.kind === "exp" && v.stage === "진행").length} / ${t}`);
		lane("talk", TALK_STAGES, "실험 사이 공백을 채우는 영상", "");
		wrap.createDiv({ cls: "st-tiny st-muted st-pad", text: Platform.isMobile ? "카드를 눌러 상세에서 단계를 바꿔요." : "카드를 끌면 `stage` 한 칸만 바뀌어요. 카드를 누르면 상세." });
	}

	private boardCard(parent: HTMLElement, v: Video): void {
		const t = today();
		const c = parent.createDiv({ cls: "st-yt-card" });
		this.thumb(c, v);
		c.createDiv({ cls: "st-yt-ct", text: v.title });
		const m = c.createDiv({ cls: "st-yt-meta" });
		m.createSpan({ text: v.publish ? `발행 ${md(v.publish)}` : "날짜 없음" });
		for (const w of warnings(v, t)) m.createSpan({ cls: "st-yt-chip is-bad", text: w });
		if (v.kind === "exp" && v.stage === "진행") {
			const n = dayNumber(v, t);
			if (n !== null) {
				c.createDiv({ cls: "st-yt-prog" }).createEl("i", { attr: { style: `width:${Math.max(0, Math.min(100, (n / EXP_DAYS) * 100))}%` } });
				c.createDiv({ cls: "st-tiny st-muted", text: `${n}일차 / ${EXP_DAYS} · 찍음 ${v.shots.filter((s) => s.done).length}/${v.shots.length}` });
			}
		}
		this.draggable(c, v);
		c.addEventListener("click", () => this.openDetail(v));
	}

	// ───────────────────────── ⓪-2 라인업 ─────────────────────────

	private renderLineup(wrap: HTMLElement): void {
		const t = today();
		const lay = wrap.createDiv({ cls: "st-yt-lu" });
		const left = lay.createDiv();
		left.createDiv({ cls: "st-small st-muted", text: `겹치는 기간 — 실험 시작 ~ ${EXP_DAYS}일 · 빨간 선 = 발행일 · 점선 = 오늘` });
		const lu = lineup(this.videos);
		const g = left.createDiv({ cls: "st-yt-gantt" });
		if (!lu) g.createDiv({ cls: "st-faint st-pad", text: "시작일이 있는 실험이 없어요. 발행 달력에 놓으면 시작일이 생겨요." });
		else {
			const from = `${ymOf(lu.from < t ? lu.from : t)}-01`;
			const toMonth = addMonths(ymOf(lu.to > t ? lu.to : t), 1);
			const to = `${toMonth}-01`;
			const span = Math.max(1, diffDays(from, to));
			const pos = (iso: string) => (diffDays(from, iso) / span) * 100;
			const gh = g.createDiv({ cls: "st-yt-gr is-head" });
			gh.createDiv({ cls: "st-yt-lab", text: "실험 · 매일" });
			const months = gh.createDiv({ cls: "st-yt-trk" });
			for (let ym = ymOf(from); ym < toMonth; ym = addMonths(ym, 1)) months.createSpan({ cls: "st-yt-mon", text: `${Number(ym.slice(5))}월`, attr: { style: `left:${pos(`${ym}-01`)}%` } });
			for (const r of lu.rows) {
				const row = g.createDiv({ cls: "st-yt-gr" });
				const lab = row.createDiv({ cls: "st-yt-lab st-ellipsis" });
				lab.appendText(r.video.title);
				lab.createSpan({ cls: "st-faint st-tiny", text: ` ${r.video.dailyMin ?? "?"}분` });
				const trk = row.createDiv({ cls: "st-yt-trk" });
				trk.createDiv({ cls: "st-yt-now", attr: { style: `left:${pos(t)}%` } });
				const bar = trk.createDiv({ cls: `st-yt-bar s-${EXP_STAGES.indexOf(r.video.stage as never)}${r.tight ? " is-tight" : ""}`, text: r.video.stage, attr: { style: `left:${pos(r.start)}%;width:${(EXP_DAYS / span) * 100}%` } });
				tip(bar, `${r.video.title}\n${r.start} → ${r.end}${r.video.publish ? `\n발행 ${r.video.publish}` : ""}${r.tight ? `\n편집 5일이 안 남아요` : ""}`);
				if (r.video.publish) trk.createDiv({ cls: "st-yt-pub", attr: { style: `left:${pos(r.video.publish)}%` } });
				row.addEventListener("click", () => this.openDetail(r.video));
			}
		}
		left.createDiv({ cls: "st-tiny st-muted", text: "발행일까지 편집 5일이 안 남으면 막대가 빨갛게. 시작일은 상세나 발행 달력에서 바꿔요." });

		const side = lay.createDiv({ cls: "st-yt-bal" });
		const load = dailyLoad(this.videos);
		const ls = this.sec(side, "하루 부담 (아이디어·기획·진행 실험 합계)");
		const big = ls.createDiv({ cls: `st-yt-load${load.max > LOAD_WARN_MIN ? " is-warn" : ""}` });
		big.appendText(load.max ? `${Math.floor(load.max / 60)}시간 ${load.max % 60}분` : "—");
		if (load.day) big.createSpan({ cls: "st-tiny st-muted", text: ` ${md(load.day)} 기준` });
		ls.createDiv({ cls: "st-tiny st-muted", text: `가장 많이 겹치는 날 기준. ${LOAD_WARN_MIN / 60}시간을 넘으면 경고 — 시작일을 미루거나 서랍으로. 매일 드는 시간이 비어 있는 실험은 빠져요.` });

		const bs = this.sec(side, "");
		const bh = bs.querySelector("h4")!;
		bh.empty();
		const pv = bh.createEl("button", { cls: "st-btn is-sm is-ghost", text: "‹", attr: { type: "button" } });
		bh.appendText(` 기둥 균형 · ${ymLabel(this.luMonth)} 발행 `);
		const nx = bh.createEl("button", { cls: "st-btn is-sm is-ghost", text: "›", attr: { type: "button" } });
		pv.addEventListener("click", () => ((this.luMonth = addMonths(this.luMonth, -1)), this.host.rerender()));
		nx.addEventListener("click", () => ((this.luMonth = addMonths(this.luMonth, 1)), this.host.rerender()));
		const bal = pillarBalance(this.videos, this.luMonth);
		const max = Math.max(1, ...bal.map((x) => x[1]));
		bal.forEach(([k, n], i) => {
			const r = bs.createDiv({ cls: "st-yt-barrow" });
			r.createSpan({ text: k });
			r.createEl("i", { cls: `p-${i}`, attr: { style: `width:${(n / max) * 100}%` } });
			r.createSpan({ cls: n || i === 3 ? "" : "st-bad", text: String(n) });
		});
		bs.createDiv({ cls: "st-tiny st-muted", text: "기둥은 기획서에서 골라요. 한쪽으로 쏠리면 보여요." });

		const ss = slotStatus(this.videos, this.luMonth, this.plugin.settings.youtube.publishDays);
		const sl = this.sec(side, `${Number(this.luMonth.slice(5))}월 슬롯 기획 상태`);
		const p = sl.createDiv({ cls: "st-small" });
		p.appendText(`발행 자리 ${ss.slots} · 놓인 영상 ${ss.videos} · 기획 완료 ${ss.ready} · 기획 중 ${ss.planning} · 아이디어 ${ss.idea} · `);
		p.createEl("b", { cls: ss.empty ? "st-bad" : "", text: `빈자리 ${ss.empty}` });
	}
}

// ───────────────────────── ③ 영상 상세 ─────────────────────────

class VideoModal extends Modal {
	onClosed: () => void = () => undefined;

	constructor(
		app: App,
		private yt: YoutubeScreen,
		private v: Video,
	) {
		super(app);
	}

	/** The screen reloaded: show the fresh note. */
	sync(videos: Video[]): void {
		const nv = videos.find((x) => x.path === this.v.path) ?? videos.find((x) => x.id && x.id === this.v.id);
		if (!nv) return void this.close();
		this.v = nv;
		this.render();
	}

	onOpen(): void {
		this.modalEl.addClass("mylogs-studio-modal", "st-yt-modal");
		this.render();
	}

	onClose(): void {
		this.contentEl.empty();
		this.onClosed();
	}

	private get plugin() {
		return this.yt.host.plugin;
	}

	private async write(fn: () => Promise<unknown>): Promise<void> {
		const host = this.yt.host;
		host.hush(2500);
		try {
			await fn();
		} catch (e) {
			err(e);
		}
		await host.refresh();
	}

	private render(): void {
		const v = this.v;
		const t = today();
		const el = this.contentEl;
		el.empty();
		this.setTitle(v.title);
		const g = el.createDiv({ cls: "st st-yt st-yt-detail" });
		const left = g.createDiv();
		const th = left.createDiv({ cls: `st-yt-thumb k-${v.kind} is-big${v.thumbnail ? "" : " is-empty"}` });
		if (v.thumbnail) th.createEl("img", { attr: { src: v.thumbnail, alt: "", draggable: "false" } });
		else drawPlaceholder(th, v, t);
		const tb = left.createDiv({ cls: "st-row st-wrap" });
		const gen = tb.createEl("button", { cls: "st-btn is-sm", text: "✦ 만들기 (다음에)", attr: { type: "button" } });
		gen.disabled = true;
		const pick = tb.createEl("button", { cls: "st-btn is-sm", text: "파일에서 고르기", attr: { type: "button" } });
		pick.addEventListener("click", () => void this.yt.pickThumbnail(v));

		const kv = left.createEl("dl", { cls: "st-yt-kv" });
		const row = (k: string) => {
			kv.createEl("dt", { text: k });
			return kv.createEl("dd");
		};
		const kind = row("종류");
		kind.createSpan({ cls: `st-yt-chip k-${v.kind}`, text: `● ${KIND_LABEL[v.kind]}` });
		kind.appendText(` ${v.id}`);
		const st = row("단계");
		const sel = st.createEl("select", { cls: "dropdown" });
		for (const s of stagesOf(v.kind)) sel.createEl("option", { value: s, text: s });
		if (!stagesOf(v.kind).includes(v.stage)) sel.createEl("option", { value: v.stage, text: v.stage });
		sel.value = v.stage;
		sel.addEventListener("change", () => void this.write(() => setFields(this.plugin, v.path, { stage: sel.value })));
		const n = v.kind === "exp" && v.stage === "진행" ? dayNumber(v, t) : null;
		if (n !== null) st.createEl("b", { text: ` ${n}일차 / ${EXP_DAYS}` });
		const date = (k: string, value: string, on: (x: string) => void) => {
			const d = row(k);
			const i = d.createEl("input", { attr: { type: "date" } });
			i.value = value;
			i.addEventListener("change", () => on(i.value));
			if (value) d.createSpan({ cls: "st-tiny st-muted", text: ` ${WEEK(value)}` });
			return d;
		};
		date("발행일", v.publish, (x) => void this.yt.applyPublish(v, x));
		if (v.kind === "exp") {
			const s = date("시작", v.start, (x) => void this.write(() => setFields(this.plugin, v.path, { start: x })));
			if (v.start) s.createSpan({ cls: "st-tiny st-muted", text: ` → 끝 ${md(addDays(v.start, EXP_DAYS - 1))}` });
			const p = date("기획 마감", v.planBy, (x) => void this.write(() => setFields(this.plugin, v.path, { plan_by: x })));
			if (v.planBy) p.createSpan({ cls: v.planBy < t && ["아이디어", "기획"].includes(v.stage) ? "st-bad st-tiny" : "st-tiny st-muted", text: v.stage === "아이디어" ? "" : " ✓" });
			const dm = row("매일");
			const ni = dm.createEl("input", { cls: "st-yt-num", attr: { type: "number", min: "0", step: "5" } });
			ni.value = v.dailyMin === null ? "" : String(v.dailyMin);
			dm.appendText(" 분");
			ni.addEventListener("change", () => void this.write(() => setFields(this.plugin, v.path, { daily_min: ni.value.trim() ? String(Math.round(Number(ni.value))) : "" })));
			if (v.pillar) row("기둥").setText(v.pillar);
			if (v.clips) row("Drive").createSpan({ cls: "st-small st-muted", text: v.clips.replace(/^.*?내 드라이브\//, "") });
		}
		const yt = row("유튜브");
		const yi = yt.createEl("input", { cls: "st-search", attr: { type: "url", placeholder: "공개 뒤 영상 주소" } });
		yi.value = v.youtube;
		yi.addEventListener("change", () => void this.write(() => setFields(this.plugin, v.path, { youtube: yi.value.trim() })));
		const btns = left.createDiv({ cls: "st-row st-wrap" });
		const open = btns.createEl("button", { cls: "st-btn is-sm", text: "노트 열기", attr: { type: "button" } });
		open.addEventListener("click", () => {
			this.close();
			void openPath(this.plugin, v.path);
		});
		const plan = btns.createEl("button", { cls: "st-btn is-sm", text: "기획실에서 열기", attr: { type: "button" } });
		plan.addEventListener("click", () => {
			this.close();
			this.yt.openPlan(v);
		});
		if (/^https?:\/\//.test(v.youtube)) {
			const go = btns.createEl("button", { cls: "st-btn is-sm", text: "영상 보기", attr: { type: "button" } });
			go.addEventListener("click", () => window.open(v.youtube));
		}

		const right = g.createDiv();
		const sec = (label: string) => {
			const s = right.createDiv({ cls: "st-yt-sec" });
			s.createEl("h4", { text: label });
			return s;
		};
		if (v.kind === "exp") sec("가설").createDiv({ cls: v.sec[SEC.hypo] ? "" : "st-faint", text: v.sec[SEC.hypo] || "비어 있음 — 기획실 ③ 기획서" });
		else sec("하고 싶은 말").createDiv({ cls: v.sec[SEC.say] ? "" : "st-faint", text: v.sec[SEC.say] || "비어 있음" });
		this.yt.storyboard(right, v, false);
		if (v.kind === "exp") {
			const retro = retroEntries(v.sec[SEC.retro] ?? "").slice(0, 3);
			const rs = sec("회고 (최근 3개)");
			if (!retro.length) rs.createDiv({ cls: "st-faint st-small", text: "아직 없어요." });
			for (const r of retro) {
				const d = rs.createDiv({ cls: "st-yt-tl" });
				d.createSpan({ cls: "st-muted", text: md(r.date) || r.date });
				d.createSpan({ text: r.text });
			}
		}
		const cs = sec("체크");
		const ws = warnings(v, t);
		for (const c of planChecks(v)) {
			const d = cs.createDiv({ cls: `st-yt-tl ${c.ok ? "is-ok" : c.required ? "is-bad" : "is-warn"}` });
			d.createSpan({ text: c.ok ? "✓" : c.required ? "✕" : "!" });
			d.createSpan({ text: `${c.label}${c.note ? ` · ${c.note}` : ""}` });
		}
		for (const w of ws) {
			const d = cs.createDiv({ cls: "st-yt-tl is-bad" });
			d.createSpan({ text: "✕" });
			d.createSpan({ text: w });
		}
	}
}

const WEEK = (iso: string) => `(${"일월화수목금토"[weekdayOf(iso)]})`;

/** `## 회고` → `### YYYY-MM-DD` entries, newest first. */
function retroEntries(sec: string): { date: string; text: string }[] {
	const out: { date: string; text: string }[] = [];
	let cur: { date: string; text: string } | null = null;
	for (const l of sec.split("\n")) {
		const h = /^###\s+(.+?)\s*$/.exec(l);
		if (h) {
			cur = { date: h[1], text: "" };
			out.push(cur);
		} else if (cur && l.trim() && !/^\s*[-*]\s+파일:/.test(l)) cur.text += `${cur.text ? " " : ""}${l.replace(/^\s*[-*]\s+/, "").trim()}`;
	}
	return out.sort((a, b) => b.date.localeCompare(a.date));
}

// ───────────────────────── a small choice modal ─────────────────────────

function askChoice(app: App, title: string, lines: string[], choices: [string, string, boolean?][]): Promise<string | null> {
	return new Promise((resolve) => {
		let done = false;
		const m = new Modal(app);
		m.modalEl.addClass("mylogs-modal");
		m.setTitle(title);
		for (const l of lines) m.contentEl.createEl("p", { cls: "mylogs-modal-desc", text: l });
		const s = new Setting(m.contentEl).addButton((b) => b.setButtonText("취소").onClick(() => m.close()));
		for (const [key, label, cta] of choices)
			s.addButton((b) => {
				b.setButtonText(label).onClick(() => {
					done = true;
					resolve(key);
					m.close();
				});
				if (cta) b.setCta();
			});
		m.onClose = () => {
			if (!done) resolve(null);
		};
		m.open();
	});
}
