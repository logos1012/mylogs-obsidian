import { test } from "node:test";
import assert from "node:assert/strict";
import { addToWallInbox, inboxBody, parseWallInbox, removeFromWallInbox } from "../src/wall/inbox.ts";
import { parseWallYear } from "../src/wall/parse.ts";

const BASE = "---\ntype: wall-calendar\nyear: 2026\n---\n\n# 2026 Wall Calendar\n\n## 2026-01\n\n## 2026-02\n- [ ] 2/14 독서 모임 발제\n";

test("addToWallInbox makes the section before the first month, then appends", () => {
	const a = addToWallInbox(BASE, "- [ ] 동네 서점 지도 초안");
	assert.match(a, /# 2026 Wall Calendar\n\n## 인박스\n- \[ \] 동네 서점 지도 초안\n\n## 2026-01/);
	const b = addToWallInbox(a, "- [ ] 굿즈 견적 받기 #회사");
	const inbox = parseWallInbox(b);
	assert.deepEqual(inbox.lines.map((l) => [l.item.text, l.side]), [["동네 서점 지도 초안", "개인"], ["굿즈 견적 받기", "회사"]]);
	assert.match(b, /굿즈 견적 받기 #회사\n\n## 2026-01/);
});

test("inbox lines are not month lines or issues for the Wall parser", () => {
	const t = addToWallInbox(BASE, "- [ ] 동네 서점 지도 초안");
	const y = parseWallYear(t, 2026);
	assert.equal(y.issues.filter((x) => /인박스|서점/.test(x.raw)).length, 0);
	assert.equal(y.months[0].lines.length, 0);
	assert.equal(y.months[1].lines.length, 1);
});

test("removeFromWallInbox by index, or by text when the file moved", () => {
	const t = addToWallInbox(addToWallInbox(BASE, "- [ ] 하나"), "- [ ] 둘");
	const two = parseWallInbox(t).lines[1];
	const r = removeFromWallInbox(t, two.index, two.line)!;
	assert.deepEqual(parseWallInbox(r).lines.map((l) => l.item.text), ["하나"]);
	const shifted = "\n" + t;
	const r2 = removeFromWallInbox(shifted, two.index, two.line)!;
	assert.deepEqual(parseWallInbox(r2).lines.map((l) => l.item.text), ["하나"]);
	assert.equal(removeFromWallInbox(r, 0, "- [ ] 없음"), null);
});

test("inboxBody strips the marker and checkbox", () => {
	assert.equal(inboxBody("- [ ] 굿즈 견적 받기 — 3곳 비교 #회사"), "굿즈 견적 받기 — 3곳 비교 #회사");
});
