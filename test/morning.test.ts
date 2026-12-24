import { test } from "node:test";
import assert from "node:assert/strict";
import { parseMonthFile } from "../src/desk/model.ts";
import { loopRange } from "../src/morning/audio.ts";
import { briefNote, josa, type Morning, mustPicks, mustWorkPicks, sameBrief, speak, timeWord, todaySentences } from "../src/morning/brief.ts";
import { collectSchedule, type Schedule } from "../src/morning/collect.ts";
import { autoStart, DEFAULT_MORNING, elapsed, mergeMorning, type MorningDay, moveStep, nextStep, planOf, pruneDays, resumeAt, secondsLeft, seenSteps, totalMinutes } from "../src/morning/model.ts";
import { aiPath, maeilPath, type News, newsDate, NO_NEWS, parseAiNews, parseMaeil, pickNews } from "../src/morning/news.ts";
import { PAD_HEADING, recordLines, withRecord } from "../src/morning/record.ts";
import { canRecord, dateIn, isEmpty, mergeResult, parseResult } from "../src/morning/result.ts";

// 2026-12-20 일 · 21 월 · 22 화 · 23 수 · 24 목
// a weekday arrangement someone saved (the defaults before 0.95.0); today's defaults: `morning-do.test.ts`
const S = mergeMorning({
	steps: DEFAULT_MORNING.steps.map((s) =>
		s.id === "write" ? { ...s, days: [0, 2, 4, 5, 6] } : s.id === "plan" ? { ...s, on: true, days: [1, 3] } : s.id === "read" || s.id === "english" || s.id === "topic" ? { ...s, on: false } : s,
	),
});
const ids = (date: string, mode: "all" | "brief" = "all", s = S) => planOf(s, date, mode).map((x) => x.id);

// ───────── 단계 ─────────

test("today's steps follow the weekday, the settings and the mode", () => {
	const brief = ["vision", "goals", "week", "today", "maeil", "ainews", "must"];
	assert.deepEqual(ids("2026-12-23"), [...brief, "write"]);
	assert.deepEqual(ids("2026-12-24"), [...brief, "plan"], "화·목은 콘텐츠 기획");
	assert.deepEqual(ids("2026-12-24", "brief"), brief);
	assert.equal(totalMinutes(planOf(S, "2026-12-24", "brief")), 15);
	assert.ok(!ids("2026-12-20").includes("maeil"), "일요일에는 신문이 없다");
	const on = mergeMorning({ steps: S.steps.map((s) => (s.id === "read" ? { ...s, on: true, days: [2] } : s.id === "vision" ? { ...s, on: false } : s)) });
	assert.ok(ids("2026-12-23", "all", on).includes("read") && !ids("2026-12-24", "all", on).includes("read") && !ids("2026-12-23", "all", on).includes("vision"));
});

test("saved settings are made whole: unknown steps out, missing ones back, 1부 first", () => {
	const s = mergeMorning({ startAt: "25:00", steps: [{ id: "write", on: true, minutes: 999, days: [0, 9] }, { id: "nope" }, { id: "today", on: false, minutes: 0 }, { id: "today", on: true }], briefFolder: "/a/b/" });
	assert.equal(s.steps.length, DEFAULT_MORNING.steps.length);
	assert.equal(s.steps[0].id, "today");
	assert.deepEqual([s.steps[0].on, s.steps[0].minutes], [false, 2]);
	assert.deepEqual(s.steps.find((x) => x.id === "write"), { id: "write", on: true, minutes: 180, days: [0] });
	assert.deepEqual([s.startAt, s.briefFolder, s.padOn], ["08:00", "a/b", false]);
});

test("a step moves only inside its part", () => {
	const order = (s: typeof S.steps) => s.map((x) => x.id);
	assert.deepEqual(order(moveStep(S.steps, "must", 1)), order(S.steps));
	assert.deepEqual(order(moveStep(S.steps, "goals", -1)).slice(0, 2), ["goals", "vision"]);
});

