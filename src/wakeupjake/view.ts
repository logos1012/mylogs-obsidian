/**
 * Wake Up Jake 스튜디오 (Flywheel 허브 `workspace: youtube`, PRD `05 Project Folders/개인/실험 영상 제작 체계 만들기/
 * 01 초안/Wake Up Jake 스튜디오 PRD.md`, 시안 `99 작업실/Wake Up Jake 스튜디오 설계.html`).
 *
 *   한 달 실험   이번 주 화·목 자리 · 동시 진행 · 다음 빈 자리 · 기록이 끊긴 실험, 단계별 카드
 *   자유 주제    자유 주제 영상(`type: talk`) 카드
 *   발행 달력    월 달력 + 썸네일(없으면 예시 썸네일), 끌어서 발행일 (`../studio/youtube-view.ts`)
 *   기획실       던지기 · 아이디어 풀 · 기획 한 장 (`../studio/youtube-view.ts`)
 *   필수 장면    모든 한 달 실험에 늘 찍는 장면, Higgsfield 그림 (리마인드용 보드, PRD 「9-2」)
 *   상세         기획(기획 한 장) · 기록(날짜별 회고 + 클립, S3 미리보기 재생) · 편집(★ 클립을 시작 · 고비 · 결말에) · 발행(원본 정리)
 *
 * Notes stay the source of truth (the 유튜브 store). Clips are private S3 objects opened with presigned addresses.
 */

import { ItemView, Modal, moment, Notice, setIcon, TAbstractFile, type WorkspaceLeaf, debounce } from "obsidian";
import type MyLogsPlugin from "../main.ts";
import { tip } from "../ui/tip.ts";
import { openPath } from "../studio/store.ts";
import { YoutubeScreen } from "../studio/youtube-view.ts";
import { DESKTOP_ONLY, isYoutubePath, setFields, setSection } from "../studio/youtube-store.ts";
import { dayLabel, dayNumber, EXP_DAYS, FEEL_LABELS, md, mdw, parseLabeled, SB_COST_HINT, SEC, stagesOf, type Video, WAY_LABELS } from "../studio/youtube-model.ts";
import {
	activeCount,
	archiveCommand,
	canArchive,
	type Clip,
	CLIP_SEC,
	clipKeys,
	type ClipChange,
	dayLogs,
	DONE_STAGES,
	EDIT_SEC,
	EXP_GROUPS,
	fmtBytes,
	isStale,
	lastLog,
	nextEmptySlot,
	parseClips,
	PARTS,
	partClips,
	pendingClips,
	RETRO_SEC,
	reorderPart,
	retroEntries,
	SETTLE_SEC,
	weekSlots,
} from "./model.ts";
import { clipSet, clipSetMany, drawRequired, drawRequiredEmpty, higgsReady, isRequiredPath, loadRequired, loadStorage, type RequiredBoard, s3Ready, S3_MISSING, signedUrl, type Storage } from "./store.ts";
import { dueRequired, type ReqShot } from "./required.ts";
import { drawThumb } from "./thumb.ts";

export const VIEW_TYPE_WJ = "mylogs-wakeupjake-studio";
type Tab = "exp" | "talk" | "cal" | "plan";
type Pane = "plan" | "log" | "edit" | "pub";
type Filter = "all" | "pick" | "nodesc";
const TABS: [Tab, string][] = [
	["exp", "한 달 실험"],
	["talk", "자유 주제"],
	["cal", "발행 달력"],
	["plan", "기획실"],
];
const today = () => moment().format("YYYY-MM-DD");
const err = (e: unknown) => new Notice(`MyLogs: ${e instanceof Error ? e.message : String(e)}`, 10000);
const STAGE_CLS: Record<string, string> = { 아이디어: "is-idea", 기획: "is-plan", "쓰는 중": "is-plan", 진행: "is-run", 녹화: "is-run", 편집: "is-edit", 공개: "is-done", 결산: "is-done" };
const clipsOf = (v: Video) => parseClips(`## ${CLIP_SEC}\n${v.sec[CLIP_SEC] ?? ""}`);
/** The 상세 tab a video opens on: 기획 → 기획, 진행·녹화 → 기록, 편집 → 편집, 공개·결산 → 발행. */
const paneFor = (v: Video): Pane => (["진행", "녹화"].includes(v.stage) ? "log" : v.stage === "편집" ? "edit" : DONE_STAGES.includes(v.stage) ? "pub" : "plan");

export class WakeUpJakeView extends ItemView {
	plugin: MyLogsPlugin;
	private yt: YoutubeScreen;
	private rootEl!: HTMLElement;
	private tab: Tab = "exp";
	private detail: string | null = null;
	private pane: Pane = "plan";
	private filter: Filter = "all";
	private showDone = false;
	private showReq = true;
	private req: RequiredBoard | null = null;
	private drawing = new Set<string>();
	private storage = new Map<string, Storage | { error: string } | "loading">();
	private quiet = 0;
	private seq = 0;

	constructor(leaf: WorkspaceLeaf, plugin: MyLogsPlugin) {
		super(leaf);
		this.plugin = plugin;
		this.yt = new YoutubeScreen({
			plugin,
			hush: (ms) => (this.quiet = Date.now() + (ms ?? 1500)),
			rerender: () => this.render(),
			refresh: () => this.refresh(),
			open: (v) => this.openVideo(v),
			requiredTitles: () => (this.req?.shots ?? []).map((s) => `${s.title}${s.desc ? ` — ${s.desc}` : ""}`),
		});
	}
	getViewType(): string {
		return VIEW_TYPE_WJ;
	}
	/** 「플러그인 렌더 페이지 경로 복사」: 지금 그리는 파일 (src/rendered-path.ts). */
	renderedPaths(): string[] {
		if (this.detail) return [this.detail];
		const y = this.plugin.settings.youtube;
		if (this.tab === "plan") return [this.req?.path ?? ""];
		return [this.tab === "talk" ? y.talkFolder : y.expFolder];
	}

