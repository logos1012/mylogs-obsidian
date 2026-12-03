/**
 * 루미 도구 — 콘텐츠 스튜디오 「유튜브」 탭: 화면과 같은 코드(`../studio/youtube-store.ts`)를 부른다.
 *   youtube_list        실험 · 하고 싶은 말 영상 현황 (읽기)
 *   youtube_create      던진 말 → 새 노트 (원문 그대로)
 *   youtube_set         발행일 · 단계 · 시작 · 기획 마감 · 매일 드는 시간 · 기둥 · 썸네일 주소 · 유튜브 주소
 *   youtube_plan        기획서 칸 · 기획 질문 답 · 기획 완료
 *   youtube_shot        찍을 장면 넣기 · 찍음 · 안 찍음 · 고치기 · 지우기(확인 카드)
 *   youtube_storyboard  스토리보드 한 장 또는 빈 칸 모두 그리기 (Higgsfield → S3, 데스크톱)
 *   youtube_clip        Wake Up Jake 스튜디오 「소스」: 찍은 클립 목록 · 장면 번호 · ★ 편집에 쓸 것
 */

import { z } from "zod";
import type { LumiTool, ToolCtx } from "./tools.ts";
import {
	createVideo,
	drawEmpty,
	drawShot,
	higgsAvailable,
	DESKTOP_ONLY,
	loadVideos,
	readVideo,
	setFields,
	setPublish,
	setQuestions,
	setSection,
	shotAdd,
	shotBy,
	shotEdit,
	videoBy,
} from "../studio/youtube-store.ts";
import {
	dayLabel,
	dayNumber,
	EXP_STAGES,
	formatTitleParts,
	KIND_LABEL,
	normalizeDay,
	normalizeYtQuestions,
	parseTitleParts,
	planChecks,
	planReady,
	SB_COST_HINT,
	SEC,
	TALK_STAGES,
	todayShots,
	type Video,
	warnings,
	ymOf,
	YT_Q3,
} from "../studio/youtube-model.ts";
import { CLIP_SEC, normalizeScene, parseClips } from "../wakeupjake/model.ts";
import { clipSet } from "../wakeupjake/store.ts";

const isoDate = z.string().regex(/^(\d{4}-\d{2}-\d{2})?$/, "YYYY-MM-DD (비우려면 빈 문자열)");

async function video(ctx: ToolCtx, want: string): Promise<Video> {
	return videoBy(await loadVideos(ctx.host), want);
}

function line(v: Video, today: string): string {
	const n = v.kind === "exp" && v.stage === "진행" ? dayNumber(v, today) : null;
	const sb = v.shots.filter((s) => s.sb).length;
	const parts = [
		`- ${v.id || "(id 없음)"} [${KIND_LABEL[v.kind]} · ${v.stage}${n !== null ? ` · ${n}일차` : ""}] ${v.title}`,
		v.publish ? `발행 ${v.publish}` : "발행일 없음",
		v.kind === "exp" && v.start ? `시작 ${v.start}` : "",
		v.kind === "exp" && v.planBy ? `기획 마감 ${v.planBy}` : "",
		v.kind === "exp" && v.dailyMin !== null ? `매일 ${v.dailyMin}분` : "",
		v.shots.length ? `장면 찍음 ${v.shots.filter((s) => s.done).length}/${v.shots.length} · 그림 ${sb}/${v.shots.length}` : "",
		v.thumbnail ? "" : "썸네일 없음",
	].filter(Boolean);
	const w = warnings(v, today);
	return `${parts.join(" · ")}${w.length ? ` ⚠ ${w.join(", ")}` : ""}`;
}

const PLAN_SECTIONS = [SEC.one, SEC.hypo, SEC.method, SEC.measure, SEC.retroQ, SEC.ending, SEC.written, SEC.say, SEC.order, "제목 후보", "썸네일 구상", "첫 15초"] as const;
const TITLE_KEYS: Record<string, "titles" | "thumb" | "hook"> = { "제목 후보": "titles", "썸네일 구상": "thumb", "첫 15초": "hook" };

