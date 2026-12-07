import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

/**
 * What a chat program run from Clem may see and touch.
 *
 * Environment: only an allowlist of ordinary system variables reaches the program (where Windows and the toolchains
 * live, the user's locale), never Clem's own variables, API keys, tokens or settings such as NODE_OPTIONS. TEMP and
 * TMP point into the run's own scratch folder.
 *
 * Windows: the program itself runs through a small launcher (compiled once from the C# below with the .NET Framework
 * compiler every Windows 10/11 has) that starts it
 *  - at low integrity with every privilege removed, so it cannot write to the person's files, Clem's data, the
 *    registry or startup folders, cannot open or inject into Clem or other normal programs, and cannot drive their
 *    windows; it can write only to its scratch folder, which is labelled low integrity;
 *  - inside a job object that ends it and everything it starts when the run ends, and that blocks the clipboard,
 *    system settings, shutting Windows down, and switching desktops.
 * It can still read files the person can read and use the network: blocking those needs an AppContainer, which
 * installed compilers, JDKs and Clem's own runtime folders are not set up to work inside.
 * If the launcher cannot be built or started on a computer, the run goes ahead without it (still with the cleaned
 * environment and its own folder) rather than Run breaking.
 */

const windows = process.platform === "win32";

const KEEP = /^(PATH|PATHEXT|SYSTEMROOT|WINDIR|SYSTEMDRIVE|COMSPEC|OS|PROCESSOR_ARCHITECTURE|PROCESSOR_ARCHITEW6432|PROCESSOR_IDENTIFIER|PROCESSOR_LEVEL|PROCESSOR_REVISION|NUMBER_OF_PROCESSORS|PROGRAMFILES|PROGRAMFILES\(X86\)|PROGRAMW6432|COMMONPROGRAMFILES|COMMONPROGRAMFILES\(X86\)|COMMONPROGRAMW6432|PROGRAMDATA|ALLUSERSPROFILE|PUBLIC|USERNAME|USERDOMAIN|COMPUTERNAME|USERPROFILE|HOMEDRIVE|HOMEPATH|HOME|USER|LOGNAME|APPDATA|LOCALAPPDATA|LANG|LANGUAGE|LC_[A-Z]+|TZ|TERM|JAVA_HOME|GOROOT|RUSTUP_HOME|CARGO_HOME|DOTNET_ROOT|R_HOME)$/i;

/** The environment a run gets: the allowlisted system variables, the language's own settings, and a private TEMP. */
export function runEnv(base: NodeJS.ProcessEnv, extra: Record<string, string> = {}, temp?: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [name, value] of Object.entries(base)) if (value !== undefined && KEEP.test(name)) env[name] = value;
  Object.assign(env, extra);
  if (temp) env.TEMP = env.TMP = env.TMPDIR = temp;
  return env;
}

/** Exit code the launcher uses when it could not start the program at all (nothing ran). */
export const SANDBOX_SETUP_FAILED = 0x0c1e0001;