	getDisplayText(): string {
		return "Wake Up Jake 스튜디오";
	}
	getIcon(): string {
		return "clapperboard";
	}

	async onOpen(): Promise<void> {
		this.contentEl.empty();
		this.contentEl.addClass("mylogs-studio-container");
		this.rootEl = this.contentEl.createDiv({ cls: "mylogs-studio st st-yt wj" });
		const later = debounce(() => void this.refresh(), 600, true);
		const watch = (f: TAbstractFile, old?: string) => {
			if (Date.now() < this.quiet) return;
			if ([f.path, old ?? ""].some((p) => p && (isYoutubePath(this.plugin, p) || isRequiredPath(this.plugin, p)))) later();
		};
		this.registerEvent(this.app.vault.on("modify", (f) => watch(f)));
		this.registerEvent(this.app.vault.on("create", (f) => watch(f)));
		this.registerEvent(this.app.vault.on("delete", (f) => watch(f)));
		this.registerEvent(this.app.vault.on("rename", (f, old) => watch(f, old)));
		await this.refresh();
	}

	async onClose(): Promise<void> {
		this.yt.stop();
		this.contentEl.empty();
	}

	async refresh(): Promise<void> {
		const seq = ++this.seq;
		try {
			await this.yt.load();
			this.req = await loadRequired(this.plugin);
		} catch (e) {
			console.error("[MyLogs] Wake Up Jake load failed", e);
		}
		if (seq !== this.seq) return;
		if (this.detail && !this.yt.videos.some((v) => v.path === this.detail)) this.detail = null;
		this.render();
	}

	/** Open a video's 상세 (cards, calendar, 기획실). */
	openVideo(v: Video, pane?: Pane): void {
		if (pane) this.pane = pane;
		else if (this.detail !== v.path) this.pane = paneFor(v);
		this.detail = v.path;
		this.yt.select(v);
		this.render();
		this.contentEl.scrollTop = 0;
	}

	private async act(fn: () => Promise<unknown>): Promise<void> {
		this.quiet = Date.now() + 2500;
		try {
			await fn();
		} catch (e) {
			err(e);
		}
		await this.refresh();
	}

	// ───────────────────────── render ─────────────────────────

	render(): void {
		if (!this.rootEl) return;
		const scroll = this.contentEl.scrollTop;
		const root = this.rootEl;
		root.empty();
		this.renderNav(root);
		const v = this.detail ? this.yt.videos.find((x) => x.path === this.detail) : null;
		if (v) this.renderDetail(root, v);
		else if (this.tab === "exp") this.renderExp(root);
		else if (this.tab === "talk") this.renderTalk(root);
		else if (this.tab === "cal") this.yt.renderCalendar(root.createDiv({ cls: "wj-pad" }));
		else this.yt.renderPlan(root.createDiv({ cls: "wj-pad" }));
		this.contentEl.scrollTop = scroll;
	}

	private renderNav(root: HTMLElement): void {
		const nav = root.createDiv({ cls: "wj-nav" });
		const brand = nav.createDiv({ cls: "wj-brand" });
		brand.createSpan({ cls: "wj-logo" });
		brand.appendText("Wake Up Jake 스튜디오");
		for (const [k, label] of TABS) {
			const on = !this.detail && this.tab === k;
			const b = nav.createEl("button", { cls: `wj-tab${on || (this.detail && k === "exp" && this.tab === k) ? " is-on" : ""}`, text: label, attr: { type: "button" } });
			b.addEventListener("click", () => {
				this.tab = k;
				this.detail = null;
				this.render();
			});
		}
		nav.createDiv({ cls: "st-grow" });
		nav.createSpan({ cls: "st-tiny st-faint", text: `오늘 ${mdw(today())}` });
	}

	private stat(parent: HTMLElement, k: string, v: string, sub = "", warn = false): HTMLElement {
		const b = parent.createDiv({ cls: `st-yt-stat${warn ? " is-warn" : ""}` });
		b.createDiv({ cls: "st-small st-muted", text: k });
		b.createEl("b", { text: v });
		if (sub) b.createDiv({ cls: "st-tiny st-muted st-ellipsis", text: sub });
		return b;
	}

	private stageChip(parent: HTMLElement, v: Video): HTMLElement {
		return parent.createSpan({ cls: `wj-chip ${STAGE_CLS[v.stage] ?? ""}`, text: v.stage });
	}

	// ── 한 달 실험 ──

