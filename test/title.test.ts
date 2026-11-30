import { test } from "node:test";
import assert from "node:assert/strict";
import { joinTitle, splitTitle } from "../src/title.ts";

test("splitTitle: 제목 — 세부", () => {
	assert.deepEqual(splitTitle("부산 출장 — KTX 07:30, 숙소 해운대"), { title: "부산 출장", detail: "KTX 07:30, 숙소 해운대" });
	assert.deepEqual(splitTitle("독서 모임 발제문"), { title: "독서 모임 발제문", detail: "" });
	assert.deepEqual(splitTitle("가족 여행 — 경주 — 1박"), { title: "가족 여행", detail: "경주 — 1박" });
	assert.deepEqual(splitTitle("— 시작이 대시"), { title: "— 시작이 대시", detail: "" });
	assert.deepEqual(splitTitle("A—B 붙은 대시"), { title: "A—B 붙은 대시", detail: "" });
});

test("joinTitle: round trip, line breaks in 세부 become ; ", () => {
	assert.equal(joinTitle("부산 출장", "KTX 07:30"), "부산 출장 — KTX 07:30");
	assert.equal(joinTitle("부산 출장", ""), "부산 출장");
	assert.equal(joinTitle(" 부산 출장 ", "KTX\n숙소 해운대"), "부산 출장 — KTX; 숙소 해운대");
	const t = "가족 여행 — 경주 — 1박";
	const p = splitTitle(t);
	assert.equal(joinTitle(p.title, p.detail), t);
});
