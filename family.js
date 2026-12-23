const familyState=document.getElementById("familyState");
const familyPatients=document.getElementById("familyPatients");
let familyUser=null,familyBusy=false,familyTimer=null;
function familyElement(tag,cls,content) {
    const el=document.createElement(tag);
    if(cls)el.className=cls;
    if(content!==undefined)el.textContent=content;
    return el;
}
function familyNumber(value,decimal=0) {
    return value===null||value===undefined||value===""||!Number.isFinite(Number(value))?"—":Number(value).toFixed(decimal);
}
function familyTime(value) {
    const date=new Date(value);
    if(!value||!Number.isFinite(date.getTime()))return "No recorded time";
    return date.toLocaleString("en-GB",{timeZone:"Asia/Yangon",day:"2-digit",month:"short",year:"numeric",hour:"2-digit",minute:"2-digit",second:"2-digit",hour12:true})+" MMT";
}
function familyCard(admission,vital,readingError) {
    const article=familyElement("article","patient");
    const name=admission.patients?.full_name||"Assigned patient";
    const head=familyElement("div","patient-head");
    const avatar=familyElement("span","avatar","✚");avatar.setAttribute("aria-hidden","true");
    const identity=familyElement("div","identity");
    identity.append(familyElement("h2","",name),familyElement("p","","Doctor: "+(admission.doctor_name||"Not recorded")));
    const bed=admission.bed_number==="bed01"?"Bed 01":admission.bed_number==="bed02"?"Bed 02":"Bed not specified";
    head.append(avatar,identity,familyElement("span","bed",bed));
    const body=familyElement("div","patient-body"),heading=familyElement("div","section-heading");
    heading.append(familyElement("h3","","Latest recorded readings"),familyElement("span","",readingError?"Readings unavailable":familyTime(vital?.recorded_at)));
    const metrics=familyElement("div","metrics");
    [["heart","♡","Heart Rate",familyNumber(vital?.heart_rate),"BPM"],["oxygen","◈","Blood Oxygen",familyNumber(vital?.spo2),"% SpO₂"],["temp","♨","Surface Temperature",familyNumber(vital?.surface_temperature,1),"°C"]].forEach(([cls,icon,title,value,unit])=>{
        const card=familyElement("div","metric "+cls);
        card.append(familyElement("div","metric-name",icon+"  "+title),familyElement("div","metric-value",value),familyElement("div","metric-unit",unit));
        metrics.append(card);
    });
    body.append(heading,metrics,familyElement("p","note",readingError?"Unable to retrieve readings. Please contact staff for updates.":!vital?"No readings have been recorded for this admission.":"These are recorded values, which may be outdated or simulated. Contact hospital staff for current information."));
    article.append(head,body);return article;
}
async function familyRefresh() {
    if(!familyUser||familyBusy)return;
    familyBusy=true;
    const userId=familyUser.id;
    try {
        // The family account can only query allowed rows under existing RLS.
        const {data:access,error:accessError}=await db.from("patient_access").select("patient_id").eq("user_id",userId);
        if(familyUser?.id!==userId)return;
        if(accessError)throw accessError;
        const patientIds=[...new Set((access||[]).map(row=>row.patient_id).filter(id=>id!=null))];
        if(!patientIds.length) {
            familyPatients.replaceChildren();familyState.classList.remove("error");familyState.textContent="No patient is assigned to your account. Please contact staff.";return;
        }
        const {data:admissions,error}=await db.from("admissions").select("admission_id,patient_id,bed_number,doctor_name,patients(full_name)").in("patient_id",patientIds).eq("status","Admitted").is("discharged_at",null).order("bed_number");
        if(familyUser?.id!==userId)return;
        if(error)throw error;
        const active=(admissions||[]).filter(row=>patientIds.includes(row.patient_id));
        if(!active.length) {
            familyPatients.replaceChildren();familyState.classList.remove("error");familyState.textContent="No active admission for your assigned patient.";return;
        }
        const cards=await Promise.all(active.map(async admission=>{
            try {
                const {data,error}=await db.from("vital_signs").select("heart_rate,spo2,surface_temperature,recorded_at").eq("admission_id",admission.admission_id).order("recorded_at",{ascending:false}).order("id",{ascending:false}).limit(1).maybeSingle();
                return familyCard(admission,error?null:data,!!error);
            } catch(error){return familyCard(admission,null,true);}
        }));
        if(familyUser?.id!==userId)return;
        familyPatients.replaceChildren(...cards);
        familyState.classList.remove("error");
        familyState.textContent="Checked "+familyTime(new Date().toISOString())+" · refreshes every 5 seconds";
    } catch(error) {
        if(familyUser?.id!==userId)return;
        console.error("Family view update failed",error);
        familyPatients.replaceChildren();familyState.classList.add("error");familyState.textContent="Unable to load patient information. Retrying automatically.";
    } finally {familyBusy=false;}
}
async function initializeFamily() {
    try {
        const user=await careGetUser();
        if(careRole(user)==="signed-out"){location.replace("login.html");return;}
        if(careRole(user)==="nurse"){location.replace("nurse.html");return;}
        if(careRole(user)==="staff"){location.replace("index.html");return;}
        if(careRole(user)!=="family"){familyState.textContent="This account cannot open the family portal.";return;}
        familyUser=user;
        db.auth.onAuthStateChange((event)=>{if(event==="SIGNED_OUT"){clearInterval(familyTimer);familyUser=null;familyPatients.replaceChildren();location.replace("login.html");}});
        await familyRefresh();
        if(familyUser)familyTimer=setInterval(familyRefresh,5000);
    } catch(error){familyState.classList.add("error");familyState.textContent="Unable to verify account. Check your connection and refresh.";}
}
document.getElementById("familySignOut").addEventListener("click",careSignOut);
initializeFamily();