	private renderExp(root: HTMLElement): void {
		const t = today();
		const ys = this.plugin.settings.youtube;
		const wrap = root.createDiv({ cls: "wj-pad" });
		const sum = wrap.createDiv({ cls: "st-yt-sum wj-sum" });
		const slots = sum.createDiv({ cls: "st-yt-stat wj-slots" });
		slots.createDiv({ cls: "st-small st-muted", text: `이번 주 발행 (${ys.publishDays.map((d) => "일월화수목금토"[d]).join("·") || "요일 없음"})` });
		const row = slots.createDiv({ cls: "wj-slot-row" });
		for (const d of weekSlots(t, ys.publishDays)) {
			const s = row.createDiv({ cls: "wj-slot" });
			const pubs = this.yt.videos.filter((v) => v.publish === d);
			s.createDiv({ cls: "st-tiny st-muted", text: `${mdw(d)}${d === t ? " · 오늘" : ""}${pubs[0] ? ` · ${pubs[0].stage}` : ""}` });
			if (pubs[0]) {
				const th = drawThumb(s, pubs[0], t, "is-click", true);
				tip(th, pubs[0].title);
				th.addEventListener("click", () => this.openVideo(pubs[0]));
			} else s.createDiv({ cls: "wj-thumb is-empty", text: "비어 있음" });
		}
		const n = activeCount(this.yt.videos);
		const run = this.stat(sum, "동시 진행", `${n} / ${ys.target}`, "기획 · 진행 · 편집");
		run.createDiv({ cls: "st-yt-gauge" }).createEl("i", { attr: { style: `width:${Math.min(100, (n / Math.max(1, ys.target)) * 100)}%` } });
		const next = nextEmptySlot(this.yt.videos, t, ys.publishDays);
		this.stat(sum, "다음 빈 발행 자리", next ? mdw(next) : "—", next ? "실험이 없으면 자유 주제 후보" : "");
		const stale = this.yt.videos.filter((v) => isStale(v, t));
		const st = this.stat(sum, "기록이 끊긴 실험", String(stale.length), stale.map((v) => `${v.title} · ${lastLog(v) ? `${md(lastLog(v))} 뒤 없음` : "기록 없음"}`).join(", "), stale.length > 0);
		tip(st, `${3}일 넘게 회고 · 클립이 없는 진행 중 실험`);
		const add = sum.createEl("button", { cls: "st-btn mod-cta wj-add", text: "+ 새 실험", attr: { type: "button" } });
		add.addEventListener("click", () => {
			this.tab = "plan";
			this.render();
		});

		this.requiredBoard(wrap, false);

		const exps = this.yt.videos.filter((v) => v.kind === "exp");
		for (const g of EXP_GROUPS) {
			const xs = exps.filter((v) => v.stage === g).sort((a, b) => (a.publish || "9999").localeCompare(b.publish || "9999"));
			if (!xs.length && g !== "진행") continue;
			const h = wrap.createDiv({ cls: "wj-group-h" });
			h.appendText(g);
			h.createSpan({ cls: "st-faint", text: ` ${xs.length}` });
			const grid = wrap.createDiv({ cls: `wj-grid${g === "아이디어" ? " is-mini" : ""}` });
			if (!xs.length) grid.createDiv({ cls: "st-faint st-small", text: "진행 중인 실험이 없어요." });
			for (const v of xs) (g === "아이디어" ? this.miniCard(grid, v) : this.card(grid, v));
		}
		this.doneGroup(wrap, exps);
	}

	private card(grid: HTMLElement, v: Video): void {
		const t = today();
		const c = grid.createDiv({ cls: `wj-card${isStale(v, t) ? " is-stale" : ""}` });
		const cov = c.createDiv({ cls: "wj-cov" });
		drawThumb(cov, v, t);
		this.stageChip(cov, v);
		const body = c.createDiv({ cls: "wj-body" });
		body.createDiv({ cls: "wj-ttl", text: v.title });
		const n = v.kind === "exp" && v.stage === "진행" ? dayNumber(v, t) : null;
		const prog = body.createDiv({ cls: "wj-prog" });
		if (n !== null) {
			prog.createSpan({ text: `${Math.max(0, n)}일차 / ${EXP_DAYS}` });
			prog.createDiv({ cls: "st-yt-gauge st-grow" }).createEl("i", { attr: { style: `width:${Math.max(0, Math.min(100, (n / EXP_DAYS) * 100))}%` } });
		} else if (v.kind === "exp" && ["아이디어", "기획"].includes(v.stage)) prog.createSpan({ text: v.planBy ? `기획 마감 ${md(v.planBy)}` : "기획 마감 없음" });
		else if (v.stage === "편집") prog.createSpan({ text: "편집 중" });
		const meta = body.createDiv({ cls: "wj-meta" });
		const pub = meta.createSpan();
		pub.appendText("발행 ");
		pub.createEl("b", { text: v.publish ? mdw(v.publish) : "자리 없음" });
		if (v.shots.length) meta.createSpan({ text: `꼭 찍을 것 ${v.shots.filter((s) => s.done).length} / ${v.shots.length}` });
		if (v.kind === "exp") {
			const last = lastLog(v);
			meta.createSpan({ cls: "wj-last", text: `기록 ${last ? (last === t ? "오늘" : md(last)) : "—"}` });
		}
		const cs = clipsOf(v);
		if (cs.length) meta.createSpan({ text: `클립 ${cs.length}${cs.some((x) => x.pick) ? ` · ★ ${cs.filter((x) => x.pick).length}` : ""}` });
		c.addEventListener("click", () => this.openVideo(v));
	}

	private miniCard(grid: HTMLElement, v: Video): void {
		const c = grid.createDiv({ cls: "wj-card is-mini" });
		c.createDiv({ cls: "wj-thumb is-empty", text: v.stage });
		const b = c.createDiv({ cls: "wj-body" });
		b.createDiv({ cls: "wj-ttl", text: v.title });
		b.createDiv({ cls: "st-tiny st-faint st-ellipsis", text: v.thrown[0] ? `"${v.thrown[0].text.split("\n")[0]}"` : "던진 말 없음" });
		c.addEventListener("click", () => this.openVideo(v, "plan"));
	}

	private doneGroup(wrap: HTMLElement, xs: Video[]): void {
		const done = xs.filter((v) => DONE_STAGES.includes(v.stage)).sort((a, b) => b.publish.localeCompare(a.publish));
		if (!done.length) return;
		const h = wrap.createDiv({ cls: "wj-group-h is-click" });
		h.appendText(`${this.showDone ? "▾" : "▸"} 공개 · 결산`);
		h.createSpan({ cls: "st-faint", text: ` ${done.length}` });
		h.addEventListener("click", () => {
			this.showDone = !this.showDone;
			this.render();
		});
		if (!this.showDone) return;
		const grid = wrap.createDiv({ cls: "wj-grid" });
		for (const v of done) this.card(grid, v);
	}

	// ── 자유 주제 ──

