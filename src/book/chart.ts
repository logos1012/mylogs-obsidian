/**
 * 도표 — what the 「책 쓰기」 view calls: the button, the side panel's state and putting a chart on the
 * paper. One search and one chart at a time per view; both stay while other sides are shown.
 */

import { Notice } from "obsidian";
import type MyLogsPlugin from "../main.ts";
import { ampText } from "../studio/amp-ai.ts";
import { runAside } from "../study/research.ts";
import {
	addChartRecord, captionOf, type ChartData, type ChartRecord, cleanSourceUrl, type Draft, draftFromRecord, filledRows, findChartRecord, type Finding, mergeFindings, newId, parseValue, PASSAGE_MAX, pointsOf, removeFinding, shownFindings, sourceProblem, starFinding, yearOf,
} from "./chart-model.ts";
import { type ChartDrawDeps, ChartFlow, ChartSearch, type SearchDeps } from "./chart-flow.ts";
import { type ChartActions, renderChart } from "./chart-panel.ts";
import { SEARCH_MINUTES } from "./chart-search.ts";
import { readChartData, updateChartData } from "./chart-store.ts";
import { creditNote } from "./illust-model.ts";
import { renderPlace } from "./illust-panel.ts";
import { type Anchor, subjectAt, subjectOfLine } from "./illust-place.ts";
import { readSettings } from "./illust-store.ts";
import type { Figure } from "./model.ts";
import { type BookSide, desktop, fetchPicture, folderOf, insertPicture, loadPrivate, nameOf, type Pin, placeAt, placeAtCursor, placeView, scrollToPlace } from "./side-shared.ts";
import { today } from "./store.ts";

const MOBILE = "도표의 자료 찾기와 그리기는 데스크톱 앱에서만 할 수 있어요.";

export class BookChart {
	private flow: ChartFlow<Pin> | null = null;
	private search: ChartSearch | null = null;
	/** The data note of the book on screen. */
	private data: { project: string; value: ChartData | null; error: string } | null = null;
	/** Findings arrived while the side was not on screen. */
	private unseen = false;
	private note = "";
	private clock: number | null = null;
	private placeEl: HTMLElement | null = null;
	private scrolled = { page: "", top: 0 };
	private shot: { bytes: ArrayBuffer; url: string } | null = null;
	private disposed = false;

	constructor(
		private readonly plugin: MyLogsPlugin,
		private readonly side: BookSide,
	) {}

	/** Something runs or waits to be looked at (the mark on the toolbar button). */
	get pending(): boolean {
		return !!this.flow?.pending || !!this.search?.waiting || this.unseen;
	}

	dispose(): void {
		this.disposed = true;
		this.stopClock();
		const flow = this.flow;
		this.flow = null;
		this.search?.stop();
		flow?.stop();
		this.freeShot();
	}

	// ─────────── 여는 곳 ───────────

	button(): void {
		if (this.side.shown()) return this.side.toggle();
		if (!desktop(this.plugin)) return void new Notice(MOBILE);
		const f = this.flow;
		if (!f || f.untouched || (f.project !== this.side.project() && !f.pending && !f.draft)) this.startAtCursor();
		void this.reload();
		this.side.show();
	}

	/** 「도표로 바꾸기」, only over a picture that has a chart record. */
	figureTools(bar: HTMLElement, el: HTMLElement, f: Figure): void {
		if (!f.target.startsWith("s3://") || !desktop(this.plugin)) return;
		const folder = folderOf(this.side.project());
		void readChartData(this.plugin.app, folder).then(
			(d) => {
				if (!findChartRecord(d, f.target)) return;
				bar.createEl("button", { text: "도표로 바꾸기", attr: { type: "button" } }).addEventListener("click", () => void this.fromFigure(el).catch((e: Error) => new Notice(e.message, 8000)));
			},
			() => undefined,
		);
	}

	private async fromFigure(el: HTMLElement): Promise<void> {
		const view = this.side.editor()?.view;
		if (!view || !el.isConnected) return;
		if (this.side.locked()) return void new Notice("먼저 위에서 어느 글을 남길지 골라 주세요.");
		if (this.flow?.pending) {
			new Notice("먼저 지금 도표를 넣거나 버려 주세요.");
			return this.side.show();
		}
		const pos = view.posAtDOM(el);
		const at = subjectOfLine(view.state, pos);
		if (!at) return;
		const flow = this.start(at.anchor, view.state.doc.lineAt(pos).from, at.subject);
		if (!flow) return;
		const made = findChartRecord(await readChartData(this.plugin.app, folderOf(flow.project)), at.target);
		if (!made || this.flow !== flow) return;
		flow.draft = draftFromRecord(made);
		flow.page = "data";
		this.side.show();
	}

