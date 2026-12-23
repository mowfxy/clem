import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import type { SpeechStatus } from "../../desktop/speech";
import { joinSaid, placeWords, quietest } from "../../core/dictation";
import { desktop } from "../desktop/bridge";
import { Icon } from "../Icons";
import { still } from "../WobbleMark";
import micSteps from "./mic-steps.js?url&no-inline";
import "./transcribe.css";

// A recording is counted in steps of 80 ms. The words so far are read again and again while the person speaks; past
// 25 seconds the earlier part is cut at a quiet moment and kept, so each reading, the last one too, stays short.
const RATE = 16_000, STEP = 1280, second = RATE / STEP;
const LONGEST = 600 * second, CUT = 25 * second, QUIET = 0.006;
type Phase = "idle" | "downloading" | "starting" | "recording" | "writing";
type Take = { stream: MediaStream; context: AudioContext; steps: Float32Array[]; levels: number[]; last: number; from: number; done: string; over: boolean; reading: Promise<void>; box?: string; at: [number, number] };
export type Spoken = { words: string; at: [number, number]; box?: string; send: boolean };

const reason = (e: unknown) => {
  const { name, message } = (e || {}) as Error;
  if (name === "NotAllowedError") return "Clem can’t use the microphone. Allow it for desktop apps in Windows Settings → Privacy & security → Microphone, then try again.";
  if (name === "NotFoundError") return "No microphone was found. Connect one and try again.";
  if (name === "NotReadableError") return "The microphone could not be used. Another app may be holding it; try again.";
  return String(message || e).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, "");
};
const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
const speech = (op: "status" | "download" | "cancel" | "warm") => desktop!.invoke({ action: "speech", op }) as Promise<SpeechStatus>;
async function read(t: Take, to: number) {
  const steps = t.steps.slice(t.from, to), audio = new Float32Array(steps.length * STEP);
  steps.forEach((s, i) => audio.set(s, i * STEP));
  return String((await desktop!.invoke({ action: "speechText", audio })).text || "");
}

/** Speak instead of typing, for one message box: the words show in it while the person talks, and land where the caret
 *  was. Only the main thread's, chats' and projects' boxes use it, in the desktop app, where the speech model runs
 *  (desktop/speech.ts). `box` names the draft being written, so words spoken for one thread never land in another. */
