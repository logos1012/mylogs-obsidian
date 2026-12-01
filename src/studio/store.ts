/**
 * 콘텐츠 스튜디오 reads and writes inside Obsidian. Every write goes through `vault.process` /
 * `vault.create` / `fileManager.renameFile`, so links follow renames and concurrent edits are safe.
 */

import { moment, normalizePath, Notice, requestUrl, TFile, TFolder } from "obsidian";
import type MyLogsPlugin from "../main.ts";
import { loadWheel } from "../flywheel/actions.ts";
import type { FlywheelElement } from "../flywheel/model.ts";
import {
	buildPayload,
	canSend,
	type ChannelDef,
	channelByName,
	channelDir,
	CHANNELS,
	FM_ORDER,
	type FmValue,
	GLGAM_DIR,
	appliedLabel,
	formatPollHit,
	immediateAt,
	interpretIntake,
	interpretResultGet,
	unmarkWritten,
	markWritten,
	newBlockId,
	newPostId,
	threadsResendBlock,
	canMoveToNewPost,
	cancelPatch,
	movePlan,
	seededPostText,
	type ResultRow,
	parseGlgam,
	parsePost,
	type PollHit,
	pollFoundCount,
	type Post,
	postSkeleton,
	resultBody,
	resultPatch,
	resultReadPlan,
	s3Code,
	shouldRememberPoll,
	shouldThrottlePoll,
	webhookHeaders,
	safeTitle,
	setFm,
	setPostBody,
	setSection,
	strategyPath,
	type GlgamLine,
	type ThreadPart,
	withBlock,
} from "./model.ts";
import { draftDir, linkHits, parseDraft, removeDraftPost, type StudioDraft } from "./draft.ts";
import type { Host } from "../flywheel/actions.ts";
import { getObject, isS3Ready, resultObjectKey } from "./s3.ts";
import { loadSecrets, obsidianSend, s3Config } from "./settings.ts";

export const todayIso = () => moment().format("YYYY-MM-DD");
export const nowStamp = () => moment().format("YYYY-MM-DD HH:mm");

export interface StudioData {
	e: FlywheelElement;
	root: string;
	posts: Post[];
	/** 원고 (`02 산출물/원고/`), newest first. */
	drafts: StudioDraft[];
	/** 옛 글감 줄 (read only — 출처 quotes of old posts, AGENTS 「2-1」 7). */
	glgam: GlgamLine[];
	/** Channel strategy file text (null = none). */
	strategy: Map<string, string | null>;
	today: string;
}

/** The plugin, or 루미's recording host (so 「되돌리기」 sees every write). */
export type StudioHost = Host;

const file = (plugin: StudioHost, path: string): TFile | null => {
	const f = plugin.app.vault.getAbstractFileByPath(normalizePath(path));
	return f instanceof TFile ? f : null;
};

async function readPath(plugin: StudioHost, path: string): Promise<string | null> {
	const f = file(plugin, path);
	return f ? plugin.app.vault.cachedRead(f) : null;
}

export async function ensureFolder(plugin: StudioHost, folder: string): Promise<void> {
	const parts = normalizePath(folder).split("/");
	for (let i = 1; i <= parts.length; i++) {
		const p = parts.slice(0, i).join("/");
		if (!plugin.app.vault.getAbstractFileByPath(p)) await plugin.app.vault.createFolder(p);
	}
}

/** The element whose hub says `workspace: studio` (퍼스널 브랜딩). */
export async function studioElement(plugin: StudioHost): Promise<FlywheelElement | null> {
	const w = await loadWheel(plugin);
	return w.elements.find((e) => e.workspace === "studio" && e.status !== "폐기" && e.folder) ?? null;
}

export async function loadStudio(plugin: StudioHost): Promise<StudioData | null> {
	const e = await studioElement(plugin);
	if (!e) return null;
	const root = e.folder;
	const vault = plugin.app.vault;
	const posts: Post[] = [];
	for (const ch of CHANNELS) {
		const dir = vault.getAbstractFileByPath(channelDir(root, ch));
		if (!(dir instanceof TFolder)) continue;
		for (const f of dir.children) {
			if (!(f instanceof TFile) || f.extension !== "md") continue;
			posts.push(parsePost(f.path, await vault.cachedRead(f), ch));
		}
	}
	const drafts = await loadDrafts(plugin, root);
	// 옛 글감 (03 글감/): read only, for the 출처 of old posts. Nothing scans sources any more (v5).
	const glgam: GlgamLine[] = [];
	const gdir = vault.getAbstractFileByPath(`${root}/${GLGAM_DIR}`);
	if (gdir instanceof TFolder) {
		for (const f of gdir.children) if (f instanceof TFile && f.extension === "md") glgam.push(...parseGlgam(await vault.cachedRead(f), f.path));
	}
	glgam.sort((a, b) => b.added.localeCompare(a.added) || b.line - a.line);
	const strategy = new Map<string, string | null>();
	for (const ch of CHANNELS) strategy.set(ch.key, await readPath(plugin, strategyPath(root, ch)));
	return { e, root, posts, drafts, glgam, strategy, today: todayIso() };
}

