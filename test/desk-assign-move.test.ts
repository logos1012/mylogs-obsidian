import { test } from "node:test";
import assert from "node:assert/strict";
import { parseMonthFile, type DeskItem, type MonthData } from "../src/desk/model.ts";
import { deleteCascade, pairedCopies, planAssignDay, planDelete, planRemoveDate, runPlan, type Plan } from "../src/desk/ops.ts";

const TODAY = "2026-11-30";
// 김하루's week: one 이번 주 line already on two days (one done), and an 인박스 parent.
const NOV = `---
type: desk-calendar
month: 2026-11
updated: 2026-11-01
---

# 2026-11 Desk Calendar

## 이달 중
- [ ] 독서 모임 발제문 쓰기 → W48

## W48 (11/23~11/29)

### 이번 주
- [ ] 독서 모임 발제문 쓰기 → 11/24, 11/25
- [ ] 동네 서점 지도 초안

### 2026-11-23
### 2026-11-24
- [ ] 독서 모임 발제문 쓰기
### 2026-11-25
- [x] 독서 모임 발제문 쓰기
### 2026-11-26
### 2026-11-27
### 2026-11-28
### 2026-11-29
`;

function load(t = NOV): MonthData[] {
	return [parseMonthFile(t, 2026, 11)];
}
function alloc(ms: MonthData[], text: string): DeskItem {
	return ms[0].weeks.get("2026-11-23")!.alloc!.find((x) => x.item.text === text)!;
}
function run(plan: Plan, t = NOV): string {
	const r = runPlan(plan, { "2026-11": t });
	assert.ok(r.ok, JSON.stringify(r));
	return r.files["2026-11"];
}
const day = (t: string, d: string) => {
	const lines = t.split("\n");
	const at = lines.indexOf(`### ${d}`);
	const out: string[] = [];
	for (let i = at + 1; i < lines.length && !/^#{2,3} /.test(lines[i]); i++) if (lines[i].trim()) out.push(lines[i]);
	return out.join("\n");
};

test("drop on another day moves the open copy (the done one stays)", () => {
	const ms = load();
	const a = alloc(ms, "독서 모임 발제문 쓰기");
	const out = run(planAssignDay(a, "2026-11-27", TODAY, pairedCopies(a, ms)));
	assert.ok(out.includes("- [ ] 독서 모임 발제문 쓰기 → 11/25, 11/27\n"));
	assert.equal(day(out, "2026-11-24"), "");
	assert.equal(day(out, "2026-11-25"), "- [x] 독서 모임 발제문 쓰기");
	assert.equal(day(out, "2026-11-27"), "- [ ] 독서 모임 발제문 쓰기");
	assert.match(planAssignDay(a, "2026-11-27", TODAY, pairedCopies(a, ms)).what, /11\/24 → 11\/27 옮김/);
});

test("⌥ drop (no moveFrom) adds a date", () => {
	const ms = load();
	const a = alloc(ms, "독서 모임 발제문 쓰기");
	const out = run(planAssignDay(a, "2026-11-27", TODAY));
	assert.ok(out.includes("→ 11/24, 11/25, 11/27\n"));
	assert.equal(day(out, "2026-11-24"), "- [ ] 독서 모임 발제문 쓰기");
	assert.equal(day(out, "2026-11-27"), "- [ ] 독서 모임 발제문 쓰기");
});

test("unassigned line: first drop is a plain assignment", () => {
	const ms = load();
	const a = alloc(ms, "동네 서점 지도 초안");
	const out = run(planAssignDay(a, "2026-11-26", TODAY, pairedCopies(a, ms)));
	assert.ok(out.includes("- [ ] 동네 서점 지도 초안 → 11/26\n"));
	assert.equal(day(out, "2026-11-26"), "- [ ] 동네 서점 지도 초안");
});

test("date chip ×: removes the date and the open copy; refuses a done day", () => {
	const ms = load();
	const a = alloc(ms, "독서 모임 발제문 쓰기");
	const out = run(planRemoveDate(a, "2026-11-24", pairedCopies(a, ms), TODAY));
	assert.ok(out.includes("- [ ] 독서 모임 발제문 쓰기 → 11/25\n"));
	assert.equal(day(out, "2026-11-24"), "");
	const r = runPlan(planRemoveDate(a, "2026-11-25", pairedCopies(a, ms), TODAY), { "2026-11": NOV });
	assert.equal(r.ok, false);
});

test("deleting the 이번 주 line removes the open day copy; done stays unless withDone", () => {
	const ms = load();
	const a = alloc(ms, "독서 모임 발제문 쓰기");
	assert.equal(deleteCascade(a, ms).length, 1);
	const out = run(planDelete(a, ms, TODAY));
	assert.ok(!out.includes("### 이번 주\n- [ ] 독서 모임 발제문 쓰기"));
	assert.ok(out.includes("- [ ] 독서 모임 발제문 쓰기\n\n## W48")); // 인박스 line lost its → W48
	assert.equal(day(out, "2026-11-24"), "");
	assert.equal(day(out, "2026-11-25"), "- [x] 독서 모임 발제문 쓰기");
	const all = run(planDelete(a, ms, TODAY, { withDone: true }));
	assert.equal(day(all, "2026-11-25"), "");
});

test("deleting the 인박스 line removes the 이번 주 copy and open day copies", () => {
	const ms = load();
	const d = ms[0].during[0];
	const out = run(planDelete(d, ms, TODAY));
	assert.ok(!out.includes("독서 모임 발제문 쓰기 → W48"));
	assert.ok(!out.includes("→ 11/24, 11/25"));
	assert.equal(day(out, "2026-11-24"), "");
	assert.equal(day(out, "2026-11-25"), "- [x] 독서 모임 발제문 쓰기");
});
