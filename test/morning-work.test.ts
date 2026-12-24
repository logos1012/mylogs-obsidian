import { test } from "node:test";
import assert from "node:assert/strict";
import { byTime, type Due, type Line, type Schedule, scheduleOf, workCount, workRows } from "../src/morning/collect.ts";
import { mustPicks, mustWorkPicks, todaySentences, workSentence } from "../src/morning/brief.ts";

const TODAY = "2026-12-25";
const line = (title: string, side: "개인" | "회사", x: Partial<Line> = {}): Line => ({ title, detail: "", time: "", kind: "task", side, done: false, due: false, request: "", ...x });
const due = (title: string, side: "개인" | "회사", left: number, x: Partial<Due> = {}): Due => ({ title, side, date: "", left, from: "할 일", project: "", request: "", ...x });
const S: Schedule = {
	today: { events: [line("치과", "개인", { kind: "event", time: "10:00" }), line("주간 회의", "회사", { kind: "event", time: "14:00" })], tasks: [line("2장 쓰기", "개인"), line("결재 올리기", "회사"), line("메일 회신", "회사", { done: true })] },
	inbox: [due("예산 회신", "회사", 0, { from: "업무함", request: "R-1" }), due("세금 신고", "개인", 3, { from: "업무함", request: "R-2" })],
	undated: 3,
	undatedWork: 2,
	week: [{ date: "2026-12-26", lines: [line("러닝", "개인"), line("보고서 초안", "회사")] }, { date: "2026-12-27", lines: [line("발표 준비", "회사")] }],
	unassigned: [line("책 반납", "개인"), line("출장 정산", "회사")],
	overdue: [due("계약 검토", "회사", -2, { from: "업무함", request: "R-3" }), due("서점 가기", "개인", -1)],
	soon: [due("예산 회신", "회사", 0, { from: "업무함", request: "R-1" }), due("촬영 납품", "회사", 5, { from: "마일스톤", project: "VP" }), due("세금 신고", "개인", 3, { from: "업무함", request: "R-2" })],
};
const titles = (xs: readonly { title: string }[]) => xs.map((x) => x.title);

test("a schedule splits into the person's own and 회사, nothing lost and nothing shared", () => {
	const own = scheduleOf(S, "개인");
	const work = scheduleOf(S, "회사");
	assert.deepEqual(titles(own.today.events), ["치과"]);
	assert.deepEqual(titles(own.today.tasks), ["2장 쓰기"]);
	assert.deepEqual(titles(own.inbox), ["세금 신고"]);
	assert.deepEqual(own.week, [{ date: "2026-12-26", lines: [S.week[0].lines[0]] }]); // a day with 회사 일 only is not a day of the person's week
	assert.deepEqual(titles(own.unassigned), ["책 반납"]);
	assert.deepEqual(titles(own.overdue), ["서점 가기"]);
	assert.deepEqual(titles(own.soon), ["세금 신고"]);
	assert.equal(own.undated, 1);
	assert.equal(work.undated, 2);
	assert.deepEqual(titles(work.today.tasks), ["결재 올리기", "메일 회신"]);
	assert.deepEqual(work.week.map((d) => d.date), ["2026-12-26", "2026-12-27"]);
	for (const k of ["inbox", "unassigned", "overdue", "soon"] as const) assert.equal(own[k].length + work[k].length, S[k].length);
	// an older schedule without the count: every 마감 없는 건 stays with the person
	assert.equal(scheduleOf({ ...S, undatedWork: undefined }, "개인").undated, 3);
	assert.deepEqual(scheduleOf(own, "개인"), own);
});

test("회사 업무 rows: each thing once, late first, done last, plain titles and days", () => {
	const today = workRows(S, "today", TODAY);
	assert.deepEqual(today.map((r) => [r.title, r.time, r.left, r.done]), [["주간 회의", "14:00", 0, false], ["결재 올리기", "", 0, false], ["예산 회신", "", 0, false], ["메일 회신", "", 0, true]]);
	assert.deepEqual(workCount(today), { all: 4, today: 3, late: 0 });
	const week = workRows(S, "week", TODAY);
	assert.deepEqual(week.map((r) => [r.title, r.date, r.left]), [["보고서 초안", "2026-12-26", 1], ["발표 준비", "2026-12-27", 2], ["출장 정산", "", null]]);
	assert.deepEqual(workCount(week), { all: 3, today: 0, late: 0 });
	const dues = workRows(S, "dues", TODAY);
	assert.deepEqual(dues.map((r) => [r.title, r.left]), [["계약 검토", -2], ["예산 회신", 0], ["촬영 납품 (VP)", 5]]);
	assert.deepEqual(workCount(dues), { all: 3, today: 1, late: 1 });
	// nothing of the person's is in any of them
	for (const p of ["today", "week", "dues"] as const) for (const r of workRows(S, p, TODAY)) assert.ok(!["치과", "2장 쓰기", "세금 신고", "러닝", "책 반납", "서점 가기"].includes(r.title));
	// the same thing written twice shows once
	const twice: Schedule = { ...S, today: { events: [], tasks: [line("예산 회신", "회사")] } };
	assert.deepEqual(titles(workRows(twice, "today", TODAY)), ["예산 회신"]);
	assert.deepEqual(workRows(scheduleOf(S, "개인"), "today", TODAY), []);
});

test("the day is told as the person's own; 회사 업무 is one sentence after it", () => {
	const say = todaySentences(S);
	assert.deepEqual(say, ["오늘 일정은 1개예요. 오전 10시 치과예요.", "할 일은 1개 남았어요. 2장 쓰기예요.", "가장 급한 건 「세금 신고」고, 마감이 3일 뒤예요.", "밀린 일이 1개 있어요. 오늘 하나만 정리해도 충분해요.", "회사 업무는 3개예요. 오늘까지가 3개예요."]);
	assert.equal(workSentence(S, ["week", "dues"], TODAY), "회사 업무는 6개예요. 오늘까지가 1개, 밀린 것이 1개예요.");
	assert.equal(workSentence(scheduleOf(S, "개인"), ["today", "week", "dues"], TODAY), "");
	const done: Schedule = { ...scheduleOf(S, "개인"), today: { events: [], tasks: [line("메일 회신", "회사", { done: true })] } };
	assert.equal(workSentence(done, ["today"]), "");
});

test("꼭 할 일: the person's own first, 회사 업무 as a group of its own", () => {
	assert.deepEqual(mustPicks(S), ["세금 신고", "2장 쓰기", "서점 가기", "책 반납"]);
	assert.deepEqual(mustWorkPicks(S), ["계약 검토", "결재 올리기", "예산 회신", "촬영 납품"]);
	assert.deepEqual(mustWorkPicks(scheduleOf(S, "개인")), []);
});

test("lines with a time come before lines without one", () => {
	const xs = [line("없음", "개인"), line("오후", "개인", { time: "14:00" }), line("아침", "개인", { time: "9:00" })];
	assert.deepEqual([...xs].sort(byTime).map((l) => l.title), ["아침", "오후", "없음"]);
});
