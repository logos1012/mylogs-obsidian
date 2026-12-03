/**
 * Wake Up Jake 스튜디오의 유튜브 화면 조각 (PRD `05 Project Folders/개인/실험 영상 제작 체계 만들기/01 초안/
 * Wake Up Jake 스튜디오 PRD.md` 「9」). 콘텐츠 스튜디오의 「유튜브」 탭은 2026-12-04에 없앴다; 이 코드는 Wake Up Jake
 * 스튜디오(`../wakeupjake/view.ts`)가 쓴다.
 *
 *   기획실        아이디어 풀 + 던지기 · 고른 영상의 「기획 한 장」
 *   기획 한 장    던진 말 · 기획 질문(접힘) · 한 줄 · 남는 감정 · 판 · 두 갈래 · 꼭 찍을 것 · 약속 · 점검 두 줄
 *   발행 달력     월 달력(일~토), 카드를 날짜로 끌면 `publish` (실험은 시작·기획 마감도)
 * Phones: everything but AI (「데스크톱에서 이어서」); drag-and-drop has the 상세's date field as the touch path.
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
	briefEmpty,
	dailyLoad,
	dayLabel,
	dayNumber,
	FEEL_LABELS,
	formatLabeled,
	formatTitleParts,
	KIND_LABEL,
	LOAD_WARN_MIN,
	md,
	mdw,
	monthGrid,
	monthSummary,
	normalizeDay,
	normalizeYtQuestions,
	parseLabeled,
	parseTitleParts,
	PILLARS,
	PLAN_HINTS,
	planChecks,
	planReady,
	publishPlan,
	SEC,
	sectionsOf,
	setSectionText,
	type Shot,
	type ShotIdea,
	type Video,
	type VideoKind,
	WAY_LABELS,
	weekdayOf,
	ymOf,
	YT_Q3,
} from "./youtube-model.ts";
import { createVideo, DESKTOP_ONLY, editVideo, loadVideos, readVideo, renameVideo, setFields, setPublish, setQuestions, setSection, shotAdd, shotEdit, uploadThumbnail } from "./youtube-store.ts";

export interface YtScreenHost {
	plugin: MyLogsPlugin;
	/** Our own writes should not redraw under the cursor. */
	hush(ms?: number): void;
	rerender(): void;
	refresh(): Promise<void>;
	/** Open a video's 상세 (the Wake Up Jake 스튜디오's own screen). */
	open(v: Video): void;
	/** Titles of the 필수 장면 board (for the 꼭 찍을 것 제안, so it does not repeat them). */
	requiredTitles?(): string[];
}

const DRAG = "text/x-yt";
const err = (e: unknown) => new Notice(`MyLogs: ${e instanceof Error ? e.message : String(e)}`, 10000);
const today = () => moment().format("YYYY-MM-DD");
const ymLabel = (ym: string) => `${ym.slice(0, 4)}년 ${Number(ym.slice(5, 7))}월`;
const PLAN_STAGES: Record<VideoKind, string[]> = { exp: ["아이디어", "기획"], talk: ["아이디어", "쓰는 중"] };

interface Busy {
	label: string;
	start: number;
	abort: AbortController;
}

export class YoutubeScreen {
	videos: Video[] = [];
	private month = ymOf(today());
	private sel = "";
	private throwText = "";
	private throwKind: VideoKind = "exp";
	private busy: Busy | null = null;
	private timer = 0;
	private ideas: ShotIdea[] = [];
	private ideasFor = "";
	private openQa = new Set<string>();

	constructor(readonly host: YtScreenHost) {}

	private get plugin() {
		return this.host.plugin;
	}

	async load(): Promise<void> {
		this.videos = await loadVideos(this.plugin);
		if (this.sel && !this.videos.some((v) => v.path === this.sel)) this.sel = "";
	}

	selected(): Video | null {
		return this.videos.find((v) => v.path === this.sel) ?? null;
	}

	/** An AI call is running (the 상세 shows the banner). */
	busyLabel(): string {
		return this.busy ? `${this.busy.label} ${Math.round((Date.now() - this.busy.start) / 1000)}초` : "";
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
		this.host.open(v);
	}

