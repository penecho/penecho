"use strict";

const WorkflowContract = require("./workflow-contract.js");

const { capGrillPreset, shouldSkipGrill } = require("./run/words.js");
const { REACTIVE_DEFAULT_TTL_MS } = require("./run/limits.js");
const { HANDOVER_KEY, familyOf, handoverFront, untilHolds, whenHolds } = require("./run/front.js");
const { givenHelpersOf } = require("./run/helpers-used.js");
const { checklistFindingsOf, findingsOf } = require("./run/findings.js");
const { freezeWorkflowDefinition, frozenDefPath, readFrozenWorkflow, removeFrozenWorkflowDefinition } = require("./run/frozen.js");
const { captureOrphanedWorkflow, clearOrphanedWorkflow, inheritWorkflowExecution, restoreOrphanedWorkflow } = require("./run/carried.js");
const { clearRetryTimer } = require("./run/timer.js");
const { hasManualCanvasWorkflow, isEnabledForLine, isManualCanvasWorkflowRun, isWorkflowV2Step, manualWorkflowPick, pickedStep1 } = require("./run/picks.js");
const { allStatesOf, linePayload, stateOf } = require("./run/state.js");
const { composeResultText, isFixResultStep, isSubstantiveResultStep, mainResultStepOf, nextButtons, resultStep, resultStepsOf, reviewSummaryOf } = require("./run/result.js");
const { agentFor, coordinatorSays, step1Handovers, step1Preset } = require("./run/agents.js");
const { rolesSummaryLine, stepPrompt } = require("./run/prompt.js");
const { checkWaitingWorkflows, scheduleRetryTimer, wakeIfDue } = require("./run/waiting.js");
const { settlePausedForNewAsk, settleSuperseded } = require("./run/finish.js");
const { changeWorkflow } = require("./run/change.js");
const { endUnnamed, markerOpen, observeCall, observeMarker, observeStreamText, pickedChoice, takeChoice } = require("./run/choice.js");
const { due } = require("./run/advance.js");
const { runChooseWorkflowStep, startChosen, tryFastPassGrill } = require("./run/start.js");
const { finishWithoutStep, onStepContinued, onStepFailed, onStepLimit, onStepStopped, reconcileActiveWorkflows, reconcileTracked, resumePausedLoop, retryStoppedStep, stopWorkflow } = require("./run/recover.js");

module.exports = {
  familyOf,
  whenHolds,
  untilHolds,
  frozenDefPath,
  freezeWorkflowDefinition,
  removeFrozenWorkflowDefinition,
  readFrozenWorkflow,
  captureOrphanedWorkflow,
  clearOrphanedWorkflow,
  restoreOrphanedWorkflow,
  inheritWorkflowExecution,
  isWorkflowV2Step,
  stateOf,
  allStatesOf,
  isSubstantiveResultStep,
  isFixResultStep,
  resultStepsOf,
  mainResultStepOf,
  composeResultText,
  resultStep,
  nextButtons,
  reviewSummaryOf,
  agentFor,
  capGrillPreset,
  shouldSkipGrill,
  tryFastPassGrill,
  step1Preset,
  pickedStep1,
  startChosen,
  runChooseWorkflowStep,
  coordinatorSays,
  step1Handovers,
  handoverFront,
  HANDOVER_KEY,
  rolesSummaryLine,
  stepPrompt,
  settleSuperseded,
  due,
  observeMarker,
  observeCall,
  endUnnamed,
  markerOpen,
  takeChoice,
  pickedChoice,
  observeStreamText,
  onStepFailed,
  onStepLimit,
  onStepStopped,
  onStepContinued,
  reconcileTracked,
  reconcileActiveWorkflows,
  contractRelPath:WorkflowContract.contractRelPath,
  readContract:WorkflowContract.readContract,
  writeContract:WorkflowContract.writeContract,
  syncContract:WorkflowContract.syncContract,
  stopWorkflow,
  changeWorkflow,
  retryStoppedStep,
  resumePausedLoop,
  finishWithoutStep,
  settlePausedForNewAsk,
  wakeIfDue,
  checkWaitingWorkflows,
  scheduleRetryTimer,
  clearRetryTimer,
  isEnabledForLine,
  linePayload,
  givenHelpersOf,
  findingsOf,
  checklistFindingsOf,
  REACTIVE_DEFAULT_TTL_MS,
  manualWorkflowPick,
  hasManualCanvasWorkflow,
  isManualCanvasWorkflowRun,
};