/** Every 원고 file, newest first. */
export async function loadDrafts(plugin: StudioHost, root: string): Promise<StudioDraft[]> {
	const dir = plugin.app.vault.getAbstractFileByPath(draftDir(root));
	const out: StudioDraft[] = [];
	if (dir instanceof TFolder) {
		for (const f of dir.children) if (f instanceof TFile && f.extension === "md") out.push(parseDraft(f.path, await plugin.app.vault.cachedRead(f)));
	}
	return out.sort((a, b) => b.date.localeCompare(a.date) || b.path.localeCompare(a.path));
}

async function editGlgamLine(plugin: StudioHost, g: GlgamLine, fn: (raw: string) => string): Promise<void> {
	const f = file(plugin, g.file);
	if (!f) throw new Error(`글감 파일이 없어요: ${g.file}`);
	await plugin.app.vault.process(f, (t) => {
		const lines = t.split("\n");
		let i = g.line;
		if (lines[i]?.replace(/\r$/, "") !== g.raw) i = lines.findIndex((l) => l.replace(/\r$/, "") === g.raw);
		if (i < 0) throw new Error("글감 줄이 바뀌었어요. 다시 시도해 주세요.");
		lines[i] = fn(lines[i].replace(/\r$/, ""));
		return setFm(lines.join("\n"), { updated: todayIso() });
	});
}

// ───────────────────────── 게시물 ─────────────────────────

/** Extra content for a new post made from another one (「새 글로 옮기기」). */
export interface PostSeed {
	from: string[];
	parts: ThreadPart[];
	fm: Record<string, FmValue>;
}

export async function createPost(plugin: StudioHost, d: StudioData, ch: ChannelDef, title: string, g: GlgamLine | null, seed?: PostSeed): Promise<TFile> {
	const dir = channelDir(d.root, ch);
	await ensureFolder(plugin, dir);
	let path = `${dir}/${d.today} ${safeTitle(title)}.md`;
	for (let n = 2; file(plugin, path); n++) path = `${dir}/${d.today} ${safeTitle(title)} ${n}.md`;
	const id = newPostId(d.today, d.posts.map((p) => p.id));
	const block = g ? g.block || newBlockId("g") : "";
	const from = g ? [`[[${g.file.slice(g.file.lastIndexOf("/") + 1).replace(/\.md$/, "")}#^${block}]]`] : [];
	let text = seed ? seededPostText(ch, id, seed) : postSkeleton(ch, id, from);
	if (!seed && g) text = setPostBody(text, ch, ch.key === "th" ? { parts: [{ text: g.text, media: [] }] } : { text: g.text });
	const f = await plugin.app.vault.create(path, text);
	if (g) await editGlgamLine(plugin, g, (raw) => markWritten(withBlock(raw, block), `[[${f.path.replace(/\.md$/, "")}|${ch.name}]]`));
	return f;
}

/** 삭제: the post file to Obsidian's trash; 원고 `posts` and old 글감 lines that pointed at it let go of the link. */
export async function deletePost(plugin: StudioHost, d: StudioData, p: Post): Promise<void> {
	const f = file(plugin, p.path);
	if (!f) return;
	const stem = p.path.replace(/\.md$/, "");
	for (const g of d.glgam.filter((x) => x.posts.includes(stem))) await editGlgamLine(plugin, g, (raw) => unmarkWritten(raw, p.path));
	for (const x of d.drafts.filter((x) => x.posts.some((l) => linkHits(l, p.path)))) {
		const df = file(plugin, x.path);
		if (df) await plugin.app.vault.process(df, (t) => removeDraftPost(t, p.path));
	}
	await plugin.app.fileManager.trashFile(f);
}

export async function patchPost(plugin: StudioHost, path: string, patch: Record<string, FmValue | null>, body?: { ch: ChannelDef; text?: string; parts?: ThreadPart[] }): Promise<void> {
	const f = file(plugin, path);
	if (!f) throw new Error(`게시물이 없어요: ${path}`);
	await plugin.app.vault.process(f, (t) => {
		let out = Object.keys(patch).length ? setFm(t, patch, FM_ORDER) : t;
		if (body) out = setPostBody(out, body.ch, body);
		return out;
	});
}

