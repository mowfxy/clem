// Clem's working marks, drawn with the illustrations' pen (src/vectorFilm.ts): one ivory line that boils, drawn on twos
// (twelve drawings a second), moving pose to pose with a little overshoot. Each returns an SVG path in a 100-unit box.
//
// thinkingLine: one line of fixed length that keeps wobbling and bends itself from shape to shape: a wave that curls
//   into a circle and turns around, unrolls into a line with a loop sliding along it, winds into a coil and unwinds
//   back into the wave. The line is drawn from how it turns along its length, so every shape is the same line bent.
// replyLine: the sidebar's working ring uncurling into a short wave that then rests: a reply you haven't read.
// loadingArrow: a refresh arrow that kicks round a third of a turn at a time, for while Clem opens.

type P = [number, number];
const TAU = Math.PI * 2;
const clamp = (x: number) => Math.max(0, Math.min(1, x));
/** Ease in and out with a small overshoot at both ends. */
function swing(x: number) {
  x = clamp(x);
  const c = 1.1 * 1.525;
  return x < .5 ? (Math.pow(2 * x, 2) * ((c + 1) * 2 * x - c)) / 2 : (Math.pow(2 * x - 2, 2) * ((c + 1) * (x * 2 - 2) + c) + 2) / 2;
}
/** Snap to a pose: fast, overshoot, settle. */
function snap(x: number) {
  x = clamp(x);
  const c = 1.7;
  return 1 + (c + 1) * (x - 1) ** 3 + c * (x - 1) ** 2;
}
/** The pen's hand: each of three drawings wanders a little differently, so the line boils. */
function hand(pts: P[], boil: number): P[] {
  const f = boil * 1.9, A = 1.2;
  return pts.map(([x, y]) => [
    x + A * (.7 * Math.sin(y * .15 + f) + .3 * Math.sin(y * .4 + x * .1 + f * 1.7)),
    y + A * (.7 * Math.sin(x * .14 + f * 1.3) + .3 * Math.sin(x * .37 - y * .09 + f * 2.1)),
  ]);
}
const path = (pts: P[]) => "M" + pts.map(([x, y]) => x.toFixed(1) + "," + y.toFixed(1)).join("L");
const boilOf = (seconds: number) => Math.floor(seconds * 6) % 3;

export const THINKING_LOOP = 8;
const LEN = 100, N = 60;
const wobble = (s: number, u: number, a: number) => a * Math.sin(TAU * 1.3 * s - u * TAU);
// Each pose is the line's heading (its direction, in radians) at each point s along it, 0 to 1.
const poses = {
  wave: (s: number, u: number) => wobble(s, u, .75),
  circle: (s: number, u: number) => TAU * .9 * s + wobble(s, u, .08),
  loop: (s: number, u: number) => {
    const at = .32 + .36 * clamp((u - 4.5) / 1.1);
    return TAU * (.5 + .5 * Math.tanh((s - at) / .1)) + wobble(s, u, .25);
  },
  coil: (s: number, u: number) => {
    const t = TAU * 2 * s;
    return t + .9 * Math.sin(t - u * TAU * .5) + wobble(s, u, .1);
  },
};
type Pose = keyof typeof poses;
/** When each bend starts, what it bends into, and how long it takes. The loop starts and ends on the wave. */
const bends: [number, Pose, number][] = [[1.5, "circle", .9], [3.9, "loop", .8], [5.4, "coil", .8], [6.5, "wave", 1.1]];
function heading(s: number, u: number) {
  let from: Pose = "wave";
  for (const [at, to, takes] of bends) {
    if (u < at) break;
    if (u < at + takes) {
      const a = poses[from](s, u), b = poses[to](s, u);
      return a + (b - a) * swing((u - at) / takes);
    }
    from = to;
  }
  return poses[from](s, u);
}

/** The thinking line at a time in seconds. */
export function thinkingLine(seconds: number): string {
  const u = ((seconds % THINKING_LOOP) + THINKING_LOOP) % THINKING_LOOP;
  const turns: number[] = [];
  for (let i = 0; i < N; i++) turns.push(heading(i / (N - 1), u));
  let x = 0, y = 0;
  const raw: P[] = [[0, 0]], step = LEN / (N - 1);
  for (let i = 1; i < N; i++) {
    const h = (turns[i - 1] + turns[i]) / 2;
    x += Math.cos(h) * step;
    y += Math.sin(h) * step;
    raw.push([x, y]);
  }
  // Keep the line level by its ends, then let the circle turn once around.
  const r = TAU * swing((u - 2.5) / 1.3) - Math.atan2(y, x), c = Math.cos(r), si = Math.sin(r);
  const pts = raw.map(([a, b]): P => [a * c - b * si, a * si + b * c]);
  const cx = pts.reduce((t, p) => t + p[0], 0) / N, cy = pts.reduce((t, p) => t + p[1], 0) / N;
  return path(hand(pts.map(([a, b]): P => [50 + a - cx, 50 + b - cy]), boilOf(seconds)));
}

