// Keep the review independent of reader repaints (including stale and label SSE events).
window.CodeMapMarkup = (() => {
  const ui = window.CodeMapUI;
  window.linesAddPhrases({
    'Markup on Canvas':'在画布上标注', 'Opening Canvas…':'正在打开画布…', 'Reviewing markup…':'正在分析标注…',
    'Review changes':'审阅更改', 'Map labels':'地图标签', 'Apply to map':'应用到地图', 'Source changes':'源代码更改',
    'Checks after writing':'写入后检查', 'Discard':'放弃', 'Confirm & write {n} files':'确认并写入 {n} 个文件',
    'Confirm & write 1 file':'确认并写入 1 个文件', 'Write these changes to disk?':'要将这些更改写入磁盘吗？',
    'Source changed. No files were written.':'源代码已更改，未写入任何文件。', 'Recalculate diff':'重新计算差异',
    'Which module should change, and what should change?':'要修改哪个模块？具体改什么？',
    'Clarify your markup':'补充说明标注', 'Review again':'重新分析', 'Open draft':'打开草稿',
    'A mark is outside the modules. Move it or describe its target.':'有标注位于模块之外，请移动标注或说明目标。',
    'Saving changes…':'正在保存更改…', 'Written':'已写入', 'Could not write':'无法写入', 'Passed':'通过',
    'Failed':'失败', 'Labels updated':'标签已更新', 'Close review':'关闭审阅', 'Write results':'写入结果',
    'Canvas save failed. Open the draft and try again.':'画布保存失败，请打开草稿后重试。',
    'Canvas could not open.':'无法打开画布。', 'Impacted modules':'受影响的模块'
  });
  const records = new Map();
  let mounted;
  const key = c => JSON.stringify([c.projectId,c.pageId,c.diagramId]);
  const literal = text => '<span data-no-i18n>'+esc(String(text))+'</span>';
  const button = (action,label,primary=false) => '<button type="button" data-cm="markup-'+action+'" class="'+
    (primary?'cm-primary':'')+'">'+esc(linesT(label))+'</button>';
  const post = (r,action,body={}) => api(pathFor(r.projectId)+'/code-map/markup/'+
    (action==='open'?'open':r.sessionId+'/'+action),{method:'POST',body});

  // The reader owns the sheet slot above .cm-body. Use the adjacent column when
  // there is enough space to keep both the diagram and the review legible.
  const sheetStyle = `<style>
    .cm-review {padding:14px; border-bottom:1px solid var(--line); background:var(--paper)}
    .cm-review strong {font-size:14px}
    .cm-review section {line-height:1.7}
    .cm-review pre {margin:5px 0; padding:10px; white-space:pre-wrap; overflow-wrap:anywhere;
      background:var(--soft); font:12px/1.55 var(--mono); tab-size:2}
    .cm-review input {width:100%; color:var(--ink); background:var(--paper); border:1px solid var(--line); border-radius:6px}
    @media (min-width: 1024px) {
      .cm-card:not(.cm-narrow) .cm-work:has(.cm-review) {display:grid;grid-template-columns:minmax(0,2fr) minmax(0,3fr)}
      .cm-card:not(.cm-narrow) .cm-work:has(.cm-review) > :is(.cm-top,.cm-toolbar) {grid-column:1/-1}
      .cm-card:not(.cm-narrow) .cm-work:has(.cm-review) > .cm-sheet {grid-column:2;grid-row:3;border-left:1px solid var(--line)}
      .cm-card:not(.cm-narrow) .cm-work:has(.cm-review) > .cm-body {display:contents}
      .cm-card:not(.cm-narrow) .cm-work:has(.cm-review) .cm-center {grid-column:1;grid-row:3}
      .cm-card:not(.cm-narrow) .cm-work:has(.cm-review) .cm-files {grid-column:1/-1;border-top:1px solid var(--line)}
    }
  </style>`;
  function diffHTML(diff) {
    return diff.split('\n').map(line=>{
      const color = line.startsWith('+') ? 'green' : line.startsWith('-') ? 'red' : '';
      return color ? '<span style="color:var(--'+color+')">'+esc(line)+'</span>' : esc(line);
    }).join('\n');
  }
  function sourceHTML(r,p) {
    const names = p.impactedEntityIds.map(id=>r.names.get(id) || id);
    const files = p.files.map(f=>'<div style="margin-top:8px">'+literal(f.rootId+' / '+f.path+'   +'+f.add+' −'+f.del)+
      '<pre data-no-i18n tabindex="0">'+
      diffHTML(f.unifiedDiff)+'</pre></div>').join('');
    const label = p.files.length===1 ? 'Confirm & write 1 file' : linesT('Confirm & write {n} files').replace('{n}',p.files.length);
    return '<section style="min-width:0;flex:3 1 380px"><strong>Source changes</strong> '+literal(p.summary)+
      '<div><b>Impacted modules</b> '+literal(names.join(', '))+'</div>'+
      '<div><b>Checks after writing</b> '+literal(p.plannedChecks.map(c=>c.label).join(', '))+'</div>'+
      '<div style="max-height:36vh;overflow:auto;margin-bottom:8px">'+files+'</div>'+button('confirm',label,true)+'</section>';
  }
  function resultsHTML(result) {
    return '<strong>Write results</strong>'+[
      ...result.failed.map(f=>['Could not write',f.path+' · '+f.error]),
      ...result.written.map(f=>['Written',f.path]),
      ...result.checkResults.map(c=>[c.ok?'Passed':'Failed',c.label+' · '+c.output])
    ].map(([label,value])=>'<div><b>'+label+'</b> '+literal(value)+'</div>').join('');
  }
  function paint() {
    if (!mounted) return;
    const {host,context} = mounted, r = records.get(key(context));
    const launch = host.closest('.cm-work')?.querySelector('[data-cm="markup-open"]');
    if (launch) launch.disabled = Boolean(r && !r.done);
    host.replaceChildren();
    if (!r) return;
    const draft = r.draft;
    let html = r.busy ? '<span role="status">'+r.busy+'</span>' : '';
    if (r.labelsApplied) html += '<strong>Labels updated</strong>';
    if (r.result) html += '<div>'+resultsHTML(r.result)+'</div>';
    if (r.error) html += '<div role="alert" style="color:var(--red)">'+esc(r.error)+'</div>';
    if (!r.busy && !r.done) {
      if (r.conflict || r.result?.failed.length) {
        html += button('retry','Recalculate diff',true);
      } else if (r.saveFailed) {
        html += button('draft','Open draft',true);
      } else if (r.error || draft?.classification==='ambiguous') {
        if (draft?.anchors.some(a=>!a.matched)) html += '<div>A mark is outside the modules. Move it or describe its target.</div>';
        if (draft?.clarification) html += '<div>'+esc(draft.clarification)+'</div>';
        html += '<label>Clarify your markup <input style="max-width:100%;padding:7px" value="'+esc(r.note || '')+'"></label>'+
          button('retry','Review again',true)+(r.labelsApplied?'':button('draft','Open draft'));
      } else if (draft) {
        const labels = draft.labelChanges.length ? '<section style="flex:1 1 190px;min-width:0"><strong>Map labels</strong>'+
          draft.labelChanges.map(c=>'<div>'+literal(c.from)+' → '+literal(c.to)+'</div>').join('')+
          button('labels','Apply to map',!draft.codeProposal)+'</section>' : '';
        html += '<strong>Review changes</strong><div style="display:flex;flex-wrap:wrap;gap:16px;width:100%">'+labels+
          (draft.codeProposal?sourceHTML(r,draft.codeProposal):'')+'</div>';
      }
    }
    if (!r.busy) html += r.done ? button('close','Close review') : button('discard','Discard');
    host.innerHTML = sheetStyle+'<div class="cm-row cm-review">'+html+'</div>';
    linesTranslateTree(host);
  }

  async function work(r,message,fn) {
    if (r.busy) return;
    r.busy = message;
    r.error = '';
    paint();
    try { await fn(); }
    catch (e) {
      r.conflict = e.status===409 && e.code==='HASH_MISMATCH';
      r.error = r.conflict ? 'Source changed. No files were written.' : e.message;
      if (!r.sessionId) r.done = true;
    } finally { r.busy = ''; paint(); }
  }
  async function launch(r) {
    const q = new URLSearchParams({linesProject:r.projectId,linesCanvas:r.canvasSource,linesTitle:r.title,
      linesDraft:'1',linesCodeMapSession:r.sessionId,linesBack:r.back});
    if (!await window.PenEchoCanvasShell.open('/index.html?'+q,{draft:true})) throw Error('Canvas could not open.');
  }
  function open(context,host) {
    const {projectId,view,pageId,diagramId,direction,versionId,selectedEntityId,page} = context;
    const returnRoute = {view,pageId,diagramId,direction,entityId:selectedEntityId};
    const r = {projectId,returnRoute,back:location.hash.slice(1),names:new Map(page.entities.map(e=>[e.id,e.displayName]))};
    records.set(key(context),r);
    const viewport = host.closest('.cm-work').querySelector('.cm-viewport');
    return work(r,'Opening Canvas…',async()=>{
      // The board goes to Canvas as shown: its zoom stop and chosen view.
      const now = ui.getState(projectId) || {}, board = !(now.diagramId ?? diagramId) || (now.diagramId ?? diagramId)==='board';
      const shown = board ? {diagramId:'board',level:now.level || context.level || 'modules',
        ...((now.viewId ?? context.viewId) ? {view:now.viewId ?? context.viewId} : {}),
        ...(typeof linesIsZh==='function' && linesIsZh() ? {lang:'zh'} : {})} : {diagramId};
      Object.assign(r,await post(r,'open',{versionId,pageId,direction,returnRoute,...shown,
        width:Math.max(240,viewport.clientWidth-24),height:Math.max(360,Math.min(680,innerHeight-270))}));
      await launch(r);
    });
  }
  function review(r) {
    return work(r,'Reviewing markup…',async()=>{
      const saved = await window.PenEchoCanvasShell.awaitSave(r.projectId,r.canvasSource);
      r.saveFailed = saved?.failed;
      if (r.saveFailed) throw Error('Canvas save failed. Open the draft and try again.');
      r.draft = await post(r,'submit',{note:r.note});
      r.conflict = false;
      r.result = null;
    });
  }
  function onCanvasClosed(target) {
    const r = [...records.values()].find(x=>x.sessionId===target.linesCodeMapSession && x.projectId===target.project);
    if (!r || r.done) return;
    // Let the shell finish its own destination navigation before restoring the reader.
    setTimeout(()=>{
      const state = ui.getState(r.projectId);
      if (S.cur!==r.projectId || S.route.view!==r.returnRoute.view || state.pageId!==r.returnRoute.pageId ||
          state.diagramId!==r.returnRoute.diagramId || location.hash.slice(1)!==r.back) ui.navigateTo(r.projectId,r.returnRoute);
      void review(r);
    },0);
  }
  function action(context,name) {
    const id = key(context), r = records.get(id);
    if (!r || r.busy) return;
    if (name==='close') { records.delete(id); paint(); return; }
    if (name==='draft') return work(r,'Opening Canvas…',()=>launch(r));
    if (name==='retry') return review(r);
    const p = r.draft?.codeProposal;
    if (name==='confirm' && (!p || !window.confirm(linesT('Write these changes to disk?')+'\n\n'+
      p.files.map(f=>f.rootId+' / '+f.path).join('\n')))) return;
    return work(r,'Saving changes…',async()=>{
      if (name==='discard') {
        await post(r,'discard');
        records.delete(id);
      } else if (name==='labels') {
        await post(r,'apply-labels',{labelChanges:r.draft.labelChanges});
        r.labelsApplied = true;
        r.draft.labelChanges = [];
        r.done = !p;
        void ui.refresh(r.projectId,{force:true});
      } else if (name==='confirm') {
        const expectedHashes = Object.fromEntries(p.files.map(f=>[f.path,f.baseSha256]));
        r.result = await post(r,'confirm',{confirmToken:p.confirmToken,expectedHashes,runChecks:true});
        r.draft.codeProposal = null;
        r.done = !r.result.failed.length && !r.draft.labelChanges.length;
      }
    });
  }

  ui.registerToolbarHook('markup',(host,context)=>{
    // Markup belongs to the Code map page's More menu, never to Home.
    if (context.view !== 'code-map') return;
    host.innerHTML = button('open','Markup on Canvas');
    host.firstElementChild.onclick = ()=>open(context,host);
  });
  ui.registerSheetSlot('markup',(host,context)=>{
    mounted = {host,context};
    host.oninput = e=>{ records.get(key(context)).note = e.target.value; };
    host.onclick = e=>{
      const name = e.target.closest('button')?.dataset.cm;
      if (name) void action(context,name.slice(7));
    };
    paint();
    return ()=>{ if (mounted?.host===host) mounted = null; };
  });
  return {onCanvasClosed};
})();
