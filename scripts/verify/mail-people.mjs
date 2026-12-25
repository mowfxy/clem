// To, Cc and Bcc in both email boxes, dark and light, with made-up people. Nothing leaves this file: sends are recorded.
import { chromium } from "playwright";
import { build } from "esbuild";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

const out = process.argv[2] || "artifacts/mail-people";
mkdirSync(out, { recursive: true });
const bundle = await build({
  stdin: { contents: `
    import {createRoot} from "react-dom/client";
    import {useState} from "react";
    ${["type", "style", "revamp", "production", "popups", "desktop/desktop", "settings", "documents", "chat/chat", "chat/workspace", "conversation", "motion", "contrast", "library", "compact", "premium", "chat/reply", "enhance", "theme/light", "glass/glass-base", "glass/glass", "main-thread/main-thread"].map((f) => `import "./src/${f}.css";`).join("\n")}
    import {MailLibrary} from "./src/guc/MailAttachments";
    import {Compose} from "./src/guc/Compose";
    import {EmailCardView} from "./src/guc/EmailCard";
    import {compose} from "./src/guc/draft";
    function Draft() {
      const [card, setCard] = useState(JSON.parse(sessionStorage.card || '{"type":"email","subject":"Moving my lab","body":"Hello,\\\\n\\\\nCould I join another lab this week?\\\\n\\\\nSam","to":["Nader Fekry"],"cc":["CSEN 301 lecturer"],"bcc":["Mona Ali"]}')), [outcome, setOutcome] = useState();
      window.card = card;
      return <div className="md" style={{width:640,padding:24}}><EmailCardView card={card} actions={{id:"draft",outcome,mark:(o,next)=>{if(next){sessionStorage.card=JSON.stringify(next);setCard(next);}if(o)setOutcome(o);},toast:(t)=>{window.toast=t}}}/></div>;
    }
    window.sent = []; window.compose = compose;
    createRoot(document.querySelector("main")).render(<MailLibrary.Provider value={{files:[],spaceId:null,Modal:()=>null}}><Compose onToast={(t)=>{window.toast=t}}/><Draft/></MailLibrary.Provider>);
  `, resolveDir: process.cwd(), loader: "tsx" },
  bundle: true, write: false, format: "esm", jsx: "automatic", outfile: "mail.js",
  loader: Object.fromEntries([".png", ".svg", ".woff2", ".woff", ".ttf"].map((ext) => [ext, "dataurl"])),
  plugins: [{ name: "fixtures", setup(b) {
    b.onResolve({ filter: /^\/[\w-]+(\/|\.)/ }, (a) => a.kind === "url-token" ? { path: a.path, external: true } : undefined);
    b.onResolve({ filter: /\/(store|useGuc)$/ }, ({ path }) => ({ path, namespace: "mock" }));
    b.onLoad({ filter: /store$/, namespace: "mock" }, () => ({ contents: `export const downloadMade=()=>{},storageNamespace=()=>"test",sizeLabel=n=>n+" B",getBlob=async id=>new Blob([id]);` }));
    b.onLoad({ filter: /useGuc$/, namespace: "mock" }, () => ({ contents: `
      const p=(id,name,courseKey,role,yours,address)=>({id,name,courseKey,code:courseKey,role,teaches:role==="TA"?["Tutorial"]:["Lecture"],yours,address});
      const people=[p("1","Dr. Galal Example","CSEN 301","Lecturer",true,"galal@example.com"),p("2","Nader Fekry Sample","CSEN 301","TA",true,"nader@example.com"),p("2","Nader Fekry Sample","MATH 301","TA",false,"nader@example.com"),p("3","Tala Testy","MATH 301","TA",true)];
      const book=[{name:"Mona Ali",email:"mona1@example.com",title:"Assistant"},{name:"Mona Ali",email:"mona2@example.com",title:"Lecturer"},{name:"Nader Fekry",email:"nader@example.com",title:"TA",staff:"2"}];
      const mail={1:"galal@example.com",2:"nader@example.com",3:"tala@example.com"};
      export const gucAsk=async r=>r.action==="gucPeople"?{people,complete:true}:r.action==="gucDirectory"?book.filter(x=>x.name.toLowerCase().includes(r.query.toLowerCase())):r.action==="gucAddress"?(mail[r.id]?{name:r.name,email:mail[r.id]}:null):r.action==="gucMailSend"?(window.sent.push(r),{ok:true}):[];
      export const gucPrefetch=()=>{}, useGuc=q=>({data:q?.action==="gucPeople"?{people,complete:true}:q?.action==="gucCourses"?[{key:"CSEN 301",code:"CSEN 301",name:"Data structures",active:true},{key:"MATH 301",code:"MATH 301",name:"Mathematics III",active:true}]:undefined});
    ` }));
  } }],
});
const js = bundle.outputFiles.find((f) => f.path.endsWith(".js")).text, css = bundle.outputFiles.find((f) => f.path.endsWith(".css")).text;
let failed = false;
const check = (ok, what) => { console.log((ok ? "ok   " : "FAIL ") + what); if (!ok) failed = true; };
const browser = await chromium.launch();
try {
  for (const theme of ["dark", "light"]) {
    const page = await (await browser.newContext({ viewport: { width: 1280, height: 860 } })).newPage();
    page.on("pageerror", (e) => check(false, theme + ": " + e.message));
    page.setDefaultTimeout(8000);
    await page.route("**/*", (r) => r.request().url() === "https://mail.test/" ? r.fulfill({ contentType: "text/html", body: `<!doctype html><html data-theme="${theme}"><style>${css.replace(/<\//g, "<\\/")}</style><body><main id="root"></main><script type="module" src="/mail.js"></script>` }) : r.request().url().endsWith("/mail.js") ? r.fulfill({ contentType: "text/javascript", body: js }) : r.fulfill({ path: join("public", new URL(r.request().url()).pathname) }).catch(() => r.abort()));
    await page.goto("https://mail.test/");
    const shot = async (name) => { await page.waitForTimeout(350); await page.screenshot({ path: join(out, `${name}-${theme}.png`) }); };
    const card = page.locator(".email-card"), row = (root, label) => root.locator(".gm-to").filter({ has: page.locator(`span:text-is("${label}")`) });

    // The AI's draft: people found, and the name two people share is asked about.
    await card.locator(".email-pick").waitFor();
    check(await card.getByRole("button", { name: "Send" }).isDisabled(), `${theme}: it can't go while a Bcc name fits two people`);
    check(await card.locator(".email-pick button").allInnerTexts().then((t) => t.length === 2 && /mona1/.test(t[0]) && /mona2/.test(t[1])), `${theme}: the two are told apart`);
    await shot("card-choose");
    await card.locator(".email-pick button").nth(1).click();
    await row(card, "Bcc").locator("small", { hasText: "mona2@example.com" }).waitFor();
    check(await row(card, "Cc").locator(".gm-chip").innerText().then((t) => /Galal/.test(t)), `${theme}: Cc holds its person`);
    // Someone in To, picked in Bcc, moves there.
    await row(card, "Cc").getByRole("combobox").fill("nader");
    const options = card.locator(".gm-menu [role=option]");
    await options.first().waitFor(); await page.waitForTimeout(500);
    check(await options.count() === 1 && /also MATH 301.*nader@example\.com/.test(await options.first().innerText().then((t) => t.replace(/\s+/g, " "))), `${theme}: a teacher in the directory too is listed once, with the email`);
    await shot("card-menu");
    await options.first().click();
    await row(card, "Cc").locator(".gm-chip").nth(1).waitFor();
    check(await row(card, "To").locator(".gm-chip").count() === 0, `${theme}: and is then only in Cc`);
    await page.reload(); await row(card, "Bcc").locator(".gm-chip").waitFor();
    check(await page.evaluate(() => window.card.cc.length === 2 && window.card.bcc.length === 1 && !window.card.to.length), `${theme}: the saved draft comes back as it was`);
    await row(card, "To").getByRole("combobox").fill("sam@example.com"); await page.keyboard.press("Enter");
    await card.locator(".email-pick").waitFor(); await card.locator(".email-pick button").nth(1).click();
    await shot("card");
    const send = card.getByRole("button", { name: "Send" });
    await send.click(); await page.locator(".email-card", { hasText: "Email sent" }).waitFor();
    const sent = (await page.evaluate(() => window.sent)).at(-1);
    check(JSON.stringify([sent.to, sent.cc, sent.bcc]) === JSON.stringify([["sam@example.com"], ["galal@example.com", "nader@example.com"], ["mona2@example.com"]]), `${theme}: each goes in its own field`);
    check(!/mona/i.test(sent.body + sent.subject), `${theme}: Bcc isn't in the text`);
    check(/Bcc\s*Mona Ali/.test(await card.innerText()), `${theme}: the sent email still shows who was in Bcc`);
    await shot("card-sent");

    // The hub's composer: Cc and Bcc wait behind their names.
    await page.evaluate(() => window.compose());
    const box = page.locator(".gm");
    await shot("composer-empty");
    check(await box.locator(".gm-to").count() === 1, `${theme}: only To at first`);
    await box.getByRole("button", { name: "Add Cc" }).click(); await box.getByRole("button", { name: "Add Bcc" }).click();
    await row(box, "To").getByRole("combobox").fill("galal"); await page.keyboard.press("Enter");
    await row(box, "Cc").getByRole("combobox").fill("CSEN 301"); await box.locator(".gm-menu [role=option]", { hasText: "Nader" }).click();
    // Tala's address isn't known when she is picked; typed in Cc and then picked in Bcc, she is only in Bcc.
    await row(box, "Cc").getByRole("combobox").fill("tala@example.com"); await page.keyboard.press("Enter");
    await row(box, "Bcc").getByRole("combobox").fill("tala"); await page.keyboard.press("Enter");
    await row(box, "Cc").locator(".gm-chip", { hasText: "tala@" }).waitFor({ state: "detached" });
    await row(box, "Bcc").getByRole("combobox").fill("hidden@example.com"); await page.keyboard.press("Enter");
    await box.locator(".gm-body").fill("Hello");
    await row(box, "To").getByRole("combobox").click();
    check(await page.evaluate(() => { const m = document.querySelector(".gm .gm-menu")?.getBoundingClientRect(); return !!m && !!document.elementFromPoint(m.left + 40, m.top + 20)?.closest(".gm-menu"); }), `${theme}: To's suggestions lie over Cc`);
    await box.locator(".gm-body").click(); await shot("composer");
    check(await box.locator(".gm-to").first().evaluate((e) => { const v = (c) => { const x = c.match(/[\d.]+/g).map(Number); return x[0] + x[1] + x[2]; }; return v(getComputedStyle(e.querySelector("b")).color); }).then((v) => (theme === "dark" ? v > 500 : v < 260)), `${theme}: the names are ${theme === "dark" ? "light" : "dark"} text`);
    const sizes = await page.evaluate(() => [...document.querySelectorAll(".gm .gm-to")].map((e) => Math.round(e.getBoundingClientRect().height)));
    check(new Set(sizes).size === 1, `${theme}: the three rows are one height (${sizes})`);
    await box.getByRole("button", { name: "Send" }).click(); await box.waitFor({ state: "detached" });
    const second = (await page.evaluate(() => window.sent)).at(-1);
    check(JSON.stringify([second.to, second.cc, second.bcc]) === JSON.stringify([["galal@example.com"], ["nader@example.com"], ["tala@example.com", "hidden@example.com"]]), `${theme}: the composer sends the three`);
    await page.context().close();
  }
} finally { await browser.close(); }
process.exit(failed ? 1 : 0);
