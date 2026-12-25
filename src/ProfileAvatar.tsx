import { memo, useEffect, useRef } from "react";
import { avatarFilms, avatarFrame, type AvatarFilm as Mark } from "./avatarFilms";
import { TICKS_PER_SECOND, mayMove, onRest, onTick } from "./glass/frameClock";
import "./profile-avatar.css";

// Ids stay stable so saved choices keep working.
const marks = avatarFilms;
const CELS_PER_SECOND = TICKS_PER_SECOND;
/** The film's pen is 4.8 units wide; a small crop lifts it just enough to hold a line. */
const PEN = 4.8;

/** One picture's drawings, made once for its ink and size, then reused by every copy. */
const films = new Map<string, Promise<HTMLImageElement[]>>();
function film(mark: Mark, ink: string, px: number, size: number) {
  const key = `${mark.id}/${ink}/${px}`;
  if (!films.has(key)) films.set(key, (async () => {
    const [cx, cy, side] = mark.crop, wide = (1.15 + size * 0.006) / (PEN * (size / side));
    const cels = Math.round(mark.seconds * CELS_PER_SECOND), out: HTMLImageElement[] = [];
    let art = "";
    for (let cel = 0; cel < cels; cel++) {
      const before = art;
      art = avatarFrame(mark, cel / CELS_PER_SECOND).replace(/stroke-width="([\d.]+)"/g, (_, w) => `stroke-width="${(Number(w) * Math.max(1, wide)).toFixed(2)}"`).replace(/currentColor/g, ink);
      // The film holds its poses: a drawing the same as the one before it is that one, and isn't drawn again.
      if (art === before) { out.push(out[cel - 1]); continue; }
      const image = new Image();
      image.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${px}" viewBox="${cx - side / 2} ${cy - side / 2} ${side} ${side}">${art}</svg>`);
      await image.decode();
      out.push(image);
    }
    return out;
  })());
  return films.get(key)!;
}

export const ProfileAvatar = memo(function ProfileAvatar({ value, size = 56 }: { value?: string; size?: number }) {
  const mark = marks.find((m) => m.id === value) || marks[0], ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current!, context = canvas.getContext("2d")!, px = Math.round(size * Math.min(devicePixelRatio || 1, 2));
    canvas.width = canvas.height = px;
    let visible = true, frames: HTMLImageElement[] = [], gone = false, cel = 0, shown: HTMLImageElement | null = null, stop: (() => void) | null = null;
    const show = (at: number) => { if (!frames[at] || frames[at] === shown) return; shown = frames[at]; context.clearRect(0, 0, px, px); context.drawImage(shown, 0, 0, px, px); };
    // Rests while off screen, minimised or while another window has focus (the new-chat sky slows down then too).
    const sync = () => {
      if (visible && frames.length && mayMove()) stop ??= onTick(() => { if (!mayMove()) return sync(); show(++cel % frames.length); });
      else { stop?.(); stop = null; if (document.documentElement.dataset.quiet === "true" || matchMedia("(prefers-reduced-motion: reduce)").matches) show(cel = 0); }
    };
    const load = () => {
      shown = null;
      void film(mark, getComputedStyle(canvas).color, px, size).then((drawn) => { if (gone) return; frames = drawn; show(cel % frames.length); sync(); });
    };
    const observer = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; sync(); });
    observer.observe(canvas);
    const awake = onRest(sync);
    window.addEventListener("clem-theme", load);
    load();
    return () => { gone = true; stop?.(); observer.disconnect(); awake(); window.removeEventListener("clem-theme", load); };
  }, [mark, size]);
  return (
    <span style={{ width: size, height: size }} className={`profile-character mark-${mark.id}`} aria-hidden="true">
      <canvas ref={ref} />
    </span>
  );
});

/** The pictures to choose from, as tiles: the mark, its name, and a tick on the one in use. */
export function ProfilePicker({ value, onChange }: { value?: string; onChange: (id: string) => void }) {
  const selected = marks.some((m) => m.id === value) ? value : "pip";
  return (
    <div className="profile-picker" role="radiogroup" aria-label="Choose your picture">
      {marks.map((m) => (
        <button type="button" role="radio" key={m.id} aria-checked={selected === m.id} onClick={() => onChange(m.id)}>
          <ProfileAvatar value={m.id} size={56} />
          <span>{m.name}</span>
        </button>
      ))}
    </div>
  );
}