/** The reply line, from the ring (0) to the resting wave (1). It is drawn small, so it bends smoothly and never boils. */
export function replyLine(progress: number): string {
  const e = snap(progress), n = 48, step = (170 - 65 * e) / n;
  let x = 0, y = 0;
  const pts: P[] = [[0, 0]];
  for (let i = 0; i < n; i++) {
    const s = (i + .5) / n, ring = TAU * .95 * s - TAU / 4, wave = .95 * Math.cos(TAU * 1.75 * s + .3), h = ring + (wave - ring) * e;
    x += Math.cos(h) * step;
    y += Math.sin(h) * step;
    pts.push([x, y]);
  }
  const mid = (k: 0 | 1) => { const v = pts.map((p) => p[k]); return (Math.min(...v) + Math.max(...v)) / 2; };
  const cx = mid(0), cy = mid(1);
  return path(pts.map(([a, b]): P => [50 + a - cx, 50 + b - cy]));
}

/** The opening arrow at a time in seconds. */
export function loadingArrow(seconds: number): string {
  const M = 48, beat = .7, k = Math.floor(seconds / beat), f = (seconds - k * beat) / .38;
  const rot = (k + snap(f)) * TAU / 3;
  const span = TAU * (.78 - Math.sin(Math.min(1, f) * Math.PI) * .08), R = 27;
  const arc: P[] = [];
  for (let i = 0; i < M; i++) {
    const s = i / (M - 1), a = rot - Math.PI / 2 + span * s, w = 1.4 * Math.sin(TAU * 1.5 * s - seconds * TAU);
    arc.push([50 + (R + w) * Math.cos(a), 50 + (R + w) * Math.sin(a)]);
  }
  const a = rot - Math.PI / 2 + span, tip = arc[M - 1], tx = -Math.sin(a), ty = Math.cos(a), nx = Math.cos(a), ny = Math.sin(a), L = 12;
  const head: P[] = [[tip[0] - tx * L * .75 + nx * L * .6, tip[1] - ty * L * .75 + ny * L * .6], tip, [tip[0] - tx * L * .75 - nx * L * .6, tip[1] - ty * L * .75 - ny * L * .6]];
  const boil = boilOf(seconds);
  return path(hand(arc, boil)) + path(hand(head, boil));
}

/** Pen width in box units for a mark shown `size` px wide: about 2 px at chat size, a little bolder when small. */
export const penWidth = (size: number) => Math.min(11, (1.4 + size * .03) / size * 100);

/** The long task's pen (src/PlanThread.tsx), in pixels around (0,0). A step being worked on is a short line winding into a
 *  coil and loosening again as it turns; when the step is done the same line flicks straight into a tick. `drawn` is how
 *  much of the line is on the page yet, `tick` how far it has turned into the tick (both 0 to 1). */
export function stepLine(seconds: number, drawn = 1, tick = 0): string {
  const n = 44, wind = .5 - .5 * Math.cos(seconds * TAU / 2.6), e = snap(tick);
  const rounds = .92 + .9 * wind, bend = 1 - .4 * wind, length = 52 + (17.5 - 52) * snap(tick * 1.7);
  // The coil's turn is counted within one round of the tick's heading, so it never spins extra rounds on its way there.
  const spin = (seconds * 2.1) % TAU, from = spin > Math.PI ? spin - TAU : spin;
  let x = 0, y = 0;
  const pts: P[] = [[0, 0]];
  for (let i = 0; i < n; i++) {
    const s = (i + .5) / n, coil = from + TAU * rounds * s ** bend + .12 * Math.sin(TAU * 2 * s - seconds * 5);
    const flick = -.05 - .9 * Math.tanh((s - .33) / .05), h = coil + (flick - coil) * e;
    x += Math.cos(h) * length / n;
    y += Math.sin(h) * length / n;
    pts.push([x, y]);
  }
  const mid = (k: 0 | 1) => { const v = pts.map((p) => p[k]); return (Math.min(...v) + Math.max(...v)) / 2; };
  const cx = mid(0), cy = mid(1);
  return path(pts.slice(0, Math.max(2, Math.ceil(clamp(drawn) * n) + 1)).map(([a, b]): P => [a - cx, b - cy]));
}

