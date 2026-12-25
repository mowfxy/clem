// Runs desktop code that draws in a hidden Chromium page, with a page that only remembers its last document: a capture
// gives back what was on the page at that moment, as text. Enough to test which drawing a file got, without Electron.
import { build } from "esbuild";
import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";

const picture = (text: string): any => ({ isEmpty: () => false, toPNG: () => Buffer.from(text), toJPEG: () => Buffer.from(text), toBitmap: () => Buffer.alloc(4), getSize: () => ({ width: 1, height: 1 }), crop: () => picture(text), resize: () => picture(text) });
class BrowserWindow {
  shown = "";
  webContents = { setWindowOpenHandler() {}, on() {}, invalidate() {}, executeJavaScript: async () => [], capturePage: async () => { await new Promise((r) => setTimeout(r, 5)); return picture(this.shown); } };
  setContentSize() {}
  // A page takes a moment to load; what is in the file then is what it shows.
  async loadFile(path: string) { await new Promise((r) => setTimeout(r, 10)); this.shown = await readFile(path, "utf8"); }
  isDestroyed() { return false; }
  close() {} destroy() {}
}
/** The exports of a TypeScript `entry` (its import paths from the project's folder), with that page as Electron's. */
export async function drawnWith<T>(entry: string): Promise<T> {
  const out = await build({ stdin: { contents: entry, resolveDir: process.cwd(), loader: "ts" }, bundle: true, write: false, platform: "node", format: "cjs", external: ["electron"], logLevel: "error" });
  const module = { exports: {} as T }, real = createRequire(import.meta.url);
  const electron = { BrowserWindow, nativeImage: { createFromBuffer: (b: Buffer) => picture(b.toString()), createFromBitmap: () => picture("") }, app: { getPath: () => process.cwd() } };
  new Function("module", "exports", "require", "__dirname", out.outputFiles[0].text)(module, module.exports, (name: string) => (name === "electron" ? electron : real(name)), process.cwd() + "/desktop-dist");
  return module.exports;
}
