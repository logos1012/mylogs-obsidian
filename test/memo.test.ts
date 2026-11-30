import { test } from "node:test";
import assert from "node:assert/strict";
import { appendToSection } from "../src/writer.ts";

// memo.ts imports obsidian; the line rule is small enough to check through the same steps.
const memoLines = (text: string) => text.replace(/\r\n/g, "\n").split("\n").map((l) => l.replace(/\s+$/, "")).filter((l) => l.trim()).map((l) => (/^\s*[-*+]\s/.test(l) ? l : `- ${l.trim()}`));

test("빠른 메모: each line a list line; written lists stay; appended to 메모", () => {
	assert.deepEqual(memoLines("회의실 예약 확인\n\n- [ ] 견적 다시 보기\n  링크 https://x"), ["- 회의실 예약 확인", "- [ ] 견적 다시 보기", "- 링크 https://x"]);
	const pad = "## 개인 할 일\n\n## 메모\n- 아침 생각\n\n## 로그\n";
	assert.equal(appendToSection(pad, "메모", memoLines("점심 때 떠오름").join("\n")), "## 개인 할 일\n\n## 메모\n- 아침 생각\n- 점심 때 떠오름\n\n## 로그\n");
});

test("회사 메모: an older pad without the section gets it right under 「메모」", () => {
	const pad = "## 개인 할 일\n\n## 회사 할 일\n\n## 메모\n- 아침 생각\n\n## 로그\n- 09:12 출근\n\n## 자료\n";
	assert.equal(
		appendToSection(pad, "회사 메모", "- 견적서 양식 바꾸기"),
		"## 개인 할 일\n\n## 회사 할 일\n\n## 메모\n- 아침 생각\n\n## 회사 메모\n- 견적서 양식 바꾸기\n\n## 로그\n- 09:12 출근\n\n## 자료\n",
	);
	const again = appendToSection(appendToSection(pad, "회사 메모", "- 하나"), "회사 메모", "- 둘");
	assert.match(again, /## 회사 메모\n- 하나\n- 둘\n\n## 로그/);
});
