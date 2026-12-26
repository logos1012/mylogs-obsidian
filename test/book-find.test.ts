import assert from "node:assert/strict";
import { test } from "node:test";
import { aladinSearchUrl, largeCover, parseAladinItem, parseAladinSearch } from "../src/morning/aladin.ts";
import { createFinder, surePick } from "../src/morning/book-find.ts";
import { googleUrl, isbnOfQuery, mergeInfo, openLibraryUrl } from "../src/morning/book-info.ts";
import { miniPage } from "./support/mini-dom.ts";

// made-up books in the shape of the pages
const IMG = "https://image.aladin.co.kr/product/1/2";
const box = (item: string, title: string, o: { code?: string; who?: string; publisher?: string; when?: string; cat?: string; cover?: string } = {}) => `
<div class="ss_book_box" itemId="${item}"><table><tr><td><input name="chkCart.${o.code ?? "K000000001"}" type="checkbox" /></td>
<td><img src="${IMG}/SpineShelf/x_d.jpg" class="left_cover"><img src="${o.cover ?? `${IMG}/cover200/k1_1.jpg`}" class="front_cover"></td>
<td><ul><li><span class="tit_category">${o.cat ?? "[국내도서]"}</span>&nbsp;<a href="/shop/wproduct.aspx?ItemId=${item}" class="bo3">${title}</a><span class="ss_f_g2"> - 부제</span></li>
<li><a href="/Search/wSearchResult.aspx?AuthorSearch=a@1">${o.who ?? "김가상"}</a> (지은이), <a href="/Search/wSearchResult.aspx?AuthorSearch=b@2">이번역</a> (옮긴이) | <A href="/search/wsearchresult.aspx?PublisherSearch=p@3">${o.publisher ?? "가상출판"}</A> | ${o.when ?? "2026년 9월"}</li>
<li><span>1,000원</span></li></ul></td></tr></table></div>`;
const listPage = (...boxes: string[]) => `<html><body><div id="Search3_Result">${boxes.join("")}</div></body></html>`;
const itemPage = `<html><head><meta property="books:isbn" content="9791100000007" /><meta property="og:image" content="${IMG}/cover500/k1_1.jpg"/><meta itemprop="datePublished" content="2026-09-30"></head>
<body><div class="conts_info_list1"><ul><li>452쪽</li><li>152*225mm</li><li>ISBN : 9791100000007</li></ul></div></body></html>`;

test("an ISBN is told from a title by its digits and check digit", () => {
	assert.equal(isbnOfQuery("979-11-240-7348-3"), "9791124073483");
	assert.equal(isbnOfQuery(" 89 6262 732 9 "), "8962627329");
	assert.equal(isbnOfQuery("89-349-7246-x"), "");
	assert.equal(isbnOfQuery("080442957X"), "080442957X");
	for (const t of ["9791124073484", "1984", "트렌드 코리아 2027", "1234567890123"]) assert.equal(isbnOfQuery(t), "", t);
	assert.ok(googleUrl("979-11-240-7348-3").includes("q=isbn%3A9791124073483&"));
	assert.ok(openLibraryUrl("8962627329").startsWith("https://openlibrary.org/search.json?isbn=8962627329&"));
	assert.ok(aladinSearchUrl(" 가 나 ").endsWith("SearchTarget=Book&SearchWord=%EA%B0%80%20%EB%82%98"));
});

test("알라딘's list and a book's page are read", () => {
	const got = parseAladinSearch(miniPage(listPage(box("11", "가상 트렌드 2027"), box("12", "&lt;가상&gt; 둘", { code: "8962627329", cat: "[전자책]", who: "갑" }), box("x", "번호 없음"))));
	assert.deepEqual(got[0], { title: "가상 트렌드 2027", isbn: "", author: "김가상", publisher: "가상출판", published: "2026-09", pages: 0, cover: `${IMG}/cover500/k1_1.jpg`, item: "11" });
	assert.deepEqual([got.length, got[1].title, got[1].isbn, got[1].tag], [2, "<가상> 둘", "8962627329", "전자책"]);
	assert.deepEqual(parseAladinItem(miniPage(itemPage)), { isbn: "9791100000007", pages: 452, published: "2026-09-30", cover: `${IMG}/cover500/k1_1.jpg` });
	assert.deepEqual(parseAladinItem(miniPage("<html></html>")), {});
	assert.deepEqual(parseAladinSearch(miniPage("<html></html>")), []);
	assert.equal(largeCover("//image.aladin.co.kr/product/3/4/cover150/a.jpg"), "https://image.aladin.co.kr/product/3/4/cover500/a.jpg");
	assert.equal(largeCover("https://image.aladin.co.kr/img/shop/img_no.gif"), "");
});

