import type { Session } from "@supabase/supabase-js";
const key = "clem-desktop-return";
export function rememberDesktopReturn() {
  if (!location.hash.startsWith("#/desktop-signin?")) return;
  const callback = new URLSearchParams(location.hash.split("?")[1]).get(
    "callback",
  );
  if (
    !callback ||
    !/^http:\/\/127\.0\.0\.1:[0-9]{1,5}\/signin\/[a-f0-9]{64}$/.test(callback)
  )
    throw Error("Invalid app sign-in link.");
  const url = new URL(callback);
  if (!url.port || Number(url.port) > 65535)
    throw Error("Invalid app sign-in link.");
  sessionStorage.setItem(
    key,
    JSON.stringify({ callback, expires: Date.now() + 300000 }),
  );
}
export function hasDesktopReturn() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) || "null");
    return !!saved && saved.expires > Date.now();
  } catch {
    return false;
  }
}
/** The proof that this sign-in passed the emailed code (null when two-step is off or the check could not be read), so
 *  the desktop can open synced data and linked accounts without asking for a second code. */
async function emailProof(): Promise<string | null> {
  try {
    const r = await fetch("/api/security/email/proof", { signal: AbortSignal.timeout(10000) });
    const proof = r.ok ? (await r.json()).proof : null;
    return typeof proof === "string" && /^\d{1,12}\.[a-f0-9]{64}$/.test(proof) ? proof : null;
  } catch {
    return null;
  }
}
export function returnToDesktop(session: Session) {
  if (!hasDesktopReturn()) return false;
  const { callback } = JSON.parse(sessionStorage.getItem(key)!);
  if (
    !/^http:\/\/127\.0\.0\.1:[0-9]{1,5}\/signin\/[a-f0-9]{64}$/.test(callback)
  )
    return false;
  sessionStorage.removeItem(key);
  void emailProof().then((proof) => {
    const form = document.createElement("form");
    form.method = "POST";
    form.action = callback;
    for (const [name, value] of Object.entries({
      state: new URL(callback).pathname.split("/").at(-1)!,
      access_token: session.access_token,
      refresh_token: session.refresh_token,
      ...(proof ? { email_proof: proof } : {}),
    })) {
      const input = document.createElement("input");
      input.type = "hidden";
      input.name = name;
      input.value = value;
      form.append(input);
    }
    document.body.append(form);
    form.submit();
  });
  return true;
}
