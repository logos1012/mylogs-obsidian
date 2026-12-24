import { test } from "node:test";
import assert from "node:assert/strict";
import { DAYS, feeds, isTalkedAbout, mergeItems, parseBing, parseGeek, parseGoogle, parseHn, parseSuggest, parseVideoIds, parseVideos, promptTopics, rankTopics, relatedVideos, scoreReason, scoreTopic, topicMaterial, type TopicItem, topicsReply, viewsText, youtubeSearchUrl } from "../src/studio/topics.ts";

const NOW = Date.UTC(2026, 0, 14, 12);
const H = 3_600_000;
const item = (o: Partial<TopicItem>): TopicItem => ({ src: "news", title: "제목", outlets: ["가나일보"], url: "https://example.com/a", direct: true, at: NOW - H, reaction: 0, note: "", ...o });
const DATE = new Date(NOW - H).toUTCString();

test("구글 뉴스: 제목 끝의 언론 이름을 떼고, 본문이 바로 열리지 않는 주소로 표시한다", () => {
	const [a] = parseGoogle(`<rss><item><title>AI &amp; 일 - 가나일보</title><link>https://news.google.com/rss/articles/x</link><pubDate>${DATE}</pubDate><source url="https://example.com">가나일보</source></item></rss>`);
	assert.deepEqual([a.title, a.outlets, a.direct], ["AI & 일", ["가나일보"], false]);
});

test("Bing 뉴스: 원문 주소와 요약을 꺼낸다", () => {
	const [a] = parseBing(`<item><title>서&#183;논술</title><link>http://www.bing.com/news/apiclick.aspx?ref=x&amp;url=https%3a%2f%2fexample.com%2fnews%2f1&amp;c=1</link><description>요약 &lt;b&gt;글&lt;/b&gt;</description><pubDate>${DATE}</pubDate><News:Source>다라뉴스</News:Source></item>`);
	assert.deepEqual([a.title, a.url, a.note, a.outlets, a.direct], ["서·논술", "https://example.com/news/1", "요약 글", ["다라뉴스"], true]);
});

test("GeekNews는 AI 이야기만, Hacker News는 추천과 댓글을 더한다", () => {
	const e = (t: string) => `<entry><title><![CDATA[${t}]]></title><id>https://example.com/t</id><published>${new Date(NOW).toISOString()}</published><content><![CDATA[<li>내용</li>]]></content></entry>`;
	assert.deepEqual(parseGeek(e("자전거로 둘러보기") + e("Email 도구") + e("AI 에이전트 이야기")).map((x) => x.title), ["AI 에이전트 이야기"]);
	const [h] = parseHn(JSON.stringify({ hits: [{ title: "T", url: "javascript:alert(1)", points: 100, num_comments: 20, created_at_i: NOW / 1000, objectID: "7" }] }));
	assert.deepEqual([h.reaction, h.url], [120, "https://news.ycombinator.com/item?id=7"]);
	assert.deepEqual(parseSuggest('["q",["a","b"],[]]'), ["a", "b"]);
});

test("모으기: 7일이 지난 것은 빼고, 같은 제목은 언론을 합친다", () => {
	const m = mergeItems([item({ outlets: ["가"], direct: false, url: "https://g/1" }), item({ title: "제 목", outlets: ["나"], note: "요약" }), item({ title: "옛 글", at: NOW - (DAYS * 24 + 1) * H })], NOW);
	assert.equal(m.length, 1);
	assert.deepEqual([m[0].outlets, m[0].direct, m[0].url, m[0].note], [["가", "나"], true, "https://example.com/a", "요약"]);
	assert.ok(feeds(NOW).every((f) => f.url.startsWith("https://")));
});

test("AI 답: 없는 번호와 겹친 번호를 버리고, 근거가 없는 묶음은 뺀다", () => {
	const items = [item({ title: "하나" }), item({ title: "둘", outlets: ["나"] })];
	assert.match(promptTopics(items, "종류"), /1 \| \d+\/\d+ \| 뉴스 \| 하나/);
	const g = topicsReply({ groups: [{ story: "이야기", keyword: "말", topics: ["주제 1", "주제 2", "주제 3"], ids: [1, 2, 9] }, { story: "겹침", topics: ["x"], ids: [1] }, { story: "근거 없음", topics: ["x"], ids: [50] }, null] }, items);
	assert.deepEqual(g.map((x) => [x.story, x.topics.length, x.items.length]), [["이야기", 2, 2]]);
	assert.equal(isTalkedAbout(g[0]), true);
	assert.equal(isTalkedAbout({ ...g[0], items: [items[0]] }), false);
	assert.deepEqual(topicsReply({ groups: "x" }, items), []);
});

