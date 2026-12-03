/**
 * 루미 도구 — Study (`13 Study/`, 계획 「13. Study」): 화면과 같은 코드(`../study/store.ts`)를 부른다.
 *   study_sources        노트북의 소스 목록과 상태 (읽기)
 *   study_summary_write  소스의 정리본을 쓴다 (원문 앵커로 근거를 건다)
 *   study_map_place      지식 체계도에 소스의 절을 끼워 넣는다
 *   study_map_set        지식 체계도를 통째로 다시 짠다 (이전 버전은 99 작업실/체계도 기록/ 에 남는다)
 * 원문(`## 원문`)과 사용자의 주석(`## 내 주석`)은 어떤 도구도 고치지 않는다.
 */

import { z } from "zod";
import type { LumiTool, ToolCtx } from "./tools.ts";
import { textBlocks } from "../study/import.ts";
import { runResearch, MAX_MINUTES } from "../study/research.ts";
import { type Ref, buildBriefMd, buildCardsMd, buildQuizMd, writeStudio } from "../study/studio.ts";
import { Platform } from "obsidian";
import { type MapNode, rawAround, rawSearch, appendToSection, cleanRawText, parseMap, parseSource, setFmField, sourcesIn, STATUS_DONE } from "../study/model.ts";
import { buildSummaryMarkdown, type ItemKind } from "../study/summary.ts";
import { SOURCES_DIR } from "../study/model.ts";
import { obsidianFs } from "../study/obsidian-fs.ts";
import { archiveMap, dropImage, importSource, insertImage, listNotebooks, loadNotebook, mapPath, readSource, saveDiagram, saveMap, writeSummary } from "../study/store.ts";
import { svgToPng } from "../study/image.ts";
import { isS3Ready, putObject, uploadKey } from "../studio/s3.ts";
import { obsidianSend, s3Config } from "../studio/settings.ts";

const root = (ctx: ToolCtx) => (ctx.host.settings.studyPath || "13 Study").replace(/^\/+|\/+$/g, "");

function underStudy(ctx: ToolCtx, path: string): string {
	const p = path.trim().replace(/^\/+/, "");
	if (!p.startsWith(`${root(ctx)}/`) || p.includes("..")) throw new Error(`Study 폴더(${root(ctx)}/) 안의 경로만 쓸 수 있어요: ${path}`);
	return p;
}

const line = (s: string) => cleanRawText(s).replace(/\[\[|\]\]/g, "");

const mapNodeShape: z.ZodType<{ title: string; src?: string; anchor?: string; children?: unknown[] }> = z.lazy(() =>
	z.object({ title: z.string(), src: z.string().optional(), anchor: z.string().optional(), children: z.array(mapNodeShape).optional() }),
);

function toNodes(list: unknown[] | undefined, depth = 0): MapNode[] {
	if (!list || depth > 5) return [];
	return list.map((x) => {
		const n = x as { title: string; src?: string; anchor?: string; children?: unknown[] };
		return { title: line(n.title), ...(n.src ? { src: n.src.replace(/\.md$/, "") } : {}), ...(n.anchor ? { anchor: n.anchor.replace(/^\^/, "") } : {}), children: toNodes(n.children, depth + 1) };
	});
}

let asideAccount = "";

const bump = (v: string) => String((Number(v) || 1) + 1);

