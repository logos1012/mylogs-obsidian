import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	accentOf, addChartRecord, applyTidy, captionOf, type ChartData, type ChartRecord, checkNumbers, cleanSourceUrl, DEFAULT_ACCENT, type Draft, draftFrom, draftFromRecord, draftProblems, emptyData, findChartRecord, type Finding, formatNumber, formatValue,
	hasPrivate, highlightOf, kindFor, MAX_CHART_RECORDS, MAX_FINDINGS, mergeFindings, parseChartData, parseValue, redrawPrompt, removeFinding, serialiseChartData, shownFindings, sourceLine, sourceProblem, starFinding, tidyRequest,
} from "../src/book/chart-model.ts";
import { parseSearchAnswer, searchPrompt } from "../src/book/chart-search.ts";
import { buildChart, type ChartInput, emWidth, fitText, HEIGHT, type Ink, paint, textsOf, toSvg, WIDTH, wrap } from "../src/book/chart-svg.ts";
import { type ChartDrawDeps, ChartFlow, ChartSearch, nearestAspect, type SearchDeps } from "../src/book/chart-flow.ts";
import { generateImage } from "../src/book/illust-draw.ts";
import { defaultSettings } from "../src/book/illust-model.ts";
import { placePicture, subjectOfLine } from "../src/book/illust-place.ts";
import { bookState, fileText } from "../src/book/state.ts";
import { AsideAccountError, runAside, type Runner } from "../src/study/research.ts";

const LINK = "s3://b/private/projects/a/book/chart.png";
const source = { name: "국가기술자격 통계연보", url: "https://example.go.kr/stat?year=2025", publisher: "한국산업인력공단", year: "2025", own: false };
const finding = (over: Partial<Finding> = {}): Finding => ({
	id: "f1", claim: "응시자가 2023년 300만 명에서 2024년 320만 명으로 늘었다", data: [{ label: "2023년", value: 3000000, unit: "명" }, { label: "2024년", value: 3200000, unit: "명" }], asOf: "2023~2024", source: { ...source }, published: "2025-03", quote: "2024년 응시자 3,200,000명", confidence: "공식 통계", starred: false, found: "2026-12-29", topic: "응시자가 늘고 있다", chapter: "1장", ...over,
});
const draft = (): Draft => draftFrom(finding());
const input = (over: Partial<ChartInput> = {}): ChartInput => ({ chart: "bar", title: "응시자 수", takeaway: "", rows: [{ label: "2023년", value: 3000000, unit: "명" }, { label: "2024년", value: 3200000, unit: "명" }], highlight: 1, source: "출처: 통계연보, 2025", ...over });
const LOOK = { accent: "#c8694a", font: "hand" as const };

test("도표 자료 노트: 쓰고 읽으면 같고, 못 읽으면 던진다", () => {
	assert.deepEqual(parseChartData(null), emptyData());
	const r: ChartRecord = { kind: "chart", link: LINK, chart: "bar", rows: finding().data, base: finding().data, findingId: "f1", claim: "c", unit: "명", title: "t", takeaway: "", highlight: -2, source: { ...source }, how: "code", model: "", date: "2026-12-29" };
	const d: ChartData = { findings: [finding({ quote: "두 줄 ``` 안" })], records: [r] };
	const note = serialiseChartData(d);
	assert.ok(note.startsWith("---\ntype: book-chart-data\n---\n"));
	assert.deepEqual(parseChartData(note), d);
	assert.deepEqual(parseChartData(note.replaceAll("\n", "\r\n")), d);
	assert.throws(() => parseChartData("# 내가 적은 글"), /읽지 못했어요/);
	const bad = parseChartData('```json\n{"findings":[{"id":""},{"id":"a","claim":"x","source":{"url":"javascript:alert(1)"}}],"records":[{"link":"https://a"},{"link":"s3://b/k?X-Amz-Signature=1"}]}\n```');
	assert.deepEqual([bad.findings.length, bad.findings[0].source.url, bad.records.length], [1, "", 0]);
});

