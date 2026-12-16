"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");

const source = readFileSync(join(__dirname, "..", "index.js"), "utf8");
const rules = JSON.parse(readFileSync(join(__dirname, "..", "..", "database.rules.json"), "utf8"));

test("critical official exam server endpoints are present", () => {
  for (const endpoint of [
    "bootstrapSystemAdmin",
    "requestOrganizerAccess",
    "assignUserRole",
    "createExamDraft",
    "saveExamDraft",
    "submitExamForReview",
    "approveExam",
    "openExamSession",
    "beginExamAttempt",
    "saveExamAttemptProgress",
    "submitExamAttempt",
    "getMyExamAttempt",
    "listQuestionBankItems",
    "saveQuestionBankItem",
    "archiveQuestionBankItem",
    "listRoleRequests",
    "listMyGradingTasks",
    "closeExamSession",
    "importEmployeeDirectory",
    "assignExamGrader",
    "gradeShortAnswers",
    "approveExamResults",
    "publishExamResults"
  ]) {
    assert.match(source, new RegExp("exports\\." + endpoint + "\\s*="), endpoint);
  }
});

test("answer keys and employee directory are not client-readable", () => {
  assert.equal(rules.rules.examQuestionSets[".read"], false);
  assert.equal(rules.rules.examSessionKeys["$sessionId"][".read"], false);
  assert.equal(rules.rules.employeeDirectory[".read"], false);
  assert.equal(rules.rules.examParticipationIndex[".read"], false);
});

test("candidate attempts stay hidden until results are published", () => {
  const rule = rules.rules.examAttempts["$attemptId"][".read"];
  assert.match(rule, /resultsPublished/);
  assert.match(rule, /candidateUid/);
});

test("public result records require publication", () => {
  const rule = rules.rules.examPublicResults["$sessionId"][".read"];
  assert.match(rule, /published/);
});
