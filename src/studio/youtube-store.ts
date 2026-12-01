/**
 * 「유튜브」 tab reads and writes (notes are the source of truth). The screen and 루미's tools call these
 * same functions. Every write is a `vault.process` (atomic read-modify-write, only the touched lines
 * change, frontmatter `updated` = today) or a `vault.create` from the template; renames go through
 * `fileManager.renameFile` so links follow. Images go to S3 — only their https addresses are written.
 */

import { normalizePath, Platform, requestUrl, TFile, TFolder } from "obsidian";
import type { Host } from "../flywheel/actions.ts";
import { mimeOf, putObject, isS3Ready } from "./s3.ts";
import { obsidianSend, s3Config } from "./settings.ts";
import { ensureFolder, todayIso } from "./store.ts";
import { uniquePath } from "./draft.ts";
import { safeTitle } from "./model.ts";
import {
	addShot,
	editShot,
	extOfUrl,
	fileStem,
	newExpId,
	newTalkId,
	newVideoText,
	parseVideo,
	publishPlan,
	sectionsOf,
	setQuestionsText,
	setSectionText,
	setTitleText,
	setVideoFm,
	type Shot,
	titleFromThrown,
	type Video,
	type VideoField,
	type VideoKind,
	youtubeKey,
} from "./youtube-model.ts";
import type { DraftQuestion } from "./draft.ts";

export type YtHost = Host;

const fileAt = (h: YtHost, path: string): TFile | null => {
	const f = h.app.vault.getAbstractFileByPath(normalizePath(path));
	return f instanceof TFile ? f : null;
};

const folderOf = (h: YtHost, kind: VideoKind) => normalizePath(kind === "exp" ? h.settings.youtube.expFolder : h.settings.youtube.talkFolder);

/** Is this vault path inside one of the 유튜브 note folders? (the view refreshes on their changes) */
export function isYoutubePath(h: YtHost, path: string): boolean {
	return [folderOf(h, "exp"), folderOf(h, "talk")].some((d) => d && path.startsWith(`${d}/`));
}

/** Every experiment and talk note (both folders, sub-folders too). */
export async function loadVideos(h: YtHost): Promise<Video[]> {
	const out: Video[] = [];
	const seen = new Set<string>();
	const walk = async (f: TFolder) => {
		for (const c of f.children) {
			if (c instanceof TFolder) await walk(c);
			else if (c instanceof TFile && c.extension === "md" && !seen.has(c.path)) {
				seen.add(c.path);
				const v = parseVideo(c.path, await h.app.vault.cachedRead(c));
				if (v) out.push(v);
			}
		}
	};
	for (const k of ["exp", "talk"] as VideoKind[]) {
		const dir = h.app.vault.getAbstractFileByPath(folderOf(h, k));
		if (dir instanceof TFolder) await walk(dir);
	}
	return out.sort((a, b) => (a.publish || "9999").localeCompare(b.publish || "9999") || a.title.localeCompare(b.title));
}

export async function readVideo(h: YtHost, path: string): Promise<Video> {
	const f = fileAt(h, path);
	if (!f) throw new Error(`노트가 없어요: ${path}`);
	const v = parseVideo(f.path, await h.app.vault.read(f));
	if (!v) throw new Error(`실험·하고 싶은 말 노트가 아니에요: ${path}`);
	return v;
}

/** 「던지기」: a new note from the template, the thrown line verbatim under `## 던진 말`. */
export async function createVideo(h: YtHost, kind: VideoKind, thrown: string, o: { title?: string; today?: string } = {}): Promise<Video> {
	const said = thrown.replace(/\r\n/g, "\n").trim();
	if (!said) throw new Error("던질 말을 적어 주세요.");
	const today = o.today ?? todayIso();
	const title = (o.title?.trim() || titleFromThrown(said)).replace(/\s+/g, " ");
	const ids = (await loadVideos(h)).map((v) => v.id);
	const id = kind === "exp" ? newExpId(today, ids) : newTalkId(today, ids);
	const tplPath = normalizePath(kind === "exp" ? h.settings.youtube.expTemplate : h.settings.youtube.talkTemplate);
	const tpl = fileAt(h, tplPath);
	const text = newVideoText(tpl ? await h.app.vault.read(tpl) : null, kind, { id, title, today, thrown: said });
	const dir = folderOf(h, kind);
	await ensureFolder(h, dir);
	const path = uniquePath(dir, fileStem(kind, today, title), (p) => !!fileAt(h, p));
	const f = await h.app.vault.create(path, text);
	return parseVideo(f.path, text)!;
}