test("출처 주소: 서명, 토큰, 키, 로그인은 남기지 않는다", () => {
	assert.equal(cleanSourceUrl("https://a.go.kr/s?tblId=DT_1&orgId=101"), "https://a.go.kr/s?tblId=DT_1&orgId=101");
	assert.equal(cleanSourceUrl("https://user:pw@a.com/r.pdf?X-Amz-Signature=abc&X-Amz-Credential=x&page=2&apiKey=zz&token=1"), "https://a.com/r.pdf?page=2");
	for (const x of ["ftp://a.com", "javascript:1", "a.com/x", "https://a b", 3]) assert.equal(cleanSourceUrl(x), "");
});

test("자료 모으기: 같은 자료는 다시 안 넣고, 넘치면 별 없는 오래된 것부터", () => {
	let d = mergeFindings(emptyData(), [finding()]).data;
	const same = mergeFindings(d, [finding({ id: "f2" }), finding({ id: "f3", claim: "다르게 쓴 문장" }), finding({ id: "f4", claim: "다른 값", data: [{ label: "a", value: 1, unit: "" }] })]);
	assert.deepEqual(same.added.map((f) => f.id), ["f4"]);
	d = emptyData();
	const many = (from: number, n: number) => Array.from({ length: n }, (_, i) => finding({ id: `m${from + i}`, claim: `주장 ${from + i}`, data: [{ label: "a", value: from + i, unit: "" }] }));
	d = mergeFindings(d, many(0, MAX_FINDINGS)).data;
	d = starFinding(d, "m0", true);
	d = mergeFindings(d, many(1000, 2)).data;
	assert.equal(d.findings.length, MAX_FINDINGS);
	assert.ok(d.findings.some((f) => f.id === "m0") && !d.findings.some((f) => f.id === "m1") && !d.findings.some((f) => f.id === "m2"));
	assert.equal(shownFindings(d)[0].id, "m0");
	assert.equal(shownFindings(d)[1].id, "m1001");
	assert.equal(removeFinding(d, "m0").findings.length, MAX_FINDINGS - 1);
});

test("기록: 그림마다 하나, 상한까지", () => {
	let d = emptyData();
	const r = (n: number) => ({ ...parseChartData(null), kind: "chart", link: `s3://b/${n}`, title: String(n) }) as unknown as ChartRecord;
	for (let i = 0; i < MAX_CHART_RECORDS + 3; i++) d = addChartRecord(d, r(i));
	d = addChartRecord(d, { ...r(10), title: "새" });
	assert.equal(d.records.length, MAX_CHART_RECORDS);
	assert.equal(findChartRecord(d, "s3://b/10")!.title, "새");
	assert.equal(findChartRecord(d, "s3://b/0"), null);
});

test("찾기 부탁: 첫 번째와 더 찾기", () => {
	const ask = { passage: "자격증 이야기", wish: "응시자가 늘고 있다", region: "한국", years: "", extra: "", earlier: [], asked: [] };
	const first = searchPrompt(ask);
	for (const w of ["[책의 대목]\n자격증 이야기", "[나라나 지역]\n한국", "JSON", "source_url", "quote", "findings를 빈 목록"]) assert.ok(first.includes(w), w);
	assert.ok(!first.includes("이미 찾은 자료") && !first.includes("[연도]"));
	const more = searchPrompt({ ...ask, extra: "더 최근 것으로", earlier: [finding()], asked: ["한국 것만"] });
	for (const w of ["[이번에 더 원하는 것]\n더 최근 것으로", "[앞에서 한 요청]\n한국 것만", "다시 내지 말 것", source.url, "2024년=3200000명"]) assert.ok(more.includes(w), w);
});

const STAMP = { found: "2026-12-29", topic: "주제", chapter: "1장", id: () => "id" };

