"use strict";
// The files that show what was sent to a model and what came back, when tracing is on.
const { imageDataUrlParts } = require("../../modules/models/model-content.js");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { reasoningEffortMapping } = require("../../packages/providers/reasoning-effort.js");
const { REQUEST_TRACE_DIR } = require("../../packages/platform/places.js");
const { modelRequestText } = require("../../modules/canvas/command/request-text.js");
const { REQUEST_TRACE_ENABLED, REQUEST_TRACE_LIMIT, requestTraceLimitValid } = require("./options.js");
const { app } = require("./app.js");
const { configuredUiEffort } = require("./current.js");
const { log, short } = require("./log.js");
const { activeProviderSnapshot } = require("./connections.js");
const { callModel, codexModelPrompt, kimiModelPrompt, localCliRequestPrompt, localCliSystemPrompt, providerRequest, traceErrorCause } = require("./model-call.js");

function traceSafeValue(value, atlasImage, atlasBase64, atlasFile) {
  if (value === atlasImage || value === atlasBase64) return `<saved as ${atlasFile}>`;
  if (Array.isArray(value)) return value.map(item=>traceSafeValue(item,atlasImage,atlasBase64,atlasFile));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key,item])=>[key,traceSafeValue(item,atlasImage,atlasBase64,atlasFile)]));
  return value;
}
function tracedOutboundRequest(modelInput, atlasImage, retryInstruction="", effort = configuredUiEffort(), provider = activeProviderSnapshot()) {
  const text=modelRequestText(modelInput,retryInstruction);
  const image=imageDataUrlParts(atlasImage),literalTypeset=modelInput?.userAction==="normalize",animationEnabled=modelInput?.animationEnabled===true,pluginsEnabled=Array.isArray(modelInput?.enabledPlugins)&&modelInput.enabledPlugins.length>0,
    mapping=reasoningEffortMapping({ provider:provider.provider, apiFormat:provider.api?.format, apiPreset:provider.apiPreset, apiUrl:provider.apiUrl, model:provider.model || provider.local?.model, effort });
  if (provider.provider === "kimi-cli") return {
    provider:"kimi-cli",
    executable:provider.kimi.executable,
    model:provider.kimi.model||"configured-default",
    effort:mapping.value,
    prompt:kimiModelPrompt(text,literalTypeset,animationEnabled,pluginsEnabled),
    image:image?.file||null,
    imageMimeType:image?.mimeType||null,
    imageBytes:image?.bytes||null,
  };
  if (provider.provider === "codex-cli") return {
    provider:"codex-cli",
    executable:provider.codex.executable,
    model:provider.codex.model||"configured-default",
    effort:mapping.value,
    prompt:codexModelPrompt(text,literalTypeset,animationEnabled,pluginsEnabled),
    image:image?.file||null,
    imageMimeType:image?.mimeType||null,
    imageBytes:image?.bytes||null,
  };
  if (provider.provider === "claude-cli") return {
    provider:"claude-cli",
    executable:provider.claude.executable,
    model:provider.claude.model||"configured-default",
    effort:mapping.value,
    systemPrompt:localCliSystemPrompt(literalTypeset,animationEnabled,pluginsEnabled),
    prompt:localCliRequestPrompt(text),
    inputFormat:"stream-json",
    tools:[],
    image:image?.file||null,
    imageMimeType:image?.mimeType||null,
    imageBytes:image?.bytes||null,
  };
  const request=providerRequest("<redacted>",provider.model,text,atlasImage,effort,literalTypeset,animationEnabled,pluginsEnabled,provider.api,provider),
    headers=Object.fromEntries(Object.entries(request.headers).map(([name,value])=>[name,/authorization|api-key/i.test(name)?"<redacted>":value])),
    atlasBase64=image.base64,
    body=traceSafeValue(JSON.parse(request.body),atlasImage,atlasBase64,image.file);
  return {provider:"api",format:provider.api.format,endpoint:provider.api.endpoint,method:"POST",headers,body,image:image.file,imageMimeType:image.mimeType,imageBytes:image.bytes,imageEncoding:image.mimeType==="image/webp"?"lossless-webp":"original-png"};
}
function requestTraceChild(name) {
  const root=path.resolve(REQUEST_TRACE_DIR),target=path.resolve(root,name);
  return path.dirname(target)===root ? target : null;
}
function pruneRequestTraces() {
  if (!REQUEST_TRACE_ENABLED || !requestTraceLimitValid) return;
  try {
    fs.mkdirSync(REQUEST_TRACE_DIR,{recursive:true});
    const entries=fs.readdirSync(REQUEST_TRACE_DIR,{withFileTypes:true})
      .filter(entry=>entry.isDirectory()&&/^\d{13}-[0-9a-f-]{36}$/i.test(entry.name))
      .sort((a,b)=>a.name.localeCompare(b.name));
    for(const entry of entries.slice(0,Math.max(0,entries.length-REQUEST_TRACE_LIMIT))){
      const target=requestTraceChild(entry.name);
      if(target)fs.rmSync(target,{recursive:true,force:true});
    }
  } catch { log({type:"request-trace-error",error:"prune-failed"}); }
}
function writeRequestTrace(trace) {
  if(!trace)return;
  trace.data.updatedAt=new Date().toISOString();
  fs.writeFileSync(path.join(trace.directory,"trace.json"),JSON.stringify(trace.data,null,2));
}
function updateRequestTrace(trace, mutate) {
  if(!trace)return;
  try { mutate(trace.data);writeRequestTrace(trace); }
  catch { log({type:"request-trace-error",requestId:trace.data?.requestId,error:"write-failed"}); }
}
function beginRequestTrace(requestId, ip, payload, modelInput, imageTransport, effort, provider = activeProviderSnapshot()) {
  if(!REQUEST_TRACE_ENABLED)return null;
  try {
    const startedAt=new Date().toISOString(),name=`${String(Date.now()).padStart(13,"0")}-${requestId}`,directory=requestTraceChild(name);
    if(!directory)throw new Error("Invalid trace path");
    fs.mkdirSync(directory,{recursive:true});
    fs.writeFileSync(path.join(directory,imageTransport.source.file),imageTransport.source.buffer);
    if(imageTransport.preferred.file!==imageTransport.source.file)fs.writeFileSync(path.join(directory,imageTransport.preferred.file),imageTransport.preferred.buffer);
    const mapping=reasoningEffortMapping({ provider:provider.provider, apiFormat:provider.api?.format, apiPreset:provider.apiPreset, apiUrl:provider.apiUrl, model:provider.model || provider.local?.model, effort }), trace={directory,data:{
      version:2,
      requestId,
      startedAt,
      updatedAt:startedAt,
      status:"in-flight",
      client:{ip,trigger:payload.trigger,userAction:payload.userAction,reasoningEffort:payload.reasoningEffort,uiTheme:payload.uiTheme},
      requestedEffort:effort,
      providerEffort:mapping.value,
      effortMapping:mapping,
      image:{file:imageTransport.source.file,mimeType:imageTransport.source.mimeType,bytes:imageTransport.source.bytes,preferredFile:imageTransport.preferred.file,preferredMimeType:imageTransport.preferred.mimeType,preferredBytes:imageTransport.preferred.bytes,encoding:imageTransport.encoding,fallback:null,atlasSize:payload.atlasSize,sourceRect:payload.sourceRect,imageScale:payload.imageScale,latestInput:modelInput.latestInput,selectionContext:modelInput.selectionContext,focusInset:modelInput.focusInset,hotspots:payload.hotspotGrid.hotspots.length},
      modelInput,
      attempts:[],
      final:null,
      error:null,
    }};
    writeRequestTrace(trace);
    pruneRequestTraces();
    return trace;
  } catch { log({type:"request-trace-error",requestId,error:"start-failed"});return null; }
}
function traceAttemptStarted(trace, attempt, modelInput, atlasImage, retryInstruction, effort, transportReason, provider) {
  updateRequestTrace(trace,data=>data.attempts.push({attempt,startedAt:new Date().toISOString(),completedAt:null,retryInstruction:retryInstruction||null,transportReason:transportReason||null,outbound:tracedOutboundRequest(modelInput,atlasImage,retryInstruction,effort,provider),response:null,error:null}));
}
function traceAttemptResponse(trace, attempt, model) {
  updateRequestTrace(trace,data=>{
    const record=data.attempts.find(item=>item.attempt===attempt);
    if(!record)return;
    record.completedAt=new Date().toISOString();
    record.response={provider:model.provider,model:model.model,status:model.status,upstream:model.upstream||null,rawContent:model.content,parsed:JSON.parse(JSON.stringify(model.result))};
  });
}
function traceAttemptLocalValidation(trace, attempt, accepted, reason = null) {
  updateRequestTrace(trace,data=>{
    const record=data.attempts.find(item=>item.attempt===attempt);
    if(!record)return;
    record.localValidation={accepted:Boolean(accepted),reason:accepted?null:String(reason||"model-command-rejected")};
  });
}
function traceErrorDetails(error) {
  return {
    name:String(error?.name||"Error"),
    message:String(error?.message||"Unknown error").slice(0,65536),
    status:Number.isInteger(error?.status)?error.status:null,
    phase:typeof error?.networkPhase==="string"?short(error.networkPhase,128):null,
    transport:error?.traceTransport||null,
    stream:error?.traceStream||null,
    cause:traceErrorCause(error?.cause),
    stack:typeof error?.stack==="string"?short(error.stack,32768):null,
    upstream:error?.upstream||null,
    cliDiagnostic:error?.traceDiagnostic?String(error.traceDiagnostic).slice(0,131072):null,
  };
}
function traceAttemptError(trace, attempt, error) {
  updateRequestTrace(trace,data=>{
    const record=data.attempts.find(item=>item.attempt===attempt);
    if(!record)return;
    record.completedAt=new Date().toISOString();
    record.error=traceErrorDetails(error);
  });
}
async function callModelWithTrace(trace, attempt, modelInput, atlasImage, retryInstruction, effort, signal, transportReason=null, provider=activeProviderSnapshot(), onProgress=null) {
  const usageStartedAt=Date.now(),usageRequestId=crypto.randomUUID();
  const reportUsage=(status,usage)=>{
    try { app.cloudConnector?.reportLocalModelUsage({requestId:usageRequestId,connectionId:provider.connectionId,connectionName:provider.connectionName,model:provider.model||provider.local?.model||provider.provider,action:"main-canvas",createdAt:usageStartedAt,completedAt:Date.now(),status,usage,usageFormat:provider.api?.format||"openai"}); } catch {}
  };
  traceAttemptStarted(trace,attempt,modelInput,atlasImage,retryInstruction,effort,transportReason,provider);
  try {
    const model=await callModel(modelInput,atlasImage,retryInstruction,effort,signal,provider,onProgress);
    traceAttemptResponse(trace,attempt,model);
    reportUsage("succeeded",model.upstream?.usage);
    return model;
  } catch(error) {
    traceAttemptError(trace,attempt,error);
    reportUsage(signal?.aborted?"cancelled":"failed",error.upstream?.usage);
    throw error;
  }
}
function traceImageFallback(trace, error, fromMimeType) {
  updateRequestTrace(trace,data=>{data.image.fallback={used:true,reason:"upstream-webp-format-rejected",from:fromMimeType,to:"image/png",upstreamStatus:Number.isInteger(error?.status)?error.status:null,at:new Date().toISOString()}});
}
function completeRequestTrace(trace, status, httpStatus, body=null, error=null) {
  updateRequestTrace(trace,data=>{
    data.status=status;
    data.completedAt=new Date().toISOString();
    data.final={httpStatus,body};
    data.error=error?traceErrorDetails(error):null;
  });
}

module.exports = { pruneRequestTraces, beginRequestTrace, traceAttemptLocalValidation, callModelWithTrace, traceImageFallback, completeRequestTrace };
