import { test } from "node:test";
import assert from "node:assert/strict";
import {
	addCreative,
	addMemo,
	creativeStats,
	fileNameOf,
	fmValue,
	netProfit,
	newProductText,
	nextCreativeKey,
	nextProductId,
	parseProduct,
	setCreativeField,
	setFm,
	staleWarning,
	suggestedStage,
	summary,
	unitMargin,
	upsertResult,
} from "../src/shop/model.ts";

// 김하루의 독서 모임 굿즈 가게 (가상)
const NOTE = `---
type: product
id: PR-20260110-1
title: 접이식 북스탠드
stage: 광고
cover: https://example.com/cover.jpg
supplier: 도매처
cost: 4200
price: 19,900
shipping: 3000
created: 2026-01-10
updated: 2026-01-18
---
# 접이식 북스탠드

## 기획
- 문제: 침대에서 책 읽으면 손목이 아프다

## 소재
- A 손목 통증 각도 (creative:: A) (status:: 집행) (video:: https://example.com/a.mp4)
- B 침대 독서 루틴 각도 (creative:: B) (status:: 제작)

## 성과
| 날짜 | 소재 | 노출 | 클릭 | 광고비 | 구매 | 매출 | 출처 |
|---|---|---|---|---|---|---|---|
| 2026-01-15 | A | 12000 | 180 | 45000 | 6 | 119400 | aside 메타 2026-01-16 |
| 2026-01-16 | A | 10000 | 150 | 40000 | 4 | 79600 | aside 메타 2026-01-17 |

## 메모
- 2026-01-18 — B 촬영 끝
`;

test("parseProduct: frontmatter · 소재 · 성과 · 메모 (쉼표 숫자도 읽는다)", () => {
	const p = parseProduct("x/02 산출물/상품/접이식 북스탠드.md", NOTE);
	assert.equal(p.title, "접이식 북스탠드");
	assert.equal(p.stage, "광고");
	assert.equal(p.price, 19900);
	assert.equal(p.creatives.length, 2);
	assert.deepEqual([p.creatives[0].key, p.creatives[0].angle, p.creatives[0].status, p.creatives[0].video], ["A", "손목 통증 각도", "집행", "https://example.com/a.mp4"]);
	assert.equal(p.creatives[1].status, "제작");
	assert.equal(p.results.length, 2);
	assert.equal(p.results[1].revenue, 79600);
	assert.deepEqual(p.memo, ["2026-01-18 — B 촬영 끝"]);
	assert.deepEqual(p.issues, []);
});

test("순이익: 매출 − 원가×구매 − 배송비×구매 − 광고비 − 부가세(10/110) − PG(3.3%)", () => {
	const p = parseProduct("a.md", NOTE);
	const s = summary(p);
	assert.deepEqual(s.totals, { impressions: 22000, clicks: 330, spend: 85000, buys: 10, revenue: 199000 });
	const expected = Math.round(199000 - 4200 * 10 - 3000 * 10 - 85000 - 199000 / 11 - 199000 * 0.033);
	assert.equal(s.net, expected);
	assert.equal(netProfit(p, s.totals), expected);
	assert.equal(s.perUnit, Math.round(expected / 10));
	assert.equal(unitMargin(p), Math.round(19900 - 4200 - 3000 - 19900 / 11 - 19900 * 0.033));
	assert.equal(unitMargin({ price: 19900 }), null);
	assert.equal(summary(parseProduct("b.md", newProductText("PR-1", "새 상품", "2026-01-20"))).net, null);
});

test("소재 비교: 클릭률 · 구매 전환 · 구매당 광고비", () => {
	const [a, b] = creativeStats(parseProduct("a.md", NOTE));
	assert.equal(a.ctr!.toFixed(2), (330 / 22000 * 100).toFixed(2));
	assert.equal(a.cpa, 8500);
	assert.equal(b.ctr, null);
});

test("단계 제안: 집행 소재가 있으면 광고, 이긴 소재가 있으면 판매 중 (제안만)", () => {
	const p = parseProduct("a.md", NOTE);
	assert.equal(suggestedStage(p), null);
	assert.equal(suggestedStage({ ...p, stage: "영상" }), "광고");
	assert.equal(suggestedStage({ ...p, creatives: [{ ...p.creatives[0], status: "이김" }] }), "판매 중");
	assert.equal(suggestedStage({ ...p, stage: "중단" }), null);
});

