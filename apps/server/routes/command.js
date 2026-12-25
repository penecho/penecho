"use strict";
// A drawing sent to a model.
const { imageDataUrlParts } = require("../../../modules/models/model-content.js");
const crypto = require("crypto");
const NOTE_CARD = require("../../../packages/shared/note-card.js");
const { MANUAL_EMPTY_RETRY, REINSPECTION_RETRY } = require("../../../modules/canvas/command/prompts.js");
const { DEBUG_INTENTS, DEBUG_TOOLS, canonicalPayload, encodedImageSize, finiteDebugBox, latestInputMetadata, overlaps, validPayload } = require("../../../modules/canvas/command/request.js");
const { canvasCommandModelInput } = require("../../../modules/canvas/command/request-text.js");
const { canvasCommandResult, commandsForAction, filterCapabilityCommands, filterWidgetEditCommands, hasInvalidDrawCommand, hasInvalidTextLayout, hasVisualCommand, resolveModelWidgetEditCommands } = require("../../../modules/canvas/command/result.js");
const { REQUEST_TRACE_ENABLED } = require("../options.js");
const { providerEffort } = require("../current.js");
const { log } = require("../log.js");
const { providerConfigurationError, requestProviderSnapshot } = require("../connections.js");
const { aiProgressStream, isJsonRequest, readJson, send, sendAiResponse } = require("../reply.js");
const { isLanClient, noSessionNeeded, providerBrowserRequestError } = require("../access.js");
const { compactErrorLog, ensureCurrentLocalRequest, finishLocalRequest, isImageFormatRejection, localRequestClientKey, prepareOutboundAtlas, publicModelError, saveLatestAtlas, saveLatestModelExchange, supersedeLocalRequest } = require("../model-call.js");
const { beginRequestTrace, callModelWithTrace, completeRequestTrace, traceAttemptLocalValidation, traceImageFallback } = require("../request-trace.js");
const { NEXT } = require("./next.js");