	private renderTalk(root: HTMLElement): void {
		const t = today();
		const wrap = root.createDiv({ cls: "wj-pad" });
		const talks = this.yt.videos.filter((v) => v.kind === "talk");
		const sum = wrap.createDiv({ cls: "st-yt-sum wj-sum" });
		this.stat(sum, "자유 주제", String(talks.length), `공개 ${talks.filter((v) => DONE_STAGES.includes(v.stage)).length} · 만드는 중 ${talks.filter((v) => !DONE_STAGES.includes(v.stage)).length}`);
		const next = nextEmptySlot(this.yt.videos, t, this.plugin.settings.youtube.publishDays);
		this.stat(sum, "다음 빈 발행 자리", next ? mdw(next) : "—", "발행일은 그때 정해요");
		const add = sum.createEl("button", { cls: "st-btn mod-cta wj-add", text: "+ 새 자유 주제", attr: { type: "button" } });
		add.addEventListener("click", () => {
			this.tab = "plan";
			this.render();
		});
		const making = talks.filter((v) => !DONE_STAGES.includes(v.stage));
		const h = wrap.createDiv({ cls: "wj-group-h" });
		h.appendText("만드는 중");
		h.createSpan({ cls: "st-faint", text: ` ${making.length}` });
		const grid = wrap.createDiv({ cls: "wj-grid" });
		if (!making.length) grid.createDiv({ cls: "st-faint st-small", text: "기획실에서 「말」로 던지면 여기에 생겨요." });
		for (const v of making) this.card(grid, v);
		this.doneGroup(wrap, talks);
	}

	// ── 상세 ──

	private renderDetail(root: HTMLElement, v: Video): void {
		const t = today();
		const wrap = root.createDiv({ cls: "wj-pad" });
		const back = wrap.createEl("button", { cls: "st-btn is-sm is-ghost", text: `← ${v.kind === "exp" ? "한 달 실험" : "자유 주제"}`, attr: { type: "button" } });
		back.addEventListener("click", () => {
			this.detail = null;
			if (this.tab === "plan" || this.tab === "cal") this.tab = v.kind === "exp" ? "exp" : "talk";
			this.render();
		});
		const head = wrap.createDiv({ cls: "wj-dhead" });
		drawThumb(head, v, t, "is-big");
		const info = head.createDiv();
		this.stageChip(info, v);
		info.createEl("h2", { text: v.title });
		const n = v.kind === "exp" && v.stage === "진행" ? dayNumber(v, t) : null;
		if (n !== null) {
			const p = info.createDiv({ cls: "wj-prog" });
			p.createSpan({ text: `${Math.max(0, n)}일차 / ${EXP_DAYS}` });
			p.createDiv({ cls: "st-yt-gauge st-grow" }).createEl("i", { attr: { style: `width:${Math.max(0, Math.min(100, (n / EXP_DAYS) * 100))}%` } });
		}
		const facts = info.createDiv({ cls: "wj-facts" });
		if (v.id) facts.createSpan({ text: v.id });
		if (v.kind === "exp" && v.start) facts.createSpan({ text: `시작 ${md(v.start)}${v.end ? ` · 끝 ${md(v.end)}` : ""}` });
		facts.createSpan({ text: `발행 ${v.publish ? mdw(v.publish) : "자리 없음"}` });
		if (v.dailyMin !== null) facts.createSpan({ text: `매일 ${v.dailyMin}분` });
		if (v.shots.length) facts.createSpan({ text: `꼭 찍을 것 ${v.shots.filter((s) => s.done).length} / ${v.shots.length}` });
		const clips = clipsOf(v);
		if (clips.length) facts.createSpan({ text: `클립 ${clips.length}` });
		const acts = head.createDiv({ cls: "wj-acts" });
		const open = acts.createEl("button", { cls: "st-btn is-sm", text: "노트 열기", attr: { type: "button" } });
		open.addEventListener("click", () => void openPath(this.plugin, v.path));
		const th = acts.createEl("button", { cls: "st-btn is-sm", text: v.thumbnail ? "썸네일 바꾸기" : "썸네일 올리기", attr: { type: "button" } });
		th.addEventListener("click", () => void this.yt.pickThumbnail(v));
		const sel = acts.createEl("select", { cls: "dropdown" });
		for (const s of stagesOf(v.kind)) sel.createEl("option", { value: s, text: `단계: ${s}` });
		if (!stagesOf(v.kind).includes(v.stage)) sel.createEl("option", { value: v.stage, text: `단계: ${v.stage}` });
		sel.value = v.stage;
		sel.addEventListener("change", () => void this.act(() => setFields(this.plugin, v.path, { stage: sel.value })));

		const retro = retroEntries(v.sec[RETRO_SEC] ?? "");
		const picks = clips.filter((c) => c.pick).length;
		const panes: [Pane, string, string][] = [
			["plan", "기획", ""],
			["log", "기록", clips.length || retro.length ? String(clips.length + retro.length) : ""],
			["edit", "편집", picks ? `★ ${picks}` : ""],
			["pub", "발행", ""],
		];
		const tabs = wrap.createDiv({ cls: "wj-subtabs" });
		for (const [k, label, c] of panes) {
			const b = tabs.createEl("button", { cls: k === this.pane ? "is-on" : "", attr: { type: "button" } });
			b.appendText(label);
			if (c) b.createSpan({ cls: "st-faint st-tiny", text: ` ${c}` });
			b.addEventListener("click", () => {
				this.pane = k;
				this.render();
			});
		}
		const body = wrap.createDiv({ cls: "wj-pane" });
		if (this.pane === "plan") {
			this.yt.select(v);
			this.yt.renderFlow(body, v, { head: false });
			if (v.kind === "exp") this.requiredBoard(body, true, v);
		} else if (this.pane === "log") this.renderRecord(body, v, clips, retro);
		else if (this.pane === "edit") this.renderEdit(body, v, clips);
		else this.renderPublish(body, v);
	}

	// ── 필수 장면 보드 ──

