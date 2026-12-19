/**
 * 글쓰기 주제 — the built-in topic generator (pure, unit-tested). Works offline, always.
 *
 * Five 갈래 (genres), each with its own 준비 questions. A topic comes from a curated bank or from a
 * template filled with words (thousands of combinations). The pick is deterministic for a seed
 * (the date, `2026-01-09`; the day's swap is `2026-01-09#2`), so two devices that open the same
 * day before the record syncs get the same topic.
 */

export type Genre = "essay" | "opinion" | "scene" | "fiction" | "letter";
export const GENRES: Genre[] = ["essay", "opinion", "scene", "fiction", "letter"];

export interface GenreDef {
	id: Genre;
	label: string;
	/** One line under the topic: what kind of writing this asks for. */
	hint: string;
	/** 준비 questions (the 개요 box comes after them for every genre). */
	prep: { label: string; ask: string }[];
}

export const GENRE_DEFS: Record<Genre, GenreDef> = {
	essay: {
		id: "essay",
		label: "에세이",
		hint: "내 경험에서 출발해 생각까지 가는 글",
		prep: [
			{ label: "떠오르는 장면", ask: "이 주제를 들었을 때 가장 먼저 떠오른 장면 하나. 언제, 어디서, 누구와?" },
			{ label: "그때의 마음", ask: "그 장면 속 나는 무엇을 느꼈고, 무엇을 몰랐나?" },
			{ label: "지금 다시 보면", ask: "시간이 지나 지금은 어떻게 보이나? 달라진 것은?" },
			{ label: "한 줄로", ask: "이 글이 결국 하고 싶은 말을 한 문장으로." },
		],
	},
	opinion: {
		id: "opinion",
		label: "생각",
		hint: "입장을 정하고 근거로 설득하는 글",
		prep: [
			{ label: "내 입장", ask: "나는 어느 쪽인가? 망설여진다면 왜?" },
			{ label: "근거", ask: "그렇게 생각하는 이유 두 가지. 가능하면 겪은 일 하나를 붙여서." },
			{ label: "반대 생각", ask: "가장 그럴듯한 반론은? 그 반론에 나는 뭐라고 답하나?" },
			{ label: "한 줄 결론", ask: "읽는 사람이 기억했으면 하는 한 문장." },
		],
	},
	scene: {
		id: "scene",
		label: "묘사",
		hint: "설명하지 말고 보여 주는 글",
		prep: [
			{ label: "무엇을 보여 줄까", ask: "이 장면의 중심에 놓을 것 하나(사람 · 사물 · 빛)." },
			{ label: "감각", ask: "보이는 것 말고 들리는 것 · 냄새 · 촉감 중 둘." },
			{ label: "작은 디테일", ask: "남들이 지나칠 만한, 그러나 진짜처럼 만드는 디테일 하나." },
			{ label: "남길 인상", ask: "다 읽은 사람에게 남을 기분을 한 단어로." },
		],
	},
	fiction: {
		id: "fiction",
		label: "상상",
		hint: "설정 하나로 짧은 이야기를 만드는 글",
		prep: [
			{ label: "설정", ask: "이 세계의 규칙을 한 줄로." },
			{ label: "인물", ask: "누구의 이야기인가? 그 사람이 원하는 것은?" },
			{ label: "전환", ask: "무엇이 일어나 이야기가 꺾이나?" },
			{ label: "마지막 장면", ask: "끝나는 장면을 미리 한 컷으로." },
		],
	},
	letter: {
		id: "letter",
		label: "편지",
		hint: "한 사람(또는 무언가)에게 건네는 글",
		prep: [
			{ label: "받는 이", ask: "구체적으로 누구(무엇)에게? 그와 나의 거리는?" },
			{ label: "꼭 할 말", ask: "이 편지가 아니면 끝내 못 할 말 하나." },
			{ label: "함께 떠올릴 기억", ask: "둘만 아는 장면 하나." },
			{ label: "맺는 말", ask: "마지막 문장을 어떻게 닫을까?" },
		],
	},
};

