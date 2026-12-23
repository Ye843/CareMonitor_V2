async function initializeDashboard() {
    try {
        const { data, error } = await db.auth.getUser();

        if (error || !data.user) {
            window.location.replace("login.html");
            return;
        }

        document.getElementById("workspace").hidden = false;

        document.getElementById(
            "connectionStatus"
        ).textContent = "Authenticated";
        startAdminNurseRealtime();

    } catch (error) {
        alert("Connection error: " + error.message);
    }
}

document.getElementById("logoutBtn").addEventListener("click",careSignOut);
db.auth.onAuthStateChange((event) => {
    if (event === "SIGNED_OUT") {
        stopAdminNurseRealtime();
        document.getElementById("workspace").hidden = true;
        document.querySelector(".sidebar").hidden = true;
        location.replace("login.html");
    }
});

initializeDashboard();
// Patient Registration

const patientForm = document.getElementById("patientForm");

patientForm.addEventListener("submit", async (event) => {
    event.preventDefault();

    const fields = patientForm.querySelectorAll(
        "input, select, textarea"
    );

    const patient = {
        full_name: fields[0].value.trim(),
        age: fields[1].value === ""
            ? null : Number(fields[1].value),
        gender: fields[2].value,
        blood_group: fields[3].value,
        phone: fields[4].value.trim(),
        emergency_contact: fields[5].value.trim(),
        address: fields[6].value.trim()
    };

    const button = patientForm.querySelector("button");

    button.disabled = true;
    button.textContent = "Registering...";

    try {
        const { error } = await db
            .from("patients")
            .insert([patient]);

        if (error) {
            throw error;
        }

        alert("Patient registered successfully!");

        patientForm.reset();

    } catch (error) {
        alert("Registration failed: " + error.message);

    } finally {
        button.disabled = false;
        button.textContent = "+ Register Patient";
    }
});
// Load registered patients
async function loadPatients() {

    const patientSelect =
        document.getElementById("patientSelect");

    const patientInfo =
        document.getElementById("patientInfo");

    const { data, error } = await db
        .from("patients")
        .select("patient_id, full_name, age, gender, blood_group")
        .order("full_name");

    if (error) {
        alert("Load patients error: " + error.message);
        return;
    }

    patientSelect.innerHTML =
        '<option value="">Select Patient</option>';

    data.forEach(patient => {

        const option = document.createElement("option");

        option.value = patient.patient_id;
        option.textContent = patient.full_name;

        patientSelect.appendChild(option);
    });

    patientSelect.onchange = function () {

        const patient = data.find(
            p => p.patient_id === patientSelect.value
        );

        patientInfo.replaceChildren();
        const profile = document.createElement("div");
        profile.className = patient ? "premium-identity" : "premium-empty";
        const avatar = document.createElement("span");
        avatar.className = "premium-avatar";
        avatar.setAttribute("aria-hidden", "true");
        avatar.textContent = patient ? (String(patient.full_name || "").trim().split(/\s+/).slice(0,2).map(word => Array.from(word)[0] || "").join("").toUpperCase() || "+") : "+";
        const identity = document.createElement("div");
        const name = document.createElement("strong");
        name.textContent = patient ? (patient.full_name || "Unknown name") : "No patient selected";
        const subtitle = document.createElement("p");
        subtitle.textContent = patient ? "Registered patient" : "Select a patient to display their information.";
        identity.append(name, subtitle);
        profile.append(avatar, identity);
        patientInfo.append(profile);
        if (!patient) return;
        const metrics = document.createElement("div");
        metrics.className = "premium-metrics";
        for (const [label, value, symbol] of [["Age", patient.age == null ? "--" : patient.age + " years", "AGE"], ["Gender", patient.gender, "GEN"], ["Blood group", patient.blood_group, "ABO"]]) {
            const item = document.createElement("div");
            item.className = "po-field";
            const tag = document.createElement("span");
            tag.className = "premium-tag";
            tag.textContent = symbol;
            const caption = document.createElement("span");
            caption.textContent = label;
            const detail = document.createElement("strong");
            detail.textContent = value ?? "--";
            item.append(tag, caption, detail);
            metrics.append(item);
        }
        patientInfo.append(metrics);
    };
}

loadPatients();
// ==============================
// HOSPITAL ADMISSIONS
// ==============================

// Refresh availability and discharge options together, without resetting form selections.
let admissionOptionsTask = null;
let admissionOptionsAgain = false;
let admissionMutationBusy = false;
const admissionBedHint = document.createElement("small");
admissionBedHint.setAttribute("role","status");
admissionBedHint.style.cssText = "display:block;margin-top:6px;color:#526774;font-size:12px;";
document.getElementById("admissionBed").insertAdjacentElement("afterend",admissionBedHint);

function syncAdmissionSelect(select, placeholder, items) {
    const selected = select.value;
    const desired = [{value:"",text:placeholder}, ...items];
    const existing = Array.from(select.options);
    if (existing.length === desired.length && desired.every((item,i) =>
        existing[i].value === item.value && existing[i].textContent === item.text)) return;
    const options = desired.map(item => {
        const option = document.createElement("option");
        option.value = item.value;
        option.textContent = item.text;
        return option;
    });
    select.replaceChildren(...options);
    select.value = desired.some(item => item.value === selected) ? selected : "";
}

// One rule for the ward cards and admission selector.
function bedAvailability(bed, occupancyRows, openAdmissions) {
    const rows = (occupancyRows || []).filter(row => row.bed_number === bed);
    const occupied = rows.length === 1 && typeof rows[0].occupied === "boolean"
        ? rows[0].occupied : null;
    const assignment = (openAdmissions || []).find(row => row.bed_number === bed);
    const available = !assignment && occupied === false;
    const label = assignment ? (assignment.status === "Admitted" ? "Admitted" : "Assigned")
        : available ? "Available" : occupied === true ? "Unavailable" : "Check sensor";
    const reason = assignment ? "Assigned to a patient"
        : available ? "Available (recorded empty)" : occupied === true ? "Unavailable (recorded occupied)"
        : "Unavailable (occupancy unknown)";
    return { occupied, assignment, available, label, reason };
}

async function readAdmissionOptions() {
    const patientSelect = document.getElementById("admissionPatient");
    const bedSelect = document.getElementById("admissionBed");
    const dischargeSelect = document.getElementById("dischargePatient");
    try {
        const [patients,beds,active] = await Promise.all([
            db.from("patients").select("patient_id,full_name").order("full_name"),
            db.from("bed_status").select("bed_number,occupied").in("bed_number",["bed01","bed02"]),
            db.from("admissions").select("admission_id,bed_number,status,patients(full_name)").is("discharged_at",null)
        ]);
        if (patients.error || beds.error || active.error) throw patients.error || beds.error || active.error;
        if (![patients.data,beds.data,active.data].every(Array.isArray)) throw new Error("Invalid availability response");
        const availability = ["bed01","bed02"].map(bed => ({
            bed, ...bedAvailability(bed, beds.data, active.data)
        }));
        const available = availability.filter(item => item.available).map(item => item.bed);
        syncAdmissionSelect(patientSelect,"Select Patient",patients.data.map(patient => ({
            value:patient.patient_id,text:patient.full_name
        })));
        syncAdmissionSelect(bedSelect,"Select Bed",available.map(bed => ({
            value:bed,text:bed
        })));
        syncAdmissionSelect(dischargeSelect,"Select Patient",active.data.filter(row => row.status === "Admitted").map(row => ({
            value:row.admission_id,text:(row.patients?.full_name || "Unknown") + " - " + row.bed_number
        })));
        bedSelect.disabled = available.length === 0;
        admissionBedHint.textContent = availability.map(item =>
            (item.bed === "bed01" ? "Bed 01" : "Bed 02") + ": " + item.reason
        ).join(" · ");
        return true;
    } catch (error) {
        console.error("Admission options refresh failed",error);
        syncAdmissionSelect(bedSelect,"Availability unavailable",[]);
        syncAdmissionSelect(dischargeSelect,"Unable to check admissions",[]);
        bedSelect.disabled = true;
        admissionBedHint.textContent = "Unable to check availability. The page will retry automatically.";
        return false;
    }
}

function loadAdmissionOptions() {
    admissionOptionsAgain = true;
    if (!admissionOptionsTask) {
        admissionOptionsTask = (async () => {
            let result;
            while (admissionOptionsAgain) {
                admissionOptionsAgain = false;
                result = await readAdmissionOptions();
            }
            return result;
        })().finally(() => { admissionOptionsTask = null; });
    }
    return admissionOptionsTask;
}

function admissionRouteOpen() {
    return ["#admissions","#discharge"].includes(location.hash) &&
        !document.getElementById("workspace").hidden;
}
window.addEventListener("care:route", event => {
    if (event.detail === "admissions" && !admissionMutationBusy) loadAdmissionOptions();
});
setInterval(() => {
    if (admissionRouteOpen() && !admissionMutationBusy && !admissionOptionsTask) loadAdmissionOptions();
}, 3000);

async function refreshAfterAdmissionChange() {
    // Update the form and dashboard before showing the completion message.
    const results = await Promise.allSettled([loadAdmissionOptions(),loadBedsOverview()]);
    // History failures should not turn a successful database change into a false failure.
    Promise.allSettled([loadAdmissionRecords(),loadPatientAdmissionHistory(),loadPatientVitalHistory()])
        .then(outcomes => outcomes.forEach(outcome => {
            if (outcome.status === "rejected") console.error("History refresh failed",outcome.reason);
        }));
    return results.every(result => result.status === "fulfilled" && result.value !== false);
}

// Date and time: a normal text box, the native calendar picker, and a Now shortcut.
function setupAdmissionDate() {
    const calendar = document.getElementById("admissionDate");
    const field = calendar.parentElement;
    const calendarLabel = field.querySelector('label[for="admissionDate"]');
    calendarLabel.textContent = "Choose from calendar";

    const manualLabel = document.createElement("label");
    manualLabel.htmlFor = "admissionDateManual";
    manualLabel.textContent = "Admission Date & Time";

    const manual = document.createElement("input");
    manual.type = "text";
    manual.id = "admissionDateManual";
    manual.placeholder = "DD/MM/YYYY HH:mm";
    manual.autocomplete = "off";
    manual.required = true;
    manual.maxLength = 16;
    manual.setAttribute("aria-describedby","admissionDateHelp");

    const now = document.createElement("button");
    now.type = "button";
    now.textContent = "Now";
    now.title = "Use current local date and time";
    now.style.cssText = "width:auto;flex:0 0 auto;min-height:44px;padding:8px 14px;background:#0f766e;color:white;border-radius:9px;font-size:14px;margin:0;";

    const row = document.createElement("div");
    row.style.cssText = "display:flex;gap:8px;align-items:center;min-width:0;";
    manual.style.flex = "1 1 0";
    row.append(manual,now);

    const help = document.createElement("small");
    help.id = "admissionDateHelp";
    help.textContent = "DD/MM/YYYY · 24-hour time · device local time";
    help.style.cssText = "font-size:12px;color:#526774;line-height:1.4;";
    field.insertBefore(manualLabel, calendarLabel);
    field.insertBefore(row, calendarLabel);
    field.insertBefore(help, calendarLabel);

    const pad = value => String(value).padStart(2,"0");
    function nativeValue(date) {
        return String(date.getFullYear()).padStart(4,"0") + "-" +
            pad(date.getMonth()+1) + "-" + pad(date.getDate()) + "T" +
            pad(date.getHours()) + ":" + pad(date.getMinutes());
    }
    function manualValue(value) {
        const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
        return match ? match[3]+"/"+match[2]+"/"+match[1]+" "+match[4]+":"+match[5] : "";
    }
    function fromManual(value) {
        const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2})$/.exec(value.trim());
        if (!match) return "";
        const [,d,m,y,h,min] = match;
        const year=Number(y),month=Number(m),day=Number(d),hour=Number(h),minute=Number(min);
        if (year<1000 || month<1 || month>12 || day<1 || day>31 || hour>23 || minute>59) return "";
        const date = new Date(year,month-1,day,hour,minute);
        if (date.getFullYear()!==year || date.getMonth()+1!==month || date.getDate()!==day ||
            date.getHours()!==hour || date.getMinutes()!==minute) return "";
        return nativeValue(date);
    }
    const originalHelp = help.textContent;
    function setValid(valid) {
        manual.setCustomValidity(valid ? "" : "Enter a valid date and time in DD/MM/YYYY HH:mm format.");
        help.style.color = valid ? "#526774" : "#b42318";
        help.textContent = valid ? originalHelp : "Enter a valid date and time, e.g. 18/12/2026 11:50.";
    }
    function syncManual() {
        calendar.value = fromManual(manual.value);
        setValid(!!calendar.value);
    }
    function syncCalendar() {
        manual.value = manualValue(calendar.value);
        setValid(!!manual.value);
    }
    function setNow() {
        calendar.value = nativeValue(new Date());
        syncCalendar();
    }
    manual.addEventListener("input", syncManual);
    manual.addEventListener("blur", () => {
        if (calendar.value) manual.value = manualValue(calendar.value);
    });
    calendar.addEventListener("input", syncCalendar);
    calendar.addEventListener("change", syncCalendar);
    now.addEventListener("click", setNow);
    if (calendar.value) syncCalendar(); else setNow();
    document.getElementById("admissionForm").addEventListener("reset", () => setTimeout(setNow,0));
    return {setNow};
}
const admissionDateControl = setupAdmissionDate();

