import { useEffect, useState } from "react";
import { desktop } from "../desktop/bridge";
import { SettingsCard, SettingRow } from "./SettingsParts";

type HookRow = { id: string; title: string; stopped: boolean; hook?: string; hookKey?: string; rekey?: true };
const hooks = (v: unknown) => (Array.isArray(v) ? (v as HookRow[]).filter((r) => r.hook && !r.stopped) : []);
const copy = (text: string) => void navigator.clipboard?.writeText(text);

/** Settings → Connectors: the link and secret key of each routine another app can start. The key is never said in chat,
 *  so this is the only place to copy or replace it. Nothing is shown to people who have no such routine. */
export function WebhookKeys() {
  const [rows, setRows] = useState<HookRow[]>([]);
  useEffect(() => { if (desktop) void desktop.invoke({ action: "proRoutines" } as never).then((v) => setRows(hooks(v)), () => {}); }, []);
  if (!rows.length) return null;
  return <SettingsCard title="Webhooks" note="Other apps send the key in an X-Clem-Key header. Ask Clem in any chat to add or stop one.">
    {rows.map((r) => <SettingRow key={r.id} title={r.title} description={r.rekey ? "Needs a new key" : undefined}>
      <button type="button" className="secondary" onClick={() => copy(r.hook!)}>Copy URL</button>
      {r.hookKey && <button type="button" className="secondary" onClick={() => copy(r.hookKey!)}>Copy key</button>}
      <button type="button" className="secondary" title={r.rekey ? "This webhook’s old key was part of its link and no longer works" : "The current key stops working at once"} onClick={() => void desktop!.invoke({ action: "proRekeyRoutine", id: r.id } as never).then((v) => setRows(hooks(v)), () => {})}>{r.rekey ? "Make a key" : "New key"}</button>
    </SettingRow>)}
  </SettingsCard>;
}