test("Aside 답 읽기: 앞뒤 말, 코드 블록, 숫자 글자, 출처 없는 것", () => {
	const answer = '찾았어요 {참고}.\n```json\n{"findings":[{"claim":"늘었다","data":[{"label":"2024","value":"3,200,000","unit":"명"},{"label":"x","value":"많음"}],"as_of":"2024","source_name":"통계청","source_url":"https://k.go.kr/a?token=1","publisher":"통계청","published":"2025-03-02","quote":"q","confidence":"높음"},{"claim":"출처 없음","data":[{"label":"a","value":1}]},{"claim":"숫자 없음","source_name":"s","data":[]}],"none":""}\n```\n끝';
	const got = parseSearchAnswer(answer, STAMP);
	assert.equal(got.findings.length, 1);
	assert.equal(got.dropped, 2);
	const f = got.findings[0];
	assert.deepEqual([f.data, f.source.url, f.source.year, f.topic, f.starred], [[{ label: "2024", value: 3200000, unit: "명" }], "https://k.go.kr/a", "2025", "주제", false]);
	assert.deepEqual(parseSearchAnswer('{"findings":[],"none":"믿을 만한 자료가 없어요"}', STAMP), { findings: [], none: "믿을 만한 자료가 없어요", dropped: 0 });
	assert.equal(parseSearchAnswer('[{"claim":"a","source_name":"s","data":[{"label":"a","value":2}]}]', STAMP).findings.length, 1);
	assert.throws(() => parseSearchAnswer("못 찾았어요", STAMP), /읽지 못했어요/);
});

test("숫자 읽기와 쓰기: 쉼표, 만, 억. 반올림하지 않는다", () => {
	assert.deepEqual(["1,234", "12.5%", "3억", "1억 2,000만", "-5", "50만", "abc", "", "1..2"].map(parseValue), [1234, 12.5, 3e8, 1.2e8, -5, 5e5, null, null, null]);
	assert.equal(formatNumber(1234567), "1,234,567");
	assert.equal(formatNumber(500000), "50만");
	assert.equal(formatNumber(120000000), "1억 2,000만");
	assert.equal(formatNumber(1000000000000), "1조");
	assert.equal(formatNumber(-30000), "-3만");
	assert.equal(formatNumber(1234.5678), "1,234.5678");
	assert.equal(formatNumber(20000, "만 명"), "20,000");
	assert.equal(formatValue(3200000, "명"), "320만명");
	assert.equal(formatValue(12.5, "%"), "12.5%");
	assert.equal(formatValue(3, "USD"), "3 USD");
});

test("모양 고르기와 강조", () => {
	const p = (labels: string[], unit = "명", v = 1) => labels.map((label, i) => ({ label, value: v + i, unit }));
	assert.equal(kindFor(p(["a"])), "big");
	assert.equal(kindFor(p(["2021년", "2022년", "2023년", "2024년"])), "line");
	assert.equal(kindFor(p(["2023", "2024"])), "bar");
	assert.equal(kindFor([{ label: "가", value: 40, unit: "%" }, { label: "나", value: 60, unit: "%" }]), "donut");
	assert.equal(kindFor(p(["정보처리기사 자격", "전기"])), "hbar");
	assert.equal(highlightOf(draft()), 1);
	assert.equal(highlightOf({ ...draft(), highlight: -1 }), -1);
});

test("검사: 원 그래프, 섞인 단위, 빈 값, 출처", () => {
	const d = draft();
	assert.deepEqual(draftProblems(d), { errors: [], warnings: [] });
	const errs = (over: Partial<Draft>) => draftProblems({ ...d, ...over }).errors.join(" ");
	assert.match(errs({ rows: [{ label: "a", value: "많음", unit: "" }] }), /숫자가 아닌/);
	assert.match(errs({ rows: [] }), /한 줄 이상/);
	assert.match(errs({ title: " " }), /제목/);
	assert.match(errs({ chart: "donut", rows: Array.from({ length: 7 }, (_, i) => ({ label: `${i}`, value: "1", unit: "명" })) }), /여섯 조각/);
	assert.match(errs({ chart: "donut", unit: "%", rows: [{ label: "a", value: "30", unit: "%" }, { label: "b", value: "20", unit: "%" }] }), /합이 50%/);
	assert.match(errs({ rows: [{ label: "a", value: "1", unit: "명" }, { label: "b", value: "2", unit: "%" }] }), /단위가 섞여/);
	assert.equal(errs({ chart: "table", rows: [{ label: "a", value: "1", unit: "명" }, { label: "b", value: "2", unit: "%" }] }), "");
	assert.match(errs({ chart: "big" }), /한 줄만/);
	assert.match(errs({ chart: "line", rows: [d.rows[0]] }), /두 줄/);
	assert.equal(sourceProblem(source), "");
	assert.match(sourceProblem({ ...source, name: "" }), /이름/);
	assert.match(sourceProblem({ ...source, url: "" }), /주소/);
	assert.equal(sourceProblem({ name: "", url: "", publisher: "", year: "", own: true }), "");
});

