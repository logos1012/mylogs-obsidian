/** 도표 — the right side of 「책 쓰기」: what to show, the findings, the table and the drawn chart. */

import { type App, setIcon } from "obsidian";
import {
	captionOf, CHART_KINDS, type ChartKind, checkNumbers, type Draft, draftProblems, type DrawnBy, type Finding, filledRows, formatValue, highlightOf, mixedUnits, pointsOf, REDRAW_WARNING, sourceLine, sourceProblem,
} from "./chart-model.ts";
import type { ChartFlow, ChartSearch, ChartWaiting } from "./chart-flow.ts";
import { area, backButton, button, LargePicture, type PlaceView, renderPlace } from "./illust-panel.ts";

export interface ChartActions {
	search(more: boolean): void;
	stopSearch(): void;
	/** Keep this Aside account in the settings and search again. */
	useAccount(account: string): void;
	choose(f: Finding): void;
	star(f: Finding): void;
	remove(f: Finding): void;
	addManual(): void;
	saveManual(): void;
	tidy(): void;
	draw(how: DrawnBy): void;
	fetch(): void;
	insert(): void;
	restart(): void;
	retarget(): void;
	showPlace(): void;
	placeView(): PlaceView;
	preview(): string;
	/** What one redraw costs. */
	cost(): Promise<string>;
}

export interface ChartPanel {
	app: App;
	flow: ChartFlow<unknown>;
	/** The search of this book, running or just done. */
	search: ChartSearch | null;
	/** Null while loading. */
	findings: Finding[] | null;
	/** Why the data note could not be read. */
	broken: string;
	a: ChartActions;
}

const muted = (el: HTMLElement, text: string) => el.createEl("p", { cls: "bk-illust-muted", text });
const warn = (el: HTMLElement, text: string) => el.createEl("p", { cls: "bk-illust-warn", text });
const foot = (el: HTMLElement) => el.createDiv({ cls: "bk-illust-foot" });

function input(el: HTMLElement, label: string, value: string, changed: (v: string) => void, placeholder = "", aria = label): HTMLInputElement {
	if (label) el.createEl("label", { text: label });
	const i = el.createEl("input", { attr: { type: "text", "aria-label": aria, placeholder } });
	i.value = value;
	i.addEventListener("input", () => changed(i.value));
	return i;
}

/** A spinner with the seconds gone; the view's one clock updates `[data-since]`. */
function waitingRow(el: HTMLElement, text: string, since: number): void {
	const row = el.createDiv({ cls: "bk-illust-wait", attr: { role: "status" } });
	row.createDiv({ cls: "bk-illust-spin" });
	row.createSpan({ text });
	row.createSpan({ cls: "bk-illust-muted", text: `${Math.round((Date.now() - since) / 1000)}초`, attr: { "data-since": String(since) } });
}

const WAITING: Record<ChartWaiting, string> = { tidy: "표를 다듬는 중이에요.", draw: "그리는 중이에요.", fetch: "그림을 받는 중이에요.", insert: "원고에 넣는 중이에요." };

export function renderChart(box: HTMLElement, head: HTMLElement, p: ChartPanel): void {
	const { flow, a } = p;
	renderPlace(box.createDiv({ cls: "bk-illust-place" }), a);
	if (p.broken) warn(box, p.broken);
	if (flow.waiting) {
		waitingRow(box, WAITING[flow.waiting], flow.since);
		if (flow.waiting === "draw") muted(box, "그동안 글을 계속 써도 돼요. 힉스필드 그림은 멈춰도 크레딧이 빠질 수 있어요.");
		if (flow.waiting !== "insert") button(foot(box), "멈추기", () => flow.stop());
		return;
	}
	if (flow.problem) warn(box, flow.problem).setAttr("role", "alert");
	if (flow.unfetched) {
		muted(box, "그림은 그렸는데 아직 받아 오지 못했어요.");
		const row = foot(box);
		button(row, "버리기", () => flow.discard());
		button(row, "다시 받기", () => a.fetch(), true);
		return;
	}
	if (flow.page === "result" && flow.result) renderResult(box, p);
	else if (flow.page === "data" && flow.draft) {
		backButton(head, "자료로", () => flow.go("find"));
		renderData(box, p, flow.draft);
	} else if (flow.page === "manual" && flow.manual) {
		backButton(head, "자료로", () => flow.go("find"));
		renderManual(box, p, flow.manual);
	} else renderFind(box, p);
}

// ───────────────────────── 1, 2. 무엇을 보여 줄까, 자료 찾기 ─────────────────────────

