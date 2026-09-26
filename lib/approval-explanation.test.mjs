import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const {
  parseApprovalExplanation,
  sanitizeApprovalInput,
} = await createJiti(import.meta.url).import("./approval-explanation.ts");

test("redacts secret fields and command-line credentials before explanation", () => {
  assert.deepEqual(sanitizeApprovalInput({
    command: "API_KEY=abc123 curl 'https://example.test/?token=secret' -H 'Authorization: Bearer xyz'",
    password: "hidden",
    nested: { accessToken: "also-hidden", path: "/tmp/result" },
  }), {
    command: "API_KEY=[REDACTED] curl 'https://example.test/?token=[REDACTED]' -H 'Authorization: Bearer [REDACTED]'",
    password: "[REDACTED]",
    nested: { accessToken: "[REDACTED]", path: "/tmp/result" },
  });
});

test("parses a strict structured approval explanation", () => {
  assert.deepEqual(parseApprovalExplanation(`\`\`\`json
{"title":"清理缓存","summary":"删除旧构建缓存。","impact":"源代码不会被修改。","targets":[".next 缓存目录"],"reversibility":"缓存可重新生成。","riskNote":"该操作会删除文件。","reversible":"yes"}
\`\`\``), {
    title: "清理缓存",
    summary: "删除旧构建缓存。",
    impact: "源代码不会被修改。",
    targets: [".next 缓存目录"],
    reversibility: "缓存可重新生成。",
    riskNote: "该操作会删除文件。",
    reversible: "yes",
  });
});

test("rejects incomplete explanation output", () => {
  assert.throws(() => parseApprovalExplanation('{"title":"Delete"}'), /invalid approval explanation/);
});
