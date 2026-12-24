/**
 * 원고 screen (콘텐츠 스튜디오 v5, PRD 「4」 3): 던진 말 → 질문 3카드(고치기 · 🔄 · 답) → 초안 쓰기 →
 * 원고 편집 → 완료 → 채널로. Shown inside the studio view. Every answer and every edit is written
 * to the 원고 file (`./draft-store.ts`, the same functions 루미 uses). AI calls are desktop only;
 * 0.78: a 원고 that starts from a mind map shows 마인드맵 → AI 초안 | 내 글 → 채널로 (`renderMapped`).
 * phones can throw, answer and edit, and see 「데스크톱에서 이어서」 for the rest.
 */

import { debounce, type ItemView, moment, Notice, setIcon, type TFile } from "obsidian";
import type MyLogsPlugin from "../main.ts";
import { askForm } from "../ui/modals.ts";
import { tip } from "../ui/tip.ts";
import { openLumi } from "../lumi/register.ts";
import { lumiBus } from "./bus.ts";
import { ampAvailable } from "./amp-ai.ts";
import { branchTopics, parseMindmap } from "../mindmap/model.ts";
import { openMindmap } from "../mindmap/view.ts";
import { aiConvert, aiDraft, aiMapDraft, aiQuestions } from "./draft-ai.ts";
import {
	asIs,
	CONVERT_GROUPS,
	type ConvertTarget,
	DRAFT_KINDS,
	DRAFT_STEPS,
	DRAFT_TARGET,
	type DraftQuestion,
	EXTRA_TARGETS,
	hasLink,
	isMapKind,
	KIND_GUIDE,
	linkHits,
	MAP_STEPS,
	MAP_TRACKS,
	mapOutline,
	NEEDS_CHECK,
	needsCheck,
	normalizeQuestions,
	paragraphInsert,
	paragraphs,
	Q3,
	type StudioDraft,
	targetById,
	threadParts,
} from "./draft.ts";
import { type Conflict, conflictsFor, type ConvertPlanItem, mapFileOf, newMap, readDraft, renameDraft, saveAiDraft, saveConversion, saveMaterial, setDraftKind, setDraftMap, setDraftStep, setQuestions, studioMaps, writeDraftBody } from "./draft-store.ts";
import { charCount, lumiSearchPrompt, type Post } from "./model.ts";
import { openPath, type StudioData } from "./store.ts";

export interface DraftHost {
	plugin: MyLogsPlugin;
	/** Our own writes must not redraw under the cursor. */
	hush(ms?: number): void;
	rerender(): void;
	refresh(): Promise<void>;
	exit(): void;
	openPost(path: string): void;
	/** The studio view (루미 knows the screen she was called from). */
	view: ItemView;
}

interface Busy {
	label: string;
	start: number;
	abort: AbortController;
}

const err = (e: unknown) => new Notice(`MyLogs: ${e instanceof Error ? e.message : String(e)}`, 10000);
const DESKTOP = "데스크톱에서 이어서 해 주세요 (AI는 데스크톱 앱에서만 써요).";
const KIND_HINT: Record<string, string> = { 반응형: "자극 → 판단 → 조건 → 기준", 실험형: "가설 → 기간 → 변화 → 다음" };

export class DraftScreen {
	path: string;
	d: StudioDraft | null = null;
	private busy: Busy | null = null;
	private timer = 0;
	/** Questions thrown away with 🔄 in this session (the AI avoids them). */
	private discarded: string[] = [];
	private request = "";
	private picks = new Set<string>(["th"]);
	private extra = "";
	private pendingBody: string | null = null;
	private pendingQs: DraftQuestion[] | null = null;
	private saveBodyLater = debounce(() => void this.saveBody(), 700, true);
	private saveQsLater = debounce(() => void this.saveQs(), 700, true);
	private savedAt = "";
	private mineEl: HTMLTextAreaElement | null = null;
	/** 마인드맵으로 시작한 글: the map as last read. */
	private map: { file: TFile; topic: string; outline: string; count: number; branches: string[] } | null = null;
	private pendingMat: string | null = null;
	private saveMatLater = debounce(() => void this.saveMat(), 700, true);
	/** Caret in 내 글 (where a paragraph goes); null = the end. */
	private caret: number | null = null;
	private openMat: boolean | null = null;
	private openQs = false;

	constructor(
		private host: DraftHost,
		path: string,
	) {
		this.path = path;
	}

	private get plugin(): MyLogsPlugin {
		return this.host.plugin;
	}

	async load(): Promise<void> {
		try {
			const d = await readDraft(this.plugin, this.path);
			// keep what the user is typing (not saved yet)
			if (this.pendingBody !== null) d.body = this.pendingBody;
			if (this.pendingQs) d.questions = this.pendingQs;
			if (this.pendingMat !== null) d.material = this.pendingMat;
			this.d = d;
			if (d.mapped) await this.loadMap(d);
		} catch {
			this.d = null;
		}
	}

	async flush(): Promise<void> {
		await this.saveQs();
		await this.saveMat();
		await this.saveBody();
	}

	private async loadMap(d: StudioDraft): Promise<void> {
		const f = mapFileOf(this.plugin, d);
		if (!f) {
			this.map = null;
			return;
		}
		const text = await this.plugin.app.vault.cachedRead(f);
		this.map = { file: f, ...mapOutline(text, f.basename), branches: branchTopics(parseMindmap(text, f.basename).root, 8) };
	}

	private async saveMat(): Promise<void> {
		if (this.pendingMat === null) return;
		const v = this.pendingMat;
		this.pendingMat = null;
		if (this.d) this.d.material = v;
		this.host.hush(2000);
		try {
			this.d = await saveMaterial(this.plugin, this.path, v);
			this.stamp();
		} catch (e) {
			this.pendingMat ??= v;
			err(e);
		}
	}

	stop(): void {
		this.busy?.abort.abort();
	}

