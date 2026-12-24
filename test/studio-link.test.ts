import assert from "node:assert/strict";
import { test } from "node:test";
import { parseRequestNote } from "../src/work-inbox/model.ts";
import { readStudio, withoutStudio } from "../src/work-inbox/studio-link.ts";

const BLOCK = `<!-- studio:start -->
**[▶ 스튜디오에서 만들기](wakeupjake://ep/3%ED%99%94%20%EC%8B%9C%ED%97%98)**

진행: ✓ 대본 확정 / ✓ 그림 16/16 / ▶ 참고자료 0/5 확정 / · 자막 0/13 확정 / ? 모름

마지막 갱신: 2026-03-04 16:37
<!-- studio:end -->
`;
const note = (fm: string, summary: string) => `---\ntype: work-request\nid: R-20260304-1\ntitle: 시험\nstatus: 작성 중\n${fm}---\n\n# 시험\n\n## 요청 요약\n${summary}\n- 남길 결과물\n\n## 작성할 것\n- 그림\n`;

test("the app's lines: address, steps, time; hidden from 요청 요약", () => {
	const r = parseRequestNote("a.md", note('studio_ep: "3화 시험"\nstudio_stage: "참고자료"\n', BLOCK))!;
	assert.equal(r.studio!.url, "wakeupjake://ep/3%ED%99%94%20%EC%8B%9C%ED%97%98");
	assert.equal(r.studio!.stage, "참고자료");
	assert.equal(r.studio!.updated, "2026-03-04 16:37");
	assert.deepEqual(r.studio!.steps.map((s) => [s.state, s.text]), [["done", "대본 확정"], ["done", "그림 16/16"], ["now", "참고자료 0/5 확정"], ["todo", "자막 0/13 확정"], ["", "? 모름"]]);
	assert.equal(withoutStudio(r.sections.get("요청 요약")!), "- 남길 결과물");
	assert.match(r.sections.get("요청 요약")!, /studio:start/);
});

test("without studio_ep nothing changes, also when the lines are there", () => {
	assert.equal(parseRequestNote("a.md", note("", BLOCK))!.studio, null);
});

test("no lines, or another address: the address comes from studio_ep", () => {
	const want = `wakeupjake://ep/${encodeURIComponent("3화 (시험)/끝")}`;
	assert.deepEqual(readStudio("3화 (시험)/끝", "", "- 글"), { url: want, stage: "", steps: [], updated: "" });
	for (const bad of ["https://example.com/x", "file:///etc/passwd", "wakeupjake://run/x"]) assert.equal(readStudio("3화 (시험)/끝", "", BLOCK.replace(/wakeupjake:[^)]+/, bad))!.url, want);
});

test("an unclosed block hides nothing; CRLF is read", () => {
	assert.equal(withoutStudio("<!-- studio:start -->\n글\n- 남김"), "<!-- studio:start -->\n글\n- 남김");
	assert.equal(readStudio("a", "", BLOCK.replace(/\n/g, "\r\n"))!.steps.length, 5);
	assert.equal(withoutStudio(`${BLOCK}\n- 글`.replace(/\n/g, "\r\n")), "- 글");
});
