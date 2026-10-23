import test from 'node:test';
import assert from 'node:assert/strict';
import {createJiti} from 'jiti';
const {localFileCapability,isLocalFileMutationAllowed,buildLocalFileCommand,performLocalFileAction}=await createJiti(import.meta.url).import('./local-file-actions.ts');
const enabled={PI_WEB_LOCAL_FILE_ACTIONS:'1'};
const request=(headers={},url='http://localhost:30141/api/local-file-actions',method='POST')=>new Request(url,{method,headers:{host:'localhost:30141',origin:'http://localhost:30141','content-type':'application/json',...headers}});

test('reveal is opt-in and limited to local desktop requests',()=>{
 assert.equal(localFileCapability(request(),{},'darwin').available,false);
 assert.equal(localFileCapability(request(),enabled,'darwin').available,true);
 assert.equal(localFileCapability(request({'x-forwarded-for':'::ffff:127.0.0.1','x-forwarded-host':'localhost:30141','x-forwarded-proto':'http'}),enabled,'darwin').available,true);
 for(const headers of [{'user-agent':'iPhone Mobile'},{'sec-ch-ua-mobile':'?1'},{forwarded:'remote'},{'x-forwarded-for':'203.0.113.1'},{'x-forwarded-host':'remote'},{'x-my-pi-remote-proxy-rewrite':'remote'},{host:'192.168.1.2:30141'}])assert.equal(localFileCapability(request(headers),enabled,'darwin').available,false);
 assert.equal(localFileCapability(request(),{...enabled,PI_WEB_HOSTNAME:'0.0.0.0'},'darwin').available,false);
});
test('mutations reject missing/null/cross-site origin and non-JSON requests',()=>{
 assert.equal(isLocalFileMutationAllowed(request()),true);
 for(const origin of ['null','http://evil.test','http://localhost:1234'])assert.equal(isLocalFileMutationAllowed(request({origin})),false);
 const noOrigin=request();noOrigin.headers.delete('origin');assert.equal(isLocalFileMutationAllowed(noOrigin),false);
 assert.equal(isLocalFileMutationAllowed(request({'sec-fetch-site':'cross-site'})),false);
 assert.equal(isLocalFileMutationAllowed(request({'content-type':'text/plain'})),false);
 assert.equal(isLocalFileMutationAllowed(request({},undefined,'GET')),false);
});
test('macOS only reveals files; it never launches a file or a browser',()=>{
 const file='/work/中文 #1 $(touch BAD);.sh';
 assert.deepEqual(buildLocalFileCommand(file,'reveal','darwin'),{command:'/usr/bin/open',args:['-R',file]});
 assert.throws(()=>buildLocalFileCommand(file,'open','darwin'),/Invalid file action/);
 assert.throws(()=>buildLocalFileCommand('relative.pdf','reveal','darwin'));
 assert.throws(()=>buildLocalFileCommand('/work/a\u0000.pdf','reveal','darwin'));
});
test('Windows reveal treats special filenames as encoded data, never script',()=>{
 const file='C:\\work\\中文 & $(echo BAD); [1] #2.xlsx';
 const spec=buildLocalFileCommand(file,'reveal','win32');assert.match(spec.command,/\\WindowsPowerShell\\v1\.0\\powershell\.exe$/);
 const script=Buffer.from(spec.args.at(-1),'base64').toString('utf16le');assert.ok(!script.includes(file));assert.match(script,/SHOpenFolderAndSelectItems/);assert.ok(!script.includes('Start-Process'));
 const encoded=script.match(/FromBase64String\('([^']+)'\)/)[1];assert.equal(Buffer.from(encoded,'base64').toString('utf8'),file);
 for(const file of ['\\\\server\\share\\file.pdf','\\\\?\\C:\\file.pdf','C:\\work\\payload.exe:fake.pdf'])assert.throws(()=>buildLocalFileCommand(file,'reveal','win32'));
});
test('reveal launches only the file manager and exposes failures for gentle UI fallback',async()=>{
 const calls=[];await performLocalFileAction('/work/report.pdf','reveal','darwin',async(command,args)=>{calls.push({command,args});return '';});
 assert.deepEqual(calls,[{command:'/usr/bin/open',args:['-R','/work/report.pdf']}]);
 await assert.rejects(performLocalFileAction('/work/report.pdf','reveal','darwin',async()=>{throw Error('unavailable');}),/unavailable/);
 assert.deepEqual(buildLocalFileCommand('/work/report.pdf','reveal','linux'),{command:'/usr/bin/xdg-open',args:['/work']});
});
