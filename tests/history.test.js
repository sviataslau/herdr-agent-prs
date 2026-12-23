import { test } from "node:test";
import assert from "node:assert/strict";
import { phrasesFrom, historyCommand, parseHistory } from "../mods/agent-prs/history.js";

test("phrases are plain words only", () => {
  const phrases = phrasesFrom("we'd rather keep one list of worded filters for every tool\n│ short │\n");
  assert.ok(phrases.length > 0);
  for (const p of phrases) assert.match(p, /^[A-Za-z0-9,; -]+$/);
});

test("command passes minutes, folder and phrases as arguments", () => {
  const [cmd, args] = historyCommand(["alpha beta gamma delta epsilon zeta"], 10, "/srv/app");
  assert.equal(cmd, "sh");
  assert.deepEqual(args.slice(2), ["sh", "12", "/srv/app", "-e", "alpha beta gamma delta epsilon zeta"]);
});

test("parses the transcript search output", () => {
  const out = "FILE\t/home/u/.pi/agent/sessions/x.jsonl\n"
    + "2026-12-01T10:00:00.000Z\tgithub.com/acme/web/pull/1\n"
    + "2026-12-02T10:00:00.000Z\tgithub.com/acme/web/pull/1\n"
    + "2026-12-03T10:00:00.000Z\tgithub.com/acme/api/pull/2\n";
  const { file, prs } = parseHistory(out);
  assert.equal(file, "/home/u/.pi/agent/sessions/x.jsonl");
  assert.deepEqual(prs.map(p => p.key), ["acme/web#1", "acme/api#2"]);
  assert.equal(prs[0].first, Date.parse("2026-12-01T10:00:00.000Z"));
  assert.equal(prs[0].at, Date.parse("2026-12-02T10:00:00.000Z"));
});

test("no transcript, no PRs", () => {
  assert.deepEqual(parseHistory(""), { file: null, prs: [] });
});
