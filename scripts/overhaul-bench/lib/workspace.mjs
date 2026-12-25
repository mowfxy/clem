// A made-up student's workspace, the same size and shape as a heavy real one (measured as counts only: 15 chats, the
// main thread 400 messages long, about 850 KB) and the same on every run; only its dates move, to sit just before now.
let seed = 0;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
const pick = (a) => a[Math.floor(rnd() * a.length)];
const SUBJECT = [["circuits", "Circuits"], ["signals", "Signals"], ["maths", "Mathematics III"], ["physics", "Physics II"]];
const S = ["The current through the load follows from the source voltage once the network is reduced to one resistor.", "Write the equation at the node first, then substitute the known values.", "A sinusoid passes through a linear system with only its size and phase changed.", "This is the same integral as in the tutorial, with the limits swapped.", "Check the units before the number: a wrong exponent is the usual slip here.", "The lecture calls this the *natural response*, because no source drives it.", "Keep the sign convention from the figure, or the power comes out negative."];
const sentence = () => pick(S), para = () => Array.from({ length: 2 + Math.floor(rnd() * 4) }, sentence).join(" ");
const maths = () => pick(["$$\\int_0^T v(t)\\,i(t)\\,dt = \\frac{V_m I_m}{2}\\cos\\varphi$$", "$$X(\\omega) = \\int_{-\\infty}^{\\infty} x(t)e^{-j\\omega t}\\,dt$$", "$$Z = R + j\\left(\\omega L - \\frac{1}{\\omega C}\\right)$$"]);
const visual = (t) => "```visual\n" + JSON.stringify({ kind: "plot", title: t, params: [{ key: "a", label: "Amplitude", min: 0, max: 2, step: 0.1, value: 1 }], x: { min: 0, max: 10, label: "t" }, y: { min: -2, max: 2, label: "v" }, layers: [{ type: "function", expr: "a*sin(x)", color: "blue", label: "v(t)" }] }) + "\n```";
const table = "| Case | Value |\n|---|---|\n| Open | 7.2 V |\n| Short | 3 mA |";
const code = "```python\nfor n in range(1, 8):\n    print(n, (4 / 3.14159) * (n % 2) / n)\n```";
function answer(size) { const out = []; for (let n = 0; n < size;) { const r = rnd(), b = r < 0.1 ? maths() : r < 0.14 ? table : r < 0.18 ? code : r < 0.3 ? "## " + sentence().slice(0, 40) : r < 0.42 ? Array.from({ length: 4 }, () => "- " + sentence()).join("\n") : para(); out.push(b); n += b.length; } return out.join("\n\n"); }

/** `provider`: whose stand-in answers. Antigravity by default, as in 725 of the 735 answers of the owner's ledger. */
export function workspace(now = Date.now(), provider = "antigravity") {
  const model = provider === "antigravity" ? "antigravity:bench-model" : "bench-model";
  seed = 20261224;
  const DAY = 864e5, day = (n) => new Date(now + n * DAY).toISOString().slice(0, 10);
  const talk = (key, n, until, long) => Array.from({ length: n }, (_, i) => { const at = until - (n - i) * 9 * 60e3; return i % 2 ? { id: `${key}-${i}`, role: "assistant", at, model, content: answer(rnd() < 0.05 ? 8 * long : long * (0.4 + rnd())) + (i % 40 === 21 ? "\n\n" + visual("Wave " + i) : "") } : { id: `${key}-${i}`, role: "user", at, content: sentence() }; });
  const LENGTHS = [48, 44, 18, 14, 14, 10, 8, 6, 4, 2, 2, 2, 2, 2];
  const chats = LENGTHS.map((n, i) => ({ id: "c-" + i, title: `Bench chat ${i + 1}`, titled: true, spaceId: SUBJECT[i % 4][0], updated: now - (i + 1) * 0.4 * DAY, model, messages: talk("c" + i, n, now - (i + 1) * 0.4 * DAY, 2600) }));
  chats.unshift({ id: "main-bench", kind: "main", title: "Clem", titled: true, renamed: true, pinned: true, spaceId: null, updated: now - 3600e3, model, messages: talk("mt", 400, now - 3600e3, 700) });
  return {
    name: "Sam", spaces: SUBJECT.map(([id, name]) => ({ id, name, kind: "subject", description: name + ", third year.", memory: "", sources: [], examDate: day(40) })),
    files: Array.from({ length: 32 }, (_, i) => ({ id: "f-" + i, name: `Lecture ${i + 1}.txt`, size: 1800, type: "text/plain", created: now - (40 - i) * DAY, spaceId: SUBJECT[i % 4][0] })),
    chats, studySets: [], visuals: [], automations: [], skills: [], memory: "Prefers short answers.", quiet: false, organizer: { model },
    plans: SUBJECT.map(([id, name]) => ({ id: "p-" + id, spaceId: id, title: name + " plan", goal: "Ready for the final", start: day(-10), created: now - 10 * DAY, updated: now - DAY, rev: 2, history: [], tasks: Array.from({ length: 12 }, (_, k) => ({ id: `${id}-${k}`, title: `Read chapter ${k + 1}`, due: day(k - 6), done: k < 7, group: k < 7 ? "Done" : "Next" })) })),
  };
}
export const FILE_TEXT = "Lecture notes. " + S.join(" ").repeat(4);
