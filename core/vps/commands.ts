// vps.run_command: which shell commands run at once and which wait for the person's one tap (docs/GUC-VPS-ENGINE.md
// "VPS"). Conservative: a command runs at once only when every part of it is a known read-only command used read-only.
// Anything unknown, any redirection into a file, substitution, sudo or a known destructive word asks first. Pure.
// The words are read as the shell reads them (quotes and backslashes taken off), so an option can't hide in quotes.

type Rule = true | ((args: string[]) => boolean);
/** Passes while no word is an option matching `bad`. */
const without = (bad: RegExp): Rule => (a) => !a.some((x) => bad.test(x));
const first = (re: RegExp): Rule => (a) => re.test(a.join(" "));
const both = (x: Rule, y: Rule): Rule => (a) => (x === true || x(a)) && (y === true || y(a));
const operands = (a: string[]) => a.filter((x) => !x.startsWith("-") || x === "-");

/** awk that only prints fields: no program file, no pipe, no redirection, no system() or getline. */
const awk: Rule = (a) => {
  let i = 0;
  while (i < a.length && a[i].startsWith("-")) { if (!/^-[Fv]/.test(a[i])) return false; i += a[i].length === 2 ? 2 : 1; }
  return i < a.length && !/[|>@`\\]|system|getline|close|fflush|print\s*</i.test(a[i]) && !a.slice(i + 1).some((x) => x.startsWith("-"));
};
const SED_ADDRESS = String.raw`(?:\d+|\$|\/[^\/;]*\/)`;
const SED = new RegExp(String.raw`^\s*(?:${SED_ADDRESS}(?:,${SED_ADDRESS})?)?\s*(?:[pdq=]|s([\/|,#])(?:(?!\1)[^;\n])*\1(?:(?!\1)[^;\n])*\1[gIip\d]*)\s*$`);
/** sed that only prints: -n, -E, -r, -e and plain p, d, q or s/…/…/ scripts (never -i, "w file" or "e"). */
const sed: Rule = (a) => {
  const scripts: string[] = [], rest: string[] = [];
  for (let i = 0; i < a.length; i++) {
    if (a[i] === "-e") scripts.push(a[++i] ?? "w");
    else if (a[i].startsWith("-") && a[i] !== "-") { if (!/^-[nEru]+$/.test(a[i])) return false; } else rest.push(a[i]);
  }
  if (!scripts.length) scripts.push(rest.shift() ?? "w");
  return scripts.every((s) => s.split(";").every((x) => !x.trim() || SED.test(x)));
};
/** A plain GET that prints: known read-only options and web addresses only, with no shell variable sent along. */
const fetchOnly = (options: RegExp, valued: RegExp) => (a: string[]) => {
  for (let i = 0; i < a.length; i++) {
    if (valued.test(a[i])) { if (/@|output/i.test(a[++i] ?? "@")) return false; }
    else if (a[i].startsWith("-")) { if (!options.test(a[i])) return false; } else if (/\$/.test(a[i]) || !/^(https?:\/\/)?[\w.:[\]-]+([/?]\S*)?$/i.test(a[i])) return false;
  }
  return a.length > 0;
};
const gitRead: Rule = (a) => /^(status|log|diff|show)$/.test(a[0] || "") || (a[0] === "branch" && a.slice(1).every((x) => /^(-a|-r|-v+|--all|--remotes|--list|--show-current)$/.test(x))) || /^remote -v$/.test(a.join(" "));

/** Read-only commands, and how they must be used to stay so. */
const SAFE: Record<string, Rule> = {
  ls: true, ll: true, cat: true, head: true, tail: true, df: true, du: true, free: true, uptime: true, uname: true, whoami: true, id: true, pwd: true,
  echo: true, printf: true, date: (a) => a.every((x, i) => /^(\+|-u$|--utc$|-R$|-I|--iso-8601|--rfc|-d|--date)/.test(x) || /^(-d|--date)$/.test(a[i - 1] || "")),
  hostname: first(/^(-[fisIAd]+)?$/), ps: true, pgrep: true, grep: true, egrep: true, fgrep: true, rg: without(/^--(pre|host|search-z)/), wc: true, stat: true, file: without(/^-\w*C|^--comp/),
  which: true, type: true, printenv: (a) => a.length > 0 && a.every((x) => /^(PATH|HOME|USER|SHELL|LANG|PWD|TZ)$/.test(x)), journalctl: without(/^--(vac|rot|flu|syn|rel|smart|set|upd|force)/), lsblk: true, nproc: true, lscpu: true, lsb_release: true,
  tree: without(/^-\w*[oR]|^--output/), readlink: true, realpath: true, basename: true, dirname: true, sha256sum: true, md5sum: true, sort: without(/^-[a-zA-Z]*[oT]|^--(o|co|t|f)/), uniq: (a) => operands(a).length < 2,
  cut: true, tr: true, column: true, test: true, true: true, ss: without(/^-\w*[KD]|^--(k|d)/), netstat: true, ping: true,
  ip: first(/^(?:-(?:4|6|br|brief|c|s|o|j|p|d)\s+)*(?:(?:a|addr|address|r|route|l|link)(?:\s+(?:show|list|ls|get)\b.*)?)?$/), top: first(/^-b/), vmstat: true, iostat: true, w: true, last: true,
  node: first(/^(-v|--version)$/), npm: first(/^(-v|--version|ls|list|view)\b/), python3: first(/^(-V|--version)$/), git: both(gitRead, without(/^--(ou|ext|textc)/)),
  systemctl: first(/^(status|is-active|is-enabled|is-failed|list-units|list-timers|show|cat)\b/), service: first(/^\S+ status$/),
  docker: both(first(/^(ps|logs|images|inspect|stats --no-stream|version|info|compose (ps|logs|ls|config))\b/), (a) => a[0] !== "compose" || a[1] !== "config" || !a.some((x) => /^(-o|--ou|--lock)/.test(x))), "docker-compose": both(first(/^(ps|logs|config)\b/), without(/^(-o|--ou|--lock)/)),
  find: without(/^-(delete|exec|ok|fprint|fls)/), sed, awk,
  curl: fetchOnly(/^(-[sSfLIikv46]+|--silent|--show-error|--fail|--location|--head|--include|--insecure|--verbose|--compressed)$/, /^(-m|--max-time|--connect-timeout|--retry|-[sSfLIikv46]*w|--write-out)$/),
  wget: (a) => a.some((x, i) => x === "--spider" || x === "-O-" || x === "-qO-" || (/^-q?O$/.test(x) && a[i + 1] === "-")) && fetchOnly(/^(-q|-S|--spider|-O-|-qO-)$/, /^(-T|-t|-q?O)$/)(a) && a.every((x, i) => !/^-q?O$/.test(a[i - 1] || "") || x === "-"),
  cd: true,
};

export type CommandCheck = { destructive: boolean; reason?: string };

/** A command line as the shell reads it: its commands (split on ; && || | & and new lines), each as words with the
 *  quotes and backslashes taken off. Undefined when a quote is left open or braces would expand into other words. */
function commands(cmd: string): string[][] | undefined {
  const out: string[][] = []; let words: string[] = [], cur = "", has = false, q = "";
  const word = () => { if (has) words.push(cur); cur = ""; has = false; };
  const end = () => { word(); if (words.length) out.push(words); words = []; };
  for (let i = 0; i < cmd.length; i++) {
    const c = cmd[i];
    if (q === "'") { if (c === "'") q = ""; else cur += c; continue; }
    if (c === "\\") { const n = cmd[++i]; if (n === undefined) return undefined; if (n === "\n") continue; has = true; cur += q && !/["\\$`]/.test(n) ? "\\" + n : n; continue; }
    if (q) { if (c === '"') q = ""; else cur += c; continue; }
    if (c === "'" || c === '"') { if (cur.endsWith("$")) return undefined; q = c; has = true; continue; }
    if (c === "{" && /^\{[^}\s]*(,|\.\.)/.test(cmd.slice(i))) return undefined;
    // "2>&1" and "&>" redirect output; only a lone "&" (run in the background) ends a command.
    if (c === "&" && (cmd[i - 1] === ">" || cmd[i + 1] === ">")) { has = true; cur += c; continue; }
    if (c === ";" || c === "\n" || c === "|" || c === "&") { end(); continue; }
    if (/\s/.test(c)) { word(); continue; }
    has = true; cur += c;
  }
  if (q) return undefined;
  end();
  return out;
}
/** Output sent to /dev/null or to another output isn't an argument. */
const REDIRECT = /^(?:\d?>&\d|(?:\d|&)?>{1,2}\/dev\/null)$/;

export function classifyCommand(command: string): CommandCheck {
  const cmd = command.trim();
  if (!cmd) return { destructive: true, reason: "empty command" };
  if (/\$\(|`|<\(|>\(/.test(cmd)) return { destructive: true, reason: "runs a nested command" };
  // Redirection into anything but /dev/null writes a file.
  if (/(^|[^\d&])>{1,2}\|?\s*(?!\/dev\/null(?![\w./-]))\S/.test(cmd.replace(/\d?>&\d/g, "")) || /(^|\s)\d>{1,2}\s*(?!\/dev\/null(?![\w./-])|&)\S/.test(cmd) || /&>{1,2}\s*(?!\/dev\/null(?![\w./-]))\S/.test(cmd)) return { destructive: true, reason: "writes to a file" };
  const parts = commands(cmd.replace(/(>{1,2})\s+(?=\/dev\/null)/g, "$1"));
  if (!parts) return { destructive: true, reason: "is written in a way that can't be checked" };
  for (const part of parts) {
    const [name, ...rest] = part, args = rest.filter((x) => !REDIRECT.test(x));
    if (/^(sudo|su|doas)$/.test(name)) return { destructive: true, reason: "runs as the administrator" };
    if (/^\w+\+?=/.test(name)) return { destructive: true, reason: "changes how a command runs" };
    const rule = Object.hasOwn(SAFE, name) ? SAFE[name] : undefined;
    if (!rule) return { destructive: true, reason: `"${name}" can change the server` };
    if (rule !== true && !rule(args)) return { destructive: true, reason: `"${(name + " " + (args[0] || "")).trim().slice(0, 60)}" can change the server or send data out` };
  }
  return { destructive: false };
}

/** What vps.run_command sends back: at most this many characters of output. */
export const OUTPUT_CAP = 8000;
export function capOutput(text: string, cap = OUTPUT_CAP) {
  return text.length <= cap ? { text, truncated: false } : { text: text.slice(0, cap / 4) + `\n…(${text.length - cap} characters cut)…\n` + text.slice(-(cap * 3) / 4), truncated: true };
}
