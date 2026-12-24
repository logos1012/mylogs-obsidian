/**
 * 콘텐츠 스튜디오 (`mylogs-studio`, v5 「콘텐츠 원고 PRD」) — the `workspace: studio` element only,
 * opened from its Flywheel card. Tabs: 글쓰기 · 보드 · 예약; a 원고 or a post opens in place.
 *
 *   글쓰기 새 글(종류 · 주제 · 마인드맵) · 이번 주 리듬(월~금) · 이번 주 뉴스레터 · ✦ 루미에게 찾기(말한 곳만) · 지난 원고
 *   보드   초안 → 다듬기 → 미디어 → 예약 → 발행 (끌어서 `stage`)
 *   예약   주 × 채널 표 + 목록 (보냄 · 발행 · 실패)
 *
 * Nothing is scanned automatically any more (no 글감 후보 · 소스, 2026-12-01 사용자 결정). Old 글감
 * lines and posts with 글 증폭 sections are read as they are and never rewritten.
 */

import { debounce, ItemView, Menu, moment, Notice, setIcon, type TAbstractFile, type ViewStateResult, type WorkspaceLeaf } from "obsidian";
import type MyLogsPlugin from "../main.ts";
import { mountAppNav } from "../ui/nav.ts";
import { tip } from "../ui/tip.ts";
import { askForm, confirmDelete } from "../ui/modals.ts";
import { coverSrc } from "../flywheel/actions.ts";
import { openLumi } from "../lumi/register.ts";
import { lumiBus } from "./bus.ts";
import { ampAvailable } from "./amp-ai.ts";
import { DraftScreen, renderFound } from "./draft-view.ts";
import { aiNewsletter } from "./draft-ai.ts";
import { draftsOfWeek, isoWeekKey, linkHits, mondayOfIso, addDaysIso, weekdaysOf, KIND_GUIDE, MAP_TRACKS, type MapKind, type StudioDraft } from "./draft.ts";
import { createMapDraft, newsletterEdited, newsletterOf, saveNewsletter, studioMaps } from "./draft-store.ts";
import { DAYS, itemDay, type RankedTopic, reactionMax, scoreReason, topicDays, topicLinks, topicMaterial, viewsText } from "./topics.ts";
import { findTopics, type TopicResult } from "./topics-net.ts";
import { chooseFiles, dropZone, pickMedia, thumb, uploadFiles } from "./media.ts";
import {
	blocksNow,
	canSend,
	SEND_NOW_BUTTON_CLASS,
	SEND_NOW_MENU_CLASS,
	captionOut,
	channelByKey,
	CHANNELS,
	charCount,
	extraSections,
	fastPollEvery,
	formatPollSummary,
	FORMATS,
	HASHTAG_MAX,
	isStage,
	lumiSearchPrompt,
	NO_INTAKE_NOTE,
	type Post,
	postProblems,
	isPartialNote,
	isUnknownNote,
	postState,
	type PostStateKind,
	prefillSchedule,
	SCHEDULE_PRESETS,
	schedulePresetAt,
	scheduledInstant,
	type Stage,
	STAGES,
	strategyPath,
	type ThreadPart,
	threadsTextLength,
	threadsUploadProblem,
	threadsCancelNote,
	THREADS_MAX_PARTS,
	canMoveToNewPost,
} from "./model.ts";
import {
	cancelSchedule,
	channelEndpoint,
	moveToNewPost,
	deletePost,
	ensureIds,
	loadStudio,
	markPublished,
	openPath,
	patchPost,
	pollResults,
	patchSections,
	quoteOf,
	renamePost,
	sendNow,
	sendSchedule,
	type StudioData,
} from "./store.ts";
import { s3Config } from "./settings.ts";
import { publicPrefix } from "./s3.ts";

export const VIEW_TYPE_STUDIO = "mylogs-studio";

/** 「유튜브」 tab removed 2026-12-04 — videos are made in the Mac app 「Wake Up Jake 스튜디오」. */
type Tab = "home" | "board" | "sched";
const TABS: [Tab, string][] = [["home", "글쓰기"], ["board", "보드"], ["sched", "예약"]];
/** 옛 글감 출처 labels (old posts only). */
const SRC_LABEL: Record<string, string> = { daily: "Daily Pad", fw: "Flywheel 기록", news: "AI 뉴스", wiki: "LLM Wiki", diary: "Diary", session: "AI 대화", hand: "직접", lumi: "✦ 루미" };
const CH_MARK: Record<string, string> = { li: "in", th: "@", ig: "◎", yt: "▶", nl: "✉" };
const ROUTE: Record<string, string> = { li: "API Gateway → Lambda", th: "API Gateway → Threads", ig: "API Gateway → Lambda", yt: "직접 올림", nl: "직접 보냄" };
const DOW = ["월", "화", "수", "목", "금"];

const err = (e: unknown) => new Notice(`MyLogs: ${e instanceof Error ? e.message : String(e)}`, 10000);
const md = (iso: string) => (iso ? moment(iso, "YYYY-MM-DD").format("M/D") : "");

/** 「요즘 주제 찾기」 as last found (memory only: gone when Obsidian restarts). */
let topicCache: TopicResult | null = null;
/** Found topics whose 「맥락 보기」 is open (kept over re-renders). */
const openContext = new WeakSet<RankedTopic>();

export class StudioView extends ItemView {
	plugin: MyLogsPlugin;
	private rootEl!: HTMLElement;
	private d: StudioData | null = null;
	private tab: Tab = "home";
	private editing: string | null = null;
	private draft: Post | null = null;
	/** The 원고 screen, when one is open. */
	private ms: DraftScreen | null = null;
	private newKind: MapKind = "트렌드";
	private newTopic = "";
	private topicBusy: { label: string; start: number; abort: AbortController } | null = null;
	/** Any day of the week the 리듬 shows. */
	private rhythmDay = moment().format("YYYY-MM-DD");
	private nlBusy: { start: number; abort: AbortController } | null = null;
	private boardCh = "";
	private boardKind: "all" | PostStateKind = "all";
	private week = moment().startOf("isoWeek").format("YYYY-MM-DD");
	private seq = 0;
	private busy = false;
	private quiet = 0;
	private idsChecked = false;
	private igSlide = 0;
	private saveBody = debounce(() => void this.flushBody(), 700, true);

	constructor(leaf: WorkspaceLeaf, plugin: MyLogsPlugin) {
		super(leaf);
		this.plugin = plugin;
	}

	getViewType(): string {
		return VIEW_TYPE_STUDIO;
	}
	/** 「플러그인 렌더 페이지 경로 복사」: 지금 그리는 파일 (src/rendered-path.ts). */
	renderedPaths(): string[] {
		return [this.ms?.path ?? this.editing ?? this.d?.e.hubPath ?? ""];
	}

	getDisplayText(): string {
		return "콘텐츠 스튜디오";
	}
	/** The open 원고 (also how 「← 글로 돌아가기」 of the mind map comes back). */
	getState(): Record<string, unknown> {
		return { ...super.getState(), ...(this.ms ? { draft: this.ms.path } : {}) };
	}

	async setState(state: unknown, result: ViewStateResult): Promise<void> {
		await super.setState(state, result);
		const p = (state as { draft?: unknown } | null)?.draft;
		if (typeof p === "string" && p !== this.ms?.path && this.app.vault.getAbstractFileByPath(p)) await this.openDraft(p);
	}

	getIcon(): string {
		return "pen-tool";
	}
	lumiItem(): string | undefined {
		if (this.ms?.d) return `원고 「${this.ms.d.title}」 (${this.ms.path})`;
		return this.draft ? `${this.draft.channel.name} 게시물 「${this.draft.title}」` : "퍼스널 브랜딩 콘텐츠 스튜디오";
	}

	async onOpen(): Promise<void> {
		this.contentEl.empty();
		this.contentEl.addClass("mylogs-studio-container");
		this.rootEl = this.contentEl.createDiv({ cls: "mylogs-studio st" });
		mountAppNav(this);
		const later = debounce(() => void this.refresh(), 600, true);
		const watch = (f: TAbstractFile, old?: string) => {
			if (Date.now() < this.quiet) return;
			const root = this.d?.root;
			if (!root) {
				later();
				return;
			}
			if ([f.path, old ?? ""].some((p) => p.startsWith(`${root}/`) || p.startsWith(this.plugin.settings.flywheelPath + "/"))) later();
		};
		this.registerEvent(this.app.vault.on("modify", (f) => watch(f)));
		this.registerEvent(this.app.vault.on("create", (f) => watch(f)));
		this.registerEvent(this.app.vault.on("delete", (f) => watch(f)));
		this.registerEvent(this.app.vault.on("rename", (f, old) => watch(f, old)));
		this.register(lumiBus.on(() => (this.ms || (this.tab === "home" && !this.editing)) && this.render()));
		this.register(() => this.stopFastPoll());
		this.registerInterval(window.setInterval(() => void this.poll(false), 10 * 60_000));
		await this.refresh();
		void this.poll(false);
	}

	async onClose(): Promise<void> {
		this.stopFastPoll();
		await this.ms?.flush();
		this.ms?.stop();
		this.nlBusy?.abort.abort();
		this.topicBusy?.abort.abort();
		await this.flushBody();
		this.contentEl.empty();
	}

	/** Our own writes should not redraw the editor under the cursor. */
	private hush(ms = 1500): void {
		this.quiet = Date.now() + ms;
	}

	async refresh(): Promise<void> {
		const seq = ++this.seq;
		try {
			const d = await loadStudio(this.plugin);
			if (seq !== this.seq) return;
			if (d && !this.idsChecked) {
				this.idsChecked = true;
				if (await ensureIds(this.plugin, d)) return void this.refresh();
			}
			this.d = d;
			if (this.editing) {
				const p = d?.posts.find((x) => x.path === this.editing);
				if (!p) this.editing = null;
				else this.draft = p;
			}
			if (this.ms) {
				await this.ms.load();
				if (!this.ms.d) this.ms = null;
			}
			this.render();
			this.syncFastPoll();
		} catch (e) {
			console.error("[MyLogs] studio load failed", e);
			this.rootEl.empty();
			this.rootEl.createDiv({ cls: "st-empty", text: "스튜디오를 읽지 못했어요. 콘솔을 확인해 주세요." });
		}
	}

	private fastPoll: number | null = null;

	private stopFastPoll(): void {
		if (this.fastPoll != null) window.clearInterval(this.fastPoll);
		this.fastPoll = null;
	}

	/** 90s while a sent post is past `scheduled` and still unpublished. Board, editor, and 원고 share this view. */
	private syncFastPoll(): void {
		const every = this.d ? fastPollEvery(this.d.posts) : null;
		if (every && this.fastPoll == null) this.fastPoll = window.setInterval(() => void this.poll(false, true), every);
		else if (!every) this.stopFastPoll();
	}

	/** Editor header and the command palette. Same read as the timer. */
	async readResults(): Promise<void> {
		if (!this.d) await this.refresh();
		await this.poll(true);
	}

	private async poll(force: boolean, bypassThrottle = false): Promise<void> {
		if (!this.d) return;
		try {
			const r = await pollResults(this.plugin, this.d, force, { bypassThrottle: force || bypassThrottle });
			if (r.changed) await this.refresh();
			else this.syncFastPoll();
			if (force) announcePoll(r);
		} catch (e) {
			console.error("[MyLogs] studio results", e);
			if (force) err(e);
		}
	}

	private async run(fn: () => Promise<unknown>): Promise<void> {
		if (this.busy) return;
		this.busy = true;
		try {
			await fn();
		} catch (e) {
			err(e);
		} finally {
			this.busy = false;
		}
		await this.refresh();
	}

	/** Open a 원고 (`02 산출물/원고/…`) in place. */
	async openDraft(path: string): Promise<DraftScreen> {
		await this.flushBody();
		await this.ms?.flush();
		this.editing = null;
		this.draft = null;
		const m = new DraftScreen(
			{
				plugin: this.plugin,
				view: this,
				hush: (ms) => this.hush(ms),
				rerender: () => this.render(),
				refresh: () => this.refresh(),
				exit: () => {
					this.ms = null;
					this.tab = "home";
					void this.refresh();
				},
				openPost: (p) => this.openPost(p),
			},
			path,
		);
		await m.load();
		this.ms = m;
		this.render();
		this.contentEl.scrollTop = 0;
		return m;
	}

