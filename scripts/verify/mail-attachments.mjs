// Check both email editors with local fixtures. No mailbox, Drive or CMS requests leave this test.
import { chromium } from "playwright";
import assert from "node:assert/strict";
import { build } from "esbuild";

const bundle = await build({
  stdin: { contents: `
    import {createRoot} from "react-dom/client";
    import {useEffect, useRef, useState} from "react";
    import "./src/style.css";
    import "./src/chat/chat.css";
    import "./src/conversation.css";
    import "./src/popups.css";
    import {MailLibrary} from "./src/guc/MailAttachments";
    import {Compose} from "./src/guc/Compose";
    import {EmailCardView} from "./src/guc/EmailCard";
    import {findTask} from "./src/files/finder";
    window.findSaved = () => findTask({files:()=>[{id:"notes",name:"Notes.pdf"}],spaces:()=>[]},"find",{savedOnly:true,query:"Notes"});
    import {compose} from "./src/guc/draft";
    function Modal({title, children, onClose}) {
      const ref = useRef(null);
      useEffect(() => ref.current.showModal(), []);
      return <dialog ref={ref} onCancel={onClose}>{title}{children}</dialog>;
    }
    function Draft() {
      const [card, setCard] = useState({type:"email",subject:"Quiz",body:"Hi",to:["sam@example.com"]});
      window.draft = setCard;
      return <EmailCardView card={card} actions={{id:"draft",mark:(_,next)=>{if(next)setCard(next)},toast:()=>{}}}/>;
    }
    window.sent = [];
    compose();
    createRoot(document.querySelector("main")).render(
      <MailLibrary.Provider value={{ files:[{id:"notes",name:"Notes.pdf",size:5}], spaceId:null, Modal }}>
        <Compose onToast={()=>{}}/>
        <Draft/>
      </MailLibrary.Provider>);
  `, resolveDir: process.cwd(), loader: "tsx" },
  bundle: true, write: false, format: "esm", jsx: "automatic", outfile: "mail.js",
  loader: Object.fromEntries([".png",".svg",".woff2",".woff",".ttf"].map(ext => [ext,"dataurl"])),
  plugins: [{ name: "fixtures", setup(b) {
    b.onResolve({filter:/\/(store|useGuc)$/}, ({path}) => ({path, namespace:"mock"}));
    b.onLoad({filter:/store$/, namespace:"mock"}, () => ({contents:`
      export const downloadMade=()=>{},storageNamespace=()=>"test",sizeLabel=n=>n+" B",getBlob=async id=>new Blob([id]);
    `}));
    b.onLoad({filter:/useGuc$/, namespace:"mock"}, () => ({contents:`
      export const gucAsk=async r=>{
        if(r.action==="gucFile" && r.materialId==="cms1") return {name:"Circuit.pdf",size:8,type:"application/pdf"};
        if(r.action==="gucMailSend") window.sent.push(r.attachments.map(f=>[f.name,new TextDecoder().decode(f.data)]));
        return [];
      }, gucPrefetch=()=>{}, useGuc=q=>({data:q?.action==="gucCourses"?
        [{key:"course",active:true,materials:1}]:q?.action==="gucMaterials"?
        {weeks:[{week:"Week 1",items:[{name:"Circuit.pdf",id:"cms1"}]}]}:undefined});
    `}));
  }}],
});
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  page.on("pageerror", e => console.error(e));
  page.setDefaultTimeout(5000);
  await page.route("**/*", route => route.fulfill({contentType:"text/html",body:'<main style="width:580px"></main>'}));
  await page.goto("https://mail.test/");
  for (const file of bundle.outputFiles) {
    if (file.path.endsWith(".css")) await page.addStyleTag({content:file.text});
    if (file.path.endsWith(".js")) await page.addScriptTag({type:"module",content:file.text});
  }
  for (const editor of [".gm", ".email-card"]) {
    const root = page.locator(editor), button = root.locator("footer .mail-add"), menu = page.locator(".mail-add-menu:popover-open");
    await button.click();
    assert.equal(await button.textContent(), "");
    assert.equal(await page.locator("dialog[open]").count(), 0);
    assert.deepEqual(await menu.locator("button").allTextContents(), ["Upload files","Add from Drive","Add from GUC CMS","Choose a saved file"]);
    await page.keyboard.press("Escape");
    await menu.waitFor({state:"hidden"});
    await button.click();
    const chooser = page.waitForEvent("filechooser");
    await menu.getByText("Upload files").click();
    await (await chooser).setFiles({name:"work.txt",mimeType:"text/plain",buffer:Buffer.from("sample")});
    await root.getByLabel("Remove work.txt").click();
    for (const [option, name] of [["Choose a saved file","Notes.pdf"],["Add from GUC CMS","Circuit.pdf"]]) {
      await button.click();
      await menu.getByText(option).click();
      await page.locator("dialog").getByText(name).click();
      await root.getByLabel("Remove " + name).click();
    }
    console.log(editor, "passed menu, Escape, upload, saved files, CMS and removal");
  }
  assert.equal(await page.evaluate(async () => (await window.findSaved()).data.results[0].id), "notes");
  assert.equal(await page.locator(".gm .icon-spark").count(), 0);
  await page.evaluate(() => window.draft(c => ({...c,attachments:[
    {source:"saved",id:"notes",name:"Revision.pdf"}, {source:"cms",id:"cms1"}, {source:"saved",id:"missing"}
  ]})));
  const card = page.locator(".email-card"), send = card.getByRole("button",{name:"Send",exact:true});
  await card.getByLabel("Rename Revision.pdf").waitFor();
  assert.ok(await send.isDisabled());
  await card.getByLabel("Remove Saved file missing").click();
  await card.getByLabel("Rename Circuit.pdf").click();
  const edit = card.getByRole("textbox",{name:"Rename Circuit.pdf"});
  await edit.fill("Assignment 3.pdf");
  await edit.press("Enter");
  await card.getByLabel("Rename Assignment 3.pdf").waitFor();
  assert.deepEqual(await page.evaluate(()=>window.sent), []);
  await send.click();
  await page.waitForFunction(()=>window.sent.length===1);
  assert.deepEqual(await page.evaluate(()=>window.sent), [[["Revision.pdf","notes"],["Assignment 3.pdf","guc_cms1"]]]);
  console.log("Passed draft references, missing file block, rename and explicit Send");
} finally { await browser.close(); }
