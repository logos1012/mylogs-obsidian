import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanSvg } from "../src/study/svg.ts";

const OK = '<svg viewBox="0 0 1200 675"><rect x="10" y="10" width="200" height="80" rx="12" fill="#eef"/><text x="20" y="60">토큰 → 작업</text><defs><marker id="a"/></defs><path d="M0 0L9 9" marker-end="url(#a)"/></svg>';

test("a plain diagram passes: namespace added, size read from the viewBox", () => {
	const r = cleanSvg(`<?xml version="1.0"?>\n<!-- note -->\n${OK}`);
	assert.equal(r.width, 1200);
	assert.equal(r.height, 675);
	assert.match(r.svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 1200 675">/);
	assert.doesNotMatch(r.svg, /<!--/);
});

test("width and height without a viewBox are turned into one", () => {
	const r = cleanSvg('<svg width="800" height="400"><circle r="5"/></svg>');
	assert.deepEqual([r.width, r.height], [800, 400]);
	assert.match(r.svg, /viewBox="0 0 800 400"/);
	assert.doesNotMatch(r.svg, /\swidth=/);
});

test("anything that could run or load something is refused", () => {
	for (const bad of [
		'<svg viewBox="0 0 100 100"><script>alert(1)</script></svg>',
		'<svg viewBox="0 0 100 100"><foreignObject/></svg>',
		'<svg viewBox="0 0 100 100"><image href="https://x/y.png"/></svg>',
		'<svg viewBox="0 0 100 100"><rect onclick="x()"/></svg>',
		'<svg viewBox="0 0 100 100"><rect fill="url(https://x)"/></svg>',
		'<svg viewBox="0 0 100 100"><a href="https://x"><rect/></a></svg>',
		'<svg viewBox="0 0 100 100"><style>*{}</style></svg>',
	]) assert.throws(() => cleanSvg(bad), /./, bad);
	assert.throws(() => cleanSvg("<div>x</div>"), /svg/);
	assert.throws(() => cleanSvg('<svg><rect/></svg>'), /viewBox/);
	assert.throws(() => cleanSvg('<svg viewBox="0 0 10 10"><rect/></svg>'), /viewBox/, "too small to be a diagram");
	assert.doesNotThrow(() => cleanSvg('<svg viewBox="0 0 400 300"><rect fill="url(#g)"/><linearGradient id="g"/></svg>'));
});