	/** The shared board: frames with Higgsfield pictures. `small` = under the 기획 tab (no drawing buttons). */
	private requiredBoard(parent: HTMLElement, small: boolean, v?: Video): void {
		const t = today();
		const b = this.req;
		const box = parent.createDiv({ cls: `wj-req${small ? " is-small" : ""}` });
		const h = box.createDiv({ cls: "st-row st-wrap wj-req-h" });
		const ttl = h.createDiv({ cls: `wj-group-h${small ? "" : " is-click"}` });
		ttl.appendText(`${small ? "" : this.showReq ? "▾ " : "▸ "}필수 장면`);
		ttl.createSpan({ cls: "st-faint", text: ` ${b?.shots.length ?? 0} · 모든 실험에 늘 찍는 장면 (리마인드)` });
		if (!small)
			ttl.addEventListener("click", () => {
				this.showReq = !this.showReq;
				this.render();
			});
		if (!b) {
			box.createDiv({ cls: "st-faint st-small", text: `필수 장면 파일이 없어요: ${this.plugin.settings.youtube.requiredShots} (설정 › Wake Up Jake 스튜디오)` });
			return;
		}
		if (!small && !this.showReq) return;
		h.createDiv({ cls: "st-grow" });
		if (!small) {
			const empty = b.shots.filter((s) => !s.sb).length;
			const all = h.createEl("button", { cls: "st-btn is-sm", text: `빈 칸 모두 그리기${empty ? ` (${empty})` : ""}`, attr: { type: "button" } });
			all.disabled = !empty || !higgsReady() || this.drawing.size > 0;
			tip(all, higgsReady() ? `Higgsfield nano_banana_flash · ${SB_COST_HINT}${empty ? ` · 약 ${(empty * 1.5).toFixed(1)}크레딧` : ""}` : DESKTOP_ONLY);
			all.addEventListener("click", () => void this.drawAllRequired());
		}
		const open = h.createEl("button", { cls: "st-btn is-sm is-ghost", text: "파일 열기", attr: { type: "button" } });
		open.addEventListener("click", () => void openPath(this.plugin, b.path));
		// 진행 중 실험의 오늘 일차에 맞는 장면은 강조
		const days = (v ? [v] : this.yt.videos).filter((x) => x.kind === "exp" && x.stage === "진행").map((x) => dayNumber(x, t)).filter((n): n is number => n !== null);
		const due = dueRequired(b.shots, days);
		const grid = box.createDiv({ cls: "st-yt-frames wj-req-frames" });
		for (const s of b.shots) {
			const f = grid.createDiv({ cls: `st-yt-frame${due.has(s.num) ? " is-due" : ""}` });
			const top = f.createDiv({ cls: "st-yt-fh" });
			top.createSpan({ cls: "st-yt-fn", text: s.num });
			top.createSpan({ cls: "st-yt-ft st-ellipsis", text: s.title });
			if (due.has(s.num)) top.createSpan({ cls: "wj-due", text: "오늘" });
			const img = f.createDiv({ cls: `st-yt-img${s.sb ? "" : " is-empty"}` });
			if (this.drawing.has(s.num)) img.createSpan({ cls: "st-tiny", text: "그리는 중…" });
			else if (s.sb) img.createEl("img", { attr: { src: s.sb, alt: s.title, loading: "lazy", draggable: "false" } });
			else img.createSpan({ cls: "st-tiny", text: "그림 없음" });
			if (s.desc && !small) f.createDiv({ cls: "st-yt-fd", text: s.desc });
			const foot = f.createDiv({ cls: "st-yt-ff" });
			if (s.day) foot.createSpan({ cls: "st-yt-day", text: dayLabel(s.day) });
			if (small) {
				if (s.desc) tip(f, s.desc);
				continue;
			}
			foot.createDiv({ cls: "st-grow" });
			if (higgsReady()) {
				const d = foot.createEl("button", { cls: "st-btn is-sm is-ghost", text: s.sb ? "다시 그리기" : "그리기", attr: { type: "button" } });
				d.disabled = this.drawing.size > 0;
				tip(d, `Higgsfield · ${SB_COST_HINT}`);
				d.addEventListener("click", () => void this.drawOneRequired(s));
			}
		}
	}

	private async drawOneRequired(s: ReqShot): Promise<void> {
		this.drawing.add(s.num);
		this.render();
		this.quiet = Date.now() + 600_000;
		try {
			await drawRequired(this.plugin, s);
			new Notice(`필수 장면 ${s.num} 그림을 넣었어요.`);
		} catch (e) {
			err(e);
		} finally {
			this.drawing.delete(s.num);
			this.quiet = Date.now() + 1500;
		}
		await this.refresh();
	}

	private async drawAllRequired(): Promise<void> {
		const todo = (this.req?.shots ?? []).filter((s) => !s.sb);
		if (!todo.length) return;
		const notice = new Notice("필수 장면 그리는 중…", 0);
		this.quiet = Date.now() + 3_600_000;
		try {
			const r = await drawRequiredEmpty(this.plugin, (i, n, s) => {
				notice.setMessage(`필수 장면 그리는 중… ${i}/${n} · ${s.num} ${s.title}`);
				this.drawing.clear();
				this.drawing.add(s.num);
				this.render();
			});
			new Notice(`필수 장면 ${r.done}/${r.total}장을 그렸어요.`);
		} catch (e) {
			err(e);
		} finally {
			notice.hide();
			this.drawing.clear();
			this.quiet = Date.now() + 1500;
		}
		await this.refresh();
	}

	// ── 기록: 날짜별 회고 + 클립 ──