/** Read → change → write one note (`updated` = today when anything changed). */
export async function editVideo(h: YtHost, path: string, fn: (text: string, v: Video) => string): Promise<Video> {
	const f = fileAt(h, path);
	if (!f) throw new Error(`노트가 없어요: ${path}`);
	let out = "";
	const today = todayIso();
	await h.app.vault.process(f, (t) => {
		const v = parseVideo(f.path, t);
		if (!v) throw new Error(`실험·하고 싶은 말 노트가 아니에요: ${path}`);
		const next = fn(t, v);
		out = next === t ? t : setVideoFm(next, v.kind, {}, today);
		return out;
	});
	return parseVideo(f.path, out)!;
}

export function setFields(h: YtHost, path: string, patch: Partial<Record<VideoField, string>>): Promise<Video> {
	return editVideo(h, path, (t, v) => setVideoFm(t, v.kind, patch, todayIso()));
}

export function setSection(h: YtHost, path: string, heading: string, value: string): Promise<Video> {
	return editVideo(h, path, (t, v) => (sectionTextOf(v, heading) === value.trim() ? t : setSectionText(t, heading, value, sectionsOf(v.kind))));
}
const sectionTextOf = (v: Video, heading: string) => v.sec[heading] ?? "";

export function setQuestions(h: YtHost, path: string, qs: DraftQuestion[]): Promise<Video> {
	return editVideo(h, path, (t) => setQuestionsText(t, qs));
}

/** Title → frontmatter, `# ` heading and the file name (`{YYYY-MM} 제목` / `{YYYY-MM-DD} 제목`, prefix kept). */
export async function renameVideo(h: YtHost, path: string, title: string): Promise<Video> {
	const t = title.replace(/\s+/g, " ").trim();
	if (!t) throw new Error("제목을 적어 주세요.");
	const v = await editVideo(h, path, (text, cur) => (cur.title === t ? text : setTitleText(text, cur.kind, t, todayIso())));
	const f = fileAt(h, v.path);
	if (!f) return v;
	const prefix = /^(\d{4}-\d{2}(-\d{2})?)\s/.exec(f.basename)?.[1] ?? (v.kind === "exp" ? todayIso().slice(0, 7) : todayIso());
	const dir = f.parent?.path ?? "";
	const to = uniquePath(dir, `${prefix} ${safeTitle(t)}`, (p) => p !== f.path && !!fileAt(h, p));
	if (to === f.path) return v;
	await h.app.fileManager.renameFile(f, to);
	return readVideo(h, to);
}

/** 발행일 + (실험, 아이디어·기획) 시작일 · 기획 마감. `overwrite: false` keeps start/plan_by that are already set. */
export async function setPublish(h: YtHost, path: string, publish: string, overwrite: boolean): Promise<Video> {
	const v = await readVideo(h, path);
	if (!publish) return setFields(h, path, { publish: "" });
	const { patch } = publishPlan(v, publish, h.settings.youtube);
	if (!overwrite) {
		if (v.start) delete patch.start;
		if (v.planBy) delete patch.plan_by;
	}
	return setFields(h, path, patch);
}

// ───────────────────────── shots ─────────────────────────

export function shotAdd(h: YtHost, path: string, s: { title: string; desc?: string; day?: string; need?: string }): Promise<Video> {
	if (!s.title.trim()) throw new Error("장면 이름을 적어 주세요.");
	return editVideo(h, path, (t, v) => addShot(t, v.kind, { title: s.title, desc: s.desc ?? "", day: s.day ?? "", need: s.need ?? "", sb: "", job: "" }));
}

export function shotEdit(h: YtHost, path: string, ref: Pick<Shot, "raw" | "num">, change: Partial<Shot> | null): Promise<Video> {
	return editVideo(h, path, (t) => editShot(t, ref, change));
}

/** A shot of a note by number (`01`, `1`) or (part of) its title. */
export function shotBy(v: Video, want: string): Shot {
	const w = want.trim();
	const n = /^\d+$/.test(w) ? Number(w) : NaN;
	const byNum = v.shots.filter((s) => s.num && Number(s.num) === n);
	if (byNum.length === 1) return byNum[0];
	const norm = (s: string) => s.replace(/\s+/g, "").toLowerCase();
	const exact = v.shots.filter((s) => norm(s.title) === norm(w));
	if (exact.length === 1) return exact[0];
	const part = v.shots.filter((s) => norm(`${s.title} ${s.desc}`).includes(norm(w)));
	if (part.length === 1) return part[0];
	if (!part.length) throw new Error(`「${w}」 장면을 찾지 못했어요. 장면: ${v.shots.map((s) => `${s.num} ${s.title}`).join(", ") || "없음"}`);
	throw new Error(`여러 장면이 맞아요: ${part.map((s) => `${s.num} ${s.title}`).join(", ")}`);
}

