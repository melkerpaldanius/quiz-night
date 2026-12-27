import { readFileSync } from "node:fs";
import { after, before, type TestContext } from "node:test";
import { build } from "esbuild";
import { chromium, type Browser, type Page } from "playwright";

// The real screens of a live game in a real browser, with states made up by the
// test instead of a server. `window.tv(phase, patch, host)` shows one and
// `window.calls` holds what the screen sent. Rules belong in tests that play
// against `src/game.ts`, because a made-up state can be one that never happens.
let browser: Browser;
let bundle: string;
before(async () => {
  const built = await build({
    stdin: {
      contents: `import React from 'react'
    import {flushSync} from 'react-dom'; import {createRoot} from 'react-dom/client'
    import {Vote,Live} from './src/Live.tsx'
    const root=createRoot(document.body)
    const listeners={}
    window.calls=[]
    const socket={on(e,f){listeners[e]=f;return this},off(e){delete listeners[e];return this}, connected:true,timeout(){return this},emit(event,params,cb){
      window.calls.push({event,params})
      if (!cb) return
      if(window.silent)return void(window.reply=cb)
      if(window.error)cb(null,{error:window.error})
      else if(event==='join')cb(new Error("timeout"))
      else cb(null,{})
    },emitWithAck(event,params){
      window.calls.push({event,params})
      return new Promise((resolve,reject)=>{window.acknowledge=error=>error?reject(error):resolve({})})
    }}
    window.fire=(event,data)=>flushSync(()=>listeners[event](data))
    const state={pin:"123456",theme:"#5937dc",title:"Capital cities",ranks:["Mimi","Eric","Flo","Kit","Jess","Sam","Pedro","Sasha"].map(name=>({name,score:100})),total:2,index:0,count:0,serverTime:Date.now(),deadline:Date.now()+30000,question:{type:"single",prompt:"Which is the capital of France?",options:["London","Paris","Rome","Edinburgh"].map(text=>({text}))}}
    window.tv=(phase,patch={},host=true)=>{
      flushSync(()=>root.render(<Live host={host} initialPin={state.pin} socket={socket} network={()=><div style={{height:230}}>QR</div>}/>))
      // As the server does it, unless a test hides some of the results.
      const count=patch.results?.length??state.count
      if(phase)window.fire("state",{...state,phase,count,...patch})
    }
    window.show=(type,count=3)=>{
      window.votes=[]
      const question={type,prompt:'Where?',options:['Rome','Paris','London','Tokyo'].slice(0,count).map(text=>({text,image:type==="picture"?"data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=":undefined}))}
      flushSync(()=>root.render(<Vote key={type} question={question} onVote={a=>window.votes.push(a)}/>))
    }`,
      loader: "tsx",
      resolveDir: process.cwd(),
    },
    bundle: true,
    write: false,
    loader: { ".css": "empty" },
  });
  bundle = built.outputFiles[0].text;
  browser = await chromium.launch({ channel: "chrome" });
});
after(() => browser?.close());

export async function setup(t: TestContext, from = browser) {
  const page = await from.newPage({
    viewport: { width: 360, height: 640 },
  });
  t.after(() => page.close());
  page.setDefaultTimeout(3500);
  await page.route("http://localhost/", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: "<!doctype html><body></body>",
    }),
  );
  await page.goto("http://localhost/");
  await page.addStyleTag({ content: readFileSync("src/live.css", "utf8") });
  await page.addStyleTag({ content: readFileSync("src/reveal.css", "utf8") });
  await page.addStyleTag({ content: readFileSync("src/meme.css", "utf8") });
  await page.addStyleTag({ content: readFileSync("src/clip.css", "utf8") });
  await page.addStyleTag({
    content: readFileSync("src/favorites.css", "utf8"),
  });
  await page.addStyleTag({ content: readFileSync("src/ends.css", "utf8") });
  await page.addStyleTag({ content: readFileSync("src/cover.css", "utf8") });
  await page.addStyleTag({ content: readFileSync("src/notes.css", "utf8") });
  await page.addStyleTag({ content: readFileSync("src/ratings.css", "utf8") });
  await page.addStyleTag({ content: readFileSync("src/spot.css", "utf8") });
  await page.addStyleTag({ content: readFileSync("src/teams.css", "utf8") });
  await page.addScriptTag({ content: bundle });
  return page;
}

// Does what scrolls the page with a finger, and waits until the page stands
// still. The last frames of a scroll come after the last touch, and would undo a
// scrollTo that is too early.
export async function untilScrolled(p: Page, act: () => Promise<unknown>) {
  await p.evaluate(() => {
    (window as any).still = new Promise<void>((done) =>
      addEventListener("scrollend", () => done(), { once: true }),
    );
  });
  await act();
  await p.evaluate(() => (window as any).still);
}