export const OUTLINE_LABEL = "개요";

/** Genre from a stored value (id or label); unknown → essay. */
export function genreOf(v: string): Genre {
	const s = v.trim();
	if ((GENRES as string[]).includes(s)) return s as Genre;
	const byLabel = GENRES.find((g) => GENRE_DEFS[g].label === s);
	return byLabel ?? "essay";
}

const BANK: Record<Genre, string[]> = {
	essay: [
		"끝내 하지 못한 말이 남아 있는 사람",
		"처음으로 내가 어른이라고 느낀 순간",
		"오래 미워하다가 끝내 이해하게 된 사람",
		"틀리게 알고 있었다는 걸 깨달은 날",
		"내 몸에 밴 습관 하나는 어디서 왔나",
		"가장 오래 버리지 못한 물건",
		"돈 때문에 내린 결정 하나",
		"실패했지만 다시 해 보고 싶은 일",
		"누군가에게 받은 가장 정확한 비판",
		"혼자서 결정해야 했던 밤",
		"떠나온 동네의 골목 하나",
		"나를 조금 바꾼 문장 한 줄",
		"아깝지 않았던 기다림",
		"아무도 모르게 지키고 있는 작은 원칙",
		"부모에게서 물려받고 싶지 않았던 것",
		"처음 번 돈으로 한 일",
		"말하지 않아서 다행이었던 일",
		"그만두고 싶었던 날, 그만두지 않은 이유",
		"몸이 먼저 기억하는 장소",
		"가장 오래 걸린 화해",
		"계획대로 되지 않아서 오히려 좋았던 일",
		"내가 아는 가장 성실한 사람",
		"멀어진 친구, 이제야 말할 수 있는 이유",
		"거절당한 일이 내게 남긴 것",
		"나만 기억하는 하루",
		"어떤 노래를 들으면 돌아가는 시절",
		"비밀을 지켜 준 사람",
		"요즘 내가 가장 자주 하는 변명",
		"한때 전부였는데 지금은 아무렇지 않은 것",
		"내가 남에게서 가장 자주 듣는 말",
		"부러움을 처음으로 인정한 순간",
		"익숙한 길을 일부러 돌아간 날",
	],
	opinion: [
		"성실함은 재능인가, 선택인가",
		"좋은 질문은 좋은 답보다 귀한가",
		"친절은 결국 손해인가",
		"기록하지 않은 하루도 산 것인가",
		"일과 삶은 정말 나눌 수 있는가",
		"용서는 상대를 위한 것인가, 나를 위한 것인가",
		"취향은 길러지는가, 타고나는가",
		"빠른 결정과 옳은 결정, 무엇이 먼저인가",
		"혼자 있는 시간은 사치인가, 필수인가",
		"정직이 관계를 망칠 때가 있는가",
		"실패를 공개하는 것은 용기인가, 전략인가",
		"우리는 왜 남의 인생을 부러워하는가",
		"좋은 어른의 조건 세 가지",
		"편리함이 우리에게서 가져간 것",
		"기억은 믿을 만한가",
		"침묵이 말보다 나은 때",
		"익숙함은 안전인가, 함정인가",
		"우리는 왜 미루는가",
		"좋은 글과 잘 쓴 글은 같은가",
		"경쟁은 사람을 키우는가, 깎는가",
		"행복은 목표가 될 수 있는가",
		"가볍게 사는 것과 대충 사는 것의 차이",
		"진짜 사과에는 무엇이 들어가야 하는가",
		"한 사람을 안다는 것은 무엇인가",
		"규칙을 어겨도 되는 순간이 있는가",
		"오래 가는 관계에 꼭 필요한 한 가지",
		"우리 세대가 잃어버린 기술 하나",
		"나에게 관대해도 되는 때와 안 되는 때",
		"바쁘다는 말은 자랑인가, 고백인가",
		"잘하는 일과 좋아하는 일 중 무엇을 직업으로 삼을까",
		"조언은 언제 간섭이 되는가",
		"끝까지 하는 것과 제때 그만두는 것, 무엇이 더 어려운가",
	],
	scene: [
		"새벽 네 시의 편의점",
		"비가 막 그친 거리",
		"지금 이대로의 내 책상 위",
		"오래된 엘리베이터 안의 30초",
		"버스 맨 뒷자리에서 본 창밖",
		"시장이 문을 닫는 시간",
		"겨울 아침 처음 여는 창문",
		"누군가 떠난 뒤의 방",
		"지하철 막차의 얼굴들",
		"병원 대기실의 오후",
		"첫눈 오는 날의 운동장",
		"저녁 준비하는 부엌의 소리들",
		"공항 출국장 앞에서 헤어지는 사람들",
		"밤의 고속도로 휴게소",
		"할머니의 손",
		"이삿짐을 다 뺀 집",
		"바닷가 마을의 비수기",
		"도서관 구석 자리의 한 시간",
		"퇴근길 횡단보도 앞에서 기다리는 1분",
		"문 닫기 직전의 동네 빵집",
		"장마철 반지하 창문",
		"오래된 사진관의 진열장",
	],
	fiction: [
		"하루 동안 모든 사람이 속마음을 말해야 한다면",
		"10년 뒤의 내가 남긴 짧은 메모",
		"이 도시에 마지막으로 남은 서점의 주인",
		"기억을 하나씩 팔 수 있는 가게",
		"잃어버린 물건들이 모이는 곳",
		"모든 거짓말이 색으로 보이는 세상",
		"한 번도 울리지 않던 전화가 울린다",
		"지도에 없는 정류장",
		"소리가 사라진 도시의 하루",
		"내 그림자가 먼저 집에 와 있었다",
		"백 년 동안 같은 자리에 서 있던 나무의 독백",
		"마지막 편지를 배달하는 우체부",
		"세상의 모든 시계가 멈춘 오후",
		"남의 꿈을 대신 꿔 주는 직업",
		"이름을 잃어버린 사람",
		"오늘이 끝없이 반복된다면 바꿀 단 하나",
		"우주 정거장에서 지구로 부친 엽서",
		"은퇴한 영웅의 평범한 화요일",
		"누구나 평생 한 번만 거짓말을 할 수 있는 나라",
		"버려진 놀이공원의 경비원",
	],
	letter: [
		"10년 전의 나에게",
		"고맙다는 말을 끝내 못 한 사람에게",
		"지금 하고 있는 일에게",
		"내가 살았던 첫 집에게",
		"나를 힘들게 했던 사람에게, 지금의 마음으로",
		"아직 만나지 않은 누군가에게",
		"내 몸에게",
		"포기한 꿈에게",
		"오래 연락하지 못한 친구에게",
		"일 년 뒤의 나에게",
		"매일 스쳐 지나가는 이웃에게",
		"처음 무언가를 가르쳐 준 사람에게",
		"가장 좋아하는 계절에게",
		"이 글을 읽게 될 낯선 사람에게",
		"나의 실패에게",
		"한때의 내 꿈을 비웃었던 사람에게",
	],
};

