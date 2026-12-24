// Sending a new Line.
// ---------- Submit: draft/note on a new Line, or a job for the Orchestrator ----------
async function quickStartSubmit(form, { alt = false } = {}) {
  const key = form?.dataset?.comp || QS_KEY, c = comp(key);
  let rawText = c.text.trim();
  if (c.sending || QS.sending || QS.launching) return;
  const orch = qsIsOrch(), chosenProj = qsSelectedProject();
  const chosen = orch ? qsOrchChosen() : null;
  if (orch && !chosen) {
    toast('Turn on “Show in agent pickers” in Settings → Agents to start an Orchestrator.');
    qsFocusInput();
    return;
  }
  const asNote = qsIsNoteMode(c);
  // Cmd/Ctrl+Enter flips between Send to AI (draft) and Save as note, matching the Line composer.
  const mode = alt ? (asNote ? 'draft' : 'note') : (asNote ? 'note' : 'draft');
  const sendingToAi = orch || mode !== 'note';
  const slashWf0 = sendingToAi ? qsParseSlashWorkflow(rawText) : { matched:false, workflow:'', text:rawText };
  let text = slashWf0.matched ? slashWf0.text : rawText;
  if (slashWf0.matched && !text && !c.files.length) {
    toast(typeof slashWorkflowHint === 'function' ? slashWorkflowHint(slashWf0.workflow) : 'Say what Goal Loop should achieve after /goal.');
    qsFocusInput($('.cmp-input', form || $('#qsRoot .qs-composer')));
    return;
  }
  if (!rawText && !c.files.length) { qsFocusInput($('.cmp-input', form || $('#qsRoot .qs-composer'))); return; }

  // Fence on any background Canvas save before copying c.files, calling qsPrepareFilesForTarget, or clearing the composer,
  // so cross-project Quick Start always copies the reconciled full-resolution server PNG rather than the 320px blob: preview.
  const pendingSaves = (c.files || []).filter(f => f && (f.savingSource || f.saveFailed));
  if (pendingSaves.length) {
    c.sending = true;
    QS.sending = true;
    const liveForm = (typeof $$ === 'function' ? $$('.composer').find(x => x.dataset?.comp === key) : null) || form;
    if (liveForm && typeof syncComposer === 'function') syncComposer(liveForm);
    let saveErr = '';
    try {
      for (const f of pendingSaves) {
        if (f.saveFailed) {
          saveErr = f.saveError || 'This Canvas could not be saved. Reopen it to try again.';
          break;
        }
        const source = f.savingSource;
        if (!source) continue;
        const pid = f.projectId || (typeof project === 'function' ? project()?.id : '') || '';
        if (typeof window !== 'undefined' && typeof window.PenEchoCanvasShell?.awaitSave === 'function') {
          const res = await window.PenEchoCanvasShell.awaitSave(pid, source);
          if (res?.failed || f.saveFailed) {
            if (!res?.timedOut) f.saveFailed = true;
            f.saveError = res?.error || f.saveError || 'This Canvas could not be saved.';
            saveErr = f.saveError;
            break;
          }
          if (res && typeof res.picture === 'string' && res.picture) f.path = res.picture;
          if (f.path && (!f.url || String(f.url).startsWith('blob:'))) {
            const fileProj = (typeof project === 'function' && project(pid)) || { id:pid };
            if (typeof drawingFileUrl === 'function') {
              f.url = drawingFileUrl(fileProj, f.path, res?.pictureMtime || f.editedAt || Date.now());
            } else if (typeof apiUrl === 'function' && typeof pathFor === 'function') {
              const v = res?.pictureMtime != null && Number.isFinite(Number(res.pictureMtime)) ? `&v=${Math.round(Number(res.pictureMtime))}` : '';
              f.url = apiUrl(`${pathFor(pid)}/file?path=${encodeURIComponent(f.path)}${v}`);
            }
          }
          delete f.savingSource;
        }
      }
    } catch (error) {
      saveErr = String(error?.message || error || 'This Canvas could not be saved.');
    } finally {
      delete c.sending;
      QS.sending = false;
      QS.sendingMode = '';
    }
    if (saveErr) {
      const live = (typeof $$ === 'function' ? $$('.composer').find(x => x.dataset?.comp === key) : null) || form;
      if (live && typeof syncComposer === 'function') syncComposer(live);
      if (typeof refreshQuickStart === 'function') refreshQuickStart();
      toast(saveErr);
      return;
    }
    rawText = c.text.trim();
    const slashWfAfter = sendingToAi ? qsParseSlashWorkflow(rawText) : { matched:false, workflow:'', text:rawText };
    text = slashWfAfter.matched ? slashWfAfter.text : rawText;
    if (slashWfAfter.matched && !text && !c.files.length) {
      const live = (typeof $$ === 'function' ? $$('.composer').find(x => x.dataset?.comp === key) : null) || form;
      if (live && typeof syncComposer === 'function') syncComposer(live);
      if (typeof refreshQuickStart === 'function') refreshQuickStart();
      toast(typeof slashWorkflowHint === 'function' ? slashWorkflowHint(slashWfAfter.workflow) : 'Say what Goal Loop should achieve after /goal.');
      qsFocusInput($('.cmp-input', live || $('#qsRoot .qs-composer')));
      return;
    }
    if (!text && !c.files.length) {
      const live = (typeof $$ === 'function' ? $$('.composer').find(x => x.dataset?.comp === key) : null) || form;
      if (live && typeof syncComposer === 'function') syncComposer(live);
      if (typeof refreshQuickStart === 'function') refreshQuickStart();
      return;
    }
  }

  if (chosenProj) qsWriteOrchSaved(Boolean(QS.orchOn));

  const saveLater = alt ? QS.orchMode !== 'later' : QS.orchMode === 'later';
  const slashWf = sendingToAi ? qsParseSlashWorkflow(c.text.trim()) : { matched:false, workflow:'', text:c.text.trim() };
  text = slashWf.matched ? slashWf.text : c.text.trim();
  // What the box refers to, kept for a failed send, and the schedule's id added behind the person's words.
  const refs = [...(c.refers || [])];
  const scheduleRefs = refs.filter(ref => ref && ref.schedule);
  const withSchedule = words => scheduleRefs.length ? [String(words || '').trim(), ...scheduleRefs.map(qsScheduleRefLine)].filter(Boolean).join('\n\n') : words;

  // Instant optimistic launch: animate straight into the new Line without showing "Starting…" / "Sending…",
  // and upload files + persist/start on the server in the background.
  if (typeof showAtOnce === 'function' && typeof saveBehind === 'function' && typeof withFinishedStop === 'function') {
    let targetId = chosenProj ? chosenProj.id : (quickLines()?.id || '');
    let targetSummary = chosenProj || quickLines() || null;
    if (!targetId) {
      QS.launching = true;
      try {
        const q = await ensureQuickLines();
        targetId = q?.id || 'quick-lines';
        targetSummary = q || quickLines() || null;
      } catch (error) {
        QS.launching = false;
        toast(error.message);
        return;
      }
      QS.launching = false;
    }

    const hadLoadedState = Boolean(S.data[targetId] && !S.data[targetId].provisional);
    const savedBranchTarget = QS.branchTarget ? { ...QS.branchTarget } : null;
    const branchTarget = hadLoadedState && chosenProj ? qsBranchTargetFor(S.data[targetId], savedBranchTarget) : savedBranchTarget;
    const initialPlace = chosenProj
      ? (hadLoadedState && typeof targetBody === 'function' ? targetBody(S.data[targetId], branchTarget) : qsFallbackPlace(branchTarget, chosenProj))
      : {};
    const rawFiles = [...c.files];
    const make = c.flags.make || null;
    const eff = qsEffectiveHelpers(c);
    const wfBody = slashWf.matched ? { workflows:true, workflow:slashWf.workflow } : qsWorkflowBody(c);
    const chl = { ...window.CodeMapImpact?.body(c, targetId), ...(typeof challengersBody === 'function' ? challengersBody(eff.challengers) : {}), ...(typeof skillsBody === 'function' ? skillsBody(eff.skills) : {}), ...(typeof paCreateBody === 'function' ? paCreateBody() : {}), ...wfBody };
    const attachBrowser = typeof window !== 'undefined' && typeof window.isQuickLineBrowserAttached === 'function' && window.isQuickLineBrowserAttached();
    const took = { ...window.CodeMapImpact?.body(c, targetId), mapProject:targetId, text, files:rawFiles, refers:refs, make, challengers:[...eff.challengers], skills:[...eff.skills], ...(typeof wfBody.workflows === 'boolean' ? { workflows:wfBody.workflows } : {}), ...(wfBody.workflow ? { workflow:wfBody.workflow } : {}), prefer:c.flags.prefer, preferVersion:c.preferVersion };
    const requestId = orch ? qsRequestId() : '';

    // Clear the composer model immediately while keeping the visible Quick Start DOM steady
    // until switchProject -> go() captures and morphs it smoothly into the new Line.
    closeMenu();
    qsCloseMore();
    c.text = ''; c.files = []; c.refers = []; c.flags = {}; c.cmd = null; c.panel = null; delete c.caret; delete c.suggestDismissed; delete c.suggestState;
    qsResetAfterSubmit();
    if (typeof rememberBoxes === 'function') rememberBoxes();

    const state = qsEnsureProjectState(targetId, targetSummary);
    const optimisticAgent = orch && !saveLater && !chosen.auto ? (chosen.agent || '') : '';
    const goal = mode === 'note' ? text : withSchedule(orch ? qsGoalText(text, rawFiles, make) : (text || 'See the picture.'));
    const entry = showAtOnce(state, {
      kind:orch ? 'ask' : (mode === 'note' ? 'note' : 'ask'),
      text:goal,
      took,
      here:null,
      sent:Boolean(orch && !saveLater),
      status:orch ? (saveLater ? 'waiting' : 'working') : (mode === 'note' ? 'notes' : 'waiting'),
      offMain:Boolean(initialPlace.offMain),
      branch:initialPlace.branch || '',
      newBranchFrom:initialPlace.newFrom || '',
      open:false,
      orchestrator:orch,
      orchestrate:orch,
      agent:optimisticAgent,
      work:Boolean(orch && !saveLater),
      fromQuickStart:true,
      noProject:!chosenProj,
      requestId,
    });

    S.qsLaunch = { projectId:targetId, line:entry.lineId, at:Date.now(), ...(orch && saveLater ? { deferred:true } : {}) };
    QS.launching = true;
    const nav = Promise.resolve(switchProject(targetId, { route:{ view:'line', line:entry.lineId }, fresh:false })).finally(() => {
      QS.launching = false;
      S.quickStart = false;
      if (S.qsLaunch?.line === entry.lineId) S.qsLaunch = null;
      if (typeof orchHandOver === 'function') void orchHandOver();
    });

    const savedHomeFolder = chosenProj && !savedBranchTarget?.off && !savedBranchTarget?.folder && typeof homeChoice === 'function'
      ? (homeChoice({ id:targetId }).folder || '')
      : '';
    const hasCustomBranch = Boolean(
      (savedBranchTarget && (savedBranchTarget.off || savedBranchTarget.branch || savedBranchTarget.new || savedBranchTarget.folder))
      || (savedHomeFolder && !initialPlace.folder)
    );
    const bg = saveBehind(entry, key, took, async () => {
      let place = initialPlace;
      if (chosenProj && !hadLoadedState) {
        const loaded = S.data[targetId] && !S.data[targetId].provisional
          ? S.data[targetId]
          : hasCustomBranch
            ? await loadState(targetId).then(() => S.data[targetId]).catch(() => null)
            : null;
        if (loaded && !loaded.provisional && typeof targetBody === 'function') {
          place = targetBody(loaded, qsBranchTargetFor(loaded, savedBranchTarget));
        }
      }
      const files = await qsPrepareFilesForTarget(targetId, rawFiles);
      const attachments = files.length ? await uploadFiles({ id:targetId }, files) : [];
      qsPreloadImages(targetId, attachments);

      if (orch) {
        const submitGoal = withSchedule(qsGoalText(text, attachments.length ? attachments : rawFiles, make));
        const saved = await api(`${pathFor(targetId)}/orchestrator${saveLater ? '/save' : ''}`, {
          method:'POST',
          body:{
            goal:submitGoal,
            preset:chosen.id,
            requestId,
            ...(make ? { make } : {}), ...chl,
            ...(attachments.length ? { attachments:attachments.map(({ path, name, type }) => ({ path, name, type })) } : {}),
            ...place,
            ...(attachBrowser ? { attachBrowser:true, attachBrowserFrom:'quick-lines/__new-line__' } : {}),
          },
        });
        if (!saved?.line) throw new Error(saveLater ? 'Could not save task for later.' : 'Could not start Orchestrator job.');
        return { slug:saved.line, step:'ask-1', _orch:saved };
      }
      if (mode === 'note') {
        return api(`${pathFor(targetId)}/yours`, {
          method:'POST',
          body:{ kind:'note', text, attachments, topic:'new', ...place },
        });
      }
      return api(`${pathFor(targetId)}/unsent`, {
        method:'POST',
        body:{ text:withSchedule(text || 'See the picture.'), attachments, topic:'new', ...(make ? { make } : {}), ...chl, ...place },
      });
    }).then(async settled => {
      if (!settled) return null;
      setTimeout(() => { for (const f of took.files) if (f.url?.startsWith('blob:') && !(typeof isSentImagePreviewRetained === 'function' && isSentImagePreviewRetained(f.url))) URL.revokeObjectURL(f.url); }, 30000);
      if (orch) {
        const saved = settled._orch;
        if (saved?.browserAttached) window.onOrchestratorBrowserTransferred?.(targetId, saved.line, 'quick-lines/__new-line__');
      } else if (attachBrowser && typeof window !== 'undefined' && typeof window.moveQuickLineBrowserToLine === 'function' && settled.slug) {
        try {
          await window.moveQuickLineBrowserToLine(targetId, settled.slug);
        } catch {
          toast('The Task is saved, but its browser could not move to it.');
        }
      }
      return settled;
    });

    await Promise.all([nav, bg]);
    return;
  }

  c.sending = true;
  QS.sending = true;
  QS.sendingMode = orch ? (saveLater ? 'later' : 'start') : '';
  closeMenu();
  qsCloseMore();
  syncComposer(form);
  refreshQuickStart();

  try {
    let targetId = '';
    if (chosenProj) {
      targetId = chosenProj.id;
    } else {
      const q = await ensureQuickLines();
      targetId = q?.id || 'quick-lines';
    }
    const hasCustomBranchFallback = Boolean(
      QS.branchTarget && (QS.branchTarget.off || QS.branchTarget.branch || QS.branchTarget.new || QS.branchTarget.folder)
    );
    const targetState = chosenProj
      ? (S.data[targetId] && !S.data[targetId].provisional
        ? S.data[targetId]
        : hasCustomBranchFallback
          ? await loadState(targetId).then(() => S.data[targetId]).catch(() => null)
          : null)
      : null;
    const place = targetState && typeof targetBody === 'function' ? targetBody(targetState, qsBranchTargetFor(targetState)) : qsFallbackPlace(QS.branchTarget);
    const files = await qsPrepareFilesForTarget(targetId, [...c.files]);
    const make = c.flags.make || null;
    const eff = qsEffectiveHelpers(c);
    const wfBody = slashWf.matched ? { workflows:true, workflow:slashWf.workflow } : qsWorkflowBody(c);
    const chl = { ...window.CodeMapImpact?.body(c, targetId), ...(typeof challengersBody === 'function' ? challengersBody(eff.challengers) : {}), ...(typeof skillsBody === 'function' ? skillsBody(eff.skills) : {}), ...(typeof paCreateBody === 'function' ? paCreateBody() : {}), ...wfBody };
    const attachments = files.length ? await uploadFiles({ id:targetId }, files) : [];

    if (orch) {
      const attachBrowser = typeof window !== 'undefined' && typeof window.isQuickLineBrowserAttached === 'function' && window.isQuickLineBrowserAttached();
      const goal = withSchedule(qsGoalText(text, attachments, make));
      const saved = await api(`${pathFor(targetId)}/orchestrator${saveLater ? '/save' : ''}`, {
        method:'POST',
        body:{
          goal,
          preset:chosen.id,
          requestId:qsRequestId(),
          ...(make ? { make } : {}), ...chl,
          ...(attachments.length ? { attachments:attachments.map(({ path, name, type }) => ({ path, name, type })) } : {}),
          ...place,
          ...(attachBrowser ? { attachBrowser:true, attachBrowserFrom:'quick-lines/__new-line__' } : {}),
        },
      });
      if (saved?.browserAttached) window.onOrchestratorBrowserTransferred?.(targetId, saved.line, 'quick-lines/__new-line__');

      // Clear the composer model once the job is persisted. Keep the visible Quick Start card intact
      // until switchProject -> go() morphs it smoothly into the new Line (no empty-box blink).
      const took = { ...window.CodeMapImpact?.body(c, targetId), mapProject:targetId, text, files:[...c.files], refers:refs, make, ...(typeof wfBody.workflows === 'boolean' ? { workflows:wfBody.workflows } : {}), ...(wfBody.workflow ? { workflow:wfBody.workflow } : {}) };
      setTimeout(() => { for (const f of took.files) if (f.url?.startsWith('blob:') && !(typeof isSentImagePreviewRetained === 'function' && isSentImagePreviewRetained(f.url))) URL.revokeObjectURL(f.url); }, 30000);
      c.text = ''; c.files = []; c.refers = []; c.flags = {}; c.cmd = null; c.panel = null; delete c.caret; delete c.suggestDismissed; delete c.suggestState;
      qsResetAfterSubmit();
      if (typeof rememberBoxes === 'function') rememberBoxes();

      S.qsLaunch = { projectId:targetId, line:saved.line, at:Date.now(), ...(saveLater ? { deferred:true } : {}) };
      qsPreloadImages(targetId, attachments);
      try {
        if (!S.projects?.some(p => p.id === targetId)) await loadProjects().catch(() => {});
        await switchProject(targetId, { route:{ view:'line', line:saved.line }, fresh:true });
      } finally {
        delete c.sending;
        QS.sending = false;
        QS.sendingMode = '';
        S.quickStart = false;
        if (S.qsLaunch?.line === saved.line) S.qsLaunch = null;
      }
      if (typeof orchHandOver === 'function') void orchHandOver();
      loadProjects().then(() => { if (!S.flying && typeof renderRail === 'function') renderRail(); }).catch(() => {});
      return;
    }

    let saved;
    if (mode === 'note') {
      saved = await api(`${pathFor(targetId)}/yours`, {
        method:'POST',
        body:{ kind:'note', text, attachments, topic:'new', ...place },
      });
    } else {
      saved = await api(`${pathFor(targetId)}/unsent`, {
        method:'POST',
        body:{ text:withSchedule(text || 'See the picture.'), attachments, topic:'new', ...(make ? { make } : {}), ...chl, ...place },
      });
    }

    // A browser opened beside the New line page moves with the Line it starts, as the Orchestrator's prepared browser does.
    let browserNote = '';
    if (typeof window !== 'undefined' && typeof window.isQuickLineBrowserAttached === 'function' && window.isQuickLineBrowserAttached()
      && typeof window.moveQuickLineBrowserToLine === 'function' && saved?.slug) {
      try {
        await window.moveQuickLineBrowserToLine(targetId, saved.slug);
      } catch {
        browserNote = 'The Task is saved, but its browser could not move to it.';
      }
    }

    // Clear the composer model once the Line is persisted on disk. Keep the visible Quick Start card steady
    // until switchProject -> go() morphs it smoothly into the new Line.
    const took = { ...window.CodeMapImpact?.body(c, targetId), mapProject:targetId, text, files:[...c.files], refers:refs, make, challengers:[...(c.flags.challengers || [])], skills:[...(c.flags.skills || [])], ...(typeof wfBody.workflows === 'boolean' ? { workflows:wfBody.workflows } : {}), ...(wfBody.workflow ? { workflow:wfBody.workflow } : {}) };
    setTimeout(() => { for (const f of took.files) if (f.url?.startsWith('blob:') && !(typeof isSentImagePreviewRetained === 'function' && isSentImagePreviewRetained(f.url))) URL.revokeObjectURL(f.url); }, 30000);
    c.text = ''; c.files = []; c.refers = []; c.flags = {}; c.cmd = null; c.panel = null; delete c.caret; delete c.suggestDismissed; delete c.suggestState;
    qsResetAfterSubmit();
    if (typeof rememberBoxes === 'function') rememberBoxes();

    // The Line is on this page as soon as it is saved, as the home's box shows it; the project and the list are read again behind the page.
    // A project this page has not read yet is read first.
    S.qsLaunch = { projectId:targetId, line:saved.slug, at:Date.now() };
    let shown = false;
    const there = S.data[targetId];
    if (there && typeof showAtOnce === 'function' && typeof settleSaving === 'function') {
      try {
        settleSaving(showAtOnce(there, { kind:mode === 'note' ? 'note' : 'ask', text, took, here:null, offMain:Boolean(place.offMain), open:false }), saved, QS_KEY);
        shown = true;
      } catch { /* Read below, as when the project was not read yet. */ }
    }
    try {
      if (!shown) await loadProjects().catch(() => {});
      await switchProject(targetId, { route:{ view:'line', line:saved.slug }, fresh:!shown });
    } finally {
      delete c.sending;
      QS.sending = false;
      QS.sendingMode = '';
      S.quickStart = false;
      if (S.qsLaunch?.line === saved.slug) S.qsLaunch = null;
    }
    if (browserNote) toast(browserNote);
  } catch (error) {
    delete c.sending;
    QS.sending = false;
    QS.sendingMode = '';
    S.qsLaunch = null;
    const live = $$('.composer').find(x => x.dataset.comp === key) || form;
    if (live) syncComposer(live);
    refreshQuickStart();
    toast(error.message);
  }
}

ACT['qs-orch-submit'] = el => quickStartSubmit(el?.closest?.('.composer') || $('#qsRoot .qs-composer'));
