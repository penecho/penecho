require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const { askOnly, isAppTag } = require("../../packages/shared/line-status.js");

test("app-added blocks are removed from an Ask", () => {
  assert.equal(askOnly("a <system-reminder>x</system-reminder> b"), "a   b");
  assert.equal(askOnly("a <system-reminder foo=\"1\">x</system-reminder> b"), "a   b");
  assert.equal(askOnly("a <ide_opened_file/> b"), "a   b");
  assert.equal(askOnly("a <penecho-context>x</penecho-context>"), "a");
  assert.equal(askOnly("a <system-reminder>cut off"), "a");
});

test("tags that only start with an app tag name stay whole", () => {
  assert.equal(askOnly("before <system-reminder-extra>text</system-reminder-extra> after"), "before <system-reminder-extra>text</system-reminder-extra> after");
  assert.equal(askOnly("a <penecho-contextual/> b"), "a <penecho-contextual/> b");
  assert.equal(askOnly("a <command-names>x</command-names> b"), "a <command-names>x</command-names> b");
  assert.equal(isAppTag("system-reminder-extra"), false);
});

test("a prompt's own tags stay whole", () => {
  const text = "<task-info>Project: PenEcho</task-info>\n{\"workflow\":\"<workflow-id or none>\"}";
  assert.equal(askOnly(text), text);
});
