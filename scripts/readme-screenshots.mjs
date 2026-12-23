// README screenshots: the real app, as captured for the website (run scripts/site/capture.mjs --publish first), and the website.
//   node scripts/readme-screenshots.mjs   → docs/assets/screenshots/*.png
import { chromium } from "@playwright/test";
import { createServer } from "vite";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

const out = resolve("docs/assets/screenshots");
await mkdir(out, { recursive: true });
const browser = await chromium.launch();
const png = await browser.newPage();
for (const name of ["home", "cited", "subject", "files"]) {
  const webp = (await readFile(`public/shots/${name}-1440.webp`)).toString("base64");
  const data = await png.evaluate(async (webp) => {
    const image = new Image(); image.src = "data:image/webp;base64," + webp; await image.decode();
    const canvas = document.createElement("canvas"); canvas.width = image.width; canvas.height = image.height; canvas.getContext("2d").drawImage(image, 0, 0);
    return canvas.toDataURL("image/png").split(",")[1];
  }, webp);
  await writeFile(join(out, (name === "cited" ? "chat" : name) + ".png"), Buffer.from(data, "base64"));
  console.log("saved", name);
}

// The website, served on its own: its first screen as the README banner and the site's og:image, and its app window and
// molecule for the README. The app's own pictures are scripts/site/capture.mjs's, the ones the site shows.
const site = await createServer({ server: { host: "127.0.0.1", port: 5200, strictPort: true }, logLevel: "error" });
await site.listen();
try {
  const open = async (width, height, scale) => {
    const web = await (await browser.newContext({ viewport: { width, height }, deviceScaleFactor: scale, reducedMotion: "reduce" })).newPage();
    await web.goto("http://127.0.0.1:5200/#/");
    await web.waitForSelector(".cs-sky[data-drawn]", { timeout: 30000 });
    await web.waitForTimeout(1500);
    return web;
  };
  await Promise.all([["docs/assets/banner.png", 1280, 640, 2], ["public/og.png", 1200, 630, 1]].map(async ([path, width, height, scale]) => {
    const web = await open(width, height, scale);
    // Only the sky, the name and the sentence: a share picture has no buttons or menu.
    await web.addStyleTag({ content: ".cs-top nav,.cs-top-cta,.cs-hero .cs-actions,.cs-tour{display:none!important}.cs-hero{min-height:calc(100svh - var(--bar))!important}" });
    await web.waitForTimeout(600);
    await web.screenshot({ path: resolve(path) });
    console.log("saved", path);
  }));
  const web = await open(1440, 900, 1);
  for (const [name, selector] of [["website-app", ".cs-tour"], ["website-visual", ".cs-turn"]]) {
    await web.locator(selector).evaluate((el) => el.scrollIntoView({ block: "center" }));
    await web.waitForTimeout(1500);
    await web.screenshot({ path: join(out, name + ".png") });
    console.log("saved", name);
  }
} finally { await site.close(); await browser.close(); }
