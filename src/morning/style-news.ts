/** 매일경제 · AI 뉴스: cards, articles, charts and 「물어보기」 (part of `./style.ts`). */

import { SERIF } from "../book/style.ts";

/** The two colours of a 비교 chart, told apart by colour-blind eyes on this ground (checked, both ≥ 3 : 1). */
const ONE = "#c98a2b";
const TWO = "#4f93cf";

export const NEWS_CSS = `
.mlmo.is-wide .mlmo-shade { background: rgba(24, 16, 12, var(--veil)); }
.mlmo.is-wide .mlmo-bg { inset: -30px; filter: blur(9px); animation: none; }
.mlmo.is-wide .mlmo-top { padding-left: max(5vw, (100vw - 1240px) / 2); padding-right: max(5vw, (100vw - 1240px) / 2); }
.mlmo.is-wide .mlmo-stage { padding: 22px 5vw 24px; }
.mlmo.is-wide .mlmo-foot { padding-left: max(5vw, (100vw - 1240px) / 2); padding-right: max(5vw, (100vw - 1240px) / 2); }
.mlmo.is-wide .mlmo-slide { max-width: 1240px; margin: auto; }
.mlmo.is-wide h1.is-mid { font-size: clamp(25px, 2.4vw, 36px); margin-bottom: 14px; }
.mlmo-chip { flex: none; font-size: 13px; line-height: 1; padding: 5px 9px; border-radius: 20px; border: 1px solid rgba(240, 189, 98, .55); color: #ffdca0; background: rgba(20, 13, 9, .4); }
.mlmo-sub { font-size: 18px; line-height: 1.65; color: var(--cream-2); max-width: 60em; }
.mlmo strong { font-weight: 700; white-space: nowrap; color: #ffdca0; }
.mlmo a { color: var(--cream); text-decoration: underline; text-decoration-color: rgba(240, 189, 98, .7); text-underline-offset: 3px; cursor: pointer; }
.mlmo a:hover { color: #ffdca0; }
.mlmo a:focus-visible { outline: 2px solid var(--honey); outline-offset: 3px; border-radius: 3px; }
.mlmo-hid { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }

.mlmo-cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(270px, 1fr)); gap: 16px; margin-top: 22px; }
.mlmo button.mlmo-card { display: flex; flex-direction: column; gap: 10px; padding: 20px 22px 22px; border-radius: 16px; background: rgba(24, 16, 12, .62); border: 1px solid var(--line); overflow: hidden; }
.mlmo button.mlmo-card:not([disabled]):hover { border-color: var(--honey); background: rgba(44, 31, 22, .8); }
.mlmo button.mlmo-card[disabled] { opacity: 1; border-style: dashed; }
.mlmo-card-top { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; min-height: 28px; }
.mlmo-no { font-family: ${SERIF}; font-size: 22px; line-height: 1; color: var(--honey); margin-right: 4px; }
.mlmo-card > b { font-family: ${SERIF}; font-size: 21px; line-height: 1.5; letter-spacing: -.02em; }
.mlmo-card-t { font-size: 16px; line-height: 1.7; color: var(--cream-2); display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 4; overflow: hidden; }
.mlmo-also { display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 4px 28px; font-size: 16px; }
.mlmo-also li { padding: 5px 0 5px 16px; position: relative; }
.mlmo-also li::before { content: ""; position: absolute; left: 0; top: 17px; width: 5px; height: 5px; border-radius: 50%; background: var(--honey); }

.mlmo-cols { display: grid; grid-template-columns: minmax(0, 1fr) minmax(320px, 390px); gap: 40px; align-items: start; margin-top: 20px; }
.mlmo-main { min-width: 0; }
.mlmo-first { font-size: 20px; line-height: 1.8; }
.mlmo-gist .mlmo-first { margin: 0 0 14px; }
.mlmo-points { border-top: 1px solid var(--line); }
.mlmo-points > li { display: grid; grid-template-columns: 150px minmax(0, 1fr); gap: 18px; align-items: baseline; padding: 13px 0; border-bottom: 1px solid var(--line); font-size: 17px; line-height: 1.75; }
.mlmo-points > li.is-plain { grid-template-columns: minmax(0, 1fr); }
.mlmo-fig { font-family: ${SERIF}; font-size: 25px; line-height: 1.3; letter-spacing: -.02em; color: var(--honey); }

.mlmo-parts { margin-top: 22px; }
.mlmo-fold { border-radius: 12px; background: rgba(24, 16, 12, .5); border: 1px solid var(--line); margin: 0 0 8px; }
.mlmo-fold > button { display: flex; align-items: center; gap: 14px; width: 100%; padding: 13px 16px; border-radius: 12px; min-height: 50px; }
.mlmo-fold > button:hover { background: rgba(248, 239, 223, .08); }
.mlmo-fold > button > b { flex: none; font-size: 16.5px; font-weight: 700; }
.mlmo-peek { flex: 1; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; font-size: 15px; color: var(--cream-2); }
.mlmo-turn { flex: none; display: flex; transition: transform .2s; color: var(--honey); }
.mlmo-fold.is-open .mlmo-turn { transform: rotate(180deg); }
.mlmo-fold.is-open .mlmo-peek { visibility: hidden; }
.mlmo-fold-in { padding: 4px 18px 12px; font-size: 17px; line-height: 1.8; max-width: 46em; }
.mlmo-fold-in[hidden] { display: none; }
.mlmo h3 { all: unset; display: block; font-size: 16.5px; font-weight: 700; line-height: 1.5; color: #ffdca0; margin: 12px 0 5px; }
.mlmo-fold-in > h3:first-child, .mlmo-steps h3 { margin-top: 0; }
.mlmo .mlmo-fold-in p { margin: 0 0 12px; }
.mlmo .mlmo-fold-in p.is-item { padding-left: 14px; border-left: 2px solid rgba(240, 189, 98, .6); }
.mlmo ol { list-style: none; margin: 0; padding: 0; }
.mlmo-steps { counter-reset: s; padding-top: 4px !important; }
.mlmo-steps > li { counter-increment: s; position: relative; padding: 0 0 12px 44px; }
.mlmo-steps > li::before { content: counter(s); position: absolute; left: 0; top: 0; width: 27px; height: 27px; border-radius: 50%; display: grid; place-items: center; background: var(--honey); color: #2b1c0e; font-weight: 700; font-size: 15px; line-height: 1; }
.mlmo-steps > li:not(:last-child)::after { content: ""; position: absolute; left: 13px; top: 33px; bottom: 6px; width: 1px; background: rgba(240, 189, 98, .5); }
.mlmo-course > li { position: relative; display: grid; grid-template-columns: 104px minmax(0, 1fr); gap: 26px; padding: 0 0 14px; line-height: 1.75; }
.mlmo-course > li > b { color: var(--honey); font-size: 16px; text-align: right; font-weight: 700; }
.mlmo-course > li::before { content: ""; position: absolute; left: 113px; top: 11px; width: 8px; height: 8px; border-radius: 50%; background: var(--honey); }
.mlmo-course > li:not(:last-child)::after { content: ""; position: absolute; left: 116.5px; top: 24px; bottom: -6px; width: 1px; background: rgba(240, 189, 98, .5); }
.mlmo-links li { padding: 4px 0; font-size: 16px; }
.mlmo-linkrow { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 16px; font-size: 14.5px; padding: 0 0 6px; }

.mlmo-groups { columns: 2; column-gap: 32px; }
.mlmo-groups section { break-inside: avoid; margin: 0 0 20px; }
.mlmo-groups h2 { margin-top: 0; }
.mlmo-groups .mlmo-parts { margin-top: 0; }
.mlmo-groups .mlmo-fold > button > b { flex: 1; font-weight: 400; line-height: 1.6; }
.mlmo-groups .mlmo-peek { display: none; }

.mlmo-pic { display: block; margin: 0 0 22px; }
.mlmo-pic-in { display: block; aspect-ratio: 16 / 9; max-height: 40vh; width: 100%; border-radius: 14px; overflow: hidden; background: rgba(248, 239, 223, .08); }
.mlmo-pic img { width: 100%; height: 100%; object-fit: cover; display: block; border-radius: 0; margin: 0; max-width: none; }
.mlmo-pic.is-small { margin: -20px -22px 4px; }
.mlmo-gallery button.mlmo-pic-in { padding: 0; border: 0; box-shadow: none; cursor: zoom-in; height: auto; }
.mlmo-gallery.is-whole button.mlmo-pic-in { aspect-ratio: auto; max-height: 72vh; cursor: zoom-out; background: rgba(20, 14, 10, .6); }
.mlmo-gallery.is-whole .mlmo-pic-in img { height: auto; max-height: 72vh; object-fit: contain; }
.mlmo-thumbs { display: flex; gap: 10px; margin-top: 10px; }
.mlmo-thumbs[hidden] { display: none; }
button.mlmo-thumb { flex: 0 0 auto; width: 132px; height: auto; aspect-ratio: 16 / 9; padding: 0; border-radius: 10px; overflow: hidden; border: 2px solid transparent; box-shadow: none; background: rgba(248, 239, 223, .08); opacity: .62; cursor: pointer; }
button.mlmo-thumb:hover, button.mlmo-thumb:focus-visible { opacity: 1; }
button.mlmo-thumb[aria-pressed="true"] { opacity: 1; border-color: var(--honey); }
.mlmo-thumb img { width: 100%; height: 100%; object-fit: cover; display: block; border-radius: 0; margin: 0; max-width: none; }
.mlmo-thumb.is-item { flex: none; display: block; width: 76px; aspect-ratio: 16 / 10; border-radius: 8px; overflow: hidden; background: rgba(248, 239, 223, .08); margin-right: 2px; }
.mlmo-groups .mlmo-fold > button.has-thumb { align-items: center; }
.mlmo-groups .mlmo-fold-in .mlmo-pic { margin: 2px 0 14px; }
.mlmo-groups .mlmo-fold-in .mlmo-pic-in { max-height: 300px; }
.mlmo-pic.is-small .mlmo-pic-in { border-radius: 0; aspect-ratio: 2 / 1; max-height: 200px; }
/* a capture of a post: words, so its top and its own shape */
.mlmo-pic.is-shot img, .mlmo-thumb.is-shot img { object-position: 50% 0; }
.mlmo-pic.is-shot:not(.is-small) .mlmo-pic-in { aspect-ratio: auto; max-height: 70vh; background: rgba(20, 14, 10, .6); }
.mlmo-pic.is-shot:not(.is-small) .mlmo-pic-in img { height: auto; max-height: 70vh; object-fit: contain; }
.mlmo-groups .mlmo-fold-in .mlmo-pic.is-shot .mlmo-pic-in { max-height: none; max-width: 620px; }
.mlmo-groups .mlmo-fold-in .mlmo-pic.is-shot .mlmo-pic-in img { max-height: none; }
.mlmo-thumb.is-shot img { width: 200%; height: auto; object-fit: fill; }
.mlmo-thumb.is-item.is-figure, .mlmo-thumb.is-item.is-sign { display: grid; place-items: center; padding: 0 4px; text-align: center; background: rgba(240, 189, 98, .14); border: 1px solid rgba(240, 189, 98, .45); color: var(--honey); font-weight: 700; font-size: 21px; line-height: 1.15; font-variant-numeric: tabular-nums; word-break: keep-all; }
.mlmo-thumb.is-item.is-figure.is-long { font-size: 15px; }
.mlmo-thumb.is-item.is-figure.is-longer { font-size: 12.5px; }
.mlmo-thumb.is-item.is-sign svg { width: 24px; height: 24px; }
.mlmo-nums { margin: 22px 0; padding: 18px 22px 14px; border-radius: 14px; background: rgba(30, 21, 16, .86); border: 1px solid var(--line); }
.mlmo-nums-t { display: block; font-size: 17px; color: var(--cream); margin: 0 0 12px; }
.mlmo-nums dl { display: flex; flex-wrap: wrap; gap: 14px 40px; margin: 0; }
.mlmo-nums dl > div { display: flex; flex-direction: column-reverse; min-width: 0; }
.mlmo-nums dd { margin: 0; font-size: 44px; line-height: 1.15; font-weight: 700; color: var(--honey); font-variant-numeric: tabular-nums; letter-spacing: -.01em; }
.mlmo-nums dt { font-size: 15.5px; line-height: 1.5; font-weight: 400; color: var(--cream); margin-top: 4px; }
.mlmo .mlmo-nums figcaption { margin-top: 12px; font-size: 14px; }
.mlmo-groups .mlmo-fold-in .mlmo-nums, .mlmo-groups .mlmo-fold-in .mlmo-chart { margin: 2px 0 14px; }
.mlmo-groups .mlmo-fold-in .mlmo-nums dd { font-size: 36px; }
.mlmo figcaption { font-size: 14.5px; line-height: 1.6; color: var(--cream-2); margin-top: 8px; text-align: left; }

.mlmo-chart { margin: 22px 0; padding: 18px 20px 14px; border-radius: 14px; background: rgba(30, 21, 16, .86); border: 1px solid var(--line); }
.mlmo-chart figcaption { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: baseline; gap: 2px 14px; margin: 0 0 14px; }
.mlmo-chart figcaption b { font-size: 17px; color: var(--cream); }
.mlmo .mlmo-source { font-size: 14px; color: var(--cream-2); margin: 12px 0 0; }
.mlmo-key { display: flex; gap: 18px; font-size: 15px; margin: 0 0 10px; }
.mlmo-key span { display: inline-flex; align-items: center; gap: 7px; }
.mlmo-key i { width: 12px; height: 12px; border-radius: 3px; }
.mlmo-bars { display: grid; grid-template-columns: minmax(70px, max-content) minmax(0, 1fr); gap: 10px 16px; margin: 0; align-items: center; font-size: 16px; }
.mlmo-bars dt { max-width: 11em; line-height: 1.45; font-weight: 400; color: var(--cream); }
.mlmo-bars dd { margin: 0; }
.mlmo-barrow { display: grid; grid-template-columns: minmax(0, 1fr) minmax(76px, max-content); gap: 12px; align-items: center; line-height: 1.5; }
.mlmo-barrow b { font-variant-numeric: tabular-nums; text-align: right; }
.mlmo-track { position: relative; height: 16px; }
.mlmo-bars.is-two .mlmo-track { height: 11px; }
.mlmo-track i { position: absolute; top: 0; bottom: 0; min-width: 2px; border-radius: 0 4px 4px 0; }
.mlmo-track i.is-minus { border-radius: 4px 0 0 4px; }
.mlmo-chart i.is-0 { background: ${ONE}; }
.mlmo-chart i.is-1 { background: ${TWO}; }
.mlmo-line { position: relative; padding: 38px 12px 34px; }
.mlmo-plot { position: relative; height: 130px; border-bottom: 0; }
.mlmo .mlmo-plot svg { width: 100%; height: 100%; overflow: visible; display: block; }
.mlmo-plot polyline { fill: none; stroke: ${ONE}; stroke-width: 2; stroke-linejoin: round; stroke-linecap: round; vector-effect: non-scaling-stroke; }
.mlmo-dot { position: absolute; width: 9px; height: 9px; margin: -4.5px; border-radius: 50%; background: ${ONE}; box-shadow: 0 0 0 2px #1e1510; }
.mlmo-val, .mlmo-x { position: absolute; transform: translateX(-50%); white-space: nowrap; font-size: 15px; }
.mlmo-val { margin-top: -36px; }
.mlmo-val.is-first, .mlmo-x.is-first { transform: none; margin-left: -8px; }
.mlmo-val.is-last, .mlmo-x.is-last { transform: translateX(-100%); margin-left: 8px; }
.mlmo-x { top: calc(100% + 10px); font-size: 14px; color: var(--cream-2); }

.mlmo-ask { position: sticky; top: 0; display: flex; flex-direction: column; height: calc(100vh - 312px); max-height: calc(100vh - 312px); min-height: 0; padding: 14px 18px 12px; border-radius: 16px; background: rgba(30, 21, 16, .86); border: 1px solid var(--line); }
.mlmo-ask-h { flex: none; display: flex; align-items: center; justify-content: space-between; min-height: 40px; }
.mlmo-ask h2 { margin: 0; font-size: 17px; }
.mlmo-ask-log { flex: 1 1 auto; overflow-y: auto; min-height: 60px; margin: 4px -6px 4px 0; padding-right: 6px; scrollbar-color: rgba(248, 239, 223, .3) transparent; font-size: 16px; line-height: 1.75; }
.mlmo-q { width: fit-content; max-width: 92%; margin: 8px 0 10px auto; padding: 8px 14px; border-radius: 16px 16px 4px 16px; background: rgba(240, 189, 98, .2); }
.mlmo-a { margin: 0 0 18px; overflow-wrap: anywhere; }
.mlmo .mlmo-a p { margin: 0 0 8px; }
.mlmo .mlmo-a ul { margin: 0 0 8px; }
.mlmo-a li { padding-left: 14px; position: relative; }
.mlmo-a li::before { content: ""; position: absolute; left: 2px; top: 12px; width: 4px; height: 4px; border-radius: 50%; background: var(--honey); }
.mlmo-from { font-size: 13.5px; font-weight: 700; color: #ffdca0; margin: 6px 0 2px; }
.mlmo-from.is-own { color: #a9cdee; }
.mlmo-from.is-web { color: #b9e0b4; }
.mlmo-ask-tools { display: flex; align-items: center; gap: 2px; }
.mlmo .mlmo-a ul.mlmo-src { font-size: 14px; line-height: 1.6; }
.mlmo-a ul.mlmo-src li { padding-left: 0; }
.mlmo-a ul.mlmo-src li::before { display: none; }
.mlmo-src a { color: var(--cream); text-decoration: underline; text-underline-offset: 3px; }
.mlmo-wiki { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin: 6px 0 0; font-size: 13.5px; }
.mlmo-ask .mlmo-wiki button.mlmo-pick { font-size: 13.5px; padding: 4px 11px; border-radius: 14px; }
.mlmo-wiki select { max-width: 170px; height: 30px; padding: 0 8px; border-radius: 10px; background: rgba(248, 239, 223, .1); color: var(--cream); border: 1px solid var(--line); font-size: 13.5px; }
.mlmo-ask .mlmo-picks { flex: none; margin: 4px 0 12px; gap: 8px; }
.mlmo-ask button.mlmo-pick { font-size: 15px; padding: 7px 13px; border-radius: 16px; }
.mlmo-ask-in { flex: none; position: relative; margin-top: auto; }
.mlmo-ask-in textarea { min-height: 72px; max-height: 160px; padding: 11px 54px 11px 14px; field-sizing: content; }
.mlmo button.mlmo-ic.mlmo-send { position: absolute; right: 8px; bottom: 8px; width: 38px; height: 38px; background: var(--honey); color: #2b1c0e; }
.mlmo button.mlmo-ic.mlmo-send:hover { background: #f8cd7e; color: #2b1c0e; }
.mlmo button.mlmo-send.is-stop { background: var(--cream); }
.mlmo .mlmo-hint { flex: none; margin: 8px 0 0; font-size: 13.5px; line-height: 1.5; color: var(--cream-2); }

@media (max-width: 1100px), (max-aspect-ratio: 1/1) {
	.mlmo-cols { grid-template-columns: minmax(0, 1fr); gap: 26px; }
	.mlmo-ask { position: static; height: auto; max-height: none; }
	.mlmo-ask-log { max-height: none; overflow: visible; }
	.mlmo-groups { columns: 1; }
}
@media (max-width: 900px), (max-aspect-ratio: 1/1) {
	.mlmo.is-wide .mlmo-top { padding-left: 28px; padding-right: 28px; }
	.mlmo.is-wide .mlmo-stage { padding: 20px 28px; }
	.mlmo.is-wide .mlmo-foot { padding-left: 28px; padding-right: 28px; }
	.mlmo.is-wide .mlmo-slide { max-width: 720px; }
}
@media (max-width: 560px) {
	.mlmo.is-wide .mlmo-top { padding-left: 20px; padding-right: 12px; }
	.mlmo.is-wide .mlmo-stage { padding: 16px 20px; }
	.mlmo.is-wide .mlmo-foot { padding-left: 16px; padding-right: 16px; }
	.mlmo.is-wide h1.is-mid { font-size: 24px; }
	.mlmo-cards, .mlmo-also { grid-template-columns: minmax(0, 1fr); }
	.mlmo-first { font-size: 18px; }
	.mlmo-points > li { grid-template-columns: minmax(0, 1fr); gap: 2px; }
	.mlmo-fig { font-size: 23px; }
	.mlmo-fold > button { flex-wrap: wrap; gap: 2px 12px; }
	.mlmo-fold > button > b { flex: 1; }
	.mlmo-peek { order: 3; flex-basis: 100%; }
	.mlmo-fold.is-open .mlmo-peek { display: none; }
	.mlmo-course > li { grid-template-columns: minmax(0, 1fr); gap: 0; padding-left: 20px; }
	.mlmo-course > li > b { text-align: left; }
	.mlmo-course > li::before { left: 0; }
	.mlmo-course > li:not(:last-child)::after { left: 3.5px; }
	.mlmo-bars { grid-template-columns: minmax(0, 1fr); gap: 2px; }
	.mlmo-bars dd { margin-bottom: 10px; }
	.mlmo-bars dt { max-width: none; }
	.mlmo-x:not(.is-first, .is-last) { display: none; }
}
@media (prefers-reduced-motion: reduce) {
	.mlmo-turn { transition: none; }
}
`;
