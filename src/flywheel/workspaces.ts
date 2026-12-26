/**
 * Where an element's card goes: hub `workspace` → the screen it opens (12 Flywheel AGENTS 「3-2」).
 * An element without one opens its info popup (`element-modal.ts`).
 */

import type { WorkspaceLeaf } from "obsidian";
import type MyLogsPlugin from "../main.ts";
import { activateStudio } from "../studio/view.ts";
import { activateEnglish } from "../english/view.ts";
import { activateWriting } from "../writing/view.ts";
import { openStudioApp } from "../work-inbox/studio-link-ui.ts";
import { activateStudy } from "../study/register.ts";
import { activateVisionBoard } from "../vision/register.ts";
import { activateReading } from "../reading/register.ts";
import { readingElement } from "../morning/do-model.ts";
import { type WorkspaceKey, workspaceKey } from "./wheel.ts";

export interface ElementWorkspace {
	label: string;
	/** What is in there, one short line. */
	desc: string;
	icon: string;
	/** Another app, not a tab here. */
	app?: boolean;
	/** `from`: the tab to reuse when the screen is not open yet. Resolves to false when this device cannot open it. */
	open: (plugin: MyLogsPlugin, from?: WorkspaceLeaf) => Promise<unknown>;
}

const WORKSPACES: Record<WorkspaceKey, ElementWorkspace> = {
	studio: { label: "콘텐츠 스튜디오", desc: "원고 · 보드 · 예약", icon: "pen-tool", open: (p, from) => activateStudio(p, from) },
	english: { label: "영어 스튜디오", desc: "복습 · 물어보기 · 퀴즈", icon: "languages", open: activateEnglish },
	writing: { label: "글쓰기 스튜디오", desc: "주제 · 글 · 작품 · 마인드맵", icon: "pen-line", open: activateWriting },
	youtube: { label: "Wake Up Jake 스튜디오", desc: "맥 앱에서 영상 만들기", icon: "clapperboard", app: true, open: openStudioApp },
	study: { label: "Study", desc: "자료 읽기 · 질문 · 형광펜", icon: "graduation-cap", open: activateStudy },
	vision: { label: "Vision Board", desc: "비전 카드 · 확언", icon: "sparkles", open: activateVisionBoard },
	reading: { label: "책 서가", desc: "읽는 책 · 올해 쌓인 책 · 읽고 남긴 것", icon: "book-open", open: activateReading },
};

export function workspaceOf(e: { workspace?: string; name?: string; status?: string }): ElementWorkspace | null {
	// 책 읽기 is found by its name when the hub says no `workspace` (as the morning step finds it)
	const byName = !e.workspace && e.name && readingElement([{ name: e.name, folder: "-" }]);
	const k = byName ? "reading" : workspaceKey(e.workspace);
	return k ? WORKSPACES[k] : null;
}
