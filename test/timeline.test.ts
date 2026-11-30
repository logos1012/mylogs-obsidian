import { test } from "node:test";
import assert from "node:assert/strict";
import { blockLength, layoutColumns, parseTimeRange, rangeText, snapMinutes } from "../src/timeline.ts";

test("parseTimeRange", () => {
	assert.deepEqual(parseTimeRange("09:30"), { start: 570, end: null });
	assert.deepEqual(parseTimeRange("9:30~11:00"), { start: 570, end: 660 });
	assert.deepEqual(parseTimeRange("23:00~01:00"), { start: 1380, end: null });
	assert.equal(parseTimeRange("25:00"), null);
	assert.equal(parseTimeRange("회의"), null);
	assert.equal(blockLength({ start: 600, end: null }), 60);
});

test("rangeText and snapping", () => {
	assert.equal(rangeText(600, 690), "10:00~11:30");
	assert.equal(rangeText(1380, 1440), "23:00~23:59");
	assert.equal(snapMinutes(614), 600);
	assert.equal(snapMinutes(616), 630);
});

test("layoutColumns: overlaps sit side by side, separate clusters reset", () => {
	const r = layoutColumns([
		{ start: 540, end: 600 },
		{ start: 570, end: 630 },
		{ start: 600, end: 660 },
		{ start: 720, end: null },
	]);
	assert.deepEqual(r[0], { col: 0, cols: 2 });
	assert.deepEqual(r[1], { col: 1, cols: 2 });
	assert.deepEqual(r[2], { col: 0, cols: 2 });
	assert.deepEqual(r[3], { col: 0, cols: 1 });
});
