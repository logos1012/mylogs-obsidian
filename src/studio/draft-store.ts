/**
 * 원고 reads and writes (콘텐츠 스튜디오 v5). The screen and 루미's tools call these same functions,
 * so files, `posts` / `from` links and the 덮어쓰기 rules are the same either way. Every write goes
 * through `vault.process` / `vault.create` / `fileManager.renameFile` (concurrent edits are safe,
 * links follow renames, and 루미's recording host can undo them).
 */

import { normalizePath, TFile } from "obsidian";
import {
	addDraftPosts,
	applyConversion,
	type ConvertContent,
	type ConvertTarget,
	convertedPostText,
	draftDir,
	draftFileText,
	draftLink,
	type DraftQuestion,
	type DraftStep,
	existingFor,
	guessKind,
	isDraftKind,
	type MapKind,
	mapDraftFileText,
	newsletterPostText,
	newsletterStem,
	normalizeQuestions,
	ownedHash,
	parseDraft,
	pickQuestions,
	linkStem,
	postLink,
	postWasEdited,
	provisionalTitle,
	Q3,
	setDraftAi,
	setDraftBody,
	setDraftFields,
	setDraftMaterial,
	setDraftQuestions,
	type StudioDraft,
	uniquePath,
} from "./draft.ts";
import { channelByKey, channelDir, newPostId, OUTPUT_DIR, type Post, safeTitle, setPostBody, setFm, FM_ORDER } from "./model.ts";
import { newMindmapText } from "../mindmap/model.ts";
import { listMaps, listMapsIn, type MapSummary, writingElement } from "../writing/store.ts";
import { ensureFolder, type StudioData, type StudioHost } from "./store.ts";

const fileAt = (h: StudioHost, path: string): TFile | null => {
	const f = h.app.vault.getAbstractFileByPath(normalizePath(path));
	return f instanceof TFile ? f : null;
};

// ───────────────────────── 원고 ─────────────────────────

export interface NewDraft {
	thrown: string;
	/** "" = provisional (first words of 던진 말); the AI may suggest a better one. */
	title?: string;
	kind?: string;
	/** 질문 1·2 already made (루미, or the AI before the file exists). Guarded like the AI's. */
	questions?: string[];
}

/** 「원고 만들기」: one file in `02 산출물/원고/`, step 질문 (or 답 when questions came with it). */
export async function createDraft(h: StudioHost, root: string, date: string, input: NewDraft): Promise<StudioDraft> {
	const thrown = input.thrown.replace(/\r\n/g, "\n").trim();
	if (!thrown) throw new Error("던질 말을 적어 주세요.");
	const dir = draftDir(root);
	await ensureFolder(h, dir);
	const title = safeTitle(input.title?.trim() || provisionalTitle(thrown));
	const path = uniquePath(dir, `${date} ${title}`, (p) => !!fileAt(h, p));
	const qs: DraftQuestion[] = pickQuestions(input.questions ?? [], [], 2).map((text) => ({ text, by: "AI", answer: "" }));
	const kind = input.kind && isDraftKind(input.kind) ? input.kind : guessKind(thrown);
	const text = draftFileText({ date, kind, step: qs.length ? "답" : "질문", thrown, questions: qs });
	const f = await h.app.vault.create(path, text);
	return parseDraft(f.path, text);
}

/** 퍼스널 브랜딩's own mind maps (2026-12-24 사용자 결정: 글쓰기 · 유튜브 것과 섞지 않는다). */
export const mapFolder = (root: string) => `${root}/${OUTPUT_DIR}/마인드맵`;

/** Mind maps for 「기존 마인드맵 불러오기」: our own first, then the ones of 글쓰기 서재. */
export async function studioMaps(h: StudioHost, root: string): Promise<(MapSummary & { from: string })[]> {
	const e = await writingElement(h);
	const own = (await listMapsIn(h.app, mapFolder(root))).map((m) => ({ ...m, from: "퍼스널 브랜딩" }));
	const other = e ? (await listMaps(h.app, e)).map((m) => ({ ...m, from: e.name })) : [];
	return [...own, ...other];
}

/** The mind map a 원고 points at, wherever it was moved. */
export function mapFileOf(h: StudioHost, d: Pick<StudioDraft, "map" | "path">): TFile | null {
	if (!d.map) return null;
	const stem = linkStem(d.map);
	return fileAt(h, `${stem}.md`) ?? h.app.metadataCache.getFirstLinkpathDest(stem, d.path);
}

const mapLink = (path: string) => `[[${path.replace(/\.md$/i, "")}]]`;

