import test from 'node:test';
import assert from 'node:assert/strict';
import {createJiti} from 'jiti';
const {fileDownloadUrl}=await createJiti(import.meta.url).import('./file-opening.ts');
test('downloads retain source-session authority and encoded file delimiters',()=>{
 const url=new URL(fileDownloadUrl('/work/财务 [1] #2?.xlsx','ssh:origin:session'),'http://test');
 assert.equal(url.searchParams.get('sessionId'),'ssh:origin:session');assert.equal(url.searchParams.get('type'),'download');
 assert.equal(decodeURIComponent(url.pathname),'/api/files/work/财务 [1] #2?.xlsx');
 assert.match(fileDownloadUrl('C:\\work\\budget.xlsx','id'),/^\/api\/files\/C%3A\/work\/budget.xlsx/);
});