	/** Show `v` in the 기획실 (the 상세 「기획」 tab sets this before `renderFlow`). */
	select(v: Video): void {
		this.sel = v.path;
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
			const cs = planChecks(v);
			m.createSpan({ cls: "st-tiny st-faint", text: `${cs.filter((c) => c.ok).length}/${cs.length}` });
			c.addEventListener("click", () => {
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
					this.host.rerender();
				});
			}
		}
		const main = grid.createDiv({ cls: "st-yt-flow" });
		const v = this.selected();
		if (!v) {
			main.createDiv({ cls: "st-empty", text: "왼쪽에서 아이디어를 고르거나, 말로 던져 보세요. 던진 말로 기획 한 장의 초안을 만들어요." });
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
		this.openQa.add(v.path);
		this.host.rerender();
		if (ampAvailable(this.plugin)) await this.askQuestions(v);
	}


	// ───────────────────────── 기획 한 장 ─────────────────────────

	/**
	 * One page, no steps (PRD 「9-1」): 던진 말 → (AI 초안) → 고르고 고치기. `head` = title input · stage · 노트 열기
	 * (the 기획실; the 상세 has its own header).
	 */
	renderFlow(main: HTMLElement, v: Video, o: { head?: boolean } = {}): void {
		if (o.head !== false) {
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
		}
		if (this.busy) {
			const b = main.createDiv({ cls: "st-banner st-row" });
			b.createSpan({ cls: "st-grow st-yt-busy-t", text: this.busyLabel() });
			const stop = b.createEl("button", { cls: "st-btn is-sm", text: "멈추기", attr: { type: "button" } });
			stop.addEventListener("click", () => this.busy?.abort.abort());
		}

		// 던진 말 · 기획 질문
		const said = this.sec(main, "던진 말", ["is-me", "원문"]);
		if (!v.thrown.length) said.createDiv({ cls: "st-faint", text: "던진 말이 없어요." });
		for (const t of v.thrown) {
			const r = said.createDiv({ cls: "st-yt-thrown" });
			r.createSpan({ text: `"${t.text}"` });
			if (t.date) r.createSpan({ cls: "st-tiny st-faint", text: ` — ${t.date}` });
		}
		const qa = main.createEl("details", { cls: "st-yt-more st-yt-qa-box" });
		if (this.openQa.has(v.path)) qa.open = true;
		qa.addEventListener("toggle", () => (qa.open ? this.openQa.add(v.path) : this.openQa.delete(v.path)));
		const answered = v.qa.filter((q) => q.answer.trim()).length;
		qa.createEl("summary", { cls: "st-small st-muted", text: `기획 질문 · 답 ${answered}/${v.qa.length} — 던진 말에 빠진 것만 (선택)` });
		this.questions(qa, v);

		// AI 초안
		const empty = briefEmpty(v);
		const top = main.createDiv({ cls: "st-row st-wrap wj-brief-top" });
		const b = top.createEl("button", { cls: "st-btn is-sm mod-cta", text: "✦ 던진 말로 초안 (빈 칸만)", attr: { type: "button" } });
		b.disabled = !!this.busy || !empty.length || !ampAvailable(this.plugin);
		tip(b, !ampAvailable(this.plugin) ? DESKTOP_ONLY : empty.length ? `${empty.join(" · ")}을(를) 던진 말과 답으로 채워요. 사실·숫자는 지어내지 않아요.` : "AI가 채울 빈 칸이 없어요.");
		b.addEventListener("click", () => void this.draftBrief(v));
		top.createSpan({ cls: "st-tiny st-faint", text: "말로 던지면 칸은 초안이 맞춰요. 고르고 고치기만 하면 돼요." });

		const g = main.createDiv({ cls: "st-yt-brief wj-onepage" });
		this.sectionField(g, v, SEC.one, { label: "① 한 줄", hint: "A가 B를 한다. 후보가 여럿이면 하나만 남겨요.", rows: 3, full: true });
		this.labeledField(g, v, SEC.feel, FEEL_LABELS, "② 남는 감정", "들어갈 때 = 시청자가 「나도 그래」 하는 지점 · 나갈 때 = 다 보고 남는 감정 (깨달음은 그 뒤에)");
		if (v.kind === "exp") {
			const rules = this.sec(g, "③ 판");
			rules.createDiv({ cls: "st-tiny st-muted", text: "언제 · 얼마나 · 무엇은 안 하는지 (규칙 · 제약)" });
			const ta = rules.createEl("textarea", { cls: "st-yt-ta", attr: { rows: "3", spellcheck: "false" } });
			ta.value = v.sec[SEC.rules] ?? "";
			ta.addEventListener("change", () => void this.act(() => setSection(this.plugin, v.path, SEC.rules, ta.value)));
			const row = rules.createDiv({ cls: "st-row st-wrap" });
			const n = row.createEl("input", { cls: "st-yt-num", attr: { type: "number", min: "0", step: "5", placeholder: "30" } });
			n.value = v.dailyMin === null ? "" : String(v.dailyMin);
			row.createSpan({ text: "분 / 매일" });
			n.addEventListener("change", () => {
				const x = n.value.trim();
				if (x && !(Number(x) >= 0)) return void new Notice("분은 0 이상의 숫자로 적어 주세요.");
				void this.act(() => setFields(this.plugin, v.path, { daily_min: x ? String(Math.round(Number(x))) : "" }));
			});
			const sel = row.createEl("select", { cls: "dropdown" });
			for (const p of ["", ...PILLARS]) sel.createEl("option", { value: p, text: p ? `기둥: ${p}` : "기둥 (고르지 않음)" });
			if (v.pillar && !(PILLARS as readonly string[]).includes(v.pillar)) sel.createEl("option", { value: v.pillar, text: `기둥: ${v.pillar}` });
			sel.value = v.pillar;
			sel.addEventListener("change", () => void this.act(() => setFields(this.plugin, v.path, { pillar: sel.value })));
			this.labeledField(g, v, SEC.ways, WAY_LABELS, "④ 두 갈래", "최선 / 최악으로 끝나는 모습. 결말은 끝까지 미뤄요 — 어느 쪽이어도 ② 감정이 남나요?");
		} else {
			this.sectionField(g, v, SEC.written, { label: "써 놓은 것", hint: "2~3일 써 놓은 글 링크와 한 줄", rows: 3, placeholder: "- [[2026-12-05]] 메모 앱 바꾼 이야기" });
			this.sectionField(g, v, SEC.order, { label: "③ 말할 순서", hint: "세 덩어리 정도", rows: 4 });
		}
		this.shotList(g, v, v.kind === "exp" ? "⑤ 꼭 찍을 것" : "④ 꼭 찍을 것");
		this.promise(g, v, v.kind === "exp" ? "⑥ 약속" : "⑤ 약속");

		// 점검 (판단은 사용자)
		const chk = main.createDiv({ cls: "st-yt-sec wj-check" });
		chk.createEl("h4", { text: "점검 (내가 판단)" });
		for (const h of v.kind === "exp" ? PLAN_HINTS : PLAN_HINTS.slice(0, 1)) chk.createDiv({ text: `· ${h}` });
		const chips = chk.createDiv({ cls: "st-row st-wrap st-yt-gate" });
		for (const c of planChecks(v)) chips.createSpan({ cls: c.ok ? "is-ok" : c.required ? "is-bad" : "is-warn", text: `${c.ok ? "✓" : c.required ? "✕" : "·"} ${c.label}${c.note ? ` ${c.note}` : ""}` });
		if (v.kind === "exp") {
			const load = dailyLoad(this.videos);
			if (load.max > LOAD_WARN_MIN) chk.createDiv({ cls: "is-warn st-small", text: `! 하루 부담 ${Math.floor(load.max / 60)}시간 ${load.max % 60}분 (${md(load.day)}) — 시작일을 미루거나 서랍으로` });
			if (v.stage === "아이디어") {
				const row = chk.createDiv({ cls: "st-row" });
				const fin = row.createEl("button", { cls: "st-btn mod-cta", text: "기획 완료", attr: { type: "button" } });
				fin.disabled = !planReady(v);
				tip(fin, planReady(v) ? "단계를 「기획」으로 바꿔요. 달력에 놓을 수 있어요." : "한 줄을 먼저 정해 주세요.");
				fin.addEventListener("click", () => void this.act(() => setFields(this.plugin, v.path, { stage: "기획" })));
			}
		}
	}

	/** `- 라벨: 값` 칸 (남는 감정 · 두 갈래): one input per label, unlabeled lines kept. */
	private labeledField(parent: HTMLElement, v: Video, heading: string, labels: readonly string[], title: string, hint: string): void {
		const s = this.sec(parent, title);
		s.addClass("is-full");
		s.createDiv({ cls: "st-tiny st-muted", text: hint });
		const cur = parseLabeled(v.sec[heading] ?? "", labels);
		for (const l of labels) {
			const row = s.createDiv({ cls: "st-row wj-lab" });
			row.createSpan({ cls: "st-small st-muted wj-lab-k", text: l });
			const i = row.createEl("textarea", { cls: "st-yt-ta st-grow", attr: { rows: "2", spellcheck: "false" } });
			i.value = cur.values[l];
			i.addEventListener("change", () => {
				const now = parseLabeled(this.videos.find((x) => x.path === v.path)?.sec[heading] ?? "", labels);
				now.values[l] = i.value.replace(/\s*\n\s*/g, " ").trim();
				void this.act(() => setSection(this.plugin, v.path, heading, formatLabeled(now.values, labels, now.rest)));
			});
		}
		if (cur.rest.trim()) s.createDiv({ cls: "st-tiny st-faint", text: cur.rest });
	}

	/** 꼭 찍을 것: this video's own 3~5 shots (checkbox = 찍음). */
	private shotList(parent: HTMLElement, v: Video, title: string): void {
		const s = this.sec(parent, title);
		s.addClass("is-full");
		const top = s.createDiv({ cls: "st-row st-wrap" });
		top.createSpan({ cls: "st-tiny st-muted st-grow", text: "이게 없으면 영상이 안 되는 장면만 3~5개. 모든 실험에 늘 찍는 장면은 「필수 장면」 보드에 있어요." });
		const sug = top.createEl("button", { cls: "st-btn is-sm", text: "✦ 제안", attr: { type: "button" } });
		sug.disabled = !!this.busy || !ampAvailable(this.plugin);
		if (!ampAvailable(this.plugin)) tip(sug, DESKTOP_ONLY);
		sug.addEventListener("click", () => void this.suggestShots(v));
		if (this.ideasFor === v.path && this.ideas.length) {
			const box = s.createDiv({ cls: "st-yt-ideas" });
			box.createEl("h4", { text: "제안 — 넣을 것만 고르세요" });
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
		const list = s.createDiv({ cls: "wj-shots" });
		if (!v.shots.length) list.createDiv({ cls: "st-faint st-small", text: "아직 없어요." });
		for (const sh of v.shots) {
			const r = list.createDiv({ cls: `st-row wj-shot${sh.done ? " is-done" : ""}` });
			const cb = r.createEl("input", { attr: { type: "checkbox", "aria-label": "찍음" } });
			cb.checked = sh.done;
			cb.addEventListener("change", () => void this.act(() => shotEdit(this.plugin, v.path, sh, { done: cb.checked })));
			if (sh.num) r.createSpan({ cls: "st-yt-fn", text: sh.num });
			const t = r.createDiv({ cls: "st-grow" });
			t.createSpan({ text: sh.title });
			if (sh.desc) t.createSpan({ cls: "st-tiny st-muted", text: ` — ${sh.desc}` });
			if (sh.day) r.createSpan({ cls: "st-yt-day", text: dayLabel(sh.day) });
			const more = r.createEl("button", { cls: "clickable-icon", attr: { type: "button", "aria-label": "메뉴" } });
			setIcon(more, "more-horizontal");
			more.addEventListener("click", (ev) => {
				const m = new Menu();
				m.addItem((i) => i.setTitle("고치기").setIcon("pencil").onClick(() => void this.editShotForm(v, sh)));
				m.addSeparator();
				m.addItem((i) => i.setTitle("지우기").setIcon("trash").onClick(() => void this.deleteShot(v, sh)));
				m.showAtMouseEvent(ev);
			});
		}
		this.shotForm(s, v);
	}

	/** 약속: 제목 후보 · 썸네일 구상 · 첫 15초, 썸네일 이미지. */
	private promise(parent: HTMLElement, v: Video, title: string): void {
		const s = this.sec(parent, title);
		s.addClass("is-full");
		s.createDiv({ cls: "st-tiny st-muted", text: "A가 B를 한다로 「어? 뭐지?」만 만들어요. 감정은 여기서 말하지 않아요 — 다 본 뒤에 느껴져야 해요." });
		const g = s.createDiv({ cls: "st-yt-titlegrid" });
		const left = g.createDiv();
		this.thumb(left, v, "is-big");
		const row = left.createDiv({ cls: "st-row st-wrap" });
		const pick = row.createEl("button", { cls: "st-btn is-sm", text: v.thumbnail ? "썸네일 바꾸기" : "썸네일 올리기", attr: { type: "button" } });
		pick.addEventListener("click", () => void this.pickThumbnail(v));
		if (v.thumbnail) {
			const x = row.createEl("button", { cls: "st-btn is-sm is-ghost", text: "빼기", attr: { type: "button" } });
			x.addEventListener("click", () => void this.act(() => setFields(this.plugin, v.path, { thumbnail: "" })));
		}
		const right = g.createDiv();
		const parts = parseTitleParts(v.sec[SEC.title] ?? "");
		const field = (label: string, key: "titles" | "thumb" | "hook", hint: string, rows: number) => {
			const f = right.createDiv({ cls: "wj-pf" });
			f.createDiv({ cls: "st-small", text: label });
			f.createDiv({ cls: "st-tiny st-muted", text: hint });
			const ta = f.createEl("textarea", { cls: "st-yt-ta", attr: { rows: String(rows), spellcheck: "false" } });
			ta.value = parts[key];
			ta.addEventListener("change", () => {
				parts[key] = ta.value;
				void this.act(() => setSection(this.plugin, v.path, SEC.title, formatTitleParts(parts)));
			});
		};
		field("제목 후보", "titles", "한 줄에 하나", 3);
		field("썸네일 구상", "thumb", "화면에 무엇을 크게 둘지", 2);
		field("첫 15초", "hook", "첫 15초에 할 말", 3);
	}

	private async draftBrief(v: Video): Promise<void> {
		const want = briefEmpty(v);
		if (!want.length) return;
		const r = await this.ai("기획 한 장 초안 쓰는 중…", (signal) => aiBrief(this.plugin, v, [...want], signal));
		if (!r) return;
		const keys = Object.keys(r);
		if (!keys.length) return void new Notice("채울 만한 초안이 안 나왔어요.");
		await this.act(() =>
			editVideo(this.plugin, v.path, (t, cur) => {
				let out = t;
				// only 칸 that are still empty (the user may have typed meanwhile)
				const still = new Set(briefEmpty(cur));
				for (const h of keys) if (still.has(h)) out = setSectionText(out, h, r[h], sectionsOf(cur.kind));
				return out;
			}),
		);
		new Notice(`초안을 채웠어요: ${keys.join(" · ")}. 고르고 고쳐서 내 말로 만들어 주세요.`);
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

	private questions(body: HTMLElement, v: Video): void {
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

	private shotForm(body: HTMLElement, v: Video): void {
		const f = body.createDiv({ cls: "st-yt-add st-row st-wrap" });
		const t = f.createEl("input", { cls: "st-search", attr: { type: "text", placeholder: "장면 이름 (예: 책 펴는 손)" } });
		const d = f.createEl("input", { cls: "st-search st-grow", attr: { type: "text", placeholder: "설명 — 화면에 보이는 것" } });
		const day = f.createEl("input", { cls: "st-search st-yt-dayin", attr: { type: "text", placeholder: "찍을 날", list: "st-yt-days" } });
		const dl = f.createEl("datalist", { attr: { id: "st-yt-days" } });
		for (const x of ["1", "1-2", "매주", "15", "30", "아무 때나"]) dl.createEl("option", { value: x });
		const add = f.createEl("button", { cls: "st-btn is-sm", text: "＋ 꼭 찍을 것", attr: { type: "button" } });
		const go = () => {
			if (!t.value.trim()) return void new Notice("장면 이름을 적어 주세요.");
			void this.act(() => shotAdd(this.plugin, v.path, { title: t.value, desc: d.value, day: normalizeDay(day.value) || day.value.trim() }));
		};
		add.addEventListener("click", go);
		for (const el of [t, d, day]) el.addEventListener("keydown", (ev) => ev.key === "Enter" && !ev.isComposing && go());
	}

	private async editShotForm(v: Video, s: Shot): Promise<void> {
		const r = await askForm(this.plugin.app, {
			title: `꼭 찍을 것 ${s.num} 고치기`,
			fields: [
				{ key: "title", label: "이름", type: "text", value: s.title },
				{ key: "desc", label: "설명", type: "textarea", value: s.desc },
				{ key: "day", label: "찍을 날", type: "text", value: s.day, placeholder: "1 · 5-7 · 매주 · 30 · 아무 때나", list: ["1", "1-2", "매주", "30", "아무 때나"] },
			],
			cta: "저장",
			validate: (x) => (x.title?.trim() ? [] : ["이름을 적어 주세요."]),
		});
		if (!r) return;
		await this.act(() => shotEdit(this.plugin, v.path, s, { title: r.title, desc: r.desc, day: normalizeDay(r.day) || r.day.trim() }));
	}

	private async deleteShot(v: Video, s: Shot): Promise<void> {
		const a = await confirmDelete(this.plugin.app, { title: "꼭 찍을 것 지우기", removes: [s.raw.trim()] });
		if (a !== "delete") return;
		await this.act(() => shotEdit(this.plugin, v.path, s, null));
	}

	private async suggestShots(v: Video): Promise<void> {
		const got = await this.ai("꼭 찍을 것 제안 받는 중…", (signal) => aiShots(this.plugin, v, this.host.requiredTitles?.() ?? [], signal));
		if (!got) return;
		if (!got.length) return void new Notice("겹치지 않는 장면이 안 나왔어요.");
		this.ideas = got;
		this.ideasFor = v.path;
		this.host.rerender();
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