const SOURCE = String.raw`using System;
using System.Runtime.InteropServices;
using System.Text;

static class ClemSandbox {
  const int SetupFailed = 0x0C1E0001;
  [StructLayout(LayoutKind.Sequential)] struct SidAndAttributes { public IntPtr Sid; public uint Attributes; }
  [StructLayout(LayoutKind.Sequential)] struct MandatoryLabel { public SidAndAttributes Label; }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct StartupInfo {
    public int cb; public string lpReserved, lpDesktop, lpTitle;
    public int dwX, dwY, dwXSize, dwYSize, dwXCountChars, dwYCountChars, dwFillAttribute, dwFlags;
    public short wShowWindow, cbReserved2; public IntPtr lpReserved2, hStdInput, hStdOutput, hStdError; }
  [StructLayout(LayoutKind.Sequential)] struct ProcessInformation { public IntPtr hProcess, hThread; public int dwProcessId, dwThreadId; }
  [StructLayout(LayoutKind.Sequential)] struct BasicLimits {
    public long PerProcessUserTimeLimit, PerJobUserTimeLimit; public uint LimitFlags;
    public UIntPtr MinimumWorkingSetSize, MaximumWorkingSetSize; public uint ActiveProcessLimit;
    public UIntPtr Affinity; public uint PriorityClass, SchedulingClass; }
  [StructLayout(LayoutKind.Sequential)] struct IoCounters { public ulong A, B, C, D, E, F; }
  [StructLayout(LayoutKind.Sequential)] struct ExtendedLimits {
    public BasicLimits Basic; public IoCounters Io;
    public UIntPtr ProcessMemoryLimit, JobMemoryLimit, PeakProcessMemoryUsed, PeakJobMemoryUsed; }
  [StructLayout(LayoutKind.Sequential)] struct UiRestrictions { public uint Class; }

  [DllImport("kernel32.dll")] static extern IntPtr GetCurrentProcess();
  [DllImport("kernel32.dll")] static extern IntPtr GetStdHandle(int which);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool SetHandleInformation(IntPtr h, uint mask, uint flags);
  [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern IntPtr CreateJobObjectW(IntPtr attributes, string name);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool SetInformationJobObject(IntPtr job, int kind, ref ExtendedLimits info, int size);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool SetInformationJobObject(IntPtr job, int kind, ref UiRestrictions info, int size);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
  [DllImport("kernel32.dll", SetLastError = true)] static extern int ResumeThread(IntPtr thread);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool TerminateProcess(IntPtr process, uint code);
  [DllImport("kernel32.dll")] static extern uint WaitForSingleObject(IntPtr h, uint ms);
  [DllImport("kernel32.dll")] static extern bool GetExitCodeProcess(IntPtr process, out uint code);
  [DllImport("advapi32.dll", SetLastError = true)] static extern bool OpenProcessToken(IntPtr process, uint access, out IntPtr token);
  [DllImport("advapi32.dll", SetLastError = true)] static extern bool CreateRestrictedToken(IntPtr token, uint flags, uint disableCount, IntPtr disable, uint deleteCount, IntPtr delete, uint restrictCount, IntPtr restrict, out IntPtr result);
  [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool ConvertStringSidToSidW(string text, out IntPtr sid);
  [DllImport("advapi32.dll")] static extern int GetLengthSid(IntPtr sid);
  [DllImport("advapi32.dll", SetLastError = true)] static extern bool SetTokenInformation(IntPtr token, int kind, ref MandatoryLabel info, int size);
  [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool CreateProcessAsUserW(IntPtr token, string app, StringBuilder command, IntPtr pa, IntPtr ta, bool inherit, uint flags, IntPtr env, string cwd, ref StartupInfo si, out ProcessInformation pi);

  static int Fail(string step) {
    Console.Error.WriteLine("clem-sandbox: " + step + " failed (" + Marshal.GetLastWin32Error() + ")");
    return SetupFailed;
  }

  // Everything after this launcher's own name on its command line, exactly as the caller quoted it.
  static string Rest(string line) {
    int i = 0;
    if (line.Length > 0 && line[0] == '"') { i = line.IndexOf('"', 1); i = i < 0 ? line.Length : i + 1; }
    else { while (i < line.Length && line[i] != ' ' && line[i] != '\t') i++; }
    return line.Substring(i).TrimStart(' ', '\t');
  }

  static int Main() {
    string command = Rest(Environment.CommandLine);
    if (command.Length == 0) { Console.Error.WriteLine("clem-sandbox: nothing to run"); return SetupFailed; }
    IntPtr token, low, sid;
    if (!OpenProcessToken(GetCurrentProcess(), 0x02000000, out token)) return Fail("OpenProcessToken");
    // DISABLE_MAX_PRIVILEGE: every privilege but change-notify is removed.
    if (!CreateRestrictedToken(token, 0x1, 0, IntPtr.Zero, 0, IntPtr.Zero, 0, IntPtr.Zero, out low)) return Fail("CreateRestrictedToken");
    if (!ConvertStringSidToSidW("S-1-16-4096", out sid)) return Fail("ConvertStringSidToSid");
    MandatoryLabel label = new MandatoryLabel();
    label.Label.Sid = sid; label.Label.Attributes = 0x20;
    if (!SetTokenInformation(low, 25, ref label, Marshal.SizeOf(typeof(MandatoryLabel)) + GetLengthSid(sid))) return Fail("SetTokenInformation");

    IntPtr job = CreateJobObjectW(IntPtr.Zero, null);
    if (job == IntPtr.Zero) return Fail("CreateJobObject");
    ExtendedLimits limits = new ExtendedLimits();
    // KILL_ON_JOB_CLOSE | DIE_ON_UNHANDLED_EXCEPTION
    limits.Basic.LimitFlags = 0x2000 | 0x400;
    if (!SetInformationJobObject(job, 9, ref limits, Marshal.SizeOf(typeof(ExtendedLimits)))) return Fail("SetInformationJobObject");
    UiRestrictions ui = new UiRestrictions();
    // Clipboard read and write, system parameters, display settings, global atoms, desktops, shutting down.
    ui.Class = 0x02 | 0x04 | 0x08 | 0x10 | 0x20 | 0x40 | 0x80;
    if (!SetInformationJobObject(job, 4, ref ui, Marshal.SizeOf(typeof(UiRestrictions)))) return Fail("SetInformationJobObject(UI)");

    StartupInfo si = new StartupInfo();
    si.cb = Marshal.SizeOf(typeof(StartupInfo));
    si.dwFlags = 0x100; // STARTF_USESTDHANDLES
    si.hStdInput = GetStdHandle(-10); si.hStdOutput = GetStdHandle(-11); si.hStdError = GetStdHandle(-12);
    foreach (IntPtr h in new IntPtr[] { si.hStdInput, si.hStdOutput, si.hStdError }) if (h != IntPtr.Zero && h != new IntPtr(-1)) SetHandleInformation(h, 1, 1);
    ProcessInformation pi;
    // CREATE_SUSPENDED, so the program is in the job before it runs a single instruction.
    if (!CreateProcessAsUserW(low, null, new StringBuilder(command, command.Length + 1), IntPtr.Zero, IntPtr.Zero, true, 0x4, IntPtr.Zero, null, ref si, out pi)) return Fail("CreateProcessAsUser");
    if (!AssignProcessToJobObject(job, pi.hProcess)) { TerminateProcess(pi.hProcess, 1); return Fail("AssignProcessToJobObject"); }
    ResumeThread(pi.hThread);
    WaitForSingleObject(pi.hProcess, 0xFFFFFFFF);
    uint code;
    GetExitCodeProcess(pi.hProcess, out code);
    return unchecked((int)code);
  }
}
`;

