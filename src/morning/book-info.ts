/**
 * 「아침 시작」 책 읽기: which book it is. A title or an ISBN typed is looked up (알라딘 `./aladin.ts`,
 * Google Books, Open Library; the request carries what was typed and nothing else) and the one picked
 * is kept with the book's note: ISBN, author, publisher, year, pages, and a link to its cover (no picture is saved).
 *
 * Pure module: the addresses to ask and how to read the answers. The asking is `./do-read.ts`.
 */

export interface BookInfo {
	title: string;
	isbn: string;
	author: string;
	publisher: string;
	/** `YYYY`, `YYYY-MM` or `YYYY-MM-DD`, as the source has it. */
	published: string;
	/** 0 = not known */
	pages: number;
	/** https link, "" when there is none */
	cover: string;
}

/** The ISBN that was typed (10 or 13 digits, hyphens and spaces allowed, check digit right), else "". */
export function isbnOfQuery(q: string): string {
	const t = q.trim();
	if (!/^[0-9][0-9 -]{8,20}[0-9Xx]$/.test(t)) return "";
	const d = t.replace(/[ -]/g, "").toUpperCase();
	if (/^97[89]\d{10}$/.test(d)) return [...d].reduce((n, c, i) => n + Number(c) * (i % 2 ? 3 : 1), 0) % 10 === 0 ? d : "";
	if (/^\d{9}[\dX]$/.test(d)) return [...d].reduce((n, c, i) => n + (c === "X" ? 10 : Number(c)) * (10 - i), 0) % 11 === 0 ? d : "";
	return "";
}

export const googleUrl = (title: string) => {
	const isbn = isbnOfQuery(title);
	return `https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(isbn ? `isbn:${isbn}` : `intitle:${title.trim()}`)}&maxResults=8&printType=books&fields=${encodeURIComponent("items(volumeInfo(title,subtitle,authors,publisher,publishedDate,pageCount,industryIdentifiers,imageLinks/thumbnail))")}`;
};
export const openLibraryUrl = (title: string) => {
	const isbn = isbnOfQuery(title);
	return `https://openlibrary.org/search.json?${isbn ? `isbn=${isbn}` : `title=${encodeURIComponent(title.trim())}`}&limit=8&fields=title,author_name,publisher,first_publish_year,number_of_pages_median,isbn,cover_i`;
};