test("출처 줄과 설명글", () => {
	assert.equal(sourceLine(source), "출처: 국가기술자격 통계연보, 한국산업인력공단, 2025");
	assert.equal(sourceLine({ ...source, publisher: "국가기술자격 통계연보", year: "" }), "출처: 국가기술자격 통계연보");
	assert.equal(sourceLine({ name: "", url: "", publisher: "", year: "2026", own: true }), "출처: 직접 조사, 2026");
	assert.equal(captionOf({ ...draft(), title: "응시자 수" }), "응시자 수 (출처: 국가기술자격 통계연보, 한국산업인력공단, 2025)");
});

test("AI 다듬기: 숫자를 바꾸면 표시한다", () => {
	const d = draft();
	const q = tidyRequest(d, "늘고 있다");
	for (const w of ["3000000", "환산", '"rows"']) assert.ok(q.includes(w), w);
	const good = applyTidy(d, '네.\n```json\n{"title":"응시자 증가","kind":"bar","unit":"명","rows":[{"label":"2023","value":3000000},{"label":"2024","value":3200000}]}\n```');
	assert.deepEqual([good.title, good.chart, good.rows.map((r) => r.value)], ["응시자 증가", "bar", ["3000000", "3200000"]]);
	assert.deepEqual(checkNumbers(good), { rows: ["", ""], notes: [] });
	const changed = applyTidy(d, '{"rows":[{"label":"2023년","value":300},{"label":"2024년","value":3200000}],"unit":"만 명","title":"400만 시대"}');
	const c = checkNumbers(changed);
	assert.match(c.rows[0], /자료에서는 「2023년」/);
	assert.equal(c.rows[1], "");
	assert.match(c.notes.join(" "), /단위가 자료\(명\)/);
	assert.match(c.notes.join(" "), /400만|4,000,000/);
	// 값을 서로 바꿔 넣은 것, 같은 숫자를 두 번 쓴 것, 줄이 빠진 것
	assert.ok(checkNumbers({ ...d, rows: [{ label: "2023년", value: "3200000", unit: "명" }, { label: "2024년", value: "3000000", unit: "명" }] }).rows.every(Boolean));
	assert.match(checkNumbers({ ...d, rows: [d.rows[0], { label: "다른", value: "3000000", unit: "명" }] }).rows[1], /없는 숫자/);
	assert.match(checkNumbers({ ...d, rows: [d.rows[0]] }).notes.join(" "), /2개 중 1개/);
	assert.throws(() => applyTidy(d, "못 해요"), /읽지 못했어요/);
});

test("강조색: 설정에 있으면 그것, 없으면 기본", () => {
	assert.equal(accentOf({ style: "선화", notes: "" }), DEFAULT_ACCENT);
	assert.equal(accentOf({ style: "선화, 색은 강조색 하나만", notes: "" }), DEFAULT_ACCENT);
	assert.equal(accentOf({ style: "", notes: "강조색은 파랑" }), "#2f64a8");
	assert.equal(accentOf({ style: "accent #AA3311", notes: "" }), "#aa3311");
});

test("개인 정보: 주소 속 숫자는 빼고 본다", () => {
	assert.ok(hasPrivate("a@b.com"));
	assert.ok(hasPrivate("010-1234-5678"));
	assert.ok(!hasPrivate("https://a.com/010-1234-5678 응시자 3200000명"));
});