export const YOUTUBE_TOOLS: LumiTool[] = [
	{
		name: "youtube_list",
		description: "콘텐츠 스튜디오 「유튜브」 탭의 영상 현황(읽기만): 한 달 실험(experiment)과 하고 싶은 말(talk) 노트의 id · 단계 · 발행일 · 시작 · 기획 마감 · 매일 드는 시간 · 장면 · 경고. kind: exp | talk | all. month: YYYY-MM이면 그달 발행만. 끝에 오늘 찍을 장면.",
		shape: { kind: z.enum(["exp", "talk", "all"]).default("all"), month: z.string().regex(/^(\d{4}-\d{2})?$/).default("") },
		async run(ctx, a) {
			let vs = await loadVideos(ctx.host);
			if (a.kind && a.kind !== "all") vs = vs.filter((v) => v.kind === a.kind);
			const m = String(a.month ?? "");
			if (m) vs = vs.filter((v) => v.publish && ymOf(v.publish) === m);
			if (!vs.length) return "해당하는 영상 노트가 없어요.";
			const { due: d, anytime } = todayShots(vs, ctx.today);
			const due = d.map((x) => `  - ${x.video.title}: ${x.shot.num} ${x.shot.title} (${dayLabel(x.shot.day)}, 오늘 ${x.day}일차)`);
			if (anytime.length) due.push(`  - 언제든 찍을 장면 ${anytime.length}개`);
			return [`영상 ${vs.length}개:`, ...vs.map((v) => line(v, ctx.today)), ...(due.length ? ["오늘 찍을 장면:", ...due] : [])].join("\n");
		},
	},
	{
		name: "youtube_create",
		description: [
			"유튜브 영상 노트 만들기(화면 「기획실 › 던지기」와 같다). 사용자가 실험이나 하고 싶은 말을 던졌을 때만. 스스로 아이디어를 만들어 넣지 않는다.",
			"kind: exp(한 달 실험) | talk(하고 싶은 말, 실험 사이 공백을 채우는 영상). thrown: 사용자의 말 원문 그대로(고치지 않는다) — 노트 「던진 말」에 남는다. title: 비우면 던진 말 첫 마디.",
		].join(" "),
		shape: { kind: z.enum(["exp", "talk"]), thrown: z.string(), title: z.string().default("") },
		async run(ctx, a) {
			const v = await createVideo(ctx.host, a.kind as "exp" | "talk", String(a.thrown), { title: String(a.title ?? ""), today: ctx.today });
			return `${KIND_LABEL[v.kind]} 노트 「${v.title}」(${v.id})를 만들었어요: ${v.path}`;
		},
	},
	{
		name: "youtube_set",
		description: [
			"유튜브 영상 노트의 frontmatter 바꾸기(화면의 달력 끌어 놓기 · 보드 · 상세와 같다). video: id · 제목 · 경로.",
			"publish: 발행일(빈 문자열이면 비움). 실험이 아이디어·기획 단계면 시작 = 발행 − 35일, 기획 마감 = 시작 − 7일을 함께 적는데, 이미 값이 있으면 overwrite_dates=true일 때만 바꾼다(사용자에게 먼저 묻는다).",
			`stage: 실험 ${EXP_STAGES.join(" → ")} / 하고 싶은 말 ${TALK_STAGES.join(" → ")}. start · plan_by: 직접 정한 날짜. daily_min: 매일 드는 분. pillar: 증강 루틴 | 올바른 AI 사용 | 시대 읽기. thumbnail: 이미 S3에 올린 https 주소만(볼트에 이미지를 넣지 않는다). youtube: 공개 뒤 영상 주소.`,
		].join(" "),
		shape: {
			video: z.string(),
			publish: isoDate.optional(),
			overwrite_dates: z.boolean().default(false),
			stage: z.string().optional(),
			start: isoDate.optional(),
			plan_by: isoDate.optional(),
			daily_min: z.number().int().min(0).max(600).nullable().optional(),
			pillar: z.string().optional(),
			thumbnail: z.string().optional(),
			youtube: z.string().optional(),
		},
		async run(ctx, a) {
			let v = await video(ctx, String(a.video));
			const done: string[] = [];
			if (a.publish !== undefined) {
				const before = { start: v.start, planBy: v.planBy };
				v = await setPublish(ctx.host, v.path, String(a.publish), !!a.overwrite_dates);
				done.push(a.publish ? `발행일 ${v.publish}` : "발행일 비움");
				if (v.start !== before.start) done.push(`시작 ${v.start}`);
				if (v.planBy !== before.planBy) done.push(`기획 마감 ${v.planBy}`);
				if (a.publish && v.kind === "exp" && ["아이디어", "기획"].includes(v.stage) && !a.overwrite_dates && (before.start || before.planBy)) done.push("이미 있던 시작·기획 마감은 그대로(바꾸려면 overwrite_dates)");
			}
			const patch: Record<string, string> = {};
			if (a.stage !== undefined) {
				const st = String(a.stage).trim();
				const ok = (v.kind === "exp" ? EXP_STAGES : TALK_STAGES) as readonly string[];
				if (!ok.includes(st)) throw new Error(`${KIND_LABEL[v.kind]} 단계는 ${ok.join(" · ")} 중 하나예요.`);
				patch.stage = st;
			}
			if (a.start !== undefined) patch.start = String(a.start);
			if (a.plan_by !== undefined) patch.plan_by = String(a.plan_by);
			if (a.daily_min !== undefined) patch.daily_min = a.daily_min === null ? "" : String(a.daily_min);
			if (a.pillar !== undefined) patch.pillar = String(a.pillar).trim();
			if (a.thumbnail !== undefined) {
				const u = String(a.thumbnail).trim();
				if (u && !/^https:\/\//.test(u)) throw new Error("썸네일은 https 주소만 적어요(이미지는 S3에).");
				patch.thumbnail = u;
			}
			if (a.youtube !== undefined) patch.youtube = String(a.youtube).trim();
			if (Object.keys(patch).length) {
				v = await setFields(ctx.host, v.path, patch);
				done.push(...Object.entries(patch).map(([k, x]) => `${k} ${x || "(비움)"}`));
			}
			if (!done.length) throw new Error("바꿀 값을 하나 이상 주세요.");
			return `「${v.title}」: ${done.join(", ")}`;
		},
	},
	{
		name: "youtube_plan",
		description: [
			"유튜브 기획서 쓰기(화면 「기획실」과 같다). video: id · 제목 · 경로.",
			`action=section: section 칸에 text. 실험 칸: 한 문장 · 가설 · 방법 · 잴 것 · 회고 질문 · 예상 결말 · 제목 후보 · 썸네일 구상 · 첫 15초. 하고 싶은 말 칸: 써 놓은 것 · 하고 싶은 말 · 말할 순서 · 제목 후보 · 썸네일 구상. 가설 · 방법 · 하고 싶은 말은 사용자의 말 그대로만(네가 지어 쓰지 않는다). 다른 칸의 초안은 던진 말과 답에 있는 것만으로(사실·숫자·사례 금지). 이미 글이 있는 칸은 mode=replace(확인 카드)로만 덮어쓴다.`,
			`action=answer: 기획 질문 n(1·2·3)의 답(answer, 사용자 말 그대로)이나 질문 1·2 문장(question, by: AI | 나). 질문 3("${YT_Q3}")은 고정.`,
			"action=finish: 기획 점검을 통과한 실험을 「기획」 단계로(기획 완료).",
		].join(" "),
		shape: {
			video: z.string(),
			action: z.enum(["section", "answer", "finish"]),
			section: z.enum(PLAN_SECTIONS).optional(),
			text: z.string().optional(),
			mode: z.enum(["fill", "replace"]).default("fill"),
			n: z.number().int().min(1).max(3).optional(),
			answer: z.string().optional(),
			question: z.string().optional(),
			by: z.enum(["AI", "나"]).default("나"),
		},
		big: (a) => a.action === "section" && a.mode === "replace",
		async preview(ctx, a) {
			const v = await video(ctx, String(a.video));
			return { title: `「${v.title}」 ${String(a.section ?? "")} 덮어쓰기`, lines: String(a.text ?? "").split("\n").filter((l) => l.trim()).slice(0, 6) };
		},
		async run(ctx, a) {
			const v = await video(ctx, String(a.video));
			if (a.action === "finish") {
				if (v.kind !== "exp") throw new Error("기획 완료는 실험에만 있어요. 하고 싶은 말은 stage를 바꿔 주세요(youtube_set).");
				if (v.stage !== "아이디어") return `「${v.title}」는 이미 ${v.stage} 단계예요.`;
				if (!planReady(v)) throw new Error(`기획 점검이 아직이에요: ${planChecks(v).filter((c) => c.required && !c.ok).map((c) => c.label).join(", ")}`);
				await setFields(ctx.host, v.path, { stage: "기획" });
				return `「${v.title}」 기획 완료 — 단계 「기획」.`;
			}
			if (a.action === "answer") {
				if (v.kind !== "exp") throw new Error("기획 질문은 실험 노트에만 있어요.");
				const n = Number(a.n ?? 0);
				if (!n) throw new Error("n(1·2·3)을 주세요.");
				const qs = normalizeYtQuestions(v.qa);
				const fixed = qs[qs.length - 1];
				const others = qs.slice(0, -1);
				if (n === 3) {
					if (a.answer === undefined) throw new Error("answer를 주세요.");
					fixed.answer = String(a.answer);
				} else {
					let q = others[n - 1];
					if (!q) {
						if (a.question === undefined) throw new Error(`질문 ${n}이 아직 없어요. question을 함께 주세요.`);
						q = { text: "", by: "나", answer: "" };
						others.push(q);
					}
					if (a.question !== undefined) {
						q.text = String(a.question).trim();
						q.by = a.by === "AI" ? "AI" : "나";
					}
					if (a.answer !== undefined) q.answer = String(a.answer);
				}
				await setQuestions(ctx.host, v.path, [...others, fixed]);
				return `「${v.title}」 기획 질문 ${n}을(를) 적었어요.`;
			}
			const sec = String(a.section ?? "");
			if (!sec) throw new Error("section을 주세요.");
			const text = String(a.text ?? "");
			const sub = TITLE_KEYS[sec];
			if (sub) {
				const parts = parseTitleParts(v.sec[SEC.title] ?? "");
				if (parts[sub].trim() && a.mode !== "replace") throw new Error(`「${sec}」에 이미 글이 있어요. 덮어쓰려면 사용자에게 물은 뒤 mode=replace로.`);
				parts[sub] = text;
				await setSection(ctx.host, v.path, SEC.title, formatTitleParts(parts));
				return `「${v.title}」 ${sec}를 적었어요.`;
			}
			const allowed: string[] = v.kind === "exp" ? [SEC.one, SEC.hypo, SEC.method, SEC.measure, SEC.retroQ, SEC.ending] : [SEC.written, SEC.say, SEC.order];
			if (!allowed.includes(sec)) throw new Error(`${KIND_LABEL[v.kind]} 노트의 칸은 ${allowed.join(" · ")} · 제목 후보 · 썸네일 구상${v.kind === "exp" ? " · 첫 15초" : ""}이에요.`);
			if ((v.sec[sec] ?? "").trim() && a.mode !== "replace") throw new Error(`「${sec}」에 이미 글이 있어요. 덮어쓰려면 사용자에게 물은 뒤 mode=replace로.`);
			await setSection(ctx.host, v.path, sec, text);
			return `「${v.title}」 ${sec}를 적었어요.`;
		},
	},
	{
		name: "youtube_shot",
		description: [
			"유튜브 영상의 찍을 장면(노트 「찍을 장면」 한 줄 = 한 컷). video: id · 제목 · 경로. shot: 장면 번호(01) 또는 이름.",
			"action=add: title(짧게) · desc(화면에 보이는 것) · day(1, 5-7, 매주, 30, 아무 때나) · need(필수 | 비움). check / uncheck: 찍음 표시. edit: 주는 값만 바꾼다. delete: 지우기(확인 카드).",
			"사용자가 말한 장면이나 사용자가 받아들인 제안만 넣는다.",
		].join(" "),
		shape: {
			video: z.string(),
			action: z.enum(["add", "check", "uncheck", "edit", "delete"]),
			shot: z.string().default(""),
			title: z.string().optional(),
			desc: z.string().optional(),
			day: z.string().optional(),
			need: z.enum(["필수", ""]).optional(),
		},
		big: (a) => a.action === "delete",
		async preview(ctx, a) {
			const v = await video(ctx, String(a.video));
			const s = shotBy(v, String(a.shot));
			return { title: `「${v.title}」 장면 지우기`, lines: [s.raw.trim(), ...(s.sb ? ["S3의 그림 파일은 지우지 않아요(주소만 빠져요)."] : [])] };
		},
		async run(ctx, a) {
			const v = await video(ctx, String(a.video));
			if (a.action === "add") {
				const nv = await shotAdd(ctx.host, v.path, { title: String(a.title ?? ""), desc: String(a.desc ?? ""), day: normalizeDay(String(a.day ?? "")) || String(a.day ?? "").trim(), need: String(a.need ?? "") });
				const s = nv.shots[nv.shots.length - 1];
				return `「${v.title}」에 장면 ${s?.num ?? ""} ${s?.title ?? ""}을(를) 넣었어요.`;
			}
			const s = shotBy(v, String(a.shot));
			if (a.action === "delete") {
				await shotEdit(ctx.host, v.path, s, null);
				return `「${v.title}」 장면 ${s.num} ${s.title}을(를) 지웠어요.`;
			}
			if (a.action === "check" || a.action === "uncheck") {
				await shotEdit(ctx.host, v.path, s, { done: a.action === "check" });
				return `「${v.title}」 장면 ${s.num} ${s.title}: ${a.action === "check" ? "찍음" : "안 찍음"}.`;
			}
			const change: Record<string, string> = {};
			if (a.title !== undefined) change.title = String(a.title);
			if (a.desc !== undefined) change.desc = String(a.desc);
			if (a.day !== undefined) change.day = normalizeDay(String(a.day)) || String(a.day).trim();
			if (a.need !== undefined) change.need = String(a.need);
			if (!Object.keys(change).length) throw new Error("바꿀 값(title · desc · day · need)을 주세요.");
			await shotEdit(ctx.host, v.path, s, change);
			return `「${v.title}」 장면 ${s.num}을(를) 고쳤어요.`;
		},
	},
	{
		name: "youtube_storyboard",
		description: `유튜브 스토리보드 그리기(데스크톱만): Higgsfield nano_banana_flash로 장면 하나를 연필 스케치 한 장으로 그려 S3에 올리고 장면 줄에 (sb:: 주소) (job:: id)를 적는다. ${SB_COST_HINT}. video: id · 제목 · 경로. shot: 장면 번호나 이름(다시 그리기도 이것). all=true면 그림 없는 장면 모두. 크레딧이 드니 사용자가 그리자고 했을 때만.`,
		shape: { video: z.string(), shot: z.string().default(""), all: z.boolean().default(false) },
		async run(ctx, a) {
			if (!higgsAvailable()) throw new Error(DESKTOP_ONLY);
			const v = await video(ctx, String(a.video));
			if (a.all) {
				const r = await drawEmpty(ctx.host, v.path);
				return r.total ? `「${v.title}」 스토리보드 ${r.done}/${r.total}장을 그렸어요.` : `「${v.title}」에는 그림 없는 장면이 없어요.`;
			}
			if (!String(a.shot ?? "").trim()) throw new Error("shot(장면 번호나 이름)을 주거나 all=true로 불러 주세요.");
			const s = shotBy(v, String(a.shot));
			await drawShot(ctx.host, v.path, s);
			const nv = await readVideo(ctx.host, v.path);
			const now = nv.shots.find((x) => x.num === s.num && x.title === s.title);
			return `「${v.title}」 장면 ${s.num} ${s.title}을(를) 그렸어요${now?.sb ? `: ${now.sb}` : ""}.`;
		},
	},
	{
		name: "youtube_clip",
		description: [
			"Wake Up Jake 스튜디오 「소스」 탭과 같은 일: 실험 · 자유 주제 노트 「## 클립 메모」의 찍은 클립. video: id · 제목 · 경로.",
			"clip 없이 부르면 목록(읽기): clip id(batch/stem) · 날짜 · 길이 · 장면 · ★ · 설명/클립 소리 받아쓰기 앞부분.",
			"clip(목록의 batch/stem)과 scene(장면 번호, 빈 문자열이면 뺌) · pick(true = ★ 편집에 쓸 것, false = 뺌)을 주면 그 줄에 (scene:: NN) · (pick:: 1)만 고친다. 받아쓰기는 고치지 않는다.",
		].join(" "),
		shape: { video: z.string(), clip: z.string().default(""), scene: z.string().optional(), pick: z.boolean().optional() },
		async run(ctx, a) {
			const v = await video(ctx, String(a.video));
			const clips = parseClips(`## ${CLIP_SEC}\n${v.sec[CLIP_SEC] ?? ""}`);
			const want = String(a.clip ?? "").trim();
			if (!want) {
				if (!clips.length) return `「${v.title}」에는 아직 찍은 클립이 없어요.`;
				const cut = (s: string) => (s.length > 50 ? `${s.slice(0, 50)}…` : s);
				return [`「${v.title}」 클립 ${clips.length}개:`, ...clips.map((c) => `- ${c.kind === "drive" ? `(Drive) ${c.path}` : c.clip} · ${c.day || "날짜 없음"}${c.time ? ` ${c.time}` : ""}${c.len ? ` · ${c.len}` : ""}${c.scene ? ` · 장면 ${c.scene}` : ""}${c.pick ? " · ★" : ""}${c.memo ? ` · 설명 "${cut(c.memo)}"` : c.sound ? ` · 소리 "${cut(c.sound)}"` : ""}`)].join("\n");
			}
			const c = clips.find((x) => x.clip === want) ?? clips.find((x) => x.clip.endsWith(`/${want}`) || x.name === want);
			if (!c || c.kind !== "s3") throw new Error(`클립을 찾지 못했어요: ${want}. 먼저 clip 없이 불러 목록을 보세요.`);
			const change: { scene?: string; pick?: boolean } = {};
			if (a.scene !== undefined) change.scene = normalizeScene(String(a.scene));
			if (a.pick !== undefined) change.pick = !!a.pick;
			if (!Object.keys(change).length) throw new Error("scene 또는 pick을 주세요.");
			await clipSet(ctx.host, v.path, c.clip, change);
			return `「${v.title}」 클립 ${c.name}: ${[change.scene !== undefined ? (change.scene ? `장면 ${change.scene}` : "장면 뺌") : "", change.pick !== undefined ? (change.pick ? "★ 편집에 씀" : "★ 뺌") : ""].filter(Boolean).join(" · ")}.`;
		},
	},
];
