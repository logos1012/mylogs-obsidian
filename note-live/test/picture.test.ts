import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { promptOf, resultOf, Studio, wordsOf } from "../server/picture.ts";

const NOTE = "---\nview: 구조\n---\n# 여름이 산책\n- 준비\n  - **물** 300ml\n  - [x] 목줄\n- 여름이가 갈 곳\n\n## 말한 그대로\n- 비밀 이야기\n";

test("보내는 글: 말한 그대로는 빼고, 숨길 말은 바꾸고, 숫자는 그대로", () => {
	const w = wordsOf(NOTE, { 여름이: "개", 여름이가: "개가" });
	assert.equal(w, "개 산책\n- 준비\n  - 물 300ml\n  - (완료) 목줄\n- 개가 갈 곳");
	assert.ok(promptOf(w).includes(w));
});
test("결과 주소를 찾는다", () => {
	assert.equal(resultOf('[{"result_url":"https://x.test/a.jpeg","n":1}]'), "https://x.test/a.jpeg");
	assert.equal(resultOf("no"), "");
});

const done = async (s: Studio) => {
	for (let i = 0; i < 300 && (await s.state(NOTE)).busy; i++) await new Promise((r) => setTimeout(r, 20));
	return s.state(NOTE);
};
test("누를 때만 한 장, 한 번에 하나, 노트가 바뀌면 알린다", async () => {
	const dir = mkdtempSync(join(tmpdir(), "note-pic-"));
	const s = new Studio({ data: dir, command: join(dir, "hf"), changed: () => undefined });
	assert.equal((await s.state(NOTE)).ready, false);
	// printed as the real command prints it; the test has no https of its own
	const url = "https://pictures.example.test/a.jpeg";
	writeFileSync(join(dir, "hf"), `#!/bin/sh\necho x >> "${dir}/calls"\nsleep 0.1\necho '[{"result_url":"${url}"}]'\n`);
	chmodSync(join(dir, "hf"), 0o755);
	const real = globalThis.fetch;
	const asked: string[] = [];
	globalThis.fetch = (async (u: string) => (asked.push(String(u)), new Response(Buffer.concat([Buffer.from([0xff, 0xd8]), Buffer.alloc(3000)])))) as typeof fetch;
	try {
		assert.deepEqual([(await s.state(NOTE)).ready, (await s.state(NOTE)).picture], [true, null]);
		assert.equal(s.start("---\nview: 구조\n---\n"), false);
		assert.equal(s.start(NOTE), true);
		assert.equal(s.start(NOTE), false);
		const r = await done(s);
		assert.equal(r.error, "");
		assert.equal(r.picture!.same, true);
		assert.equal((await s.read(r.picture!.name))!.length, 3002);
		assert.equal((await s.state(`${NOTE}- 더`)).picture!.same, false);
		assert.equal(s.read("../config.json"), null);
		assert.deepEqual([asked, readFileSync(join(dir, "calls"), "utf8")], [[url], "x\n"]);
	} finally {
		globalThis.fetch = real;
	}
	writeFileSync(join(dir, "hf"), "#!/bin/sh\necho 'not logged in' >&2\nexit 1\n");
	assert.equal(s.start(NOTE), true);
	assert.equal((await done(s)).error, "login");
});
