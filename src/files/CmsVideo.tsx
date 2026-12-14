import { useEffect, useRef, useState } from "react";
import type Hls from "hls.js";
import { desktop } from "../desktop/bridge";
import { Icon } from "../Icons";

/** The stream is fetched through the desktop (desktop/cms-video.ts), which also points the playlists' own links there,
 *  so the page's CSP stays closed to outside hosts. */
const through = (url: string) => "/api/guc/stream?u=" + encodeURIComponent(url);
type Stream = { hls: string } | { embed: string };

/** A GUC CMS video, played in Clem from its Dacast stream (its id read with Clem's own GUC login): in Clem's player, or
 *  in Dacast's own embedded player when Dacast encrypts it. "View in GUC CMS" is the fallback only: shown when it can't
 *  play here, and as a quiet link under Dacast's player (whose failures the page can't see). */
export function CmsVideo({ materialId, opening, onOpenCms }: { materialId: string; opening: boolean; onOpenCms: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [state, setState] = useState<"opening" | "playing" | "failed">("opening");
  const [embed, setEmbed] = useState("");
  useEffect(() => {
    let hls: Hls | undefined, gone = false;
    setState("opening"); setEmbed("");
    (async () => {
      if (!desktop) throw Error("no desktop");
      const stream = (await desktop.invoke({ action: "gucVideo", materialId })) as Stream;
      if (gone) return;
      if ("embed" in stream) { setEmbed(stream.embed); setState("playing"); return; }
      const { default: Player } = await import("hls.js");
      if (gone || !video.current) return;
      if (!Player.isSupported()) throw Error("no MSE");
      hls = new Player({ enableWorker: false });
      hls.on(Player.Events.ERROR, (_e, data) => { if (data.fatal && !gone) { hls?.destroy(); setState("failed"); } });
      hls.on(Player.Events.MANIFEST_PARSED, () => { if (!gone) { setState("playing"); void video.current?.play().catch(() => {}); } });
      hls.loadSource(through(stream.hls));
      hls.attachMedia(video.current);
    })().catch(() => { if (!gone) setState("failed"); });
    return () => { gone = true; hls?.destroy(); };
  }, [materialId]);
  const cms = <button className="fp-ghost" disabled={opening || !desktop} onClick={onOpenCms}><Icon name="external" size={15} />{opening ? "Opening…" : "View in GUC CMS"}</button>;
  if (state === "failed") return <div className="fp-empty"><p>This video wouldn’t play in Clem.</p>{cms}</div>;
  return <div className="fp-media is-cms">
    {state === "opening" && <p className="fp-note">Opening the video…</p>}
    {embed
      ? <><iframe src={embed} title="Video" allow="autoplay; fullscreen; picture-in-picture" allowFullScreen /><p className="fp-cms-alt">Not playing? {cms}</p></>
      : <video ref={video} controls playsInline controlsList="nodownload" hidden={state !== "playing"} />}
  </div>;
}
