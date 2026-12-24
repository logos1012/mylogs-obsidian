/**
 * 작품 컴파일 — the draft in binder order as one PDF (desktop: a hidden Electron window prints the
 * book HTML) or one markdown file. Output: `{작품}/내보내기/{작품} YYYY-MM-DD HHmm.{pdf|md}`.
 */

import { normalizePath, Platform, TFile, type App } from "obsidian";
import { bookHtml, compileMarkdown, compileParts, EXPORT_DIR, exportBaseName, flatten, mdToHtml, PAGE_SIZES, parseDoc } from "./model.ts";
import { ensureFolder, fileOf, type Work } from "./store.ts";
import { toIsoDate } from "../../parser.ts";

export type ExportFormat = "pdf" | "md";

export const canPdf = () => Platform.isDesktopApp;

async function exportPath(app: App, w: Work, ext: string): Promise<string> {
	const dir = normalizePath(`${w.meta.folder}/${EXPORT_DIR}`);
	await ensureFolder(app, dir);
	const base = exportBaseName(w.meta.title, new Date());
	let path = `${dir}/${base}.${ext}`;
	for (let i = 2; app.vault.getAbstractFileByPath(path); i++) path = `${dir}/${base} ${i}.${ext}`;
	return path;
}

/** Fresh text of every draft document (not the cache). */
async function freshDocs(app: App, w: Work): Promise<void> {
	for (const it of flatten(w.binder.원고)) {
		const f = fileOf(app, it.path);
		if (f && f.extension === "md") w.docs.set(it.path, parseDoc(f.path, f.basename, await app.vault.read(f)));
	}
}

export async function exportMarkdown(app: App, w: Work): Promise<string> {
	await freshDocs(app, w);
	const parts = compileParts(flatten(w.binder.원고), w.docs);
	const path = await exportPath(app, w, "md");
	await app.vault.create(path, compileMarkdown(w.meta, parts));
	return path;
}

function bytesToDataUrl(buf: ArrayBuffer, ext: string): string {
	const mime = ext === "svg" ? "image/svg+xml" : ext === "jpg" ? "image/jpeg" : `image/${ext}`;
	const bytes = new Uint8Array(buf);
	let bin = "";
	for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
	return `data:${mime};base64,${btoa(bin)}`;
}

/** The book as HTML with images inlined. */
export async function buildBookHtml(app: App, w: Work): Promise<string> {
	await freshDocs(app, w);
	const parts = compileParts(flatten(w.binder.원고), w.docs);
	const images = new Map<string, string | null>();
	// collect image embeds first (async), then render synchronously
	for (const p of parts) {
		const src = p.path;
		for (const m of p.body.matchAll(/!\[\[([^\]|#]+)[^\]]*\]\]|!\[[^\]]*\]\(([^)\s]+)/g)) {
			const target = (m[1] ?? decodeURIComponent(m[2] ?? "")).trim();
			if (!target || images.has(target) || /^(https?:|data:)/.test(target)) continue;
			const f = app.metadataCache.getFirstLinkpathDest(target, src);
			images.set(target, f instanceof TFile ? bytesToDataUrl(await app.vault.readBinary(f), f.extension.toLowerCase()) : null);
		}
	}
	const html = parts.map((p) => ({ title: p.title, depth: p.depth, html: mdToHtml(p.body, (t) => images.get(t) ?? null) }));
	return bookHtml({ meta: w.meta, parts: html, date: toIsoDate(new Date()).replace(/-/g, ". ") + "." });
}

interface ElectronWindow {
	loadFile(path: string): Promise<void>;
	webContents: {
		executeJavaScript(code: string): Promise<unknown>;
		printToPDF(o: Record<string, unknown>): Promise<Uint8Array>;
	};
	destroy(): void;
}

/**
 * Print `html` in a hidden window. `files` (name → bytes) are put next to the page while it prints,
 * for pictures too big to inline. Everything temporary is removed after.
 */
export async function printHtml(html: string, options: Record<string, unknown>, files: Map<string, ArrayBuffer> = new Map()): Promise<Uint8Array> {
	if (!canPdf()) throw new Error("PDF 내보내기는 데스크톱 앱에서만 돼요");
	const req = (window as unknown as { require: (m: string) => unknown }).require;
	const remote = req("@electron/remote") as { BrowserWindow: new (o: Record<string, unknown>) => ElectronWindow };
	const fs = req("fs") as { promises: { mkdtemp(p: string): Promise<string>; writeFile(p: string, d: string | Uint8Array): Promise<void>; rm(p: string, o: { recursive: boolean; force: boolean }): Promise<void> } };
	const os = req("os") as { tmpdir(): string };
	const nodePath = req("path") as { join(...p: string[]): string };
	const dir = await fs.promises.mkdtemp(nodePath.join(os.tmpdir(), "mylogs-book-"));
	let win: ElectronWindow | null = null;
	try {
		for (const [name, data] of files) await fs.promises.writeFile(nodePath.join(dir, name), new Uint8Array(data));
		const page = nodePath.join(dir, "book.html");
		await fs.promises.writeFile(page, html);
		win = new remote.BrowserWindow({ show: false, width: 900, height: 1200, webPreferences: { javascript: true } });
		await win.loadFile(page);
		// web fonts: wait for them (offline → system fonts after the timeout)
		await win.webContents.executeJavaScript("Promise.race([document.fonts.ready.then(() => true), new Promise((r) => setTimeout(() => r(false), 8000))])");
		await win.webContents.executeJavaScript("Promise.all([...document.images].map((i) => i.complete ? 0 : new Promise((r) => { i.onload = i.onerror = r; }))).then(() => true)");
		const pdf = await win.webContents.printToPDF(options);
		return pdf instanceof Uint8Array ? pdf : new Uint8Array(pdf as ArrayBuffer);
	} finally {
		win?.destroy();
		void fs.promises.rm(dir, { recursive: true, force: true }).catch(() => undefined);
	}
}

/** Print the book to PDF in a hidden window. Returns the vault path of the PDF. */
export async function exportPdf(app: App, w: Work): Promise<string> {
	if (!canPdf()) throw new Error("PDF 내보내기는 데스크톱 앱에서만 돼요");
	const html = await buildBookHtml(app, w);
	const size = PAGE_SIZES[w.meta.pageSize]?.size ?? "A5";
	const small = w.meta.pageSize !== "A4";
	const m = small ? { top: 0.75, bottom: 0.8, left: 0.7, right: 0.7 } : { top: 1, bottom: 1, left: 1, right: 1 };
	const bytes = await printHtml(html, {
		pageSize: size,
		margins: m,
		printBackground: true,
		displayHeaderFooter: true,
		headerTemplate: "<div></div>",
		footerTemplate: '<div style="font-size:7.5pt;width:100%;text-align:center;color:#888;font-family:serif;"><span class="pageNumber"></span></div>',
	});
	const path = await exportPath(app, w, "pdf");
	await app.vault.createBinary(path, bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
	return path;
}
