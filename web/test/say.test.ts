import assert from "node:assert/strict";
import { test } from "node:test";
import { heardDays, withHeard } from "../server/heard.ts";
import { inboxSkeleton, oneLine, saidList, withSaid } from "../server/inbox.ts";
import { parseRegistry } from "../../src/morning/listen-model.ts";

test("받은 표현: 한 줄로 만들고, 줄의 칸으로 읽힐 것은 없앤다", () => {
	assert.equal(oneLine("  이건 \n\n좀\t애매한데 \r\n"), "이건 좀 애매한데");
	assert.equal(oneLine("가::나 (at:: 2020-01-01 00:00) 다:::라"), "가:나 (at: 2020-01-01 00:00) 다:라");
	assert.equal(oneLine(" \n "), "");
	const x = withSaid(null, oneLine("## 정리한 것 (괄호) (at::x)"), "2026-01-02", "07:05");
	assert.deepEqual(saidList(x.text), [{ text: "## 정리한 것 (괄호) (at:x)", at: "2026-01-02 07:05" }]);
});

test("받은 표현: 없으면 만들고, 「받은 것」 끝에 붙이고, 같은 글은 다시 넣지 않는다", () => {
	const one = withSaid(null, "하나", "2026-01-02", "07:05");
	assert.equal(one.text, inboxSkeleton("2026-01-02").replace("## 받은 것\n", "## 받은 것\n\n- 하나 (at:: 2026-01-02 07:05)\n"));
	const two = withSaid(one.text, "둘", "2026-01-03", "08:00");
	assert.equal(two.count, 2);
	assert.equal(two.text, one.text.replace("07:05)\n", "07:05)\n- 둘 (at:: 2026-01-03 08:00)\n").replace("updated: 2026-01-02", "updated: 2026-01-03"));
	assert.deepEqual(withSaid(two.text, "하나", "2026-01-04", "09:00"), { text: two.text, already: true, count: 2 });
	// one that was tidied may be sent again; CRLF stays CRLF
	const tidied = one.text.replace("- 하나 (at:: 2026-01-02 07:05)\n\n", "").replace("## 정리한 것\n", "## 정리한 것\n- 하나\n").replace(/\n/g, "\r\n");
	const again = withSaid(tidied, "하나", "2026-01-02", "10:00");
	assert.equal(again.count, 1);
	assert.ok(again.text.includes("## 받은 것\r\n\r\n- 하나 (at:: 2026-01-02 10:00)\r\n\r\n## 정리한 것\r\n- 하나\r\n"));
	assert.doesNotMatch(again.text, /[^\r]\n/);
});

test("받은 표현: 머리글이 지워졌으면 다시 놓는다", () => {
	const x = withSaid("# 받은 표현\n\n## 정리한 것\n- 옛것\n", "새것", "2026-01-02", "07:00");
	assert.equal(x.text, "# 받은 표현\n\n## 받은 것\n\n- 새것 (at:: 2026-01-02 07:00)\n\n## 정리한 것\n- 옛것\n");
});

const line = (id: string, more = "") => `- [제목 (1) [2]](https://youtu.be/${id}) (sec:: 61) (added:: 2026-01-01) (state:: ready)${more} [[길/제목 (${id})|교재]]`;
const list = ["# 듣기 목록", "", "## 넣을 링크", "- https://youtu.be/ccccccccccc", "", "## 교재 (2개)", "", line("aaaaaaaaaaa"), line("bbbbbbbbbbb", " (heard:: 2026-01-05)"), ""].join("\r\n");

test("들은 교재: 그 줄의 (state::) 뒤에만 적고, 빼면 그대로 돌아온다", () => {
	const x = withHeard(list, "aaaaaaaaaaa", "2026-02-03")!;
	assert.equal(x.heard, "2026-02-03");
	assert.equal(x.text, list.replace(line("aaaaaaaaaaa"), line("aaaaaaaaaaa", " (heard:: 2026-02-03)")));
	assert.deepEqual(heardDays(x.text), { aaaaaaaaaaa: "2026-02-03", bbbbbbbbbbb: "2026-01-05" });
	assert.equal(withHeard(x.text, "aaaaaaaaaaa", null)!.text, list);
	// a day that is there stays
	assert.deepEqual(withHeard(list, "bbbbbbbbbbb", "2026-03-03"), { text: list, heard: "2026-01-05" });
	assert.equal(withHeard(list, "ccccccccccc", "2026-03-03"), null);
	assert.equal(withHeard(list, "ddddddddddd", null), null);
	// the plugin reads the same lessons, now with the day
	const bare = (t: string) => parseRegistry(t).lessons.map((l) => ({ ...l, heard: "" }));
	assert.deepEqual(bare(x.text), bare(list));
	assert.equal(parseRegistry(x.text).lessons.find((l) => l.id === "aaaaaaaaaaa")?.heard, "2026-02-03");
});
