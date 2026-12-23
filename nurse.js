"use strict";
const n$=id=>document.getElementById(id);
const beds=["bed01","bed02"];
let nurseUser=null,nurseBusy=false,nurseWorking=false,nurseTimer=null,nurseReady=false,nurseGeneration=0;
let nurseChannel=null,nurseRealtimeStatus="CONNECTING",nurseCallEpoch=0;
let nurseCallTimer=null;
let nurseLatestCalls=null,nurseActiveCache=[],nurseRefreshQueued=false,nurseFastPending=0;
const el=(tag,cls,value)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(value!==undefined)e.textContent=String(value);return e;};
const bedLabel=b=>b==="bed01"?"Bed 01":b==="bed02"?"Bed 02":String(b??"Unknown");
function time(v){if(!v)return "—";const d=new Date(v);return Number.isFinite(+d)?d.toLocaleString("en-GB",{timeZone:"Asia/Yangon",day:"2-digit",month:"short",year:"numeric",hour:"2-digit",minute:"2-digit",second:"2-digit",hour12:true})+" MMT":"—";}
function num(v,dp=0){return v===null||v===undefined||v===""||!Number.isFinite(Number(v))?"—":Number(v).toFixed(dp);}
function msg(id,text,cls=""){const e=n$(id);e.hidden=false;e.className="notice"+(cls?" "+cls:"");e.textContent=text;}
function options(id,items,placeholder){const s=n$(id),old=s.value;s.replaceChildren(new Option(placeholder,""),...items.map(([value,label])=>new Option(label,value)));if(items.some(([value])=>String(value)===old))s.value=old;}
function clearWard(){nurseReady=false;nurseCallEpoch++;nurseLatestCalls=null;nurseActiveCache=[];n$("pendingCount").hidden=true;resetHistory();for(const id of ["bedCards","callList","roomDevices","historyList","callHistory","alertList"])n$(id).replaceChildren(el("p","muted","Information unavailable."));options("patient",[],"Choose patient");options("bed",[],"Choose bed");options("discharge",[],"Choose patient");buttons();}
function buttons(){for(const id of ["admitButton","dischargeButton"])n$(id).disabled=!nurseReady||nurseWorking;document.querySelectorAll("[data-nurse-action]").forEach(b=>b.disabled=!nurseReady||nurseWorking||b.dataset.rfidLocked==="1");}
async function read(q){const {data,error}=await q;if(error)throw error;return data;}
function bedCard(b,a,presence,v){
 const card=el("article","bedcard"),head=el("div","bedhead");
 head.append(el("h3","",bedLabel(b)),el("span","pill",a?"Admitted":"No active admission"));card.append(head,el("div","patientname",a?.patients?.full_name||(a?"Assigned patient":"No patient assigned")),el("p","muted","Doctor: "+(a?.doctor_name||"—")));
 card.append(el("p","", "Recorded occupancy: "+(presence?.occupied===true?"Occupied":presence?.occupied===false?"Empty":"Unknown")));
 if(a){const grid=el("div","metrics");for(const [label,value,unit] of [["Heart rate",num(v?.heart_rate),"BPM"],["SpO₂",num(v?.spo2),"%"],["Surface temp.",num(v?.surface_temperature,1),"°C"]]){const m=el("div","metric");m.append(el("small","",label),el("strong","",value),el("small","",unit));grid.append(m);}card.append(grid,el("p","muted",v?"Latest recorded sample: "+time(v.recorded_at):"No recorded sample."),el("p","muted","Readings may be outdated or simulated."));}return card;
}
// The history UI paginates and filters only the latest 20 records fetched for each category.
const histConfig={
 admissions:{root:"historyList",button:"histAdmissions",count:"histAdmissionsCount",title:"Admission records",description:"Admission and discharge records",heads:["Patient","Bed","Status","Admitted","Discharged"],cols:["patient","bed","status","admitted","discharged"],states:["Admitted","Discharged"]},
 calls:{root:"callHistory",button:"histCalls",count:"histCallsCount",title:"Nurse call history",description:"Recorded call and resolution times",heads:["Bed","Call type","Status","Called","Arrived","Resolved"],cols:["bed","type","status","called","arrived","resolved"],states:["Pending","Acknowledged","Resolved"]},
 alerts:{root:"alertList",button:"histAlerts",count:"histAlertsCount",title:"Alert history",description:"Logged alerts may be outdated; not an independent emergency alarm.",heads:["Bed","Alert","Message","Severity","Status","Recorded"],cols:["bed","type","message","severity","status","recorded"],states:["Active","Resolved"]}
};
let histCategory="admissions",histPage=0,histData=null;
const PAGE_SIZE=6;
const norm=x=>String(x??"").toLowerCase();
function statusClass(v){const x=norm(v);return ["admitted","resolved","normal","success"].includes(x)?"good":["pending","acknowledged","warning","medium"].includes(x)?"warn":["active","danger","high","critical","emergency"].includes(x)?"bad":"neutral";}
function invalidDates(r){return (r.admitted&&Number.isFinite(Date.parse(r.admitted))&&Date.parse(r.admitted)>Date.now())||(r.admitted&&r.discharged&&Date.parse(r.discharged)<Date.parse(r.admitted));}
function dateCell(td,v,flag){if(!v||!Number.isFinite(Date.parse(v))){td.textContent="—";return;}const d=new Date(v);td.append(el("span","history-date",d.toLocaleDateString("en-GB",{timeZone:"Asia/Yangon",day:"2-digit",month:"short",year:"numeric"})),el("span","history-time",d.toLocaleTimeString("en-GB",{timeZone:"Asia/Yangon",hour:"2-digit",minute:"2-digit",second:"2-digit",hour12:true})+" MMT"));if(flag)td.append(el("span","history-invalid","Check date"));}
function resetHistory(){histData=null;histPage=0;renderHistory();}
function setHistory(history,calls,alerts){
 histData={
 admissions:history.map(a=>({patient:a.patients?.full_name,bed:a.bed_number,status:a.status,admitted:a.admitted_at,discharged:a.discharged_at})),
 calls:calls.map(a=>({bed:a.bed_number,type:a.call_type,status:a.status==="Pending"&&a.acknowledged_at?"Acknowledged":a.status,called:a.called_at,arrived:a.acknowledged_at,resolved:a.resolved_at})),
 alerts:alerts.map(a=>({bed:a.bed_number,type:a.alert_type,message:a.message,severity:a.severity,status:a.status,recorded:a.triggered_at}))
 };renderHistory();
}
function chooseHistory(category){if(!histConfig[category])return;histCategory=category;histPage=0;n$("historySearch").value="";n$("historyBed").value="";renderHistory();}
function renderHistory(){
 const cfg=histConfig[histCategory];
 Object.entries(histConfig).forEach(([key,other])=>{n$(other.root).hidden=key!==histCategory;n$(other.button).setAttribute("aria-pressed",String(key===histCategory));n$(other.count).textContent=histData?String(histData[key].length):"—";});
 n$("historyTitle").textContent=cfg.title;n$("historySubtitle").textContent=cfg.description;
 const root=n$(cfg.root),stats=n$("historyStats");
 if(!histData){root.replaceChildren(el("p","history-empty","Record information unavailable. Waiting for database."));stats.replaceChildren();n$("historyWarning").hidden=true;n$("historyRange").textContent="No data available";n$("historyPage").textContent="—";n$("historyPrev").disabled=true;n$("historyNext").disabled=true;return;}
 const all=histData[histCategory],q=norm(n$("historySearch").value).trim(),bed=n$("historyBed").value;
 stats.replaceChildren(...cfg.states.map(state=>el("span","history-stat",state+" · "+all.filter(r=>norm(r.status)===norm(state)).length)));
 const rows=all.filter(r=>(!bed||r.bed===bed)&&(!q||Object.values(r).concat(bedLabel(r.bed)).some(v=>norm(v).includes(q))));
 const last=Math.max(0,Math.ceil(rows.length/PAGE_SIZE)-1);histPage=Math.max(0,Math.min(histPage,last));const page=rows.slice(histPage*PAGE_SIZE,(histPage+1)*PAGE_SIZE);
 const invalidCount=histCategory==="admissions"?all.filter(invalidDates).length:0;
 n$("historyWarning").hidden=!invalidCount;n$("historyWarning").textContent=invalidCount?"Check "+invalidCount+" admission record(s) with future or inconsistent dates. Original database values are unchanged.":"";
 if(!page.length){root.replaceChildren(el("p","history-empty",all.length?"No matching records.":"No records found."));}
 else{const t=el("table"),thead=el("thead"),hr=el("tr"),body=el("tbody");cfg.heads.forEach(h=>{const th=el("th","",h);th.scope="col";hr.append(th);});thead.append(hr);
 for(const item of page){const row=el("tr");for(const col of cfg.cols){const td=el("td");const value=item[col];if(col==="bed")td.append(el("span","history-bed",bedLabel(value)));else if(col==="status"||col==="severity"||(col==="type"&&histCategory==="calls"))td.append(el("span","history-status "+statusClass(value),value??"—"));else if(["admitted","discharged","called","arrived","resolved","recorded"].includes(col))dateCell(td,value,col==="admitted"&&invalidDates(item));else td.append(el("span",col==="patient"||col==="type"?"history-cell-primary":"",value??"—"));row.append(td);}body.append(row);}t.append(thead,body);root.replaceChildren(t);}
 n$("historyRange").textContent=rows.length?"Showing "+(histPage*PAGE_SIZE+1)+"–"+Math.min((histPage+1)*PAGE_SIZE,rows.length)+" of "+rows.length+" loaded records":"0 matching loaded records";
 n$("historyPage").textContent=(histPage+1)+" / "+(last+1);n$("historyPrev").disabled=histPage===0;n$("historyNext").disabled=histPage===last;
}
for(const [key,cfg] of Object.entries(histConfig))n$(cfg.button).addEventListener("click",()=>chooseHistory(key));
n$("historySearch").addEventListener("input",()=>{histPage=0;renderHistory();});
n$("historyBed").addEventListener("change",()=>{histPage=0;renderHistory();});
n$("historyPrev").addEventListener("click",()=>{histPage--;renderHistory();});
n$("historyNext").addEventListener("click",()=>{histPage++;renderHistory();});
function actionButton(label,onClick,cls=""){const b=el("button",cls,label);b.type="button";b.dataset.nurseAction="1";b.addEventListener("click",onClick);return b;}
function renderCalls(rows,active){const count=n$("pendingCount");count.textContent=String(rows.length);count.hidden=!rows.length;count.setAttribute("aria-label",rows.length+" pending calls recorded");const list=n$("callList");if(!rows.length){list.replaceChildren(el("p","muted","No pending calls recorded in the database."));return;}list.replaceChildren(...rows.map(c=>{const row=el("div","callrow"),desc=el("div");const p=active.find(a=>a.admission_id===c.admission_id);desc.append(el("strong",c.call_type==="Emergency"?"emergency":"",bedLabel(c.bed_number)+" · "+c.call_type+" call · "+(c.acknowledged_at?"Acknowledged":"Pending")),el("small","muted",(p?.patients?.full_name||"Admission record") +" · "+time(c.called_at)));if(c.acknowledged_at)desc.append(el("small","muted","Arrived: "+time(c.acknowledged_at)));const ack=Boolean(c.acknowledged_at&&c.acknowledged_by);const button=actionButton(ack?"Resolve":"Scan RFID first",()=>{if(ack&&confirm("Confirm that staff attended this exact call before marking it resolved."))action("care_nurse_resolve_call",{p_call_id:c.id},"Call resolved.");});button.dataset.rfidLocked=ack?"0":"1";button.disabled=!ack;row.append(desc,button);return row;}));}
function renderDevices(room){const container=n$("roomDevices");if(!room){container.replaceChildren(el("p","muted","No Bed 01 control record."));return;}container.replaceChildren(...["fan","light"].map(device=>{const state=room[device];const row=el("div","device"),desc=el("div");desc.append(el("strong","",device==="fan"?"Fan":"Light"),el("small","muted","Requested: "+(state===true?"ON":state===false?"OFF":"Unknown")+" · "+time(room.updated_at)));row.append(desc,actionButton(state===true?"Turn off":"Turn on",()=>{if(confirm("Send "+device+" "+(state===true?"OFF":"ON")+" request to the shared room controller?"))action("care_nurse_room_control",{p_device:device,p_state:state!==true},"Room control request saved.");}));return row;}));}
// Fast query for the call list only; do not wait for vitals and other histories.
async function refreshNurseCallsFast(){
 if(!nurseUser)return;
 const uid=nurseUser.id, epoch=++nurseCallEpoch;
 nurseFastPending=epoch;
 try {
  const rows=await read(db.from("nurse_calls")
   .select("id,admission_id,bed_number,call_type,called_at,status,acknowledged_at,acknowledged_by")
   .in("bed_number",beds).eq("status","Pending").order("called_at",{ascending:false}));
  if(nurseUser?.id!==uid||epoch!==nurseCallEpoch)return;
  nurseLatestCalls=rows;
  renderCalls(rows,nurseActiveCache);
  buttons();
  return rows;
 } catch(e) {
  if(nurseUser?.id===uid&&epoch===nurseCallEpoch){
   n$("pendingCount").hidden=true;
   n$("callList").replaceChildren(el("p","muted","Nurse call status unavailable. Retrying automatically."));
   nurseLatestCalls=null;
   console.error("Nurse call refresh failed",e);
  }
 } finally {if(nurseFastPending===epoch)nurseFastPending=0;}
}
function requestNurseFullRefresh(){
 if(!nurseUser)return;
 if(nurseBusy||nurseWorking){nurseRefreshQueued=true;return;}
 nurseRefreshQueued=false;
 void refresh();
}
function onNurseRealtimeChange(){
 requestNurseFullRefresh();
 void refreshNurseCallsFast();
}
function startNurseRealtime(){
 if(nurseChannel||!nurseUser)return;
 nurseChannel=db.channel("care-nurse-station-calls")
  .on("postgres_changes",{event:"*",schema:"public",table:"nurse_calls"},onNurseRealtimeChange)
  .subscribe(status=>{
   nurseRealtimeStatus=status;
   console.log("Nurse Station Realtime:",status);
   if(status==="SUBSCRIBED")onNurseRealtimeChange();
  });
}
function stopNurseRealtime(){
 clearInterval(nurseCallTimer);nurseCallTimer=null;
 nurseCallEpoch++;
 if(nurseChannel){db.removeChannel(nurseChannel);nurseChannel=null;}
}
async function refresh(){
 if(!nurseUser||nurseBusy||nurseWorking)return;
 const uid=nurseUser.id,generation=nurseGeneration,callEpoch=nurseCallEpoch;nurseBusy=true;
 try{
 const [patients,ongoing,presence,calls,room,history,callHistory,alerts]=await Promise.all([
  read(db.from("patients").select("patient_id,full_name").order("full_name")),
  read(db.from("admissions").select("admission_id,patient_id,bed_number,doctor_name,status,discharged_at,patients(full_name)").in("bed_number",beds).is("discharged_at",null)),
  read(db.from("bed_status").select("bed_number,occupied").in("bed_number",beds)),
  read(db.from("nurse_calls").select("id,admission_id,bed_number,call_type,called_at,status,acknowledged_at,acknowledged_by").in("bed_number",beds).eq("status","Pending").order("called_at",{ascending:false})),
  read(db.from("room_controls").select("bed_number,fan,light,updated_at").eq("bed_number","bed01").maybeSingle()),
  read(db.from("admissions").select("bed_number,status,admitted_at,discharged_at,patients(full_name)").in("bed_number",beds).order("admitted_at",{ascending:false}).limit(20)),
  read(db.from("nurse_calls").select("bed_number,call_type,status,called_at,resolved_at,acknowledged_at").in("bed_number",beds).order("called_at",{ascending:false}).limit(20)),
  read(db.from("alert_history").select("bed_number,alert_type,message,severity,status,triggered_at").in("bed_number",beds).order("triggered_at",{ascending:false}).limit(20))
 ]);
 const active=ongoing.filter(a=>a.status==="Admitted");
 const readings=await Promise.all(beds.map(b=>{const a=active.find(a=>a.bed_number===b);return a?read(db.from("vital_signs").select("heart_rate,spo2,surface_temperature,recorded_at").eq("admission_id",a.admission_id).order("recorded_at",{ascending:false}).order("id",{ascending:false}).limit(1).maybeSingle()):null;}));
 if(nurseUser?.id!==uid||nurseWorking||generation!==nurseGeneration)return;
 n$("bedCards").replaceChildren(...beds.map((b,i)=>bedCard(b,active.find(a=>a.bed_number===b),presence.find(p=>p.bed_number===b),readings[i])));
 nurseActiveCache=active;
 if(callEpoch===nurseCallEpoch&&!nurseFastPending)nurseLatestCalls=calls;
 if(nurseLatestCalls!==null)renderCalls(nurseLatestCalls,active);
 renderDevices(room);
 options("patient",patients.filter(p=>!ongoing.some(a=>a.patient_id===p.patient_id)).map(p=>[p.patient_id,p.full_name]),"Choose patient");
 options("bed",beds.filter(b=>!ongoing.some(a=>a.bed_number===b)&&presence.some(p=>p.bed_number===b&&p.occupied===false)).map(b=>[b,bedLabel(b)]),"Choose bed");
 options("discharge",active.map(a=>[a.admission_id,(a.patients?.full_name||"Assigned patient")+" · "+bedLabel(a.bed_number)]),"Choose patient");
 setHistory(history,callHistory,alerts);
 nurseReady=true;msg("syncStatus","Database checked "+time(new Date())+" · "+(nurseRealtimeStatus==="SUBSCRIBED"?"Realtime connected":"Polling fallback")+" · 2s call backup","success");buttons();
 }catch(e){if(nurseUser?.id!==uid||generation!==nurseGeneration)return;clearWard();msg("syncStatus","Unable to refresh. Controls disabled. Retrying automatically.","error");console.error(e);}finally{nurseBusy=false;if(nurseRefreshQueued&&!nurseWorking){nurseRefreshQueued=false;setTimeout(requestNurseFullRefresh,0);}}
}
async function action(name,args,success){
 if(!nurseUser||nurseWorking||!nurseReady)return false;
 nurseGeneration++;nurseWorking=true;buttons();msg("actionStatus","Saving…");let ok=false;
 try{
  const {data,error}=await db.rpc(name,args);if(error)throw error;
  if(!data)throw Error("No record changed. Refresh and check its status.");
  if(!nurseUser)return false;
  if(name==="care_nurse_resolve_call"){
   const rows=await refreshNurseCallsFast();
   if(!nurseUser)return false;
   if(rows?.some(c=>String(c.id)===String(args.p_call_id))) {
    msg("actionStatus","Call still pending. Check database status.","error");
   } else if(!rows) {
    msg("actionStatus","Update saved. Waiting for status verification.");
    ok=true;
   } else {msg("actionStatus",success,"success");ok=true;}
  }else{msg("actionStatus",success,"success");ok=true;}
 }catch(e){
  if(nurseUser)msg("actionStatus",e?.message||"Unable to save.","error");
 }finally{
  nurseWorking=false;buttons();
  if(nurseUser)requestNurseFullRefresh();
 }
 return ok;
}
n$("admitForm").addEventListener("submit",async e=>{e.preventDefault();const p=n$("patient").value,b=n$("bed").value,d=n$("doctor").value.trim(),r=n$("reason").value.trim();if(!p||!b||!d||!r)return;if(!confirm("Admit "+n$("patient").selectedOptions[0].textContent+" to "+bedLabel(b)+" now?"))return;if(await action("care_nurse_admit",{p_patient_id:p,p_bed_number:b,p_doctor:d,p_reason:r},"Admission saved.")){n$("doctor").value="";n$("reason").value="";}});
n$("dischargeForm").addEventListener("submit",e=>{e.preventDefault();const id=n$("discharge").value;if(!id)return;if(confirm("Record discharge for "+n$("discharge").selectedOptions[0].textContent+"? Confirm the responsible clinician has authorized discharge."))action("care_nurse_discharge",{p_admission_id:id},"Discharge recorded. Patient history retained.");});
n$("signOut").addEventListener("click",careSignOut);
(async()=>{try{const user=await careGetUser(),role=careRole(user);if(role==="signed-out")return location.replace("login.html");if(role==="staff")return location.replace("index.html");if(role==="family")return location.replace("family.html");if(role!=="nurse"){msg("authStatus","This account cannot open the nurse station.","error");return;}nurseUser=user;db.auth.onAuthStateChange((event)=>{if(event==="SIGNED_OUT"){stopNurseRealtime();nurseUser=null;clearInterval(nurseTimer);n$("workspaceNurse").hidden=true;clearWard();location.replace("login.html");}});n$("authStatus").hidden=true;n$("workspaceNurse").hidden=false;startNurseRealtime();await refresh();if(nurseUser){nurseCallTimer=setInterval(()=>{if(!nurseFastPending)void refreshNurseCallsFast();},2000);nurseTimer=setInterval(requestNurseFullRefresh,5000);}}catch(e){msg("authStatus","Unable to verify account. Refresh to retry.","error");}})();