	openPost(path: string): void {
		if (this.ms) {
			void this.ms.flush();
			this.ms.stop();
		}
		this.ms = null;
		this.editing = path;
		this.draft = this.d?.posts.find((p) => p.path === path) ?? null;
		this.igSlide = 0;
		this.render();
		this.contentEl.scrollTop = 0;
	}

	// ── render ──

	/** Redraw; the box being typed in keeps its focus and caret. */
	private render(): void {
		const at = this.rootEl.ownerDocument.activeElement as HTMLInputElement | HTMLTextAreaElement | null;
		const keep = at && this.rootEl.contains(at) ? at.dataset.keep : undefined;
		const sel = keep ? ([at!.selectionStart, at!.selectionEnd] as const) : null;
		this.paint();
		if (!keep || !sel) return;
		const next = this.rootEl.querySelector<HTMLTextAreaElement>(`[data-keep="${keep}"]`);
		next?.focus({ preventScroll: true });
		next?.setSelectionRange(sel[0], sel[1]);
	}

	private paint(): void {
		const root = this.rootEl;
		const scroll = this.contentEl.scrollTop;
		root.empty();
		const d = this.d;
		if (!d) {
			const e = root.createDiv({ cls: "st-empty" });
			e.createEl("h2", { text: "스튜디오를 쓰는 Flywheel 요소가 없어요" });
			e.createEl("p", { text: "요소 허브 frontmatter에 `workspace: studio`를 적으면 그 요소의 스튜디오가 열려요." });
			return;
		}
		if (this.ms) {
			this.ms.render(root, d);
			this.contentEl.scrollTop = scroll;
			return;
		}
		if (this.editing && this.draft) {
			this.renderEditor(root, d, this.draft);
			this.contentEl.scrollTop = scroll;
			return;
		}
		this.renderHead(root, d);
		if (this.tab === "home") this.renderHome(root, d);
		else if (this.tab === "board") this.renderBoard(root, d);
		else this.renderSched(root, d);
		this.contentEl.scrollTop = scroll;
	}

	private renderHead(root: HTMLElement, d: StudioData): void {
		const head = root.createDiv({ cls: "st-head" });
		const cover = coverSrc(this.app, d.e);
		const cv = head.createDiv({ cls: "st-cover" });
		if (cover) cv.createEl("img", { attr: { src: cover, alt: "", draggable: "false" } });
		const t = head.createDiv({ cls: "st-grow" });
		t.createEl("h1", { text: `${d.e.name} 스튜디오` });
		const sub = t.createDiv({ cls: "st-sub" });
		const back = sub.createEl("button", { cls: "st-link", text: "← Flywheel", attr: { type: "button" } });
		back.addEventListener("click", () => void this.leaf.setViewState({ type: "mylogs-flywheel", active: true }));
		const wk = moment().startOf("isoWeek");
		const thisWeek = d.posts.filter((p) => p.scheduled && moment(p.scheduled, "YYYY-MM-DD HH:mm").isSame(wk, "isoWeek")).length;
		const weekDrafts = draftsOfWeek(d.drafts, d.today);
		const days = new Set(weekDrafts.map((x) => x.date)).size;
		const waiting = d.drafts.filter((x) => x.step === "완료" && !d.posts.some((p) => p.from.some((l) => linkHits(l, x.path)))).length;
		const kpis = head.createDiv({ cls: "st-kpis" });
		const kpi = (k: string, v: string) => {
			const b = kpis.createDiv({ cls: "st-kpi" });
			b.createDiv({ cls: "st-k", text: k });
			b.createDiv({ cls: "st-v", text: v });
		};
		kpi("이번 주 원고", `${days}/5`);
		kpi("채널 기다리는 원고", String(waiting));
		kpi("이번 주 예약", String(thisWeek));
		const tabs = root.createDiv({ cls: "st-tabs" });
		for (const [k, label] of TABS) {
			const b = tabs.createEl("button", { cls: k === this.tab ? "is-on" : "", attr: { type: "button" } });
			b.appendText(label);
			const n = k === "board" ? d.posts.filter((p) => p.stage !== "발행").length : 0;
			if (n) b.createSpan({ cls: "st-n", text: String(n) });
			b.addEventListener("click", () => {
				this.tab = k;
				this.render();
			});
		}
		tabs.createDiv({ cls: "st-grow" });
		const more = tabs.createEl("button", { cls: "clickable-icon", attr: { type: "button", "aria-label": "스튜디오 메뉴" } });
		setIcon(more, "more-horizontal");
		more.addEventListener("click", (ev) => {
			const m = new Menu();
			m.addItem((i) => i.setTitle("발행 결과 지금 읽기").setIcon("refresh-cw").onClick(() => void this.poll(true)));
			m.addItem((i) => i.setTitle("요소 허브 열기").setIcon("file-text").onClick(() => void openPath(this.plugin, d.e.hubPath)));
			m.showAtMouseEvent(ev);
		});
	}

	// ── 원고 (첫 화면) ──

	private renderHome(root: HTMLElement, d: StudioData): void {
		const home = root.createDiv({ cls: "dr-home" });
		this.renderNew(home, d);
		this.renderRhythm(home, d);

		const find = home.createDiv({ cls: "dr-find" });
		const box = find.createDiv({ cls: "st-lumi" });
		setIcon(box.createSpan({ cls: "st-lm" }), "sparkles");
		const input = box.createEl("input", { attr: { type: "text", placeholder: "루미에게: 어디서 무엇을 찾을지 — 예) 지난주 AI 뉴스에서 에이전트 이야기 찾아줘" } });
		input.value = lumiBus.query;
		const go = box.createEl("button", { cls: "st-btn mod-cta", text: lumiBus.waiting ? "찾는 중…" : "루미에게 찾기", attr: { type: "button" } });
		const ask = () => {
			const v = input.value.trim();
			if (v) void this.askLumi(v);
		};
		go.addEventListener("click", ask);
		input.addEventListener("keydown", (ev) => {
			if (ev.key === "Enter" && !ev.isComposing) ask();
		});
		find.createDiv({ cls: "st-tiny st-faint", text: "말한 곳만 찾아요. 자동으로 훑지 않고, 찾은 것은 파일에 쓰지 않아요." });
		renderFound(find, this.plugin);

		const week = new Set(weekdaysOf(this.rhythmDay));
		const older = d.drafts.filter((x) => !week.has(x.date)).slice(0, 12);
		if (older.length) {
			const box2 = home.createDiv({ cls: "dr-older" });
			box2.createEl("h2", { text: "지난 원고" });
			for (const x of older) this.draftRow(box2, d, x);
		}
	}

	private draftRow(parent: HTMLElement, d: StudioData, x: StudioDraft): void {
		const r = parent.createDiv({ cls: "st-row dr-row" });
		r.createSpan({ cls: "st-faint st-small dr-date", text: moment(x.date, "YYYY-MM-DD").format("M/D (dd)") });
		const a = r.createEl("a", { cls: "st-grow st-ellipsis", text: x.title });
		a.addEventListener("click", () => void this.openDraft(x.path));
		const n = d.posts.filter((p) => p.from.some((l) => linkHits(l, x.path))).length;
		if (n) r.createSpan({ cls: "st-tiny st-faint", text: `게시물 ${n}` });
		r.createSpan({ cls: `st-pill dr-step s-${x.step}`, text: x.step });
	}

	private renderNew(home: HTMLElement, d: StudioData): void {
		const today = d.drafts.filter((x) => x.date === d.today);
		if (today.length) {
			const t = home.createDiv({ cls: "dr-older" });
			t.createEl("h2", { text: "오늘의 글" });
			for (const x of today) this.draftRow(t, d, x);
		}
		const box = home.createDiv({ cls: "dr-throw dm-new" });
		box.createEl("h2", { text: "새 글" });
		const kinds = box.createDiv({ cls: "dm-kinds" });
		for (const g of MAP_TRACKS) {
			const col = kinds.createDiv({ cls: "dm-track" });
			col.createDiv({ cls: "st-small st-muted", text: g.name });
			const row = col.createDiv({ cls: "dm-kindrow" });
			for (const k of g.kinds) {
				const b = row.createEl("button", { cls: `dm-kind${k === this.newKind ? " is-on" : ""}`, attr: { type: "button", "aria-pressed": String(k === this.newKind) } });
				b.createEl("b", { text: k });
				b.createSpan({ text: KIND_GUIDE[k].hint });
				b.addEventListener("click", () => {
					this.newKind = k;
					this.render();
				});
			}
		}
		const topic = box.createEl("input", { cls: "dm-topic", attr: { type: "text", "data-keep": "topic", "aria-label": "주제", placeholder: this.newKind === "통찰" ? "주제 — 예) 바쁜데 왜 제자리인 것 같을까" : "주제 — 예) 요즘 회사에서 AI 에이전트를 쓰는 방식" } });
		topic.value = this.newTopic;
		topic.addEventListener("input", () => (this.newTopic = topic.value));
		const row = box.createDiv({ cls: "st-row st-wrap" });
		if (this.newKind !== "통찰") {
			const find = row.createEl("button", { cls: "st-btn dm-find", attr: { type: "button" } });
			setIcon(find.createSpan({ cls: "st-ic" }), "trending-up");
			find.appendText(topicCache ? " 요즘 주제 다시 찾기" : " 요즘 주제 찾기");
			find.disabled = !!this.topicBusy || !ampAvailable(this.plugin);
			tip(find, ampAvailable(this.plugin) ? "최근 7일 뉴스 · GeekNews · Hacker News에서 많이 다룬 AI 이야기를 찾아요" : "데스크톱에서 이어서 해 주세요");
			find.addEventListener("click", () => void this.searchTopics());
		}
		row.createDiv({ cls: "st-grow" });
		const old = row.createEl("button", { cls: "st-btn is-ghost", text: "기존 마인드맵 불러오기", attr: { type: "button" } });
		old.addEventListener("click", () => void this.startFromMap(d));
		const go = row.createEl("button", { cls: "st-btn mod-cta", text: "마인드맵 그리기", attr: { type: "button" } });
		const make = () => void this.startTyped(d);
		go.addEventListener("click", make);
		topic.addEventListener("keydown", (ev) => ev.key === "Enter" && !ev.isComposing && make());
		if (this.newKind !== "통찰") this.renderTopics(box, d);
	}

	/** 「요즘 주제 찾기」 results: the score's own numbers, the sources, and two topics to start from. */
	private renderTopics(box: HTMLElement, d: StudioData): void {
		if (this.topicBusy) {
			const b = box.createDiv({ cls: "amp-busy" });
			b.createSpan({ cls: "amp-dots" });
			b.createSpan({ cls: "dm-topic-t", text: this.topicBusyText() });
			const stop = b.createEl("button", { cls: "st-btn is-sm is-ghost", text: "멈추기", attr: { type: "button" } });
			stop.addEventListener("click", () => this.topicBusy?.abort.abort());
			return;
		}
		const r = topicCache;
		if (!r) return;
		const wrap = box.createDiv({ cls: "dm-found" });
		const h = wrap.createDiv({ cls: "st-row st-wrap" });
		h.createEl("h2", { text: "요즘 많이 다룬 이야기" });
		h.createSpan({ cls: "st-tiny st-faint st-grow", text: `${moment(r.at).format("M/D HH:mm")} 기준 · 최근 ${DAYS}일 ${r.read}개에서` });
		const x = h.createEl("button", { cls: "clickable-icon", attr: { type: "button", "aria-label": "찾은 주제 닫기" } });
		setIcon(x, "x");
		x.addEventListener("click", () => {
			topicCache = null;
			this.render();
		});
		if (r.failed.length) wrap.createDiv({ cls: "dm-check", text: `읽지 못한 곳이 있어요: ${r.failed.join(", ")}. 나머지로 찾은 결과예요.` });
		for (const t of r.list) {
			const card = wrap.createDiv({ cls: "dm-story" });
			const top = card.createDiv({ cls: "dm-story-h" });
			const sc = top.createSpan({ cls: "dm-score", text: String(t.score.total) });
			tip(sc, "100점 만점. 「맥락 보기」에서 어떻게 나온 점수인지 볼 수 있어요");
			top.createDiv({ cls: "dm-story-t", text: t.story });
			card.createDiv({ cls: "st-small st-muted", text: `${topicDays(t)} · ${scoreReason(t.score)}` });
			for (const name of t.topics) {
				const b = card.createEl("button", { cls: "dm-start", attr: { type: "button", "aria-label": `「${name}」로 시작` } });
				b.createSpan({ cls: "st-grow", text: name });
				b.createSpan({ cls: "dm-start-go", text: "이 주제로 시작" });
				b.addEventListener("click", () => void this.startWriting(d, { topic: name, material: topicMaterial(t) }));
			}
			this.renderContext(card, t);
		}
	}