	private start(anchor: Anchor, pos: number, passage: string): ChartFlow<Pin> | null {
		const place = placeAt(this.side, anchor, pos);
		if (!place) return null;
		const short = [...passage].length > PASSAGE_MAX ? `${[...passage].slice(0, PASSAGE_MAX).join("")}…` : passage;
		const flow: ChartFlow<Pin> = new ChartFlow<Pin>(this.side.project(), place, short, () => this.flow === flow && this.side.redraw());
		this.flow?.stop();
		this.flow = flow;
		this.freeShot();
		this.note = "";
		return flow;
	}

	private startAtCursor(): void {
		const state = this.side.editor()?.view?.state;
		if (!state || this.flow?.pending) return;
		const { subject, anchor } = subjectAt(state);
		this.start(anchor, state.doc.line(anchor.line + 1).from, subject);
	}

	// ─────────── 자료 ───────────

	private setData(project: string, value: ChartData | null, error = ""): void {
		if (this.side.project() !== project) return;
		const before = JSON.stringify(this.data);
		this.data = { project, value, error };
		if (JSON.stringify(this.data) !== before && !this.disposed) this.side.redraw();
	}

	/** Read the note again: the other Mac may have written it. */
	private async reload(): Promise<void> {
		const project = this.side.project();
		if (!project) return;
		try {
			this.setData(project, await readChartData(this.plugin.app, folderOf(project)));
		} catch (e) {
			this.setData(project, null, e instanceof Error ? e.message : String(e));
		}
	}

	private async update(project: string, change: (d: ChartData) => ChartData): Promise<ChartData> {
		const next = await updateChartData(this.plugin.app, folderOf(project), change);
		this.setData(project, next);
		return next;
	}

	private edit(project: string, change: (d: ChartData) => ChartData): void {
		void this.update(project, change).catch((e: Error) => new Notice(e.message, 8000));
	}

	private searchDeps(project: string): SearchDeps {
		return {
			aside: async (prompt, signal) => {
				const node = await import("../study/aside-node.ts");
				const exe = await node.findAside();
				if (!exe) throw new Error("aside CLI를 찾지 못했어요. Aside 설정에서 CLI를 설치해 주세요.");
				if (signal.aborted) return "";
				return (await runAside(prompt, node.nodeRunner, { exe, minutes: SEARCH_MINUTES, account: this.plugin.settings.asideAccount, signal })).answer;
			},
			read: () => readChartData(this.plugin.app, folderOf(project)),
			update: (change) => this.update(project, change),
		};
	}

	private startSearch(flow: ChartFlow<Pin>, more: boolean): void {
		if (this.search?.waiting) return void new Notice("지금 찾는 중이에요. 끝나거나 멈춘 뒤에 다시 해 주세요.");
		const job: ChartSearch = new ChartSearch(flow.project, () => this.search === job && !this.disposed && this.side.redraw());
		this.search = job;
		const extra = more ? flow.extra.trim() : "";
		const ask = { passage: flow.passage, wish: flow.wish.trim(), region: flow.region, years: flow.years, extra, asked: more ? flow.asked : [] };
		const stamp = { found: today(), topic: flow.wish.trim(), chapter: nameOf(flow.place.path) };
		void job.start(ask, more ? { thread: flow.found } : null, stamp, this.searchDeps(flow.project)).then((ok) => {
			if (this.disposed) return;
			if (!ok) {
				if (job.problem && !this.side.shown()) new Notice(job.problem, 8000);
				return;
			}
			flow.found.push(...job.result!.added.map((f) => f.id));
			if (extra) {
				flow.asked.push(extra);
				if (flow.extra.trim() === extra) flow.extra = "";
			}
			if (!this.side.shown()) {
				this.unseen = true;
				new Notice(`도표 자료 찾기가 끝났어요. ${job.result!.note}`, 8000);
			}
			this.side.redraw();
		});
	}

	// ─────────── 옆 칸 ───────────

	private stopClock(): void {
		if (this.clock !== null) window.clearInterval(this.clock);
		this.clock = null;
	}

	private freeShot(): void {
		if (this.shot) URL.revokeObjectURL(this.shot.url);
		this.shot = null;
	}