	private async saveBody(): Promise<void> {
		if (this.pendingBody === null) return;
		const v = this.pendingBody;
		this.pendingBody = null;
		if (this.d) this.d.body = v;
		this.host.hush(2000);
		try {
			this.d = await writeDraftBody(this.plugin, this.path, v, "나");
			this.stamp();
		} catch (e) {
			this.pendingBody ??= v;
			err(e);
		}
	}

	private async saveQs(): Promise<void> {
		if (!this.pendingQs) return;
		const qs = this.pendingQs;
		this.pendingQs = null;
		this.host.hush(2000);
		try {
			this.d = await setQuestions(this.plugin, this.path, qs);
			this.stamp();
		} catch (e) {
			err(e);
		}
	}

	private stamp(): void {
		this.savedAt = moment().format("HH:mm");
		document.querySelector(".dr-saved")?.setText(`저장 ${this.savedAt}`);
	}

	private dirty(): void {
		document.querySelector(".dr-saved")?.setText("저장 중…");
	}

	// ── AI ──

	private async ai<T>(label: string, fn: (signal: AbortSignal) => Promise<T>): Promise<T | null> {
		if (!ampAvailable(this.plugin)) {
			new Notice(DESKTOP);
			return null;
		}
		if (this.busy) return null;
		const abort = new AbortController();
		this.busy = { label, start: Date.now(), abort };
		this.host.rerender();
		this.timer = window.setInterval(() => {
			const el = document.querySelector(".dr-busy-t");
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

	/** 질문 1·2 (and, right after 「원고 만들기」, the 유형 and a title when the user left it empty). */
	async askQuestions(first: boolean, titleWasEmpty = false): Promise<void> {
		await this.flush();
		const d = this.d;
		if (!d) return;
		const about = d.mapped ? this.about(d) : d.thrown;
		if (!about) return void new Notice("마인드맵에 생각을 몇 가지 적은 뒤 질문을 받아 주세요.");
		const have = normalizeQuestions(d.questions).slice(0, -1);
		const need = (2 - have.length) as 0 | 1 | 2;
		if (!need && !first) return;
		const r = await this.ai("질문 만드는 중…", (signal) => aiQuestions(this.plugin, { thrown: about, kind: first ? "" : d.kind, avoid: [...have.map((q) => q.text), ...this.discarded], count: need === 1 ? 1 : 2 }, signal));
		if (!r) return;
		this.host.hush(2500);
		try {
			const cur = await readDraft(this.plugin, this.path);
			const keep = normalizeQuestions(cur.questions);
			const others = keep.slice(0, -1);
			for (const q of r.questions) if (others.length < 2) others.push({ text: q, by: "AI", answer: "" });
			this.d = await setQuestions(this.plugin, this.path, [...others, keep[keep.length - 1]]);
			if (first && r.kind && r.kind !== cur.kind) this.d = await setDraftKind(this.plugin, this.path, r.kind);
			if (this.d.step === "질문" && others.length) this.d = await setDraftStep(this.plugin, this.path, "답");
			if (titleWasEmpty && r.title && r.title !== cur.title) {
				this.path = await renameDraft(this.plugin, this.d, r.title);
				await this.load();
			}
			if (r.questions.length < need) new Notice("쓸 만한 질문이 덜 나왔어요. 🔄로 다시 받거나 직접 적어 주세요.");
		} catch (e) {
			err(e);
		}
		await this.host.refresh();
	}

	/** 🔄: throw question n away and get one new question that avoids it. */
	private async reroll(i: number): Promise<void> {
		await this.flush();
		const d = this.d;
		if (!d) return;
		const qs = normalizeQuestions(d.questions);
		const old = qs[i];
		if (!old || old.by === "고정") return;
		if (old.answer.trim()) {
			const ok = await askForm(this.plugin.app, { title: "질문 다시 받기", desc: `「${old.text}」을 버리고 새 질문을 받아요. 적어 둔 답도 함께 비워져요.`, fields: [], cta: "다시 받기" });
			if (!ok) return;
		}
		this.discarded.push(old.text);
		const others = qs.slice(0, -1).filter((_, k) => k !== i);
		const r = await this.ai("질문 다시 받는 중…", (signal) => aiQuestions(this.plugin, { thrown: d.mapped ? this.about(d) : d.thrown, kind: d.kind, avoid: [...others.map((q) => q.text), ...this.discarded], count: 1 }, signal));
		if (!r) return;
		if (!r.questions.length) return void new Notice("쓸 만한 질문이 안 나왔어요. 한 번 더 받거나 직접 적어 주세요.");
		this.host.hush(2000);
		try {
			await this.flush();
			// answers typed while the AI was busy are kept; only question i changes
			const next = normalizeQuestions((await readDraft(this.plugin, this.path)).questions);
			if (next[i] && next[i].by !== "고정") next[i] = { text: r.questions[0], by: "AI", answer: "" };
			this.d = await setQuestions(this.plugin, this.path, next);
		} catch (e) {
			err(e);
		}
		this.host.rerender();
	}

	private async writeDraft(rewrite: boolean): Promise<void> {
		await this.flush();
		const d = this.d;
		if (!d) return;
		if (rewrite && d.body.trim()) {
			const ok = await askForm(this.plugin.app, {
				title: "다시 쓰기",
				desc: `AI가 원고를 다시 써요. 지금 원고${d.step === "고치기" || d.step === "완료" ? "(직접 고친 문장 포함)" : ""}는 새 초안으로 바뀌어요.${this.request.trim() ? ` 요청: 「${this.request.trim()}」` : ""}`,
				fields: [],
				cta: "다시 쓰기",
			});
			if (!ok) return;
		}
		const body = await this.ai(rewrite ? "다시 쓰는 중…" : "초안 쓰는 중…", (signal) =>
			aiDraft(this.plugin, { thrown: d.thrown, kind: d.kind, questions: d.questions, ...(rewrite ? { current: d.body, request: this.request } : {}) }, signal),
		);
		if (body === null) return;
		this.host.hush(2000);
		try {
			this.d = await writeDraftBody(this.plugin, this.path, body, "AI");
			this.request = "";
		} catch (e) {
			err(e);
		}
		this.host.rerender();
	}

	/** What the AI's questions are about: the topic and the branches. */
	private about(d: StudioDraft): string {
		return this.map?.count ? `${this.map.topic || d.title}\n${this.map.outline}` : "";
	}

	/** 「마인드맵 정리하기」 · 「다시 정리」: only `## AI 초안` changes; 내 글 stays as it is. */
	private async tidyMap(): Promise<void> {
		await this.flush();
		const d = this.d;
		if (!d) return;
		await this.loadMap(d);
		const m = this.map;
		if (!m) return void new Notice("마인드맵을 찾지 못했어요. 「마인드맵 바꾸기」로 이어 주세요.");
		if (!m.count) return void new Notice("마인드맵에 가지가 없어요. 떠오르는 생각을 몇 가지 적은 뒤 정리해 주세요.");
		const ai = await this.ai(hasLink(d.material) ? "링크를 읽고 정리하는 중…" : "마인드맵 정리하는 중…", (signal) =>
			aiMapDraft(this.plugin, { topic: m.topic || d.title, kind: d.kind, outline: m.outline, material: d.material, questions: d.questions, ...(d.ai ? { current: d.ai, request: this.request } : {}) }, signal),
		);
		if (ai === null) return;
		this.host.hush(2000);
		try {
			this.d = await saveAiDraft(this.plugin, this.path, ai);
			this.request = "";
		} catch (e) {
			err(e);
		}
		this.host.rerender();
	}

	/** The mind map in this tab; 「← 글로 돌아가기」 comes back here. */
	async drawMap(): Promise<void> {
		await this.flush();
		if (!this.map) return void new Notice("마인드맵을 찾지 못했어요.");
		await openMindmap(this.plugin, this.map.file.path, this.host.view.leaf, { label: "글로 돌아가기", type: this.host.view.getViewType(), state: { draft: this.path } });
	}

	private async changeMap(data: StudioData): Promise<void> {
		const maps = await studioMaps(this.plugin, data.root);
		const v = await askForm(this.plugin.app, {
			title: "마인드맵 바꾸기",
			desc: "이 글이 읽을 마인드맵을 골라요. 지금 마인드맵 파일은 그대로 남아요.",
			fields: [{ key: "map", label: "마인드맵", type: "select", value: this.map?.file.path ?? "", options: [["", "＋ 빈 마인드맵 새로 만들기"], ...maps.map((m) => [m.path, `${m.from} · ${m.title} (${m.nodes})`] as [string, string])] }],
			cta: "바꾸기",
		});
		if (!v || !this.d) return;
		await this.flush();
		this.host.hush(1500);
		try {
			this.d = await setDraftMap(this.plugin, this.path, v.map || (await newMap(this.plugin, data.root, data.today, this.d.title)));
		} catch (e) {
			err(e);
		}
		await this.host.refresh();
	}

	private async step(step: StudioDraft["step"]): Promise<void> {
		await this.flush();
		this.host.hush(1500);
		try {
			this.d = await setDraftStep(this.plugin, this.path, step);
		} catch (e) {
			err(e);
		}
		this.host.rerender();
	}

	private targets(): ConvertTarget[] {
		const ids = [...CONVERT_GROUPS.filter((g) => this.picks.has(g.id)).flatMap((g) => g.targets), ...(this.extra ? [this.extra] : [])];
		return [...new Set(ids)].map((id) => targetById(id)!).filter(Boolean);
	}

	/** 「채널로」: ask about posts made before (덮어쓰기 / 새로 / 취소), then one AI call, then the files. */
	private async convert(data: StudioData): Promise<void> {
		await this.flush();
		const d = this.d;
		if (!d) return;
		let targets = this.targets();
		if (!targets.length) return void new Notice("채널을 하나 이상 골라 주세요.");
		if (!d.body.trim()) return void new Notice("원고가 비어 있어요.");
		if (needsCheck(d.body)) return void new Notice(`글에 ${NEEDS_CHECK} 표시가 ${needsCheck(d.body)}곳 남아 있어요. 확인해서 고치거나 지운 뒤 채널로 보내 주세요.`, 8000);
		const conflicts = await conflictsFor(this.plugin, data, d, targets);
		const modes = new Map<string, "overwrite" | "new" | "skip">();
		if (conflicts.length) {
			const v = await askConflicts(this.plugin, conflicts);
			if (!v) return;
			for (const c of conflicts) modes.set(c.target.id, v[c.target.id] as "overwrite" | "new" | "skip");
			targets = targets.filter((t) => modes.get(t.id) !== "skip");
			if (!targets.length) return;
		}
		const needsAi = targets.some((t) => !asIs(d, t.kind));
		if (needsAi && !ampAvailable(this.plugin)) return void new Notice(`${d.mapped ? "스레드·링크드인은" : "스레드는"} 지금 만들 수 있어요. 다른 채널은 ${DESKTOP}`);
		const content = needsAi ? await this.ai("채널 초안 쓰는 중…", (signal) => aiConvert(this.plugin, data, d, targets, signal)) : await aiConvert(this.plugin, data, d, targets, null);
		if (!content) return;
		const plan: ConvertPlanItem[] = targets.map((t) => {
			const c = conflicts.find((x) => x.target.id === t.id);
			const mode = modes.get(t.id) === "overwrite" ? "overwrite" : "new";
			return { target: t, content: content.get(t.id)!, mode, existing: mode === "overwrite" ? c?.post : undefined };
		});
		this.host.hush(2500);
		try {
			const made = await saveConversion(this.plugin, data, d, plan, () => this.plugin.saveSettings());
			new Notice(`게시물 ${made.length}개를 만들었어요 (초안). 아래 목록에서 열어 다듬어 주세요.`);
		} catch (e) {
			err(e);
		}
		await this.host.refresh();
	}

	private async findWithLumi(query: string): Promise<void> {
		if (!this.plugin.lumi?.available) return void new Notice("루미는 데스크톱 앱에서만 쓸 수 있어요.");
		lumiBus.ask(query);
		await openLumi(this.plugin, this.host.view);
		await this.plugin.lumi.active.send(lumiSearchPrompt(query));
	}

	// ── render ──

	render(root: HTMLElement, data: StudioData): void {
		const d = this.d;
		const wrap = root.createDiv({ cls: "st-ed dr" });
		const top = wrap.createDiv({ cls: "st-row st-edtop" });
		const back = top.createEl("button", { cls: "st-link", text: "← 스튜디오", attr: { type: "button" } });
		back.addEventListener("click", async () => {
			await this.flush();
			this.stop();
			this.host.exit();
		});
		top.createSpan({ cls: "st-faint st-small st-grow st-ellipsis", text: this.path.slice(data.root.length + 1) });
		top.createSpan({ cls: "st-faint st-small dr-saved", text: this.savedAt ? `저장 ${this.savedAt}` : "자동 저장" });
		const orig = top.createEl("button", { cls: "st-btn is-sm is-ghost", text: "원문 열기", attr: { type: "button" } });
		orig.addEventListener("click", () => void openPath(this.plugin, this.path));
		if (!d) {
			wrap.createDiv({ cls: "st-empty", text: "원고 파일을 찾지 못했어요." });
			return;
		}

		const title = wrap.createEl("input", { cls: "st-edtitle", attr: { type: "text", "aria-label": "제목 (파일 이름)" } });
		title.value = d.title;
		title.addEventListener("keydown", (ev) => ev.key === "Enter" && !ev.isComposing && title.blur());
		title.addEventListener("blur", async () => {
			const v = title.value.trim();
			if (!v || v === d.title) return;
			await this.flush();
			this.host.hush(2500);
			try {
				this.path = await renameDraft(this.plugin, d, v);
			} catch (e) {
				err(e);
			}
			await this.host.refresh();
		});

		const meta = wrap.createDiv({ cls: "st-row st-wrap dr-meta" });
		meta.createSpan({ cls: "st-faint st-small", text: d.date });
		const groups: { name: string; kinds: readonly string[] }[] = d.mapped ? [...MAP_TRACKS] : [{ name: "", kinds: DRAFT_KINDS }];
		const segs = groups.map((g) => {
			if (g.name) meta.createSpan({ cls: "st-small st-muted", text: g.name });
			return { g, el: meta.createDiv({ cls: "st-seg" }) };
		});
		for (const { k, kind } of segs.flatMap(({ g, el }) => g.kinds.map((k) => ({ k, kind: el })))) {
			const b = kind.createEl("button", { cls: k === d.kind ? "is-on" : "", text: k, attr: { type: "button" } });
			tip(b, isMapKind(k) ? KIND_GUIDE[k].hint : KIND_HINT[k]);
			b.addEventListener("click", async () => {
				if (k === d.kind) return;
				this.host.hush(1500);
				try {
					this.d = await setDraftKind(this.plugin, this.path, k);
				} catch (e) {
					err(e);
				}
				this.host.rerender();
			});
		}
		const steps = meta.createDiv({ cls: "st-stagebar dr-steps st-grow" });
		const all: readonly string[] = d.mapped ? MAP_STEPS : DRAFT_STEPS;
		const at = all.indexOf(d.step);
		all.forEach((s, i) => steps.createEl("button", { cls: i < at ? "is-past" : i === at ? "is-now" : "", text: s, attr: { type: "button", disabled: "true" } }));

		if (d.mapped) {
			this.renderMapped(wrap, data, d);
			return;
		}

		const grid = wrap.createDiv({ cls: "st-edgrid" });
		const main = grid.createDiv({ cls: "st-edmain" });
		const side = grid.createDiv({ cls: "st-edside" });

		// 던진 말
		const thrown = main.createDiv({ cls: "amp-card dr-thrown" });
		thrown.createEl("h2", { text: "던진 말" });
		thrown.createDiv({ cls: "dr-quote", text: d.thrown });

		this.renderBusy(main);
		this.renderQuestions(main, d);
		this.renderBody(main, d);
		if (d.step === "완료") this.renderConvert(main, data, d);
		this.renderPosts(main, data, d);
		this.renderSide(side, d);
	}

	// ── 마인드맵으로 시작한 글 (0.78) ──

	private renderMapped(wrap: HTMLElement, data: StudioData, d: StudioDraft): void {
		this.renderMap(wrap, data, d);
		this.renderBusy(wrap);
		const two = wrap.createDiv({ cls: "dm-two" });
		this.renderAi(two, d);
		this.renderMine(two, d);
		if (d.step === "완료") this.renderConvert(wrap, data, d);
		this.renderPosts(wrap, data, d);
	}

	private renderMap(wrap: HTMLElement, data: StudioData, d: StudioDraft): void {
		const card = wrap.createDiv({ cls: "amp-card dm-map" });
		const h = card.createDiv({ cls: "st-row st-wrap" });
		h.createEl("h2", { text: "마인드맵" });
		const m = this.map;
		h.createSpan({ cls: "st-tiny st-faint st-grow", text: m ? (m.count ? `${m.topic} · 생각 ${m.count}개` : m.topic) : "이어진 마인드맵을 찾지 못했어요" });
		const change = h.createEl("button", { cls: "st-btn is-sm is-ghost", text: "마인드맵 바꾸기", attr: { type: "button" } });
		change.addEventListener("click", () => void this.changeMap(data));
		if (m) {
			const draw = h.createEl("button", { cls: `st-btn is-sm${m.count ? "" : " mod-cta"}`, attr: { type: "button" } });
			setIcon(draw.createSpan({ cls: "st-ic" }), "git-fork");
			draw.appendText(m.count ? " 이어 그리기" : " 마인드맵 그리기");
			draw.addEventListener("click", () => void this.drawMap());
		}
		if (m?.branches.length) {
			const chips = card.createDiv({ cls: "dm-chips" });
			for (const b of m.branches) if (b.trim()) chips.createSpan({ cls: "dm-chip", text: b });
		} else if (m) card.createDiv({ cls: "st-small st-muted", text: "주제에서 떠오르는 생각을 가지로 펼쳐 보세요. 다 그린 모양이 글의 얼개가 돼요." });

		const mat = card.createEl("details", { cls: "dm-more" });
		mat.open = this.openMat ?? (!!d.material || d.kind === "트렌드" || d.kind === "소개");
		mat.addEventListener("toggle", () => (this.openMat = mat.open));
		mat.createEl("summary", { text: "참고 자료 (선택)" });
		const ta = mat.createEl("textarea", { cls: "dr-ans", attr: { rows: "2", spellcheck: "false", "data-keep": "mat", placeholder: "링크나 글을 붙여 두면 정리할 때 함께 읽어요. 링크는 적어 둔 것만 열어요." } });
		ta.value = this.pendingMat ?? d.material;
		fit(ta);
		ta.addEventListener("input", () => {
			fit(ta);
			this.pendingMat = ta.value;
			this.dirty();
			this.saveMatLater();
		});
		mat.addEventListener("toggle", () => fit(ta));
		this.renderFind(mat);

		const asked = d.questions.some((q) => q.by !== "고정" || q.answer.trim());
		if (asked || this.openQs) this.renderQuestions(card, d);
		else {
			const row = card.createDiv({ cls: "st-row st-wrap dr-actions" });
			this.aiButton(row, "막힐 때 질문 받기", "is-sm is-ghost", () => {
				this.openQs = true;
				void this.askQuestions(false);
			});
		}
	}

	private renderAi(two: HTMLElement, d: StudioDraft): void {
		const card = two.createDiv({ cls: "amp-card dm-ai" });
		const h = card.createDiv({ cls: "st-row" });
		h.createEl("h2", { cls: "st-grow", text: "AI 초안" });
		if (d.ai) h.createSpan({ cls: "st-count", text: `${charCount(d.ai).toLocaleString()}자` });
		if (!d.ai) {
			card.createDiv({ cls: "st-small st-muted", text: "마인드맵과 참고 자료만 읽고 이어지는 글로 정리해요. 없는 사실이나 경험은 지어내지 않아요." });
			const row = card.createDiv({ cls: "st-row st-wrap dr-actions" });
			this.aiButton(row, "마인드맵 정리하기", "mod-cta", () => void this.tidyMap());
			if (!ampAvailable(this.plugin)) row.createSpan({ cls: "st-tiny st-faint", text: DESKTOP });
			return;
		}
		const n = needsCheck(d.ai);
		if (n) card.createDiv({ cls: "dm-check", text: `확인이 필요한 곳 ${n}군데가 있어요.` });
		const list = card.createDiv({ cls: "dm-paras" });
		for (const p of paragraphs(d.ai)) {
			const row = list.createDiv({ cls: "dm-para" });
			row.createDiv({ cls: "dm-ptext", text: p });
			const b = row.createEl("button", { cls: "clickable-icon dm-take", attr: { type: "button", "aria-label": "이 문단을 내 글로 가져오기" } });
			setIcon(b, "arrow-right");
			tip(b, "이 문단을 내 글로 가져오기");
			b.addEventListener("click", () => {
				this.take(card.ownerDocument, p);
				row.addClass("is-taken");
			});
			if ((this.pendingBody ?? d.body).includes(p)) row.addClass("is-taken");
		}
		const row = card.createDiv({ cls: "st-row st-wrap dr-actions" });
		const req = row.createEl("input", { cls: "st-search st-grow dr-req", attr: { type: "text", placeholder: "예) 두 번째 가지를 중심으로, 더 짧게" } });
		req.value = this.request;
		req.addEventListener("input", () => (this.request = req.value));
		this.aiButton(row, "다시 정리", "", () => void this.tidyMap());
	}

	/** Put one paragraph of the AI's text into 내 글, after the paragraph the caret is in (Cmd+Z works). */
	private take(doc: Document, para: string): void {
		const ta = this.mineEl;
		if (!ta || !ta.isConnected) return;
		const { at, insert } = paragraphInsert(ta.value, this.caret, para);
		ta.focus({ preventScroll: true });
		ta.setSelectionRange(at, at);
		if (!doc.execCommand("insertText", false, insert)) {
			ta.setRangeText(insert, at, at, "end");
			ta.dispatchEvent(new Event("input"));
		}
		this.caret = at + insert.length;
	}

	private renderMine(two: HTMLElement, d: StudioDraft): void {
		const card = two.createDiv({ cls: "amp-card dm-mine" });
		const h = card.createDiv({ cls: "st-row" });
		h.createEl("h2", { cls: "st-grow", text: "내 글" });
		const count = h.createSpan({ cls: "st-count" });
		const body = this.pendingBody ?? d.body;
		const ta = card.createEl("textarea", { cls: "dr-text", attr: { spellcheck: "false", "data-keep": "mine", "aria-label": "내 글", placeholder: "내 문체로 다시 써 보세요. 왼쪽 문단의 화살표를 누르면 그 문단만 가져와요." } });
		this.mineEl = ta;
		ta.value = body;
		const foot = card.createDiv({ cls: "st-row st-wrap dr-actions" });
		const note = foot.createSpan({ cls: "st-tiny st-faint st-grow" });
		let done: HTMLButtonElement | null = null;
		const upd = () => {
			const parts = ta.value.trim() ? threadParts(ta.value).length : 0;
			count.setText(`${charCount(ta.value).toLocaleString()}자`);
			const left = needsCheck(ta.value);
			note.setText(left ? `${NEEDS_CHECK} ${left}곳이 남아 있어요` : parts > 1 ? `스레드로 보내면 글 ${parts}개로 나뉘어요` : "여기 쓴 글만 채널로 나가요");
			if (done) done.disabled = !ta.value.trim();
		};
		if (d.step === "완료") {
			foot.createSpan({ cls: "st-pill is-ok", text: "✓ 완료" });
			const again = foot.createEl("button", { cls: "st-btn is-sm is-ghost", text: "다시 고치기", attr: { type: "button" } });
			again.addEventListener("click", () => void this.step("재작성"));
		} else {
			done = foot.createEl("button", { cls: "st-btn mod-cta", text: "완료", attr: { type: "button" } });
			done.addEventListener("click", () => void this.step("완료"));
		}
		fit(ta);
		upd();
		const mark = () => (this.caret = ta.selectionStart);
		for (const ev of ["keyup", "click", "select"]) ta.addEventListener(ev, mark);
		ta.addEventListener("input", () => {
			mark();
			fit(ta);
			upd();
			this.pendingBody = ta.value;
			this.dirty();
			this.saveBodyLater();
		});
	}

	private renderBusy(parent: HTMLElement): void {
		if (!this.busy) return;
		const b = parent.createDiv({ cls: "amp-busy dr-busy" });
		b.createSpan({ cls: "amp-dots" });
		b.createSpan({ cls: "dr-busy-t", text: `${this.busy.label} ${Math.round((Date.now() - this.busy.start) / 1000)}초` });
		const s = b.createEl("button", { cls: "st-btn is-sm is-ghost", text: "멈추기", attr: { type: "button" } });
		s.addEventListener("click", () => this.stop());
	}

	private aiButton(parent: HTMLElement, text: string, cls: string, fn: () => void): HTMLButtonElement {
		const b = parent.createEl("button", { cls: `st-btn ${cls}`, attr: { type: "button" } });
		setIcon(b.createSpan({ cls: "st-ic" }), "sparkles");
		b.appendText(` ${text}`);
		const on = ampAvailable(this.plugin);
		b.disabled = !!this.busy || !on;
		if (!on) tip(b, DESKTOP);
		b.addEventListener("click", fn);
		return b;
	}

	private renderQuestions(main: HTMLElement, d: StudioDraft): void {
		const card = main.createDiv({ cls: "amp-card dr-qs" });
		const h = card.createDiv({ cls: "st-row" });
		h.createEl("h2", { cls: "st-grow", text: "질문 3개" });
		h.createSpan({ cls: "st-tiny st-faint", text: "말하듯 짧게. 비워도 돼요." });
		const qs = normalizeQuestions(this.pendingQs ?? d.questions);
		const edit = (fn: (x: DraftQuestion[]) => void) => {
			const next = normalizeQuestions(this.pendingQs ?? this.d?.questions ?? []).map((q) => ({ ...q }));
			fn(next);
			this.pendingQs = next;
			this.dirty();
			this.saveQsLater();
		};
		qs.forEach((q, i) => {
			const fixed = q.by === "고정";
			const box = card.createDiv({ cls: `dr-q${fixed ? " is-fixed" : ""}` });
			const hd = box.createDiv({ cls: "st-row dr-qh" });
			hd.createSpan({ cls: "dr-qn", text: String(fixed ? 3 : i + 1) });
			if (fixed) hd.createDiv({ cls: "dr-qt st-grow", text: Q3 });
			else {
				const qi = hd.createEl("input", { cls: "dr-qt st-grow", attr: { type: "text", "aria-label": `질문 ${i + 1}` } });
				qi.value = q.text;
				qi.addEventListener("input", () =>
					edit((x) => {
						if (x[i] && qi.value.trim() !== x[i].text) {
							x[i].text = qi.value;
							x[i].by = "나";
						}
					}),
				);
				const re = hd.createEl("button", { cls: "clickable-icon dr-reroll", text: "🔄", attr: { type: "button", "aria-label": "버리고 다시 받기" } });
				tip(re, ampAvailable(this.plugin) ? "이 질문을 버리고 새로 받기" : DESKTOP);
				re.disabled = !!this.busy || !ampAvailable(this.plugin);
				re.addEventListener("click", () => void this.reroll(i));
				const x = hd.createEl("button", { cls: "clickable-icon", attr: { type: "button", "aria-label": "질문 빼기" } });
				setIcon(x, "x");
				x.addEventListener("click", async () => {
					if (q.answer.trim()) {
						const ok = await askForm(this.plugin.app, { title: "질문 빼기", desc: `「${q.text}」과 적어 둔 답을 원고에서 빼요.`, fields: [], cta: "빼기" });
						if (!ok) return;
					}
					this.discarded.push(q.text);
					const next = qs.filter((_, k) => k !== i);
					this.pendingQs = null;
					this.host.hush(1500);
					try {
						this.d = await setQuestions(this.plugin, this.path, next);
					} catch (e) {
						err(e);
					}
					this.host.rerender();
				});
			}
			hd.createSpan({ cls: `st-pill dr-by${q.by === "AI" ? " is-ai" : ""}`, text: q.by });
			const ta = box.createEl("textarea", { cls: "dr-ans", attr: { placeholder: fixed ? "이 답이 원고의 마지막 문단이 돼요" : "답 (말하듯 짧게)", rows: "2", spellcheck: "false" } });
			ta.value = q.answer;
			fit(ta);
			ta.addEventListener("input", () => {
				fit(ta);
				edit((x) => x[i] && (x[i].answer = ta.value));
			});
		});
		const others = qs.length - 1;
		if (others < 2) {
			const row = card.createDiv({ cls: "st-row st-wrap dr-qmore" });
			this.aiButton(row, others ? "질문 하나 더 받기" : "질문 받기", "is-sm", () => void this.askQuestions(false));
			const mine = row.createEl("button", { cls: "st-btn is-sm is-ghost", text: "＋ 내 질문", attr: { type: "button" } });
			mine.addEventListener("click", async () => {
				const v = await askForm(this.plugin.app, { title: "내 질문", desc: "이 말을 들은 직장인이 물을 법한 구체적인 의문 한 문장.", fields: [{ key: "q", label: "질문", type: "text", value: "", placeholder: "예) 출근 전에 30분이 어디 있어?" }], cta: "넣기", validate: (x) => (x.q ? [] : ["질문을 적어 주세요."]) });
				if (!v) return;
				await this.flush();
				const cur = normalizeQuestions(this.d?.questions ?? []);
				this.host.hush(1500);
				try {
					this.d = await setQuestions(this.plugin, this.path, [...cur.slice(0, -1), { text: v.q, by: "나", answer: "" }, cur[cur.length - 1]]);
				} catch (e) {
					err(e);
				}
				this.host.rerender();
			});
			if (!ampAvailable(this.plugin)) row.createSpan({ cls: "st-tiny st-faint", text: "질문 받기는 데스크톱에서 이어서. 직접 적어도 돼요." });
		}
	}

	private renderBody(main: HTMLElement, d: StudioDraft): void {
		const card = main.createDiv({ cls: "amp-card dr-body" });
		const h = card.createDiv({ cls: "st-row" });
		h.createEl("h2", { cls: "st-grow", text: "원고" });
		const body = this.pendingBody ?? d.body;
		const count = h.createSpan({ cls: "st-count" });
		const upd = (v: string) => {
			const n = charCount(v.replace(/\n\s*---+\s*(\n|$)/g, "\n"));
			const parts = v.trim() ? threadParts(v).length : 0;
			count.setText(`${n.toLocaleString()}자${parts > 1 ? ` · 타래 ${parts}개` : ""} (스레드 ${DRAFT_TARGET}자 안팎)`);
			count.toggleClass("is-over", parts > 1 && !/\n\s*---/.test(v));
		};
		if (!body.trim()) {
			card.createDiv({ cls: "st-small st-muted", text: "던진 말과 답만으로 AI가 초안을 써요. 답에 없는 사실은 넣지 않아요. 그다음 내 문장으로 고쳐요." });
			const row = card.createDiv({ cls: "st-row st-wrap dr-actions" });
			this.aiButton(row, "초안 쓰기", "mod-cta", () => void this.writeDraft(false));
			if (!ampAvailable(this.plugin)) row.createSpan({ cls: "st-tiny st-faint", text: "초안 쓰기는 데스크톱에서 이어서. 직접 써도 돼요." });
		}
		const ta = card.createEl("textarea", { cls: "dr-text", attr: { placeholder: "원고 — 짧은 문단, 빈 줄로 나눔. 길면 나눌 자리에 --- 한 줄", spellcheck: "false" } });
		ta.value = body;
		fit(ta);
		upd(body);
		ta.readOnly = !!this.busy;
		ta.addEventListener("input", () => {
			fit(ta);
			upd(ta.value);
			this.pendingBody = ta.value;
			this.dirty();
			this.saveBodyLater();
		});
		if (!body.trim()) return;
		const row = card.createDiv({ cls: "st-row st-wrap dr-actions" });
		const req = row.createEl("input", { cls: "st-search st-grow dr-req", attr: { type: "text", placeholder: "다시 쓰기 요청 한마디 (선택) — 예) 더 짧게, 첫 줄을 질문으로" } });
		req.value = this.request;
		req.addEventListener("input", () => (this.request = req.value));
		this.aiButton(row, "다시 쓰기", "", () => void this.writeDraft(true));
		const foot = card.createDiv({ cls: "st-row st-wrap dr-actions" });
		foot.createDiv({ cls: "st-grow" });
		if (d.step === "완료") {
			foot.createSpan({ cls: "st-pill is-ok", text: "✓ 완료" });
			const again = foot.createEl("button", { cls: "st-btn is-sm is-ghost", text: "다시 고치기", attr: { type: "button" } });
			again.addEventListener("click", () => void this.step("고치기"));
		} else {
			const done = foot.createEl("button", { cls: "st-btn mod-cta", text: "완료", attr: { type: "button" } });
			tip(done, "원고를 다 고쳤으면 완료 → 「채널로」");
			done.disabled = !!this.busy;
			done.addEventListener("click", () => void this.step("완료"));
		}
	}

	private renderConvert(main: HTMLElement, data: StudioData, d: StudioDraft): void {
		const card = main.createDiv({ cls: "amp-card dr-convert" });
		card.createEl("h2", { text: "채널로" });
		card.createDiv({ cls: "amp-sub", text: `고른 채널마다 게시물 초안(stage: 초안)을 하나씩 만들어요. ${d.mapped ? "스레드와 링크드인은 내 글" : "스레드는 원고"} 그대로, 나머지는 AI 초안이에요.` });
		const list = card.createDiv({ cls: "dr-checks" });
		for (const g of CONVERT_GROUPS) {
			const lab = list.createEl("label", { cls: "st-chk" });
			const cb = lab.createEl("input", { attr: { type: "checkbox" } });
			cb.checked = this.picks.has(g.id);
			cb.addEventListener("change", () => {
				if (cb.checked) this.picks.add(g.id);
				else this.picks.delete(g.id);
			});
			lab.createSpan({ text: g.label });
			const made = g.targets.some((id) => data.posts.some((p) => p.from.some((l) => linkHits(l, d.path)) && p.channel.key === targetById(id)!.ch && (id === "th" || id === "li" || p.format === targetById(id)!.format)));
			if (made) lab.createSpan({ cls: "st-pill", text: "만든 적 있음" });
		}
		const ex = list.createDiv({ cls: "st-row st-small" });
		ex.createSpan({ cls: "st-muted", text: "직접 고르기" });
		const sel = ex.createEl("select", { cls: "dropdown" });
		sel.createEl("option", { text: "— 없음 —", attr: { value: "" } });
		for (const id of EXTRA_TARGETS) sel.createEl("option", { text: targetById(id)!.label, attr: { value: id } });
		sel.value = this.extra;
		sel.addEventListener("change", () => (this.extra = sel.value));
		const row = card.createDiv({ cls: "st-row st-wrap dr-actions" });
		const go = row.createEl("button", { cls: "st-btn mod-cta", attr: { type: "button" } });
		setIcon(go.createSpan({ cls: "st-ic" }), "send");
		go.appendText(" 채널로 만들기");
		go.disabled = !!this.busy;
		go.addEventListener("click", () => void this.convert(data));
		if (!ampAvailable(this.plugin)) row.createSpan({ cls: "st-tiny st-faint", text: "이 기기에서는 AI가 필요 없는 채널만 만들 수 있어요. 다른 채널은 데스크톱에서 이어서." });
	}

	private renderPosts(main: HTMLElement, data: StudioData, d: StudioDraft): void {
		const posts: Post[] = data.posts.filter((p) => p.from.some((l) => linkHits(l, d.path)) || d.posts.some((l) => linkHits(l, p.path)));
		if (!posts.length) return;
		const card = main.createDiv({ cls: "amp-card dr-posts" });
		card.createEl("h2", { text: `이 원고로 만든 게시물 ${posts.length}` });
		for (const p of posts.sort((a, b) => a.channel.key.localeCompare(b.channel.key) || a.path.localeCompare(b.path))) {
			const r = card.createDiv({ cls: "st-row dr-post" });
			r.createSpan({ cls: `st-ch c-${p.channel.key}`, text: `${p.channel.name} · ${p.format}` });
			const a = r.createEl("a", { cls: "st-grow st-ellipsis", text: p.title });
			a.addEventListener("click", async () => {
				await this.flush();
				this.host.openPost(p.path);
			});
			r.createSpan({ cls: "st-pill", text: p.stage });
		}
	}

	private renderSide(side: HTMLElement, d: StudioDraft): void {
		const how = side.createDiv({ cls: "st-sideg" });
		how.createEl("h2", { text: "쓰는 순서" });
		how.createDiv({ cls: "st-small st-muted", text: d.kind ? `${d.kind}: ${KIND_HINT[d.kind]}` : "유형을 고르면 순서가 보여요." });
		how.createDiv({ cls: "st-small st-muted", text: `마지막 문단은 질문 3 — 「${Q3}」의 답.` });
		how.createDiv({ cls: "st-tiny st-faint", text: "소재로 쓰지 않는 것: 가족 · 사생활 · 회사 내부 일 · 커머스 · 확인 안 된 사실." });

		this.renderFind(side.createDiv({ cls: "st-sideg is-last" }));
	}

	private renderFind(find: HTMLElement): void {
		find.createEl("h2", { text: "✦ 루미에게 찾기" });
		find.createDiv({ cls: "st-tiny st-faint", text: "어디서 찾을지 말해 주세요. 말한 곳만 찾고, 파일에는 쓰지 않아요." });
		const box = find.createDiv({ cls: "st-lumi" });
		const input = box.createEl("input", { attr: { type: "text", placeholder: "예) 지난주 Daily Pad 로그에서 아침 루틴 사례 찾아줘" } });
		const go = box.createEl("button", { cls: "st-btn is-sm", text: lumiBus.waiting ? "찾는 중…" : "찾기", attr: { type: "button" } });
		const ask = () => input.value.trim() && void this.findWithLumi(input.value.trim());
		go.addEventListener("click", ask);
		input.addEventListener("keydown", (ev) => ev.key === "Enter" && !ev.isComposing && ask());
		renderFound(find, this.plugin);
	}
}

/** 루미's finds (memory only): quote · why · 원문. */
export function renderFound(parent: HTMLElement, plugin: MyLogsPlugin): void {
	if (!lumiBus.results.length && !lumiBus.waiting) return;
	const res = parent.createDiv({ cls: "st-lumires" });
	const hd = res.createDiv({ cls: "st-row" });
	hd.createEl("b", { text: lumiBus.waiting ? "✦ 루미가 찾는 중…" : `✦ 찾은 것 ${lumiBus.results.length}` });
	hd.createSpan({ cls: "st-grow st-tiny st-faint", text: " 어디에도 저장되지 않아요" });
	const x = hd.createEl("button", { cls: "clickable-icon", attr: { type: "button", "aria-label": "닫기" } });
	setIcon(x, "x");
	x.addEventListener("click", () => lumiBus.clear());
	for (const c of lumiBus.results) {
		const card = res.createDiv({ cls: "st-cand" });
		const meta = card.createDiv({ cls: "st-meta" });
		meta.createSpan({ cls: "st-tiny st-faint st-grow st-ellipsis", text: `${c.date} · ${c.where}` });
		const o = meta.createEl("button", { cls: "clickable-icon", attr: { type: "button", "aria-label": "원문" } });
		setIcon(o, "arrow-up-right");
		o.addEventListener("click", () => void openPath(plugin, c.path));
		const copy = meta.createEl("button", { cls: "clickable-icon", attr: { type: "button", "aria-label": "인용 복사" } });
		setIcon(copy, "copy");
		copy.addEventListener("click", () => void navigator.clipboard.writeText(c.text).then(() => new Notice("인용을 복사했어요.")));
		card.createDiv({ cls: "st-txt", text: c.text });
		if (c.why) card.createDiv({ cls: "st-why", text: c.why });
	}
}

function fit(ta: HTMLTextAreaElement): void {
	const go = () => {
		ta.style.height = "auto";
		ta.style.height = `${ta.scrollHeight + 4}px`;
	};
	go();
	window.requestAnimationFrame(go);
}

/** 덮어쓰기 / 새로 / 취소 for each channel made before; warns when the post was edited. Null = cancel all. */
export async function askConflicts(plugin: MyLogsPlugin, conflicts: Conflict[]): Promise<Record<string, string> | null> {
	const notes = conflicts
		.map((c) => (c.locked ? `「${c.target.label}」은 이미 예약·발행한 글이라 덮어쓸 수 없어요.` : c.edited ? `⚠ 「${c.target.label}」 게시물은 AI 초안 뒤에 고친 흔적이 있어요(단계 ${c.post.stage}). 덮어쓰면 고친 내용이 사라져요.` : ""))
		.filter(Boolean);
	return askForm(plugin.app, {
		title: "이미 만든 게시물이 있어요",
		desc: ["같은 원고 · 같은 채널 게시물이 있어요. 채널마다 어떻게 할지 골라 주세요.", ...notes].join("\n"),
		fields: conflicts.map((c) => ({
			key: c.target.id,
			label: `${c.target.label} — ${c.post.title}`,
			type: "select" as const,
			value: c.locked || c.edited ? "new" : "overwrite",
			options: [...(c.locked ? [] : [["overwrite", "덮어쓰기"] as [string, string]]), ["new", "새로 만들기"], ["skip", "취소 (이 채널은 그대로)"]],
		})),
		cta: "계속",
	});
}
