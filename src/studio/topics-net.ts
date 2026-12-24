/** 「요즘 주제 찾기」: read the public feeds, let the AI group them, score them. Only when the user asks; nothing is written. */

import { requestUrl } from "obsidian";
import type MyLogsPlugin from "../main.ts";
import { ampAsk } from "./amp-ai.ts";
import { loadSecrets } from "./settings.ts";
import { feeds, isTalkedAbout, mergeItems, parseSuggest, parseVideoIds, parseVideos, promptTopics, type RankedTopic, rankTopics, relatedVideos, scoreTopic, suggestUrls, TOPIC_SYSTEM, type TopicItem, topicsReply, YT_LOOKUPS, youtubeSearchUrl, youtubeVideosUrl } from "./topics.ts";

export interface TopicResult {
	at: number;
	/** Items read. */
	read: number;
	list: RankedTopic[];
	/** Feeds that could not be read. */
	failed: string[];
}

/** `key`: YouTube Data API key, sent as a header so it never shows in an address. */
async function get(url: string, key = ""): Promise<string> {
	let timer = 0;
	try {
		const r = await Promise.race([
			requestUrl({ url, throw: false, headers: key ? { "X-Goog-Api-Key": key } : {} }),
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
	if (signal.aborted) throw new Error("멈췄어요.");
	onStep("사람들이 찾는 말을 확인하는 중…");
	const searched = await Promise.all(
		groups.map(async (g) => {
			const s = g.keyword ? await Promise.allSettled(suggestUrls(g.keyword).map(async (u) => parseSuggest(await get(u)))) : [];
			if (s.some((x) => x.status === "rejected")) failed.add("검색어");
			return { g, words: s.flatMap((x) => (x.status === "fulfilled" ? x.value : [])) };
		}),
	);
	let ranked: RankedTopic[] = searched.map(({ g, words }) => ({ ...g, score: scoreTopic(g, words, now) }));
	const key = loadSecrets(plugin.app).youtubeKey.trim();
	if (key) {
		if (signal.aborted) throw new Error("멈췄어요.");
		onStep("한국 유튜브 조회수를 확인하는 중…");
		// All or nothing: a story whose videos could not be read must not lose to the others for that.
		try {
			ranked = await Promise.all(
				rankTopics(ranked, YT_LOOKUPS).map(async (t) => {
					const ids = t.keyword && t.marks.length ? parseVideoIds(await get(youtubeSearchUrl(t.keyword, now), key)) : [];
					const videos = ids.length ? relatedVideos(parseVideos(await get(youtubeVideosUrl(ids), key)), t.marks) : [];
					return { ...t, score: scoreTopic(t, t.score.searches, now, videos) };
				}),
			);
		} catch (e) {
			const code = e instanceof Error ? e.message : "";
			failed.add(code === "400" ? "유튜브(키를 확인해 주세요)" : code === "403" || code === "429" ? "유튜브(오늘 쓸 수 있는 횟수나 키 권한을 확인해 주세요)" : "유튜브");
		}
	}
	if (signal.aborted) throw new Error("멈췄어요.");
	return { at: now, read: items.length, list: rankTopics(ranked), failed: [...failed] };
}