test("글자 맞추기: 낱말에서 끊고, 긴 낱말은 줄이고, 그래도 길면 나눈다", () => {
	assert.deepEqual(wrap("국가기술자격 응시자 수", 200, 30), ["국가기술자격", "응시자 수"]);
	const long = wrap("가나다라마바사아자차카타파하", 150, 30);
	assert.ok(long.length > 1 && long.join("") === "가나다라마바사아자차카타파하");
	assert.ok(long.every((l) => emWidth(l) * 30 <= 150));
	const fit = fitText("정보처리기사", 120, 36, 16, 2);
	assert.ok(fit.size < 36 && fit.lines.length === 1);
});

test("그림: 같은 데이터는 같은 그림, 다른 데이터는 다르다", () => {
	const a = toSvg(buildChart(input(), LOOK));
	assert.equal(a, toSvg(buildChart(input(), LOOK)));
	assert.notEqual(a, toSvg(buildChart(input({ title: "다른 제목" }), LOOK)));
	assert.ok(a.startsWith("<svg ") && a.includes("Nanum Pen Script") && a.includes("320만명") && a.includes("출처: 통계연보, 2025") && a.includes("#c8694a") && a.includes("<clipPath"));
	assert.ok(!/NaN|undefined|Infinity/.test(a));
	assert.ok(!toSvg(buildChart(input({ highlight: -1 }), LOOK)).includes("#c8694a"));
	assert.ok(toSvg(buildChart(input({ title: `<a & "b">` }), LOOK)).includes("&lt;a"));
});

test("그림: 모양마다 글자가 종이 안에 있고 숫자가 모두 적힌다", () => {
	const rows = [{ label: "아주 긴 이름의 국가기술자격 종목 하나", value: 62.5, unit: "%" }, { label: "전기", value: 25, unit: "%" }, { label: "기타", value: 12.5, unit: "%" }];
	for (const chart of ["bar", "hbar", "line", "donut", "table", "big"] as const) {
		for (const font of ["hand", "plain"] as const) {
			const use = chart === "big" ? rows.slice(1, 2) : rows;
			const s = buildChart({ chart, title: "아주 긴 제목이 두 줄로 넘어가는 도표의 제목입니다 정말로 길어요", takeaway: "한 줄 요약", rows: use, highlight: 0, source: "출처: 어떤 아주 긴 기관 이름, 2025" }, { accent: "#c8694a", font });
			assert.equal(s.width, WIDTH);
			assert.ok(s.height >= HEIGHT);
			const words = textsOf(s).join(" ");
			for (const r of use) assert.ok(words.includes(`${r.value}%`), `${chart} ${r.value}`);
			for (const i of s.items) {
				if (i.t !== "text") continue;
				const w = emWidth(i.text) * i.size;
				const left = i.anchor === "start" ? i.x : i.anchor === "end" ? i.x - w : i.x - w / 2;
				assert.ok(left >= 0 && left + w <= s.width + 1 && i.y > 0 && i.y <= s.height, `${chart} ${font}: ${i.text} ${left} ${w} ${i.y}`);
			}
			assert.ok(!/NaN|Infinity/.test(toSvg(s)), chart);
		}
	}
});

test("막대 길이는 값에 비례하고, 음수는 아래로 간다. 긴 목록은 그림이 커진다", () => {
	// the solid white box under each bar is its true geometry (hatching and ink wobble lie over it)
	const boxes = (i: ChartInput) =>
		buildChart(i, LOOK).items.flatMap((x) => {
			if (x.t !== "path" || x.fill !== "#ffffff") return [];
			const v = x.d.match(/-?\d+(\.\d+)?/g)!.map(Number);
			return [{ w: v[2] - v[0], h: v[5] - v[1], y: v[1] }];
		});
	const [a, b] = boxes(input({ rows: [{ label: "a", value: 100, unit: "" }, { label: "b", value: 50, unit: "" }] }));
	assert.ok(Math.abs(a.h / b.h - 2) < 0.01);
	const [up, down] = boxes(input({ rows: [{ label: "a", value: 10, unit: "" }, { label: "b", value: -10, unit: "" }] }));
	assert.ok(down.y > up.y && Math.abs(down.h - up.h) < 0.5);
	const [c, d] = boxes(input({ chart: "hbar", rows: [{ label: "a", value: 30, unit: "" }, { label: "b", value: 10, unit: "" }] }));
	assert.ok(Math.abs(c.w / d.w - 3) < 0.01);
	const many = Array.from({ length: 18 }, (_, i) => ({ label: `종목 ${i}`, value: i + 1, unit: "" }));
	assert.ok(buildChart(input({ chart: "table", rows: many }), LOOK).height > HEIGHT);
});

