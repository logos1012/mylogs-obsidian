/** In the place of `src/english/ai.ts`: the same check, asked of the server, which has the prompt. */

import type MyLogsPlugin from "../../src/main.ts";
import type { Checked } from "../../src/english/check.ts";
import { call, NO_REACH } from "./net.ts";

export type { Checked };
export const askAvailable = (_p: MyLogsPlugin) => true;
export const BUSY = "다른 답을 만드는 중이에요. 잠시 뒤에 다시 해 주세요.";
export const DAILY = "오늘 웹에서 쓸 수 있는 AI 횟수를 다 썼어요.";
export const aiWord = (status: number, body: unknown) => (!status ? NO_REACH : status === 429 ? ((body as { error?: string } | null)?.error === "daily" ? DAILY : BUSY) : "답을 받지 못했어요.");

export async function checkEnglish(_p: MyLogsPlugin, sentences: string[], use: string[], about: string, signal: AbortSignal): Promise<Checked[]> {
	const r = await call<{ items: Checked[] }>("/api/check", { sentences, use, about }, { signal, ms: 180_000 });
	if (r.status !== 200) throw new Error(aiWord(r.status, r.body));
	return r.body.items;
}
