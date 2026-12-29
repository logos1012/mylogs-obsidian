/**
 * 도표 — one chart being made, and the search for its numbers. Both live in the view, not in the
 * panel: closing it, switching sides or chapters loses nothing. The outside calls (Aside, the AI
 * engine, the drawing, Higgsfield) are injected (pure, unit-tested).
 */

import {
	accentOf, applyTidy, type ChartData, copyDraft, type Draft, draftFrom, draftProblems, type DrawnBy, type Finding, hasPrivate, highlightOf, mergeFindings, pointsOf, redrawPrompt, sourceLine, sourceProblem, TIDY_SYSTEM, tidyRequest,
} from "./chart-model.ts";
import { parseSearchAnswer, type SearchAsk, searchPrompt, type Stamp } from "./chart-search.ts";
import { type ChartInput, type Scene, textsOf } from "./chart-svg.ts";
import type { Place } from "./illust-flow.ts";
import { type ArtSettings, ASPECTS, withoutAddresses } from "./illust-model.ts";
import { type Picture, PRIVATE_WARNING } from "./illust-session.ts";
import { SideJob } from "./side-job.ts";

export interface SearchDeps {
	/** Run the brief through Aside and give back what it said. */
	aside(prompt: string, signal: AbortSignal): Promise<string>;
	read(): Promise<ChartData>;
	update(change: (d: ChartData) => ChartData): Promise<ChartData>;
}

export interface SearchResult {
	added: Finding[];
	/** What to tell the writer about this run. */
	note: string;
}

export class ChartSearch extends SideJob<"search"> {
	readonly project: string;
	result: SearchResult | null = null;
	/** An answer that could not be read, so it is not lost. Memory only. */
	raw = "";
	/** The account Aside named when it would not run. */
	account: string | null = null;

	constructor(project: string, changed: () => void) {
		super(changed);
		this.project = project;
	}

	protected override failed(e: unknown): void {
		super.failed(e);
		this.problem = withoutAddresses(this.problem);
		const suggested = (e as { suggested?: unknown })?.suggested;
		if (typeof suggested === "string" && suggested) this.account = suggested;
	}

	/** `more` passes what was found before, so Aside looks for something else or better. */
	start(ask: Omit<SearchAsk, "earlier">, more: { thread: string[] } | null, stamp: Stamp, deps: SearchDeps): Promise<boolean> {
		return this.run("search", async (signal) => {
			if (!ask.wish.trim()) throw new Error("무엇을 보여 줄지 한 줄 적어 주세요.");
			if (hasPrivate(ask.passage, ask.wish, ask.region, ask.years, ask.extra, ...ask.asked)) throw new Error(PRIVATE_WARNING);
			this.result = null;
			this.raw = "";
			this.account = null;
			// read first: a note that cannot be read stops here, not after minutes of searching
			const all = (await deps.read()).findings;
			let earlier: Finding[] = [];
			if (more) {
				const mine = all.filter((f) => more.thread.includes(f.id) || f.topic === ask.wish.trim());
				earlier = mine.length ? mine : all;
			}
			const answer = await deps.aside(searchPrompt({ ...ask, earlier }), signal);
			if (signal.aborted) return false;
			let got;
			try {
				got = parseSearchAnswer(answer, stamp);
			} catch (e) {
				this.raw = answer.slice(0, 6000);
				throw e;
			}
			let added: Finding[] = [];
			if (got.findings.length) {
				await deps
					.update((d) => {
						const m = mergeFindings(d, got.findings);
						added = m.added;
						return m.data;
					})
					.catch((e: unknown) => {
						this.raw = answer.slice(0, 6000);
						throw e;
					});
			}
			const why = !got.findings.length ? got.none || "믿을 만한 자료를 찾지 못했어요." : !added.length ? "이미 있는 자료만 나왔어요." : "";
			this.result = { added, note: [added.length ? `자료 ${added.length}건을 더했어요.` : why, got.dropped ? `숫자나 출처가 없는 ${got.dropped}건은 뺐어요.` : ""].filter(Boolean).join(" ") };
			return true;
		});
	}
}

export type ChartPage = "find" | "data" | "result" | "manual";
export type ChartWaiting = "tidy" | "draw" | "fetch" | "insert";

export interface Made {
	picture: Picture;
	how: DrawnBy;
	model: string;
	/** The table the picture was drawn from. */
	made: Draft;
	/** Drawn without the handwriting font. */
	plain: boolean;
}

export interface ChartDrawDeps {
	settings(): Promise<ArtSettings>;
	render(input: ChartInput, accent: string): Promise<{ picture: Picture; scene: Scene; plain: boolean }>;
	/** One paid job with the code-drawn chart as the first reference; resolves a temporary address. */
	generate(settings: ArtSettings, prompt: string, chart: Picture, signal: AbortSignal): Promise<string>;
	download(url: string): Promise<Picture>;
}

export const chartInput = (d: Draft): ChartInput => ({ chart: d.chart, title: d.title.trim(), takeaway: d.takeaway.trim(), rows: pointsOf(d), highlight: highlightOf(d), source: sourceLine(d.source) });