// ───────────────────────── storyboard (Higgsfield → S3) ─────────────────────────

export const higgsAvailable = () => Platform.isDesktopApp;
export const DESKTOP_ONLY = "데스크톱에서 이어서 해 주세요 (AI·스토리보드는 데스크톱 앱에서만 써요).";

/** One frame: Higgsfield (with `sb_ref` as the character reference) → download → S3 → `(sb::) (job::)` on the line. */
export async function drawShot(h: YtHost, path: string, shot: Pick<Shot, "raw" | "num" | "title" | "desc">, signal?: AbortSignal): Promise<Video> {
	if (!higgsAvailable()) throw new Error(DESKTOP_ONLY);
	const c = s3Config(h);
	if (!isS3Ready(c)) throw new Error("스토리보드 그림은 S3에 올려요. 설정 › 콘텐츠 스튜디오에서 S3 버킷과 키를 넣어 주세요.");
	const v = await readVideo(h, path);
	const { generateFrame } = await import("./youtube-higgs.ts");
	const r = await generateFrame(h.settings.youtube.higgsfieldPath, shot, v.sbRef, signal);
	const res = await requestUrl({ url: r.url, method: "GET", throw: false });
	if (res.status >= 300) throw new Error(`그림을 받지 못했어요 (HTTP ${res.status}).`);
	const ext = extOfUrl(r.url);
	const url = await putObject(c, obsidianSend, youtubeKey(c.prefix, v.id || v.title, `sb-${shot.num || "x"}`, ext), res.arrayBuffer, mimeOf(`x.${ext}`));
	return shotEdit(h, path, shot, { sb: url, job: r.job });
}

/** 「빈 칸 모두 그리기」: every shot without `sb`, one after another. Stops at the first failure. */
export async function drawEmpty(h: YtHost, path: string, onStep?: (i: number, n: number, s: Shot) => void, signal?: AbortSignal): Promise<{ done: number; total: number }> {
	const v = await readVideo(h, path);
	const todo = v.shots.filter((s) => !s.sb);
	let done = 0;
	for (const [i, s] of todo.entries()) {
		if (signal?.aborted) break;
		onStep?.(i + 1, todo.length, s);
		const cur = await readVideo(h, path);
		const now = cur.shots.find((x) => x.raw === s.raw) ?? cur.shots.find((x) => x.num && x.num === s.num);
		if (!now || now.sb) continue;
		await drawShot(h, path, now, signal);
		done++;
	}
	return { done, total: todo.length };
}

/** Thumbnail file → S3 (`youtube/{id}/thumb-…`) → `thumbnail`. */
export async function uploadThumbnail(h: YtHost, path: string, file: { name: string; type: string; arrayBuffer(): Promise<ArrayBuffer> }): Promise<Video> {
	const c = s3Config(h);
	if (!isS3Ready(c)) throw new Error("썸네일은 S3에 올려요. 설정 › 콘텐츠 스튜디오에서 S3 버킷과 키를 넣어 주세요.");
	const v = await readVideo(h, path);
	const ext = file.name.split(".").pop()?.toLowerCase() || "png";
	const url = await putObject(c, obsidianSend, youtubeKey(c.prefix, v.id || v.title, "thumb", ext), await file.arrayBuffer(), file.type || mimeOf(file.name));
	return setFields(h, path, { thumbnail: url });
}

/** A video by id, path, or (part of) its title. */
export function videoBy(videos: Video[], want: string): Video {
	const w = want.trim();
	if (!w) throw new Error("어느 영상인지 id나 제목으로 불러 주세요.");
	const byId = videos.find((v) => v.id && v.id.toLowerCase() === w.toLowerCase());
	if (byId) return byId;
	const byPath = videos.find((v) => v.path === w || v.path === `${w}.md` || v.path.endsWith(`/${w}`) || v.path.endsWith(`/${w}.md`));
	if (byPath) return byPath;
	const norm = (s: string) => s.replace(/\s+/g, "").toLowerCase();
	const exact = videos.filter((v) => norm(v.title) === norm(w));
	if (exact.length === 1) return exact[0];
	const part = videos.filter((v) => norm(v.title).includes(norm(w)));
	if (part.length === 1) return part[0];
	if (!part.length) throw new Error(`영상을 찾지 못했어요: ${w}`);
	throw new Error(`여러 영상이 맞아요: ${part.slice(0, 8).map((v) => `「${v.title}」(${v.id})`).join(", ")}. 더 구체적으로 불러 주세요.`);
}