/** A step still to come: a small ring drawn by hand, a little different for each step. */
export function stepRing(index: number): string {
  const n = 30, pts: P[] = [];
  for (let i = 0; i <= n; i++) {
    const a = TAU * 1.03 * i / n - 1.9 + index, r = 7 + .45 * Math.sin(a * 2 + index * 2.1) + .5 * i / n;
    pts.push([r * Math.cos(a), r * Math.sin(a)]);
  }
  return path(pts);
}

/** The pen running down from one step to the next: `length` pixels, `drawn` of it on the page. */
export function threadLine(length: number, drawn: number, index: number): string {
  const n = Math.max(6, Math.ceil(length / 3)), end = clamp(drawn), pts: P[] = [];
  for (let i = 0; i <= n; i++) {
    const s = i / n * end;
    pts.push([1.3 * Math.sin(Math.PI * s) * Math.sin(s * length * .21 + index * 2.4), s * length]);
  }
  return path(pts);
}

/** The Long task icon (box, line, box) as the single stroke it can be drawn in: runs of [heading, heading at the end, length]. */
const Q = TAU / 4;
const longIcon: [number, number, number][] = [];
const boxRuns = (h: number, first: number, last: number) => {
  longIcon.push([h, h, first]);
  for (let k = 1; k <= 4; k++) longIcon.push([h + (k - 1) * Q, h + k * Q, Math.PI], [h + k * Q, h + k * Q, k < 4 ? 5 : last]);
};
boxRuns(Q, 2.5, 2.5);
longIcon.push([TAU, TAU, 6], [TAU, TAU + Q, TAU], [TAU + Q, TAU + Q, 6.5]);
boxRuns(TAU, 3, 2);
const ICON_LENGTH = longIcon.reduce((t, r) => t + r[2], 0);
function iconHeading(s: number) {
  let at = s * ICON_LENGTH;
  for (const [a, b, length] of longIcon) {
    if (at <= length) return a + (b - a) * at / length;
    at -= length;
  }
  return TAU * 2;
}

/** The same stroke from its other end: the lower box first, so the icon rolls to the right with its line under it. */
const rollHeading = (s: number) => iconHeading(1 - s) - TAU * 2 + Math.PI;
/** The roll's own turn, evened out over the icon's corners so it never snaps round. */
const rollTurn = (s: number) => {
  let sum = 0;
  for (let k = -6; k <= 6; k++) sum += rollHeading(clamp(s + k * .014));
  return sum / 13;
};

/** The Long task button being pressed, in the icon's 32-unit box: the icon tips over and rolls along the button's words,
 *  `reach` units from `left`, laying its one line down under them, then rolls home and is the icon again. `progress` 0
 *  and 1 are both the icon. `tip` is how far right the line has been laid. */
export function pressLine(progress: number, left: number, reach: number): { d: string; tip: number } {
  const n = 150, p = clamp(progress), ease = (x: number) => { const c = clamp(x); return c * c * (3 - 2 * c); };
  const there = (a: number, b: number) => ease(p / a) * (1 - ease((p - (1 - b)) / b));
  const tipped = there(.2, .24), out = ease((p - .06) / .42) * (1 - ease((p - .54) / .4)), laid = out * 1.1 - .05;
  const length = ICON_LENGTH + (reach - ICON_LENGTH) * out, turn = Math.PI + (rollTurn(clamp(laid)) - Math.PI) * tipped;
  let x = 23 + (left - 23) * tipped, y = 19 + (31 - 19) * tipped ** 3, tip = x;
  const pts: P[] = [[x, y]];
  for (let i = 0; i < n; i++) {
    const s = (i + .5) / n, rolled = out > 0 ? ease((s - laid) / .05 + .5) : 1;
    const ripple = .3 * Math.sin(TAU * 4 * s - p * TAU * 2) * out, h = (rollHeading(s) - turn + Math.PI * (1 - tipped)) * rolled + ripple * (1 - rolled);
    x += Math.cos(h) * length / n;
    y += Math.sin(h) * length / n;
    if (s <= laid) tip = x;
    pts.push([x, y]);
  }
  return { d: path(pts), tip };
}