	private renderRecord(body: HTMLElement, v: Video, clips: Clip[], retro: ReturnType<typeof retroEntries>): void {
		const ready = s3Ready(this.plugin);
		const id = v.id;
		const st = id && ready ? this.storage.get(id) : undefined;
		if (id && ready && st === undefined) void this.fetchStorage(id);
		const store = body.createDiv({ cls: "st-yt-sum wj-store" });
		if (!ready) store.createDiv({ cls: "st-banner", text: S3_MISSING });
		else if (!id) store.createDiv({ cls: "st-banner", text: "노트에 id가 없어 S3 자리를 찾을 수 없어요." });
		else if (st === "loading" || st === undefined) this.stat(store, "S3", "불러오는 중");
		else if ("error" in st) this.stat(store, "S3", "못 읽음", st.error, true);
		else {
			this.stat(store, "원본 · S3", fmtBytes(st.origBytes), `${st.orig.length}개 · 편집 끝나면 NAS로`);
			this.stat(store, "미리보기 · S3", fmtBytes(st.viewBytes), `${st.view.length}개 · 여기서 재생`);
		}
		if (v.kind === "exp") this.stat(store, "회고", String(retro.length), "음성 메모 받아쓰기");
		this.stat(store, "받아쓰기", `${clips.filter((c) => c.memo || c.sound).length} / ${clips.length}`, `설명 음성 ${clips.filter((c) => c.memo).length}`);
		if (id && ready) {
			const re = store.createEl("button", { cls: "st-btn is-sm is-ghost", text: "새로고침", attr: { type: "button" } });
			re.addEventListener("click", () => {
				this.storage.delete(id);
				void this.refresh();
			});
		}
		const pend = id && st && st !== "loading" && !("error" in st) ? pendingClips(id, st.orig.map((o) => o.key), clips.map((c) => c.clip).filter(Boolean)) : [];
		const filters: [Filter, string][] = [
			["all", "날짜별 전체"],
			["pick", `★ 편집에 쓸 것 ${clips.filter((c) => c.pick).length}`],
			["nodesc", `설명 없는 클립 ${clips.filter((c) => c.kind === "s3" && !c.memo).length}`],
		];
		const fr = body.createDiv({ cls: "wj-filters" });
		for (const [k, label] of filters) {
			const b = fr.createEl("button", { cls: k === this.filter ? "is-on" : "", text: label, attr: { type: "button" } });
			b.addEventListener("click", () => {
				this.filter = k;
				this.render();
			});
		}
		body.createDiv({ cls: "st-small st-muted wj-note", text: "회고와 클립을 날짜별로 함께 봐요. 받아쓰기는 원문 그대로예요. (스레드 · 인스타로 보내기는 유튜브 다음에)" });
		if (!clips.length && !retro.length && !pend.length) {
			body.createDiv({ cls: "st-empty", text: "아직 기록이 없어요. 아이폰 단축어 「Wake Up Jake에 올리기」로 클립이나 음성을 올리면 10분 안에 여기에 떠요." });
			return;
		}
		if (pend.length && this.filter === "all") {
			body.createDiv({ cls: "wj-dayh", text: `방금 올라옴 · ${pend.length}` });
			const g = body.createDiv({ cls: "wj-clips" });
			for (const p of pend) {
				const c = g.createDiv({ cls: "wj-clip is-busy" });
				const f = c.createDiv({ cls: "wj-frame" });
				f.createDiv({ cls: "wj-spin" });
				f.createSpan({ cls: "st-tiny", text: "미리보기 · 받아쓰기 기다리는 중" });
				c.createDiv({ cls: "wj-ctext st-tiny st-faint", text: p.name });
			}
		}
		const xs = this.filter === "pick" ? clips.filter((c) => c.pick) : this.filter === "nodesc" ? clips.filter((c) => c.kind === "s3" && !c.memo) : clips;
		const days = dayLogs(this.filter === "all" ? retro : [], xs);
		for (const d of days) {
			const h = body.createDiv({ cls: "wj-dayh" });
			h.appendText(d.date ? `${mdw(d.date)}${d.date === today() ? " · 오늘" : ""}` : "날짜 없음");
			const n = v.kind === "exp" && d.date ? dayNumber(v, d.date) : null;
			if (n !== null && n >= 1) h.createSpan({ cls: "st-faint", text: ` · ${n}일차` });
			if (d.clips.length) h.createSpan({ cls: "st-faint", text: ` · 클립 ${d.clips.length}` });
			if (d.retro.length) {
				const e = body.createDiv({ cls: "wj-log" });
				for (const l of d.retro) e.createDiv({ cls: "wj-log-say", text: l });
			}
			if (d.clips.length) {
				const g = body.createDiv({ cls: "wj-clips" });
				for (const c of d.clips) this.clipTile(g, v, c);
			}
		}
	}

	// ── 편집: ★ 클립을 시작 · 고비 · 결말에 ──

	private renderEdit(body: HTMLElement, v: Video, clips: Clip[]): void {
		const aim = body.createDiv({ cls: "st-yt-sec wj-aim" });
		aim.createEl("h4", { text: "어디로 자르나" });
		const feel = parseLabeled(v.sec[SEC.feel] ?? "", FEEL_LABELS).values;
		const ways = parseLabeled(v.sec[SEC.ways] ?? "", WAY_LABELS).values;
		const line = (k: string, x: string) => {
			const r = aim.createDiv({ cls: "st-row wj-lab" });
			r.createSpan({ cls: "st-small st-muted wj-lab-k", text: k });
			r.createSpan({ cls: x ? "" : "st-faint", text: x || "비어 있음 — 기획 탭" });
		};
		line("한 줄", v.sec[SEC.one] ?? "");
		line("남는 감정", feel["나갈 때"] ? `나갈 때: ${feel["나갈 때"]}` : "");
		if (v.kind === "exp") line("두 갈래", [ways["최선"] && `최선: ${ways["최선"]}`, ways["최악"] && `최악: ${ways["최악"]}`].filter(Boolean).join(" / "));
		const picks = clips.filter((c) => c.pick);
		if (!picks.length) body.createDiv({ cls: "st-empty", text: "★ 표시한 클립이 없어요. 「기록」에서 클립을 열어 「편집에 쓸 것」을 누르면 여기에 와요." });
		const cols = body.createDiv({ cls: "wj-parts" });
		const unplaced = partClips(clips, "");
		const groups: [string, string][] = [...PARTS.map((p) => [p, p] as [string, string]), ...(unplaced.length ? [["", "아직 안 놓음"] as [string, string]] : [])];
		for (const [p, label] of groups) {
			const col = cols.createDiv({ cls: `wj-part${p ? "" : " is-loose"}` });
			const xs = partClips(clips, p);
			const h = col.createDiv({ cls: "wj-dayh" });
			h.appendText(label);
			h.createSpan({ cls: "st-faint", text: ` · ${xs.length}` });
			if (!xs.length) col.createDiv({ cls: "st-faint st-tiny", text: "비어 있음" });
			xs.forEach((c, i) => {
				const g = col.createDiv({ cls: "wj-clips is-one" });
				this.clipTile(g, v, c);
				const ctl = col.createDiv({ cls: "st-row st-wrap wj-ctl" });
				const sel = ctl.createEl("select", { cls: "dropdown" });
				sel.createEl("option", { value: "", text: "구간 고르기" });
				for (const x of PARTS) sel.createEl("option", { value: x, text: x });
				sel.value = p;
				sel.addEventListener("change", () => void this.setClip(v, c, { part: sel.value, scene: "" }));
				if (p) {
					const up = ctl.createEl("button", { cls: "clickable-icon", attr: { type: "button", "aria-label": "위로" } });
					setIcon(up, "arrow-up");
					up.disabled = i === 0;
					up.addEventListener("click", () => void this.moveClip(v, clips, p, c, -1));
					const dn = ctl.createEl("button", { cls: "clickable-icon", attr: { type: "button", "aria-label": "아래로" } });
					setIcon(dn, "arrow-down");
					dn.disabled = i === xs.length - 1;
					dn.addEventListener("click", () => void this.moveClip(v, clips, p, c, 1));
				}
			});
		}
		const s = body.createDiv({ cls: "st-yt-sec" });
		s.createEl("h4", { text: "편집 메모" });
		s.createDiv({ cls: "st-tiny st-muted", text: "쓸 장면, 버릴 장면, 더 찍고 싶은 것" });
		const ta = s.createEl("textarea", { cls: "st-yt-ta", attr: { rows: "5", spellcheck: "false" } });
		ta.value = v.sec[EDIT_SEC] ?? "";
		ta.addEventListener("change", () => void this.act(() => setSection(this.plugin, v.path, EDIT_SEC, ta.value)));
	}

