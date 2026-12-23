(async function () {
    const gate = document.getElementById("careGate");
    const status = document.getElementById("careGateStatus");
    try {
        const user=await careGetUser();
        const role=careRole(user);
        if (role==="signed-out") { location.replace("login.html"); return; }
        if (role==="nurse") { location.replace("nurse.html"); return; }
        if (role==="family") { location.replace("family.html"); return; }
        if (role!=="staff") { status.textContent="This account cannot open the staff dashboard."; return; }
        // The existing dashboard code only starts after the account check.
        const script=document.createElement("script");
        script.src="script.js";
        script.onload=()=>{
            gate.hidden=true;
            document.querySelector(".sidebar").hidden=false;
            const familyScript=document.createElement("script");
            familyScript.src="family-access.js";
            familyScript.onerror=()=>{document.getElementById("faStatus").textContent="Family Access could not load. Refresh to retry.";};
            document.body.append(familyScript);
        };
        script.onerror=()=>{status.textContent="Dashboard could not load. Refresh to retry.";};
        document.body.append(script);
    } catch(error) { console.error("Account check failed",error); status.textContent="Unable to verify your account. Check your connection and refresh."; }
})();
document.getElementById("careGateSignOut").addEventListener("click",careSignOut);
