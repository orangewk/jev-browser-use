import assert from 'node:assert/strict';
import { join } from 'node:path';
import { canNarrowTo, createActorSession, createSession, availableActions, discoverActions, isConfiguredDenied, isHomeAddress, resolveBrowserPolicy, run, urlRefusal } from '../skills/jev-browser-use/bridge.mjs';
import { createClaudeCodeSession, createClaudeCodeTab } from '../skills/jev-browser-use/claude-adapter.mjs';
import { BrowserMcpClient, browserBridgeArgs, handleJevTool } from '../skills/jev-browser-use/claude-mcp-server.mjs';
import { chromeCandidates, profileDirectory } from '../skills/jev-browser-use/start-windows-profile.mjs';

const state = (url = 'https://chatgpt.com/') => `Browser tab: Chat URL: "${url}".\n0 button Description: Next`;
function transport(states = [state()]) {
  let reads = 0; const calls = [];
  return { calls, getAXState: async () => states[Math.min(reads++, states.length - 1)], click: async (i) => calls.push(['click', i]), navigate: async url => calls.push(['navigate',url]), scroll: async (...a) => calls.push(['scroll', ...a]), pressKey: async (...a) => calls.push(['pressKey', ...a]), reload: async () => calls.push(['reload']) };
}
function claudeTransport(url='https://chatgpt.com/') {
  const calls=[];
  const tree={nodes:[{role:{value:'button'},name:{value:'Next'},backendDOMNodeId:42}]};
  return {
    calls,
    callTool:async(name,args) => {
      calls.push([name,args]);
      if(name==='codex_get_url') return {content:[{type:'text',text:url}]};
      if(name==='codex_dom_snapshot') return {content:[{type:'text',text:JSON.stringify(tree)}]};
      return {content:[{type:'text',text:'ok'}]};
    }
  };
}
function response(choice = 'DONE') { return new Response(JSON.stringify({ model:'jev-latest', answers:{next:{type:'choice',choice,confidence:1,probabilities:{a0: choice==='a0'?1:0,DONE: choice==='DONE'?1:0,BLOCKED:0,WAIT:0}}}}), {status:200}); }

async function testSharedLoop() {
  const old = process.env.TYPESAFE_API_KEY; process.env.TYPESAFE_API_KEY = 'secret-test-key';
  const oldFetch = globalThis.fetch; globalThis.fetch = async () => response();
  try {
    const codex = transport(); const claude = claudeTransport();
    const a = await createSession(codex, { provider:'typesafe', allowedOrigins:['https://chatgpt.com'], maxSteps:1 }).run({goal:'stop', controls:[{op:'click',name:'Next'}]});
    const b = await createClaudeCodeSession({tabId:'7',callTool:claude.callTool}, { provider:'typesafe', allowedOrigins:['https://chatgpt.com'], maxSteps:1 }).run({goal:'stop', controls:[{op:'click',name:'Next'}]});
    assert.equal(a.status, 'needs_verification'); assert.equal(b.status, a.status);
    assert.equal(claude.calls.filter(([name])=>name==='codex_dom_snapshot').length,2); assert.equal(b.sessionMetrics.decisions, a.sessionMetrics.decisions);
  } finally { globalThis.fetch = oldFetch; if (old === undefined) delete process.env.TYPESAFE_API_KEY; else process.env.TYPESAFE_API_KEY = old; }
}

async function testStaleState() {
  const old = process.env.TYPESAFE_API_KEY; process.env.TYPESAFE_API_KEY='secret'; const oldFetch=globalThis.fetch; globalThis.fetch=async()=>response('a0');
  try { const t=transport([state(), state('https://chatgpt.com/?fresh=1')]); const out=await run(t,{goal:'x',controls:[{op:'click',name:'Next'}],provider:'typesafe',allowedOrigins:['https://chatgpt.com'],maxSteps:1}); assert.equal(out.history[0].reason,'stale_state'); assert.equal(t.calls.length,0); } finally { globalThis.fetch=oldFetch; if(old===undefined)delete process.env.TYPESAFE_API_KEY;else process.env.TYPESAFE_API_KEY=old; }
}

