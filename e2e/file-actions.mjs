import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import {createWriteStream} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {createServer} from 'node:net';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';
import {chromium} from 'playwright';

// Disposable source checkout test. Never opens actual native apps or uses inference.
const root=path.resolve(import.meta.dirname,'..');
const temp=await mkdtemp(path.join(tmpdir(),'pi-file-actions-'));
const workspace=path.join(temp,'workspace'),sessions=path.join(temp,'agent/sessions/fixture');
const artifacts=path.join(root,'test-results/file-actions');
await mkdir(workspace,{recursive:true});await mkdir(sessions,{recursive:true});await mkdir(artifacts,{recursive:true});
const id=randomUUID(),now=new Date().toISOString();
const files=['page.html','budget.xlsx','notes.txt','picture.png'];
await writeFile(path.join(workspace,'page.html'),'<!doctype html><title>HTML sample</title><p>Existing HTML preview</p>');
await writeFile(path.join(workspace,'budget.xlsx'),'PK regression fixture; never decoded as UTF-8');
await writeFile(path.join(workspace,'notes.txt'),'Internal text preview sample');
await writeFile(path.join(workspace,'picture.png'),Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=','base64'));
const entries=[
 {type:'session',version:3,id,cwd:workspace,timestamp:now},
 {type:'custom',id:'policy',parentId:null,timestamp:now,customType:'pi-web:sandbox',data:{version:1,override:'read-only',effective:{mode:'read-only',projectRoot:workspace,network:false}}},
 {type:'custom',id:'project',parentId:'policy',timestamp:now,customType:'my-pi:project-membership',data:{version:1,projectId:null}},
 {type:'message',id:'user',parentId:'project',timestamp:now,message:{role:'user',content:'File action regression samples',timestamp:Date.now()}},
 {type:'message',id:'answer',parentId:'user',timestamp:now,message:{role:'assistant',content:[{type:'text',text:'# File action samples\n\n'+files.map(name=>`[${name}](<${path.join(workspace,name)}>)`).join('\n\n')}],provider:'fixture',model:'fixture',api:'openai-responses',stopReason:'stop',usage:{input:0,output:0,cacheRead:0,cacheWrite:0,totalTokens:0,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}},timestamp:Date.now()}},
];
await writeFile(path.join(sessions,`${now.replace(/[:.]/g,'-')}_${id}.jsonl`),entries.map(x=>JSON.stringify(x)).join('\n')+'\n');
const probe=createServer();probe.listen(0,'127.0.0.1');await once(probe,'listening');const port=probe.address().port;await new Promise(r=>probe.close(r));const base=`http://127.0.0.1:${port}`;
const log=createWriteStream(path.join(artifacts,'server.log'));
const server=spawn(process.execPath,[path.join(root,'node_modules/next/dist/bin/next'),'dev','-H','127.0.0.1','-p',String(port)],{cwd:root,stdio:['ignore','pipe','pipe'],env:{...process.env,PI_CODING_AGENT_DIR:path.join(temp,'agent'),PI_WEB_PASSWORD:'',PI_WEB_HOSTNAME:'127.0.0.1',PI_WEB_LOCAL_FILE_ACTIONS:'1',NEXT_TELEMETRY_DISABLED:'1'}});
server.stdout.pipe(log);server.stderr.pipe(log);const exited=once(server,'exit');
let browser;
try{
 const deadline=Date.now()+120000;
 while(true){assert.equal(server.exitCode,null,'Source dev server exited; see server.log');const response=await fetch(base+'/api/local-file-actions').catch(()=>null);if(response?.ok){assert.equal((await response.json()).available,true);break;}assert.ok(Date.now()<deadline,'Server startup timeout');await delay(300);}
 const post=(body,headers={})=>fetch(base+'/api/local-file-actions',{method:'POST',headers:{'content-type':'application/json',origin:base,...headers},body:JSON.stringify(body)});
 assert.equal((await post({filePath:path.join(temp,'outside.pdf'),sessionId:id,action:'reveal'})).status,403);
 assert.equal((await post({filePath:path.join(workspace,'page.html'),sessionId:id,action:'open'})).status,400);
 assert.equal((await post({filePath:path.join(workspace,'page.html'),sessionId:id,action:'reveal'},{origin:'null'})).status,403);
 assert.equal((await fetch(base+'/api/local-file-actions',{headers:{'x-forwarded-for':'203.0.113.1'}}).then(r=>r.json())).available,false);
 browser=await chromium.launch();const context=await browser.newContext({viewport:{width:1440,height:1000},locale:'en-US',permissions:['clipboard-read','clipboard-write']});const page=await context.newPage();page.setDefaultTimeout(30000);page.setDefaultNavigationTimeout(90000);
 const reveals=[],errors=[];let failNext=false;
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/api/local-file-actions',async route=>{
  if(route.request().method()!=='POST')return route.continue();
  const body=route.request().postDataJSON();assert.equal(body.action,'reveal');reveals.push(body);
  if(failNext){failNext=false;return route.fulfill({status:502,contentType:'application/json',body:'{"code":"launch_failed"}'});}
  return route.fulfill({status:200,contentType:'application/json',body:'{"success":true}'});
 });
 await page.goto(`${base}/?session=${id}`,{waitUntil:'domcontentloaded'});await page.getByRole('heading',{name:'File action samples',exact:true}).waitFor();assert.equal(reveals.length,0);
 await page.getByRole('link',{name:'budget.xlsx',exact:true}).click();const view=page.getByTestId('spreadsheet-download-view');await view.waitFor();assert.equal(reveals.length,0,'File clicks must not launch external apps');
 await view.getByRole('button',{name:'Copy file path',exact:true}).click();assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),path.join(workspace,'budget.xlsx'));
 const reveal=view.getByRole('button',{name:/Show in/});await reveal.waitFor();await page.waitForFunction(()=>!!document.querySelector('[data-testid="spreadsheet-download-view"] button:not(:disabled)[aria-label^="Show in"]'));await reveal.click();await delay(100);assert.deepEqual(reveals.at(-1),{filePath:path.join(workspace,'budget.xlsx'),sessionId:id,action:'reveal'});
 failNext=true;await reveal.click();await view.getByRole('status').filter({hasText:'File-manager reveal is unavailable'}).waitFor();assert.equal(await view.getByRole('alert').count(),0,'Unsupported reveal should be gentle feedback, not an error overlay');
 const downloaded=page.waitForEvent('download');await view.getByRole('link',{name:'Download file',exact:true}).click();const download=await downloaded;assert.deepEqual(await readFile(await download.path()),await readFile(path.join(workspace,'budget.xlsx')));
 const before=reveals.length;await page.getByRole('link',{name:'notes.txt',exact:true}).click();await page.getByText('Internal text preview sample',{exact:true}).waitFor();
 await page.getByRole('link',{name:'page.html',exact:true}).click();await page.frameLocator('iframe').getByText('Existing HTML preview').waitFor();
 await page.getByRole('tab',{name:'budget.xlsx',exact:true}).click();assert.equal(reveals.length,before,'Tab switches must not launch file managers');
 assert.deepEqual(errors,[]);await page.screenshot({path:path.join(artifacts,'desktop.png')});
 const mobile=await browser.newPage({viewport:{width:390,height:844},isMobile:true,userAgent:'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile',locale:'en-US'});
 let mobileNative=0;await mobile.route('**/api/local-file-actions',async route=>{if(route.request().method()==='POST')mobileNative++;await route.abort();});
 await mobile.goto(`${base}/?session=${id}`,{waitUntil:'domcontentloaded'});await mobile.getByRole('link',{name:'budget.xlsx',exact:true}).click();const mobileView=mobile.getByTestId('spreadsheet-download-view');await mobileView.waitFor();
 await mobile.evaluate(()=>{navigator.clipboard.writeText=async text=>{window.copiedPath=text;};});await mobileView.getByRole('button',{name:'Copy file path',exact:true}).click();assert.equal(await mobile.evaluate(()=>window.copiedPath),path.join(workspace,'budget.xlsx'));
 assert.equal(await mobileView.locator('button:disabled').count(),1);assert.equal(mobileNative,0);await mobile.screenshot({path:path.join(artifacts,'mobile.png')});
 console.log('PASS: path copying on desktop/mobile, reveal-only actions, gentle reveal fallback, preserved HTML/text/spreadsheet views, byte-exact download, no automatic launch. Native file managers mocked.');
}catch(error){console.error(error);process.exitCode=1;}finally{await browser?.close();server.kill('SIGTERM');await Promise.race([exited,delay(10000)]);if(server.exitCode===null)server.kill('SIGKILL');log.end();await rm(temp,{recursive:true,force:true});}
