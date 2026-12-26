/**
 * Looking a book up: which source is asked in what order, and whether what came back is surely the
 * book that was named. What was answered once is not asked again while the app runs.
 *
 * Pure module: the asking (`requestUrl`) and the parsing of a page are handed in (`./book-lookup.ts`).
 */

import { nameScore } from "../name-match.ts";
import { aladinItemUrl, aladinSearchUrl, type FoundBook, type PageNode, parseAladinItem, parseAladinSearch } from "./aladin.ts";
import { bookInfo, type BookInfo, googleUrl, isbnOfQuery, openLibraryUrl, parseGoogle, parseOpenLibrary } from "./book-info.ts";

export interface BookWeb {
	get(url: string): Promise<{ status: number; json: unknown; text: string }>;
	page(html: string): PageNode;
}

export type BookSource = "aladin" | "google" | "openlibrary";
/** `down`: a source could not be asked, so 「none」 does not mean there is no such book. */
export interface Found {
	from: BookSource | "";
	books: FoundBook[];
	down: boolean;
}

export function createFinder(web: BookWeb) {
	const searches = new Map<string, FoundBook[]>();
	const items = new Map<string, ReturnType<typeof parseAladinItem>>();

	const get = async (url: string) => {
		const r = await web.get(url);
		if (r.status !== 200) throw new Error(`HTTP ${r.status}`);
		return r;
	};

	async function ask(from: BookSource, query: string): Promise<FoundBook[]> {
		const key = `${from}\n${query}`;
		const had = searches.get(key);
		if (had) return had;
		let books: FoundBook[];
		if (from === "aladin") {
			const isbn = isbnOfQuery(query);
			books = parseAladinSearch(web.page((await get(aladinSearchUrl(isbn || query))).text));
			// asked by number and one came back: that is its number
			if (isbn && books.length === 1 && !books[0].isbn) books = [{ ...books[0], isbn }];
		} else if (from === "google") books = parseGoogle((await get(googleUrl(query))).json);
		else books = parseOpenLibrary((await get(openLibraryUrl(query))).json);
		if (books.length) searches.set(key, books);
		return books;
	}

	/** The first source that has the book. 알라딘 goes first for Korean titles and for a number. */
	async function find(query: string, sources?: readonly BookSource[]): Promise<Found> {
		const q = query.trim().replace(/\s+/g, " ");
		const korean = /[\u3131-\u318E\uAC00-\uD7A3]/.test(q.normalize("NFC")) || !!isbnOfQuery(q);
		let down = false;
		for (const from of sources ?? (korean ? (["aladin", "google", "openlibrary"] as const) : (["google", "aladin", "openlibrary"] as const))) {
			try {
				const books = await ask(from, q);
				if (books.length) return { from, books, down };
			} catch (e) {
				down = true;
				console.warn(`[MyLogs] 책 찾기 ${from}`, e);
			}
		}
		return { from: "", books: [], down };
	}

	/** The picked book made whole: its page at 알라딘 has the ISBN and the pages. */
	async function detail(b: FoundBook): Promise<BookInfo> {
		let more = b.item ? items.get(b.item) : undefined;
		if (b.item && !more) {
			try {
				more = parseAladinItem(web.page((await get(aladinItemUrl(b.item))).text));
				items.set(b.item, more);
			} catch (e) {
				console.warn("[MyLogs] 책 찾기 알라딘 상품", e);
			}
		}
		// only the facts are kept (`item` and `tag` are for the list)
		return bookInfo({ ...b, ...more, cover: b.cover || more?.cover || "" }) ?? b;
	}

	return { find, detail };
}

/** The words in brackets that name an edition; a volume in brackets ((2), (하)) is part of the title. */
const withoutEdition = (s: string) => s.replace(/\((?!\s*(\d+\s*권?|상|중|하)\s*\))[^()]*\)/g, " ");

/**
 * The one book that was surely meant, or null: the whole title must be the same (a year and a volume
 * too), and every book with that title must be by one writer from one publisher.
 */
export function surePick(query: string, books: readonly FoundBook[]): FoundBook | null {
	const same = books.filter((b) => nameScore(query, b.title) === 100 || nameScore(withoutEdition(query), withoutEdition(b.title)) === 100);
	const paper = same.filter((b) => !b.tag);
	const list = paper.length ? paper : same;
	const who = new Set(list.map((b) => `${b.author.split(",")[0].replace(/ 외$/, "").trim()}|${b.publisher}`));
	return who.size === 1 ? (list.find((b) => b.cover) ?? list[0]) : null;
}
