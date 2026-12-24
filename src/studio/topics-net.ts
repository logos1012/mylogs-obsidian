/** 「요즘 주제 찾기」: read the public feeds, let the AI group them, score them. Only when the user asks; nothing is written. */

import { requestUrl } from "obsidian";
import type MyLogsPlugin from "../main.ts";
import { ampAsk } from "./amp-ai.ts";
import { feeds, isTalkedAbout, mergeItems, parseSuggest, promptTopics, type RankedTopic, rankTopics, scoreTopic, suggestUrls, TOPIC_SYSTEM, type TopicItem, topicsReply } from "./topics.ts";

export interface TopicResult {
	at: number;
	/** Items read. */
	read: number;
	list: RankedTopic[];
	/** Feeds that could not be read. */
	failed: string[];
}

async function get(url: string): Promise<string> {
	let timer = 0;
	try {
		const r = await Promise.race([
			requestUrl({ url, throw: false }),
			new Promise<never>((_, no) => (timer = window.setTimeout(() => no(new Error("시간 초과")), 15000))),
		]);
		if (r.status !== 200) throw new Error(String(r.status));
		return r.text;
	} finally {
		window.clearTimeout(timer);
	}
}

export async function findTopics(plugin: MyLogsPlugin, hint: string, signal: AbortSignal, onStep: (label: string) => void): Promise<TopicResult> {
	const now = Date.now();
	onStep("최근 7일 이야기를 모으는 중…");
	const list = feeds(now);
	const got = await Promise.allSettled(list.map(async (f) => f.parse(await get(f.url))));
	const failed = new Set<string>();
	const all: TopicItem[] = [];
	got.forEach((r, i) => {
		if (r.status === "fulfilled") all.push(...r.value);
		else failed.add(list[i].name);
	});
	const items = mergeItems(all, now);
	if (!items.length) throw new Error("최근 이야기를 읽지 못했어요. 인터넷 연결을 확인하고 다시 해 주세요.");
	if (signal.aborted) throw new Error("멈췄어요.");
	onStep(`${items.length}개를 같은 이야기끼리 묶는 중…`);
	const reply = await ampAsk<{ groups?: unknown }>(plugin, promptTopics(items, hint), { signal, instructions: TOPIC_SYSTEM });
	const groups = topicsReply(reply, items).filter(isTalkedAbout);
	if (!groups.length) throw new Error("여러 곳에서 함께 다룬 이야기를 찾지 못했어요. 잠시 뒤 다시 해 주세요.");
	onStep("사람들이 찾는 말을 확인하는 중…");
	const ranked = await Promise.all(
		groups.map(async (g) => {
			const s = g.keyword ? await Promise.allSettled(suggestUrls(g.keyword).map(async (u) => parseSuggest(await get(u)))) : [];
			if (s.some((x) => x.status === "rejected")) failed.add("검색어");
			return { ...g, score: scoreTopic(g, s.flatMap((x) => (x.status === "fulfilled" ? x.value : [])), now) };
		}),
	);
	return { at: now, read: items.length, list: rankTopics(ranked), failed: [...failed] };
}
