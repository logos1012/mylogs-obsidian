/**
 * 판매 스튜디오 — vault reads and writes. A shop project is a hub with `workspace: shop`; its products
 * are `02 산출물/상품/*.md` with `type: product`. Every write goes through `vault.process` (or create).
 */

import { moment, normalizePath, TFile, TFolder, type App } from "obsidian";
import type { MyLogsSettings } from "../settings.ts";
import { addCreative, addMemo, fileNameOf, newProductText, nextCreativeKey, nextProductId, parseProduct, PRODUCT_DIR, setCreativeField, setFm, STAGES, upsertResult, type CreativeState, type Product, type ResultRow, type Stage } from "./model.ts";

export interface ShopHost {
	app: App;
	settings: MyLogsSettings;
}

export interface ShopProject {
	/** Hub note path. */
	path: string;
	folder: string;
	id: string;
	title: string;
}

export interface ShopData {
	project: ShopProject;
	products: Product[];
	today: string;
}

export const todayIso = () => moment().format("YYYY-MM-DD");

/** Every hub with `type: project` and `workspace: shop`. */
export function shopProjects(app: App): ShopProject[] {
	const out: ShopProject[] = [];
	for (const f of app.vault.getMarkdownFiles()) {
		const fm = app.metadataCache.getFileCache(f)?.frontmatter;
		if (!fm || fm.type !== "project" || fm.workspace !== "shop") continue;
		out.push({ path: f.path, folder: f.parent?.path ?? "", id: String(fm.id ?? ""), title: String(fm.title ?? f.basename) });
	}
	return out.sort((a, b) => a.title.localeCompare(b.title));
}

export function shopProjectOf(app: App, hubPath: string): ShopProject | null {
	return shopProjects(app).find((p) => p.path === hubPath) ?? null;
}

export const productDir = (p: ShopProject) => normalizePath(`${p.folder}/${PRODUCT_DIR}`);

export async function loadShop(h: ShopHost, project: ShopProject): Promise<ShopData> {
	const dir = h.app.vault.getAbstractFileByPath(productDir(project));
	const products: Product[] = [];
	if (dir instanceof TFolder) {
		for (const f of dir.children) {
			if (!(f instanceof TFile) || f.extension !== "md") continue;
			const text = await h.app.vault.cachedRead(f);
			if (!/^---[\s\S]*?\ntype:\s*product\s*\n[\s\S]*?---/.test(text)) continue;
			products.push(parseProduct(f.path, text));
		}
	}
	return { project, products, today: todayIso() };
}

function fileOf(app: App, path: string): TFile {
	const f = app.vault.getAbstractFileByPath(normalizePath(path));
	if (!(f instanceof TFile)) throw new Error(`상품 노트를 찾지 못했어요: ${path}`);
	return f;
}

/** Edit a product note; `updated` becomes today. */
export async function editProduct(h: ShopHost, path: string, fn: (text: string) => string, today = todayIso()): Promise<void> {
	await h.app.vault.process(fileOf(h.app, path), (t) => setFm(fn(t), "updated", today));
}

export async function setStage(h: ShopHost, path: string, stage: Stage, why?: string, today = todayIso()): Promise<void> {
	if (!(STAGES as readonly string[]).includes(stage)) throw new Error(`단계는 ${STAGES.join(" · ")} 중 하나예요.`);
	if (stage === "중단" && !why?.trim()) throw new Error("중단한 이유를 한 줄 적어 주세요.");
	await editProduct(h, path, (t) => {
		let out = setFm(t, "stage", stage);
		if (stage === "중단") out = addMemo(setFm(out, "why", why!.trim()), today, `중단: ${why!.trim()}`);
		else if (/^why:/m.test(out)) out = setFm(out, "why", null);
		return out;
	}, today);
}

export async function setFields(h: ShopHost, path: string, fields: Record<string, string | number | null>, today = todayIso()): Promise<void> {
	await editProduct(h, path, (t) => Object.entries(fields).reduce((acc, [k, v]) => setFm(acc, k, v), t), today);
}

export async function newCreative(h: ShopHost, p: Product, angle: string, today = todayIso()): Promise<string> {
	const key = nextCreativeKey(p);
	await editProduct(h, p.path, (t) => addCreative(t, key, angle), today);
	return key;
}

export async function setCreative(h: ShopHost, path: string, key: string, field: "status" | "video" | "ad", value: string | null, today = todayIso()): Promise<void> {
	await editProduct(h, path, (t) => setCreativeField(t, key, field, value), today);
}

export async function setCreativeStatus(h: ShopHost, path: string, key: string, status: CreativeState, today = todayIso()): Promise<void> {
	await setCreative(h, path, key, "status", status, today);
}

export async function putResult(h: ShopHost, path: string, r: ResultRow, today = todayIso()): Promise<void> {
	await editProduct(h, path, (t) => upsertResult(t, r), today);
}

export async function memo(h: ShopHost, path: string, line: string, today = todayIso()): Promise<void> {
	await editProduct(h, path, (t) => addMemo(t, today, line), today);
}

/** A new product note at 「후보」. Returns its path. */
export async function createProduct(h: ShopHost, project: ShopProject, title: string, today = todayIso()): Promise<string> {
	const name = fileNameOf(title);
	const dir = productDir(project);
	const path = normalizePath(`${dir}/${name}.md`);
	if (h.app.vault.getAbstractFileByPath(path)) throw new Error(`같은 이름의 상품이 있어요: ${name}`);
	const data = await loadShop(h, project);
	const id = nextProductId(data.products.map((p) => p.id), today);
	if (!h.app.vault.getAbstractFileByPath(dir)) await h.app.vault.createFolder(dir);
	await h.app.vault.create(path, newProductText(id, title, today));
	return path;
}
