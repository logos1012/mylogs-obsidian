/**
 * 판매 스튜디오 화면 (05 Project Folders AGENTS 「6-3」, 설계: 그 프로젝트 `01 초안/판매 스튜디오 PRD.md`,
 * 시안 `99 작업실/30 실험/2026-12-02 판매 스튜디오 화면 시안.html`).
 *   보기: 카드(기본) · 단계별 · 칸반 · 소재 비교. 카드를 누르면 오른쪽에서 상품 상세가 열린다.
 *   단계 · 소재 이김/짐 · 중단은 사용자가 고른다(화면은 제안만).
 */

import { ItemView, Menu, Notice, TFile, type ViewStateResult, type WorkspaceLeaf } from "obsidian";
import type MyLogsPlugin from "../main.ts";
import { askForm } from "../ui/modals.ts";
import { chooseFiles, uploadFiles } from "../studio/media.ts";
import { addDays, CREATIVE_STATES, creativeStats, STAGES, staleWarning, STOPPED, suggestedStage, summary, totals, netProfit, unitMargin, won, type Creative, type CreativeState, type Product, type Stage } from "./model.ts";
import { createProduct, loadShop, memo, newCreative, productDir, putResult, setCreative, setFields, setStage, shopProjects, type ShopData, type ShopProject } from "./store.ts";
import { SHOP_CSS } from "./style.ts";

export const VIEW_TYPE_SHOP = "mylogs-shop-studio";
type ViewKind = "grid" | "rows" | "kanban" | "ab";
const VIEWS: [ViewKind, string][] = [["grid", "카드"], ["rows", "단계별"], ["kanban", "칸반"], ["ab", "소재 비교"]];
const STAGE_COLOR = ["#9aa0a6", "#8d7b5a", "#b07a2e", "#c46b3b", "#b94e8a", "#6a55e0", "#1f9d63", "#9a948a"];
const CREATIVE_CLS: Record<CreativeState, string> = { 기획: "plan", 제작: "make", 집행: "run", 이김: "win", 짐: "lose", 멈춤: "stop" };

function hueOf(s: string): number {
	let h = 0;
	for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) % 360;
	return h;
}

export class ShopStudioView extends ItemView {
	plugin: MyLogsPlugin;
	private projectPath = "";
	private d: ShopData | null = null;
	private view: ViewKind = "grid";
	private filter: Stage | null = null;
	private showStopped = false;
	private openPath: string | null = null;
	private busy = false;
	private styleEl: HTMLStyleElement | null = null;
	private timer: number | null = null;
	private goal: number | null = null;
	/** The detail panel lives on the leaf (not the scrolling content), so it stays in place. */
	private layer: HTMLElement | null = null;
	private drawerScroll = 0;

	constructor(leaf: WorkspaceLeaf, plugin: MyLogsPlugin) {
		super(leaf);
		this.plugin = plugin;
	}
	getViewType(): string {
		return VIEW_TYPE_SHOP;
	}
	/** 「플러그인 렌더 페이지 경로 복사」: 지금 그리는 파일 (src/rendered-path.ts). */
	renderedPaths(): string[] {
		return [this.openPath ?? this.projectPath];
	}

	getDisplayText(): string {
		return this.d ? `판매 스튜디오 · ${this.d.project.title}` : "판매 스튜디오";
	}
	getIcon(): string {
		return "store";
	}
	getState(): Record<string, unknown> {
		return { project: this.projectPath };
	}
	async setState(state: unknown, result: ViewStateResult): Promise<void> {
		const p = (state as { project?: string } | null)?.project;
		if (typeof p === "string" && p !== this.projectPath) {
			this.projectPath = p;
			this.openPath = null;
			await this.reload();
		}
		await super.setState(state, result);
	}

	async onOpen(): Promise<void> {
		this.styleEl = document.head.createEl("style", { attr: { id: "mylogs-shop-css" } });
		this.styleEl.textContent = SHOP_CSS;
		this.registerEvent(this.app.vault.on("modify", (f) => this.maybeReload(f.path)));
		this.registerEvent(this.app.vault.on("create", (f) => this.maybeReload(f.path)));
		this.registerEvent(this.app.vault.on("delete", (f) => this.maybeReload(f.path)));
		this.registerEvent(this.app.vault.on("rename", (f, old) => { this.maybeReload(f.path); this.maybeReload(old); }));
		this.registerDomEvent(document, "keydown", (e) => {
			if (e.key === "Escape" && this.openPath && this.containerEl.isShown()) {
				this.openPath = null;
				this.render();
			}
		});
		await this.reload();
	}

	async onClose(): Promise<void> {
		this.layer?.remove();
		this.styleEl?.remove();
		if (this.timer) window.clearTimeout(this.timer);
	}

	private maybeReload(path: string): void {
		if (!this.d || this.busy) return;
		if (!path.startsWith(productDir(this.d.project) + "/") && path !== this.d.project.path) return;
		if (this.timer) window.clearTimeout(this.timer);
		this.timer = window.setTimeout(() => {
			// Don't redraw under the user's typing.
			const a = document.activeElement;
			if (a && this.containerEl.contains(a) && a.matches("input, textarea")) return;
			void this.reload();
		}, 500);
	}

	private pickProject(): ShopProject | null {
		const all = shopProjects(this.app);
		return all.find((p) => p.path === this.projectPath) ?? all[0] ?? null;
	}

	private async reload(): Promise<void> {
		const project = this.pickProject();
		if (!project) {
			this.d = null;
			this.render();
			return;
		}
		this.projectPath = project.path;
		try {
			this.d = await loadShop(this.plugin, project);
			this.goal = await this.readGoal(project);
		} catch (e) {
			new Notice(`판매 스튜디오를 읽지 못했어요: ${(e as Error).message}`);
		}
		this.render();
	}