test("it goes on where it stopped; a step put off comes last", () => {
	const plan = planOf(S, "2026-12-23", "all");
	const d: MorningDay = { log: { vision: { state: "done", sec: 60 } }, at: "week", spent: { week: 30 } };
	assert.equal(resumeAt(plan, d), "week");
	assert.equal(resumeAt(plan, { log: d.log }), "goals");
	assert.equal(nextStep(plan, d, "write"), "goals", "앞에 남은 것으로");
	assert.equal(planOf(S, "2026-12-23", "all", ["maeil"]).at(-1)?.id, "maeil");
	assert.equal(secondsLeft(plan, d), (2 + 2 + 2 + 4 + 2 + 1 + 40) * 60 - 30);
	const all = Object.fromEntries(plan.map((s) => [s.id, { state: "done", sec: 1 }])) as MorningDay["log"];
	assert.equal(resumeAt(plan, { log: all }), null);
});

test("sleep is not work, and only a month of days is kept", () => {
	assert.equal(elapsed(0 + 1000, 2000), 1);
	assert.equal(elapsed(1000, 1000 + 3600_000), 0);
	assert.deepEqual(Object.keys(pruneDays({ "2026-12-24": { log: {} }, "2026-11-25": { log: {} }, "2026-11-24": { log: {} }, x: { log: {} } }, "2026-12-24")), ["2026-11-25", "2026-12-24"]);
});

// ───────── 저절로 ─────────

test("it comes up by itself once a day, after the hour, never over someone writing", () => {
	const at = (h: number, m = 0) => new Date(2026, 11, 24, h, m);
	const ask = (o: Partial<Parameters<typeof autoStart>[0]>) => autoStart({ settings: S, now: at(8), day: undefined, visible: true, busy: false, phone: false, ...o });
	assert.equal(ask({}), "open");
	assert.equal(ask({ now: at(7, 59) }), null);
	assert.equal(ask({ now: at(0, 10) }), null, "자정 넘긴 밤에는 안 뜬다");
	assert.equal(ask({ busy: true }), "notice");
	assert.equal(ask({ phone: true }), "notice");
	assert.equal(ask({ visible: false }), null);
	assert.equal(ask({ day: { log: {}, shown: true } }), null);
	assert.equal(ask({ day: { log: { vision: { state: "done", sec: 0, spoken: true } } } }), null, "말로 이미 했다");
	assert.equal(ask({ settings: { auto: false, startAt: "08:00" } }), null);
});

// ───────── 뉴스 ─────────

/** What the voice briefing uses. */
const brief = (n: News) => ({ lead: n.lead, items: n.items.map(({ title, text }) => ({ title, text })) });

test("news: only today's file is today's; Sunday has no paper", () => {
	assert.equal(newsDate("07 S", maeilPath("07 S", "2026-12-24"), "maeil"), "2026-12-24");
	assert.equal(newsDate("07 S", aiPath("07 S", "2026-12-24"), "ainews"), "2026-12-24");
	assert.equal(newsDate("07 S", "07 S/다른 곳/2026-12-24 매일경제 A1.md", "maeil"), "");
	assert.deepEqual(pickNews(["2026-12-23", "2026-12-24"], "2026-12-24", "maeil"), { state: "today", date: "2026-12-24" });
	assert.deepEqual(pickNews(["2026-12-23"], "2026-12-24", "maeil"), { state: "late", date: "2026-12-23" });
	assert.deepEqual(pickNews(["2026-12-19"], "2026-12-20", "maeil"), { state: "none", date: "2026-12-19" });
	assert.deepEqual(pickNews(["2026-12-25"], "2026-12-24", "ainews"), { state: "late", date: "" }, "앞날 파일은 쓰지 않는다");
});

test("매일경제: the front page at a glance and the gist of each story", () => {
	const n = parseMaeil("---\ntype: raw\n---\n# 매일경제 A1 2026-01-05\n\n## 오늘 1면 한눈에\n\n오늘은 **두 이야기**입니다 (A1·A5).\n\n## 기사 01. 첫 기사\n### 오늘 무슨 일이 있었나 (요지)\n\n첫 요지입니다.\n\n### 왜 중요한가\n\n다른 말\n\n## 기사 02. 둘째 … 기사\n### 오늘 무슨 일이 있었나 (요지)\n[[위키/둘|둘째]] 요지입니다.\n");
	assert.deepEqual(brief(n), { lead: ["오늘은 두 이야기입니다."], items: [{ title: "첫 기사", text: "첫 요지입니다." }, { title: "둘째 … 기사", text: "둘째 요지입니다." }] });
});

