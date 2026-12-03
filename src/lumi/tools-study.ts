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
import { type MapNode, appendToSection, cleanRawText, parseMap, parseSource, setFmField, sourcesIn, STATUS_DONE } from "../study/model.ts";
import { buildSummaryMarkdown, type ItemKind } from "../study/summary.ts";
import { obsidianFs } from "../study/obsidian-fs.ts";
import { archiveMap, insertImage, listNotebooks, loadNotebook, mapPath, readSource, saveDiagram, saveMap, writeSummary } from "../study/store.ts";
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

const bump = (v: string) => String((Number(v) || 1) + 1);

export const STUDY_TOOLS: LumiTool[] = [
	{
		name: "study_image_add",
		description:
			"정리본에 도식(그림)을 넣는다. svg(<svg viewBox=\"0 0 1200 675\">로 시작하는 한 장짜리 도식)를 그림(PNG)으로 바꿔 S3에 올리고, 정리본의 after 자리 바로 뒤에 넣는다. path는 소스 노트 경로, after는 넣을 자리의 앵커(항목 id i4 또는 절 id g3), alt는 한국어 한 줄 캡션, refs는 근거 원문 앵커(^ 없이). 스크립트·이미지·외부 주소·style이 든 SVG는 거부된다. 원문은 건드리지 않는다.",
		shape: { path: z.string(), after: z.string(), svg: z.string(), alt: z.string(), refs: z.array(z.string()).optional() },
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
			await saveDiagram(fs, nb, `${note.fm.id ?? "S"} ${id}`, drawn.svg);
			return `도식을 ${after} 뒤에 넣었어요 (항목 ${id}, ${drawn.width}×${drawn.height}).`;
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