async function testPageScrollContract() {
  const old=process.env.TYPESAFE_API_KEY; process.env.TYPESAFE_API_KEY='secret'; const oldFetch=globalThis.fetch; globalThis.fetch=async()=>response('a0');
  try {
    const codex=transport();
    const a=await run(codex,{goal:'scroll',policy:{scrollDirections:['down']},provider:'typesafe',allowedOrigins:['https://chatgpt.com'],maxSteps:1});
    assert.equal(a.history[0].executed,true);
    assert.deepEqual(codex.calls,[['pressKey',null,'PageDown']]);
    const claude=claudeTransport();
    const b=await createClaudeCodeSession({tabId:'7',callTool:claude.callTool},{provider:'typesafe',allowedOrigins:['https://chatgpt.com'],maxSteps:1}).run({goal:'scroll',policy:{scrollDirections:['down']}});
    assert.equal(b.history[0].executed,true);
    assert.deepEqual(claude.calls.find(([name])=>name==='codex_cua_scroll')?.[1],{tab_id:'7',x:500,y:500,scroll_x:0,scroll_y:600});
  } finally { globalThis.fetch=oldFetch; if(old===undefined)delete process.env.TYPESAFE_API_KEY;else process.env.TYPESAFE_API_KEY=old; }
}

async function testLargeSnapshotCompaction() {
  const old=process.env.TYPESAFE_API_KEY; process.env.TYPESAFE_API_KEY='secret';
  const oldFetch=globalThis.fetch; let sent;
  globalThis.fetch=async(_url,options)=>{sent=JSON.parse(options.body); return response();};
  const large=`${state()}\nJev article visible\n${'unrelated page text\n'.repeat(3000)}`;
  try {
    const out=await run(transport([large]),{goal:'Jev article visible',controls:[{op:'click',name:'Next'}],provider:'typesafe',allowedOrigins:['https://chatgpt.com'],maxSteps:1});
    assert.equal(out.status,'needs_verification');
    assert.ok(sent.state.browser.length<=24000);
    assert.match(sent.state.browser,/Jev article visible/);
  } finally { globalThis.fetch=oldFetch; if(old===undefined)delete process.env.TYPESAFE_API_KEY;else process.env.TYPESAFE_API_KEY=old; }
}

async function testBounds() { assert.throws(()=>availableActions(state(),[{op:'press',key:'A'}]),/Unsupported action/); assert.deepEqual(discoverActions(state(),{click:true}).map(a=>a.name),['Next']); await assert.rejects(()=>run(transport([state('https://evil.test/')]), {goal:'x',controls:[{op:'click',name:'Next'}],allowedOrigins:['https://chatgpt.com']}),/authorized origins/); }
async function testCredentials() { const old=process.env.TYPESAFE_API_KEY; delete process.env.TYPESAFE_API_KEY; await assert.rejects(()=>import('../skills/jev-browser-use/bridge.mjs').then(m=>m.decide({provider:'typesafe',goal:'x',state:state(),actions:[]})),/TYPESAFE_API_KEY is missing/); process.env.TYPESAFE_API_KEY='super-secret'; const oldFetch=globalThis.fetch; globalThis.fetch=async()=>{throw new Error('leak super-secret')}; try { await assert.rejects(()=>import('../skills/jev-browser-use/bridge.mjs').then(m=>m.decide({provider:'typesafe',goal:'x',state:state(),actions:[]})),/transport failure or timeout/); } finally { globalThis.fetch=oldFetch; if(old===undefined)delete process.env.TYPESAFE_API_KEY;else process.env.TYPESAFE_API_KEY=old; } }

async function testClaudeBoundary() {
  const calls=[];
  const callTool=async(name,args)=>{calls.push([name,args]); return {content:[{type:'text',text:name==='codex_get_url'?'https://x.com/home':'[]'}]};};
  const config={browser:{allowedOrigins:['https://x.com'],allowedActors:['shii']}};
  const env={JEV_BROWSER_ACTOR:'shii'};
  await handleJevTool('jev_user_tabs',{},callTool,config,env);
  await handleJevTool('jev_claim_tab',{tab_id:'9'},callTool,config,env);
  assert.deepEqual(calls.map(([name])=>name),['codex_user_tabs','codex_claim_tab','codex_get_url']);
  assert.deepEqual(calls[1][1],{tab_id:'9'});
  await assert.rejects(()=>handleJevTool('jev_browser_run',{tab_id:'9',goal:'like it',allowed_origins:['https://x.com'],controls:[{op:'click',name:'Like'}]},callTool,config,env),/Unsafe Claude browser control/);
  await assert.rejects(()=>handleJevTool('jev_browser_run',{tab_id:'9',goal:'post it',allowed_origins:['https://x.com'],controls:[{op:'click',name:'ポストする'}]},callTool,config,env),/Unsafe Claude browser control/);
}

