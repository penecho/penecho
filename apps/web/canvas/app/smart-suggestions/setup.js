// Suggestions beside new ink: limits and state.
  // PenEcho Assist (smart suggestions v2).
  //
  // Help is always one tap away beside the newest ink:
  //   1. after 500 ms of pen-up quiet, local predictions appear (no network);
  //   2. PenEchoLLM waits for quiet, ranks all pending input, then clears its dirty masks;
  //   3. a tapped action shows its progress, then Keep / Retry and follow-ups;
  //   4. "Ask" sends a typed question scoped to the ink;
  //   5. shape tools and instant graphs live in the same bar and the toolbar.
  // PenEchoLLM failures only remove the re-ranking; the local help remains.
  const SMART_SUGGEST = window.PENECHO_SMART_SUGGEST || null,
    SMART_SUGGEST_STORAGE_KEY = "penecho-smart-suggestions",
    SMART_SUGGEST_PRIOR_KEY = "penecho-smart-suggestions-instant-prior",
    ASSIST_LOCAL_DELAY_MS = 500,
    ASSIST_INK_CLEARANCE_PX = 80,
    ASSIST_MASK_CELL = 4,
    SMART_SUGGEST_RANK_DELAY_MS = 100,
    SMART_SUGGEST_CONTINUED_RANK_DELAY_MS = 500,
    ASSIST_NAVIGATION_SETTLE_MS = 120,
    SMART_SUGGEST_SHORT_WRITING_MS = 3000,
    SMART_SUGGEST_LONG_WRITING_MS = 10000,
    SMART_SUGGEST_TIMEOUT_MS = 44000,
    SMART_SUGGEST_HOLD_MS = 520,
    SMART_SUGGEST_HOLD_SLOP_PX = 8,
    SMART_SUGGEST_SNAP_SLOP_PX = 18,
    SMART_SUGGEST_MAX_STROKES = 64,
    SMART_SUGGEST_CROP_SIDE = 512,
    SMART_SUGGEST_IMAGE_MAX_CHARS = 256 * 1024,
    smartSuggestLayer = document.querySelector("#smartSuggestLayer"),
    smartSuggestToggle = document.querySelector("#smartSuggestToggle"),
    assistToolsButton = document.querySelector("#assistToolsBtn"),
    // On a wide Canvas, ink suggestions sit inside the AI bar in place of its settings.
    assistAiBar = document.querySelector("#aiToolsSection"),
    assistAiRun = assistAiBar?.querySelector("#aiToolbarRun"),
    assistAiBarWide = window.matchMedia?.("(min-width: 701px)"),
    assistAiBarBesidePanel = window.matchMedia?.("(min-width: 901px)"),
    smartSuggest = {
      enabled:(() => { try { return localStorage.getItem(SMART_SUGGEST_STORAGE_KEY) === "true"; } catch { return false; } })(),
      available:window.PENECHO_CONFIG?.smartSuggestions === true,
      access:null,
      availability:{ pending:null, controller:null, checkedAt:0, nextAt:0, retryAfterAt:0, failures:0, authRequired:false },
      strokes:[],
      nextStrokeId:1,
      savingSidebarTask:false,
      consumedStrokeId:0,
      dismissedStrokeId:0,
      dismissedObjectKey:"",
      evaluatedStrokeId:0,
      timer:0,
      localTimer:0,
      holdTimer:0,
      controller:null,
      rerun:false,
      deferred:false,
      writingMs:0,
      localReadyAt:0,
      inkReadyAt:0,
      inkEpoch:0,
      request:null,
      nextCandidate:null,
      sequence:0,
      profile:{},
      // Per-device instant-order evidence (PenEchoLLM rankings and taps); never sent.
      instantPrior:(() => {
        try { const value = JSON.parse(localStorage.getItem(SMART_SUGGEST_PRIOR_KEY) || "{}"); return value && typeof value === "object" && !Array.isArray(value) ? value : {}; }
        catch { return {}; }
      })(),
      cuesKey:"",
      cues:null,
      cooldown:{},
      recent:[],
      failures:0,
      pausedUntil:0,
      lastKey:"",
      documentId:null,
      retryKey:"",
      retries:0,
      jev:null,
      bar:null,
      frame:0,
      shapeTool:null,
      shapeGesture:null,
      analysisKey:"",
      analysis:null,
      selection:null,
      selectionKey:"",
      selectionVersion:0,
      dismissedSelection:null,
      dismissTap:null,
      reopenTap:null,
      resultSequence:0,
      requests:new Map(),
    };

  // Local Assist (instant predictions, shapes, tools) needs only the setting;
  // PenEchoLLM re-ranking additionally needs a configured relay.
  function smartSuggestActive() {
    if (globalThis.PENECHO_CONFIG?.guestCanvas) return false;
    return Boolean(SMART_SUGGEST && smartSuggestLayer && (smartSuggest.enabled || state.selection?.phase === "active"));
  }
  function smartSuggestRemote() {
    return smartSuggest.enabled && smartSuggestActive() && smartSuggest.available && !suggestionAccessBlocked();
  }
  function suggestionAccessBlocked() {
    if (globalThis.PENECHO_CONFIG?.guestCanvas) return true;
    const access=smartSuggest.access;
    return Boolean(access?.reason && (!access.resetsAt || access.resetsAt>Date.now()));
  }
  // ---------- PenEchoLLM status: who ranked these actions, and what is left ----------
  // Local predictions appear after pen-up quiet; PenEchoLLM re-ranks them a moment
  // later. The bar says which one the person is looking at, animates the
  // change, and makes the daily allowance (guest trial, free account, credit
  // continuation or subscription) visible before it runs out.
  function suggestionCopy(en, zh) { return state.language === "zh" ? zh : en; }
  function suggestionAllowance() {
    const access = smartSuggest.access;
    if (!access) return null;
    const limit = Number.isFinite(access.freeLimit) ? access.freeLimit : null,
      remaining = Number.isFinite(access.remaining) ? access.remaining : null,
      tier = access.subscribed ? "subscriber" : !access.signedIn ? "guest" : remaining > 0 ? "free" : access.paidEnabled ? "credits" : "free";
    return {
      tier, limit, remaining, used:Number(access.used) || 0,
      low:(tier === "guest" || tier === "free") && remaining !== null && limit ? remaining <= Math.max(10, Math.round(limit * 0.1)) : false,
      price:Number.isFinite(access.price) ? access.price : 0.1, spent:Number(access.spentToday) || 0,
      dailyLimit:Number.isFinite(access.dailyCreditLimit) ? access.dailyCreditLimit : null, resetsAt:access.resetsAt || 0,
      blocked:suggestionAccessBlocked(), reason:access.reason || null,
    };
  }
  function suggestionResetText(resetsAt) {
    if (!resetsAt) return "";
    try { return new Date(resetsAt).toLocaleTimeString(state.language === "zh" ? "zh-CN" : undefined, { hour:"2-digit", minute:"2-digit" }); } catch { return ""; }
  }
  // The few words beside the spark: only what the person should notice.
  function suggestionAllowanceShort(allowance) {
    if (!allowance) return "";
    if (allowance.blocked) return suggestionCopy("limit reached", "已达上限");
    if (allowance.tier === "credits") return suggestionCopy(`${allowance.price} credit`, `${allowance.price} 积分/次`);
    if ((allowance.tier === "guest" || allowance.tier === "free") && allowance.low) return suggestionCopy(`${allowance.remaining} left`, `剩 ${allowance.remaining} 次`);
    return "";
  }
  function suggestionAllowanceLines(allowance) {
    if (!allowance) return [];
    const reset = suggestionResetText(allowance.resetsAt), lines = [];
    if (allowance.tier === "subscriber") lines.push(suggestionCopy("Unlimited PenEchoLLM with your subscription.", "订阅权益：PenEchoLLM 不限次数。"));
    else if (allowance.tier === "guest") lines.push(allowance.remaining > 0
      ? suggestionCopy(`Free trial: ${allowance.remaining} of ${allowance.limit} left today. Sign in for more free suggestions every day.`, `免费体验：今日还剩 ${allowance.remaining}／${allowance.limit} 次。登录后每天可获得更多免费次数。`)
      : suggestionCopy(`Today's ${allowance.limit} free trial suggestions are used. Sign in to continue.`, `今日 ${allowance.limit} 次免费体验已用完，登录后继续使用。`));
    else if (allowance.tier === "credits") lines.push(suggestionCopy(
      `Free suggestions used today. Continuing at ${allowance.price} credit each · ${allowance.spent}${allowance.dailyLimit ? ` of ${allowance.dailyLimit}` : ""} credits today.`,
      `今日免费次数已用完，正在以 ${allowance.price} 积分／次继续使用 · 今日已用 ${allowance.spent}${allowance.dailyLimit ? `／${allowance.dailyLimit}` : ""} 积分。`));
    else lines.push(allowance.remaining > 0
      ? suggestionCopy(`${allowance.remaining} of ${allowance.limit} free suggestions left today.`, `今日免费建议还剩 ${allowance.remaining}／${allowance.limit} 次。`)
      : suggestionCopy(`Today's ${allowance.limit} free suggestions are used. Turn on credits (${allowance.price} each) or subscribe to continue.`, `今日 ${allowance.limit} 次免费建议已用完。开启积分续用（${allowance.price} 积分／次）或订阅后继续。`));
    if (reset && allowance.tier !== "subscriber") lines.push(suggestionCopy(`Resets at ${reset}.`, `${reset} 重置。`));
    return lines;
  }
  // Which ranking the bar shows for this ink:
  //   ranked     PenEchoLLM ordered these actions
  //   refreshing ranked, and newer strokes are being analysed
  //   pending    instant local order; PenEchoLLM is on its way
  //   local      instant local order only (off, unavailable, limit or failure)
  function penechoLLMRankState(cluster, view) {
    const remote = smartSuggestRemote(), busy = Boolean(smartSuggest.controller || smartSuggest.timer);
    if (view?.source === "penecho-llm") return busy && remote ? "refreshing" : "ranked";
    if (!remote || !cluster) return "local";
    if (busy) return "pending";
    return "local";
  }
