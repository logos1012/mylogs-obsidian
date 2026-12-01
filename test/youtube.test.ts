import { test } from "node:test";
import assert from "node:assert/strict";
import {
	addDays,
	addMonths,
	addShot,
	briefReply,
	dailyLoad,
	dayLabel,
	dayNumber,
	diffDays,
	dueOn,
	editShot,
	formatShot,
	formatTitleParts,
	higgsArgs,
	lineup,
	monthGrid,
	monthSummary,
	newExpId,
	newTalkId,
	newVideoText,
	nextShotNum,
	normalizeDay,
	parseDay,
	parseHiggsOutput,
	parseShotLine,
	parseShots,
	parseTitleParts,
	parseVideo,
	pillarBalance,
	planChecks,
	planReady,
	publishPlan,
	sectionText,
	setQuestionsText,
	setSectionText,
	setTitleText,
	setVideoFm,
	shotsReply,
	slotStatus,
	storyboardPrompt,
	todayShots,
	warnings,
	weekdayOf,
	weekdaysIn,
	youtubeKey,
	ytQuestionsReply,
	EXP_SECTIONS,
	YT_Q3,
	type Video,
} from "../src/studio/youtube-model.ts";

// 예시는 가상 인물 김하루 (AGENTS 「5」 15).
const TEMPLATE = `---
type: experiment
id: X-YYYYMM-NN
title:
series: 한 달 실험
pillar:
stage: 아이디어
plan_by:
start:
end:
publish:
daily_min:
thumbnail:
youtube:
sb_ref:
channels: [유튜브]
updated:
---
<!-- 템플릿 안내 -->

#

## 던진 말
<!-- 사용자의 말 원문 그대로 -->

## 한 문장
<!-- 「누가 · 무엇을 한다」 -->

## 가설
<!-- 사용자 말로 -->

## 방법

## 잴 것

## 회고 질문

## 예상 결말

## 제목·썸네일·첫 15초

## 찍을 장면
<!-- 장면 한 줄 = 한 컷.
- [ ] 예시 줄은 주석 안이라 장면이 아니다 (day:: 1) -->
- [ ] 01 시작 선언 — 가설과 왜 하는지를 말하기(셀프캠) (day:: 1) (need:: 필수)
- [ ] 05 주간 회고 — 걸으면서 음성 메모 (day:: 매주) (need:: 필수)
- [ ] 04 반복 장면 — 같은 행동을 다른 날 (day:: 아무 때나) (need:: 필수)

## 회고

## 발행
`;

const OLD_NOTE = `---
type: experiment
id: X-202601-01
title: 아침 30분 독서
stage: 기획
publish: 2026-02-09
updated: 2026-01-01
---
# 아침 30분 독서

## 던진 말
- 2026-01-02: "요즘 회의에서 할 말이 없어. 책을 다시 읽으면 달라질까?"

## 가설
<!-- 예시 -->

## 찍고 싶은 장면
<!-- 예(김하루): - [ ] 출근 지하철에서 책 펴는 손 -->
- [x] 출근 지하철에서 책 펴는 손

## 발행
`;

const mk = (o: Partial<Video>): Video => ({
	path: "a.md",
	kind: "exp",
	id: "",
	title: "t",
	series: "",
	pillar: "",
	stage: "아이디어",
	planBy: "",
	start: "",
	end: "",
	publish: "",
	dailyMin: null,
	thumbnail: "",
	youtube: "",
	sbRef: "",
	clips: "",
	sources: [],
	project: "",
	updated: "",
	thrown: [],
	qa: [],
	sec: {},
	shots: [],
	...o,
});

test("dates: add, diff, weekday, month math and the Sunday-first grid", () => {
	assert.equal(addDays("2027-01-11", -35), "2026-12-07");
	assert.equal(addDays("2026-12-07", -7), "2026-11-30");
	assert.equal(diffDays("2026-11-05", "2026-12-01"), 26);
	assert.equal(weekdayOf("2026-12-02"), 3); // Wednesday
	assert.equal(addMonths("2026-12", 1), "2027-01");
	assert.equal(addMonths("2027-01", -1), "2026-12");
	const g = monthGrid("2026-12");
	assert.equal(g[0], "2026-11-29");
	assert.equal(g.length % 7, 0);
	assert.equal(g.at(-1), "2027-01-02");
	assert.deepEqual(weekdaysIn("2026-12", [1, 3, 5]).length, 13);
});

