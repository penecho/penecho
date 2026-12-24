// Asking the server for what changed.
async function loadState(id = S.cur, { force = false, signal, switchSeq, whole = false, again = false, resetReuse = false, view, route, needs = null } = {}) {
  const request = ++stateRequest, ask = stateAsk(id, { force, view:view && view !== 'light' && stateView(id) === 'light' ? 'light' : view, route, needs:whole ? { all:true, parts:['files', 'tokens'] } : needs }), { base } = ask;
  let state;
  const stale = () => signal?.aborted || (switchSeq != null && switchSeq !== S.switchSeq);
  if (stale()) return false;
  try { state = await api(ask.path, { signal }); }
  catch (error) {
    if (stale() || error?.name === 'AbortError' || error?.aborted) return false;
    // A server that does not know the view is asked for the whole state, from then on.
    if (!ask.view || (error.status !== 400 && error.status !== 404) || error.code === 'NOT_FOUND') throw error;
    S.noViews = true;
    return loadState(id, { force, again, resetReuse, signal, switchSeq });
  }
  if (stale()) return false;
  const hadProject = Boolean(S.data[id]);
  const responseShelfRev = state?.shelfRev == null || state.shelfRev === '' ? '' : String(state.shelfRev);
  // Asked to read it again after a change, the page takes the state again even when nothing changed: from what it kept, not from the server.
  const kept = state.tag && sentStates.get(id);
  const emptyDelta = Boolean(state.delta && !Object.keys(state.set || {}).length && !Object.keys(state.lists || {}).length);
  if ((state.same || emptyDelta) && kept && (!state.base || state.base === kept.tag)) {
    kept.tag = state.tag;
    if (state.rev) kept.parts.set('rev', JSON.stringify(state.rev));
    if (responseShelfRev) kept.parts.set('shelfRev', JSON.stringify(responseShelfRev));
  }
  if ((state.same || (emptyDelta && hadProject && kept?.tag === state.tag)) && !((force || !S.data[id]) && kept?.tag === state.tag)) {
    if (request >= (fullStateAccepted.get(id) || 0)) {
      if (state.rev && S.data[id]) S.data[id].rev = state.rev;
      if (responseShelfRev) noteShelfRev(id, responseShelfRev, { notify:hadProject });
    }
    return false;
  }
  // An older look still on its way must not replace what a newer one brought.
  if (request < (fullStateAccepted.get(id) || 0)) return false;
  const reuseFrom = resetReuse ? null : S.data[id];
  if (state.same) state = sentState(kept, reuseFrom);
  else if (state.delta) {
    const next = sentWith(id, state);
    if (!next) { sentStates.delete(id); if (again) throw new Error('PenEcho could not read this project. Trying again.'); return loadState(id, { force, whole, view, route, needs, resetReuse, signal, switchSeq, again:true }); }
    setSent(id, next);
    // Preserve warm reuse for unchanged lines & frozen files/tokens; savingLines(id) still re-parses optimistic mutations.
    state = sentState(next, reuseFrom);
  } else if (base !== null && state.tag) keepSent(id, state);
  if (responseShelfRev) state.shelfRev = responseShelfRev;
  if (HOSTED && id === HOSTED.key && typeof hostedHeld === 'function') hostedHeld(state);
  if (HOSTED && id === HOSTED.key && typeof hostedMergeLibrary === 'function') hostedMergeLibrary(state, id);
  // Preserve any single-line fast sync that started after this /state request so an older full snapshot never reverts a settled workflow choice.
  const openedCache = openedLineCache.get(id);
  if (openedCache?.size) {
    for (const [lid, cached] of openedCache) {
      if ((openedLineAccepted.get(`${id}\0${lid}`) || 0) > request && cached?.line) {
        if (upsertLineInLists(state, cached.line)) {
          if (!Array.isArray(state.openLines)) state.openLines = [];
          if (!state.openLines.includes(lid)) state.openLines = [...state.openLines, lid];
        }
      }
    }
  }
  adoptState(state);
  if (responseShelfRev) noteShelfRev(id, responseShelfRev, { notify:hadProject });
  if (state.view !== 'rail') fullStateAccepted.set(id, request);
  return true;
}