export function useTranscribe({ box, field, onSpoken, onNotice }: { box?: string; field: RefObject<HTMLTextAreaElement | null>; onSpoken: (spoken: Spoken) => void; onNotice: (message: string) => void }) {
  const [phase, setPhase] = useState<Phase>("idle"), [percent, setPercent] = useState(0), [words, setWords] = useState("");
  const take = useRef<Take | null>(null), alive = useRef(true);
  const out = useRef({ onSpoken, onNotice }); out.current = { onSpoken, onNotice };
  const follow = (s: SpeechStatus) => { setPercent(Math.floor((s.got / s.size) * 100)); setPhase(s.phase === "downloading" ? "downloading" : "idle"); };

  /** Ends the recording: its words go in the box ("write"), are sent with it ("send"), or are thrown away ("drop"). */
  const finish = async (how: "write" | "send" | "drop") => {
    const t = take.current;
    if (!t || t.over) return;
    t.over = true;
    if (how !== "drop") { setPhase("writing"); await wait(120); }
    for (const track of t.stream.getTracks()) track.stop();
    void t.context.close().catch(() => {});
    try {
      if (how === "drop") return;
      await t.reading;
      if (t.steps.length > t.from) t.done = joinSaid(t.done, await read(t, t.steps.length));
      if (t.done) out.current.onSpoken({ words: t.done, at: t.at, box: t.box, send: how === "send" });
      else out.current.onNotice("No words were heard. Check that the right microphone is chosen in Windows, then try again.");
    } catch (e) { out.current.onNotice(reason(e)); }
    finally { take.current = null; if (alive.current) { setWords(""); setPhase("idle"); } }
  };
  const end = useRef(finish); end.current = finish;

  /** Reads what has been said so far, over and over, resting as long as each reading took so a slow PC keeps up. */
  const listen = async (t: Take) => {
    let seen = 0, rest = 500;
    while (!t.over) {
      await wait(rest);
      const now = t.steps.length;
      if (t.over || now - t.from < second * 0.8 || !t.levels.slice(seen, now).some((l) => l > QUIET)) continue;
      const began = performance.now(), cut = now - t.from > CUT ? quietest(t.levels, now - 10 * second, now - second) : 0;
      const text = await read(t, cut || now);
      if (cut) { t.done = joinSaid(t.done, text); t.from = cut; } else seen = now;
      if (take.current === t && alive.current) setWords(cut ? t.done : joinSaid(t.done, text));
      rest = Math.min(4000, Math.max(350, performance.now() - began));
    }
  };

  const start = async () => {
    const el = field.current, length = el?.value.length ?? 0, at: [number, number] = [el?.selectionStart ?? length, el?.selectionEnd ?? length];
    setPhase("starting");
    let stream: MediaStream | undefined;
    try {
      const status = await speech("status");
      if (status.phase !== "ready") { follow(await speech("download")); return; }
      stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, autoGainControl: true, echoCancellation: false, noiseSuppression: false } });
      void speech("warm").catch(() => {});
      const context = new AudioContext({ sampleRate: RATE });
      await context.audioWorklet.addModule(micSteps);
      if (!alive.current) { for (const track of stream.getTracks()) track.stop(); void context.close(); return; }
      const t: Take = { stream, context, steps: [], levels: [], last: performance.now(), from: 0, done: "", over: false, reading: Promise.resolve(), box, at };
      const mic = new AudioWorkletNode(context, "mic-steps", { numberOfOutputs: 0, channelCount: 1, channelCountMode: "explicit" });
      mic.port.onmessage = ({ data }: MessageEvent<Float32Array>) => {
        t.steps.push(data);
        t.levels.push(Math.sqrt(data.reduce((sum, v) => sum + v * v, 0) / data.length));
        t.last = performance.now();
        if (t.steps.length >= LONGEST) void end.current("write");
      };
      context.createMediaStreamSource(stream).connect(mic);
      // The microphone was unplugged: what was said until then is kept.
      stream.getAudioTracks()[0].onended = () => void end.current("write");
      take.current = t;
      setWords("");
      setPhase("recording");
      // A reading that fails only stops the live words; the last one, when the person is done, says what went wrong.
      t.reading = listen(t).catch(() => {});
    } catch (e) {
      for (const track of stream?.getTracks() || []) track.stop();
      if (alive.current) setPhase("idle");
      out.current.onNotice(reason(e));
    }
  };

  useEffect(() => {
    alive.current = true;
    // A download started from another box is shown here too; one Clem started itself stays quiet until the microphone is pressed.
    if (desktop) void speech("status").then((s) => { if (alive.current && s?.phase === "downloading" && !s.quiet) follow(s); }).catch(() => {});
    return () => { alive.current = false; void end.current("drop"); };
  }, []);
  // Leaving a thread mid-sentence writes the words into that thread's draft.
  useEffect(() => { if (take.current && take.current.box !== box) void end.current("write"); }, [box]);
  useEffect(() => {
    if (phase !== "downloading") return;
    const timer = setInterval(() => void speech("status").then((s) => {
      if (!alive.current) return;
      follow(s);
      if (s.phase === "ready") out.current.onNotice("Transcribe is ready. Press the microphone and talk.");
      else if (s.phase === "missing" && s.error) out.current.onNotice(s.error);
    }).catch(() => {}), 700);
    return () => clearInterval(timer);
  }, [phase === "downloading"]);
  // The text box is away while the person speaks, so its keys are heard here: Enter sends, Esc throws the recording away.
  useEffect(() => {
    if (phase !== "recording") return;
    const key = (e: KeyboardEvent) => {
      const on = e.target as HTMLElement | null;
      if (e.key !== "Escape" && (e.key !== "Enter" || e.shiftKey || on?.closest?.("button,a,input,textarea,[role=dialog]"))) return;
      e.preventDefault(); e.stopPropagation();
      void end.current(e.key === "Enter" ? "send" : "drop");
    };
    addEventListener("keydown", key, true);
    return () => removeEventListener("keydown", key, true);
  }, [phase === "recording"]);

  return { phase, percent, words, take, box, speaking: phase === "recording" || phase === "writing", start, finish, stopDownload: () => void speech("cancel").then(follow).catch(() => {}) };
}
type Transcriber = ReturnType<typeof useTranscribe>;