// A drawing sent to a model, and what it draws back.
async function commandRoutes(req, res, url) {
  if (req.method === "POST" && url.pathname === "/api/ai/command") {
    const requestId = crypto.randomUUID(), started = Date.now(), ip = req.socket.remoteAddress,
      clientController = new AbortController(),
      abortForDisconnect = () => { if (!res.writableEnded) clientController.abort(); },
      progress=aiProgressStream(req,res,requestId);
    let providerSnapshot = {};
    let localRun=null,requestTrace=null;
    req.once("aborted", abortForDisconnect);
    res.once("close", abortForDisconnect);
    try {
      providerSnapshot = await requestProviderSnapshot(req);
      if(providerSnapshot.local||!noSessionNeeded(req)) {
        const authorizationError=providerBrowserRequestError(req,providerSnapshot);
        if(authorizationError)return send(res,403,{error:authorizationError,requestId});
      }
      if (providerSnapshot.local) {
        if (!isLanClient(ip)) return send(res, 403, { error:`${providerSnapshot.local.label} requests are available only from this computer or its local network.`, requestId });
        if (!isJsonRequest(req)) return send(res, 415, { error:"AI requests require application/json.", requestId });
      }
      const submittedPayload = await readJson(req);
      if (!validPayload(submittedPayload)) {
        log({
          type:"ai",
          requestId,
          ip,
          status:400,
          error:"Invalid viewport-image payload.",
          ...(REQUEST_TRACE_ENABLED ? { failure:{
            atlasCharacters:typeof submittedPayload?.atlasImage==="string"?submittedPayload.atlasImage.length:null,
            atlasSize:finiteDebugBox(submittedPayload?.atlasSize),
            visibleRect:finiteDebugBox(submittedPayload?.visibleRect),
            captureRect:finiteDebugBox(submittedPayload?.captureRect),
            sourceRect:finiteDebugBox(submittedPayload?.sourceRect),
            changedBox:finiteDebugBox(submittedPayload?.changedBox),
            typedInput:submittedPayload?.typedInput ? { textLength:typeof submittedPayload.typedInput.text==="string"?submittedPayload.typedInput.text.length:null, box:finiteDebugBox(submittedPayload.typedInput.box) } : null,
            hotspotCount:Array.isArray(submittedPayload?.hotspotGrid?.hotspots)?submittedPayload.hotspotGrid.hotspots.length:null,
          } } : {}),
        });
        return send(res, 400, { error: "Invalid viewport-image payload.", requestId });
      }
      const payload = canonicalPayload(submittedPayload);
      const configurationError=providerConfigurationError(providerSnapshot);
      if (configurationError) { log({ type:"ai", requestId, ip, status:400, error:configurationError }); return send(res, 400, { error:configurationError, requestId }); }
      if (providerSnapshot.local) {
        if (clientController.signal.aborted) throw Object.assign(new Error("Request aborted"), { name:"AbortError" });
        localRun={requestId,controller:clientController,clientKey:localRequestClientKey(req),superseded:false};
        supersedeLocalRequest(localRun);
      }
      const encodedSize=encodedImageSize(payload.atlasImage);
      if(!encodedSize||encodedSize.w!==payload.atlasSize.w||encodedSize.h!==payload.atlasSize.h){log({type:"ai",requestId,ip,status:400,error:"Image dimensions do not match atlasSize."});return send(res,400,{error:"Image dimensions do not match atlasSize.",requestId})}
      const latestInput=latestInputMetadata(payload.changedBox,payload.sourceRect,payload.imageScale,payload.atlasSize);
      if(!latestInput){log({type:"ai",requestId,ip,status:400,error:"Latest input is outside the source image."});return send(res,400,{error:"Latest input is outside the source image.",requestId})}
      if(!payload.hotspotGrid.hotspots.every(h=>overlaps(h.imageRect,latestInput.imageRect))){log({type:"ai",requestId,ip,status:400,error:"Hotspots must intersect latest input."});return send(res,400,{error:"Hotspots must intersect latest input.",requestId})}
      const effort=providerEffort(payload.reasoningEffort,providerSnapshot),modelInput = canvasCommandModelInput(payload, latestInput);
      progress.send("received");
      progress.send("preparing-image");
      const imageTransport=await prepareOutboundAtlas(payload.atlasImage);
      requestTrace=beginRequestTrace(requestId,ip,payload,modelInput,imageTransport,effort,providerSnapshot);
      saveLatestAtlas(payload.atlasImage,{requestId,action:payload.userAction,reasoningEffort:payload.reasoningEffort,providerEffort:effort,atlasSize:payload.atlasSize,visibleRect:payload.visibleRect,captureRect:payload.captureRect,sourceRect:payload.sourceRect,imageScale:payload.imageScale,latestInput,selectionContext:payload.selectionContext||null,focusInset:payload.focusInset||null,hotspotGrid:payload.hotspotGrid,changedBox:payload.changedBox});
      let attempts=0,activeAtlasImage=imageTransport.preferredImage;
      const requestModel=async(retryInstruction="")=>{
        attempts++;
        progress.send(retryInstruction?"retrying":"connecting",{attempt:attempts});
        const attemptProgress=(phase,details={})=>phase==="activity"?progress.activity():progress.send(phase,{attempt:attempts,...details});
        try{return await callModelWithTrace(requestTrace,attempts,modelInput,activeAtlasImage,retryInstruction,effort,clientController.signal,null,providerSnapshot,attemptProgress)}
        catch(error){
          const active=imageDataUrlParts(activeAtlasImage);
          if(!active||active.mimeType==="image/png"||imageTransport.fallbackUsed||!isImageFormatRejection(error))throw error;
          const format="webp",reason="upstream-webp-format-rejected";
          imageTransport.fallbackUsed=true;
          imageTransport.fallback={reason,from:active.mimeType,to:"image/png",upstreamStatus:error.status};
          activeAtlasImage=imageTransport.sourceImage;
          traceImageFallback(requestTrace,error,active.mimeType);
          log({type:"ai-image-format-fallback",requestId,ip,from:active.mimeType,to:"image/png",upstreamStatus:error.status});
          attempts++;
          progress.send("image-fallback",{attempt:attempts});
          const fallbackProgress=(phase,details={})=>phase==="activity"?progress.activity():progress.send(phase,{attempt:attempts,...details});
          return callModelWithTrace(requestTrace,attempts,modelInput,activeAtlasImage,retryInstruction,effort,clientController.signal,`png-fallback-after-${format}-rejection`,providerSnapshot,fallbackProgress);
        }
      };
      let model=await requestModel();
      if (providerSnapshot.local) ensureCurrentLocalRequest(localRun);
      saveLatestModelExchange(requestId,attempts,modelInput,"",model);
      const pluginCommandContext={changedBox:payload.changedBox,widgetEdit:payload.widgetEdit,...(payload.sketchInk?{sketchInk:payload.sketchInk}:{})},widgetPatchValidation={};
      model.result.commands=filterWidgetEditCommands(filterCapabilityCommands(resolveModelWidgetEditCommands(model.result,payload.widgetEdit,widgetPatchValidation),payload.animationEnabled,payload.plugins,Boolean(payload.widgetEdit),modelInput.widgetGeometry,pluginCommandContext),payload.widgetEdit);
      if(payload.widgetEdit)traceAttemptLocalValidation(requestTrace,attempts,model.result.commands.length>0,widgetPatchValidation.reason);
      const invalidTextLayout=hasInvalidTextLayout(model.result),invalidDraw=hasInvalidDrawCommand(model.result),manualEmpty=payload.userAction!=="auto"&&commandsForAction(model.result,payload.userAction).length===0,plotMissing=payload.userAction==="plot"&&!hasVisualCommand(model.result),
        invalidScene=(Boolean(pluginCommandContext.sceneError)||Boolean(payload.sketchInk))&&!payload.widgetEdit&&!model.result.commands.some(command=>command?.tool==="html_widget"),
        invalidNote=Boolean(pluginCommandContext.noteError)&&!payload.widgetEdit&&!model.result.commands.some(command=>command?.tool==="html_widget"),
        invalidLocalDiagram=Boolean(pluginCommandContext.localDiagramError)&&!payload.widgetEdit&&!model.result.commands.some(command=>command?.tool==="html_widget");
      if(payload.userAction!=="normalize"&&(invalidTextLayout||invalidDraw||manualEmpty||plotMissing||invalidScene||invalidNote||invalidLocalDiagram)){
        const reason=payload.widgetEdit&&manualEmpty?widgetPatchValidation.reason||"widget-patch-rejected":invalidLocalDiagram?"invalid-local-diagram":invalidScene?"invalid-scene":invalidNote?"invalid-note":invalidTextLayout?"invalid-text-layout":invalidDraw?"invalid-draw-command":manualEmpty?"empty-commands":"plot-without-visual";
        log({type:"ai-retry",requestId,ip,action:payload.userAction,reason});
        const safePatchReason=/^[a-z0-9-]+(?::[A-Za-z0-9_.-]{1,64})?$/.test(widgetPatchValidation.reason||"")?widgetPatchValidation.reason:"widget-patch-rejected",
          retry=invalidLocalDiagram?`Your ${pluginCommandContext.localDiagramKind} diagram failed PenEcho validation (${pluginCommandContext.localDiagramError}). Return exactly one html_widget command with pluginId "general" and a corrected ${pluginCommandContext.localDiagramKind} object that follows the local diagram contract. Omit html. No prose.`:invalidNote?`Your note card failed PenEcho validation: ${pluginCommandContext.noteError}. Return exactly one html_widget command with pluginId "general", sourceFormat "${NOTE_CARD.FORMAT}" and a corrected note object. No prose.`:invalidScene&&payload.sketchInk?`Your response did not contain a valid Animate sketch puppet rig${pluginCommandContext.sceneError?`: ${pluginCommandContext.sceneError}`:""}. Return exactly one html_widget command with pluginId "general", sourceFormat "penecho-scene+json" and scene {"engine":"puppet","subject":...,"parts":[{"id","ink":[stroke indices or "i:a-b"],"parent","pivot":[x,y],"motion":[{"type","amp","period","phase"}]}]} following the Animate sketch contract. No prose.`:invalidScene?`Your scene failed PenEcho validation: ${pluginCommandContext.sceneError}. Return exactly one html_widget command with pluginId "general", sourceFormat "penecho-scene+json" and a corrected scene object that follows the Motion scene contract. No prose.`:payload.widgetEdit?`Your widget patch failed local validation: ${safePatchReason}. Re-read the original virtual files and return the required final JSON with exactly one widget_patch command. Use only widgetEdit.patchFiles paths and existing widget.json keys. Copy context and removed lines character-for-character. Use one standard ---/+++ section per changed file with complete, correctly counted, ordered, non-overlapping hunks. The patch field must contain only the bare unified diff: no prose, fences, metadata, wrappers, unlisted files or full widget command.`:invalidDraw?"Your previous response contained a draw command that PenEcho cannot render. Rebuild it once and verify that types and items have equal lengths, every coordinate is an integer, each item matches the documented native draw encoding, and all geometry stays inside the canvas. Keep the native draw route for static drawings and Finish drawing. Use at most 64 items, 2048 numeric item values in total and 256 points per path; Finish drawing uses at most 48 items. Repair the invalid encoding without changing the requested content to HTML.":plotMissing?"Perform a second independent inspection using focusInset for transcription if available. The user explicitly selected plot. Return at least one renderable visual command. For a single-variable function, return plot_function with an ASCII expression using explicit multiplication such as 3*x. For z=f(x,y), return plot_function with surface:true. For static drawings prefer native draw; for supported 3D/animation/physics return a compact scene object without html. Use hand-written HTML only when built-in renderers cannot express the requirements. Do not answer with prose or draw_formula alone.":manualEmpty?MANUAL_EMPTY_RETRY:REINSPECTION_RETRY;
        model=await requestModel(retry);
        if (providerSnapshot.local) ensureCurrentLocalRequest(localRun);
        saveLatestModelExchange(requestId,attempts,modelInput,retry,model);
        const retryWidgetPatchValidation={};
        model.result.commands=filterWidgetEditCommands(filterCapabilityCommands(resolveModelWidgetEditCommands(model.result,payload.widgetEdit,retryWidgetPatchValidation),payload.animationEnabled,payload.plugins,Boolean(payload.widgetEdit),modelInput.widgetGeometry,pluginCommandContext),payload.widgetEdit);
        if(payload.widgetEdit)traceAttemptLocalValidation(requestTrace,attempts,model.result.commands.length>0,retryWidgetPatchValidation.reason);
        if(payload.widgetEdit&&model.result.commands.length===0){
          log({type:"ai-command-rejected",requestId,ip,reason:retryWidgetPatchValidation.reason||"widget-patch-rejected",attempt:attempts});
          const error=new Error("Model returned a widget patch that failed strict validation after retry.");
          error.name="ModelWidgetPatchError";
          throw error;
        }
      }
      const result=canvasCommandResult(model.result,payload,modelInput,pluginCommandContext,(type,more={})=>log({type,requestId,ip,...more}));
      if (pluginCommandContext.sceneError && !result.commands.length) {
        const error=new Error("Model returned no renderable scene after validation and retry.");
        error.name="ModelSceneError";
        throw error;
      }
      const loggedIntent=DEBUG_INTENTS.has(result.intent)?result.intent:"invalid",loggedTools=result.commands.map(c=>c?.tool).filter(tool=>DEBUG_TOOLS.has(tool));
      const sentImage=imageDataUrlParts(activeAtlasImage);
      const selectionLog=payload.selectionContext?{box:payload.selectionContext.box,closed:payload.selectionContext.closed,pointCount:payload.selectionContext.path.length}:null;
      log({ type:"ai", requestId, ip, action:payload.userAction, uiTheme:payload.uiTheme, provider:model.provider,model:model.model,effort:model.effort,atlasSize:payload.atlasSize,visibleRect:payload.visibleRect,captureRect:payload.captureRect,sourceRect:payload.sourceRect,imageScale:payload.imageScale,latestInput,selectionContext:selectionLog,hotspots:payload.hotspotGrid.hotspots.length,changedBox:payload.changedBox,imageTransport:{configuredFormat:imageTransport.encoding.configuredFormat,sourceMimeType:imageTransport.source.mimeType,sourceBytes:imageTransport.source.bytes,preferredMimeType:imageTransport.preferred.mimeType,preferredBytes:imageTransport.preferred.bytes,sentMimeType:sentImage?.mimeType||null,sentBytes:sentImage?.bytes||null,encodingStatus:imageTransport.encoding.status,fallbackUsed:imageTransport.fallbackUsed},upstreamStatus:model.status,status:200,elapsedMs:Date.now()-started,attempts,intent:loggedIntent,commandCount:result.commands.length,tools:loggedTools });
      const responseBody={...result,requestId,attempts};
      if (providerSnapshot.local) ensureCurrentLocalRequest(localRun);
      completeRequestTrace(requestTrace,"completed",200,responseBody);
      sendAiResponse(progress,res,200,responseBody);
    } catch (error) {
      if (clientController.signal.aborted) {
        log({ type:"ai", requestId, ip, status:499, elapsedMs:Date.now()-started, error:"Client cancelled request." });
        completeRequestTrace(requestTrace,"cancelled",499,null,error);
        if(localRun?.superseded){if(!res.destroyed)res.destroy()}
        else if(!res.writableEnded&&!res.destroyed)sendAiResponse(progress,res,409,{error:"Request was cancelled.",requestId});
        return;
      }
      const clientError = error.message === "Invalid JSON" || error.message === "Request too large";
      const timedOut=error?.name==="AbortError"||error?.message==="This operation was aborted";
      const upstreamStatus = Number.isInteger(error.status) && error.status >= 400 && error.status <= 599 ? error.status : null,
        code = clientError ? 400 : timedOut ? 504 : upstreamStatus || 502;
      log({ type:"ai", requestId, ip, status:code, elapsedMs:Date.now()-started, error:clientError?"client-error":timedOut?"timeout":upstreamStatus?"upstream-error":"model-error", ...(REQUEST_TRACE_ENABLED ? { failure:compactErrorLog(error) } : {}) });
      const userMessage=publicModelError(error,{clientError,timedOut,upstreamStatus,provider:providerSnapshot});
      const responseBody={error:userMessage,requestId,...(error.code==="CONNECTION_STALE"?{errorCode:error.code}: {})};
      completeRequestTrace(requestTrace,timedOut?"timeout":"failed",code,responseBody,error);
      sendAiResponse(progress,res,code,responseBody);
    } finally {
      finishLocalRequest(localRun);
      req.removeListener("aborted", abortForDisconnect);
      res.removeListener("close", abortForDisconnect);
    }
    return;
  }
  return NEXT;
}

module.exports = { commandRoutes };
