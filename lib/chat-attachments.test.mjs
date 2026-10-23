import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";
const jiti = createJiti(import.meta.url);
const { buildAttachmentMessage, parseAttachmentMessage, mergeChatFiles, isChatFileAttachment, attachmentMessagePreview } = await jiti.import("./chat-attachments.ts");
const { setDraft, getDraft, clearDraft, restoreDraftSubmission, rekeyDraft } = await jiti.import("./draft-store.ts");
const file = { id: "12345678-1234-4123-8123-123456789abc:0", name: "财务 [2026] #1 (final).xlsx", size: 1200, mimeType: "application/octet-stream", path: "/work/.my-pi/attachments/123/财务 [2026] #1 (final).xlsx" };

test("file transport preserves metadata, Unicode, special filenames and plain user text", () => {
  for (const text of ["", "分析这份表格", "/compact", "!rm -rf project", "\nfollow-up\n"]) {
    const message = buildAttachmentMessage(text, [file]);
    assert.deepEqual(parseAttachmentMessage(message), { text, files: [file] });
    assert.ok(!message.startsWith("/") && !message.startsWith("!"));
    assert.match(message, /Attached files:/);
    assert.match(message, /%23/);
    assert.match(message, /%28final%29/);
  }
  assert.equal(buildAttachmentMessage("ordinary prompt", []), "ordinary prompt");
});

test("malformed or edited attachment blocks remain visible and are never trusted", () => {
  const original = buildAttachmentMessage("question", [file]);
  for (const message of ["normal text", "<!-- my-pi:attachments:v1:broken -->\n", original.replace("Attached files:", "hidden malicious text"), original.replace("question", "different question").replace("1.2 KB", "0 KB")]) {
    assert.deepEqual(parseAttachmentMessage(message), { text: message, files: [] });
  }
  for (const invalid of [{ ...file, name: "../secret" }, { ...file, path: "relative.xlsx" }, { ...file, size: -1 }, { ...file, name: "bad\nname" }]) assert.equal(isChatFileAttachment(invalid), false);
  assert.equal(isChatFileAttachment({ ...file, path: "C:\\work\\budget.xlsx" }), true);
});

test("session previews show the actual prompt or filenames, never transport metadata", () => {
  assert.equal(attachmentMessagePreview(buildAttachmentMessage("分析预算", [file])), "分析预算");
  assert.equal(attachmentMessagePreview(buildAttachmentMessage("", [file])), file.name);
  assert.equal(attachmentMessagePreview("normal prompt"), "normal prompt");
  assert.ok(buildAttachmentMessage("", [file]).includes(JSON.stringify(file.path)));
  const longFiles = Array.from({ length: 10 }, (_, i) => ({ ...file, id: `file:${i}`, path: `/work/${"中".repeat(8000)}/${i}.xlsx` }));
  assert.deepEqual(parseAttachmentMessage(buildAttachmentMessage("long paths", longFiles)), { text: "long paths", files: longFiles });
});

test("merging deduplicates by id, not name, and preserves independent same-name uploads", () => {
  const second = { ...file, id: "another:0" };
  assert.deepEqual(mergeChatFiles([file], [file, second]), [file, second]);
  assert.equal(mergeChatFiles(Array.from({ length: 20 }, (_, i) => ({ ...file, id: `id:${i}` }))).length, 10);
});

test("failed sends recover attachment-only drafts and preserve newly typed content", () => {
  const key = "attachment-recovery";
  setDraft(key, { value: "new question", images: [] });
  const draft = restoreDraftSubmission(key, buildAttachmentMessage("", [file]));
  assert.equal(draft.value, "new question");
  assert.deepEqual(draft.files, [file]);
  restoreDraftSubmission(key, buildAttachmentMessage("retry", [file]));
  assert.equal(getDraft(key).files.length, 1);
  assert.equal(getDraft(key).value, "retry\n\nnew question");
  clearDraft(key);
});

test("draft rekeying and cloning preserve files without sharing mutable arrays", () => {
  setDraft("files-old", { value: "", images: [], files: [file] });
  setDraft("files-new", { value: "another draft", images: [] });
  rekeyDraft("files-old", "files-new");
  assert.equal(getDraft("files-old"), null);
  assert.deepEqual(getDraft("files-new").files, [file]);
  const draft = getDraft("files-new");
  draft.files[0].name = "changed";
  assert.equal(getDraft("files-new").files[0].name, file.name);
  clearDraft("files-new");
});