	private async moveClip(v: Video, clips: Clip[], part: string, c: Clip, dir: -1 | 1): Promise<void> {
		const changes = reorderPart(clips, part, c.clip, dir);
		if (changes.length) await this.act(() => clipSetMany(this.plugin, v.path, changes));
	}

	private async fetchStorage(id: string): Promise<void> {
		this.storage.set(id, "loading");
		try {
			this.storage.set(id, await loadStorage(this.plugin, id));
		} catch (e) {
			this.storage.set(id, { error: e instanceof Error ? e.message : String(e) });
		}
		this.render();
	}

	private clipTile(g: HTMLElement, v: Video, c: Clip): void {
		const el = g.createDiv({ cls: `wj-clip${c.kind === "drive" ? " is-drive" : ""}` });
		const f = el.createDiv({ cls: "wj-frame" });
		if (c.kind === "s3" && v.id && s3Ready(this.plugin)) {
			const img = f.createEl("img", { attr: { alt: "", loading: "lazy", draggable: "false" } });
			img.addEventListener("error", () => img.remove());
			void signedUrl(this.plugin, clipKeys(v.id, c).thumb).then((u) => (img.src = u)).catch(() => img.remove());
			f.createDiv({ cls: "wj-play" });
		} else if (c.kind === "drive") f.createSpan({ cls: "st-tiny", text: "Drive 클립" });
		if (c.part) f.createSpan({ cls: "wj-sc", text: c.part });
		if (c.pick) f.createSpan({ cls: "wj-star", text: "★" });
		if (c.len) f.createSpan({ cls: "wj-len", text: c.len });
		const tx = el.createDiv({ cls: "wj-ctext" });
		const src = tx.createDiv({ cls: "st-tiny st-faint" });
		src.appendText(`${c.time ? `${c.time} ` : ""}${c.name}${c.kind === "s3" ? (c.memo ? " · 설명 음성" : c.sound ? " · 클립 소리" : "") : ""}`);
		if (c.kind === "s3" && !c.memo) src.createSpan({ cls: "st-bad", text: " · 설명 없음" });
		tx.createDiv({ cls: "wj-say", text: c.memo || c.sound || c.title || (c.kind === "drive" ? c.path : "") });
		if (c.kind === "drive") {
			tip(el, `Drive에 있는 옛 클립: ${c.path}\n스튜디오에서는 재생하지 않아요.`);
			return;
		}
		el.addEventListener("click", () => new ClipModal(this, v, c).open());
	}

	/** Called by the clip modal. */
	async setClip(v: Video, c: Clip, change: ClipChange): Promise<void> {
		await this.act(() => clipSet(this.plugin, v.path, c.clip, change));
	}

	// ── 발행 ──

