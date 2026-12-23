import { test } from "node:test";
import assert from "node:assert/strict";
import { findPullRequests } from "../mods/agent-prs/scan.js";

const keys = text => findPullRequests(text, 64).map(p => p.key);

test("finds a plain link", () => {
  assert.deepEqual(keys("Opened the PR: https://github.com/acme/web/pull/4521"), ["acme/web#4521"]);
});

test("joins a link the terminal wrapped", () => {
  const [pr] = findPullRequests(" I opened https://github.com/acme/backend-se\n rvice/pull/77 for review.", 64);
  assert.equal(pr.url, "https://github.com/acme/backend-service/pull/77");
});

test("joins a PR number split at a full row", () => {
  assert.deepEqual(findPullRequests("x".repeat(20) + " https://github.com/a/b/pull/12\n34 more", 51).map(p => p.number), [1234]);
});

test("drops tails and dedupes", () => {
  assert.deepEqual(keys("https://github.com/a/b/pull/9/files\nmerged https://github.com/a/b/pull/9#issuecomment-1"), ["a/b#9"]);
});

test("ignores issues and other links", () => {
  assert.deepEqual(keys("https://github.com/a/b/issues/3 https://github.com/a/b"), []);
});
