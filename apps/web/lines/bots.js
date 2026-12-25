// One conversation store for the page and Canvas.
const BotsPage = (() => {
  const t = (en,cn) => linesIsZh() ? cn : en;
  const title = () => t('Bots','Bot');
  const enabled = () => !HOSTED?.read && !HOSTED?.shared && !HOSTED?.nonOwner;
  const sessions = new Map();
  const confirming = new Set();
  const pending = new Map(), pendingTimers = new Map(), pendingGen = new Map(), pendingCollapsed = new Set(), pendingPicks = new Map(), pendingResolved = new Map();
  let bots = [], limits = {}, computers = [], loaded = false, generation = 0, dock = '', canvas = '';
  const find = id => bots.find(b => b.id === id);
  function session(id) {
    if (!sessions.has(id)) sessions.set(id,{messages:new Map(),turns:[],files:[],draft:'',seq:0,replyTo:'',replyItem:null});
    return sessions.get(id);
  }
  const path = id => '/' + encodeURIComponent(id);
  const post = body => ({method:'POST',body});
  async function call(suffix = '', {body,onEvent,...init} = {}) {
    init.headers = {accept:onEvent ? 'text/event-stream' : 'application/json'};
    if (body !== undefined) {
      init.headers['content-type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
    const response = await (HOSTED ? hostedBots(suffix,init) : fetch('/api/lines/bots'+suffix,init));
    if (!response.ok) {
      const data = await response.json().catch(()=>({}));
      if (HOSTED && response.status===409 && data.error==='bot_limit') {
        throw Object.assign(new Error(data.message),{status:409,code:'BOT_LIMIT',data:data.details});
      }
      throw Object.assign(new Error(data.message || data.error || response.statusText),{status:response.status,code:data.code,data});
    }
    if (!onEvent) return response.status === 204 ? {} : response.json();
    const reader = response.body.getReader(), decoder = new TextDecoder();
    let buffer = '', finished = false;
    try {
      while (!finished) {
        const {value,done} = await reader.read();
        buffer += decoder.decode(value,{stream:!done});
        const frames = buffer.split(/\r?\n\r?\n/);
        buffer = frames.pop();
        for (const frame of frames) {
          const name = /^event:\s*(\w+)/m.exec(frame)?.[1];
          if (!name) continue;
          const data = JSON.parse(frame.split(/\r?\n/).filter(l=>l.startsWith('data:')).map(l=>l.slice(5)).join('\n'));
          onEvent(name,data);
          if (name === 'error') throw Object.assign(new Error(data.message),{code:data.code,data});
          if (name === 'done') finished = true;
        }
        if (done && !finished) throw Object.assign(Error(t('Reply interrupted','回复中断')),{code:'BOT_INTERRUPTED'});
      }
    } finally { await reader.cancel(); }
  }
  const I = {
    bot:'<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v8a2.5 2.5 0 0 1-2.5 2.5H12l-4.5 3.5V17h-1A2.5 2.5 0 0 1 4 14.500z"/><path d="M9 10.500h.01M15 10.500h.01"/></svg>',
    plus:'<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
    gear:'<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M5 7h9M18 7h1M5 12h2M11 12h8M5 17h7M16 17h3"/><circle cx="16" cy="7" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="14" cy="17" r="2"/></svg>',
    cloud:'<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M7 18a4 4 0 0 1-.500-7.970A5.500 5.500 0 0 1 17.200 9.500 4.300 4.300 0 0 1 17 18z"/></svg>',
    send:'<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.200" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5M6 11l6-6 6 6"/></svg>',
    x:'<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>',
    back:'<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.200" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5l-7 7 7 7"/></svg>',
    check:'<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
    open:'<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 17L17 7M9 7h8v8"/></svg>',
    chev:'<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>',
  };
  const button = (action,label,cls='bt-btn',icon='',value='') =>
    `<button type="button" class="${cls}" data-bot-action="${action}" data-value="${esc(value)}" aria-label="${esc(label)}" title="${esc(label)}">${icon || esc(label)}</button>`;
  const avatar = (b,size='') => {
    const colors = ['#2563eb','#0f766e','#b45309','#be4564','#475569'];
    const index = [...b.id].reduce((n,c)=>n+c.codePointAt(0),0)%colors.length;
    return `<span class="bt-av ${size}" style="background:${colors[index]}">${esc([...b.name][0] || '?')}${HOSTED && b.origin==='computer' && b.online ? '<u></u>' : ''}</span>`;
  };
  const unread = () => bots.reduce((n,b)=>n+(b.archivedAt ? 0 : b.unread || 0),0);
  // Bots shown in the sidebar keep the list's fixed order, so rows never jump when a message arrives.
  const pinned = () => HOSTED ? [] : bots.filter(b=>b.pinned && !b.archivedAt);
  const RAIL_FOLD_KEY = 'penecho-bots-rail-folded';
  let railFolded = false;
  try { railFolded = typeof localStorage !== 'undefined' && localStorage.getItem(RAIL_FOLD_KEY) === '1'; } catch {}
  function setRailFolded(next) {
    railFolded = Boolean(next);
    try { if (typeof localStorage !== 'undefined') localStorage.setItem(RAIL_FOLD_KEY, railFolded ? '1' : '0'); } catch {}
    railChanged();
  }
  function rail() {
    if (!enabled()) return '';
    const page = S.route.view==='bots' && !canvas && !S.shelfPage && !S.newPage && !S.quickStart;
    const shown = pinned(), here = page && shown.some(b=>b.id===S.route.botId) ? S.route.botId : '';
    const openPins = shown.length > 0 && !railFolded;
    const row = (on,label,mark,count,id='') => `<div class="rail-item"><button type="button" class="rail-row${on?' on':''}" data-act="bots-open"${id?' data-bot="'+esc(id)+'"':''} aria-label="${esc(label)}" title="${esc(label)}" ${on?'aria-current="page"':''}><span class="pglyph rail-mark">${mark}</span><span class="rail-name">${esc(label)}</span><b class="bt-badge">${count || ''}</b></button></div>`;
    const foldLabel = openPins ? t('Fold pinned bots','收起左侧 Bot') : t('Show pinned bots','展开左侧 Bot');
    const foldBtn = shown.length ? `<button type="button" class="bt-rail-fold" data-act="bots-rail-fold" aria-expanded="${openPins}" aria-controls="bt-rail-pins" aria-label="${esc(foldLabel)}" title="${esc(foldLabel)}">${I.chev}</button>` : '';
    const headOn = page && (!here || !openPins);
    const head = `<div class="rail-item bt-rail-bots${shown.length?' has-pins':''}"><button type="button" class="rail-row${headOn?' on':''}" data-act="bots-open" aria-label="${esc(title())}" title="${esc(title())}" ${headOn?'aria-current="page"':''}><span class="pglyph rail-mark">${I.bot}</span><span class="rail-name">${esc(title())}</span><b class="bt-badge">${unread() || ''}</b></button>${foldBtn}</div>`;
    // Pinned bots sit in a foldable tree under Bots in their own capped box, so the project list below always keeps its room.
    return head + (openPins ? `<div class="bt-rail-pins" id="bt-rail-pins" role="group" aria-label="${esc(t('Pinned bots','左侧显示的 Bot'))}">${shown.map(b=>row(here===b.id,b.name,avatar(b,'bt-xs'),b.unread,b.id)).join('')}</div>` : '');
  }
  let railShown = '';
  function railChanged() {
    const next = rail();
    if (next===railShown) return;
    railShown = next;
    if (typeof renderRail==='function') renderRail();
  }
  function open(botId='') {
    if (!enabled()) return;
    const route = {view:'bots',botId};
    if (project()) go(route);
    else if (S.projects.length) switchProject(S.projects[0].id,{route});
  }
  ACT['bots-open'] = el => open(el?.dataset?.bot || '');
  ACT['bots-rail-fold'] = () => setRailFolded(!railFolded);
  const ordered = () => HOSTED ? bots : [...bots].sort((a,b)=>(b.last?.at || b.startedAt)-(a.last?.at || a.startedAt));
  const phone = typeof matchMedia==='function' && matchMedia('(max-width:600px)');
  const current = () => dock || (S.route.view==='bots' && !canvas && (S.route.botId || (!phone?.matches && ordered().find(b=>!b.archivedAt)?.id)));
  phone?.addEventListener?.('change',()=>{ if (S.route.view==='bots') void refresh(); });
  const newLabel = () => t('New bot','新建 Bot');
  function list() {
    const rows = ordered();
    const selected = S.route.botId || (!phone?.matches && rows.find(b=>!b.archivedAt)?.id);
    function group(label,filter) {
      const items = rows.filter(filter);
      if (!items.length) return '';
      return (label ? `<div class="bt-bsec">${label}</div>` : '') + items.map(b =>
        `<button data-bot-action="select" data-value="${esc(b.id)}" class="bt-bot ${b.id===selected?'bt-on':''} ${b.startedAt?'':'bt-sleep'}">
          ${avatar(b)}<span class="bt-mid"><span class="bt-nm">${esc(b.name)}${b.sync?I.cloud:''}</span><span class="bt-pv">${esc(b.last?.text || '')}</span></span>
          <span class="bt-rt">${b.last?.at ? new Date(b.last.at).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'}) : ''}${b.unread ? '<b>'+Number(b.unread)+'</b>':''}</span></button>`).join('');
    }
    const started = b=>!b.archivedAt && (HOSTED || b.startedAt);
    return `<div class="bt-bhead"><h1>${title()}</h1>${button('new',newLabel(),'bt-btn bt-sm',I.plus+' '+newLabel())}</div>
      <div class="bt-bscroll">${group('',b=>started(b) && (!HOSTED || b.origin==='cloud'))}
      ${HOSTED ? group(t('From your Mac','来自你的 Mac'),b=>started(b) && b.origin==='computer'):''}
      ${group(t('Not started yet','尚未开始'),b=>!HOSTED && !b.archivedAt && !b.startedAt)}
      ${group(t('Archived','已归档'),b=>b.archivedAt)}</div>`;
  }
  // A Task reporting back: what it says, what it made, what it asks and what could come next, all in the chat.
  const reports = c => c?.type==='ready' || (c?.type==='needs' && Array.isArray(c.questions));
  // Answers picked on a card whose questions go back together, and the cards opened to all their questions. Both by message id.
  const picks = new Map(), unfolded = new Set();
  const FOLD = 4;
  function cardTarget(c) {
    const result = reports(c);
    const label = c.source ? t('Open canvas','打开画布') : result ? t('Open result','打开结果') : t('Open task','打开任务');
    return {action:result?'result':'open',label};
  }
  function cardTitle(c) {
    const {action,label} = cardTarget(c);
    return `<button type="button" class="bt-card-title" data-bot-action="${action}" title="${label}" aria-label="${esc(c.title ? c.title+' · '+label : label)}">${esc(c.title || label)}${I.open}</button>`;
  }
  function cardMenu(c) {
    if (c.done || c.type==='needs' || c.state==='stopped') return '';
    const label = t('More actions','更多操作');
    return `<button type="button" class="bt-btn bt-icon bt-card-menu" data-bot-action="card-menu" aria-haspopup="menu" aria-expanded="false" title="${label}" aria-label="${esc(c.title ? label+' · '+c.title : label)}">${ic('more',17)}</button>`;
  }
  function taskCard(c,id,superseded) {
    const stopped = c.state==='stopped', local = c.state==='held' || c.target==='local';
    const [label,color] = stopped ? [t('Stopped','已停止'),'you'] : local ? [t('Local','本地执行'),'local'] : [t('Task','任务'),'run'];
    const route = [c.computer,c.model].filter(Boolean).join(' · ');
    return `<div class="bt-card bt-task" data-message="${esc(id)}"><div class="bt-top">
      <span class="bt-pill bt-${color}">${label}</span>${cardTitle(c)}${superseded?'':cardMenu(c)}</div>
      ${route ? `<p class="bt-route-meta">${esc(route)}</p>` : ''}
      ${c.done && !stopped ? `<span class="bt-ready-done">${esc(c.done)}</span>` : ''}</div>`;
  }
  function openPendingKeys(entry) {
    if (entry.openKeys) return entry.openKeys;
    const keys = new Set();
    function include(key) {
      keys.add(key);
      // Notification cards may address a whole request rather than a question.
      for (let i = key.indexOf(':'); i >= 0; i = key.indexOf(':', i + 1)) keys.add(key.slice(0, i));
    }
    for (const item of entry.items) include(item.key);
    for (const key of entry.dismissed || []) include(key);
    return entry.openKeys = keys;
  }
  function isKeyHandled(botId, key) {
    if (!key || !botId) return false;
    const entry = pending.get(botId);
    if (entry && openPendingKeys(entry).has(key)) return false;
    if (pendingResolved.get(botId)?.has(key)) return true;
    if (!entry || entry.partial) return false;
    return true;
  }
  function readyCard(c,id='',extraHTML='',botId=current()) {
    const effDone = c.done || ((c.type==='needs' || c.type==='ready') && c.key && isKeyHandled(botId,c.key) ? t('Handled','已处理') : '');
    const questions = c.questions || [], asks = c.asks || [], wants = questions.length || asks.length;
    const all = unfolded.has(id), fold = list => all ? list : list.slice(0,FOLD), picked = picks.get(id) || {};
    const total = questions.length+asks.length+(Number(c.more) || 0), folded = questions.length+asks.length-fold(questions).length-fold(asks).length;
    const status = wants ? t('Needs your reply','等你回复')
      : c.state==='done' ? t('Task completed','任务已完成')
      : c.state==='ready' ? t('Ready for review','待查看')
      : t('Ready','已完成');
    const part = (action,label,cls,html,value,i) =>
      `<button type="button" class="${cls}" data-bot-action="${action}" data-q="${i}" data-value="${esc(value)}" title="${esc(label)}">${html}</button>`;
    const files = (c.links || []).map(f => f.url
      ? `<a class="bt-ready-file" href="${esc(f.url)}" target="_blank" rel="noopener">${ic('arrow',13)}<span>${esc(f.label)}</span></a>`
      : part('file',f.label,'bt-ready-file',ic(FILE_ICON(f.path),14)+`<span>${esc(f.label)}</span>`,f.path,0)).join('');
    const choice = (i,o,n) => picked[i]===undefined ? (n?'':' bt-primary') : picked[i]===o ? ' bt-picked' : '';
    const rest = folded || (!all && c.more) ? part('more',t('Show all questions','显示全部问题'),'bt-btn bt-sm bt-ready-more',esc(t('All '+total+' questions','全部 '+total+' 个问题')),'',0)
      : all && c.more ? part('open',t('Open task','打开任务'),'bt-btn bt-sm bt-ready-more',esc(t(c.more+' more in the task','任务里还有 '+c.more+' 个')),'',0) : '';
    const asked = fold(questions).map((q,i) => `<div class="bt-ready-q"><p>${esc(q.text)}</p>${q.done
      ? `<span class="bt-ready-done">${I.check}<span>${esc(String(q.done))}</span></span>`
      : (!effDone && (q.options || []).length) ? `<div class="bt-ready-opts">${q.options.map((o,n) => part('answer',o,'bt-btn bt-sm'+choice(i,o,n),esc(o),o,i)).join('')}</div>` : ''}</div>`).join('')
      + (asks.length ? `<ul class="bt-ready-asks">${fold(asks).map(a => `<li>${esc(a)}</li>`).join('')}</ul>` : '') + (effDone ? '' : rest);
    const next = effDone ? '' : (c.next || []).map((n,i) => part('next',n.ask,'bt-next-link',esc(n.label),n.label,i)).join('');
    return `<div class="bt-bub bt-ready-bub${wants?' bt-ready-wants':''}" data-message="${esc(id)}"><div class="bt-ready-body">
      <div class="bt-ready-head"><span class="bt-ready-meta"><span class="bt-ready-dot" aria-hidden="true"></span>${status}</span>${effDone?'':cardMenu(c)}</div>
      ${cardTitle(c)}
      ${extraHTML?`<div class="bt-ready-note words md-words">${extraHTML}</div>`:''}
      ${files?`<div class="bt-ready-files">${files}</div>`:''}
      ${asked?`<div class="bt-ready-qs">${asked}</div>`:''}
      ${next?`<div class="bt-ready-next">${next}</div>`:''}
      ${effDone?`<span class="bt-ready-done">${I.check}<span>${esc(String(effDone))}</span></span>`:''}
    </div></div>`;
  }
  function card(c,id='',superseded=false,botId=current()) {
    if (reports(c)) return readyCard(c,id,'',botId);
    if (c.type==='task') return taskCard(c,id,superseded);
    if (c.type==='watch') {
      const [label,color] = c.state==='completed' ? [t('Completed','已完成'),'done']
        : c.state==='paused' ? [t('Paused','已暂停'),'you']
        : c.state==='off' ? [t('Stopped','已停止'),'you']
        : [t('Monitor','任务监控'),'rt'];
      const detail = c.detail ? `<p class="bt-detail">${esc(c.detail)}</p>` : '';
      const ended = Boolean(c.done) || c.state==='completed' || c.state==='off';
      const doneText = c.done || (c.state==='completed' ? t('Completed','已完成') : t('Stopped','已停止'));
      const items = c.state==='paused' ? [['watch-on',t('Resume','恢复监控')]]
        : [['watch-now',t('Report now','立即汇报')],['watch-off',t('Turn off','停止监控')]];
      return `<div class="bt-card" data-message="${esc(id)}"><div class="bt-top"><strong>${esc(c.title || '')}</strong><span class="bt-pill bt-${color}">${label}</span></div>${detail}
        <div class="bt-acts">${ended ? esc(String(doneText)) : items.map(([key,text],i)=>button(key,text,'bt-btn bt-sm'+(i?'':' bt-primary'),'',text)).join('')}</div></div>`;
    }
    const actions = {
      needs:[t('Needs you','需要你回答'),'you',...(c.options || []).map(o=>['answer',o.label || o])],
      routine:[t('Routine','例行任务'),'rt',['change',t('Change','更改')],['off',t('Turn off','关闭')]],
      confirm:[t('Confirm','确认'),'you',['yes',t('Do it','执行')],['no',t('Not now','暂不')]],
      canvas:[t('Canvas','画布'),'run',['open',t('Open canvas','打开画布')]]
    };
    if (!Object.hasOwn(actions,c.type)) return '';
    const [label,color,...items] = actions[c.type];
    const effDone = c.done || ((c.type==='needs' || c.type==='ready') && c.key && isKeyHandled(botId,c.key) ? t('Handled','已处理') : '');
    const detail = c.type==='confirm' && c.detail ? `<p class="bt-detail">${esc(c.detail)}</p>`
      : c.type==='needs' && c.confirm?.detail ? `<pre class="bt-pending-detail">${esc(c.confirm.detail)}</pre>` : '';
    return `<div class="bt-card" data-message="${esc(id)}"><div class="bt-top"><strong>${esc(c.title || '')}</strong><span class="bt-pill bt-${color}">${label}</span></div>${detail}
      <div class="bt-acts">${effDone ? esc(String(effDone)) : items.map(([key,text],i)=>button(key,text,'bt-btn bt-sm'+(i?'':' bt-primary'),'',text)).join('')}</div></div>`;
  }
  const scopeKey = s => s?.kind==='project' ? 'p-'+s.projectId : s?.kind || 'all';
  const visibleProjects = () => (S.projects || []).filter(p=>!p.myCanvases && !p.readOnly && !p.shared && !p.quickLines && !p.archived && !p.missing);
  const isSyncedProjectId = id => {
    if (!HOSTED || !id) return false;
    const p = (S.projects || []).find(x=>x.id===id);
    if (p && typeof p.synced==='boolean') return p.synced;
    const listed = (HOSTED.list || []).find(x=>x.key===id);
    return Boolean(listed && !listed.cloudMade && !listed.system);
  };
  const knownComputers = () => computers.length ? computers : (HOSTED?.computers || S.computers || []);
  const scopes = () => new Map([['all',t('All projects','所有项目')],...visibleProjects().map(p=>['p-'+p.id,p.name]),['canvases',t('My Canvases','我的画布')]]);
  const scopeName = b => scopes().get(scopeKey(b.scope)) || b.scope.projectId;
  const compareAgent = (a,c) => a[1].localeCompare(c[1],undefined,{sensitivity:'base',numeric:true}) || a[1].localeCompare(c[1]) || a[0].localeCompare(c[0]);
  function routeInfo(b, key = scopeKey(b?.scope)) {
    if (!HOSTED) return {route:'local',computer:null,presets:[],localAgents:false,online:true};
    const origin = b?.origin || 'cloud';
    const projects = visibleProjects();
    const syncedIds = new Set(projects.filter(p=>isSyncedProjectId(p.id)).map(p=>p.id));
    for (const c of HOSTED.list || []) if (!c.archived && !c.cloudMade && !c.system) syncedIds.add(c.key);
    let route;
    if (origin==='computer') route = 'local';
    else if (key==='canvases') route = 'cloud';
    else if (key.startsWith('p-')) route = (isSyncedProjectId(key.slice(2)) || syncedIds.has(key.slice(2))) ? 'local' : 'cloud';
    else route = syncedIds.size > 0 ? 'mixed' : 'cloud';
    if (route==='cloud') return {route:'cloud',computer:null,presets:[],localAgents:false,online:true};
    const allComps = knownComputers();
    const pid = key.startsWith('p-') ? key.slice(2) : '';
    let matching;
    if (pid) {
      matching = allComps.filter(c=>!Array.isArray(c.projects) || !c.projects.length || c.projects.includes(pid));
      if (!matching.length && origin==='computer') matching = allComps;
    } else if (syncedIds.size) {
      const withSynced = allComps.filter(c=>!Array.isArray(c.projects) || !c.projects.length || c.projects.some(k=>syncedIds.has(k)));
      matching = withSynced.length ? withSynced : allComps;
    } else {
      matching = allComps;
    }
    const preferred = b?.computer?.id || '';
    const orderedComps = [...matching].sort((a,c)=>
      Number(Boolean(preferred) && c.id===preferred) - Number(Boolean(preferred) && a.id===preferred) ||
      Number(Boolean(c.open)) - Number(Boolean(a.open)) ||
      (c.lastSeenAt || 0) - (a.lastSeenAt || 0)
    );
    const primary = orderedComps[0] || (b?.computer ? {id:b.computer.id || '',name:b.computer.name || 'Mac',open:Boolean(b.computer.online),presets:[],agents:[]} : null);
    const presetMap = new Map();
    for (const c of orderedComps) {
      for (const x of c.presets || []) {
        if (!x?.id || x.auto || presetMap.has(x.id)) continue;
        presetMap.set(x.id, x.name || x.id);
      }
    }
    const online = primary ? Boolean(primary.open ?? primary.online) : Boolean(b?.online);
    return {route,computer:primary,presets:[...presetMap].sort(compareAgent),localAgents:true,online};
  }
  function originCardHTML(b, info) {
    if (!HOSTED) return '';
    const origin = b?.origin || 'cloud';
    const cname = info.computer?.name || t('your computer','你的电脑');
    let pillCls = 'bt-origin-cloud', pill = t('PenEcho Cloud','PenEcho 云端'), desc = '';
    if (info.route==='cloud') {
      desc = t('Cloud bot — chats and tasks run on PenEcho Cloud.','纯云端 Bot — 对话与任务均在 PenEcho Cloud 执行。');
    } else if (origin==='computer') {
      pillCls = 'bt-origin-local'+(info.online ? '' : ' is-offline');
      pill = t('Local–Cloud synced · '+cname,'本地–云端同步 · '+cname);
      desc = info.online
        ? t('Synced with '+cname+'. Messages and tasks run locally on '+cname+', not in Cloud. Manage Cloud sync in local PenEcho.','已与本地 '+cname+' 同步。发给此 Bot 的对话与任务都将发送到本地 '+cname+' 执行，不会在云端执行。是否同步仅可在本地 PenEcho 设置。')
        : t(cname+' is offline. Messages and tasks wait and run locally on '+cname+' when it reconnects. Manage Cloud sync in local PenEcho.','本地 '+cname+' 当前离线。发给此 Bot 的消息和任务会等待并在恢复连接后发送到本地执行，不会在云端执行。是否同步仅可在本地 PenEcho 设置。');
    } else if (info.route==='local') {
      pillCls = 'bt-origin-local'+(info.computer && !info.online ? ' is-offline' : '');
      pill = info.computer
        ? t('Synced project → Local ('+cname+')','同步项目 → 本地（'+cname+'）')
        : t('Synced project → Local','同步项目 → 本地');
      desc = info.computer
        ? (info.online
          ? t('This project syncs with '+cname+'. Tasks started here are sent to '+cname+' (Local), not PenEcho Cloud.','该项目与本地 '+cname+' 同步，从这里发起的任务会发送到本地 '+cname+' 执行，而不是云端。')
          : t('This project syncs with '+cname+' (offline). Tasks will wait and run locally when it reconnects.','该项目与本地 '+cname+' 同步（当前离线），任务会等待恢复连接后在本地执行。'))
        : t('This project lives on a computer that isn’t linked yet. Open PenEcho on that computer to run tasks locally.','该项目属于尚未连接的本地电脑。打开本地 PenEcho 后任务将在本地执行。');
    } else {
      pillCls = 'bt-origin-mixed';
      pill = info.computer
        ? t('Cloud + Local ('+cname+')','云端 + 本地（'+cname+'）')
        : t('Cloud + Local synced','云端 + 本地同步');
      desc = info.computer
        ? t('Cloud projects run on PenEcho Cloud; local–cloud synced projects send tasks to '+cname+' (Local).','纯云端项目在 PenEcho Cloud 执行；本地–云端同步项目会将任务发送到本地 '+cname+' 执行。')
        : t('Cloud projects run on PenEcho Cloud; local–cloud synced projects run on their linked computer.','纯云端项目在 PenEcho Cloud 执行；本地–云端同步项目在对应的本地电脑执行。');
    }
    return `<div class="bt-origin-card" data-bot-origin><div class="bt-origin-row"><span class="bt-origin-pill ${pillCls}">${esc(pill)}</span></div><p class="bt-origin-desc">${esc(desc)}</p></div>`;
  }
  function agentHintText(info, selectedId, selectedLabel) {
    if (!HOSTED) return '';
    const cname = info.computer?.name || t('your computer','你的电脑');
    if (info.route==='cloud') {
      return t('Runs on PenEcho Cloud. Local models are only available for local–cloud synced projects.','在 PenEcho Cloud 执行。本地模型仅适用于本地–云端同步的项目。');
    }
    if (info.route==='local') {
      if (selectedId) {
        return t('Tasks are sent to '+cname+' (Local) using '+selectedLabel+'.','发起的任务将发送到本地 '+cname+'，使用 '+selectedLabel+' 执行。');
      }
      if (!info.presets.length) {
        return t('Tasks are sent to '+cname+' (Local) using Auto. Save local agents in PenEcho on '+cname+' to pick one here.','发起的任务将发送到本地 '+cname+'（自动选择）。在本地 '+cname+' 的 PenEcho 中保存智能体后即可在此选择。');
      }
      return t('Tasks are sent to '+cname+' (Local) using Auto. Pick a local model above to pin one.','发起的任务将发送到本地 '+cname+'（自动选择）。也可在上方指定本地模型。');
    }
    if (selectedId) {
      return t('Synced-project tasks are sent to '+cname+' (Local) using '+selectedLabel+'. Cloud-only projects still run on PenEcho Cloud.','本地–云端同步项目的任务将发送到本地 '+cname+' 并使用 '+selectedLabel+' 执行；纯云端项目仍在云端执行。');
    }
    return t('Cloud projects run on PenEcho Cloud; synced projects are sent to '+cname+' (Local).','纯云端项目在 PenEcho Cloud 执行；本地–云端同步项目将发送到本地 '+cname+' 执行。');
  }
  function agentFieldHTML(b, key, currentAgent) {
    const selected = currentAgent ?? (b?.agent || '');
    if (!HOSTED) {
      const presetAgents = new Map((S.presets?.presets || []).filter(a=>!a.auto).map(a=>[a.id,a.name || a.id]));
      if (selected && !presetAgents.has(selected)) presetAgents.set(selected,selected);
      const agents = [['',t('Auto','自动')],...[...presetAgents].sort(compareAgent)];
      return `<label class="bt-fld"><span class="bt-l">${t('Agent','智能体')}</span><select name="agent">${agents.map(([k,v])=>
        `<option value="${esc(k)}"${k===selected?' selected':''}>${esc(v)}</option>`).join('')}</select></label>`;
    }
    const info = routeInfo(b, key);
    let items, picked = selected;
    if (info.route==='cloud') {
      items = [['', t('Auto','自动'), t('Cloud','云端')]];
      picked = '';
    } else {
      const autoTag = info.route==='local' ? t('Local','本地') : '';
      items = [['', t('Auto','自动'), autoTag]];
      const seen = new Set(['']);
      for (const [id,name] of info.presets) {
        if (seen.has(id)) continue;
        seen.add(id);
        items.push([id, name, t('Local','本地')]);
      }
      if (picked && !seen.has(picked)) {
        const fallbackLabel = b?.agent===picked && b?.model?.label && b.model.label!=='Auto' ? b.model.label : picked;
        items.push([picked, fallbackLabel, t('Local','本地')]);
      }
    }
    const cname = info.computer?.name || t('your computer','你的电脑');
    const badge = info.route==='cloud'
      ? `<span class="bt-fld-badge bt-badge-cloud">${esc(t('Cloud','云端'))}</span>`
      : info.route==='local'
        ? `<span class="bt-fld-badge bt-badge-local">${esc(t('Local · '+cname,'本地 · '+cname))}</span>`
        : `<span class="bt-fld-badge bt-badge-mixed">${esc(t('Cloud / Local','云端 / 本地'))}</span>`;
    const pickedRow = items.find(([k])=>k===picked) || items[0];
    const hint = agentHintText(info, pickedRow[0], pickedRow[1]);
    return `<div class="bt-fld" data-bot-agent-field><div class="bt-fld-head"><span class="bt-l">${t('Agent','智能体')}</span>${badge}</div><div class="bt-seg">${items.map(([k,v,tag])=>
      `<label><input type="radio" name="agent" value="${esc(k)}" ${k===pickedRow[0]?'checked':''}><span><span class="bt-seg-txt">${esc(v)}</span>${tag?`<em class="bt-seg-tag">${esc(tag)}</em>`:''}</span></label>`).join('')}</div>${hint?`<p class="bt-hint" data-bot-agent-hint>${esc(hint)}</p>`:''}</div>`;
  }
  function hello(b) {
    const drawing = b.scope.kind==='canvases';
    const prompts = drawing ? [t('Explain this canvas','讲解这张画布'),t('Draw a mind map','画一张思维导图'),t('Find my latest canvas','找到最近的画布')] :
      [t('What is running right now?','现在有哪些任务在运行？'),t('What needs me?','有什么需要我处理？'),t('Tell me when anything finishes','有任务完成时告诉我')];
    const intro = drawing ? t('I can draw, explain and find your canvases.','我可以画图、讲解和查找画布。') :
      t('I can help with '+scopeName(b)+'. What would you like to do?', '我可以帮你处理「'+scopeName(b)+'」里的事。想做什么？');
    return `<div class="bt-empty">${avatar(b,'bt-l')}<h2>${esc(b.name)}</h2><p>${esc(intro)}</p><div class="bt-chips">${prompts.map(p=>button('say',p,'bt-chip','',p)).join('')}</div></div>`;
  }
  function messageHTML(b, text) {
    const p = b?.scope?.kind === 'project' && typeof project === 'function' ? project(b.scope.projectId) : null;
    return wordsMd(text, p);
  }
  function itemQuestionId(item) {
    if (item.qid) return String(item.qid);
    if (item.questionId) return String(item.questionId);
    const tail = String(item.key || '').split('/').pop() || '';
    if (item.group && tail.startsWith(item.group + ':')) return tail.slice(item.group.length + 1);
    if (item.group && tail === item.group) return String(item.key || tail);
    const colon = tail.lastIndexOf(':');
    return colon >= 0 ? tail.slice(colon + 1) : tail;
  }
  function pendingStamp(item) {
    const stamp = {};
    if (item?.rev !== undefined) stamp.rev = item.rev;
    if (item?.work !== undefined) stamp.work = item.work;
    return stamp;
  }
  function replyTargetItem(id) {
    const s = session(id);
    if (!s.replyTo) return null;
    if (s.replyItem && s.replyItem.key === s.replyTo) return s.replyItem;
    return (pending.get(id)?.items || []).find(x => x.key === s.replyTo && x.kind === 'reply' && !x.multi) || null;
  }
  function groupPeers(id, item) {
    if (!item) return [];
    if (!item.group) return [item];
    const items = pending.get(id)?.items || [];
    const peers = items.filter(x => x.kind === 'reply' && x.group === item.group && x.projectId === item.projectId && x.line === item.line);
    if (!peers.some(x => x.key === item.key)) peers.push(item);
    return peers;
  }
  function markPendingResolved(id, key, item = null, peers = []) {
    if (!id) return;
    let resolved = pendingResolved.get(id);
    if (!resolved) { resolved = new Set(); pendingResolved.set(id, resolved); }
    if (key) resolved.add(key);
    if (item?.key) resolved.add(item.key);
    for (const p of peers) if (p?.key) resolved.add(p.key);
    if (item?.group && item.projectId && item.line) {
      resolved.add(`${item.projectId}/${item.line}/${item.group}`);
    }
    // Partial snapshots can continue indefinitely on a large Bot.
    while (resolved.size > 512) resolved.delete(resolved.values().next().value);
  }
  function samePendingVersion(a, b) {
    return a && b && a.rev === b.rev && a.work === b.work;
  }
  function isDenyOption(value, label) {
    return /\b(deny|reject|decline|cancel|block|no)\b/i.test(String(value || ''))
      || /^(deny|reject|decline|拒绝|不允许|取消)/i.test(String(label || '').trim());
  }
  function pendingHTML(b, itemsOverride) {
    const botObj = typeof b === 'string' ? (find(b) || { id:b }) : (b || {});
    const id = botObj.id || '';
    const items = Array.isArray(itemsOverride) ? itemsOverride : (pending.get(id)?.items || []);
    if (!items.length) return '';
    const collapsed = pendingCollapsed.has(id);
    const replyTo = id ? session(id).replyTo : '';
    const pickedMap = pendingPicks.get(id);
    const headLabel = `${t('Waiting for you','等你处理')} · ${items.length}`;
    const dismissLabel = t('Dismiss','不再显示');
    const cards = collapsed ? '' : `<div class="bt-pending-list">${items.map(item => {
      const headText = [item.ref, item.title].filter(Boolean).join(' · ') || item.line || t('Open task','打开任务');
      const openLabel = `${headText} · ${t('Open task','打开任务')}`;
      const titleBtn = `<button type="button" class="bt-card-title bt-pending-title" data-bot-action="pending-open" data-value="${esc(item.key)}" title="${esc(t('Open task','打开任务'))}" aria-label="${esc(openLabel)}">${item.ref ? `<span class="bt-pending-ref">${esc(item.ref)}</span>` : ''}${item.title ? `<span class="bt-pending-name">${esc(item.title)}</span>` : ''}${!item.ref && !item.title ? `<span>${esc(headText)}</span>` : ''}${I.open}</button>`;
      const dismissBtn = `<button type="button" class="bt-btn bt-icon bt-pending-dismiss" data-bot-action="pending-dismiss" data-key="${esc(item.key)}" data-value="${esc(item.key)}" aria-label="${esc(dismissLabel)}" title="${esc(dismissLabel)}">×</button>`;
      const headRow = `<div class="bt-pending-top">${titleBtn}${dismissBtn}</div>`;
      const body = item.text ? `<div class="bt-pending-text words md-words">${messageHTML(botObj, item.text)}</div>` : '';
      const detail = item.kind==='confirm' && item.detail ? `<pre class="bt-pending-detail">${esc(item.detail)}</pre>` : '';
      let acts = '', answered = '', hasPick = false;
      if (item.kind==='confirm') {
        const opts = Array.isArray(item.options) ? item.options : [];
        let primaryUsed = false;
        acts = opts.map((opt, idx) => {
          const val = item.values?.[idx] ?? opt;
          let cls = 'bt-btn bt-sm';
          if (item.confirmOf==='approval') {
            if (isDenyOption(val, opt)) cls += ' bt-danger';
            else if (!primaryUsed) { cls += ' bt-primary'; primaryUsed = true; }
          } else if (idx===0) {
            cls += ' bt-primary';
          }
          return `<button type="button" class="${cls}" data-bot-action="pending-confirm" data-key="${esc(item.key)}" data-value="${esc(val)}">${esc(opt)}</button>`;
        }).join('');
      } else if (item.multi) {
        acts = `<button type="button" class="bt-btn bt-sm" data-bot-action="pending-open" data-value="${esc(item.key)}">${esc(t('Answer in task','在任务中回答'))}</button>`;
      } else {
        const opts = Array.isArray(item.options) ? item.options : [];
        const selection = pickedMap?.get(item.key);
        const pickedVal = samePendingVersion(selection, item) ? selection.value : undefined;
        hasPick = pickedVal !== undefined;
        const matchedOption = hasPick && opts.some((opt, idx) => (item.values?.[idx] ?? opt) === pickedVal);
        const optBtns = opts.map((opt, idx) => {
          const val = item.values?.[idx] ?? opt;
          const cls = !hasPick ? (idx===0 ? 'bt-btn bt-sm bt-primary' : 'bt-btn bt-sm')
            : (pickedVal===val ? 'bt-btn bt-sm bt-picked' : 'bt-btn bt-sm');
          return `<button type="button" class="${cls}" data-bot-action="pending-pick" data-key="${esc(item.key)}" data-value="${esc(val)}" aria-pressed="${pickedVal===val}">${esc(opt)}</button>`;
        }).join('');
        const activeReply = replyTo===item.key;
        const replyCls = activeReply ? 'bt-btn bt-sm bt-picked' : (!opts.length && !hasPick ? 'bt-btn bt-sm bt-primary' : 'bt-btn bt-sm');
        acts = optBtns + `<button type="button" class="${replyCls}" data-bot-action="pending-reply" data-key="${esc(item.key)}" data-value="${esc(item.key)}" aria-pressed="${activeReply}">${esc(t('Reply','回复'))}</button>`;
        if (hasPick && !matchedOption) {
          answered = `<div class="bt-pending-answered">${I.check}<span>${esc(String(pickedVal))}</span></div>`;
        }
      }
      return `<div class="bt-pending-item${hasPick ? ' is-answered' : ''}" data-pending-key="${esc(item.key)}"${hasPick ? ' data-pending-answered="true"' : ''}>${headRow}${body}${detail}${answered}<div class="bt-pending-acts">${acts}</div></div>`;
    }).join('')}</div>`;
    return `<section class="bt-pending" aria-label="${esc(t('Waiting for you','等你处理'))}"><button type="button" class="bt-pending-head" data-bot-action="pending-toggle" aria-expanded="${!collapsed}"><span class="bt-pending-dot" aria-hidden="true"></span><span class="bt-pending-title-txt">${esc(headLabel)}</span>${I.chev}</button>${cards}</section>`;
  }
  function replyBarHTML(b) {
    if (!b || b.archivedAt) return '';
    const key = session(b.id).replyTo;
    if (!key) return '';
    const item = replyTargetItem(b.id);
    if (!item) return '';
    const raw = String(item.text || '').replace(/\s+/g, ' ').trim();
    const snippet = Array.from(raw).slice(0, 40).join('');
    const target = item.ref || item.title || item.line || '';
    const label = `${t('Reply to ','回复 ')}${target}${snippet ? ' · ' + snippet : ''}`;
    const cancelLabel = t('Cancel reply','取消回复');
    return `<div class="bt-reply-to" data-reply-key="${esc(key)}"><span class="bt-reply-text">${esc(label)}</span><button type="button" class="bt-btn bt-icon bt-reply-cancel" data-bot-action="pending-reply-cancel" aria-label="${esc(cancelLabel)}" title="${esc(cancelLabel)}">×</button></div>`;
  }
  function isDefaultReadyText(m) {
    if (!m.text) return true;
    const title = m.card?.title || '';
    return m.text===`Ready for review · ${title}` || m.text===`Task completed · ${title}` || m.text===`Needs your reply · ${title}` || m.text===title || m.text===m.card?.questions?.[0]?.text;
  }
  const DRAWABLE_IMG = /^image\/(png|jpe?g|webp|gif|bmp)$/i;
  const isImageFile = file => Boolean(file?.type?.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp|svg)$/i.test(file?.name || ''));
  function botProject(b) {
    if (typeof project !== 'function') return null;
    if (b?.scope?.kind === 'project' && b.scope.projectId) {
      const p = project(b.scope.projectId);
      if (p && !p.readOnly && !p.shared) return p;
    }
    if (b?.scope?.kind === 'canvases') {
      const mc = S.projects?.find(p => p.myCanvases && !p.readOnly && !p.shared);
      if (mc) return mc;
    }
    const cur = project();
    if (cur && !cur.readOnly && !cur.shared) return cur;
    return S.projects?.find(p => !p.myCanvases && !p.readOnly && !p.shared && !p.quickLines && !p.archived && !p.missing) || null;
  }
  function canDrawInBot(b, item) {
    return !HOSTED && (typeof can !== 'function' || can('canvas')) && Boolean(botProject(b)) &&
      Boolean(item?.source || DRAWABLE_IMG.test(item?.file?.type || '') || /\.(png|jpe?g|webp|gif|bmp)$/i.test(item?.file?.name || ''));
  }
  function botFileUrl(botId, f) {
    if (!f) return '';
    if (f.url) return f.url;
    if (!HOSTED && f.id) return '/api/lines/bots/' + encodeURIComponent(botId) + '/files/' + encodeURIComponent(f.id);
    return '';
  }
  function thread(b) {
    const s = session(b.id);
    let day = '', html = '';
    const mediaHTML = (names=[], files=[]) => {
      if (Array.isArray(files) && files.length) {
        const pics = [], other = [];
        for (const f of files) {
          const url = f.image ? botFileUrl(b.id, f) : '';
          if (url) pics.push({ ...f, url });
          else other.push(f);
        }
        return (pics.length ? `<div class="bt-msg-pics">${pics.map(f =>
          `<button type="button" class="bt-pic-btn" data-bot-action="preview-msg-pic" data-url="${esc(f.url)}" data-name="${esc(f.name)}" aria-label="${esc(t('Preview ','预览 ')+f.name)}" title="${esc(f.name)}"><img class="bt-msg-pic" src="${esc(f.url)}" alt="${esc(f.name)}" loading="lazy"><span class="bt-pic-cap">${esc(f.name)}</span></button>`
        ).join('')}</div>` : '') + other.map(f => `<div class="bt-attached">${ic('clip',14)} ${esc(f.name)}</div>`).join('');
      }
      return (names || []).map(name=>`<div class="bt-attached">${ic('clip',14)} ${esc(name)}</div>`).join('');
    };
    const fmtTime = at => at ? new Date(at).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'}) : '';
    const botMeta = (cont, at) => cont ? '' : `<div class="bt-turn-meta"><strong>${esc(b.name)}</strong>${at ? `<span>${esc(fmtTime(at))}</span>` : ''}</div>`;
    const bubble = (me,text,turnId='',cont=false,names=[],files=[],at=0) => {
      const media = mediaHTML(names, files);
      const body = text ? messageHTML(b,text) : (media ? '' : '<span class="bt-typing"><i></i><i></i><i></i></span>');
      if (me) return `<div class="bt-m bt-me"><div class="bt-bub words md-words"${turnId?' data-turn="'+esc(turnId)+'"':''}>${media}${body}</div></div>`;
      return `<div class="bt-m bt-bot-m${cont?' bt-cont':''}">${avatar(b,'bt-s')}<div class="bt-bot-col">${botMeta(cont,at)}<div class="bt-bub words md-words"${turnId?' data-turn="'+esc(turnId)+'"':''}>${media}${body}</div></div></div>`;
    };
    const rows = [...s.messages.values()].sort((a,b)=>a.position-b.position);
    // A result or stop notice supersedes the start card for that Run only.
    const latest = new Map();
    const runKey = c => JSON.stringify([c.projectId,c.line,c.work]);
    for (const {card:c} of rows) {
      if (c?.work && c.projectId && c.line && (c.type==='task' || c.type==='ready')) latest.set(runKey(c),c);
    }
    let prevBotDay = '';
    for (let i = 0; i < rows.length; i++) {
      const m = rows[i];
      const date = new Date(m.at), key = date.toDateString();
      if (key!==day) {
        day = key;
        prevBotDay = '';
        html += '<div class="bt-day">'+(day===new Date().toDateString()?t('Today','今天'):date.toLocaleDateString(linesIsZh()?'zh-CN':'en-GB'))+'</div>';
      }
      const isBot = m.role!=='user';
      const cont = isBot && prevBotDay===day;
      if (m.card?.type==='handled') {
        const ref = m.card.ref || m.card.title || '';
        const tag = ref ? `<div class="bt-handled-ref">→ ${esc(ref)}</div>` : '';
        const body = m.text ? messageHTML(b,m.text) : '';
        html += `<div class="bt-m bt-me"><div class="bt-bub words md-words">${tag}${body}</div></div>`;
        prevBotDay = '';
        continue;
      }
      if (reports(m.card)) {
        const extra = isDefaultReadyText(m) ? '' : messageHTML(b,m.text);
        html += `<div class="bt-m bt-bot-m bt-ready-m${cont?' bt-cont':''}">${avatar(b,'bt-s')}<div class="bt-bot-col">${botMeta(cont,m.at)}${readyCard(m.card,m.id,extra,b.id)}</div></div>`;
        prevBotDay = day;
        continue;
      }
      if (m.text || m.attachments?.length || m.files?.length) {
        html += bubble(m.role==='user',m.text,'',cont,m.attachments,m.files,m.at);
        prevBotDay = isBot && !m.card ? day : '';
      } else {
        prevBotDay = '';
      }
      if (m.card) {
        const last = m.card.type==='task' && latest.get(runKey(m.card));
        html += card(m.card,m.id,last && last!==m.card,b.id);
        prevBotDay = '';
      }
    }
    function turnStatus(turn) {
      if (turn.error) {
        const label = turn.stopped || turn.errorCode==='ABORTED' ? t('Cancelled','已取消') : t('Interrupted','已中断');
        return {label,cls:'bt-you',active:false};
      }
      if (turn.phase==='queued') return {label:t('Queued','排队中'),cls:'bt-you',active:true};
      if (turn.phase==='reading') return {label:turn.tool ? t('Reading · '+turn.tool,'读取中 · '+turn.tool) : t('Reading','读取中'),cls:'bt-run',active:true};
      if (turn.phase==='preparing') return {label:turn.tool ? t('Preparing · '+turn.tool,'准备中 · '+turn.tool) : t('Preparing','准备中'),cls:'bt-run',active:true};
      if (turn.phase==='running') return {label:t('Working','处理中'),cls:'bt-run',active:true};
      return {label:'',cls:'',active:!turn.final};
    }
    const isFoldedTurn = turn => Boolean(
      turn?.steeredInto && s.turns.some(x => x.id === turn.steeredInto && (!x.final || x.error))
    );
    const renderedUserIds = new Set();
    for (const turn of s.turns) {
      if (isFoldedTurn(turn)) continue;
      if (!s.messages.has(turn.id) && !renderedUserIds.has(turn.id)) {
        renderedUserIds.add(turn.id);
        html += bubble(true,turn.text,'',false,turn.attachments,turn.files);
        prevBotDay = '';
      }
      for (const steered of s.turns) {
        if (steered.steeredInto===turn.id && !s.messages.has(steered.id) && !renderedUserIds.has(steered.id)) {
          renderedUserIds.add(steered.id);
          html += bubble(true,steered.text,'',false,steered.attachments,steered.files);
          prevBotDay = '';
        }
      }
      if (!turn.final || turn.error) {
        const st = turnStatus(turn);
        const badge = st.label ? `<span class="bt-pill ${st.cls}">${esc(st.label)}</span>` : '';
        const stopTarget = turn.stopRequestId || turn.id;
        const stopBtn = !HOSTED && st.active && !turn.final
          ? button('stop-turn',turn.phase==='queued' ? t('Cancel','取消排队') : t('Stop reply','停止回复'),'bt-btn bt-sm','',stopTarget)
          : '';
        let body = '';
        if (turn.error) {
          body = (turn.words ? messageHTML(b,turn.words) : '') + `<p class="bt-route-meta">${esc(turn.error)}</p>`;
        } else if (turn.words) {
          body = messageHTML(b,turn.words);
        } else if (turn.phase==='queued') {
          body = `<p class="bt-route-meta">${esc(t('Waiting for the current reply to finish.','等待当前回复完成后自动处理。'))}</p>`;
        } else {
          body = '<span class="bt-typing"><i></i><i></i><i></i></span>';
        }
        const meta = `<div class="bt-turn-meta"><strong>${esc(b.name)}</strong>${badge}${stopBtn}</div>`;
        html += `<div class="bt-m bt-bot-m" data-request="${esc(turn.id)}">${avatar(b,'bt-s')}<div class="bt-bot-col">${meta}<div class="bt-bub words md-words" data-turn="${esc(turn.id)}">${body}</div></div></div>`;
        prevBotDay = day;
      }
    }
    return html || (!b.startedAt ? hello(b) : '');
  }
  function fileCards(id) {
    const b = find(id);
    return session(id).files.map(item=>{
      const { file, url } = item;
      const drawable = canDrawInBot(b, item);
      const thumb = url
        ? `<button type="button" class="cmp-file-pic" data-bot-action="preview-file" data-value="${esc(item.id)}" aria-label="${esc(t('Preview ','预览 ')+file.name)}" title="${esc(t('Preview ','预览 ')+file.name)}"><img src="${esc(url)}" class="is-loaded" alt=""></button>`
        : `<span class="cmp-file-ic">${ic(FILE_ICON(file.name),18)}</span>`;
      const sub = drawable
        ? `<button type="button" class="cmp-file-edit" data-bot-action="edit-file" data-value="${esc(item.id)}" title="${esc(t('Draw on it','在画布上编辑'))}">${ic('pen',12)}<span>${t('Click to draw on it','点击在画布上编辑')}</span></button>`
        : `<span>${fmtSize(file.size)}</span>`;
      return `<div class="cmp-file${drawable ? ` can-draw${item.source ? ' is-drawing' : ''}` : ''}">${thumb}<div class="cmp-file-text"><strong title="${esc(file.name)}">${esc(item.sourceWasSaved ? t('Drawing','画布图片') : file.name)}</strong>${sub}</div>${button('remove-file',t('Remove ','移除 ')+file.name,'icon-btn tiny',ic('x',14),item.id)}</div>`;
    }).join('');
  }
  function showFiles(id) {
    const box = id===current() && root()?.querySelector('.bt-comp .cmp-files');
    if (box) box.innerHTML = fileCards(id);
  }
  function addAttachments(id,list) {
    const files = session(id).files;
    const all = [...files.map(f=>f.file),...list];
    if (all.length>20 || all.reduce((sum,f)=>sum+f.size,0)>20*1024*1024) {
      return toast(t('Attach up to 20 files, 20 MB total.','最多添加 20 个文件，共 20 MB。'));
    }
    for (const file of list) {
      const itemId = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : String(Date.now() + Math.random());
      files.push({ id:itemId, file, url:isImageFile(file) ? URL.createObjectURL(file) : '', source:'', picture:'', projectId:'', sourceWasSaved:false });
    }
    showFiles(id);
  }
  function findBotDrawingItem(projectId, source) {
    if (!source) return null;
    for (const [botId, s] of sessions) {
      const item = s.files.find(f => f.source === source && (!f.projectId || !projectId || f.projectId === projectId));
      if (item) return { botId, item };
    }
    return null;
  }
  async function openBotDrawing(botId, item, from = null, beforeOpen = null) {
    const p = botProject(find(botId));
    if (!p || typeof openCanvasPage !== 'function' || typeof canvasUrl !== 'function') return;
    if (beforeOpen && !beforeOpen()) return;
    const stays = (typeof EMBED === 'undefined' || !EMBED) && typeof window !== 'undefined' && Boolean(window.PenEchoCanvasShell?.enabled?.());
    const source = item.source || (typeof freeSource === 'function' ? freeSource(p, 'files/_incoming', `drawing-${Date.now().toString(36)}`) : `files/_incoming/drawing-${Date.now().toString(36)}.penecho.json`);
    const picture = source.replace(/\.penecho\.json$/, '.png');
    item.source = source;
    item.picture = picture;
    item.projectId = p.id;
    const before = typeof fileEntry === 'function' ? (fileEntry(p, picture)?.mtime || 0) : 0;
    try {
      if (typeof sessionStorage !== 'undefined' && typeof DRAWING_KEY === 'string') {
        sessionStorage.setItem(DRAWING_KEY, JSON.stringify({ project:p.id, botId, file:item.id, source, picture, before }));
      }
    } catch {}
    const uploadSeed = async () => {
      if (item.sourceWasSaved || item.seedPath || typeof uploadFiles !== 'function') return item.seedPath || '';
      const saved = await uploadFiles(p, [{ blob:item.file, name:item.file.name || 'image.png', type:item.file.type || 'image/png' }]);
      const uploaded = saved?.[0]?.path || '';
      if (uploaded) item.seedPath = uploaded;
      return uploaded;
    };
    let start = item.sourceWasSaved ? '' : (item.seedPath || '');
    const given = stays && !item.sourceWasSaved ? { blob:item.file, name:item.file.name || 'image.png' } : null;
    if (stays && given) {
      uploadSeed().then(uploaded => {
        if (uploaded) window.PenEchoCanvasShell?.pictureSaved?.(p.id, source, uploaded);
      }, error => report(error));
    } else if (!item.sourceWasSaved && !start) {
      start = await uploadSeed();
    }
    return openCanvasPage(canvasUrl(p, { source, title:'Drawing', seed:start, draft:true }), from, {
      seeded:Boolean(start || given),
      fresh:!item.sourceWasSaved,
      picture:given,
    });
  }
  function makePngFile(blob, name) {
    if (typeof File === 'function') return new File([blob], name, { type:'image/png' });
    return Object.defineProperties(blob, {
      name:{ value:name, configurable:true },
      ...(blob.type ? {} : { type:{ value:'image/png', configurable:true } }),
    });
  }
  function onDrawingPreview({ project:projectId, source, picture, blob, mtime } = {}) {
    const match = findBotDrawingItem(projectId, source);
    if (!match) return false;
    const { botId, item } = match;
    if (blob) {
      const base = String(item.file?.name || 'drawing').replace(/\.[^.]+$/, '') || 'drawing';
      const nextFile = makePngFile(blob, base + '.png');
      const nextUrl = URL.createObjectURL(blob);
      if (item.url && item.url.startsWith('blob:')) URL.revokeObjectURL(item.url);
      item.file = nextFile;
      item.url = nextUrl;
      item.editedMtime = mtime || Date.now();
    }
    item.sourceWasSaved = true;
    if (picture) item.picture = picture;
    showFiles(botId);
    return true;
  }
  function onDrawingReconcile({ project:projectId, source, picture, pictureMtime } = {}) {
    const match = findBotDrawingItem(projectId, source);
    if (!match) return false;
    const { botId, item } = match;
    item.sourceWasSaved = true;
    if (picture) item.picture = picture;
    const picPath = item.picture || source.replace(/\.penecho\.json$/i, '.png');
    if (picPath && typeof pathFor === 'function' && (!item.editedMtime || (pictureMtime && pictureMtime > item.editedMtime))) {
      const url = (typeof apiUrl === 'function' ? apiUrl : x => x)(`${pathFor(projectId)}/file?path=${encodeURIComponent(picPath)}&v=${pictureMtime || Date.now()}`);
      fetch(url, { credentials:'same-origin' }).then(r => r.ok ? r.blob() : null).then(blob => {
        if (!blob || !session(botId).files.includes(item)) return;
        const base = String(item.file?.name || 'drawing').replace(/\.[^.]+$/, '') || 'drawing';
        const nextFile = makePngFile(blob, base + '.png');
        const nextUrl = URL.createObjectURL(blob);
        if (item.url && item.url.startsWith('blob:')) URL.revokeObjectURL(item.url);
        item.file = nextFile;
        item.url = nextUrl;
        item.editedMtime = pictureMtime || Date.now();
        showFiles(botId);
      }).catch(() => {});
    } else {
      showFiles(botId);
    }
    return true;
  }
  function encodeFile({file}) {
    return new Promise((resolve,reject)=>{
      const reader = new FileReader();
      reader.onload = ()=>resolve({name:file.name || 'pasted-image.png',data:reader.result.split(',')[1]});
      reader.onerror = ()=>reject(reader.error);
      reader.readAsDataURL(file);
    });
  }
  document.addEventListener('change',e=>{
    if (!e.target.matches('.bt-comp input[type=file]')) return;
    addAttachments(e.target.dataset.botId,e.target.files);
    e.target.value = '';
  });
  document.addEventListener('paste',e=>{
    const files = e.clipboardData?.files;
    if (!files?.length || !e.target.closest?.('.bt-comp')?.querySelector('input[type=file]')) return;
    e.preventDefault();
    addAttachments(current(),files);
  });
  function chat(b) {
    const settings = t('Bot settings','Bot 设置');
    const model = b.model?.label || b.agent;
    const info = routeInfo(b);
    const whereTag = !HOSTED ? '' : info.route==='cloud'
      ? ' · '+t('Cloud','云端')
      : info.route==='local'
        ? ' · '+t('Local'+(info.computer?.name ? ' ('+info.computer.name+')' : ''),'本地'+(info.computer?.name ? '（'+info.computer.name+'）' : ''))
        : (b.agent ? ' · '+t('Local for synced','同步项目用本地') : ' · '+t('Cloud / Local','云端 / 本地'));
    const heading = esc(scopeName(b))+' · '+esc(!model || model==='Auto'?t('Auto','自动'):model)+esc(whereTag)+(b.model?.slow?t(' · Slower replies',' · 回复较慢'):'');
    const attachBtn = HOSTED ? '' : button('attach',t('Add images or files','添加图片或文件'),'bt-attach',ic('clip',18));
    const sendBtn = button('send',t('Send','发送'),'bt-send',I.send);
    return `<header class="bt-chead">${dock?'':button('back',t('Back','返回'),'bt-back',I.back)}${avatar(b,'bt-s')}
      <div class="bt-who"><strong>${esc(b.name)}</strong><button data-bot-action="settings">${heading}</button></div>
      ${dock ? button('close',t('Close','关闭'),'bt-btn bt-icon',I.x) : button('settings',settings,'bt-btn bt-icon',I.gear)}</header>
      ${HOSTED && b.origin==='computer' && b.online===false ? '<div class="bt-banner">'+t('Your Mac is offline','你的 Mac 已离线')+'</div>':''}
      <div class="bt-msgs" role="log">${thread(b)}</div>
      <div class="bt-pending-slot">${b.archivedAt ? '' : pendingHTML(b)}</div>
      <div class="bt-comp">${b.archivedAt ? button('restore',t('Restore','恢复')) : `${HOSTED?'':`<input type="file" multiple hidden data-bot-id="${esc(b.id)}">`}<div class="bt-reply-slot">${replyBarHTML(b)}</div><div class="bt-box">${HOSTED?'':`<div class="cmp-files">${fileCards(b.id)}</div>`}<textarea rows="1" placeholder="${esc(t('Message '+b.name+'…','发消息给 '+b.name+'…'))}">${esc(session(b.id).draft)}</textarea><div class="bt-comp-bar"><div class="bt-comp-left">${attachBtn}</div>${sendBtn}</div></div>`}</div>`;
  }
  function formHTML(b) {
    const areas = scopes(), key = scopeKey(b?.scope);
    if (!areas.has(key)) areas.set(key,scopeName(b));
    const info = routeInfo(b, key);
    const scopeItems = [...areas].map(([k,v])=>[k, v, HOSTED && k.startsWith('p-') && isSyncedProjectId(k.slice(2)) ? t('Local','本地') : '']);
    const choices = (name,label,items,value) => `<div class="bt-fld"><span class="bt-l">${label}</span><div class="bt-seg">${items.map(([k,v,tag])=>
      `<label><input type="radio" name="${name}" value="${esc(k)}" ${k===value?'checked':''}><span><span class="bt-seg-txt">${esc(v)}</span>${tag?`<em class="bt-seg-tag">${esc(tag)}</em>`:''}</span></label>`).join('')}</div></div>`;
    const toggle = (name,label,checked,locked=false) => `<label class="bt-sw"><span>${label}</span><input class="bt-tg" type="checkbox" role="switch" name="${name}" ${checked?'checked':''} ${locked?'disabled':''}></label>`;
    const sync = limits.sync;
    const usage = sync ? t(sync.used+' of '+sync.max+' used','已用 '+sync.used+' / '+sync.max) : '';
    const cancel = button('dismiss',t('Cancel','取消'));
    return `<form class="${b?'bt-panel':'bt-sheet'}"><div class="bt-ptop"><h2>${b?t('Bot settings','Bot 设置'):newLabel()}</h2>${b?button('dismiss',t('Close','关闭'),'bt-btn bt-icon',I.x):''}</div>
      <label class="${b?'bt-me':'bt-fld'}">${b?avatar(b,'bt-l'):t('Name','名称')}<input type="text" required pattern=".*\\S.*" name="name" aria-label="${t('Name','名称')}" value="${esc(b?.name || '')}" placeholder="${t('Morning brief','早间简报')}" ${b?'':'autofocus'}></label>
      ${originCardHTML(b, info)}
      ${choices('scope',t('Works in','工作范围'),scopeItems,key)}
      ${agentFieldHTML(b, key, b?.agent || '')}
      ${b?`<div class="bt-fld"><span class="bt-l">${t('Messages you when','在这些情况下通知我')}</span>
        ${toggle('ready',t('Work is ready','工作已完成'),b.notify?.ready)}
        ${toggle('needs',t('Something needs your answer','需要我回答'),b.notify?.needs)}
        ${toggle('stopped',t('Work stopped','工作已停止'),b.notify?.stopped)}
        ${toggle('routine',t('A routine ran','例行任务已运行'),b.notify?.routine)}</div>
        <div class="bt-fld"><span class="bt-l">${t('Asks you first','先征求我的同意')}</span>
        ${toggle('startTask',t('Before starting a saved task or retrying','手动启动已有任务或重试前'),b.askFirst?.startTask)}
        ${toggle('fixed',t('Before merge, push, delete or spending','合并、推送、删除或付费前'),true,true)}</div>
        <label class="bt-fld">${t('What it should know about you','希望 Bot 了解你的哪些事')}<textarea name="note" rows="3">${esc(b.note || '')}</textarea></label>
        ${HOSTED?'':toggle('pinned',t('Show in sidebar','在左侧显示'),b.pinned)}
        ${b.origin==='cloud' ? '' : HOSTED
          ? `<div class="bt-fld" data-bot-sync-local-only><div class="bt-sw bt-sw-readonly"><span>${t('Sync to penecho.ai','同步到 penecho.ai')}${usage?' <small>'+usage+'</small>':''}</span><span class="bt-fld-badge bt-badge-local">${t('Local only','仅本地可设')}</span></div><p class="bt-hint">${t('Turn sync on or off in local PenEcho.','是否同步到 Cloud 仅可在本地 PenEcho 中开启或关闭。')}</p></div>`
          : toggle('sync',t('Sync to penecho.ai','同步到 penecho.ai')+' <small>'+usage+'</small>',b.sync)}
        ${b.archivedAt?'':button('archive',t('Archive this bot','归档此 Bot'),'bt-quiet')}`:''}
      <div class="bt-row-end">${cancel}<button class="bt-btn bt-primary" type="submit">${b?t('Save','保存'):t('Create','创建')}</button></div></form>`;
  }
  function limitHTML({limit,used,max,plan}) {
    const sync = limit==='sync', cloud = limit==='cloud';
    const heading = sync?t('Sync limit reached','已达到同步上限'):cloud?t('Bot limit on penecho.ai','已达到 penecho.ai 的 Bot 上限'):t('Bot limit on this computer','已达到本机 Bot 上限');
    const compare = (name,count) => `<div class="${name==='Plus'?'bt-best':''}"><strong>${name}</strong><span>${count}</span><span>${t('3 synced to penecho.ai','可同步 3 个 Bot')}</span></div>`;
    return `<div class="bt-sheet"><h2>${heading}</h2><p>${esc(plan || 'Free')} · ${Number(used)} / ${Number(max)}</p>
      <p>${sync?t('Turn off sync for another bot first.','请先关闭另一个 Bot 的同步。'):t('Archive a bot to start another. Your chats are kept.','归档一个 Bot 后即可开始新的对话。聊天记录会保留。')}</p>
      <div class="bt-plan">${compare('Free',cloud?t('1 cloud bot','1 个云端 Bot'):t('3 local bots','3 个本机 Bot'))}
      ${compare('Plus',cloud?t('10 cloud bots','10 个云端 Bot'):t('Unlimited local bots','本机 Bot 不限量'))}</div>
      <div class="bt-row-end">${button('dismiss',t('Not now','暂不'))}${!sync && plan!=='plus' ? button('plus',t('See Plus','查看 Plus'),'bt-btn bt-primary'):''}</div></div>`;
  }
  function dialog(html,b) {
    const d = document.createElement('dialog');
    d.className = 'bt-dialog'+(b?' bt-settings':'');
    d.innerHTML = html;
    document.body.append(d);
    d.onclose = () => d.remove();
    d.onclick = e => {
      const action = e.target.closest('button')?.dataset.botAction;
      if (action==='dismiss') d.close();
      if (action==='plus') { d.close(); cloudOpen('/dashboard.html#billing'); }
      if (action==='archive') save(path(b.id),{method:'DELETE'});
    };
    if (HOSTED) {
      d.onchange = e => {
        const input = e.target;
        if (!input || (input.name!=='scope' && input.name!=='agent')) return;
        const form = d.querySelector('form');
        if (!form) return;
        const scopeVal = form.querySelector('input[name="scope"]:checked')?.value || scopeKey(b?.scope);
        const agentEl = form.querySelector('input[name="agent"]:checked');
        const agentVal = agentEl ? agentEl.value : (b?.agent || '');
        const info = routeInfo(b, scopeVal);
        if (input.name==='scope') {
          const originBox = form.querySelector('[data-bot-origin]');
          if (originBox) originBox.outerHTML = originCardHTML(b, info);
          const agentBox = form.querySelector('[data-bot-agent-field]');
          if (agentBox) agentBox.outerHTML = agentFieldHTML(b, scopeVal, info.route==='cloud' ? '' : agentVal);
        } else if (input.name==='agent') {
          const hintEl = form.querySelector('[data-bot-agent-hint]');
          const label = input.closest('label')?.querySelector('.bt-seg-txt')?.textContent || input.value;
          if (hintEl) hintEl.textContent = agentHintText(info, input.value, label);
        }
      };
    }
    async function save(url,options) {
      if (d.ariaBusy==='true') return;
      d.ariaBusy = 'true';
      try {
        const result = await call(url,options);
        d.close();
        await refresh();
        if (!b) open(result.bot.id);
      } catch (err) { report(err,d); }
      finally { d.ariaBusy = 'false'; }
    }
    d.onsubmit = e => {
      e.preventDefault();
      const f = new FormData(e.target), key = f.get('scope');
      const scope = key.startsWith('p-') ? {kind:'project',projectId:key.slice(2)} : {kind:key};
      const body = {name:f.get('name').trim(),scope,agent:f.get('agent')};
      if (b) Object.assign(body,{note:f.get('note'),notify:Object.fromEntries(['ready','needs','stopped','routine'].map(k=>[k,f.has(k)])),
        askFirst:{startTask:f.has('startTask')},...(HOSTED?{}:{pinned:f.has('pinned')}),...(HOSTED || b.origin==='cloud'?{}:{sync:f.has('sync')})});
      save(b?path(b.id):'',b?{method:'PATCH',body}:post(body));
    };
    d.showModal();
  }
  function report(err,d) {
    if (err.code==='BOT_LIMIT') return dialog(limitHTML(err.data));
    const msg = err.code==='BOT_NO_AGENT' ? t('Choose an available agent in Bot settings.','请在 Bot 设置中选择可用的智能体。')
      : err.code==='BOT_TOOLS_UNAVAILABLE' ? (err.message || t('This agent cannot run with Bot tools. Choose another agent in Bot settings.','当前智能体不支持 Bot 工具。请在 Bot 设置中更换智能体。'))
      : err.code==='BOT_ATTACHMENT_UNSUPPORTED' ? (err.message || t('This agent cannot read that attachment.','当前智能体不支持此附件。'))
      : err.message;
    if (!d) return toast(msg);
    let output = d.querySelector('output');
    if (!output) output = d.querySelector('form').appendChild(document.createElement('output'));
    output.textContent = msg;
    output.scrollIntoView();
  }

  function page() {
    return enabled() ? `<div class="bt-bots ${S.route.botId?'bt-selected':''}"><div class="bt-blist">${list()}</div><section class="bt-chat"></section></div>` : '';
  }
  const root = () => document.querySelector(dock?'#bt-dock .bt-chat':'.bt-bots .bt-chat');
  function counts() {
    railChanged();
    const panel = document.querySelector('.bt-blist');
    if (panel) {
      const top = panel.querySelector('.bt-bscroll')?.scrollTop || 0;
      panel.innerHTML = list();
      panel.querySelector('.bt-bscroll').scrollTop = top;
    }
  }
  function pendingViewKey(b) {
    const id = b.id;
    return JSON.stringify([linesIsZh(), b.archivedAt, pendingCollapsed.has(id), session(id).replyTo,
      pending.get(id)?.items, Array.from(pendingPicks.get(id) || [])]);
  }
  function paint(id,full=false) {
    const el = root(), b = find(id);
    if (!el || !b || current()!==id) return;
    const prev = el.querySelector('.bt-msgs');
    const follow = !prev || prev.scrollHeight-prev.clientHeight-prev.scrollTop < 64;
    const top = prev?.scrollTop || 0;
    const signature = JSON.stringify([b.name,b.scope,b.agent,b.model,b.archivedAt,b.online,linesIsZh()]);
    if (!prev || el.dataset.id!==id || (full && el.dataset.profile!==signature)) {
      el.dataset.profile = signature;
      const focusInput = el.contains(document.activeElement) || (el.dataset.id!==id && S.route.botId===id);
      el.dataset.id = id;
      el.innerHTML = chat(b);
      const slot = el.querySelector('.bt-pending-slot');
      if (slot) slot.pendingView = pendingViewKey(b);
      if (focusInput) el.querySelector('textarea')?.focus({preventScroll:true});
    } else {
      prev.innerHTML = thread(b);
      const pSlot = el.querySelector('.bt-pending-slot');
      if (pSlot) {
        const view = pendingViewKey(b);
        if (pSlot.pendingView !== view) {
          const scroll = pSlot.querySelector?.('.bt-pending-list')?.scrollTop;
          pSlot.innerHTML = b.archivedAt ? '' : pendingHTML(b);
          pSlot.pendingView = view;
          const list = pSlot.querySelector?.('.bt-pending-list');
          if (list && scroll) list.scrollTop = scroll;
        }
      }
      const rSlot = el.querySelector('.bt-reply-slot');
      if (rSlot) rSlot.innerHTML = replyBarHTML(b);
    }
    const log = el.querySelector('.bt-msgs');
    log.scrollTop = follow ? log.scrollHeight : top;
  }
  function applyPending(id, items, partial = false, dismissed = []) {
    const list = Array.isArray(items) ? items : [];
    const dismissedList = Array.isArray(dismissed) ? dismissed.filter(k => typeof k === 'string' && k) : [];
    const s = session(id);
    if (s.replyTo && (!s.replyItem || s.replyItem.key !== s.replyTo)) {
      const prev = (pending.get(id)?.items || []).find(x => x.key === s.replyTo && x.kind === 'reply' && !x.multi);
      if (prev) s.replyItem = prev;
    }
    pending.set(id, { items:list, dismissed:dismissedList, at:Date.now(), partial:Boolean(partial) });
    const byKey = new Map(list.map(x => [x.key, x]));
    const resolved = pendingResolved.get(id);
    if (resolved) {
      if (!partial) pendingResolved.delete(id);
      else {
        const open = openPendingKeys(pending.get(id));
        for (const k of resolved) if (open.has(k)) resolved.delete(k);
      }
    }
    const picked = pendingPicks.get(id);
    if (picked) {
      for (const [k, pick] of picked) {
        if (byKey.has(k) ? !samePendingVersion(pick, byKey.get(k)) : !partial) picked.delete(k);
      }
      if (!picked.size) pendingPicks.delete(id);
    }
    const target = byKey.get(s.replyTo);
    if (s.replyTo && ((!partial && !target) || pendingResolved.get(id)?.has(s.replyTo))) {
      s.replyTo = '';
      s.replyItem = null;
    }
    paint(id);
  }
  function botCoversProject(b, projectId) {
    if (!b || b.archivedAt || !b.scope) return false;
    if (b.scope.kind==='all') return true;
    if (b.scope.kind==='project') return !projectId || b.scope.projectId===projectId;
    return false;
  }
  function loadPending(id, { immediate = false } = {}) {
    if (!id || HOSTED || !enabled()) return Promise.resolve();
    const b = find(id);
    if (!b || b.archivedAt || current()!==id || !root()) return Promise.resolve();
    const prev = pendingTimers.get(id);
    if (prev) { clearTimeout(prev.timer); pendingTimers.delete(id); }
    const run = async () => {
      pendingTimers.delete(id);
      if (current()!==id || !root() || !find(id)) return;
      const gen = (pendingGen.get(id) || 0) + 1;
      pendingGen.set(id, gen);
      try {
        const res = await call(path(id)+'/pending');
        if (pendingGen.get(id)!==gen) return;
        if (!Array.isArray(res?.items)) return;
        applyPending(id, res.items, Boolean(res.partial), res.dismissed);
      } catch {
        // Ignore transient or unsupported /pending failures.
      }
    };
    if (immediate || typeof setTimeout!=='function') return run();
    return new Promise(resolve => {
      const timer = setTimeout(() => { run().then(resolve, resolve); }, 200);
      if (typeof timer==='object' && timer?.unref) timer.unref();
      pendingTimers.set(id, { timer, resolve });
      if (prev?.resolve) prev.resolve();
    });
  }
  function projectChanged(projectId) {
    if (!enabled() || HOSTED) return;
    const id = current();
    if (!id || !root()) return;
    const b = find(id);
    if (!b) return;
    if (!projectId || botCoversProject(b, projectId)) void loadPending(id);
  }
  function notifyPending(msg) {
    if (typeof toast==='function') toast(msg);
  }
  function handlePendingError(id, err, { key = '', keepDraft, peers = null } = {}) {
    const s = session(id);
    if (keepDraft!==undefined && !s.draft && s.replyTo===key) {
      s.draft = keepDraft;
      const box = root()?.querySelector('textarea');
      if (box && id===current()) box.value = keepDraft;
    }
    const code = err?.code || err?.data?.code || '';
    if (code==='STALE' || code==='STALE_STEP' || code==='NOT_PENDING' || err?.status===404) {
      if ((key && s.replyTo===key) || peers?.some(p => p.key===s.replyTo)) { s.replyTo = ''; s.replyItem = null; }
      const picked = pendingPicks.get(id);
      if (picked && peers?.length) {
        for (const p of peers) picked.delete(p.key);
        if (!picked.size) pendingPicks.delete(id);
      }
      notifyPending(code==='STALE' || code==='STALE_STEP'
        ? t('This question has changed','这个问题已变化')
        : t('This question has already been handled','这个问题已处理'));
      if (Array.isArray(err?.data?.items)) applyPending(id, err.data.items, Boolean(err.data.partial), err.data.dismissed);
      else void loadPending(id, { immediate:true });
      return;
    }
    if (code==='CONFIRM_NEEDS_CLICK') {
      notifyPending(t('Click a button on the card to confirm','请点击卡片上的按钮确认'));
      void loadPending(id, { immediate:true });
      return;
    }
    report(err);
  }
  function captureReply(id) {
    const s = session(id);
    const { draft, replyTo, replyItem } = s;
    const inputValue = id === current() ? root()?.querySelector('textarea')?.value : undefined;
    return () => {
      const box = id === current() ? root()?.querySelector('textarea') : null;
      if (s.replyTo !== replyTo || s.replyItem !== replyItem || s.draft !== draft || (box && box.value !== inputValue)) return;
      s.replyTo = '';
      s.replyItem = null;
      s.draft = '';
      if (box) { box.value = ''; box.focus?.(); }
    };
  }
  async function submitGroupedReply(id, item, peers, value, { fromReply = false } = {}) {
    const s = session(id);
    if (s.replySending) return;
    let picked = pendingPicks.get(id);
    if (!picked) { picked = new Map(); pendingPicks.set(id, picked); }
    const hadPrev = picked.has(item.key);
    const prevVal = picked.get(item.key);
    picked.set(item.key, { ...pendingStamp(item), value });
    if (peers.some(p => !samePendingVersion(picked.get(p.key), p))) {
      if (fromReply) {
        s.replyTo = '';
        s.replyItem = null;
        s.draft = '';
        const input = root()?.querySelector('textarea');
        if (input && id===current()) { input.value = ''; input.focus?.(); }
      }
      paint(id);
      return;
    }
    const answers = {};
    for (const p of peers) answers[itemQuestionId(p)] = picked.get(p.key).value;
    const clearSent = captureReply(id);
    s.replySending = true;
    try {
      const res = await call(path(id)+'/pending', post({ key:item.key, kind:'reply', answers, ...pendingStamp(item) }));
      for (const p of peers) picked.delete(p.key);
      if (!picked.size) pendingPicks.delete(id);
      if (fromReply) clearSent();
      markPendingResolved(id, item.key, item, peers);
      if (Array.isArray(res?.items)) applyPending(id, res.items, Boolean(res.partial), res.dismissed);
      else void loadPending(id, { immediate:true });
      void historyFor(id).catch(() => {});
    } catch (err) {
      const code = err?.code || err?.data?.code || '';
      if (code!=='STALE' && code!=='NOT_PENDING' && err?.status!==404) {
        if (hadPrev) picked.set(item.key, prevVal);
        else picked.delete(item.key);
        if (!picked.size) pendingPicks.delete(id);
        paint(id);
      }
      handlePendingError(id, err, { key:item.key, keepDraft:fromReply ? value : undefined, peers });
    } finally {
      s.replySending = false;
    }
  }
  async function sendPendingReply(id, key, text) {
    const s = session(id);
    if (s.replySending) return;
    const item = replyTargetItem(id) || (pending.get(id)?.items || []).find(x => x.key===key) || null;
    const live = pending.get(id)?.items.find(x => x.key === key);
    if (item?.group && live && !samePendingVersion(item, live)) {
      return handlePendingError(id, { code:'STALE' }, { key });
    }
    const peers = item ? groupPeers(id, item) : [];
    if (item && peers.length > 1) {
      return submitGroupedReply(id, item, peers, text, { fromReply:true });
    }
    const clearSent = captureReply(id);
    s.replySending = true;
    try {
      const res = await call(path(id)+'/pending', post({ key, kind:'reply', text, ...pendingStamp(item) }));
      clearSent();
      markPendingResolved(id, key, item, item ? [item] : []);
      if (Array.isArray(res?.items)) applyPending(id, res.items, Boolean(res.partial), res.dismissed);
      else void loadPending(id, { immediate:true });
      void historyFor(id).catch(() => {});
    } catch (err) {
      handlePendingError(id, err, { key, keepDraft:text });
    } finally {
      s.replySending = false;
    }
  }
  async function pickPending(id, key, value) {
    const items = pending.get(id)?.items || [];
    const item = items.find(x => x.key===key);
    if (!item || item.kind!=='reply' || item.multi) return;
    const peers = groupPeers(id, item);
    if (peers.length > 1) {
      return submitGroupedReply(id, item, peers, value, { fromReply:false });
    }
    try {
      const answers = { [itemQuestionId(item)]: value };
      const res = await call(path(id)+'/pending', post({ key:item.key, kind:'reply', answers, ...pendingStamp(item) }));
      markPendingResolved(id, item.key, item, [item]);
      if (Array.isArray(res?.items)) applyPending(id, res.items, Boolean(res.partial), res.dismissed);
      else void loadPending(id, { immediate:true });
      void historyFor(id).catch(() => {});
    } catch (err) {
      handlePendingError(id, err, { key:item.key });
    }
  }
  async function confirmPending(id, key, value) {
    const item = (pending.get(id)?.items || []).find(x => x.key===key) || null;
    try {
      const res = await call(path(id)+'/pending', post({ key, kind:'confirm', value, ...pendingStamp(item) }));
      markPendingResolved(id, key, item, item ? [item] : []);
      if (Array.isArray(res?.items)) applyPending(id, res.items, Boolean(res.partial), res.dismissed);
      else void loadPending(id, { immediate:true });
      void historyFor(id).catch(() => {});
    } catch (err) {
      handlePendingError(id, err, { key });
    }
  }
  async function dismissPending(id, key) {
    const entry = pending.get(id);
    const items = entry?.items || [];
    const item = items.find(x => x.key === key);
    if (!item) return;
    const targets = item.group
      ? items.filter(x => x.group === item.group && x.projectId === item.projectId && x.line === item.line)
      : [item];
    if (!targets.some(x => x.key === item.key)) targets.push(item);
    const targetKeys = new Set(targets.map(x => x.key));
    const prevDismissed = new Set(entry.dismissed || []);
    const nextItems = items.filter(x => !targetKeys.has(x.key));
    const nextDismissed = new Set(prevDismissed);
    for (const k of targetKeys) nextDismissed.add(k);

    const picked = pendingPicks.get(id);
    const savedPicks = new Map();
    if (picked) {
      for (const k of targetKeys) {
        if (picked.has(k)) {
          savedPicks.set(k, picked.get(k));
          picked.delete(k);
        }
      }
      if (!picked.size) pendingPicks.delete(id);
    }

    const s = session(id);
    if (s.replyTo && targetKeys.has(s.replyTo)) {
      s.replyTo = '';
      s.replyItem = null;
    }

    pendingGen.set(id, (pendingGen.get(id) || 0) + 1);
    pending.set(id, { items:nextItems, dismissed:[...nextDismissed], at:Date.now(), partial:Boolean(entry.partial) });
    paint(id);

    try {
      const res = await call(path(id)+'/pending', post({ key:item.key, kind:'dismiss', ...pendingStamp(item) }));
      if (Array.isArray(res?.items)) {
        applyPending(id, res.items, Boolean(res.partial), Array.isArray(res.dismissed) ? res.dismissed : [...nextDismissed]);
      } else {
        void loadPending(id, { immediate:true });
      }
    } catch (err) {
      const code = err?.code || err?.data?.code || '';
      if (code==='STALE' || code==='STALE_STEP' || code==='NOT_PENDING' || err?.status===404) {
        if (!Array.isArray(err?.data?.items)) {
          const cur = pending.get(id);
          if (cur) {
            const curDismissed = (cur.dismissed || []).filter(k => !targetKeys.has(k) || prevDismissed.has(k));
            pending.set(id, { ...cur, dismissed:curDismissed, openKeys:null });
          }
        }
        handlePendingError(id, err, { key:item.key, peers:targets });
        return;
      }
      const cur = pending.get(id) || { items:[], dismissed:[], partial:Boolean(entry.partial) };
      const restoredItems = [...cur.items];
      for (const target of targets) {
        if (!restoredItems.some(x => x.key === target.key)) restoredItems.push(target);
      }
      restoredItems.sort((a, b) => (a.at || 0) - (b.at || 0) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
      const restoredDismissed = (cur.dismissed || []).filter(k => !targetKeys.has(k) || prevDismissed.has(k));
      if (savedPicks.size) {
        let pMap = pendingPicks.get(id);
        if (!pMap) { pMap = new Map(); pendingPicks.set(id, pMap); }
        for (const [k, v] of savedPicks) if (!pMap.has(k)) pMap.set(k, v);
      }
      pending.set(id, { items:restoredItems, dismissed:restoredDismissed, at:Date.now(), partial:Boolean(cur.partial) });
      paint(id);
      notifyPending(err?.message || t('Could not dismiss item','无法隐藏此项'));
    }
  }
  async function openPendingTask(id, key) {
    const item = (pending.get(id)?.items || []).find(x => x.key===key);
    if (!item) return;
    await loadState(item.projectId, { force:true, route:{ view:'line', line:item.line } });
    const p = project(item.projectId), l = allLines(p).find(l => l.slug===item.line || l.id===item.line);
    if (!l) throw Error(t('Task not found','找不到任务'));
    const route = { view:'line', line:l.id, step:item.work || '' };
    return p.id===S.cur ? go(route) : switchProject(p.id, { route });
  }
  function merge(s,m) {
    const old = s.messages.get(m.id);
    // A card revision advances the read cursor, but stays beside its original message.
    if (!old || old.rev<m.rev) s.messages.set(m.id,{...m,position:old?.rev===-1 ? m.seq : old?.position ?? m.seq});
  }
  async function historyFor(id) {
    const s = session(id), url = path(id);
    let more;
    do {
      const result = await call(url+'/messages?after='+s.seq+'&limit=50');
      const before = s.seq;
      for (const m of result.messages) {
        merge(s,m);
        s.seq = Math.max(s.seq,m.seq);
      }
      more = result.more && s.seq>before;
    } while (more);
    if (id!==current() || !root()) return;
    paint(id);
    const b = find(id);
    if (b && s.seq && (b.unread || s.seq>b.readSeq)) {
      const seq = s.seq;
      await call(url+'/read',post({seq}));
      b.readSeq = seq; b.unread = 0; counts();
    }
  }
  async function refresh() {
    if (!enabled()) return;
    const token = ++generation;
    try {
      const result = await call();
      if (token!==generation) return;
      if (Array.isArray(result.computers)) computers = result.computers;
      bots = HOSTED ? result.bots.map(b=>b.origin==='computer' ? {...b,online:b.computer?.online ?? b.online} : b) : result.bots;
      limits = result.limits; loaded = true;
      if (HOSTED && canvas && !dock) chrome();
      counts();
      if (!root()) return;
      const id = current();
      if (find(id)) {
        paint(id,true);
        void loadPending(id);
        await historyFor(id);
      } else if (id) root().innerHTML = t('Bot not found','找不到 Bot');
    } catch (err) {
      if (root()) report(err);
    }
  }
  async function send(id,text) {
    const s = session(id), files = s.files;
    if (s.replyTo) {
      if (!text) return;
      return sendPendingReply(id, s.replyTo, text);
    }
    if (!text && !files.length) return;
    s.turns = s.turns.filter(x=>!x.error);
    const activeTurn = !HOSTED ? s.turns.find(x=>!x.final && !x.error && !x.steeredInto) : null;
    const hasActive = s.turns.some(x=>!x.final && !x.error);
    const isFolded = target => Boolean(
      target?.steeredInto && s.turns.some(x=>x.id===target.steeredInto && (!x.final || x.error))
    );
    const turn = {
      id:crypto.randomUUID(),
      text,
      words:'',
      phase:activeTurn ? 'running' : (hasActive ? 'queued' : 'running'),
      tool:'',
      steeredInto:activeTurn ? activeTurn.id : '',
      stopRequestId:'',
      committed:false,
      final:false,
      error:'',
      errorCode:'',
      stopped:false,
      attachments:files.map(f=>f.file.name),
      files:files.map(f=>({name:f.file.name,url:f.url,image:Boolean(f.url)})),
    };
    s.files = [];
    showFiles(id);
    s.turns.push(turn);
    s.draft = '';
    const input = root()?.querySelector('textarea');
    if (input) { input.value = ''; input.focus?.(); }
    paint(id);
    try {
      const attachments = files.length ? await Promise.all(files.map(encodeFile)) : undefined;
      await call(path(id)+'/messages',{...post({id:turn.id,text,attachments}),onEvent(name,data) {
        if (data?.requestId && data.requestId!==turn.id) return;
        if (name==='steered') {
          if (data.targetUserMessage) merge(s,data.targetUserMessage);
          if (data.userMessage) {
            const primaryId = data.steeredInto || turn.id;
            const primary = s.turns.find(x=>x.id===primaryId);
            if (primary && !s.messages.has(primary.id) && data.userMessage.id!==primary.id) {
              merge(s,{id:primary.id,rev:-1,seq:data.userMessage.seq-0.5,at:data.userMessage.at,role:'user',text:primary.text,attachments:primary.attachments,files:primary.files});
            }
            merge(s,data.userMessage);
          }
          if (data.steeredInto) {
            turn.committed = true;
            if (s.turns.some(x=>x.id===data.steeredInto && !x.final)) {
              turn.steeredInto = data.steeredInto;
            } else {
              turn.steeredInto = '';
              turn.stopRequestId = data.steeredInto;
              turn.phase = 'running';
            }
          }
          paint(id);
          return;
        }
        if (name==='progress') {
          if (data.phase==='queued') {
            turn.steeredInto = '';
            turn.phase = 'queued';
            turn.tool = '';
            paint(id);
            return;
          }
          if (isFolded(turn)) return;
          if (turn.steeredInto) turn.steeredInto = '';
          if (data.reset) turn.words = '';
          turn.phase = data.phase || turn.phase;
          turn.tool = data.tool || '';
          paint(id);
          return;
        }
        if (name==='typing') {
          if (isFolded(turn)) return;
          if (turn.steeredInto) turn.steeredInto = '';
          if (!turn.phase || turn.phase==='queued') turn.phase = 'running';
          paint(id);
          return;
        }
        if (name==='delta') {
          if (isFolded(turn)) return;
          if (turn.steeredInto) turn.steeredInto = '';
          turn.phase = 'running';
          turn.words += data.text;
          const log = id===current() && root()?.querySelector('.bt-msgs');
          const last = log && log.querySelector('[data-turn="'+turn.id+'"]');
          if (last) {
            if (turn.pendingBubble === last) return;
            turn.pendingBubble = last;
            requestAnimationFrame(() => {
              if (turn.pendingBubble !== last) return;
              turn.pendingBubble = null;
              if (!last.isConnected || turn.final) return;
              const follow = log.scrollHeight-log.scrollTop-log.clientHeight<64;
              last.innerHTML = messageHTML(find(id),turn.words);
              if (follow) log.scrollTop = log.scrollHeight;
            });
            return;
          }
        }
        if (name==='message') {
          turn.committed = true;
          if (!s.messages.has(turn.id) && data.message.role!=='user' && !isFolded(turn)) {
            merge(s,{id:turn.id,rev:-1,seq:data.message.seq-0.5,at:data.message.at,role:'user',text,attachments:turn.attachments,files:turn.files});
          }
          merge(s,data.message);
          // A card is an intermediate message until done; only a non-card bot reply concludes prose immediately.
          if (!isFolded(turn) && data.message.role!=='user' && !data.message.card) turn.final = true;
        }
        if (name==='done') {
          turn.final = true;
          turn.phase = '';
          turn.tool = '';
        }
        if (name==='error') {
          if (isFolded(turn)) {
            turn.phase = '';
            turn.tool = '';
            turn.final = true;
            paint(id);
            return;
          }
          turn.errorCode = data.code || '';
          turn.error = data.message || t('Reply interrupted','回复中断');
          turn.stopped = data.code==='ABORTED';
          turn.phase = '';
          turn.tool = '';
          turn.final = true;
        }
        paint(id);
      }});
    } catch (err) {
      const preflightCodes = new Set(['BOT_NO_AGENT','BOT_TOOLS_UNAVAILABLE','BOT_ATTACHMENT_UNSUPPORTED','BOT_BAD_ATTACHMENT','BOT_ATTACHMENT_INVALID','BOT_LIMIT','BOT_REQUEST_CONFLICT']);
      const preflightFailed = !s.messages.has(turn.id) && !turn.committed && (preflightCodes.has(err?.code) || (!turn.words && err?.code!=='ABORTED' && !turn.stopped));
      if (preflightFailed) {
        s.files.unshift(...files.splice(0));
        showFiles(id);
        if (!s.draft) {
          s.draft = text;
          const box = root()?.querySelector('textarea');
          if (box && id===current()) box.value = text;
        }
        s.turns = s.turns.filter(x=>x!==turn);
        paint(id);
        report(err);
      } else if (turn.committed && isFolded(turn)) {
        turn.final = true;
        turn.phase = '';
        turn.tool = '';
        paint(id);
      } else {
        turn.final = true;
        turn.phase = '';
        turn.tool = '';
        if (!turn.error) {
          turn.errorCode = err?.code || 'BOT_INTERRUPTED';
          turn.stopped = err?.code==='ABORTED';
          turn.error = err?.message || t('Reply interrupted','回复中断');
        }
        paint(id);
        if (err?.code!=='ABORTED') report(err);
      }
    } finally {
      if (!turn.error) s.turns = s.turns.filter(x=>x!==turn);
      await refresh();
      for (const f of files) if (f.url) URL.revokeObjectURL(f.url);
    }
  }
  async function cardAction(id,el,key,value) {
    const message = session(id).messages.get(el.closest('[data-message]').dataset.message);
    const c = message?.card;
    if (!c) return;
    if (key==='more') { unfolded.add(el.closest('[data-message]').dataset.message); return paint(id); }
    if (c.done && key!=='open' && key!=='result') return;
    if (key==='card-menu') {
      if (el.getAttribute('aria-expanded')==='true') return closeMenu();
      const {action,label} = cardTarget(c);
      const item = (key,label,icon) => ({label,icon,fn:()=>runCardAction(id,el,key,label).catch(err=>report(err))});
      const items = [item(action,label,'arrow')];
      if (c.type==='ready') items.push(item('review',t('Looks good','看起来不错'),'check'));
      if (c.type==='task' && c.state!=='stopped') items.push(item('stop',t('Stop','停止'),'stop'));
      return openMenu(el,items,{align:'right',className:'bt-action-menu'});
    }
    if (key==='change') {
      if (!scheduleById(c.scheduleId)) await loadSchedules({force:true});
      if (scheduleById(c.scheduleId)) return openScheduleSheet({id:c.scheduleId});
      return openSchedules(c.scheduleId);
    }
    if (key==='off') return turnOffSchedule(c.scheduleId,c.title);
    if (key==='watch-now' || key==='watch-off' || key==='watch-on') {
      if (!c.watchId) return;
      const op = key==='watch-now' ? 'report' : key==='watch-off' ? 'off' : 'on';
      await call(path(id)+'/watches',post({do:op,watchId:c.watchId}));
      return historyFor(id);
    }
    if (key==='yes' || key==='no') {
      if (confirming.has(c.confirmId)) return;
      confirming.add(c.confirmId);
      try {
        await call(path(id)+'/confirm',post({confirmId:c.confirmId,yes:key==='yes'}));
        await refresh();
      } catch (err) {
        // A failed action can still consume the confirmation and revise its card.
        // Read that revision even on errors, without retrying the action.
        await historyFor(id).catch(()=>{});
        if (err.code==='BOT_NOT_FOUND' || err.code==='BOT_CONFIRM_EXPIRED') {
          const latest = session(id).messages.get(message.id)?.card;
          if (latest?.confirmId===c.confirmId && !latest.done) {
            latest.done = t('Unavailable. Check the result before requesting a new confirmation.','确认已失效，请先核对执行结果，再申请新的确认。');
            paint(id);
          }
          return;
        }
        throw err;
      } finally {
        confirming.delete(c.confirmId);
      }
      return;
    }
    // A card that names a Canvas opens the Canvas itself.
    if (c.source && (key==='open' || key==='result')) {
      await loadState(c.projectId,{force:true});
      return openCanvasPage(canvasUrl(project(c.projectId),{source:c.source,title:c.title}));
    }
    if (key==='file') {
      await loadState(c.projectId,{force:true});
      const owner = project(c.projectId);
      if (!/\.md$/i.test(value)) return openLightbox(owner,value,{from:el});
      const doc = await loadDoc(owner,value);
      return showViewer(value.split('/').pop(),doc.md,true,doc);
    }
    const step = key==='next' ? c.next?.[Number(el.dataset.q)] : null;
    // A next step that ends on a colon waits for the person's own words: it goes into the message box, not to the Task.
    if (step && /[:：]\s*$/.test(step.ask)) {
      const box = el.closest('.bt-chat')?.querySelector('.bt-box textarea');
      session(id).draft = step.ask.trim()+' ';
      if (box) { box.value = session(id).draft; box.focus(); }
      return;
    }
    await loadState(c.projectId,{force:true,route:{view:'line',line:c.line}});
    const p = project(c.projectId), l = allLines(p).find(l=>l.slug===c.line || l.id===c.line);
    if (!l) throw Error(t('Task not found','找不到任务'));
    if (step) {
      await act(l,'feedback',{text:step.ask,attachments:[]},p);
      c.done = step.label;
      paint(id);
      return refreshAfterChange();
    }
    if (key==='open' || key==='result') {
      const route = {view:'line',line:l.id,step:key==='result'?c.work:''};
      return p.id===S.cur ? go(route) : switchProject(p.id,{route});
    }
    if (key==='answer') {
      const at = Number(el.dataset?.q), mine = c.questions?.[at], mid = el.closest('[data-message]').dataset.message;
      const gone = () => Error(t('Open the task to check the current question.','请打开任务查看当前问题。'));
      const has = (q,v) => q.options?.some(o=>(o.label || o)===v);
      const match = q => has(q,value) && (mine ? q.text===mine.text : q.text===c.title || q.text===message.text);
      const asking = l.stations?.find(step=>step.id===c.work)?.asking || l.asking;
      if (c.requestId && String(asking?.id || asking?.requestId || '')!==String(c.requestId)) throw gone();
      const tool = asking?.questions?.find(match);
      const sent = q => { const i = q.options.findIndex(o=>(o.label || o)===value); return q.optionValues?.[i] ?? q.options[i]?.value ?? value; };
      if (tool && mine && asking.questions.length>1) {
        // An agent's questions asked together go back together: each tap is kept on the card until the last one is answered.
        const used = new Set();
        const group = asking.questions.map(q => {
          const i = c.questions.findIndex((m,n) => !used.has(n) && !m.done && m.text===q.text && (m.options || []).length);
          used.add(i);
          return {q,i};
        });
        if (group.some(g => g.i<0)) throw gone();
        const kept = picks.get(mid) || {};
        kept[at] = value;
        picks.set(mid,kept);
        if (group.some(g => kept[g.i]===undefined)) return paint(id);
        const answers = {};
        for (const g of group) { value = kept[g.i]; if (!has(g.q,value)) throw gone(); answers[g.q.id] = sent(g.q); }
        const first = group[0].q;
        checkAnswerOk(await act(l,'answer',{requestId:asking.id || asking.requestId,launchId:asking.launchId,stepId:asking.step || c.work,
          question:first.id,answer:answers[first.id],answers},p));
        for (const g of group) c.questions[g.i].done = kept[g.i];
        picks.delete(mid);
        value = t('Answered','已回答');
      } else {
        const q = tool || openQuestions(l).find(match);
        if (!q) throw gone();
        const answer = sent(q);
        const body = tool ? {requestId:asking.id || asking.requestId,launchId:asking.launchId,stepId:asking.step || c.work,
          question:q.id,answer,answers:{[q.id]:answer}} : {question:q.id,questionRev:l.questionRev,answer:value};
        checkAnswerOk(await act(l,'answer',body,p));
        if (mine) mine.done = value;
      }
      if (mine && c.questions.some(q=>!q.done)) { paint(id); return refreshAfterChange(); }
    } else await act(l,key,{step:c.work,...(key==='review'?{reviewed:true}:{})},p);
    if (key==='stop') c.state = 'stopped';
    c.done = value;
    paint(id);
    refreshAfterChange();
  }
  function chrome() {
    const p = canvas && (project(canvas) || S.projects.find(p=>p.id===canvas));
    const allowed = Boolean(canvas) && enabled() && (typeof EMBED==='undefined' || !EMBED) && p && !p.shared && !p.readOnly && !S.shelfPage && !S.newPage && !S.quickStart;
    let id = allowed && (p.myCanvases || p.id==='my-canvases'?'canvases':'p-'+p.id);
    // On penecho.ai a bot made there stands in when no computer's bot covers this Canvas: one for all projects, or for My Canvases on its Canvases.
    if (HOSTED && id && !find(id)) id = bots.find(b=>b.origin==='cloud' && !b.archivedAt &&
      (b.scope.kind==='all' || (id==='canvases' && b.scope.kind==='canvases') || (b.scope.kind==='project' && 'p-'+b.scope.projectId===id)))?.id || id;
    // Hosted projects have no automatic local bot. Only open a synced one.
    const available = Boolean(allowed && (!HOSTED || find(id)));
    const stage = available ? document.querySelector('#canvasStage') : null;
    const old = document.querySelector('#bt-dock');
    if (available && stage && old && old.dataset.bot===id && old.dataset.canvas===canvas && old.dataset.open===dock) return;
    old?.remove();
    if (!available || !stage) { dock = ''; return; }
    if (dock!==id) dock = '';
    const box = document.createElement('aside');
    box.id = 'bt-dock';
    Object.assign(box.dataset,{bot:id,canvas,open:dock});
    box.className = dock ? 'bt-side' : 'bt-tab';
    box.innerHTML = dock ? '<section class="bt-chat"></section>' : button('dock',title(),'bt-launch',I.bot+' '+title(),id);
    stage.append(box);
    if (dock) void refresh();
  }
  function canvasPanel(id) {
    canvas = id || '';
    dock = '';
    chrome();
  }
  async function click(el) {
    const key = el.dataset.botAction, value = el.dataset.value, id = current();
    if (key==='select') return open(value);
    if (key==='back') return open();
    if (key==='new') return dialog(formHTML());
    if (key==='settings') return dialog(formHTML(find(id)),find(id));
    if (key==='close' || key==='dock') { dock = key==='dock' && canvas ? value : ''; return chrome(); }
    if (key==='restore') { await call(path(id)+'/restore',post({})); return refresh(); }
    if (key==='attach') return el.closest('.bt-comp').querySelector('input').click();
    if (key==='remove-file') {
      const files = session(id).files;
      const idx = files.findIndex(f => f.id === value);
      const [item] = idx >= 0 ? files.splice(idx, 1) : files.splice(Number(value), 1);
      if (item?.url) URL.revokeObjectURL(item.url);
      return showFiles(id);
    }
    if (key==='preview-file') {
      const files = session(id).files, item = files.find(f => f.id === value);
      if (!item?.url || typeof openLightbox !== 'function') return;
      const b = find(id), p = botProject(b) || { id:'' };
      const toItem = x => ({ id:x.id, url:x.url, name:x.file.name });
      const editImage = target => {
        const cur = session(id).files.find(f => f.id === target.id);
        if (!cur || !canDrawInBot(find(id), cur)) return null;
        const from = root()?.querySelector(`.cmp-file-pic[data-value="${cur.id}"]`) || el;
        return beforeOpen => openBotDrawing(id, cur, from, beforeOpen);
      };
      return openLightbox(p, toItem(item), { list:files.filter(x => x.url).map(toItem), from:el, editImage });
    }
    if (key==='edit-file') {
      const item = session(id).files.find(f => f.id === value);
      if (!item) return;
      const from = el.closest('.cmp-file')?.querySelector('.cmp-file-pic') || el;
      return openBotDrawing(id, item, from);
    }
    if (key==='preview-msg-pic') {
      if (typeof openLightbox !== 'function') return;
      const url = el.dataset.url, name = el.dataset.name || '';
      if (!url) return;
      const btns = [...(el.closest('.bt-bub')?.querySelectorAll('.bt-pic-btn') || [el])];
      const list = btns.map(btn => ({ url:btn.dataset.url, name:btn.dataset.name || '' })).filter(x => x.url);
      return openLightbox(botProject(find(id)) || { id:'' }, { url, name }, { list, from:el });
    }
    if (key==='stop-turn') {
      const turns = session(id).turns;
      const turn = turns.find(x=>x.id===value || x.stopRequestId===value);
      if (turn) turn.stopped = true;
      for (const child of turns) {
        if (child.steeredInto===value || (turn && child.steeredInto===turn.id)) child.stopped = true;
      }
      return call(path(id)+'/stop',post(value ? {requestId:value} : {}));
    }
    if (key==='pending-toggle') {
      if (pendingCollapsed.has(id)) pendingCollapsed.delete(id);
      else pendingCollapsed.add(id);
      return paint(id);
    }
    if (key==='pending-open') return openPendingTask(id, value);
    if (key==='pending-reply') {
      const itemKey = el.dataset.key || value;
      const item = (pending.get(id)?.items || []).find(x => x.key===itemKey && x.kind==='reply' && !x.multi);
      if (!item) return;
      session(id).replyTo = itemKey;
      session(id).replyItem = item;
      paint(id);
      root()?.querySelector('textarea')?.focus?.();
      return;
    }
    if (key==='pending-reply-cancel') {
      session(id).replyTo = '';
      session(id).replyItem = null;
      paint(id);
      root()?.querySelector('textarea')?.focus?.();
      return;
    }
    if (key==='pending-pick') {
      el.disabled = true;
      try { return await pickPending(id, el.dataset.key || '', value); }
      finally { el.disabled = false; }
    }
    if (key==='pending-confirm') {
      el.disabled = true;
      try { return await confirmPending(id, el.dataset.key || '', value); }
      finally { el.disabled = false; }
    }
    if (key==='pending-dismiss') {
      el.disabled = true;
      try { return await dismissPending(id, el.dataset.key || value); }
      finally { el.disabled = false; }
    }
    if (key==='send' || key==='say') return send(id,(value || root().querySelector('textarea').value).trim());
    if (el.closest('[data-message]')) return runCardAction(id,el,key,value);
  }
  async function runCardAction(id,el,key,value) {
    if (key==='card-menu') return cardAction(id,el,key,value);
    el.disabled = true;
    try { await cardAction(id,el,key,value); }
    finally { el.disabled = false; }
  }
  document.addEventListener('click',e=>{
    const el = e.target.closest('[data-bot-action]');
    if (el && !el.closest('dialog')) click(el).catch(reportError=>report(reportError));
  });
  document.addEventListener('input',e=>{
    if (e.target.matches('.bt-box textarea')) session(current()).draft = e.target.value;
  });
  document.addEventListener('keydown',e=>{
    if (e.target.matches('.bt-box textarea') && e.key==='Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      void send(current(),e.target.value.trim());
    } else if (e.target.matches('.bt-box textarea') && e.key==='Escape') {
      const id = current();
      if (id && session(id).replyTo) {
        e.preventDefault();
        session(id).replyTo = '';
        session(id).replyItem = null;
        paint(id);
      }
    }
  });
  function mount() {
    chrome();
    // Let users type into a known bot while its history refreshes.
    if (S.route.view==='bots' && S.route.botId) paint(S.route.botId);
    if (!loaded || S.route.view==='bots') void refresh();
  }
  return {call,addAttachments,onDrawingPreview,onDrawingReconcile,projectChanged,rail,page,title,refresh,mount,chrome,canvasPanel,list,card,pendingHTML,formHTML,limitHTML};
})();
