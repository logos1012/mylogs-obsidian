/**
 * 루미 도구 — 「미디어」 (S3에 있는 파일): 화면과 같은 코드(`../media/library.ts`)로 찾는다. 읽기만 한다.
 *   media_find   이름 · AI 요약 · 주인으로 찾기, 안 쓰는 파일 보기
 */

import { z } from "zod";
import type { LumiTool } from "./tools.ts";
import { listNotes, MediaLibrary } from "../media/library.ts";
import { dayOf, filterMedia, type Kind, linkOf, NO_FILTER } from "../media/model.ts";
import { M } from "../media/strings.ts";
import { sizeLabel } from "../projects/materials.ts";
import type { SideMode } from "../side.ts";
import { publicUrl } from "../studio/s3.ts";
import { s3Config } from "../studio/settings.ts";

const SHOWN = 30;

export const MEDIA_TOOLS: LumiTool[] = [
	{
		name: "media_find",
		description:
			"미디어(S3에 있는 사진·영상·소리·문서) 찾기, 읽기만. query는 파일 이름·AI 요약·프로젝트 이름의 낱말(모두 맞아야 한다). kind: photo | video | audio | doc. side: 개인 | 회사 | 전체(기본). visibility: public(주소를 아는 누구나 봄) | private. unused: true면 이 볼트의 어느 노트에도 링크가 없는 파일만 — 발행한 글이나 다른 곳에서 쓰는지는 알 수 없으니 지워도 된다고 말하지 않는다. 지우는 기능은 없다.",
		shape: { query: z.string().optional(), kind: z.enum(["photo", "video", "audio", "doc"]).optional(), side: z.enum(["개인", "회사", "전체"]).optional(), visibility: z.enum(["public", "private"]).optional(), unused: z.boolean().optional() },
		async run(ctx, a) {
			const lib = new MediaLibrary(ctx.host);
			const missing = lib.missing();
			if (missing) throw new Error(M.needKeys(missing));
			await Promise.all([lib.readLists(), lib.readNotes()]);
			const now = new Date();
			const c = s3Config(ctx.host);
			const notes = listNotes(lib.lists);
			const unread = lib.scan?.unread.length ?? 0;
			if (a.unused && unread) notes.push(M.unusedUnread(unread));
			const found = filterMedia(lib.files(now), { ...NO_FILTER, query: String(a.query ?? ""), kind: (a.kind as Kind) ?? "", side: (a.side as SideMode) ?? "전체", visibility: (a.visibility as "public" | "private") ?? "", unused: a.unused === true }, now);
			const lines = found.slice(0, SHOWN).map((f) =>
				[`- ${f.name}`, M.kinds[f.kind], f.open ? M.open : M.closed, dayOf(f.modified), sizeLabel(f.size), f.owner.name, f.ai, f.uses.length ? `${M.usedIn}: ${f.uses.slice(0, 3).map((u) => u.path).join(", ")}` : "", linkOf(f, c.bucket, (k) => publicUrl(c, k))].filter(Boolean).join(" · "),
			);
			if (found.length > SHOWN) lines.push(`외 ${found.length - SHOWN}개`);
			if (!found.length) lines.push(M.noMatch);
			if (a.unused) lines.push(M.unusedHelp);
			return [...notes, ...lines].join("\n");
		},
	},
];
