import assert from "node:assert/strict";
import { test } from "node:test";
import { parseMindmap } from "../../src/mindmap/model.ts";
import { sides, tall, wide, type Box } from "../client/layout.ts";
import { before, MOST, saw, type Versions } from "../server/history.ts";
import { follow, type Node, sayCounts } from "../shared/diff.ts";
import { bodyOf, count, freshNote, isEmpty, type Item, keepName, readNote, setView, touch, withBody } from "../shared/outline.ts";

const tree = (items: readonly Item[]): unknown[] => items.map((i) => (i.children.length ? [i.text, ...tree(i.children)] : i.text));
const read = (t: string) => tree(readNote(t).items);
const NOW = new Date(2026, 0, 5, 7, 10);

test("보통 노트: 제목, 위계, 보기, 말한 그대로", () => {
	const n = readNote("---\nview: 마인드맵\nupdated: 2026-01-05 07:10\n---\n# 전자책\n- 왜 쓰나\n  - 정리하려고\n    - 내 말로\n- 누가 읽나\n\n## 말한 그대로\n- 음 그러니까\n> 책을 쓰고 싶어\n");
	assert.equal(n.view, "마인드맵");
	assert.equal(n.title, "전자책");
	assert.deepEqual(tree(n.items), [["왜 쓰나", ["정리하려고", "내 말로"]], "누가 읽나"]);
	assert.deepEqual(n.said, ["음 그러니까", "책을 쓰고 싶어"]);
});
test("들여쓰기: 탭, 두 칸, 네 칸, 섞인 것, 처음부터 들어간 것", () => {
	const want = [["가", ["나", "다"]], "라"];
	assert.deepEqual(read("- 가\n\t- 나\n\t\t- 다\n- 라"), want);
	assert.deepEqual(read("- 가\n  - 나\n    - 다\n- 라"), want);
	assert.deepEqual(read("- 가\n    - 나\n        - 다\n- 라"), want);
	assert.deepEqual(read("* 가\n  + 나\n\t- 다\n1. 라"), want);
	assert.deepEqual(read("   - 가\n     - 나\n       - 다\n   - 라"), want);
	assert.deepEqual(read("- 가\n\n  - 나\n\n    - 다\n\n- 라"), want);
	assert.deepEqual(read("- 가\r\n  - 나\r\n    - 다\r\n- 라\r\n"), want);
});
test("제목 줄도 위계가 되고, 떠도는 글도 버리지 않는다", () => {
	assert.deepEqual(read("# 제목\n## 가\n### 나\n- 다\n## 라\n그냥 쓴 글\n- 마\n  이어진 줄"), [["가", ["나", "다"]], ["라", "그냥 쓴 글", "마\n이어진 줄"]]);
	assert.deepEqual(read("## 가\n- 나\n# 제목 둘\n# 또 큰 제목\n- 다"), [["가", "나"], ["또 큰 제목", "다"]]);
	assert.equal(readNote("그냥 말\n또 말").items[0].plain, true);
	assert.deepEqual(readNote("- [x] 한 것\n- [ ] 할 것").items, [{ text: "한 것", done: true, children: [] }, { text: "할 것", children: [] }]);
});
test("망가진 머리말: 없거나, 안 닫혔거나, 모르는 말이어도 본문이 남는다", () => {
	assert.equal(readNote("# 제목\n- 가").view, "구조");
	assert.equal(readNote("---\nview: 표로\n---\n# 가").view, "구조");
	assert.equal(readNote("---\nview: 마인드 맵\n---\n# 가").view, "마인드맵");
	assert.equal(readNote("---\nview: mindmap\n---\n").view, "마인드맵");
	for (const t of ["---\nview: 마인드맵\n# 제목\n- 가", "---\nview: 마인드맵\n\n# 제목\n- 가", "\n---\nview: 마인드맵\n---\n# 제목\n- 가", "\uFEFF---\nview: 마인드맵\n---\n# 제목\n- 가"]) {
		const n = readNote(t);
		assert.deepEqual([n.view, n.title, tree(n.items)], ["마인드맵", "제목", ["가"]], JSON.stringify(t));
	}
	assert.deepEqual(read("---\n- 가\n- 나"), ["가", "나"]);
	assert.deepEqual(read("---\ntags:\n- 가\n---\n- 나"), ["나"]);
	assert.equal(bodyOf("---\nview: 구조"), "");
});
test("쓰다 만 파일의 어느 토막에서도 넘어지지 않는다", () => {
	const t = "---\nview: 마인드맵\n---\n# 전자책\n- **왜**\n\t- 정리\n1. 둘\n```\n코드\n```\n## 말한 그대로\n- 말\n";
	for (let i = 0; i <= t.length; i++) {
		const n = readNote(t.slice(0, i));
		assert.ok(n.title && count(n.items) >= 0);
	}
	assert.deepEqual(read("- 가\n- \n-"), ["가"]);
	assert.ok(isEmpty("") && isEmpty(null) && isEmpty(freshNote("", "구조", NOW)) && !isEmpty("- 가"));
});
test("보기와 시각만 바꾸고 나머지 글은 그대로 둔다", () => {
	const t = "---\ntype: mindmap\nview: 구조\n내것: 1\n---\n# 가\n- 나\n";
	assert.equal(setView(t, "마인드맵"), t.replace("구조", "마인드맵"));
	assert.equal(setView("# 가\n- 나", "마인드맵"), "---\nview: 마인드맵\n---\n# 가\n- 나");
	assert.match(setView("---\nview: 구조\n# 가\n- 나", "마인드맵"), /^---\nview: 마인드맵\n---\n# 가\n- 나$/);
	assert.match(touch(t, NOW), /내것: 1\nupdated: 2026-01-05 07:10\n---\n# 가/);
	assert.equal(withBody(t, "# 옛\n- 글", NOW), "---\ntype: mindmap\nview: 구조\n내것: 1\nupdated: 2026-01-05 07:10\n---\n# 옛\n- 글\n");
	assert.equal(bodyOf(withBody("", "# 옛", NOW)), "# 옛");
});
test("보관 이름: 날짜와 제목, 길 밖으로 나가는 글자 없이", () => {
	assert.equal(keepName("# 전자책: 1/2장?", NOW), "2026-01-05 전자책 1 2장.md");
	assert.equal(keepName("# ../../밖", NOW, 2), "2026-01-05 밖 (2).md");
	assert.equal(keepName("- 가", NOW), "2026-01-05 새 생각.md");
});
test("플러그인 마인드맵이 같은 글을 같은 나무로 읽는다", () => {
	const t = "---\ntype: mindmap\nview: 구조\n---\n# 전자책\n- 왜\n  - 정리\n- 누가\n\n## 말한 그대로\n- 말\n";
	const d = parseMindmap(t, "x");
	assert.equal(d.root.topic, "전자책");
	assert.deepEqual(d.root.children.map((c) => [c.topic, ...c.children.map((k) => k.topic)]), [["왜", "정리"], ["누가"]]);
	assert.match(d.after, /말한 그대로/);
});

let id = 0;
const from = (t: string, old: Node[] = []) => follow(old, readNote(t).items, () => ++id);
const flat = (ns: readonly Node[]): Node[] => ns.flatMap((n) => [n, ...flat(n.children)]);
const of = (ns: readonly Node[], text: string) => flat(ns).find((n) => n.text === text)!;
test("바뀐 곳: 더함, 고침, 옮김, 뺌을 가리고 같은 생각은 같은 것으로 안다", () => {
	const a = from("- 가\n  - 책을 쓴다\n- 나\n  - 옮길 것\n  - 뺄 것").nodes;
	const r = from("- 새 갈래\n- 가\n  - 책을 매일 쓴다\n  - 옮길 것\n- 나", a);
	assert.deepEqual(r.counts, { added: 1, edited: 1, moved: 1, gone: 1 });
	assert.equal(sayCounts(r.counts), "1개 더함 · 1개 고침 · 1개 옮김 · 1개 뺌");
	assert.equal(of(r.nodes, "책을 매일 쓴다").id, of(a, "책을 쓴다").id);
	assert.equal(of(r.nodes, "옮길 것").id, of(a, "옮길 것").id);
	assert.equal(of(r.nodes, "가").change, undefined);
	const same = from("- 가\n- 가\n- 가", from("- 가\n- 가").nodes);
	assert.equal(new Set(flat(same.nodes).map((n) => n.id)).size, 3);
	assert.equal(same.counts.added, 1);
	// 갈래 이름을 바꿔도 아래 생각은 그대로
	const b = from("- 왜 쓰나\n  - 하나\n  - 둘").nodes;
	const c = from("- 왜 쓰는가\n  - 하나\n  - 둘", b);
	assert.deepEqual(c.counts, { added: 0, edited: 1, moved: 0, gone: 0 });
});
test("되돌리기: 한 걸음씩 뒤로, 다시 앞으로, 쉰 개까지", () => {
	let v: Versions = { past: [], undone: [] };
	const f = (b: string) => `---\nview: 구조\n---\n${b}\n`;
	for (const b of ["- 1", "- 2", "- 3"]) v = saw(v, f(b));
	assert.equal(saw(v, f("- 3").replace("구조", "마인드맵")), v);
	assert.equal(before(v, f("- 3")), "- 2");
	v = saw(v, f("- 2"));
	assert.equal(before(v, f("- 2")), "- 1");
	assert.deepEqual(v.undone, ["- 3"]);
	v = saw(v, f("- 3"));
	assert.deepEqual(v, { past: ["- 1", "- 2", "- 3"], undone: [] });
	assert.equal(before(v, null), "- 3");
	assert.equal(before(v, ""), "- 3");
	for (let i = 0; i < 80; i++) v = saw(v, f(`- n${i}`));
	assert.equal(v.past.length, MOST);
});
test("맵: 겹치지 않고, 갈래는 있던 쪽에 남는다", () => {
	let n = 0;
	const box = (kids: Box[] = [], h = 34): Box => ({ id: ++n, w: 130, h, kids });
	const root = box([box([box(), box([box(), box()])]), box([box(), box()]), box([box([], 80)]), box(), box([box(), box(), box()])], 50);
	for (const f of [wide, tall]) {
		const r = f(root, new Map());
		const all: Box[] = [];
		const walk = (b: Box) => (all.push(b), b.kids.forEach(walk));
		walk(root);
		assert.equal(r.at.size, all.length);
		for (const a of all)
			for (const b of all) {
				if (a.id >= b.id) continue;
				const [p, q] = [r.at.get(a.id)!, r.at.get(b.id)!];
				assert.ok(Math.abs(p.x - q.x) >= (a.w + b.w) / 2 || Math.abs(p.y - q.y) >= (a.h + b.h) / 2, `${f.name} ${a.id} ${b.id}`);
			}
		const more = f({ ...root, kids: [...root.kids, box()] }, r.side);
		for (const k of root.kids) assert.equal(more.side.get(k.id), r.side.get(k.id));
	}
	assert.equal(sides([], new Map()).size, 0);
});