async function testNavigationControl() {
  const url='https://x.com/i/communities';
  const old=process.env.TYPESAFE_API_KEY; process.env.TYPESAFE_API_KEY='secret'; const oldFetch=globalThis.fetch; globalThis.fetch=async()=>response('a0');
  const config={browser:{allowedOrigins:['https://x.com'],allowedActors:['shii']}};
  const calls=[];
  const callTool=async(name,args)=>{
    calls.push([name,args]);
    if(name==='codex_get_url') return {content:[{type:'text',text:'https://x.com/home'}]};
    if(name==='codex_dom_snapshot') return {content:[{type:'text',text:JSON.stringify({nodes:[]})}]};
    return {content:[{type:'text',text:'ok'}]};
  };
  try {
    await handleJevTool('jev_browser_run',{tab_id:'9',goal:'open communities',controls:[{op:'navigate',url}],policy:{},max_steps:1},callTool,config,{JEV_BROWSER_ACTOR:'shii'});
    assert.deepEqual(calls.find(([name])=>name==='codex_navigate'),['codex_navigate',{tab_id:'9',url}]);
  } finally { globalThis.fetch=oldFetch; if(old===undefined)delete process.env.TYPESAFE_API_KEY;else process.env.TYPESAFE_API_KEY=old; }

  const blockedCalls=[];
  await assert.rejects(()=>handleJevTool('jev_browser_run',{tab_id:'9',goal:'open elsewhere',controls:[{op:'navigate',url:'https://example.com/'}],max_steps:1},async(name,args)=>{blockedCalls.push([name,args]);},config,{JEV_BROWSER_ACTOR:'shii'}),/navigation origin is not authorized/);
  assert.deepEqual(blockedCalls,[]);
  const direct=transport();
  await assert.rejects(()=>run(direct,{goal:'open elsewhere',controls:[{op:'navigate',url:'https://example.com/'}],allowedOrigins:['https://x.com']}),/navigation origin is not authorized/);
  assert.deepEqual(direct.calls,[]);
}

async function testLocalizedConsequentialDiscovery() {
  const old=process.env.TYPESAFE_API_KEY; process.env.TYPESAFE_API_KEY='secret';
  const oldFetch=globalThis.fetch;
  const calls=[];
  globalThis.fetch=async(_url,options)=>{
    const criteria=JSON.parse(options.body).questions.next.criteria;
    assert.deepEqual(Object.keys(criteria).sort(),['BLOCKED','DONE','WAIT']);
    return new Response(JSON.stringify({model:'jev-latest',answers:{next:{type:'choice',choice:'DONE',confidence:1,probabilities:{DONE:1,BLOCKED:0,WAIT:0}}}}),{status:200});
  };
  const callTool=async(name,args)=>{
    calls.push([name,args]);
    if(name==='codex_get_url') return {content:[{type:'text',text:'https://x.com/home'}]};
    if(name==='codex_dom_snapshot') return {content:[{type:'text',text:JSON.stringify({nodes:[{role:{value:'button'},name:{value:'ポストする'},backendDOMNodeId:42}]})}]};
    return {content:[{type:'text',text:'ok'}]};
  };
  try {
    const out=await handleJevTool('jev_browser_run',{tab_id:'9',goal:'read posts',allowed_origins:['https://x.com'],policy:{click:true},max_steps:1},callTool,{browser:{allowedOrigins:['https://x.com'],allowedActors:['shii']}},{JEV_BROWSER_ACTOR:'shii'});
    assert.equal(out.status,'needs_verification');
    assert.equal(calls.some(([name])=>name==='codex_cua_click'),false);
  } finally { globalThis.fetch=oldFetch; if(old===undefined)delete process.env.TYPESAFE_API_KEY;else process.env.TYPESAFE_API_KEY=old; }
}

async function testAuthenticationAndMessagingControls() {
  const controls=['Log in','Verify with 2FA','Send direct message','Vote','Agree','Accept','Join','ログイン','二段階認証','ダイレクトメッセージ','投票','同意','承諾','参加'].map(name=>({op:'click',name}));
  controls.push({op:'click',name:'Next',aliases:['Post']});
  for (const control of controls) {
    await assert.rejects(
      ()=>handleJevTool('jev_browser_run',{tab_id:'9',goal:'read',allowed_origins:['https://x.com'],controls:[control],max_steps:1},async()=>{}, {browser:{allowedOrigins:['https://x.com'],allowedActors:['shii']}},{JEV_BROWSER_ACTOR:'shii'}),
      /Unsafe Claude browser control/,
    );
  }
}