	/** 「맥락 보기」: what happened, where the score comes from, the articles in order. Closed until asked for. */
	private renderContext(card: HTMLElement, t: RankedTopic): void {
		const box = card.createEl("details", { cls: "dm-ctx" });
		box.open = openContext.has(t);
		box.addEventListener("toggle", () => (box.open ? openContext.add(t) : openContext.delete(t)));
		box.createEl("summary", { text: "맥락 보기" });
		if (t.what) {
			box.createEl("h3", { text: "무슨 일이 있었나" });
			box.createEl("p", { text: t.what });
			box.createDiv({ cls: "st-tiny st-faint", text: "AI가 기사 제목과 요약만 보고 정리했어요. 글에 쓰기 전에 원문을 확인해 주세요." });
		}
		const s = t.score;
		box.createEl("h3", { text: `왜 ${s.total}점인가` });
		const rows: [string, number, number, string][] = [
			["퍼짐", s.parts.spread, 40, `언론과 커뮤니티 ${s.outlets}곳`],
			...(s.videos ? ([["유튜브", s.parts.youtube, 20, s.videos.length ? `이번 주 한국 영상 ${s.videos.length}개, 조회수 ${viewsText(s.views)}회` : "이번 주 관련 영상을 찾지 못함"]] as [string, number, number, string][]) : []),
			["해외 반응", s.parts.reaction, reactionMax(s), s.reaction ? `Hacker News 추천과 댓글 ${s.reaction.toLocaleString()}` : "Hacker News에는 안 나옴"],
			["최신", s.parts.recent, 20, `${s.count}건 중 ${s.fresh}건이 최근 이틀`],
			["검색", s.parts.search, 10, s.searches.length ? [...new Set(s.searches)].slice(0, 3).join(", ") : "연관 검색어 없음"],
		];
		const grid = box.createDiv({ cls: "dm-parts" });
		for (const [name, got, max, why] of rows) {
			grid.createSpan({ text: name });
			grid.createSpan({ cls: "dm-part-n", text: `${got}/${max}` });
			grid.createSpan({ cls: "st-muted", text: why });
		}
		box.createEl("h3", { text: "근거가 된 글" });
		const links = box.createDiv({ cls: "dm-links" });
		for (const i of topicLinks(t, 5).sort((a, b) => a.at - b.at)) links.createEl("a", { text: `${itemDay(i)} ${i.title} (${i.outlets[0]})`, href: i.url, attr: { target: "_blank", rel: "noopener" } });
		const best = s.videos?.[0];
		if (best) links.createEl("a", { text: `유튜브 ${viewsText(best.views)}회 ${best.title} (${best.channel})`, href: best.url, attr: { target: "_blank", rel: "noopener" } });
		if (t.items.length > 5) box.createDiv({ cls: "st-tiny st-faint", text: `이 밖에 ${t.items.length - 5}건이 더 있어요` });
	}

	private topicBusyText = () => (this.topicBusy ? `${this.topicBusy.label} ${Math.round((Date.now() - this.topicBusy.start) / 1000)}초` : "");

	private async searchTopics(): Promise<void> {
		if (this.topicBusy) return;
		const abort = new AbortController();
		const busy = { label: "", start: Date.now(), abort };
		this.topicBusy = busy;
		this.render();
		const show = () => this.contentEl.querySelector(".dm-topic-t")?.setText(this.topicBusyText());
		const timer = window.setInterval(show, 1000);
		try {
			topicCache = await findTopics(this.plugin, KIND_GUIDE[this.newKind].hint, abort.signal, (label) => {
				busy.label = label;
				show();
			});
		} catch (e) {
			if (!abort.signal.aborted) err(e);
		} finally {
			window.clearInterval(timer);
			this.topicBusy = null;
			this.render();
		}
	}

	private async startTyped(d: StudioData): Promise<void> {
		const topic = this.newTopic.trim();
		if (topic) return this.startWriting(d, { topic });
		new Notice("주제를 적어 주세요.");
		(this.contentEl.querySelector(".dm-topic") as HTMLInputElement | null)?.focus();
	}

	/** 「기존 마인드맵 불러오기」: pick one; its center is the topic unless one was typed. */
	private async startFromMap(d: StudioData): Promise<void> {
		const maps = await studioMaps(this.plugin, d.root);
		if (!maps.length) return void new Notice("아직 그려 둔 마인드맵이 없어요.");
		const v = await askForm(this.app, {
			title: "기존 마인드맵 불러오기",
			desc: `「${this.newKind}」 글을 이 마인드맵으로 시작해요. 마인드맵 파일은 지금 자리에 그대로 있어요.`,
			fields: [{ key: "map", label: "마인드맵", type: "select", value: maps[0].path, options: maps.map((m) => [m.path, `${m.from} · ${m.title} (${m.nodes})`] as [string, string]) }],
			cta: "이 마인드맵으로 시작",
		});
		const m = v && maps.find((x) => x.path === v.map);
		if (m) await this.startWriting(d, { topic: this.newTopic.trim() || m.title, map: m.path });
	}

	/** The 원고 first (linked to its map), then the mind map in this tab; back = the 원고. */
	private async startWriting(d: StudioData, o: { topic: string; map?: string; material?: string }): Promise<void> {
		if (this.busy) return;
		this.busy = true;
		let path = "";
		try {
			this.hush(2500);
			path = (await createMapDraft(this.plugin, d.root, d.today, { kind: this.newKind, ...o })).path;
			this.newTopic = "";
		} catch (e) {
			err(e);
		} finally {
			this.busy = false;
		}
		if (!path) return;
		await this.refresh();
		const m = await this.openDraft(path);
		if (!o.map) await m.drawMap();
	}

	private renderRhythm(home: HTMLElement, d: StudioData): void {
		const box = home.createDiv({ cls: "dr-rhythm" });
		const days = weekdaysOf(this.rhythmDay);
		const weekKey = isoWeekKey(this.rhythmDay);
		const h = box.createDiv({ cls: "st-row" });
		const prev = h.createEl("button", { cls: "st-btn is-sm is-ghost", text: "‹", attr: { type: "button", "aria-label": "지난주" } });
		h.createEl("h2", { text: mondayOfIso(this.rhythmDay) === mondayOfIso(d.today) ? "이번 주 리듬" : `${weekKey} 리듬` });
		h.createSpan({ cls: "st-faint st-small", text: `${moment(days[0], "YYYY-MM-DD").format("M/D")} – ${moment(days[4], "YYYY-MM-DD").format("M/D")} · 월~금 하루 하나` });
		const next = h.createEl("button", { cls: "st-btn is-sm is-ghost", text: "›", attr: { type: "button", "aria-label": "다음 주" } });
		h.createDiv({ cls: "st-grow" });
		const nav = (n: number) => {
			this.rhythmDay = n ? addDaysIso(this.rhythmDay, n * 7) : d.today;
			this.render();
		};
		prev.addEventListener("click", () => nav(-1));
		next.addEventListener("click", () => nav(1));
		if (mondayOfIso(this.rhythmDay) !== mondayOfIso(d.today)) {
			const now = h.createEl("button", { cls: "st-btn is-sm is-ghost", text: "이번 주", attr: { type: "button" } });
			now.addEventListener("click", () => nav(0));
		}
		const strip = box.createDiv({ cls: "dr-strip" });
		const week = draftsOfWeek(d.drafts, this.rhythmDay);
		days.forEach((iso, i) => {
			const list = week.filter((x) => x.date === iso);
			const cell = strip.createDiv({ cls: `dr-day${iso === d.today ? " is-today" : ""}${list.length ? " is-on" : iso < d.today ? " is-miss" : ""}` });
			cell.createDiv({ cls: "dr-dh", text: `${DOW[i]} ${moment(iso, "YYYY-MM-DD").format("M/D")}` });
			if (!list.length) cell.createDiv({ cls: "dr-dempty", text: iso === d.today ? "오늘 쓸 주제" : "—" });
			for (const x of list) {
				const it = cell.createDiv({ cls: "dr-ditem" });
				it.createDiv({ cls: "dr-dt", text: x.title });
				it.createSpan({ cls: `st-pill dr-step s-${x.step}`, text: x.step });
				it.addEventListener("click", () => void this.openDraft(x.path));
			}
			if (!list.length && iso === d.today) cell.addEventListener("click", () => (this.contentEl.querySelector(".dm-topic") as HTMLInputElement | null)?.focus());
		});
		const nl = strip.createDiv({ cls: "dr-day dr-nl" });
		nl.createDiv({ cls: "dr-dh", text: "뉴스레터" });
		const have = newsletterOf(d, weekKey);
		for (const p of have) {
			const it = nl.createDiv({ cls: "dr-ditem" });
			it.createDiv({ cls: "dr-dt", text: p.title });
			it.createSpan({ cls: "st-pill", text: p.stage });
			it.addEventListener("click", () => this.openPost(p.path));
		}
		if (this.nlBusy) {
			const b = nl.createDiv({ cls: "amp-busy" });
			b.createSpan({ cls: "amp-dots" });
			b.createSpan({ cls: "dr-nl-t", text: `엮는 중… ${Math.round((Date.now() - this.nlBusy.start) / 1000)}초` });
			const stop = b.createEl("button", { cls: "st-btn is-sm is-ghost", text: "멈추기", attr: { type: "button" } });
			stop.addEventListener("click", () => this.nlBusy?.abort.abort());
		} else {
			const b = nl.createEl("button", { cls: `st-btn is-sm${have.length ? " is-ghost" : " mod-cta"}`, attr: { type: "button" } });
			setIcon(b.createSpan({ cls: "st-ic" }), "mail");
			b.appendText(have.length ? " 다시 엮기" : " 이번 주 뉴스레터");
			b.disabled = !week.some((x) => x.body.trim());
			tip(b, b.disabled ? "이 주(월~금)에 원고가 생기면 엮을 수 있어요" : ampAvailable(this.plugin) ? "이 주 원고를 순서대로 엮은 뉴스레터 초안을 만들어요" : "데스크톱에서 이어서 해 주세요");
			b.addEventListener("click", () => void this.composeNewsletter(d));
		}
	}

	/** 「이번 주 뉴스레터」: the week's 원고 (월~금) → one AI draft → `02 산출물/뉴스레터/YYYY-Www 제목.md`. */
	private async composeNewsletter(d: StudioData): Promise<void> {
		if (!ampAvailable(this.plugin)) return void new Notice("뉴스레터 엮기는 데스크톱에서 이어서 해 주세요 (AI는 데스크톱 앱에서만 써요).");
		if (this.nlBusy) return;
		const weekKey = isoWeekKey(this.rhythmDay);
		const drafts = draftsOfWeek(d.drafts, this.rhythmDay).filter((x) => x.body.trim());
		if (!drafts.length) return void new Notice("이 주(월~금)에 원고가 없어요.");
		const existing = newsletterOf(d, weekKey).sort((a, b) => b.path.localeCompare(a.path))[0];
		const notDone = drafts.filter((x) => x.step !== "완료");
		let mode: "new" | "overwrite" = "new";
		const desc = [`${weekKey} 원고 ${drafts.length}개를 순서대로 엮어요. 원고 문장은 그대로 두고, 잇는 말과 맺음만 AI가 써요.`, notDone.length ? `아직 완료가 아닌 원고 ${notDone.length}개도 지금 글 그대로 들어가요: ${notDone.map((x) => `「${x.title}」`).join(", ")}` : ""];
		if (existing) {
			const edited = await newsletterEdited(this.plugin, existing);
			const locked = existing.stage === "발행";
			if (edited && !locked) desc.push(`⚠ 이번 주 뉴스레터 「${existing.title}」은 AI 초안 뒤에 고친 흔적이 있어요(단계 ${existing.stage}). 덮어쓰면 고친 내용이 사라져요.`);
			if (locked) desc.push(`이번 주 뉴스레터 「${existing.title}」은 이미 발행해서 덮어쓸 수 없어요.`);
			const v = await askForm(this.app, {
				title: "이번 주 뉴스레터가 이미 있어요",
				desc: desc.filter(Boolean).join("\n"),
				fields: [{ key: "mode", label: "어떻게 할까요", type: "select", value: edited || locked ? "new" : "overwrite", options: [...(locked ? [] : [["overwrite", "덮어쓰기"] as [string, string]]), ["new", "새로 만들기"]] }],
				cta: "엮기",
			});
			if (!v) return;
			mode = v.mode === "overwrite" ? "overwrite" : "new";
		} else {
			const ok = await askForm(this.app, { title: "이번 주 뉴스레터", desc: desc.filter(Boolean).join("\n"), fields: [], cta: "엮기" });
			if (!ok) return;
		}
		const abort = new AbortController();
		this.nlBusy = { start: Date.now(), abort };
		this.render();
		const timer = window.setInterval(() => {
			const el = this.contentEl.querySelector(".dr-nl-t");
			if (el && this.nlBusy) el.setText(`엮는 중… ${Math.round((Date.now() - this.nlBusy.start) / 1000)}초`);
		}, 1000);
		let path = "";
		try {
			const c = await aiNewsletter(this.plugin, weekKey, drafts, abort.signal);
			this.hush(2500);
			path = await saveNewsletter(this.plugin, d, weekKey, drafts, c, mode, mode === "overwrite" ? existing : undefined, () => this.plugin.saveSettings());
		} catch (e) {
			if (!abort.signal.aborted) err(e);
		} finally {
			window.clearInterval(timer);
			this.nlBusy = null;
		}
		await this.refresh();
		if (path) this.openPost(path);
	}

