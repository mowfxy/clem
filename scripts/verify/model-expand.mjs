import { chromium } from "playwright";
import assert from "node:assert/strict";
import { build } from "esbuild";

const model = { kind: "3d", title: "Grid curves", params: [{ key: "a", label: "Scale", min: 0.5, max: 2, value: 1, step: 0.1 }],
  x: { min: -2, max: 2 }, y: { min: -2, max: 2 }, z: { min: 0, max: 8 },
  objects: [{ type: "surface", expr: "a*(x^2+y^2)" }, { type: "point", x: 1, y: 1, z: "2*a", label: "P" }] };
const bundle = await build({
  stdin: { contents: `
    import {createRoot} from "react-dom/client";
    import {compileVisual} from "./core/visual-spec";
    import SpecVisual from "./src/visuals/SpecVisual";
    import "./src/style.css";
    createRoot(document.querySelector("main")).render(<SpecVisual visual={compileVisual(${JSON.stringify(model)})}/>);
  `, resolveDir: process.cwd(), loader: "tsx" },
  bundle: true, write: false, format: "esm", jsx: "automatic", outfile: "model.js",
  loader: Object.fromEntries([".png",".svg",".woff2",".woff",".ttf"].map(ext => [ext,"dataurl"])),
  plugins: [{ name: "store", setup(b) {
    b.onResolve({filter:/\/store$/}, () => ({path:"store", namespace:"mock"}));
    b.onLoad({filter:/.*/, namespace:"mock"}, () => ({contents:"export const downloadMade=()=>{},getBlob=()=>null;"}));
  }}],
});
const browser = await chromium.launch({ args: ["--enable-unsafe-swiftshader"] });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  page.on("pageerror", e => console.error(e));
  page.setDefaultTimeout(8000);
  await page.setContent('<main style="width:680px"></main>');
  for (const file of bundle.outputFiles) {
    if (file.path.endsWith(".css")) await page.addStyleTag({content:file.text});
    if (file.path.endsWith(".js")) await page.addScriptTag({type:"module",content:file.text});
  }
  const canvas = page.locator(".visual-3d canvas");
  await canvas.waitFor();
  const original = await canvas.elementHandle();
  await canvas.hover(); await page.locator(".figure-expand").click();
  const modal = page.locator("dialog.model-viewer[open]");
  await modal.locator("canvas").waitFor();
  await page.waitForTimeout(650);
  const sameCanvas = () => canvas.evaluate((el, before) => el === before, original);
  assert.ok(await sameCanvas());
  const positions = () => modal.locator(".scene-labels span").evaluateAll(nodes => nodes.map(n => n.style.transform).join("|"));
  const box = await canvas.boundingBox();
  assert.ok(box.width > 900 && box.height > 350);
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  const drag = async button => {
    await page.mouse.move(x, y);
    await page.mouse.down({ button });
    await page.mouse.move(x + 105, y + 40, { steps: 7 });
    await page.mouse.up({ button });
  };
  for (const [name, act] of Object.entries({
    orbit: () => drag("left"), pan: () => drag("right"), wheel: () => page.mouse.wheel(0, -200),
    zoom: () => modal.getByLabel("Zoom in").click(), reset: () => modal.getByLabel("Reset view").click(),
    keyboard: () => page.keyboard.press("="),
  })) {
    const before = await positions();
    await act();
    await page.waitForTimeout(500);
    assert.notEqual(await positions(), before, name);
    console.log("Passed", name);
  }
  await modal.locator('input[type=range]').first().fill("1.5");
  await page.keyboard.press("Escape");
  await modal.waitFor({state:"detached"});
  assert.ok(await sameCanvas());
  assert.equal(await page.locator('.model-slot input[type=range]').first().inputValue(), "1.5");
  await canvas.hover(); await page.locator(".figure-expand").click();
  await modal.getByLabel("Close", { exact:true }).click();
  assert.ok(await sameCanvas());
  console.log("Passed slider, Escape, reopen and canvas identity");
} finally { await browser.close(); }
