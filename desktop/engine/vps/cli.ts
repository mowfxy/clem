// The AI on the VPS without the laptop (docs/GUC-VPS-ENGINE.md "Model on the VPS"): Clem installs the AI this PC uses
// (Claude Code, Codex, Grok or Gemini) inside its worker on the server and signs it in there, once, with the person's own
// account. It is a sign-in of its own (its folders live under the worker's state/), never a copy of this PC's CLI tokens
// or the server user's ~/.claude, ~/.codex, ~/.grok or ~/.gemini.
import { q, type VpsLink } from "./link.ts";
import { workerDir } from "./install.ts";
import { AGY_HELPER, AGY_INSTALL, AGY_SIGNED_IN, AGY_URL, GROK_FETCH } from "./cli-scripts.ts";

export type ServerCli = "claude" | "codex" | "grok" | "antigravity";
export const SERVER_CLIS: readonly ServerCli[] = ["claude", "codex", "grok", "antigravity"];
export const CLI_NAME: Record<ServerCli, string> = { claude: "Claude Code", codex: "Codex", grok: "Grok", antigravity: "Gemini" };
export type WorkerKind = "docker" | "systemd";
const PACKAGE: Partial<Record<ServerCli, string>> = { claude: "@anthropic-ai/claude-code", codex: "@openai/codex" };
// $D is the worker's data folder: /data in its container, state/ beside it with systemd (headless.ts ownCliEnv). Grok
// keeps its program and sign-in in $HOME/.grok, Gemini its sign-in in GEMINI_HOME and its program in $D/agy.
const PRELUDE = 'export HOME="$D/home" CLAUDE_CONFIG_DIR="$D/claude" CODEX_HOME="$D/codex" GEMINI_HOME="$D/gemini" CLEM_TMP="$D/tmp" npm_config_cache="$D/tmp/npm" npm_config_update_notifier=false NO_COLOR=1 PATH="$D/cli/node_modules/.bin:$D/home/.grok/bin:$PATH"; mkdir -p "$HOME" "$CLAUDE_CONFIG_DIR" "$CODEX_HOME" "$GEMINI_HOME" "$D/cli" "$D/tmp"; ';

/** A shell command run where the worker runs (inside its container with Docker), with the CLIs' own folders. */
export function inWorker(kind: WorkerKind, owner: string, script: string, o: { tty?: boolean } = {}) {
  const dir = workerDir(owner);
  return kind === "docker"
    ? `cd ~/${dir} && docker compose exec${o.tty ? "" : " -T"} worker sh -c ${q("D=/data; " + PRELUDE + script)}`
    : `cd ~/${dir} && D="$PWD/state" sh -c ${q(PRELUDE + script)}`;
}

/** The command that installs the CLI where the worker runs (kept across worker refreshes), unless it is there. Claude
 *  Code and Codex: their official npm packages. Grok: xAI's own installer when the server has curl or wget, else the
 *  same download fetched by Node (GROK_FETCH). Gemini: Google's agent from the ACP registry (AGY_INSTALL). */
export function installScript(cli: ServerCli) {
  if (cli === "grok") return `[ -x "$HOME/.grok/bin/grok" ] || { if command -v curl >/dev/null 2>&1; then curl -fsSL https://x.ai/cli/install.sh | bash; elif command -v wget >/dev/null 2>&1; then wget -qO- https://x.ai/cli/install.sh | bash; else node -e ${q(GROK_FETCH)}; fi; } 2>&1 | tail -5; grok --version`;
  if (cli === "antigravity") return `[ -f "$D/agy/agy.json" ] || node -e ${q(AGY_INSTALL)} "$D/agy" 2>&1 | tail -5; [ -f "$D/agy/agy.json" ]`;
  return `[ -x "$D/cli/node_modules/.bin/${cli}" ] || npm install --no-audit --no-fund --prefix "$D/cli" ${PACKAGE[cli]}@latest 2>&1 | tail -5; ${cli} --version`;
}
export async function installCli(link: VpsLink, kind: WorkerKind, owner: string, cli: ServerCli) {
  const r = await link.exec(inWorker(kind, owner, installScript(cli)), { timeout: 1_800_000 });
  if (r.code !== 0) throw Error(`${CLI_NAME[cli]} didn't install on your VPS: ` + (r.stdout + r.stderr).trim().split("\n").slice(-2).join(" ").slice(0, 300));
}