	/** The biggest 원 target among the hub's 성과 지표 (e.g. 한 달 순이익 1,000만 원). */
	private async readGoal(p: ShopProject): Promise<number | null> {
		const f = this.app.vault.getAbstractFileByPath(p.path);
		if (!(f instanceof TFile)) return null;
		const text = await this.app.vault.cachedRead(f);
		let best: number | null = null;
		for (const l of text.split(/\r?\n/)) {
			if (!/\(kind::\s*(성과|결과)\)/.test(l) || !/\(unit::\s*원\)/.test(l)) continue;
			const m = /\(target::\s*([\d,]+)\)/.exec(l);
			if (m) best = Math.max(best ?? 0, Number(m[1].replace(/,/g, "")));
		}
		return best;
	}

	private async run(fn: () => Promise<void>): Promise<void> {
		if (this.busy) return;
		this.busy = true;
		try {
			await fn();
		} catch (e) {
			new Notice((e as Error).message, 8000);
		} finally {
			this.busy = false;
		}
		await this.reload();
	}

	// ── render ──

	private render(): void {
		const root = this.contentEl;
		const old = this.layer?.querySelector(".mls-drawer");
		if (old) this.drawerScroll = old.scrollTop;
		this.layer?.remove();
		this.layer = null;
		root.empty();
		root.addClass("mls");
		const d = this.d;
		if (!d) {
			root.createDiv({ cls: "mls-empty", text: "판매 스튜디오를 열 프로젝트가 없어요. 프로젝트 허브 frontmatter에 `workspace: shop`을 적으면 열려요." });
			return;
		}
		const head = root.createDiv({ cls: "mls-head" });
		head.createEl("h1", { text: "판매 스튜디오" });
		const projects = shopProjects(this.app);
		const pj = head.createEl("button", { cls: "mls-proj", text: d.project.title + (projects.length > 1 ? " ▾" : ""), attr: { type: "button" } });
		pj.addEventListener("click", (e) => {
			const m = new Menu();
			for (const p of projects) m.addItem((i) => i.setTitle(p.title).setChecked(p.path === d.project.path).onClick(() => { this.projectPath = p.path; this.openPath = null; void this.reload(); this.app.workspace.requestSaveLayout(); }));
			m.addSeparator();
			m.addItem((i) => i.setTitle("프로젝트 허브 열기").setIcon("file-text").onClick(() => void this.openFile(d.project.path)));
			m.showAtMouseEvent(e);
		});
		head.createDiv({ cls: "mls-grow" });
		const seg = head.createDiv({ cls: "mls-seg" });
		for (const [v, label] of VIEWS) {
			const b = seg.createEl("button", { cls: this.view === v ? "is-on" : "", text: label, attr: { type: "button" } });
			b.addEventListener("click", () => { this.view = v; this.render(); });
		}
		const add = head.createEl("button", { cls: "mls-btn mod-cta", text: "＋ 상품", attr: { type: "button" } });
		add.addEventListener("click", () => void this.addProduct(d));

		this.renderSummary(root, d);
		if (this.view !== "ab") this.renderPipe(root, d);
		const board = root.createDiv({ cls: "mls-board" });
		if (this.view === "grid") this.renderGrid(board, d);
		else if (this.view === "rows") this.renderRows(board, d);
		else if (this.view === "kanban") this.renderKanban(board, d);
		else this.renderAb(board, d);

		const open = this.openPath ? d.products.find((p) => p.path === this.openPath) : null;
		if (open) {
			this.layer = this.containerEl.createDiv({ cls: "mls mls-layer" });
			this.renderDetail(this.layer, open, d);
			const dr = this.layer.querySelector(".mls-drawer");
			if (dr) dr.scrollTop = this.drawerScroll;
		} else this.drawerScroll = 0;
	}

	private renderSummary(root: HTMLElement, d: ShopData): void {
		const live = d.products.filter((p) => p.stage !== STOPPED);
		const weekStart = addDays(d.today, -((new Date(`${d.today}T00:00:00Z`).getUTCDay() + 6) % 7));
		const fresh = live.filter((p) => p.created && p.created >= weekStart).length;
		const running = live.reduce((a, p) => a + p.creatives.filter((c) => c.status === "집행" || c.status === "이김").length, 0);
		const stale = live.filter((p) => staleWarning(p, d.today)).length;
		const since = addDays(d.today, -29);
		const net30 = d.products.reduce((a, p) => {
			const t = totals(p.results, undefined, since);
			return t.buys || t.spend || t.revenue ? a + netProfit(p, t) : a;
		}, 0);
		const s = root.createDiv({ cls: "mls-sum" });
		const tile = (n: string | number, l: string, cls = "") => {
			const t = s.createDiv({ cls: `mls-tile ${cls}` });
			t.createDiv({ cls: "mls-n", text: String(n) });
			t.createDiv({ cls: "mls-l", text: l });
		};
		tile(live.length, "관리 중인 상품");
		tile(fresh, "이번 주 새 상품");
		tile(running, "광고 집행 중인 소재");
		tile(stale, `중단 검토 (${7}일 구매 0)`, stale ? "is-warn" : "");
		const g = s.createDiv({ cls: "mls-tile mls-goal" });
		const row = g.createDiv({ cls: "mls-goal-row" });
		row.createSpan({ cls: "mls-l", text: "최근 30일 순이익 (계산)" });
		if (this.goal) row.createSpan({ cls: "mls-l", text: `목표 ${won(this.goal)}` });
		g.createDiv({ cls: `mls-n${net30 < 0 ? " is-neg" : ""}`, text: won(net30) });
		if (this.goal) g.createDiv({ cls: "mls-bar" }).createEl("i").style.width = `${Math.max(0, Math.min(100, (net30 / this.goal) * 100))}%`;
	}

