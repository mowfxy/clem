import { parentPort, workerData } from "node:worker_threads";
import * as m0 from "../vendor/kinetra/packages/core/src/diagram/freebody";
import * as m1 from "../vendor/kinetra/packages/core/src/diagram/electrostatics";
import * as m2 from "../vendor/kinetra/packages/core/src/diagram/projectile";
import * as m3 from "../vendor/kinetra/packages/core/src/diagram/pulley";
import * as m4 from "../vendor/kinetra/packages/core/src/diagram/optics";
import * as m5 from "../vendor/kinetra/packages/core/src/diagram/circuit_schematic";
import * as m6 from "../vendor/kinetra/packages/core/src/diagram/logic_schematic";
import * as m7 from "../vendor/kinetra/packages/core/src/diagram/fields";
import * as m8 from "../vendor/kinetra/packages/core/src/graph/render_svg";
import * as m9 from "../vendor/kinetra/packages/core/src/circuit/circuit";
import * as m10 from "../vendor/kinetra/packages/core/src/circuit/spice";
import * as m11 from "../vendor/kinetra/packages/core/src/dld/kmap";
import * as m12 from "../vendor/kinetra/packages/core/src/dld/expression";
import * as m13 from "../vendor/kinetra/packages/core/src/dld/truth_table";
import * as m14 from "../vendor/kinetra/packages/core/src/dld/simplify";
import * as m15 from "../vendor/kinetra/packages/core/src/assessment/quiz";
import * as m16 from "../vendor/kinetra/packages/core/src/assessment/exam";
import * as m17 from "../vendor/kinetra/packages/core/src/assessment/grading";
import * as m18 from "../vendor/kinetra/packages/core/src/assessment/flashcards";
import * as m19 from "../vendor/kinetra/packages/core/src/assessment/mastery_rules";
import * as m20 from "../vendor/kinetra/packages/core/src/retrieval/hybrid";
import * as m21 from "../vendor/kinetra/packages/core/src/ingest/chunk";
import * as m22 from "../vendor/kinetra/packages/core/src/math/algebra";
import * as m23 from "../vendor/kinetra/packages/core/src/math/calculus";
import * as m24 from "../vendor/kinetra/packages/core/src/math/linear";

import * as m25 from "../vendor/kinetra/packages/core/src/diagram/timing_render";
import * as m26 from "../vendor/kinetra/packages/core/src/diagram/scene2d";
import * as m27 from "../vendor/kinetra/packages/core/src/scene3d/render_svg";
import * as m28 from "../vendor/kinetra/packages/core/src/dld/timing";
import * as m29 from "../vendor/kinetra/packages/core/src/dld/sequential";
import * as m30 from "../vendor/kinetra/packages/core/src/math/complex";
import * as m31 from "../vendor/kinetra/packages/core/src/math/probability";