test("shot line: parse, keep unknown fields, serialize", () => {
	const s = parseShotLine("- [ ] 01 시작 선언 — 가설을 말하기(셀프캠) (day:: 1) (need:: 필수) (sb:: https://b.s3/x.png) (job:: abc-1) (mood:: 밝게)")!;
	assert.equal(s.num, "01");
	assert.equal(s.title, "시작 선언");
	assert.equal(s.desc, "가설을 말하기(셀프캠)");
	assert.equal(s.day, "1");
	assert.equal(s.need, "필수");
	assert.equal(s.sb, "https://b.s3/x.png");
	assert.equal(s.job, "abc-1");
	assert.deepEqual(s.extra, [["mood", "밝게"]]);
	assert.equal(formatShot({ ...s, done: true }), "- [x] 01 시작 선언 — 가설을 말하기(셀프캠) (day:: 1) (need:: 필수) (sb:: https://b.s3/x.png) (job:: abc-1) (mood:: 밝게)");
	const plain = parseShotLine("- [x] 출근 지하철에서 책 펴는 손")!;
	assert.equal(plain.num, "");
	assert.equal(plain.done, true);
	assert.equal(formatShot(plain), "- [x] 출근 지하철에서 책 펴는 손");
	assert.equal(parseShotLine("- 그냥 메모"), null);
});