const STATUS: Record<ServerCli, string> = {
  claude: "claude auth status", codex: "codex login status", grok: "grok models",
  antigravity: `node -e ${q(AGY_HELPER)} "$D/agy" status`,
};
/** Whether the CLI on the server is signed in to a subscription. */
export async function cliSignedIn(link: VpsLink, kind: WorkerKind, owner: string, cli: ServerCli) {
  const r = await link.exec(inWorker(kind, owner, STATUS[cli]), { timeout: cli === "antigravity" ? 240_000 : 30_000 }).catch(() => null);
  if (!r || r.code !== 0) return false;
  const out = r.stdout + r.stderr;
  if (cli === "codex") return /logged in/i.test(out) && !/not logged in/i.test(out);
  // `grok models` says "You are logged in with grok.com." (or "You are not authenticated.").
  if (cli === "grok") return /You are logged in with /i.test(out);
  if (cli === "antigravity") return out.includes(AGY_SIGNED_IN);
  try { return JSON.parse(r.stdout).loggedIn === true; } catch { return false; }
}

/** Remembers which AI the person connected last, so the worker starts that one when several are installed. */
export async function chooseCli(link: VpsLink, kind: WorkerKind, owner: string, cli: ServerCli) {
  await link.exec(inWorker(kind, owner, `printf %s ${cli} > "$D/cli/chosen"`), { timeout: 30_000 });
}

/** Restarts the worker so it picks up the newly signed-in CLI (it chooses its model when it starts). */
export async function restartWorker(link: VpsLink, kind: WorkerKind, owner: string) {
  await link.exec(kind === "docker" ? `cd ~/${workerDir(owner)} && docker compose restart worker` : "systemctl --user restart clem-worker", { timeout: 180_000 });
}

const clean = (s: string) => s.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, "").replace(/\x1b\][^\x07]*\x07/g, "").replace(/\r/g, "");

const DEVICE: Partial<Record<ServerCli, { command: string; url: RegExp }>> = {
  codex: { command: "codex login --device-auth", url: /https:\/\/auth\.openai\.com\/\S+/ },
  // Grok prints "open this URL" (its user_code already in it) and "Confirm this code in your browser: XXXX-XXXX".
  grok: { command: "grok login --device-auth", url: /https:\/\/accounts\.x\.ai\/\S+/ },
};
/** Codex or Grok: a device code. The person opens the link and confirms the code; the command ends once they have. */
export async function deviceSignIn(link: VpsLink, kind: WorkerKind, owner: string, cli: "codex" | "grok") {
  if (!link.interactive) throw Error("This connection can't sign in on the server.");
  const how = DEVICE[cli]!, name = CLI_NAME[cli];
  const live = await link.interactive(inWorker(kind, owner, how.command));
  let out = "";
  const challenge = await new Promise<{ url: string; code: string }>((resolve, reject) => {
    const timer = setTimeout(() => { live.close(); reject(Error(`${name} didn't give a sign-in code. Try again.`)); }, 60_000);
    live.onData((t) => {
      out = (out + clean(t)).slice(-16_000);
      const url = out.match(how.url)?.[0], code = out.match(/\b[A-Z0-9]{4,5}-[A-Z0-9]{4,5}\b/)?.[0];
      if (url && code) { clearTimeout(timer); resolve({ url, code }); }
    });
    void live.done.then(() => { clearTimeout(timer); reject(Error(`${name} stopped before giving a sign-in code: ` + out.trim().split("\n").slice(-2).join(" ").slice(0, 200))); });
  });
  const timeout = setTimeout(() => live.close(), 15 * 60_000);
  return { ...challenge, done: live.done.then((code) => { clearTimeout(timeout); return code === 0; }) };
}
export const codexSignIn = (link: VpsLink, kind: WorkerKind, owner: string) => deviceSignIn(link, kind, owner, "codex");

/** The address a sign-in page landed on, if it carries Claude's authorization code. */
export function claudeCode(url: string): { code: string; state: string; local: boolean } | null {
  try {
    const u = new URL(url), code = u.searchParams.get("code"), state = u.searchParams.get("state");
    if (!code || !state) return null;
    const local = u.protocol === "http:" && ["localhost", "127.0.0.1"].includes(u.hostname);
    if (!local && !/(^|\.)(claude\.ai|claude\.com|anthropic\.com)$/.test(u.hostname)) return null;
    return { code, state, local };
  } catch { return null; }
}

/** Claude Code: `claude auth login` on the server in a terminal. Its link opens in a sign-in window on this PC
 *  (`open`); when the page hands back the code, Clem passes it to the server, so nothing is copied by hand. `paste`
 *  takes a code the person copied from the page, should the window not hand it over. */