import * as adapters from "./kinetra-adapters";
import { normalizeCall } from "./kinetra-call-shape";
import { drawPlaced, withinFrame } from "./figure-draw";
import { setRawMarkup } from "../core/figure-text";
import "./figure-text-engine";
import * as expression from "../vendor/kinetra/packages/core/src/math/expression";
import * as symbolic from "../vendor/kinetra/packages/core/src/math/symbolic";
import * as numeric from "../vendor/kinetra/packages/core/src/math/eval";
const modules: Record<string, any> = {
  clem: adapters,
  "math/expression": expression,
  "math/symbolic": symbolic,
  "math/eval": numeric,
  "diagram/freebody": m0,
  "diagram/electrostatics": m1,
  "diagram/projectile": m2,
  "diagram/pulley": m3,
  "diagram/optics": m4,
  "diagram/circuit_schematic": m5,
  "diagram/logic_schematic": m6,
  "diagram/fields": m7,
  "graph/render_svg": m8,
  "circuit/circuit": m9,
  "circuit/spice": m10,
  "dld/kmap": m11,
  "dld/expression": m12,
  "dld/truth_table": m13,
  "dld/simplify": m14,
  "assessment/quiz": m15,
  "assessment/exam": m16,
  "assessment/grading": m17,
  "assessment/flashcards": m18,
  "assessment/mastery_rules": m19,
  "retrieval/hybrid": m20,
  "ingest/chunk": m21,
  "math/algebra": m22,
  "math/calculus": m23,
  "math/linear": m24,
  "diagram/timing_render": m25,
  "diagram/scene2d": m26,
  "scene3d/render_svg": m27,
  "dld/timing": m28,
  "dld/sequential": m29,
  "math/complex": m30,
  "math/probability": m31,
};
/** One call. Async so a lazily loaded function (clem.visual) can be awaited; every other function returns at once. */
const functionsOf = (name: string) => Object.keys(modules[name] || {}).filter((key) => typeof modules[name][key] === "function");
/** `place`: also where everything went (desktop/figure-draw.ts), after `edits` to the figure's model. */
type Request = { module: string; fn: string; args: any[]; place?: boolean; edits?: unknown; /** Draw the best that can be drawn when the layout alone fails. */ best?: boolean };
async function execute(request: Request) {
  if (request.place !== true) return callFunction(request);
  const mended = normalizeCall({ module: request.module, fn: request.fn, args: request.args }, Object.keys(modules), functionsOf) as { module: string; fn: string; args: any[] };
  // A call that cannot run fails here, with the same words as an ordinary one.
  if (!Array.isArray(mended.args) || !Object.hasOwn(modules, mended.module) || typeof modules[mended.module][mended.fn] !== "function") return callFunction(request);
  const placed = await drawPlaced(mended, request.edits, callFunction, request.best === true);
  return JSON.parse(JSON.stringify(placed));
}
async function callFunction(request: { module: string; fn: string; args: any[] }) {
  // Near-misses (a source path for the module, "clem.fn", a bare argument instead of a list) are mended first.
  const { module: moduleName, fn, args } = normalizeCall(request, Object.keys(modules), functionsOf) as { module: string; fn: string; args: any[] };
  // A call the model got wrong says exactly what to change, so it is corrected in one step rather than after reading
  // the whole guide ({"action":"help"}), which every later step would re-read.
  const shape = 'A call is {"action":"call","module":M,"fn":F,"args":[…]}.';
  if (typeof moduleName !== "string" || !Object.hasOwn(modules, moduleName))
    throw Error(`Unknown Kinetra operation: ${typeof moduleName === "string" && moduleName ? `no module "${moduleName}"` : 'the call has no "module"'}. ${shape} Modules: ${Object.keys(modules).join(", ")}.`);
  const functions = functionsOf(moduleName);
  if (typeof fn !== "string" || !Object.hasOwn(modules[moduleName], fn) || typeof modules[moduleName][fn] !== "function")
    throw Error(`Unknown Kinetra operation: ${typeof fn === "string" && fn ? `module "${moduleName}" has no function "${fn}"` : 'the call has no "fn"'}. ${shape} Functions in ${moduleName}: ${functions.join(", ")}.`);
  if (!Array.isArray(args))
    throw Error(`Unknown Kinetra operation: "args" must be the list of ${moduleName}.${fn}'s arguments, e.g. "args":[model]. ${shape}`);
  if (moduleName === "assessment/flashcards") {
    const index =
      fn === "dueCards" ? 1 : ["review", "applyReviews"].includes(fn) ? 2 : -1;
    if (index >= 0 && args[index] !== undefined) {
      args[index] = new Date(args[index]);
      if (!Number.isFinite(args[index].getTime()))
        throw Error("Invalid review date");
    }
  }
  const returned = await modules[moduleName][fn](...args);
  // A label a renderer put a little past its own frame gets the room it needs; compositions guarantee theirs.
  const result = typeof returned === "string" && returned.includes("<svg") && fn !== "compose" ? withinFrame(setRawMarkup(returned)) : returned;
  const json = JSON.stringify(result, (_, v) =>
    typeof v === "bigint"
      ? v.toString()
      : v instanceof Map
        ? Object.fromEntries(v)
        : v instanceof Set
          ? [...v]
          : v,
  );
  if (json && json.length > 2000000) throw Error("Kinetra result is too large");
  return json ? JSON.parse(json) : null;
}
/** What a failed call says: a function may throw a string or an object rather than an Error, and an empty message
 *  would otherwise make the call look like it succeeded with no result. */
const failure = (e: unknown) => String((e as Error)?.message || e || "The Kinetra call failed without a message.");
// Started with a request (workerData), the worker answers it once. Without one it stays warm and answers each
// {id, request} it is sent (desktop/kinetra-runtime.ts keeps a few of these), one at a time.
if (workerData)
  execute(workerData).then((result) => parentPort!.postMessage({ result }), (e) => parentPort!.postMessage({ error: failure(e) }));
else
  parentPort!.on("message", ({ id, request }) =>
    execute(request).then((result) => parentPort!.postMessage({ id, result }), (e) => parentPort!.postMessage({ id, error: failure(e) })));
