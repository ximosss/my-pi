import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, {
  jsx: { runtime: "automatic" },
  tsconfigPaths: true,
});
const { ExternalLink, getExternalLinkTarget } = await jiti.import("./ExternalLink.tsx");

test("uses the current browsing context in standalone web apps", () => {
  assert.equal(getExternalLinkTarget(true), "_self");
  assert.equal(getExternalLinkTarget(false), "_blank");
});

test("keeps safe new-tab behavior for normal browser and server rendering", () => {
  const html = renderToStaticMarkup(
    React.createElement(ExternalLink, { href: "https://example.com/docs" }, "docs"),
  );

  assert.match(
    html,
    /<a (?=[^>]*href="https:\/\/example\.com\/docs")(?=[^>]*target="_blank")(?=[^>]*rel="noopener noreferrer")[^>]*>docs<\/a>/,
  );
});
