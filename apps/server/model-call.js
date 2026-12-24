"use strict";
// One request to a model, whichever provider or agent answers it.
const { imageDataUrlParts } = require("../../modules/models/model-content.js");
const fs = require("fs");
const path = require("path");
const { anthropicEffortParameters, anthropicResponseMaxTokens, openAiOutputTokenParameters } = require("../../modules/models/api-config.js");
const { isEventStreamResponse, providerResponseText, readProviderEventStream } = require("../../modules/models/api-stream.js");
const { createActivityAwareTimeout } = require("../../packages/platform/activity-timeout.js");
const { callClaudeCli } = require("../../packages/providers/claude-cli.js");
const { callKimiCli } = require("../../packages/providers/kimi-cli.js");
const { apiReasoningParameters, reasoningEffortTimeoutMultiplier } = require("../../packages/providers/reasoning-effort.js");
const { NORMALIZE_TYPESET_POLICY } = require("../../modules/canvas/typeset.js");
const { imageEncoder } = require("./sharp.js");
const { presetRequestHeaders } = require("../../packages/providers/preset-discovery.js");
const { LOG_DIR } = require("../../packages/platform/places.js");
const { JSON_RESPONSE_SCHEMA_PROMPT, MANDATORY_VISIBLE_RESPONSE_PROMPT, REFINE_MODE_GATE_PROMPT, activeSystemPrompt, anthropicSystemPrompt, systemPromptBase } = require("../../modules/canvas/command/prompts.js");
const { modelRequestText } = require("../../modules/canvas/command/request-text.js");
const { parsedModelResponse } = require("../../modules/canvas/command/result.js");
const { AI_IMAGE_FORMAT, DEBUG_ARTIFACTS, MODEL_MAX_TOKENS } = require("./options.js");
const { current } = require("./current.js");
const { log, short } = require("./log.js");
const { callCodexCliWithRecovery, resolvedCliProvider } = require("./cli-agents.js");
const { activeProviderSnapshot } = require("./connections.js");
const { localAccessClientKey } = require("./access.js");