	private async askLumi(query: string): Promise<void> {
		if (!this.plugin.lumi?.available) return void new Notice("루미는 데스크톱 앱에서만 쓸 수 있어요.");
		lumiBus.ask(query);
		await openLumi(this.plugin, this);
		await this.plugin.lumi.active.send(lumiSearchPrompt(query));
	}

	// ── 보드 ──

	private renderBoard(root: HTMLElement, d: StudioData): void {
		const chips = root.createDiv({ cls: "st-chips st-boardch" });
		for (const [k, label] of [["", "전체 채널"], ...CHANNELS.map((c) => [c.key, c.name])]) {
			const b = chips.createEl("button", { cls: k === this.boardCh ? "is-on" : "", text: label, attr: { type: "button" } });
			b.addEventListener("click", () => {
				this.boardCh = k;
				this.render();
			});
		}
		const kinds: ["all" | PostStateKind, string][] = [["all", "전체"], ["before", "예약 전"], ["scheduled", "예약됨"], ["going", "발행 중"], ["published", "발행됨"], ["unknown", "결과 불명"], ["failed", "실패"], ["cancelled", "취소됨"]];
		const stateRow = root.createDiv({ cls: "st-chips st-statechips" });
		for (const [k, label] of kinds) {
			const b = stateRow.createEl("button", { cls: k === this.boardKind ? "is-on" : "", text: label, attr: { type: "button" } });
			b.addEventListener("click", () => {
				this.boardKind = k;
				this.render();
			});
		}
		const inCh = d.posts.filter((p) => !this.boardCh || p.channel.key === this.boardCh);
		const nSched = inCh.filter((p) => postState(p).kind === "scheduled").length;
		const nFail = inCh.filter((p) => postState(p).kind === "failed").length;
		const nUnknown = inCh.filter((p) => postState(p).kind === "unknown").length;
		stateRow.createSpan({ cls: "st-statecount", text: `예약됨 ${nSched} · 실패 ${nFail}${nUnknown ? ` · 결과 불명 ${nUnknown}` : ""}` });
		const board = root.createDiv({ cls: "st-board" });
		const weekAgo = moment().subtract(7, "days").format("YYYY-MM-DD");
		const posts = d.posts.filter((p) => (!this.boardCh || p.channel.key === this.boardCh) && (this.boardKind === "all" || postState(p).kind === this.boardKind));
		const col = (key: string, label: string, hint: string) => {
			const c = board.createDiv({ cls: "st-col" });
			const h = c.createEl("h3");
			h.appendText(label);
			const list = c.createDiv({ cls: "st-col-list" });
			c.dataset.stage = key;
			c.addEventListener("dragover", (ev) => {
				ev.preventDefault();
				c.addClass("is-drop");
			});
			c.addEventListener("dragleave", () => c.removeClass("is-drop"));
			c.addEventListener("drop", (ev) => {
				ev.preventDefault();
				c.removeClass("is-drop");
				const raw = ev.dataTransfer?.getData("text/x-studio") ?? "";
				void this.dropOn(d, key, raw);
			});
			return { list, h, hint };
		};
		for (const st of STAGES) {
			const c = col(st, st, "");
			const list = posts.filter((p) => p.stage === st && (st !== "발행" || (p.published || "") >= weekAgo)).sort((a, b) => (a.scheduled || a.date).localeCompare(b.scheduled || b.date));
			c.h.createSpan({ cls: "st-n", text: String(list.length) });
			if (st === "발행") c.h.createSpan({ cls: "st-hint", text: "최근 7일" });
			if (st === "미디어") c.h.createSpan({ cls: "st-hint", text: "건너뛸 수 있음" });
			for (const p of list) this.postCard(c.list, p);
			if (st === "초안") c.list.createDiv({ cls: "st-pc is-ghost", text: "원고 화면의 「채널로」로 초안이 생겨요" });
		}
		root.createDiv({ cls: "st-small st-muted st-pad", text: "카드를 끌면 `stage` 한 칸만 바뀌어요. 「예약」으로 끌면 편집 화면에서 시각을 정해 보내요. 「발행」으로 끌면 주소를 물어요." });
	}

	private stateBadge(parent: HTMLElement, p: Post): HTMLElement {
		const s = postState(p);
		const el = parent.createSpan({ cls: `st-st s-${s.cls}` });
		if (p.now) el.createSpan({ cls: "st-nowmark", text: "⚡" });
		el.appendText(s.kind === "scheduled" && s.detail ? `${s.name} ${s.detail}` : s.name);
		if (s.kind === "failed" && s.detail) el.createSpan({ cls: "st-tiny", text: ` ${s.detail.split("\n")[0]}` });
		if (s.kind === "published" && s.detail && s.detail !== p.url) tip(el, s.detail);
		if (s.kind === "cancelled" && s.detail) tip(el, s.detail);
		if (s.kind === "unknown") {
			el.createSpan({ cls: "st-tiny", text: " · Threads에서 직접 확인해 주세요" });
			tip(el, s.detail);
		}
		// 결과 불명 with a url: the link is kept so the check on Threads is one click.
		if ((s.kind === "published" || s.kind === "unknown") && p.url) {
			el.addClass("is-link");
			el.addEventListener("click", (ev) => {
				ev.preventDefault();
				ev.stopPropagation();
				window.open(p.url, "_blank", "noopener");
			});
		}
		return el;
	}

	private postCard(list: HTMLElement, p: Post): void {
		const card = list.createDiv({ cls: `st-pc c-${p.channel.key}${p.error ? " is-fail" : ""}`, attr: { draggable: "true" } });
		if (p.media[0]) thumb(card, p.media[0], "st-pc-thumb");
		card.createDiv({ cls: "st-t", text: p.title });
		const m = card.createDiv({ cls: "st-m" });
		m.createSpan({ cls: `st-ch c-${p.channel.key}`, text: p.channel.name });
		this.stateBadge(m, p);
		if (p.channel.key === "th" && p.parts.length > 1) m.createSpan({ text: `타래 ${p.parts.length}` });
		if (p.media.length) m.createSpan({ text: `🖼 ${p.media.length}` });
		card.addEventListener("dragstart", (ev) => ev.dataTransfer?.setData("text/x-studio", `p|${p.path}`));
		card.addEventListener("click", () => this.openPost(p.path));
		card.addEventListener("contextmenu", (ev) => {
			ev.preventDefault();
			this.postMenu(ev, p);
		});
	}

	/** Right-click on a post card: open · original · 삭제. */
	private postMenu(ev: MouseEvent, p: Post): void {
		const d = this.d;
		if (!d) return;
		const m = new Menu();
		m.addItem((i) => i.setTitle("열기").setIcon("pencil").onClick(() => this.openPost(p.path)));
		m.addItem((i) => i.setTitle("원문 열기").setIcon("file-text").onClick(() => void openPath(this.plugin, p.path)));
		if (p.stage !== "발행") m.addItem((i) => i.setTitle("발행했어요…").setIcon("check").onClick(() => void this.askPublished(p)));
		if (canMoveToNewPost(p)) m.addItem((i) => i.setTitle("새 글로 옮기기…").setIcon("copy-plus").onClick(() => void this.moveToNew(p)));
		if (p.stage !== "발행" && channelEndpoint(this.plugin, p.channel.key) && !blocksNow(postProblems(p, { mediaPrefix: publicPrefix(s3Config(this.plugin)) }))) {
			m.addItem((i) => {
				i.setTitle("지금 발행…").setIcon("zap").onClick(() => void this.confirmSendNow(p));
				(i as unknown as { dom?: HTMLElement }).dom?.classList.add(SEND_NOW_MENU_CLASS);
			});
		}
		m.addSeparator();
		m.addItem((i) =>
			i
				.setTitle("삭제…")
				.setIcon("trash-2")
				.setWarning(true)
				.onClick(async () => {
					const notes: string[] = [];
					if (p.stage === "예약" && p.sent) notes.push("이미 예약을 보낸 글이에요. 받은 쪽(Make·Buffer·Lambda) 예약은 따로 취소해야 해요.");
					if (d.glgam.some((g) => g.posts.includes(p.path.replace(/\.md$/, "")))) notes.push("이 글을 가리키던 글감은 다시 「대기」로 돌아가요.");
					if (d.drafts.some((x) => x.posts.some((l) => linkHits(l, p.path)))) notes.push("원고의 게시물 목록(posts)에서도 빠져요.");
					const ok = await confirmDelete(this.app, { title: "게시물 삭제", removes: [`${p.channel.name} · ${p.title}`], notes, footer: "파일은 휴지통으로 가서 되살릴 수 있어요." });
					if (ok === "delete") await this.run(() => deletePost(this.plugin, d, p));
				}),
		);
		m.showAtMouseEvent(ev);
	}

	private async dropOn(d: StudioData, stage: string, raw: string): Promise<void> {
		const [kind, a] = raw.split("|");
		if (kind !== "p" || !isStage(stage)) return;
		const p = d.posts.find((x) => x.path === a);
		if (!p || p.stage === stage) return;
		if (stage === "예약") return this.openPost(p.path);
		if (stage === "발행") return void this.askPublished(p);
		if (p.stage === "예약" && p.sent) {
			const ok = await askForm(this.app, { title: "예약을 취소할까요?", desc: `이미 보낸 글이에요. 단계를 옮기면 받은 쪽에 취소를 보내요.${threadsCancelNote(p) ? ` ${threadsCancelNote(p)}` : ""}`, fields: [], cta: "취소하고 옮기기" });
			if (!ok) return;
			await this.run(async () => {
				await cancelSchedule(this.plugin, p);
				await patchPost(this.plugin, p.path, { stage });
			});
			return;
		}
		await this.run(() => patchPost(this.plugin, p.path, { stage: stage as Stage }));
	}

	private async askPublished(p: Post): Promise<void> {
		const v = await askForm(this.app, {
			title: "발행했어요",
			desc: "올라간 글 주소를 넣으면 「발행」으로 옮겨요. (studio/results 의 발행 결과가 오면 저절로 채워져요.)",
			fields: [
				{ key: "url", label: "주소", type: "text", value: p.url, placeholder: "https://…" },
				{ key: "date", label: "발행일", type: "date", value: p.scheduled.slice(0, 10) || moment().format("YYYY-MM-DD") },
			],
			cta: "발행으로",
		});
		if (v) await this.run(() => markPublished(this.plugin, p, v.url, v.date || moment().format("YYYY-MM-DD")));
	}

	// ── 예약 ──