	private renderPipe(root: HTMLElement, d: ShopData): void {
		const el = root.createDiv({ cls: "mls-pipe" });
		STAGES.forEach((s, i) => {
			if (s === STOPPED) el.createSpan({ cls: "mls-sep" });
			else if (i) el.createSpan({ cls: "mls-arrow", text: "›" });
			const n = d.products.filter((p) => p.stage === s).length;
			const on = s === STOPPED ? this.showStopped : this.filter === s;
			const b = el.createEl("button", { cls: `mls-chip${on ? " is-on" : ""}${s === STOPPED && !this.showStopped ? " is-off" : ""}`, attr: { type: "button" } });
			b.createSpan({ cls: "mls-dot" }).style.background = STAGE_COLOR[i];
			b.appendText(`${s} `);
			b.createEl("b", { text: String(n) });
			b.addEventListener("click", () => {
				if (s === STOPPED) this.showStopped = !this.showStopped;
				else this.filter = this.filter === s ? null : s;
				this.render();
			});
		});
	}

	private visible(d: ShopData): Product[] {
		return d.products.filter((p) => (p.stage !== STOPPED || this.showStopped) && (this.filter === null || p.stage === this.filter));
	}

	private renderGrid(board: HTMLElement, d: ShopData): void {
		const list = this.visible(d).sort((a, b) => STAGES.indexOf(b.stage === STOPPED ? "후보" : b.stage) - STAGES.indexOf(a.stage === STOPPED ? "후보" : a.stage) || (b.updated ?? "").localeCompare(a.updated ?? ""));
		const grid = board.createDiv({ cls: "mls-grid" });
		for (const p of list) this.card(grid, p, d);
		this.addTile(grid, d);
		if (!d.products.length) board.createDiv({ cls: "mls-empty", text: `아직 상품이 없어요. 「＋ 상품」으로 첫 후보를 넣어요. 노트는 ${productDir(d.project)}에 생겨요.` });
	}

	private renderRows(board: HTMLElement, d: ShopData): void {
		const list = this.visible(d);
		const order: Stage[] = ["판매 중", "광고", "영상", "상세페이지", "기획", "소싱", "후보", ...(this.showStopped ? [STOPPED] : [])];
		for (const s of order) {
			const items = list.filter((p) => p.stage === s);
			if (!items.length && s !== "후보") continue;
			const sec = board.createDiv({ cls: "mls-stage" });
			const h = sec.createDiv({ cls: "mls-stage-h" });
			h.createSpan({ cls: "mls-dot" }).style.background = STAGE_COLOR[STAGES.indexOf(s)];
			h.appendText(s);
			h.createSpan({ cls: "mls-c", text: String(items.length) });
			const grid = sec.createDiv({ cls: "mls-grid" });
			for (const p of items) this.card(grid, p, d);
			if (s === "후보") this.addTile(grid, d);
		}
	}

	private renderKanban(board: HTMLElement, d: ShopData): void {
		const k = board.createDiv({ cls: "mls-kanban" });
		const cols = STAGES.filter((s) => s !== STOPPED || this.showStopped);
		for (const s of cols) {
			const col = k.createDiv({ cls: "mls-col" });
			const items = d.products.filter((p) => p.stage === s);
			const h = col.createDiv({ cls: "mls-stage-h" });
			h.createSpan({ cls: "mls-dot" }).style.background = STAGE_COLOR[STAGES.indexOf(s)];
			h.appendText(s);
			h.createSpan({ cls: "mls-c", text: String(items.length) });
			// Drop a card here to move it to this stage.
			col.addEventListener("dragover", (e) => { e.preventDefault(); col.addClass("is-drop"); });
			col.addEventListener("dragleave", () => col.removeClass("is-drop"));
			col.addEventListener("drop", (e) => {
				e.preventDefault();
				col.removeClass("is-drop");
				const path = e.dataTransfer?.getData("text/mls-product");
				const p = d.products.find((x) => x.path === path);
				if (p && p.stage !== s) void this.changeStage(p, s);
			});
			for (const p of items) {
				const c = this.card(col, p, d);
				c.draggable = true;
				c.addEventListener("dragstart", (e) => e.dataTransfer?.setData("text/mls-product", p.path));
			}
		}
	}

