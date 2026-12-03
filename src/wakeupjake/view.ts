/**
 * Wake Up Jake 스튜디오 (Flywheel 허브 `workspace: youtube`, PRD `05 Project Folders/개인/실험 영상 제작 체계 만들기/
 * 01 초안/Wake Up Jake 스튜디오 PRD.md`, 시안 `99 작업실/Wake Up Jake 스튜디오 설계.html`).
 *
 *   한 달 실험   이번 주 화·목 자리 · 동시 진행 · 다음 빈 자리 · 기록이 끊긴 실험, 단계별 카드
 *   자유 주제    「하고 싶은 말」 영상(`type: talk`) 카드
 *   발행 달력    월 달력 + 썸네일(없으면 예시 썸네일), 끌어서 발행일 — 유튜브 탭과 같은 코드
 *   기획실       던지기 · 아이디어 풀 — 유튜브 탭과 같은 코드
 *   상세         기획 · 스토리보드 · 소스(S3 미리보기 재생, 장면 · ★) · 기록 · 발행(원본 정리)
 *
 * Notes stay the source of truth (the 유튜브 store). Clips are private S3 objects opened with presigned addresses.
 */

import { ItemView, Modal, moment, Notice, setIcon, TAbstractFile, type WorkspaceLeaf, debounce } from "obsidian";
import type MyLogsPlugin from "../main.ts";
import { tip } from "../ui/tip.ts";
import { openPath } from "../studio/store.ts";
import { YoutubeScreen } from "../studio/youtube-view.ts";
import { isYoutubePath, setFields, setSection } from "../studio/youtube-store.ts";
import { dayNumber, EXP_DAYS, md, mdw, stagesOf, type Video } from "../studio/youtube-model.ts";
import {
	activeCount,
	archiveCommand,
	canArchive,
	type Clip,
	CLIP_SEC,
	clipKeys,
	clipsByDay,
	DONE_STAGES,
	EXP_GROUPS,
	fmtBytes,
	isStale,
	lastLog,
	nextEmptySlot,
	parseClips,
	pendingClips,
	RETRO_SEC,
	retroEntries,
	SETTLE_SEC,
	weekSlots,
} from "./model.ts";
import { clipSet, loadStorage, s3Ready, S3_MISSING, signedUrl, type Storage } from "./store.ts";
import { drawThumb } from "./thumb.ts";

export const VIEW_TYPE_WJ = "mylogs-wakeupjake-studio";
type Tab = "exp" | "talk" | "cal" | "plan";
type Pane = "plan" | "sb" | "src" | "log" | "pub";
type Filter = "day" | "scene" | "pick" | "nodesc";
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

