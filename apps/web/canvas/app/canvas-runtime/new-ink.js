// Ink not sent to the AI yet.
  function dirtyInputContains(snapshot, rect) {
    if (!containsRect(snapshot.box, rect)) return false;
    const path = snapshot.path;
    if (!path) return true;
    const inside = point => SELECT.pointInPolygon(point, path) || SELECT.pointNearPath(point, path, 0.01);
    if (!rect.w && !rect.h) return inside(rect);
    if (![{x:rect.x,y:rect.y},{x:rect.x+rect.w,y:rect.y},{x:rect.x,y:rect.y+rect.h},{x:rect.x+rect.w,y:rect.y+rect.h}].every(inside)) return false;
    // A concave boundary crossing the rectangle means some content is excluded.
    const inset = 0.01;
    for (let i=0;i<path.length;i++) {
      const a=path[i],b=path[(i+1)%path.length];let low=0,high=1;
      for (const [axis,span] of [["x","w"],["y","h"]]) {
        const min=rect[axis]+(rect[span]?inset:-inset),max=rect[axis]+(rect[span]?rect[span]-inset:inset),d=b[axis]-a[axis];
        if (!d) {if(a[axis]<=min||a[axis]>=max){high=-1;break;}}
        else {const t0=(min-a[axis])/d,t1=(max-a[axis])/d;low=Math.max(low,Math.min(t0,t1));high=Math.min(high,Math.max(t0,t1));}
      }
      if(high>low)return false;
    }
    return true;
  }
  function captureDirtyInput(box, path = null) {
    const snapshot = { box:{ ...box }, path:path?.length>=3?path.map(point=>({...point})):null, generation:state.recognitionGeneration, ink:new Map(), laterInk:new Map(),
      images:new Map(), texts:new Map(), hotspots:new Set(state.hotspotTrail), typed:state.latestTypedInput };
    for (const [k, canvas] of state.dirtyInkTiles) {
      const [tx, ty] = k.split(",").map(Number);
      if (!intersection(box, { x:tx * TILE, y:ty * TILE, w:TILE, h:TILE })) continue;
      const captured=offscreen(canvas.width,canvas.height),context=captured.getContext("2d");
      if(snapshot.path){
        context.beginPath();snapshot.path.forEach((point,index)=>{const x=(point.x-tx*TILE)*DIRTY_MASK_SCALE,y=(point.y-ty*TILE)*DIRTY_MASK_SCALE;index?context.lineTo(x,y):context.moveTo(x,y);});
        context.closePath();context.clip("evenodd");
      }
      context.drawImage(canvas,0,0);snapshot.ink.set(k,captured);
    }
    for (const [ids, items, target] of [[state.dirtyImageIds, state.images, snapshot.images], [state.dirtyTextBoxIds, state.textBoxes, snapshot.texts]]) {
      for (const item of items) if (ids.has(item.id) && dirtyInputContains(snapshot, item)) target.set(item.id, { item, signature:JSON.stringify([item.x,item.y,item.w,item.h,item.text]) });
    }
    snapshot.strokes=typeof smartSuggest==="object"?smartSuggest.strokes.filter(record=>dirtyInputContains(snapshot,record.box)):[];
    dirtyInputSnapshots.add(snapshot);
    return snapshot;
  }
  function captureSelectionDirtyInput(selection) {
    const box=selection.regionOnly?selection.box:selection.originalBox||selection.box,
      path=selection.regionOnly?selectionPathFor(selection):selection.originalPath||selectionPathFor(selection);
    return captureDirtyInput(box,path);
  }
  function releaseDirtyInput(snapshot) { dirtyInputSnapshots.delete(snapshot); }
  function consumeDirtyInput(snapshot) {
    if (!dirtyInputSnapshots.delete(snapshot) || snapshot.generation !== state.recognitionGeneration) return;
    for (const [k, captured] of snapshot.ink) {
      const current = state.dirtyInkTiles.get(k);
      if (!current) continue;
      const [tx, ty] = k.split(",").map(Number), box = dirtyMaskLocalBox(tx, ty, snapshot.box),
        later = snapshot.laterInk.get(k), context = current.getContext("2d", { willReadFrequently:true });
      if(!box)continue;
      const pixels = context.getImageData(0, 0, current.width, current.height),
        before = captured.getContext("2d").getImageData(0, 0, current.width, current.height).data,
        after = later?.getContext("2d").getImageData(0, 0, current.width, current.height).data;
      // Clear coverage exactly, including antialiased edges; drawing a mask
      // over itself with destination-out would leave partially opaque dirt.
      for (let y = Math.floor(box.y); y < Math.ceil(box.y + box.h); y++)
        for (let x = Math.floor(box.x); x < Math.ceil(box.x + box.w); x++) {
          const alpha = (y * current.width + x) * 4 + 3;
          if (before[alpha] && !after?.[alpha]) pixels.data[alpha] = 0;
        }
      if (typeof invalidateDirtyHistoryMask === "function") invalidateDirtyHistoryMask(current);
      context.putImageData(pixels, 0, 0);
      state.dirtyInkBounds.delete(k);
    }
    for (const [captured, ids, items] of [[snapshot.images, state.dirtyImageIds, state.images], [snapshot.texts, state.dirtyTextBoxIds, state.textBoxes]]) {
      for (const [id, old] of captured) {
        const item = items.find(item => item.id === id);
        if (item === old.item && JSON.stringify([item.x,item.y,item.w,item.h,item.text]) === old.signature) ids.delete(id);
      }
    }
    state.hotspotTrail = state.hotspotTrail.filter(point => !snapshot.hotspots.has(point) || !dirtyInputContains(snapshot, { ...point, w:0, h:0 }));
    if (state.latestTypedInput === snapshot.typed && snapshot.typed && dirtyInputContains(snapshot, snapshot.typed.box)) state.latestTypedInput = null;
    for(const record of snapshot.strokes||[])record.inputConsumed=true;
    recomputeDirtyBounds();
    if (typeof finishDirtyHistoryConsumption === "function") finishDirtyHistoryConsumption();
  }
  function paintDirtyStrokeSegment(canvas, tx, ty, a, b, erase, size) {
    if (typeof invalidateDirtyHistoryMask === "function") invalidateDirtyHistoryMask(canvas);
    const context = canvas.getContext("2d", { willReadFrequently:true });
    context.save();
    context.globalCompositeOperation = erase ? "destination-out" : "source-over";
    context.strokeStyle = "#000";
    context.lineWidth = Math.max(1, size * DIRTY_MASK_SCALE);
    context.lineCap = context.lineJoin = "round";
    context.beginPath();
    context.moveTo((a.x - tx * TILE) * DIRTY_MASK_SCALE, (a.y - ty * TILE) * DIRTY_MASK_SCALE);
    context.lineTo((b.x - tx * TILE) * DIRTY_MASK_SCALE, (b.y - ty * TILE) * DIRTY_MASK_SCALE);
    context.stroke();
    context.restore();
  }
  function trackDirtyStrokeSegment(tx, ty, a, b, erase, size, box) {
    const canvas = dirtyMaskTile(tx, ty, !erase);
    if (!canvas) return;
    paintDirtyStrokeSegment(canvas, tx, ty, a, b, erase, size);
    const k = key(tx, ty);
    for (const snapshot of dirtyInputSnapshots) if (snapshot.ink.has(k)) {
      if (!snapshot.laterInk.has(k)) snapshot.laterInk.set(k, offscreen(canvas.width, canvas.height));
      paintDirtyStrokeSegment(snapshot.laterInk.get(k), tx, ty, a, b, erase, size);
    }
    if (erase) {
      state.dirtyInkBounds.delete(k);
      state.drawing?.dirtyMaskTouched?.add(k);
    }
    else state.dirtyInkBounds.set(k, unionDirtyBounds(state.dirtyInkBounds.get(k), dirtyMaskLocalBox(tx, ty, box)));
  }
  function trackMergedImageAsDirty(item, box) {
    const x0 = Math.max(0, Math.floor(box.x / TILE)),
      y0 = Math.max(0, Math.floor(box.y / TILE)),
      x1 = Math.min(Math.ceil(SIZE / TILE) - 1, Math.ceil((box.x + box.w) / TILE) - 1),
      y1 = Math.min(Math.ceil(SIZE / TILE) - 1, Math.ceil((box.y + box.h) / TILE) - 1);
    for (let ty = y0; ty <= y1; ty++)
      for (let tx = x0; tx <= x1; tx++) {
        const canvas = dirtyMaskTile(tx, ty),
          context = canvas.getContext("2d", { willReadFrequently:true });
        if (typeof invalidateDirtyHistoryMask === "function") invalidateDirtyHistoryMask(canvas);
        context.drawImage(
          item.image,
          (item.x - tx * TILE) * DIRTY_MASK_SCALE,
          (item.y - ty * TILE) * DIRTY_MASK_SCALE,
          item.w * DIRTY_MASK_SCALE,
          item.h * DIRTY_MASK_SCALE,
        );
        const k = key(tx, ty);
        for (const snapshot of dirtyInputSnapshots) if (snapshot.ink.has(k)) {
          if (!snapshot.laterInk.has(k)) snapshot.laterInk.set(k, offscreen(canvas.width, canvas.height));
          snapshot.laterInk.get(k).getContext("2d").drawImage(item.image, (item.x - tx * TILE) * DIRTY_MASK_SCALE, (item.y - ty * TILE) * DIRTY_MASK_SCALE, item.w * DIRTY_MASK_SCALE, item.h * DIRTY_MASK_SCALE);
        }
        state.dirtyInkBounds.set(k, unionDirtyBounds(state.dirtyInkBounds.get(k), dirtyMaskLocalBox(tx, ty, box)));
      }
  }
  function dirtyMaskAlphaBounds(canvas) {
    const { width, height } = canvas;
    if (!width || !height) return null;
    const data = canvas.getContext("2d", { willReadFrequently:true }).getImageData(0, 0, width, height).data;
    let left = width, top = height, right = -1, bottom = -1;
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        if (!data[(y * width + x) * 4 + 3]) continue;
        left = Math.min(left, x);
        top = Math.min(top, y);
        right = Math.max(right, x);
        bottom = Math.max(bottom, y);
      }
    return right < 0 ? null : { x:left, y:top, w:right - left + 1, h:bottom - top + 1 };
  }
  function recomputeDirtyBounds() {
    let next = null;
    for (const [k, canvas] of [...state.dirtyInkTiles]) {
      let local = state.dirtyInkBounds.get(k);
      if (!state.dirtyInkBounds.has(k)) {
        local = dirtyMaskAlphaBounds(canvas);
        state.dirtyInkBounds.set(k, local);
      }
      if (!local) {
        state.dirtyInkTiles.delete(k);
        state.dirtyInkBounds.delete(k);
        continue;
      }
      const [tx, ty] = k.split(",").map(Number);
      next = unionDirtyBounds(next, {
        x:tx * TILE + local.x / DIRTY_MASK_SCALE,
        y:ty * TILE + local.y / DIRTY_MASK_SCALE,
        w:local.w / DIRTY_MASK_SCALE,
        h:local.h / DIRTY_MASK_SCALE,
      });
    }
    for (const id of [...state.dirtyImageIds]) {
      const item = state.images.find((candidate) => candidate.id === id);
      if (item) next = unionDirtyBounds(next, imageBox(item));
      else state.dirtyImageIds.delete(id);
    }
    for (const id of [...state.dirtyTextBoxIds]) {
      const item = state.textBoxes.find((candidate) => candidate.id === id);
      if (item) next = unionDirtyBounds(next, textBoxBox(item));
      else state.dirtyTextBoxIds.delete(id);
    }
    state.dirty = next;
    if (!next) state.autoEligible = false;
    return next;
  }
  function clearDirtyContributionTracking() {
    dirtyInputSnapshots.clear();
    state.dirtyInkTiles.clear();
    state.dirtyInkBounds.clear();
    state.dirtyImageIds.clear();
    state.dirtyTextBoxIds.clear();
  }
  // Every successful AI action retires all pending input. Capture scope only
  // controls what is sent (for example a masked lasso), never what is cleared.
  function consumeAllDirtyInput() {
    if (state.activeAI) state.activeAI.inputCleared = false;
    state.dirty = null;
    state.autoEligible = false;
    state.hotspotTrail = [];
    state.latestTypedInput = null;
    clearDirtyContributionTracking();
    if (typeof smartSuggestInputConsumed === "function") smartSuggestInputConsumed(typeof smartSuggest === "object" ? smartSuggest.strokes.at(-1)?.id || 0 : 0);
    if (typeof finishDirtyHistoryConsumption === "function") finishDirtyHistoryConsumption();
  }
  // Stroke boxes follow pen points; their dirty mask also covers the pen width.
  function dirtyInputScope(box, margin = 0) {
    let pad = margin;
    if (typeof smartSuggest === "object") for (const record of smartSuggest.strokes) {
      const b = record.box;
      if (b.x <= box.x + box.w && b.x + b.w >= box.x && b.y <= box.y + box.h && b.y + b.h >= box.y)
        pad = Math.max(pad, (record.size || 0) / 2 + 2 + 1 / DIRTY_MASK_SCALE);
    }
    return { x:box.x - pad, y:box.y - pad, w:box.w + pad * 2, h:box.h + pad * 2 };
  }
  // A scoped request (an explicit target, the visible marks on a Widget)
  // sends only part of the pending input. Clear that part; keep the rest.
  function consumeDirtyInputScope(box) {
    filterErasedDirtyHotspots(clearDirtyInkRegion(box));
    for (const [ids, items, boxFor] of [[state.dirtyImageIds, state.images, imageBox], [state.dirtyTextBoxIds, state.textBoxes, textBoxBox]])
      for (const item of items) if (ids.has(item.id) && containsRect(box, boxFor(item))) ids.delete(item.id);
    if (state.latestTypedInput && containsRect(box, state.latestTypedInput.box)) state.latestTypedInput = null;
    if (typeof smartSuggest === "object") for (const record of smartSuggest.strokes) if (containsRect(box, record.box)) record.inputConsumed = true;
    recomputeDirtyBounds();
  }
  function filterErasedDirtyHotspots(touchedTiles) {
    const pixels = new Map();
    state.hotspotTrail = state.hotspotTrail.filter((point) => {
      const tx = Math.floor(point.x / TILE),
        ty = Math.floor(point.y / TILE),
        k = key(tx, ty),
        canvas = state.dirtyInkTiles.get(k);
      if (touchedTiles && !touchedTiles.has(k)) return true;
      if (!canvas) return false;
      if (!pixels.has(k)) pixels.set(k, canvas.getContext("2d", { willReadFrequently:true }).getImageData(0, 0, canvas.width, canvas.height));
      const image = pixels.get(k),
        x = Math.max(0, Math.min(image.width - 1, Math.floor((point.x - tx * TILE) * DIRTY_MASK_SCALE))),
        y = Math.max(0, Math.min(image.height - 1, Math.floor((point.y - ty * TILE) * DIRTY_MASK_SCALE)));
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const px = x + dx, py = y + dy;
          if (px >= 0 && py >= 0 && px < image.width && py < image.height && image.data[(py * image.width + px) * 4 + 3]) return true;
        }
      return false;
    });
  }
  function reconcileDirtyAfterTextBoxDeletion(deletedTextBox) {
    const deletedBox = textBoxBox(deletedTextBox);
    const latestTypedBox = state.latestTypedInput?.box,
      deletedLatestTypedInput = latestTypedBox
        && ["x", "y", "w", "h"].every((key) => Math.abs(latestTypedBox[key] - deletedBox[key]) < .001);
    if (deletedLatestTypedInput) state.latestTypedInput = null;
    state.dirtyTextBoxIds.delete(deletedTextBox.id);
    recomputeDirtyBounds();
  }
  function textEditorScreenPoint(editor) {
    return { left: editor.x * state.scale + state.panX, top: editor.y * state.scale + state.panY };
  }
  function textEditorViewportSize() {
    const { width, height } = canvasViewportMetrics();
    return { width, height };
  }