/** A blank mind map with the topic in the center (branches are the user's). */
export async function newMap(h: StudioHost, root: string, date: string, topic: string): Promise<string> {
	const dir = mapFolder(root);
	await ensureFolder(h, dir);
	const path = uniquePath(dir, `${date} ${safeTitle(topic)}`, (p) => !!fileAt(h, p));
	return (await h.app.vault.create(path, newMindmapText(topic.replace(/\s+/g, " ").trim(), new Date()))).path;
}

export interface NewMapDraft {
	topic: string;
	kind: MapKind;
	material?: string;
	/** An existing mind map; without it a blank one is made. */
	map?: string;
}

/** 「새 글」: a 원고 linked to its mind map, step 마인드맵. */
export async function createMapDraft(h: StudioHost, root: string, date: string, input: NewMapDraft): Promise<StudioDraft> {
	const topic = input.topic.replace(/\s+/g, " ").trim();
	if (!topic) throw new Error("주제를 적어 주세요.");
	if (input.map && !fileAt(h, input.map)) throw new Error(`마인드맵이 없어요: ${input.map}`);
	const map = input.map ?? (await newMap(h, root, date, topic));
	const dir = draftDir(root);
	await ensureFolder(h, dir);
	const path = uniquePath(dir, `${date} ${safeTitle(topic)}`, (p) => !!fileAt(h, p));
	const text = mapDraftFileText({ date, kind: input.kind, map: mapLink(map), material: input.material });
	const f = await h.app.vault.create(path, text);
	return parseDraft(f.path, text);
}

export const setDraftMap = (h: StudioHost, path: string, map: string) => editDraft(h, path, (t) => setDraftFields(t, { map: mapLink(map) }));
export const saveMaterial = (h: StudioHost, path: string, v: string) => editDraft(h, path, (t) => setDraftMaterial(t, v));

/** The AI's text goes to `## AI 초안` only. `## 원고` (내 글) is never touched here. */
export async function saveAiDraft(h: StudioHost, path: string, ai: string): Promise<StudioDraft> {
	return editDraft(h, path, (t) => {
		const d = parseDraft(path, t);
		return setDraftFields(setDraftAi(t, ai), { step: d.step === "완료" ? "완료" : d.body.trim() ? "재작성" : "정리" });
	});
}

/** Read → change → write one 원고 (fails when the file is gone). */
export async function editDraft(h: StudioHost, path: string, fn: (text: string) => string): Promise<StudioDraft> {
	const f = fileAt(h, path);
	if (!f) throw new Error(`원고가 없어요: ${path}`);
	let out = "";
	await h.app.vault.process(f, (t) => (out = fn(t)));
	return parseDraft(f.path, out);
}

export async function readDraft(h: StudioHost, path: string): Promise<StudioDraft> {
	const f = fileAt(h, path);
	if (!f) throw new Error(`원고가 없어요: ${path}`);
	return parseDraft(f.path, await h.app.vault.read(f));
}

/** New title → new file name (`YYYY-MM-DD 제목`, ` 2` when taken). Links to it follow (Obsidian). */
export async function renameDraft(h: StudioHost, d: StudioDraft, title: string): Promise<string> {
	const f = fileAt(h, d.path);
	if (!f) return d.path;
	const t = safeTitle(title);
	if (t === d.title) return d.path;
	const dir = d.path.slice(0, d.path.lastIndexOf("/"));
	const to = uniquePath(dir, `${d.date} ${t}`, (p) => p !== d.path && !!fileAt(h, p));
	if (to === d.path) return d.path;
	await h.app.fileManager.renameFile(f, to);
	return to;
}

/** The step only moves forward by itself (질문 → 답 on the first answer); 완료 and back are the user's. */
const ORDER: DraftStep[] = ["질문", "답", "초안", "고치기", "완료"];
const atLeast = (cur: DraftStep, want: DraftStep): DraftStep => (ORDER.indexOf(cur) >= ORDER.indexOf(want) ? cur : want);

export async function setQuestions(h: StudioHost, path: string, qs: DraftQuestion[]): Promise<StudioDraft> {
	return editDraft(h, path, (t) => {
		const d = parseDraft(path, t);
		let out = setDraftQuestions(t, qs);
		const answered = normalizeQuestions(qs).some((q) => q.answer.trim());
		if (answered && d.step === "질문") out = setDraftFields(out, { step: "답" });
		return out;
	});
}

