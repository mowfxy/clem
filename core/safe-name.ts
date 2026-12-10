/** A name safe for Windows: no reserved characters, no trailing dot or space, never "..", never a device ("CON", "aux.pdf").
 *  Kept short: paths past 260 characters fail in some programs. */
export function safeFileName(name: string, max = 100) {
  const clean = String(name || "file").replace(/[<>:"/\\|?*\u0000-\u001f]+/g, "_").trim().slice(0, max).replace(/[. ]+$/g, "").trim();
  return !clean || /^\.+$/.test(clean) ? "file" : /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(clean) ? "_" + clean : clean;
}
