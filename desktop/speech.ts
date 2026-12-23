import { fork, type ChildProcess } from "node:child_process";
import { createWriteStream } from "node:fs";
import { mkdir, rename, rm, stat, statfs } from "node:fs/promises";
import { join } from "node:path";
import { sha256File } from "./cli-install.ts";

/**
 * Transcribe in the message box: speech to text on this PC, with nothing sent anywhere. The model is Cohere Transcribe 2
 * (Apache 2.0; 14 languages, Arabic, German and English among them, heard without being told which), downloaded once,
 * the first time someone presses the microphone. docs/FEATURES.md "Transcribe" has why this one.
 */
export type SpeechModel = { file: string; url: string; size: number; sha256: string };
export const SPEECH_MODEL: SpeechModel = {
  file: "cohere-transcribe-2.0-Q5_K_M.gguf",
  url: "https://huggingface.co/handy-computer/cohere-transcribe-2.0-gguf/resolve/c5ee570b152bafdede71a08da15a10526d889209/cohere-transcribe-2.0-Q5_K_M.gguf",
  size: 1_660_023_168,
  sha256: "dc4636fdfaee6f073eedc9f596277571b0d8ae978d5cb350aea1b68f9b1d6c72",
};
export type SpeechStatus = { phase: "missing" | "downloading" | "ready"; got: number; size: number; error?: string };

/** The model leaves memory after this long without a recording. */
const IDLE = 5 * 60_000;
const OFFLINE = "The speech model could not be downloaded. Check your internet connection and try again; it carries on from where it stopped.";
type Reply = { id: number; ok: boolean; text?: string; error?: string };

export class Speech {
  private job?: { stop: AbortController; done: Promise<void> };
  private got = 0;
  private error?: string;
  private child?: ChildProcess;
  private waiting = new Map<number, { resolve: (r: Reply) => void; reject: (e: Error) => void }>();
  private next = 1;
  private idle?: NodeJS.Timeout;
  /** "auto" uses the graphics card when it can; a crash there moves this run of Clem to the processor. */
  private backend = "auto";
  private folder: string;
  private worker: string;
  private model: SpeechModel;
  private fetcher: typeof fetch;

  constructor(options: { folder: string; worker: string; model?: SpeechModel; fetcher?: typeof fetch }) {
    this.folder = options.folder;
    this.worker = options.worker;
    this.model = options.model || SPEECH_MODEL;
    this.fetcher = options.fetcher || fetch;
  }

  private get path() { return join(this.folder, this.model.file); }
  // Renamed into place only once its checksum matched, so a file here at its full size is the model.
  private async ready() { return (await stat(this.path).catch(() => undefined))?.size === this.model.size; }

  async status(): Promise<SpeechStatus> {
    const size = this.model.size;
    if (this.job) return { phase: "downloading", got: this.got, size };
    if (await this.ready()) return { phase: "ready", got: size, size };
    return { phase: "missing", got: 0, size, ...(this.error ? { error: this.error } : {}) };
  }

  /** Starts the one-time download, or joins the one running; `status` follows it. */
  async download() {
    if (!this.job && !(await this.ready()) && !this.job) {
      const stop = new AbortController();
      this.error = undefined;
      this.got = 0;
      const done = this.fetchModel(stop.signal)
        .catch((e: Error) => { if (!stop.signal.aborted) this.error = e.message; })
        .finally(() => { this.job = undefined; });
      this.job = { stop, done };
    }
    return this.status();
  }
  /** Stops the download; what arrived is kept for next time. */
  async cancel() { this.job?.stop.abort(); await this.job?.done; return this.status(); }

