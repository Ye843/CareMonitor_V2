// UI routing only. Supabase RLS remains the actual authorization boundary.
// These IDs match the five existing accounts in this project.
const careAccountIds = Object.freeze({
    nurse: "407e7168-05b0-4042-8542-1392a818b2f1",
    staff: "f3af8a8c-3afc-48a8-96bd-6132f745c399",
    family: ["dde71aef-d56b-4bb0-9578-321e65902fda", "b46af2a5-1610-4d5e-85bf-29401fcaed07"],
    device: "9fa67f4a-3990-43d2-80eb-0ca6a187d744"
});
function careRole(user) {
    if (!user?.id) return "signed-out";
    if (user.id === careAccountIds.nurse) return "nurse";
    if (user.id === careAccountIds.staff) return "staff";
    if (careAccountIds.family.includes(user.id)) return "family";
    if (user.id === careAccountIds.device) return "device";
    return "unknown";
}
async function careGetUser() {
    if (typeof db === "undefined") throw new Error("Database configuration missing.");
    const {data,error} = await db.auth.getUser();
    if (error && error.name !== "AuthSessionMissingError") throw error;
    return data?.user || null;
}
// Sign out just this browser session so account switching does not affect other devices.
let careSignOutBusy = false;
async function careSignOut(event) {
    if (careSignOutBusy) return;
    careSignOutBusy = true;
    const button = event?.currentTarget;
    const oldLabel = button?.textContent;
    if (button) { button.disabled = true; button.textContent = "Signing out…"; }
    try {
        let signOutError = null;
        try {
            const {error} = await db.auth.signOut({scope:"local"});
            signOutError = error || null;
        } catch (error) { signOutError = error; }

        // A local sign-out can clear the session even when the server request fails.
        // Never treat an unsuccessful call as a confirmed logout if a session remains.
        const {data,error} = await db.auth.getSession();
        if (error || data?.session || !data) throw error || signOutError || new Error("Session still active");
        if (signOutError) {
            console.warn("Local session ended; server revocation was not confirmed",signOutError.name,signOutError.status);
            alert("Signed out on this browser. Server sign-out could not be confirmed.");
        }
        location.replace("login.html");
    } catch (error) {
        const code = String(error?.code || error?.name || "UnknownError").replace(/[^a-zA-Z0-9_-]/g,"").slice(0,64);
        const status = Number.isInteger(error?.status) ? " / HTTP " + error.status : "";
        console.warn("Sign-out not confirmed",code,status);
        alert("Sign out not confirmed (" + code + status + "). Check internet and try again. If using InPrivate, close all InPrivate windows.");
    } finally {
        careSignOutBusy = false;
        if (button) { button.disabled = false; button.textContent = oldLabel; }
    }
}