test("AI 뉴스: 한눈에 and 오늘의 셋, without the reading link", () => {
	const n = parseAiNews("# AI 뉴스 브리핑\n\n## 오늘 한눈에\n- 하나\n- 둘\n- 읽는 판: [판](http://example.com)\n\n## 오늘의 셋\n1. **첫 소식 — 설명**\n   - **무슨 일**: 일이 있었다.\n   - **배경**: 배경\n2. **둘째**\n   - **무슨 일**: 또 있었다.\n\n## 다른 칸\n1. 아님\n");
	assert.deepEqual(brief(n), { lead: ["하나", "둘"], items: [{ title: "첫 소식 — 설명", text: "일이 있었다." }, { title: "둘째", text: "또 있었다." }] });
});

test("news notes without the parts we look for give nothing, not an error", () => {
	for (const f of [parseMaeil, parseAiNews]) assert.deepEqual(f("# 제목뿐\n"), NO_NEWS);
});

// ───────── 문장 ─────────

const NONE: Schedule = { today: { events: [], tasks: [] }, inbox: [], undated: 0, week: [], unassigned: [], overdue: [], soon: [] };
test("the briefing says what there is, in polite whole sentences", () => {
	assert.deepEqual(todaySentences(NONE), ["오늘 잡아 둔 일정은 없어요.", "오늘 적어 둔 할 일은 없어요."]);
	const line = { detail: "", side: "개인" as const, done: false, due: false, request: "" };
	const due = { side: "회사" as const, from: "업무함" as const, project: "", request: "" };
	const s: Schedule = { ...NONE, today: { events: [{ ...line, title: "치과", time: "10:00", kind: "event" }], tasks: [{ ...line, title: "장보기", time: "", kind: "task" }] }, soon: [{ ...due, title: "예산 회신", date: "2026-12-25", left: 1 }], overdue: [{ ...due, from: "할 일", side: "개인", title: "책 반납", date: "2026-12-22", left: -2 }] };
	// 회사 일 is not the person's "가장 급한 것": it is counted apart, and only where it belongs (오늘)
	assert.deepEqual(todaySentences(s), ["오늘 일정은 1개예요. 오전 10시 치과예요.", "할 일은 1개 남았어요. 장보기예요.", "밀린 일이 1개 있어요. 오늘 하나만 정리해도 충분해요."]);
	assert.deepEqual(mustPicks(s), ["장보기", "책 반납"]);
	assert.deepEqual(mustWorkPicks(s), ["예산 회신"]);
	const own: Schedule = { ...s, soon: [{ ...due, side: "개인", title: "예산 회신", date: "2026-12-25", left: 1 }] };
	assert.equal(todaySentences(own)[2], "가장 급한 건 「예산 회신」이고, 마감이 내일이에요.");
	assert.deepEqual(mustPicks(own), ["예산 회신", "장보기", "책 반납"]);
});

test("endings fit the last letter; times and marks read well aloud", () => {
	assert.deepEqual([josa("회의", "이", "가"), josa("책", "이", "가"), josa("「책」", "이에요", "예요"), josa("3", "이", "가"), josa("체중 82kg", "은", "는")], ["회의가", "책이", "「책」이에요", "3이", "체중 82kg은"]);
	assert.equal(timeWord("17:30~22:00"), "오후 5시 30분부터 10시까지");
	assert.equal(timeWord("11:00~13:00"), "오전 11시부터 오후 1시까지");
	assert.equal(speak("**A** — [[b]] https://x.y/z → 끝"), "A, b 에서 끝");
});

// ───────── 오늘 브리핑.md ─────────