test("shots: comments skipped, old 「찍고 싶은 장면」 read, add · edit · remove keep other lines", () => {
	assert.equal(parseShots(TEMPLATE).length, 3);
	assert.equal(parseShots(OLD_NOTE).length, 1);
	assert.equal(nextShotNum(parseShots(TEMPLATE)), "06");
	let t = addShot(TEMPLATE, "exp", { title: "책갈피 문장", desc: "", day: "5-7", need: "", sb: "", job: "" });
	const shots = parseShots(t);
	assert.equal(shots.length, 4);
	assert.equal(shots[3].raw, "- [ ] 06 책갈피 문장 (day:: 5-7)");
	t = editShot(t, shots[0], { sb: "https://b.s3/sb.png", job: "j1" });
	assert.match(t, /- \[ \] 01 시작 선언 — 가설과 왜 하는지를 말하기\(셀프캠\) \(day:: 1\) \(need:: 필수\) \(sb:: https:\/\/b\.s3\/sb\.png\) \(job:: j1\)/);
	t = editShot(t, parseShots(t)[1], null);
	assert.equal(parseShots(t).length, 3);
	assert.ok(t.includes("- [ ] 예시 줄은 주석 안이라 장면이 아니다"), "comment kept");
	assert.ok(t.includes("## 회고\n"), "later sections kept");
	// old heading: new shots go there
	const o = addShot(OLD_NOTE, "exp", { title: "퇴근길 한마디", desc: "", day: "", need: "", sb: "", job: "" });
	assert.match(o, /## 찍고 싶은 장면[\s\S]*- \[x\] 출근 지하철에서 책 펴는 손\n- \[ \] 01 퇴근길 한마디\n/);
	assert.throws(() => editShot(o, { raw: "- [ ] 없는 줄", num: "99" }, null));
});

test("찍을 날: day, range, 매주 (every 7th), 아무 때나", () => {
	assert.deepEqual(parseDay("5-7"), { kind: "day", from: 5, to: 7 });
	assert.equal(dueOn("5-7", 7), true);
	assert.equal(dueOn("5-7", 8), false);
	assert.equal(dueOn("매주", 14), true);
	assert.equal(dueOn("매주", 13), false);
	assert.equal(dueOn("아무 때나", 3), false);
	assert.equal(normalizeDay(" 30 "), "30");
	assert.equal(normalizeDay("7~5일차"), "5-7");
	assert.equal(normalizeDay("아무때나"), "아무 때나");
	assert.equal(normalizeDay("주말"), "");
	assert.equal(dayLabel("1-2"), "1~2일차");
});

test("sections: comments are hints (ignored on read, kept on write); missing ones go to their template place", () => {
	assert.equal(sectionText(TEMPLATE, "한 문장"), "");
	let t = setSectionText(TEMPLATE, "한 문장", "회의에서 말이 막히던 직장인이, 한 달 동안 출근 전 30분만 책을 읽는다.", EXP_SECTIONS);
	assert.match(t, /## 한 문장\n<!-- 「누가 · 무엇을 한다」 -->\n회의에서 말이 막히던/);
	assert.equal(sectionText(t, "한 문장"), "회의에서 말이 막히던 직장인이, 한 달 동안 출근 전 30분만 책을 읽는다.");
	t = setSectionText(t, "한 문장", "## 이건 제목이 아니다", EXP_SECTIONS);
	assert.equal(sectionText(t, "한 문장"), "\\## 이건 제목이 아니다");
	// missing 잴 것 in the old note: after 가설 (nearest earlier section that exists)
	const o = setSectionText(OLD_NOTE, "잴 것", "- 회의에서 먼저 말한 횟수", EXP_SECTIONS);
	assert.match(o, /## 가설\n<!-- 예시 -->\n\n## 잴 것\n- 회의에서 먼저 말한 횟수\n\n## 찍고 싶은 장면/);
	assert.ok(o.startsWith(OLD_NOTE.slice(0, OLD_NOTE.indexOf("## 가설"))), "lines before untouched");
});

test("기획 질문: own section after 던진 말, fixed question last", () => {
	const t = setQuestionsText(OLD_NOTE, [{ text: "무엇이 바뀌면 달라졌다고 할까?", by: "AI", answer: "회의에서 먼저 말한 횟수" }]);
	assert.match(t, /## 던진 말\n- 2026-01-02: .*\n\n## 기획 질문\n### 무엇이 바뀌면 달라졌다고 할까\? \(by:: AI\)\n\n회의에서 먼저 말한 횟수\n\n### 그래서 이게 30~40대 직장인 삶과 무슨 관계지\? \(by:: 고정\)\n\n## 가설/);
	const v = parseVideo("x.md", t)!;
	assert.equal(v.qa.length, 2);
	assert.equal(v.qa[0].answer, "회의에서 먼저 말한 횟수");
	assert.equal(v.qa[1].text, YT_Q3);
});

test("frontmatter: only touched keys, new keys in template order, daily_min bare, updated = today", () => {
	const t = setVideoFm(OLD_NOTE, "exp", { daily_min: "30", thumbnail: "https://b.s3/t.jpg", start: "2026-01-05" }, "2026-01-03");
	assert.match(t, /stage: 기획\nstart: 2026-01-05\npublish: 2026-02-09\ndaily_min: 30\nthumbnail: https:\/\/b\.s3\/t\.jpg\nupdated: 2026-01-03\n---/);
	const v = parseVideo("x.md", t)!;
	assert.equal(v.dailyMin, 30);
	assert.equal(v.start, "2026-01-05");
	const r = setTitleText(OLD_NOTE, "exp", "아침 독서 한 달", "2026-01-03");
	assert.match(r, /title: 아침 독서 한 달/);
	assert.match(r, /\n# 아침 독서 한 달\n/);
});

test("new note from the template: id, title, updated, heading, the thrown line verbatim", () => {
	assert.equal(newExpId("2026-12-02", ["X-202612-01", "X-202611-07"]), "X-202612-02");
	assert.equal(newTalkId("2026-12-02", ["T-20261202-1"]), "T-20261202-2");
	const t = newVideoText(TEMPLATE, "exp", { id: "X-202612-02", title: "하루 만 보", today: "2026-12-02", thrown: '하루 만 보 걸으면 "오후에" 덜 졸릴까' });
	assert.match(t, /^---\ntype: experiment\nid: X-202612-02\ntitle: 하루 만 보\n/);
	assert.match(t, /updated: 2026-12-02/);
	assert.match(t, /\n# 하루 만 보\n/);
	assert.match(t, /## 던진 말\n<!-- 사용자의 말 원문 그대로 -->\n- 2026-12-02: "하루 만 보 걸으면 "오후에" 덜 졸릴까"\n/);
	const v = parseVideo("x.md", t)!;
	assert.equal(v.thrown[0].text, '하루 만 보 걸으면 "오후에" 덜 졸릴까');
	assert.equal(v.shots.length, 3);
	// without a template file
	const talk = newVideoText(null, "talk", { id: "T-20261202-1", title: "메모 앱 이야기", today: "2026-12-02", thrown: "메모 앱을 너무 많이 바꿨다" });
	const tv = parseVideo("y.md", talk)!;
	assert.equal(tv.kind, "talk");
	assert.equal(tv.title, "메모 앱 이야기");
	assert.equal(tv.thrown.length, 1);
});

test("publish plan: start = publish − 35, plan_by = start − 7, conflicts listed; talks and running experiments only move publish", () => {
	const s = { spanDays: 35, planLeadDays: 7 };
	const p = publishPlan(mk({ stage: "기획" }), "2027-01-11", s);
	assert.deepEqual(p.patch, { publish: "2027-01-11", start: "2026-12-07", plan_by: "2026-11-30" });
	assert.deepEqual(p.conflicts, []);
	const c = publishPlan(mk({ stage: "아이디어", start: "2026-12-01", planBy: "2026-11-30" }), "2027-01-11", s);
	assert.deepEqual(c.conflicts, ["시작 2026-12-01 → 2026-12-07"]);
	assert.deepEqual(publishPlan(mk({ stage: "진행", start: "2026-11-05" }), "2027-01-11", s).patch, { publish: "2027-01-11" });
	assert.deepEqual(publishPlan(mk({ kind: "talk" }), "2026-12-08", s).patch, { publish: "2026-12-08" });
});

test("summary, day number, today's shots, warnings", () => {
	const T = "2026-12-02";
	const shots = parseShots(TEMPLATE);
	const run = mk({ path: "r.md", title: "독서", stage: "진행", start: "2026-11-25", publish: "2027-01-11", shots });
	const late = mk({ path: "l.md", stage: "기획", planBy: "2026-12-01", publish: "2026-12-14" });
	const talk = mk({ path: "t.md", kind: "talk", stage: "편집", publish: "2026-12-04", thumbnail: "https://x/y.png" });
	assert.equal(dayNumber(run, T), 8);
	const sum = monthSummary([run, late, talk], "2026-12", T);
	assert.equal(sum.pubExp, 1);
	assert.equal(sum.pubTalk, 1);
	assert.equal(sum.running, 1);
	assert.equal(sum.late.length, 1);
	assert.equal(sum.noThumb.length, 2);
	assert.equal(sum.next?.path, "t.md");
	// day 7 = 매주
	const d7 = todayShots([run], "2026-12-01");
	assert.deepEqual(d7.due.map((d) => d.shot.num), ["05"]);
	assert.equal(d7.anytime.length, 1);
	assert.deepEqual(todayShots([run], "2026-11-25").due.map((d) => d.shot.num), ["01"]);
	assert.ok(warnings(late, T).includes("기획 마감 지남"));
	assert.ok(warnings(mk({ stage: "진행" }), T).includes("시작일 없음"));
});

test("라인업: bars, 하루 부담 (busiest day), 기둥 균형, 발행 자리", () => {
	const a = mk({ path: "a", stage: "진행", start: "2026-12-01", dailyMin: 30, pillar: "증강 루틴", publish: "2027-01-11" });
	const b = mk({ path: "b", stage: "기획", start: "2026-12-20", dailyMin: 60, pillar: "올바른 AI 사용", publish: "2027-01-22" });
	const c = mk({ path: "c", stage: "편집", start: "2026-12-10", dailyMin: 90, publish: "2027-01-13" });
	const lu = lineup([a, b, c])!;
	assert.deepEqual(lu.rows.map((r) => r.video.path), ["a", "c", "b"]);
	assert.equal(lu.rows[0].end, "2026-12-30");
	assert.equal(lu.to, "2027-01-22");
	assert.equal(lu.rows.find((r) => r.video.path === "b")!.tight, true); // ends 01-18, publish 01-22
	assert.deepEqual(dailyLoad([a, b, c]), { max: 90, day: "2026-12-20" }); // 편집 not counted
	assert.deepEqual(pillarBalance([a, b, c], "2027-01"), [["증강 루틴", 1], ["올바른 AI 사용", 1], ["시대 읽기", 0], ["없음", 1]]);
	const s = slotStatus([a, b, c, mk({ path: "d", publish: "2027-01-25" })], "2027-01", [1, 3, 5]);
	assert.equal(s.slots, 13);
	assert.equal(s.videos, 4);
	assert.equal(s.ready, 3);
	assert.equal(s.idea, 1);
	assert.equal(s.empty, 9);
});

test("기획 점검: required items gate 기획 완료", () => {
	const t0 = newVideoText(TEMPLATE, "exp", { id: "X-1", title: "독서", today: "2026-12-02", thrown: "책을 다시 읽으면 달라질까" });
	assert.equal(planReady(parseVideo("x.md", t0)!), false);
	let t = t0;
	for (const [h, v] of [["가설", "아침 30분 독서를 한 달 하면 회의에서 먼저 말한다"], ["방법", "출근 전 30분, 종이책"], ["잴 것", "- 먼저 말한 횟수"], ["예상 결말", "- 맞으면: 30분이면 충분"]]) t = setSectionText(t, h, v, EXP_SECTIONS);
	assert.equal(planReady(parseVideo("x.md", t)!), false, "daily_min missing");
	t = setVideoFm(t, "exp", { daily_min: "30" }, "2026-12-02");
	const v = parseVideo("x.md", t)!;
	assert.equal(planReady(v), true);
	const sb = planChecks(v).find((c) => c.label === "스토리보드")!;
	assert.equal(sb.note, "0/3");
	assert.equal(sb.required, false);
});

test("제목·썸네일·첫 15초 parts round-trip; loose text stays as 제목 후보", () => {
	const s = formatTitleParts({ titles: "- 아침 30분 독서, 한 달 해 봤더니\n- 회의에서 말 못 하던 내가", thumb: "책 펴는 손", hook: "" });
	assert.equal(s, "### 제목 후보\n- 아침 30분 독서, 한 달 해 봤더니\n- 회의에서 말 못 하던 내가\n\n### 썸네일 구상\n책 펴는 손");
	assert.deepEqual(parseTitleParts(s), { titles: "- 아침 30분 독서, 한 달 해 봤더니\n- 회의에서 말 못 하던 내가", thumb: "책 펴는 손", hook: "" });
	assert.equal(parseTitleParts("그냥 적은 제목").titles, "그냥 적은 제목");
});

test("AI replies are guarded: questions, brief (only wanted sections), shots", () => {
	assert.deepEqual(ytQuestionsReply({ questions: ["무엇이 바뀌면 달라졌다고 할까?", YT_Q3, "경험을 들려주세요"] }, [], 2), ["무엇이 바뀌면 달라졌다고 할까?"]);
	const b = briefReply({ "한 문장": "직장인이 한 달 동안 책을 읽는다", "잴 것": ["- 먼저 말한 횟수", ""], "예상 결말": { 맞으면: "30분이면 충분", 틀리면: "준비 방식이 문제" }, 가설: "AI가 쓰면 안 됨" }, ["한 문장", "잴 것", "예상 결말"]);
	assert.deepEqual(b, { "한 문장": "직장인이 한 달 동안 책을 읽는다", "잴 것": "- 먼저 말한 횟수", "예상 결말": "- 맞으면: 30분이면 충분\n- 틀리면: 준비 방식이 문제" });
	const shots = shotsReply({ shots: [{ title: "책갈피 문장", desc: "책갈피에 적은 문장 (클로즈업)", day: "5~7" }, { title: "시작 선언", desc: "", day: "1" }, { title: "복도", day: "언제" }] }, parseShots(TEMPLATE));
	assert.deepEqual(shots, [
		{ title: "책갈피 문장", desc: "책갈피에 적은 문장 클로즈업", day: "5-7" },
		{ title: "복도", desc: "", day: "아무 때나" },
	]);
});

test("Higgsfield: args, prompt, output → first full image URL and its job id; S3 key", () => {
	assert.deepEqual(higgsArgs(""), ["generate", "create", "nano_banana_flash", "--aspect_ratio", "16:9", "--wait", "--json"]);
	assert.deepEqual(higgsArgs("ref-1").slice(-2), ["--image", "ref-1"]);
	assert.match(storyboardPrompt({ title: "책 펴는 손", desc: "출근 지하철" }), /white paper\. 책 펴는 손: 출근 지하철\. Absolutely no text/);
	const out = JSON.stringify([{ id: "job-9", status: "completed", results: { min: { url: "https://cdn.x/a_min.webp" }, raw: { url: "https://cdn.x/a.png" } } }]);
	assert.deepEqual(parseHiggsOutput(`progress…\n${out}`), { url: "https://cdn.x/a.png", job: "job-9" });
	assert.equal(parseHiggsOutput("not json"), null);
	assert.equal(youtubeKey("artifacts/studio", "X-202612-01", "sb-03", "png", new Date("2026-12-01T15:30:00Z")), "artifacts/studio/youtube/X-202612-01/sb-03-20261202-003000.png");
});
