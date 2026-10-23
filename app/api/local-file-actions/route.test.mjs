import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createRequire} from 'node:module';
import ts from 'typescript';
const {NextResponse}=createRequire(import.meta.url)('next/server');
const source=await fs.readFile(new URL('./route.ts',import.meta.url),'utf8');
const tree=ts.createSourceFile('route.ts',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TS);
const body=tree.statements.filter(n=>!ts.isImportDeclaration(n)).map(n=>n.getText(tree).replace(/^export\s+/, '')).join('\n');
const code=ts.transpileModule(body,{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
const sessionId='12345678-1234-4123-8123-123456789abc';
const makeRequest=(body,headers={})=>new Request('http://localhost:30141/api/local-file-actions',{method:'POST',headers:{host:'localhost:30141',origin:'http://localhost:30141','content-type':'application/json',...headers},body:typeof body==='string'?body:JSON.stringify(body)});
function harness(overrides={}){
 const authorized=[],launches=[];
 const bindings={NextResponse,path,
  localFileCapability:()=>({available:true,platform:'darwin'}),
  isLocalFileMutationAllowed:()=>true,
  buildLocalFileCommand:()=>({command:'mock',args:[]}),
  isValidSessionId:v=>typeof v==='string'&&/^[0-9a-f-]{36}$/.test(v),
  authorizeLocalFileAction:async(...args)=>{authorized.push(args);return '/resolved/file.pdf';},
  performLocalFileAction:async(...args)=>{launches.push(args);},...overrides};
 return {...new Function(...Object.keys(bindings),`${code}\nreturn {GET,POST}`)(...Object.values(bindings)),authorized,launches};
}
const valid={sessionId,filePath:'/work/file.pdf',action:'reveal'};

test('GET capabilities never authorize or launch files',async()=>{
 const h=harness();const response=await h.GET(new Request('http://localhost/api/local-file-actions'));assert.equal(response.status,200);assert.deepEqual(h.launches,[]);assert.deepEqual(h.authorized,[]);assert.equal(response.headers.get('cache-control'),'no-store');
});
test('POST authorizes the exact source Chat and launches only the resolved path',async()=>{
 const h=harness();assert.equal((await h.POST(makeRequest(valid))).status,200);
 assert.deepEqual(h.authorized,[[valid.filePath,sessionId]]);assert.deepEqual(h.launches,[['/resolved/file.pdf','reveal']]);
});
test('untrusted, unavailable and remote requests never reach native side effects',async()=>{
 for(const overrides of [{isLocalFileMutationAllowed:()=>false},{localFileCapability:()=>({available:false})}]){
  const h=harness(overrides);assert.equal((await h.POST(makeRequest(valid))).status,403);assert.deepEqual(h.authorized,[]);assert.deepEqual(h.launches,[]);
 }
 const h=harness();assert.equal((await h.POST(makeRequest({...valid,sessionId:'ssh:origin:'+sessionId}))).status,400);assert.deepEqual(h.launches,[]);
});
test('rejects arbitrary commands, URLs, actions, missing sessions, malformed JSON and oversized bodies',async()=>{
 const h=harness();
 for(const value of [null,[],{},'{bad', {...valid,filePath:'https://example.com'}, {...valid,filePath:'relative.pdf'},{...valid,filePath:'/work/a\u0000.pdf'},{...valid,sessionId:undefined},{...valid,action:'execute'},{...valid,action:'open'},{...valid,command:'rm -rf /'}])assert.equal((await h.POST(makeRequest(value))).status,400,JSON.stringify(value));
 assert.equal((await h.POST(makeRequest(' '.repeat(17000)))).status,413);assert.deepEqual(h.authorized,[]);assert.deepEqual(h.launches,[]);
});
test('access failures and launcher errors are distinct and never leak subprocess output',async()=>{
 const denied=harness({authorizeLocalFileAction:async()=>{throw Error('secret path');}});
 const response=await denied.POST(makeRequest(valid));assert.equal(response.status,403);assert.equal((await response.json()).code,'access_denied');assert.deepEqual(denied.launches,[]);
 const failed=harness({performLocalFileAction:async()=>{throw Error('secret stderr');}});
 const failure=await failed.POST(makeRequest(valid));assert.equal(failure.status,502);const data=await failure.json();assert.equal(data.code,'launch_failed');assert.ok(!JSON.stringify(data).includes('secret'));
});
test('SSH relay explicitly blocks local-file-actions instead of launching on the server',async()=>{
 const proxy=await fs.readFile(new URL('../connections/[id]/proxy/[...path]/route.ts',import.meta.url),'utf8');assert.match(proxy,/LOCAL_ONLY_PREFIXES\s*=\s*\[[\s\S]*?"local-file-actions"/);
});