async function testClaudeRequestTimeout() {
  const client=Object.create(BrowserMcpClient.prototype);
  const pending=new Map();
  client.child={stdin:{write(){}},pending,kill(){}};
  client.nextId=1;
  client.requestTimeoutMs=5;
  await assert.rejects(()=>client.request('tools/list',{}),/timed out/);
  assert.equal(pending.size,0);
  assert.equal(client.child,null);
}

async function testHostBrowserPolicy() {
  const calls=[];
  const callTool=async(name,args)=>{
    calls.push([name,args]);
    if(name==='codex_get_url') return {content:[{type:'text',text:'https://x.com/home'}]};
    if(name==='codex_user_tabs') return {content:[{type:'text',text:JSON.stringify([
      {id:'9',url:'https://x.com/home',title:'X'},
      {id:'10',url:'https://mail.google.com/mail/u/0/',title:'Mail'}
    ])}]};
    return {content:[{type:'text',text:'ok'}]};
  };
  const config={browser:{allowedOrigins:['https://x.com'],allowedActors:['claude']}};
  await handleJevTool('jev_claim_tab',{tab_id:'9'},callTool,config,{JEV_BROWSER_ACTOR:'claude'});
  assert.deepEqual(calls.map(([name])=>name),['codex_claim_tab','codex_get_url']);
  const tabs=await handleJevTool('jev_user_tabs',{},callTool,config,{JEV_BROWSER_ACTOR:'claude'});
  assert.deepEqual(tabs,[{id:'9',url:'https://x.com/home',title:'X'}]);
  await assert.rejects(()=>handleJevTool('jev_browser_run',{tab_id:'9',goal:'read',allowed_origins:['https://mail.google.com']},callTool,config,{JEV_BROWSER_ACTOR:'claude'}),/not authorized by host/);
  await assert.rejects(()=>handleJevTool('jev_user_tabs',{},callTool,config,{JEV_BROWSER_ACTOR:'unknown'}),/actor is not authorized/);
  await assert.rejects(()=>handleJevTool('jev_user_tabs',{},callTool,{browser:{allowedActors:['claude']}},{JEV_BROWSER_ACTOR:'claude'}),/configured browser origins/);
  await assert.rejects(()=>handleJevTool('jev_user_tabs',{},callTool,{browser:{allowedOrigins:['https://x.com']}},{}),/actor is not authorized/);

  calls.length=0;
  const wrongOrigin=async(name,args)=>{
    calls.push([name,args]);
    if(name==='codex_get_url') return {content:[{type:'text',text:'https://example.com/'}]};
    return {content:[{type:'text',text:'ok'}]};
  };
  await assert.rejects(()=>handleJevTool('jev_claim_tab',{tab_id:'9'},wrongOrigin,config,{JEV_BROWSER_ACTOR:'claude'}),/not authorized by host/);
  assert.equal(calls.at(-1)[0],'codex_finalize');
  const rejectedCalls=[];
  await assert.rejects(()=>handleJevTool('jev_claim_tab',{tab_id:'9'},async name=>{
    rejectedCalls.push(name);
    return {isError:true,content:[{type:'text',text:'Tab belongs to another session; confidential detail'}]};
  },config,{JEV_BROWSER_ACTOR:'claude'}),e=>e.message.includes('tab claim failed: tab ownership')&&!e.message.includes('confidential'));
  assert.deepEqual(rejectedCalls,['codex_claim_tab'],'failed claim must not continue or finalize another owner');
}

