import { test } from "node:test";
import assert from "node:assert/strict";
import { setPadLineTime } from "../src/pending/defer.ts";

const PAD = `---
type: daily-pad
date: 2026-11-30
updated: 2026-11-29
---

# 2026-11-30 (월)

## 개인 할 일
- [ ] 독서 모임 발제문 쓰기 #마감
- [ ] 10:00 동네 서점 들르기

## 회사 할 일
`;

test("setPadLineTime adds, moves and removes the leading time", () => {
	const a = setPadLineTime(PAD, "개인 할 일", { offset: 0, line: "- [ ] 독서 모임 발제문 쓰기 #마감" }, "14:00~15:30", "2026-11-30");
	assert.ok(a.ok);
	assert.ok(a.ok && a.text.includes("- [ ] 14:00~15:30 독서 모임 발제문 쓰기 #마감\n"));
	assert.ok(a.ok && a.text.includes("updated: 2026-11-30"));
	const b = setPadLineTime(PAD, "개인 할 일", { offset: 1, line: "- [ ] 10:00 동네 서점 들르기" }, "11:00~12:00", "2026-11-30");
	assert.ok(b.ok && b.text.includes("- [ ] 11:00~12:00 동네 서점 들르기\n"));
	const c = setPadLineTime(PAD, "개인 할 일", { offset: 1, line: "- [ ] 10:00 동네 서점 들르기" }, "", "2026-11-30");
	assert.ok(c.ok && c.text.includes("- [ ] 동네 서점 들르기\n"));
	const d = setPadLineTime(PAD, "개인 할 일", { offset: 1, line: "- [ ] 바뀐 줄" }, "09:00", "2026-11-30");
	assert.equal(d.ok, false);
});
