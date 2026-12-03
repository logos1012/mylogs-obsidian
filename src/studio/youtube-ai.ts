/**
 * Wake Up Jake 기획실 AI calls — the 원고's path (`ampAsk`: 루미's engine, one prompt → one JSON reply, no
 * tools, nothing written by the AI). Desktop only. The AI drafts only empty 칸.
 */

import type MyLogsPlugin from "../main.ts";
import { ampAsk } from "./amp-ai.ts";
import { briefReply, promptBrief, promptShots, promptYtQuestions, type ShotIdea, shotsReply, type Video, YT_SYSTEM, ytQuestionsReply } from "./youtube-model.ts";

const ask = <T>(plugin: MyLogsPlugin, prompt: string, signal: AbortSignal) => ampAsk<T>(plugin, prompt, { signal, instructions: YT_SYSTEM });

export async function aiYtQuestions(plugin: MyLogsPlugin, v: Video, avoid: string[], count: 1 | 2, signal: AbortSignal): Promise<string[]> {
	return ytQuestionsReply(await ask<{ questions?: unknown }>(plugin, promptYtQuestions(v, avoid, count), signal), avoid, count);
}

export async function aiBrief(plugin: MyLogsPlugin, v: Video, want: string[], signal: AbortSignal): Promise<Record<string, string>> {
	return briefReply(await ask<Record<string, unknown>>(plugin, promptBrief(v, want), signal), want);
}

export async function aiShots(plugin: MyLogsPlugin, v: Video, required: string[], signal: AbortSignal): Promise<ShotIdea[]> {
	return shotsReply(await ask<{ shots?: unknown }>(plugin, promptShots(v, required), signal), v.shots);
}
