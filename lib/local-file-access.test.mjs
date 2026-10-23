import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import ts from 'typescript';
import {createJiti} from 'jiti';
const jiti=createJiti(import.meta.url);
const {samePath}=await jiti.import('./paths.ts');
const {isPathWithinRoots,isExistingPathWithinRoots}=await jiti.import('./path-security.ts');
const {assertCanReadPath}=await jiti.import('./sandbox/path-policy.ts');
const source=await fs.readFile(new URL('./local-file-access.ts',import.meta.url),'utf8');
const tree=ts.createSourceFile('access.ts',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TS);
const body=tree.statements.filter(n=>!ts.isImportDeclaration(n)).map(n=>n.getText(tree).replace(/^export\s+/, '')).join('\n');
const code=ts.transpileModule(body,{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
function harness(root,options={}){
 const bindings={fs,samePath,isFilePathAllowed:isPathWithinRoots,isExistingFilePathAllowed:isExistingPathWithinRoots,getAllowedFileRoots:async()=>new Set([root]),isFilePathReferencedBySession:async p=>options.references?.includes(p)??false,resolveRequestSandboxPolicy:async({sessionId})=>{if(sessionId==='wrong-chat')throw Error('Wrong workspace');return {mode:options.mode??'read-only',projectRoot:root,network:false};},assertCanReadPath};
 return new Function(...Object.keys(bindings),`${code}\nreturn authorizeLocalFileAction`)(...Object.values(bindings));
}
test('file reveal reuses roots, session policy and realpath checks',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'pi-file-access-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const work=path.join(root,'work');await fs.mkdir(work);await fs.writeFile(path.join(work,'report.pdf'),'sample');await fs.writeFile(path.join(root,'secret.pdf'),'secret');
 const auth=harness(work);
 assert.equal(await auth(path.join(work,'report.pdf'),'chat'),await fs.realpath(path.join(work,'report.pdf')));
 await assert.rejects(auth(path.join(root,'secret.pdf'),'chat'),/Access denied/);
 await assert.rejects(auth(path.join(work,'report.pdf'),'wrong-chat'),/Wrong workspace/);
 await assert.rejects(auth(work,'chat'),/Not a regular file/);
 await assert.rejects(auth(path.join(work,'missing.pdf'),'chat'));
 await fs.symlink(path.join(root,'secret.pdf'),path.join(work,'alias.pdf'));
 await assert.rejects(auth(path.join(work,'alias.pdf'),'chat'));
 await fs.writeFile(path.join(work,'run.sh'),'echo no');await fs.symlink(path.join(work,'run.sh'),path.join(work,'fake.pdf'));
 assert.equal(await auth(path.join(work,'fake.pdf'),'chat'),await fs.realpath(path.join(work,'run.sh')));
});
test('an out-of-root reference cannot lend permission to another symlink target',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'pi-file-reference-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));const work=path.join(root,'work');await fs.mkdir(work);
 const target=path.join(root,'private.pdf'),alias=path.join(root,'ref.pdf');await fs.writeFile(target,'private');await fs.symlink(target,alias);
 const auth=harness(work,{mode:'off',references:[alias]});await assert.rejects(auth(alias,'chat'),/Access denied/);
});