const VALUES = ["자유", "안정", "정직", "친절", "성취", "여유", "인정", "용기", "신중함", "의리", "재미", "의미", "공정", "다정함", "독립", "소속감"];
const OBJECTS = ["우산", "열쇠", "손목시계", "운동화", "수첩", "머그잔", "자전거", "라디오", "낡은 가방", "안경", "사진첩", "만년필", "이불", "책 한 권", "휴대폰 속 사진 한 장", "편지 봉투"];
const TIMES = ["새벽 다섯 시", "비 오는 오후", "한여름 정오", "일요일 밤", "명절 전날", "퇴근 직후", "첫눈 오는 저녁", "장마 끝무렵"];
const PLACES = ["세탁소", "버스 정류장", "옥상", "빈 교실", "지하 주차장", "동네 목욕탕", "철물점", "기차역 대합실", "놀이터", "카페 창가", "응급실 복도", "재래시장 골목"];
const WORDS = ["경계", "틈", "무게", "온도", "속도", "빚", "여백", "순서", "그늘", "소음", "문턱", "습관", "체온", "거리", "흔적", "이음새", "멈춤", "모서리"];
const PEOPLE = ["택배 기사", "야간 경비원", "은퇴한 교사", "첫 출근한 신입", "동네 수선집 주인", "막 이사 온 이웃", "마지막 손님", "오래된 단골"];

