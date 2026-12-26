/** 「아침 시작」의 모양. Put in when the screen opens, taken out when it closes (`./overlay.ts`). */

import { SANS, SERIF } from "../book/style.ts";
import { NEWS_CSS } from "./style-news.ts";

export const MORNING_CSS = `
.mlmo { --veil: .78; --cream: #f8efdf; --cream-2: rgba(248, 239, 223, .8); --cream-3: rgba(248, 239, 223, .66); --honey: #f0bd62; --line: rgba(248, 239, 223, .2); --panel: rgba(28, 20, 15, .5);
	position: fixed; inset: 0; z-index: calc(var(--layer-modal, 50) - 2); overflow: hidden; display: flex; flex-direction: column; background: #241a16; color: var(--cream); color-scheme: dark; font-family: ${SANS}; font-size: 18px; line-height: 1.7; word-break: keep-all; overflow-wrap: anywhere; -webkit-font-smoothing: antialiased; -webkit-app-region: no-drag; animation: mlmo-in .5s ease both; }
.mlmo * { box-sizing: border-box; }
.mlmo[hidden] { display: none; }
@keyframes mlmo-in { from { opacity: 0; } }
.mlmo-bg { position: absolute; inset: -1%; opacity: 0; transition: opacity 1.6s ease; background-size: cover; background-position: left center; animation: mlmo-slow 80s ease-in-out infinite alternate; }
.mlmo-bg.is-on { opacity: 1; }
@keyframes mlmo-slow { to { transform: scale(1.05); } }
.mlmo-bg[data-room="1"] { background-image: radial-gradient(120% 90% at 12% 35%, #56505f 0, #372d33 45%, #221a1b 100%); }
.mlmo-bg[data-room="2"] { background-image: radial-gradient(120% 90% at 12% 35%, #9a6a55 0, #50372f 45%, #281d1a 100%); }
.mlmo-bg[data-room="3"] { background-image: radial-gradient(120% 90% at 12% 35%, #c58a4c 0, #644430 45%, #2d201a 100%); }
.mlmo-bg[data-room="4"] { background-image: radial-gradient(120% 90% at 12% 35%, #b99a74 0, #67523f 45%, #30251e 100%); }
.mlmo-bg[data-room="5"] { background-image: radial-gradient(120% 90% at 12% 35%, #d0b48a 0, #755f49 45%, #372b22 100%); }
.mlmo-bg[data-room="day"] { background-position: center; background-color: #372b22; }
.mlmo-shade { position: absolute; inset: 0; pointer-events: none; background: linear-gradient(90deg, transparent 0, rgba(24, 16, 12, .08) 24%, rgba(24, 16, 12, calc(var(--veil) - .02)) 43%, rgba(24, 16, 12, var(--veil)) 100%), linear-gradient(0deg, rgba(24, 16, 12, .34), transparent 20%, transparent 86%, rgba(24, 16, 12, .3)); }

.mlmo button { all: unset; box-sizing: border-box; cursor: pointer; font-family: inherit; color: inherit; -webkit-tap-highlight-color: transparent; }
.mlmo button:focus-visible, .mlmo input:focus-visible, .mlmo textarea:focus-visible, .mlmo-bar button:focus-visible { outline: 2px solid var(--honey); outline-offset: 3px; }
.mlmo svg, .mlmo-bar svg { width: 18px; height: 18px; flex: none; }

.mlmo-top { position: relative; flex: none; display: flex; align-items: center; gap: 20px; padding: 26px 36px 0 44%; min-height: 66px; font-size: 14.5px; color: var(--cream-2); }
.mlmo-prog { flex: 1; min-width: 0; }
.mlmo-prog-line { display: flex; gap: 5px; margin-bottom: 8px; }
.mlmo-prog-line i { flex: 1; height: 4px; border-radius: 2px; background: rgba(248, 239, 223, .24); }
.mlmo-prog-line i.is-part { margin-left: 9px; }
.mlmo-prog-line { align-items: center; }
.mlmo-prog-line i { cursor: default; position: relative; }
.mlmo-prog-line i::after { content: ""; position: absolute; inset: -8px 0; }
.mlmo-prog-line i.is-done { background: var(--honey); }
/* passed over: whole, but hollow */
.mlmo-prog-line i.is-skipped { background: transparent; box-shadow: inset 0 0 0 1px var(--honey); }
/* the step on show: taller, and as full as the step is */
.mlmo-prog-line i.is-now { height: 8px; border-radius: 4px; overflow: visible; background: linear-gradient(90deg, #ffd98a var(--p, 100%), rgba(248, 239, 223, .3) var(--p, 100%)); box-shadow: 0 0 0 1px rgba(255, 217, 138, .55), 0 0 8px rgba(255, 217, 138, .35); transition: background .4s; }
.mlmo-prog-line i.is-now.is-done { background: #ffd98a; }
.mlmo-prog-line i.is-now.is-skipped { background: transparent; }
.mlmo-prog-text > span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.mlmo-prog-text > .mlmo-left { flex: none; }
.mlmo-prog-text { display: flex; justify-content: space-between; gap: 12px; }
.mlmo-tools { display: flex; align-items: center; gap: 4px; margin-left: auto; }
.mlmo button.mlmo-ic { width: 40px; height: 40px; border-radius: 50%; display: grid; place-items: center; color: var(--cream-2); }
.mlmo button.mlmo-ic:hover { background: rgba(248, 239, 223, .14); color: var(--cream); }
.mlmo input.mlmo-vol { width: 84px; accent-color: var(--honey); margin: 0 6px 0 0; cursor: pointer; }

.mlmo-stage { position: relative; flex: 1; min-height: 0; overflow-y: auto; padding: 24px 7vw 24px 44%; display: flex; flex-direction: column; scrollbar-color: rgba(248, 239, 223, .3) transparent; }
.mlmo-slide { margin: auto 0; width: 100%; max-width: 780px; animation: mlmo-rise .55s ease both; }
@keyframes mlmo-rise { from { opacity: 0; transform: translateY(12px); } }
.mlmo-kicker { font-size: 15px; color: var(--honey); margin: 0 0 12px; display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
.mlmo h1, .mlmo h2 { all: unset; display: block; font-family: ${SERIF}; font-weight: 700; color: var(--cream); letter-spacing: -.025em; text-wrap: balance; }
.mlmo h1 { font-size: clamp(30px, 3.5vw, 50px); line-height: 1.38; margin: 0 0 24px; }
.mlmo h1.is-mid { font-size: clamp(26px, 2.6vw, 38px); line-height: 1.45; }
.mlmo h2 { font-family: ${SANS}; font-size: 15px; line-height: 1.5; letter-spacing: 0; color: var(--honey); margin: 28px 0 8px; }
.mlmo h1:focus { outline: none; }
.mlmo p { margin: 0 0 14px; }
.mlmo .mlmo-muted { color: var(--cream-2); font-size: 15px; }
.mlmo ul { list-style: none; margin: 0; padding: 0; }
.mlmo li { margin: 0; }

.mlmo-photo { width: 100%; max-height: 46vh; min-height: 120px; object-fit: cover; border-radius: 14px; display: block; margin: 0 0 26px; box-shadow: 0 14px 44px rgba(0, 0, 0, .35); }
.mlmo-affirm { font-family: ${SERIF}; font-size: clamp(20px, 1.8vw, 26px); line-height: 1.9; white-space: pre-line; }

.mlmo-rows > li { display: flex; align-items: baseline; gap: 14px; padding: 11px 0; border-top: 1px solid var(--line); }
.mlmo-rows > li:first-child { border-top: 0; }
.mlmo-rows .is-t { flex: 1; min-width: 0; }
.mlmo-rows .is-done .is-t { color: var(--cream-2); text-decoration: line-through; text-decoration-color: rgba(248, 239, 223, .45); }
.mlmo-rows .is-when { flex: none; min-width: 74px; color: var(--cream-2); font-size: 15.5px; font-variant-numeric: tabular-nums; }
.mlmo-rows .is-end { flex: none; color: var(--cream-2); font-size: 15px; white-space: nowrap; }
.mlmo-rows .is-end.is-near { color: var(--honey); font-weight: 700; }
.mlmo-side { flex: none; font-size: 12.5px; line-height: 1; padding: 4px 8px; border-radius: 20px; border: 1px solid rgba(248, 239, 223, .42); color: var(--cream-2); align-self: center; }
.mlmo-side.is-work { background: rgba(240, 189, 98, .18); border-color: rgba(240, 189, 98, .6); color: #ffdca0; }

.mlmo-goal { padding: 15px 0; border-top: 1px solid var(--line); }
.mlmo-goal-h { display: flex; justify-content: space-between; gap: 16px; align-items: baseline; }
.mlmo-goal-v { color: var(--cream-2); font-size: 15.5px; }
.mlmo-goal-v b { color: var(--cream); font-weight: 700; }
.mlmo-meter { height: 5px; border-radius: 3px; background: rgba(248, 239, 223, .2); margin-top: 9px; overflow: hidden; }
.mlmo-meter i { display: block; height: 100%; background: var(--honey); border-radius: 3px; }

.mlmo-say p { font-family: ${SERIF}; font-size: clamp(20px, 1.75vw, 25px); line-height: 1.75; margin: 0 0 10px; }
.mlmo-text { font-size: 19px; line-height: 1.85; color: #f3e8d6; }
.mlmo-late { background: var(--panel); border: 1px solid var(--line); border-radius: 14px; padding: 18px 20px; margin: 0 0 26px; }
.mlmo-late p { margin: 0 0 12px; }
.mlmo-late p:last-child { margin: 0; }

.mlmo input[type="text"], .mlmo textarea { all: unset; box-sizing: border-box; display: block; width: 100%; background: rgba(20, 13, 9, .5); border: 1px solid rgba(248, 239, 223, .36); border-radius: 12px; padding: 14px 16px; font: inherit; color: var(--cream); line-height: 1.6; overflow-wrap: anywhere; white-space: pre-wrap; }
.mlmo input[type="text"]::placeholder, .mlmo textarea::placeholder { color: var(--cream-3); }
.mlmo textarea { min-height: 170px; max-height: 40vh; overflow-y: auto; font-size: 16px; }
.mlmo-picks { display: flex; flex-wrap: wrap; gap: 10px; margin: 6px 0 0; }
.mlmo h3.mlmo-picks-h { margin: 22px 0 8px; font-size: 14.5px; font-weight: 600; color: var(--cream-2); letter-spacing: 0; }
.mlmo-picks.is-work button.mlmo-pick { font-size: 14.5px; padding: 7px 13px; color: var(--cream-2); border-style: dashed; }
.mlmo-picks.is-work button.mlmo-pick[aria-pressed="true"] { color: #2b1c0e; border-style: solid; }
.mlmo-work { margin-top: 30px; border: 1px solid var(--line); border-radius: 12px; background: rgba(20, 13, 9, .28); padding: 2px 16px; }
.mlmo button.mlmo-work-h { display: flex; align-items: center; gap: 10px; width: 100%; padding: 12px 0; text-align: left; color: var(--cream-2); font-size: 15.5px; }
.mlmo button.mlmo-work-h:hover { color: var(--cream); }
.mlmo-work-i { display: inline-flex; flex: none; }
.mlmo-work-i svg { width: 16px; height: 16px; }
.mlmo-work-t { font-weight: 700; }
.mlmo-work-n { margin-right: auto; font-variant-numeric: tabular-nums; }
.mlmo-work-c { flex: none; font-size: 13.5px; padding: 3px 9px; border-radius: 20px; border: 1px solid rgba(248, 239, 223, .36); white-space: nowrap; }
.mlmo-work-c.is-late { border-color: rgba(255, 179, 138, .7); color: #ffd2b8; }
.mlmo-work .mlmo-rows { border-top: 1px solid var(--line); }
.mlmo-work .mlmo-rows > li { padding: 9px 0; font-size: 16px; }
.mlmo-work .mlmo-rows .is-end.is-late { color: #ffd2b8; font-weight: 700; }
.mlmo-work > p.mlmo-muted { margin: 8px 0 12px; }
.mlmo button.mlmo-pick { padding: 9px 16px; border-radius: 24px; border: 1px solid rgba(248, 239, 223, .36); background: rgba(20, 13, 9, .3); font-size: 16px; line-height: 1.5; }
.mlmo button.mlmo-pick:hover { border-color: var(--honey); }
.mlmo button.mlmo-pick[aria-pressed="true"] { background: var(--honey); border-color: var(--honey); color: #2b1c0e; font-weight: 700; }
.mlmo-three { display: grid; gap: 10px; margin: 20px 0 0; }

.mlmo-clock { font-family: ${SERIF}; font-size: clamp(54px, 6.4vw, 92px); line-height: 1.15; font-variant-numeric: tabular-nums; letter-spacing: -.02em; margin: 0 0 6px; }
.mlmo-clock.is-over { color: var(--honey); }

/* 2부, 화면 안에서 */
.mlmo.is-do .mlmo-shade { background: rgba(24, 16, 12, max(var(--veil), .8)); }
.mlmo.is-do .mlmo-stage { padding-top: 18px; padding-bottom: 14px; }
.mlmo.is-do .mlmo-slide { max-width: 940px; margin: 0 auto; }
.mlmo.is-do .mlmo-slide:has(.mlmo-write-wrap.is-map) { max-width: min(1720px, 100%); }
.mlmo.is-do .mlmo-stage:has(.mlmo-write-wrap.is-map) { padding-left: 4vw; padding-right: 4vw; }
.mlmo-map-bar { display: flex; justify-content: flex-end; margin: -4px 0 6px; }
.mlmo .mlmo-map-bar button.mlmo-btn { min-height: 34px; padding: 4px 14px; font-size: 14.5px; }
.mlmo .mlmo-map-bar button.mlmo-btn.is-on { border-color: var(--honey); color: var(--honey); }
.mlmo-write-wrap.is-map { display: grid; grid-template-columns: minmax(340px, 1fr) minmax(420px, 1.2fr); gap: 0 18px; align-items: start; }
.mlmo-write-wrap.is-map > .mlmo-map-bar { grid-column: 1 / -1; }
.mlmo-write-col { min-width: 0; }
.mlmo-map { min-width: 0; display: flex; flex-direction: column; height: calc(100vh - 385px); min-height: 320px; border-radius: 14px; border: 1px solid rgba(248, 239, 223, .3); background: rgba(20, 13, 9, .66); overflow: hidden; }
.mlmo-map[hidden] { display: none; }
.mlmo-map-h { display: flex; align-items: center; gap: 10px; padding: 8px 12px; min-height: 46px; flex: none; }
.mlmo .mlmo-map-h button.mlmo-btn { min-height: 30px; padding: 3px 12px; font-size: 14px; }
.mlmo .mlmo-map-h button.mlmo-btn.is-on { background: var(--honey); border-color: var(--honey); color: #2b1c0e; font-weight: 700; }
.mlmo .mlmo-map-h button.mlmo-btn.mlmo-map-back { display: none; }
.mlmo-map-seg { display: flex; gap: 6px; }
.mlmo .mlmo-map-name { margin: 0 0 0 auto; font-size: 14px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mlmo-map-body { flex: 1 1 auto; min-height: 0; position: relative; }
.mlmo-map-none { padding: 28px 20px; display: flex; flex-direction: column; align-items: flex-start; gap: 12px; }
.mlmo-map-none p { margin: 0; }
@media (max-width: 1100px), (max-aspect-ratio: 1/1) {
	.mlmo-write-wrap.is-map { display: block; }
	.mlmo-write-wrap.is-map .mlmo-map { position: fixed; inset: 0; z-index: 40; height: auto; border-radius: 0; border: 0; background: #1a120d; padding-top: env(safe-area-inset-top); }
	.mlmo .mlmo-write-wrap.is-map .mlmo-map-h button.mlmo-btn.mlmo-map-back { display: inline-flex; }
}
.mlmo-do-h { display: flex; align-items: flex-end; justify-content: space-between; gap: 16px; }
.mlmo-do-t { min-width: 0; }
.mlmo.is-do h1.is-mid { margin-bottom: 6px; }
.mlmo-do-c { display: flex; align-items: center; gap: 4px; flex: none; }
.mlmo-clock.is-small { font-size: 30px; margin: 0; }
.mlmo .mlmo-do-say { margin: 0 0 14px; }
.mlmo .mlmo-over { color: var(--honey); margin: 0 0 6px; }
.mlmo-do-more { margin-top: 10px; }
.mlmo-write-row { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 16px; }
.mlmo select.mlmo-write-pick { all: unset; box-sizing: border-box; max-width: min(100%, 420px); padding: 7px 30px 7px 12px; border-radius: 10px; border: 1px solid rgba(248, 239, 223, .36); background: rgba(20, 13, 9, .5) url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='6'%3E%3Cpath d='M1 1l4 4 4-4' fill='none' stroke='%23f8efdf' stroke-width='1.5'/%3E%3C/svg%3E") no-repeat right 11px center; color: var(--cream); font-size: 16px; line-height: 1.5; cursor: pointer; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.mlmo select.mlmo-write-pick:focus-visible { outline: 2px solid var(--honey); outline-offset: 3px; }
.mlmo select.mlmo-write-pick:disabled { opacity: .6; cursor: default; }
.mlmo select.mlmo-write-pick option { color: #2b1c0e; background: #f8efdf; }
.mlmo-write-n { font-size: 15px; color: var(--cream-2); font-variant-numeric: tabular-nums; white-space: nowrap; }
.mlmo-write-n.is-today { color: var(--honey); font-weight: 700; }
.mlmo .mlmo-write-at { margin: 8px 0 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mlmo-write-copy, .mlmo-write-clash { margin: 10px 0 0; padding: 12px 16px; border-radius: 12px; border: 1px solid var(--honey); background: rgba(240, 189, 98, .14); font-size: 15.5px; line-height: 1.6; overflow-wrap: anywhere; }
.mlmo-write-clash p { margin: 0; }
.mlmo-write-clash .mlmo-acts { margin-top: 10px; }
.mlmo textarea.mlmo-write-box { margin-top: 10px; height: calc(100vh - 400px); min-height: 240px; padding: 18px 20px; font-size: 18px; line-height: 1.85; white-space: pre-wrap; overflow-y: auto; resize: none; background: rgba(20, 13, 9, .66); cursor: text; }
.mlmo textarea.mlmo-write-box:focus-visible { outline-offset: 0; }
.mlmo .mlmo-write-s { margin: 6px 2px 0; font-size: 14px; min-height: 21px; }
.mlmo-read { display: grid; gap: 10px; }
.mlmo-read-now { display: flex; align-items: flex-start; gap: 20px; }
.mlmo-read-side { flex: 1; min-width: 0; display: grid; gap: 8px; }
.mlmo-read-cover:empty { display: none; }
.mlmo-read-cover .mlbk-cover { width: 116px; height: 170px; flex: none; }
.mlmo-read-cheer { margin: 14px 0 6px; font-family: ${SERIF}; font-size: 24px; line-height: 1.55; color: var(--cream); text-wrap: balance; }
.mlmo-read-go { display: grid; gap: 6px; }
.mlmo .mlmo-read-go button.mlmo-btn.is-main { min-height: 64px; width: 100%; font-size: 21px; border-radius: 32px; }
.mlmo-read-go p { margin: 0; text-align: center; }
.mlmo-read-way { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
.mlmo .mlmo-read-way button.mlmo-btn { min-height: 34px; padding: 4px 8px; font-size: 15px; text-decoration: underline; text-underline-offset: 4px; }
.mlmo-read-mine { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; font-size: 14.5px; }
.mlmo-read-mine:empty { display: none; }
.mlmo .mlmo-read-again { padding: 3px 12px; border-radius: 16px; border: 1px solid var(--line); background: rgba(0, 0, 0, .25); }
.mlmo .mlmo-read-again:hover { border-color: var(--honey); }
.mlbk-cover { position: relative; display: flex; flex-direction: column; justify-content: space-between; overflow: hidden; border-radius: 3px 8px 8px 3px; box-shadow: inset 5px 0 0 rgba(0, 0, 0, .2), 0 6px 18px rgba(0, 0, 0, .35); padding: 14px 10px 10px 15px; color: #f6efe0; background: #6c292e; word-break: keep-all; overflow-wrap: anywhere; }
.mlbk-cover img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
.mlbk-cover-t { font-family: ${SERIF}; font-weight: 700; font-size: 15px; line-height: 1.4; }
.mlbk-cover-a { font-size: 11px; line-height: 1.4; opacity: .8; }
.mlbk-t1 { background: #26355a; } .mlbk-t2 { background: #2c503a; } .mlbk-t3 { background: #3a3a37; } .mlbk-t4 { background: #4b5a74; } .mlbk-t5 { background: #8a6a2a; } .mlbk-t6 { background: #5a3a5f; } .mlbk-t7 { background: #a5482a; }
.mlmo-read-p { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
.mlmo .mlmo-read-p input[type="text"] { width: 104px; text-align: center; font-variant-numeric: tabular-nums; }
.mlmo-read-m { margin-left: 6px; padding: 5px 12px; border-radius: 16px; border: 1px solid var(--line); color: var(--cream-2); font-size: 15.5px; font-variant-numeric: tabular-nums; }
.mlmo-read-m.is-done { background: var(--honey); border-color: var(--honey); color: #2b1c0e; font-weight: 700; }
.mlmo input[type="text"]:disabled { opacity: .75; }
.mlmo-eng-tabs { display: flex; flex-wrap: wrap; gap: 8px; margin: 0 0 12px; }
.mlmo .mlmo-eng-tabs button.mlmo-btn { min-height: 38px; padding: 6px 15px; font-size: 15px; border-radius: 20px; }
.mlmo .mlmo-eng-tabs button.mlmo-btn.is-on { background: var(--honey); border-color: var(--honey); color: #2b1c0e; font-weight: 700; }
.mlmo .mlmo-eng-tabs button.mlmo-btn.is-done:not(.is-on) { color: var(--cream-2); border-color: var(--line); }
.mlmo-topic-card { padding: 16px 20px; border-radius: 14px; background: rgba(24, 16, 12, .6); border: 1px solid var(--line); margin-bottom: 12px; }
.mlmo-topic-k { font-size: 14px; color: var(--honey); }
.mlmo-topic-t { font-family: ${SERIF}; font-size: clamp(20px, 2vw, 27px); line-height: 1.55; margin: 4px 0; overflow-wrap: anywhere; }
.mlmo input[type="text"].mlmo-topic-title { margin-top: 10px; font-size: 17px; }
.mlmo-topic textarea.mlmo-write-box { height: calc(100vh - 560px); }
.mlmo .mlmo-write-row button.mlmo-btn { min-height: 34px; padding: 4px 12px; font-size: 14.5px; }
.mlmo-read-l { display: block; margin: 12px 0 0; font-size: 15px; color: var(--honey); font-weight: 600; }
.mlmo textarea.mlmo-read-box { min-height: 170px; max-height: none; height: 170px; padding: 14px 16px; font-size: 17px; line-height: 1.8; white-space: pre-wrap; resize: vertical; background: rgba(20, 13, 9, .66); }
.mlmo textarea.mlmo-read-box[readonly] { opacity: .85; }
.mlmo textarea.mlmo-read-quote { border-left: 3px solid var(--honey); font-size: 16.5px; }
.mlmo-read-info { display: grid; gap: 8px; font-size: 15px; }
.mlmo-read-info:empty { display: none; }
.mlmo-read-is { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
.mlmo-read-book img { width: 38px; height: 54px; object-fit: cover; border-radius: 4px; flex: none; background: rgba(0, 0, 0, .3); }
.mlmo-read-is > div { flex: 1; min-width: 200px; }
.mlmo-read-facts { color: var(--cream-2); }
.mlmo-read-far { display: inline-block; vertical-align: middle; width: 160px; height: 6px; margin-right: 10px; border-radius: 3px; background: rgba(248, 239, 223, .18); overflow: hidden; }
.mlmo-read-far i { display: block; height: 100%; background: var(--honey); }
.mlmo-read-found { display: grid; gap: 6px; }
.mlmo .mlmo-read-book { display: flex; align-items: center; gap: 12px; width: 100%; height: auto; min-height: 62px; padding: 6px 12px; text-align: left; white-space: normal; border-radius: 10px; border: 1px solid var(--line); background: rgba(0, 0, 0, .25); color: var(--cream); box-shadow: none; cursor: pointer; }
.mlmo .mlmo-read-book:hover, .mlmo .mlmo-read-book:focus-visible { border-color: var(--honey); background: rgba(240, 189, 98, .12); }
.mlmo .mlmo-read-info button.mlmo-btn { min-height: 34px; padding: 4px 12px; font-size: 14.5px; justify-self: start; }
.mlmo-read-out { margin: 0; padding: 10px 14px; border-radius: 12px; border: 1px solid var(--honey); background: rgba(240, 189, 98, .14); font-size: 15.5px; }
.mlmo p.mlmo-report-note { white-space: pre-wrap; font-size: 16px; line-height: 1.75; margin: 0; }
.mlmo-eng-mean { margin-top: 6px; font-size: 17px; color: var(--cream-2); }
.mlmo-eng-front.is-en { font-family: inherit; font-weight: 700; color: #fff4dc; }
.mlmo ul.mlmo-eng-ex { margin: 14px 0 0; padding: 14px 0 0; list-style: none; border-top: 1px solid var(--line); display: grid; gap: 9px; }
.mlmo-eng-ex li { display: grid; gap: 1px; }
.mlmo-eng-ex .is-en { font-size: 18px; line-height: 1.55; }
.mlmo-eng-ex .is-ko { font-size: 15px; color: var(--cream-2); }
.mlmo-eng-mine { margin-top: 16px; display: grid; gap: 10px; }
.mlmo p.mlmo-eng-ask { margin: 0; font-size: 16.5px; font-weight: 600; }
.mlmo-eng-row { display: grid; gap: 6px; }
.mlmo-eng-blank { font-size: 17.5px; line-height: 1.6; }
.mlmo input[type="text"].mlmo-eng-in { font-size: 17px; }
.mlmo-eng-fix { padding: 9px 14px; border-radius: 10px; border-left: 3px solid var(--honey); background: rgba(240, 189, 98, .1); font-size: 15.5px; line-height: 1.65; overflow-wrap: anywhere; }
.mlmo-eng-fix.is-ok { border-left-color: #9ed39a; background: rgba(158, 211, 154, .1); }
.mlmo-eng-fix-h { font-size: 13.5px; color: var(--honey); }
.mlmo-eng-fix.is-ok .mlmo-eng-fix-h { color: #b9e3b5; }
.mlmo-eng-fix-en { font-size: 17.5px; color: #fff4dc; }
.mlmo-eng-st { min-height: 21px; font-size: 14.5px; }
.mlmo-eng-group { display: grid; gap: 10px; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); }
.mlmo-eng-card.is-small { margin-top: 0; padding: 16px 18px; }
.mlmo-eng-card.is-small .mlmo-eng-front { font-size: 22px; }
.mlmo-eng-use { display: flex; flex-wrap: wrap; align-items: center; gap: 7px; margin-top: 12px; }
.mlmo-eng-chip { padding: 3px 11px; border-radius: 14px; border: 1px solid var(--line); font-size: 14.5px; }
.mlmo-eng-foot { margin-top: 16px; }
.mlmo-clip-t { font-size: 17px; font-weight: 600; margin: 0 0 8px; overflow-wrap: anywhere; }
.mlmo-clip-ctl { margin-top: 10px; }
.mlmo .mlmo-clip-ctl button.mlmo-btn { min-height: 40px; padding: 6px 15px; font-size: 15px; }
.mlmo .mlmo-clip-ctl button.mlmo-btn.is-on { background: var(--honey); border-color: var(--honey); color: #2b1c0e; font-weight: 700; }
.mlmo .mlmo-clip-ctl button.mlmo-btn:disabled { opacity: .5; cursor: default; }
.mlmo-clip-ctl p.mlmo-muted { margin: 8px 0 0; }
.mlmo textarea.mlmo-eng-one { height: 96px; }
.mlmo-sent { margin-top: 14px; width: min(100%, 780px); }
.mlmo .mlmo-sent-head button.mlmo-btn { min-height: 40px; padding: 6px 14px; font-size: 15px; }
.mlmo .mlmo-sent-head button.mlmo-btn.is-on { background: var(--honey); border-color: var(--honey); color: #2b1c0e; font-weight: 700; }
.mlmo .mlmo-sent-head button.mlmo-btn:disabled { opacity: .5; cursor: default; }
.mlmo-sent-head p.mlmo-muted { margin: 8px 0 10px; font-size: 14.5px; }
.mlmo-sent-list { max-height: min(52vh, 520px); overflow-y: auto; border: 1px solid var(--line); border-radius: 14px; background: rgba(0, 0, 0, .28); padding: 6px; display: grid; gap: 2px; }
.mlmo-sent-row { border-radius: 10px; padding: 4px 6px; border: 1px solid transparent; }
.mlmo-sent-row.is-now { background: rgba(240, 189, 98, .14); border-color: var(--honey); }
.mlmo-sent-main { display: flex; align-items: center; gap: 8px; }
.mlmo button.mlmo-sent-play { flex: none; display: inline-flex; align-items: center; gap: 4px; min-width: 62px; min-height: 40px; padding: 4px 10px; border-radius: 20px; border: 1px solid var(--line); background: rgba(248, 239, 223, .08); color: var(--cream); font-variant-numeric: tabular-nums; cursor: pointer; }
.mlmo button.mlmo-sent-play:hover, .mlmo-sent-row.is-now button.mlmo-sent-play { background: var(--honey); border-color: var(--honey); color: #2b1c0e; }
.mlmo button.mlmo-sent-play .svg-icon { width: 14px; height: 14px; }
.mlmo button.mlmo-sent-text { flex: 1; min-width: 0; min-height: 40px; padding: 6px 8px; text-align: left; background: transparent; border: 0; box-shadow: none; color: var(--cream); font-size: 17px; line-height: 1.55; white-space: normal; height: auto; cursor: pointer; border-radius: 8px; }
.mlmo button.mlmo-sent-text:hover { background: rgba(248, 239, 223, .08); }
.mlmo button.mlmo-sent-text.is-hidden { color: var(--cream-2); font-size: 14.5px; letter-spacing: .02em; }
.mlmo input.mlmo-sent-edit { flex: 1; min-width: 0; font-size: 16.5px; }
.mlmo-sent-tools { flex: none; display: flex; gap: 2px; }
.mlmo button.mlmo-sent-tool { width: 38px; height: 38px; display: grid; place-items: center; border-radius: 50%; background: transparent; border: 0; box-shadow: none; color: var(--cream-2); cursor: pointer; }
.mlmo button.mlmo-sent-tool:hover { background: rgba(248, 239, 223, .14); color: var(--cream); }
.mlmo button.mlmo-sent-tool.is-on { color: var(--honey); }
.mlmo-sent-fit { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; padding: 4px 0 4px 70px; font-size: 13.5px; }
.mlmo button.mlmo-sent-nudge { min-height: 30px; padding: 2px 10px; border-radius: 15px; border: 1px solid var(--line); background: transparent; box-shadow: none; color: var(--cream-2); font-size: 13.5px; cursor: pointer; }
.mlmo button.mlmo-sent-nudge:hover { color: var(--cream); border-color: var(--cream-2); }
.mlmo-sent-ex { margin: 4px 0 6px 70px; padding: 10px 14px; border-radius: 10px; background: rgba(0, 0, 0, .35); border: 1px solid var(--line); font-size: 15.5px; line-height: 1.7; }
.mlmo-sent-ex p { margin: 0 0 4px; }
.mlmo-sent-ex p:last-child { margin: 0; }
.mlmo-sent-ex b { color: var(--honey); font-weight: 600; }
.mlmo-sent-none { margin: 0; }
.mlmo-sent-keys, .mlmo-clip-add { margin-top: 12px; width: min(100%, 780px); border: 1px solid var(--line); border-radius: 12px; padding: 8px 14px; background: rgba(0, 0, 0, .22); }
.mlmo-sent-keys summary, .mlmo-clip-add summary { cursor: pointer; color: var(--honey); font-weight: 600; font-size: 15px; }
.mlmo-sent-keys ul { margin: 8px 0 4px; padding-left: 18px; display: grid; gap: 6px; font-size: 16px; }
.mlmo-sent-kind { margin: 0 8px; padding: 1px 8px; border-radius: 10px; border: 1px solid var(--line); font-size: 12.5px; color: var(--cream-2); }
.mlmo-clip-add p { margin: 8px 0; font-size: 14.5px; }
.mlmo .mlmo-clip-add input.mlmo-clip-link { flex: 1; min-width: 180px; }
.mlmo-clip-end { margin-top: 12px; }
.mlmo-eng-card { margin-top: 12px; padding: 22px 24px; border-radius: 16px; background: rgba(24, 16, 12, .66); border: 1px solid var(--line); }
.mlmo-eng-card.is-new { background: rgba(24, 16, 12, .42); }
.mlmo-eng-deck { font-size: 14px; color: var(--honey); margin-bottom: 8px; }
.mlmo-eng-front { font-family: ${SERIF}; font-size: clamp(22px, 2.2vw, 30px); line-height: 1.6; overflow-wrap: anywhere; }
.mlmo-eng-back { margin-top: 14px; padding-top: 14px; border-top: 1px solid var(--line); font-size: clamp(20px, 1.9vw, 26px); line-height: 1.6; color: #fff4dc; overflow-wrap: anywhere; }
.mlmo ul.mlmo-eng-notes { margin: 10px 0 0; padding: 0 0 0 20px; list-style: disc; color: var(--cream-2); font-size: 15.5px; line-height: 1.7; }
.mlmo-eng-card .mlmo-acts { margin-top: 18px; }
.mlmo-eng-card p.mlmo-muted { margin: 10px 0 0; }
.mlmo h2.mlmo-left-h { color: #ffb38a; }
.mlmo-rows.mlmo-left { border: 1px solid rgba(255, 179, 138, .55); border-radius: 12px; padding: 2px 16px; background: rgba(120, 50, 20, .22); }
.mlmo-rows.mlmo-left .is-end { color: #ffd2b8; }

.mlmo-acts { display: flex; flex-wrap: wrap; gap: 12px; align-items: center; margin-top: 26px; }
.mlmo button.mlmo-btn { display: inline-flex; align-items: center; justify-content: center; gap: 9px; min-height: 48px; padding: 10px 22px; border-radius: 28px; border: 1px solid rgba(248, 239, 223, .42); background: rgba(20, 13, 9, .34); font-size: 16.5px; line-height: 1.35; text-align: center; }
.mlmo button.mlmo-btn:hover { background: rgba(248, 239, 223, .16); }
.mlmo button.mlmo-btn.is-main { background: var(--honey); border-color: var(--honey); color: #2b1c0e; font-weight: 700; }
.mlmo button.mlmo-btn.is-main:hover { background: #f8cd7e; }
.mlmo button.mlmo-btn.is-plain { border-color: transparent; background: none; color: var(--cream-2); padding: 10px 14px; }
.mlmo button.mlmo-btn.is-plain:hover { color: var(--cream); background: rgba(248, 239, 223, .1); }
.mlmo-btn > span { display: inline-flex; }
.mlmo button[disabled] { opacity: .45; cursor: default; }
.mlmo-starts { display: grid; grid-template-columns: repeat(auto-fit, minmax(230px, 1fr)); gap: 14px; margin: 30px 0 0; }
.mlmo button.mlmo-start { padding: 22px 24px; border-radius: 18px; border: 1px solid rgba(248, 239, 223, .36); background: rgba(20, 13, 9, .42); display: flex; flex-direction: column; gap: 4px; }
.mlmo button.mlmo-start b { font-family: ${SERIF}; font-size: 26px; line-height: 1.4; }
.mlmo button.mlmo-start span { font-size: 15px; color: var(--cream-2); }
.mlmo button.mlmo-start:hover { border-color: var(--honey); }
.mlmo button.mlmo-start.is-main { background: var(--honey); border-color: var(--honey); color: #2b1c0e; }
.mlmo button.mlmo-start.is-main span { color: #4d361c; }

.mlmo-foot { position: relative; flex: none; display: flex; align-items: center; gap: 12px; padding: 14px 7vw calc(28px + env(safe-area-inset-bottom)) 44%; min-height: 92px; }
.mlmo-foot > button { white-space: nowrap; flex: none; }
.mlmo-foot .is-gap { flex: 1; }
.mlmo-foot button.mlmo-btn.is-main { min-width: 132px; }
.mlmo-live { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
.mlmo-unknown { font-size: 15px; color: #ffdca0; }

.mlmo-bar { --cream: #f8efdf; --honey: #f0bd62; position: fixed; left: 50%; bottom: calc(26px + env(safe-area-inset-bottom)); transform: translateX(-50%); z-index: calc(var(--layer-popover, 30) - 1); display: flex; align-items: center; gap: 6px; max-width: calc(100vw - 24px); padding: 7px 8px 7px 20px; border-radius: 32px; background: #33251c; color: var(--cream); border: 1px solid rgba(248, 239, 223, .22); box-shadow: 0 8px 30px rgba(0, 0, 0, .28); font-family: ${SANS}; font-size: 15px; line-height: 1.4; animation: mlmo-in .4s ease both; }
.mlmo-bar.is-phone { bottom: calc(72px + env(safe-area-inset-bottom)); padding-left: 16px; }
.mlmo-bar-t { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mlmo-bar-c { font-variant-numeric: tabular-nums; color: var(--honey); font-weight: 700; margin: 0 8px 0 4px; white-space: nowrap; }
.mlmo-bar button { all: unset; box-sizing: border-box; cursor: pointer; min-height: 40px; padding: 8px 14px; border-radius: 22px; white-space: nowrap; display: inline-flex; align-items: center; color: var(--cream); }
.mlmo-bar button:hover { background: rgba(248, 239, 223, .14); }
.mlmo-bar button.is-main { background: var(--honey); color: #2b1c0e; font-weight: 700; }
.mlmo-bar button.is-ic { padding: 8px 11px; }

@media (max-width: 900px), (max-aspect-ratio: 1/1) {
	.mlmo-shade, .mlmo.is-wide .mlmo-shade { background: rgba(24, 16, 12, max(var(--veil), .74)); }
	.mlmo-bg { background-position: 22% center; }
	.mlmo-top { padding: calc(18px + env(safe-area-inset-top)) 28px 0; }
	.mlmo-stage { padding: 20px 28px; }
	.mlmo-slide { margin: auto; max-width: 640px; }
	.mlmo-foot { padding: 10px 28px calc(20px + env(safe-area-inset-bottom)); }
	.mlmo-photo { max-height: 38vh; }
}
@media (max-width: 560px) {
	.mlmo { font-size: 17px; }
	.mlmo-top { padding-left: 20px; padding-right: 12px; gap: 6px; }
	.mlmo-stage { padding: 16px 20px; }
	.mlmo-foot { padding: 8px 16px calc(14px + env(safe-area-inset-bottom)); gap: 8px; min-height: 70px; }
	.mlmo input.mlmo-vol { display: none; }
	.mlmo h1 { font-size: 28px; margin-bottom: 18px; }
	.mlmo h1.is-mid { font-size: 24px; }
	.mlmo-rows > li { flex-wrap: wrap; gap: 4px 10px; }
	.mlmo-rows .is-when { min-width: 0; }
	.mlmo-rows .is-t { flex-basis: 60%; }
	.mlmo button.mlmo-btn { padding: 10px 16px; font-size: 16px; }
	.mlmo-foot button.mlmo-btn.is-main { min-width: 96px; }
	.mlmo-foot button.mlmo-btn { padding: 10px 14px; }
	.mlmo-bar { font-size: 14px; gap: 2px; }
	.mlmo-bar button { padding: 8px 11px; }
	.mlmo-do-h { align-items: flex-start; flex-direction: column; gap: 0; }
	.mlmo-clock.is-small { font-size: 22px; }
	.mlmo textarea.mlmo-write-box { height: calc(100vh - 470px); min-height: 200px; padding: 14px; font-size: 17px; }
	.mlmo select.mlmo-write-pick { max-width: 100%; }
	.mlmo .mlmo-read-p input[type="text"] { width: 84px; }
	.mlmo-read-m { margin-left: 0; }
	.mlmo-eng-card { padding: 16px; }
	.mlmo-topic textarea.mlmo-write-box { height: calc(100vh - 620px); }
	.mlmo textarea.mlmo-read-box { min-height: 130px; font-size: 16.5px; }
	.mlmo-read-now { gap: 12px; }
	.mlmo-read-cover .mlbk-cover { width: 84px; height: 124px; padding: 8px 6px 6px 10px; }
	.mlmo-read-cheer { font-size: 20px; }
	.mlmo-eng-group { grid-template-columns: 1fr; }
}
@media (max-height: 560px) {
	.mlmo-top { padding-top: 12px; min-height: 48px; }
	.mlmo-foot { padding-top: 6px; padding-bottom: 12px; min-height: 60px; }
	.mlmo-photo { max-height: 34vh; }
}
@media (prefers-reduced-motion: reduce) {
	.mlmo, .mlmo-bar, .mlmo-slide, .mlmo-bg { animation: none; }
	.mlmo-bg { transition: none; }
}
${NEWS_CSS}`;

/** 설정 안의 줄 (the settings tab is not the overlay). */
export const SETTINGS_CSS = `
.mlmo-set-days { display: flex; gap: 2px; }
.mlmo-set-days button { padding: 0; width: 26px; height: 26px; border-radius: 50%; background: none; box-shadow: none; color: var(--text-muted); font-size: 12px; }
.mlmo-set-days button.is-on { background: var(--interactive-accent); color: var(--text-on-accent); }
.mlmo-set input[type="number"] { width: 58px; }
.mlmo-set-step .setting-item-control { flex-wrap: wrap; }
`;