async function testActorBrowserPolicy() {
  const config={browser:{actors:{
    codex:{allowedOrigins:['https://x.com','https://example.com'],maxSteps:30},
    shii:{allowedOrigins:['https://x.com'],maxSteps:2}
  }}};
  assert.deepEqual(resolveBrowserPolicy(config,'shii'),{allowedOrigins:['https://x.com'],deniedUrlPrefixes:[],maxSteps:2});
  assert.throws(()=>resolveBrowserPolicy(config,'unknown'),/not authorized/);
  const direct=createActorSession(transport(),config,'shii');
  await assert.rejects(()=>direct.run({goal:'read',policy:{click:true},allowedOrigins:['https://example.com']}),/origin is not authorized/);
  await assert.rejects(()=>direct.run({goal:'read',policy:{click:true},maxSteps:3}),/maxSteps is not authorized/);

  const calls=[];
  const callTool=async(name,args)=>{
    calls.push([name,args]);
    if(name==='codex_user_tabs') return {content:[{type:'text',text:JSON.stringify([
      {id:'9',url:'https://x.com/home',title:'X'},
      {id:'10',url:'https://example.com/',title:'Example'}
    ])}]};
    if(name==='codex_get_url') return {content:[{type:'text',text:'https://x.com/home'}]};
    if(name==='codex_dom_snapshot') return {content:[{type:'text',text:JSON.stringify({nodes:[{role:{value:'button'},name:{value:'Next'},backendDOMNodeId:42}]})}]};
    return {content:[{type:'text',text:'ok'}]};
  };
  assert.deepEqual(await handleJevTool('jev_user_tabs',{},callTool,config,{JEV_BROWSER_ACTOR:'shii'}),[{id:'9',url:'https://x.com/home',title:'X'}]);
  await assert.rejects(()=>handleJevTool('jev_browser_run',{tab_id:'9',goal:'read',max_steps:3},callTool,config,{JEV_BROWSER_ACTOR:'shii'}),/max_steps is not authorized/);
  const old=process.env.TYPESAFE_API_KEY; process.env.TYPESAFE_API_KEY='secret';
  const oldFetch=globalThis.fetch; globalThis.fetch=async(_url,options)=>{
    const criteria=JSON.parse(options.body).questions.next.criteria;
    const probabilities=Object.fromEntries(Object.keys(criteria).map(key=>[key,key==='DONE'?1:0]));
    return new Response(JSON.stringify({model:'jev-latest',answers:{next:{type:'choice',choice:'DONE',confidence:1,probabilities}}}),{status:200});
  };
  try {
    const out=await handleJevTool('jev_browser_run',{tab_id:'9',goal:'read',max_steps:1},callTool,config,{JEV_BROWSER_ACTOR:'shii'});
    assert.equal(out.status,'needs_verification');
  } finally { globalThis.fetch=oldFetch; if(old===undefined)delete process.env.TYPESAFE_API_KEY;else process.env.TYPESAFE_API_KEY=old; }
}

// The page moves between the two transport calls: text of a refused page must never travel under an allowed URL.
async function testReadsOneDocument() {
  const pages={open:['https://x.com/home','公開の投稿'],dm:['https://x.com/messages','秘密の相談']};
  const ax=text=>JSON.stringify({nodes:[{role:{value:'button'},name:{value:text},backendDOMNodeId:1}]});
  const read=async(script)=>{
    let at='open', step=0;
    const tab=createClaudeCodeTab({tabId:'1',callTool:async name=>{
      at=script[step++] ?? script.at(-1);
      return name==='codex_get_url' ? pages[at][0] : ax(pages[at][1]);
    }});
    return tab.getAXState();
  };
  const settled=await read(['open','dm','dm','dm','dm','dm']);
  assert.match(settled,/URL: "https:\/\/x\.com\/messages"[^]*秘密の相談/,'the text comes with its own URL, which the policy refuses');
  const back=await read(['dm','dm','open','open','open','open']);
  assert.ok(back.includes('x.com/home') && back.includes('公開の投稿') && !back.includes('秘密の相談'));
  let flips=0;
  await assert.rejects(()=>createClaudeCodeTab({tabId:'1',callTool:async name=>name==='codex_get_url' ? pages[flips++%2?'dm':'open'][0] : ax('秘密の相談')}).getAXState(),/kept changing/);
}