export const STUDY_TOOLS: LumiTool[] = [
	{
		name: "study_studio_write",
		description:
			"스튜디오 학습 자료(플래시카드 · 퀴즈 · 브리핑)를 노트북의 03 스튜디오/에 저장한다. notebook은 노트북 폴더 경로, kind는 cards | quiz | brief, title은 자료 이름(예: 소스 이름), source는 근거가 되는 소스 노트 경로(refs 앵커는 이 소스의 원문에서 찾는다). cards: 카드마다 q(질문) · a(답) · refs(근거 원문 앵커, ^ 없이). quiz: 문제마다 q · options(보기 4개) · answer(정답 번호, 0부터) · why(해설) · refs. brief: markdown(브리핑 문서 전체). 소스의 원문에 있는 내용만 쓰고, 원문에 없는 앵커는 빠진다.",
		shape: {
			notebook: z.string(),
			kind: z.enum(["cards", "quiz", "brief"]),
			title: z.string(),
			source: z.string(),
			cards: z.array(z.object({ q: z.string(), a: z.string(), refs: z.array(z.string()).optional() })).optional(),
			quiz: z.array(z.object({ q: z.string(), options: z.array(z.string()), answer: z.number(), why: z.string(), refs: z.array(z.string()).optional() })).optional(),
			markdown: z.string().optional(),
		},
		async run(ctx, a) {
			const nb = underStudy(ctx, String(a.notebook)).replace(/\/+$/, "");
			const fs = obsidianFs(ctx.host.app);
			const info = (await listNotebooks(fs, root(ctx))).find((n) => n.path === nb);
			if (!info) throw new Error(`노트북을 찾지 못했어요: ${nb}`);
			const srcPath = underStudy(ctx, String(a.source));
			if (!fs.exists(srcPath)) throw new Error(`소스 노트를 찾지 못했어요: ${srcPath}`);
			const { note } = await readSource(fs, srcPath);
			const noteName = srcPath.replace(/\.md$/, "").split("/").pop()!;
			const labels = new Map(note.raw.map((r) => [r.id, r.label]));
			const refsOf = (list?: string[]): Ref[] => (list ?? []).map((x) => x.replace(/^\^/, "")).filter((x) => labels.has(x)).slice(0, 3).map((id) => ({ note: noteName, id, label: labels.get(id)! }));
			const title = line(String(a.title)).slice(0, 80) || noteName;
			const created = ctx.today;
			let text: string;
			let n: number;
			if (a.kind === "cards") {
				const cards = ((a.cards as { q: string; a: string; refs?: string[] }[] | undefined) ?? []).filter((c) => c.q?.trim() && c.a?.trim());
				if (cards.length < 3) throw new Error("카드는 3장 이상 필요해요.");
				text = buildCardsMd({ title, source: noteName, created, cards: cards.map((c) => ({ q: c.q, a: c.a, refs: refsOf(c.refs) })) });
				n = cards.length;
			} else if (a.kind === "quiz") {
				const items = ((a.quiz as { q: string; options: string[]; answer: number; why: string; refs?: string[] }[] | undefined) ?? []).filter((x) => x.q?.trim() && x.options?.length >= 2 && Number.isInteger(x.answer) && x.answer >= 0 && x.answer < x.options.length);
				if (items.length < 3) throw new Error("문제는 3개 이상, 보기는 2개 이상, 정답 번호는 보기 안이어야 해요.");
				text = buildQuizMd({ title, source: noteName, created, items: items.map((x) => ({ q: x.q, options: x.options, answer: x.answer, why: x.why ?? "", refs: refsOf(x.refs) })) });
				n = items.length;
			} else {
				const md = String(a.markdown ?? "").trim();
				if (md.length < 200) throw new Error("브리핑 본문(markdown)이 너무 짧아요.");
				text = buildBriefMd({ title, source: noteName, created, markdown: md });
				n = 1;
			}
			const path = await writeStudio(fs, nb, a.kind as "cards" | "quiz" | "brief", title, text);
			return `스튜디오에 저장했어요: ${path} (${n}${a.kind === "brief" ? "문서" : "개"})`;
		},
	},
	{
		name: "study_raw",
		description:
			"소스 노트의 원문(`## 원문`)을 앵커로 읽는다(읽기만). path는 소스 노트 경로. anchors는 읽을 원문 앵커들(정리본 항목 뒤의 [[#^t-905|15:05]] 칩이나 형광펜 줄의 앵커, ^ 없이: t-905, p12-3, c7). 앵커마다 앞뒤 around개(기본 4) 블록을 같이 읽는다. 앵커를 모르면 query에 원문 속 단어(원문이 영어면 영어 단어, 고유명사 · 숫자)를 적어 찾는다. 답을 쓰기 전에 정리본이 가리키는 원문을 반드시 이 도구로 읽는다.",
		shape: { path: z.string(), anchors: z.array(z.string()).optional(), around: z.number().optional(), query: z.string().optional() },
		async run(ctx, a) {
			const path = underStudy(ctx, String(a.path));
			const fs = obsidianFs(ctx.host.app);
			if (!fs.exists(path)) throw new Error(`소스 노트를 찾지 못했어요: ${path}`);
			const { note } = await readSource(fs, path);
			const anchors = ((a.anchors as string[] | undefined) ?? []).slice(0, 12);
			const parts: string[] = [];
			if (anchors.length) {
				const r = rawAround(note.raw, anchors, Math.min(12, Math.max(0, Number(a.around ?? 4))));
				if (r.text) parts.push(r.text);
				if (r.missing.length) parts.push(`(원문에 없는 앵커: ${r.missing.join(", ")})`);
			}
			if (a.query && String(a.query).trim()) {
				const f = rawSearch(note.raw, String(a.query));
				parts.push(f ? `[${a.query} 찾기]\n${f}` : `(원문에서 「${a.query}」를 찾지 못했어요. 원문이 영어면 영어 단어로 다시 찾아 보세요.)`);
			}
			if (!parts.length) throw new Error("anchors나 query를 적어 주세요.");
			return parts.join("\n\n");
		},
	},
	{
		name: "study_research",
		description:
			"소스에 없는 자료를 공개 웹에서 찾아온다(Aside 브라우저 에이전트, 읽기만 한다). question에 무엇을 찾을지 구체적으로(대상, 항목, 기간, 원하는 출처 종류) 적는다. 답은 값·단위·기간·출처 URL·기준일이 붙은 표와 설명이다. 몇 분 걸린다(minutes, 기본 8, 최대 20). 찾아온 내용은 근거로 쓰기 전에 study_source_add로 노트북 소스에 넣는다. 조사 결과의 숫자는 그대로 옮기고 소스 밖에서 지어내지 않는다.",
		shape: { question: z.string(), minutes: z.number().optional() },
		async run(_ctx, a) {
			if (!Platform.isDesktopApp) throw new Error("조사는 데스크톱 Obsidian에서만 돼요.");
			// Node-only code (child process) loads lazily, so the plugin still loads on a phone.
			const node = await import("../study/aside-node.ts");
			const exe = await node.findAside();
			if (!exe) throw new Error("aside CLI를 찾지 못했어요. Aside 설정에서 CLI를 설치해 주세요(~/.local/bin/aside).");
			const r = await runResearch(String(a.question), node.nodeRunner, { exe, minutes: Math.min(MAX_MINUTES, Number(a.minutes) || 8), account: asideAccount });
			asideAccount = r.account;
			return `[Aside 조사 결과 · 세션 ${r.session || "?"}]\n${r.answer}`;
		},
	},
	{
		name: "study_source_add",
		description:
			"조사한 내용(또는 사용자가 말한 자료)을 노트북의 소스로 넣는다. notebook은 노트북 폴더 경로, title은 소스 이름(예: 「아마존 연도별 설비투자 (공식 자료)」), text는 마크다운 본문 전체(표 · 출처 URL · 기준일 그대로), origin은 출처 주소나 설명. 소스 노트가 만들어지고 단락마다 앵커(c1, c2…)가 붙는다. 반환된 앵커를 도식 캡션이나 설명에서 근거로 쓴다. 이미 있는 소스는 고치지 않는다.",
		shape: { notebook: z.string(), title: z.string(), text: z.string(), origin: z.string().optional() },
		async run(ctx, a) {
			const nb = underStudy(ctx, String(a.notebook)).replace(/\/+$/, "");
			const fs = obsidianFs(ctx.host.app);
			const info = (await listNotebooks(fs, root(ctx))).find((n) => n.path === nb);
			if (!info) throw new Error(`노트북을 찾지 못했어요: ${nb}`);
			const blocks = textBlocks(String(a.text), true);
			if (!blocks.length) throw new Error("넣을 본문이 비어 있어요.");
			const title = line(String(a.title)).slice(0, 80) || "조사";
			const res = await importSource(fs, { notebook: nb, folder: `${nb}/${SOURCES_DIR}/리서치`, origin: String(a.origin ?? "Aside 조사").slice(0, 300), result: { kind: "md", title, blocks, check: false, notes: [] }, today: ctx.today, title });
			const sample = blocks.slice(0, 40).map((b) => `${b.id} (${b.label}): ${b.text.slice(0, 50)}`).join("\n");
			return `소스를 넣었어요: ${res.path} (${res.id}, 단락 ${blocks.length}개). 앵커 목록:\n${sample}${blocks.length > 40 ? "\n…" : ""}`;
		},
	},
	{
		name: "study_image_add",
		description:
			"정리본에 도식(그림)을 넣는다. svg(<svg viewBox=\"0 0 1200 675\">로 시작하는 한 장짜리 도식)를 그림(PNG)으로 바꿔 S3에 올리고, 정리본의 after 자리 바로 뒤에 넣는다. path는 소스 노트 경로, after는 넣을 자리의 앵커(항목 id i4 또는 절 id g3), alt는 한국어 한 줄 캡션, refs는 근거 원문 앵커(^ 없이), replace는 새 그림으로 바꿀 기존 그림 항목 id(예: i94, 있으면 그 그림을 지운다). 스크립트·이미지·외부 주소·style이 든 SVG는 거부된다. 원문은 건드리지 않는다.",
		shape: { path: z.string(), after: z.string(), svg: z.string(), alt: z.string(), refs: z.array(z.string()).optional(), replace: z.string().optional() },
		async run(ctx, a) {
			const path = underStudy(ctx, String(a.path));
			const fs = obsidianFs(ctx.host.app);
			if (!fs.exists(path)) throw new Error(`소스 노트를 찾지 못했어요: ${path}`);
			const { note } = await readSource(fs, path);
			if (note.fm.type !== "study-source") throw new Error("Study 소스 노트(type: study-source)가 아니에요.");
			const after = String(a.after).replace(/^\^/, "");
			if (!note.sections.some((s) => s.id === after || s.items.some((i) => i.id === after)) && !note.loose.some((i) => i.id === after)) throw new Error(`정리본에 그 자리(${after})가 없어요. 항목 id(i4)나 절 id(g3)를 써 주세요.`);
			const c = s3Config({ app: ctx.host.app, settings: ctx.host.settings });
			if (!isS3Ready(c)) throw new Error("S3가 설정되지 않았어요. 설정 › 콘텐츠 스튜디오에서 버킷과 키를 넣어 달라고 사용자에게 알려 주세요.");
			const drawn = await svgToPng(String(a.svg));
			const nb = path.split("/").slice(0, root(ctx).split("/").length + 1).join("/");
			const key = uploadKey({ ...c, prefix: `${c.prefix}/study` }, `${nb.split("/").pop()}-${note.fm.id ?? "S"}-diagram.png`);
			const url = await putObject(c, obsidianSend, key, drawn.png, "image/png");
			const refs = (a.refs as string[] | undefined)?.map((r) => r.replace(/^\^/, "")).filter((r) => note.raw.some((x) => x.id === r)) ?? [];
			const id = await insertImage(fs, path, after, { url, alt: String(a.alt), refs });
			const old = a.replace ? String(a.replace).replace(/^\^/, "") : "";
			if (old && old !== id && note.sections.some((s) => s.items.some((i) => i.id === old && i.image))) await dropImage(fs, path, old);
			await saveDiagram(fs, nb, `${note.fm.id ?? "S"} ${id}`, drawn.svg);
			return `도식을 ${after} 뒤에 넣었어요 (항목 ${id}, ${drawn.width}×${drawn.height})${old ? `. 이전 그림 ${old}은 지웠어요` : ""}.`;
		},
	},
	{
		name: "study_sources",
		description: "Study 노트북의 소스 목록과 정리 상태(읽기만). notebook은 노트북 폴더 이름이나 제목(비우면 노트북 목록).",
		shape: { notebook: z.string().optional() },
		async run(ctx, a) {
			const fs = obsidianFs(ctx.host.app);
			const all = await listNotebooks(fs, root(ctx));
			const q = String(a.notebook ?? "").trim();
			if (!q) return all.length ? all.map((n) => `- ${n.title} (${n.path}) · 소스 ${n.sources}개, 정리 ${n.done}개`).join("\n") : "Study 노트북이 없어요.";
			const nb = all.find((n) => n.name === q || n.title === q || n.path === q);
			if (!nb) throw new Error(`노트북 「${q}」를 찾지 못했어요: ${all.map((n) => n.title).join(" / ")}`);
			const data = await loadNotebook(fs, nb);
			const srcs = sourcesIn(data.tree);
			return [`${nb.title} (${nb.path})`, ...srcs.map((s) => `- ${s.path} · ${s.kind} · ${s.status}`)].join("\n");
		},
	},
	{
		name: "study_summary_write",
		description:
			"소스 노트의 「정리본」(꼼꼼한 리서치 보고서)을 쓴다. 원문·내 주석은 건드리지 않는다. tldr(핵심 요약: 여러 문단 가능, 줄바꿈으로 나눔)과 sections: 절마다 title · range(구간 표시) · items. 항목(item)은 text(한 문단, 길어도 된다)와 refs(근거가 되는 원문 앵커, ^ 없이: t-905, p12-3, c7), kind(p=문단 기본, li=목록, li2=목록 아래 목록). refs에 원문에 없는 앵커는 빠진다. 소스가 길면 절 몇 개씩 나눠서 여러 번 부른다: 첫 호출은 append 없이(정리본을 새로 씀), 이어서 append=true로 다음 절들을 덧붙인다(절 번호는 이어진다). 정리본에 형광펜 주석이 있으면 첫 호출에 overwrite=true가 있어야 덮어쓴다(표시가 사라진다는 걸 사용자에게 알린 뒤).",
		shape: {
			path: z.string(),
			tldr: z.string().optional(),
			tldrLabel: z.string().optional(),
			sections: z.array(
				z.object({
					title: z.string(),
					range: z.string().optional(),
					items: z.array(z.object({ text: z.string(), refs: z.array(z.string()).optional(), kind: z.enum(["p", "li", "li2"]).optional() })),
				}),
			),
			append: z.boolean().optional(),
			overwrite: z.boolean().optional(),
		},
		async run(ctx, a) {
			const path = underStudy(ctx, String(a.path));
			const fs = obsidianFs(ctx.host.app);
			if (!fs.exists(path)) throw new Error(`소스 노트를 찾지 못했어요: ${path}`);
			const { note } = await readSource(fs, path);
			if (note.fm.type !== "study-source") throw new Error("Study 소스 노트(type: study-source)가 아니에요.");
			if (!note.raw.length) throw new Error("원문이 비어 있어서 정리할 수 없어요.");
			const append = !!a.append;
			const inSummary = note.highlights.filter((h) => /^[ig]\d+$/.test(h.anchor)).length;
			if (!append && inSummary && !a.overwrite) throw new Error(`정리본에 형광펜 주석이 ${inSummary}개 있어요. 다시 만들면 본문 표시가 사라져요(질문과 답은 「내 주석」에 남아요). 사용자가 다시 만들자고 했을 때만 overwrite=true로 다시 불러 주세요.`);
			const sections = (a.sections as { title: string; range?: string; items: { text: string; refs?: string[]; kind?: ItemKind }[] }[]).filter((s) => s.items?.length);
			if (!sections.length) throw new Error("절이 비어 있어요.");
			const before = append ? note : null;
			const built = buildSummaryMarkdown(
				new Set(note.raw.map((r) => r.id)),
				new Map(note.raw.map((r) => [r.id, r.label])),
				{ tldr: String(a.tldr ?? ""), tldrLabel: a.tldrLabel ? String(a.tldrLabel) : undefined, sections },
				{ sectionsBefore: before?.sections.length ?? 0, itemsBefore: before ? before.sections.reduce((k, s) => k + s.items.length, 0) + before.loose.length : 0, noTldr: append },
			);
			if (append) await fs.process(path, (t) => setFmField(appendToSection(t, "정리본", built.md.split("\n")), "status", STATUS_DONE));
			else await writeSummary(fs, path, built.md);
			const n = parseSource(await fs.read(path));
			const total = n.sections.reduce((k, s) => k + s.items.length, 0);
			return `「${note.title}」 정리본을 ${append ? "이어 썼어요" : "썼어요"} (이번 절 ${built.sections}개 · 항목 ${built.items}개, 전체 절 ${n.sections.length}개 · 항목 ${total}개${built.dropped ? `, 원문에 없는 앵커 ${built.dropped}개는 뺐어요` : ""}).`;
		},
	},
	{
		name: "study_map_place",
		description: "지식 체계도(00 지식 체계도.md)에 소스의 절을 끼워 넣는다. notebook은 노트북 폴더 경로, source는 소스 노트 이름(확장자 없이), group은 묶음 이름(이미 있으면 그 아래, 없으면 새로 만든다), nodes는 [{title, anchor(절 앵커 g1 …)}]. 같은 소스의 이전 노드는 바꿔 넣는다. 이전 지식 체계도는 99 작업실/체계도 기록/ 에 남는다.",
		shape: { notebook: z.string(), source: z.string(), group: z.string(), nodes: z.array(z.object({ title: z.string(), anchor: z.string().optional() })) },
		async run(ctx, a) {
			const nb = underStudy(ctx, String(a.notebook));
			const fs = obsidianFs(ctx.host.app);
			const mp = mapPath(nb);
			if (!fs.exists(mp)) throw new Error("지식 체계도 파일이 없어요.");
			const src = String(a.source).replace(/\.md$/, "");
			const map = parseMap(await fs.read(mp));
			const strip = (ns: MapNode[]): MapNode[] => ns.map((n) => ({ ...n, children: strip(n.children) })).filter((n) => !(n.src === src && !n.children.length));
			map.nodes = strip(map.nodes);
			const title = line(String(a.group)) || "정리 전";
			let g = map.nodes.find((n) => n.title === title);
			if (!g) {
				g = { title, children: [] };
				map.nodes.push(g);
			}
			const nodes = (a.nodes as { title: string; anchor?: string }[]).map((n) => ({ title: line(n.title), src, ...(n.anchor ? { anchor: n.anchor.replace(/^\^/, "") } : {}), children: [] }));
			g.children.push(...nodes);
			await archiveMap(fs, nb, ctx.today);
			map.version = bump(map.version);
			await saveMap(fs, nb, map, ctx.today);
			return `지식 체계도 「${title}」 아래에 ${nodes.length}개를 넣었어요 (v${map.version}).`;
		},
	},
	{
		name: "study_map_set",
		description: "지식 체계도를 통째로 다시 짠다(학습 순서로 묶기 등, 사용자가 요청했을 때). nodes는 묶음 → 항목 트리(children 최대 4단계). 소스를 가리키는 항목은 src(소스 노트 이름, 확장자 없이)와 anchor(절·항목 앵커). 이전 버전은 99 작업실/체계도 기록/ 에 남는다. 먼저 지식 체계도 파일을 읽고, 항목의 src·anchor는 그대로 옮긴다(지어내지 않는다).",
		shape: { notebook: z.string(), title: z.string().optional(), nodes: z.array(mapNodeShape) },
		async run(ctx, a) {
			const nb = underStudy(ctx, String(a.notebook));
			const fs = obsidianFs(ctx.host.app);
			const mp = mapPath(nb);
			const old = fs.exists(mp) ? parseMap(await fs.read(mp)) : { title: nb.split("/").pop() ?? "", version: "0", nodes: [], links: [] };
			const nodes = toNodes(a.nodes as unknown[]);
			if (!nodes.length) throw new Error("nodes가 비어 있어요.");
			const known = new Set<string>();
			const walk = (ns: MapNode[]) => ns.forEach((n) => (known.add(n.title), walk(n.children)));
			walk(nodes);
			if (fs.exists(mp)) await archiveMap(fs, nb, ctx.today);
			const next = { title: a.title ? line(String(a.title)) : old.title, version: bump(old.version), nodes, links: old.links.filter(([x, y]) => known.has(x) && known.has(y)) };
			await saveMap(fs, nb, next, ctx.today);
			const count = (ns: MapNode[]): number => ns.reduce((k, n) => k + 1 + count(n.children), 0);
			return `지식 체계도를 다시 짰어요 (v${next.version}, 항목 ${count(nodes)}개).`;
		},
	},
];

