(() => {
    "use strict";
    const cards = document.getElementById("faCards");
    const status = document.getElementById("faStatus");
    const refreshButton = document.getElementById("faRefresh");
    const accounts = [
        {id:careAccountIds.family[0], email:"family01@example.com", name:"Family 01", bed:"bed01", label:"Bed 01"},
        {id:careAccountIds.family[1], email:"family02@example.com", name:"Family 02", bed:"bed02", label:"Bed 02"}
    ];
    let authorized = false, busy = false, snapshot = null;
    const visible = () => location.hash === "#family-access";
    function node(tag, css, content) {
        const el = document.createElement(tag);
        if(css) el.className = css;
        if(content !== undefined) el.textContent = content;
        return el;
    }
    function message(content, tone="ok") {
        status.textContent = content;
        status.dataset.tone = tone;
    }
    function patientText(id) {
        return snapshot.names.get(id) || "Patient (name unavailable)";
    }
    function patientLine(id) {
        return patientText(id) + " · ID " + id;
    }
    function block(label, value, detail, target=false) {
        const el = node("div", "fa-block"+(target?" fa-target":""));
        el.append(node("span","fa-label",label),node("span","fa-value",value));
        if(detail) el.append(node("small","fa-detail",detail));
        return el;
    }
    function draw() {
        refreshButton.disabled = busy || !authorized;
        cards.replaceChildren();
        if(!authorized || !snapshot) return;
        accounts.forEach(account => {
            const links = snapshot.links.filter(x=>x.user_id===account.id);
            const active = snapshot.admissions.filter(x=>x.bed_number===account.bed);
            const patient = active.length===1 ? active[0].patient_id : null;
            const same = !!patient && links.length===1 && links[0].patient_id===patient;
            const card = node("article","fa-card");
            const header = node("div","fa-card-head");
            const title = node("div");
            title.append(node("h3","",account.name),node("p","",account.email));
            header.append(title,node("span","fa-bed",account.label));
            const body = node("div","fa-card-body");
            const current = block("Currently linked patient",links.length===0?"No patient linked":links.length===1?patientText(links[0].patient_id):links.length+" patients linked",links.map(x=>patientLine(x.patient_id)).join(" • "));
            const target = block("Current admitted patient",patient?patientText(patient):active.length>1?"Multiple active admissions":"No active patient",patient?"ID "+patient:active.length>1?"Correct duplicate admissions before assigning.":"Admit a test patient before assigning.",true);
            const state = node("p","fa-state",same?"Access matches the current patient":links.length?"Review current access before reassigning":"No access assigned");
            state.dataset.state=same?"linked":links.length?"review":"empty";
            body.append(current,target,state);
            const actions=node("div","fa-actions");
            const assign=node("button","fa-assign","Assign current patient");
            assign.type="button";assign.disabled=busy||!patient||same;
            assign.addEventListener("click",()=>change(account,patient,links));
            const remove=node("button","fa-remove","Remove access");
            remove.type="button";remove.disabled=busy||!links.length;
            remove.addEventListener("click",()=>change(account,null,links));
            actions.append(assign,remove);
            card.append(header,body,actions);cards.append(card);
        });
    }
    async function readSnapshot() {
        const [links,admissions] = await Promise.all([
            db.from("patient_access").select("user_id,patient_id,created_at").in("user_id",accounts.map(x=>x.id)),
            db.from("admissions").select("admission_id,patient_id,bed_number").in("bed_number",accounts.map(x=>x.bed)).eq("status","Admitted").is("discharged_at",null)
        ]);
        if(links.error||admissions.error) throw links.error||admissions.error;
        const ids=[...new Set([...links.data,...admissions.data].map(x=>x.patient_id))];
        const names=new Map();
        if(ids.length){
            const result=await db.from("patients").select("patient_id,full_name").in("patient_id",ids);
            if(result.error) throw result.error;
            result.data.forEach(x=>names.set(x.patient_id,x.full_name));
        }
        return {links:links.data,admissions:admissions.data,names};
    }
    async function refresh(success) {
        if(!authorized||busy||!visible()) return;
        busy=true;snapshot=null;draw();message("Loading family access…");
        try {
            const result=await readSnapshot();
            if(!authorized)return;
            snapshot=result;
            message((success?success+" · ":"")+"Checked "+new Date().toLocaleString("en-GB",{timeZone:"Asia/Yangon"})+" MMT");
        } catch(error) {
            console.error("Family access refresh",error);
            if(authorized)message((success?success+" Refresh failed. ":"Unable to load access. ")+"Check your connection and try Refresh.","error");
        } finally {busy=false;draw();}
    }
    async function change(account,patient,oldLinks) {
        if(!authorized||busy||!visible()||!snapshot)return;
        const old=oldLinks.length?oldLinks.map(x=>patientLine(x.patient_id)).join("\n"):"No linked patient";
        const prompt=patient?
            "DEMO ONLY — Assign "+account.email+" to:\n"+patientLine(patient)+"\n\nPrevious access:\n"+old+"\n\nExisting sessions may see the new test patient. Continue?":
            "Remove all patient access for "+account.email+"?\n\n"+old+"\n\nThis does not delete patient records.";
        if(!confirm(prompt))return;
        busy=true;draw();message("Checking and saving access…");
        let success;
        try {
            if(careRole(await careGetUser())!=="staff"||!authorized)throw Error("Admin session required");
            const fresh=await readSnapshot();
            if(!authorized||!visible())throw Error("Page or session changed");
            const oldIds=oldLinks.map(x=>x.patient_id).sort().join(",");
            const newIds=fresh.links.filter(x=>x.user_id===account.id).map(x=>x.patient_id).sort().join(",");
            const active=fresh.admissions.filter(x=>x.bed_number===account.bed);
            const previousActive=snapshot.admissions.filter(x=>x.bed_number===account.bed);
            if(oldIds!==newIds || (patient && (active.length!==1 || active[0].patient_id!==patient || previousActive.length!==1 || active[0].admission_id!==previousActive[0].admission_id))) {
                snapshot=fresh;message("Access or admission changed. Review the updated details before trying again.","error");return;
            }
            const result=await db.rpc("care_admin_assign_demo_family",{p_user_id:account.id,p_patient_id:patient});
            if(result.error||result.data!==true)throw result.error||Error("Assignment not confirmed");
            success=patient?"Demo family access assigned":"Demo family access removed";
            snapshot=null;
        } catch(error) {
            console.error("Family access change",error);
            snapshot=null;
            if(authorized)message("Change not confirmed. Refresh to verify the current access before retrying.","error");
        } finally {busy=false;draw();}
        if(success&&authorized&&visible())await refresh(success);
    }
    refreshButton.addEventListener("click",()=>refresh());
    window.addEventListener("care:route",event=>{if(event.detail==="family-access")refresh();else{snapshot=null;draw();}});
    db.auth.onAuthStateChange((_event,session)=>{
        if(careRole(session?.user)!=="staff"){authorized=false;snapshot=null;draw();message("Admin sign-in required.","error");}
    });
    (async()=>{
        try {
            authorized=careRole(await careGetUser())==="staff";
            if(!authorized){message("Admin sign-in required.","error");return;}
            draw();
            if(visible())await refresh();
        } catch(error){message("Could not verify admin account. Reload to retry.","error");}
    })();
})();