test("canvas에도 같은 글과 선을 그린다", () => {
	const calls: string[] = [];
	const ctx = new Proxy({} as Record<string, unknown>, {
		get: (t, k: string) => (k in t ? t[k] : (...a: unknown[]) => void calls.push(`${k}:${String(a[0])}`)),
		set: (t, k: string, v) => ((t[k] = v), true),
	}) as unknown as Ink;
	const s = buildChart(input(), LOOK);
	paint(ctx, s, 4 / 3, (d) => d as unknown as Path2D);
	assert.equal(calls.filter((c) => c.startsWith("fillText:")).length, textsOf(s).length);
	assert.equal(calls.filter((c) => c.startsWith("save:")).length, calls.filter((c) => c.startsWith("restore:")).length);
	assert.ok(calls.some((c) => c.startsWith("clip:")));
});

test("힉스필드 부탁과 그림 비율, 차트 그림이 맨 앞 기준 그림", async () => {
	const s = { ...defaultSettings(), refs: ["s3://b/ref"] };
	const p = redrawPrompt(["응시자 수", "320만명"], "#c8694a", s);
	for (const w of ["first reference image", "every bar length", '"320만명"', "#c8694a", "other reference images"]) assert.ok(p.includes(w), w);
	assert.ok(!redrawPrompt([], "#000000", { ...s, refs: [] }).includes("other reference images"));
	assert.deepEqual([nearestAspect(1200, 800), nearestAspect(1200, 1400), nearestAspect(1200, 1200)], ["3:2", "3:4", "1:1"]);
	const tmp = mkdtempSync(join(tmpdir(), "chart-test-"));
	try {
		let args: string[] = [];
		await generateImage("x", s, p, new AbortController().signal, {
			tmp,
			lead: [{ bytes: new ArrayBuffer(3), type: "image/png" }],
			load: async () => ({ bytes: new ArrayBuffer(2), type: "image/jpeg" }),
			run: async (_c, a) => ((args = a), { url: "https://x/y.png", job: "j" }),
		});
		const images = args.filter((_, i) => args[i - 1] === "--image");
		assert.equal(images.length, 2);
		assert.match(images[0], /lead-1\.png$/);
		assert.match(images[1], /ref-1\.jpg$/);
		assert.deepEqual(readdirSync(tmp), []);
	} finally {
		rmSync(tmp, { recursive: true, force: true });
	}
});

test("Aside 실행: 로그아웃이면 짐작하지 않고 알려 준다", async () => {
	const calls: string[][] = [];
	const out: Runner = async (_e, args) => (calls.push(args), { code: 1, stdout: "", stderr: "Not signed in. rerun with --account u1." });
	await assert.rejects(runAside("p", out, { exe: "aside", account: "", minutes: 10 }), (e: AsideAccountError) => e instanceof AsideAccountError && e.suggested === "u1" && /Aside 계정/.test(e.message));
	assert.deepEqual(calls, [["--json", "--permission", "guard", "--timeout", "10m", "p"]]);
	const ok: Runner = async (_e, args) => (calls.push(args), { code: 0, stdout: '{"answer":"a","outcome":"completed"}', stderr: "" });
	await runAside("p", ok, { exe: "aside", account: "u1", minutes: 10 });
	assert.deepEqual(calls[1].slice(0, 2), ["--account", "u1"]);
});

