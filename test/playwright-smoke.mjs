import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtemp,mkdir,rm,readFile,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {chromium} from 'playwright';
import {createPlaywrightTab,createPlaywrightXBrowser} from '../skills/jev-browser-use/playwright-adapter.mjs';
import {handleXBrowserTool,X_STATE_EXPRESSION} from '../skills/jev-browser-use/x-public.mjs';

const root=await mkdtemp(join(tmpdir(),'jev-headless-smoke-'));
const server=createServer((req,res)=>{
  if(req.url==='/outside'){res.writeHead(302,{location:'http://localhost:1/blocked'});res.end();return;}
  res.setHeader('Content-Type','text/html; charset=utf-8');
  res.end(`<title>人工ブラウザ</title><button onclick="this.textContent='押せた'">押す</button><textarea aria-label="本文"></textarea><input type=file aria-label="添付"><div style="height:2000px"></div><button onclick="this.textContent='下でも押せた'">下のボタン</button>`);
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const origin=`http://127.0.0.1:${server.address().port}`;
let context;
try {
  await mkdir(join(root,'profile'));
  context=await chromium.launchPersistentContext(join(root,'profile'),{headless:true,channel:'chromium',chromiumSandbox:true,env:{...process.env,DISPLAY:'',WAYLAND_DISPLAY:''}});
  const page=await context.newPage();await page.goto(origin);
  const tab=await createPlaywrightTab(page,{allowedOrigins:[origin]});
  let snapshot=await tab.getAXState();
  let line=snapshot.split('\n').find(l=>l.endsWith('button Description: 押す'));
  assert.ok(line);await tab.click(Number(line.split(' ')[0]));
  assert.equal(await page.getByRole('button',{name:'押せた',exact:true}).count(),1);
  await assert.rejects(()=>tab.click(Number(line.split(' ')[0])),/stale/);
  await page.getByRole('textbox',{name:'本文'}).fill('専用ブラウザ内の文章');
  assert.equal(await page.getByRole('textbox',{name:'本文'}).inputValue(),'専用ブラウザ内の文章');
  await page.getByLabel('添付').setInputFiles({name:'pixel.png',mimeType:'image/png',buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jQ1sAAAAASUVORK5CYII=','base64')});
  assert.equal(await page.getByLabel('添付').evaluate(e=>e.files[0].name),'pixel.png');
  snapshot=await tab.getAXState();line=snapshot.split('\n').find(l=>l.endsWith('button Description: 下のボタン'));
  await tab.click(Number(line.split(' ')[0]));assert.equal(await page.getByRole('button',{name:'下でも押せた',exact:true}).count(),1);
  const png=await tab.getScreenshot();assert.deepEqual([...png.subarray(0,8)],[137,80,78,71,13,10,26,10]);
  await assert.rejects(()=>tab.navigate('https://example.com/'),/not authorized/);
  const openTab=await createPlaywrightTab(page,{allowedOrigins:['*',origin],deniedUrlPrefixes:[`${origin}/denied`]});
  await openTab.navigate(`${origin}/anywhere`);assert.ok((await openTab.getAXState()).includes('/anywhere'));
  for(const url of [`${origin}/denied`,'https://mail.google.com/']) await assert.rejects(()=>openTab.navigate(url),/not authorized/);
  await openTab.close();
  // A page that moves while it is being read never lends its text to another URL.
  const reader=await createPlaywrightXBrowser(page,{identity:'reader'});
  const mayRead=url=>{if(url.includes('/denied')) throw new Error('refused');};
  const text=()=>page.evaluate(()=>location.pathname);
  await page.goto(`${origin}/start`);
  await assert.rejects(()=>reader.observe(mayRead,async()=>{await page.goto(`${origin}/denied`);return text();}),/refused/);
  await page.goto(`${origin}/start`);
  let reads=0;
  const back=await reader.observe(mayRead,async()=>{
    if(reads++) return text();
    await page.goto(`${origin}/denied`);const seen=await text();await page.goto(`${origin}/start`);return seen;
  });
  assert.deepEqual([back.value,reads],['/start',2],'away and back is noticed and read again');
  await assert.rejects(()=>reader.observe(mayRead,async()=>{await page.evaluate(()=>history.pushState(null,'','/denied'));return text();}),/refused/);
  await page.goto(`${origin}/start`);
  const moved=await reader.observe(mayRead,async()=>{await page.evaluate(()=>history.pushState(null,'','/start#level-2'));return text();});
  assert.ok(moved.url.endsWith('/start#level-2'),'a game that rewrites its own address stays readable');
  // One document that shows a refused place for a moment and returns: that reading is thrown away.
  await page.goto(`${origin}/start`);
  let turns=0;
  const show=path=>page.evaluate(to=>history.pushState(null,'',to),path);
  const returned=await reader.observe(mayRead,async()=>{
    if(turns++) return text();
    await show('/denied');const seen=await text();await show('/start');return seen;
  });
  assert.deepEqual([returned.value,turns],['/start',2],'open, refused, open inside one document is read again');
  turns=0;
  const strolled=await reader.observe(mayRead,async()=>{turns++;await show('/next');await show('/start');return text();});
  assert.deepEqual([strolled.value,turns],['/start',1],'moving between open places is not a reason to stop');
  await assert.rejects(()=>reader.observe(mayRead,async()=>{await show('/denied');await show('/start');return text();}),/kept changing/);
  await reader.close();
  await context.addCookies([{name:'synthetic',value:'test-session',url:origin,expires:Math.floor(Date.now()/1000)+3600}]);
  await tab.close();await context.close();context=null;
  context=await chromium.launchPersistentContext(join(root,'profile'),{headless:true,channel:'chromium',chromiumSandbox:true,env:{...process.env,DISPLAY:'',WAYLAND_DISPLAY:''}});
  assert.ok((await context.cookies(origin)).some(c=>c.name==='synthetic'),'dedicated authentication state survives restart');
  const xPage=await context.newPage();
  await xPage.route('**/*',route=>route.fulfill({contentType:'text/html; charset=utf-8',body:`<a data-testid="AppTabBar_Profile_Link" href="/xi_id_room">Own account</a><div role="dialog"><div role="textbox" contenteditable="true" data-testid="tweetTextarea_0"></div><div data-testid="attachments"></div><input type="file" data-testid="fileInput" onchange="setTimeout(()=>{const image=document.createElement('img');image.onload=()=>document.querySelector('[data-testid=tweetButton]').disabled=false;document.querySelector('[data-testid=attachments]').append(image);const reader=new FileReader();reader.onload=()=>image.src=reader.result;reader.readAsDataURL(this.files[0]);},8000)"><button data-testid="tweetButton" disabled>Post</button></div>`}));
  await xPage.goto('https://x.com/home');
  await writeFile(join(root,'pixel.png'),Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jQ1sAAAAASUVORK5CYII=','base64'));
  const xBrowser=await createPlaywrightXBrowser(xPage,{identity:'synthetic-browser'});
  const prepared=await handleXBrowserTool('jev_x_prepare',{tab_id:'synthetic',request_id:'delayed',text:'synthetic image draft',images:['pixel.png']},xBrowser,{account:'xi_id_room',instance:'synthetic-browser',room:root,uploadBase:root,stateDirectory:join(root,'requests'),persistDraft:true});
  assert.equal(JSON.parse(prepared.content[0].text).status,'prepared');
  assert.equal((await xPage.evaluate(X_STATE_EXPRESSION)).images,1,'plain image preview without legacy test IDs is counted');
  await xPage.locator('[data-testid=attachments]').evaluate(el=>{const card=document.createElement('div');card.dataset.testid='attachment';const inner=document.createElement('div');inner.dataset.testid='mediaPreview';inner.append(el.querySelector('img'));card.append(inner);el.append(card);});
  assert.equal((await xPage.evaluate(X_STATE_EXPRESSION)).images,1,'nested legacy wrappers do not count the same image twice');
  assert.equal(await readFile(join(root,'requests/delayed.json.publish')).then(()=>true,()=>false),false);
  const source=await readFile(new URL('../skills/jev-browser-use/playwright-adapter.mjs',import.meta.url),'utf8');
  assert.ok(!/\.bringToFront\s*\(|from\s*['"](?:node:)?child_process|cua\./.test(source),'adapter has no desktop control dependency');
  console.log('PASS real headless Chromium: AX/click/scroll/input/upload/image/profile persistence; local fixture only; model calls 0; desktop calls 0');
} finally {
  if(context)await context.close();await new Promise(r=>server.close(r));
  await rm(root,{recursive:true,force:true});
}
