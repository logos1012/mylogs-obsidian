import assert from "node:assert/strict";
import { test } from "node:test";
import { chapterOf } from "../src/book/model.ts";
import { fromBox, lineEnds, MUST, mustLeft, pagesRead, parsePage, reached, readFrom, readWord, saveKind, signed, splitNote, stoppedAt, toBox, wroteBefore, wroteToday } from "../src/morning/do-model.ts";
import { DEFAULT_MORNING, mergeMorning, type MorningDay, planOf } from "../src/morning/model.ts";
import { recordLines, reportOf, withRecord } from "../src/morning/record.ts";

const S = mergeMorning(undefined);
const ALL = [0, 1, 2, 3, 4, 5, 6];

test("글쓰기 · 책 읽기 · 영어 are on every day; 콘텐츠 기획 is off", () => {
	for (const id of MUST) assert.deepEqual(DEFAULT_MORNING.steps.find((s) => s.id === id), { id, on: true, minutes: { write: 40, topic: 15, read: 20, english: 10 }[id as "write"], days: ALL });
	assert.equal(DEFAULT_MORNING.steps.find((s) => s.id === "plan")?.on, false);
	for (const date of ["2026-12-20", "2026-12-22", "2026-12-24", "2026-12-26"]) assert.deepEqual(planOf(S, date, "all").slice(-4).map((s) => s.id), ["write", "topic", "read", "english"]);
	// 주제 글 is a step of its own since 0.98.0: settings saved before it get it right after 글쓰기
	const old = mergeMorning({ steps: DEFAULT_MORNING.steps.filter((s) => s.id !== "topic").map((s) => (s.id === "write" ? { ...s, minutes: 30 } : s)) });
	assert.deepEqual(old.steps.slice(old.steps.findIndex((s) => s.id === "write")).map((s) => [s.id, s.on, s.minutes]).slice(0, 2), [["write", true, 30], ["topic", true, 15]]);
	// someone's saved choice stays
	const kept = mergeMorning({ steps: [{ id: "read", on: false, minutes: 20, days: [1] }, { id: "plan", on: true, minutes: 40, days: [1, 3] }] });
	assert.deepEqual(kept.steps.find((s) => s.id === "read"), { id: "read", on: false, minutes: 20, days: [1] });
	assert.equal(kept.steps.find((s) => s.id === "plan")?.on, true);
	assert.deepEqual([S.readGoal, S.readTitle, mergeMorning({ readGoal: 0 }).readGoal, mergeMorning({ readGoal: "15", readTitle: " 책 " }).readGoal, mergeMorning({ readTitle: " 책 " }).readTitle], [10, "", 10, 15, "책"]);
});

test("the must-do steps not done are 못 한 것: skipped ones and ones never reached", () => {
	const plan = planOf(S, "2026-12-24", "all");
	const d: MorningDay = { log: { vision: { state: "done", sec: 60 }, goals: { state: "skipped", sec: 0, why: "time" }, write: { state: "done", sec: 1200 }, read: { state: "skipped", sec: 5, why: "time" } } };
	assert.deepEqual(mustLeft(plan, d), [{ id: "topic" }, { id: "read", log: d.log.read }, { id: "english" }]);
	assert.deepEqual(mustLeft(plan, { log: Object.fromEntries(MUST.map((id) => [id, { state: "done", sec: 1 }])) }), []);
	// a step turned off is not owed
	assert.deepEqual(mustLeft(plan.filter((s) => s.id !== "english"), d).map((x) => x.id), ["topic", "read"]);
	const r = reportOf(d, plan);
	assert.deepEqual(r.skipped.map((x) => x.id), ["goals"], "못 한 것은 건너뛴 것에 또 나오지 않는다");
	assert.deepEqual(r.left.map((x) => x.id), ["topic", "read", "english"]);
	assert.deepEqual(reportOf(d).left, [], "계획을 모르면 못 한 것도 없다");
});