  private async fetchModel(signal: AbortSignal) {
    const { url, size, sha256 } = this.model, part = this.path + ".part";
    await mkdir(this.folder, { recursive: true });
    let have = (await stat(part).catch(() => undefined))?.size || 0;
    if (have > size) { await rm(part, { force: true }); have = 0; }
    const disk = await statfs(this.folder).catch(() => undefined);
    if (disk && disk.bavail * disk.bsize < size - have + 500e6) throw Error(`Transcribing needs ${((size - have) / 1e9).toFixed(1)} GB of free space for its speech model. Free some space and try again.`);
    this.got = have;
    if (have < size) {
      const response = await this.fetcher(url, { headers: { "user-agent": "Clem", ...(have ? { range: `bytes=${have}-` } : {}) }, redirect: "follow", signal }).catch(() => { throw Error(OFFLINE); });
      if (!response.ok || !response.body) throw Error(OFFLINE);
      // A server that ignored the range sends the whole file again.
      if (response.status !== 206) this.got = 0;
      const out = createWriteStream(part, { flags: this.got ? "a" : "w" });
      let failed: Error | undefined;
      out.on("error", (e) => { failed = e; });
      const reader = response.body.getReader();
      try {
        for (;;) {
          const { done, value } = await reader.read().catch(() => { throw Error(OFFLINE); });
          if (failed) throw Error("The speech model could not be saved on this PC: " + failed.message);
          if (done) break;
          this.got += value.length;
          if (!out.write(value)) await new Promise<void>((go) => { const on = () => { out.off("drain", on); out.off("error", on); go(); }; out.on("drain", on); out.on("error", on); });
        }
      } finally { await new Promise<void>((go) => { if (failed) go(); else out.end(() => go()); }); }
      if (this.got < size) throw Error(OFFLINE);
    }
    if ((await sha256File(part)) !== sha256) { await rm(part, { force: true }); throw Error("The speech model did not match its published checksum, so it was not used. Try again."); }
    signal.throwIfAborted();
    await rename(part, this.path);
  }

  /** Loads the model while the person is still speaking, so the words come soon after they stop. */
  async warm() { if (await this.ready()) await this.ask({ op: "load" }).catch(() => {}); return { ok: true }; }

  /** What was said in `audio` (16 kHz, one channel); empty when nobody spoke. */
  async text(audio: Float32Array) {
    if (!(await this.ready())) throw Error("The speech model is not on this PC yet.");
    const reply = await this.ask({ op: "text", audio }).catch((e: Error) => {
      if (this.backend !== "auto") throw e;
      this.backend = "cpu";
      return this.ask({ op: "text", audio });
    });
    return reply.text || "";
  }

  stop() { clearTimeout(this.idle); this.job?.stop.abort(); this.end(); }

  private end(why = "Clem could not transcribe that. Try again.") {
    const child = this.child;
    this.child = undefined;
    child?.kill();
    for (const w of this.waiting.values()) w.reject(Error(why));
    this.waiting.clear();
  }

  private process() {
    if (this.child) return this.child;
    const child = fork(this.worker, [this.path, this.backend], { serialization: "advanced", windowsHide: true, stdio: ["ignore", "ignore", "pipe", "ipc"], env: { ...process.env, ELECTRON_RUN_AS_NODE: "1", NODE_NO_WARNINGS: "1" } } as Parameters<typeof fork>[2]);
    let log = "";
    child.stderr?.on("data", (d: Buffer) => { log = (log + d).slice(-2000); });
    child.on("message", (reply: Reply) => { const w = this.waiting.get(reply.id); this.waiting.delete(reply.id); w?.resolve(reply); });
    const gone = (why: string) => {
      if (this.child !== child) return;
      console.warn("Speech worker stopped:", why, log.trim().slice(-500));
      this.end("Clem could not transcribe that. Try again; if it keeps happening, install Microsoft’s Visual C++ Redistributable (x64), which the speech model needs.");
    };
    child.on("error", (e) => gone(e.message));
    child.on("exit", (code) => gone("exit " + code));
    return this.child = child;
  }

  private async ask(message: { op: "load" | "text"; audio?: Float32Array }) {
    clearTimeout(this.idle);
    const child = this.process(), id = this.next++;
    try {
      const reply = await new Promise<Reply>((resolve, reject) => {
        this.waiting.set(id, { resolve, reject });
        child.send({ id, ...message }, (e) => { if (e && this.waiting.delete(id)) reject(e); });
      });
      if (!reply.ok) { this.end(); throw Error("Clem could not transcribe that: " + reply.error); }
      return reply;
    } finally {
      clearTimeout(this.idle);
      if (!this.waiting.size) { this.idle = setTimeout(() => this.end(), IDLE); this.idle.unref(); }
    }
  }
}