// Admission Form

document.getElementById("admissionForm")
.addEventListener("submit", async function (event) {

    event.preventDefault();

    const button = document.getElementById("admitBtn");

    if (admissionMutationBusy) return;
    admissionMutationBusy = true;
    button.disabled = true;
    button.textContent = "Admitting...";

    try {

        const patientId =
            document.getElementById("admissionPatient").value;

        const bedNumber =
            document.getElementById("admissionBed").value;

        const doctorName =
            document.getElementById("doctorName").value;

        const reason =
            document.getElementById("admissionReason").value;

        const date =
            document.getElementById("admissionDate").value;

        if (!patientId || !["bed01","bed02"].includes(bedNumber)) {
            throw new Error("Select a patient and an available bed.");
        }
        const {data: physical,error: physicalError} = await db.from("bed_status")
            .select("bed_number,occupied").eq("bed_number",bedNumber);
        if (physicalError) throw physicalError;
        if (physical.length !== 1 || physical[0].occupied !== false) {
            throw new Error("This bed is not recorded empty. Check the bed before admitting.");
        }

        const { data: existing, error: checkError } =
            await db.from("admissions")
            .select("admission_id")
            .eq("bed_number", bedNumber)
            .is("discharged_at", null);

        if (checkError) throw checkError;

        if (existing.length > 0) {
            throw new Error("This bed is already assigned.");
        }

        const { error } = await db
            .from("admissions")
            .insert({

                admission_id: crypto.randomUUID(),
                patient_id: patientId,
                bed_number: bedNumber,
                doctor_name: doctorName,
                admission_reason: reason,
                admitted_at: new Date(date).toISOString(),
                status: "Admitted"

            });

        if (error) throw error;

        this.reset();
        admissionDateControl.setNow();
        const updated = await refreshAfterAdmissionChange();
        alert(updated ? "Patient admitted successfully!" : "Patient admitted. View refresh pending; retrying automatically.");


    } catch (error) {

        alert("Admission error: " + error.message);

    } finally {

        admissionMutationBusy = false;
        button.disabled = false;
        button.textContent = "+ Admit Patient";
    }
});


// Load Admission Records

let admissionPage = 0;
let admissionRequest = 0;
async function loadAdmissionRecords() {
    const request = ++admissionRequest;
    const container = document.getElementById("admissionRecords");
    const size = 8;
    const countStatus = status => db.from("admissions").select("admission_id", {count:"exact", head:true}).eq("status", status);
    const [result, admitted, discharged] = await Promise.all([
        db.from("admissions").select("admission_id,bed_number,doctor_name,admission_reason,admitted_at,discharged_at,status,patients(full_name)", {count:"exact"}).order("admitted_at", {ascending:false}).order("admission_id").range(admissionPage*size, admissionPage*size+size-1),
        countStatus("Admitted"), countStatus("Discharged")
    ]);
    if (request !== admissionRequest) return;
    if (result.error) { container.textContent = result.error.message; return; }
    const pages = Math.max(1, Math.ceil((result.count ?? 0)/size));
    if (admissionPage >= pages) { admissionPage = pages-1; return loadAdmissionRecords(); }
    const make = (tag, cls, text) => { const el = document.createElement(tag); if(cls) el.className=cls; if(text!==undefined) el.textContent=text; return el; };
    const root = make("div", "adm-compact");
    const summary = make("div", "adm-summary");
    for (const [label,value] of [["Total Records",result.count],["Admitted",admitted.error?null:admitted.count],["Discharged",discharged.error?null:discharged.count]]) {
        const tile=make("div","adm-tile"); tile.append(make("span","",label),make("strong","",value??"--")); summary.append(tile);
    }
    const wrap=make("div","adm-scroll"), table=make("table","adm-table");
    const header=table.createTHead().insertRow();
    for(const label of ["Patient","Bed","Doctor","Reason","Admitted","Discharged","Status"]) header.append(make("th","",label));
    const body=table.createTBody();
    for(const r of result.data??[]) {
        const row=body.insertRow();
        const values=[r.patients?.full_name??"Unknown Patient",r.bed_number,r.doctor_name,r.admission_reason,formatMyanmarTime(r.admitted_at),formatMyanmarTime(r.discharged_at)];
        for(const v of values) row.insertCell().textContent=v??"--";
        row.insertCell().append(make("span","adm-status "+(r.status==="Admitted"?"adm-active":"adm-other"),r.status??"Unknown"));
    }
    wrap.append(table);
    const pager=make("div","adm-pager"), prev=make("button","","Previous"), next=make("button","","Next");
    prev.type=next.type="button"; prev.disabled=admissionPage===0; next.disabled=admissionPage>=pages-1;
    prev.onclick=()=>{if(admissionPage>0){admissionPage--;loadAdmissionRecords();}};
    next.onclick=()=>{if(admissionPage<pages-1){admissionPage++;loadAdmissionRecords();}};
    pager.append(prev,make("span","",`Page ${admissionPage+1} of ${pages}`),next);
    root.append(summary,wrap); if(!result.data?.length) root.append(make("p","","No admission records")); root.append(pager);
    container.replaceChildren(root);
}

loadAdmissionOptions();
loadAdmissionRecords();
loadBedsOverview();
document.getElementById("dischargeForm")
    .addEventListener("submit", async (e) => {

        e.preventDefault();

        const admissionId =
            document.getElementById("dischargePatient").value;

        const button =
            document.getElementById("dischargeBtn");

        if (!admissionId || admissionMutationBusy) return;

        const selectedLabel = document.getElementById("dischargePatient").selectedOptions[0]?.textContent || "this patient";
        if (!confirm("Discharge " + selectedLabel + "?")) return;

        admissionMutationBusy = true;
        button.disabled = true;
        button.textContent = "Discharging...";

        try {

            const { data, error } = await db
                .from("admissions")
                .update({
                    status: "Discharged",
                    discharged_at: new Date().toISOString()
                })
                .eq("admission_id", admissionId)
                .eq("status", "Admitted")
                .is("discharged_at", null)
                .select("admission_id");
console.log("Admission ID:", admissionId);
console.log("Update Data:", data);
console.log("Update Error:", error);
            if (error) throw error;

            if (!data.length) {
                throw new Error("No admission updated.");
            }

            const updated = await refreshAfterAdmissionChange();
            alert(updated ? "Patient discharged successfully!" : "Patient discharged. View refresh pending; retrying automatically.");


        } catch (error) {

            alert("Error: " + error.message);

        } finally {

            admissionMutationBusy = false;
            button.disabled = false;
            button.textContent = "Discharge Patient";

        }

    });

// Live Environment Monitoring

async function loadEnvironmentData() {

    const { data, error } = await db
        .from("environment")
        .select("room_temperature, humidity")
        .eq("bed_number", "bed01")
        .order("recorded_at", { ascending: false })
        .limit(1)
        .maybeSingle();

    if (error) {
        console.error("Environment Error:", error);
        return;
    }

    if (data) {
        document.getElementById("roomTemp").textContent =
            Number(data.room_temperature).toFixed(1);

        document.getElementById("humidity").textContent =
            Number(data.humidity).toFixed(1);
    }
}

// First Load
loadEnvironmentData();

// Refresh every 5 seconds
setInterval(loadEnvironmentData, 2000);
setInterval(loadBedsOverview, 5000);
// ==========================
// Bed Status Monitoring
// ==========================

function renderBedOccupancy(bed, occupied) {
    const status = occupied === true ? "Occupied" : occupied === false ? "Empty" : "Unknown";
    const color = occupied === true ? "#dc2626" : occupied === false ? "#16a34a" : "#64748b";
    const element = document.getElementById(bed + "Occupancy");
    if (element) {
        element.textContent = "Recorded occupancy: " + status;
        element.style.color = color;
    }
    const statusCard = document.getElementById(bed === "bed01" ? "bedStatus" : "bedStatus02");
    if (statusCard) {
        statusCard.textContent = status;
        statusCard.style.color = color;
    }
}

loadVitalSigns();
setInterval(loadVitalSigns, 2000);
// Nurse Call Monitoring
let adminPendingCalls = null;
const adminResolveBusy = new Set();
const hasRFIDAck = call => Boolean(call.acknowledged_at && call.acknowledged_by);
function syncResolveButtons() {
    for (const bed of ["bed01","bed02"]) {
        const calls = adminPendingCalls?.filter(c => c.bed_number === bed) ?? [];
        const normal = calls.some(hasRFIDAck);
        const unacked = calls.some(c => !hasRFIDAck(c));
        const ids = bed === "bed01" ? ["resolveBed01Call","resolveCallBtn"] : ["resolveBed02Call"];
        for (const id of ids) {
            const button = document.getElementById(id);
            if (!button) continue;
            let override = document.getElementById(id + "Override");
            if (!override) {
                override = document.createElement("button");
                override.type = "button";
                override.id = id + "Override";
                override.textContent = "Admin Override";
                override.style.cssText = "margin-top:8px;width:100%;background:#fff7ed;color:#9a3412;border:1px solid #fdba74;border-radius:8px;padding:10px;cursor:pointer";
                button.after(override);
                override.addEventListener("click", () => void resolveBedNurseCall(bed, true));
            }
            button.disabled = adminResolveBusy.has(bed) || !normal;
            if (!button.dataset.resolveLabel) button.dataset.resolveLabel = button.textContent;
            button.textContent = unacked && !normal ? "Scan RFID first" : button.dataset.resolveLabel;
            button.style.opacity = button.disabled ? "0.55" : "1";
            button.title = normal ? "Resolve RFID-acknowledged calls" : unacked ? "Scan nurse RFID card first" : "No acknowledged call";
            override.hidden = !unacked;
            override.style.display = unacked ? "block" : "none";
            override.disabled = adminResolveBusy.has(bed) || !unacked;
        }
    }
}
async function loadNurseCall() {
    const request = (loadNurseCall.request || 0) + 1;
    loadNurseCall.request = request;

    let data = null, error = null;
    try {
        ({ data, error } = await db.from("nurse_calls")
            .select("id, bed_number, call_type, status, acknowledged_at, acknowledged_by")
            .in("bed_number", ["bed01", "bed02"]).eq("status", "Pending"));
    } catch (e) { error = e; }

    if (request !== loadNurseCall.request) return null;
    adminPendingCalls = !error && Array.isArray(data) ? data : null;
    if (error) {
        console.error("Nurse Call Error:", error);
    }

    for (const bed of ["bed01", "bed02"]) {

        let status = "Unknown";
        let color = "#64748b";

        if (!error && data) {

            const calls = data.filter(
                call => call.bed_number === bed
            );

            if (calls.some(
                call => call.call_type === "Emergency"
            )) {
                status = "Emergency!";
                color = "#dc2626";

            } else if (
                calls.length > 0 &&
                calls.every(hasRFIDAck)
            ) {
                status = "Acknowledged";
                color = "#b45309";
            } else if (calls.length > 0) {
                status = "Calling!";
                color = "#dc2626";

            } else {
                status = "Normal";
                color = "#16a34a";
            }
        }

        const element = document.getElementById(
            bed + "NurseCall"
        );

        if (element) {
            element.textContent = "Nurse Call: " + status;
            element.style.color = color;
        }

        if (bed === "bed01") {

            const oldElement =
                document.getElementById("nurseCall");

            if (oldElement) {
                oldElement.textContent = status;
                oldElement.style.color = color;
            }
        }
    }
    syncResolveButtons();
    return adminPendingCalls;
}