	render(el: HTMLElement, sideHead: (title: string) => HTMLElement): void {
		this.stopClock();
		this.placeEl = null;
		this.unseen = false;
		// a search can end while the writer types in the panel: keep the box and the cursor
		const doc = el.ownerDocument;
		const active = doc.activeElement as HTMLInputElement | null;
		const kept = active && el.contains(active) ? { label: active.getAttribute("aria-label"), from: active.selectionStart, to: active.selectionEnd } : null;
		el.empty();
		const head = sideHead("");
		head.prepend(head.createSpan({ cls: "bk-illust-title", text: "도표" }));
		const box = el.createDiv({ cls: "bk-illust bk-chart" });
		const project = this.side.project();
		const data = this.data?.project === project ? this.data : null;
		if (!data) void this.reload();

		const flow = this.flow;
		if (!desktop(this.plugin)) box.createEl("p", { cls: "bk-illust-muted", text: MOBILE });
		else if (!flow) this.renderIdle(box);
		else if (flow.project !== project) {
			box.createEl("p", { cls: "bk-illust-muted", text: `「${nameOf(flow.project)}」에서 만들던 도표가 있어요. 그 책을 열면 이어서 할 수 있어요.` });
			box.createEl("button", { text: "버리기", attr: { type: "button" } }).addEventListener("click", () => {
				this.flow?.stop();
				this.flow = null;
				this.side.redraw();
			});
		} else {
			const search = this.search?.project === project ? this.search : null;
			renderChart(box, head, { app: this.plugin.app, flow, search, findings: data?.value ? shownFindings(data.value) : null, broken: data?.error ?? "", a: this.actions(flow) });
			this.placeEl = box.querySelector<HTMLElement>(".bk-illust-place");
		}
		if (box.querySelector("[data-since]"))
			this.clock = window.setInterval(() => box.querySelectorAll<HTMLElement>("[data-since]").forEach((t) => t.setText(`${Math.round((Date.now() - Number(t.dataset.since)) / 1000)}초`)), 1000);

		const page = `${flow?.page ?? ""}${flow?.waiting ?? ""}`;
		if (this.scrolled.page === page) box.scrollTop = this.scrolled.top;
		else this.scrolled = { page, top: 0 };
		box.addEventListener("scroll", () => (this.scrolled = { page, top: box.scrollTop }));
		if (kept?.label) {
			const again = box.querySelector<HTMLInputElement>(`[aria-label="${CSS.escape(kept.label)}"]`);
			again?.focus({ preventScroll: true });
			if (again && kept.from !== null && kept.from !== undefined) again.setSelectionRange(kept.from, kept.to);
		}
	}

	/** The paper changed or the cursor moved: only the line about the place (and 넣기) follows. */
	follow(): void {
		const flow = this.flow;
		if (!flow || !this.placeEl?.isConnected) return;
		const a = this.actions(flow);
		renderPlace(this.placeEl, a);
		const insert = this.placeEl.parentElement?.querySelector<HTMLButtonElement>(".bk-illust-foot button.mod-cta");
		if (insert && flow.page === "result" && !flow.waiting && !flow.unfetched) insert.disabled = !a.placeView().ok;
	}

	private renderIdle(box: HTMLElement): void {
		if (this.note) box.createEl("p", { cls: "bk-illust-muted", text: this.note, attr: { role: "status" } });
		box.createEl("p", { cls: "bk-illust-muted", text: "커서가 있는 문단이나 고른 글에 넣을 통계와 도표를 만들어요." });
		const start = box.createDiv({ cls: "bk-illust-foot" }).createEl("button", { text: "이 문단으로 시작", cls: "mod-cta", attr: { type: "button" } });
		start.addEventListener("mousedown", (e) => e.preventDefault());
		start.addEventListener("click", () => {
			if (this.side.locked()) return void new Notice("먼저 위에서 어느 글을 남길지 골라 주세요.");
			this.startAtCursor();
			this.side.redraw();
		});
	}

	private preview(flow: ChartFlow<Pin>): string {
		const pic = flow.result!.picture;
		if (this.shot?.bytes !== pic.bytes) {
			this.freeShot();
			this.shot = { bytes: pic.bytes, url: URL.createObjectURL(new Blob([pic.bytes], { type: pic.type })) };
		}
		return this.shot.url;
	}

	private drawDeps(folder: string): ChartDrawDeps {
		return {
			settings: () => readSettings(this.plugin.app, folder),
			render: async (input, accent) => (await import("./chart-raster.ts")).drawPng(activeDocument, input, accent),
			generate: async (settings, prompt, chart, signal) => {
				const { generateImage } = await import("./illust-draw.ts");
				return generateImage(this.plugin.settings.higgsfieldPath, settings, prompt, signal, { load: loadPrivate(this.plugin), lead: [chart] });
			},
			download: fetchPicture,
		};
	}

