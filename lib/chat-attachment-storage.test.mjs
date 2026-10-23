import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, readdir, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createJiti } from "jiti";
const jiti = createJiti(import.meta.url);
const { storeChatAttachments, validateChatUpload } = await jiti.import("./chat-attachment-storage.ts");

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), "pi-web-attachments-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const workspace = join(root, "workspace");
  const outside = join(root, "outside");
  await mkdir(workspace); await mkdir(outside);
  return { root, workspace, outside, policy: { mode: "workspace-write", projectRoot: workspace, network: false } };
}

test("uploads are isolated, preserve bytes and never overwrite same-name originals", async (t) => {
  const f = await fixture(t);
  const first = await storeChatAttachments(f.workspace, [new File(["original"], "input.docx")], f.policy);
  const second = await storeChatAttachments(f.workspace, [new File(["second"], "input.docx")], f.policy);
  assert.notEqual(first[0].path, second[0].path);
  assert.equal(await readFile(first[0].path, "utf8"), "original");
  assert.equal(await readFile(second[0].path, "utf8"), "second");
  assert.equal(first[0].name, "input.docx");
  assert.equal(first[0].size, 8);
});

test("read-only and outside-workspace uploads fail before creating attachment directories", async (t) => {
  const f = await fixture(t);
  const files = [new File(["data"], "report.pdf")];
  await assert.rejects(storeChatAttachments(f.workspace, files, { ...f.policy, mode: "read-only" }), /Sandbox denied write/);
  await assert.rejects(storeChatAttachments(f.outside, files, f.policy), /Sandbox denied write/);
  await assert.rejects(storeChatAttachments(f.outside, files, { ...f.policy, mode: "off" }), /Sandbox denied write/);
  assert.deepEqual(await readdir(f.workspace), []);
  assert.deepEqual(await readdir(f.outside), []);
});

test("symlink upload roots cannot redirect bytes outside the workspace", async (t) => {
  const f = await fixture(t);
  await symlink(f.outside, join(f.workspace, ".my-pi"), process.platform === "win32" ? "junction" : "dir");
  await assert.rejects(storeChatAttachments(f.workspace, [new File(["secret"], "report.pdf")], f.policy));
  assert.deepEqual(await readdir(f.outside), []);
});

test("validation rejects traversal, duplicate names, excess counts and per-file/total limits", () => {
  const file = (name, size = 1) => ({ name, size });
  for (const files of [[], [file("../x")], [file("a\\b")], [file("bad\nname")], [file("a"), file("a")], Array.from({ length: 11 }, (_, i) => file(String(i)))]) assert.throws(() => validateChatUpload(files));
  assert.throws(() => validateChatUpload([file("large.pdf", 25 * 1024 * 1024 + 1)]), /25 MB/);
  assert.throws(() => validateChatUpload(Array.from({ length: 5 }, (_, i) => file(`${i}.xlsx`, 25 * 1024 * 1024))), /100 MB/);
  assert.doesNotThrow(() => validateChatUpload([file("财务报告.xlsx", 0)]));
});

test("partial failures roll back only the current batch", async (t) => {
  const f = await fixture(t);
  const preserved = await storeChatAttachments(f.workspace, [new File(["keep"], "keep.pdf")], f.policy);
  const broken = { name: "broken.pdf", size: 1, type: "application/pdf", async arrayBuffer() { throw new Error("read failed"); } };
  await assert.rejects(storeChatAttachments(f.workspace, [new File(["temporary"], "first.pdf"), broken], f.policy), /read failed/);
  assert.equal(await readFile(preserved[0].path, "utf8"), "keep");
  assert.equal((await readdir(join(f.workspace, ".my-pi/attachments"))).length, 1);
});
