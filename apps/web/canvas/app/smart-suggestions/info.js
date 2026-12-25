// What is said about how suggestions are made, and who has them.
  function penechoLLMRankSentence(rank) {
    const status = smartSuggest.status, result = smartSuggest.lastResult, allowance = suggestionAllowance();
    if (smartSuggest.bar?.cluster?.result) {
      if (rank === "ranked" || rank === "refreshing") return suggestionCopy("PenEchoLLM ranked the next actions from this result and nearby context.", "PenEchoLLM 已根据新结果和周围内容推荐后续操作。");
      if (rank === "pending") return suggestionCopy("PenEchoLLM is reading this result to suggest what to do next…", "PenEchoLLM 正在分析新结果，推荐下一步……");
      return suggestionCopy("Next-action ranking is currently unavailable.", "暂时无法分析后续操作。");
    }
    if (rank === "ranked" || rank === "refreshing") {
      const latency = result?.latencyMs ? suggestionCopy(` in ${(result.latencyMs / 1000).toFixed(1)} s`, `（${(result.latencyMs / 1000).toFixed(1)} 秒）`) : "",
        charge = result?.cached ? suggestionCopy(" Same ink as before: no charge.", "与之前相同的笔迹：不计次。")
          : result?.chargedCredits > 0 ? suggestionCopy(` Used ${result.chargedCredits} credit.`, `消耗 ${result.chargedCredits} 积分。`) : "";
      return suggestionCopy(`PenEchoLLM ranked these actions for your ink${latency}.`, `PenEchoLLM 已根据你的笔迹排序这些操作${latency}。`) + charge
        + (rank === "refreshing" ? suggestionCopy(" Updating for your newest strokes…", " 正在根据最新笔画更新……") : "");
    }
    if (rank === "pending") return suggestionCopy("Instant suggestions shown. PenEchoLLM is reading your ink to rank them…", "已显示即时建议，PenEchoLLM 正在识别笔迹并排序……");
    if (!smartSuggest.enabled) return suggestionCopy("Automatic suggestions are off.", "自动提示已关闭。");
    if (allowance?.blocked) return suggestionCopy("Instant suggestions only: today's PenEchoLLM allowance is used.", "仅即时建议：今日 PenEchoLLM 次数已用完。");
    if (!smartSuggest.available) return suggestionCopy("Instant suggestions from this device. PenEchoLLM ranking is unavailable; the next suggestion will retry.", "来自本机的即时建议。PenEchoLLM 排序暂不可用，下次触发建议时会重试。");
    if (status?.state === "failed") return suggestionCopy("Instant suggestions only: PenEchoLLM did not answer. It will retry.", "仅即时建议：PenEchoLLM 暂未响应，稍后会重试。");
    return suggestionCopy("Instant suggestions from this device.", "来自本机的即时建议。");
  }
  // A small badge usable anywhere (Assist bar, Widget panel).
  function penechoLLMBadge(rank, labelText, tag = "span", quotaText = "") {
    const badge = document.createElement(tag), glyph = document.createElement("span"), label = document.createElement("span"), quota = document.createElement("span");
    badge.className = "penecho-llm-badge";
    badge.dataset.rank = rank;
    glyph.className = "penecho-llm-glyph";
    glyph.setAttribute("aria-hidden", "true");
    glyph.textContent = "✦";
    label.className = "penecho-llm-label";
    label.textContent = labelText;
    if (rank === "pending" && labelText) {
      const shine = document.createElement("span");
      shine.className = "penecho-llm-shine";
      shine.dataset.text = labelText;
      shine.setAttribute("aria-hidden", "true");
      label.append(shine);
    }
    // The allowance is its own part, so a warning colour never hides the source.
    quota.className = "penecho-llm-quota";
    quota.textContent = quotaText;
    badge.append(glyph, label, quota);
    return badge;
  }
  function assistSparkControl(rank) {
    const allowance = suggestionAllowance(), short = suggestionAllowanceShort(allowance),
      name = rank === "local" ? "" : rank === "pending" ? suggestionCopy("PenEchoLLM…", "PenEchoLLM…") : "PenEchoLLM",
      spark = penechoLLMBadge(rank, name, "button", short);
    spark.type = "button";
    spark.classList.add("assist-spark");
    spark.classList.toggle("is-low", Boolean(allowance?.low || allowance?.blocked));
    spark.title = penechoLLMRankSentence(rank);
    // The spark is compact; hover, focus or a tap reveals the words and details.
    spark.setAttribute("aria-label", [spark.title, ...suggestionAllowanceLines(allowance)].join(" "));
    spark.setAttribute("aria-expanded", "false");
    spark.addEventListener("pointerdown", event => event.stopPropagation());
    spark.addEventListener("click", event => {
      event.stopPropagation();
      const bar = smartSuggest.bar;
      if (!bar) return;
      bar.info = !bar.info;
      syncAssistLlmInfo(bar);
    });
    return spark;
  }
  // The detail row: ranking source, allowance, and the next step for this tier.
  function syncAssistLlmInfo(bar) {
    const element = bar?.element;
    if (!element) return;
    element.querySelector(".assist-llm-info")?.remove();
    const spark = element.querySelector(".assist-spark");
    spark?.setAttribute("aria-expanded", String(Boolean(bar.info)));
    if (!bar.info || bar.mode !== "suggest") { positionAssist(); return; }
    const info = document.createElement("div"), allowance = suggestionAllowance();
    info.className = "assist-llm-info";
    info.setAttribute("role", "status");
    for (const text of [penechoLLMRankSentence(element.dataset.rank || "local"), ...suggestionAllowanceLines(allowance)]) {
      const line = document.createElement("span");
      line.textContent = text;
      info.append(line);
    }
    const actions = document.createElement("div");
    actions.className = "assist-llm-info-actions";
    const button = (label, action) => {
      const node = document.createElement("button");
      node.type = "button";
      node.textContent = label;
      node.addEventListener("pointerdown", event => event.stopPropagation());
      node.addEventListener("click", async event => { event.stopPropagation(); node.disabled = true; try { await action(); } catch (error) { setStatus(String(error?.message || error)); } finally { node.disabled = false; } });
      actions.append(node);
    };
    if (allowance?.tier === "guest") button(suggestionCopy("Sign in", "登录"), () => window.PenEchoCloudSettings?.signIn(() => void refreshSmartSuggestAvailability()));
    if (allowance && allowance.tier !== "guest" && allowance.tier !== "subscriber" && typeof openSettings === "function") button(suggestionCopy("Spending settings", "积分设置"), () => {
      hideAssist("settings");
      if (typeof window.projectLinesOpenCanvasAiSettings === "function" && window.projectLinesOpenCanvasAiSettings()) return;
      openSettings();
    });
    if (allowance && allowance.tier !== "subscriber") button(suggestionCopy("Plans & credits", "订阅／积分"), () => window.open(new URL("/dashboard.html#billing", window.PenEchoCloudSettings?.origin() || window.PENECHO_CONFIG?.cloudOrigin || location.origin).href, "_blank", "noopener"));
    if (actions.childElementCount) info.append(actions);
    element.append(info);
    positionAssist();
  }
  // Local → PenEchoLLM: update chips in place and light up the ranking status.
  function assistAnimateRanking(element, previousRank) {
    const rank = element.dataset.rank;
    if (!(rank === "ranked" || rank === "refreshing") || previousRank !== "pending" && previousRank !== "local") return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    element.classList.remove("just-ranked");
    void element.offsetWidth;
    element.classList.add("just-ranked");
    setTimeout(() => element.classList.remove("just-ranked"), 1800);
  }
  // Settings: the same allowance, for every tier.
  function refreshSuggestionAllowanceStatus() {
    const help = document.querySelector("#smartSuggestToggleHelp");
    if (!help) return;
    let line = document.querySelector("#suggestionAllowanceStatus");
    if (!line) {
      line = document.createElement("small");
      line.id = "suggestionAllowanceStatus";
      line.className = "suggestion-allowance-status";
      help.after(line);
    }
    const allowance = suggestionAllowance(), lines = suggestionAllowanceLines(allowance);
    line.hidden = !lines.length;
    line.dataset.tier = allowance?.tier || "";
    line.classList.toggle("is-low", Boolean(allowance?.low || allowance?.blocked));
    line.textContent = lines.length ? `PenEchoLLM · ${lines.join(" ")}` : "";
    // The PenEcho Agent Suggest tab shows the same allowance.
  }
  function suggestionApiPath(suffix="") { return `${window.PENECHO_CONFIG?.runtime === "cloud" ? "/api/v1/apps/penecho-llm/suggest" : "/api/suggest"}${suffix}`; }
  function updateSuggestionAccess(data, { status = false } = {}) {
    const access=data?.access || data?.details?.access;
    if(access) {
      if (!status) {
        // An actual action has newer allowance than a status request admitted
        // before it. Detach that check even when its transport ignores abort.
        invalidateSmartSuggestAvailability();
        smartSuggest.available = true;
        Object.assign(smartSuggest.availability, { checkedAt:Date.now(), nextAt:Date.now()+30000 });
      }
      smartSuggest.access=access;
      // Allowance changes must update even while the pointer holds action ranking.
      const element=smartSuggest.bar?.mode==="suggest"&&smartSuggest.bar.element;
      if(element) {
        element.querySelector(".assist-access-notice")?.remove();
        const notice=suggestionAccessNotice();if(notice)element.append(notice);
        element.classList.toggle("has-access-notice",Boolean(notice));
        const spark=element.querySelector(".assist-spark");
        if(spark)spark.replaceWith(assistSparkControl(element.dataset.rank||"local"));
        if(smartSuggest.bar.info)syncAssistLlmInfo(smartSuggest.bar);
        positionAssist();
      }
      if(typeof requestInteractionLayerRender==="function")requestInteractionLayerRender();
    }
    refreshSuggestionSpendingControl();
    refreshSuggestionAllowanceStatus();
  }
  async function setSuggestionSpending(paidEnabled,dailyCreditLimit) {
    const accountSequence=smartSuggestAccountSequence;
    const response=await fetch(suggestionApiPath("/preferences"),{method:"POST",credentials:"same-origin",headers:authenticatedApiHeaders({"Content-Type":"application/json","X-PenEcho-Suggest":"1"}),body:JSON.stringify({paidEnabled,...(dailyCreditLimit===undefined?{}:{dailyCreditLimit})})});
    const data=await response.json();
    if(accountSequence!==smartSuggestAccountSequence)return;
    updateSuggestionAccess(data);
    if(!response.ok)throw new Error(data.message || data.error || "Could not update suggestion spending.");
    await refreshSmartSuggestAvailability();smartSuggest.lastKey="";smartSuggest.pausedUntil=0;scheduleAssist();
  }
  function suggestionAccessNotice() {
    if(!suggestionAccessBlocked())return null;
    const access=smartSuggest.access,zh=state.language==="zh",wrap=document.createElement("div"),text=document.createElement("span");
    wrap.className="assist-access-notice";wrap.setAttribute("role","status");
    const guest=!access.signedIn,reason=access.reason,limit=Number.isFinite(access.freeLimit)?access.freeLimit:(guest?200:500),price=Number.isFinite(access.price)&&access.price>0?access.price:0.1,reset=suggestionResetText(access.resetsAt),resetText=reset?(zh?`${reset} 重置。`:` Resets at ${reset}.`):"";
    text.textContent=(guest?(reason==="guest_capacity"?(zh?"免费体验暂时繁忙，登录后继续使用。":"Free trials are busy. Sign in to continue."):(zh?`今日 ${limit} 次免费体验已用完，登录后每天可获得更多免费次数。`:`Today's ${limit} free trial suggestions are used. Sign in for more every day.`))
      :reason==="insufficient_credits"?(zh?"积分不足，充值或订阅后继续使用。":"Not enough credits. Add credits or subscribe to continue.")
      :reason==="daily_spend_limit"?(zh?"已达到今日智能建议积分上限，可在设置中调整。":"Today's suggestion spending limit is reached. You can raise it in Settings.")
      :(zh?`今日 ${limit} 次免费智能建议已用完，继续使用为 ${price} 积分／次。`:`Today's ${limit} free suggestions are used. Continue for ${price} credit each.`))+(reason==="guest_capacity"?"":resetText);
    wrap.append(text);
    const button=(label,action)=>{const node=document.createElement("button");node.type="button";node.textContent=label;node.addEventListener("pointerdown",e=>e.stopPropagation());node.addEventListener("click",async e=>{e.stopPropagation();node.disabled=true;try{await action();}catch(error){text.textContent=error.message;}finally{node.disabled=false;}});wrap.append(node);};
    if(guest)button(zh?"登录":"Sign in",()=>window.PenEchoCloudSettings?.signIn(()=>void refreshSmartSuggestAvailability()));
    else {
      if(reason==="paid_consent_required")button(zh?"开启积分续用":"Use credits",()=>setSuggestionSpending(true));
      button(zh?"查看订阅 / 积分":"Subscriptions / credits",()=>window.open(new URL("/dashboard.html#billing",window.PenEchoCloudSettings?.origin() || window.PENECHO_CONFIG?.cloudOrigin || location.origin).href,"_blank","noopener"));
    }
    return wrap;
  }
  function refreshSuggestionSpendingControl() {
    const control=document.querySelector("#suggestionSpendingControl");if(!control)return;
    const access=smartSuggest.access,zh=state.language==="zh";
    control.hidden=!access?.signedIn||access.subscribed;
    control.querySelector("input[type=checkbox]").checked=access?.paidEnabled===true;
    control.querySelector("input[type=number]").value=access?.dailyCreditLimit??50;
    control.querySelector("[data-suggest-spent]").textContent=zh?`今日已用 ${access?.spentToday||0} 积分`:`${access?.spentToday||0} credits used today`;
  }
  function syncSmartSuggestToggle() {
    if (!smartSuggestToggle) return;
    smartSuggestToggle.classList.toggle("on", smartSuggest.enabled);
    smartSuggestToggle.setAttribute("aria-checked", String(smartSuggest.enabled));
  }
  function setSmartSuggestEnabled(enabled) {
    smartSuggest.enabled = Boolean(enabled);
    try { localStorage.setItem(SMART_SUGGEST_STORAGE_KEY, String(smartSuggest.enabled)); } catch {}
    if (!smartSuggest.enabled) {
      invalidateSmartSuggestAvailability();
      cancelSmartSuggest("disabled");
      stopAssistShapeTool();
    }
    else { smartSuggest.cooldown = {}; smartSuggest.failures = 0; smartSuggest.pausedUntil = 0; smartSuggest.lastKey = ""; smartSuggest.retries = 0; void refreshSmartSuggestAvailability({ force:true, reason:"enabled" }); scheduleAssist(); }
    syncSmartSuggestToggle();
    if (state.selection?.phase === "active") assistRefresh("setting-changed");
    requestInteractionLayerRender();
  }
  function smartSuggestSyncDocument() {
    const id = canvasDocumentsCurrent().id;
    if (smartSuggest.documentId === id) return;
    cancelSmartSuggest("document-changed");
    if(typeof assistAgentDocumentChanged === "function")assistAgentDocumentChanged();
    smartSuggest.sequence++;
    Object.assign(smartSuggest, { documentId:id, strokes:[], consumedStrokeId:0, dismissedStrokeId:0, dismissedObjectKey:"", evaluatedStrokeId:0, writingMs:0, localReadyAt:0, inkReadyAt:0, lastKey:"", retryKey:"", retries:0, failures:0, pausedUntil:0, cooldown:{}, profile:{}, recent:[], jev:null, analysisKey:"", analysis:null, selection:null, selectionKey:"", dismissedSelection:null, reopenTap:null });
  }
  function smartSuggestRecent(entry) {
    smartSuggest.recent.push(entry);
    if (smartSuggest.recent.length > 8) smartSuggest.recent.shift();
  }

  // ---------- Stroke log (vectors survive only here; ink itself is raster) ----------
  function smartSuggestWritingTier() {
    return smartSuggest.writingMs <= SMART_SUGGEST_SHORT_WRITING_MS ? "short"
      : smartSuggest.writingMs <= SMART_SUGGEST_LONG_WRITING_MS ? "medium" : "long";
  }
  function smartSuggestCandidateValid(candidate, cluster = null) {
    if (!candidate || candidate.epoch !== smartSuggest.inkEpoch || candidate.documentId !== canvasDocumentsCurrent().id || !smartSuggest.enabled) return false;
    const cutoff = Math.max(smartSuggest.consumedStrokeId, smartSuggest.dismissedStrokeId);
    if (candidate.strokes.some(stroke => stroke.id <= cutoff || !state.history.includes(stroke.historyEntry))) return false;
    const input = smartSuggestObjectInput();
    if ((candidate.objectKey || "") !== input.objectKey || candidate.objects?.some(object => !input.objects.some(current => current.item === object.item))) return false;
    return !cluster || !cluster.selection && !cluster.result && candidate.strokes.every(stroke => cluster.strokes.includes(stroke));
  }
  function smartSuggestUseNextCandidate() {
    if (state.drawing) return false;
    const candidate = smartSuggest.nextCandidate, cluster = smartSuggestCluster();
    smartSuggest.nextCandidate = null;
    if (cluster && smartSuggestCandidateValid(candidate, cluster) && (!smartSuggest.jev || candidate.sequence > (smartSuggest.jev.sequence || 0))) {
      smartSuggest.jev = candidate;
      smartSuggest.lastResult = candidate.lastResult;
      return true;
    }
    return false;
  }
  function assistSyncWriting(bar = smartSuggest.bar) {
    if (!bar) return false;
    // Hold-to-snap is stroke feedback; every actionable Assist state stays hidden.
    const writing = bar.mode !== "hold" && Boolean(state.drawing
      || !bar.target?.selection && !smartSuggestReopenedInk() && performance.now() < smartSuggest.localReadyAt);
    if (bar.writing !== writing) {
      bar.writing = writing;
      bar.element.classList.toggle("is-writing", writing);
      bar.element.inert = writing;
    }
    return writing;
  }