const str = (v: unknown) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : typeof v === "number" ? String(v) : "");
const https = (v: unknown) => {
	const s = str(v).replace(/^http:\/\//, "https://");
	return /^https:\/\/[^\s"<>]+$/.test(s) ? s : "";
};
const pagesOf = (v: unknown) => {
	const n = Math.round(Number(v));
	return Number.isFinite(n) && n > 0 && n < 20000 ? n : 0;
};
/** ISBN-13 when there is one, else ISBN-10; digits (and a last X) only. */
export function pickIsbn(all: readonly string[]): string {
	const clean = all.map((s) => s.replace(/[^0-9Xx]/g, "").toUpperCase());
	return clean.find((s) => /^97[89]\d{10}$/.test(s)) ?? clean.find((s) => /^\d{9}[\dX]$/.test(s)) ?? "";
}

function unique(list: BookInfo[]): BookInfo[] {
	const seen = new Set<string>();
	return list.filter((b) => {
		const k = b.isbn || `${b.title}|${b.author}|${b.publisher}`;
		if (!b.title || seen.has(k)) return false;
		seen.add(k);
		return true;
	});
}

export function parseGoogle(raw: unknown): BookInfo[] {
	const items = (raw as { items?: unknown } | null)?.items;
	if (!Array.isArray(items)) return [];
	return unique(
		items.map((it) => {
			const v = ((it as { volumeInfo?: unknown } | null)?.volumeInfo ?? {}) as Record<string, unknown>;
			const ids = Array.isArray(v.industryIdentifiers) ? v.industryIdentifiers.map((x) => str((x as { identifier?: unknown } | null)?.identifier)) : [];
			return {
				// the title alone: it names the note, and the other facts say which edition
				title: str(v.title),
				isbn: pickIsbn(ids),
				author: Array.isArray(v.authors) ? v.authors.map(str).filter(Boolean).join(", ") : "",
				publisher: str(v.publisher),
				published: /^\d{4}(-\d{2}(-\d{2})?)?$/.test(str(v.publishedDate)) ? str(v.publishedDate) : "",
				pages: pagesOf(v.pageCount),
				cover: https((v.imageLinks as { thumbnail?: unknown } | undefined)?.thumbnail),
			};
		}),
	);
}

export function parseOpenLibrary(raw: unknown): BookInfo[] {
	const docs = (raw as { docs?: unknown } | null)?.docs;
	if (!Array.isArray(docs)) return [];
	return unique(
		docs.map((d) => {
			const v = (d ?? {}) as Record<string, unknown>;
			const list = (x: unknown) => (Array.isArray(x) ? x.map(str).filter(Boolean) : []);
			const year = Number(v.first_publish_year);
			return {
				title: str(v.title),
				isbn: pickIsbn(list(v.isbn)),
				author: list(v.author_name).slice(0, 3).join(", "),
				publisher: list(v.publisher)[0] ?? "",
				published: Number.isFinite(year) && year > 0 ? String(year) : "",
				pages: pagesOf(v.number_of_pages_median),
				cover: typeof v.cover_i === "number" ? `https://covers.openlibrary.org/b/id/${v.cover_i}-M.jpg` : "",
			};
		}),
	);
}

/** What was saved, made whole; null when it is not a book. */
export function bookInfo(v: unknown): BookInfo | null {
	const b = (v && typeof v === "object" ? v : null) as Partial<BookInfo> | null;
	if (!b || !str(b.title)) return null;
	return { title: str(b.title).slice(0, 200), isbn: pickIsbn([str(b.isbn)]), author: str(b.author).slice(0, 200), publisher: str(b.publisher).slice(0, 120), published: /^\d{4}(-\d{2}(-\d{2})?)?$/.test(str(b.published)) ? str(b.published) : "", pages: pagesOf(b.pages), cover: https(b.cover) };
}

/** The facts of `first`, with what it does not know taken from `rest` (the same book). */
export function mergeInfo(first: BookInfo | null | undefined, rest: BookInfo | null | undefined): BookInfo | null {
	if (!first || !rest) return first ?? rest ?? null;
	return { title: first.title, isbn: first.isbn || rest.isbn, author: first.author || rest.author, publisher: first.publisher || rest.publisher, published: first.published || rest.published, pages: first.pages || rest.pages, cover: first.cover || rest.cover };
}

/** 「김영하 · 문학동네 · 2019 · 284쪽 · ISBN 9788954655972」 */
export function infoLine(b: BookInfo): string {
	return [b.author, b.publisher, b.published.slice(0, 4), b.pages ? `${b.pages}쪽` : "", b.isbn ? `ISBN ${b.isbn}` : ""].filter(Boolean).join(" · ");
}

/** How far through the book the page is, in hundredths; null when the pages are not known. */
export function bookFar(b: BookInfo | null | undefined, page: number): number | null {
	if (!b?.pages || !(page > 0)) return null;
	return Math.min(100, Math.round((page / b.pages) * 100));
}

const KEYS = ["isbn", "author", "publisher", "published", "pages", "cover"] as const;
const yaml = (v: string | number) => (typeof v === "number" ? String(v) : JSON.stringify(v));

/** The frontmatter lines of a book (only what is known). */
export function infoLines(b: BookInfo): string[] {
	return KEYS.flatMap((k) => (b[k] ? [`${k}: ${yaml(b[k])}`] : []));
}

/** A note with the book's facts in its properties: keys it has already are left as they are. */
export function withBookInfo(text: string, b: BookInfo): string {
	const eol = text.includes("\r\n") ? "\r\n" : "\n";
	const lines = text.split(/\r?\n/);
	if (lines[0] !== "---") return text;
	const end = lines.indexOf("---", 1);
	if (end < 0) return text;
	const has = (k: string) => lines.slice(1, end).some((l) => new RegExp(`^${k}:`).test(l));
	const add = infoLines(b).filter((l) => !has(l.slice(0, l.indexOf(":"))));
	if (!add.length) return text;
	// before `created`/`updated` when they are there, so the dates stay last
	const at = lines.findIndex((l, i) => i > 0 && i < end && /^(created|updated):/.test(l));
	lines.splice(at > 0 ? at : end, 0, ...add);
	return lines.join(eol);
}

/** The book's facts as a note has them; null when it has none. */
export function infoOfNote(text: string | null, title: string): BookInfo | null {
	const fm = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/.exec(text ?? "")?.[1];
	if (!fm) return null;
	const of = (k: string) => {
		const v = new RegExp(`^${k}:\\s*(.*)$`, "m").exec(fm)?.[1].trim() ?? "";
		try {
			return v.startsWith('"') ? (JSON.parse(v) as string) : v;
		} catch {
			return v;
		}
	};
	const b = bookInfo({ title, isbn: of("isbn"), author: of("author"), publisher: of("publisher"), published: of("published"), pages: of("pages"), cover: of("cover") });
	return b && (b.isbn || b.author || b.pages || b.cover) ? b : null;
}