test("filled in only when surely that book", () => {
	const list = (...boxes: string[]) => parseAladinSearch(miniPage(listPage(...boxes)));
	const of = (q: string, ...boxes: string[]) => surePick(q, list(...boxes))?.item ?? null;
	assert.equal(of("가상 트렌드 2027", box("1", "교회 가상 트렌드 2027"), box("2", "가상 트렌드 2027"), box("3", "[세트] 가상 트렌드 2027")), "2");
	assert.equal(of("가상 트렌드 2027", box("1", "가상 트렌드 2026")), null, "another year");
	assert.equal(of("작은 습관", box("1", "작은 습관의 힘")), null, "a part of a title is not enough");
	assert.equal(of("편의점", box("1", "편의점 2 (단풍 에디션)"), box("2", "편의점 (벚꽃 에디션)"), box("3", "편의점 (양장)")), "2");
	assert.equal(of("토지", box("1", "토지 (2)")), null, "a volume is not an edition");
	assert.equal(of("데미안", box("1", "데미안", { publisher: "하나" }), box("2", "데미안", { publisher: "둘" })), null, "two publishers");
	assert.equal(of("마음", box("1", "마음", { who: "갑" }), box("2", "마음", { who: "을" })), null, "two writers");
	assert.equal(of("마음", box("1", "마음", { cat: "[전자책]" }), box("2", "마음")), "2", "paper before e-book");
});

test("the finder: Korean titles and numbers ask 알라딘 first, once; a source down is passed by", async () => {
	const asked: string[] = [];
	let broken = false;
	const finder = createFinder({
		get: async (url) => {
			asked.push(new URL(url).hostname);
			if (url.includes("googleapis")) return { status: 429, json: null, text: "" };
			if (url.includes("openlibrary")) return { status: 200, json: { docs: [] }, text: "" };
			if (broken) return { status: 503, json: null, text: "" };
			return { status: 200, json: null, text: url.includes("wproduct") ? itemPage : listPage(box("7", "가상 책")) };
		},
		page: miniPage,
	});
	const r = await finder.find("가상 책");
	await finder.find("가상 책");
	assert.deepEqual([r.from, r.down, asked], ["aladin", false, ["www.aladin.co.kr"]]);
	const info = await finder.detail(r.books[0]);
	await finder.detail(r.books[0]);
	assert.deepEqual([info.isbn, info.pages, info.published, asked.length], ["9791100000007", 452, "2026-09-30", 2]);
	assert.ok(!("item" in info), "only the book's facts are kept");
	assert.equal((await finder.find("9791100000007")).books[0].isbn, "9791100000007");
	asked.length = 0;
	const latin = await finder.find("Made Up");
	assert.deepEqual([latin.from, latin.down, asked], ["aladin", true, ["www.googleapis.com", "www.aladin.co.kr"]]);
	broken = true;
	const gone = await finder.find("없는 책");
	assert.deepEqual([gone.from, gone.down], ["", true]);
});

test("what was picked goes first, a note fills the rest", () => {
	const a = { title: "책", isbn: "", author: "갑", publisher: "", published: "", pages: 0, cover: "" };
	const b = { title: "책", isbn: "9791100000007", author: "을", publisher: "출", published: "2026", pages: 100, cover: "https://x/y" };
	assert.deepEqual(mergeInfo(a, b), { ...b, author: "갑" });
	assert.deepEqual([mergeInfo(null, b), mergeInfo(a, null), mergeInfo(null, null)], [b, a, null]);
});