/** The microphone, or how far its one-time download is. */
export function MicButton({ speech: s, disabled }: { speech: Transcriber; disabled?: boolean }) {
  if (!desktop) return null;
  if (s.phase === "downloading") return (
    <button type="button" className="transcribe-get" title="Transcribing runs on this PC. Clem is downloading its speech model, 1.7 GB, once. Press to stop." aria-label={`Downloading the speech model, ${s.percent}%. Stop`} onClick={s.stopDownload}>
      <span>Speech model {s.percent}%</span><Icon name="close" size={12} />
    </button>
  );
  return <button type="button" className="icon-button" aria-label="Transcribe" title="Transcribe" disabled={disabled || s.phase !== "idle"} onClick={() => void s.start()}><Icon name="mic" size={18} /></button>;
}

/** What is being said, in the text box's place and its type, between the words already written there. */
export function LiveWords({ speech: s, field, value }: { speech: Transcriber; field: RefObject<HTMLTextAreaElement | null>; value: string }) {
  const root = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!field.current || !root.current) return;
    const css = getComputedStyle(field.current);
    for (const k of ["fontFamily", "fontSize", "fontWeight", "lineHeight", "letterSpacing", "paddingTop", "paddingRight", "paddingBottom", "paddingLeft", "minHeight", "maxHeight"] as const) root.current.style[k] = css[k];
  }, []);
  useLayoutEffect(() => { root.current?.querySelector(".live-caret")?.scrollIntoView({ block: "nearest" }); }, [s.words]);
  const [from, to] = s.take.current?.at ?? [value.length, value.length], { before, said, after } = placeWords(value, from, to, s.words);
  return <div className="live-words" ref={root} dir="auto">{before}<em>{said || (value ? "" : "Listening…")}</em><i className="live-caret" aria-hidden="true" />{after}</div>;
}

/** The sound of the recording, drifting left: a dot for quiet, a bar as tall as the voice is loud. */
function Wave({ speech: s }: { speech: Transcriber }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const finish = useRef(s.finish); finish.current = s.finish;
  // The box went off screen with the page it was on: the words are kept in its draft.
  useEffect(() => { const el = canvas.current!; return () => void setTimeout(() => { if (!el.isConnected) void finish.current("write"); }); }, []);
  useEffect(() => {
    const el = canvas.current!, pen = el.getContext("2d")!, calm = still(), GAP = 7;
    let frame = 0;
    const draw = () => {
      frame = requestAnimationFrame(draw);
      const t = s.take.current;
      if (!t) return;
      const ratio = devicePixelRatio || 1, wide = el.clientWidth, high = el.clientHeight;
      if (el.width !== Math.round(wide * ratio) || el.height !== Math.round(high * ratio)) { el.width = Math.round(wide * ratio); el.height = Math.round(high * ratio); }
      pen.setTransform(ratio, 0, 0, ratio, 0, 0);
      pen.clearRect(0, 0, wide, high);
      pen.fillStyle = getComputedStyle(el).color;
      const drift = calm || t.over ? 0 : Math.min(1, (performance.now() - t.last) / 80) * GAP, count = t.levels.length;
      for (let i = 0, x = wide - 2 - drift; x > 0; i++, x -= GAP) {
        const level = t.levels[count - 1 - i] ?? 0, tall = level < QUIET ? 2 : Math.min(high, 4 + Math.sqrt(Math.min(1, level * 4)) * (high - 4));
        pen.globalAlpha = Math.min(1, x / 24) * (level < QUIET ? 0.6 : 1);
        pen.beginPath(); pen.roundRect(x, (high - tall) / 2, 2, tall, 1); pen.fill();
      }
    };
    draw();
    return () => cancelAnimationFrame(frame);
  }, []);
  return <canvas ref={canvas} className="live-wave" aria-hidden="true" />;
}

/** While the person speaks: the waveform across the box, Stop (keeps the words in the box) and Send. */
export function SpeakingBar({ speech: s, sendLabel = "Send message" }: { speech: Transcriber; sendLabel?: string }) {
  const writing = s.phase === "writing";
  return <>
    <Wave speech={s} />
    <span className="live-said" role="status">{writing ? "Writing it down" : "Listening"}</span>
    <div className={`composer-tools live-tools ${writing ? "writing" : ""}`}>
      <button type="button" className="live-stop" aria-label="Stop and transcribe" title="Stop and keep the words here. Esc throws them away." disabled={writing} onClick={() => void s.finish("write")}><i /></button>
      <button type="button" className="send-button" aria-label={sendLabel} disabled={writing} onClick={() => void s.finish("send")}><Icon name="up" size={22} /></button>
    </div>
  </>;
}
