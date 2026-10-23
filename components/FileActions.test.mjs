import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {createJiti} from 'jiti';
import fs from 'node:fs/promises';
const jiti=createJiti(import.meta.url,{jsx:{runtime:'automatic'},tsconfigPaths:true});
const {FileActions}=await jiti.import('./FileActions.tsx');
const {I18nProvider}=await jiti.import('@/hooks/useI18n');
const {isLocalDesktop}=await jiti.import('../lib/local-file-client.ts');
const render=props=>renderToStaticMarkup(React.createElement(I18nProvider,null,React.createElement(FileActions,props)));

test('remote artifacts can copy the real path and download, but cannot reveal local files',()=>{
 const html=render({filePath:'/work/预算 #1.xlsx',sessionId:'ssh:origin:session'});
 assert.match(html,/<button[^>]*aria-label="Copy file path"[^>]*>/);
 assert.doesNotMatch(html,/<button[^>]*aria-label="Copy file path"[^>]*disabled/);
 assert.equal((html.match(/<button[^>]*disabled=""/g)??[]).length,1);
 assert.match(html,/type=download&amp;sessionId=ssh%3Aorigin%3Asession/);
 assert.match(html,/download="预算 #1.xlsx"/);
 assert.doesNotMatch(html,/Open externally|Open in browser/);
});
test('local desktop eligibility excludes LAN, remote sites, and mobile user agents',()=>{
 assert.equal(isLocalDesktop({hostname:'localhost'},'Macintosh'),true);
 assert.equal(isLocalDesktop({hostname:'127.0.0.1'},'Windows NT'),true);
 for(const hostname of ['192.168.1.2','remote.test','localhost.evil'])assert.equal(isLocalDesktop({hostname},'Macintosh'),false);
 for(const ua of ['iPhone','iPad','Android','Macintosh Mobile'])assert.equal(isLocalDesktop({hostname:'localhost'},ua),false);
});
test('file clicks no longer launch applications and existing previews remain',async()=>{
 const source=await fs.readFile(new URL('./AppShell.tsx',import.meta.url),'utf8');
 assert.ok(!source.includes('requestLocalFileAction'));
 assert.ok(!source.includes('getFileOpenTarget'));
 const viewer=await fs.readFile(new URL('./FileViewer.tsx',import.meta.url),'utf8');
 assert.match(viewer,/srcDoc=\{content\}/);
 assert.match(viewer,/<DocumentViewer/);
 assert.ok(!viewer.includes('ExternalFileViewer'));
});
