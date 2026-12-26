/**
 * 알라딘, read from its own pages (no key): the search list and one book's page. The requests are few
 * and only for a book the reader is looking for (`./book-find.ts`).
 *
 * Pure module: the addresses and what a parsed page says. The page is parsed by the caller
 * (`DOMParser` in the app and on the phone), so only the small part of the DOM below is used.
 */

import { type BookInfo, pickIsbn } from "./book-info.ts";

/** One simple selector at a time: `tag`, `.class`, `tag.class`, `tag[attr="value"]`. */
export interface PageNode {
	textContent: string | null;
	getAttribute(name: string): string | null;
	querySelector(selector: string): PageNode | null;
	querySelectorAll(selector: string): ArrayLike<PageNode>;
}

/** A book as a search gave it: `item` is its page at 알라딘, `tag` tells editions apart. */
export interface FoundBook extends BookInfo {
	item?: string;
	tag?: string;
}

export const aladinSearchUrl = (query: string) => `https://www.aladin.co.kr/search/wsearchresult.aspx?SearchTarget=Book&SearchWord=${encodeURIComponent(query.trim())}`;
export const aladinItemUrl = (item: string) => `https://www.aladin.co.kr/shop/wproduct.aspx?ItemId=${encodeURIComponent(item)}`;

const clean = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();
const all = (n: PageNode, selector: string) => Array.from(n.querySelectorAll(selector));

/** The list's small picture at its largest; "" for anything that is not a cover. */
export function largeCover(src: string): string {
	const url = src.trim().replace(/^(https?:)?\/\//, "https://");
	return /^https:\/\/image\.aladin\.co\.kr\/product\/[^\s"<>]*\/cover(\d+|sum)?\/[^\s"<>]+$/.test(url) ? url.replace(/\/cover(\d+|sum)?\//, "/cover500/") : "";
}

/** 「김난도, 전미영 (지은이), 이한이 (옮긴이)」: the writers (three at most), without their parts. */
function writers(s: string): string {
	const first = s.includes("(지은이)") ? s.slice(0, s.indexOf("(지은이)")) : s.replace(/\([^)]*\)/g, "");
	const names = first.split(",").map(clean).filter(Boolean);
	return names.slice(0, 3).join(", ") + (names.length > 3 ? " 외" : "");
}

export function parseAladinSearch(page: PageNode): FoundBook[] {
	return all(page, ".ss_book_box").flatMap((box) => {
		const title = clean(box.querySelector("a.bo3")?.textContent);
		const item = (box.getAttribute("itemid") ?? box.getAttribute("itemId") ?? "").trim();
		if (!title || !/^\d+$/.test(item)) return [];
		// 「지은이 | 출판사 | 2026년 9월」: the line with the link to the author or the publisher
		const line = all(box, "li").find((li) => all(li, "a").some((a) => /(Author|Publisher)Search=/i.test(a.getAttribute("href") ?? "")));
		const [who = "", publisher = "", when = ""] = clean(line?.textContent).split("|").map(clean);
		const date = /(\d{4})년\s*(\d{1,2})월/.exec(when);
		const cover = all(box, "img").map((i) => largeCover(i.getAttribute("src") ?? "")).find(Boolean) ?? "";
		// the basket's code is the ISBN-10 for some books, a code of the shop for the others
		const code = all(box, "input").map((i) => (i.getAttribute("name") ?? "").replace(/^chkCart\./, "")).find((c) => /^\d{9}[\dX]$/.test(c)) ?? "";
		const ebook = /전자책|ebook/i.test(box.querySelector(".tit_category")?.textContent ?? "");
		return [{ title, isbn: pickIsbn([code]), author: writers(who), publisher, published: date ? `${date[1]}-${date[2].padStart(2, "0")}` : "", pages: 0, cover, item, ...(ebook ? { tag: "전자책" } : {}) }];
	});
}

/** What a book's own page adds: ISBN, pages, the day it came out, the cover. */
export function parseAladinItem(page: PageNode): Partial<Pick<BookInfo, "isbn" | "pages" | "published" | "cover">> {
	const meta = (selector: string) => page.querySelector(selector)?.getAttribute("content")?.trim() ?? "";
	const facts = all(page, ".conts_info_list1").flatMap((box) => all(box, "li").map((li) => clean(li.textContent)));
	const isbn = pickIsbn([meta('meta[property="books:isbn"]')]) || pickIsbn(facts.filter((f) => f.startsWith("ISBN")));
	const pages = Number(facts.map((f) => /^(\d+)\s*쪽$/.exec(f)?.[1]).find(Boolean) ?? 0);
	const published = meta('meta[itemprop="datePublished"]');
	const cover = largeCover(meta('meta[property="og:image"]'));
	return { ...(isbn ? { isbn } : {}), ...(pages > 0 && pages < 20000 ? { pages } : {}), ...(/^\d{4}-\d{2}-\d{2}$/.test(published) ? { published } : {}), ...(cover ? { cover } : {}) };
}