/** One answer (1 · 2 · 3) and, for 1 · 2, the question text (then `by:: 나`). */
export async function answerQuestion(h: StudioHost, path: string, n: number, change: { answer?: string; question?: string }): Promise<StudioDraft> {
	const d = await readDraft(h, path);
	const qs = normalizeQuestions(d.questions);
	const fixed = qs[qs.length - 1];
	const others = qs.slice(0, -1);
	if (n === 3 || n === qs.length) {
		if (change.question !== undefined && change.question.trim() !== Q3) throw new Error("질문 3은 고정 문장이라 바꿀 수 없어요.");
		if (change.answer !== undefined) fixed.answer = change.answer;
	} else {
		const i = n - 1;
		if (i < 0 || i > 1) throw new Error("질문 번호는 1·2·3 중 하나예요.");
		const q = others[i] ?? (others[others.length] = { text: "", by: "나", answer: "" });
		if (change.question !== undefined && change.question.trim() && change.question.trim() !== q.text) {
			q.text = change.question.trim();
			q.by = "나";
		}
		if (change.answer !== undefined) q.answer = change.answer;
		if (!q.text.trim()) throw new Error(`질문 ${n}이 아직 없어요. 질문을 먼저 적어 주세요.`);
	}
	return setQuestions(h, path, [...others, fixed]);
}

/** 「초안 쓰기」 · 「다시 쓰기」 (AI) → step 초안; the user's own edits → step 고치기. */
export async function writeDraftBody(h: StudioHost, path: string, body: string, by: "AI" | "나"): Promise<StudioDraft> {
	return editDraft(h, path, (t) => {
		const d = parseDraft(path, t);
		if (d.mapped) {
			if (by === "AI") throw new Error("마인드맵으로 시작한 글은 사용자가 직접 써요. AI 글은 「AI 초안」에만 들어가요.");
			const next: DraftStep = d.step === "완료" && body.trim() ? "완료" : body.trim() ? "재작성" : d.ai ? "정리" : "마인드맵";
			return setDraftFields(setDraftBody(t, body), { step: next });
		}
		const step: DraftStep = by === "AI" ? "초안" : d.step === "완료" ? "완료" : atLeast(d.step, "고치기");
		return setDraftFields(setDraftBody(t, body), { step });
	});
}

export async function setDraftStep(h: StudioHost, path: string, step: DraftStep): Promise<StudioDraft> {
	return editDraft(h, path, (t) => {
		const d = parseDraft(path, t);
		if (step === "완료" && !d.body.trim()) throw new Error(d.mapped ? "「내 글」이 비어 있어요. 내 문장으로 쓴 뒤 완료해 주세요." : "원고가 비어 있어요. 초안을 쓴 뒤 완료해 주세요.");
		return setDraftFields(t, { step: d.mapped && step === "고치기" ? "재작성" : step });
	});
}

export async function setDraftKind(h: StudioHost, path: string, kind: string): Promise<StudioDraft> {
	if (!isDraftKind(kind)) throw new Error("유형은 반응형 · 실험형 중 하나예요.");
	return editDraft(h, path, (t) => setDraftFields(t, { kind }));
}

// ───────────────────────── 채널로 ─────────────────────────

export type ConvertMode = "new" | "overwrite";

export interface ConvertPlanItem {
	target: ConvertTarget;
	content: ConvertContent;
	mode: ConvertMode;
	/** The post to overwrite (mode `overwrite`). */
	existing?: Post;
}

/** A post already made from this 원고 for a target, and whether overwriting it would lose the user's work. */
export interface Conflict {
	target: ConvertTarget;
	post: Post;
	edited: boolean;
	/** 예약 · 발행: the text was sent, do not overwrite. */
	locked: boolean;
}

export async function conflictsFor(h: StudioHost, d: StudioData, draft: StudioDraft, targets: ConvertTarget[]): Promise<Conflict[]> {
	const out: Conflict[] = [];
	for (const t of targets) {
		const found = existingFor(d.posts, draft.path, t).sort((a, b) => b.path.localeCompare(a.path))[0];
		if (!found) continue;
		const f = fileAt(h, found.path);
		const text = f ? await h.app.vault.read(f) : "";
		const edited = postWasEdited(found.stage, ownedHash(found.path, text, found.channel), found.id ? h.settings.studioAiHash[found.id] : undefined);
		out.push({ target: t, post: found, edited, locked: found.stage === "예약" || found.stage === "발행" || !!found.sent });
	}
	return out;
}

/** Remember what the AI wrote (post id → hash). Device settings, capped at 500 entries. */
function rememberAi(h: StudioHost, id: string, hashValue: string): void {
	const m = h.settings.studioAiHash;
	delete m[id];
	m[id] = hashValue;
	const keys = Object.keys(m);
	for (const k of keys.slice(0, Math.max(0, keys.length - 500))) delete m[k];
}

