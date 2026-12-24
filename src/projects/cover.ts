/** 대표 이미지 그리기 (데스크톱): Higgsfield CLI로 한 장 → 프로젝트 `99 작업실/cover.png`, 허브 `cover`. */

import { FileSystemAdapter, moment, normalizePath, Platform, requestUrl, TFile } from "obsidian";
import type MyLogsPlugin from "../main.ts";
import { cleanFolder } from "../settings.ts";
import { activeRoot } from "./actions.ts";
import { COVER_PATH, coverArgs, coverPrompt, oldCoverPath } from "./cover-model.ts";
import type { Project } from "./model.ts";
import { setFmValue } from "./ops.ts";

/** 개인 프로젝트는 Flywheel 카드 이미지 한 장을 화풍 참고로 쓴다 (있을 때만). */
const STYLE_REFS = ["글쓰기.jpg", "콘텐츠 제작.jpg"];

export const canDrawCover = (plugin: MyLogsPlugin): boolean => Platform.isDesktopApp && plugin.app.vault.adapter instanceof FileSystemAdapter;

export async function drawCover(plugin: MyLogsPlugin, p: Project, description: string): Promise<void> {
	const { vault } = plugin.app;
	const file = (path: string) => {
		const f = vault.getAbstractFileByPath(normalizePath(path));
		return f instanceof TFile ? f : null;
	};
	const note = file(`${activeRoot(plugin)}/99 작업실/템플릿/대표 이미지 프롬프트.md`);
	const prompt = coverPrompt(note ? await vault.cachedRead(note) : null, description, p.scope);
	const refs = `${cleanFolder(plugin.settings.flywheelPath) || "12 Flywheel"}/99 작업실/images`;
	const ref = p.scope === "회사" ? null : STYLE_REFS.map((n) => file(`${refs}/${n}`)).find((f) => !!f);
	const { runHiggs } = await import("../studio/youtube-higgs.ts");
	const { url } = await runHiggs(plugin.settings.youtube.higgsfieldPath, coverArgs(ref ? (vault.adapter as FileSystemAdapter).getFullPath(ref.path) : ""), prompt);
	const image = await requestUrl({ url });

	// The project may have moved (renamed, archived) while the image was being made.
	const hub = vault.getMarkdownFiles().find((f) => f.path === p.path);
	if (!hub) throw new Error(`프로젝트가 옮겨져서 저장하지 못했어요. 그림 주소: ${url}`);
	const rel = /\.png$/i.test(p.cover) ? p.cover : COVER_PATH;
	const old = file(`${p.folder}/${rel}`);
	if (old) {
		const stamp = moment().format("YYYY-MM-DD HHmmss");
		const to = normalizePath(`${p.folder}/${oldCoverPath(rel, stamp)}`);
		await ensureFolder(plugin, to.slice(0, to.lastIndexOf("/")));
		await vault.copy(old, to);
		await vault.modifyBinary(old, image.arrayBuffer);
	} else {
		const to = normalizePath(`${p.folder}/${rel}`);
		await ensureFolder(plugin, to.slice(0, to.lastIndexOf("/")));
		await vault.createBinary(to, image.arrayBuffer);
	}
	if (p.cover !== rel) await vault.process(hub, (t) => setFmValue(t, "cover", rel));
}

async function ensureFolder(plugin: MyLogsPlugin, path: string): Promise<void> {
	let at = "";
	for (const part of path.split("/")) {
		at = at ? `${at}/${part}` : part;
		if (!plugin.app.vault.getAbstractFileByPath(at)) await plugin.app.vault.createFolder(at);
	}
}
