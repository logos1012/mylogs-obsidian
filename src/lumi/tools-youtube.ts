/**
 * 루미 도구 — Wake Up Jake 스튜디오(유튜브): 화면과 같은 코드(`../studio/youtube-store.ts`, `../wakeupjake/store.ts`)를 부른다.
 *   youtube_list        한 달 실험 · 자유 주제 영상 현황 (읽기)
 *   youtube_create      던진 말 → 새 노트 (원문 그대로)
 *   youtube_set         발행일 · 단계 · 시작 · 기획 마감 · 매일 드는 시간 · 기둥 · 썸네일 주소 · 유튜브 주소
 *   youtube_plan        기획 한 장 칸 · 기획 질문 답 · 기획 완료
 *   youtube_shot        꼭 찍을 것 넣기 · 찍음 · 안 찍음 · 고치기 · 지우기(확인 카드)
 *   youtube_required    필수 장면 보드 보기 · 그림 한 장 또는 빈 칸 모두 그리기 (Higgsfield → S3, 데스크톱)
 *   youtube_clip        「기록」 · 「편집」 탭: 찍은 클립 목록 · ★ 편집에 쓸 것 · 편집 구간 · 순서
 */

import { z } from "zod";
import type { LumiTool, ToolCtx } from "./tools.ts";
import {
	createVideo,
	higgsAvailable,
	DESKTOP_ONLY,
	loadVideos,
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
	PILLARS,
	SB_COST_HINT,
	SEC,
	TALK_STAGES,
	todayShots,
	type Video,
	warnings,
	ymOf,
	YT_Q3,
} from "../studio/youtube-model.ts";
import { CLIP_SEC, normalizeScene, PARTS, parseClips } from "../wakeupjake/model.ts";
import { clipSet, drawRequired, drawRequiredEmpty, loadRequired } from "../wakeupjake/store.ts";

const isoDate = z.string().regex(/^(\d{4}-\d{2}-\d{2})?$/, "YYYY-MM-DD (비우려면 빈 문자열)");

async function video(ctx: ToolCtx, want: string): Promise<Video> {
	return videoBy(await loadVideos(ctx.host), want);
}

function line(v: Video, today: string): string {
	const n = v.kind === "exp" && v.stage === "진행" ? dayNumber(v, today) : null;
	const parts = [
		`- ${v.id || "(id 없음)"} [${KIND_LABEL[v.kind]} · ${v.stage}${n !== null ? ` · ${n}일차` : ""}] ${v.title}`,
		v.publish ? `발행 ${v.publish}` : "발행일 없음",
		v.kind === "exp" && v.start ? `시작 ${v.start}` : "",
		v.kind === "exp" && v.planBy ? `기획 마감 ${v.planBy}` : "",
		v.kind === "exp" && v.dailyMin !== null ? `매일 ${v.dailyMin}분` : "",
		v.shots.length ? `꼭 찍을 것 ${v.shots.filter((s) => s.done).length}/${v.shots.length}` : "",
		v.thumbnail ? "" : "썸네일 없음",
	].filter(Boolean);
	const w = warnings(v, today);
	return `${parts.join(" · ")}${w.length ? ` ⚠ ${w.join(", ")}` : ""}`;
}

const PLAN_SECTIONS = [SEC.one, SEC.feel, SEC.rules, SEC.ways, SEC.written, SEC.order, SEC.edit, SEC.settle, "제목 후보", "썸네일 구상", "첫 15초"] as const;
const TITLE_KEYS: Record<string, "titles" | "thumb" | "hook"> = { "제목 후보": "titles", "썸네일 구상": "thumb", "첫 15초": "hook" };