/** 「과」 after a final consonant, 「와」 after a vowel (Hangul syllables; others get 「와」). */
export function waGwa(word: string): string {
	const c = word.charCodeAt(word.length - 1);
	if (c >= 0xac00 && c <= 0xd7a3) return (c - 0xac00) % 28 ? "과" : "와";
	return "와";
}

type Template = { genre: Genre; make(r: () => number): string };
const pick = <T>(arr: T[], r: () => number): T => arr[Math.floor(r() * arr.length) % arr.length];

const TEMPLATES: Template[] = [
	{
		genre: "opinion",
		make: (r) => {
			const a = pick(VALUES, r);
			let b = pick(VALUES, r);
			for (let i = 0; b === a && i < 8; i++) b = pick(VALUES, r);
			if (b === a) b = VALUES[(VALUES.indexOf(a) + 1) % VALUES.length];
			return `「${a}」${waGwa(a)} 「${b}」 중 하나만 지킬 수 있다면`;
		},
	},
	{ genre: "essay", make: (r) => `${pick(OBJECTS, r)}에 얽힌 이야기 하나` },
	{ genre: "essay", make: (r) => `단어 하나로 쓰기: 「${pick(WORDS, r)}」` },
	{ genre: "scene", make: (r) => `${pick(TIMES, r)}의 ${pick(PLACES, r)}` },
	{ genre: "fiction", make: (r) => `${pick(PEOPLE, r)}의 하루를 그 사람의 목소리로` },
	{ genre: "letter", make: (r) => `${pick(OBJECTS, r)}에게 보내는 편지` },
];

export interface GeneratedPrompt {
	topic: string;
	genre: Genre;
}

/** FNV-1a → a small seeded generator (mulberry32). */
export function seeded(seed: string): () => number {
	let h = 2166136261;
	for (let i = 0; i < seed.length; i++) {
		h ^= seed.charCodeAt(i);
		h = Math.imul(h, 16777619);
	}
	let a = h >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

/**
 * One topic for `seed`, not in `avoid` (recent topics). Genres take turns so a week has a mix;
 * `notGenre` (the topic being swapped away) is skipped so a swap really changes the kind of writing.
 */
export function generatePrompt(seed: string, avoid: Iterable<string> = [], notGenre?: Genre): GeneratedPrompt {
	const r = seeded(seed);
	const seen = new Set([...avoid].map((s) => s.trim()));
	for (let tries = 0; tries < 60; tries++) {
		let genre = pick(GENRES, r);
		if (genre === notGenre) genre = GENRES[(GENRES.indexOf(genre) + 1) % GENRES.length];
		const templates = TEMPLATES.filter((t) => t.genre === genre);
		const fromTemplate = templates.length > 0 && r() < 0.3;
		const topic = fromTemplate ? pick(templates, r).make(r) : pick(BANK[genre], r);
		if (!seen.has(topic)) return { topic, genre };
	}
	// Everything recent: fall back to the bank in order.
	for (const g of GENRES) for (const t of BANK[g]) if (!seen.has(t)) return { topic: t, genre: g };
	return { topic: BANK.essay[0], genre: "essay" };
}

/** How many topics the bank alone holds (for the empty-state line). */
export const BANK_SIZE = GENRES.reduce((n, g) => n + BANK[g].length, 0);
