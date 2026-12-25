"use strict";
// The Markdown format of a PenEcho project. Everything here works on plain text,
// so a file edited by hand or by any agent is read the same way as one PenEcho wrote.

const { ANSWERED, DECIDED, FINISHED, HANDOFFS, KIND_LABELS, QUESTIONS, YOURS, hashText, isOutdated, nameLeft, namesOf, pictureTitle, safeWords, setTitle, slugify, titleFromText, withoutLatex, withoutPreamble } = require("./format/words.js");
const { archiveTime, labelTime, nowLabel } = require("./format/times.js");
const { ORCH_WORKS, formatFrontLine, formatFrontValue, isAutopilotLine, orchestratorHost, orchestratorParents, parseFrontValue, setFront, splitFront } = require("./format/front.js");
const { findSection, removeAllSections, sectionText, setSection } = require("./format/sections.js");
const { AGENT_LIKE, isLinkOnly, isYours, kindOf, linksIn, normalizeWho, numberSteps } = require("./format/steps.js");
const { isCanvasLine, refersIn } = require("./format/marks.js");
const { MAKE_KINDS, cleanMake, isMakeLine, makeLine, makeOfBody } = require("./format/make.js");
const { CHALLENGERS_MOST, CHALLENGE_VIA, SKILLS_MOST, WORKFLOW_MARK, WORKFLOW_PICK, WORKFLOW_VIA, challengeMark, challengerLine, challengerName, challengersOfBody, isChallengerLine, isSkillLine, skillLine, skillName, skillsOfBody, workflowMark, workflowOfBody, workflowPickMark, workflowPickOfBody } = require("./format/helpers.js");
const { PAGE_DESIGN_ROUTING, makeSay } = require("./format/make-say.js");
const { canvasLine, heldLine, withoutHeld } = require("./format/held.js");
const { ANSWERED_MARK, AUTO_ASK, FINISHED_ASK, MANUAL_STEP_1, NOT_SENT, ORCH_ASK, firstPara, isFinishedAsk, isSentAsk, isUnsent, renderStep, renderSteps, setAbove, splitSteps, stepHead, stepLineRange, withoutLinkLines } = require("./format/step-list.js");
const { parseDetailQuestions, parseQuestions, renderQuestions, setDetailQuestions } = require("./format/questions.js");
const { TASKS, TASKS_RULE, parseTasks, renderTasks, setTaskState, withoutTasks } = require("./format/tasks.js");
const { AGENT_STEPS, addYours, askStep, canvasStep, cleanLegacyWhy, finishUnsentAsk, isLineFront, meetingStep, normalizeLegacyStatus, noteStep, openSteps, parseLine, topicFingerprint, updateSteps, wantsWork, workStep } = require("./format/line.js");
const { answerWait, asksFor, carryOn, challengeOf, closeStep, detailPath, initialLine, insertAsk, noteToLine, questionOwnerId, summaryOf, supersededQuestionWorks, workflowOf } = require("./format/asks.js");
const { addAsked, addPicture, changesBlock, howBlock, initialDetail, parseDetailTasks, removeAsked, replaceResultBlock, resultOf, setDetailTasks, setNow, setResult } = require("./format/detail.js");
const { LOCAL_SKILL_NAME, SKILL_MARK, SKILL_NAME, drawingSkill, pictureFormats, pictureHelp } = require("./format/pictures.js");
const { replaceStatus, statusBlock } = require("./format/status.js");
const { handoffText, linkLines, linkMd, mentionedFiles, parseHandoff, referLine, referTarget, referText, searchHint, stepWords, unsentMatching, unsentSaying, withRefer, workInText } = require("./format/refer.js");
const { initialMemory, readmeIndex } = require("./format/index.js");
const { PAGE_TYPES, metaAsk, parseParts, questionIn, shownTitle, studySay, takeMeta, wantsPageType, wantsTitle } = require("./format/meta.js");
const { orchReviewStep, parseOrchReviewDetail, removeOrchReviewStep, renderOrchReviewDetail, upsertOrchReviewStep } = require("./format/reviews.js");
const { codeMapFront, codeMapOf } = require("./format/code-map.js");

module.exports = {
  codeMapFront, codeMapOf,
  PAGE_DESIGN_ROUTING,
  AGENT_STEPS, openSteps, wantsWork, normalizeLegacyStatus, cleanLegacyWhy,
  parseParts,
  questionIn, takeMeta, metaAsk, wantsTitle, shownTitle, withoutPreamble, PAGE_TYPES, wantsPageType, studySay,
  KIND_LABELS, FINISHED, isOutdated, QUESTIONS, DECIDED, ANSWERED, HANDOFFS, AGENT_LIKE, YOURS, isYours, noteStep, canvasStep, addYours, stepWords,
  ANSWERED_MARK, removeAsked, orchReviewStep, upsertOrchReviewStep, removeOrchReviewStep, renderOrchReviewDetail, parseOrchReviewDetail,
  hashText, slugify, titleFromText, pictureTitle, withoutLatex, namesOf, nameLeft, setTitle, safeWords, nowLabel, labelTime, archiveTime, orchestratorParents, formatFrontValue, formatFrontLine, parseFrontValue, splitFront, setFront, isLineFront, findSection, sectionText, setSection, setAbove, kindOf, normalizeWho,
  splitSteps, stepLineRange, renderSteps, renderStep, stepHead, updateSteps, numberSteps, parseQuestions, parseDetailQuestions, setDetailQuestions, removeAllSections, renderQuestions, supersededQuestionWorks, questionOwnerId, parseLine, topicFingerprint, askStep, workStep, initialLine, noteToLine, insertAsk, answerWait, carryOn, asksFor,
  TASKS, TASKS_RULE, parseTasks, parseDetailTasks, renderTasks, setDetailTasks, setTaskState, withoutTasks,
  summaryOf, firstPara, withoutLinkLines, detailPath, closeStep, addPicture, initialDetail, setNow, addAsked, replaceResultBlock, setResult, resultOf, howBlock, changesBlock,
  ORCH_ASK, AUTO_ASK, MANUAL_STEP_1, ORCH_WORKS, isAutopilotLine, orchestratorHost, SKILL_NAME, LOCAL_SKILL_NAME, SKILL_MARK, drawingSkill, pictureFormats, meetingStep, canvasLine, isCanvasLine, MAKE_KINDS, cleanMake, makeLine, makeOfBody, makeSay, isMakeLine, challengerLine, challengersOfBody, challengeMark, challengeOf, isChallengerLine, challengerName, CHALLENGE_VIA, CHALLENGERS_MOST, WORKFLOW_VIA, WORKFLOW_MARK, WORKFLOW_PICK, workflowMark, workflowPickMark, workflowOfBody, workflowPickOfBody, workflowOf, skillLine, skillsOfBody, isSkillLine, skillName, SKILLS_MOST, heldLine, withoutHeld, NOT_SENT, isUnsent, FINISHED_ASK, isFinishedAsk, isSentAsk, finishUnsentAsk, isLinkOnly, referLine, refersIn, referTarget, referText, workInText, handoffText, parseHandoff, unsentSaying, unsentMatching, linkLines, pictureHelp, statusBlock, replaceStatus, linkMd, mentionedFiles, linksIn, readmeIndex, initialMemory, withRefer, searchHint,
};