test("점수: 여러 곳 · 큰 반응 · 최근일수록 높고, 0~100 안에 있다", () => {
	const g = (items: TopicItem[]) => ({ story: "s", what: "", keyword: "k", marks: [], topics: ["t"], items });
	const sc = (items: TopicItem[], s: string[] = []) => scoreTopic(g(items), s, NOW).total;
	const two = [item({}), item({ outlets: ["나"] })];
	assert.ok(sc([...two, item({ outlets: ["다"] })]) > sc(two));
	assert.ok(sc([item({ reaction: 500 })]) > sc([item({})]));
	assert.ok(sc([item({})]) > sc([item({ at: NOW - 6 * 24 * H })]));
	assert.equal(sc(Array.from({ length: 40 }, (_, i) => item({ outlets: [`${i}`], reaction: 900, at: NOW })), Array(30).fill("x")), 100);
	const r = [two, [...two, item({ outlets: ["다"] })]].map((x) => ({ ...g(x), score: scoreTopic(g(x), [], NOW) }));
	assert.equal(rankTopics(r, 1)[0].items.length, 3);
});

test("참고 자료: 본문이 열리는 링크를 먼저, 요약과 함께 붙인다", () => {
	const t = topicMaterial({ story: "s", what: "가나사가 도구를 냈다.", keyword: "", marks: [], topics: ["t"], items: [item({ title: "중간 주소", direct: false, url: "https://g/1" }), item({ title: "원문", note: "짧은 요약" })] });
	assert.ok(t.indexOf("원문") < t.indexOf("중간 주소"));
	assert.match(t, /요약: 짧은 요약/);
	assert.match(t, /^계기가 된 일 \(\d+\/\d+\): 가나사가 도구를 냈다\./);
});

test("점수 이유: 네 항목을 더하면 총점이고, 큰 이유만 한 줄로 말한다", () => {
	const s = scoreTopic({ story: "s", what: "", keyword: "k", marks: [], topics: ["t"], items: [item({}), item({ outlets: ["나"], at: NOW - 6 * 24 * H })] }, ["x"], NOW);
	assert.equal(s.parts.spread + s.parts.reaction + s.parts.recent + s.parts.search, s.total);
	assert.match(scoreReason(s), /^2곳에서 다룸/);
	assert.doesNotMatch(scoreReason(s), /반응/);
});

test("유튜브: 그 일을 가리키는 제목의 조회수만 더하고, 쓰지 않으면 전 방식으로 계산한다", () => {
	assert.deepEqual(parseVideoIds(JSON.stringify({ items: [{ id: { videoId: "a1" } }, { id: { videoId: "x&y" } }, {}] })), ["a1"]);
	const v = (id: string, title: string, viewCount?: string) => ({ id, snippet: { title, channelTitle: "채널" }, statistics: { viewCount } });
	const got = relatedVideos(parseVideos(JSON.stringify({ items: [v("c3", "환불약속 숨은 조회수"), v("a1", "상담 AI의 환불 약속", "1234567"), v("b2", "아침 뉴스 전체", "900000")] })), ["환불 약속"]);
	assert.deepEqual(got.map((x) => [x.url.slice(-2), x.views]), [["a1", 1234567], ["c3", 0]]);
	const g = { story: "s", what: "", keyword: "k", marks: ["환불 약속"], topics: ["t"], items: [item({ reaction: 3000 })] };
	assert.deepEqual([scoreTopic(g, [], NOW, got).parts.youtube, scoreTopic(g, [], NOW, got).parts.reaction], [20, 10]);
	assert.deepEqual([scoreTopic(g, [], NOW).parts.youtube, scoreTopic(g, [], NOW).parts.reaction], [0, 30]);
	assert.doesNotMatch(youtubeSearchUrl("환불 약속", NOW), /key=/);
	assert.deepEqual([1364500, 61196, 723].map(viewsText), ["136만", "6.1만", "723"]);
});

test("영상 낱말: 어느 AI 영상에나 맞는 말은 버린다", () => {
	const g = topicsReply({ groups: [{ story: "이야기", topics: ["x"], marks: ["AI", "오픈 AI", "결혼식", "딸"], ids: [1] }] }, [item({})]);
	assert.deepEqual(g[0].marks, ["결혼식"]);
});
