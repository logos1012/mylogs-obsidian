/**
 * 도표 — 자료 찾기: the brief given to the Aside browser agent and reading its answer (pure,
 * unit-tested; the CLI runner is injected, see `../study/research.ts`).
 */

import { jsonIn } from "./illust-model.ts";
import { cleanSourceUrl, type Finding, newId, parseValue, type Point, yearOf } from "./chart-model.ts";

export const SEARCH_MINUTES = 10;
const CONTEXT_MAX = 15;

export interface SearchAsk {
	passage: string;
	wish: string;
	region: string;
	years: string;
	/** 「더 찾기」: what to look for now. */
	extra: string;
	/** Found before: not to be repeated. */
	earlier: Finding[];
	/** Instructions given before this one. */
	asked: string[];
}

const block = (title: string, body: string) => (body.trim() ? `[${title}]\n${body.trim()}` : "");

const seen = (f: Finding, i: number) =>
	`${i + 1}. ${f.claim} / 기간: ${f.asOf || "모름"} / 출처: ${f.source.name}${f.source.url ? ` (${f.source.url})` : ""} / 값: ${f.data.slice(0, 8).map((p) => `${p.label}=${p.value}${p.unit}`).join(", ")}`;

export function searchPrompt(a: SearchAsk): string {
	const more = !!a.extra.trim() || !!a.earlier.length;
	return [
		"책에 넣을 통계를 공개 웹에서 찾아 줘. 읽기만 하는 조사야. 로그인, 가입, 결제, 문의, 파일 제출은 하지 않아.",
		block("책의 대목", a.passage),
		block("보여 주고 싶은 것", a.wish),
		block("나라나 지역", a.region),
		block("연도", a.years),
		more ? block("이번에 더 원하는 것", a.extra || "지금까지 찾은 것과 다른 자료나 더 나은 자료") : "",
		block("앞에서 한 요청", a.asked.join("\n")),
		block("이미 찾은 자료 (다시 내지 말 것. 다른 자료나 더 나은 자료를 찾아 줘)", a.earlier.slice(-CONTEXT_MAX).map(seen).join("\n")),
		[
			"규칙:",
			"- 인용할 수 있는 분명한 출처가 있는 실제 통계만 낸다.",
			"- 공식 자료, 1차 자료를 먼저 본다(정부 통계, 공공기관, 그 조직이 직접 낸 보고서, 동료 심사를 거친 논문). 블로그와 뉴스 재인용은 원자료를 못 찾을 때만 쓰고 confidence에 그렇게 적는다.",
			"- 숫자는 원자료에 적힌 그대로. 계산, 반올림, 단위 환산, 추정, 지어내기 금지.",
			"- source_url은 그 숫자를 직접 확인할 수 있는 페이지의 주소.",
			"- quote는 숫자가 나온 문장이나 표의 줄을 원문 언어 그대로.",
			"- 자료는 5개까지. 한 자료의 data는 같은 것을 센 값끼리, 같은 단위로.",
			"- 믿을 만한 자료가 없으면 findings를 빈 목록으로 두고 none에 이유를 한국어로 적는다.",
			"",
			"답은 아래 모양의 JSON 하나만. 앞뒤 설명 없이.",
			'{"findings":[{"claim":"한국어 한 문장","data":[{"label":"2024년","value":12345,"unit":"명"}],"as_of":"기준 기간","source_name":"자료 이름","source_url":"https://...","publisher":"낸 곳","published":"발행일이나 연도","quote":"원문 그대로","confidence":"얼마나 믿을 만한지 한 줄"}],"none":""}',
		].join("\n"),
	]
		.filter(Boolean)
		.join("\n\n");
}

const str = (v: unknown) => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");
const oneLine = (v: unknown, max: number) => {
	const s = str(v).replace(/\s+/g, " ").trim();
	return [...s].length > max ? `${[...s].slice(0, max).join("")}…` : s;
};
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

export interface SearchAnswer {
	findings: Finding[];
	/** Why nothing reliable was found, as Aside said it. */
	none: string;
	/** Entries left out for having no numbers or no source. */
	dropped: number;
}

export interface Stamp {
	found: string;
	topic: string;
	chapter: string;
	id?: () => string;
}

/** The answer has prose around its JSON: take the findings out of whatever reads as JSON. */
export function parseSearchAnswer(text: string, stamp: Stamp): SearchAnswer {
	const all = jsonIn(text);
	const wrapped = all.map(obj).find((o) => Array.isArray(o.findings));
	const raw: unknown[] | null = wrapped ? (wrapped.findings as unknown[]) : (all.find((v): v is unknown[] => Array.isArray(v) && v.some((x) => "claim" in obj(x))) ?? (all.some((v) => "claim" in obj(v)) ? all.filter((v) => "claim" in obj(v)) : null));
	if (!raw) throw new Error("Aside 답에서 자료를 읽지 못했어요. 「더 찾기」로 다시 해 주세요.");
	let dropped = 0;
	const findings = raw.flatMap((x): Finding[] => {
		const o = obj(x);
		const data: Point[] = (Array.isArray(o.data) ? o.data : []).flatMap((p) => {
			const value = parseValue(obj(p).value);
			return value === null ? [] : [{ label: oneLine(obj(p).label, 120), value, unit: oneLine(obj(p).unit, 20) }];
		});
		const name = oneLine(o.source_name, 160) || oneLine(o.publisher, 160);
		const url = cleanSourceUrl(o.source_url);
		if (!data.length || !name) {
			dropped++;
			return [];
		}
		const published = oneLine(o.published, 40);
		return [
			{
				id: (stamp.id ?? newId)(),
				claim: oneLine(o.claim, 400),
				data,
				asOf: oneLine(o.as_of ?? o.period ?? o["as-of"], 80),
				source: { name, url, publisher: oneLine(o.publisher, 160), year: yearOf(published), own: false },
				published,
				quote: oneLine(o.quote, 600),
				confidence: oneLine(o.confidence ?? o.confidence_note, 300),
				starred: false,
				found: stamp.found,
				topic: stamp.topic,
				chapter: stamp.chapter,
			},
		];
	});
	return { findings, none: oneLine(wrapped?.none, 400), dropped };
}