async function testDenylistOriginPolicy() {
  const config={browser:{actors:{shii:{allowedOrigins:['*'],maxSteps:2},listed:{allowedOrigins:['https://x.com','https://mail.google.com'],maxSteps:2}},deniedUrlPrefixes:['https://blocked.example/private']}};
  const policy=resolveBrowserPolicy(config,'shii');
  for (const url of ['https://game.example/play','https://x.com/home']) assert.equal(urlRefusal(url,policy),null,url);
  for (const url of ['https://mail.google.com/mail/u/0','https://MAIL.google.com:443/','https://user@mail.google.com/','https://x.com/messages/1','https://my-bank.example/','https://www.jibunbank.co.jp/','https://secure.chase.com/','https://shop.example/account/','https://shop.example/ja/account','https://blocked.example/private','https://blocked.example/private/a','https://blocked.example//private']) assert.equal(urlRefusal(url,policy),'denied',url);
  // Another spelling of a refused page is the same page.
  for (const url of ['https://x.com/%6dessages','https://x.com/%6Dessages/1','https://x.com/a%2f..%2fmessages','https://x.com/Messages','http://x.com/messages','http://mail.google.com/','https://www.x.com/messages','https://mobile.twitter.com/messages','https://m.twitter.com/messages','https://example.com/%61ccount/','https://gmail.com/','https://www.gmail.com/','https://outlook.office365.com/mail/','http://www.blocked.example/%70rivate',
    'https://mail.google.com:8443/','https://x.com:8443/messages','https://shop.example:8443/account','https://shop.example/zh-Hant/account','https://shop.example/zh-Hant-TW/account','https://shop.example/es-419/settings/','https://shop.example/en_US/billing','https://shop.example/fil/account','https://shop.example/account;jsessionid=1','https://x.com/messages;foo','https://blocked.example/private;v=1',
    'https://x.com/i/chat','https://x.com/i/chat/123-456','https://mobile.twitter.com/i/chat','https://myaccount.google.com/security','https://shop.example/settings/security','https://shop.example/account/security']) assert.equal(urlRefusal(url,policy),'denied',url);
  // A name that only looks alike is a different page. These must stay open.
  for (const url of ['https://blocked.example/privateers','https://blocked.example/Private','https://blocked.example/','https://x.com/messagesXYZ','https://x.com/%zz','https://game.example/100%','https://x.com/%256dessages','https://riverbank.example/','https://chase-the-flag.example/','https://purchase.example/','https://likewise.com/','https://news.example/world/security/','https://github.com/o/r/security','https://game.example/play/settings/','https://game.example/accounting','https://onedrive.live.com/',
    'https://blocked.example:8443/private','https://x.com:8443/home','https://game.example/my-game/settings/','https://game.example/fps/settings/','https://game.example/rpg/account','https://game.example/top-100/settings/','https://game.example/go-kart/settings/','https://news.example/zh-Hant/world/security/','https://game.example/account-guide',
    'https://finance.example/','https://finance.yahoo.co.jp/quote/7974.T','https://company.example/security','https://company.example/ja/security/','https://x.com/i/chatter','https://x.com/i/trending/1',
    'http://blocked.example:443/private','https://blocked.example:80/private']) assert.equal(urlRefusal(url,policy),null,url);
  // A host's own refused addresses can be asked for without the shared floor.
  assert.equal(isConfiguredDenied('https://x.com/settings/profile',policy.deniedUrlPrefixes),false);
  assert.equal(isConfiguredDenied('https://mobile.x.com/settings/profile',['https://x.com/settings']),true);
  for (const url of ['file:///etc/passwd','about:blank','not a url']) assert.equal(urlRefusal(url,policy),'not_listed',url);
  // Listing an origin neither opens others nor lifts the shared floor.
  const listed=resolveBrowserPolicy(config,'listed');
  assert.equal(urlRefusal('https://game.example/',listed),'not_listed');
  assert.equal(urlRefusal('https://mail.google.com/',listed),'denied');
  for (const bad of [['mail.google.com'],['https://'],[1],'https://a.example/']) assert.throws(()=>resolveBrowserPolicy({browser:{...config.browser,deniedUrlPrefixes:bad}},'shii'),/denied URLs/);

  const calls=[]; let current='https://game.example/play';
  const callTool=async(name,args)=>{
    calls.push([name,args]);
    if(name==='codex_user_tabs') return {content:[{type:'text',text:JSON.stringify([{id:'1',url:'https://game.example/play'},{id:'2',url:'https://mail.google.com/'},{id:'3',url:'chrome://settings'}])}]};
    if(name==='codex_get_url') return {content:[{type:'text',text:current}]};
    return {content:[{type:'text',text:'ok'}]};
  };
  const env={JEV_BROWSER_ACTOR:'shii'};
  assert.deepEqual((await handleJevTool('jev_user_tabs',{},callTool,config,env)).map(tab=>tab.id),['1']);
  await handleJevTool('jev_claim_tab',{tab_id:'1'},callTool,config,env);
  current='https://mail.google.com/mail/u/0';
  await assert.rejects(()=>handleJevTool('jev_claim_tab',{tab_id:'2'},callTool,config,env),/not authorized/);
  const before=calls.length;
  await assert.rejects(()=>handleJevTool('jev_browser_run',{tab_id:'1',goal:'go',controls:[{op:'navigate',url:'https://mail.google.com/'}]},callTool,config,env),/denied by host/);
  assert.equal(calls.length,before,'a denied navigation never reaches the browser');
  for (const where of ['https://mail.google.com/mail','https://shop.example/billing']) await assert.rejects(()=>run(transport([state(where)]),{goal:'read',policy:{click:true},provider:'typesafe',...policy}),/denied URL/);

  const launchEnv={...env,XI_ID_BROWSER_CHROME:'chrome.exe',XI_ID_BROWSER_PROFILE:'P'};
  await assert.rejects(()=>handleJevTool('jev_browser_open',{},callTool,config,launchEnv),/url must be/,'"*" alone has no home page to guess');
}