test("what was written today is counted from the text itself", () => {
	const ch = (body: string) => chapterOf("책/01 가.md", `---\ntitle: 가\n---\n\n${body}`).chars;
	const before = ch("# 가\n\n어제 쓴 글");
	const after = ch("# 가\n\n어제 쓴 글\n\n오늘 쓴 글 열 자다");
	assert.ok(after > before);
	const w = { book: "책", start: 1000 + before, now: 1000 + after };
	assert.equal(wroteToday(w), after - before);
	assert.equal(wroteToday(undefined), 0);
	assert.equal(wroteToday({ book: "책", start: 500, now: 480 }), -20, "지운 날은 줄어든다");
	assert.deepEqual([signed(1234), signed(-20), signed(0)], ["+1,234", "−20", "0"]);
});

test("the day before: its writing reaches to this morning's start, in the same book", () => {
	const days: Record<string, MorningDay> = {
		"2026-12-21": { log: {}, wrote: { book: "다른 책", start: 0, now: 900 } },
		"2026-12-22": { log: {}, wrote: { book: "책", start: 1000, now: 1300 } },
		"2026-12-23": { log: {} },
		"2026-12-24": { log: {}, wrote: { book: "책", start: 1500, now: 1600 } },
	};
	// 300 in the morning routine and 200 later that day
	assert.deepEqual(wroteBefore(days, "2026-12-24", days["2026-12-24"].wrote), { date: "2026-12-22", chars: 500 });
	assert.deepEqual(wroteBefore(days, "2026-12-24"), { date: "2026-12-22", chars: 300 });
	assert.equal(wroteBefore(days, "2026-12-21"), null);
	assert.deepEqual(wroteBefore(days, "2026-12-24", { book: "다른 책", start: 950, now: 950 }), { date: "2026-12-21", chars: 950 });
});

test("a chapter goes through the text box and comes back byte for byte", () => {
	for (const text of ["---\ntitle: 가\n---\n\n# 가\n\n글\n", "\uFEFF---\r\ntitle: 가\r\n---\r\n\r\n# 가\r\n\r\n글\r\n", "속성 없는 글\n\n둘째 줄", "", "---\ntitle: 가\n---\n"]) {
		const { head, body } = splitNote(text);
		const sep = lineEnds(body);
		assert.ok(sep);
		assert.equal(head + fromBox(toBox(body), sep!), text);
		assert.ok(!toBox(body).includes("\r"));
	}
	assert.deepEqual(splitNote("---\ntitle: 가\n---\n\n\n글"), { head: "---\ntitle: 가\n---\n\n\n", body: "글" });
	assert.equal(splitNote("--- 줄\n글").head, "");
	assert.equal(lineEnds("가\r\n나\n다"), null, "섞인 줄바꿈은 여기서 고치지 않는다");
	assert.equal(lineEnds("가\r나"), null);
});

test("saving never writes over a file that changed elsewhere", () => {
	const base = "---\na: 1\n---\n\n글";
	assert.equal(saveKind(base, base, base), "none");
	assert.equal(saveKind(base, base, `${base} 더`), "write");
	assert.equal(saveKind(base, `${base} 남이`, base), "reload", "내가 쓴 것이 없으면 바뀐 글을 받는다");
	assert.equal(saveKind(base, `${base} 남이`, `${base} 내가`), "conflict", "둘 다 바뀌면 쓰지 않는다");
	assert.equal(saveKind(base, `${base} 같이`, `${base} 같이`), "none", "같은 글이면 쓸 것이 없다");
	// a change of the properties alone (sync, 「책 쓰기」) is a change too
	assert.equal(saveKind(base, base.replace("a: 1", "a: 2"), `${base} 내가`), "conflict");
});

test("where the writing stopped", () => {
	assert.deepEqual(stoppedAt("# 가\n\n첫 문단\n\n## 둘째 **소제목**\n\n- 목록 줄\n\n마지막 [[링크|문장]]이다.\n\n"), { heading: "둘째 소제목", line: "마지막 문장이다." });
	assert.deepEqual(stoppedAt("```\n# 코드 안\n```\n"), { heading: "", line: "" });
	assert.deepEqual(stoppedAt(""), { heading: "", line: "" });
});

