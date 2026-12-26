import { test } from "node:test";
import assert from "node:assert/strict";
import { countNodes, fromMe, isMindmapText, newMindmapText, parseMindmap, serializeMindmap, setFmRaw, toMe } from "../src/mindmap/model.ts";

const TEXT = `---
type: mindmap
layout: right
collapsed: ["1"]
colors: {"0": "#e8a33d"}
updated: 2026-12-01
---
앞에 적은 말.

# 여름 여행

- 바다
	- 부산
	- 강릉
	  여러 줄
- 산
  - 지리산
-

뒤에 남긴 메모.
`;

test("parse: heading, nested list (tabs and spaces), continuation, state", () => {
	const d = parseMindmap(TEXT, "파일");
	assert.equal(d.root.topic, "여름 여행");
	assert.equal(d.layout, "right");
	assert.equal(d.before, "앞에 적은 말.");
	assert.equal(d.after, "뒤에 남긴 메모.\n");
	assert.deepEqual(
		d.root.children.map((c) => c.topic),
		["바다", "산", ""],
	);
	assert.equal(d.root.children[0].children[1].topic, "강릉\n여러 줄");
	assert.equal(d.root.children[1].children[0].topic, "지리산");
	assert.equal(d.root.children[1].collapsed, true);
	assert.equal(d.root.children[0].color, "#e8a33d");
	assert.equal(countNodes(d.root), 6);
});

test("serialize round-trips and keeps the text around the outline", () => {
	const d = parseMindmap(TEXT);
	const out = serializeMindmap(d, new Date(2026, 11, 20));
	assert.match(out, /^---\ntype: mindmap\nlayout: right\ncollapsed: \["1"\]\ncolors: \{"0":"#e8a33d"\}\nupdated: 2026-12-20\n---\n앞에 적은 말\.\n\n# 여름 여행\n\n- 바다\n\t- 부산\n\t- 강릉\n\t  여러 줄\n- 산\n\t- 지리산\n-\n\n뒤에 남긴 메모\.\n$/);
	const again = parseMindmap(out);
	assert.deepEqual(again.root, d.root);
	assert.equal(serializeMindmap(again, new Date(2026, 11, 20)), out);
});

test("Mind Elixir conversion keeps folds and colors", () => {
	const d = parseMindmap(TEXT);
	const me = toMe(d.root);
	assert.equal(me.root, true);
	assert.equal(me.children![1].expanded, false);
	assert.equal(me.children![0].branchColor, "#e8a33d");
	assert.deepEqual(fromMe(me), d.root);
});

test("new file, no heading, plain notes", () => {
	const t = newMindmapText("새 생각", new Date(2026, 11, 20));
	assert.ok(isMindmapText(t));
	const d = parseMindmap(t);
	assert.equal(d.root.topic, "새 생각");
	assert.equal(d.root.children.length, 0);
	const noHead = parseMindmap("- 가\n- 나\n", "이름");
	assert.equal(noHead.root.topic, "이름");
	assert.equal(noHead.root.children.length, 2);
	const plain = parseMindmap("그냥 글", "이름");
	assert.equal(plain.before, "그냥 글");
	assert.match(serializeMindmap(plain, null), /그냥 글\n\n# 이름\n/);
});

test("setFmRaw replaces block values and removes keys", () => {
	const head = "---\ntype: mindmap\ncollapsed:\n  - \"0\"\n  - \"1\"\ntitle: x\n---\n";
	assert.equal(setFmRaw(head, "collapsed", '["2"]'), '---\ntype: mindmap\ncollapsed: ["2"]\ntitle: x\n---\n');
	assert.equal(setFmRaw(head, "collapsed", null), "---\ntype: mindmap\ntitle: x\n---\n");
	assert.equal(setFmRaw("", "layout", "down"), "---\nlayout: down\n---\n");
});

import { DEFAULT_MAP_PREFS, lineColor, mapFontDef, parseMapPrefs } from "../src/mindmap/mood.ts";

test("mind map mood prefs: junk → defaults, valid values kept", () => {
	assert.deepEqual(parseMapPrefs(null), DEFAULT_MAP_PREFS);
	assert.deepEqual(parseMapPrefs({ mood: "lava", font: "x", music: "yes", volume: 9 }), { ...DEFAULT_MAP_PREFS, volume: 1 });
	const p = parseMapPrefs({ mood: "night", font: "myungjo", music: false, ambience: false, keys: false, volume: 0.2 });
	assert.equal(p.mood, "night");
	assert.equal(p.font, "myungjo");
	assert.equal(p.music, false);
	assert.equal(p.volume, 0.2);
	assert.notEqual(lineColor("night"), lineColor("paper"));
	assert.equal(mapFontDef("plain").label, "기본");
	assert.equal(mapFontDef("brush").label, "붓펜");
});

// the notes of 「생각 노트」 (an app of its own, ~/Documents/note-live) open as a map with one more key
test("「생각 노트」의 글을 같은 나무로 읽는다", () => {
	const d = parseMindmap("---\ntype: mindmap\nview: 구조\n---\n# 전자책\n- 왜\n  - 정리\n- 누가\n\n## 말한 그대로\n- 말\n", "x");
	assert.equal(d.root.topic, "전자책");
	assert.deepEqual(d.root.children.map((c) => [c.topic, ...c.children.map((k) => k.topic)]), [["왜", "정리"], ["누가"]]);
	assert.match(d.after, /말한 그대로/);
});
