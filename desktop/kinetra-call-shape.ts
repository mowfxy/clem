/**
 * The near-misses models make when they write a Kinetra call, mended before the call runs so they cost no round trip:
 * a module named by its source path ("core/src/diagram/pulley.ts", "./clem"), the module inside "fn" ("clem.solveCircuit"),
 * no module at all for a function only one module has, or one argument sent as an object instead of a list ("args":{…}).
 * Anything still unclear is left as sent, so the worker's own error (which
 * lists the modules and functions) goes back to the model.
 */
export type CallShape = { module?: unknown; fn?: unknown; args?: unknown };

/** "core/src/diagram/pulley.ts", "./diagram/pulley.js", "Diagram/Pulley" → "diagram/pulley" when such a module exists. */
export function moduleName(name: unknown, modules: Iterable<string>): string | undefined {
  if (typeof name !== "string") return undefined;
  const known = [...modules];
  if (known.includes(name)) return name;
  const plain = name.trim().replace(/\\/g, "/").replace(/^(?:\.\/|\/)+/, "").replace(/^(?:vendor\/kinetra\/)?(?:packages\/)?(?:core\/)?(?:src\/)?/i, "").replace(/\.(?:[cm]?[jt]s)$/i, "");
  return known.find((m) => m === plain) ?? known.find((m) => m.toLowerCase() === plain.toLowerCase());
}

/** The call with its module, fn and args mended where the intent is clear; `functions(module)` lists a module's functions. */
export function normalizeCall<T extends CallShape>(call: T, modules: Iterable<string>, functions: (module: string) => string[]): T {
  const known = [...modules];
  let { module, fn, args } = call;
  // "clem.solveCircuit" or "diagram/pulley.renderPulley" in fn: the part before the last dot is the module.
  if (typeof fn === "string" && fn.includes(".")) {
    const at = fn.lastIndexOf("."), head = moduleName(fn.slice(0, at), known), tail = fn.slice(at + 1);
    if (head && (module === undefined || module === "" || moduleName(module, known) === head) && functions(head).includes(tail)) { module = head; fn = tail; }
  }
  const named = moduleName(module, known);
  if (named) module = named;
  // No module (or one that does not exist), and the function is in exactly one module: that one.
  if (!named && typeof fn === "string" && fn) {
    const owners = known.filter((m) => functions(m).includes(fn as string));
    if (owners.length === 1) module = owners[0];
    else if (owners.includes("clem")) module = "clem";
  }
  // A single argument sent bare ("args":{model} or "args":"A + B") is that one argument. No args at all stays an error,
  // since most functions need one and would otherwise fail with a TypeError that says nothing useful.
  if (args !== undefined && args !== null && !Array.isArray(args)) args = [args];
  return { ...call, module, fn, args };
}
