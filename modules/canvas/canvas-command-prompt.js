"use strict";
// One request from a Canvas to a model and back, for a program that asks the model itself (PenEcho Cloud does). The server here uses the
// same functions (apps/server/routes/command.js), so both tell a model the same and read its answer the same way.
const { systemPromptBase, activeSystemPrompt, anthropicSystemPrompt } = require("./command/prompts.js");
const { latestInputMetadata } = require("./command/request.js");
const { canvasCommandModelInput:modelInputOf, modelRequestText, widgetGeometryForViewport } = require("./command/request-text.js");
const { canvasCommandResult:resultOf, resolveModelWidgetEditCommands } = require("./command/result.js");

const whole = payload => ({ ...payload, plugins:payload.plugins || [] });
const canvasCommandModelInput = payload => modelInputOf(whole(payload));
function canvasCommandResult(result, request) {
  const payload = whole(request);
  return resultOf({ ...result, commands:resolveModelWidgetEditCommands(result, payload.widgetEdit) }, payload, modelInputOf(payload),
    { changedBox:payload.changedBox, widgetEdit:payload.widgetEdit, sketchInk:payload.sketchInk });
}

module.exports = { systemPromptBase, activeSystemPrompt, anthropicSystemPrompt, canvasCommandModelInput, modelRequestText, latestInputMetadata, widgetGeometryForViewport, canvasCommandResult };