const compiled = new Map<string, Promise<string | undefined>>();

/** Path of the sandbox launcher in `folder`, compiling it the first time; undefined where it cannot be had. */
export function sandboxLauncher(folder: string) {
  if (!windows) return Promise.resolve(undefined);
  const hash = createHash("sha256").update(SOURCE).digest("hex").slice(0, 12);
  const exePath = join(folder, `clem-sandbox-${hash}.exe`);
  let job = compiled.get(exePath);
  if (!job) {
    job = (async () => {
      if (existsSync(exePath)) return exePath;
      const root = process.env.SystemRoot || "C:\\Windows";
      const csc = [join(root, "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe"), join(root, "Microsoft.NET", "Framework", "v4.0.30319", "csc.exe")].find(existsSync);
      if (!csc) return undefined;
      await mkdir(folder, { recursive: true });
      const source = join(folder, `clem-sandbox-${hash}.cs`), partial = exePath + ".part.exe";
      await writeFile(source, SOURCE);
      const ok = await new Promise<boolean>((resolve) => execFile(csc, ["/nologo", "/target:exe", "/optimize+", "/platform:anycpu", `/out:${partial}`, source], { windowsHide: true, timeout: 120_000 }, (error) => resolve(!error)));
      await rm(source, { force: true });
      if (!ok || !existsSync(partial)) { await rm(partial, { force: true }); return undefined; }
      await rename(partial, exePath);
      return exePath;
    })().catch(() => undefined);
    compiled.set(exePath, job);
    // A failed build is tried again on a later run.
    void job.then((path) => { if (!path) compiled.delete(exePath); });
  }
  return job;
}

/** Labels a run's folder low integrity (inherited by everything created in it), so a sandboxed program can write
 *  there and nowhere else. Resolves false when it could not. */
export function lowIntegrityFolder(dir: string) {
  if (!windows) return Promise.resolve(false);
  const icacls = join(process.env.SystemRoot || "C:\\Windows", "System32", "icacls.exe");
  return new Promise<boolean>((resolve) => {
    const child = spawn(existsSync(icacls) ? icacls : "icacls", [dir, "/setintegritylevel", "(OI)(CI)L"], { windowsHide: true, stdio: "ignore" });
    child.on("error", () => resolve(false));
    child.on("close", (code) => resolve(code === 0));
  });
}
