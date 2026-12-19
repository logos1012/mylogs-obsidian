/**
 * 글쓰기 스튜디오 styles. Kept with the view (added on open, removed on close) instead of `styles.css`,
 * like the other studios, so this screen can be built without touching the shared stylesheet.
 */
export const WRITING_CSS = `
.mlw { padding: 0 !important; outline: none; }
.mlw-faint { color: var(--text-faint); }
.mlw-ic { display: inline-flex; }
.mlw-ic svg { width: 15px; height: 15px; }
.mlw-empty { margin: 40px auto; max-width: 520px; padding: 28px; text-align: center; color: var(--text-muted); border: 1px dashed var(--background-modifier-border); border-radius: 12px; }
.mlw-empty p { margin: 6px 0; }
.mlw-empty button { margin-top: 10px; }

/* ── 서재 ── */
.mlw-lib { max-width: 1080px; margin: 0 auto; padding: 20px 24px 60px; }
.mlw-head { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; margin-bottom: 14px; }
.mlw-h { display: flex; align-items: baseline; gap: 12px; flex-wrap: wrap; flex: 1; }
.mlw-h h2 { margin: 0; font-size: 1.45em; }
.mlw-chip { font-size: .82em; padding: 3px 10px; border-radius: 999px; background: var(--background-modifier-hover); color: var(--text-muted); }
.mlw-new { display: inline-flex; align-items: center; gap: 6px; }
.mlw-bar { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-bottom: 18px; }
.mlw-seg { display: inline-flex; padding: 3px; gap: 2px; border-radius: 9px; background: var(--background-modifier-hover); }
.mlw-seg-btn { display: inline-flex; align-items: center; gap: 6px; background: none !important; box-shadow: none !important; border: none; border-radius: 7px; padding: 5px 12px; height: auto; color: var(--text-muted); cursor: pointer; font-size: .9em; }
.mlw-seg-btn.is-on { background: var(--background-primary) !important; color: var(--text-normal); font-weight: 600; box-shadow: 0 1px 2px rgba(0,0,0,.08) !important; }
.mlw-search { flex: 1; min-width: 160px; max-width: 320px; margin-left: auto; }

/* 카드 */
.mlw-cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); gap: 14px; }
.mlw-card { display: flex; flex-direction: column; gap: 8px; min-height: 170px; padding: 18px 18px 14px; border-radius: 12px; border: 1px solid var(--background-modifier-border); background: var(--background-primary); cursor: pointer; transition: border-color .12s, box-shadow .12s, transform .12s; }
.mlw-card:hover, .mlw-card:focus-visible { border-color: var(--interactive-accent); box-shadow: 0 4px 14px rgba(0,0,0,.06); transform: translateY(-1px); outline: none; }
.mlw-card-title { font-weight: 650; font-size: 1.05em; line-height: 1.35; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.mlw-card-text { flex: 1; color: var(--text-muted); font-size: .88em; line-height: 1.6; display: -webkit-box; -webkit-line-clamp: 4; -webkit-box-orient: vertical; overflow: hidden; }
.mlw-card-foot { display: flex; justify-content: space-between; color: var(--text-faint); font-size: .78em; }
.is-untitled { color: var(--text-faint); font-weight: 500; }

/* 작품 */
.mlw-work { min-height: 190px; background-image: linear-gradient(90deg, rgba(var(--interactive-accent-rgb, 120,100,220), .55) 0 5px, transparent 5px); }
.mlw-work-top { display: flex; align-items: center; justify-content: space-between; color: var(--text-muted); }
.mlw-work-status { font-size: .74em; padding: 1px 8px; border-radius: 99px; background: var(--background-modifier-hover); }
.mlw-work .mlw-card-title { font-size: 1.2em; }
.mlw-map { min-height: 160px; background-image: linear-gradient(90deg, rgba(124,191,107,.6) 0 5px, transparent 5px); }
.mlw-map-chips { display: flex; flex-wrap: wrap; gap: 5px; margin: 6px 0 4px; }
.mlw-map-chip { font-size: .78em; padding: 2px 9px; border-radius: 99px; border: 1px solid var(--background-modifier-border); color: var(--text-muted); max-width: 12em; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mlw-work-bar { height: 4px; border-radius: 99px; background: var(--background-modifier-border); overflow: hidden; }
.mlw-work-fill { height: 100%; background: var(--interactive-accent); border-radius: 99px; }

/* 리스트 */
.mlw-month { margin-bottom: 22px; }
.mlw-month-h { display: flex; align-items: baseline; gap: 10px; padding: 0 4px 6px; border-bottom: 1px solid var(--background-modifier-border); margin-bottom: 4px; font-weight: 650; }
.mlw-month-h .mlw-faint { font-weight: 400; font-size: .82em; }
.mlw-row { display: flex; align-items: center; gap: 14px; padding: 10px 6px; border-radius: 8px; cursor: pointer; }
.mlw-row:hover, .mlw-row:focus-visible { background: var(--background-modifier-hover); outline: none; }
.mlw-row-day { width: 34px; flex: none; text-align: center; }
.mlw-row-d { font-size: 1.15em; font-weight: 650; line-height: 1.1; }
.mlw-row-w { font-size: .72em; color: var(--text-faint); }
.mlw-row-main { flex: 1; min-width: 0; }
.mlw-row-title { font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.mlw-row-text { color: var(--text-muted); font-size: .86em; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; margin-top: 2px; }
.mlw-row-n { flex: none; color: var(--text-faint); font-size: .8em; }

/* 날짜 */
.mlw-cal-nav { display: flex; align-items: center; gap: 6px; margin-bottom: 10px; flex-wrap: wrap; }
.mlw-cal-title { font-weight: 650; font-size: 1.1em; min-width: 110px; text-align: center; }
.mlw-cal-today { font-size: .82em; padding: 3px 10px; height: auto; }
.mlw-cal-stats { margin-left: auto; font-size: .85em; }
.mlw-cal { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); border-top: 1px solid var(--background-modifier-border); border-left: 1px solid var(--background-modifier-border); border-radius: 10px; overflow: hidden; }
.mlw-cal-wd { padding: 6px; text-align: center; font-size: .78em; color: var(--text-muted); background: var(--background-secondary); border-right: 1px solid var(--background-modifier-border); border-bottom: 1px solid var(--background-modifier-border); }
.mlw-cal-cell { min-height: 104px; padding: 5px 5px 6px; border-right: 1px solid var(--background-modifier-border); border-bottom: 1px solid var(--background-modifier-border); display: flex; flex-direction: column; gap: 3px; min-width: 0; }
.mlw-cal-cell.is-out { background: var(--background-secondary); }
.mlw-cal-cell.is-out .mlw-cal-day { color: var(--text-faint); }
.mlw-cal-day { font-size: .8em; color: var(--text-muted); padding: 1px 4px; align-self: flex-start; border-radius: 999px; }
.mlw-cal-cell.is-today .mlw-cal-day { background: var(--interactive-accent); color: var(--text-on-accent); font-weight: 600; }
.mlw-cal-item { font-size: .78em; line-height: 1.35; padding: 3px 6px; border-radius: 5px; background: rgba(var(--interactive-accent-rgb, 120, 100, 220), .12); color: var(--text-normal); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; cursor: pointer; }
.mlw-cal-item:hover { background: rgba(var(--interactive-accent-rgb, 120, 100, 220), .22); }
.mlw-cal-more { font-size: .74em; color: var(--text-muted); padding: 0 6px; cursor: pointer; }
.mlw-cal-more:hover { color: var(--text-normal); }

/* ── 쓰기 ── */
.mlw-write { display: flex; height: 100%; min-height: 0; }
.mlw-side { width: 250px; flex: none; border-right: 1px solid var(--background-modifier-border); background: var(--background-secondary); overflow-y: auto; transition: width .15s, opacity .15s; }
.mlw-write.is-side-closed .mlw-side { width: 0; opacity: 0; border-right: none; overflow: hidden; }
.mlw-side-h { padding: 14px 14px 6px; font-size: .82em; color: var(--text-muted); }
.mlw-side-list { padding: 0 8px 30px; }
.mlw-side-month { font-size: .74em; color: var(--text-faint); padding: 12px 6px 4px; }
.mlw-side-item { padding: 8px 8px; border-radius: 7px; cursor: pointer; }
.mlw-side-item:hover { background: var(--background-modifier-hover); }
.mlw-side-item.is-on { background: var(--background-modifier-active-hover, var(--background-modifier-hover)); }
.mlw-side-title { font-size: .9em; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.mlw-side-meta { display: flex; justify-content: space-between; font-size: .74em; color: var(--text-faint); margin-top: 2px; }
.mlw-main { flex: 1; min-width: 0; overflow-y: auto; display: flex; flex-direction: column; }
.mlw-top { position: sticky; top: 0; z-index: 2; display: flex; align-items: center; gap: 4px; padding: 8px 12px; background: var(--background-primary); border-bottom: 1px solid transparent; transition: opacity .2s; }
.mlw-spacer { flex: 1; }
.mlw-back, .mlw-focus-btn { display: inline-flex; align-items: center; gap: 5px; background: none !important; box-shadow: none !important; border: none; color: var(--text-muted); padding: 4px 8px; height: auto; cursor: pointer; font-size: .88em; border-radius: 6px; }
.mlw-back:hover, .mlw-focus-btn:hover { color: var(--text-normal); background: var(--background-modifier-hover) !important; }
.mlw-focus-btn.is-on { color: var(--interactive-accent); }
.mlw-col { width: 100%; max-width: 720px; margin: 0 auto; padding: 28px 32px 40vh; box-sizing: border-box; }
.mlw-title { width: 100%; border: none !important; box-shadow: none !important; background: transparent !important; resize: none; overflow: hidden; padding: 0; font-size: 2em; font-weight: 700; line-height: 1.3; font-family: var(--font-text); color: var(--text-normal); }
.mlw-title::placeholder { color: var(--text-faint); }
.mlw-meta { display: flex; gap: 14px; align-items: center; color: var(--text-faint); font-size: .82em; margin: 10px 0 22px; padding-bottom: 14px; border-bottom: 1px solid var(--background-modifier-border); }
.mlw-status { margin-left: auto; }
.mlw-body { width: 100%; border: none !important; box-shadow: none !important; background: transparent !important; resize: none; overflow: hidden; padding: 0; font-family: var(--font-text); font-size: 1.08em; line-height: 1.85; color: var(--text-normal); }
.mlw-body::placeholder { color: var(--text-faint); }
.mlw-conflict { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; padding: 8px 12px; margin-bottom: 14px; border-radius: 8px; background: rgba(var(--color-orange-rgb), .12); color: var(--color-orange); font-size: .88em; }
.mlw-conflict span { flex: 1; }

/* 좁은 화면 */
@media (max-width: 760px) {
	.mlw-lib { padding: 14px 14px 80px; }
	.mlw-search { max-width: none; margin-left: 0; }
	.mlw-cards { grid-template-columns: 1fr; }
	.mlw-cal-cell { min-height: 64px; padding: 3px; }
	.mlw-cal-item { font-size: .7em; padding: 2px 4px; }
	.mlw-side { position: absolute; z-index: 5; height: 100%; box-shadow: 4px 0 14px rgba(0,0,0,.08); }
	.mlw-write { position: relative; }
	.mlw-col { padding: 18px 18px 50vh; }
	.mlw-title { font-size: 1.6em; }
}
.mlw.is-mobile .mlw-write:not(.is-side-closed) .mlw-side { position: absolute; z-index: 5; height: 100%; }

/* ── 집중 모드: 풍경 속 엽서 ── */
.mlwf { position: fixed; inset: 0; z-index: calc(var(--layer-modal, 50) - 1); overflow: hidden; background: #0b0f1c; color: #222;
	clip-path: circle(0px at var(--ox) var(--oy)); transition: clip-path 1.25s cubic-bezier(.65,0,.25,1);
	--ink: #2b3961; --ink-soft: rgba(43,57,97,.55); --paper: #fbf8f1; --rule: rgba(70,100,170,.17); --air1: #c8504f; --air2: #3d5da6;
	--stamp-a: #dfe8fb; --stamp-b: #9db2e4; --stamp-ic: #ffffff; --shade: rgba(20,30,60,.18);
	--fs: 30px; --lh: 46px; --title-fs: 48px; --mood-fs: 24px; }
.mlwf.is-open { clip-path: circle(165vmax at var(--ox) var(--oy)); }
.mlwf.is-closing { transition-duration: .85s; transition-timing-function: cubic-bezier(.55,0,.8,.2); }
.mlwf[data-theme="night"] { --ink: #1e2852; --ink-soft: rgba(30,40,82,.55); --paper: #f8f4ea; --rule: rgba(60,70,140,.16); --air1: #b9484a; --air2: #27367a;
	--stamp-a: #1b2350; --stamp-b: #3e4d97; --stamp-ic: #f6d77c; --shade: rgba(0,0,10,.38); }
.mlwf[data-theme="rain"] { --ink: #3b302b; --ink-soft: rgba(59,48,43,.55); --paper: #f5f0e6; --rule: rgba(110,85,60,.16); --air1: #b4503e; --air2: #2f5566;
	--stamp-a: #2c4554; --stamp-b: #5e7f8e; --stamp-ic: #f3c983; --shade: rgba(5,12,18,.36); }
.mlwf[data-font="gaegu"] { --fs: 23px; --lh: 42px; --title-fs: 36px; --mood-fs: 19px; }
.mlwf[data-font="myungjo"] { --fs: 19px; --lh: 38px; --title-fs: 30px; --mood-fs: 15px; }

.mlwf-bg { position: absolute; inset: -2%; background-size: cover; background-position: center; opacity: 0;
	transform: scale(1.14); filter: blur(14px) saturate(1.15);
	transition: opacity 1.6s ease, transform 2.8s cubic-bezier(.2,.7,.2,1), filter 2s ease; }
.mlwf-bg.is-on { opacity: 1; }
.mlwf.is-open .mlwf-bg { transform: scale(1); filter: none; }
.mlwf.is-closing .mlwf-bg { transform: scale(1.06); filter: blur(6px); }
.mlwf-fx { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
.mlwf-shade { position: absolute; inset: 0; pointer-events: none; background: radial-gradient(ellipse at 50% 45%, transparent 35%, var(--shade) 100%); transition: background 1.4s; }
.mlwf-scroll { position: absolute; inset: 0; overflow-y: auto; overflow-x: hidden; }

/* 엽서 */
.mlwf-card { position: relative; box-sizing: border-box; width: min(780px, 92vw); margin: 15vh auto 24vh; padding: 52px 60px 30px;
	background-color: var(--paper);
	background-image: radial-gradient(rgba(120,100,70,.05) 1px, transparent 1.2px), radial-gradient(rgba(120,100,70,.04) 1px, transparent 1.2px), linear-gradient(160deg, rgba(255,255,255,.55), rgba(0,0,0,.02));
	background-size: 7px 7px, 11px 11px, 100% 100%; background-position: 0 0, 3px 5px, 0 0;
	border-radius: 5px; box-shadow: 0 40px 90px rgba(0,0,0,.38), 0 8px 24px rgba(0,0,0,.18);
	opacity: 0; transform: translateY(80px) scale(.965) rotate(-.6deg);
	transition: opacity 1s ease .6s, transform 1.3s cubic-bezier(.2,.85,.25,1) .55s, background-color 1.2s; }
.mlwf.is-open .mlwf-card { opacity: 1; transform: none; }
.mlwf.is-closing .mlwf-card { transition-delay: 0s; transition-duration: .45s; opacity: 0; transform: translateY(40px) scale(.98); }
.mlwf-card::before { content: ""; position: absolute; inset: 0; padding: 7px; border-radius: inherit; pointer-events: none; opacity: .8;
	background: repeating-linear-gradient(-45deg, var(--air1) 0 12px, transparent 12px 20px, var(--air2) 20px 32px, transparent 32px 40px);
	-webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0); -webkit-mask-composite: xor; mask-composite: exclude; transition: opacity 1s; }
.mlwf-stamp { position: absolute; top: 30px; right: 34px; width: 78px; height: 94px; padding: 6px; box-sizing: border-box; transform: rotate(3deg);
	background: radial-gradient(circle, transparent 2.7px, #fffdf7 3.1px) -4px -4px / 8px 8px; filter: drop-shadow(0 1px 1.5px rgba(0,0,0,.18)); }
.mlwf-stamp-in { width: 100%; height: 100%; display: flex; align-items: center; justify-content: center; background: linear-gradient(160deg, var(--stamp-a), var(--stamp-b)); color: var(--stamp-ic); transition: background 1s; }
.mlwf-stamp-in svg { width: 34px; height: 34px; stroke-width: 1.6; }
.mlwf-postmark { position: absolute; top: 40px; right: 92px; width: 168px; height: 71px; transform: rotate(-9deg); opacity: .55; pointer-events: none; }
.mlwf-postmark path, .mlwf-postmark circle { stroke: var(--ink); stroke-width: 1.6; }
.mlwf-postmark text { fill: var(--ink); stroke: none; font: 600 10px/1 var(--font-interface); letter-spacing: .12em; }
.mlwf-postmark .mlwf-pm-date { font-size: 9.5px; letter-spacing: .06em; }
.mlwf-slot { position: relative; }
.mlwf-title { display: block; width: 100%; box-sizing: border-box; padding: 0 230px 0 4px; margin: 0; border: none !important; box-shadow: none !important; background: transparent !important; resize: none; overflow: hidden; outline: none;
	font-family: var(--mlwf-font); font-size: var(--title-fs); line-height: 1.25; font-weight: 700; color: var(--ink); min-height: 1.3em; }
.mlwf[data-font="pen"] .mlwf-title { font-weight: 400; }
.mlwf-title::placeholder { color: var(--ink); opacity: .3; }
.mlwf-mood { font-family: var(--mlwf-font); font-size: var(--mood-fs); color: var(--ink-soft); padding: 4px 230px 0 4px; margin-bottom: 22px; }
.mlwf-paper { position: relative; padding-bottom: 6px;
	background-image: repeating-linear-gradient(to bottom, transparent 0, transparent calc(var(--lh) - 1px), var(--rule) calc(var(--lh) - 1px), var(--rule) var(--lh));
	background-position: 0 3px; }
.mlwf-text { display: block; box-sizing: border-box; width: 100%; margin: 0; padding: 0 4px; border: 0; font-family: var(--mlwf-font); font-size: var(--fs); line-height: var(--lh); letter-spacing: 0; font-weight: 400;
	white-space: pre-wrap; overflow-wrap: break-word; word-break: normal; tab-size: 4; text-align: left; font-variant-ligatures: none; }
.mlwf-mirror { position: absolute; top: 0; left: 0; right: 0; color: var(--ink); pointer-events: none; user-select: none; text-shadow: 0 0 .5px rgba(0,0,0,.25); }
.mlwf-body { position: relative; color: transparent !important; caret-color: var(--ink); background: transparent !important; border: none !important; box-shadow: none !important; resize: none; overflow: hidden; outline: none; min-height: 320px; }
.mlwf-body::placeholder { color: var(--ink); opacity: .32; }
.mlwf-body::selection { background: rgba(120,150,220,.28); color: transparent; }
.mlwf-ink { animation: mlwf-ink 650ms cubic-bezier(.2,.7,.3,1) both; }
@keyframes mlwf-ink { 0% { opacity: 0; text-shadow: 0 0 7px var(--ink); } 55% { opacity: .9; } 100% { opacity: 1; text-shadow: 0 0 .5px rgba(0,0,0,.25); } }
.mlwf-foot { display: flex; justify-content: space-between; gap: 12px; margin-top: 18px; padding-top: 12px; border-top: 1px dashed var(--rule); color: var(--ink-soft); font: 12px/1.4 var(--font-interface); }
.mlwf-card .mlw-conflict { margin-bottom: 18px; }

/* 종이: 엽서 외의 세 가지. 우표 · 소인 · 항공 우편 테두리는 엽서만 */
.mlwf[data-font="typewriter"] { --fs: 18px; --lh: 34px; --title-fs: 27px; --mood-fs: 14px; }
.mlwf-card, .mlwf-title, .mlwf-mirror, .mlwf-mood { transition-property: opacity, transform, background-color, box-shadow, color, border-color; }
.mlwf:not([data-paper="postcard"]) .mlwf-stamp, .mlwf:not([data-paper="postcard"]) .mlwf-postmark, .mlwf:not([data-paper="postcard"]) .mlwf-card::before { display: none; }
.mlwf:not([data-paper="postcard"]) .mlwf-title, .mlwf:not([data-paper="postcard"]) .mlwf-mood { padding-right: 4px; }

/* 유리: 반투명 + 그림자로 띄움, 흰 글씨 */
.mlwf[data-paper="glass"] { --ink: #ffffff; --ink-soft: rgba(255,255,255,.72); --rule: rgba(255,255,255,.17); --glass: rgba(38,52,92,.30); }
.mlwf[data-paper="glass"][data-theme="night"] { --glass: rgba(12,16,42,.36); }
.mlwf[data-paper="glass"][data-theme="rain"] { --glass: rgba(8,18,26,.38); }
.mlwf[data-paper="glass"] .mlwf-card { background: var(--glass); background-image: none; border: 1px solid rgba(255,255,255,.24); border-radius: 22px;
	backdrop-filter: blur(22px) saturate(1.25); -webkit-backdrop-filter: blur(22px) saturate(1.25);
	box-shadow: 0 40px 100px rgba(0,0,0,.42), 0 10px 30px rgba(0,0,0,.22), inset 0 1px 0 rgba(255,255,255,.28); }
.mlwf[data-paper="glass"] .mlwf-mirror, .mlwf[data-paper="glass"] .mlwf-title, .mlwf[data-paper="glass"] .mlwf-mood { text-shadow: 0 1px 3px rgba(0,0,0,.35); }
.mlwf[data-paper="glass"] .mlwf-body::selection { background: rgba(255,255,255,.28); }
.mlwf[data-paper="glass"] .mlwf-shade { background: radial-gradient(ellipse at 50% 45%, rgba(0,0,0,.05) 30%, rgba(0,0,0,.35) 100%); }

/* 편지지: 여백 선 + 뒤에 겹친 몇 장 */
.mlwf[data-paper="letter"] { --paper: #fdfaf2; --sheet: #f6f1e4; --margin: rgba(205,85,85,.45); }
.mlwf[data-paper="letter"] .mlwf-card { width: min(700px, 92vw); padding: 64px 56px 34px 30px; border-radius: 2px;
	background-image: linear-gradient(180deg, rgba(255,255,255,.5), rgba(0,0,0,.025));
	box-shadow: 7px 8px 0 -1px var(--sheet), 7px 8px 0 0 rgba(0,0,0,.07), 14px 16px 0 -1px var(--sheet), 14px 16px 0 0 rgba(0,0,0,.07), 0 40px 90px rgba(0,0,0,.36); }
.mlwf[data-paper="letter"] .mlwf-slot { padding-left: 62px; background: linear-gradient(to right, transparent 0 40px, var(--margin) 40px 41px, transparent 41px 44px, var(--margin) 44px 45px, transparent 45px) no-repeat; background-size: 100% 100%; }
.mlwf[data-paper="letter"] .mlwf-card::after { content: ""; position: absolute; top: 22px; left: 50%; width: 42px; height: 6px; margin-left: -21px; border-radius: 3px; background: rgba(0,0,0,.05); }

/* 타자기 종이: 흰 종이, 줄 없음, 조금 번진 잉크 */
.mlwf[data-paper="typewriter"] { --paper: #fefefc; --ink: #1c1b1a; --ink-soft: rgba(28,27,26,.55); --rule: rgba(0,0,0,.08); }
.mlwf[data-paper="typewriter"] .mlwf-card { width: min(720px, 92vw); padding: 70px 72px 34px; border-radius: 1px;
	background-image: radial-gradient(rgba(0,0,0,.025) 1px, transparent 1.2px), linear-gradient(180deg, rgba(255,255,255,0) 70%, rgba(0,0,0,.025));
	background-size: 5px 5px, 100% 100%; box-shadow: 0 1px 0 rgba(0,0,0,.05), 0 40px 90px rgba(0,0,0,.4), 0 6px 18px rgba(0,0,0,.16); }
.mlwf[data-paper="typewriter"] .mlwf-paper { background-image: none; }
.mlwf[data-paper="typewriter"] .mlwf-mirror { text-shadow: 0 0 1px rgba(0,0,0,.45), .3px .2px 0 rgba(0,0,0,.25); }
.mlwf[data-paper="typewriter"] .mlwf-title { text-transform: none; letter-spacing: .02em; }
.mlwf[data-paper="typewriter"] .mlwf-mood { letter-spacing: .08em; }
.mlwf[data-paper="typewriter"] .mlwf-ink { animation: mlwf-strike 180ms ease-out both; }
@keyframes mlwf-strike { 0% { opacity: 0; transform: translateY(-1px); text-shadow: 0 0 2px rgba(0,0,0,.6); } 100% { opacity: 1; } }
@media (max-width: 700px) {
	.mlwf[data-paper="letter"] .mlwf-card, .mlwf[data-paper="typewriter"] .mlwf-card { padding: 40px 22px 22px; }
	.mlwf[data-paper="letter"] .mlwf-slot { padding-left: 34px; background: linear-gradient(to right, transparent 0 22px, var(--margin) 22px 23px, transparent 23px) no-repeat; }
}

/* 막대 */
.mlwf-bar { position: absolute; z-index: 3; top: 14px; left: 50%; transform: translate(-50%, -6px); display: flex; align-items: center; gap: 6px; padding: 5px 6px; border-radius: 999px;
	background: rgba(12,15,28,.45); backdrop-filter: blur(14px) saturate(1.3); -webkit-backdrop-filter: blur(14px); box-shadow: 0 6px 24px rgba(0,0,0,.25);
	opacity: 0; transition: opacity .5s ease, transform .5s ease; white-space: nowrap; max-width: calc(100vw - 24px); }
.mlwf.is-open.ui-on .mlwf-bar, .mlwf.is-open .mlwf-bar:hover, .mlwf.is-open .mlwf-bar:focus-within { opacity: 1; transform: translate(-50%, 0); }
.mlwf-themes, .mlwf-right { display: flex; align-items: center; gap: 2px; padding-left: 6px; margin-left: 2px; border-left: 1px solid rgba(255,255,255,.16); }
.mlwf-btn { display: inline-flex; align-items: center; gap: 6px; height: 30px; padding: 0 11px; border: none !important; border-radius: 999px; background: transparent !important; box-shadow: none !important; color: rgba(255,255,255,.82); font-size: 13px; cursor: pointer; }
.mlwf-btn:hover { background: rgba(255,255,255,.14) !important; color: #fff; }
.mlwf-btn.mlwf-icon { padding: 0 8px; }
.mlwf-btn svg { width: 15px; height: 15px; }
.mlwf-ic { display: inline-flex; position: relative; }
.mlwf-theme.is-on { background: rgba(255,255,255,.24) !important; color: #fff; }
.mlwf-toggle.is-off { color: rgba(255,255,255,.42); }
.mlwf-toggle.is-off .mlwf-ic::after { content: ""; position: absolute; left: -2px; right: -2px; top: 50%; height: 1.6px; background: currentColor; transform: rotate(-45deg); border-radius: 2px; }
.mlwf-vol { width: 84px; margin: 0 6px; accent-color: #fff; opacity: .85; }
@media (max-width: 1000px) { .mlwf-tlabel { display: none; } }
@media (max-width: 700px) {
	.mlwf-bar { flex-wrap: wrap; justify-content: center; border-radius: 16px; white-space: normal; }
	.mlwf-themes .mlwf-btn { padding: 0 8px; }
	.mlwf-vol { width: 60px; }
	.mlwf-card { margin: 18vh auto 30vh; padding: 40px 22px 22px; }
	.mlwf-stamp { width: 56px; height: 68px; top: 18px; right: 16px; }
	.mlwf-stamp-in svg { width: 24px; height: 24px; }
	.mlwf-postmark { width: 118px; height: 50px; right: 58px; top: 24px; }
	.mlwf-title, .mlwf-mood { padding-right: 140px; }
	.mlwf { --fs: 24px; --lh: 38px; --title-fs: 34px; }
}
.is-mobile .mlwf .mlwf-bar { opacity: 1; transform: translate(-50%, 0); }
@media (prefers-reduced-motion: reduce) {
	.mlwf, .mlwf-bg, .mlwf-card { transition-duration: .01s !important; transition-delay: 0s !important; }
	.mlwf-ink { animation: none; }
}

/* ───────── 주제 (prompt-view.ts) ───────── */
.mlw-card-prompt { font-size: .78em; color: var(--text-accent); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.mlwp { max-width: 760px; margin: 0 auto; display: flex; flex-direction: column; gap: 18px; padding-bottom: 60px; }
.mlwp-today { position: relative; padding: 26px 30px 24px; border-radius: 6px; background: #fbf8f1; color: #24201a; border: 1px solid #e4dccb;
	box-shadow: 0 1px 0 #efe8d8, 0 10px 30px rgba(60,45,20,.08);
	background-image: repeating-linear-gradient(to bottom, transparent 0 31px, rgba(120,140,170,.16) 31px 32px); background-position: 0 14px; }
.mlwp-today::before { content: ""; position: absolute; left: 22px; top: 0; bottom: 0; width: 1px; background: rgba(190,80,70,.28); }
.mlwp-today > * { position: relative; margin-left: 14px; }
.theme-dark .mlwp-today { background-color: #1f1d19; color: #ece6da; border-color: #3a352c; background-image: repeating-linear-gradient(to bottom, transparent 0 31px, rgba(160,170,190,.10) 31px 32px); box-shadow: 0 10px 30px rgba(0,0,0,.3); }
.mlwp-top { display: flex; align-items: center; gap: 8px; font-size: .82em; color: #7b715f; }
.theme-dark .mlwp-top { color: #a39a88; }
.mlwp-date { letter-spacing: .02em; }
.mlwp-genre { font-size: .78em; padding: 1px 8px; border-radius: 99px; border: 1px solid currentColor; opacity: .85; white-space: nowrap; }
.mlwp-src { font-size: .72em; padding: 1px 6px; border-radius: 4px; background: rgba(120,90,200,.12); color: #6a4fc4; }
.mlwp-topic { margin-top: 14px; font-family: 'Gowun Batang', 'Nanum Myeongjo', var(--font-text), serif; font-size: 1.9em; font-weight: 700; line-height: 1.45; letter-spacing: -.01em; word-break: keep-all; }
.mlwp-hint { margin-top: 6px; font-size: .88em; color: #8a8170; }
.mlwp-swapped { margin-top: 4px; font-size: .78em; color: #a39a88; text-decoration: line-through; }
.mlwp-acts { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 20px; }
.mlwp-acts button { display: inline-flex; align-items: center; gap: 6px; }
.mlwp-timer-row { display: flex; align-items: baseline; gap: 10px; margin-top: 18px; }
.mlwp-timer-label { font-size: .85em; color: #7b715f; }
.mlwp-clock { font-family: var(--font-monospace); font-size: 1.6em; font-weight: 600; letter-spacing: .03em; font-variant-numeric: tabular-nums; transition: color .3s; }
.mlwp-clock.is-near { color: #c2782a; }
.mlwp-clock.is-over { color: #c0392b; }
.mlwp-clock.is-small { font-size: 1em; margin-left: auto; }
.mlwp-chars { font-size: .85em; color: #7b715f; }
.mlwp-prep { display: flex; flex-direction: column; gap: 14px; margin-top: 16px; }
.mlwp-q-label { font-weight: 650; font-size: .92em; }
.mlwp-q-ask { font-size: .8em; color: #8a8170; margin: 2px 0 6px; }
.mlwp-q-ta { width: 100%; resize: none; overflow: hidden; min-height: 2.6em; padding: 8px 10px; border-radius: 6px; border: 1px solid #e0d7c4; background: rgba(255,255,255,.7); color: inherit; font-family: 'Gowun Batang', var(--font-text), serif; font-size: .98em; line-height: 1.7; }
.mlwp-q.is-outline .mlwp-q-ta { min-height: 7em; }
.theme-dark .mlwp-q-ta { background: rgba(0,0,0,.2); border-color: #3a352c; }
.mlwp-q-ta:focus { border-color: #b08a4a; box-shadow: 0 0 0 2px rgba(176,138,74,.15); outline: none; }
.mlwp-done { margin-top: 16px; font-size: .95em; color: #3d6b3a; font-weight: 600; }
.theme-dark .mlwp-done { color: #8fc48a; }
.mlwp-faint { font-size: .8em; color: var(--text-faint); }
.mlwp-today .mlwp-faint { color: #a39a88; margin-top: 8px; }
.mlwp-notes { margin-top: 14px; font-size: .9em; }
.mlwp-notes summary { cursor: pointer; color: #7b715f; font-size: .88em; }
.mlwp-note { margin-top: 8px; }
.mlwp-note-text { white-space: pre-wrap; line-height: 1.65; font-family: 'Gowun Batang', var(--font-text), serif; }
.mlwp-info { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
.mlwp-link, .mlwp-ai { display: inline-flex; align-items: center; gap: 6px; font-size: .85em; }
.mlwp-link { background: none !important; box-shadow: none !important; color: var(--text-muted); padding: 2px 6px; }
.mlwp-link:hover { color: var(--text-normal); }
.mlwp-sec { display: flex; flex-direction: column; gap: 2px; }
.mlwp-sec-h { display: flex; align-items: baseline; gap: 10px; font-weight: 650; padding: 0 6px 6px; border-bottom: 1px solid var(--background-modifier-border); margin-bottom: 4px; }
.mlwp-row { display: flex; align-items: center; gap: 10px; padding: 8px 6px; border-radius: 6px; cursor: pointer; }
.mlwp-row:hover, .mlwp-row:focus-visible { background: var(--background-modifier-hover); outline: none; }
.mlwp-row.is-queued { cursor: default; }
.mlwp-row-date { width: 3.4em; flex: none; font-variant-numeric: tabular-nums; color: var(--text-muted); font-size: .85em; }
.mlwp-row .mlwp-genre { color: var(--text-muted); }
.mlwp-row-topic { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mlwp-row.is-given .mlwp-row-topic, .mlwp-row.is-prep .mlwp-row-topic { color: var(--text-muted); }
.mlwp-row-st { flex: none; font-size: .8em; color: var(--text-faint); }
.mlwp-row-notes:empty { display: none; }
.mlwp-row-notes { padding: 0 12px 10px 4.4em; }
.mlwp-banner-slot:empty { display: none; }
.mlwp-banner { margin: 0 0 22px; padding: 10px 14px; border-radius: 8px; background: var(--background-secondary); border: 1px solid var(--background-modifier-border); }
.mlwp-banner-row { display: flex; align-items: center; gap: 10px; }
.mlwp-banner-k { flex: none; font-size: .75em; color: var(--text-muted); }
.mlwp-banner-topic { flex: 1; min-width: 0; font-family: 'Gowun Batang', var(--font-text), serif; font-weight: 650; }
.mlwp-banner-done { font-size: .8em; color: var(--text-success); }
.mlwp-fin { display: inline-flex; align-items: center; gap: 4px; font-size: .8em; }
.mlwp-banner .mlwp-notes summary { color: var(--text-muted); }
@media (max-width: 700px) {
	.mlwp-today { padding: 20px 18px 18px; }
	.mlwp-today::before { left: 12px; }
	.mlwp-today > * { margin-left: 8px; }
	.mlwp-topic { font-size: 1.5em; }
}
`;