	private renderAb(board: HTMLElement, d: ShopData): void {
		const list = d.products.filter((p) => p.stage !== STOPPED && p.creatives.length > 0);
		if (!list.length) {
			board.createDiv({ cls: "mls-empty", text: "소재가 있는 상품이 아직 없어요. 상품 상세에서 「＋ 소재」로 A · B를 만들어요." });
			return;
		}
		const wrap = board.createDiv({ cls: "mls-ab-list" });
		for (const p of list) {
			const box = wrap.createDiv({ cls: "mls-ab" });
			box.addEventListener("click", () => { this.openPath = p.path; this.render(); });
			const who = box.createDiv({ cls: "mls-ab-who" });
			this.coverEl(who.createDiv({ cls: "mls-ab-mini" }), p, true);
			const t = who.createDiv();
			t.createEl("h3", { text: p.title });
			t.createDiv({ cls: "mls-muted", text: `${p.stage} · 소재 ${p.creatives.length}개` });
			const tbl = box.createDiv({ cls: "mls-ab-table" });
			const hdr = tbl.createDiv({ cls: "mls-ab-row is-h" });
			for (const x of ["", "각도", "클릭률", "구매 전환", "구매당 광고비", "구매", "상태"]) hdr.createSpan({ text: x });
			const st = creativeStats(p);
			const best = (k: "ctr" | "cvr" | "cpa", low = false) => {
				const vals = st.map((s) => s[k]).filter((v): v is number => v !== null);
				return vals.length > 1 ? (low ? Math.min(...vals) : Math.max(...vals)) : null;
			};
			const bc = best("ctr"), bv = best("cvr"), bp = best("cpa", true);
			const bb = st.length > 1 ? Math.max(...st.map((s) => s.totals.buys)) : null;
			p.creatives.forEach((c, i) => {
				const s = st[i];
				const r = tbl.createDiv({ cls: "mls-ab-row" });
				r.createSpan({ cls: `mls-key k-${CREATIVE_CLS[c.status]}`, text: c.key });
				r.createSpan({ text: c.angle || "—" });
				const cell = (v: number | null, b: number | null, fmt: (n: number) => string) => r.createEl("b", { cls: v !== null && v === b ? "is-best" : "", text: v === null ? "—" : fmt(v) });
				cell(s.ctr, bc, (n) => `${n.toFixed(1)}%`);
				cell(s.cvr, bv, (n) => `${n.toFixed(1)}%`);
				cell(s.cpa, bp, (n) => won(n));
				cell(s.totals.impressions ? s.totals.buys : null, bb, (n) => String(n));
				r.createSpan({ cls: `mls-st s-${CREATIVE_CLS[c.status]}`, text: c.status });
			});
		}
	}

	private addTile(grid: HTMLElement, d: ShopData): void {
		const b = grid.createEl("button", { cls: "mls-add", text: "＋ 후보 상품", attr: { type: "button" } });
		b.addEventListener("click", () => void this.addProduct(d));
	}

	/** A cover: the note's image (https · vault path · [[link]]) or a tinted block with the name. */
	private coverEl(el: HTMLElement, p: Product, mini = false): void {
		const src = this.coverSrc(p.cover);
		if (src) {
			el.createEl("img", { attr: { src, alt: "", loading: "lazy" } });
			return;
		}
		const h = hueOf(p.id || p.title);
		el.addClass("is-blank");
		el.style.background = `linear-gradient(135deg, hsl(${h} 45% 55%), hsl(${(h + 30) % 360} 55% 70%))`;
		if (!mini) el.createDiv({ cls: "mls-cover-name", text: p.title });
		else el.createDiv({ cls: "mls-cover-name", text: [...p.title][0] ?? "" });
	}

