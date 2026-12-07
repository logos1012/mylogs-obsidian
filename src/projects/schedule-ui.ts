import type { ProjectsHost } from "./actions.ts";
import { tip } from "../ui/tip.ts";
import type { Project } from "./model.ts";
import { missingTaskRefs, type ProjectTask } from "./tasks.ts";
import { renderTaskOutline, type OutlineState } from "./outline-ui.ts";
import { monthDays, weekdayMon0, shiftMonth, weekMondays, todayIsoLocal } from "../desk/model.ts";
import { applySchedule, scheduleSource, scheduleTarget, selectSchedule, selectedSchedule, type ScheduleItem } from "./schedule-dnd.ts";
export interface ScheduleState extends OutlineState { month:string; busy?:boolean; error?:string; select?:(item:ScheduleItem)=>void; calendar?:boolean /** undefined = open (default) */; }
/** `calendarHost`: where the month calendar goes (the workspace side column), else beside the list. */
export function renderProjectSchedule(parent:HTMLElement,host:ProjectsHost,p:Project,tasks:ProjectTask[],state:ScheduleState,refresh:()=>Promise<void>, hubText="", calendarHost?:HTMLElement):void {
 const root=parent.createDiv({cls:"pf-schedule"});
 const calRoot=calendarHost?.createDiv({cls:"pf-schedule pf-schedule-side"});
 const ms:ScheduleItem[]=(p.milestones??[]).map(m=>({kind:"milestone",projectPath:p.path,projectId:p.id,line:m.line,title:m.text,source:p.milestoneSource??"",date:m.due}));
 const ti=(task:ProjectTask):ScheduleItem=>({kind:"task",projectPath:p.path,projectId:p.id,title:task.title,task});
 state.select=item=>{selectSchedule(host,item);state.calendar=true;if(item.kind==="milestone"&&item.date)state.month=item.date.slice(0,7);paint();(calRoot??root).querySelector(".pf-schedule-calendar")?.scrollIntoView({block:"nearest"});(calRoot??root).querySelector<HTMLElement>(".pf-schedule-day")?.focus({preventScroll:true});};
 const button=(el:HTMLElement,text:string,action:()=>void,cls="")=>{const b=el.createEl("button",{text,cls,attr:{type:"button"}});b.disabled=!!state.busy;b.addEventListener("click",e=>{e.stopPropagation();action();});return b;};
 const run=async(action:()=>Promise<void>,clear=false)=>{if(state.busy)return;state.busy=true;state.error="";paint();try{await action();selectSchedule(host,null);}catch(e){state.error=e instanceof Error?e.message:String(e);}finally{state.busy=false;paint();await refresh();}};
 const paint=()=>{
  root.empty();root.toggleClass("is-busy",!!state.busy);calRoot?.empty();
  const head=root.createDiv({cls:"pf-schedule-head"});
  tip(head.createEl("h2",{text:"할 일·일정"}),p.archived?"보관된 프로젝트 · 읽기 전용":"할 일은 □, 마일스톤은 ◆. 항목을 달력 날짜로 끌거나, 항목을 누른 뒤 날짜를 누르면 배정돼요.");
  const selected=selectedSchedule(host),chosen=selected?.projectId===p.id?selected:null;
  // Open by default (2026-10-28); 「달력 접기」 folds it until the view is reopened.
  const calOpen=state.calendar!==false||!!chosen;
  button(head,calOpen?"달력 접기":"달력 펼치기",()=>{state.calendar=!calOpen;if(!state.calendar)selectSchedule(host,null);paint();},"pf-cal-toggle");
  // 「완료 숨김」 (remembered, on by default): done and 놓아줌 rows leave the list; the hub file is not touched.
  const hideDone=host.settings.projectScheduleHideDone!==false;state.hideDone=hideDone;
  const hb=button(head,hideDone?"완료 숨김":"모두 보기",()=>{host.settings.projectScheduleHideDone=!hideDone;void host.saveSettingsQuiet?.();paint();},`pf-done-toggle${hideDone?" is-active":""}`);
  hb.setAttr("aria-pressed",String(hideDone));
  tip(hb,hideDone?"완료하거나 놓아준 할 일을 숨겼어요. 누르면 모두 보여요. 파일은 그대로예요.":"누르면 완료하거나 놓아준 할 일을 숨겨요. 파일은 그대로예요.");
  const bar=root.createDiv({cls:"pf-schedule-selection",attr:{"aria-live":"polite"}});
  if(!chosen)bar.hide();
  bar.createSpan({text:chosen?`${chosen.kind==="milestone"?"◆":"□"} ${chosen.title} — 날짜를 선택하세요`:""});
  if(chosen)button(bar,"선택 취소",()=>{selectSchedule(host,null);paint();});
  if(chosen?.kind==="milestone"&&chosen.date&&!p.archived)button(bar,"날짜 해제",()=>void run(()=>applySchedule(host,chosen,null)));
  const layout=root.createDiv({cls:"pf-schedule-layout"}),list=layout.createDiv({cls:"pf-schedule-list"});
  // 할 일 = one outline written like a note (`./outline-ui.ts`).
  list.createEl("h3",{text:"할 일"});
  for(const title of missingTaskRefs(hubText,tasks))list.createDiv({cls:"pf-ms-error",text:`「${title}」의 달력 원본을 찾지 못했어요. 삭제·보류 여부를 확인해 주세요. 자동으로 다시 만들지 않습니다.`});
  renderTaskOutline(list,host,p,tasks,hubText,state,refresh,it=>state.select?.(it));
  const undated=ms.filter(m=>m.kind==="milestone"&&!m.date);
  if(undated.length){list.createEl("h3",{text:"날짜 미정 마일스톤"});for(const m of undated){const b=button(list,`◆ ${m.title}`,()=>state.select?.(m),"pf-schedule-milestone");if(!p.archived&&!state.busy)scheduleSource(b,host,m);}}
  layout.toggleClass("is-calendar-closed",!calOpen||!!calRoot);
  calRoot?.toggle(calOpen);
  const calendar=(calRoot??layout).createDiv({cls:"pf-schedule-calendar"}),nav=calendar.createDiv({cls:"pf-schedule-nav"});
  if(!calOpen)calendar.hide();
  button(nav,"‹",()=>{state.month=shiftMonth(state.month,-1);paint();}).setAttr("aria-label","이전 달");
  nav.createEl("strong",{text:state.month});button(nav,"오늘",()=>{state.month=todayIsoLocal().slice(0,7);paint();});
  button(nav,"›",()=>{state.month=shiftMonth(state.month,1);paint();}).setAttr("aria-label","다음 달");
  if(chosen)calendar.createDiv({cls:"pf-schedule-chosen",text:`${chosen.kind==="milestone"?"◆":"□"} ${chosen.title} — 날짜 선택`});
  const slots=calendar.createDiv({cls:"pf-schedule-slots"});
  const month=button(slots,"인박스",()=>{});if(!p.archived)scheduleTarget(month,host,{kind:"month",month:state.month},refresh);
  for(const monday of weekMondays(+state.month.slice(0,4),+state.month.slice(5,7)).filter(d=>d.startsWith(state.month))){const b=button(slots,`${monday.slice(5).replace("-","/")} 주`,()=>{});if(!p.archived)scheduleTarget(b,host,{kind:"week",monday},refresh);}
  const grid=calendar.createDiv({cls:"pf-schedule-grid",attr:{"aria-label":`${state.month} 배정 달력`}});
  for(const day of ["월","화","수","목","금","토","일"])grid.createDiv({cls:"pf-schedule-weekday",text:day});
  const days=monthDays(+state.month.slice(0,4),+state.month.slice(5,7));for(let i=0;i<weekdayMon0(days[0]);i++)grid.createDiv({cls:"pf-schedule-blank"});
  for(const date of days){
   const cell=grid.createDiv({cls:`pf-schedule-day${date===todayIsoLocal()?" is-today":""}`,attr:{tabindex:"0",role:"button","aria-label":`${date}에 배정`,"data-date":date}});cell.createSpan({cls:"pf-schedule-daynum",text:String(+date.slice(8))});
   if(!p.archived&&!state.busy)scheduleTarget(cell,host,{kind:"day",date},refresh);
   const entries=[...ms.filter(m=>m.kind==="milestone"&&m.date===date),...tasks.filter(t=>t.date===date).map(ti)];
   // The calendar is for placing dates: each item is a small mark (name on hover), not its text.
   const marks=entries.length?cell.createDiv({cls:"pf-schedule-marks"}):null;
   for(const item of entries){const b=button(marks!,item.kind==="milestone"?"◆":item.task.state==="done"?"✓":"□",()=>{ if(chosen&&!p.archived)void run(()=>applySchedule(host,chosen,{kind:"day",date}));else if(item.kind==="milestone"||item.task.state==="scheduled")state.select?.(item); },`pf-schedule-mark ${item.kind==="milestone"?"is-milestone":item.task.state==="done"?"is-done":"is-task"}`);b.setAttr("title",item.title);b.setAttr("aria-label",item.title);if(!p.archived&&!state.busy&&(item.kind==="milestone"||item.task.state==="scheduled"))scheduleSource(b,host,item);}
  }
  if(state.error)root.createDiv({cls:"pf-ms-error",text:state.error,attr:{role:"alert"}});
 };
 paint();
}
