// A drawing shown before it is saved, and set right after.
function applyOptimisticDrawingPreview({ saveId, project:projectId, source, picture, blob, mtime } = {}) {
  if (!projectId || !source) return false;
  if (typeof BotsPage !== 'undefined' && BotsPage.onDrawingPreview?.({ saveId, project:projectId, source, picture, blob, mtime })) {
    try {
      const d = pendingDrawing();
      if (d && d.botId && d.source === source) sessionStorage.removeItem(DRAWING_KEY);
    } catch {}
    return true;
  }
  const d = pendingDrawing();
  const matchedPending = d && d.project === projectId && d.source === source ? d : null;
  const objectUrl = blob && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function' ? URL.createObjectURL(blob) : '';
  let compKey = matchedPending?.comp || '';
  if (!compKey) {
    for (const [k, box] of Object.entries(S.comp)) {
      if (box?.files?.some(f => f.source === source && (!f.projectId || f.projectId === projectId))) {
        compKey = k;
        break;
      }
    }
  }
  const key = drawingStateKey(projectId, source);
  if (!compKey) {
    revokeTrackedPreviewBlobUrl({ saveId, project:projectId, source, url:objectUrl });
    OPTIMISTIC_DRAWINGS.set(key, { saveId:saveId || '', compKey:'', fileId:'', previewBlobUrl:'', handled:true, reconciled:false, failed:false });
    return false;
  }
  const c = comp(compKey);
  const finalPicture = picture || matchedPending?.picture || source.replace(/\.penecho\.json$/i, '.png');
  const isAskEdit = Boolean(matchedPending?.ask);
  if (isAskEdit && objectUrl) {
    rememberSentImagePreview(projectId, finalPicture, objectUrl);
    if (matchedPending.ask.path && matchedPending.ask.path !== finalPicture) {
      rememberSentImagePreview(projectId, matchedPending.ask.path, objectUrl);
    }
  } else {
    forgetSentImagePreview(projectId, finalPicture);
  }
  const known = c.files.find(f => f.source === source || (matchedPending?.file && f.id === matchedPending.file));
  if (known?.previewBlobUrl && known.previewBlobUrl !== objectUrl) revokeTrackedPreviewBlobUrl({ saveId:known.saveId, project:projectId, source, url:known.previewBlobUrl });
  if (known?.url?.startsWith('blob:') && known.url !== objectUrl && known.url !== known.previewBlobUrl) revokeTrackedPreviewBlobUrl({ project:projectId, source, url:known.url });
  trackPreviewBlobUrl({ saveId, project:projectId, source, url:objectUrl });
  const drawing = {
    name:'Drawing',
    type:'image/png',
    path:finalPicture,
    source,
    projectId,
    url:objectUrl,
    thumbUrl:objectUrl,
    previewBlobUrl:objectUrl,
    savingSource:source,
    saveId:saveId || '',
    optimisticDrawing:true,
    editedAt:mtime || Date.now(),
  };
  let chip;
  if (known) {
    Object.assign(known, drawing);
    delete known.blob;
    delete known.uploaded;
    delete known.saveFailed;
    delete known.saveError;
    chip = known;
  } else {
    chip = { id:uid('a'), ...drawing };
    c.files.push(chip);
  }
  OPTIMISTIC_DRAWINGS.set(key, {
    saveId:saveId || '',
    compKey,
    fileId:chip.id,
    previewBlobUrl:objectUrl,
    isAskEdit,
    handled:true,
    reconciled:false,
    failed:false,
  });
  const form = findComposerForm(compKey);
  if (form) syncComposer(form);
  if (isAskEdit && typeof refreshAfterChange === 'function') refreshAfterChange();
  // If this drawing is meant to create/append a Line or replace an unsent Ask picture,
  // show the optimistic preview immediately while waiting for the background Canvas save.
  if (matchedPending && (matchedPending.asLine || matchedPending.toLine || matchedPending.ask)) {
    const handoff = { ...matchedPending };
    const wait = typeof window !== 'undefined' && typeof window.PenEchoCanvasShell?.awaitSave === 'function'
      ? window.PenEchoCanvasShell.awaitSave(projectId, source)
      : Promise.resolve({ ok:true, failed:false, picture:finalPicture });
    void wait.then(async res => {
      if (res?.failed) {
        if (res.timedOut && typeof toast === 'function') toast(res.error || 'Canvas save is still in progress. Try sending again in a moment.');
        return;
      }
      const savedPicture = (res && typeof res.picture === 'string' && res.picture) || finalPicture;
      const clearTempChip = () => {
        const idx = c.files.indexOf(chip);
        if (idx >= 0) c.files.splice(idx, 1);
        revokeTrackedPreviewBlobUrl({ saveId, project:projectId, source, url:chip.previewBlobUrl });
        delete chip.previewBlobUrl;
        const liveForm = findComposerForm(compKey);
        if (liveForm) syncComposer(liveForm);
      };
      const clearDrawingKey = () => {
        try {
          if (pendingDrawing()?.source === source && pendingDrawing()?.project === projectId) sessionStorage.removeItem(DRAWING_KEY);
        } catch {}
        rememberBoxes();
      };
      if (handoff.asLine || handoff.toLine) {
        const saved = await api(`${pathFor(projectId)}/yours`, {
          method:'POST',
          body:{ kind:'canvas', picture:savedPicture, topic:handoff.toLine || 'new', ...(handoff.asLine ? handoff.place || {} : {}) },
        });
        clearTempChip();
        clearDrawingKey();
        if (typeof loadState === 'function') await loadState(projectId);
        if (typeof loadProjects === 'function') await loadProjects();
        if (S.cur !== projectId || S.quickStart) {
          S.quickStart = false;
          if (typeof switchProject === 'function') await switchProject(projectId, { route:{ view:'line', line:saved.slug } });
        } else if (typeof go === 'function') {
          go({ view:'line', line:saved.slug });
        }
        if (handoff.toLine && typeof scrollToItem === 'function') setTimeout(() => scrollToItem(saved.step), 400);
        return;
      }
      if (handoff.ask) {
        upsertProjectFileEntry(projectId, savedPicture, res?.pictureMtime, res?.pictureSize);
        if (objectUrl && savedPicture !== finalPicture) {
          rememberSentImagePreview(projectId, savedPicture, objectUrl);
          forgetSentImagePreview(projectId, finalPicture);
        }
        syncSentImagePreviewMeta(projectId, savedPicture, { mtime:res?.pictureMtime, size:res?.pictureSize });
        const p = typeof project === 'function' ? project(projectId) : null;
        const asked = p && typeof lineById === 'function' ? lineById(p, handoff.ask.line) : null;
        const waiting = asked && typeof stationById === 'function' ? stationById(asked, handoff.ask.step) : null;
        if (waiting?.unsent && savedPicture !== handoff.ask.path && typeof act === 'function') {
          await act(asked, 'unsent-picture', { step:waiting.id, from:handoff.ask.path, to:savedPicture });
          forgetSentImagePreview(projectId, handoff.ask.path);
        }
        if (typeof refreshAfterChange === 'function') refreshAfterChange();
        clearTempChip();
        clearDrawingKey();
      }
    }).catch(error => { if (typeof toast === 'function') toast(String(error?.message || error)); });
    return true;
  }
  rememberBoxes();
  return true;
}
function reconcileSavedDrawing({ saveId, project:projectId, source, picture, pictureMtime, pictureSize } = {}) {
  if (!projectId || !source) return false;
  if (typeof BotsPage !== 'undefined' && BotsPage.onDrawingReconcile?.({ saveId, project:projectId, source, picture, pictureMtime, pictureSize })) {
    try {
      const d = pendingDrawing();
      if (d && d.botId && d.source === source) sessionStorage.removeItem(DRAWING_KEY);
    } catch {}
    return true;
  }
  const key = drawingStateKey(projectId, source);
  const tracked = OPTIMISTIC_DRAWINGS.get(key);
  if (tracked && tracked.saveId && saveId && tracked.saveId !== saveId) {
    if (saveId) revokeTrackedPreviewBlobUrl({ saveId });
    return false;
  }
  const d = pendingDrawing();
  const matchedPending = d && d.project === projectId && d.source === source ? d : null;
  const p = (typeof project === 'function' && project(projectId)) || { id:projectId };
  const mtime = Number.isFinite(pictureMtime) && pictureMtime > 0 ? Math.round(pictureMtime) : Date.now();
  const finalPicture = picture || matchedPending?.picture || source.replace(/\.penecho\.json$/i, '.png');
  upsertProjectFileEntry(projectId, finalPicture, mtime, pictureSize);
  const keepAskBlob = Boolean(tracked?.isAskEdit && SENT_PIC_PREVIEWS.get(sentPicKey(projectId, finalPicture))?.isBlob);
  if (keepAskBlob) syncSentImagePreviewMeta(projectId, finalPicture, { mtime, size:pictureSize });
  else forgetSentImagePreview(projectId, finalPicture);
  const fullUrl = drawingFileUrl(p, finalPicture, mtime);
  const thumbUrl = boxThumbUrl({ url:fullUrl, path:finalPicture, type:'image/png' });
  const syncedKeys = new Set();
  const toRevoke = [];
  const deferredSwaps = [];
  const canPreload = typeof Image === 'function';
  let matchedExisting = false;
  for (const [compKey, box] of Object.entries(S.comp)) {
    if (!box?.files?.length) continue;
    let touched = false;
    for (const f of box.files) {
      const matchBySource = f.source === source && (!f.projectId || f.projectId === projectId);
      const matchByPendingFile = Boolean(matchedPending && matchedPending.comp === compKey && matchedPending.file && f.id === matchedPending.file);
      if (!matchBySource && !matchByPendingFile) continue;
      if (f.saveId && saveId && f.saveId !== saveId) continue;
      const oldBlobUrl = f.previewBlobUrl || (f.url?.startsWith('blob:') ? f.url : '');
      const deferThumbSwap = Boolean(canPreload && oldBlobUrl && thumbUrl && thumbUrl !== oldBlobUrl && !PRELOADED_THUMB_URLS.has(thumbUrl));
      f.path = finalPicture;
      f.source = source;
      f.projectId = projectId;
      if (Number.isFinite(pictureSize) && pictureSize > 0) f.size = pictureSize;
      f.editedAt = mtime;
      f.url = fullUrl;
      f.optimisticDrawing = true;
      delete f.blob;
      delete f.uploaded;
      delete f.savingSource;
      delete f.saveId;
      delete f.saveFailed;
      delete f.saveError;
      if (deferThumbSwap) {
        f.thumbUrl = oldBlobUrl;
        f.previewBlobUrl = oldBlobUrl;
        deferredSwaps.push({ compKey, file:f, oldBlobUrl, thumbUrl });
      } else {
        if (oldBlobUrl) toRevoke.push(oldBlobUrl);
        f.thumbUrl = thumbUrl;
        delete f.previewBlobUrl;
      }
      touched = true;
      matchedExisting = true;
    }
    if (touched) syncedKeys.add(compKey);
  }
  // Direct savedPicture handoff when autosave finished before Done (so previewReady did not run for this visit).
  if ((!tracked || tracked.reconciled) && matchedPending) {
    if (matchedPending.asLine || matchedPending.toLine) {
      const handoff = { ...matchedPending };
      OPTIMISTIC_DRAWINGS.set(key, { saveId:saveId || '', compKey:handoff.comp || '', fileId:'', previewBlobUrl:'', handled:true, reconciled:true, failed:false });
      const revoked = revokeTrackedPreviewBlobUrl({ saveId, project:projectId, source });
      for (const oldUrl of toRevoke) if (!revoked.has(oldUrl)) revokeBlobUrl(oldUrl);
      void api(`${pathFor(projectId)}/yours`, {
        method:'POST',
        body:{ kind:'canvas', picture:finalPicture, topic:handoff.toLine || 'new', ...(handoff.asLine ? handoff.place || {} : {}) },
      }).then(async saved => {
        try {
          if (pendingDrawing()?.source === source && pendingDrawing()?.project === projectId) sessionStorage.removeItem(DRAWING_KEY);
        } catch {}
        rememberBoxes();
        if (typeof loadState === 'function') await loadState(projectId);
        if (typeof loadProjects === 'function') await loadProjects();
        if (S.cur !== projectId || S.quickStart) {
          S.quickStart = false;
          if (typeof switchProject === 'function') await switchProject(projectId, { route:{ view:'line', line:saved.slug } });
        } else if (typeof go === 'function') {
          go({ view:'line', line:saved.slug });
        }
        if (handoff.toLine && typeof scrollToItem === 'function') setTimeout(() => scrollToItem(saved.step), 400);
      }).catch(error => { if (typeof toast === 'function') toast(String(error?.message || error)); });
      return true;
    }
    if (matchedPending.ask) {
      const handoff = { ...matchedPending };
      OPTIMISTIC_DRAWINGS.set(key, { saveId:saveId || '', compKey:handoff.comp || '', fileId:'', previewBlobUrl:'', handled:true, reconciled:true, failed:false });
      const revoked = revokeTrackedPreviewBlobUrl({ saveId, project:projectId, source });
      for (const oldUrl of toRevoke) if (!revoked.has(oldUrl)) revokeBlobUrl(oldUrl);
      const asked = p && typeof lineById === 'function' ? lineById(p, handoff.ask.line) : null;
      const waiting = asked && typeof stationById === 'function' ? stationById(asked, handoff.ask.step) : null;
      if (waiting?.unsent && finalPicture !== handoff.ask.path && typeof act === 'function') {
        void act(asked, 'unsent-picture', { step:waiting.id, from:handoff.ask.path, to:finalPicture })
          .then(() => { if (typeof refreshAfterChange === 'function') refreshAfterChange(); })
          .catch(error => { if (typeof toast === 'function') toast(String(error?.message || error)); });
      } else if (waiting?.unsent && typeof refreshAfterChange === 'function') {
        refreshAfterChange();
      }
      try {
        if (pendingDrawing()?.source === source && pendingDrawing()?.project === projectId) sessionStorage.removeItem(DRAWING_KEY);
      } catch {}
      rememberBoxes();
      return true;
    }
    if (!matchedExisting && matchedPending.comp) {
      const c = comp(matchedPending.comp);
      c.files.push({
        id:uid('a'),
        name:'Drawing',
        type:'image/png',
        size:Number.isFinite(pictureSize) && pictureSize > 0 ? pictureSize : 0,
        path:finalPicture,
        source,
        projectId,
        url:fullUrl,
        thumbUrl,
        optimisticDrawing:true,
        editedAt:mtime,
      });
      syncedKeys.add(matchedPending.comp);
    }
  }
  if (tracked) { tracked.reconciled = true; tracked.failed = false; tracked.previewBlobUrl = ''; }
  else OPTIMISTIC_DRAWINGS.set(key, { saveId:saveId || '', compKey:matchedPending?.comp || '', fileId:'', previewBlobUrl:'', handled:true, reconciled:true, failed:false });
  try {
    if (matchedPending && !matchedPending.asLine && !matchedPending.toLine && !matchedPending.ask) {
      sessionStorage.removeItem(DRAWING_KEY);
    }
  } catch {}
  for (const compKey of syncedKeys) {
    const form = findComposerForm(compKey);
    if (form) syncComposer(form);
  }
  if (deferredSwaps.length) {
    for (const swap of deferredSwaps) {
      const { compKey, file, oldBlobUrl, thumbUrl:nextThumbUrl } = swap;
      let settled = false;
      const finish = loaded => {
        if (settled) return;
        settled = true;
        const box = S.comp[compKey];
        const stillInBox = Boolean(box?.files?.includes(file));
        const samePreviewUrl = file.thumbUrl === oldBlobUrl && file.previewBlobUrl === oldBlobUrl;
        const willRevoke = loaded || !stillInBox || !samePreviewUrl;
        if (loaded) markThumbUrlLoaded(nextThumbUrl);
        if (samePreviewUrl && willRevoke) {
          file.thumbUrl = nextThumbUrl;
          delete file.previewBlobUrl;
          if (stillInBox) {
            const form = findComposerForm(compKey);
            if (form) {
              const escId = typeof CSS !== 'undefined' && typeof CSS.escape === 'function' ? CSS.escape(file.id) : String(file.id || '').replace(/"/g, '\\"');
              const pic = form.querySelector?.(`.cmp-file-pic[data-file="${escId}"] img, .orch-file-pic[data-file="${escId}"] img`);
              if (pic && pic.getAttribute('src') === oldBlobUrl) {
                pic.classList.add('is-loaded');
                pic.setAttribute('src', nextThumbUrl);
                const filesHost = form.dataset?.on === 'orchestrator'
                  ? (typeof $ === 'function' ? $('#orchFiles') : null)
                  : form.querySelector?.(`#files-${compKey}`);
                if (filesHost?.dataset?.h) {
                  const fromAttr = `src="${esc(oldBlobUrl)}"`;
                  const toAttr = `src="${esc(nextThumbUrl)}"`;
                  if (filesHost.dataset.h.includes(fromAttr)) {
                    filesHost.dataset.h = filesHost.dataset.h.replace(fromAttr, toAttr);
                  }
                }
              }
              syncComposer(form);
            }
          }
        }
        if (willRevoke) {
          const revoked = revokeTrackedPreviewBlobUrl({ saveId, project:projectId, source, url:oldBlobUrl });
          if (!revoked.has(oldBlobUrl) && !isSentImagePreviewRetained(oldBlobUrl)) revokeBlobUrl(oldBlobUrl);
        }
      };
      try {
        const pre = new Image();
        pre.onload = () => {
          if (typeof pre.decode === 'function') pre.decode().then(() => finish(true), () => finish(true));
          else finish(true);
        };
        pre.onerror = () => finish(false);
        pre.src = nextThumbUrl;
      } catch {
        finish(false);
      }
    }
  } else {
    const revoked = revokeTrackedPreviewBlobUrl({ saveId, project:projectId, source });
    for (const oldUrl of toRevoke) {
      if (!revoked.has(oldUrl) && !isSentImagePreviewRetained(oldUrl)) revokeBlobUrl(oldUrl);
    }
  }
  rememberBoxes();
  return syncedKeys.size > 0;
}
function failSavedDrawing({ saveId, project:projectId, source, error } = {}) {
  if (!projectId || !source) return false;
  const key = drawingStateKey(projectId, source);
  const tracked = OPTIMISTIC_DRAWINGS.get(key);
  if (tracked && tracked.saveId && saveId && tracked.saveId !== saveId) {
    if (saveId) revokeTrackedPreviewBlobUrl({ saveId });
    return false;
  }
  const trackedUrl = tracked?.previewBlobUrl || '';
  if (tracked) { tracked.failed = true; tracked.previewBlobUrl = ''; }
  let touched = false;
  const syncedKeys = new Set();
  const toRevoke = [];
  if (trackedUrl) toRevoke.push(trackedUrl);
  for (const [compKey, box] of Object.entries(S.comp)) {
    if (!box?.files?.length) continue;
    let boxTouched = false;
    for (const f of box.files) {
      if (f.source !== source || (f.projectId && f.projectId !== projectId)) continue;
      if (f.saveId && saveId && f.saveId !== saveId) continue;
      const oldBlobUrl = f.previewBlobUrl || (f.url?.startsWith('blob:') ? f.url : '');
      if (oldBlobUrl) toRevoke.push(oldBlobUrl);
      f.saveFailed = true;
      f.saveError = error || 'This Canvas could not be saved.';
      if (f.url && f.url === oldBlobUrl) delete f.url;
      if (f.thumbUrl && f.thumbUrl === oldBlobUrl) delete f.thumbUrl;
      delete f.previewBlobUrl;
      touched = true;
      boxTouched = true;
    }
    if (boxTouched) syncedKeys.add(compKey);
  }
  for (const compKey of syncedKeys) {
    const form = findComposerForm(compKey);
    if (form) syncComposer(form);
  }
  const revoked = revokeTrackedPreviewBlobUrl({ saveId, project:projectId, source });
  for (const oldUrl of toRevoke) {
    if (!revoked.has(oldUrl) && !isSentImagePreviewRetained(oldUrl)) revokeBlobUrl(oldUrl);
  }
  return touched;
}
if (typeof window !== 'undefined') {
  window.applyOptimisticDrawingPreview = applyOptimisticDrawingPreview;
  window.reconcileSavedDrawing = reconcileSavedDrawing;
  window.failSavedDrawing = failSavedDrawing;
}
let takingDrawing = null;
const canvasShellOpen = () => typeof window !== 'undefined' && window.PenEchoCanvasShell?.active;
function takeDrawing(p) {
  if (EMBED || !p || canvasShellOpen()) return Promise.resolve();
  return takingDrawing ||= (boxesGoing ? boxesGoing.catch(() => {}).then(() => reconcileDrawing(p)) : reconcileDrawing(p)).finally(() => { takingDrawing = null; });
}
async function reconcileDrawing(p) {
  const d = pendingDrawing();
  if (!d || d.project !== p.id) return;
  // Already handled via optimistic shell handoff: never trigger a forced parts:['files'] reload.
  const opt = OPTIMISTIC_DRAWINGS.get(drawingStateKey(d.project, d.source));
  if (opt?.handled) return;
  const raw = sessionStorage.getItem(DRAWING_KEY);
  const consumed = () => { if (sessionStorage.getItem(DRAWING_KEY) === raw) sessionStorage.removeItem(DRAWING_KEY); rememberBoxes(); };
  // Standalone page reload fallback (no shell metadata): check existing fileEntry, then targeted HEAD probe or lightweight non-forced loadState.
  let entry = fileEntry(p, d.picture);
  if (!entry || entry.mtime <= d.before) {
    let probed = null;
    if (typeof fetch === 'function' && typeof pathFor === 'function') {
      try {
        const probeUrl = (typeof apiUrl === 'function' ? apiUrl : x => x)(`${pathFor(p.id)}/file?path=${encodeURIComponent(d.picture)}`);
        const parseProbe = res => {
          if (!res?.ok) return null;
          const lm = res.headers?.get?.('last-modified');
          const cl = Number(res.headers?.get?.('content-length') || 0);
          const mtime = lm ? (Date.parse(lm) || Date.now()) : Date.now();
          return { path:d.picture, mtime, size:Number.isFinite(cl) ? cl : 0 };
        };
        const res = await fetch(probeUrl, { method:'HEAD', credentials:'same-origin' });
        probed = parseProbe(res);
        // Older servers without a HEAD /file route return 404 or 405; fall back to a targeted GET probe before giving up.
        if (!probed && res && (res.status === 404 || res.status === 405)) {
          const getRes = await fetch(probeUrl, { method:'GET', credentials:'same-origin' });
          probed = parseProbe(getRes);
          try { getRes?.body?.cancel?.(); } catch {}
        }
      } catch {}
    }
    if (probed && probed.mtime > d.before) {
      entry = probed;
    } else if (typeof loadState === 'function') {
      await loadState(p.id);
      p = project(p.id) || p;
      entry = fileEntry(p, d.picture) || probed;
    }
  }
  if (canvasShellOpen() || sessionStorage.getItem(DRAWING_KEY) !== raw) return;
  // The input is still bound to its live draft. Only attach the drawing to that draft.
  boxUrls(p);
  // A blank Canvas never wrote either file. A missing PNG beside an existing Canvas can still arrive later.
  if (!entry) { if (!d.before && !fileEntry(p, d.source)) consumed(); return; }
  if (entry.mtime <= d.before) { consumed(); return; }
  if (d.asLine || d.toLine) {
    const saved = await api(`${pathFor(p.id)}/yours`, { method:'POST', body:{ kind:'canvas', picture:d.picture, topic:d.toLine || 'new', ...(d.asLine ? d.place || {} : {}) } });
    consumed();
    await loadState(p.id); await loadProjects();
    if (S.cur !== p.id || S.quickStart) { S.quickStart = false; await switchProject(p.id, { route:{ view:'line', line:saved.slug } }); }
    else go({ view:'line', line:saved.slug });
    if (d.toLine) setTimeout(() => scrollToItem(saved.step), 400);
    return;
  }
  const asked = d.ask && lineById(p, d.ask.line), waiting = asked && stationById(asked, d.ask.step);
  if (waiting?.unsent) {
    if (d.picture !== d.ask.path) { await act(asked, 'unsent-picture', { step:waiting.id, from:d.ask.path, to:d.picture }); refreshAfterChange(); }
    consumed();
    return;
  }
  // What you drew takes the place of the picture you drew on.
  const c = comp(d.comp), known = c.files.find(f => f.source === d.source || (d.file && f.id === d.file));
  const fullUrl = drawingFileUrl(p, d.picture, entry.mtime);
  const drawing = { name:'Drawing', type:'image/png', size:entry.size || 0, path:d.picture, source:d.source, projectId:p.id, url:fullUrl, thumbUrl:boxThumbUrl({ url:fullUrl, path:d.picture, type:'image/png' }), optimisticDrawing:true };
  if (known) { Object.assign(known, drawing, { editedAt:entry.mtime }); delete known.blob; delete known.uploaded; }
  else c.files.push({ id:uid('a'), ...drawing });
  consumed();
}
ACT['cmp-draw'] = el => {
  const form = el.closest('.composer');
  if (form?.dataset.on === 'quick-start' && typeof ACT['qs-draw'] === 'function') { void ACT['qs-draw'](el, { attach:true }); return; }
  openDrawing(project(), form).catch(error => toast(error.message));
};
function previewBoxImage(el) {
  const form = el.closest('.composer'), isQuick = form.dataset.on === 'quick-start', key = form.dataset.comp;
  const files = comp(key).files, file = files.find(x => x.id === el.dataset.file);
  if (!file) return;
  const p = isQuick
    ? ((file.projectId && typeof project === 'function' && project(file.projectId)) || (typeof qsProjectState === 'function' && qsProjectState()) || (typeof qsSelectedProject === 'function' && qsSelectedProject()) || { id:'' })
    : project();
  const item = x => ({ id:x.id, path:x.path, url:x.url, name:x.name });
  const editImage = target => {
    const current = comp(key).files.find(x => x.id === target.id);
    const live = form.isConnected === false ? $(`.composer[data-comp="${CSS.escape(key)}"]`) : form;
    if (!current || !live || !drawableBoxFile(live, current) || isPendingDrawingFile(key, current)) return null;
    const from = $(`:is(.cmp-file-pic, .orch-file-pic)[data-file="${CSS.escape(target.id)}"]`, live) || el;
    if (isQuick && typeof qsOpenFileDrawing === 'function') return beforeOpen => qsOpenFileDrawing(live, current, from, beforeOpen);
    if (isQuick) return null;
    return beforeOpen => openDrawing(p, live, { file:current, from, beforeOpen });
  };
  openLightbox(p, item(file), { list:files.filter(x => x.url && x.type?.startsWith('image/')).map(item), from:el, editImage });
}
ACT['cmp-preview'] = previewBoxImage;
ACT['cmp-edit-draw'] = el => {
  const f = el.closest('.composer'), file = comp(f.dataset.comp).files.find(x => x.id === el.dataset.file);
  const from = $('.cmp-file-pic, .orch-file-pic', el.closest('.cmp-file, .orch-file') || el) || el;
  if (!file) return;
  if (f?.dataset.on === 'quick-start' && typeof qsOpenFileDrawing === 'function') { qsOpenFileDrawing(f, file, from).catch(error => toast(error.message)); return; }
  openDrawing(project(), f, { file, from }).catch(error => toast(error.message));
};
ACT['cmp-attach'] = el => { const f = el.closest('.composer'); S.pickFor = f.dataset.comp; $('#filePick').click(); };
ACT['cmp-unrefer'] = el => {
  const f = el.closest('.composer'), c = comp(f.dataset.comp);
  c.refers = el.dataset.sch
    ? (c.refers || []).filter(r => r.schedule !== el.dataset.sch)
    : (c.refers || []).filter(r => r.step !== el.dataset.step);
  syncComposer(f);
};
ACT['cmp-remove'] = el => {
  const f = el.closest('.composer'), c = comp(f.dataset.comp), file = c.files.find(x => x.id === el.dataset.file);
  if (file?.previewBlobUrl || file?.saveId) {
    revokeTrackedPreviewBlobUrl({ saveId:file.saveId, project:file.projectId || c.project, source:file.source, url:file.previewBlobUrl });
  }
  if (f.dataset.sharedNote === '1' && file?.url?.startsWith('blob:')) URL.revokeObjectURL(file.url);
  c.files = c.files.filter(x => x !== file);
  syncComposer(f);
};
ACT['cmp-slash'] = el => {
  const f = el.closest('.composer'), menu = $(`#slash-${f.dataset.comp}`, f);
  if (!menu.hidden) { menu.hidden = true; f.dataset.slash = ''; return; }
  f.dataset.slash = '1'; f.dataset.sel = 0; renderSlash(f); $('.cmp-input', f).focus();
};
ACT['cmp-command'] = el => applyCommand(el.closest('.composer'), el.dataset.cmd);
function wireDrop() {
  let depth = 0;
  const overlay = $('#dropOverlay');
  const botChat = e => e.target?.closest?.('.bt-chat, #bt-dock');
  const botInput = chat => chat.querySelector('.bt-comp input[type=file][data-bot-id]');
  addEventListener('dragenter', e => { if (![...(e.dataTransfer?.types || [])].includes('Files')) return; depth++;
    const chat = botChat(e);
    overlay.hidden = chat ? !botInput(chat) : !activeComposer();
  });
  addEventListener('dragleave', () => { depth = Math.max(0, depth - 1); if (!depth) overlay.hidden = true; });
  addEventListener('dragover', e => { if ([...(e.dataTransfer?.types || [])].includes('Files')) e.preventDefault(); });
  addEventListener('drop', e => {
    if (!e.dataTransfer?.files?.length) return;
    e.preventDefault(); depth = 0; overlay.hidden = true;
    const chat = botChat(e);
    if (chat) {
      const input = botInput(chat);
      if (input && typeof BotsPage !== 'undefined') BotsPage.addAttachments(input.dataset.botId,e.dataTransfer.files);
      return;
    }
    const f = activeComposer(); if (f) addFiles(f.dataset.comp, e.dataTransfer.files);
  });
  $('#filePick').addEventListener('change', e => { const key = S.pickFor || activeComposer()?.dataset.comp; if (key) addFiles(key, e.target.files); S.pickFor = null; e.target.value = ''; });
}
