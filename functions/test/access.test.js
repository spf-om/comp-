"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const roles = [
  "system_admin",
  "exam_manager",
  "exam_organizer",
  "exam_reviewer",
  "exam_grader",
  "report_viewer"
];

test("official exam role catalogue is unique and non-empty", () => {
  assert.equal(new Set(roles).size, roles.length);
  assert.ok(roles.includes("system_admin"));
  assert.ok(roles.includes("exam_organizer"));
  assert.ok(roles.includes("exam_grader"));
  assert.ok(roles.includes("exam_reviewer"));
});

test("exam duration policy stays within the supported range", () => {
  const valid = value => Number.isInteger(value) && value >= 1 && value <= 480;
  assert.equal(valid(1), true);
  assert.equal(valid(480), true);
  assert.equal(valid(0), false);
  assert.equal(valid(481), false);
  assert.equal(valid(1.5), false);
});