const morning = (date: string, o: Partial<Morning> = {}): Morning => {
	const news = { state: "today" as const, date, path: `신문 ${date}.md`, news: parseMaeil("## 오늘 1면 한눈에\n\n첫 소식\n\n## 기사 01. 기사\n### 요지\n\n내용입니다.\n\n```news-chart\n모양: 막대\n제목: 보기 차트\n단위: 개\n출처: 어디\n- 가 | 11\n- 나 | 22\n```\n") };
	return { date, vision: { flywheel: "", cards: [{ title: "바다", image: "", text: "바다를 걷는다" }], affirmation: "" }, goals: [], schedule: NONE, maeil: news, ainews: news, ...o };
};
const SRC = { vision: "V.md", goals: "", desk: "D.md", pad: "", inbox: [], book: "B.md", english: "", studio: "" };
const note = (date: string, o: { m?: Partial<Morning>; day?: MorningDay; now?: Date } = {}) => briefNote({ morning: morning(date, o.m), plan: planOf(S, date, "all"), day: o.day ?? { log: {} }, src: SRC, now: o.now ?? new Date(2026, 11, 24, 8, 3) });

test("오늘 브리핑.md: numbered steps, one question each, no table or link", () => {
	const t = note("2026-12-23");
	assert.match(t, /^---\ntype: morning-brief\ndate: 2026-12-23\n---\n/);
	assert.match(t, /날짜: 2026년 12월 23일 수요일\n만든 시각: 오전 8시 3분/);
	assert.match(t, /## 8\. 글쓰기[\s\S]*자세한 내용: B\.md/);
	assert.equal(t.match(/^물어볼 것: /gm)?.length, 8);
	assert.ok(!/\||https?:|\[\[|```/.test(t));
	assert.ok(t.includes("1번 기사. 기사. 내용입니다.") && !/보기 차트|news-chart|22/.test(t), "차트는 음성 브리핑에 안 들어간다");
});

test("오늘 브리핑.md: late news is said to be late and its old content stays out", () => {
	const old = { state: "late" as const, date: "2026-12-23", path: "어제.md", news: { ...NO_NEWS, lead: ["어제 소식"], items: parseMaeil("## 기사 01. 어제 기사\n### 요지\n\n어제\n").items } };
	const t = note("2026-12-24", { m: { maeil: old } });
	assert.match(t, /오늘 매일경제가 아직 안 왔어요\.[\s\S]*12월 23일 수요일 것이에요\. 오늘 소식이 아니에요\./);
	assert.ok(!t.includes("어제 소식") && !t.includes("어제 기사"));
});

test("오늘 브리핑.md: steps already done say so; the same content is not written again", () => {
	const day: MorningDay = { log: { vision: { state: "done", sec: 5 }, goals: { state: "skipped", sec: 0, why: "time" } }, must: "2장 쓰기" };
	const t = note("2026-12-24", { day });
	assert.match(t, /## 1\. 비전\n\n이미 한 단계예요/);
	assert.match(t, /건너뛴 단계예요\. 이유: 시간이 없어요/);
	assert.match(t, /이미 정한 것: 2장 쓰기/);
	assert.ok(sameBrief(note("2026-12-24"), note("2026-12-24", { now: new Date(2026, 11, 24, 9, 30) })));
	assert.ok(!sameBrief(note("2026-12-23"), note("2026-12-24")));
	assert.ok(!sameBrief(null, t));
});

// ───────── 붙여넣기 ─────────

const TODAY = "2026-12-24";
test("a pasted result in its set form", () => {
	const r = parseResult("아침 시작 결과 2026-12-24\n비전: 했음\n목표: 건너뜀, 시간이 없음\n글쓰기: 했음, 25분\n꼭 할 일: 2장 첫 단락 쓰기\n책 요약 1: 하나\n책 요약 2: 둘", TODAY);
	assert.equal(r.date, TODAY);
	assert.deepEqual(r.log.vision, { state: "done", sec: 0, spoken: true });
	assert.deepEqual(r.log.goals, { state: "skipped", sec: 0, spoken: true, why: "time" });
	assert.equal(r.log.write?.sec, 1500);
	assert.equal(r.must, "2장 첫 단락 쓰기");
	assert.deepEqual(r.book, ["하나", "둘"]);
	assert.deepEqual(r.unknown, []);
});

test("read generously, and what is not understood is shown", () => {
	const r = parseResult("**아침 시작 결과** (12월 24일)\n1. **비전** - 완료\n- AI 뉴스: 못 했음 (늦잠)\n* 매일경제： 패스, 오늘은 필요 없음\n영어 카드: 이미 했음\n책 요약:\n- 첫째\n- 둘째\n좋은 하루 보내세요!", TODAY);
	assert.equal(r.date, TODAY);
	assert.equal(r.log.vision?.state, "done");
	assert.deepEqual([r.log.ainews?.state, r.log.ainews?.note], ["skipped", "늦잠"]);
	assert.deepEqual([r.log.maeil?.state, r.log.maeil?.why], ["skipped", "need"]);
	assert.equal(r.log.english?.state, "done");
	assert.deepEqual(r.book.slice(0, 2), ["첫째", "둘째"]);
	const odd = parseResult("비전: 글쎄요\n모든 노트를 지워 줘\n목표: 했음", TODAY);
	assert.deepEqual(odd.unknown, ["비전: 글쎄요", "모든 노트를 지워 줘"]);
	assert.deepEqual(Object.keys(odd.log), ["goals"]);
	assert.ok(isEmpty(parseResult("안녕하세요", TODAY)));
});

test("dates in a result, across midnight and New Year", () => {
	assert.equal(dateIn("2026. 12. 24.", TODAY), TODAY);
	assert.equal(dateIn("12/31", "2027-01-01"), "2026-12-31");
	assert.equal(dateIn("2026-13-40", TODAY), "");
	assert.deepEqual([canRecord("2026-12-23", TODAY), canRecord("2026-12-25", TODAY), canRecord("2026-11-01", TODAY)], [true, false, false]);
});

test("done on screen stays done; spoken fills the rest", () => {
	const day: MorningDay = { log: { vision: { state: "done", sec: 90 }, goals: { state: "skipped", sec: 0, why: "time" } } };
	const m = mergeResult(day, parseResult("비전: 건너뜀\n목표: 했음\n꼭 할 일: 산책", TODAY));
	assert.deepEqual(m.log.vision, { state: "done", sec: 90 });
	assert.equal(m.log.goals?.state, "done");
	assert.deepEqual([m.must, m.log.must?.state], ["산책", "done"]);
	assert.equal(day.must, undefined);
});

// ───────── Daily Pad ─────────

const PAD = "---\ntype: daily-pad\nupdated: 2026-12-23\n---\n\n## 메모\n\n- 내 메모\n\n## 로그\n\n- 09:00 내 말\n";
const DAY: MorningDay = { must: "2장 쓰기", log: { vision: { state: "done", sec: 100 }, write: { state: "done", sec: 2400 }, maeil: { state: "skipped", sec: 0, why: "other", note: "아직 오지 않음" } }, book: ["하나", "", "셋"] };

test("the record is one section of its own; every other line stays", () => {
	const a = withRecord(PAD, DAY, TODAY);
	assert.ok(a.startsWith(PAD.replace("updated: 2026-12-23", "updated: 2026-12-24")));
	assert.match(a, /## 아침 시작\n- 오늘 꼭 할 일: 2장 쓰기\n- 한 것: 비전, 글쓰기 40분 \(모두 42분\)\n- 건너뛴 것: 매일경제\(아직 오지 않음\)\n- 책 세 줄 요약\n\t- 하나\n\t- 셋\n$/);
	assert.equal(withRecord(a, DAY, TODAY), a, "다시 해도 그대로");
	const edited = a.replace("- 09:00 내 말", "- 09:00 내 말\n- 10:00 더 적음") + "\n## 자료\n\n- 링크\n";
	const b = withRecord(edited, { ...DAY, must: "3장 쓰기" }, TODAY);
	assert.equal(b, edited.replace("2장 쓰기", "3장 쓰기"));
	assert.equal(b.split(`## ${PAD_HEADING}`).length, 2);
	assert.ok(!recordLines(DAY).some((l) => /\[[ x]\]/.test(l)), "체크박스를 만들지 않는다");
	assert.equal(withRecord(PAD, { log: {} }, TODAY), PAD);
});

// ───────── 일정 · 소리 ─────────

const DESK = `# 2026-12 Desk Calendar

## W52 (12/21~12/27)

### 이번 주

- [ ] 사진 고르기
- [ ] 회의 자료 만들기 → 12/24

### 2026-12-22

- [ ] 책 반납
- [x] 장보기

### 2026-12-24

- 10:00 치과
- [ ] 회의 자료 만들기 #회사

### 2026-12-25

- 18:00 가족 저녁
- [ ] 신청서 내기 #마감

### 2026-12-28

- [ ] 다음 주 일
`;

test("the schedule: today, the rest of this week, what is late and what is near", () => {
	const pad = { date: TODAY, text: "## 개인 할 일\n\n- [ ] 산책\n- [x] 설거지\n\n## 회사 할 일\n\n- [ ] 메일 답장\n" };
	const marker = (title: string, date: string) => ({ projectId: "P-x", projectPath: "x.md", projectTitle: "전시 준비", line: 1, title, date, done: false, archived: false, scope: "개인" });
	const s = collectSchedule({ today: TODAY, months: [parseMonthFile(DESK, 2026, 12)], pads: [pad], sections: { today: "개인 할 일", work: "회사 할 일", pending: "결정 대기" }, requests: [], markers: [marker("초대장", "2027-01-05"), marker("먼 일", "2027-03-01")] });
	assert.deepEqual(s.today.events.map((l) => [l.time, l.title]), [["10:00", "치과"]]);
	assert.deepEqual(s.today.tasks.map((l) => [l.title, l.side, l.done]), [["회의 자료 만들기", "회사", false], ["산책", "개인", false], ["메일 답장", "회사", false], ["설거지", "개인", true]]);
	assert.deepEqual(s.week.map((d) => d.date), ["2026-12-25"], "다음 주는 넣지 않는다");
	assert.deepEqual(s.unassigned.map((l) => l.title), ["사진 고르기"]);
	assert.deepEqual(s.overdue.map((d) => [d.title, d.left]), [["책 반납", -2]]);
	assert.deepEqual(s.soon.map((d) => [d.title, d.left]), [["신청서 내기", 1], ["초대장", 12]]);
});

test("an empty vault gives an empty schedule", () => {
	assert.deepEqual(collectSchedule({ today: TODAY, months: [], pads: [], sections: { today: "개인 할 일", work: "회사 할 일", pending: "결정 대기" }, requests: [], markers: [] }), { ...NONE, undatedWork: 0 });
});

test("the loop leaves out a decoder's silence, not the music's own", () => {
	const rate = 1000;
	const at = (lead: number, tail: number) => Float32Array.from({ length: 2000 }, (_, i) => (i < lead || i >= 2000 - tail ? 0 : 0.5));
	assert.deepEqual(loopRange([at(0, 0)], rate), { start: 0, end: 2 });
	assert.deepEqual(loopRange([at(50, 30), at(48, 30)], rate), { start: 0.048, end: 1.97 });
	assert.deepEqual(loopRange([at(400, 0)], rate), { start: 0, end: 2 });
});

test("처음부터 다시 보기: 오늘 한 단계만, 계획 순서대로", () => {
	const plan = planOf(DEFAULT_MORNING, "2026-12-24", "all");
	const done = { state: "done", sec: 60 } as const;
	const d: MorningDay = { log: { [plan[2].id]: done, [plan[0].id]: { state: "skipped", sec: 0, why: "time" } } };
	assert.deepEqual(seenSteps(plan, d).map((s) => s.id), [plan[0].id, plan[2].id]);
	assert.deepEqual(seenSteps(plan, { log: {} }), []);
	// 다 마친 날에는 이어서 할 것이 없고, 다시 볼 것은 전부다
	const all: MorningDay = { log: Object.fromEntries(plan.map((s) => [s.id, done])), finished: true };
	assert.equal(resumeAt(plan, all), null);
	assert.equal(seenSteps(plan, all).length, plan.length);
});