export const YOUTUBE_TOOLS: LumiTool[] = [
	{
		name: "youtube_list",
		description: "Wake Up Jake 스튜디오의 영상 현황(읽기만): 한 달 실험(experiment)과 자유 주제(talk) 노트의 id · 단계 · 발행일 · 시작 · 기획 마감 · 매일 드는 시간 · 꼭 찍을 것 · 경고. kind: exp | talk | all. month: YYYY-MM이면 그달 발행만. 끝에 오늘 찍을 꼭 찍을 것.",
		shape: { kind: z.enum(["exp", "talk", "all"]).default("all"), month: z.string().regex(/^(\d{4}-\d{2})?$/).default("") },
		async run(ctx, a) {
			let vs = await loadVideos(ctx.host);
			if (a.kind && a.kind !== "all") vs = vs.filter((v) => v.kind === a.kind);
			const m = String(a.month ?? "");
			if (m) vs = vs.filter((v) => v.publish && ymOf(v.publish) === m);
			if (!vs.length) return "해당하는 영상 노트가 없어요.";
			const { due: d, anytime } = todayShots(vs, ctx.today);
			const due = d.map((x) => `  - ${x.video.title}: ${x.shot.num} ${x.shot.title} (${dayLabel(x.shot.day)}, 오늘 ${x.day}일차)`);
			if (anytime.length) due.push(`  - 언제든 찍을 것 ${anytime.length}개`);
			return [`영상 ${vs.length}개:`, ...vs.map((v) => line(v, ctx.today)), ...(due.length ? ["오늘 꼭 찍을 것:", ...due] : [])].join("\n");
		},
	},
	{
		name: "youtube_create",
		description: [
			"유튜브 영상 노트 만들기(화면 「기획실 › 던지기」와 같다). 사용자가 실험이나 하고 싶은 말을 던졌을 때만. 스스로 아이디어를 만들어 넣지 않는다.",
			"kind: exp(한 달 실험) | talk(자유 주제, 실험 사이 공백을 채우는 영상). thrown: 사용자의 말 원문 그대로(고치지 않는다) — 노트 「던진 말」에 남는다. title: 비우면 던진 말 첫 마디.",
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
			`stage: 실험 ${EXP_STAGES.join(" → ")} / 하고 싶은 말 ${TALK_STAGES.join(" → ")}. start · plan_by: 직접 정한 날짜. daily_min: 매일 드는 분. pillar: ${PILLARS.join(" | ")}. thumbnail: 이미 S3에 올린 https 주소만(볼트에 이미지를 넣지 않는다). youtube: 공개 뒤 영상 주소.`,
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
			"유튜브 「기획 한 장」 쓰기(화면 「기획」 탭과 같다). video: id · 제목 · 경로.",
			`action=section: section 칸에 text. 실험 칸: 한 줄(A가 B를 한다) · 남는 감정(text = "- 들어갈 때: …\\n- 나갈 때: …") · 판(언제 · 얼마나 · 무엇은 안 하는지) · 두 갈래(text = "- 최선: …\\n- 최악: …") · 제목 후보 · 썸네일 구상 · 첫 15초 · 편집 · 결산. 자유 주제 칸: 써 놓은 것 · 한 줄 · 남는 감정 · 말할 순서 · 제목 후보 · 썸네일 구상 · 첫 15초 · 편집. 약속(제목 · 썸네일 · 첫 15초)은 A×B로 「어? 뭐지?」만 — 감정을 말하지 않고 AI를 앞세우지 않는다. 초안은 던진 말과 답에 있는 것만으로(사실·숫자·사례 금지), 사용자 말은 따옴표로. 이미 글이 있는 칸은 mode=replace(확인 카드)로만 덮어쓴다.`,
			`action=answer: 기획 질문 n(1·2·3)의 답(answer, 사용자 말 그대로)이나 질문 1·2 문장(question, by: AI | 나). 질문 3("${YT_Q3}")은 고정.`,
			"action=finish: 한 줄이 있는 실험을 「기획」 단계로(기획 완료).",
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
				if (!planReady(v)) throw new Error(`아직이에요: ${planChecks(v).filter((c) => c.required && !c.ok).map((c) => c.label).join(", ")}`);
				await setFields(ctx.host, v.path, { stage: "기획" });
				return `「${v.title}」 기획 완료 — 단계 「기획」.`;
			}
			if (a.action === "answer") {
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
			const allowed: string[] = v.kind === "exp" ? [SEC.one, SEC.feel, SEC.rules, SEC.ways, SEC.edit, SEC.settle] : [SEC.written, SEC.one, SEC.feel, SEC.order, SEC.edit];
			if (!allowed.includes(sec)) throw new Error(`${KIND_LABEL[v.kind]} 노트의 칸은 ${allowed.join(" · ")} · 제목 후보 · 썸네일 구상 · 첫 15초예요.`);
			if ((v.sec[sec] ?? "").trim() && a.mode !== "replace") throw new Error(`「${sec}」에 이미 글이 있어요. 덮어쓰려면 사용자에게 물은 뒤 mode=replace로.`);
			await setSection(ctx.host, v.path, sec, text);
			return `「${v.title}」 ${sec}를 적었어요.`;
		},
	},
	{
		name: "youtube_shot",
		description: [
			"유튜브 영상의 꼭 찍을 것(노트 「꼭 찍을 것」 한 줄 = 한 컷, 이 영상에서만 필요한 3~5개). video: id · 제목 · 경로. shot: 번호(01) 또는 이름.",
			"action=add: title(짧게) · desc(화면에 보이는 것) · day(1, 5-7, 매주, 30, 아무 때나). check / uncheck: 찍음 표시. edit: 주는 값만 바꾼다. delete: 지우기(확인 카드).",
			"사용자가 말한 장면이나 사용자가 받아들인 제안만 넣는다. 모든 실험에 늘 찍는 장면은 필수 장면 보드(youtube_required)에 있으니 넣지 않는다.",
		].join(" "),
		shape: {
			video: z.string(),
			action: z.enum(["add", "check", "uncheck", "edit", "delete"]),
			shot: z.string().default(""),
			title: z.string().optional(),
			desc: z.string().optional(),
			day: z.string().optional(),
		},
		big: (a) => a.action === "delete",
		async preview(ctx, a) {
			const v = await video(ctx, String(a.video));
			const s = shotBy(v, String(a.shot));
			return { title: `「${v.title}」 꼭 찍을 것 지우기`, lines: [s.raw.trim()] };
		},
		async run(ctx, a) {
			const v = await video(ctx, String(a.video));
			if (a.action === "add") {
				const nv = await shotAdd(ctx.host, v.path, { title: String(a.title ?? ""), desc: String(a.desc ?? ""), day: normalizeDay(String(a.day ?? "")) || String(a.day ?? "").trim() });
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
			if (!Object.keys(change).length) throw new Error("바꿀 값(title · desc · day)을 주세요.");
			await shotEdit(ctx.host, v.path, s, change);
			return `「${v.title}」 장면 ${s.num}을(를) 고쳤어요.`;
		},
	},
	{
		name: "youtube_required",
		description: `필수 장면 보드(모든 한 달 실험에 늘 찍는 장면, 리마인드용 한 파일). shot 없이 all=false면 목록(읽기): 번호 · 이름 · 찍을 날 · 그림 유무. 그리기(데스크톱만): Higgsfield nano_banana_flash로 한 장을 연필 스케치로 그려 S3에 올리고 그 줄에 (sb:: 주소) (job:: id)를 적는다. ${SB_COST_HINT}. shot: 번호나 이름(다시 그리기도 이것), draw=true. all=true면 그림 없는 장면 모두. 크레딧이 드니 사용자가 그리자고 했을 때만.`,
		shape: { shot: z.string().default(""), draw: z.boolean().default(false), all: z.boolean().default(false) },
		async run(ctx, a) {
			const b = await loadRequired(ctx.host);
			if (!b) throw new Error(`필수 장면 파일이 없어요: ${ctx.host.settings.youtube.requiredShots}`);
			const want = String(a.shot ?? "").trim();
			if (!a.all && !(a.draw && want)) return [`필수 장면 ${b.shots.length}개 (${b.path}):`, ...b.shots.map((s) => `- ${s.num} ${s.title}${s.desc ? ` — ${s.desc}` : ""}${s.day ? ` (${dayLabel(s.day)})` : ""}${s.sb ? " · 그림 있음" : " · 그림 없음"}`)].join("\n");
			if (!higgsAvailable()) throw new Error(DESKTOP_ONLY);
			if (a.all) {
				const r = await drawRequiredEmpty(ctx.host);
				return r.total ? `필수 장면 ${r.done}/${r.total}장을 그렸어요.` : "그림 없는 필수 장면이 없어요.";
			}
			const norm = (x: string) => x.replace(/\s+/g, "").toLowerCase();
			const s = b.shots.find((x) => /^\d+$/.test(want) && Number(x.num) === Number(want)) ?? b.shots.find((x) => norm(x.title) === norm(want)) ?? b.shots.find((x) => norm(x.title).includes(norm(want)));
			if (!s) throw new Error(`필수 장면을 찾지 못했어요: ${want}`);
			await drawRequired(ctx.host, s);
			return `필수 장면 ${s.num} ${s.title}을(를) 그렸어요.`;
		},
	},
	{
		name: "youtube_clip",
		description: [
			"Wake Up Jake 스튜디오 「기록」 · 「편집」 탭과 같은 일: 실험 · 자유 주제 노트 「## 클립 메모」의 찍은 클립. video: id · 제목 · 경로.",
			"clip 없이 부르면 목록(읽기): clip id(batch/stem) · 날짜 · 길이 · ★ · 편집 구간 · 순서 · 설명/클립 소리 받아쓰기 앞부분.",
			`clip(목록의 batch/stem)과 pick(true = ★ 편집에 쓸 것, false = 뺌) · part(${PARTS.join(" | ")}, 빈 문자열이면 뺌) · scene(구간 안 순서 번호, 빈 문자열이면 뺌)을 주면 그 줄의 (pick:: 1) · (part::) · (scene:: NN)만 고친다. 받아쓰기는 고치지 않는다.`,
		].join(" "),
		shape: { video: z.string(), clip: z.string().default(""), scene: z.string().optional(), pick: z.boolean().optional(), part: z.string().optional() },
		async run(ctx, a) {
			const v = await video(ctx, String(a.video));
			const clips = parseClips(`## ${CLIP_SEC}\n${v.sec[CLIP_SEC] ?? ""}`);
			const want = String(a.clip ?? "").trim();
			if (!want) {
				if (!clips.length) return `「${v.title}」에는 아직 찍은 클립이 없어요.`;
				const cut = (s: string) => (s.length > 50 ? `${s.slice(0, 50)}…` : s);
				return [`「${v.title}」 클립 ${clips.length}개:`, ...clips.map((c) => `- ${c.kind === "drive" ? `(Drive) ${c.path}` : c.clip} · ${c.day || "날짜 없음"}${c.time ? ` ${c.time}` : ""}${c.len ? ` · ${c.len}` : ""}${c.pick ? " · ★" : ""}${c.part ? ` · ${c.part}` : ""}${c.scene ? ` · 순서 ${c.scene}` : ""}${c.memo ? ` · 설명 "${cut(c.memo)}"` : c.sound ? ` · 소리 "${cut(c.sound)}"` : ""}`)].join("\n");
			}
			const c = clips.find((x) => x.clip === want) ?? clips.find((x) => x.clip.endsWith(`/${want}`) || x.name === want);
			if (!c || c.kind !== "s3") throw new Error(`클립을 찾지 못했어요: ${want}. 먼저 clip 없이 불러 목록을 보세요.`);
			const change: { scene?: string; pick?: boolean; part?: string } = {};
			if (a.scene !== undefined) change.scene = normalizeScene(String(a.scene));
			if (a.pick !== undefined) change.pick = !!a.pick;
			if (a.part !== undefined) {
				const p = String(a.part).trim();
				if (p && !(PARTS as readonly string[]).includes(p)) throw new Error(`part는 ${PARTS.join(" · ")} 중 하나(또는 빈 문자열)예요.`);
				change.part = p;
			}
			if (!Object.keys(change).length) throw new Error("pick · part · scene 중 하나를 주세요.");
			await clipSet(ctx.host, v.path, c.clip, change);
			return `「${v.title}」 클립 ${c.name}: ${[change.pick !== undefined ? (change.pick ? "★ 편집에 씀" : "★ 뺌") : "", change.part !== undefined ? (change.part ? `구간 ${change.part}` : "구간 뺌") : "", change.scene !== undefined ? (change.scene ? `순서 ${change.scene}` : "순서 뺌") : ""].filter(Boolean).join(" · ")}.`;
		},
	},
];