export class WakeUpJakeView extends ItemView {
	plugin: MyLogsPlugin;
	private yt: YoutubeScreen;
	private rootEl!: HTMLElement;
	private tab: Tab = "exp";
	private detail: string | null = null;
	private pane: Pane = "src";
	private filter: Filter = "day";
	private showDone = false;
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
			embedded: true,
		});
	}
	getViewType(): string {
		return VIEW_TYPE_WJ;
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
			if ([f.path, old ?? ""].some((p) => p && isYoutubePath(this.plugin, p))) later();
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
		} catch (e) {
			console.error("[MyLogs] Wake Up Jake load failed", e);
		}
		if (seq !== this.seq) return;
		if (this.detail && !this.yt.videos.some((v) => v.path === this.detail)) this.detail = null;
		this.render();
	}

	/** Open a video's 상세 (cards, calendar, 기획실). */
	openVideo(v: Video, pane?: Pane): void {
		this.detail = v.path;
		if (pane) this.pane = pane;
		else if (this.pane === "src" && v.kind === "talk" && !clipsOf(v).length) this.pane = "plan";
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
		if (v.shots.length) meta.createSpan({ text: `장면 ${v.shots.filter((s) => s.done).length} / ${v.shots.length}` });
		if (v.kind === "exp") {
			const last = lastLog(v);
			meta.createSpan({ cls: "wj-last", text: `기록 ${last ? (last === t ? "오늘" : md(last)) : "—"}` });
		}
		const clips = clipsOf(v).length;
		if (clips) meta.createSpan({ text: `클립 ${clips}` });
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
		if (!making.length) grid.createDiv({ cls: "st-faint st-small", text: "기획실에서 「말」로 한 줄을 던지면 여기에 생겨요." });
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
		if (v.shots.length) facts.createSpan({ text: `장면 ${v.shots.filter((s) => s.done).length} / ${v.shots.length}` });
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
		const panes: [Pane, string, string][] = [
			["plan", "기획", ""],
			["sb", "스토리보드", v.shots.length ? `${v.shots.filter((s) => s.sb).length}/${v.shots.length}` : ""],
			["src", "소스", clips.length ? String(clips.length) : ""],
			["log", "기록", v.kind === "exp" && retro.length ? String(retro.length) : ""],
			["pub", "발행", ""],
		];
		const tabs = wrap.createDiv({ cls: "wj-subtabs" });
		for (const [k, label, c] of panes) {
			if (k === "log" && v.kind !== "exp") continue;
			const b = tabs.createEl("button", { cls: k === this.pane ? "is-on" : "", attr: { type: "button" } });
			b.appendText(label);
			if (c) b.createSpan({ cls: "st-faint st-tiny", text: ` ${c}` });
			b.addEventListener("click", () => {
				this.pane = k;
				this.render();
			});
		}
		const body = wrap.createDiv({ cls: "wj-pane" });
		const pane = this.pane === "log" && v.kind !== "exp" ? "plan" : this.pane;
		if (pane === "plan") {
			this.yt.select(v);
			this.yt.renderFlow(body, v);
			const chk = body.createDiv({ cls: "st-yt-sec wj-check" });
			chk.createEl("h4", { text: "공개 전 점검 (내가 판단)" });
			chk.createDiv({ text: "· 제목 · 썸네일 · 첫 15초에 AI가 앞에 나오지 않는다 — 라이프 스타일이 먼저 보인다" });
			chk.createDiv({ text: "· 보는 사람이 「이거 어떻게 했어요?」를 물을 장면이 하나 이상 있다" });
		} else if (pane === "sb") this.yt.stepShots(body, v);
		else if (pane === "src") this.renderSources(body, v, clips);
		else if (pane === "log") this.renderLog(body, retro);
		else this.renderPublish(body, v);
	}

	// ── 소스 ──

	private renderSources(body: HTMLElement, v: Video, clips: Clip[]): void {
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
		const memo = clips.filter((c) => c.memo).length;
		this.stat(store, "받아쓰기", `${clips.filter((c) => c.memo || c.sound).length} / ${clips.length}`, `설명 음성 ${memo}`);
		if (id && ready) {
			const re = store.createEl("button", { cls: "st-btn is-sm is-ghost", text: "새로고침", attr: { type: "button" } });
			re.addEventListener("click", () => {
				this.storage.delete(id);
				void this.refresh();
			});
		}

		const pend = id && st && st !== "loading" && !("error" in st) ? pendingClips(id, st.orig.map((o) => o.key), clips.map((c) => c.clip).filter(Boolean)) : [];
		const filters: [Filter, string][] = [
			["day", "날짜별"],
			["scene", "장면별"],
			["pick", `★ 편집에 쓸 것 ${clips.filter((c) => c.pick).length}`],
			["nodesc", `설명 없는 것 ${clips.filter((c) => c.kind === "s3" && !c.memo).length}`],
		];
		const fr = body.createDiv({ cls: "wj-filters" });
		for (const [k, label] of filters) {
			const b = fr.createEl("button", { cls: k === this.filter ? "is-on" : "", text: label, attr: { type: "button" } });
			b.addEventListener("click", () => {
				this.filter = k;
				this.render();
			});
		}
		if (!clips.length && !pend.length) {
			body.createDiv({ cls: "st-empty", text: "아직 찍은 소스가 없어요. 아이폰 단축어 「Wake Up Jake에 올리기」로 올리면 10분 안에 여기에 떠요." });
			return;
		}
		if (pend.length && this.filter === "day") {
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
		let groups: [string, Clip[]][];
		if (this.filter === "scene") {
			const m = new Map<string, Clip[]>();
			for (const c of clips) m.set(c.scene || "", [...(m.get(c.scene || "") ?? []), c]);
			groups = [...m.entries()].sort((a, b) => (a[0] || "zz").localeCompare(b[0] || "zz")).map(([k, xs]) => [k ? `장면 ${k} ${v.shots.find((s) => s.num === k)?.title ?? ""}` : "장면 없음", xs]);
		} else {
			const xs = this.filter === "pick" ? clips.filter((c) => c.pick) : this.filter === "nodesc" ? clips.filter((c) => c.kind === "s3" && !c.memo) : clips;
			groups = clipsByDay(xs).map(([d, cs]) => [d ? `${mdw(d)}${d === today() ? " · 오늘" : ""}` : "날짜 없음", cs]);
		}
		for (const [label, cs] of groups) {
			const h = body.createDiv({ cls: "wj-dayh" });
			h.appendText(label);
			h.createSpan({ cls: "st-faint", text: ` · 클립 ${cs.length}` });
			const g = body.createDiv({ cls: "wj-clips" });
			for (const c of cs) this.clipTile(g, v, c);
		}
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
		if (c.scene) f.createSpan({ cls: "wj-sc", text: `장면 ${c.scene}` });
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
	async setClip(v: Video, c: Clip, change: { scene?: string; pick?: boolean }): Promise<void> {
		await this.act(() => clipSet(this.plugin, v.path, c.clip, change));
	}

	// ── 기록 ──

	private renderLog(body: HTMLElement, retro: ReturnType<typeof retroEntries>): void {
		body.createDiv({ cls: "st-small st-muted wj-note", text: "회고 받아쓰기 원문 그대로예요. (스레드 · 인스타로 보내기는 유튜브 다음에)" });
		if (!retro.length) body.createDiv({ cls: "st-empty", text: "아직 회고가 없어요. 단축어로 음성만 올리면 여기에 쌓여요." });
		for (const r of retro) {
			const e = body.createDiv({ cls: "wj-log" });
			e.createDiv({ cls: "wj-log-d", text: r.date ? mdw(r.date) || r.date : "날짜 없음" });
			for (const l of r.lines) e.createDiv({ cls: "wj-log-say", text: l });
		}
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
		const { v, c } = this;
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
		const sc = sec("장면");
		const sel = sc.createEl("select", { cls: "dropdown" });
		sel.createEl("option", { value: "", text: "없음" });
		for (const s of v.shots) if (s.num) sel.createEl("option", { value: s.num, text: `${s.num} ${s.title}` });
		if (c.scene && !v.shots.some((s) => s.num === c.scene)) sel.createEl("option", { value: c.scene, text: c.scene });
		sel.value = c.scene;
		sel.addEventListener("change", () => {
			this.c = { ...c, scene: sel.value };
			void this.view.setClip(v, c, { scene: sel.value });
		});
		const row = side.createDiv({ cls: "st-row st-wrap" });
		const star = row.createEl("button", { cls: `st-btn is-sm${c.pick ? " mod-cta" : ""}`, attr: { type: "button" } });
		setIcon(star.createSpan(), "star");
		star.appendText(c.pick ? " 편집에 씀" : " 편집에 쓸 것");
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