function renderFind(el: HTMLElement, p: ChartPanel): void {
	const { flow, search, a } = p;
	const passage = area(el, "대목", flow.passage, flow.wide ? 12 : 2, (v) => (flow.passage = v), "도표가 들어갈 글");
	const more = button(foot(el), flow.wide ? "접기" : "펼치기", () => {
		flow.wide = !flow.wide;
		passage.rows = flow.wide ? 12 : 2;
		more.setText(flow.wide ? "접기" : "펼치기");
	});
	input(el, "무엇을 보여 줄까", flow.wish, (v) => (flow.wish = v), "예: 국가기술자격 응시자가 늘고 있다");
	const hints = el.createDiv({ cls: "bk-chart-pair" });
	input(hints.createDiv(), "나라나 지역", flow.region, (v) => (flow.region = v), "예: 한국");
	input(hints.createDiv(), "연도", flow.years, (v) => (flow.years = v), "예: 2020~2025");

	const running = !!search?.waiting;
	if (running) {
		waitingRow(el, "Aside가 자료를 찾는 중이에요.", search!.since);
		muted(el, "몇 분 걸려요. 그동안 글을 계속 써도 돼요.");
		button(foot(el), "멈추기", () => a.stopSearch());
	} else button(foot(el), "찾기", () => a.search(false), true);

	if (search?.problem) {
		warn(el, search.problem).setAttr("role", "alert");
		const account = search.account;
		if (account) button(foot(el), `「${account}」 계정으로 정하고 다시 찾기`, () => a.useAccount(account));
		if (search.raw) {
			const d = el.createEl("details", { cls: "bk-chart-raw" });
			d.createEl("summary", { text: "Aside 답 원문 보기" });
			d.createEl("pre", { text: search.raw });
		}
	}
	if (search?.result?.note) muted(el, search.result.note).setAttr("role", "status");

	const list = p.findings;
	const top = el.createDiv({ cls: "bk-chart-head" });
	top.createEl("label", { text: list?.length ? `찾아 둔 자료 ${list.length}건` : "찾아 둔 자료" });
	button(top, "직접 적기", () => a.addManual()).disabled = !list;
	if (!list) {
		if (!p.broken) muted(el, "불러오는 중");
	} else if (!list.length) muted(el, "아직 없어요. 찾거나 직접 적어 주세요.");
	else for (const f of list) card(el, f, p, !!search?.result?.added.some((x) => x.id === f.id));

	if (list?.length) {
		input(el, "더 찾기", flow.extra, (v) => (flow.extra = v), "예: 더 최근 것으로, 한국 것만, 다른 기관 자료로");
		button(foot(el), "더 찾기", () => a.search(true)).disabled = running;
	}
	muted(el, "대목과 바람은 Aside(웹 검색)와 내 AI로 보내요. 그림은 힉스필드로 그릴 때만 Higgsfield로 보내요.");
	const row = foot(el);
	button(row, "처음부터", () => a.restart()).title = "커서가 있는 문단으로 다시 시작해요";
	row.createDiv({ cls: "bk-illust-gap" });
	if (flow.draft) button(row, "표 보기", () => flow.go("data"));
	if (flow.result) button(row, "그린 도표 보기", () => flow.go("result"));
}

function card(el: HTMLElement, f: Finding, p: ChartPanel, fresh: boolean): void {
	const c = el.createDiv({ cls: fresh ? "bk-chart-card is-new" : "bk-chart-card" });
	const top = c.createDiv({ cls: "bk-chart-claim" });
	top.createSpan({ text: f.claim || f.topic });
	const star = top.createEl("button", { cls: f.starred ? "clickable-icon is-on" : "clickable-icon", attr: { type: "button", "aria-label": f.starred ? "별 빼기" : "별 달기" } });
	setIcon(star, "star");
	star.addEventListener("click", () => p.a.star(f));

	const table = c.createEl("table");
	for (const point of f.data.slice(0, 6)) {
		const tr = table.createEl("tr");
		tr.createEl("td", { text: point.label });
		tr.createEl("td", { text: formatValue(point.value, point.unit) });
	}
	if (f.data.length > 6) muted(c, `외 ${f.data.length - 6}줄`);
	muted(c, [sourceLine(f.source), f.asOf && `기준 ${f.asOf}`].filter(Boolean).join(". "));
	if (f.source.url) c.createEl("a", { cls: "external-link", text: "출처 열기", href: f.source.url, attr: { target: "_blank", rel: "noopener", title: f.source.url } });
	else if (!f.source.own) warn(c, "출처 주소가 없어요.");
	if (f.quote || f.confidence) {
		const d = c.createEl("details");
		d.createEl("summary", { text: "원문 보기" });
		if (f.quote) d.createEl("blockquote", { text: f.quote });
		if (f.confidence) muted(d, f.confidence);
	}
	muted(c, [f.found && `${f.found}에 ${f.source.own ? "적음" : "찾음"}`, f.chapter].filter(Boolean).join(", "));
	const row = foot(c);
	button(row, "빼기", () => p.a.remove(f));
	row.createDiv({ cls: "bk-illust-gap" });
	button(row, "이 자료로", () => p.a.choose(f), true);
}