/** Replace whole `## ` sections of a post (카드 · 대본 · 설명); other sections stay as they are. */
export async function patchSections(plugin: StudioHost, path: string, sections: [string, string][]): Promise<void> {
	const f = file(plugin, path);
	if (!f) throw new Error(`게시물이 없어요: ${path}`);
	await plugin.app.vault.process(f, (t) => sections.reduce((acc, [h, v]) => setSection(acc, h, v.replace(/\s+$/, "").split("\n").map((l) => (/^#{1,2}\s/.test(l) ? `\\${l}` : l))), t));
}

export async function renamePost(plugin: StudioHost, p: Post, title: string): Promise<string> {
	const f = file(plugin, p.path);
	if (!f) return p.path;
	const t = safeTitle(title);
	if (t === p.title) return p.path;
	const dir = p.path.slice(0, p.path.lastIndexOf("/"));
	const pre = p.date || p.week;
	let to = `${dir}/${pre ? `${pre} ` : ""}${t}.md`;
	for (let n = 2; file(plugin, to); n++) to = `${dir}/${pre ? `${pre} ` : ""}${t} ${n}.md`;
	await plugin.app.fileManager.renameFile(f, to);
	return to;
}

/** Old posts get an id the first time the studio sees them (the key for `studio/results/{id}.json`). */
export async function ensureIds(plugin: MyLogsPlugin, d: StudioData): Promise<number> {
	const taken = new Set(d.posts.map((p) => p.id).filter(Boolean));
	let n = 0;
	for (const p of d.posts) {
		if (p.id) continue;
		const id = newPostId(p.date || d.today, taken);
		taken.add(id);
		await patchPost(plugin, p.path, { id, channel: p.channel.name });
		n++;
	}
	return n;
}

// ───────────────────────── 예약 보내기 · 결과 ─────────────────────────

export function channelEndpoint(plugin: StudioHost, key: Post["channel"]["key"]): string {
	if (!canSend(key)) return "";
	const sec = loadSecrets(plugin.app);
	if (key === "th") return sec.threadsIntake.trim();
	return sec.webhook[key].trim();
}

async function postWebhook(plugin: MyLogsPlugin, p: Post, action: "schedule" | "cancel"): Promise<{ status: number; text: string }> {
	const sec = loadSecrets(plugin.app);
	const headers = webhookHeaders(p.channel.key, sec.studioKey);
	const r = await requestUrl({
		url: channelEndpoint(plugin, p.channel.key),
		method: "POST",
		contentType: "application/json",
		...(Object.keys(headers).length ? { headers } : {}),
		body: JSON.stringify(buildPayload(p, action)),
		throw: false,
	});
	return { status: r.status, text: resultBody(r) };
}

function intakeError(read: { error: string }): string {
	return read.error;
}

export async function sendSchedule(plugin: MyLogsPlugin, p: Post): Promise<"sent" | "noted"> {
	const resend = threadsResendBlock(p);
	if (resend) throw new Error(resend);
	const hook = channelEndpoint(plugin, p.channel.key);
	if (!hook) {
		if (p.channel.key === "th") throw new Error("스레드 접수 주소를 설정 › 콘텐츠 스튜디오에 넣어 주세요.");
		await patchPost(plugin, p.path, { stage: "예약", scheduled: p.scheduled, sent: null, error: null, cancelled: null, now: null });
		return "noted";
	}
	const r = await postWebhook(plugin, p, "schedule");
	const intake = interpretIntake(r.status, r.text);
	if (!intake.ok) {
		await patchPost(plugin, p.path, { error: intakeError(intake), sent: null, warning: intake.warning || null });
		throw new Error(intake.error);
	}
	await patchPost(plugin, p.path, { stage: "예약", scheduled: p.scheduled, sent: nowStamp(), error: null, cancelled: null, now: null, warning: intake.warning || null });
	if (intake.warning) new Notice(intake.warning, 12000);
	return "sent";
}

/** Schedule for the soonest legal minute and mark the post `now: true`. Returns that `at` (KST `YYYY-MM-DD HH:mm`). */
export async function sendNow(plugin: MyLogsPlugin, p: Post): Promise<string> {
	const resend = threadsResendBlock(p);
	if (resend) throw new Error(resend);
	const hook = channelEndpoint(plugin, p.channel.key);
	if (!hook) {
		if (p.channel.key === "th") throw new Error("스레드 접수 주소를 설정 › 콘텐츠 스튜디오에 넣어 주세요.");
		throw new Error("설정 › 콘텐츠 스튜디오에서 보낼 곳을 넣어 주세요.");
	}
	const when = immediateAt(p.channel.key, new Date(), p.format);
	const r = await postWebhook(plugin, { ...p, scheduled: when }, "schedule");
	const intake = interpretIntake(r.status, r.text);
	if (!intake.ok) {
		await patchPost(plugin, p.path, { error: intakeError(intake), sent: null, warning: intake.warning || null });
		throw new Error(intake.error);
	}
	await patchPost(plugin, p.path, { stage: "예약", scheduled: when, sent: nowStamp(), error: null, cancelled: null, now: "true", warning: intake.warning || null });
	if (intake.warning) new Notice(intake.warning, 12000);
	return when;
}

export async function cancelSchedule(plugin: MyLogsPlugin, p: Post): Promise<void> {
	const hook = channelEndpoint(plugin, p.channel.key);
	if (p.channel.key === "th" && p.sent && !hook) throw new Error("스레드 접수 주소가 없어서 취소를 보낼 수 없어요.");
	if (hook && p.sent) {
		const r = await postWebhook(plugin, p, "cancel");
		const intake = interpretIntake(r.status, r.text);
		if (!intake.ok) throw new Error(intake.error || `취소를 보내지 못했어요 (${r.status})`);
	}
	// After the time came (Threads): `sent` + id stay, so a later result (일부 발행 · 결과 불명) still lands here.
	const patch = cancelPatch(p, nowStamp());
	await patchPost(plugin, p.path, patch);
	if (!("sent" in patch)) new Notice("취소를 보냈어요. 예약 시각이 지나 이미 올라간 글이 있을 수 있어서, 발행 결과가 올 때까지 계속 확인해요.", 12000);
}

/** This post's result file, or null (S3 not set up, no file yet, unreadable, another id). Never throws. */
async function readResultRow(plugin: MyLogsPlugin, p: Post): Promise<ResultRow | null> {
	const key = p.id ? resultObjectKey(p.id, p.channel.key) : "";
	const cfg = s3Config(plugin);
	if (!key || !isS3Ready(cfg)) return null;
	try {
		const res = await getObject(cfg, obsidianSend, key);
		const read = interpretResultGet(res.status, res.text);
		return read.kind === "ok" && read.row.id === p.id ? read.row : null;
	} catch {
		return null;
	}
}

/**
 * 「새 글로 옮기기」: a new post (createPost: same folder, new id, file name never reused) holding the parts that did
 * not go up — or all of them when that is unknown. The original file is not written.
 */
export async function moveToNewPost(plugin: MyLogsPlugin, d: StudioData, p: Post): Promise<{ path: string; note: string }> {
	if (!canMoveToNewPost(p)) throw new Error("이 글은 그대로 다시 보낼 수 있어요.");
	const plan = movePlan(p, await readResultRow(plugin, p));
	if (!plan) throw new Error("타래의 모든 글이 이미 올라갔어요. 옮길 글이 없어요.");
	const f = await createPost(plugin, d, p.channel, plan.title, null, plan.seed);
	return { path: f.path, note: plan.carry.note };
}

/** Hand-marked 발행 (posted by hand, or before a result file exists). */
export async function markPublished(plugin: StudioHost, p: Post, url: string, date: string): Promise<void> {
	await patchPost(plugin, p.path, { stage: "발행", published: date, url, error: null });
}

let lastPoll = 0;

export interface PollOutcome {
	changed: number;
	/** Reads that failed for a reason other than "no result yet". */
	errors: number;
	/** Bucket, region, or keys are missing, and there was something to check. */
	unconfigured: boolean;
	eligible: number;
	/** Skipped because of the 5-minute throttle. Forced and fast reads are never throttled. */
	throttled: boolean;
	hits: PollHit[];
}

const emptyPoll = (extra: Partial<PollOutcome>): PollOutcome => ({ changed: 0, errors: 0, unconfigured: false, eligible: 0, throttled: false, hits: [], ...extra });

/** Manual and automatic reads. Keys come only from `resultReadPlan` → `resultObjectKey`. */
export async function pollResults(plugin: MyLogsPlugin, d: StudioData, force = false, opts?: { bypassThrottle?: boolean }): Promise<PollOutcome> {
	// The 90s timer (bypass, not forced) skips 결과 불명 posts; normal and manual rounds still read them.
	const fast = !force && !!opts?.bypassThrottle;
	const plan = resultReadPlan(
		d.posts.map((p) => ({ id: p.id, channel: p.channel.key, stage: p.stage, sent: p.sent, published: p.published, warning: p.warning, cancelled: p.cancelled })),
		{ fast },
	);
	const byId = new Map(plan.map((x) => [x.id, x.key]));
	const waiting = d.posts.filter((p) => byId.has(p.id));
	const now = Date.now();
	if (!waiting.length) {
		if (shouldRememberPoll(0, 0)) lastPoll = now;
		return emptyPoll({});
	}
	const cfg = s3Config(plugin);
	if (!isS3Ready(cfg)) return emptyPoll({ unconfigured: true, eligible: waiting.length });
	if (shouldThrottlePoll(lastPoll, now, force || !!opts?.bypassThrottle)) return emptyPoll({ eligible: waiting.length, throttled: true });
	const hits: PollHit[] = [];
	let changed = 0;
	for (const p of waiting) {
		const key = byId.get(p.id) ?? "";
		if (!key) {
			hits.push({ id: p.id, kind: "error", detail: "결과 키가 올바르지 않아요" });
			continue;
		}
		try {
			const res = await getObject(cfg, obsidianSend, key);
			const read = interpretResultGet(res.status, res.text);
			if (read.kind === "missing") {
				const code = s3Code(res.text);
				hits.push({ id: p.id, kind: "missing", detail: code ? `${res.status} ${code}` : String(res.status) });
				continue;
			}
			if (read.kind === "error") {
				hits.push({ id: p.id, kind: "error", detail: read.message.replace(/^S3 발행 결과 읽기 실패 \(/, "").replace(/\)$/, "") || read.message });
				continue;
			}
			if (read.row.id !== p.id) {
				hits.push({ id: p.id, kind: "error", detail: "결과 id가 달라요" });
				continue;
			}
			const patch = resultPatch(p, read.row);
			if (!patch) {
				hits.push({ id: p.id, kind: "unchanged", detail: "결과 있음 · 반영 안 함" });
				continue;
			}
			await patchPost(plugin, p.path, patch);
			hits.push({ id: p.id, kind: "applied", detail: appliedLabel(patch) });
			changed++;
		} catch (e) {
			hits.push({ id: p.id, kind: "error", detail: e instanceof Error ? e.message : String(e) });
		}
	}
	if (shouldRememberPoll(waiting.length, pollFoundCount(hits))) lastPoll = now;
	const bad = hits.filter((h) => h.kind === "error");
	if (!force) {
		for (const h of hits) console.log(`[MyLogs studio] ${formatPollHit(h)}`);
		if (bad.length) new Notice(bad.map(formatPollHit).join("\n"), 8000);
	}
	return emptyPoll({ changed, errors: bad.length, eligible: waiting.length, hits });
}

export async function openPath(plugin: MyLogsPlugin, path: string, newTab = true): Promise<void> {
	const f = file(plugin, path);
	if (f) await plugin.app.workspace.getLeaf(newTab ? "tab" : false).openFile(f);
	else await plugin.app.workspace.openLinkText(path, "", newTab ? "tab" : false);
}

/** `[[path#^block]]` / `[[path#heading]]` → the text there (for 출처 quotes). */
export async function quoteOf(plugin: MyLogsPlugin, link: string, from = ""): Promise<string | null> {
	const target = link.replace(/^\[\[|\]\]$/g, "").split("|")[0];
	const [p, frag = ""] = target.split("#");
	const f = plugin.app.metadataCache.getFirstLinkpathDest(p, from);
	if (!f) return null;
	const lines = (await plugin.app.vault.cachedRead(f)).split(/\r?\n/);
	if (frag.startsWith("^")) {
		const l = lines.find((x) => x.trimEnd().endsWith(frag));
		return l ? l.replace(/^\s*[-*+]\s+(\[[ x>\-]\]\s+)?/, "").replace(/\s*\([a-z]+::[^)]*\)/g, "").replace(/\s\^[\w-]+\s*$/, "").replace(/\s*→\s*\[\[.*$/, "").trim() : null;
	}
	if (frag) {
		const i = lines.findIndex((x) => /^#{1,6}\s/.test(x) && x.replace(/^#+\s*/, "").trim() === frag.trim());
		if (i >= 0) return [lines[i].replace(/^#+\s*/, ""), ...lines.slice(i + 1, i + 6).filter((x) => x.trim() && !/^#/.test(x))].join(" ").slice(0, 280);
	}
	return lines.filter((x) => x.trim() && !/^(---|#|\w+:)/.test(x)).slice(0, 3).join(" ").slice(0, 280);
}

export function notice(msg: string, ms = 6000): void {
	new Notice(msg, ms);
}

export { channelByName };
