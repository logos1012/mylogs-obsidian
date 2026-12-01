import { test } from "node:test";
import assert from "node:assert/strict";
import { byDue, dayNum, dueLabel, isoOf, linkedDots, markState, shortLabel, timelineRange } from "../src/projects/milestone-timeline-model.ts";

const TODAY = "2026-11-30";

test("markState / dueLabel: 달성, 지남, 2주 안, 예정, 날짜 없음", () => {
	assert.equal(markState({ done: true, due: "2026-11-01" }, TODAY), "done");
	assert.equal(markState({ done: false, due: "2026-11-25" }, TODAY), "overdue");
	assert.equal(markState({ done: false, due: "2026-12-05" }, TODAY), "soon");
	assert.equal(markState({ done: false, due: "2027-01-31" }, TODAY), "planned");
	assert.equal(markState({ done: false }, TODAY), "undated");
	assert.equal(markState({ done: false, due: "2026-11-25" }, TODAY, true), "done");
	assert.equal(dueLabel({ done: false, due: "2026-11-25" }, TODAY), "5일 지남");
	assert.equal(dueLabel({ done: false, due: "2026-12-05" }, TODAY), "D-5");
	assert.equal(dueLabel({ done: false, due: TODAY }, TODAY), "오늘");
});

test("shortLabel: cuts at 「 — 」 or 「: 」, then to the limit", () => {
	assert.equal(shortLabel("굿즈 견적 받기 — 3곳 비교"), "굿즈 견적 받기");
	assert.equal(shortLabel("자사몰 결제 준비 완료: lastsallim.com 연결"), "자사몰 결제 준비 완료");
	assert.equal(shortLabel("독서 모임 발제문을 모두 모아 소책자로 묶어 인쇄하기", 12), "독서 모임 발제문을…");
});

test("timelineRange covers every date, today and the start with a margin", () => {
	const r = timelineRange(["2026-12-20", "2026-11-25"], TODAY, "2026-11-16");
	assert.equal(isoOf(r.from), "2026-11-06");
	assert.equal(isoOf(r.to), "2027-01-13");
	assert.equal(dayNum("2026-12-01") - dayNum(TODAY), 1);
});

test("linkedDots: dated copies of the linked 묶음 and its 하위 할 일; undated ones counted", () => {
	const hub = "## 할 일\n- 창간호 준비 (task:: T-a) (project:: P-x) (ms:: M-1)\n  - [ ] 표지 고르기 (task:: T-b)\n  - 원고 받기 (task:: T-c) (project:: P-x)\n- 다른 일 (task:: T-d) (project:: P-x) (ms:: M-2)\n";
	const t = (id: string, date: string | undefined, state: "scheduled" | "done" = "scheduled") => ({ path: "d.md", index: 0, line: "", id, projectId: "P-x", title: id, state, kind: "desk" as const, date });
	const r = linkedDots(hub, [t("T-c", "2026-12-03"), t("T-c", undefined), t("T-d", "2026-12-04")], "M-1");
	assert.deepEqual(r.dots.map((d) => d.date), ["2026-12-03"]);
});

test("byDue: 목표일 순서(이른 날이 위), 같은 날은 허브 순서, 날짜 없음은 맨 아래", () => {
	const items = [
		{ text: "독서 모임 발제문", due: "2026-12-04" },
		{ text: "굿즈 시안", due: undefined },
		{ text: "모임 장소 예약", due: "2026-12-02" },
		{ text: "회원 명단 정리", due: "2026-12-04" },
		{ text: "후기 모음", due: undefined },
	];
	assert.deepEqual(byDue(items).map((i) => i.text), ["모임 장소 예약", "독서 모임 발제문", "회원 명단 정리", "굿즈 시안", "후기 모음"]);
	assert.equal(items[0].text, "독서 모임 발제문", "원래 배열은 그대로");
});