/** The offered picture shape closest to the chart's. */
export function nearestAspect(width: number, height: number): string {
	const want = Math.log(width / height);
	const far = (a: string) => {
		const [w, h] = a.split(":").map(Number);
		return Math.abs(Math.log(w / h) - want);
	};
	return ASPECTS.reduce((best, [a]) => (far(a) < far(best) ? a : best), ASPECTS[0][0]);
}

export class ChartFlow<Pin = unknown> extends SideJob<ChartWaiting> {
	page: ChartPage = "find";
	readonly project: string;
	place: Place<Pin>;
	passage: string;
	wish = "";
	region = "";
	years = "";
	/** 「더 찾기」 as typed, and what was asked before. */
	extra = "";
	asked: string[] = [];
	/** Ids found from this passage. */
	found: string[] = [];
	wide = false;
	draft: Draft | null = null;
	/** The table as it was before the AI tidied it. */
	before: Draft | null = null;
	/** A finding being typed by hand. */
	manual: Draft | null = null;
	result: Made | null = null;
	/** A paid result that could not be fetched yet. Memory only. */
	private address: (Omit<Made, "picture" | "how"> & { url: string }) | null = null;
	sent: { bytes: ArrayBuffer; link: string } | null = null;
	private readonly seed: string;

	constructor(project: string, place: Place<Pin>, passage: string, changed: () => void) {
		super(changed);
		this.project = project;
		this.place = place;
		this.passage = passage;
		this.seed = passage;
	}

	protected override failed(e: unknown): void {
		super.failed(e);
		this.problem = withoutAddresses(this.problem);
	}

	get unfetched(): boolean {
		return !!this.address;
	}
	/** Something runs or a paid or drawn result waits. */
	get pending(): boolean {
		return !!this.waiting || !!this.result || this.unfetched;
	}
	get untouched(): boolean {
		return !this.pending && !this.draft && !this.manual && !this.found.length && !this.wish && !this.region && !this.years && !this.extra && this.passage === this.seed;
	}

	go(page: ChartPage): void {
		this.page = page;
		this.problem = "";
		this.changed();
	}

	/** Step 3 with a finding. */
	choose(f: Finding): void {
		if (this.pending) throw new Error("먼저 지금 도표를 넣거나 버려 주세요.");
		this.draft = draftFrom(f);
		this.before = null;
		this.go("data");
	}

	tidy(ask: (prompt: string, o: { instructions: string; signal: AbortSignal }) => Promise<string>): Promise<boolean> {
		return this.run("tidy", async (signal) => {
			const d = this.draft;
			if (!d) return false;
			if (hasPrivate(this.wish, d.title, d.claim, d.quote, ...d.rows.map((r) => r.label))) throw new Error(PRIVATE_WARNING);
			const answer = await ask(tidyRequest(d, this.wish), { instructions: TIDY_SYSTEM, signal });
			if (signal.aborted || this.draft !== d) return false;
			this.draft = applyTidy(d, answer);
			this.before = copyDraft(d);
			return true;
		});
	}

	restore(): void {
		if (!this.before) return;
		this.draft = this.before;
		this.before = null;
		this.changed();
	}

	draw(how: DrawnBy, deps: ChartDrawDeps): Promise<boolean> {
		return this.run("draw", async (signal) => {
			if (!this.draft) return false;
			const made = copyDraft(this.draft);
			const why = draftProblems(made).errors[0] || sourceProblem(made.source);
			if (why) throw new Error(why);
			if (how === "higgsfield" && hasPrivate(made.title, made.takeaway, made.source.name, made.source.publisher, ...made.rows.map((r) => r.label))) throw new Error(PRIVATE_WARNING);
			const settings = await deps.settings();
			const accent = accentOf(settings);
			const code = await deps.render(chartInput(made), accent);
			if (signal.aborted) return false;
			if (how === "code") {
				this.address = null;
				this.arrived({ picture: code.picture, how, model: "", made, plain: code.plain });
				return true;
			}
			const s = { ...settings, aspect: nearestAspect(code.scene.width, code.scene.height) };
			const url = await deps.generate(s, redrawPrompt(textsOf(code.scene), accent, s), code.picture, signal);
			if (signal.aborted) return false;
			this.address = { url, made, model: s.model, plain: false };
			return this.receive(deps.download, signal);
		});
	}

	/** Fetch the paid result again: no second job. */
	fetch(download: ChartDrawDeps["download"]): Promise<boolean> {
		return this.run("fetch", (signal) => this.receive(download, signal));
	}

	private async receive(download: ChartDrawDeps["download"], signal: AbortSignal): Promise<boolean> {
		const a = this.address;
		if (!a) return false;
		const picture = await download(a.url);
		if (signal.aborted) return false;
		this.address = null;
		this.arrived({ picture, how: "higgsfield", model: a.model, made: a.made, plain: a.plain });
		return true;
	}

	private arrived(made: Made): void {
		this.result = made;
		this.page = "result";
	}

	/** 「버리기」: the only way a result is dropped. */
	discard(): void {
		// a redraw that could not be fetched: only that one goes
		if (this.address && this.result) {
			this.address = null;
			return this.go("result");
		}
		this.address = null;
		this.result = null;
		this.sent = null;
		this.go(this.draft ? "data" : "find");
	}
}