// "*" is the public web. This machine and its home network open only at the exact origins a host named.
async function testHomeNetwork() {
  const config={browser:{actors:{shii:{allowedOrigins:['*','http://127.0.0.1:8766'],maxSteps:2},listed:{allowedOrigins:['http://192.168.1.20'],maxSteps:2}}}};
  const policy=resolveBrowserPolicy(config,'shii');
  for (const url of ['http://127.0.0.1:8766/','http://127.0.0.1:8766/health','http://2130706433:8766/','https://game.example/','http://8.8.8.8/','http://100.63.255.255/','http://100.128.0.1/','http://172.15.0.1/','http://172.32.0.1/','http://192.169.0.1/','http://223.255.255.255/','http://[2606:4700::1111]/','https://local.example/','https://home.example/','https://setup.example/','https://thelocal.example/','https://mylan.com/','https://10.example/'])
    assert.equal(urlRefusal(url,policy),null,url);
  const home=['http://127.0.0.1/','http://127.0.0.1:8767/','https://127.0.0.1:8766/','http://localhost:8766/','http://LOCALHOST./','http://127.1:11434/','http://0x7f.1/','http://2130706433/','http://0.0.0.0/','http://10.0.0.1/','http://100.64.0.1/','http://100.127.255.254/','http://169.254.169.254/','http://172.16.0.1/','http://172.31.255.255/','http://192.168.1.1/','http://192.168.1.1:8080/login','http://user@192.168.1.1/','http://255.255.255.255/',
    'http://[::]/','http://[::1]/','http://[::ffff:192.168.1.1]/','http://[fd00::1]/','http://[fe80::1]/','http://router/','http://router.local/','http://nas.lan/','http://ntt.setup/','http://box.home.arpa/','http://game.localhost/','https://pc.tail1234.ts.net/','https://pc.tail1234.ts.net./'];
  for (const url of home) assert.equal(urlRefusal(url,policy),'denied',url);
  // Naming an origin without "*" works as before.
  const listed=resolveBrowserPolicy(config,'listed');
  assert.equal(urlRefusal('http://192.168.1.20/',listed),null);
  assert.equal(urlRefusal('http://192.168.1.1/',listed),'not_listed');

  // Neither entry lets the caller name a home address its host did not.
  const env={JEV_BROWSER_ACTOR:'shii'}, none=async()=>assert.fail('the browser must not be reached');
  const direct=createActorSession(transport(),config,'shii');
  for (const origin of ['http://192.168.1.1','http://localhost:8766','not an origin']) {
    await assert.rejects(()=>direct.run({goal:'read',policy:{click:true},allowedOrigins:[origin]}),/origin is not authorized/);
    await assert.rejects(()=>handleJevTool('jev_browser_run',{tab_id:'1',goal:'read',allowed_origins:[origin]},none,config,env),/origin is not authorized/);
  }
  await assert.rejects(()=>handleJevTool('jev_browser_run',{tab_id:'1',goal:'go',controls:[{op:'navigate',url:'http://192.168.1.1/'}]},none,config,env),/not authorized by host/);
  await assert.rejects(()=>run(transport([state('http://192.168.1.1/')]),{goal:'read',policy:{click:true},provider:'typesafe',...policy}),/left authorized origins/);
  for (const origins of [['*'],['https://game.example'],['http://127.0.0.1:8766']]) assert.ok(canNarrowTo(origins,policy.allowedOrigins));
  assert.ok(!canNarrowTo(['*'],listed.allowedOrigins));
  for (const origin of ['http://192.168.1.20/','HTTP://192.168.1.20','http://192.168.1.20:80']) assert.ok(!canNarrowTo([origin],listed.allowedOrigins),origin);
  for (const [address,home] of [['192.168.1.1',true],['::1',true],['::ffff:10.0.0.1',true],['fe80::1%eth0',true],['not an address',false],['8.8.8.8',false],['2606:4700::1111',false]]) assert.equal(isHomeAddress(address),home,address);
}