// ───────────────────────── 3. 데이터 다듬기 ─────────────────────────

/** Labels, values and (when they differ) units. Returns where each row's remark goes. */
function rowsEditor(el: HTMLElement, d: Draft, changed: () => void, redraw: () => void): HTMLElement[] {
	const mixed = mixedUnits(d);
	// the one unit field stands for every row: rows left with a unit of their own show it here
	if (!mixed) input(el, "단위", d.unit || (d.rows.find((r) => r.unit.trim())?.unit ?? ""), (v) => ((d.unit = v), d.rows.forEach((r) => (r.unit = v)), changed()), "예: 명, %, 억 원");
	el.createEl("label", { text: "표" });
	const marks: HTMLElement[] = [];
	d.rows.forEach((r, i) => {
		const row = el.createDiv({ cls: mixed ? "bk-chart-row is-mixed" : "bk-chart-row" });
		input(row, "", r.label, (v) => ((r.label = v), changed()), "이름", `${i + 1}번째 이름`);
		input(row, "", r.value, (v) => ((r.value = v), changed()), "값", `${i + 1}번째 값`).inputMode = "decimal";
		if (mixed) input(row, "", r.unit, (v) => ((r.unit = v), changed()), "단위", `${i + 1}번째 단위`);
		const x = row.createEl("button", { cls: "clickable-icon", attr: { type: "button", "aria-label": `${i + 1}번째 줄 빼기` } });
		setIcon(x, "x");
		x.addEventListener("click", () => {
			d.rows.splice(i, 1);
			d.highlight = -2;
			redraw();
		});
		marks.push(el.createEl("p", { cls: "bk-illust-warn bk-chart-mark" }));
	});
	button(foot(el), "줄 더하기", () => {
		d.rows.push({ label: "", value: "", unit: "" });
		redraw();
	});
	return marks;
}

function sourceFields(el: HTMLElement, d: Draft, changed: () => void): void {
	const s = d.source;
	input(el, "출처 이름", s.name, (v) => ((s.name = v), changed()), "예: 국가기술자격 통계연보");
	input(el, "출처 주소", s.url, (v) => ((s.url = v.trim()), changed()), "https://");
	const pair = el.createDiv({ cls: "bk-chart-pair" });
	input(pair.createDiv(), "낸 곳", s.publisher, (v) => ((s.publisher = v), changed()));
	input(pair.createDiv(), "발행 연도", s.year, (v) => ((s.year = v.trim()), changed()));
	const own = el.createEl("label", { cls: "bk-chart-check" });
	const box = own.createEl("input", { attr: { type: "checkbox" } });
	box.checked = s.own;
	own.appendText("내 자료, 직접 조사");
	box.addEventListener("change", () => ((s.own = box.checked), changed()));
}

