import assert from "node:assert/strict";
import { test } from "node:test";
import { chapterOf } from "../src/book/model.ts";
import { type GoalCard, ownGoals } from "../src/morning/collect.ts";
import { chapterDone, chapterOrder, chapterToOpen, laterOf, parseMapSide } from "../src/morning/do-model.ts";
import { navTabs } from "../src/ui/nav-tabs.ts";

const ch = (path: string, status: string, chars = 0, target = 0) => ({ path, status, chars, target });

test("a chapter is written when its own status says so; without a status, when it reached its length", () => {
	assert.equal(chapterDone(ch("a", "쓰기 전", 9000, 5000)), false);
	assert.equal(chapterDone(ch("a", "초고", 10, 5000)), true);
	assert.equal(chapterDone(ch("a", "완료")), true);
	assert.equal(chapterDone(ch("a", "", 5000, 5000)), true);
	assert.equal(chapterDone(ch("a", "", 4999, 5000)), false);
	assert.equal(chapterDone(ch("a", "", 300, 0)), false);
});

test("the status is read from the chapter's frontmatter", () => {
	assert.equal(chapterOf("b/01 하나.md", "---\nstatus: 초고\ntarget_chars: 4000\n---\n# 하나\n\n글\n").status, "초고");
	assert.equal(chapterOf("b/01 하나.md", "# 하나\n\n글\n").status, "");
});

test("the chapter to open: the last one while it is being written, then the next one to write", () => {
	const book = [ch("0", "초고"), ch("1", "쓰기 전"), ch("2", "쓰기 전"), ch("3", "초고"), ch("4", "쓰기 전")];
	assert.equal(chapterToOpen(book, "1")?.path, "1");
	// the last one is written: on to the next that is not, skipping written ones
	assert.equal(chapterToOpen(book, "0")?.path, "1");
	assert.equal(chapterToOpen(book.map((c) => (c.path === "2" ? { ...c, status: "초고" } : c)), "2")?.path, "4");
	// past the end: round to the start
	assert.equal(chapterToOpen(book.map((c) => (c.path === "4" ? { ...c, status: "초고" } : c)), "4")?.path, "1");
	// nothing known: the first one to write
	assert.equal(chapterToOpen(book, "")?.path, "1");
	assert.equal(chapterToOpen(book, "gone")?.path, "1");
	// picked by hand: that one, written or not
	assert.equal(chapterToOpen(book, "1", "3")?.path, "3");
	// all written: where it was
	const done = book.map((c) => ({ ...c, status: "초고" }));
	assert.equal(chapterToOpen(done, "2")?.path, "2");
	assert.equal(chapterToOpen(done, "")?.path, "0");
	assert.equal(chapterToOpen([], "1"), null);
});

test("the picker lists chapters to write first, in book order, then the written ones", () => {
	const book = [ch("0", "초고"), ch("1", "쓰기 전"), ch("2", "초고"), ch("3", "쓰기 전")];
	assert.deepEqual(chapterOrder(book).map((c) => c.path), ["1", "3", "0", "2"]);
});

test("the chapter worked on last is the later of this step's and the book studio's", () => {
	assert.equal(laterOf({ path: "a", at: 5 }, { path: "b", at: 9 }), "b");
	assert.equal(laterOf({ path: "a", at: 9 }, { path: "b", at: 5 }), "a");
	assert.equal(laterOf({ path: "", at: 9 }, { path: "b", at: 5 }), "b");
	assert.equal(laterOf({ path: "a", at: 0 }, { path: "", at: 0 }), "a");
	assert.equal(laterOf({ path: "", at: 0 }, { path: "", at: 0 }), "");
});

test("the mind map beside the text: closed unless it was left open", () => {
	assert.deepEqual(parseMapSide(null), { open: false, scope: "" });
	assert.deepEqual(parseMapSide("{broken"), { open: false, scope: "" });
	assert.deepEqual(parseMapSide(JSON.stringify({ open: true, scope: "book" })), { open: true, scope: "book" });
	assert.deepEqual(parseMapSide({ open: "yes", scope: 3 }), { open: false, scope: "" });
});

test("the morning's goals are the person's own: 회사 goals are left out", () => {
	const card = (title: string, side: "개인" | "회사"): GoalCard => ({ title, now: "", target: "", due: "", dday: "", percent: null, side, paused: false, subs: [], path: `${title}.md` });
	const all = [card("전자책", "개인"), card("기관 보고", "회사"), card("유튜브", "개인")];
	assert.deepEqual(ownGoals(all).map((g) => g.title), ["전자책", "유튜브"]);
	assert.deepEqual(ownGoals([card("기관 보고", "회사")]), []);
});

test("Study and Media are not tabs unless switched on, but show while their own screen is open", () => {
	const views = [{ type: "mylogs-daily-pad" }, { type: "mylogs-flywheel" }, { type: "mylogs-study" }, { type: "mylogs-media" }];
	const types = (cur: string, on?: { study?: boolean; media?: boolean }) => navTabs(views, cur, on).map((v) => v.type);
	assert.deepEqual(types("mylogs-daily-pad", { study: false, media: false }), ["mylogs-daily-pad", "mylogs-flywheel"]);
	assert.deepEqual(types("mylogs-daily-pad", undefined), ["mylogs-daily-pad", "mylogs-flywheel"]);
	assert.deepEqual(types("mylogs-study", { study: false, media: false }), ["mylogs-daily-pad", "mylogs-flywheel", "mylogs-study"]);
	assert.deepEqual(types("mylogs-daily-pad", { study: true, media: false }), ["mylogs-daily-pad", "mylogs-flywheel", "mylogs-study"]);
	assert.deepEqual(types("mylogs-daily-pad", { study: true, media: true }), views.map((v) => v.type));
});
