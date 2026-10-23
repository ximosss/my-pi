import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { Script } from "node:vm";
import { load } from "js-yaml";
import { resolveLocalFileHref } from "./file-links.ts";

const root = new URL("../skills/visualize/", import.meta.url);
const read = (path) => readFile(new URL(path, root), "utf8");

test("visualize is a standard skill with no Codex runtime contract", async () => {
  const skill = await read("SKILL.md");
  const frontmatter = /^---\n([\s\S]*?)\n---\n/.exec(skill);
  assert.ok(frontmatter);
  const metadata = load(frontmatter[1]);
  assert.equal(metadata.name, "visualize");
  assert.ok(metadata.description.length > 0 && metadata.description.length <= 1024);
  assert.equal(metadata.license, "MIT");
  assert.match(skill, /Markdown image/);
  assert.match(skill, /external browser/);
  assert.doesNotMatch(skill, /visualize/);
  for (const relative of ["templates/static-chart.svg", "templates/interactive.html"]) {
    assert.ok((await read(relative)).length > 0);
  }
});

test("standalone HTML is offline, has a CSP, and contains valid JavaScript", async () => {
  const html = await read("templates/interactive.html");
  assert.match(html, /^<!doctype html>/i);
  assert.match(html, /http-equiv="Content-Security-Policy"/);
  assert.match(html, /connect-src 'none'/);
  assert.match(html, /frame-src 'none'/);
  assert.match(html, /object-src 'none'/);
  assert.doesNotMatch(html, /\b(?:src|href)\s*=\s*["'](?:https?:|\/\/)/i);
  assert.doesNotMatch(html, /\b(?:fetch|XMLHttpRequest|WebSocket|import)\s*\(|window\.openai|\bTweak\b/);
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.equal(scripts.length, 1);
  for (const [, source] of scripts) new Script(source);
  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((match) => match[1]);
  assert.equal(new Set(ids).size, ids.length);
  for (const [, id] of html.matchAll(/getElementById\('([^']+)'\)/g)) {
    assert.ok(ids.includes(id), `missing element: ${id}`);
  }
});

test("static SVG is self-contained and image-safe", async () => {
  const svg = await read("templates/static-chart.svg");
  assert.match(svg, /xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  assert.match(svg, /viewBox="0 0 640 360"/);
  assert.match(svg, /<title\b/);
  assert.match(svg, /<desc\b/);
  assert.doesNotMatch(svg, /<script\b|<foreignObject\b|\bon\w+\s*=|\b(?:href|src)\s*=|var\(--/i);
  assert.match(svg, /Synthetic example/);
});

test("static chart references resolve using my-pi's existing local image path rules", () => {
  for (const extension of ["svg", "png"]) {
    const expected = `/work/project/output/visualizations/chart.${extension}`;
    assert.equal(resolveLocalFileHref(`./output/visualizations/chart.${extension}`, "/work/project"), expected);
    assert.equal(resolveLocalFileHref(expected, "/work/project"), expected);
  }
  assert.equal(resolveLocalFileHref("./output/visualizations/chart%20one.svg", "/work/project"),
    "/work/project/output/visualizations/chart one.svg");
});