// First Load
loadNurseCall();

// Fast fallback for call status; history keeps its 5-second interval.
setInterval(loadNurseCall, 2000);
// Resolve Nurse Call
document.getElementById("resolveCallBtn")?.addEventListener("click", () => {
    void resolveBedNurseCall("bed01");
});
// Myanmar Time Format
function formatMyanmarTime(timestamp) {
    if (!timestamp) return "--";

    return new Date(timestamp).toLocaleString("en-GB", {
        timeZone: "Asia/Yangon",
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hour12: true
    });
}
// Compact Nurse Call History
let ncPage = 0, ncRequest = 0;
const ncSize = 10;
async function loadNurseCallHistory() {
    const request = ++ncRequest;
    const container = document.getElementById("nurseCallHistory");
    const bed = document.getElementById("ncBed").value;
    const statusSelect = document.getElementById("ncStatus");
    if (![...statusSelect.options].some(o => o.value === "Acknowledged")) {
        statusSelect.add(new Option("Acknowledged", "Acknowledged"));
    }
    const status = statusSelect.value;
    let query = db.from("nurse_calls").select("id,bed_number,call_type,status,called_at,resolved_at,acknowledged_at,acknowledged_by,resolution_override_reason,resolution_override_at", {count:"exact"});
    if (bed) query = query.eq("bed_number", bed);
    const byState = (q, state) => state === "Acknowledged"
        ? q.eq("status","Pending").not("acknowledged_at","is",null)
        : state === "Pending" ? q.eq("status","Pending").is("acknowledged_at",null)
        : state ? q.eq("status",state) : q;
    query = byState(query,status);
    const countFor = state => byState(db.from("nurse_calls").select("id",{count:"exact",head:true}),state);
    const [result,pending,acknowledged,resolved,total,nurses] = await Promise.all([
        query.order("called_at",{ascending:false}).order("id",{ascending:false}).range(ncPage*ncSize,ncPage*ncSize+ncSize-1),
        countFor("Pending"),countFor("Acknowledged"),countFor("Resolved"),countFor(""),
        db.from("nurses").select("nurse_id,full_name")
    ]);
    const nurseNames = new Map((nurses.data || []).map(n=>[n.nurse_id,n.full_name]));
    if (request !== ncRequest) return;
    const summary = document.getElementById("ncSummary");
    summary.replaceChildren();
    summary.style.gridTemplateColumns = "repeat(auto-fit, minmax(130px, 1fr))";
    for (const [label,r] of [["Total Calls",total],["Pending",pending],["Resolved",resolved],["Acknowledged",acknowledged]]) {
        const el=document.createElement("div"); const name=document.createElement("span"); name.textContent=label; const value=document.createElement("strong"); value.textContent=r.error?"--":r.count??"--"; el.append(name,value); summary.append(el);
    }
    if (result.error) {container.textContent="History unavailable: "+result.error.message;return;}
    const pages=Math.max(1,Math.ceil((result.count??0)/ncSize));
    if(ncPage>=pages){ncPage=pages-1;return loadNurseCallHistory();}
    const table=document.createElement("table"); table.className="nc-table";
    const head=table.createTHead().insertRow();
    for(const label of ["Bed","Type","Status","Called","Nurse Name","Arrived","Response Time","Resolved","Total Duration","Resolution Method / Reason"]){const th=document.createElement("th");th.textContent=label;head.append(th);}
    const body=table.createTBody();
    for(const r of result.data??[]){
        const row=body.insertRow();
        const seconds=r.resolved_at&&r.called_at?Math.floor((new Date(r.resolved_at)-new Date(r.called_at))/1000):NaN;
        const duration=Number.isFinite(seconds)&&seconds>=0?Math.floor(seconds/60)+" min "+seconds%60+" sec":"--";
        const responseMs = r.acknowledged_at && r.called_at
            ? new Date(r.acknowledged_at) - new Date(r.called_at) : NaN;
        const response = Number.isFinite(responseMs) && responseMs >= 0
            ? (responseMs / 1000).toFixed(1) + " sec" : "--";
        const visibleStatus = r.status==="Pending"&&hasRFIDAck(r)?"Acknowledged":r.status;
        [r.bed_number,r.call_type,visibleStatus,formatMyanmarTime(r.called_at),r.acknowledged_by?(nurseNames.get(r.acknowledged_by)||"Name unavailable"):"--",formatMyanmarTime(r.acknowledged_at),response,formatMyanmarTime(r.resolved_at),duration,r.status!=="Resolved"?"--":r.resolution_override_reason?"Admin Override: "+r.resolution_override_reason:hasRFIDAck(r)?"RFID":"No RFID recorded"].forEach((v,i)=>{const td=row.insertCell();td.textContent=v??"--";if(i===9){td.style.whiteSpace="normal";td.style.minWidth="160px";}if(i===2){td.className=visibleStatus==="Pending"?"nc-pending":visibleStatus==="Resolved"?"nc-resolved":"";if(visibleStatus==="Acknowledged")td.style.color="#b45309";}});
    }
    const wrap=document.createElement("div");wrap.className="nc-scroll";wrap.append(table);
    const pager=document.createElement("div");pager.className="compact-pager";
    const prev=document.createElement("button"),next=document.createElement("button"),info=document.createElement("span");
    prev.type=next.type="button";prev.textContent="Previous";next.textContent="Next";prev.disabled=ncPage===0;next.disabled=ncPage>=pages-1;
    info.textContent=`Page ${ncPage+1} of ${pages} · ${result.count??0} records`;
    prev.onclick=()=>{if(ncPage>0){ncPage--;loadNurseCallHistory();}};next.onclick=()=>{if(ncPage<pages-1){ncPage++;loadNurseCallHistory();}};
    const previousScroll = container.querySelector(".nc-scroll")?.scrollLeft ?? 0;
    pager.append(prev,info,next);container.replaceChildren(wrap,pager);
    wrap.scrollLeft = previousScroll;
    if (nurses.error) {
        const warning = document.createElement("p");
        warning.textContent = "Nurse names unavailable: " + nurses.error.message;
        container.prepend(warning);
    }
    if(!result.data?.length){const empty=document.createElement("p");empty.textContent="No matching nurse calls";container.prepend(empty);}
}
for(const id of ["ncBed","ncStatus"])document.getElementById(id).addEventListener("change",()=>{ncPage=0;loadNurseCallHistory();});
loadNurseCallHistory();
setInterval(loadNurseCallHistory,5000);
// Patient Monitoring History

async function loadMonitoringHistory() {

    const container =
        document.getElementById("monitoringHistory");

    const bedNumber =
        document.getElementById("historyBed").value;

 const patientId =
    document.getElementById("historyPatient").value;

renderMonitoringCharts([]);

if (!patientId) {
    container.textContent =
        "Select a patient to view monitoring history.";
    return;
}

container.textContent = "Loading monitoring history...";

const { data: admissions, error: admissionError } =
    await db
        .from("admissions")
        .select("bed_number, admitted_at, discharged_at")
        .eq("patient_id", patientId)
        .eq("bed_number", bedNumber);

if (admissionError) {
    container.textContent = admissionError.message;
    return;
}

if (!admissions || admissions.length === 0) {
    container.textContent = "No admission records found.";
    return;
}

const timeFilters = admissions.map(record => {

    const endTime =
        record.discharged_at || new Date().toISOString();

    return `and(recorded_at.gte.${record.admitted_at},recorded_at.lte.${endTime})`;

}).join(",");

const { data, error } = await db
    .from("environment")
    .select("*")
    .eq("bed_number", bedNumber)
    .or(timeFilters)
    .order("recorded_at", { ascending: false })
    .limit(50);

if (
    document.getElementById("historyPatient").value !== patientId ||
    document.getElementById("historyBed").value !== bedNumber
) {
    return;
}

    if (error) {
        container.textContent = error.message;
        return;
    }

    if (!data || data.length === 0) {
        container.textContent = "No monitoring records";
        return;
    }
  renderMonitoringCharts(data);
    container.innerHTML = `
        <div class="history-table-wrapper">
            <table class="history-table">
                <thead>
                    <tr>
                        <th>Bed</th>
                        <th>Temperature</th>
                        <th>Humidity</th>
                        <th>Recorded Time</th>
                    </tr>
                </thead>
                <tbody id="monitoringTableBody">
                </tbody>
            </table>
        </div>
    `;

    const tbody =
        document.getElementById("monitoringTableBody");

    data.forEach(record => {

        const row = document.createElement("tr");

        const values = [
            record.bed_number,
            record.room_temperature == null
                ? "--"
                : Number(record.room_temperature).toFixed(1) + " °C",
            record.humidity == null
                ? "--"
                : Number(record.humidity).toFixed(1) + " %",
            formatMyanmarTime(record.recorded_at)
        ];

        values.forEach(value => {
            const td = document.createElement("td");
            td.textContent = value;
            row.appendChild(td);
        });

        tbody.appendChild(row);
    });
}

// Bed Selection
document.getElementById("historyBed")
    .addEventListener("change", loadMonitoringHistory);
// Patient Selection
document.getElementById("historyPatient")
    .addEventListener("change", loadMonitoringHistory);
// First Load
setTimeout(loadMonitoringHistory, 0);

// Automatic Refresh
setInterval(loadMonitoringHistory, 5000);
// =================================
// Environment Monitoring Charts
// =================================

let temperatureGraph = null;
let humidityGraph = null;