const memory = (start: ChartData = emptyData()) => {
	const box = { data: start };
	const prompts: string[] = [];
	const deps = (answer: string): SearchDeps => ({
		aside: async (p) => (prompts.push(p), answer),
		read: async () => box.data,
		update: async (f) => (box.data = f(box.data)),
	});
	return { box, prompts, deps };
};
const ASK = { passage: "글", wish: "응시자가 늘고 있다", region: "", years: "", extra: "", asked: [] };

test("찾기: 결과가 쌓이고, 더 찾기는 앞 자료를 넘기고, 못 읽은 답은 남긴다", async () => {
	const m = memory();
	const job = new ChartSearch("p", () => {});
	const answer = (claim: string, v: number) => `{"findings":[{"claim":"${claim}","source_name":"s","source_url":"https://a.com/${v}","data":[{"label":"a","value":${v}}]}]}`;
	assert.ok(await job.start(ASK, null, STAMP, m.deps(answer("하나", 1))));
	let n = 0;
	assert.ok(await job.start({ ...ASK, extra: "한국 것만" }, { thread: [] }, { ...STAMP, id: () => `n${n++}` }, m.deps(answer("둘", 2))));
	assert.deepEqual(m.box.data.findings.map((f) => f.claim), ["하나", "둘"]);
	assert.ok(!m.prompts[0].includes("이미 찾은 자료") && m.prompts[1].includes("하나"));
	assert.match(job.result!.note, /1건을 더했어요/);
	assert.equal(await job.start(ASK, null, STAMP, m.deps("그냥 말")), false);
	assert.equal(job.raw, "그냥 말");
	assert.equal(m.box.data.findings.length, 2);
	assert.equal(await job.start({ ...ASK, passage: "a@b.com" }, null, STAMP, m.deps("{}")), false);
	assert.equal(m.prompts.length, 3);
});

test("찾기: 멈추면 아무것도 더하지 않고, 계정 오류는 값을 알려 준다", async () => {
	const m = memory();
	const job = new ChartSearch("p", () => {});
	let finish!: (s: string) => void;
	const run = job.start(ASK, null, STAMP, { ...m.deps(""), aside: () => new Promise<string>((r) => (finish = r)) });
	await new Promise((r) => setImmediate(r));
	job.stop();
	finish('{"findings":[{"claim":"x","source_name":"s","data":[{"label":"a","value":1}]}]}');
	assert.equal(await run, false);
	assert.equal(m.box.data.findings.length, 0);
	await job.start(ASK, null, STAMP, { ...m.deps(""), aside: async () => Promise.reject(new AsideAccountError("u1")) });
	assert.equal(job.account, "u1");
	let asked = 0;
	const broken: SearchDeps = { ...m.deps(""), aside: async () => (asked++, ""), read: async () => Promise.reject(new Error("「도표 자료」를 읽지 못했어요")) };
	assert.equal(await job.start(ASK, null, STAMP, broken), false);
	assert.equal(asked, 0);
});

test("단위: 섞였던 줄을 빼면 남은 단위가 살아 있다", () => {
	const d = draftFrom(finding({ data: [{ label: "a", value: 1, unit: "명" }, { label: "b", value: 2, unit: "%" }] }));
	d.rows.pop();
	assert.equal(draftProblems(d).errors.join(""), "");
	assert.equal(toSvg(buildChart({ chart: "big", title: "t", takeaway: "", rows: [{ label: "a", value: 1, unit: "명" }], highlight: -1, source: "s" }, LOOK)).includes("1명"), true);
	assert.deepEqual(checkNumbers(d).notes, ["자료의 숫자 2개 중 1개만 있어요."]);
});

const drawDeps = (over: Partial<ChartDrawDeps> = {}) => {
	const seen = { generated: 0, prompts: [] as string[], aspect: "" };
	const deps: ChartDrawDeps = {
		settings: async () => defaultSettings(),
		render: async (i, accent) => ({ picture: { bytes: new ArrayBuffer(4), type: "image/png" }, scene: buildChart(i, { accent, font: "hand" }), plain: false }),
		generate: async (s, p) => (seen.generated++, seen.prompts.push(p), (seen.aspect = s.aspect), "https://tmp/x.png"),
		download: async () => ({ bytes: new ArrayBuffer(8), type: "image/png" }),
		...over,
	};
	return { seen, deps };
};
const newFlow = () => new ChartFlow("p", { path: "c.md", anchor: { kind: "paragraph", line: 0, text: "x" }, pin: null }, "글", () => {});