async function testDynamicPageScroll() {
  const old = process.env.TYPESAFE_API_KEY; process.env.TYPESAFE_API_KEY='secret'; const oldFetch=globalThis.fetch; globalThis.fetch=async()=>response('a0');
  try {
    const first=`${state()}\nDynamic item A`;
    const refreshed=`${state()}\nDynamic item B`;
    const t=transport([first,refreshed,refreshed]);
    const out=await run(t,{goal:'scroll once',controls:[{op:'scroll',direction:'down'}],provider:'typesafe',allowedOrigins:['https://chatgpt.com'],maxSteps:1});
    assert.equal(out.history[0].executed,true);
    assert.deepEqual(t.calls,[['pressKey',null,'PageDown']]);
  } finally { globalThis.fetch=oldFetch; if(old===undefined)delete process.env.TYPESAFE_API_KEY;else process.env.TYPESAFE_API_KEY=old; }
}

async function testClaudeFinalizesRun() {
  const old=process.env.TYPESAFE_API_KEY; process.env.TYPESAFE_API_KEY='secret';
  const oldFetch=globalThis.fetch; globalThis.fetch=async()=>response();
  const calls=[];
  const callTool=async(name,args)=>{
    calls.push([name,args]);
    if(name==='codex_get_url') return {content:[{type:'text',text:'https://x.com/home'}]};
    if(name==='codex_dom_snapshot') return {content:[{type:'text',text:JSON.stringify({nodes:[]})}]};
    return {content:[{type:'text',text:'ok'}]};
  };
  try {
    await handleJevTool('jev_browser_run',{tab_id:'9',goal:'stop',allowed_origins:['https://x.com'],max_steps:1},callTool,{browser:{allowedOrigins:['https://x.com'],allowedActors:['claude']}},{JEV_BROWSER_ACTOR:'claude'});
    assert.equal(calls.at(-1)[0],'codex_finalize');
  } finally { globalThis.fetch=oldFetch; if(old===undefined)delete process.env.TYPESAFE_API_KEY;else process.env.TYPESAFE_API_KEY=old; }
}

async function testWindowsProfilePaths() {
  const env={PROGRAMFILES:'C:\\Program Files',LOCALAPPDATA:'C:\\Users\\me\\AppData\\Local'};
  assert.equal(chromeCandidates(env)[0],join(env.PROGRAMFILES,'Google','Chrome','Application','chrome.exe'));
  assert.equal(profileDirectory(env),join(env.LOCALAPPDATA,'JevBrowser','User Data'));
  assert.equal(profileDirectory({...env,JEV_BROWSER_PROFILE_DIR:'D:\\Browser'}),'D:\\Browser');
}

async function testClaudePipeRecovery() {
  const healthy='codex-browser-use\\13dec2d3-c5bb-44c8-b2c1-5f73825c7d5e';
  const args=browserBridgeArgs('bridge.exe',()=>({
    status:0,
    stdout:JSON.stringify({pipes:[
      {name:'codex-browser-use-deadbeef-dead-beef-dead-beefdeadbeef',connected:false,latency_ms:null},
      {name:healthy,connected:true,latency_ms:2}
    ]})
  }));
  assert.deepEqual(args,['--mode','mcp','--profile','basic','--pipe',healthy]);
  assert.deepEqual(browserBridgeArgs('bridge.exe',()=>({status:1,stdout:''})),['--mode','mcp','--profile','basic']);
  assert.deepEqual(browserBridgeArgs('bridge.exe',()=>({status:0,stdout:'not json'})),['--mode','mcp','--profile','basic']);
}

for (const [name, fn] of [['denylist origin policy',testDenylistOriginPolicy],['home network',testHomeNetwork],['one document per read',testReadsOneDocument],['shared loop',testSharedLoop],['stale state',testStaleState],['dynamic page scroll',testDynamicPageScroll],['page scroll contract',testPageScrollContract],['large snapshot',testLargeSnapshotCompaction],['bounds',testBounds],['credentials',testCredentials],['claude boundary',testClaudeBoundary],['navigation control',testNavigationControl],['localized consequential discovery',testLocalizedConsequentialDiscovery],['authentication and messaging controls',testAuthenticationAndMessagingControls],['claude request timeout',testClaudeRequestTimeout],['host browser policy',testHostBrowserPolicy],['actor browser policy',testActorBrowserPolicy],['claude finalizes run',testClaudeFinalizesRun],['windows profile paths',testWindowsProfilePaths],['claude pipe recovery',testClaudePipeRecovery]]) {
  await fn(); console.log(`PASS ${name}`);
}
