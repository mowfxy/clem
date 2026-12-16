import { useEffect, useState } from "react";
import type { Model } from "../../core/types";
import { desktop } from "../desktop/bridge";
import { ModelSelector } from "../ModelSelector";
import { SettingsCard, SettingRow } from "./SettingsParts";

export type Organizer = { model?: string; reasoning?: string };
type LogRow = { key: string; sweep: string; text: string; status: string; at: number; undo: boolean; type: string };

const time = (t: number) => new Date(t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
const STATUS: Record<string, string> = { applied: "Done", apply: "Doing it…", undone: "Undone", confirm: "Waiting for you", dismissed: "Skipped", failed: "Couldn’t do it", said: "Told you", held: "Kept for your next update" };

/** Settings → Proactivity. Clem's organizer runs the main thread and every job Clem does on its own; below it, only
 *  what it did today, with Undo. Reminders, routines, watches, mutes, quiet hours and study time are not shown here:
 *  the person sees and changes them by telling Clem (user, 2026-11-12 and 2026-12-16). */
export function ProactivitySettings({ models, organizer, fallback, onChange, onConnect, onUndo }: { models: Model[]; organizer?: Organizer; fallback: string; onChange: (next: Organizer) => void; onConnect: () => void; onUndo?: (key: string) => Promise<unknown> }) {
  const chosen = organizer?.model && models.some((m) => m.id === organizer.model) ? organizer.model : fallback;
  const effort = organizer?.reasoning ?? models.find((m) => m.id === chosen)?.defaultReasoningEffort ?? "";
  const unset = !organizer?.model;
  return <>
    <SettingsCard title="Clem’s organizer" note="It runs your main thread and decides on its own what is worth telling you. Anything you want it to do on its own (a look at your day, the moment a grade lands, a webhook to your own tools), quiet hours and how much you hear from it: just tell Clem, in any chat.">
      <SettingRow title="Model" description={unset ? "Uses your default model until you pick one." : models.find((m) => m.id === chosen && m.connected) ? undefined : "Not connected right now. Clem uses your default model meanwhile."}>
        <ModelSelector models={models} value={chosen} effort={effort} label="Choose Clem’s organizer model"
          onChange={(id) => onChange({ model: id, reasoning: models.find((m) => m.id === id)?.defaultReasoningEffort || undefined })}
          onEffort={(value) => onChange({ ...organizer, model: chosen || undefined, reasoning: value })} onConnect={onConnect} />
      </SettingRow>
    </SettingsCard>
    {desktop && <Proactivity onUndo={onUndo} />}
  </>;
}

function Proactivity({ onUndo }: { onUndo?: (key: string) => Promise<unknown> }) {
  const [log, setLog] = useState<LogRow[] | null>(null);
  useEffect(() => { void desktop!.invoke({ action: "proLog" } as never).then((v) => setLog(Array.isArray(v) ? v as LogRow[] : []), () => setLog([])); }, []);
  return (
    <SettingsCard title="What Clem did today" note={log?.length ? "Undo puts things back as they were; anything you changed since stays." : undefined}>
      {log === null ? [0, 1].map((i) => <div key={i} className="st-row" aria-busy="true"><div className="st-row-text"><span className="st-skel" /></div></div>)
        : !log.length ? <p>Nothing yet today. Clem’s morning brief and any changes from your subjects will show here.</p>
        : log.map((r) => <SettingRow key={r.key} title={r.text} description={`${time(r.at)} · ${STATUS[r.status] || r.status}`}>
          {r.undo && onUndo && <button type="button" className="secondary" onClick={() => void onUndo(r.key).then(() => setLog((l) => l?.map((x) => (x.key === r.key ? { ...x, status: "undone", undo: false } : x)) || l))}>Undo</button>}
        </SettingRow>)}
    </SettingsCard>
  );
}