const activeLocalRequests = new Map();
function providerRequest(key, model, text, atlasImage = null, effort = current.API_EFFORT, literalTypeset = false, animationEnabled = false, pluginsEnabled = false, api = current.API, provider = {}) {
  const presetHeaders = presetRequestHeaders(provider);
  const reasoning = apiReasoningParameters({ apiFormat:api.format, apiPreset:provider.apiPreset || current.API_PRESET, apiUrl:provider.apiUrl || current.API_BASE_URL, model, effort });
  if (api.format === "anthropic") {
    const image = atlasImage ? imageDataUrlParts(atlasImage) : null;
    const content = atlasImage
      ? [
          { type: "text", text },
          { type: "image", source: { type: "base64", media_type: image.mimeType, data: image.base64 } },
        ]
      : text;
    const effortParameters = reasoning.thinking || reasoning.output_config ? reasoning : anthropicEffortParameters(effort, Boolean(atlasImage), { apiPreset:provider.apiPreset || current.API_PRESET, apiUrl:provider.apiUrl || current.API_BASE_URL, model }),
      maxTokens = atlasImage ? anthropicResponseMaxTokens(effort, MODEL_MAX_TOKENS) : 10,
      system = atlasImage ? anthropicSystemPrompt(effort, literalTypeset, animationEnabled, pluginsEnabled) : null;
    return {
      headers: { ...presetHeaders, "Content-Type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01", ...(provider.hosted ? { Authorization:`Bearer ${key}` } : {}) },
      body: JSON.stringify({ model, max_tokens:maxTokens, stream:true, ...effortParameters, ...(system ? { system } : {}), messages: [{ role: "user", content }] }),
    };
  }
  const messages = atlasImage
    ? [{ role: "system", content: activeSystemPrompt(literalTypeset, animationEnabled, pluginsEnabled) }, { role: "user", content: [{ type: "text", text }, { type: "image_url", image_url: { url: atlasImage, detail: "high" } }] }]
    : [{ role: "user", content: text }];
  return {
    headers: { ...presetHeaders, "Content-Type": "application/json", Authorization: `Bearer ${key}` },
    body: JSON.stringify({ model, stream:true, ...reasoning, ...openAiOutputTokenParameters(provider.apiUrl || current.API_BASE_URL, atlasImage ? MODEL_MAX_TOKENS : 10), ...(atlasImage ? { response_format: { type: "json_object" } } : {}), messages }),
  };
}
function visibleCliDiagnostic(value) {
  return String(value || "").replace(/\x1b\[[0-?]*[ -\/]*[@-~]/g, " ").replace(/\s+/g, " ").trim().slice(0, 800);
}
function publicModelError(error, { clientError = false, timedOut = false, upstreamStatus = null, provider = null } = {}) {
  if (clientError) return error?.message || "Invalid request.";
  const local = provider ? provider.local : current.LOCAL_CLI;
  if (local) {
    const message=error?.message||"Unable to process request.",diagnostic=visibleCliDiagnostic(error?.diagnostic);
    return `${message}${diagnostic ? ` ${diagnostic}` : ""} Run \`penecho doctor --${local.doctor}\` for diagnostics.`;
  }
  if (error?.name === "ModelOutputLimitError") return error.message;
  if (error?.name === "ModelStreamError") return "AI service returned an incomplete or invalid streaming response. Please retry.";
  if (error?.name === "ModelWidgetPatchError") return "AI returned a widget patch that could not be applied after retry. Please retry.";
  if (error?.name === "ModelSceneError") return "AI returned a scene that could not be rendered after retry. Please retry.";
  if (timedOut) return "AI service timed out before responding. Please retry.";
  if (upstreamStatus) {
    if ([408, 504, 524].includes(upstreamStatus)) return `AI service timed out (HTTP ${upstreamStatus}). Please retry.`;
    if (upstreamStatus === 429) return "AI service is rate limited (HTTP 429). Please wait and retry.";
    if ([401, 403].includes(upstreamStatus)) return `AI service authentication failed (HTTP ${upstreamStatus}). Check the configured API credentials.`;
    if (upstreamStatus === 413) return "AI service rejected the request because it was too large (HTTP 413).";
    if (upstreamStatus >= 500) return `AI service is temporarily unavailable (HTTP ${upstreamStatus}). Please retry.`;
    return `AI service rejected the request (HTTP ${upstreamStatus}). Please retry or check the AI service configuration.`;
  }
  if (error?.traceTransport?.response || /reading-response-(?:body|stream)|parsing-response-json|extracting-provider-content|parsing-model-result/.test(error?.networkPhase || ""))
    return "AI service returned an invalid response. Please retry.";
  return "Could not reach the AI service. Please retry.";
}
async function prepareOutboundAtlas(atlasImage) {
  const source=imageDataUrlParts(atlasImage);
  if(!source)throw new Error("Invalid atlas image data URL.");
  const configuredFormat=AI_IMAGE_FORMAT||"invalid",result={sourceImage:atlasImage,source,preferredImage:atlasImage,preferred:source,encoding:{requested:configuredFormat!=="png",configuredFormat,format:configuredFormat==="webp"?"webp-lossless":"png-original",status:configuredFormat==="png"?"source":"unavailable",lossless:true},fallbackUsed:false,fallback:null};
  if(configuredFormat==="png")return result;
  const sharp = imageEncoder();
  if(!sharp)throw new Error("WebP image encoding is unavailable. Select PNG in Settings or reinstall PenEcho.");
  try {
    const pipeline=sharp(source.buffer,{failOn:"error",limitInputPixels:2048*1536,sequentialRead:true}),buffer=await pipeline.webp({lossless:true,effort:6}).toBuffer(),mimeType="image/webp",base64=buffer.toString("base64"),preferredImage=`data:${mimeType};base64,${base64}`,preferred=imageDataUrlParts(preferredImage);
    if(!preferred)throw new Error("Image encoder returned invalid output.");
    result.preferredImage=preferredImage;
    result.preferred=preferred;
    result.encoding={...result.encoding,status:"encoded"};
    return result;
  } catch (error) {
    throw new Error(`Unable to encode the canvas as WebP: ${error.message}`);
  }
}
function isImageFormatRejection(error) {
  const status=error?.status;
  if(status===415)return true;
  if(![400,422].includes(status))return false;
  const detail=`${error?.message||""}\n${error?.upstream?.body||""}`.toLowerCase(),mentionsImage=/(?:webp|jpe?g|png|image|mime|media(?:[_ -]?type)?|content[_ -]?type|format)/.test(detail),rejects=/(?:unsupported|not supported|invalid|unknown|unrecognized|not allowed|only (?:accept|support)|cannot (?:decode|read|process)|failed to (?:decode|read|process)|bad image)/.test(detail);
  return mentionsImage&&rejects;
}
function localRequestClientKey(req) {
  const value = req.headers["x-penecho-client"];
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(value)
    ? `client:${value.toLowerCase()}`
    : `legacy:${localAccessClientKey(req)}`;
}
function supersedeLocalRequest(next) {
  const previous = activeLocalRequests.get(next.clientKey);
  activeLocalRequests.set(next.clientKey, next);
  if (!previous || previous === next) return;
  previous.superseded = true;
  if (!previous.controller.signal.aborted) previous.controller.abort();
}
function ensureCurrentLocalRequest(run) {
  if (!run || !run.superseded && activeLocalRequests.get(run.clientKey) === run && !run.controller.signal.aborted) return;
  throw Object.assign(new Error("Local AI request was superseded."), { name:"AbortError" });
}
function finishLocalRequest(run) {
  if (run && activeLocalRequests.get(run.clientKey) === run) activeLocalRequests.delete(run.clientKey);
}
function saveLatestAtlas(dataUrl, metadata) {
  if (!DEBUG_ARTIFACTS) return;
  setImmediate(() => {
    try {
      fs.mkdirSync(LOG_DIR, { recursive:true });
      const base64=dataUrl.slice(dataUrl.indexOf(",")+1);
      fs.writeFile(path.join(LOG_DIR,"latest-atlas.png"),Buffer.from(base64,"base64"),error=>{if(error)log({type:"debug-atlas-error",error:"write-failed"})});
      fs.writeFile(path.join(LOG_DIR,"latest-atlas.json"),JSON.stringify(metadata,null,2),error=>{if(error)log({type:"debug-atlas-error",error:"write-failed"})});
    } catch { log({type:"debug-atlas-error",error:"write-failed"}); }
  });
}
function upstreamResponseTrace(response, raw, api = current.API, stream = null) {
  const headers = {};
  for (const name of ["x-request-id", "request-id", "x-trace-id", "x-correlation-id", "cf-ray"]) {
    const value = response.headers.get(name);
    if (value) headers[name] = short(value, 256);
  }
  const responseId = typeof raw?.id === "string" ? short(raw.id, 256) : null,
    reportedModel = typeof raw?.model === "string" ? short(raw.model, 256) : null,
    finishReason = api?.format === "anthropic" ? raw?.stop_reason : api?.format === "openai-responses" ? raw?.status : raw?.choices?.[0]?.finish_reason,
    usage = raw?.usage && typeof raw.usage === "object" ? raw.usage : null;
  return { responseId, reportedModel, finishReason:typeof finishReason === "string" ? short(finishReason, 128) : null, headers, ...(usage ? { usage } : {}), ...(stream ? { stream } : {}) };
}
function transportResponseTrace(response) {
  const headers = {};
  for (const name of [
    "content-type", "content-length", "content-encoding", "transfer-encoding", "connection", "keep-alive",
    "date", "server", "via", "x-request-id", "request-id", "x-trace-id", "x-correlation-id", "cf-ray",
  ]) {
    const value = response?.headers?.get?.(name);
    if (value) headers[name] = short(value, 512);
  }
  return {
    status:Number.isInteger(response?.status) ? response.status : null,
    statusText:short(String(response?.statusText || ""), 256),
    redirected:response?.redirected === true,
    type:short(String(response?.type || ""), 64),
    headers,
  };
}
function traceErrorCause(error, depth = 0, seen = new Set()) {
  if (error === undefined || error === null || depth >= 4) return null;
  if (typeof error !== "object" && typeof error !== "function")
    return { name:typeof error, message:short(String(error), 65536) };
  if (seen.has(error)) return { name:"CircularCause", message:"Cause chain references an earlier error." };
  seen.add(error);
  const detail = {
    name:short(String(error.name || error.constructor?.name || "Error"), 256),
    message:short(String(error.message || ""), 65536),
  };
  for (const key of ["code", "errno", "syscall", "address", "port"])
    if (["string", "number", "boolean"].includes(typeof error[key])) detail[key] = short(error[key], 512);
  if (typeof error.stack === "string") detail.stack = short(error.stack, 32768);
  if (error.socket && typeof error.socket === "object") {
    const socket = {};
    for (const key of ["localAddress", "localPort", "remoteAddress", "remotePort", "remoteFamily", "timeout", "bytesWritten", "bytesRead"])
      if (["string", "number", "boolean"].includes(typeof error.socket[key])) socket[key] = short(error.socket[key], 512);
    if (Object.keys(socket).length) detail.socket = socket;
  }
  const cause = traceErrorCause(error.cause, depth + 1, seen);
  if (cause) detail.cause = cause;
  return detail;
}
function compactErrorLog(error) {
  let cause = error;
  for (let depth = 0; depth < 4 && cause; depth++, cause = cause.cause) {
    if (cause.code !== undefined || cause.errno !== undefined || depth === 3 || !cause.cause) break;
  }
  const response = error?.traceTransport?.response,
    requestHeaders = response?.headers || {};
  return {
    phase:typeof error?.networkPhase === "string" ? short(error.networkPhase, 128) : null,
    causeCode:cause?.code === undefined ? null : short(String(cause.code), 256),
    causeErrno:cause?.errno === undefined ? null : short(String(cause.errno), 256),
    causeMessage:cause?.message ? short(String(cause.message), 512) : null,
    responseReceived:Boolean(response),
    responseStatus:Number.isInteger(response?.status) ? response.status : null,
    upstreamRequestId:requestHeaders["x-request-id"] || requestHeaders["request-id"] || requestHeaders["x-trace-id"] || requestHeaders["x-correlation-id"] || null,
  };
}
function saveLatestModelExchange(requestId, attempt, modelInput, retryInstruction, model) {
  if (!DEBUG_ARTIFACTS) return;
  let serialized;
  try {
    serialized = JSON.stringify({
      time:new Date().toISOString(),
      requestId,
      attempt,
      request:{ metadata:modelInput, retryInstruction:retryInstruction || null },
      response:{ provider:model.provider, model:model.model, status:model.status, upstream:model.upstream || null, rawContent:model.content, parsed:model.result },
    }, null, 2);
  } catch {
    log({type:"debug-model-error",error:"serialize-failed"});
    return;
  }
  setImmediate(() => {
    try {
      fs.mkdirSync(LOG_DIR, { recursive:true });
      fs.writeFile(path.join(LOG_DIR,"latest-model.json"),serialized,error=>{if(error)log({type:"debug-model-error",error:"write-failed"})});
    } catch { log({type:"debug-model-error",error:"write-failed"}); }
  });
}
const LOCAL_CLI_IMAGE_POLICY = "Operate only as an image-analysis model for PenEcho. Do not inspect files, run commands, or modify the temporary workspace. Analyze the attached canvas image and return only the requested JSON object as your final response.";
function localCliSystemPrompt(literalTypeset = false, animationEnabled = false, pluginsEnabled = false) {
  const base = `${systemPromptBase(animationEnabled, pluginsEnabled)}\n\n${LOCAL_CLI_IMAGE_POLICY}`;
  return [base, literalTypeset ? NORMALIZE_TYPESET_POLICY : "", MANDATORY_VISIBLE_RESPONSE_PROMPT, REFINE_MODE_GATE_PROMPT, JSON_RESPONSE_SCHEMA_PROMPT].filter(Boolean).join("\n\n");
}
function localCliRequestPrompt(text) {
  return `Request metadata:\n${text}`;
}
function codexModelPrompt(text, literalTypeset = false, animationEnabled = false, pluginsEnabled = false) {
  return `${localCliSystemPrompt(literalTypeset, animationEnabled, pluginsEnabled)}\n\n${localCliRequestPrompt(text)}`;
}
function kimiModelPrompt(text, literalTypeset = false, animationEnabled = false, pluginsEnabled = false) {
  return `${localCliSystemPrompt(literalTypeset, animationEnabled, pluginsEnabled)}\n\n${localCliRequestPrompt(text)}`;
}
async function callModel(modelInput, atlasImage, retryInstruction="", effort, externalSignal = null, provider = activeProviderSnapshot(), onProgress = null) {
  const configuredProvider = provider;
  provider = await resolvedCliProvider(provider);
  const controller = new AbortController(), timeout = createActivityAwareTimeout(controller, provider.timeoutMs * reasoningEffortTimeoutMultiplier(effort)),
    streamActivity = () => { timeout.activity(); onProgress?.("activity"); };
  const abortFromClient = () => controller.abort();
  if (externalSignal?.aborted) controller.abort();
  else externalSignal?.addEventListener("abort", abortFromClient, { once: true });
  try {
    const text = modelRequestText(modelInput,retryInstruction), literalTypeset = modelInput?.userAction === "normalize", animationEnabled = modelInput?.animationEnabled === true,
      pluginsEnabled = Array.isArray(modelInput?.enabledPlugins) && modelInput.enabledPlugins.length > 0;
    if (provider.local) {
      try {
        let receivingStarted=false,reportedUsage=null;
        const onUsage=usage=>{reportedUsage=usage;};
        const localProgress=(phase)=>{
          if(phase==="receiving")receivingStarted=true;
          onProgress?.(phase);
        };
        onProgress?.("waiting");
        const content = provider.provider === "kimi-cli"
          ? await callKimiCli({ ...provider.kimi, effort, prompt:kimiModelPrompt(text,literalTypeset,animationEnabled,pluginsEnabled), atlasImage, signal:controller.signal, onActivity:streamActivity, onUsage })
          : provider.provider === "codex-cli"
            ? await callCodexCliWithRecovery(configuredProvider, { effort, prompt:codexModelPrompt(text,literalTypeset,animationEnabled,pluginsEnabled), atlasImage, signal:controller.signal, onProgress:localProgress, onActivity:streamActivity, onUsage })
            : await callClaudeCli({ ...provider.claude, effort, systemPrompt:localCliSystemPrompt(literalTypeset,animationEnabled,pluginsEnabled), prompt:localCliRequestPrompt(text), atlasImage, signal:controller.signal, onProgress:localProgress, onActivity:streamActivity, onUsage });
        if(!receivingStarted)localProgress("receiving");
        onProgress?.("validating");
        try { return {content,result:parsedModelResponse(content),status:200,provider:provider.provider,model:provider.local.model||"configured-default",effort,upstream:reportedUsage?{usage:reportedUsage}:null}; }
        catch(error){error.upstream={status:200,rawContent:content,...(reportedUsage?{usage:reportedUsage}:{})};throw error}
      } catch (error) {
        if (DEBUG_ARTIFACTS && error.diagnostic) log({type:`${provider.provider}-error`,error:"process-failed",diagnosticBytes:Buffer.byteLength(error.diagnostic)});
        if (error.cleanupDiagnostic) log({type:`${provider.provider}-cleanup-error`,error:"cleanup-failed"});
        throw error;
      }
    }
      const requestStartedAt=new Date().toISOString(),requestStarted=Date.now();
    let networkPhase="preparing-request",responseHeadersAt=null,responseTransport=null;
    try {
      const requestOptions=providerRequest(provider.apiKey,provider.model,text,atlasImage,effort,literalTypeset,animationEnabled,pluginsEnabled,provider.api,provider);
      networkPhase="awaiting-response-headers";
      onProgress?.("waiting");
      const response=await fetch(provider.api.endpoint,{signal:controller.signal,method:"POST",redirect:"error",...requestOptions});
      onProgress?.("receiving");
      responseHeadersAt=new Date().toISOString();
      responseTransport=transportResponseTrace(response);
      if(!response.ok){
        networkPhase="reading-error-response-body";
        const responseText=await response.text(),errorText=short(responseText,400),error=new Error(`Model request failed (${response.status}): ${errorText}`);
        error.status=response.status;
        error.upstream={status:response.status,body:responseText.slice(0,65536),headers:upstreamResponseTrace(response,null,provider.api).headers};
        throw error;
      }
      let raw,content,stream=null;
      if(isEventStreamResponse(response)){
        networkPhase="reading-response-stream";
        const streamed=await readProviderEventStream(response,provider.api.format,{onActivity:streamActivity});
        raw=streamed.raw;
        content=streamed.content;
        stream=streamed.stream;
      }else{
        networkPhase="reading-response-body";
        const responseText=await response.text();
        networkPhase="parsing-response-json";
        try { raw=JSON.parse(responseText); }
        catch(error){error.upstream={status:response.status,body:responseText.slice(0,65536),headers:upstreamResponseTrace(response,null,provider.api).headers};throw error}
        networkPhase="extracting-provider-content";
        content=providerResponseText(raw,provider.api.format);
      }
      onProgress?.("validating");
      networkPhase="parsing-model-result";
      let result;
      try { result=parsedModelResponse(content); }
      catch(error){
        const upstream={...upstreamResponseTrace(response,raw,provider.api,stream),rawContent:content};
        if(upstream.finishReason==="max_tokens"){
          const limitError=new Error(`Model reached the ${anthropicResponseMaxTokens(effort, MODEL_MAX_TOKENS)}-token response allowance before completing its final JSON. Retry or lower the reasoning effort.`);
          limitError.name="ModelOutputLimitError";
          limitError.upstream=upstream;
          throw limitError;
        }
        error.upstream=upstream;
        throw error;
      }
      return {content,result,status:response.status,provider:"api",model:provider.model,effort,upstream:upstreamResponseTrace(response,raw,provider.api,stream)};
    } catch(error) {
      if(typeof error.networkPhase!=="string")error.networkPhase=networkPhase;
      if(!error.traceTransport)error.traceTransport={
        requestStartedAt,
        responseHeadersAt,
        failureAt:new Date().toISOString(),
        elapsedMs:Date.now()-requestStarted,
        response:responseTransport,
      };
      throw error;
    }
  } finally {
    timeout.clear();
    externalSignal?.removeEventListener("abort", abortFromClient);
  }
}

module.exports = { publicModelError, isImageFormatRejection, prepareOutboundAtlas, activeLocalRequests, localRequestClientKey, supersedeLocalRequest, ensureCurrentLocalRequest, finishLocalRequest, saveLatestAtlas, traceErrorCause, compactErrorLog, saveLatestModelExchange, providerRequest, localCliSystemPrompt, localCliRequestPrompt, codexModelPrompt, kimiModelPrompt, callModel };