test("pages: yesterday's last page is today's first, and ten pages show", () => {
	const days: Record<string, MorningDay> = {
		"2026-12-20": { log: {}, read: { title: "다른 책", from: 1, to: 40 } },
		"2026-12-22": { log: {}, read: { title: "사피엔스", from: 100, to: 112 } },
		"2026-12-23": { log: {}, read: { title: "사피엔스", from: 112, to: 0 } },
		"2026-12-24": { log: {}, read: { title: "사피엔스", from: 112, to: 125 } },
	};
	assert.equal(readFrom(days, "2026-12-24", "사피엔스"), 112, "끝 쪽을 적지 않은 날은 건너뛴다");
	assert.equal(readFrom(days, "2026-12-25", " 사피엔스 "), 125);
	assert.equal(readFrom(days, "2026-12-25", "다른 책"), 40);
	assert.equal(readFrom(days, "2026-12-25", "새 책"), null);
	assert.equal(readFrom(days, "2026-12-25", ""), 125);
	assert.equal(readFrom(days, "2026-12-20", "다른 책"), null);
	assert.deepEqual([pagesRead({ title: "", from: 112, to: 122 }), pagesRead({ title: "", from: 112, to: 112 }), pagesRead({ title: "", from: 0, to: 30 }), pagesRead({ title: "", from: 30, to: 12 }), pagesRead(undefined)], [10, 0, 0, 0, 0]);
	assert.deepEqual([reached({ title: "", from: 112, to: 122 }, 10), reached({ title: "", from: 112, to: 121 }, 10), reached({ title: "", from: 1, to: 6 }, 5), reached(undefined, 10)], [true, false, true, false]);
	assert.deepEqual([parsePage(" 120 "), parsePage("0"), parsePage("12쪽"), parsePage(""), parsePage("-3"), parsePage("1.5")], [120, null, null, null, null, null]);
	assert.deepEqual([readWord({ title: " 사피엔스 ", from: 112, to: 125 }), readWord({ title: "", from: 5, to: 9 }), readWord({ title: "사피엔스", from: 112, to: 0 }), readWord(undefined)], ["《사피엔스》 112→125쪽 (13쪽)", "5→9쪽 (4쪽)", "《사피엔스》", ""]);
});

test("the record says what was left, how much was written and which pages were read", () => {
	const plan = planOf(S, "2026-12-24", "all");
	const d: MorningDay = {
		log: { vision: { state: "done", sec: 60 }, write: { state: "done", sec: 1500 }, read: { state: "skipped", sec: 0, why: "time" } },
		wrote: { book: "책", start: 1000, now: 1420, title: "1장 시작" },
		read: { title: "사피엔스", from: 112, to: 118 },
		book: ["하나", "", "셋"],
	};
	assert.deepEqual(recordLines(d, plan), [
		"- 한 것: 비전, 글쓰기 25분 (모두 26분)",
		"- 못 한 것: 주제 글, 책 읽고 요약 · 내 생각(시간이 없어요), 영어",
		"- 오늘 쓴 글: +420자 (「1장 시작」)",
		"- 읽은 책: 《사피엔스》 112→118쪽 (6쪽)",
		"- 책 세 줄 요약",
		"\t- 하나",
		"\t- 셋",
	]);
	// without those the lines are as they were before
	assert.deepEqual(recordLines({ log: { vision: { state: "done", sec: 60 } } }), ["- 한 것: 비전 (모두 1분)"]);
	const pad = "---\ntype: daily-pad\nupdated: 2026-12-23\n---\n\n## 메모\n\n- 내 메모\n";
	const out = withRecord(pad, d, "2026-12-24", plan);
	assert.ok(out.includes("## 아침 시작\n- 한 것: 비전, 글쓰기 25분 (모두 26분)\n- 못 한 것: "));
	assert.ok(out.includes("- 내 메모"));
	assert.equal(withRecord(out, d, "2026-12-24", plan), out, "다시 써도 같다");
});