test("흐름: 고른 자료로 그리고, 버려야만 없어진다", async () => {
	const flow = newFlow();
	assert.ok(flow.untouched && !flow.pending);
	flow.choose(finding());
	const { seen, deps } = drawDeps();
	assert.ok(await flow.draw("code", deps));
	assert.deepEqual([flow.page, flow.result!.how, seen.generated, flow.pending], ["result", "code", 0, true]);
	assert.throws(() => flow.choose(finding()), /넣거나 버려/);
	flow.draft!.title = "고침";
	assert.notEqual(flow.result!.made.title, "고침");
	flow.discard();
	assert.deepEqual([flow.result, flow.page, flow.pending], [null, "data", false]);
});

test("흐름: 출처가 없으면 그리지 않는다", async () => {
	const flow = newFlow();
	flow.choose(finding({ source: { ...source, url: "" } }));
	assert.equal(await flow.draw("higgsfield", drawDeps().deps), false);
	assert.match(flow.problem, /출처 주소/);
});

test("흐름: 힉스필드 그림을 못 받으면 작업 없이 다시 받는다", async () => {
	const flow = newFlow();
	flow.choose(finding());
	let fail = true;
	const { seen, deps } = drawDeps({
		download: async () => {
			if (fail) throw new Error("그림을 받아 오지 못했어요 https://tmp/x.png?sig=1");
			return { bytes: new ArrayBuffer(8), type: "image/png" };
		},
	});
	assert.equal(await flow.draw("higgsfield", deps), false);
	assert.ok(flow.unfetched && flow.pending && !flow.problem.includes("https://"));
	fail = false;
	assert.ok(await flow.fetch(deps.download));
	assert.deepEqual([seen.generated, seen.aspect, flow.result!.how, flow.result!.model], [1, "3:2", "higgsfield", "gpt_image_2_5"]);
	assert.ok(seen.prompts[0].includes("320만명") && seen.prompts[0].includes("출처:"));
});

test("흐름: AI가 다듬고 되돌린다", async () => {
	const flow = newFlow();
	flow.choose(finding());
	assert.ok(await flow.tidy(async () => '{"title":"새 제목","rows":[{"label":"a","value":1}]}'));
	assert.equal(flow.draft!.title, "새 제목");
	flow.restore();
	assert.equal(flow.draft!.title, "응시자가 늘고 있다");
});

test("원고에 넣고, 도표로 바꾸면 그 자리를 갈아 끼운다", () => {
	let state = bookState("# 제목\n\n글 한 문단\n", "\n");
	const caption = captionOf({ ...draft(), title: "응시자 [수]" });
	state = state.update(placePicture(state, "paragraph", state.doc.line(3).from, LINK, caption)!).state;
	assert.ok(fileText(state).includes(`![응시자 ［수］ (출처: 국가기술자격 통계연보, 한국산업인력공단, 2025)](${LINK})`));
	const line = [...Array(state.doc.lines).keys()].map((i) => state.doc.line(i + 1)).find((l) => l.text.startsWith("!["))!;
	const at = subjectOfLine(state, line.from)!;
	assert.equal(at.anchor.kind, "figure");
	const next = state.update(placePicture(state, "figure", line.from, "s3://b/new.png", "새 (출처: s, 2025)")!).state;
	assert.ok(fileText(next).includes("![새 (출처: s, 2025)](s3://b/new.png)") && !fileText(next).includes(LINK));
	const again = draftFromRecord({ kind: "chart", link: LINK, chart: "hbar", rows: finding().data, base: finding().data, findingId: "f1", claim: "c", unit: "명", title: "t", takeaway: "k", highlight: 0, source: { ...source }, how: "code", model: "", date: "" });
	assert.deepEqual([again.chart, again.rows[1].value, again.takeaway], ["hbar", "3200000", "k"]);
});
