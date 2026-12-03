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
import { type MapNode, cleanRawText, parseMap, parseSource, sourcesIn } from "../study/model.ts";
import { buildSummaryMarkdown } from "../study/summary.ts";
import { obsidianFs } from "../study/obsidian-fs.ts";
import { archiveMap, listNotebooks, loadNotebook, mapPath, readSource, saveMap, writeSummary } from "../study/store.ts";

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

const bump = (v: string) => String((Number(v) || 1) + 1);

export const STUDY_TOOLS: LumiTool[] = [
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
			"소스 노트의 「정리본」을 쓴다(원문·내 주석은 건드리지 않는다). 절(sections)마다 title·range(구간 표시)·items를 넣고, 항목마다 text(한 줄)와 refs(근거가 되는 원문 앵커, ^ 없이: t-905, p12-3, c7)를 준다. refs에 원문에 없는 앵커는 빠진다. 정리본에 형광펜 주석이 있으면 overwrite=true일 때만 덮어쓴다(표시가 사라진다는 걸 사용자에게 알린 뒤).",
		shape: {
			path: z.string(),
			tldr: z.string(),
			sections: z.array(z.object({ title: z.string(), range: z.string().optional(), items: z.array(z.object({ text: z.string(), refs: z.array(z.string()).optional() })) })),
			overwrite: z.boolean().optional(),
		},
		async run(ctx, a) {
			const path = underStudy(ctx, String(a.path));
			const fs = obsidianFs(ctx.host.app);
			if (!fs.exists(path)) throw new Error(`소스 노트를 찾지 못했어요: ${path}`);
			const { note } = await readSource(fs, path);
			if (note.fm.type !== "study-source") throw new Error("Study 소스 노트(type: study-source)가 아니에요.");
			if (!note.raw.length) throw new Error("원문이 비어 있어서 정리할 수 없어요.");
			const inSummary = note.highlights.filter((h) => /^[ig]\d+$/.test(h.anchor)).length;
			if (inSummary && !a.overwrite) throw new Error(`정리본에 형광펜 주석이 ${inSummary}개 있어요. 다시 만들면 본문 표시가 사라져요(질문과 답은 「내 주석」에 남아요). 사용자가 다시 만들자고 했을 때만 overwrite=true로 다시 불러 주세요.`);
			const sections = (a.sections as { title: string; range?: string; items: { text: string; refs?: string[] }[] }[]).filter((s) => s.items?.length);
			if (!sections.length) throw new Error("절이 비어 있어요.");
			const { md, dropped } = buildSummaryMarkdown(new Set(note.raw.map((r) => r.id)), new Map(note.raw.map((r) => [r.id, r.label])), { tldr: String(a.tldr ?? ""), sections });
			await writeSummary(fs, path, md);
			const n = parseSource((await fs.read(path)));
			const items = n.sections.reduce((k, s) => k + s.items.length, 0);
			return `「${note.title}」 정리본을 썼어요 (절 ${n.sections.length}개, 항목 ${items}개${dropped ? `, 원문에 없는 앵커 ${dropped}개는 뺐어요` : ""}).`;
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

