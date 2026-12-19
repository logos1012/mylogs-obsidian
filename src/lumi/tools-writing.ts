/**
 * 루미 도구 — 글쓰기 스튜디오 (F-5 글쓰기, Flywheel `workspace: writing`): 화면과 같은 코드(`../writing/store.ts`)를 부른다.
 *   writing_list    글 목록 · 찾기 (읽기)
 *   writing_read    글 한 편 읽기 (읽기)
 *   writing_new     빈 글 만들기 (제목만) — 본문은 사용자가 쓴다
 *   writing_delete  글을 휴지통으로 (확인 카드)
 */

import { z } from "zod";
import type { LumiTool, ToolCtx } from "./tools.ts";
import { createPiece, loadWriting, readPiece, renameToTitle, savePiece, trashPiece, type WritingData } from "../writing/store.ts";
import { fmtNum, searchPieces, UNTITLED, type Piece } from "../writing/model.ts";

async function data(ctx: ToolCtx): Promise<WritingData> {
	const d = await loadWriting(ctx.host, true);
	if (!d) throw new Error("Flywheel에 `workspace: writing` 요소(글쓰기)가 없어요.");
	return d;
}

/** A piece by path, file name or exact title. */
function find(d: WritingData, ref: string): Piece {
	const r = ref.trim().replace(/\.md$/, "");
	const p = d.pieces.find((x) => x.path.replace(/\.md$/, "") === r || x.name === r) ?? d.pieces.find((x) => x.title === r);
	if (!p) throw new Error(`글 「${ref}」를 찾지 못했어요. writing_list로 경로를 확인해 주세요.`);
	return p;
}

const row = (p: Piece) => `- ${p.date || "날짜 없음"} 「${p.title || UNTITLED}」 ${fmtNum(p.chars)}자 — ${p.path}`;

export const WRITING_TOOLS: LumiTool[] = [
	{
		name: "writing_list",
		description: "글쓰기 스튜디오의 글 목록(읽기만). 최신순. query는 제목·본문에서 찾을 말(공백으로 나누면 모두 포함), month는 YYYY-MM. 최대 30편.",
		shape: { query: z.string().default(""), month: z.string().regex(/^\d{4}-\d{2}$/, "YYYY-MM").optional() },
		async run(ctx, a) {
			const d = await data(ctx);
			let hits = searchPieces(d.pieces, String(a.query ?? ""));
			if (a.month) hits = hits.filter((p) => p.date.startsWith(String(a.month)));
			if (!hits.length) return d.pieces.length ? "맞는 글이 없어요." : "아직 쓴 글이 없어요.";
			return [`${hits.length}편${hits.length > 30 ? " (앞 30편)" : ""}`, ...hits.slice(0, 30).map(row)].join("\n");
		},
	},
	{
		name: "writing_read",
		description: "글 한 편을 읽는다(읽기만). ref는 writing_list의 경로, 파일 이름, 또는 제목.",
		shape: { ref: z.string() },
		async run(ctx, a) {
			const d = await data(ctx);
			const p = await readPiece(ctx.host.app, find(d, String(a.ref)).path);
			if (!p) throw new Error("글 파일을 읽지 못했어요.");
			return [`「${p.title || UNTITLED}」 ${p.date}${p.time ? ` ${p.time}` : ""} · ${fmtNum(p.chars)}자 — ${p.path}`, "", p.body || "(빈 글)"].join("\n");
		},
	},
	{
		name: "writing_new",
		description: "글쓰기 스튜디오에 빈 글을 만든다(파일 02 산출물/YYYY-MM-DD 제목.md). 사용자가 새 글을 시작하자고 했을 때만. title은 사용자가 말한 제목 그대로(없으면 비움). 본문은 쓰지 않는다 — 글은 사용자가 쓴다.",
		shape: { title: z.string().default("") },
		async run(ctx, a) {
			const d = await data(ctx);
			const title = String(a.title ?? "").replace(/\s+/g, " ").trim();
			let path = await createPiece(ctx.host.app, d.element);
			if (title) {
				await savePiece(ctx.host.app, path, "", title, null);
				const p = await readPiece(ctx.host.app, path);
				path = await renameToTitle(ctx.host.app, path, p?.date ?? "", title);
			}
			return `새 글을 만들었어요: ${path}. 글쓰기 스튜디오에서 열어 쓰면 돼요.`;
		},
	},
	{
		name: "writing_delete",
		description: "글 한 편을 휴지통으로 보낸다(되살릴 수 있음). 사용자가 그 글을 지우자고 했을 때만. ref는 경로·파일 이름·제목.",
		shape: { ref: z.string() },
		big: () => true,
		async preview(ctx, a) {
			const p = find(await data(ctx), String(a.ref));
			return { title: `글 삭제: ${p.title || UNTITLED}`, lines: [p.path, `${p.date} · ${fmtNum(p.chars)}자`, "파일은 휴지통으로 가서 되살릴 수 있어요."] };
		},
		async run(ctx, a) {
			const p = find(await data(ctx), String(a.ref));
			await trashPiece(ctx.host.app, p.path);
			return `「${p.title || UNTITLED}」을 휴지통으로 보냈어요.`;
		},
	},
];