test("7일 구매 0 경고: 광고비는 나갔는데 최근 7일 구매가 없을 때만", () => {
	const p = parseProduct("a.md", NOTE);
	assert.equal(staleWarning(p, "2026-01-17"), false);
	const zero = upsertResult(upsertResult(NOTE, { date: "2026-01-20", creative: "A", impressions: 5000, clicks: 40, spend: 20000, buys: 0, revenue: 0, source: "x" }), { date: "2026-01-21", creative: "A", impressions: 5000, clicks: 40, spend: 20000, buys: 0, revenue: 0, source: "x" });
	assert.equal(staleWarning(parseProduct("a.md", zero), "2026-01-26"), true);
	assert.equal(staleWarning(parseProduct("a.md", zero), "2026-01-21"), false);
});

test("소재: 다음 글자, 추가, 상태 · 영상 칸 바꾸기", () => {
	const p = parseProduct("a.md", NOTE);
	assert.equal(nextCreativeKey(p), "C");
	const t = addCreative(NOTE, "C", "선물 (포장) 각도");
	const q = parseProduct("a.md", t);
	assert.deepEqual(q.creatives.map((c) => c.key), ["A", "B", "C"]);
	assert.equal(q.creatives[2].angle, "선물 포장 각도");
	assert.equal(q.creatives[2].status, "기획");
	const u = setCreativeField(setCreativeField(t, "B", "status", "이김"), "C", "video", "https://example.com/c.mp4");
	const r = parseProduct("a.md", u);
	assert.equal(r.creatives[1].status, "이김");
	assert.equal(r.creatives[2].video, "https://example.com/c.mp4");
	assert.equal(parseProduct("a.md", setCreativeField(u, "A", "video", null)).creatives[0].video, undefined);
	assert.throws(() => setCreativeField(NOTE, "Z", "status", "짐"));
	// 「## 소재」가 없던 노트에도 만든다.
	const bare = "---\ntype: product\ntitle: x\nstage: 영상\n---\n# x\n\n## 메모\n";
	assert.match(addCreative(bare, "A", "각도"), /## 소재\n- A 각도 \(creative:: A\) \(status:: 기획\)\n\n## 메모/);
});

test("성과 줄: 같은 날짜 · 소재는 바꾸고, 새 줄은 표 끝에", () => {
	const r = { date: "2026-01-16", creative: "A", impressions: 11000, clicks: 160, spend: 41000, buys: 5, revenue: 99500, source: "aside 메타 2026-01-18" };
	const t = upsertResult(NOTE, r);
	const p = parseProduct("a.md", t);
	assert.equal(p.results.length, 2);
	assert.equal(p.results[1].buys, 5);
	const t2 = upsertResult(t, { ...r, date: "2026-01-17", creative: "B" });
	assert.equal(parseProduct("a.md", t2).results.length, 3);
	assert.equal(upsertResult(t2, { ...r, date: "2026-01-17", creative: "B" }), t2);
	const blank = "---\ntitle: x\n---\n# x\n\n## 메모\n";
	assert.equal(parseProduct("a.md", upsertResult(blank, r)).results.length, 1);
});

test("frontmatter 칸 바꾸기 · 새 상품 노트 · id · 파일 이름 · 메모", () => {
	const t = setFm(setFm(NOTE, "stage", "판매 중"), "why", "광고 7일 구매 0");
	assert.equal(fmValue(t, "stage"), "판매 중");
	assert.equal(fmValue(t, "why"), "광고 7일 구매 0");
	assert.equal(fmValue(setFm(t, "cost", null), "cost"), undefined);
	assert.equal(fmValue(setFm(t, "supplier_url", "https://a.b/c?d=1#x"), "supplier_url"), "https://a.b/c?d=1#x");
	const n = parseProduct("n.md", newProductText("PR-20260120-1", "미니 북트럭", "2026-01-20"));
	assert.deepEqual([n.id, n.title, n.stage, n.creatives.length, n.results.length], ["PR-20260120-1", "미니 북트럭", "후보", 0, 0]);
	assert.equal(nextProductId(["PR-20260120-1", "PR-20260120-3", "PR-20260119-9"], "2026-01-20"), "PR-20260120-4");
	assert.equal(fileNameOf("책장/먼지: 커버"), "책장 먼지 커버");
	assert.throws(() => fileNameOf("  "));
	assert.match(addMemo(NOTE, "2026-01-20", "C 기획"), /- 2026-01-18 — B 촬영 끝\n- 2026-01-20 — C 기획\n/);
});
