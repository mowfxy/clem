// What the stand-in AIs say: the same answer every time, streamed at the same pace. The person's scripted message carries
// BENCH-ASK-<n>; its answer opens with BENCH-START-<n> and ends with BENCH-END-<n>, so each is found on screen. Anything
// Clem asks by itself (memory, titles, summaries) gets a short empty answer.
/** The stand-in agents' fixed waits (ms): starting, opening a session, a setting, the first word, and the first word after a tool. */
export const DELAYS = { start: 3000, session: 1000, config: 100, first: 1000, afterTool: 800 };
export const EACH_MS = 30, PIECE = 16;
const para = (i) => `Step ${i} takes the resistor values from the figure, writes the node equation and solves it for the voltage at the output, so the current through the load follows directly from **Ohm's law** and nothing has to be guessed.`;
const body = [ para(1), "$$V_{th} = V_s \\cdot \\frac{R_2}{R_1 + R_2} = 12 \\cdot \\frac{6}{4 + 6} = 7.2\\ \\text{V}$$", para(2), "| Quantity | Value |\n|---|---|\n| $V_{th}$ | 7.2 V |\n| $R_{th}$ | 2.4 kΩ |\n| $I_L$ | 1.2 mA |", para(3), "```python\nR1, R2, Vs = 4e3, 6e3, 12\nVth = Vs * R2 / (R1 + R2)\nRth = R1 * R2 / (R1 + R2)\nprint(Vth, Rth)\n```", ...Array.from({ length: 12 }, (_, i) => (i % 3 === 2 ? `- ${para(i + 4)}\n- ${para(i + 5)}` : para(i + 4)))].join("\n\n");
/** The scripted message a prompt ends on (0: none). */
export const tagOf = (text) => Number([...String(text).matchAll(/BENCH-ASK-(\d+)/g)].at(-1)?.[1] || 0);
export const answerFor = (tag, short = false) => (!tag ? '{"memories":[]}' : short ? `BENCH-START-${tag} It is 7.2 V, from the divider rule. BENCH-END-${tag}` : `BENCH-START-${tag}\n\n${body}\n\nBENCH-END-${tag}`);