function renderData(el: HTMLElement, p: ChartPanel, d: Draft): void {
	const { flow, a } = p;
	let update = () => {};
	const changed = () => update();
	input(el, "제목", d.title, (v) => ((d.title = v), changed()));
	input(el, "한 줄 요약 (안 적어도 돼요)", d.takeaway, (v) => ((d.takeaway = v), changed()));
	el.createEl("label", { text: "모양" });
	const kind = el.createEl("select", { cls: "dropdown", attr: { "aria-label": "모양" } });
	for (const [value, text] of CHART_KINDS) kind.createEl("option", { value, text });
	kind.value = d.chart;
	kind.addEventListener("change", () => ((d.chart = kind.value as ChartKind), changed()));

	const marks = rowsEditor(el, d, changed, () => flow.go("data"));

	el.createEl("label", { text: "강조할 줄" });
	const mark = el.createEl("select", { cls: "dropdown", attr: { "aria-label": "강조할 줄" } });
	mark.createEl("option", { value: "-2", text: "알아서" });
	mark.createEl("option", { value: "-1", text: "없음" });
	pointsOf(d).forEach((r, i) => mark.createEl("option", { value: String(i), text: r.label || `${i + 1}번째` }));
	mark.value = String(d.highlight === -2 ? -2 : highlightOf(d));
	mark.addEventListener("change", () => (d.highlight = Number(mark.value)));

	sourceFields(el, d, changed);
	const preview = muted(el, "");
	const notes = el.createDiv({ cls: "bk-chart-notes", attr: { role: "status" } });

	const tidy = foot(el);
	if (flow.before) button(tidy, "다듬기 전으로", () => flow.restore());
	button(tidy, "AI로 다듬기", () => a.tidy()).title = "이름을 줄이고 순서와 모양, 제목을 제안해요. 숫자는 바꾸지 않아요";
	const main = foot(el);
	const code = button(main, "코드로 그리기", () => a.draw("code"), true);
	code.title = "표의 숫자 그대로 그려요. 무료";
	muted(el, REDRAW_WARNING);
	const cost = muted(el, "");
	const paid = button(foot(el), "힉스필드로 그리기", () => a.draw("higgsfield"));
	void a.cost().then((text) => cost.setText(text));
	if (flow.result) button(foot(el), "그린 도표 보기", () => flow.go("result"));

	update = () => {
		const { errors, warnings } = draftProblems(d);
		const missing = sourceProblem(d.source);
		const check = checkNumbers(d);
		marks.forEach((m, i) => {
			m.setText(check.rows[i] ?? "");
			m.toggle(!!check.rows[i]);
		});
		notes.empty();
		for (const text of [...errors, missing].filter(Boolean)) warn(notes, text);
		for (const text of [...check.notes, ...warnings]) warn(notes, text).addClass("is-soft");
		preview.setText(sourceLine(d.source));
		code.disabled = paid.disabled = !!errors.length || !!missing;
	};
	update();
}

function renderManual(el: HTMLElement, p: ChartPanel, d: Draft): void {
	const { flow, a } = p;
	muted(el, "내 조사 결과나 이미 가진 자료를 적어 두면 찾은 자료처럼 쓸 수 있어요.");
	area(el, "무엇을 말하는 자료인가", d.claim, 2, (v) => (d.claim = v), "한 문장");
	rowsEditor(el, d, () => {}, () => flow.go("manual"));
	input(el, "기준 기간", d.asOf, (v) => (d.asOf = v), "예: 2025년 말");
	sourceFields(el, d, () => {});
	area(el, "원문 (안 적어도 돼요)", d.quote, 2, (v) => (d.quote = v));
	button(foot(el), "자료 저장", () => a.saveManual(), true).disabled = !p.findings;
}

// ───────────────────────── 4, 5. 그리기와 넣기 ─────────────────────────

function renderResult(el: HTMLElement, p: ChartPanel): void {
	const { flow, a } = p;
	const r = flow.result!;
	const src = a.preview();
	const img = el.createEl("img", { cls: "bk-illust-preview", attr: { src, alt: captionOf(r.made), title: "눌러서 크게 보기" } });
	img.addEventListener("click", () => new LargePicture(p.app, src, "그린 도표").open());
	muted(el, `설명글: ${captionOf(r.made)}`);
	if (r.how === "higgsfield") {
		warn(el, REDRAW_WARNING);
		const table = el.createEl("table", { cls: "bk-chart-check-table" });
		for (const point of pointsOf(r.made)) {
			const tr = table.createEl("tr");
			tr.createEl("td", { text: point.label });
			tr.createEl("td", { text: formatValue(point.value, point.unit) });
		}
	}
	if (r.plain) muted(el, "손글씨 글꼴을 불러오지 못해 기본 글꼴로 그렸어요. 인터넷에 연결하고 다시 그리면 손글씨가 돼요.");
	const check = checkNumbers(r.made);
	if (check.rows.some(Boolean) || check.notes.length) warn(el, "표에 자료와 다른 곳이 있어요. 「데이터 고치기」에서 확인해 주세요.");
	if (flow.draft && JSON.stringify([filledRows(flow.draft), flow.draft.title, flow.draft.takeaway, flow.draft.chart, flow.draft.source]) !== JSON.stringify([filledRows(r.made), r.made.title, r.made.takeaway, r.made.chart, r.made.source]))
		warn(el, "그린 뒤에 표를 고쳤어요. 「다시 그리기」를 눌러야 그림에 반영돼요.");

	button(foot(el), "원고에 넣기", () => a.insert(), true).disabled = !a.placeView().ok;
	const row = foot(el);
	button(row, "버리기", () => flow.discard());
	row.createDiv({ cls: "bk-illust-gap" });
	button(row, "데이터 고치기", () => flow.go("data"));
	const again = button(row, "다시 그리기", () => a.draw(r.how));
	if (r.how === "higgsfield") again.title = "한 장 더 그려요. 크레딧이 또 들어요";
}