/**
 * Write the converted posts and add their links to the 원고's `posts`. New posts: `stage: 초안`,
 * `from: [[02 산출물/원고/…]]`, the 원고's date in the file name. Overwrite keeps id and file.
 */
export async function saveConversion(h: StudioHost, d: StudioData, draft: StudioDraft, plan: ConvertPlanItem[], save?: () => Promise<void>): Promise<string[]> {
	const from = draftLink(d.root, draft.path);
	const taken = new Set(d.posts.map((p) => p.id).filter(Boolean));
	const date = draft.date || d.today;
	const made: string[] = [];
	const links: string[] = [];
	for (const it of plan) {
		const ch = channelByKey(it.target.ch);
		let path: string;
		if (it.mode === "overwrite" && it.existing) {
			const f = fileAt(h, it.existing.path);
			if (!f) throw new Error(`게시물이 없어요: ${it.existing.path}`);
			if (it.existing.stage === "예약" || it.existing.stage === "발행" || it.existing.sent) throw new Error(`「${it.existing.title}」은 이미 예약·발행한 글이라 덮어쓰지 않아요.`);
			let out = "";
			await h.app.vault.process(f, (t) => (out = applyConversion(t, it.target, it.content)));
			path = f.path;
			if (it.existing.id) rememberAi(h, it.existing.id, ownedHash(path, out, ch));
		} else {
			const dir = channelDir(d.root, ch);
			await ensureFolder(h, dir);
			path = uniquePath(dir, `${date} ${safeTitle(draft.title)}`, (p) => !!fileAt(h, p));
			const id = newPostId(date, taken);
			taken.add(id);
			const text = convertedPostText(it.target, id, from, it.content);
			await h.app.vault.create(path, text);
			rememberAi(h, id, ownedHash(path, text, ch));
		}
		made.push(path);
		links.push(postLink(d.root, path, it.target.label));
	}
	if (links.length) await editDraft(h, draft.path, (t) => addDraftPosts(t, links));
	await save?.();
	return made;
}

// ───────────────────────── 이번 주 뉴스레터 ─────────────────────────

/** This week's 뉴스레터 post(s) (`02 산출물/뉴스레터/YYYY-Www …`). */
export const newsletterOf = (d: StudioData, weekKey: string) => d.posts.filter((p) => p.channel.key === "nl" && p.week === weekKey);

/**
 * Write the week's 뉴스레터 (`YYYY-Www 제목.md`, `format: 주간`, `from:` the 원고). 덮어쓰기 replaces
 * `## 본문` and `from` of the existing one. Each 원고's `posts` gets the link.
 */
export async function saveNewsletter(h: StudioHost, d: StudioData, weekKey: string, drafts: StudioDraft[], c: { title: string; body: string }, mode: ConvertMode, existing?: Post, save?: () => Promise<void>): Promise<string> {
	if (!drafts.length) throw new Error("이번 주(월~금) 원고가 없어요.");
	const nl = channelByKey("nl");
	const from = drafts.map((x) => draftLink(d.root, x.path));
	let path: string;
	if (mode === "overwrite" && existing) {
		const f = fileAt(h, existing.path);
		if (!f) throw new Error(`뉴스레터가 없어요: ${existing.path}`);
		if (existing.stage === "발행") throw new Error("이미 발행한 뉴스레터라 덮어쓰지 않아요.");
		let out = "";
		await h.app.vault.process(f, (t) => (out = setPostBody(setFm(t, { stage: "초안", from }, FM_ORDER), nl, { text: c.body })));
		path = f.path;
		if (existing.id) rememberAi(h, existing.id, ownedHash(path, out, nl));
	} else {
		const dir = channelDir(d.root, nl);
		await ensureFolder(h, dir);
		path = uniquePath(dir, newsletterStem(weekKey, c.title), (p) => !!fileAt(h, p));
		const id = newPostId(d.today, d.posts.map((p) => p.id));
		const text = newsletterPostText(id, from, c.body);
		await h.app.vault.create(path, text);
		rememberAi(h, id, ownedHash(path, text, nl));
	}
	const link = postLink(d.root, path, nl.name);
	for (const x of drafts) await editDraft(h, x.path, (t) => addDraftPosts(t, [link]));
	await save?.();
	return path;
}

/** Was this 뉴스레터 changed by the user since the AI wrote it? */
export async function newsletterEdited(h: StudioHost, p: Post): Promise<boolean> {
	const f = fileAt(h, p.path);
	const text = f ? await h.app.vault.read(f) : "";
	return postWasEdited(p.stage, ownedHash(p.path, text, p.channel), p.id ? h.settings.studioAiHash[p.id] : undefined);
}

export { Q3 };