	private renderPublish(body: HTMLElement, v: Video): void {
		const grid = body.createDiv({ cls: "wj-two" });
		const pub = grid.createDiv({ cls: "st-yt-sec" });
		pub.createEl("h4", { text: "발행" });
		const d = pub.createEl("input", { attr: { type: "date" } });
		d.value = v.publish;
		d.addEventListener("change", () => void this.yt.applyPublish(v, d.value));
		pub.createDiv({ cls: "st-tiny st-muted", text: `발행 요일: ${this.plugin.settings.youtube.publishDays.map((x) => "일월화수목금토"[x]).join("·")}${v.kind === "exp" ? " · 실험은 시작 · 기획 마감도 함께 제안" : ""}` });
		const yi = pub.createEl("input", { cls: "st-search", attr: { type: "url", placeholder: "공개 뒤 유튜브 주소" } });
		yi.value = v.youtube;
		yi.addEventListener("change", () => void this.act(() => setFields(this.plugin, v.path, { youtube: yi.value.trim() })));
		const th = grid.createDiv({ cls: "st-yt-sec" });
		th.createEl("h4", { text: "썸네일" });
		drawThumb(th, v, today(), "is-mid");
		th.createDiv({ cls: "st-tiny st-muted", text: v.thumbnail ? "확정 썸네일" : "확정 전 — 브랜드 틀에 제목을 얹은 예시 썸네일. 올리면 바뀌어요." });
		const up = th.createEl("button", { cls: "st-btn is-sm", text: v.thumbnail ? "바꾸기" : "썸네일 올리기", attr: { type: "button" } });
		up.addEventListener("click", () => void this.yt.pickThumbnail(v));

		if (v.kind === "exp") {
			const s = body.createDiv({ cls: "st-yt-sec" });
			s.createEl("h4", { text: "결산" });
			const ta = s.createEl("textarea", { cls: "st-yt-ta", attr: { rows: "4", placeholder: "끝난 뒤 — 내 말로", spellcheck: "false" } });
			ta.value = v.sec[SETTLE_SEC] ?? "";
			ta.addEventListener("change", () => void this.act(() => setSection(this.plugin, v.path, SETTLE_SEC, ta.value)));
		}

		const ar = body.createDiv({ cls: "st-yt-sec" });
		ar.createEl("h4", { text: "원본 정리 (편집이 끝난 뒤)" });
		const st = v.id ? this.storage.get(v.id) : undefined;
		if (v.id && s3Ready(this.plugin) && st === undefined) void this.fetchStorage(v.id);
		ar.createDiv({
			cls: "st-small",
			text:
				st && st !== "loading" && !("error" in st)
					? `S3 원본 ${st.orig.length}개 · ${fmtBytes(st.origBytes)}. NAS로 복사 → 확인 → S3 원본 삭제. 미리보기 · 썸네일 · 받아쓰기는 남아요.`
					: "NAS로 복사 → 확인 → S3 원본 삭제. 미리보기 · 썸네일 · 받아쓰기는 남아요.",
		});
		const row = ar.createDiv({ cls: "st-row st-wrap" });
		const cmd = v.id ? archiveCommand(v.id) : "";
		const code = row.createEl("code", { cls: "wj-cmd", text: cmd || "노트에 id가 없어요" });
		const copy = row.createEl("button", { cls: "st-btn is-sm", text: canArchive(v) ? "명령 복사" : "공개 뒤 켜짐", attr: { type: "button" } });
		copy.disabled = !canArchive(v) || !cmd;
		if (!canArchive(v)) code.addClass("st-faint");
		copy.addEventListener("click", () => {
			void navigator.clipboard.writeText(cmd);
			new Notice("명령을 복사했어요. 맥북 터미널에 붙여 넣어 주세요.");
		});
		ar.createDiv({ cls: "st-tiny st-faint", text: "NAS 연결이 있는 맥북에서 실행해요." });
	}
}

// ───────────────────────── 클립 재생 창 ─────────────────────────

class ClipModal extends Modal {
	constructor(
		private view: WakeUpJakeView,
		private v: Video,
		private c: Clip,
	) {
		super(view.app);
	}

	onOpen(): void {
		this.modalEl.addClass("mylogs-studio-modal", "wj-modal");
		this.render();
	}

	onClose(): void {
		this.contentEl.querySelectorAll("video").forEach((x) => x.pause());
		this.contentEl.empty();
	}

	private render(): void {
		const { v } = this;
		const c = this.c;
		const el = this.contentEl;
		el.empty();
		this.setTitle(`${c.name}${c.day ? ` · ${mdw(c.day)}` : ""}${c.time ? ` ${c.time}` : ""}`);
		const g = el.createDiv({ cls: "st wj-mgrid" });
		const vid = g.createDiv({ cls: "wj-video" });
		const player = vid.createEl("video", { attr: { controls: "", playsinline: "", preload: "metadata" } });
		const msg = vid.createDiv({ cls: "st-tiny st-faint", text: "미리보기 주소 만드는 중…" });
		void signedUrl(this.view.plugin, clipKeys(v.id, c).view)
			.then((u) => {
				player.src = u;
				msg.setText("미리보기 720p · 1시간 동안 열리는 주소");
			})
			.catch((e) => msg.setText(e instanceof Error ? e.message : String(e)));
		player.addEventListener("error", () => msg.setText("미리보기를 열지 못했어요 — 아직 만드는 중이거나 권한이 없어요."));
		const side = g.createDiv({ cls: "wj-mside" });
		const sec = (h: string) => {
			const s = side.createDiv({ cls: "wj-msec" });
			s.createEl("h4", { text: h });
			return s;
		};
		if (c.title) sec("제목").setText(c.title);
		sec("설명 음성 받아쓰기").createDiv({ cls: c.memo ? "" : "st-faint", text: c.memo || "없음" });
		sec("클립 소리 받아쓰기").createDiv({ cls: c.sound ? "st-muted" : "st-faint", text: c.sound || "없음" });
		const sc = sec("편집 구간");
		const sel = sc.createEl("select", { cls: "dropdown" });
		sel.createEl("option", { value: "", text: "아직 안 놓음" });
		for (const p of PARTS) sel.createEl("option", { value: p, text: p });
		sel.value = this.c.part;
		sel.addEventListener("change", () => {
			const pick = sel.value ? true : this.c.pick;
			this.c = { ...this.c, part: sel.value, pick, scene: "" };
			void this.view.setClip(v, c, { part: sel.value, pick, scene: "" });
			this.render();
		});
		const row = side.createDiv({ cls: "st-row st-wrap" });
		const star = row.createEl("button", { cls: `st-btn is-sm${this.c.pick ? " mod-cta" : ""}`, attr: { type: "button" } });
		setIcon(star.createSpan(), "star");
		star.appendText(this.c.pick ? " 편집에 씀" : " 편집에 쓸 것");
		star.addEventListener("click", () => {
			this.c = { ...this.c, pick: !this.c.pick };
			void this.view.setClip(v, c, { pick: this.c.pick });
			this.render();
		});
		side.createDiv({ cls: "st-tiny st-faint", text: `clip:: ${c.clip}${c.len ? ` · ${c.len}` : ""}` });
	}
}

export async function activateWakeUpJake(plugin: MyLogsPlugin, from?: WorkspaceLeaf): Promise<void> {
	const ws = plugin.app.workspace;
	let leaf = ws.getLeavesOfType(VIEW_TYPE_WJ)[0];
	if (!leaf) {
		leaf = from ?? ws.getLeaf("tab");
		await leaf.setViewState({ type: VIEW_TYPE_WJ, active: true });
	}
	await ws.revealLeaf(leaf);
}