function renderMonitoringCharts(records) {

    const rows = [...records].reverse();

    const labels = rows.map(row =>
        new Date(row.recorded_at).toLocaleTimeString(
            "en-GB", {
                timeZone: "Asia/Yangon",
                hour: "2-digit",
                minute: "2-digit",
                second: "2-digit"
            }
        )
    );

    const temperatures = rows.map(row =>
        row.room_temperature
    );

    const humidities = rows.map(row =>
        row.humidity
    );

    if (temperatureGraph) {
        temperatureGraph.destroy();
    }

    if (humidityGraph) {
        humidityGraph.destroy();
    }

    temperatureGraph = new Chart(
        document.getElementById("temperatureChart"), {
            type: "line",
            data: {
                labels: labels,
                datasets: [{
                    label: "Temperature (°C)",
                    data: temperatures,
                    borderColor: "#0d9488",
                    backgroundColor: "rgba(13,148,136,0.1)",
                    fill: true,
                    tension: 0.3,
                    pointRadius: 2
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: true
            }
        }
    );

    humidityGraph = new Chart(
        document.getElementById("humidityChart"), {
            type: "line",
            data: {
                labels: labels,
                datasets: [{
                    label: "Humidity (%)",
                    data: humidities,
                    borderColor: "#0284c7",
                    backgroundColor: "rgba(2,132,199,0.1)",
                    fill: true,
                    tension: 0.3,
                    pointRadius: 2
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: true
            }
        }
    );
}
// ==============================
// Emergency Alert System
// ==============================

// Emergency alert checks — Room 01, Bed 01 & Bed 02.
const alertBeds = ["bed01", "bed02"];
const sharedRoomAlertTypes = new Set(["ESP32 Offline","High Temperature","Low Temperature","High Humidity","Low Humidity"]);
function isSharedRoomAlert(record) {
    return record.bed_number === "bed01" && sharedRoomAlertTypes.has(record.alert_type);
}
let alertPollRunning = false;
function createAlertCard(title,status,detail,type,group) {
    // Inputs are generated locally (numbers or fixed UI text).
    return `<div class="alert-card alert-${type}" data-alert-group="${group}"><h4>${title}</h4><div class="alert-status">${status}</div><p>${detail}</p></div>`;
}
function validAlertNumber(value) {
    return value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value));
}
async function alertRead(query) {
    try { return await query; }
    catch(error) { return {data:null,error}; }
}
async function loadEmergencyAlerts() {
    const summary = document.getElementById("alertSummary");
    const container = document.getElementById("alertList");
    if (!summary || !container || alertPollRunning || document.getElementById("workspace")?.hidden) return;
    alertPollRunning = true;
    let cards = "", attention = 0, storageFailed = false;
    const writes = [];
    const add=(title,status,detail,type,group)=>{
        cards += createAlertCard(title,status,detail,type,group);
        if(type!=="normal"&&type!=="inactive") attention++;
    };
    const save=(bed,title,message,severity,active)=>writes.push([bed,title,message,severity,active]);
    try {
        const [room,calls,admissions] = await Promise.all([
            alertRead(db.from("environment").select("room_temperature, humidity, recorded_at").eq("bed_number","bed01").order("recorded_at",{ascending:false}).limit(1).maybeSingle()),
            alertRead(db.from("nurse_calls").select("bed_number").in("bed_number",alertBeds).eq("call_type","Emergency").eq("status","Pending")),
            alertRead(db.from("admissions").select("admission_id,bed_number").in("bed_number",alertBeds).eq("status","Admitted").is("discharged_at",null))
        ]);

        // One shared DHT22/ESP32 feed: retain bed01 in database for compatibility.
        const age=room.data ? (Date.now()-Date.parse(room.data.recorded_at))/1000 : Infinity;
        const online=!room.error && !!room.data && age>=0 && age<=90;
        const roomChecks=[
            {key:"room_temperature",title:"Room Temperature",unit:" °C",high:32,low:18,highType:"High Temperature",lowType:"Low Temperature"},
            {key:"humidity",title:"Humidity",unit:" %",high:70,low:30,highType:"High Humidity",lowType:"Low Humidity"}
        ];
        for(const check of roomChecks) {
            const value=room.data?.[check.key];
            const valid=online && validAlertNumber(value);
            const warn=valid && (Number(value)>=check.high || Number(value)<=check.low);
            add(check.title,!valid?"Unknown":warn?"Warning":"Normal",valid?Number(value).toFixed(1)+check.unit:"No valid recent room data",!valid||warn?"warning":"normal","room");
            if(valid) {
                save("bed01",check.highType,check.title+" reached configured upper threshold","Warning",Number(value)>=check.high);
                save("bed01",check.lowType,check.title+" reached configured lower threshold","Warning",Number(value)<=check.low);
            }
        }
        add("ESP32 Connection",room.error?"Unknown":online?"Online":"Offline",room.error?"Database read failed":online?"Shared room sensor data received":"No recent data within 90 seconds",room.error?"warning":online?"normal":"danger","room");
        if(!room.error) save("bed01","ESP32 Offline","Shared room sensor feed: no recent data within 90 seconds","Danger",!online);

        // Do not merge calls from different beds. Query failure leaves prior alerts unresolved.
        for(const bed of alertBeds) {
            const group=bed;
            const pending=!calls.error && (calls.data||[]).some(call=>call.bed_number===bed);
            add("Emergency Nurse Call",calls.error?"Unknown":pending?"Emergency!":"Normal",calls.error?"Unable to check nurse calls":pending?"Pending emergency call":"No pending emergency call",calls.error?"warning":pending?"danger":"normal",group);
            if(!calls.error) save(bed,"Emergency Nurse Call","Patient requires immediate assistance","Danger",pending);
        }

        // Existing simulated HR/SpO2 rules are unchanged; never interpret surface temperature as core body temperature.
        const readings=await Promise.all(alertBeds.map(async bed=>{
            if(admissions.error) return {error:admissions.error};
            const ids=(admissions.data||[]).filter(a=>a.bed_number===bed).map(a=>a.admission_id);
            if(ids.length===0) return {empty:true};
            if(ids.length!==1) return {error:new Error("Multiple active admissions")};
            return alertRead(db.from("vital_signs").select("heart_rate,spo2,surface_temperature,recorded_at").eq("admission_id",ids[0]).order("recorded_at",{ascending:false}).limit(1).maybeSingle());
        }));
        alertBeds.forEach((bed,i)=>{
            const reading=readings[i], row=reading.data;
            const checks=[
                {name:"Heart Rate (Demo)",key:"heart_rate",unit:" BPM",warning:v=>v<60||v>100},
                {name:"Blood Oxygen (Demo)",key:"spo2",unit:"%",warning:v=>v<94}
            ];
            for(const check of checks) {
                const value=row?.[check.key],valid=!reading.error&&validAlertNumber(value);
                const warning=valid&&check.warning(Number(value));
                add(check.name,reading.empty?"No patient":!valid?"Unknown":warning?"Warning!":"Normal",reading.empty?"No active admission":reading.error?"Unable to load readings":valid?Number(value)+check.unit:"No recorded demo data",reading.empty?"inactive":!valid||warning?"warning":"normal",bed);
                if(valid) save(bed,check.name,Number(value)+check.unit+" · demo reading","Danger",warning);
                else if(reading.empty) save(bed,check.name,"No active admission","Danger",false);
            }
            const surface=row?.surface_temperature;
            add("Surface Temperature (Demo)",reading.empty?"No patient":validAlertNumber(surface)?"Recorded":"Unknown",reading.empty?"No active admission":validAlertNumber(surface)?Number(surface).toFixed(1)+" °C · display only":"No recorded demo data",reading.empty||validAlertNumber(surface)?"inactive":"warning",bed);
        });

        renderClinicalAlerts(container,cards);
        // Prevent concurrent polling within this page. Writes remain scoped by bed and type.
        const outcomes=await Promise.all(writes.map(args=>syncAlert(...args)));
        storageFailed=outcomes.some(ok=>!ok);
        summary.textContent=(attention ? attention+" check(s) require attention" : "No flagged checks")+" · Demo vital readings are not clinical alarms"+(storageFailed?" · Alert history save failed; retrying":"");
        summary.style.background=attention||storageFailed?"#fef2f2":"#f0fdf4";
        summary.style.color=attention||storageFailed?"#b91c1c":"#166534";
    } catch(error) {
        console.error("Alert update failed:",error);
        summary.textContent="Alert update failed — displayed information may be stale";
        summary.style.background="#fef2f2"; summary.style.color="#b91c1c";
    } finally { alertPollRunning=false; }
}
async function syncAlert(bedNumber,alertType,message,severity,isActive) {
    try {
        if(!alertBeds.includes(bedNumber)) return false;
        const {data,error}=await db.from("alert_history").select("id").eq("bed_number",bedNumber).eq("alert_type",alertType).eq("status","Active");
        if(error) throw error;
        if(isActive && !data?.length) {
            const {error:insertError}=await db.from("alert_history").insert({bed_number:bedNumber,alert_type:alertType,message,severity,status:"Active"});
            if(insertError && insertError.code!=="23505") throw insertError;
        } else if(!isActive && data?.length) {
            const {error:updateError}=await db.from("alert_history").update({status:"Resolved",resolved_at:new Date().toISOString()}).eq("bed_number",bedNumber).eq("alert_type",alertType).eq("status","Active");
            if(updateError) throw updateError;
        }
        return true;
    } catch(error) { console.error("Alert History Sync Error",bedNumber,alertType,error); return false; }
}
// Wait for the existing authenticated workspace to become visible.
setTimeout(loadEmergencyAlerts,1000);
setInterval(loadEmergencyAlerts,5000);
// =============================
// ALERT HISTORY
// =============================

let ahRecords = [], ahPage = 0, ahRequest = 0;
const ahPageSize = 6;
const ahEl = id => document.getElementById(id);
function ahText(value) {
    return value == null || value === "" ? "—" : String(value);
}
function ahDuration(record) {
    const start = Date.parse(record.triggered_at);
    const end = record.resolved_at ? Date.parse(record.resolved_at) : Date.now();
    if (!Number.isFinite(start) || !Number.isFinite(end)) return "—";
    if (record.status === "Resolved" && !record.resolved_at) return "—";
    const seconds = Math.max(0, Math.floor((end-start)/1000));
    const days = Math.floor(seconds/86400), hours = Math.floor(seconds%86400/3600), mins = Math.floor(seconds%3600/60);
    return [days ? days+"d" : "", hours ? hours+"h" : "", mins+"m", seconds%60+"s"].filter(Boolean).join(" ");
}
function ahNode(tag, cls, value) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (value !== undefined) node.textContent = value;
    return node;
}
function renderAlertHistory() {
    const container = ahEl("alertHistoryList");
    if (!container) return;
    ahEl("totalAlerts").textContent = ahRecords.length;
    ahEl("activeAlerts").textContent = ahRecords.filter(r=>r.status==="Active").length;
    ahEl("resolvedAlerts").textContent = ahRecords.filter(r=>r.status==="Resolved").length;
    const term = ahEl("ahSearch").value.trim().toLowerCase();
    const bed = ahEl("ahBed").value, status = ahEl("ahStatus").value;
    const records = ahRecords.filter(r=>
        (!bed || (bed==="room01" ? isSharedRoomAlert(r):r.bed_number===bed&&!isSharedRoomAlert(r))) && (!status || r.status===status) &&
        (!term || [r.alert_type,r.message,r.severity,r.bed_number].some(v=>String(v??"").toLowerCase().includes(term)))
    );
    const pages = Math.max(1, Math.ceil(records.length/ahPageSize));
    ahPage = Math.max(0, Math.min(ahPage,pages-1));
    ahEl("ahResultCount").textContent = records.length+" records";
    ahEl("ahPageInfo").textContent = records.length ? "Showing "+(ahPage*ahPageSize+1)+"–"+Math.min((ahPage+1)*ahPageSize,records.length)+" of "+records.length : "0 records";
    ahEl("ahPrev").disabled = ahPage===0;
    ahEl("ahNext").disabled = ahPage>=pages-1;
    container.replaceChildren();
    if (!records.length) {
        container.append(ahNode("div","ah-empty",ahRecords.length ? "No alerts match these filters." : "No alert records yet."));
        return;
    }
    const table = ahNode("table","ah-table");
    const thead = table.createTHead(), head = thead.insertRow();
    ["Alert / message","Bed","Severity","Status","Triggered / resolved","Duration"].forEach(label=>{
        const th=ahNode("th","",label); th.scope="col"; head.append(th);
    });
    const tbody=table.createTBody();
    records.slice(ahPage*ahPageSize,(ahPage+1)*ahPageSize).forEach(r=>{
        const tr=tbody.insertRow();
        const kind=r.status==="Active"?"active":r.status==="Resolved"?"resolved":"unknown";
        tr.dataset.status=kind;
        const info=tr.insertCell();
        const wrap=ahNode("div","ah-event");
        const icon=ahNode("span","ah-event-icon",kind==="active"?"!":kind==="resolved"?"✓":"?");
        icon.setAttribute("aria-hidden","true");
        const description=ahNode("div","ah-event-copy");
        description.append(ahNode("strong","",ahText(r.alert_type)),ahNode("small","",ahText(r.message)));
        wrap.append(icon,description); info.append(wrap);
        const bedCell=tr.insertCell();
        bedCell.append(ahNode("span","ah-bed",isSharedRoomAlert(r)?"Room 01":r.bed_number==="bed01"?"Bed 01":r.bed_number==="bed02"?"Bed 02":ahText(r.bed_number)));
        const sev=String(r.severity??"").toLowerCase();
        const sevTone=["danger","critical","high"].includes(sev)?"danger":["warning","medium"].includes(sev)?"warning":"neutral";
        tr.insertCell().append(ahNode("span","ah-pill ah-"+sevTone,ahText(r.severity)));
        tr.insertCell().append(ahNode("span","ah-pill ah-"+kind,ahText(r.status)));
        const time=tr.insertCell(); time.className="ah-time";
        time.append(ahNode("strong","",formatMyanmarTime(r.triggered_at)),ahNode("small","",r.resolved_at?"Resolved: "+formatMyanmarTime(r.resolved_at):"Resolved: —"));
        tr.insertCell().append(ahNode("span","ah-duration-value",ahDuration(r)));
    });
    container.append(table);
}
async function loadAlertHistory() {
    if (!ahEl("alertHistoryList")) return;
    const request=++ahRequest;
    try {
        const {data,error}=await db.from("alert_history").select("*").order("triggered_at",{ascending:false});
        if (request!==ahRequest) return;
        if (error) throw error;
        ahRecords=data||[];
        renderAlertHistory();
        ahEl("ahSync").textContent="Updated "+formatMyanmarTime(new Date().toISOString());
        ahEl("ahSync").classList.remove("ah-error");
    } catch(error) {
        if(request!==ahRequest) return;
        console.error("Alert History Error:",error);
        ahEl("ahSync").textContent="Update failed · retrying";
        ahEl("ahSync").classList.add("ah-error");
        if (!ahRecords.length) ahEl("alertHistoryList").textContent="Unable to load alert records.";
    }
}
["ahSearch","ahBed","ahStatus"].forEach(id => ahEl(id)?.addEventListener(id==="ahSearch"?"input":"change",()=>{
    ahPage=0; renderAlertHistory();
}));
ahEl("ahPrev")?.addEventListener("click",()=>{ahPage--;renderAlertHistory();});
ahEl("ahNext")?.addEventListener("click",()=>{ahPage++;renderAlertHistory();});
// First Load
loadAlertHistory();

// Automatic Refresh
setInterval(loadAlertHistory, 5000);
// =============================
// RFID Attendance Records
// =============================

// Remove the legacy test panel from the existing HTML; RFID records are read-only here.
document.querySelector("#rfid .rfid-test-controls")?.remove();

async function loadRFIDRecords() {
  const section = document.getElementById("rfid");
  const box = document.getElementById("rfidRecords");
  const bed = document.getElementById("rfidBed");
  if (!section || !box || !bed) return;

  const state = loadRFIDRecords.state ||= {
    rows: [], page: 0, request: 0, bed: "", error: ""
  };
  const make = (tag, cls, value) => {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (value !== undefined) el.textContent = value;
    return el;
  };
  const bedName = b => b === "bed01" ? "Bed 01" : b === "bed02" ? "Bed 02" : b || "—";

  if (!document.getElementById("rfidSearch")) {
    const css = make("style");
    css.textContent = `
      #rfid .rfid-summary {gap:14px;margin:20px 0}
      #rfid .rfid-summary-card {text-align:left;padding:18px 22px;
        border:1px solid #d8e9e6;border-radius:14px;background:#f4fbfa}
      #rfid .rfid-summary-card p {font-size:13px;margin:0 0 8px}
      #rfid .rfid-summary-card h2 {font-size:32px;color:#0f766e;margin:0}
      #rfid .rf-toolbar {display:flex;gap:12px;align-items:end;flex-wrap:wrap;margin:18px 0}
      #rfid .rf-field {flex:1;min-width:170px}
      #rfid .rf-field label {font-size:13px;margin:0 0 6px}
      #rfid #rfidBed,#rfid #rfidSearch {box-sizing:border-box;width:100%;max-width:none;
        border:1px solid #cddeda;border-radius:10px;padding:11px 14px;margin:0;
        background:white;color:#334155;font:inherit}
      #rfidRecords {display:block;max-height:none;overflow:visible}
      #rfid .rf-table-wrap {overflow-x:auto;border:1px solid #dce7e5;border-radius:13px}
      #rfid .rf-table {width:100%;min-width:760px;border-collapse:collapse;font-size:13px}
      #rfid .rf-table th {text-align:left;padding:13px 16px;color:#0f766e;
        background:#eaf5f2;font-size:12px;white-space:nowrap}
      #rfid .rf-table td {padding:13px 16px;border-bottom:1px solid #edf2f1;
        color:#334155;vertical-align:middle}
      #rfid .rf-table tr:last-child td {border-bottom:none}
      #rfid .rf-table tbody tr:hover {background:#f6fbfa}
      #rfid .rf-name {font-weight:650;color:#134e4a;white-space:nowrap}
      #rfid .rf-pill {display:inline-block;padding:5px 9px;border-radius:7px;
        background:#e1f3ef;color:#0f766e;font-weight:600;white-space:nowrap}
      #rfid .rf-uid {font-family:monospace;color:#334155}
      #rfid .rf-admission {display:block;max-width:130px;overflow-wrap:anywhere;font-size:11px;color:#64748b}
      #rfid .rf-footer {display:flex;justify-content:space-between;align-items:center;
        gap:10px;flex-wrap:wrap;margin-top:14px;color:#64748b;font-size:12px}
      #rfid .rf-footer button {width:auto;margin:0 0 0 6px;padding:8px 12px;
        border:1px solid #cddeda;border-radius:8px;background:white;color:#0f766e;cursor:pointer}
      #rfid .rf-footer button:disabled {opacity:.45;cursor:default}
      #rfid .rf-empty {padding:22px;color:#64748b;text-align:center}
    `;
    document.head.append(css);

    for (const id of ["rfidBed"]) {
      const select = document.getElementById(id);
      if (select && !Array.from(select.options).some(o => o.value === "bed02"))
        select.add(new Option("Bed 02", "bed02"));
    }

    const toolbar = make("div", "rf-toolbar");
    const left = make("div", "rf-field");
    const right = make("div", "rf-field");
    const label = section.querySelector('label[for="rfidBed"]');
    bed.before(toolbar);
    if (label) left.append(label);
    left.append(bed);
    const searchLabel = make("label", "", "Search records");
    searchLabel.htmlFor = "rfidSearch";
    const search = make("input");
    search.id = "rfidSearch";
    search.type = "search";
    search.placeholder = "Nurse name or card UID";
    right.append(searchLabel, search);
    toolbar.append(left, right);
    search.addEventListener("input", () => { state.page = 0; render(); });
  }

  function render() {
    box.replaceChildren();
    if (state.error) {
      box.append(make("p", "rf-empty", state.error));
      return;
    }
    const q = document.getElementById("rfidSearch").value.trim().toLowerCase();
    const rows = state.rows.filter(r =>
      [r.name, bedName(r.bed_number), r.rfid_uid, r.admission_id]
        .some(v => String(v ?? "").toLowerCase().includes(q)));
    const size = 8;
    const pages = Math.max(1, Math.ceil(rows.length / size));
    state.page = Math.max(0, Math.min(state.page, pages - 1));
    const wrap = make("div", "rf-table-wrap");
    const table = make("table", "rf-table");
    const header = table.createTHead().insertRow();
    for (const h of ["Nurse", "Bed", "Card UID", "Scan time (MMT)", "Admission ID", "Status"])
      header.append(make("th", "", h));
    const tbody = table.createTBody();
    for (const r of rows.slice(state.page * size, (state.page + 1) * size)) {
      const tr = tbody.insertRow();
      const values = [r.name, bedName(r.bed_number), r.rfid_uid || "—",
        r.scanned_at ? new Date(r.scanned_at).toLocaleString("en-GB", {
          timeZone: "Asia/Yangon", day: "2-digit", month: "short", year: "numeric",
          hour: "2-digit", minute: "2-digit", second: "2-digit"
        }) : "—", r.admission_id || "—", "Recorded"];
      const classes = ["rf-name", "rf-pill", "rf-uid", "", "rf-admission", "rf-pill"];
      values.forEach((v,i) => tr.insertCell().append(make("span", classes[i], v)));
    }
    wrap.append(table);
    box.append(wrap);
    if (!rows.length) box.append(make("p", "rf-empty", "No matching RFID records."));
    const footer = make("div", "rf-footer");
    footer.append(make("span", "", `${rows.length} matching records · Latest 50 loaded`));
    const nav = make("div");
    const prev = make("button", "", "‹ Previous");
    const next = make("button", "", "Next ›");
    prev.type = next.type = "button";
    prev.disabled = state.page === 0;
    next.disabled = state.page >= pages - 1;
    prev.onclick = () => {state.page--; render();};
    next.onclick = () => {state.page++; render();};
    nav.append(make("span", "", `Page ${state.page + 1} / ${pages}`), prev, next);
    footer.append(nav);
    box.append(footer);
  }

  if (state.bed !== bed.value) {
    state.bed = bed.value;
    state.page = 0;
  }
  const req = ++state.request;
  let query = db.from("rfid_logs").select("*", {count:"exact"})
    .order("scanned_at", {ascending:false}).limit(50);
  if (bed.value !== "all") query = query.eq("bed_number", bed.value);
  try {
    const [logs, nurses] = await Promise.all([
      query, db.from("nurses").select("nurse_id,full_name")
    ]);
    if (req !== state.request) return;
    if (logs.error) throw logs.error;
    if (nurses.error) throw nurses.error;
    const names = new Map(nurses.data.map(n => [n.nurse_id, n.full_name]));
    state.rows = logs.data.map(r => ({...r, name:names.get(r.nurse_id) || "Unknown Nurse"}));
    state.error = "";
    document.getElementById("totalRFIDScans").textContent = logs.count ?? logs.data.length;
    document.getElementById("registeredNurses").textContent = nurses.data.length;
    const countLabel = document.getElementById("totalRFIDScans").previousElementSibling;
    if (countLabel) countLabel.textContent = bed.value === "all" ? "Total scans" : "Scans · " + bedName(bed.value);
  } catch (err) {
    if (req !== state.request) return;
    state.error = "Unable to load RFID records: " + (err.message || "Unknown error");
    state.rows = [];
    document.getElementById("totalRFIDScans").textContent = "—";
    document.getElementById("registeredNurses").textContent = "—";
  }
  render();
}

// Bed Selection

document.getElementById("rfidBed")
    ?.addEventListener("change", loadRFIDRecords);

// First Load

loadRFIDRecords();

// Automatic Refresh

setInterval(loadRFIDRecords, 5000);
// =============================
// ROOM CONTROLS SYSTEM
// =============================

// States are requested commands, never confirmation of physical output.
let rcBusy = false, rcReading = false, rcReady = false, rcGeneration = 0, rcWriteError = "";
const rcElement = id => document.getElementById(id);
function rcSync(state, message) {
    rcElement("rcSync").dataset.sync = state;
    rcElement("controlMessage").textContent = message;
}
function rcButtons() {
    for (const device of ["light", "fan"]) {
        for (const suffix of ["On", "Off"]) {
            rcElement(device + suffix).disabled = !rcReady || rcBusy;
        }
    }
    rcElement("rcRefresh").disabled = rcBusy || rcReading;
}
function rcRender(data) {
    for (const device of ["light", "fan"]) {
        const state = data?.[device] === true ? "on" : data?.[device] === false ? "off" : "unknown";
        rcElement(device + "DeviceCard").dataset.state = state;
        rcElement(device + "Status").textContent = state === "unknown" ? "Unknown" : state.toUpperCase();
        rcElement(device + "On").setAttribute("aria-pressed", String(state === "on"));
        rcElement(device + "Off").setAttribute("aria-pressed", String(state === "off"));
    }
    rcElement("controlUpdatedAt").textContent = "Last command update: " +
        (data?.updated_at && Number.isFinite(Date.parse(data.updated_at))
            ? formatMyanmarTime(data.updated_at) + " MMT" : "—");
}
async function loadRoomControls() {
    if (rcBusy || rcReading) return false;
    const request = ++rcGeneration;
    rcReading = true;
    rcButtons();
    try {
        const {data,error} = await db.from("room_controls")
            .select("light,fan,updated_at").eq("bed_number","bed01").single();
        if (request !== rcGeneration) return false;
        if (error || !data || typeof data.light !== "boolean" || typeof data.fan !== "boolean")
            throw error || new Error("Invalid room control record");
        rcRender(data);
        rcReady = true;
        rcSync(rcWriteError ? "error" : "connected", rcWriteError || "Database synchronized · checks every 5 seconds");
        return true;
    } catch (error) {
        if (request !== rcGeneration) return false;
        console.error("Room Control Error:", error);
        rcReady = false;
        rcRender(null);
        rcSync("error", "Database unavailable · controls disabled");
        return false;
    } finally {
        rcReading = false;
        rcButtons();
    }
}
async function updateRoomDevice(device, value) {
    if (!["light","fan"].includes(device) || typeof value !== "boolean" || !rcReady || rcBusy) return;
    ++rcGeneration;
    rcBusy = true;
    rcWriteError = "";
    rcButtons();
    rcSync("loading", "Saving " + device + " command…");
    try {
        const {data,error} = await db.from("room_controls")
            .update({[device]:value, updated_at:new Date().toISOString()})
            .eq("bed_number","bed01").select("light,fan,updated_at").single();
        if (error || !data || typeof data.light !== "boolean" || typeof data.fan !== "boolean")
            throw error || new Error("No valid updated record");
        rcRender(data);
        rcSync("connected", "Command saved · " + device + " requested " + (value ? "ON" : "OFF"));
    } catch (error) {
        console.error("Room Update Error:",error);
        rcReady = false;
        rcRender(null);
        rcWriteError = "Command not confirmed · check current state before retrying";
        rcSync("error",rcWriteError);
    } finally {
        rcBusy = false;
        rcButtons();
        if (!rcReady) await loadRoomControls();
    }
}
for (const device of ["light","fan"]) {
    rcElement(device + "On").addEventListener("click", () => updateRoomDevice(device,true));
    rcElement(device + "Off").addEventListener("click", () => updateRoomDevice(device,false));
}
rcElement("rcRefresh").addEventListener("click", () => {rcWriteError="";loadRoomControls();});
window.addEventListener("care:route", event => { if (event.detail === "controls") loadRoomControls(); });
loadRoomControls();
setInterval(loadRoomControls,5000);
// =================================
// CREATE NURSE CALL
// =================================

async function createNurseCall(callType) {

    const bedNumber =
        document.getElementById("nurseCallBed").value;

    const message =
        document.getElementById("nurseCallMessage");

    const normalBtn =
        document.getElementById("normalCallBtn");

    const emergencyBtn =
        document.getElementById("emergencyCallBtn");

    normalBtn.disabled = true;
    emergencyBtn.disabled = true;

    message.textContent = "Sending nurse call...";
    message.style.color = "#64748b";

    try {

        // Find current patient admission

        const { data: admission, error: admissionError } =
            await db
                .from("admissions")
                .select("admission_id")
                .eq("bed_number", bedNumber)
                .is("discharged_at", null)
                .maybeSingle();

        if (admissionError) throw admissionError;

        if (!admission) {
            throw new Error(
                "No active patient in this bed."
            );
        }

        // Insert new nurse call

        const { error } = await db
            .from("nurse_calls")
            .insert({
                admission_id: admission.admission_id,
                bed_number: bedNumber,
                call_type: callType,
                status: "Pending",
                called_at: new Date().toISOString(),
                resolved_at: null
            });

        if (error) throw error;

        message.textContent =
            callType + " call sent successfully!";

        message.style.color = "#0d9488";

        // Refresh dashboard and history

        await loadNurseCall();
        await loadNurseCallHistory();

    } catch (error) {

        console.error("Nurse Call Error:", error);

        message.textContent = error.message;
        message.style.color = "#dc2626";

    } finally {

        normalBtn.disabled = false;
        emergencyBtn.disabled = false;

    }
}


// =================================
// NURSE CALL BUTTON EVENTS
// =================================

document.getElementById("normalCallBtn")
    .addEventListener("click", () => {
        createNurseCall("Normal");
    });

document.getElementById("emergencyCallBtn")
    .addEventListener("click", () => {
        createNurseCall("Emergency");
    });
    // =================================
// BED OCCUPANCY TEST CONTROL
// =================================

async function updateBedOccupancy(bed, occupied) {
    if (!["bed01", "bed02"].includes(bed)) return;
    const suffix = bed === "bed01" ? "" : "02";
    const label = bed === "bed01" ? "Bed 01" : "Bed 02";
    if (!confirm("Demo/test data only. Set " + label + " recorded occupancy to " +
        (occupied ? "Occupied" : "Empty") + "? Do not override a live sensor.")) return;
    const message = document.getElementById("bedTestMessage" + suffix);
    const occupiedBtn = document.getElementById("setOccupiedBtn" + suffix);
    const emptyBtn = document.getElementById("setEmptyBtn" + suffix);
    occupiedBtn.disabled = emptyBtn.disabled = true;
    message.textContent = "Updating...";
    message.style.color = "#64748b";
    try {
        const { error } = await db.from("bed_status")
            .update({ occupied, updated_at: new Date().toISOString() })
            .eq("bed_number", bed).select("bed_number").single();
        if (error) throw error;
        message.textContent = (bed === "bed01" ? "Bed 01" : "Bed 02") + (occupied ? " set to Occupied" : " set to Empty");
        message.style.color = "#16a34a";
        const results = await Promise.allSettled([loadBedsOverview(), loadAdmissionOptions()]);
        if (results.some(result => result.status !== "fulfilled" || result.value === false)) {
            message.textContent += " · View refresh pending.";
        }
    } catch (error) {
        message.textContent = error.message;
        message.style.color = "#dc2626";
    } finally {
        occupiedBtn.disabled = emptyBtn.disabled = false;
    }
}
for (const bed of ["bed01", "bed02"]) {
    const suffix = bed === "bed01" ? "" : "02";
    document.getElementById("setOccupiedBtn" + suffix).addEventListener("click", () => updateBedOccupancy(bed, true));
    document.getElementById("setEmptyBtn" + suffix).addEventListener("click", () => updateBedOccupancy(bed, false));
}
// Vital Signs Simulation

async function simulateVitalSigns() {

    const bedNumber =
        document.getElementById("vitalBed").value;

    const heartRate =
        document.getElementById("testHeartRate").valueAsNumber;

    const spo2 =
        document.getElementById("testSpo2").valueAsNumber;

    const bodyTemp =
        document.getElementById("testBodyTemp").valueAsNumber;

    const message =
        document.getElementById("vitalTestMessage");

    try {

        message.textContent = "Saving test data...";
        message.style.color = "#64748b";

        if (
            !Number.isFinite(heartRate) ||
            !Number.isFinite(spo2) ||
            !Number.isFinite(bodyTemp) ||
            heartRate <= 0 ||
            spo2 < 0 ||
            spo2 > 100 ||
            bodyTemp <= 0
        ) {
            throw new Error("Enter valid test values.");
        }

        // Find current patient admission

        const { data: admission, error: admissionError } =
            await db
                .from("admissions")
                .select("admission_id")
                .eq("bed_number", bedNumber)
                .is("discharged_at", null)
                .maybeSingle();

        if (admissionError) throw admissionError;

        if (!admission) {
            throw new Error("No active patient in this bed.");
        }

        // Save Vital Signs

        const { error } = await db
            .from("vital_signs")
            .insert({
                admission_id: admission.admission_id,
                heart_rate: heartRate,
                spo2: spo2,
                surface_temperature: bodyTemp,
                recorded_at: new Date().toISOString()
            });

        if (error) throw error;

        message.textContent =
            "Vital signs test data saved successfully!";

        message.style.color = "#16a34a";

    } catch (error) {

        console.error("Vital Signs Error:", error);

        message.textContent = error.message;
        message.style.color = "#dc2626";

    }

}

document
    .getElementById("simulateVitalBtn")
    .addEventListener("click", simulateVitalSigns);
    async function loadVitalSigns() {
    const heartRate = document.getElementById("heartRate");
    const spo2 = document.getElementById("spo2");
    const bodyTemp = document.getElementById("bodyTemp");

    if (!heartRate || !spo2 || !bodyTemp) return;

    heartRate.textContent = "--";
    spo2.textContent = "--";
    bodyTemp.textContent = "--";

    try {
        const { data: admission, error: admissionError } =
            await db.from("admissions")
                .select("admission_id")
                .eq("bed_number", "bed01")
                .is("discharged_at", null)
                .maybeSingle();

        if (admissionError) throw admissionError;

        if (!admission) return;

        const { data, error } = await db
            .from("vital_signs")
            .select("*")
            .eq("admission_id", admission.admission_id)
            .order("recorded_at", { ascending: false })
            .limit(1)
            .maybeSingle();

        if (error) throw error;

        if (!data) return;

        heartRate.textContent = data.heart_rate ?? "--";
        spo2.textContent = data.spo2 ?? "--";
        bodyTemp.textContent =
    data.surface_temperature != null
        ? Number(data.surface_temperature).toFixed(1)
        : "--";

    } catch (error) {
        console.error("Vital Signs Load Error:", error);
    }
}
// Vital Signs History
async function loadVitalSignsHistory() {
    const container = document.getElementById("vitalSignsHistory");
    const bed = document.getElementById("vitalBed").value;
    const state = loadVitalSignsHistory;
    const page = state.page || 0;
    const request = state.request = (state.request || 0) + 1;
    const current = () => request === state.request;
    const fmt = (v, unit) => v == null || !Number.isFinite(Number(v)) ? "--" : Number(v).toFixed(unit === " °C" ? 1 : 0) + unit;
    try {
        const {data: admissions,error} = await db.from("admissions").select("admission_id,bed_number").in("bed_number",["bed01","bed02"]).is("discharged_at",null).eq("status","Admitted");
        if(error) throw error;
        const latest = await Promise.all(["bed01","bed02"].map(async bed => {
            const ids = admissions.filter(a=>a.bed_number===bed).map(a=>a.admission_id);
            if(!ids.length) return {active:false};
            const {data,error} = await db.from("vital_signs").select("heart_rate,spo2,surface_temperature,recorded_at").in("admission_id",ids).order("recorded_at",{ascending:false}).order("id",{ascending:false}).limit(1).maybeSingle();
            if(error) throw error;
            return {active:true,data};
        }));
        if(!current()) return;
        latest.forEach(({active,data},i)=>{
            const prefix="compactBed"+(i+1);
            const set=(suffix,value)=>document.getElementById(prefix+suffix).textContent=value;
            set("Status",active ? (data ? "Latest recorded reading" : "No readings") : "No active patient");
            set("HR",fmt(data?.heart_rate," BPM")); set("O2",fmt(data?.spo2,"%")); set("Temp",fmt(data?.surface_temperature," °C")); set("Time",data ? formatMyanmarTime(data.recorded_at) : "--");
        });
        if(!document.getElementById("compactHistory").open) return;
        const ids=admissions.filter(a=>a.bed_number===bed).map(a=>a.admission_id);
        let rows=[];
        if(ids.length){
            let query=db.from("vital_signs").select("id,heart_rate,spo2,surface_temperature,recorded_at").in("admission_id",ids).order("recorded_at",{ascending:false}).order("id",{ascending:false});
            if(page===0) state.anchor=new Date().toISOString();
            if(state.anchor) query=query.lte("recorded_at",state.anchor);
            const {data,error}=await query.range(page*10,page*10+10);
            if(error) throw error; rows=data||[];
        }
        if(!current()) return;
        container.replaceChildren();
        if(!rows.length) container.textContent="No records on this page.";
        else {
            const wrapper=document.createElement("div"); wrapper.className="history-table-wrapper";
            const table=document.createElement("table"); table.className="history-table";
            const header=table.createTHead().insertRow();
            ["Recorded (Myanmar)","Heart Rate","SpO₂","Surface Temperature"].forEach(v=>{const th=document.createElement("th");th.textContent=v;header.append(th);});
            const body=table.createTBody();
            rows.slice(0,10).forEach(r=>{const tr=body.insertRow();[formatMyanmarTime(r.recorded_at),fmt(r.heart_rate," BPM"),fmt(r.spo2,"%"),fmt(r.surface_temperature," °C")].forEach(v=>tr.insertCell().textContent=v);});
            wrapper.append(table);container.append(wrapper);
        }
        document.getElementById("vitalPage").textContent="Page "+(page+1);
        document.getElementById("vitalPrev").disabled=page===0;
        document.getElementById("vitalNext").disabled=rows.length<=10;
    } catch(error){if(current()){container.textContent="Unable to load readings: "+error.message;[1,2].forEach(i=>{document.getElementById("compactBed"+i+"Status").textContent="Update failed — readings may be stale";});document.getElementById("vitalNext").disabled=true;}}
}
loadVitalSignsHistory();
setInterval(()=>{if(!loadVitalSignsHistory.page) loadVitalSignsHistory();},5000);
document.getElementById("vitalBed").addEventListener("change",()=>{loadVitalSignsHistory.page=0;loadVitalSignsHistory();});
document.getElementById("compactHistory").addEventListener("toggle",()=>{loadVitalSignsHistory.page=0;loadVitalSignsHistory();});
document.getElementById("vitalPrev").onclick=()=>{loadVitalSignsHistory.page=Math.max(0,(loadVitalSignsHistory.page||0)-1);loadVitalSignsHistory();};
document.getElementById("vitalNext").onclick=()=>{loadVitalSignsHistory.page=(loadVitalSignsHistory.page||0)+1;loadVitalSignsHistory();};
    // =============================
// Vital Signs Graphs
// =============================

async function loadVitalGraphs() {
    if (!document.getElementById("compactGraphs").open) return;

    try {

        const bedNumber =
            document.getElementById("vitalBed").value;

        const { data: admission, error: admissionError } =
            await db
                .from("admissions")
                .select("admission_id")
                .eq("bed_number", bedNumber)
                .is("discharged_at", null)
                .maybeSingle();

        if (admissionError) throw admissionError;

        let records = [];

        if (admission) {

            const { data, error } = await db
                .from("vital_signs")
                .select("*")
                .eq("admission_id", admission.admission_id)
                .order("recorded_at", { ascending: false })
                .limit(20);

            if (error) throw error;

            records = (data || []).reverse();
        }

        const labels = records.map(item =>
            new Date(item.recorded_at).toLocaleTimeString()
        );

        drawVitalGraph(
            "heartRateChart",
            "Heart Rate (BPM)",
            labels,
            records.map(item => item.heart_rate),
            "#ef4444"
        );

        drawVitalGraph(
            "spo2Chart",
            "Blood Oxygen (%)",
            labels,
            records.map(item => item.spo2),
            "#2563eb"
        );

       drawVitalGraph(
    "bodyTempChart",
    "Surface Temperature (°C)",
    labels,
    records.map(item =>
        item.surface_temperature != null
            ? Number(Number(item.surface_temperature).toFixed(1))
            : null
    ),
    "#0d9488"
);

    } catch (error) {

        console.error("Vital Graph Error:", error);

        ["heartRateChart", "spo2Chart", "bodyTempChart"]
            .forEach(id => {
                Chart.getChart(id)?.destroy();
            });
    }
}


function drawVitalGraph(id, label, labels, values, color) {

    const canvas = document.getElementById(id);

    if (!canvas) return;

    const existingChart = Chart.getChart(canvas);

    if (existingChart) {
        existingChart.destroy();
    }

    new Chart(canvas, {

        type: "line",

        data: {
            labels: labels,

            datasets: [{
                label: label,
                data: values,
                borderColor: color,
                backgroundColor: color + "20",
                borderWidth: 2,
                pointRadius: 4,
                tension: 0.3,
                fill: true
            }]
        },

        options: {
            responsive: true,
            animation: false,

            scales: {
                y: {
                    beginAtZero: false
                }
            }
        }
    });
}
// =============================
// Automatic Vital Graph Refresh
// =============================

document.getElementById("compactGraphs").addEventListener("toggle",loadVitalGraphs);
loadVitalGraphs();

setInterval(loadVitalGraphs, 2000);

document.getElementById("vitalBed")
    .addEventListener("change", loadVitalGraphs);
    // ================================
// PATIENT HISTORY SELECTION
// ================================

async function loadHistoryPatients() {

    const select =
        document.getElementById("historyPatient");

    if (!select) return;

    const { data, error } = await db
        .from("patients")
        .select("patient_id, full_name")
        .order("full_name");

    if (error) {
        console.error("Patient History Error:", error);

        select.innerHTML =
            '<option value="">Unable to load patients</option>';

        return;
    }

    select.innerHTML =
        '<option value="">Select Patient</option>';

    data.forEach(patient => {

        const option =
            document.createElement("option");

        option.value = patient.patient_id;

        option.textContent = patient.full_name;

        select.appendChild(option);

    });

}

loadHistoryPatients();
// Selected Patient Information

async function showSelectedPatientHistory() {

    const patientId =
        document.getElementById("historyPatient").value;

    const container =
        document.getElementById("selectedPatientHistory");

    if (!patientId) {
        container.textContent = "";
        return;
    }

    container.textContent = "Loading patient information...";

    const { data, error } = await db
        .from("patients")
        .select("patient_id, full_name, age, gender, blood_group")
        .eq("patient_id", patientId)
        .single();

    if (error) {
        container.textContent = "Unable to load patient information";
        return;
    }

    container.replaceChildren();

    const card = document.createElement("div");
    card.className = "patient-history-card";

    const details = [
        ["Patient ID", data.patient_id],
        ["Patient Name", data.full_name],
        ["Age", data.age],
        ["Gender", data.gender],
        ["Blood Group", data.blood_group]
    ];

    details.forEach(([label, value]) => {

        const p = document.createElement("p");

        p.textContent = label + ": " + (value ?? "--");

        card.appendChild(p);

    });

    container.appendChild(card);
}

document.getElementById("historyPatient")
    .addEventListener("change", showSelectedPatientHistory);
    // Patient Admission History

async function loadPatientAdmissionHistory() {

    const patientId =
        document.getElementById("historyPatient").value;

    const container =
        document.getElementById("patientAdmissionHistory");

    if (!patientId) {
        container.textContent =
            "Select a patient to view admission records.";
        return;
    }

    container.textContent = "Loading admission records...";

    const { data, error } = await db
        .from("admissions")
        .select("*")
        .eq("patient_id", patientId)
        .order("admitted_at", { ascending: false });

    if (document.getElementById("historyPatient").value !== patientId) {
        return;
    }

    if (error) {
        container.textContent = error.message;
        return;
    }

    if (!data || data.length === 0) {
        container.textContent = "No admission records found.";
        return;
    }

    container.innerHTML = "";

    data.forEach(record => {

        const card = document.createElement("div");

        card.className = "patient-admission-card";

        const fields = [
            ["Bed", record.bed_number],
            ["Doctor", record.doctor_name],
            ["Reason", record.admission_reason],
            ["Status", record.status],
            ["Admitted", formatMyanmarTime(record.admitted_at)],
            ["Discharged", record.discharged_at
                ? formatMyanmarTime(record.discharged_at)
                : "Not discharged"]
        ];

        fields.forEach(([label, value]) => {

            const p = document.createElement("p");

            if (label === "Status") {
    p.textContent = "Status: ";

    const badge = document.createElement("span");

    badge.className = "admission-status-badge";

    badge.textContent = value ?? "--";

    if (value === "Admitted") {
        badge.classList.add("status-admitted");
    } else if (value === "Discharged") {
        badge.classList.add("status-discharged");
    }

    p.appendChild(badge);

} else {
    p.textContent = label + ": " + (value ?? "--");
}

            card.appendChild(p);

        });

        container.appendChild(card);

    });

}

document.getElementById("historyPatient")
    .addEventListener("change", loadPatientAdmissionHistory);
    // ======================================
// Patient Vital Signs History
// ======================================

let patientVitalRequest = 0;

const patientVitalCharts = {};

function renderPatientVitalCharts(records) {

    const details = document.getElementById("patientGraphDetails");
    details.hidden = !records.length;
    const rows = [...records].reverse();

    const labels = rows.map(row =>
        formatMyanmarTime(row.recorded_at)
    );

    const configs = [
        {
            id: "historyHeartRateChart",
            field: "heart_rate",
            label: "Heart Rate (BPM)",
            color: "#dc2626"
        },
        {
            id: "historySpo2Chart",
            field: "spo2",
            label: "SpO2 (%)",
            color: "#0284c7"
        },
        {
            id: "historyBodyTempChart",
            field: "surface_temperature",
            label: "Surface Temperature (°C)",
            color: "#ea580c"
        }
    ];

    configs.forEach(config => {

        const canvas =
            document.getElementById(config.id);

        if (patientVitalCharts[config.id]) {
            patientVitalCharts[config.id].destroy();
        }

        if (!records.length) { delete patientVitalCharts[config.id]; return; }
        patientVitalCharts[config.id] = new Chart(canvas, {
            type: "line",

            data: {
                labels: labels,

                datasets: [{
                    label: config.label,
                    data: rows.map(row => row[config.field]),
                    borderColor: config.color,
                    backgroundColor: config.color + "20",
                    fill: true,
                    tension: 0.3,
                    pointRadius: 3
                }]
            },

            options: {
                responsive: true,
                maintainAspectRatio: false,

                scales: {
                    y: {
                        beginAtZero: false
                    }
                }
            }
        });
    });
}


async function loadPatientVitalHistory() {

    const requestId = ++patientVitalRequest;

    const patientId =
        document.getElementById("historyPatient").value;

    const container =
        document.getElementById("patientVitalHistory");

    const heartRate =
        document.getElementById("historyHeartRate");

    const spo2 =
        document.getElementById("historySpo2");

    const bodyTemp =
        document.getElementById("historyBodyTemp");

    // Clear previous patient data

    heartRate.textContent = "-- BPM";
    spo2.textContent = "-- %";
    bodyTemp.textContent = "-- °C";

    renderPatientVitalCharts([]);

    if (!patientId) {

        container.textContent =
            "Select a patient to view vital signs records.";

        return;
    }

    container.textContent = "Loading vital signs...";

    try {

        // Find patient admissions

        const {
            data: admissions,
            error: admissionError
        } = await db
            .from("admissions")
            .select("admission_id")
            .eq("patient_id", patientId);

        if (requestId !== patientVitalRequest) return;

        if (admissionError) throw admissionError;

        if (!admissions?.length) {

            container.textContent =
                "No admission records found.";

            return;
        }

        const admissionIds =
            admissions.map(row => row.admission_id);

        // Get patient vital signs

        const { data, error } = await db
            .from("vital_signs")
            .select("*")
            .in("admission_id", admissionIds)
            .order("recorded_at", { ascending: false })
            .limit(50);

        if (requestId !== patientVitalRequest) return;

        if (error) throw error;

        if (!data?.length) {

            container.textContent =
                "No vital signs records found.";

            return;
        }

        // Latest recorded values

        const latest = data[0];

        heartRate.textContent =
            `${latest.heart_rate ?? "--"} BPM`;

        spo2.textContent =
            `${latest.spo2 ?? "--"} %`;

        bodyTemp.textContent =
            `${latest.surface_temperature ?? "--"} °C`;

        // Display graphs

        renderPatientVitalCharts(data);

        // Display records table

        container.innerHTML = `
            <div class="patient-record-scroll">
                <table>
                    <thead>
                        <tr>
                            <th>Heart Rate</th>
                            <th>SpO2</th>
                            <th>Surface Temperature</th>
                            <th>Recorded Time</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${data.map(row => `
                            <tr>
                                <td>${Number.isFinite(Number(row.heart_rate)) && row.heart_rate != null ? Number(row.heart_rate) : "--"} BPM</td>
                                <td>${Number.isFinite(Number(row.spo2)) && row.spo2 != null ? Number(row.spo2) : "--"} %</td>
                                <td>${Number.isFinite(Number(row.surface_temperature)) && row.surface_temperature != null ? Number(row.surface_temperature) : "--"} °C</td>
                                <td>
                                    ${formatMyanmarTime(row.recorded_at)}
                                </td>
                            </tr>
                        `).join("")}
                    </tbody>
                </table>
            </div>
        `;

    } catch (error) {

        if (requestId !== patientVitalRequest) return;

        container.textContent = error.message;

        console.error(error);
    }
}


document.getElementById("patientGraphDetails").addEventListener("toggle", function () {
    if (this.open) requestAnimationFrame(() => Object.values(patientVitalCharts).forEach(chart => chart.resize()));
});

// Patient selection event

document.getElementById("historyPatient")
    .addEventListener("change", loadPatientVitalHistory);

// First load

setTimeout(loadPatientVitalHistory, 0);
// Two Beds Overview
async function loadBedsOverview() {
    const request = (loadBedsOverview.request || 0) + 1;
    loadBedsOverview.request = request;
    let admissions, presence;
    try {
        [admissions, presence] = await Promise.all([
            db.from("admissions")
                .select("bed_number,doctor_name,status,patients(full_name)")
                .in("bed_number", ["bed01","bed02"])
                .is("discharged_at", null),
            db.from("bed_status").select("bed_number,occupied")
                .in("bed_number", ["bed01","bed02"])
        ]);
    } catch (error) {
        admissions = presence = {error};
    }
    if (request !== loadBedsOverview.request) return false;
    const admissionError = admissions.error || !Array.isArray(admissions.data);
    const presenceError = presence.error || !Array.isArray(presence.data);
    if (admissionError || presenceError) {
        console.error("Bed Overview Error:", admissions.error || presence.error || "Invalid response");
    }
    for (const bed of ["bed01", "bed02"]) {
        const state = bedAvailability(bed, presenceError ? [] : presence.data,
            admissionError ? [] : admissions.data);
        const record = state.assignment;
        const badge = document.getElementById(bed + "Status");
        const label = admissionError ? "Data unavailable" : state.label;
        badge.textContent = label;
        badge.style.backgroundColor = label === "Available" ? "#dcfce7"
            : label === "Admitted" || label === "Assigned" ? "#e0f2f1"
            : label === "Unavailable" ? "#fee2e2" : "#fef3c7";
        badge.style.color = label === "Available" ? "#166534"
            : label === "Admitted" || label === "Assigned" ? "#0f766e"
            : label === "Unavailable" ? "#b91c1c" : "#92400e";
        document.getElementById(bed + "Patient").textContent = admissionError
            ? "Patient information unavailable"
            : record ? record.patients?.full_name || "Unknown Patient" : "No Patient";
        document.getElementById(bed + "Doctor").textContent = "Doctor: " + (record?.doctor_name || "--");
        renderBedOccupancy(bed, state.occupied);
    }
    return !admissionError && !presenceError;
}
// Individual Bed Nurse Call Resolve

async function resolveBedNurseCall(bedNumber, override = false) {
    if (adminResolveBusy.has(bedNumber)) return;
    const label = bedNumber === "bed01" ? "Bed 01" : "Bed 02";
    const buttons = (bedNumber === "bed01"
        ? ["resolveBed01Call", "resolveCallBtn"] : ["resolveBed02Call"])
        .map(id => document.getElementById(id)).filter(Boolean);
    const message = (value, failed = false) => {
        for (const button of buttons) {
            let note = document.getElementById(button.id + "Result");
            if (!note) {
                note = document.createElement("p");
                note.id = button.id + "Result";
                note.setAttribute("role", "status");
                note.style.margin = "8px 0 0";
                button.after(note);
            }
            note.textContent = value;
            note.style.color = failed ? "#b91c1c" : "#0f766e";
        }
    };
    const calls = adminPendingCalls?.filter(c => c.bed_number === bedNumber) ?? [];
    const ids = calls.filter(c => override ? !hasRFIDAck(c) : hasRFIDAck(c)).map(c => c.id);
    if (!ids.length && calls.length) {
        message(override ? "No unacknowledged call to override." : "Scan nurse RFID card first.", true);
        return;
    }
    if (!ids?.length) {
        const fresh = await loadNurseCall();
        message(fresh === null ? "Call status unavailable. Try again." :
            fresh.some(c => c.bed_number === bedNumber) ? "Call loaded. Check it and press Resolve again." :
            "No pending call found in database.", fresh === null);
        return;
    }
    let reason = null;
    if (override) {
        if (!confirm("Admin Override: confirm staff have attended " + label + ". RFID acknowledgement is missing. Continue?")) return;
        reason = prompt("Enter the exception reason (3-250 characters):");
        if (reason === null) return;
        reason = reason.trim();
        if (reason.length < 3 || reason.length > 250) {
            message("Enter an override reason (3-250 characters).", true);
            return;
        }
    } else if (!confirm("Confirm staff attended the RFID-acknowledged " + label + " call(s) before resolving.")) return;
    adminResolveBusy.add(bedNumber);
    syncResolveButtons();
    message("Resolving…");
    try {
        let update = db.from("nurse_calls")
            .update(override ? {status: "Resolved", resolution_override_reason: reason} : {status: "Resolved"})
            .eq("bed_number", bedNumber).eq("status", "Pending")
            .in("id", ids);
        update = override ? update.or("acknowledged_at.is.null,acknowledged_by.is.null")
            : update.not("acknowledged_at", "is", null).not("acknowledged_by", "is", null);
        const { data, error } = await update.select("id");
        if (error) throw error;
        const fresh = await loadNurseCall();
        void Promise.allSettled([loadNurseCallHistory(), loadEmergencyAlerts()]);
        if (!data?.length) {
            message("No record updated. Check call and permissions.", true);
        } else if (fresh === null) {
            message("Update saved. Waiting for status verification.");
        } else if (fresh.some(c => c.bed_number === bedNumber)) {
            message("A call is still pending. Check the remaining call.", true);
        } else {
            message(label + (override ? " override recorded." : " call resolved."));
        }
    } catch (error) {
        console.error("Resolve Error:", error);
        message("Resolve failed: " + (error.message || "Unknown error"), true);
        await loadNurseCall();
    } finally {
        adminResolveBusy.delete(bedNumber);
        syncResolveButtons();
    }
}

// Bed 01 Resolve Button

document.getElementById("resolveBed01Call")
    ?.addEventListener("click", function () {
        resolveBedNurseCall("bed01");
    });

// Bed 02 Resolve Button

document.getElementById("resolveBed02Call")
    ?.addEventListener("click", function () {
        resolveBedNurseCall("bed02");
    });
// Clinical alert presentation; regenerated from each fresh set of checks.
function renderClinicalAlerts(container, markup) {
    const template = document.createElement("template");
    template.innerHTML = markup;
    const cards = [...template.content.querySelectorAll(".alert-card")];
    const counts = {critical:0, unknown:0, warning:0, normal:0, inactive:0};
    const groups = [[],[],[]];
    const icons = {"Room Temperature":"♨", "Humidity":"◈", "ESP32 Connection":"⌁", "Emergency Nurse Call":"!", "Heart Rate (Demo)":"♡", "Blood Oxygen (Demo)":"O₂", "Surface Temperature (Demo)":"♨"};
    for (const card of cards) {
        const name = card.querySelector("h4").textContent.trim();
        const status = card.querySelector(".alert-status").textContent.trim().toLowerCase();
        const type = card.classList.contains("alert-inactive") ? "inactive" : status === "unknown" ? "unknown" : card.classList.contains("alert-danger") ? "critical" : card.classList.contains("alert-warning") ? "warning" : status === "normal" || status === "online" ? "normal" : "unknown";
        counts[type]++; card.dataset.clinical = type;
        const icon = document.createElement("span"); icon.className="clinical-icon"; icon.setAttribute("aria-hidden","true"); icon.textContent=icons[name] || "+"; card.prepend(icon);
        groups[card.dataset.alertGroup==="bed01" ? 1 : card.dataset.alertGroup==="bed02" ? 2 : 0].push(card);
    }
    const total=cards.length, attention=counts.critical+counts.warning+counts.unknown;
    const red=total ? counts.critical/total*100 : 0;
    const amber=total ? red+(counts.unknown+counts.warning)/total*100 : 0;
    const green=total ? amber+counts.normal/total*100 : 0;
    const health=document.createElement("div"); health.className="clinical-health";
    health.innerHTML=`<div><small>ROOM 01 / SYSTEM CHECKS</small><h2>${attention ? "Attention required" : "No flagged checks"}</h2><p>${attention} of ${total} checks require attention</p><div class="clinical-counts">${Object.entries(counts).map(([key,value])=>`<span data-kind="${key}">${value} ${key}</span>`).join("")}</div></div><div class="clinical-ring" style="background:conic-gradient(#dc2626 0% ${red}%,#d97706 ${red}% ${amber}%,#15803d ${amber}% ${green}%,#94a3b8 ${green}% 100%)" aria-hidden="true"><div><strong>${total}</strong><small>CHECKS</small></div></div>`;
    const fragment=document.createDocumentFragment(); fragment.append(health);
    const headings=["Room 01 · Shared device & environment", "Bed 01 · Patient safety & demo vital signs", "Bed 02 · Patient safety & demo vital signs"];
    groups.forEach((items,i)=>{if(!items.length)return; const section=document.createElement("section");section.className="clinical-group";const heading=document.createElement("h3");heading.textContent=headings[i];section.append(heading,...items);fragment.append(section);});
    container.replaceChildren(fragment);
}

// Nurse call Realtime: read only records authorized by the existing RLS policies.
// Retain the existing 5-second polling as a connection fallback.
let adminNurseChannel = null;
function refreshAdminNurseRealtime() {
    Promise.allSettled([loadNurseCall(), loadNurseCallHistory(), loadEmergencyAlerts()]);
}
function startAdminNurseRealtime() {
    if (adminNurseChannel) return;
    adminNurseChannel = db.channel("care-admin-nurse-calls")
        .on("postgres_changes", {event:"*", schema:"public", table:"nurse_calls"},
            refreshAdminNurseRealtime)
        .subscribe(status => {
            if (status === "SUBSCRIBED") refreshAdminNurseRealtime();
            console.log("Admin Nurse Realtime:", status);
        });
}
function stopAdminNurseRealtime() {
    if (adminNurseChannel) {
        db.removeChannel(adminNurseChannel);
        adminNurseChannel = null;
    }
    loadNurseCall.request = (loadNurseCall.request || 0) + 1;
}
