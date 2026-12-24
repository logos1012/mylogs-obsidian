import { test } from "node:test";
import assert from "node:assert/strict";
import { COVER_STYLE, coverArgs, coverPrompt, oldCoverPath } from "../src/projects/cover-model.ts";
import { parseHiggsOutput } from "../src/studio/youtube-model.ts";
import { nextAction } from "../src/projects/workspace.ts";

test("이미지 프롬프트: 템플릿 노트의 코드 블록을 쓰고, 없으면 기본", () => {
	const own = coverPrompt("# 노트\n```\nDraw {{설명}} in {{공통 화풍}}\n```\n", "동네\n 텃밭");
	assert.equal(own, `Draw 동네 텃밭 in ${COVER_STYLE}`);
	for (const note of [null, "코드 블록 없음", "```\n자리 없음\n```"]) {
		const p = coverPrompt(note, "값이 $& 인 텃밭");
		assert.ok(p.includes("representing: 값이 $& 인 텃밭.") && p.includes(COVER_STYLE) && !p.includes("{{"));
	}
});

test("이미지 인자: 참고 그림은 있을 때만", () => {
	assert.ok(!coverArgs("").includes("--image"));
	assert.deepEqual(coverArgs("/a b/글쓰기.jpg").slice(-2), ["--image", "/a b/글쓰기.jpg"]);
});

test("바꾸기 전 그림은 이전 버전 폴더로", () => {
	assert.equal(oldCoverPath("99 작업실/cover.png", "2026-12-24 153000"), "99 작업실/90 이전 버전/cover 2026-12-24 153000.png");
});

test("다음 액션: 첫 열린 체크박스, 필드 없이", () => {
	const hub = (body: string) => `---\ntype: project\n---\n## 다음 액션\n${body}\n\n## 막힌 점\n- [ ] 아님\n`;
	assert.equal(nextAction(hub("- [x] 끝난 것\n- [ ] **1장** 쓰기 (task:: T-1)")), "1장 쓰기");
	assert.equal(nextAction(hub("- 그냥 줄")), "");
});

test("Higgsfield 답: 보낸 참고 그림이 아니라 완성된 그림의 주소", () => {
	const params = { medias: [{ data: { id: "ref", url: "https://x.net/ref.jpg" }, role: "image" }] };
	const job = { id: "j1", min_result_url: "https://x.net/out_min.webp", params, result_url: "https://x.net/out.png", status: "completed" };
	assert.deepEqual(parseHiggsOutput(JSON.stringify([job])), { url: "https://x.net/out.png", job: "j1" });
	assert.equal(parseHiggsOutput(JSON.stringify([{ id: "j2", params, status: "failed" }])), null);
	assert.ok(!coverPrompt(null, "텃밭.").includes(".."));
});