	private coverSrc(cover?: string): string | null {
		if (!cover) return null;
		if (/^https?:\/\//.test(cover)) return cover;
		const target = cover.replace(/^!?\[\[|\]\]$/g, "").split("|")[0];
		const f = this.app.metadataCache.getFirstLinkpathDest(target, this.d?.project.path ?? "") ?? this.app.vault.getAbstractFileByPath(target);
		return f instanceof TFile ? this.app.vault.getResourcePath(f) : null;
	}

	private card(parent: HTMLElement, p: Product, d: ShopData): HTMLElement {
		const i = STAGES.indexOf(p.stage);
		const c = parent.createDiv({ cls: `mls-card${p.stage === STOPPED ? " is-stopped" : ""}`, attr: { tabindex: "0", role: "button" } });
		const cov = c.createDiv({ cls: "mls-cover" });
		this.coverEl(cov, p);
		const isNew = p.stage === "후보" && p.created && p.created >= addDays(d.today, -6);
		const tag = cov.createSpan({ cls: "mls-tag", text: `${isNew ? "NEW · " : ""}${p.stage}` });
		tag.style.color = STAGE_COLOR[i];
		const media = cov.createDiv({ cls: "mls-media" });
		if (p.detailPage) media.createSpan({ text: "상세 ✓" });
		const vids = p.creatives.filter((x) => x.video).length;
		if (vids) media.createSpan({ text: `영상 ${vids}` });
		c.createEl("h3", { text: p.title });
		if (p.stage !== STOPPED) {
			const track = c.createDiv({ cls: "mls-track" });
			for (let k = 0; k < 7; k++) track.createEl("i", { cls: k < i ? "is-on" : k === i ? "is-cur" : "" });
		}
		if (p.creatives.length) {
			const crs = c.createDiv({ cls: "mls-crs" });
			for (const x of p.creatives) {
				const chip = crs.createSpan({ cls: `mls-cr c-${CREATIVE_CLS[x.status]}` });
				chip.createSpan({ cls: "mls-k", text: x.key });
				chip.appendText(x.status);
			}
		}
		const sug = suggestedStage(p);
		if (staleWarning(p, d.today)) c.createDiv({ cls: "mls-warn", text: "⚠ 7일 구매 0 — 소재를 바꿀지, 중단할지" });
		else if (p.stage === STOPPED) c.createDiv({ cls: "mls-next", text: `중단 · ${p.why ?? ""}` });
		else if (sug) c.createDiv({ cls: "mls-hint", text: `→ 「${sug}」으로 옮길까요?` });
		else if (p.memo.length) c.createDiv({ cls: "mls-next", text: p.memo[p.memo.length - 1].replace(/^\d{4}-\d{2}-\d{2}\s+—\s+/, "") });
		const s = summary(p);
		if (s.net !== null) {
			const m = c.createDiv({ cls: "mls-metrics" });
			const it = (label: string, v: string, cls = "") => { const e = m.createSpan(); e.appendText(`${label} `); e.createEl("b", { cls, text: v }); };
			it("구매", String(s.totals.buys));
			it("개당", s.perUnit === null ? "—" : `${s.perUnit >= 0 ? "+" : ""}${s.perUnit.toLocaleString("ko-KR")}`, s.perUnit === null ? "" : s.perUnit >= 0 ? "is-pos" : "is-neg");
			it("광고비", `${(s.totals.spend / 10000).toFixed(1)}만`);
		}
		const open = () => { this.openPath = p.path; this.render(); };
		c.addEventListener("click", open);
		c.addEventListener("keydown", (e) => { if (e.key === "Enter") open(); });
		return c;
	}

	// ── 상품 상세 ──

	private renderDetail(root: HTMLElement, p: Product, d: ShopData): void {
		const scrim = root.createDiv({ cls: "mls-scrim" });
		scrim.addEventListener("click", () => { this.openPath = null; this.render(); });
		const dr = root.createDiv({ cls: "mls-drawer" });
		const hero = dr.createDiv({ cls: "mls-hero" });
		this.coverEl(hero, p);
		const x = hero.createEl("button", { cls: "mls-x", text: "×", attr: { type: "button", "aria-label": "닫기" } });
		x.addEventListener("click", () => { this.openPath = null; this.render(); });
		const cov = hero.createEl("button", { cls: "mls-cover-up", text: "커버 바꾸기", attr: { type: "button" } });
		cov.addEventListener("click", () => void this.upload(p, (url) => setFields(this.plugin, p.path, { cover: url }, d.today), false));

		const body = dr.createDiv({ cls: "mls-dbody" });
		const t = body.createDiv({ cls: "mls-dtitle" });
		t.createEl("h2", { text: p.title });
		t.createSpan({ cls: "mls-pill", text: p.stage }).style.background = STAGE_COLOR[STAGES.indexOf(p.stage)];
		t.createDiv({ cls: "mls-grow" });
		const stageBtn = t.createEl("button", { cls: "mls-btn is-sm", text: "단계 바꾸기 ▾", attr: { type: "button" } });
		stageBtn.addEventListener("click", (e) => {
			const m = new Menu();
			for (const s of STAGES) m.addItem((i) => i.setTitle(s).setChecked(s === p.stage).onClick(() => void this.changeStage(p, s)));
			m.showAtMouseEvent(e);
		});
		if (p.stage === STOPPED) {
			const re = t.createEl("button", { cls: "mls-btn is-sm", text: "다시 시작", attr: { type: "button" } });
			re.addEventListener("click", () => void this.changeStage(p, "후보"));
		} else {
			const stop = t.createEl("button", { cls: "mls-btn is-sm is-bad", text: "중단", attr: { type: "button" } });
			stop.addEventListener("click", () => void this.changeStage(p, STOPPED));
		}
		const note = t.createEl("button", { cls: "mls-btn is-sm", text: "노트 열기", attr: { type: "button" } });
		note.addEventListener("click", () => void this.openFile(p.path));
		for (const issue of p.issues) body.createDiv({ cls: "mls-warnbox", text: issue });

		const sug = suggestedStage(p);
		if (sug) {
			const b = body.createDiv({ cls: "mls-suggest" });
			b.createSpan({ text: `소재 상태로 보면 「${sug}」 단계예요.` });
			const go = b.createEl("button", { cls: "mls-btn is-sm mod-cta", text: `「${sug}」로 옮기기`, attr: { type: "button" } });
			go.addEventListener("click", () => void this.changeStage(p, sug));
		}
		if (p.stage === STOPPED && p.why) body.createDiv({ cls: "mls-warnbox", text: `중단한 이유: ${p.why}` });

		this.flowSec(body, p);
		this.moneySec(body, p, d);
		this.creativeSec(body, p, d);
		this.linkSec(body, p, d);
		this.resultSec(body, p, d);
		this.memoSec(body, p, d);
	}

	private sec(body: HTMLElement, title: string): { box: HTMLElement; head: HTMLElement } {
		const box = body.createDiv({ cls: "mls-sec" });
		const head = box.createEl("h4");
		head.appendText(title);
		head.createSpan({ cls: "mls-grow" });
		return { box, head };
	}

	private flowSec(body: HTMLElement, p: Product): void {
		const { box, head } = this.sec(body, "단계와 소재");
		head.createSpan({ cls: "mls-muted", text: "영상부터 소재가 갈라져요" });
		const flow = box.createDiv({ cls: "mls-flow" });
		const at = STAGES.indexOf(p.stage);
		const step = (label: string, idx: number) => {
			const done = p.stage !== STOPPED && idx < at, cur = idx === at;
			const s = flow.createDiv({ cls: `mls-step${done ? " is-done" : ""}${cur ? " is-cur" : ""}` });
			s.createSpan({ cls: "mls-o", text: done ? "✓" : "" });
			s.appendText(label);
		};
		["후보", "소싱", "기획", "상세페이지"].forEach((s, i) => step(s, i));
		const vidIdx = at === 5 ? 5 : 4;
		step("영상 · 광고", vidIdx);
		const br = flow.createDiv({ cls: "mls-branch" });
		if (!p.creatives.length) br.createDiv({ cls: "mls-muted", text: "영상 단계에서 소재 A · B를 만들어요" });
		for (const c of p.creatives) {
			const l = br.createDiv({ cls: `mls-lane l-${CREATIVE_CLS[c.status]}` });
			l.createEl("b", { text: c.key });
			l.createSpan({ text: c.angle || "—" });
			l.createSpan({ cls: "mls-ln" });
			l.createSpan({ cls: `mls-st s-${CREATIVE_CLS[c.status]}`, text: c.status });
		}
		step("판매 중", 6);
	}

	private moneySec(body: HTMLElement, p: Product, d: ShopData): void {
		const { box } = this.sec(body, "돈");
		const grid = box.createDiv({ cls: "mls-money" });
		const input = (label: string, key: "cost" | "price" | "shipping", v?: number) => {
			const m = grid.createDiv({ cls: "mls-m" });
			m.createDiv({ cls: "mls-l", text: label });
			const inp = m.createEl("input", { cls: "mls-m-in", attr: { type: "text", inputmode: "numeric", placeholder: "적기" } });
			inp.value = v === undefined ? "" : v.toLocaleString("ko-KR");
			const save = () => {
				const raw = inp.value.replace(/[,\s원]/g, "");
				if (raw === (v === undefined ? "" : String(v))) return;
				if (raw && !/^\d+$/.test(raw)) { new Notice("숫자만 적어 주세요."); return; }
				void this.run(() => setFields(this.plugin, p.path, { [key]: raw ? Number(raw) : null }, d.today));
			};
			inp.addEventListener("blur", save);
			inp.addEventListener("keydown", (e) => { if (e.key === "Enter") inp.blur(); });
		};
		input("원가 (도매)", "cost", p.cost);
		input("판매가", "price", p.price);
		input("배송비", "shipping", p.shipping);
		const s = summary(p);
		const m1 = grid.createDiv({ cls: "mls-m" });
		m1.createDiv({ cls: "mls-l", text: "개당 마진 (광고비 전)" });
		m1.createDiv({ cls: "mls-v", text: won(unitMargin(p)) });
		const m2 = grid.createDiv({ cls: `mls-m ${s.perUnit === null ? "" : s.perUnit >= 0 ? "is-hi" : "is-lo"}` });
		m2.createDiv({ cls: "mls-l", text: "개당 순이익 (실제)" });
		m2.createDiv({ cls: "mls-v", text: won(s.perUnit) });
		const calc = box.createDiv({ cls: "mls-calc" });
		calc.appendText("순이익 = 매출 − 원가 − 배송비 − 광고비 − 부가세(매출의 10/110) − PG 수수료(3.3%).");
		if (s.net !== null) calc.appendText(` 누적: 매출 ${won(s.totals.revenue)} · 광고비 ${won(s.totals.spend)} · 구매 ${s.totals.buys} · 순이익 ${won(s.net)}`);
	}

	private creativeSec(body: HTMLElement, p: Product, d: ShopData): void {
		const { box, head } = this.sec(body, "소재 (A/B)");
		const add = head.createEl("button", { cls: "mls-btn is-sm", text: "＋ 소재", attr: { type: "button" } });
		add.addEventListener("click", () => void this.addCreative(p, d));
		if (!p.creatives.length) {
			box.createDiv({ cls: "mls-muted", text: "아직 소재가 없어요. 「＋ 소재」로 A부터 만들어요 — 각도(어떤 문제 · 후킹으로 파는지) 한 줄이면 돼요." });
			return;
		}
		const st = creativeStats(p);
		const vs = box.createDiv({ cls: "mls-vs" });
		p.creatives.forEach((c, i) => this.creativeCard(vs, p, c, st[i], d));
	}

	private creativeCard(vs: HTMLElement, p: Product, c: Creative, s: ReturnType<typeof creativeStats>[number], d: ShopData): void {
		const card = vs.createDiv({ cls: `mls-vcard v-${CREATIVE_CLS[c.status]}` });
		const thumb = card.createDiv({ cls: "mls-vthumb" });
		thumb.createSpan({ cls: "mls-vlbl", text: `소재 ${c.key}` });
		if (c.video) {
			const v = thumb.createEl("video", { attr: { src: c.video, preload: "metadata", controls: "", playsinline: "" } });
			v.muted = true;
		} else {
			const up = thumb.createEl("button", { cls: "mls-btn is-sm", text: "영상 올리기 (S3)", attr: { type: "button" } });
			up.addEventListener("click", () => void this.upload(p, (url) => setCreative(this.plugin, p.path, c.key, "video", url, d.today), true));
		}
		const b = card.createDiv({ cls: "mls-vbody" });
		b.createDiv({ cls: "mls-angle", text: c.angle || "(각도 없음)" });
		const stBtn = b.createEl("button", { cls: `mls-st s-${CREATIVE_CLS[c.status]} is-btn`, text: `${c.status} ▾`, attr: { type: "button" } });
		stBtn.addEventListener("click", (e) => {
			const m = new Menu();
			for (const x of CREATIVE_STATES) m.addItem((i) => i.setTitle(x).setChecked(x === c.status).onClick(() => void this.run(() => setCreative(this.plugin, p.path, c.key, "status", x, d.today))));
			m.addSeparator();
			m.addItem((i) => i.setTitle("영상 주소 고치기").setIcon("link").onClick(() => void this.askUrl(p, c, "video", d)));
			m.addItem((i) => i.setTitle("광고 주소 고치기").setIcon("link").onClick(() => void this.askUrl(p, c, "ad", d)));
			m.showAtMouseEvent(e);
		});
		const kv = b.createDiv({ cls: "mls-kv" });
		const t = s.totals;
		if (t.impressions || t.spend) {
			const row = (k: string, v: string, bar?: [number, string]) => {
				kv.createSpan({ text: k });
				kv.createEl("b", { text: v });
				if (bar) {
					const hb = kv.createDiv({ cls: "mls-hbar" });
					const i = hb.createEl("i");
					i.style.width = `${Math.max(0, Math.min(100, bar[0]))}%`;
					i.style.background = bar[1];
				}
			};
			row("노출", t.impressions.toLocaleString("ko-KR"));
			row("클릭률", s.ctr === null ? "—" : `${s.ctr.toFixed(1)}%`, s.ctr === null ? undefined : [s.ctr * 40, "var(--color-blue)"]);
			row("구매 전환", s.cvr === null ? "—" : `${s.cvr.toFixed(1)}%`, s.cvr === null ? undefined : [s.cvr * 18, "var(--color-green)"]);
			row("광고비", won(t.spend));
			row("구매 · 매출", `${t.buys}건 · ${won(t.revenue)}`);
			row("구매당 광고비", won(s.cpa));
		} else kv.createSpan({ cls: "mls-muted", text: "아직 성과가 없어요" });
		const acts = b.createDiv({ cls: "mls-vacts" });
		const act = (label: string, to: CreativeState, cls = "") => {
			const x = acts.createEl("button", { cls: `mls-btn is-sm ${cls}`, text: label, attr: { type: "button" } });
			x.addEventListener("click", () => void this.run(() => setCreative(this.plugin, p.path, c.key, "status", to, d.today)));
		};
		if (c.status === "집행") { act("이김", "이김", "is-good"); act("짐", "짐", "is-bad"); act("멈춤", "멈춤"); }
		else if (c.status === "기획") act("제작 시작", "제작");
		else if (c.status === "제작") act("광고 시작", "집행", "mod-cta");
		else act("다시 집행", "집행");
		if (c.ad) {
			const a = acts.createEl("a", { cls: "mls-link-sm", text: "광고 ↗", attr: { href: c.ad } });
			a.setAttr("target", "_blank");
		}
	}

	private linkSec(body: HTMLElement, p: Product, d: ShopData): void {
		const { box } = this.sec(body, "자료");
		const grid = box.createDiv({ cls: "mls-links" });
		const field = (label: string, key: "detail_page" | "supplier" | "supplier_url", v?: string, url = true) => {
			const r = grid.createDiv({ cls: "mls-linkrow" });
			r.createSpan({ cls: "mls-l", text: label });
			const inp = r.createEl("input", { attr: { type: "text", placeholder: url ? "https://…" : "이름" } });
			inp.value = v ?? "";
			inp.addEventListener("blur", () => {
				const nv = inp.value.trim();
				if (nv === (v ?? "")) return;
				if (url && nv && !/^https?:\/\//.test(nv)) { new Notice("https:// 로 시작하는 주소를 적어 주세요."); return; }
				void this.run(() => setFields(this.plugin, p.path, { [key]: nv || null }, d.today));
			});
			inp.addEventListener("keydown", (e) => { if (e.key === "Enter") inp.blur(); });
			if (url && v) {
				const a = r.createEl("a", { cls: "mls-link-sm", text: "열기 ↗", attr: { href: v } });
				a.setAttr("target", "_blank");
			}
		};
		field("게시한 상세페이지", "detail_page", p.detailPage);
		field("도매처", "supplier", p.supplier, false);
		field("도매처 상품 주소", "supplier_url", p.supplierUrl);
	}

	private resultSec(body: HTMLElement, p: Product, d: ShopData): void {
		const { box, head } = this.sec(body, "성과 기록");
		head.createSpan({ cls: "mls-muted", text: "aside로 읽어 오기는 루미에게 「성과 읽어 와」" });
		const add = head.createEl("button", { cls: "mls-btn is-sm", text: "＋ 줄", attr: { type: "button" } });
		add.addEventListener("click", () => void this.addResult(p, d));
		if (!p.results.length) {
			box.createDiv({ cls: "mls-muted", text: "아직 기록이 없어요. 한 줄 = 그날 · 그 소재의 값(누적 아님)." });
			return;
		}
		const tbl = box.createEl("table", { cls: "mls-table" });
		const hr = tbl.createEl("tr");
		for (const h of ["날짜", "소재", "노출", "클릭", "광고비", "구매", "매출", "출처"]) hr.createEl("th", { text: h });
		for (const r of [...p.results].sort((a, b) => b.date.localeCompare(a.date) || a.creative.localeCompare(b.creative))) {
			const tr = tbl.createEl("tr");
			tr.createEl("td", { text: r.date });
			tr.createEl("td", { text: r.creative });
			for (const n of [r.impressions, r.clicks, r.spend, r.buys, r.revenue]) tr.createEl("td", { text: n.toLocaleString("ko-KR") });
			tr.createEl("td", { cls: "mls-src", text: r.source });
		}
	}

	private memoSec(body: HTMLElement, p: Product, d: ShopData): void {
		const { box } = this.sec(body, "메모");
		if (p.plan.length) {
			const pl = box.createDiv({ cls: "mls-plan" });
			pl.createDiv({ cls: "mls-l", text: "기획" });
			const ul = pl.createEl("ul");
			for (const x of p.plan) ul.createEl("li", { text: x });
		}
		const ul = box.createEl("ul", { cls: "mls-memo" });
		for (const m of [...p.memo].reverse()) ul.createEl("li", { text: m });
		const inp = box.createEl("input", { cls: "mls-memo-in", attr: { type: "text", placeholder: "메모 한 줄 (Enter)" } });
		inp.addEventListener("keydown", (e) => {
			if (e.key !== "Enter" || e.isComposing || !inp.value.trim()) return;
			const v = inp.value.trim();
			inp.value = "";
			void this.run(() => memo(this.plugin, p.path, v, d.today));
		});
	}

	// ── actions ──

	private async changeStage(p: Product, s: Stage): Promise<void> {
		let why: string | undefined;
		if (s === STOPPED) {
			const r = await askForm(this.app, { title: `「${p.title}」 중단`, desc: "중단한 이유를 한 줄 남겨요. 노트는 지우지 않고, 보드에서는 접어 둬요.", fields: [{ key: "why", label: "이유", type: "text", value: "", placeholder: "예: 광고 7일 구매 0" }], cta: "중단", validate: (v) => (v.why ? [] : ["이유를 적어 주세요."]) });
			if (!r) return;
			why = r.why;
		}
		await this.run(() => setStage(this.plugin, p.path, s, why, this.d?.today));
	}

	private async addProduct(d: ShopData): Promise<void> {
		const r = await askForm(this.app, { title: "＋ 상품", desc: `「후보」로 넣어요. 노트는 ${productDir(d.project)}/{이름}.md에 생겨요.`, fields: [{ key: "title", label: "상품 이름", type: "text", value: "", placeholder: "예: 미니 북트럭" }], cta: "넣기", validate: (v) => (v.title ? [] : ["이름을 적어 주세요."]) });
		if (!r) return;
		await this.run(async () => {
			const path = await createProduct(this.plugin, d.project, r.title, d.today);
			this.openPath = path;
		});
	}

	private async addCreative(p: Product, d: ShopData): Promise<void> {
		const r = await askForm(this.app, { title: `＋ 소재 · ${p.title}`, desc: "이 소재가 어떤 문제 · 후킹 각도로 파는지 한 줄이면 돼요. 상태는 「기획」으로 시작해요.", fields: [{ key: "angle", label: "각도", type: "text", value: "", placeholder: "예: 손목 통증 각도" }], cta: "만들기" });
		if (!r) return;
		await this.run(async () => {
			const key = await newCreative(this.plugin, p, r.angle, d.today);
			new Notice(`소재 ${key}를 만들었어요.`);
		});
	}

	private async askUrl(p: Product, c: Creative, field: "video" | "ad", d: ShopData): Promise<void> {
		const r = await askForm(this.app, { title: `소재 ${c.key} ${field === "video" ? "영상" : "광고"} 주소`, fields: [{ key: "url", label: "주소", type: "text", value: (field === "video" ? c.video : c.ad) ?? "", placeholder: "https://… (비우면 지워요)" }], validate: (v) => (!v.url || /^https?:\/\//.test(v.url) ? [] : ["https:// 로 시작하는 주소를 적어 주세요."]) });
		if (!r) return;
		await this.run(() => setCreative(this.plugin, p.path, c.key, field, r.url || null, d.today));
	}

	private async addResult(p: Product, d: ShopData): Promise<void> {
		if (!p.creatives.length) { new Notice("먼저 소재를 만들어 주세요."); return; }
		const r = await askForm(this.app, {
			title: `성과 한 줄 · ${p.title}`,
			desc: "그날 · 그 소재의 값이에요(누적 아님). 같은 날짜 · 소재 줄이 있으면 바꿔요.",
			fields: [
				{ key: "date", label: "날짜", type: "date", value: d.today },
				{ key: "creative", label: "소재", type: "select", value: p.creatives[0].key, options: p.creatives.map((c) => [c.key, `${c.key} ${c.angle}`] as [string, string]) },
				{ key: "impressions", label: "노출", type: "text", value: "" },
				{ key: "clicks", label: "클릭", type: "text", value: "" },
				{ key: "spend", label: "광고비(원)", type: "text", value: "" },
				{ key: "buys", label: "구매", type: "text", value: "" },
				{ key: "revenue", label: "매출(원)", type: "text", value: "" },
				{ key: "source", label: "출처", type: "text", value: `직접 입력 ${d.today}` },
			],
			cta: "넣기",
			validate: (v) => ["impressions", "clicks", "spend", "buys", "revenue"].filter((k) => v[k] && !/^[\d,]+$/.test(v[k])).map((k) => `${k}는 숫자로 적어 주세요.`),
		});
		if (!r) return;
		const n = (k: string) => Number((r[k] || "0").replace(/,/g, ""));
		await this.run(() => putResult(this.plugin, p.path, { date: r.date, creative: r.creative, impressions: n("impressions"), clicks: n("clicks"), spend: n("spend"), buys: n("buys"), revenue: n("revenue"), source: r.source || "직접 입력" }, d.today));
	}

	private async upload(p: Product, save: (url: string) => Promise<void>, video: boolean): Promise<void> {
		const files = await chooseFiles(false);
		if (!files.length) return;
		if (video && !files[0].type.startsWith("video/")) { new Notice("영상 파일을 골라 주세요."); return; }
		if (!video && !files[0].type.startsWith("image/")) { new Notice("이미지 파일을 골라 주세요."); return; }
		const notice = new Notice("올리는 중…", 0);
		try {
			const [url] = await uploadFiles(this.plugin, files, (m) => notice.setMessage(m || "올렸어요"));
			if (url) await this.run(() => save(url));
		} finally {
			notice.hide();
		}
	}

	private async openFile(path: string): Promise<void> {
		const f = this.app.vault.getAbstractFileByPath(path);
		if (f instanceof TFile) await this.app.workspace.getLeaf("tab").openFile(f);
	}
}

export async function activateShop(plugin: MyLogsPlugin, projectPath?: string, from?: WorkspaceLeaf): Promise<void> {
	const ws = plugin.app.workspace;
	let leaf = ws.getLeavesOfType(VIEW_TYPE_SHOP)[0];
	if (!leaf) leaf = from ?? ws.getLeaf("tab");
	await leaf.setViewState({ type: VIEW_TYPE_SHOP, active: true, state: projectPath ? { project: projectPath } : {} });
	await ws.revealLeaf(leaf);
}
