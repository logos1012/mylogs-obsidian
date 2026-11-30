import { test } from "node:test";
import assert from "node:assert/strict";
import { parseMonthFile } from "../src/desk/model.ts";
import { planToDeskMonth, runPlan } from "../src/desk/ops.ts";

const NOV = `---
type: desk-calendar
month: 2026-11
updated: 2026-11-01
---

# 2026-11 Desk Calendar

## 이달 중
- [ ] 동네 서점 지도 초안 — 지도 앱 비교부터
- [ ] 독서 모임 굿즈 견적 받기 #회사

## W48 (11/23~11/29)

### 이번 주

### 2026-11-23
`;
const DEC = `---
type: desk-calendar
month: 2026-12
updated: 2026-11-01
---

# 2026-12 Desk Calendar

## 이달 중
- [ ] 연말 감사 카드 쓰기

## W49 (11/30~12/06)

### 2026-12-01
`;

test("planToDeskMonth: [>] → [[Dec#이달 중]] here, the copy at the end of December's 이달 중", () => {
	const src = parseMonthFile(NOV, 2026, 11).during.find((x) => x.item.text.startsWith("독서 모임"))!;
	const r = runPlan(planToDeskMonth(src, "2026-12", "03 Desk Calendar/2026/2026-12", "2026-11-30"), { "2026-11": NOV, "2026-12": DEC });
	assert.ok(r.ok, JSON.stringify(r));
	assert.match(r.files["2026-11"], /- \[>\] 독서 모임 굿즈 견적 받기 → \[\[03 Desk Calendar\/2026\/2026-12#이달 중\]\] \(moved:: 1\) #회사\n/);
	assert.match(r.files["2026-12"], /## 이달 중\n- \[ \] 연말 감사 카드 쓰기\n- \[ \] 독서 모임 굿즈 견적 받기 \(moved:: 1\) #회사\n/);
	assert.match(r.files["2026-12"], /^updated: 2026-11-30$/m);
});