	private actions(flow: ChartFlow<Pin>): ChartActions {
		/** Failures show in the panel; when it is not on screen, also as a notice. */
		const told = (ok: boolean) => {
			if (!ok && flow.problem && !this.side.shown()) new Notice(flow.problem, 8000);
			return ok && this.flow === flow;
		};
		const drawn = (ok: boolean) => {
			if (told(ok) && !this.side.shown()) new Notice("도표를 다 그렸어요. 「도표」를 눌러 확인해 주세요.", 8000);
		};
		const deps = () => this.drawDeps(folderOf(flow.project));
		return {
			search: (more) => this.startSearch(flow, more),
			stopSearch: () => this.search?.stop(),
			useAccount: (account) => {
				this.plugin.settings.asideAccount = account;
				void this.plugin.saveSettings().then(() => this.startSearch(flow, !!flow.extra.trim()));
			},
			choose: (f) => {
				try {
					flow.choose(f);
				} catch (e) {
					new Notice((e as Error).message);
				}
			},
			star: (f) => this.edit(flow.project, (d) => starFinding(d, f.id, !f.starred)),
			remove: (f) => this.edit(flow.project, (d) => removeFinding(d, f.id)),
			addManual: () => {
				const blank = { label: "", value: "", unit: "" };
				flow.manual ??= { findingId: "", claim: "", asOf: "", quote: "", base: [], title: "", takeaway: "", chart: "bar", rows: [{ ...blank }, { ...blank }, { ...blank }], unit: "", highlight: -2, source: { name: "", url: "", publisher: "", year: "", own: true } };
				flow.go("manual");
			},
			saveManual: () => void this.saveManual(flow),
			tidy: () => void flow.tidy((prompt, o) => ampText(this.plugin, prompt, o)).then(told),
			draw: (how) => void flow.draw(how, deps()).then(drawn),
			fetch: () => void flow.fetch(fetchPicture).then(drawn),
			insert: () => void flow.run("insert", () => this.insert(flow)).then(told),
			restart: () => {
				if (this.side.locked()) return void new Notice("먼저 위에서 어느 글을 남길지 골라 주세요.");
				if (flow.pending) return void new Notice("먼저 지금 도표를 넣거나 버려 주세요.");
				this.startAtCursor();
				this.side.redraw();
			},
			retarget: () => {
				const place = placeAtCursor(this.side);
				if (!place) return;
				flow.place = place;
				flow.problem = "";
				this.side.redraw();
			},
			showPlace: () => scrollToPlace(this.side, flow.place),
			placeView: () => placeView(this.side, flow.place),
			preview: () => this.preview(flow),
			cost: () =>
				readSettings(this.plugin.app, folderOf(flow.project)).then(
					(s) => creditNote(s.model),
					(e: Error) => e.message,
				),
		};
	}

	private async saveManual(flow: ChartFlow<Pin>): Promise<void> {
		const d: Draft | null = flow.manual;
		if (!d) return;
		const rows = filledRows(d);
		const why = !rows.length ? "표에 숫자를 한 줄 이상 적어 주세요." : rows.some((r) => !r.label.trim() || parseValue(r.value) === null) ? "이름과 숫자를 확인해 주세요." : !d.claim.trim() ? "무엇을 말하는 자료인지 한 문장 적어 주세요." : sourceProblem(d.source);
		if (why) return void new Notice(why);
		const source = { ...d.source, name: d.source.name.trim() || "직접 조사", url: cleanSourceUrl(d.source.url), year: yearOf(d.source.year) };
		const finding: Finding = { id: newId(), claim: d.claim.trim(), data: pointsOf(d), asOf: d.asOf.trim(), source, published: source.year, quote: d.quote.trim(), confidence: "", starred: false, found: today(), topic: flow.wish.trim(), chapter: nameOf(flow.place.path) };
		try {
			await this.update(flow.project, (x) => mergeFindings(x, [finding]).data);
		} catch (e) {
			return void new Notice((e as Error).message, 8000);
		}
		if (flow.manual !== d) return;
		flow.manual = null;
		flow.found.push(finding.id);
		flow.go("find");
	}

	// ─────────── 넣기 ───────────

	private async insert(flow: ChartFlow<Pin>): Promise<boolean> {
		const r = flow.result;
		if (!r) return false;
		const d = r.made;
		const why = sourceProblem(d.source);
		if (why) throw new Error(why);
		const link = await insertPicture(this.side, flow, r.picture, "chart", captionOf(d), () => !this.disposed && this.flow === flow);
		if (!link) return false;
		const record: ChartRecord = {
			kind: "chart", link, chart: d.chart, rows: pointsOf(d), base: d.base, findingId: d.findingId, claim: d.claim, unit: d.unit.trim(), title: d.title.trim(), takeaway: d.takeaway.trim(), highlight: d.highlight,
			source: { ...d.source, url: cleanSourceUrl(d.source.url) }, how: r.how, model: r.model, date: today(),
		};
		this.flow = null;
		this.freeShot();
		this.note = "원고에 넣었어요.";
		this.side.redraw();
		this.side.uncover();
		await this.update(flow.project, (x) => addChartRecord(x, record)).catch((e: Error) => new Notice(`도표는 넣었어요. 데이터는 남기지 못했어요: ${e.message}`, 8000));
		return true;
	}
}
