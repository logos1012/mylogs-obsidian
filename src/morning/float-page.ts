/**
 * The page of the small window that stays above other apps while a book is read elsewhere
 * (`./do-float.ts`): a clock, the pages, 원문, 요약 and 내 생각. It holds no state of its own beyond what
 * is on show: every change is sent to the screen that opened it, which keeps the day's record.
 *
 * Pure module: it only builds the text of the page.
 */

export interface FloatState {
	title: string;
	from: string;
	to: string;
	quote: string;
	sum: string;
	think: string;
	/** Seconds the step has left (it may be less than nothing). */
	left: number;
	goal: number;
}

export interface FloatWords {
	name: string;
	from: string;
	to: string;
	page: string;
	quote: string;
	quoteHint: string;
	sum: string;
	think: string;
	done: string;
	fold: string;
	close: string;
	saved: string;
	noTitle: string;
}

export const FLOAT_CHANNEL = "mylogs-read-float";
export const FLOAT_SIZE = { width: 460, height: 860 };
export const FLOAT_BAR = { width: 250, height: 46 };

/** JSON that can sit inside a `<script>` element. */
export const inScript = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export function floatHtml(s: FloatState, w: FloatWords): string {
	return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>${esc(w.name)}</title><style>
*{box-sizing:border-box}html,body{height:100%;margin:0}
body{background:#1d1410;color:#f8efdf;font:15px/1.6 -apple-system,BlinkMacSystemFont,"Apple SD Gothic Neo","Pretendard","Malgun Gothic",sans-serif;display:flex;flex-direction:column;overflow:hidden;border:1px solid rgba(248,239,223,.28);border-radius:12px}
header{display:flex;align-items:center;gap:8px;padding:8px 10px 8px 14px;-webkit-app-region:drag;user-select:none;flex:none}
#clock{font:600 20px/1 ui-monospace,"SF Mono",Menlo,monospace;font-variant-numeric:tabular-nums;color:#f0bd62}
#clock.over{color:#f8efdf;opacity:.75}
#name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13px;color:#d9cbb3}
button{-webkit-app-region:no-drag;font:inherit;color:inherit;background:transparent;border:1px solid rgba(248,239,223,.3);border-radius:8px;padding:3px 9px;cursor:pointer}
button:hover{background:rgba(248,239,223,.12)}button:focus-visible,input:focus-visible,textarea:focus-visible{outline:2px solid #f0bd62;outline-offset:1px}
main{flex:1;min-height:0;display:flex;flex-direction:column;gap:8px;padding:2px 12px 12px}
.pages{display:flex;align-items:center;gap:8px;font-size:14px;color:#d9cbb3}
input{width:72px;text-align:center;font:inherit;color:inherit;background:rgba(0,0,0,.35);border:1px solid rgba(248,239,223,.3);border-radius:8px;padding:4px 6px;font-variant-numeric:tabular-nums}
#mark{margin-left:auto;font-variant-numeric:tabular-nums}#mark.ok{color:#f0bd62;font-weight:700}
label{font-size:13px;color:#f0bd62;margin-top:2px}
textarea{flex:1 1 0;min-height:90px;width:100%;resize:none;font:inherit;line-height:1.7;color:inherit;background:rgba(0,0,0,.35);border:1px solid rgba(248,239,223,.3);border-radius:10px;padding:9px 11px}
footer{display:flex;align-items:center;gap:8px}#st{flex:1;font-size:12px;color:#b9ab95}
#done{background:#f0bd62;border-color:#f0bd62;color:#2b1c0e;font-weight:700;padding:6px 14px}
body.fold main{display:none}body.fold #name{display:none}body.fold header{padding:8px 8px 8px 12px;height:100%}body.fold #clock{flex:1}
</style></head><body>
<header><span id="clock" role="timer">--:--</span><span id="name"></span><button id="fold" type="button" aria-label="${esc(w.fold)}" title="${esc(w.fold)}">–</button><button id="x" type="button" aria-label="${esc(w.close)}" title="${esc(w.close)}">×</button></header>
<main>
<div class="pages"><input id="from" inputmode="numeric" maxlength="5" aria-label="${esc(w.from)}" placeholder="${esc(w.from)}"><span aria-hidden="true">→</span><input id="to" inputmode="numeric" maxlength="5" aria-label="${esc(w.to)}" placeholder="${esc(w.to)}"><span>${esc(w.page)}</span><span id="mark" aria-live="polite"></span></div>
<label for="quote">${esc(w.quote)}</label><textarea id="quote" spellcheck="false" placeholder="${esc(w.quoteHint)}"></textarea>
<label for="sum">${esc(w.sum)}</label><textarea id="sum" spellcheck="false"></textarea>
<label for="think">${esc(w.think)}</label><textarea id="think" spellcheck="false"></textarea>
<footer><span id="st" aria-live="polite"></span><button id="done" type="button">${esc(w.done)}</button></footer>
</main>
<script id="s" type="application/json">${inScript({ s, w, channel: FLOAT_CHANNEL })}</script>
<script>
(function(){
var ipc=require("electron").ipcRenderer,d=JSON.parse(document.getElementById("s").textContent),S=d.s,W=d.w;
var $=function(id){return document.getElementById(id)};
var send=function(m){ipc.send(d.channel,m)};
$("name").textContent=S.title?"《"+S.title+"》":W.noTitle;
["from","to","quote","sum","think"].forEach(function(k){$(k).value=S[k]||""});
var began=Date.now();
function clock(){var left=Math.round(S.left-(Date.now()-began)/1000),a=Math.abs(left),m=Math.floor(a/60),s=a%60;$("clock").textContent=(left<0?"+":"")+(m<10?"0":"")+m+":"+(s<10?"0":"")+s;$("clock").className=left<0?"over":""}
clock();setInterval(clock,500);
function mark(){var a=parseInt($("from").value,10),b=parseInt($("to").value,10),n=a>0&&b>a?b-a:0;$("mark").textContent=n+" / "+S.goal+W.page;$("mark").className=n>=S.goal?"ok":""}
function text(){mark();send({t:"text",from:$("from").value,to:$("to").value,quote:$("quote").value,sum:$("sum").value,think:$("think").value});$("st").textContent=W.saved}
["from","to","quote","sum","think"].forEach(function(k){$(k).addEventListener("input",text);$(k).addEventListener("compositionend",text)});
mark();
$("fold").addEventListener("click",function(){var on=document.body.classList.toggle("fold");$("fold").textContent=on?"+":"–";send({t:"fold",on:on})});
$("x").addEventListener("click",function(){text();send({t:"close"})});
$("done").addEventListener("click",function(){text();send({t:"done"})});
window.addEventListener("beforeunload",function(){send({t:"text",from:$("from").value,to:$("to").value,quote:$("quote").value,sum:$("sum").value,think:$("think").value})});
window.__set=function(n){["from","to","quote","sum","think"].forEach(function(k){if(n[k]!=null&&document.activeElement!==$(k))$(k).value=n[k]});mark()};
send({t:"ready"});
})();
</script></body></html>`;
}

/** What the window may send. Anything else is dropped. */
export type FloatMsg = { t: "ready" } | { t: "text"; from: string; to: string; quote: string; sum: string; think: string } | { t: "fold"; on: boolean } | { t: "close" } | { t: "done" };
export function floatMsg(v: unknown): FloatMsg | null {
	const m = v as Record<string, unknown> | null;
	if (!m || typeof m !== "object") return null;
	const str = (x: unknown, max: number) => (typeof x === "string" ? x.slice(0, max) : "");
	if (m.t === "ready" || m.t === "close" || m.t === "done") return { t: m.t };
	if (m.t === "fold") return { t: "fold", on: m.on === true };
	if (m.t === "text") return { t: "text", from: str(m.from, 5), to: str(m.to, 5), quote: str(m.quote, 60000), sum: str(m.sum, 20000), think: str(m.think, 20000) };
	return null;
}