	private renderSched(root: HTMLElement, d: StudioData): void {
		const nav = root.createDiv({ cls: "st-row st-schednav" });
		const prev = nav.createEl("button", { cls: "st-btn is-sm", text: "‹", attr: { type: "button" } });
		const wk = moment(this.week, "YYYY-MM-DD");
		nav.createEl("b", { text: wk.format("GGGG-[W]WW") });
		nav.createSpan({ cls: "st-muted st-small", text: `${wk.format("M/D")} – ${wk.clone().add(6, "days").format("M/D")}` });
		const next = nav.createEl("button", { cls: "st-btn is-sm", text: "›", attr: { type: "button" } });
		const now = nav.createEl("button", { cls: "st-btn is-sm is-ghost", text: "이번 주", attr: { type: "button" } });
		const go = (n: number) => {
			this.week = n ? wk.clone().add(n, "weeks").format("YYYY-MM-DD") : moment().startOf("isoWeek").format("YYYY-MM-DD");
			this.render();
		};
		prev.addEventListener("click", () => go(-1));
		next.addEventListener("click", () => go(1));
		now.addEventListener("click", () => go(0));

		const cal = root.createDiv({ cls: "st-cal" });
		cal.createDiv({ cls: "st-hd is-corner" });
		const days = [...Array(7)].map((_, i) => wk.clone().add(i, "days"));
		const today = moment().format("YYYY-MM-DD");
		for (const x of days) cal.createDiv({ cls: `st-hd${x.format("YYYY-MM-DD") === today ? " is-today" : ""}`, text: x.format("dd M/D") });
		for (const ch of CHANNELS) {
			cal.createDiv({ cls: "st-rl" }).createSpan({ cls: `st-ch c-${ch.key}`, text: ch.name });
			for (const x of days) {
				const iso = x.format("YYYY-MM-DD");
				const cell = cal.createDiv({ cls: "st-cell" });
				const list = d.posts.filter((p) => p.channel.key === ch.key && (p.scheduled.slice(0, 10) === iso || (!p.scheduled && p.published === iso))).sort((a, b) => a.scheduled.localeCompare(b.scheduled));
				for (const p of list) {
					const s = cell.createDiv({ cls: `st-slot s-${postState(p).cls}` });
					s.createSpan({ cls: "st-tm", text: p.scheduled.slice(11, 16) || "" });
					if (p.now) s.createSpan({ cls: "st-nowmark", text: "⚡" });
					s.appendText(` ${p.title}`);
					tip(s, `${postState(p).name}${p.error ? ` · ${p.error.split("\n")[0]}` : ""}`);
					s.addEventListener("click", () => this.openPost(p.path));
				}
				if (!list.length) cell.createDiv({ cls: "st-empty-cell", text: "" });
			}
		}
		const lg = root.createDiv({ cls: "st-legend" });
		for (const [k, t] of [["wait", "예약 전"], ["sent", "예약됨"], ["going", "발행 중"], ["pub", "발행됨"], ["fail", "실패"], ["cancel", "취소됨"]]) lg.createSpan({ cls: `st-st s-${k}`, text: t });

		const rows = d.posts
			.filter((p) => p.scheduled || p.sent || p.published)
			.sort((a, b) => (b.scheduled || b.published).localeCompare(a.scheduled || a.published))
			.slice(0, 40);
		const tbl = root.createEl("table", { cls: "st-tbl" });
		const hr = tbl.createEl("thead").createEl("tr");
		for (const h of ["예약", "채널", "제목", "보낸 곳", "상태", "링크", ""]) hr.createEl("th", { text: h });
		const tb = tbl.createEl("tbody");
		if (!rows.length) tb.createEl("tr").createEl("td", { attr: { colspan: "7" }, cls: "st-faint", text: "아직 예약한 글이 없어요." });
		const hooked = (key: Post["channel"]["key"]) => channelEndpoint(this.plugin, key);
		for (const p of rows) {
			const tr = tb.createEl("tr");
			tr.createEl("td", { text: p.scheduled ? moment(p.scheduled, "YYYY-MM-DD HH:mm").format("M/D HH:mm") : "—" });
			tr.createEl("td").createSpan({ cls: `st-ch c-${p.channel.key}`, text: p.channel.name });
			const t = tr.createEl("td").createEl("a", { text: p.title });
			t.addEventListener("click", () => this.openPost(p.path));
			tr.createEl("td", { cls: "st-muted", text: hooked(p.channel.key) || !canSend(p.channel.key) ? ROUTE[p.channel.key] : "웹훅 없음" });
			const stc = tr.createEl("td");
			this.stateBadge(stc, p);
			const lc = tr.createEl("td");
			if (p.url) lc.createEl("a", { text: p.url.replace(/^https?:\/\//, "").slice(0, 28) + "…", href: p.url });
			else lc.setText("—");
			const ac = tr.createEl("td");
			if (p.error) {
				const b = ac.createEl("button", { cls: "st-btn is-sm", text: "다시 보내기", attr: { type: "button" } });
				b.addEventListener("click", () => void this.run(() => sendSchedule(this.plugin, p)));
			} else if (!p.published) {
				const b = ac.createEl("button", { cls: "st-btn is-sm is-ghost", text: "발행했어요…", attr: { type: "button" } });
				b.addEventListener("click", () => void this.askPublished(p));
			}
		}
	}

	// ── 편집 ──

	private async flushBody(): Promise<void> {
		await this.flushExtras();
		const p = this.draft;
		if (!p || !this.dirtyBody) return;
		this.dirtyBody = false;
		this.hush();
		try {
			await patchPost(this.plugin, p.path, {}, p.channel.key === "th" ? { ch: p.channel, parts: p.parts } : { ch: p.channel, text: p.text });
			this.savedAt = moment().format("HH:mm");
			this.contentEl.querySelector(".st-saved")?.setText(`저장 ${this.savedAt}`);
		} catch (e) {
			err(e);
		}
	}
	private dirtyBody = false;
	private savedAt = "";

	private bodyChanged(): void {
		this.dirtyBody = true;
		this.contentEl.querySelector(".st-saved")?.setText("저장 중…");
		this.saveBody();
	}

	private async setFields(patch: Parameters<typeof patchPost>[2], redraw = true): Promise<void> {
		const p = this.draft;
		if (!p) return;
		await this.flushBody();
		this.hush();
		try {
			await patchPost(this.plugin, p.path, patch);
			Object.assign(p, Object.fromEntries(Object.entries(patch).map(([k, v]) => [k, v ?? (Array.isArray((p as unknown as Record<string, unknown>)[k]) ? [] : "")])));
		} catch (e) {
			err(e);
		}
		if (redraw) this.render();
	}

	private renderEditor(root: HTMLElement, d: StudioData, p: Post): void {
		const ed = root.createDiv({ cls: `st-ed is-${p.channel.key}` });
		const top = ed.createDiv({ cls: "st-row st-edtop" });
		top.createSpan({ cls: `st-mark c-${p.channel.key}`, text: CH_MARK[p.channel.key] });
		const back = top.createEl("button", { cls: "st-link", text: "← 보드", attr: { type: "button" } });
		back.addEventListener("click", async () => {
			await this.flushBody();
			this.editing = null;
			this.draft = null;
			this.tab = this.tab === "home" ? "board" : this.tab;
			await this.refresh();
		});
		top.createSpan({ cls: "st-faint st-small st-grow st-ellipsis", text: p.path.slice(d.root.length + 1) });
		top.createSpan({ cls: "st-faint st-small st-saved", text: this.savedAt ? `저장 ${this.savedAt}` : "" });
		const orig = top.createEl("button", { cls: "st-btn is-sm is-ghost", text: "원문 열기", attr: { type: "button" } });
		orig.addEventListener("click", () => void openPath(this.plugin, p.path));
		const read = top.createEl("button", { cls: "st-btn is-sm is-ghost", text: "발행 결과 지금 읽기", attr: { type: "button" } });
		read.addEventListener("click", () => void this.readResults());

		const layout = ed.createDiv({ cls: "st-edgrid" });
		const main = layout.createDiv({ cls: "st-edmain" });
		const side = layout.createDiv({ cls: "st-edside" });

		// same 원고 (or same 출처), other channels
		const src = d.drafts.find((x) => p.from.some((l) => linkHits(l, x.path)));
		const sib = p.from.length ? d.posts.filter((x) => x.from[0] === p.from[0] || (src && x.from.some((l) => linkHits(l, src.path)))) : [p];
		if (sib.length > 1 || src) {
			const sw = main.createDiv({ cls: "st-chswitch" });
			sw.createSpan({ cls: "st-tiny st-faint", text: src ? "같은 원고" : "같은 글감" });
			for (const x of sib.sort((a, b) => CHANNELS.indexOf(a.channel) - CHANNELS.indexOf(b.channel) || a.path.localeCompare(b.path))) {
				const b = sw.createEl("button", { cls: x.path === p.path ? "is-on" : "", attr: { type: "button" } });
				b.createSpan({ cls: `st-dot c-${x.channel.key}`, text: CH_MARK[x.channel.key] });
				b.appendText(`${x.channel.name}${x.channel.key === "ig" || x.channel.key === "yt" ? ` ${x.format}` : ""} · ${x.stage}`);
				b.addEventListener("click", async () => {
					await this.flushBody();
					this.openPost(x.path);
				});
			}
			if (src) {
				const b = sw.createEl("button", { cls: "is-new", attr: { type: "button" } });
				b.appendText("원고로 ↩");
				tip(b, `원고 「${src.title}」 — 다른 채널은 원고의 「채널로」에서 만들어요`);
				b.addEventListener("click", async () => {
					await this.flushBody();
					void this.openDraft(src.path);
				});
			}
		}

		const title = main.createEl("input", { cls: "st-edtitle", attr: { type: "text" } });
		title.value = p.title;
		const rename = async () => {
			const v = title.value.trim();
			if (!v || v === p.title) return;
			await this.flushBody();
			this.hush(2500);
			try {
				const to = await renamePost(this.plugin, p, v);
				this.editing = to;
				p.path = to;
				p.title = v;
			} catch (e) {
				err(e);
			}
			await this.refresh();
		};
		title.addEventListener("blur", () => void rename());
		title.addEventListener("keydown", (ev) => ev.key === "Enter" && title.blur());

		const sb = main.createDiv({ cls: "st-stagebar" });
		const at = STAGES.indexOf(p.stage);
		STAGES.forEach((s, i) => {
			const b = sb.createEl("button", { cls: i < at ? "is-past" : i === at ? "is-now" : "", text: s, attr: { type: "button" } });
			if (s === "초안" || s === "다듬기" || s === "미디어") b.addEventListener("click", () => p.stage !== "예약" && p.stage !== "발행" && void this.setFields({ stage: s }));
		});

		const stateLine = main.createDiv({ cls: "st-lock" });
		this.stateBadge(stateLine, p);
		stateLine.createSpan({ text: p.sent && p.scheduled && !p.cancelled ?` ${moment(p.scheduled, "YYYY-MM-DD HH:mm").format("M/D HH:mm")}에 보낼 예약이에요.` : "" });
		if (p.warning) {
			const soft = p.stage === "발행" && !isPartialNote(p.warning) && !isUnknownNote(p.warning);
			main.createDiv({ cls: "st-warn-banner", text: soft ? `경고 · ${p.warning}` : p.warning });
		}
		if (p.error) main.createDiv({ cls: "st-banner is-bad", text: `발행 실패: ${p.error}` });

		if (p.channel.key === "li") this.editLinkedIn(main, side, p);
		else if (p.channel.key === "th") this.editThreads(main, side, p);
		else if (p.channel.key === "ig") this.editInstagram(main, side, p);
		else this.editPlain(main, side, p);
		this.editExtras(main, p);
		const old = ["메시지", "질문", "검토", "자료"].filter((h) => Object.keys(p.sections).some((k) => k === h || k.startsWith(`${h} `)));
		if (old.length) main.createDiv({ cls: "st-tiny st-faint dr-oldamp", text: `이 글에는 옛 「글 증폭」 기록(${old.join(" · ")})이 있어요. 그대로 두고, 「원문 열기」에서 볼 수 있어요.` });

		void this.renderSources1(side, d, p);
		this.renderStrategy(side, d, p);
		this.renderSchedule(side, p);
	}

	private counter(parent: HTMLElement, n: number, limit: number, extra = ""): HTMLElement {
		const c = parent.createDiv({ cls: `st-count${n > limit ? " is-over" : ""}` });
		c.setText(`${n.toLocaleString()} / ${limit.toLocaleString()}자${extra}`);
		return c;
	}

	private textarea(parent: HTMLElement, value: string, cls: string, onInput: (v: string) => void, placeholder = ""): HTMLTextAreaElement {
		const ta = parent.createEl("textarea", { cls, attr: { placeholder, spellcheck: "false" } });
		ta.value = value;
		const fit = () => {
			ta.style.height = "auto";
			ta.style.height = `${ta.scrollHeight + 4}px`;
		};
		ta.addEventListener("input", () => {
			fit();
			onInput(ta.value);
		});
		window.requestAnimationFrame(fit);
		return ta;
	}

	private formatSeg(parent: HTMLElement, p: Post): void {
		const seg = parent.createDiv({ cls: "st-seg" });
		for (const f of FORMATS[p.channel.key]) {
			const b = seg.createEl("button", { cls: f === p.format ? "is-on" : "", text: f === "피드" ? "피드 1장" : f === "문서" ? "문서(PDF)" : f, attr: { type: "button" } });
			b.addEventListener("click", () => void this.setFields({ format: f }));
		}
	}

	/** 유튜브 (`## 대본`) · 뉴스레터 (`## 본문`): one text, the format, and (유튜브) media. */
	private editPlain(main: HTMLElement, side: HTMLElement, p: Post): void {
		if (FORMATS[p.channel.key].length > 1) {
			const row = main.createDiv({ cls: "st-row st-edrow" });
			row.createSpan({ cls: "st-small st-muted", text: "형식" });
			this.formatSeg(row, p);
		}
		const box = main.createDiv({ cls: "st-igsec" });
		const h = box.createDiv({ cls: "st-row" });
		h.createEl("h2", { text: p.channel.section });
		h.createDiv({ cls: "st-grow" });
		const cnt = this.counter(h, charCount(p.text), p.channel.limit);
		this.textarea(box, p.text, "st-body", (v) => {
			p.text = v;
			cnt.setText(`${charCount(v).toLocaleString()} / ${p.channel.limit.toLocaleString()}자`);
			cnt.toggleClass("is-over", charCount(v) > p.channel.limit);
			this.bodyChanged();
		}, p.channel.key === "yt" ? "[화면: …] 줄과 말하는 줄" : "뉴스레터 본문");
		if (p.channel.key === "yt") this.mediaPanel(side, p, "영상");
	}

	private pendingExtra = new Map<string, string>();
	private saveExtras = debounce(() => void this.flushExtras(), 700, true);

	private async flushExtras(): Promise<void> {
		const p = this.draft;
		if (!p || !this.pendingExtra.size) return;
		const all = [...this.pendingExtra];
		this.pendingExtra.clear();
		this.hush();
		try {
			await patchSections(this.plugin, p.path, all);
			this.savedAt = moment().format("HH:mm");
			this.contentEl.querySelector(".st-saved")?.setText(`저장 ${this.savedAt}`);
		} catch (e) {
			err(e);
		}
	}

	/** `## 카드` (카드뉴스) · `## 대본` (릴스) · `## 설명` (유튜브) under the main text. */
	private editExtras(main: HTMLElement, p: Post): void {
		const hint: Record<string, string> = { 카드: "장마다 한 줄 (5~7장). 첫 장은 후킹, 끝 장은 질문 3의 답.", 대본: "30~45초. [화면: …] 줄은 AI 영상 장면 설명, 나머지는 말하는 줄.", 설명: "유튜브 설명란" };
		for (const name of extraSections(p.channel.key, p.format)) {
			const box = main.createDiv({ cls: "st-igsec dr-extra" });
			const h = box.createDiv({ cls: "st-row" });
			h.createEl("h2", { text: name });
			h.createSpan({ cls: "st-tiny st-faint st-grow", text: hint[name] ?? "" });
			this.textarea(box, this.pendingExtra.get(name) ?? p.sections[name] ?? "", "st-body", (v) => {
				p.sections[name] = v;
				this.pendingExtra.set(name, v);
				this.contentEl.querySelector(".st-saved")?.setText("저장 중…");
				this.saveExtras();
			}, name);
		}
	}

	private editLinkedIn(main: HTMLElement, side: HTMLElement, p: Post): void {
		const row = main.createDiv({ cls: "st-row st-edrow" });
		row.createSpan({ cls: "st-small st-muted", text: "형식" });
		this.formatSeg(row, p);
		if (p.format === "링크") {
			const linkBox = main.createDiv({ cls: "st-sideg" });
			linkBox.createEl("h2", { text: "기사 링크" });
			const urlRow = linkBox.createDiv({ cls: "st-row st-edrow" });
			urlRow.createSpan({ cls: "st-small st-muted", text: "기사 주소" });
			const url = urlRow.createEl("input", { cls: "st-search st-grow", attr: { type: "url", placeholder: "https://…" } });
			url.value = p.link;
			url.addEventListener("change", () => void this.setFields({ link: url.value.trim() || null }, false));
			const titleRow = linkBox.createDiv({ cls: "st-row st-edrow" });
			titleRow.createSpan({ cls: "st-small st-muted", text: "제목" });
			const title = titleRow.createEl("input", { cls: "st-search st-grow", attr: { type: "text", placeholder: "선택" } });
			title.value = p.linkTitle;
			title.addEventListener("change", () => void this.setFields({ link_title: title.value.trim() || null }, false));
			const descRow = linkBox.createDiv({ cls: "st-row st-edrow" });
			descRow.createSpan({ cls: "st-small st-muted", text: "설명" });
			const desc = descRow.createEl("input", { cls: "st-search st-grow", attr: { type: "text", placeholder: "선택" } });
			desc.value = p.linkDescription;
			desc.addEventListener("change", () => void this.setFields({ link_description: desc.value.trim() || null }, false));
			const thumbRow = linkBox.createDiv({ cls: "st-row st-edrow" });
			thumbRow.createSpan({ cls: "st-small st-muted", text: "썸네일" });
			const thumb = thumbRow.createEl("input", { cls: "st-search st-grow", attr: { type: "url", placeholder: "이미지 URL (선택)" } });
			thumb.value = p.linkThumbnail;
			thumb.addEventListener("change", () => void this.setFields({ link_thumbnail: thumb.value.trim() || null }, false));
			linkBox.createDiv({ cls: "st-tiny st-faint", text: "제목·설명·썸네일을 비워 두면 서버가 기사에서 가져와요." });
		}
		const paper = main.createDiv({ cls: "st-lipost" });
		const ph = paper.createDiv({ cls: "st-liph" });
		ph.createDiv({ cls: "st-liav" });
		const nm = ph.createDiv();
		nm.createEl("b", { text: "내 게시물" });
		nm.createDiv({ cls: "st-tiny st-faint", text: `본문 · ${p.format} · 🌐` });
		const textWrap = paper.createDiv({ cls: "st-libody" });
		const foot = paper.createDiv({ cls: "st-lifoot" });
		for (const a of ["👍 추천", "💬 댓글", "↻ 퍼가기"]) foot.createSpan({ text: a });
		foot.createDiv({ cls: "st-grow" });
		const fold = main.createDiv({ cls: "st-foldpv" });
		const showFold = () => {
			fold.empty();
			const lines = p.text.split("\n");
			let n = 0;
			const head: string[] = [];
			for (const l of lines) {
				if (head.length >= 3 || n + l.length > 210) break;
				head.push(l);
				n += l.length;
			}
			fold.createDiv({ cls: "st-tiny st-faint", text: "피드에 보이는 앞부분 (약 3줄) — 그 아래는 「…더 보기」" });
			fold.createDiv({ cls: "st-foldtext", text: head.join("\n") || "…" });
		};
		const cnt = this.counter(foot, charCount(p.text), p.channel.limit);
		this.textarea(textWrap, p.text, "st-body", (v) => {
			p.text = v;
			cnt.setText(`${charCount(v).toLocaleString()} / ${p.channel.limit.toLocaleString()}자`);
			cnt.toggleClass("is-over", charCount(v) > p.channel.limit);
			showFold();
			this.bodyChanged();
		}, "본문을 쓰세요");
		showFold();
		if (p.format !== "링크") this.mediaPanel(side, p, "미디어");
		else {
			const tip = side.createDiv({ cls: "st-sideg" });
			tip.createEl("h2", { text: "링크 카드" });
			tip.createDiv({ cls: "st-small st-muted", text: "기사 주소는 「기사 링크」 칸에 넣어요. 링크 글에는 미디어를 붙이지 않아요." });
		}
	}

	private editThreads(main: HTMLElement, side: HTMLElement, p: Post): void {
		const row = main.createDiv({ cls: "st-row st-edrow" });
		row.createSpan({ cls: "st-small st-muted st-grow", text: `타래 ${p.parts.length}개 · 글마다 ${p.channel.limit}자` });
		row.createSpan({ cls: "st-small st-muted", text: "주제" });
		const topic = row.createEl("input", { cls: "st-search", attr: { type: "text", placeholder: "주제 하나 (선택)" } });
		topic.value = p.topic;
		topic.addEventListener("change", () => void this.setFields({ topic: topic.value.trim().replace(/^#/, "") || null }, false));
		const list = main.createDiv({ cls: "st-thread st-thcard" });
		p.parts.forEach((part, i) => {
			const tp = list.createDiv({ cls: `st-tp${i === p.parts.length - 1 ? " is-last" : ""}` });
			tp.createDiv({ cls: "st-av", text: String(i + 1) });
			const body = tp.createDiv({ cls: "st-grow" });
			const hd = body.createDiv({ cls: "st-thhd" });
			hd.createEl("b", { text: "내 계정" });
			if (i === 0) hd.createSpan({ text: "첫 글 · 멈추게 하는 한 줄" });
			else if (i === p.parts.length - 1) hd.createSpan({ text: "마지막 글" });
			const box = body.createDiv({ cls: "st-tbox" });
			const foot = body.createDiv({ cls: "st-tfoot" });
			const bar = foot.createSpan({ cls: "st-ring" });
			const n = foot.createSpan({ text: "" });
			const upd = (v: string) => {
				const c = threadsTextLength(v);
				bar.style.setProperty("--p", `${Math.min(100, (c / p.channel.limit) * 100)}%`);
				bar.toggleClass("is-warn", c > p.channel.limit * 0.9 && c <= p.channel.limit);
				bar.toggleClass("is-over", c > p.channel.limit);
				n.setText(`${c} / ${p.channel.limit}`);
				n.toggleClass("st-bad", c > p.channel.limit);
			};
			this.textarea(box, part.text, "st-tarea", (v) => {
				part.text = v;
				upd(v);
				this.bodyChanged();
			}, i ? "이어지는 글" : "첫 글");
			upd(part.text);
			if (part.media.length) {
				const ms = body.createDiv({ cls: "st-tmedia" });
				part.media.forEach((u, k) => {
					const t = thumb(ms, u);
					const x = t.createEl("button", { cls: "st-x", text: "✕", attr: { type: "button", "aria-label": "빼기" } });
					x.addEventListener("click", () => {
						part.media.splice(k, 1);
						this.dirtyBody = true;
						void this.flushBody().then(() => this.render());
					});
				});
			}
			const addm = foot.createEl("button", { cls: "st-btn is-sm is-ghost", text: "＋ 사진", attr: { type: "button" } });
			addm.addEventListener("click", (ev) => this.addMediaMenu(ev, (urls) => {
				part.media.push(...urls);
				this.dirtyBody = true;
				void this.flushBody().then(() => this.render());
			}, (f) => threadsUploadProblem(f.name, f.size)));
			dropZone(box, (files) => void uploadFiles(this.plugin, files, undefined, (f) => threadsUploadProblem(f.name, f.size)).then((urls) => {
				if (!urls.length) return;
				part.media.push(...urls);
				this.dirtyBody = true;
				void this.flushBody().then(() => this.render());
			}));
			if (p.parts.length > 1) {
				const del = foot.createEl("button", { cls: "st-btn is-sm is-ghost", text: "이 글 빼기", attr: { type: "button" } });
				del.addEventListener("click", () => {
					p.parts.splice(i, 1);
					this.dirtyBody = true;
					void this.flushBody().then(() => this.render());
				});
			}
		});
		const add = main.createDiv({ cls: "st-tadd" });
		const b = add.createEl("button", { cls: "st-btn is-sm", text: "＋ 이어 쓰기", attr: { type: "button" } });
		b.disabled = p.parts.length >= THREADS_MAX_PARTS;
		add.createSpan({ cls: "st-small st-faint", text: ` 첫 글 아래 답글로 차례대로 올라가요. 글마다 ${p.channel.limit}자(이모티콘은 바이트)까지, 최대 ${THREADS_MAX_PARTS}개. 글마다 글이나 미디어 중 하나는 있어야 해요(사진만 있는 글도 돼요). 긴 타래는 다 올라가는 데 몇 분 걸릴 수 있어요.` });
		b.addEventListener("click", () => {
			p.parts.push({ text: "", media: [] } as ThreadPart);
			this.dirtyBody = true;
			void this.flushBody().then(() => {
				this.render();
				const tas = this.contentEl.querySelectorAll<HTMLTextAreaElement>(".st-tarea");
				tas[tas.length - 1]?.focus();
			});
		});
		const tip1 = side.createDiv({ cls: "st-sideg" });
		tip1.createEl("h2", { text: "미디어" });
		tip1.createDiv({ cls: "st-small st-muted", text: "jpg·jpeg·png·gif·webp는 8MB, mp4·mov는 1GB까지. 글 하나에 미디어 20개. 주소는 설정의 S3 폴더 공개 주소여야 해요." });
	}

	private editInstagram(main: HTMLElement, side: HTMLElement, p: Post): void {
		// 슬라이드
		const sec = main.createDiv({ cls: "st-igsec" });
		const h = sec.createDiv({ cls: "st-row st-wrap st-igh" });
		h.createEl("h2", { text: p.format === "릴스" ? "영상" : "슬라이드" }).createSpan({ cls: "st-pill", text: String(p.media.length) });
		h.createDiv({ cls: "st-grow" });
		this.formatSeg(h, p);
		const ratio = h.createDiv({ cls: "st-seg" });
		for (const r of ["4:5", "1:1"]) {
			const b = ratio.createEl("button", { cls: r === p.ratio ? "is-on" : "", text: r, attr: { type: "button" } });
			b.addEventListener("click", () => void this.setFields({ ratio: r }));
		}
		const slides = sec.createDiv({ cls: `st-slides r-${p.ratio.replace(":", "")}` });
		let dragFrom = -1;
		p.media.forEach((u, i) => {
			const s = slides.createDiv({ cls: `st-sl${i === this.igSlide ? " is-cur" : ""}`, attr: { draggable: "true" } });
			thumb(s, u, "st-slimg");
			s.createSpan({ cls: "st-no", text: String(i + 1) });
			const alt = s.createEl("button", { cls: `st-alt${p.alt[i] ? " is-on" : ""}`, text: "ALT", attr: { type: "button" } });
			tip(alt, p.alt[i] ? `대체 텍스트: ${p.alt[i]}` : "대체 텍스트 (선택)");
			alt.addEventListener("click", async (ev) => {
				ev.stopPropagation();
				const v = await askForm(this.app, { title: `${i + 1}번 대체 텍스트`, desc: "화면을 못 보는 사람에게 읽어 주는 설명이에요. 비워도 돼요.", fields: [{ key: "a", label: "설명", type: "textarea", value: p.alt[i] ?? "" }], cta: "저장" });
				if (!v) return;
				const alts = p.media.map((_, k) => (k === i ? v.a : (p.alt[k] ?? "")));
				await this.setFields({ alt: alts.some(Boolean) ? alts : null });
			});
			const x = s.createEl("button", { cls: "st-x", text: "✕", attr: { type: "button", "aria-label": "빼기" } });
			x.addEventListener("click", (ev) => {
				ev.stopPropagation();
				const media = p.media.filter((_, k) => k !== i);
				const alts = p.alt.filter((_, k) => k !== i);
				this.igSlide = Math.max(0, Math.min(this.igSlide, media.length - 1));
				void this.setFields({ media, alt: alts.some(Boolean) ? alts : null });
			});
			s.addEventListener("click", () => {
				this.igSlide = i;
				this.render();
			});
			s.addEventListener("dragstart", () => (dragFrom = i));
			s.addEventListener("dragover", (ev) => ev.preventDefault());
			s.addEventListener("drop", (ev) => {
				ev.preventDefault();
				if (ev.dataTransfer?.files.length || dragFrom < 0 || dragFrom === i) return;
				const media = [...p.media];
				const alts = p.media.map((_, k) => p.alt[k] ?? "");
				const [m] = media.splice(dragFrom, 1);
				const [a] = alts.splice(dragFrom, 1);
				media.splice(i, 0, m);
				alts.splice(i, 0, a);
				this.igSlide = i;
				void this.setFields({ media, alt: alts.some(Boolean) ? alts : null });
			});
		});
		const addS3 = slides.createDiv({ cls: "st-add" });
		addS3.createEl("b", { text: "＋" });
		addS3.createSpan({ text: "S3에서 고르기" });
		addS3.addEventListener("click", () => void pickMedia(this.plugin).then((urls) => void (urls.length ? this.setFields({ media: [...p.media, ...urls] }) : undefined)));
		const addLocal = slides.createDiv({ cls: "st-add is-dz" });
		addLocal.createEl("b", { text: "⇩" });
		addLocal.createSpan({ text: "파일 끌어 놓기" });
		addLocal.createSpan({ cls: "st-faint", text: "→ S3에 올림" });
		const up = (files: File[]) =>
			void uploadFiles(this.plugin, files, (m) => addLocal.querySelector(".st-faint")?.setText(m || "→ S3에 올림")).then((urls) => void (urls.length ? this.setFields({ media: [...p.media, ...urls] }) : undefined));
		addLocal.addEventListener("click", () => void chooseFiles().then(up));
		dropZone(addLocal, up);
		dropZone(slides, up);
		sec.createDiv({ cls: "st-small st-faint", text: "끌어서 순서 바꾸기 · 누르면 오른쪽 미리 보기가 그 장으로 · ALT = 대체 텍스트(선택)" });

		// 캡션
		const cap = main.createDiv({ cls: "st-igsec" });
		const ch = cap.createDiv({ cls: "st-row" });
		ch.createEl("h2", { text: "캡션" });
		ch.createDiv({ cls: "st-grow" });
		const cnt = ch.createSpan({ cls: "st-count" });
		const upd = () => {
			const n = charCount(captionOut(p));
			cnt.setText(`${n.toLocaleString()} / ${p.channel.limit.toLocaleString()}자 (해시태그 포함)`);
			cnt.toggleClass("is-over", n > p.channel.limit);
		};
		this.textarea(cap, p.text, "st-caption", (v) => {
			p.text = v;
			upd();
			const pv = this.contentEl.querySelector(".st-phone .st-capv");
			if (pv) this.capPreview(pv as HTMLElement, p);
			this.bodyChanged();
		}, "캡션을 쓰세요");
		upd();
		const tags = cap.createDiv({ cls: "st-tags" });
		tags.createSpan({ cls: "st-small st-muted", text: "해시태그" });
		for (const t of p.hashtags) {
			const c = tags.createEl("button", { cls: "st-tag", text: `#${t} ✕`, attr: { type: "button" } });
			c.addEventListener("click", () => void this.setFields({ hashtags: p.hashtags.filter((x) => x !== t) }));
		}
		const tin = tags.createEl("input", { cls: "st-tagin", attr: { type: "text", placeholder: "＋ 태그 (Enter)" } });
		tin.addEventListener("keydown", (ev) => {
			if ((ev.key !== "Enter" && ev.key !== ",") || ev.isComposing) return;
			ev.preventDefault();
			const add = tin.value.split(/[\s,#]+/).map((x) => x.trim()).filter(Boolean).filter((x) => !p.hashtags.includes(x));
			if (add.length) void this.setFields({ hashtags: [...p.hashtags, ...add] });
		});
		tags.createDiv({ cls: "st-grow" });
		tags.createSpan({ cls: `st-small ${p.hashtags.length > HASHTAG_MAX ? "st-bad" : "st-muted"}`, text: `${p.hashtags.length} / ${HASHTAG_MAX}` });

		// 미리 보기
		const pv = side.createDiv({ cls: "st-sideg" });
		pv.createEl("h2", { text: `미리 보기 ${p.media.length ? `${this.igSlide + 1} / ${p.media.length}` : ""}` });
		const phone = pv.createDiv({ cls: "st-phone" });
		const ph = phone.createDiv({ cls: "st-ph" });
		ph.createEl("i");
		ph.appendText("내 계정");
		const slide = phone.createDiv({ cls: `st-pslide r-${p.ratio.replace(":", "")}` });
		if (p.media[this.igSlide]) thumb(slide, p.media[this.igSlide], "st-pimg");
		else slide.createDiv({ cls: "st-faint st-small", text: "슬라이드가 없어요" });
		if (p.media.length > 1) {
			const dots = phone.createDiv({ cls: "st-dots" });
			p.media.forEach((_, i) => dots.createEl("i", { cls: i === this.igSlide ? "is-on" : "" }));
		}
		this.capPreview(phone.createDiv({ cls: "st-capv" }), p);
	}

	private capPreview(el: HTMLElement, p: Post): void {
		el.empty();
		el.createEl("b", { text: "내 계정 " });
		const t = captionOut(p).replace(/\n+/g, " ");
		el.appendText(t.length > 125 ? t.slice(0, 125) : t);
		if (t.length > 125) el.createSpan({ cls: "st-faint", text: " …더 보기" });
	}

	private addMediaMenu(ev: MouseEvent, put: (urls: string[]) => void, gate?: (f: File) => string | null): void {
		const m = new Menu();
		m.addItem((i) => i.setTitle("S3에서 고르기").setIcon("cloud").onClick(() => void pickMedia(this.plugin).then((u) => u.length && put(u))));
		m.addItem((i) => i.setTitle("이 컴퓨터에서 올리기").setIcon("upload").onClick(() => void chooseFiles().then((f) => uploadFiles(this.plugin, f, undefined, gate)).then((u) => u.length && put(u))));
		m.showAtMouseEvent(ev);
	}

	private mediaPanel(side: HTMLElement, p: Post, title: string): void {
		const g = side.createDiv({ cls: "st-sideg" });
		const h = g.createEl("h2");
		h.appendText(title);
		h.createSpan({ cls: "st-faint st-tiny", text: ` S3 · ${p.media.length}개` });
		const grid = g.createDiv({ cls: "st-media" });
		p.media.forEach((u, i) => {
			const t = thumb(grid, u);
			const x = t.createEl("button", { cls: "st-x", text: "✕", attr: { type: "button", "aria-label": "빼기" } });
			x.addEventListener("click", () => void this.setFields({ media: p.media.filter((_, k) => k !== i) }));
		});
		const s3 = grid.createDiv({ cls: "st-add" });
		s3.createSpan({ text: "＋ S3에서 고르기" });
		s3.addEventListener("click", () => void pickMedia(this.plugin).then((urls) => void (urls.length ? this.setFields({ media: [...p.media, ...urls] }) : undefined)));
		const dz = grid.createDiv({ cls: "st-add is-dz" });
		const lab = dz.createSpan({ text: "여기에 끌어 놓기" });
		const up = (files: File[]) => void uploadFiles(this.plugin, files, (m) => lab.setText(m || "여기에 끌어 놓기")).then((urls) => void (urls.length ? this.setFields({ media: [...p.media, ...urls] }) : undefined));
		dz.addEventListener("click", () => void chooseFiles().then(up));
		dropZone(dz, up);
		g.createDiv({ cls: "st-tiny st-faint", text: "올라가면 주소가 `media`에 들어가요. 볼트에는 사본을 남기지 않아요." });
	}

	private async renderSources1(side: HTMLElement, d: StudioData, p: Post): Promise<void> {
		const g = side.createDiv({ cls: "st-sideg" });
		g.createEl("h2", { text: "이 글의 출처" });
		if (!p.from.length) {
			g.createDiv({ cls: "st-small st-faint", text: "원고 없이 만든 글이에요." });
			return;
		}
		for (const f of p.from) {
			const q = g.createDiv({ cls: "st-quote" });
			const dr = d.drafts.find((x) => linkHits(f, x.path));
			if (dr) {
				const r = q.createDiv({ cls: "st-row" });
				r.createSpan({ cls: "st-sb", text: `원고 · ${dr.date}` });
				r.createSpan({ cls: `st-pill dr-step s-${dr.step}`, text: dr.step });
				q.createDiv({ cls: "st-qt", text: dr.title });
				q.createDiv({ cls: "st-faint st-small", text: dr.mapped ? dr.kind : dr.thrown.split("\n")[0] });
				const o = q.createEl("a", { cls: "st-tiny", text: "원고 열기" });
				o.addEventListener("click", async () => {
					await this.flushBody();
					void this.openDraft(dr.path);
				});
				continue;
			}
			const gl = d.glgam.find((x) => f.includes(`#^${x.block}`));
			if (gl) {
				q.createDiv({ cls: "st-row" }).createSpan({ cls: `st-sb s-${gl.src}`, text: SRC_LABEL[gl.src] ?? gl.src });
				const body = q.createDiv({ cls: "st-qt", text: gl.text });
				for (const src of gl.from) void quoteOf(this.plugin, src, gl.file).then((t) => t && t !== gl.text && body.createDiv({ cls: "st-faint st-small", text: `원문: ${t}` }));
				const o = q.createEl("a", { cls: "st-tiny", text: "원문 열기" });
				o.addEventListener("click", () => void this.app.workspace.openLinkText(gl.from[0] ?? gl.file, gl.file, "tab"));
			} else {
				const t = await quoteOf(this.plugin, f, p.path);
				q.createDiv({ cls: "st-qt", text: t ?? f });
			}
		}
	}

	private renderStrategy(side: HTMLElement, d: StudioData, p: Post): void {
		const g = side.createDiv({ cls: "st-sideg" });
		const h = g.createEl("h2");
		h.appendText("채널 전략");
		const text = d.strategy.get(p.channel.key) ?? null;
		const path = strategyPath(d.root, p.channel);
		if (text === null) {
			const box = g.createDiv({ cls: "st-dz-note" });
			box.createSpan({ text: `채널 전략/${p.channel.name}.md가 아직 없어요.` });
			const b = box.createEl("button", { cls: "st-btn is-sm", text: "＋ 만들기", attr: { type: "button" } });
			b.addEventListener("click", () =>
				void this.run(async () => {
					const dir = path.slice(0, path.lastIndexOf("/"));
					if (!this.app.vault.getAbstractFileByPath(dir)) await this.app.vault.createFolder(dir);
					await this.app.vault.create(path, `# ${p.channel.name} 채널 전략\n\n## 좋은 글의 기준\n\n**필수**\n- \n`);
					await openPath(this.plugin, path);
				}),
			);
			return;
		}
		const o = h.createEl("a", { cls: "st-tiny st-faint", text: ` 채널 전략/${p.channel.name}.md` });
		o.addEventListener("click", () => void openPath(this.plugin, path));
		const lines = text.split(/\r?\n/);
		const at = lines.findIndex((l) => /\*\*필수\*\*|^#+\s*필수/.test(l));
		const items: string[] = [];
		for (let i = at + 1; at >= 0 && i < lines.length && items.length < 8; i++) {
			const m = /^\s*-\s+(?:\[.\]\s+)?(.+)$/.exec(lines[i]);
			if (m) items.push(m[1].replace(/\*\*/g, ""));
			else if (items.length && (/^\s*$/.test(lines[i]) ? /^\*\*|^#/.test(lines[i + 1] ?? "") : /^\*\*|^#/.test(lines[i]))) break;
		}
		if (!items.length) {
			g.createDiv({ cls: "st-small st-faint", text: "「필수」 목록이 없어요." });
			return;
		}
		for (const it of items) {
			const lab = g.createEl("label", { cls: "st-chk" });
			lab.createEl("input", { attr: { type: "checkbox" } });
			lab.createSpan({ text: it });
		}
		g.createDiv({ cls: "st-tiny st-faint", text: "체크는 이 화면에서만 보여요. 파일에 쓰지 않아요." });
	}

	private armResultRead(scheduled: string): void {
		const at = scheduledInstant(scheduled);
		if (at == null) return;
		const delay = Math.max(0, at + 30_000 - Date.now());
		const id = window.setTimeout(() => {
			void this.poll(false, true).finally(() => this.syncFastPoll());
		}, delay);
		this.register(() => window.clearTimeout(id));
	}

	/** 「새 글로 옮기기」: new post with the parts not yet up, then open it. The original stays as it is. */
	private async moveToNew(p: Post): Promise<void> {
		const d = this.d;
		if (!d) return;
		const ok = await askForm(this.app, {
			title: "새 글로 옮기기",
			desc: "아직 안 올라간 타래 글을 새 글(새 id)로 옮겨요. 발행 결과에서 글별 상태를 알 수 없으면 전체를 복사하니, 이미 올라간 글은 지우고 보내 주세요. 이 글은 바뀌지 않아요.",
			fields: [],
			cta: "새 글 만들기",
		});
		if (!ok) return;
		await this.flushBody();
		let path = "";
		await this.run(async () => {
			const r = await moveToNewPost(this.plugin, d, p);
			path = r.path;
			new Notice(`새 글을 만들었어요. ${r.note}`.trim(), 12000);
		});
		if (path) this.openPost(path);
	}

	private async confirmSendNow(p: Post): Promise<void> {
		const ok = await askForm(this.app, {
			title: "지금 발행",
			desc: `지금 ${p.channel.name}에 올려요. 1~3분 뒤 게시돼요. 되돌릴 수 없어요.`,
			fields: [],
			cta: "지금 발행",
		});
		if (!ok) return;
		await this.run(async () => {
			const at = await sendNow(this.plugin, p);
			this.armResultRead(at);
			new Notice(`${p.channel.name}에 지금 발행을 보냈어요.`);
		});
	}

	private renderSchedule(side: HTMLElement, real: Post): void {
		if (!canSend(real.channel.key)) {
			// 유튜브 · 뉴스레터: no intake yet — the user posts by hand and fills in 「발행했어요…」.
			const g = side.createDiv({ cls: "st-sideg is-last" });
			this.stateBadge(g.createDiv({ cls: "st-state-line" }), real);
			g.createEl("h2", { text: "발행" });
			g.createDiv({ cls: "st-small st-muted", text: NO_INTAKE_NOTE });
			if (real.stage !== "발행") {
				const pub = g.createEl("button", { cls: "st-btn mod-cta st-wide", text: "발행했어요… (주소 넣기)", attr: { type: "button" } });
				pub.addEventListener("click", () => void this.askPublished(real));
			} else if (real.url) {
				const a = g.createEl("a", { cls: "st-small", text: `발행 ${md(real.published)} · ${real.url}`, href: real.url });
				a.setAttr("target", "_blank");
			}
			return;
		}
		const g = side.createDiv({ cls: "st-sideg is-last" });
		const status = g.createDiv({ cls: "st-state-line" });
		this.stateBadge(status, real);
		if (real.warning) {
			const soft = real.stage === "발행" && !isPartialNote(real.warning) && !isUnknownNote(real.warning);
			g.createDiv({ cls: "st-warn-banner", text: soft ? `경고 · ${real.warning}` : real.warning });
		}
		g.createEl("h2", { text: "예약" });
		const assumed = !real.scheduled && real.stage !== "발행";
		// shown as the current local minute; written when sent, edited, or a preset is chosen
		const p: Post = assumed ? { ...real, scheduled: prefillSchedule(new Date()) } : real;
		const problems = postProblems(p, { mediaPrefix: publicPrefix(s3Config(this.plugin)) });
		const row = g.createDiv({ cls: "st-schedin" });
		const date = row.createEl("input", { attr: { type: "date" } });
		const time = row.createEl("input", { attr: { type: "time", step: "60" } });
		date.value = p.scheduled.slice(0, 10);
		time.value = p.scheduled.slice(11, 16) || "00:00";
		const save = () => {
			if (!date.value) return;
			void this.setFields({ scheduled: `${date.value} ${time.value || "00:00"}` });
		};
		date.addEventListener("change", save);
		time.addEventListener("change", save);
		const chips = row.createDiv({ cls: "st-chips st-timepresets" });
		for (const preset of SCHEDULE_PRESETS) {
			const b = chips.createEl("button", { text: preset.label, attr: { type: "button" } });
			b.addEventListener("click", () => {
				const at = schedulePresetAt(preset.id, p.channel.key, new Date(), p.format);
				date.value = at.slice(0, 10);
				time.value = at.slice(11, 16);
				void this.setFields({ scheduled: at });
			});
		}
		if (assumed) g.createDiv({ cls: "st-tiny st-faint", text: "지금 시각으로 잡아 뒀어요. 바꾸거나 보내면 저장돼요." });
		for (const x of problems) if (!(x.text.startsWith("예약 날짜") && !p.scheduled)) g.createDiv({ cls: `st-prob is-${x.level}`, text: x.text });
		const hook = channelEndpoint(this.plugin, p.channel.key);
		if (p.channel.key === "th" && !hook) g.createDiv({ cls: "st-prob is-block", text: "스레드 접수 주소를 설정 › 콘텐츠 스튜디오에 넣어 주세요." });
		const blocked = problems.some((x) => x.level === "block");
		const sent = p.stage === "예약" && !!p.sent;
		const go = g.createEl("button", { cls: "st-btn mod-cta st-wide", text: p.channel.key === "th" && !hook ? "접수 주소 필요" : !hook ? "예약만 적기 (웹훅 없음)" : postState(real).kind === "failed" || sent ? "다시 보내기" : "예약 보내기", attr: { type: "button" } });
		go.disabled = blocked || p.stage === "발행" || (p.channel.key === "th" && !hook);
		go.addEventListener("click", () =>
			void this.run(async () => {
				await this.flushBody();
				const r = await sendSchedule(this.plugin, p);
				new Notice(r === "sent" ? `${p.channel.name}에 예약을 보냈어요 (${p.scheduled}).` : "예약 시각만 적었어요. 설정에서 웹훅을 넣으면 보낼 수 있어요.");
			}),
		);
		if (hook && p.stage !== "발행") {
			const nowBtn = g.createEl("button", { cls: SEND_NOW_BUTTON_CLASS, text: "지금 발행", attr: { type: "button" } });
			nowBtn.disabled = blocksNow(problems);
			nowBtn.addEventListener("click", () => void this.confirmSendNow(p));
		}
		if (sent) {
			const c = g.createEl("button", { cls: "st-btn is-ghost st-wide", text: "예약 취소", attr: { type: "button" } });
			c.addEventListener("click", () => void this.run(() => cancelSchedule(this.plugin, p)));
			const cancelNote = threadsCancelNote(p);
			if (cancelNote) g.createDiv({ cls: "st-tiny st-faint", text: cancelNote });
		}
		g.createDiv({ cls: "st-route", text: `보낼 곳: ${hook ? ROUTE[p.channel.key] : "아직 없음 — 설정 › 콘텐츠 스튜디오"}${p.sent ? ` · ${moment(p.sent, "YYYY-MM-DD HH:mm").format("M/D HH:mm")} 예약됨${p.cancelled ? " → 취소함 (결과 대기)" : ""}` : ""}` });
		if (canMoveToNewPost(real)) {
			const mv = g.createEl("button", { cls: "st-btn st-wide", text: "새 글로 옮기기", attr: { type: "button" } });
			mv.addEventListener("click", () => void this.moveToNew(real));
			g.createDiv({ cls: "st-tiny st-faint", text: "아직 안 올라간 글만 새 글(새 id)에 담아요. 어느 글이 올라갔는지 모르면 전체를 복사해요. 이 글은 그대로 둬요." });
		}
		if (p.stage !== "발행") {
			const pub = g.createEl("button", { cls: "st-btn is-ghost is-sm", text: "발행했어요… (주소 넣기)", attr: { type: "button" } });
			pub.addEventListener("click", () => void this.askPublished(p));
		} else if (p.url) {
			const a = g.createEl("a", { cls: "st-small", text: `발행 ${md(p.published)} · ${p.url}`, href: p.url });
			a.setAttr("target", "_blank");
		}
	}
}

/** Open (or reveal) the studio, optionally on a post. */
function announcePoll(r: { unconfigured: boolean; eligible: number; hits: Parameters<typeof formatPollSummary>[0] }): void {
	if (r.unconfigured) new Notice("설정 › 콘텐츠 스튜디오에서 S3를 연결해 주세요.");
	else if (r.eligible === 0) new Notice("새 발행 결과가 없어요.");
	else new Notice(formatPollSummary(r.hits) || "새 발행 결과가 없어요.", 12000);
}

/** Forced read from the command palette. Uses the open studio when there is one. */
export async function readPublishResults(plugin: MyLogsPlugin): Promise<void> {
	const leaf = plugin.app.workspace.getLeavesOfType(VIEW_TYPE_STUDIO)[0];
	if (leaf?.view instanceof StudioView) {
		await leaf.view.readResults();
		return;
	}
	const d = await loadStudio(plugin);
	if (!d) {
		new Notice("스튜디오를 쓰는 Flywheel 요소가 없어요.");
		return;
	}
	announcePoll(await pollResults(plugin, d, true));
}

export async function activateStudio(plugin: MyLogsPlugin, from?: WorkspaceLeaf, post?: string): Promise<void> {
	const ws = plugin.app.workspace;
	let leaf = ws.getLeavesOfType(VIEW_TYPE_STUDIO)[0];
	if (!leaf) {
		leaf = from ?? ws.getLeaf("tab");
		await leaf.setViewState({ type: VIEW_TYPE_STUDIO, active: true });
	}
	await ws.revealLeaf(leaf);
	if (post && leaf.view instanceof StudioView) leaf.view.openPost(post);
}

export { channelByKey };