export async function claudeSignIn(link: VpsLink, kind: WorkerKind, owner: string, open: (url: string, landed: (url: string) => void) => () => void) {
  if (!link.interactive) throw Error("This connection can't sign in on the server.");
  const live = await link.interactive(inWorker(kind, owner, "BROWSER=true claude auth login", { tty: true }), { pty: true });
  let out = "", picked = false, sent = false, closePage = () => {};
  const url = await new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => { live.close(); reject(Error("Claude Code didn't give a sign-in link. Try again.")); }, 60_000);
    live.onData((t) => {
      out = (out + clean(t)).slice(-16_000);
      // Asked which account: a Claude subscription is the first choice.
      if (!picked && /subscription|select login method/i.test(out)) { picked = true; live.write("\r"); }
      const found = out.match(/https:\/\/(?:[a-z0-9-]+\.)*(?:claude\.ai|claude\.com|anthropic\.com)\/\S*oauth\S+/)?.[0];
      if (found) { clearTimeout(timer); resolve(found); }
    });
    void live.done.then(() => { clearTimeout(timer); reject(Error("Claude Code stopped before giving a sign-in link: " + out.trim().split("\n").slice(-2).join(" ").slice(0, 200))); });
  });
  const paste = (code: string) => { if (sent) return; sent = true; live.write(code.trim() + "\r"); };
  closePage = open(url, (landed) => {
    const c = claudeCode(landed);
    if (!c || sent) return;
    if (c.local) { sent = true; void link.exec(inWorker(kind, owner, `node -e "fetch(process.argv[1]).catch(()=>{})" ${q(landed)}`), { timeout: 30_000 }).catch(() => {}); }
    else paste(`${c.code}#${c.state}`);
  });
  const timeout = setTimeout(() => live.close(), 15 * 60_000);
  const done = live.done.then((code) => { clearTimeout(timeout); closePage(); return code === 0 || /login successful|logged in/i.test(out); });
  return { url, paste, done };
}

/** Google's sign-in page as the Antigravity agent builds it, with its own address on the server to come back to. */
export function googlePage(url: string) {
  try {
    const u = new URL(url.trim()), back = u.searchParams.get("redirect_uri") || "";
    return u.origin === "https://accounts.google.com" && u.pathname === "/o/oauth2/v2/auth" && !u.username && !u.password && /^http:\/\/(127\.0\.0\.1|localhost):\d{2,5}\/[^?#]*$/.test(back) ? u.href : null;
  } catch { return null; }
}
/** Where Google sends the browser back: the agent's own loopback address (on the server), carrying the answer. */
export function googleReturn(url: string) {
  try {
    const u = new URL(url);
    return u.protocol === "http:" && ["127.0.0.1", "localhost"].includes(u.hostname) && (u.searchParams.has("code") || u.searchParams.has("error")) ? u.href : null;
  } catch { return null; }
}

/** Gemini: Google's agent on the server asks for Google's sign-in (AGY_HELPER login). Its page opens in a sign-in window
 *  on this PC (`open`); when Google sends the window back to the agent's loopback address, that address is on the
 *  server, so Clem fetches it there and the agent finishes signing in. */
export async function antigravitySignIn(link: VpsLink, kind: WorkerKind, owner: string, open: (url: string, landed: (url: string) => void) => () => void) {
  if (!link.interactive) throw Error("This connection can't sign in on the server.");
  const live = await link.interactive(inWorker(kind, owner, `node -e ${q(AGY_HELPER)} "$D/agy" login`));
  let out = "", sent = false, closePage = () => {};
  const url = await new Promise<string>((resolve, reject) => {
    // The agent's first start on a server unpacks itself, which can take a while.
    const timer = setTimeout(() => { live.close(); reject(Error("Gemini didn't give a sign-in link. Try again.")); }, 240_000);
    live.onData((t) => {
      out = (out + clean(t)).slice(-16_000);
      const line = out.split("\n").find((l) => l.startsWith(AGY_URL));
      const page = line && googlePage(line.slice(AGY_URL.length));
      if (page) { clearTimeout(timer); resolve(page); }
    });
    void live.done.then(() => { clearTimeout(timer); reject(Error(out.includes(AGY_SIGNED_IN) ? "Gemini is already signed in." : "Gemini stopped before giving a sign-in link: " + out.trim().split("\n").slice(-2).join(" ").slice(0, 200))); });
  });
  closePage = open(url, (landed) => {
    const back = googleReturn(landed);
    if (!back || sent) return;
    sent = true;
    void link.exec(inWorker(kind, owner, `node -e "fetch(process.argv[1]).catch(()=>{})" ${q(back)}`), { timeout: 30_000 }).catch(() => {});
  });
  const timeout = setTimeout(() => live.close(), 15 * 60_000);
  const done = live.done.then((code) => { clearTimeout(timeout); closePage(); return code === 0 && out.includes(AGY_SIGNED_IN); });
  return { url, done };
}
