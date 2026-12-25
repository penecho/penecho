require("../helpers/safety.js");
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function page(zh = false, options = {}, globals = {}) {
  const fetch = require('../helpers/fake-bots-api.js')(options);
  const context = { fetch, HOSTED:null, ACT:{}, S:{projects:[], route:{view:'bots'}},
    document:{addEventListener(){},querySelector:()=>null,querySelectorAll:()=>[]},
    esc:v=>String(v).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'), ic:()=>'', linesIsZh:()=>zh, TextDecoder, URL, console, setTimeout, clearTimeout, ...globals };
  vm.runInNewContext(fs.readFileSync('apps/web/lines/markdown.js','utf8'),context);
  return vm.runInNewContext(fs.readFileSync('apps/web/lines/bots.js','utf8').replace('return {call,','return {chat,cardAction,thread,merge,session,send,click,loadPending,pending,applyPending,call,')+'\nBotsPage',context);
}
test('a failed confirmation refreshes its card without a second decision or a stale retry', async () => {
  for (const code of ['BOT_INVALID_ARGS','BOT_NOT_FOUND','NETWORK']) {
    const card = {type:'confirm',confirmId:'c1',title:'Report progress'};
    const m = {id:'m1',role:'bot',seq:1,rev:0,card};
    let posts = 0;
    const b = page(true,{},{
      async fetch(url) {
        if (url.endsWith('/confirm')) {
          posts++;
          return {ok:false,status:code==='BOT_NOT_FOUND'?404:400,json:async()=>({code,error:'Rejected'})};
        }
        assert.match(url,/messages\?after=1/);
        const messages = code==='BOT_INVALID_ARGS' ? [{...m,rev:1,seq:2,card:{...card,done:'failed'}}] : [];
        return {ok:true,json:async()=>({messages})};
      }
    });
    const s = b.session('p-a');
    b.merge(s,m);
    s.seq = 1;
    const click = key => b.cardAction('p-a',{closest:()=>({dataset:{message:m.id}})},key);
    const first = click('yes');
    await click('no');
    if (code==='BOT_NOT_FOUND') await first;
    else await assert.rejects(first,{code});
    const latest = s.messages.get(m.id).card;
    if (code==='NETWORK') assert.match(b.card(latest),/data-bot-action="yes"/);
    else {
      assert.doesNotMatch(b.card(latest),/<button/);
      if (code==='BOT_INVALID_ARGS') assert.equal(latest.done,'failed');
      await click('yes');
    }
    assert.equal(posts,1);
  }
});

test('recent chats, untouched defaults, archives and rail total', async () => {
  const b = page();
  await b.refresh();
  assert.match(b.list(), /Bakery site.*Thesis.*Not started yet.*My Canvases.*Archived.*Old bot/s);
  assert.match(b.rail(), />5</);
});
for (const [type,labels] of Object.entries({needs:['Blue','Red'],routine:['Change','Turn off'],confirm:['Do it','Not now']})) {
  test(type+' actions', () => {
    const b = page(), card = {type,options:['Blue','Red']};
    for (const label of labels) assert.ok(b.card(card).includes('>'+label+'</button>'));
    assert.doesNotMatch(b.card({...card,done:'Done'}), /<button/);
  });
}
for (const limit of ['local','sync','cloud']) test(limit+' limit', async () => {
  const b = page(false,{limit});
  await assert.rejects(b.call('',{method:'POST',body:{name:'Morning'}}), e => {
    assert.equal(e.status,409);
    assert.equal(e.code,'BOT_LIMIT');
    assert.equal(e.data.limit,limit);
    assert.match(b.limitHTML(e.data), /Free.*Plus/s);
    return true;
  });
});
test('Chinese labels', async () => {
  const b = page(true);
  await b.refresh();
  assert.match(b.list(), /新建 Bot.*尚未开始.*已归档/s);
  assert.match(b.card({type:'task'}), /打开任务.*更多操作/s);
  assert.match(b.formHTML(), /名称.*工作范围.*智能体/s);
});
test('SSE words and final message, including stream error', async () => {
  for (const error of [false,true]) {
    const events = [];
    const request = page(false,{error}).call('/p-shop/messages',{method:'POST',body:{text:'Hello',id:'a'},onEvent:name=>events.push(name)});
    if (error) await assert.rejects(request);
    else await request;
    assert.equal(events[0],'typing');
    assert.equal(events.at(-1),error?'error':'done');
    if (!error) assert.deepEqual(events.slice(1,4),['delta','delta','message']);
  }
});
test('history reconciles early stream replies and retains revised card position', () => {
  const b = page(), bot = {name:'Bakery',id:'shop'}, s = b.session(bot.id);
  const reply = {id:'reply',role:'bot',seq:2,at:1,text:'On it',rev:0};
  b.merge(s,reply);
  b.merge(s,{id:'request',role:'user',seq:1,at:1,text:'Start',rev:0});
  b.merge(s,{id:'later',role:'user',seq:3,at:1,text:'Thanks',rev:0});
  b.merge(s,{...reply,seq:4,rev:1,text:'Finished'});
  b.merge(s,reply);
  assert.match(b.thread(bot),/Start.*Finished.*Thanks/s);
});
test('task and result titles open directly, with secondary actions only in More', async () => {
  let menu, sent;
  const b = page(false,{},{
    openMenu:(_anchor,items)=>{menu=items;},
    loadState:async()=>{},project:()=>({id:'shop'}),allLines:()=>[{slug:'menu'}],
    act:async (line,verb,body)=>{sent={verb,body};},refreshAfterChange(){}
  });
  const el = {closest:()=>({dataset:{message:'m'}}),getAttribute:()=>null};
  for (const [type,action,label,secondary,verb] of [
    ['task','open','Open task','Stop','stop'],['ready','result','Open result','Looks good','review']
  ]) {
    const card = {type,title:'Change <menu>',projectId:'shop',line:'menu',work:'w'};
    const html = b.card(card);
    assert.ok(html.includes(`data-bot-action="${action}" title="${label}" aria-label="Change &lt;menu&gt; · ${label}">Change &lt;menu&gt;`));
    assert.match(html,/data-bot-action="card-menu" aria-haspopup="menu" aria-expanded="false"/);
    assert.doesNotMatch(html,/bt-ready-acts|bt-acts|>Stop<|>Looks good</);
    b.session('shop').messages.set('m',{card});
    await b.cardAction('shop',el,'card-menu','');
    assert.deepEqual(Array.from(menu,item=>item.label),[label,secondary]);
    await menu[1].fn();
    assert.equal(sent.verb,verb);
    assert.equal(sent.body.step,'w');
    assert.equal(card.done,secondary);
    if (verb==='stop') assert.match(b.card(card),/>Stopped</);
    assert.doesNotMatch(b.card(card),/card-menu/);
    assert.ok(b.card(card).includes(`data-bot-action="${action}"`));
  }
  assert.match(b.card({type:'task',source:'canvas'}),/title="Open canvas"/);
  assert.doesNotMatch(b.card({type:'task',state:'stopped'}),/card-menu/);
  assert.doesNotMatch(b.card({type:'needs',questions:[]}),/card-menu/);
});
test('a result retires Stop only on the matching start card, including across retries', () => {
  const b = page(), bot = {id:'b',name:'Bot'}, s = b.session(bot.id);
  function add(seq,overrides) {
    b.merge(s,{id:String(seq),seq,at:1,role:'notice',card:{type:'task',projectId:'shop',line:'menu',work:'w',title:'Menu',...overrides}});
  }
  add(1,{});
  add(2,{work:'parallel'});
  add(3,{projectId:'other'});
  add(4,{type:'ready',state:'done'});
  add(5,{});
  add(6,{work:'parallel',state:'stopped'});
  const tasks = b.thread(bot).split('class="bt-card bt-task"').slice(1).map(x=>x.split('class="bt-m ')[0]);
  assert.deepEqual(Array.from(tasks,x=>x.includes('card-menu')),[false,false,true,true,false]);
  for (const html of tasks) assert.match(html,/data-bot-action="open"/);
});
test('a Needs you tool answer uses the live request and option value',async () => {
  let sent;
  const asking = {id:'req',step:'w',launchId:'launch',questions:[{id:'q',text:'Which?',options:['Blue'],optionValues:['blue']}]};
  const b = page(false,{},{
    project:()=>({id:'shop'}),loadState:async()=>{},allLines:()=>[{slug:'menu',asking}],
    act:async (line,verb,body)=>{sent={verb,body};},checkAnswerOk(){},refreshAfterChange(){}
  });
  b.session('p-shop').messages.set('m',{text:'Which?',card:{type:'needs',projectId:'shop',line:'menu',work:'w'}});
  await b.cardAction('p-shop',{closest:()=>({dataset:{message:'m'}})},'answer','Blue');
  assert.equal(sent.verb,'answer');
  assert.equal(sent.body.requestId,'req');
  assert.equal(sent.body.answers.q,'blue');
});
test('limit fixtures agree with the plan and the usage shown in settings',async () => {
  for (const [limit,max] of [['local',3],['sync',3],['cloud',1]]) {
    const b = page(false,{limit});
    const {limits} = await b.call();
    if (limit!=='cloud') assert.equal(limits[limit].used,max);
    await assert.rejects(b.call('',{method:'POST',body:{name:'Extra'}}),e=>e.data.max===max && e.data.used===max);
  }
});

test('hosted Free cloud limit uses the local limit dialog and nested details', async () => {
  const details = {limit:'cloud',used:1,max:1,plan:'free'};
  const b = page(false,{}, {HOSTED:{}, hostedBots:async()=>Response.json({error:'bot_limit',message:'Archive another bot first.',details},{status:409})});
  await assert.rejects(b.call('',{method:'POST',body:{name:'Second'}}), e => {
    assert.equal(e.code,'BOT_LIMIT');
    assert.match(b.limitHTML(e.data), /Bot limit on penecho.ai.*1 \/ 1.*1 cloud bot.*10 cloud bots/s);
    return true;
  });
});

test('hosted bots stay in origin groups before first chat, with the Mac status mark', async () => {
  const bots = [{id:'a',name:'Morning',origin:'cloud',startedAt:0},
    {id:'b',name:'Buddy',origin:'computer',computer:{online:true},startedAt:20}];
  const b = page(false,{}, {HOSTED:{},hostedBots:async()=>Response.json({bots})});
  await b.refresh();
  assert.match(b.list(), /bt-on.*Morning.*From your Mac.*<u><\/u>.*Buddy/s);
  assert.doesNotMatch(b.list(), /Not started yet/);
  bots[1].computer.online = false;
  await b.refresh();
  assert.doesNotMatch(b.list(), /<u>/);
});

test('chat renders Task Markdown and math in history and pending turns', () => {
  const b = page(), bot = {id:'shop',name:'Shop'}, s = b.session(bot.id);
  b.merge(s,{id:'a',seq:1,role:'user',text:'**Area** $r^2$',at:1});
  b.merge(s,{id:'b',seq:2,role:'bot',text:'$$\\pi r^2$$\n\n```js\n<x> $raw$\n```',at:2});
  s.turns.push({id:'c',text:'- **Next**',words:'$x$ <script>bad</script>'});
  const html = b.thread(bot);
  assert.match(html, /<strong>Area<\/strong> .*data-tex="r\^2"/);
  assert.ok(html.includes('class="mx mx-d" data-tex="\\pi r^2"'));
  assert.ok(html.includes('<code>&lt;x&gt; $raw$</code>'));
  assert.match(html, /<strong>Next<\/strong>.*data-turn="c".*data-tex="x".*&lt;script&gt;/s);
});

test('bots shown in the sidebar sit in a foldable tree under Bots with small icons', async () => {
  const fetch = require('../helpers/fake-bots-api.js')();
  await fetch('/api/lines/bots/p-shop',{method:'PATCH',body:JSON.stringify({pinned:true})});
  await fetch('/api/lines/bots/b-000000000001',{method:'PATCH',body:JSON.stringify({pinned:true})});
  const store = new Map();
  const localStorage = { getItem: k => store.has(k) ? store.get(k) : null, setItem: (k, v) => store.set(k, String(v)) };
  const ACT = {};
  let railDraws = 0;
  const b = page(false,{},{fetch, ACT, localStorage, S:{projects:[], route:{view:'bots', botId:'p-shop'}}, renderRail(){ railDraws++; }});
  await b.refresh();
  const rail = b.rail();
  assert.match(rail, /bt-rail-bots has-pins.*data-act="bots-open"[^>]*>.*Bots.*data-act="bots-rail-fold" aria-expanded="true" aria-controls="bt-rail-pins"/s);
  assert.match(rail, /<div class="bt-rail-pins" id="bt-rail-pins" role="group"[^>]*>.*data-bot="p-shop".*Bakery site.*>2<.*<\/div><\/div>$/s);
  assert.doesNotMatch(rail, /Thesis|Old bot/);
  const css = require("../helpers/source.js").source("apps/web/lines/bots.css");
  assert.match(css, /\.bt-rail-pins\{[^}]*border-left:[^;}]+;[^}]*max-height:[^;}]+;[^}]*overflow-y:auto/);
  assert.match(css, /\.rail-mark>\.bt-av\.bt-xs\{[^}]*width:14px;height:14px/);

  // Manual fold hides the tree, lights the Bots row when on a pinned bot, and persists.
  ACT['bots-rail-fold']();
  const folded = b.rail();
  assert.ok(railDraws >= 1);
  assert.match(folded, /bt-rail-bots has-pins"><button type="button" class="rail-row on" data-act="bots-open"/);
  assert.match(folded, /data-act="bots-rail-fold" aria-expanded="false"/);
  assert.doesNotMatch(folded, /<div class="bt-rail-pins"/);
  assert.equal(store.get('penecho-bots-rail-folded'), '1');

  // Fresh instance restores the folded state, and unfolding brings the tree back.
  const b2 = page(false,{},{fetch, ACT:{}, localStorage, S:{projects:[], route:{view:'bots', botId:'p-shop'}}});
  await b2.refresh();
  assert.doesNotMatch(b2.rail(), /<div class="bt-rail-pins"/);
  ACT['bots-rail-fold']();
  assert.match(b.rail(), /class="bt-rail-pins" id="bt-rail-pins"/);
  assert.equal(store.get('penecho-bots-rail-folded'), '0');

  assert.match(b.formHTML({id:'p-shop',name:'Bakery site',scope:{kind:'project',projectId:'shop'},pinned:true}), /name="pinned" checked/);
  assert.match(b.formHTML({id:'p-book',name:'Thesis',scope:{kind:'project',projectId:'book'}}), /Show in sidebar.*name="pinned"\s+>/s);
  assert.match(page(true).formHTML({id:'p-book',name:'Thesis',scope:{kind:'all'}}), /在左侧显示/);
});

test('bot settings and new bot render Agent as an alphabetically ordered dropdown', () => {
  const presets = [
    {id:'z', name:'Zed'},
    {id:'g10', name:'GPT-10'},
    {id:'auto-1', name:'Auto Hidden', auto:true},
    {id:'c', name:'claude'},
    {id:'g4', name:'GPT-4'},
    {id:'b', name:'Beta'},
    {id:'raw-id'}
  ];
  const b = page(false, {}, {S:{projects:[], route:{view:'bots'}, presets:{presets}}});
  const optionList = html => {
    const m = /<select[^>]*name="agent"[^>]*>([\s\S]*?)<\/select>/.exec(html);
    assert.ok(m, 'expected <select name="agent">');
    return [...m[1].matchAll(/<option value="([^"]*)"([^>]*)>([^<]*)<\/option>/g)]
      .map(([, value, attrs, label]) => ({ value, selected: /\bselected\b/.test(attrs), label }));
  };

  const settingsHTML = b.formHTML({id:'p-shop', name:'Shop', scope:{kind:'all'}, agent:'c'});
  assert.doesNotMatch(settingsHTML, /<input[^>]*type="radio"[^>]*name="agent"/);
  assert.deepEqual(optionList(settingsHTML), [
    {value:'', selected:false, label:'Auto'},
    {value:'b', selected:false, label:'Beta'},
    {value:'c', selected:true, label:'claude'},
    {value:'g4', selected:false, label:'GPT-4'},
    {value:'g10', selected:false, label:'GPT-10'},
    {value:'raw-id', selected:false, label:'raw-id'},
    {value:'z', selected:false, label:'Zed'}
  ]);

  const unknownAgentHTML = b.formHTML({id:'p-shop', name:'Shop', scope:{kind:'all'}, agent:'delta'});
  assert.deepEqual(optionList(unknownAgentHTML).map(o => [o.value, o.selected]), [
    ['', false],
    ['b', false],
    ['c', false],
    ['delta', true],
    ['g4', false],
    ['g10', false],
    ['raw-id', false],
    ['z', false]
  ]);

  const newBotHTML = b.formHTML();
  assert.doesNotMatch(newBotHTML, /<input[^>]*type="radio"[^>]*name="agent"/);
  assert.equal(optionList(newBotHTML)[0].value, '');
  assert.equal(optionList(newBotHTML)[0].selected, true);

  const zhHTML = page(true, {}, {S:{projects:[], route:{view:'bots'}, presets:{presets}}}).formHTML();
  assert.deepEqual(optionList(zhHTML).map(o => o.label), ['自动', 'Beta', 'claude', 'GPT-4', 'GPT-10', 'raw-id', 'Zed']);
});

test('a Confirm card shows what will be sent under its short title', () => {
  const b = page(), html = b.card({type:'confirm',title:'Database maintenance',detail:'Delete the production database.\n<b>all</b> backups'});
  assert.match(html, /<strong>Database maintenance<\/strong>.*<p class="bt-detail">Delete the production database\.\n&lt;b&gt;all&lt;\/b&gt; backups<\/p>.*>Do it<\/button>/s);
  assert.doesNotMatch(b.card({type:'confirm',title:'Archive Task'}), /bt-detail/);
  assert.doesNotMatch(b.card({type:'task',title:'T',detail:'x'}), /bt-detail/);
});
test('task-completion messages render as unified chat bubbles with integrated actions', async () => {
  const b = page(), bot = {id:'shop', name:'Bakery site'}, s = b.session(bot.id);
  b.merge(s, {id:'m1', seq:1, rev:0, role:'notice', at:1000, text:'Ready for review · Fix login bug',
    card:{type:'ready', projectId:'shop', line:'fix-login', work:'w1', title:'Fix login bug', state:'ready'}});
  b.merge(s, {id:'m2', seq:2, rev:0, role:'notice', at:2000, text:'Task completed · Update README',
    card:{type:'ready', projectId:'shop', line:'readme', work:'w2', title:'Update README', state:'done'}});
  b.merge(s, {id:'m3', seq:3, rev:0, role:'notice', at:3000, text:'Custom summary note',
    card:{type:'ready', projectId:'shop', line:'custom', work:'w3', title:'Ship release', state:'ready', done:'Looks good'}});

  const html = b.thread(bot);
  // No separate .bt-card boxes and no duplicated default "Ready for review · Title" bubble.
  assert.doesNotMatch(html, /class="bt-card"/);
  assert.doesNotMatch(html, /Ready for review · Fix login bug/);
  assert.doesNotMatch(html, /Task completed · Update README/);
  assert.doesNotMatch(html, /bt-primary/);
  // Three unified completion bubbles; first two grouped with bt-cont so the avatar sits on the last one.
  assert.equal((html.match(/bt-ready-bub/g) || []).length, 3);
  assert.equal((html.match(/bt-ready-m bt-cont/g) || []).length, 2);
  assert.match(html, /Ready for review.*data-bot-action="card-menu".*data-bot-action="result".*>Fix login bug<svg/s);
  assert.match(html, /Task completed.*Update README/s);
  // Custom non-default text is preserved inside the bubble, and reviewed messages show a quiet done indicator.
  assert.match(html, /Ship release.*bt-ready-note.*Custom summary note.*bt-ready-done.*Looks good/s);

  // Chinese status labels and actions
  const zh = page(true), zs = zh.session(bot.id);
  zh.merge(zs, {id:'z1', seq:1, rev:0, role:'notice', at:1000, text:'Ready for review · 修复登录',
    card:{type:'ready', projectId:'shop', line:'fix-login', work:'w1', title:'修复登录', state:'ready'}});
  zh.merge(zs, {id:'z2', seq:2, rev:0, role:'notice', at:2000, text:'Task completed · 更新文档',
    card:{type:'ready', projectId:'shop', line:'readme', work:'w2', title:'更新文档', state:'done'}});
  const zhHtml = zh.thread(bot);
  assert.match(zhHtml, /待查看.*更多操作.*打开结果.*修复登录/s);
  assert.match(zhHtml, /任务已完成.*更新文档/s);

  // Clicking Looks good and Open result still invokes review and navigation via cardAction
  const calls = [];
  const interactive = page(false, {}, {
    S:{cur:'shop', projects:[{id:'shop'}], route:{view:'bots'}},
    loadState:async () => {},
    project:() => ({id:'shop'}),
    allLines:() => [{id:'line-1', slug:'fix-login'}],
    act:async (line, verb, body) => { calls.push({verb, line:line.id, body}); },
    go:route => { calls.push({go:route}); },
    refreshAfterChange(){},
  });
  interactive.session('shop').messages.set('m1', {
    id:'m1', text:'Ready for review · Fix login bug',
    card:{type:'ready', projectId:'shop', line:'fix-login', work:'w1', title:'Fix login bug', state:'ready'}
  });
  const el = {closest:() => ({dataset:{message:'m1'}})};
  await interactive.cardAction('shop', el, 'result', 'Open result');
  await interactive.cardAction('shop', el, 'review', 'Looks good');
  await interactive.cardAction('shop', el, 'result', 'Open result');
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [
    {go:{view:'line', line:'line-1', step:'w1'}},
    {verb:'review', line:'line-1', body:{step:'w1', reviewed:true}},
    {go:{view:'line', line:'line-1', step:'w1'}},
  ]);
  assert.equal(interactive.session('shop').messages.get('m1').card.done, 'Looks good');
});
test('switching bots focuses the composer immediately and a refresh leaves focus alone', async () => {
  const route = {view:'bots',botId:'p-shop'};
  let focused = 0;
  const log = {scrollHeight:100,clientHeight:100,scrollTop:0};
  const chat = {dataset:{},contains:()=>false,querySelector:selector=>
    selector==='.bt-msgs' ? (chat.innerHTML ? log : null) : selector==='textarea' ? {focus(){focused++;}} : null};
  const document = {addEventListener(){},querySelector:selector=>selector==='.bt-bots .bt-chat' ? chat : null};
  const b = page(false,{}, {document,S:{projects:[],route},project:()=>null});
  await b.refresh();
  assert.equal(focused,1);
  route.botId = 'p-book';
  b.mount();
  assert.equal(focused,2);
  await b.refresh();
  assert.equal(focused,2);
});
test('bot composer offers multiple attachments and shows sent filenames safely',async () => {
  const b = page(false,{}, {ic:name=>`<svg data-icon="${name}"></svg>`}), bot = {id:'canvases',name:'Canvas',scope:{kind:'canvases'}};
  b.merge(b.session(bot.id),{id:'1',seq:1,at:1,role:'user',text:'',attachments:['<note>.txt']});
  const html = b.chat(bot);
  assert.match(html,/type="file" multiple/);
  assert.match(html,/class="bt-attach"[^>]*aria-label="Add images or files"[^>]*><svg data-icon="clip"><\/svg><\/button>/);
  assert.match(html,/class="bt-send"[^>]*aria-label="Send"[^>]*><svg [^>]*><path [^>]*><\/svg><\/button>/);
  assert.match(html,/&lt;note&gt;.txt/);
  assert.doesNotMatch(b.chat({...bot,archivedAt:1}),/type="file"/);
});
test('bot chat renders image previews in message list and draw-on-canvas edit in composer',async () => {
  let blobN = 0;
  const revoked = [];
  const fakeURL = {
    createObjectURL: () => `blob:test-${++blobN}`,
    revokeObjectURL: u => revoked.push(u),
  };
  const b = page(false, {}, {
    URL:fakeURL,
    S:{projects:[{id:'shop',name:'Shop'}], route:{view:'bots',botId:'p-shop'}},
    project:id => ({id:id || 'shop',name:'Shop'}),
    can:() => true,
    fmtSize:n => `${n} B`,
    FILE_ICON:() => 'file',
  });
  await b.refresh();
  const bot = {id:'p-shop',name:'Bakery site',scope:{kind:'project',projectId:'shop'}};
  b.merge(b.session(bot.id),{
    id:'m-pic',seq:1,at:1,role:'user',text:'check this',
    attachments:['shot.png','spec.txt'],
    files:[
      {id:'11111111-1111-1111-1111-111111111111.png',name:'shot.png',image:true,mime:'image/png'},
      {id:'22222222-2222-2222-2222-222222222222.txt',name:'spec.txt',image:false,mime:'application/octet-stream'},
    ],
  });
  b.addAttachments(bot.id, [{name:'draft.png',type:'image/png',size:42}]);
  const html = b.chat(bot);
  assert.match(html, /bt-msg-pic" src="\/api\/lines\/bots\/p-shop\/files\/11111111-1111-1111-1111-111111111111\.png"/);
  assert.match(html, /spec\.txt/);
  assert.match(html, /class="cmp-file-pic" data-bot-action="preview-file"/);
  assert.match(html, /class="cmp-file-edit" data-bot-action="edit-file"[^>]*>.*Click to draw on it/s);
  const item = b.session(bot.id).files[0];
  item.source = 'files/_incoming/drawing-1.penecho.json';
  item.projectId = 'shop';
  const updated = b.onDrawingPreview({
    project:'shop',
    source:item.source,
    picture:'files/_incoming/drawing-1.png',
    blob:new Blob(['edited'],{type:'image/png'}),
    mtime:1234,
  });
  assert.equal(updated, true);
  assert.equal(item.sourceWasSaved, true);
  assert.equal(item.url, 'blob:test-2');
  assert.deepEqual(revoked, ['blob:test-1']);
});
test('a Task reporting back shows its result, files, questions and next steps, and each button acts on that Task', async () => {
  const sent = [], opened = [], box = {value:'',focus(){ this.focused = true; }};
  const line = {slug:'plan',id:'plan',questions:[{id:'q1',text:'Which colour?',options:['Blue','Red']},{id:'q2',text:'Ship today?',options:['Yes','No']}],questionRev:'r1'};
  const b = page(false,{},{
    S:{projects:[{id:'shop',name:'Shop'}], route:{view:'bots',botId:'p-shop'}},
    project:id => ({id:id || 'shop',name:'Shop'}), FILE_ICON:() => 'file',
    loadState:async()=>{}, allLines:()=>[line], openQuestions:l=>l.questions, checkAnswerOk(){}, refreshAfterChange(){},
    act:async (l,verb,body)=>{ sent.push({verb,body}); },
    openLightbox:(p,path)=>opened.push([p.id,path]),
  });
  await b.refresh();
  const bot = {id:'p-shop',name:'Bakery site',scope:{kind:'project',projectId:'shop'},startedAt:1};
  const s = b.session(bot.id);
  b.merge(s,{id:'done',seq:1,at:1,role:'notice',text:'The pages are **designed**; nothing is built yet.',
    card:{type:'ready',projectId:'shop',line:'plan',work:'work-1',title:'Bots pages and plan',state:'done',
      links:[{label:'Bots page designs',path:'files/plan/bots-pages.html'},{label:'Spec',url:'https://example.com/spec'}],
      asks:['Who pays for offline answers?']}});
  b.merge(s,{id:'next',seq:2,at:2,role:'notice',text:'Built.',
    card:{type:'ready',projectId:'shop',line:'plan',work:'work-2',title:'Stage 1',state:'done',
      next:[{label:'Build stage 2',ask:'Build stage 2 of the plan.'},{label:'Change it',ask:'Here is what I want changed:'}]}});
  b.merge(s,{id:'asks',seq:3,at:3,role:'notice',text:'Which colour?',
    card:{type:'needs',projectId:'shop',line:'plan',work:'work-3',title:'Menu page',state:'waiting',options:['Blue','Red'],
      questions:[{text:'Which colour?',options:['Blue','Red']},{text:'Ship today?',options:['Yes','No']}]}});
  const html = b.thread(bot);
  const part = id => html.split('<div class="bt-bub bt-ready-bub').find(x => x.includes('data-message="'+id+'"'));
  // A finished Task that asks something is shown as waiting, never as completed.
  assert.match(part('done'), /bt-ready-wants/);
  assert.match(part('done'), /Needs your reply/);
  assert.doesNotMatch(part('done'), /Task completed/);
  assert.match(part('done'), /<strong>designed<\/strong>/);
  assert.match(part('done'), /data-bot-action="file"[^>]*data-value="files\/plan\/bots-pages\.html"/);
  assert.match(part('done'), /href="https:\/\/example\.com\/spec" target="_blank" rel="noopener"/);
  assert.match(part('done'), /<li>Who pays for offline answers\?<\/li>/);
  assert.match(part('next'), /Task completed/);
  assert.match(part('next'), /class="bt-next-link"/);
  assert.match(part('next'), /data-bot-action="next" data-q="0"[^>]*>Build stage 2<\/button>/);
  assert.match(part('asks'), /Menu page/);
  assert.equal(part('asks').match(/Which colour\?/g).length, 1);
  assert.match(part('asks'), /data-bot-action="answer" data-q="1" data-value="Yes"/);
  assert.doesNotMatch(part('asks'), /Looks good/);

  const el = (message,q) => ({dataset:{q:String(q)},closest:sel => sel === '[data-message]' ? {dataset:{message}} : {querySelector:()=>box}});
  await b.cardAction(bot.id,el('done',0),'file','files/plan/bots-pages.html');
  assert.equal(JSON.stringify(opened),JSON.stringify([['shop','files/plan/bots-pages.html']]));
  await b.cardAction(bot.id,el('asks',1),'answer','Yes');
  assert.equal(JSON.stringify(sent.at(-1)),JSON.stringify({verb:'answer',body:{question:'q2',questionRev:'r1',answer:'Yes'}}));
  assert.equal(s.messages.get('asks').card.done,undefined);
  assert.match(b.thread(bot), /data-bot-action="answer" data-q="0" data-value="Blue"/);
  await b.cardAction(bot.id,el('asks',0),'answer','Blue');
  assert.equal(s.messages.get('asks').card.done,'Blue');
  // Words the person still has to finish go to the message box; a whole next step goes to the Task.
  await b.cardAction(bot.id,el('next',1),'next','Change it');
  assert.equal(box.value,'Here is what I want changed: ');
  assert.equal(sent.length,2);
  await b.cardAction(bot.id,el('next',0),'next','Build stage 2');
  assert.equal(JSON.stringify(sent.at(-1)),JSON.stringify({verb:'feedback',body:{text:'Build stage 2 of the plan.',attachments:[]}}));
  assert.equal(s.messages.get('next').card.done,'Build stage 2');
});
test('questions an agent asked together are kept on the card and sent together, past the server check', async () => {
  const { Service } = require('../../modules/lines/service.js');
  const asking = {id:'req',step:'w',launchId:'launch',questions:[
    {id:'q1',text:'Which colour?',options:['Blue','Red'],optionValues:['blue','red']},{id:'q2',text:'Ship today?',options:['Yes','No']}]};
  const sent = [];
  const b = page(false,{},{
    S:{projects:[{id:'shop',name:'Shop'}], route:{view:'bots',botId:'p-shop'}},
    project:()=>({id:'shop',name:'Shop'}),loadState:async()=>{},allLines:()=>[{slug:'menu',stations:[{id:'w',asking}]}],
    // The server's own check of a request's answers: it refuses one answer for two questions.
    act:async (line,verb,body)=>{ sent.push(body); return [...Service.prototype.extractMultiAnswers.call({},asking.questions,body).values()]; },
    checkAnswerOk(){},refreshAfterChange(){},openQuestions:()=>[]
  });
  await b.refresh();
  const bot = {id:'p-shop',name:'Shop',scope:{kind:'project',projectId:'shop'},startedAt:1}, s = b.session(bot.id);
  b.merge(s,{id:'m',seq:1,at:1,role:'notice',text:'Which colour?',card:{type:'needs',projectId:'shop',line:'menu',work:'w',requestId:'req',title:'Menu',state:'waiting',
    questions:[{text:'Which colour?',options:['Blue','Red']},{text:'Ship today?',options:['Yes','No']}]}});
  const el = q => ({dataset:{q:String(q)},closest:()=>({dataset:{message:'m'}})});
  await b.cardAction(bot.id,el(0),'answer','Red');
  assert.equal(sent.length,0);
  assert.match(b.thread(bot),/class="bt-btn bt-sm bt-picked" data-bot-action="answer" data-q="0" data-value="Red"/);
  // A pick can be changed before the last question is answered.
  await b.cardAction(bot.id,el(0),'answer','Blue');
  assert.equal(sent.length,0);
  await b.cardAction(bot.id,el(1),'answer','No');
  assert.equal(sent.length,1);
  assert.equal(JSON.stringify(sent[0]),JSON.stringify({requestId:'req',launchId:'launch',stepId:'w',question:'q1',answer:'blue',answers:{q1:'blue',q2:'No'}}));
  const card = s.messages.get('m').card;
  assert.equal(card.questions.map(q=>q.done).join(),'Blue,No');
  assert.equal(card.done,'Answered');
  // A card from a request that is no longer the live one sends nothing.
  b.merge(s,{id:'old',seq:2,at:2,role:'notice',text:'Which colour?',card:{type:'needs',projectId:'shop',line:'menu',work:'w',requestId:'earlier',title:'Menu',state:'waiting',
    questions:[{text:'Which colour?',options:['Blue','Red']}]}});
  await assert.rejects(b.cardAction(bot.id,{dataset:{q:'0'},closest:()=>({dataset:{message:'old'}})},'answer','Blue'),/Open the task/);
  assert.equal(sent.length,1);
});
test('a card with more than four questions opens to all of them', async () => {
  const b = page(false,{},{S:{projects:[{id:'shop',name:'Shop'}], route:{view:'bots',botId:'p-shop'}},project:()=>({id:'shop',name:'Shop'})});
  await b.refresh();
  const bot = {id:'p-shop',name:'Shop',scope:{kind:'project',projectId:'shop'},startedAt:1}, s = b.session(bot.id);
  b.merge(s,{id:'m',seq:1,at:1,role:'notice',text:'Q1?',card:{type:'needs',projectId:'shop',line:'menu',work:'w',title:'Menu',state:'waiting',more:2,
    questions:Array.from({length:5},(_,i)=>({text:'Q'+(i+1)+'?',options:['Yes','No']}))}});
  b.merge(s,{id:'a',seq:2,at:2,role:'notice',text:'Done.',card:{type:'ready',projectId:'shop',line:'menu',work:'w',title:'Plan',state:'done',asks:['A1','A2','A3','A4','A5','A6']}});
  let html = b.thread(bot);
  assert.doesNotMatch(html,/Q5\?/);
  assert.match(html,/data-bot-action="more"[^>]*>All 7 questions<\/button>/);
  assert.doesNotMatch(html,/<li>A5<\/li>/);
  assert.match(html,/data-bot-action="more"[^>]*>All 6 questions<\/button>/);
  try { await b.cardAction(bot.id,{dataset:{q:'0'},closest:()=>({dataset:{message:'m'}})},'more',''); } catch { /* No page to paint in this test. */ }
  try { await b.cardAction(bot.id,{dataset:{q:'0'},closest:()=>({dataset:{message:'a'}})},'more',''); } catch { /* No page to paint in this test. */ }
  html = b.thread(bot);
  assert.match(html,/Q5\?[\s\S]*data-bot-action="answer" data-q="4" data-value="Yes"/);
  assert.match(html,/data-bot-action="open"[^>]*>2 more in the task<\/button>/);
  assert.match(html,/<li>A6<\/li>/);
  assert.doesNotMatch(html,/data-bot-action="more"/);
});
test('hosted Bot settings distinguishes pure Cloud vs local-cloud synced bots and hides local models on pure Cloud', async () => {
  const computers = [{
    id:'mac1', name:'Studio Mac', open:true, projects:['sync-app'],
    agents:[{id:'claude', name:'Claude Code', ready:true}],
    presets:[{id:'p-claude', name:'Claude Code · opus', agent:'claude'}]
  }];
  const projects = [
    {id:'demo', name:'Timeline app (Demo)', synced:false},
    {id:'sync-app', name:'PenEcho', synced:true}
  ];
  const bots = [
    {id:'c-demo', name:'Demo Bot', origin:'cloud', scope:{kind:'project', projectId:'demo'}, agent:''},
    {id:'c-sync', name:'Synced Cloud Bot', origin:'cloud', scope:{kind:'project', projectId:'sync-app'}, agent:'p-claude'},
    {id:'p-mac', name:'Mac Bot', origin:'computer', scope:{kind:'project', projectId:'sync-app'}, agent:'p-claude', computer:{id:'mac1', name:'Studio Mac', online:true}}
  ];
  const b = page(false, {}, {
    HOSTED:{ computers },
    S:{ projects, route:{view:'bots'} },
    hostedBots:async () => Response.json({ bots, limits:{}, computers })
  });
  await b.refresh();

  // Pure cloud bot: shows Cloud origin badge, NEVER shows local models.
  const pureCloudHTML = b.formHTML(bots[0]);
  assert.match(pureCloudHTML, /PenEcho Cloud/);
  assert.match(pureCloudHTML, /Cloud bot — chats and tasks run on PenEcho Cloud/);
  assert.doesNotMatch(pureCloudHTML, /Claude Code · opus/);

  // Cloud bot scoped to a local-cloud synced project: offers local models and explains tasks go to Local.
  const syncedProjectHTML = b.formHTML(bots[1]);
  assert.match(syncedProjectHTML, /Synced project → Local \(Studio Mac\)/);
  assert.match(syncedProjectHTML, /Claude Code · opus/);
  assert.match(syncedProjectHTML, /value="p-claude" checked/);
  assert.match(syncedProjectHTML, /sent to Studio Mac \(Local\)/);

  // Synced computer bot: shows Local-Cloud synced badge, local model selected, and local-only sync notice (no editable toggle on Cloud).
  const macBotHTML = b.formHTML(bots[2]);
  assert.match(macBotHTML, /Local–Cloud synced · Studio Mac/);
  assert.match(macBotHTML, /Claude Code · opus/);
  assert.match(macBotHTML, /Messages and tasks run locally on Studio Mac/);
  assert.doesNotMatch(macBotHTML, /name="sync"/);
  assert.match(macBotHTML, /data-bot-sync-local-only/);
  assert.match(macBotHTML, /Local only/);

  // Task card held for local shows Local pill and computer/model metadata.
  const localCardHTML = b.card({type:'task', state:'held', target:'local', title:'Fix pills', computer:'Studio Mac', model:'Claude Code · opus'});
  assert.match(localCardHTML, /bt-pill bt-local">Local</);
  assert.match(localCardHTML, /Studio Mac · Claude Code · opus/);
});

test('floating project chat button is removed while Canvas side panel remains', async () => {
  const css = require("../helpers/source.js").source("apps/web/lines/bots.css");
  assert.doesNotMatch(css, /\.bt-fab\b/);
  assert.doesNotMatch(css, /\.bt-dock\b/);
  assert.match(css, /\.bt-tab\b/);
  assert.match(css, /\.bt-side\b/);

  function makeDom() {
    let bodyDock = null, stageDock = null;
    const listeners = {};
    const makeEl = tag => ({
      tagName: tag.toUpperCase(),
      id: '',
      className: '',
      dataset: {},
      innerHTML: '',
      removed: false,
      remove() {
        this.removed = true;
        if (bodyDock === this) bodyDock = null;
        if (stageDock === this) stageDock = null;
      },
    });
    const stage = {
      append(el) { stageDock = el; },
      get dock() { return stageDock; },
    };
    const body = {
      append(el) { bodyDock = el; },
      get dock() { return bodyDock; },
    };
    const document = {
      body,
      addEventListener(type, fn) { (listeners[type] ||= []).push(fn); },
      createElement: makeEl,
      querySelector(sel) {
        if (sel === '#canvasStage') return stage;
        if (sel === '#bt-dock') return stageDock || bodyDock;
        return null;
      },
      querySelectorAll: () => [],
    };
    return { document, body, stage, listeners };
  }

  // Local project view: chrome() / mount() never mounts a floating button on document.body.
  const localDom = makeDom();
  const localProject = { id:'shop', name:'Bakery site' };
  const localBots = page(false, {}, {
    document: localDom.document,
    S: { projects:[localProject], route:{ view:'home' } },
    project: id => (!id || id === 'shop') ? localProject : null,
  });
  localBots.mount();
  assert.equal(localDom.body.dock, null, 'local project view must not render floating button');
  assert.equal(localDom.stage.dock, null, 'canvas dock stays absent outside Canvas');

  // Canvas view: canvasPanel() still mounts .bt-tab inside #canvasStage and toggles to .bt-side.
  localBots.canvasPanel('shop');
  assert.equal(localDom.body.dock, null);
  assert.ok(localDom.stage.dock, 'canvas view mounts tab inside #canvasStage');
  assert.equal(localDom.stage.dock.className, 'bt-tab');
  assert.equal(localDom.stage.dock.dataset.bot, 'p-shop');

  for (const fn of localDom.listeners.click || []) {
    fn({ target: { closest: sel => sel === '[data-bot-action]' ? { dataset:{ botAction:'dock', value:'p-shop' }, closest: () => null } : null } });
  }
  assert.equal(localDom.stage.dock.className, 'bt-side');
  assert.equal(localDom.stage.dock.dataset.open, 'p-shop');

  localBots.canvasPanel('');
  assert.equal(localDom.stage.dock, null, 'leaving Canvas removes the side panel');
  assert.equal(localDom.body.dock, null, 'leaving Canvas does not recreate a floating button');

  // Hosted / cloud project view: never mounts a floating button on document.body, but Canvas tab still works.
  const hostedDom = makeDom();
  const hostedProject = { id:'demo', name:'Demo' };
  const hostedBotsList = [{ id:'c-all', name:'Cloud Bot', origin:'cloud', scope:{ kind:'all' }, startedAt:1 }];
  const hostedBots = page(false, {}, {
    HOSTED: {},
    hostedBots: async () => Response.json({ bots: hostedBotsList, limits:{} }),
    document: hostedDom.document,
    S: { projects:[hostedProject], route:{ view:'home' } },
    project: id => (!id || id === 'demo') ? hostedProject : null,
  });
  await hostedBots.refresh();
  hostedBots.mount();
  assert.equal(hostedDom.body.dock, null, 'hosted project view must not render floating button');
  assert.equal(hostedDom.stage.dock, null);

  hostedBots.canvasPanel('demo');
  assert.equal(hostedDom.body.dock, null);
  assert.ok(hostedDom.stage.dock, 'hosted Canvas view mounts tab inside #canvasStage');
  assert.equal(hostedDom.stage.dock.className, 'bt-tab');
  assert.equal(hostedDom.stage.dock.dataset.bot, 'c-all');
});

test('per-request progress distinguishes queued, reading, preparing, running, interrupted, and keeps Chat Stop separate from Task Stop', async () => {
  const stopCalls = [];
  const fetchMock = async (url, init = {}) => {
    if (url.endsWith('/stop')) {
      stopCalls.push(JSON.parse(init.body || '{}'));
      return Response.json({ ok:true, stopped:true });
    }
    return require('../helpers/fake-bots-api.js')()(url, init);
  };
  const b = page(false, {}, {
    fetch:fetchMock,
    project:() => ({ id:'shop', name:'Shop' }),
    S:{ projects:[{ id:'shop', name:'Shop' }], route:{ view:'bots', botId:'p-shop' } },
  });
  await b.refresh();
  const bot = { id:'p-shop', name:'Bakery site', scope:{ kind:'project', projectId:'shop' }, startedAt:1 };
  const s = b.session(bot.id);
  s.turns.push(
    { id:'req-1', text:'deploy cloud', words:'', phase:'reading', tool:'task', final:false },
    { id:'req-2', text:'remove this button', words:'', phase:'queued', tool:'', final:false },
    { id:'req-3', text:'broken run', words:'', phase:'', error:'Provider failed', errorCode:'BOT_PROVIDER_ERROR', final:true },
  );
  const html = b.thread(bot);
  assert.match(html, /data-request="req-1".*bt-pill bt-run">Reading · task<\/span>.*data-bot-action="stop-turn" data-value="req-1"[^>]*>Stop reply<\/button>/s);
  assert.match(html, /data-request="req-2".*bt-pill bt-you">Queued<\/span>.*data-bot-action="stop-turn" data-value="req-2"[^>]*>Cancel<\/button>/s);
  assert.match(html, /data-request="req-3".*bt-pill bt-you">Interrupted<\/span>.*Provider failed/s);
  // Composer still has only attach + send buttons (no extra composer buttons).
  const chatHtml = b.chat(bot);
  assert.equal((chatHtml.match(/class="bt-comp-bar"[\s\S]*?<\/div><\/div>/)[0].match(/<button/g) || []).length, 2);

  // Clicking Chat Stop/Cancel calls POST /api/lines/bots/:id/stop with requestId (distinct from Task card Stop).
  await b.click({ dataset:{ botAction:'stop-turn', value:'req-2' }, closest:() => null });
  assert.deepEqual(stopCalls, [{ requestId:'req-2' }]);

  // Chinese labels for queued / reading / preparing / interrupted.
  const zh = page(true, {}, { project:() => ({ id:'shop', name:'Shop' }) });
  const zs = zh.session(bot.id);
  zs.turns.push(
    { id:'z-1', text:'检查', words:'', phase:'preparing', tool:'task', final:false },
    { id:'z-2', text:'下一个', words:'', phase:'queued', tool:'', final:false },
  );
  const zhHtml = zh.thread(bot);
  assert.match(zhHtml, /准备中 · task/);
  assert.match(zhHtml, /排队中/);
  assert.match(zhHtml, /取消排队/);
});

test('pre-flight failure restores draft text and attached files without revoking blob URLs', async () => {
  const revoked = [], toasts = [];
  const box = { value:'', focus(){} };
  const filesBox = { innerHTML:'' };
  const msgsBox = { innerHTML:'', scrollHeight:100, clientHeight:100, scrollTop:0 };
  const chatEl = {
    dataset:{ id:'p-shop' },
    contains:() => false,
    querySelector(sel) {
      if (sel === 'textarea') return box;
      if (sel === '.bt-comp .cmp-files') return filesBox;
      if (sel === '.bt-msgs') return msgsBox;
      return null;
    },
  };
  const baseFetch = require('../helpers/fake-bots-api.js')();
  const fetchMock = async (url, init = {}) => {
    if (init.method === 'POST' && url.endsWith('/messages')) {
      return Response.json({ code:'BOT_TOOLS_UNAVAILABLE', error:'Kimi cannot enforce Bot tool isolation.' }, { status:409 });
    }
    return baseFetch(url, init);
  };
  class FakeFileReader {
    readAsDataURL() {
      this.result = 'data:image/png;base64,iVBORw0KGgo=';
      setTimeout(() => this.onload?.(), 0);
    }
  }
  const b = page(false, {}, {
    fetch:fetchMock,
    crypto:{ randomUUID:() => 'req-preflight-1' },
    FileReader:FakeFileReader,
    URL:{ createObjectURL:() => 'blob:keep-me', revokeObjectURL:u => revoked.push(u) },
    toast:msg => toasts.push(msg),
    document:{ addEventListener(){}, querySelector:sel => sel === '.bt-bots .bt-chat' ? chatEl : null, querySelectorAll:() => [] },
    S:{ projects:[{ id:'shop', name:'Shop' }], route:{ view:'bots', botId:'p-shop' } },
    project:() => ({ id:'shop', name:'Shop' }),
    can:() => false,
    fmtSize:n => `${n} B`,
    FILE_ICON:() => 'file',
  });
  await b.refresh();
  b.addAttachments('p-shop', [{ name:'button.png', type:'image/png', size:12 }]);
  await b.send('p-shop', 'remove this button');
  assert.equal(b.session('p-shop').draft, 'remove this button');
  assert.equal(box.value, 'remove this button');
  assert.equal(b.session('p-shop').files.length, 1);
  assert.equal(b.session('p-shop').files[0].file.name, 'button.png');
  assert.deepEqual(revoked, [], 'restored attachment URL must not be revoked');
  assert.match(toasts[0], /Kimi cannot enforce Bot tool isolation/);
});

test('committed card received before disconnect stays visible alongside interruption notice', async () => {
  const toasts = [];
  const baseFetch = require('../helpers/fake-bots-api.js')();
  const committedMsg = {
    id:'card-msg-1',
    seq:10,
    rev:0,
    at:1000,
    role:'bot',
    text:'',
    requestId:'req-drop-1',
    replyTo:'req-drop-1',
    card:{ type:'task', projectId:'shop', line:'menu', work:'w1', title:'Update menu', state:'running' },
  };
  const fetchMock = async (url, init = {}) => {
    if (init.method === 'POST' && url.endsWith('/messages')) {
      return new Response(new ReadableStream({
        start(c) {
          const enc = s => new TextEncoder().encode(s);
          c.enqueue(enc('event: progress\ndata: {"phase":"preparing","tool":"task","requestId":"req-drop-1"}\n\n'));
          c.enqueue(enc('event: message\ndata: ' + JSON.stringify({ requestId:'req-drop-1', message:committedMsg }) + '\n\n'));
          c.enqueue(enc('event: error\ndata: {"code":"BOT_INTERRUPTED","message":"Response interrupted after committing an action.","requestId":"req-drop-1"}\n\n'));
          c.close();
        },
      }), { headers:{ 'Content-Type':'text/event-stream' } });
    }
    return baseFetch(url, init);
  };
  const b = page(false, {}, {
    fetch:fetchMock,
    crypto:{ randomUUID:() => 'req-drop-1' },
    toast:msg => toasts.push(msg),
    project:() => ({ id:'shop', name:'Shop' }),
    S:{ projects:[{ id:'shop', name:'Shop' }], route:{ view:'bots', botId:'p-shop' } },
  });
  await b.refresh();
  await b.send('p-shop', 'update the menu');
  const s = b.session('p-shop');
  assert.ok(s.messages.has('card-msg-1'), 'committed Task card must remain in session messages');
  const html = b.thread({ id:'p-shop', name:'Bakery site', scope:{ kind:'project', projectId:'shop' }, startedAt:1 });
  assert.match(html, /Update menu/);
  assert.match(html, /Interrupted/);
  assert.match(html, /Response interrupted after committing an action\./);
});

test('pendingHTML renders text reply, option reply, approval confirm, multi-select, and collapsible header', () => {
  const items = [
    {
      key:'shop/grill-me/q:__waiting__', kind:'reply',
      projectId:'shop', projectName:'Bakery site', line:'grill-me', ref:'PE-2645', title:'Test grill me',
      work:'work-1', text:'Please send **any** test message with the complete prompt untouched.',
      options:[], values:[], multi:false, rev:'r1', at:100,
    },
    {
      key:'shop/menu/q:q1', kind:'reply',
      projectId:'shop', projectName:'Bakery site', line:'menu', ref:'PE-2646', title:'Menu colors',
      work:'work-1', text:'Which primary color should we pick?',
      options:['Blue','Red'], values:['blue','red'], multi:false, rev:'r2', at:200,
    },
    {
      key:'shop/deploy/req:req-9', kind:'confirm', confirmOf:'approval',
      projectId:'shop', projectName:'Bakery site', line:'deploy', ref:'PE-2647', title:'Install deps',
      work:'work-2', text:'Allow running shell command?',
      detail:'npm install --save-exact foo@1.2.3',
      options:['Allow','Deny'], values:['allow','deny'], multi:false, rev:'req-9', at:300,
    },
  ];
  const bot = { id:'p-shop', name:'Bakery site', scope:{ kind:'project', projectId:'shop' }, startedAt:1 };
  const b = page(false, {}, { project:() => ({ id:'shop', name:'Bakery site' }) });
  assert.equal(b.pendingHTML(bot), '');
  b.applyPending(bot.id, items);
  const html = b.pendingHTML(bot);
  assert.match(html, /Waiting for you · 3/);
  const cards = html.split('class="bt-pending-item"').slice(1);
  assert.equal(cards.length, 3);
  assert.match(cards[0], /PE-2645.*Test grill me.*<strong>any<\/strong> test message with the complete prompt untouched\./s);
  assert.match(cards[0], /data-bot-action="pending-reply"[^>]*>Reply<\/button>/);
  assert.match(cards[1], /PE-2646.*Menu colors.*Which primary color should we pick\?/s);
  assert.match(cards[1], /data-bot-action="pending-pick"[^>]*data-value="blue"[^>]*>Blue<\/button>/);
  assert.match(cards[1], /data-bot-action="pending-pick"[^>]*data-value="red"[^>]*>Red<\/button>/);
  assert.match(cards[1], /data-bot-action="pending-reply"[^>]*>Reply<\/button>/);
  assert.match(cards[2], /PE-2647.*Install deps.*Allow running shell command\?/s);
  assert.match(cards[2], /<pre class="bt-pending-detail">npm install --save-exact foo@1\.2\.3<\/pre>/);
  assert.match(cards[2], /bt-primary"[^>]*data-bot-action="pending-confirm"[^>]*data-value="allow"[^>]*>Allow<\/button>/);
  assert.match(cards[2], /bt-danger"[^>]*data-bot-action="pending-confirm"[^>]*data-value="deny"[^>]*>Deny<\/button>/);
  assert.doesNotMatch(cards[2], /<textarea|<input|pending-reply/);
  assert.doesNotMatch(html, /<textarea|<input/);

  // Multi-select reply shows only "Answer in task" / "在任务中回答", and Chinese header uses "等你处理 · N".
  const zh = page(true, {}, { project:() => ({ id:'shop', name:'Bakery site' }) });
  zh.applyPending(bot.id, [
    {
      key:'shop/multi/q:q2', kind:'reply',
      projectId:'shop', projectName:'Bakery site', line:'multi', ref:'PE-2648', title:'多选配置',
      work:'work-1', text:'选择需要启用的模块',
      options:['A','B'], values:['a','b'], multi:true, rev:'r3', at:400,
    },
  ]);
  const zhHtml = zh.pendingHTML(bot);
  assert.match(zhHtml, /等你处理 · 1/);
  assert.match(zhHtml, /data-bot-action="pending-open"[^>]*>在任务中回答<\/button>/);
  assert.doesNotMatch(zhHtml, /pending-pick|pending-reply/);

  // chat() places pendingHTML between .bt-msgs and .bt-comp.
  const chatHtml = b.chat(bot);
  assert.ok(chatHtml.indexOf('class="bt-msgs"') < chatHtml.indexOf('class="bt-pending"'));
  assert.ok(chatHtml.indexOf('class="bt-pending"') < chatHtml.indexOf('class="bt-comp"'));
});

test('reply mode posts to /pending with key (never /messages) and keeps draft on 409 STALE', async () => {
  const calls = [], toasts = [];
  const item = {
    key:'shop/grill-me/q:__waiting__', kind:'reply',
    projectId:'shop', projectName:'Bakery site', line:'grill-me', ref:'PE-2645', title:'Test grill me',
    work:'work-1', text:'请发送一条任意内容的测试消息，这里超过四十个字符用来验证输入框上方回复条的前四十字截断逻辑。',
    options:[], values:[], multi:false, rev:'r1', at:100,
  };
  let nextStatus = 200;
  let serverItems = [item];
  const baseFetch = require('../helpers/fake-bots-api.js')();
  const fetchMock = async (url, init = {}) => {
    calls.push({ url, method:init.method || 'GET', body:init.body ? JSON.parse(init.body) : null });
    if (url.endsWith('/pending')) {
      if ((init.method || 'GET') === 'GET') return Response.json({ items:serverItems, partial:false });
      if (nextStatus === 409) {
        serverItems = [];
        return Response.json({ code:'STALE', message:'Item changed', items:serverItems }, { status:409 });
      }
      serverItems = [];
      return Response.json({ ok:true, items:serverItems });
    }
    if (url.endsWith('/messages') && init.method === 'POST') {
      throw new Error('Must never POST /messages in reply mode');
    }
    return baseFetch(url, init);
  };
  const box = { value:'', focus(){ this.focused = true; } };
  const chatEl = {
    dataset:{ id:'p-shop' },
    contains:() => false,
    querySelector(sel) {
      if (sel === 'textarea') return box;
      if (sel === '.bt-msgs') return { innerHTML:'', scrollHeight:100, clientHeight:100, scrollTop:0 };
      if (sel === '.bt-pending-slot') return { innerHTML:'' };
      if (sel === '.bt-reply-slot') return { innerHTML:'' };
      return null;
    },
  };
  const b = page(true, {}, {
    fetch:fetchMock,
    toast:msg => toasts.push(msg),
    document:{ addEventListener(){}, querySelector:sel => sel === '.bt-bots .bt-chat' ? chatEl : null, querySelectorAll:() => [] },
    project:() => ({ id:'shop', name:'Bakery site' }),
    S:{ projects:[{ id:'shop', name:'Bakery site' }], route:{ view:'bots', botId:'p-shop' } },
  });
  await b.refresh();
  b.applyPending('p-shop', [item]);

  // Enter reply mode via click.
  await b.click({ dataset:{ botAction:'pending-reply', key:item.key, value:item.key }, closest:() => null });
  assert.equal(b.session('p-shop').replyTo, item.key);
  assert.equal(box.focused, true);
  const bot = { id:'p-shop', name:'Bakery site', scope:{ kind:'project', projectId:'shop' }, startedAt:1 };
  const chatHtml = b.chat(bot);
  assert.match(chatHtml, /class="bt-reply-to"[^>]*>.*回复 PE-2645 · 请发送一条任意内容的测试消息.*data-bot-action="pending-reply-cancel"/s);
  assert.doesNotMatch(chatHtml, /bt-reply-text[^>]*>[^<]*…/);

  // Send reply -> POST /pending, never POST /messages.
  calls.length = 0;
  box.value = '这是我的回复';
  b.session('p-shop').draft = '这是我的回复';
  await b.send('p-shop', '这是我的回复');
  const postCall = calls.find(c => c.method === 'POST' && c.url.endsWith('/pending'));
  assert.ok(postCall, 'expected POST /pending');
  assert.deepEqual(postCall.body, { key:item.key, kind:'reply', text:'这是我的回复', rev:item.rev, work:item.work });
  assert.equal(calls.some(c => c.method === 'POST' && c.url.endsWith('/messages')), false);
  assert.equal(b.session('p-shop').replyTo, '');
  assert.equal(b.session('p-shop').draft, '');
  assert.equal(box.value, '');
  assert.equal(b.pendingHTML(bot), '');

  // 409 STALE -> notice + reload, draft kept.
  nextStatus = 409;
  serverItems = [item];
  b.applyPending('p-shop', [item]);
  b.session('p-shop').replyTo = item.key;
  b.session('p-shop').draft = '保留的草稿';
  box.value = '保留的草稿';
  calls.length = 0;
  await b.send('p-shop', '保留的草稿');
  assert.match(toasts.at(-1) || '', /变化/);
  assert.equal(b.session('p-shop').draft, '保留的草稿');
  assert.equal(box.value, '保留的草稿');
  assert.equal(b.pendingHTML(bot), '');
});

test('removing a key from pending clears the item, marks history cards as Handled, and renders handled user bubbles', async () => {
  const bot = { id:'p-shop', name:'Bakery site', scope:{ kind:'project', projectId:'shop' }, startedAt:1 };
  const b = page(true, {}, { project:() => ({ id:'shop', name:'Bakery site' }) });
  const s = b.session(bot.id);
  const key1 = 'shop/menu/q:q1';
  const key2 = 'shop/deploy/req:req-2';
  b.merge(s, {
    id:'m-needs', seq:1, rev:0, at:100, role:'notice', text:'Which color?',
    card:{ type:'needs', key:key1, projectId:'shop', line:'menu', work:'w1', title:'Menu', state:'waiting',
      questions:[{ text:'Which color?', options:['Blue','Red'] }] },
  });
  b.merge(s, {
    id:'m-approval', seq:2, rev:0, at:200, role:'notice', text:'Allow command?',
    card:{ type:'needs', key:key2, projectId:'shop', line:'deploy', work:'w2', title:'Deploy', options:['Allow','Deny'] },
  });
  b.merge(s, {
    id:'m-handled', seq:3, rev:0, at:300, role:'user', text:'Blue',
    card:{ type:'handled', key:key1, projectId:'shop', line:'menu', title:'Menu', ref:'PE-2646' },
  });

  // While both keys are pending, history cards keep their action buttons.
  b.applyPending(bot.id, [
    { key:key1, kind:'reply', projectId:'shop', line:'menu', ref:'PE-2646', title:'Menu', work:'w1', text:'Which color?', options:['Blue','Red'], values:['blue','red'], multi:false, at:100 },
    { key:key2, kind:'confirm', confirmOf:'approval', projectId:'shop', line:'deploy', ref:'PE-2647', title:'Deploy', work:'w2', text:'Allow?', options:['Allow','Deny'], values:['allow','deny'], multi:false, at:200 },
  ]);
  let html = b.thread(bot);
  assert.match(html, /data-message="m-needs"[\s\S]*data-bot-action="answer"/);
  assert.match(html, /data-message="m-approval"[\s\S]*data-bot-action="answer"/);
  assert.match(html, /class="bt-m bt-me"><div class="bt-bub words md-words"><div class="bt-handled-ref">→ PE-2646<\/div><p[^>]*>Blue<\/p><\/div><\/div>/);

  // When pending returns a list without key1 and key2, items disappear and history cards show 已处理 without buttons.
  b.applyPending(bot.id, []);
  assert.equal(b.pendingHTML(bot), '');
  html = b.thread(bot);
  const needsPart = html.split('data-message="m-needs"')[1].split('data-message="m-approval"')[0];
  assert.match(needsPart, /已处理/);
  assert.doesNotMatch(needsPart, /data-bot-action="answer"/);
  const approvalPart = html.split('data-message="m-approval"')[1].split('class="bt-m bt-me"')[0];
  assert.match(approvalPart, /已处理/);
  assert.doesNotMatch(approvalPart, /<button/);
});

test('grouped reply picks wait until all group items are answered, and confirm sends value', async () => {
  const posts = [];
  const items = [
    { key:'shop/menu/req:w1:r1:q1', kind:'reply', group:'req:w1:r1', projectId:'shop', line:'menu', ref:'PE-1', title:'Menu', work:'w1', rev:'r1', text:'Color?', options:['Blue','Red'], values:['blue','red'], multi:false, at:1 },
    { key:'shop/menu/req:w1:r1:q2', kind:'reply', group:'req:w1:r1', projectId:'shop', line:'menu', ref:'PE-1', title:'Menu', work:'w1', rev:'r1', text:'Size?', options:['S','L'], values:['s','l'], multi:false, at:2 },
    { key:'shop/menu/step:work-2', kind:'confirm', confirmOf:'grill', projectId:'shop', line:'menu', ref:'PE-2', title:'Plan', work:'work-2', rev:'work-2', text:'Ready to build?', options:['Go ahead'], values:['approve'], multi:false, at:3 },
  ];
  const baseFetch = require('../helpers/fake-bots-api.js')();
  const fetchMock = async (url, init = {}) => {
    if (url.endsWith('/pending') && init.method === 'POST') {
      const body = JSON.parse(init.body);
      posts.push(body);
      return Response.json({ ok:true, items:body.kind === 'confirm' ? [] : [items[2]], partial:false });
    }
    return baseFetch(url, init);
  };
  const b = page(false, {}, {
    fetch:fetchMock,
    project:() => ({ id:'shop', name:'Shop' }),
    S:{ projects:[{ id:'shop', name:'Shop' }], route:{ view:'bots', botId:'p-shop' } },
  });
  await b.refresh();
  b.applyPending('p-shop', items);

  // Pick first question in group -> no POST yet, button marked picked.
  await b.click({ dataset:{ botAction:'pending-pick', key:items[0].key, value:'blue' }, closest:() => null });
  assert.equal(posts.length, 0);
  assert.match(b.pendingHTML({ id:'p-shop' }), /bt-picked"[^>]*data-bot-action="pending-pick"[^>]*data-key="shop\/menu\/req:w1:r1:q1"[^>]*data-value="blue"/);

  // Pick second question in group -> sends both answers together with rev and work.
  await b.click({ dataset:{ botAction:'pending-pick', key:items[1].key, value:'l' }, closest:() => null });
  assert.equal(posts.length, 1);
  assert.deepEqual(posts[0], { key:items[1].key, kind:'reply', answers:{ q1:'blue', q2:'l' }, rev:'r1', work:'w1' });

  // Click confirm button -> sends { key, kind:'confirm', value, rev, work }.
  await b.click({ dataset:{ botAction:'pending-confirm', key:items[2].key, value:'approve' }, closest:() => null });
  assert.equal(posts.length, 2);
  assert.deepEqual(posts[1], { key:items[2].key, kind:'confirm', value:'approve', rev:'work-2', work:'work-2' });
});

test('Finding 1: every POST /pending sends the item rev and work, preserving the reply snapshot across updates', async () => {
  const posts = [];
  const baseFetch = require('../helpers/fake-bots-api.js')();
  const fetchMock = async (url, init = {}) => {
    if (url.endsWith('/pending') && init.method === 'POST') {
      const body = JSON.parse(init.body);
      posts.push(body);
      return Response.json({ ok:true, items:[], partial:false });
    }
    return baseFetch(url, init);
  };
  const b = page(false, {}, {
    fetch:fetchMock,
    project:() => ({ id:'shop', name:'Shop' }),
    S:{ projects:[{ id:'shop', name:'Shop' }], route:{ view:'bots', botId:'p-shop' } },
  });
  await b.refresh();

  const textItemOld = {
    key:'shop/grill/q:__waiting__', kind:'reply', projectId:'shop', line:'grill', ref:'PE-10', title:'Grill',
    work:'work-1', rev:'rev-old', text:'First question?', options:[], values:[], multi:false, at:1,
  };
  const textItemNew = {
    ...textItemOld, work:'work-2', rev:'rev-new', text:'Different second question?', at:2,
  };
  const optItem = {
    key:'shop/menu/q:q1', kind:'reply', projectId:'shop', line:'menu', ref:'PE-11', title:'Menu',
    work:'work-3', rev:'rev-opt', text:'Color?', options:['Blue','Red'], values:['blue','red'], multi:false, at:3,
  };
  const confirmItem = {
    key:'shop/deploy/req:work-4:perm-1', kind:'confirm', confirmOf:'approval', projectId:'shop', line:'deploy',
    ref:'PE-12', title:'Deploy', work:'work-4', rev:'launch-4', text:'Allow command?', detail:'npm test',
    options:['Allow','Deny'], values:['allow','deny'], multi:false, at:4,
  };

  // Start replying to textItemOld, then a background refresh swaps the same key to textItemNew:
  // submit must still send rev-old / work-1 so the server can reject with 409 STALE.
  b.applyPending('p-shop', [textItemOld, optItem, confirmItem]);
  await b.click({ dataset:{ botAction:'pending-reply', key:textItemOld.key, value:textItemOld.key }, closest:() => null });
  b.applyPending('p-shop', [textItemNew, optItem, confirmItem]);
  await b.send('p-shop', 'answer for first');
  assert.deepEqual(posts[0], {
    key:textItemOld.key, kind:'reply', text:'answer for first', rev:'rev-old', work:'work-1',
  });

  // Single option click sends rev and work.
  b.applyPending('p-shop', [optItem, confirmItem]);
  await b.click({ dataset:{ botAction:'pending-pick', key:optItem.key, value:'blue' }, closest:() => null });
  assert.deepEqual(posts[1], {
    key:optItem.key, kind:'reply', answers:{ q1:'blue' }, rev:'rev-opt', work:'work-3',
  });

  // Confirm click sends rev and work.
  b.applyPending('p-shop', [confirmItem]);
  await b.click({ dataset:{ botAction:'pending-confirm', key:confirmItem.key, value:'allow' }, closest:() => null });
  assert.deepEqual(posts[2], {
    key:confirmItem.key, kind:'confirm', value:'allow', rev:'launch-4', work:'work-4',
  });
});

test('Finding 5: multi-question request history card stays pending while any child item key starts with K+":"', () => {
  const bot = { id:'p-shop', name:'Bakery site', scope:{ kind:'project', projectId:'shop' }, startedAt:1 };
  const b = page(true, {}, { project:() => ({ id:'shop', name:'Bakery site' }) });
  const s = b.session(bot.id);
  const reqCardKey = 'shop/menu/req:work-1:r1';
  const siblingPrefixKey = 'shop/menu/req:work-1:r10';
  b.merge(s, {
    id:'m-multi', seq:1, rev:0, at:100, role:'notice', text:'Two questions',
    card:{ type:'needs', key:reqCardKey, projectId:'shop', line:'menu', work:'work-1', title:'Menu', state:'waiting',
      questions:[{ text:'Color?', options:['Blue','Red'] }, { text:'Size?', options:['S','L'] }] },
  });
  b.merge(s, {
    id:'m-other', seq:2, rev:0, at:200, role:'notice', text:'Other request',
    card:{ type:'needs', key:siblingPrefixKey, projectId:'shop', line:'menu', work:'work-1', title:'Other', state:'waiting',
      questions:[{ text:'Other?', options:['Yes','No'] }] },
  });

  // Per-question items carry :<qid>, while the watcher history card uses req:<work>:<requestId>.
  b.applyPending(bot.id, [
    { key:'shop/menu/req:work-1:r1:q1', kind:'reply', group:'req:work-1:r1', projectId:'shop', line:'menu', ref:'PE-1', title:'Menu', work:'work-1', rev:'r1', text:'Color?', options:['Blue','Red'], values:['blue','red'], multi:false, at:100 },
    { key:'shop/menu/req:work-1:r1:q2', kind:'reply', group:'req:work-1:r1', projectId:'shop', line:'menu', ref:'PE-1', title:'Menu', work:'work-1', rev:'r1', text:'Size?', options:['S','L'], values:['s','l'], multi:false, at:101 },
  ], false);

  let html = b.thread(bot);
  const multiHtml = html.split('data-message="m-multi"')[1].split('data-message="m-other"')[0];
  const otherHtml = html.split('data-message="m-other"')[1];
  assert.doesNotMatch(multiHtml, /已处理|Handled/);
  assert.match(multiHtml, /data-bot-action="answer"/);
  assert.match(otherHtml, /已处理/);
  assert.doesNotMatch(otherHtml, /data-bot-action="answer"/);

  // Prefix boundary: pending r10:q1 must NOT keep r1 pending.
  b.applyPending(bot.id, [
    { key:'shop/menu/req:work-1:r10:q1', kind:'reply', group:'req:work-1:r10', projectId:'shop', line:'menu', ref:'PE-2', title:'Other', work:'work-1', rev:'r10', text:'Other?', options:['Yes','No'], values:['yes','no'], multi:false, at:200 },
  ], false);
  html = b.thread(bot);
  const multiDone = html.split('data-message="m-multi"')[1].split('data-message="m-other"')[0];
  const otherPending = html.split('data-message="m-other"')[1];
  assert.match(multiDone, /已处理/);
  assert.doesNotMatch(multiDone, /data-bot-action="answer"/);
  assert.doesNotMatch(otherPending, /已处理|Handled/);
  assert.match(otherPending, /data-bot-action="answer"/);
});

test('Finding 6: partial:true treats missing keys as unknown, keeps active reply target, marks only locally resolved keys handled, and keeps partial from POST responses', async () => {
  const itemA = {
    key:'shop/menu/q:q1', kind:'reply', projectId:'shop', line:'menu', ref:'PE-20', title:'Menu',
    work:'work-1', rev:'rev-a', text:'Question A?', options:[], values:[], multi:false, at:100,
  };
  const itemBKey = 'shop/deploy/req:work-2:r2';
  const itemC1 = {
    key:'shop/multi/req:work-3:r3:q1', kind:'reply', group:'req:work-3:r3', projectId:'shop', line:'multi',
    ref:'PE-22', title:'Multi', work:'work-3', rev:'rev-c', text:'Pick one?', options:['A','B'], values:['a','b'], multi:false, at:300,
  };
  const itemC2 = {
    key:'shop/multi/req:work-3:r3:q2', kind:'reply', group:'req:work-3:r3', projectId:'shop', line:'multi',
    ref:'PE-22', title:'Multi', work:'work-3', rev:'rev-c', text:'Pick two?', options:['X','Y'], values:['x','y'], multi:false, at:301,
  };
  const staleItem = {
    key:'shop/other/q:q9', kind:'reply', projectId:'shop', line:'other', ref:'PE-23', title:'Other',
    work:'work-4', rev:'rev-s', text:'Stale one?', options:['Go'], values:['go'], multi:false, at:400,
  };

  let postIndex = 0;
  const baseFetch = require('../helpers/fake-bots-api.js')();
  const fetchMock = async (url, init = {}) => {
    if (url.endsWith('/pending') && init.method === 'POST') {
      postIndex++;
      if (postIndex === 1) return Response.json({ ok:true, items:[itemC1, itemC2, staleItem], partial:true });
      if (postIndex === 2) return Response.json({ ok:true, items:[staleItem], partial:true });
      return Response.json({ code:'STALE', message:'Changed', items:[], partial:true }, { status:409 });
    }
    return baseFetch(url, init);
  };
  const bot = { id:'p-shop', name:'Bakery site', scope:{ kind:'project', projectId:'shop' }, startedAt:1 };
  const b = page(true, {}, {
    fetch:fetchMock,
    toast:() => {},
    project:() => ({ id:'shop', name:'Bakery site' }),
    S:{ projects:[{ id:'shop', name:'Bakery site' }], route:{ view:'bots', botId:'p-shop' } },
  });
  await b.refresh();
  const s = b.session('p-shop');
  b.merge(s, {
    id:'m-a', seq:1, rev:0, at:100, role:'notice', text:'Question A?',
    card:{ type:'needs', key:itemA.key, projectId:'shop', line:'menu', work:'work-1', title:'Menu', state:'waiting',
      questions:[{ text:'Question A?', options:['Yes'] }] },
  });
  b.merge(s, {
    id:'m-b', seq:2, rev:0, at:200, role:'notice', text:'Allow deploy?',
    card:{ type:'needs', key:itemBKey, projectId:'shop', line:'deploy', work:'work-2', title:'Deploy', options:['Allow','Deny'] },
  });
  b.merge(s, {
    id:'m-c', seq:3, rev:0, at:300, role:'notice', text:'Multi',
    card:{ type:'needs', key:'shop/multi/req:work-3:r3', projectId:'shop', line:'multi', work:'work-3', title:'Multi', state:'waiting',
      questions:[{ text:'Pick one?', options:['A','B'] }, { text:'Pick two?', options:['X','Y'] }] },
  });

  // Partial snapshot omits itemB -> Card B must NOT be marked Handled.
  b.applyPending('p-shop', [itemA, itemC1, itemC2, staleItem], true);
  let html = b.thread(bot);
  const part = (h, id, nextId) => nextId ? h.split(`data-message="${id}"`)[1].split(`data-message="${nextId}"`)[0] : h.split(`data-message="${id}"`)[1];
  assert.doesNotMatch(part(html, 'm-b', 'm-c'), /已处理|Handled/);
  assert.match(part(html, 'm-b', 'm-c'), /<button/);

  // Enter reply mode on itemA, then receive a partial snapshot missing itemA -> reply target & bar stay intact.
  await b.click({ dataset:{ botAction:'pending-reply', key:itemA.key, value:itemA.key }, closest:() => null });
  assert.equal(b.session('p-shop').replyTo, itemA.key);
  b.applyPending('p-shop', [itemC1, itemC2, staleItem], true);
  assert.equal(b.session('p-shop').replyTo, itemA.key);
  assert.match(b.chat(bot), /class="bt-reply-to"[^>]*data-reply-key="shop\/menu\/q:q1"/);

  // Resolve itemA; POST returns partial:true -> partial stays true, Card A is Handled, Card B stays NOT Handled.
  await b.send('p-shop', 'answer A');
  assert.equal(b.pending.get('p-shop').partial, true);
  assert.equal(b.session('p-shop').replyTo, '');
  html = b.thread(bot);
  assert.match(part(html, 'm-a', 'm-b'), /已处理/);
  assert.doesNotMatch(part(html, 'm-b', 'm-c'), /已处理|Handled/);
  assert.doesNotMatch(part(html, 'm-c', null), /已处理|Handled/);

  // Resolve grouped itemC; POST returns partial:true -> Card C (group key) is Handled, Card B still NOT Handled.
  await b.click({ dataset:{ botAction:'pending-pick', key:itemC1.key, value:'a' }, closest:() => null });
  await b.click({ dataset:{ botAction:'pending-pick', key:itemC2.key, value:'x' }, closest:() => null });
  assert.equal(b.pending.get('p-shop').partial, true);
  html = b.thread(bot);
  assert.match(part(html, 'm-c', null), /已处理/);
  assert.doesNotMatch(part(html, 'm-b', 'm-c'), /已处理|Handled/);

  // 409 STALE returning partial:true keeps partial:true -> Card B still NOT Handled.
  await b.click({ dataset:{ botAction:'pending-pick', key:staleItem.key, value:'go' }, closest:() => null });
  assert.equal(b.pending.get('p-shop').partial, true);
  html = b.thread(bot);
  assert.doesNotMatch(part(html, 'm-b', 'm-c'), /已处理|Handled/);

  // Complete list (partial:false) finally marks missing Card B Handled.
  b.applyPending('p-shop', [], false);
  html = b.thread(bot);
  assert.match(part(html, 'm-b', 'm-c'), /已处理/);
});

test('Finding 7: grouped items share one accumulator across option clicks and typed replies and show local answered state until complete', async () => {
  const posts = [];
  const baseFetch = require('../helpers/fake-bots-api.js')();
  const fetchMock = async (url, init = {}) => {
    if (url.endsWith('/pending') && init.method === 'POST') {
      const body = JSON.parse(init.body);
      posts.push(body);
      return Response.json({ ok:true, items:[], partial:false });
    }
    if (url.endsWith('/messages') && init.method === 'POST') {
      throw new Error('Must never POST /messages for grouped pending reply');
    }
    return baseFetch(url, init);
  };
  const box = { value:'', focus(){ this.focused = true; } };
  const chatEl = {
    dataset:{ id:'p-shop' },
    contains:() => false,
    querySelector(sel) {
      if (sel === 'textarea') return box;
      if (sel === '.bt-msgs') return { innerHTML:'', scrollHeight:0, clientHeight:0, scrollTop:0 };
      if (sel === '.bt-pending-slot') return { innerHTML:'' };
      if (sel === '.bt-reply-slot') return { innerHTML:'' };
      return null;
    },
  };
  const b = page(false, {}, {
    fetch:fetchMock,
    document:{ addEventListener(){}, querySelector:sel => sel === '.bt-bots .bt-chat' ? chatEl : null, querySelectorAll:() => [] },
    project:() => ({ id:'shop', name:'Shop' }),
    S:{ projects:[{ id:'shop', name:'Shop' }], route:{ view:'bots', botId:'p-shop' } },
  });
  await b.refresh();

  // Order 1: option click on Q1, then typed reply on Q2 -> submits combined answers with rev and work.
  const g1q1 = {
    key:'shop/menu/req:work-1:r1:q1', kind:'reply', group:'req:work-1:r1', projectId:'shop', line:'menu',
    ref:'PE-30', title:'Menu', work:'work-1', rev:'rev-g1', text:'Color?', options:['Blue','Red'], values:['blue','red'], multi:false, at:1,
  };
  const g1q2 = {
    key:'shop/menu/req:work-1:r1:q2', kind:'reply', group:'req:work-1:r1', projectId:'shop', line:'menu',
    ref:'PE-30', title:'Menu', work:'work-1', rev:'rev-g1', text:'Extra note?', options:[], values:[], multi:false, at:2,
  };
  b.applyPending('p-shop', [g1q1, g1q2], false);
  await b.click({ dataset:{ botAction:'pending-pick', key:g1q1.key, value:'blue' }, closest:() => null });
  assert.equal(posts.length, 0);
  await b.click({ dataset:{ botAction:'pending-reply', key:g1q2.key, value:g1q2.key }, closest:() => null });
  box.value = 'No sugar';
  b.session('p-shop').draft = 'No sugar';
  await b.send('p-shop', 'No sugar');
  assert.equal(posts.length, 1);
  assert.deepEqual(posts[0], {
    key:g1q2.key, kind:'reply', answers:{ q1:'blue', q2:'No sugar' }, rev:'rev-g1', work:'work-1',
  });
  assert.equal(b.session('p-shop').replyTo, '');
  assert.equal(b.session('p-shop').draft, '');
  assert.equal(box.value, '');

  // Order 2: typed reply on free-text Q1 first -> no POST yet, shown as answered locally, then option click on Q2 submits both.
  const g2q1 = {
    key:'shop/menu/req:work-2:r2:q1', kind:'reply', group:'req:work-2:r2', projectId:'shop', line:'menu',
    ref:'PE-31', title:'Files', work:'work-2', rev:'rev-g2', text:'File name?', options:[], values:[], multi:false, at:3,
  };
  const g2q2 = {
    key:'shop/menu/req:work-2:r2:q2', kind:'reply', group:'req:work-2:r2', projectId:'shop', line:'menu',
    ref:'PE-31', title:'Files', work:'work-2', rev:'rev-g2', text:'Format?', options:['JSON','YAML'], values:['json','yaml'], multi:false, at:4,
  };
  b.applyPending('p-shop', [g2q1, g2q2], false);
  await b.click({ dataset:{ botAction:'pending-reply', key:g2q1.key, value:g2q1.key }, closest:() => null });
  box.value = 'config.yaml';
  b.session('p-shop').draft = 'config.yaml';
  await b.send('p-shop', 'config.yaml');
  assert.equal(posts.length, 1, 'must not submit until all group members have an answer');
  assert.equal(b.session('p-shop').replyTo, '');
  assert.equal(b.session('p-shop').draft, '');
  assert.equal(box.value, '');
  const midHtml = b.pendingHTML({ id:'p-shop' });
  assert.match(midHtml, /data-pending-key="shop\/menu\/req:work-2:r2:q1"[^>]*data-pending-answered="true"[\s\S]*bt-pending-answered[\s\S]*config\.yaml/);

  await b.click({ dataset:{ botAction:'pending-pick', key:g2q2.key, value:'yaml' }, closest:() => null });
  assert.equal(posts.length, 2);
  assert.deepEqual(posts[1], {
    key:g2q2.key, kind:'reply', answers:{ q1:'config.yaml', q2:'yaml' }, rev:'rev-g2', work:'work-2',
  });
});

test('loadPending debounces 200ms, skips hidden chats, and projectChanged filters by bot scope', async () => {
  let pendingGets = 0;
  let visible = false;
  const baseFetch = require('../helpers/fake-bots-api.js')();
  const fetchMock = async (url, init = {}) => {
    if (url.endsWith('/pending') && (!init.method || init.method === 'GET')) {
      pendingGets++;
      return Response.json({ items:[], partial:false });
    }
    return baseFetch(url, init);
  };
  const chatEl = {
    dataset:{ id:'p-shop' },
    contains:() => false,
    querySelector:() => ({ innerHTML:'', scrollHeight:0, clientHeight:0, scrollTop:0 }),
  };
  const route = { view:'home', botId:'' };
  const b = page(false, {}, {
    fetch:fetchMock,
    document:{ addEventListener(){}, querySelector:sel => (visible && sel === '.bt-bots .bt-chat') ? chatEl : null, querySelectorAll:() => [] },
    project:() => ({ id:'shop', name:'Shop' }),
    S:{ projects:[{ id:'shop', name:'Shop' }, { id:'book', name:'Thesis' }], route },
  });
  await b.refresh();

  // Hidden chat -> projectChanged does not fetch.
  b.projectChanged('shop');
  await new Promise(r => setTimeout(r, 240));
  assert.equal(pendingGets, 0);

  // Visible chat for project-scoped bot p-shop -> unrelated project 'book' does not fetch.
  route.view = 'bots';
  route.botId = 'p-shop';
  visible = true;
  b.projectChanged('book');
  await new Promise(r => setTimeout(r, 240));
  assert.equal(pendingGets, 0);

  // Multiple triggers for 'shop' within 200ms coalesce into a single GET /pending.
  b.projectChanged('shop');
  b.projectChanged('shop');
  b.projectChanged('shop');
  await new Promise(r => setTimeout(r, 240));
  assert.equal(pendingGets, 1);

  // All-projects bot ('penecho') reacts to any projectChanged.
  route.botId = 'penecho';
  b.projectChanged('book');
  await new Promise(r => setTimeout(r, 240));
  assert.equal(pendingGets, 2);
});

test('pending header collapses/expands, cancel reply keeps draft, and pending-open navigates to the task', async () => {
  const routes = [];
  const item = {
    key:'shop/grill-me/q:q1', kind:'reply',
    projectId:'shop', line:'grill-me', ref:'PE-2645', title:'Test grill me',
    work:'work-2', text:'Question text', options:[], values:[], multi:false, at:1,
  };
  const b = page(false, {}, {
    S:{ cur:'shop', projects:[{ id:'shop', name:'Shop' }], route:{ view:'bots', botId:'p-shop' } },
    project:() => ({ id:'shop', name:'Shop' }),
    loadState:async () => {},
    allLines:() => [{ id:'line-grill', slug:'grill-me' }],
    go:r => routes.push(r),
  });
  await b.refresh();
  const bot = { id:'p-shop', name:'Bakery site', scope:{ kind:'project', projectId:'shop' }, startedAt:1 };
  b.applyPending('p-shop', [item]);

  // Collapse hides the list and sets aria-expanded="false"; toggle again re-opens.
  assert.match(b.pendingHTML(bot), /aria-expanded="true"[\s\S]*bt-pending-list/);
  await b.click({ dataset:{ botAction:'pending-toggle', value:'' }, closest:() => null });
  assert.match(b.pendingHTML(bot), /aria-expanded="false"/);
  assert.doesNotMatch(b.pendingHTML(bot), /bt-pending-list/);
  await b.click({ dataset:{ botAction:'pending-toggle', value:'' }, closest:() => null });
  assert.match(b.pendingHTML(bot), /aria-expanded="true"[\s\S]*bt-pending-list/);

  // Cancel reply clears replyTo while preserving draft.
  b.session('p-shop').draft = 'keep this text';
  await b.click({ dataset:{ botAction:'pending-reply', key:item.key, value:item.key }, closest:() => null });
  assert.equal(b.session('p-shop').replyTo, item.key);
  await b.click({ dataset:{ botAction:'pending-reply-cancel', value:'' }, closest:() => null });
  assert.equal(b.session('p-shop').replyTo, '');
  assert.equal(b.session('p-shop').draft, 'keep this text');

  // Clicking title or Answer in task opens the line at its work step.
  await b.click({ dataset:{ botAction:'pending-open', value:item.key }, closest:() => null });
  assert.deepEqual(JSON.parse(JSON.stringify(routes)), [{ view:'line', line:'line-grill', step:'work-2' }]);
});

test('sending while Working steers into the active reply without Queued badge, supports reset, Stop reply, and pre-flight isolation', async () => {
  const stopCalls = [];
  const toasts = [];
  const controllers = {};
  const enc = s => new TextEncoder().encode(s);
  let nextUuid = 0;
  const uuids = ['req-steer-1', 'req-steer-2', 'req-steer-bad', 'req-stop-1', 'req-stop-2'];
  const baseFetch = require('../helpers/fake-bots-api.js')();
  const fetchMock = async (url, init = {}) => {
    if (init.method === 'POST' && url.endsWith('/stop')) {
      stopCalls.push(JSON.parse(init.body || '{}'));
      for (const key of ['req-stop-1', 'req-stop-2']) {
        if (controllers[key]) {
          controllers[key].enqueue(enc(`event: error\ndata: {"code":"ABORTED","message":"Request was stopped.","requestId":"${key}"}\n\n`));
          controllers[key].close();
          delete controllers[key];
        }
      }
      return Response.json({ ok:true, stopped:true });
    }
    if (init.method === 'POST' && url.endsWith('/messages')) {
      const body = JSON.parse(init.body || '{}');
      if (body.id === 'req-steer-bad') {
        return Response.json({ code:'BOT_ATTACHMENT_UNSUPPORTED', error:'Corrupt image.' }, { status:400 });
      }
      return new Response(new ReadableStream({
        start(c) {
          controllers[body.id] = c;
          if (body.id === 'req-steer-1' || body.id === 'req-stop-1') {
            c.enqueue(enc(`event: progress\ndata: {"phase":"running","requestId":"${body.id}"}\n\n`));
            c.enqueue(enc(`event: typing\ndata: {"requestId":"${body.id}"}\n\n`));
          } else if (body.id === 'req-steer-2') {
            const userMsg = { id:'req-steer-2', seq:99, rev:0, at:Date.now(), role:'user', text:body.text };
            c.enqueue(enc(`event: steered\ndata: ${JSON.stringify({ requestId:'req-steer-2', steeredInto:'req-steer-1', userMessage:userMsg })}\n\n`));
            controllers['req-steer-1']?.enqueue(enc(`event: steered\ndata: ${JSON.stringify({ requestId:'req-steer-1', steeredRequestId:'req-steer-2', userMessage:userMsg })}\n\n`));
          } else if (body.id === 'req-stop-2') {
            const userMsg = { id:'req-stop-2', seq:102, rev:0, at:Date.now(), role:'user', text:body.text };
            c.enqueue(enc(`event: steered\ndata: ${JSON.stringify({ requestId:'req-stop-2', steeredInto:'req-stop-1', userMessage:userMsg })}\n\n`));
          }
        },
      }), { headers:{ 'Content-Type':'text/event-stream' } });
    }
    return baseFetch(url, init);
  };
  const b = page(false, {}, {
    fetch:fetchMock,
    crypto:{ randomUUID:() => uuids[nextUuid++] },
    toast:msg => toasts.push(msg),
    project:() => ({ id:'shop', name:'Shop' }),
    S:{ projects:[{ id:'shop', name:'Shop' }], route:{ view:'bots', botId:'p-shop' } },
  });
  await b.refresh();
  const bot = { id:'p-shop', name:'Bakery site', scope:{ kind:'project', projectId:'shop' }, startedAt:1 };

  // 1. Start first message -> Bot is Working.
  const p1 = b.send('p-shop', 'deploy cloud tasks');
  await new Promise(r => setTimeout(r, 20));
  controllers['req-steer-1'].enqueue(enc('event: delta\ndata: {"text":"Old partial","requestId":"req-steer-1"}\n\n'));
  await new Promise(r => setTimeout(r, 10));

  // 2. Send follow-up while Working -> appears immediately with NO Queued badge and ONLY ONE Working bubble!
  const p2 = b.send('p-shop', 'only deploy auth');
  await new Promise(r => setTimeout(r, 20));
  let html = b.thread(bot);
  assert.match(html, /deploy cloud tasks[\s\S]*only deploy auth/);
  assert.doesNotMatch(html, /Queued|Waiting for the current reply/);
  assert.equal((html.match(/data-bot-action="stop-turn"/g) || []).length, 1, 'exactly one active Stop reply button');
  assert.equal((html.match(/data-request="/g) || []).length, 1, 'exactly one active Bot bubble');

  // 3. Pre-flight failure on a third follow-up restores draft without disturbing the active turn!
  await b.send('p-shop', 'bad follow-up');
  assert.equal(b.session('p-shop').draft, 'bad follow-up');
  assert.match(toasts.at(-1), /Corrupt image/);
  assert.equal((b.thread(bot).match(/data-bot-action="stop-turn"/g) || []).length, 1);

  // 4. Supersede reset clears partial text cleanly, then final message + done settle both streams.
  controllers['req-steer-1'].enqueue(enc('event: progress\ndata: {"phase":"running","reset":true,"requestId":"req-steer-1"}\n\n'));
  controllers['req-steer-1'].enqueue(enc('event: delta\ndata: {"text":"Deploying only auth.","requestId":"req-steer-1"}\n\n'));
  await new Promise(r => setTimeout(r, 15));
  assert.equal(b.session('p-shop').turns.find(t => t.id === 'req-steer-1').words, 'Deploying only auth.');

  const replyMsg = { id:'bot-final-1', seq:100, rev:0, at:Date.now(), role:'bot', text:'Deploying only auth.', requestId:'req-steer-1', replyTo:'req-steer-1' };
  for (const key of ['req-steer-1', 'req-steer-2']) {
    controllers[key].enqueue(enc(`event: message\ndata: ${JSON.stringify({ requestId:key, message:replyMsg })}\n\n`));
    controllers[key].enqueue(enc(`event: done\ndata: ${JSON.stringify({ requestId:key, messageId:replyMsg.id })}\n\n`));
    controllers[key].close();
    delete controllers[key];
  }
  await Promise.all([p1, p2]);
  assert.equal(b.session('p-shop').turns.length, 0, 'no stuck Working turn remains after completion');

  // 5. Stop reply cancels a steered turn cleanly with a single Cancelled status and zero stuck Working indicator.
  const s1 = b.send('p-shop', 'start another');
  await new Promise(r => setTimeout(r, 15));
  const s2 = b.send('p-shop', 'steer this too');
  await new Promise(r => setTimeout(r, 15));
  await b.click({ dataset:{ botAction:'stop-turn', value:'req-stop-1' }, closest:() => null });
  await Promise.all([s1, s2]);
  assert.deepEqual(stopCalls, [{ requestId:'req-stop-1' }]);
  const stoppedHtml = b.thread(bot);
  assert.equal((stoppedHtml.match(/Cancelled/g) || []).length, 1, 'single Cancelled notice for stopped steered turn');
  assert.doesNotMatch(stoppedHtml, /Working|Stop reply/);
});

test('dismiss × button hides item immediately, clears reply mode keeping draft, dismisses whole group, keeps history card unhandled, and rolls back on failure', async () => {
  const posts = [];
  const toasts = [];
  let failNextDismiss = false;
  let holdDismiss = null;
  const item1 = {
    key:'shop/grill-me/q:__waiting__', kind:'reply',
    projectId:'shop', line:'grill-me', ref:'PE-2645', title:'Test grill me',
    work:'work-1', rev:'rev-1', text:'Need your reply here', options:[], values:[], multi:false, at:100,
  };
  const item2 = {
    key:'shop/deploy/req:work-2:perm-1', kind:'confirm', confirmOf:'approval',
    projectId:'shop', line:'deploy', ref:'PE-2646', title:'Deploy',
    work:'work-2', rev:'launch-2', text:'Allow Bash: npm test', detail:'npm test',
    options:['Allow','Deny'], values:['allow','deny'], multi:false, at:200,
  };
  const g1 = {
    key:'shop/menu/req:work-3:r3:q1', kind:'reply', group:'req:work-3:r3',
    projectId:'shop', line:'menu', ref:'PE-2647', title:'Menu',
    work:'work-3', rev:'launch-3', text:'Color?', options:['Blue','Red'], values:['blue','red'], multi:false, at:300,
  };
  const g2 = {
    key:'shop/menu/req:work-3:r3:q2', kind:'reply', group:'req:work-3:r3',
    projectId:'shop', line:'menu', ref:'PE-2647', title:'Menu',
    work:'work-3', rev:'launch-3', text:'Size?', options:['S','L'], values:['s','l'], multi:false, at:301,
  };

  let serverItems = [item1, item2, g1, g2];
  let serverDismissed = [];
  const baseFetch = require('../helpers/fake-bots-api.js')();
  const fetchMock = async (url, init = {}) => {
    if (url.endsWith('/pending') && init.method === 'POST') {
      const body = JSON.parse(init.body);
      posts.push(body);
      if (holdDismiss) {
        await new Promise(resolve => { holdDismiss = resolve; });
      }
      if (failNextDismiss) {
        failNextDismiss = false;
        return Response.json({ code:'SERVER_ERROR', error:'Failed to save dismissal' }, { status:500 });
      }
      const target = serverItems.find(x => x.key === body.key);
      const removed = target?.group
        ? serverItems.filter(x => x.group === target.group && x.projectId === target.projectId && x.line === target.line)
        : (target ? [target] : []);
      const removedKeys = new Set(removed.map(x => x.key));
      serverItems = serverItems.filter(x => !removedKeys.has(x.key));
      for (const k of removedKeys) if (!serverDismissed.includes(k)) serverDismissed.push(k);
      return Response.json({ ok:true, items:serverItems, partial:false, dismissed:serverDismissed });
    }
    return baseFetch(url, init);
  };
  const box = { value:'', focus(){ this.focused = true; } };
  const slots = { msgs:'', pending:'', reply:'' };
  const chatEl = {
    dataset:{ id:'p-shop' },
    contains:() => false,
    querySelector(sel) {
      if (sel === 'textarea') return box;
      if (sel === '.bt-msgs') return { get innerHTML(){ return slots.msgs; }, set innerHTML(v){ slots.msgs = v; }, scrollHeight:0, clientHeight:0, scrollTop:0 };
      if (sel === '.bt-pending-slot') return { get innerHTML(){ return slots.pending; }, set innerHTML(v){ slots.pending = v; } };
      if (sel === '.bt-reply-slot') return { get innerHTML(){ return slots.reply; }, set innerHTML(v){ slots.reply = v; } };
      return null;
    },
  };
  const bot = { id:'p-shop', name:'Bakery site', scope:{ kind:'project', projectId:'shop' }, startedAt:1 };
  const b = page(false, {}, {
    fetch:fetchMock,
    toast:msg => toasts.push(msg),
    document:{ addEventListener(){}, querySelector:sel => sel === '.bt-bots .bt-chat' ? chatEl : null, querySelectorAll:() => [] },
    project:() => ({ id:'shop', name:'Bakery site' }),
    S:{ projects:[{ id:'shop', name:'Bakery site' }], route:{ view:'bots', botId:'p-shop' } },
  });
  await b.refresh();
  const s = b.session('p-shop');
  b.merge(s, {
    id:'m-1', seq:1, rev:0, at:100, role:'notice', text:'Need your reply here',
    card:{ type:'needs', key:item1.key, projectId:'shop', line:'grill-me', work:'work-1', title:'Test grill me', state:'waiting',
      questions:[{ text:'Need your reply here', options:['Yes','No'] }] },
  });
  b.merge(s, {
    id:'m-grp', seq:2, rev:0, at:300, role:'notice', text:'Menu',
    card:{ type:'needs', key:'shop/menu/req:work-3:r3', projectId:'shop', line:'menu', work:'work-3', title:'Menu', state:'waiting',
      questions:[{ text:'Color?', options:['Blue','Red'] }, { text:'Size?', options:['S','L'] }] },
  });
  b.applyPending('p-shop', serverItems, false, serverDismissed);

  // Every card renders an explicit × dismiss button with localized aria-label/title (and no …/···).
  const initialHtml = b.pendingHTML(bot);
  assert.equal((initialHtml.match(/data-bot-action="pending-dismiss"/g) || []).length, 4);
  assert.match(initialHtml, /data-bot-action="pending-dismiss"[^>]*aria-label="Dismiss"[^>]*title="Dismiss"[^>]*>×<\/button>/);
  assert.doesNotMatch(initialHtml, /···/);

  // Chinese label check.
  const bZh = page(true, {}, { project:() => ({ id:'shop', name:'Bakery site' }) });
  const zhHtml = bZh.pendingHTML(bot, [item1]);
  assert.match(zhHtml, /data-bot-action="pending-dismiss"[^>]*aria-label="不再显示"[^>]*title="不再显示"[^>]*>×<\/button>/);

  // Enter reply mode on item1 with draft text, then dismiss item1 while POST is held in flight:
  // item hides immediately, count drops 4 -> 3, reply mode & bar clear, draft stays intact.
  await b.click({ dataset:{ botAction:'pending-reply', key:item1.key, value:item1.key }, closest:() => null });
  s.draft = 'ordinary draft message';
  box.value = 'ordinary draft message';
  assert.equal(s.replyTo, item1.key);
  holdDismiss = true;
  const dismissPromise = b.click({ dataset:{ botAction:'pending-dismiss', key:item1.key, value:item1.key }, closest:() => null });
  assert.equal(s.replyTo, '', 'dismissing active reply target clears reply mode immediately');
  assert.equal(s.draft, 'ordinary draft message', 'draft stays in composer as ordinary message draft');
  assert.equal(box.value, 'ordinary draft message');
  assert.equal(slots.reply, '', 'Reply to bar clears immediately');
  assert.match(slots.pending, /Waiting for you · 3/);
  assert.doesNotMatch(slots.pending, /Test grill me/);
  holdDismiss();
  holdDismiss = null;
  await dismissPromise;

  assert.deepEqual(posts[0], { key:item1.key, kind:'dismiss', rev:'rev-1', work:'work-1' });
  // History card for dismissed item1 is NOT marked Handled.
  const m1Html = b.thread(bot).split('data-message="m-1"')[1].split('data-message="m-grp"')[0];
  assert.doesNotMatch(m1Html, /Handled|已处理/);
  assert.match(m1Html, /data-bot-action="answer"/);

  // Dismissing one member of a multi-question group removes the whole group (3 -> 1) and keeps history card unhandled.
  await b.click({ dataset:{ botAction:'pending-dismiss', key:g1.key, value:g1.key }, closest:() => null });
  assert.deepEqual(posts[1], { key:g1.key, kind:'dismiss', rev:'launch-3', work:'work-3' });
  assert.match(b.pendingHTML(bot), /Waiting for you · 1/);
  assert.doesNotMatch(b.pendingHTML(bot), /Color\?|Size\?/);
  const grpHtml = b.thread(bot).split('data-message="m-grp"')[1];
  assert.doesNotMatch(grpHtml, /Handled|已处理/);
  assert.match(grpHtml, /data-bot-action="answer"/);

  // If dismiss POST fails, item2 is put back and notice toast is shown.
  failNextDismiss = true;
  await b.click({ dataset:{ botAction:'pending-dismiss', key:item2.key, value:item2.key }, closest:() => null });
  assert.match(b.pendingHTML(bot), /Waiting for you · 1/);
  assert.match(b.pendingHTML(bot), /Allow Bash: npm test/);
  assert.match(toasts.at(-1) || '', /Failed to save dismissal/);

  // Succeeding dismiss on the last remaining item hides the whole panel.
  await b.click({ dataset:{ botAction:'pending-dismiss', key:item2.key, value:item2.key }, closest:() => null });
  assert.equal(b.pendingHTML(bot), '');
});

test('watch card renders EN/ZH states and handles watch-off, watch-on, and watch-now via /watches', async () => {
  const en = page(false);
  const zh = page(true);
  const baseCard = {
    type:'watch',
    watchId:'w_abc123',
    projectId:'shop',
    title:'PE-2644, PE-2645 and 6 more',
    detail:'Every 2 min · Alert on blocker · Auto-stop <all>',
    minutes:2,
    count:8,
    state:'active',
    done:'',
  };

  // English active / paused / completed / off
  const enActive = en.card(baseCard, 'mw1');
  assert.match(enActive, /data-message="mw1"/);
  assert.match(enActive, /<strong>PE-2644, PE-2645 and 6 more<\/strong><span class="bt-pill bt-rt">Monitor<\/span>/);
  assert.match(enActive, /<p class="bt-detail">Every 2 min · Alert on blocker · Auto-stop &lt;all&gt;<\/p>/);
  assert.match(enActive, /data-bot-action="watch-now"[^>]*>Report now<\/button>/);
  assert.match(enActive, /data-bot-action="watch-off"[^>]*>Turn off<\/button>/);

  const enPaused = en.card({ ...baseCard, state:'paused' }, 'mw1');
  assert.match(enPaused, /<span class="bt-pill bt-you">Paused<\/span>/);
  assert.match(enPaused, /data-bot-action="watch-on"[^>]*>Resume<\/button>/);
  assert.doesNotMatch(enPaused, /watch-now|watch-off/);

  const enDone = en.card({ ...baseCard, state:'completed', done:'Completed · Auto-stopped' }, 'mw1');
  assert.match(enDone, /<span class="bt-pill bt-done">Completed<\/span>/);
  assert.doesNotMatch(enDone, /<button/);
  assert.match(enDone, /Completed · Auto-stopped/);

  const enOff = en.card({ ...baseCard, state:'off', done:'Stopped' }, 'mw1');
  assert.match(enOff, /<span class="bt-pill bt-you">Stopped<\/span>/);
  assert.doesNotMatch(enOff, /<button/);
  assert.match(enOff, /<div class="bt-acts">Stopped<\/div>/);

  // Chinese active / paused / completed / off
  const zhCard = { ...baseCard, title:'PE-2644 等 8 个任务', detail:'每 2 分钟汇报 · 阻塞立即提醒 · 全部完成自动停止' };
  const zhActive = zh.card(zhCard, 'mw1');
  assert.match(zhActive, /<span class="bt-pill bt-rt">任务监控<\/span>/);
  assert.match(zhActive, /data-bot-action="watch-now"[^>]*>立即汇报<\/button>/);
  assert.match(zhActive, /data-bot-action="watch-off"[^>]*>停止监控<\/button>/);

  const zhPaused = zh.card({ ...zhCard, state:'paused' }, 'mw1');
  assert.match(zhPaused, /<span class="bt-pill bt-you">已暂停<\/span>/);
  assert.match(zhPaused, /data-bot-action="watch-on"[^>]*>恢复监控<\/button>/);

  const zhDone = zh.card({ ...zhCard, state:'completed', done:'已完成 · 自动停止' }, 'mw1');
  assert.match(zhDone, /<span class="bt-pill bt-done">已完成<\/span>/);
  assert.doesNotMatch(zhDone, /<button/);
  assert.match(zhDone, /已完成 · 自动停止/);

  const zhOff = zh.card({ ...zhCard, state:'off', done:'已停止' }, 'mw1');
  assert.match(zhOff, /<span class="bt-pill bt-you">已停止<\/span>/);
  assert.doesNotMatch(zhOff, /<button/);
  assert.match(zhOff, /<div class="bt-acts">已停止<\/div>/);

  // Interactive cardAction sequence: watch-off -> watch-on -> watch-now
  const requests = [];
  let seq = 1, rev = 0;
  const serverMessages = [{ id:'mw1', seq:1, rev:0, at:100, role:'bot', text:'', card:{ ...baseCard } }];
  const b = page(false, {}, {
    async fetch(url, init = {}) {
      const method = init.method || 'GET';
      const body = init.body ? JSON.parse(init.body) : null;
      requests.push({ url, method, body });
      if (url.endsWith('/watches') && method === 'POST') {
        if (body.do === 'off') {
          rev++; seq++;
          const nextCard = { ...baseCard, state:'paused' };
          serverMessages.push({ id:'mw1', seq, rev, at:100, role:'bot', text:'', card:nextCard });
          return { ok:true, status:200, json:async () => ({ ok:true, watch:{ id:body.watchId, state:'paused' }, card:nextCard }) };
        }
        if (body.do === 'on') {
          rev++; seq++;
          const nextCard = { ...baseCard, state:'active' };
          serverMessages.push({ id:'mw1', seq, rev, at:100, role:'bot', text:'', card:nextCard });
          return { ok:true, status:200, json:async () => ({ ok:true, watch:{ id:body.watchId, state:'active' }, card:nextCard }) };
        }
        if (body.do === 'report') {
          seq++;
          const reportMsg = { id:'m-rep-1', seq, rev:0, at:200, role:'notice', text:'Progress: 2/8 done' };
          serverMessages.push(reportMsg);
          return { ok:true, status:200, json:async () => ({ ok:true, watch:{ id:body.watchId, state:'active' }, message:reportMsg }) };
        }
      }
      const m = /\/messages\?after=(\d+)/.exec(url);
      if (m) {
        const after = Number(m[1]);
        return { ok:true, status:200, json:async () => ({ messages:serverMessages.filter(x => x.seq > after), more:false }) };
      }
      return { ok:true, status:200, json:async () => ({}) };
    },
  });
  const s = b.session('p-shop');
  b.merge(s, serverMessages[0]);
  s.seq = 1;
  const el = { closest:() => ({ dataset:{ message:'mw1' } }) };

  await b.cardAction('p-shop', el, 'watch-off', 'Turn off');
  assert.equal(s.messages.get('mw1').card.state, 'paused');
  assert.equal(s.messages.get('mw1').rev, 1);

  await b.cardAction('p-shop', el, 'watch-on', 'Resume');
  assert.equal(s.messages.get('mw1').card.state, 'active');
  assert.equal(s.messages.get('mw1').rev, 2);

  await b.cardAction('p-shop', el, 'watch-now', 'Report now');
  assert.equal(s.messages.get('m-rep-1')?.text, 'Progress: 2/8 done');

  const watchPosts = requests.filter(r => r.url.endsWith('/watches'));
  assert.deepEqual(watchPosts, [
    { url:'/api/lines/bots/p-shop/watches', method:'POST', body:{ do:'off', watchId:'w_abc123' } },
    { url:'/api/lines/bots/p-shop/watches', method:'POST', body:{ do:'on', watchId:'w_abc123' } },
    { url:'/api/lines/bots/p-shop/watches', method:'POST', body:{ do:'report', watchId:'w_abc123' } },
  ]);
});

test('bot chat renders nested bullet sub-items inside ordered lists without flattening them into 1, 2, 3, 4', () => {
  const { parseHTML } = require('../helpers/dom.js');
  const b = page(true, {}, {
    project: () => ({ id:'p1', name:'PenEcho', lines:[
      { id:'l1', code:'PE-2656', topicPath:'lines/pe-2656.md' },
      { id:'l2', code:'PE-2646', topicPath:'lines/pe-2646.md' },
    ] }),
    allLines: p => p?.lines || [],
  });
  const bot = { id:'p-p1', name:'PenEcho', scope:{ kind:'project', projectId:'p1' }, startedAt:1 };
  const s = b.session(bot.id);
  const md = [
    '目前 PenEcho 中正在运行的任务有 2 个：',
    '',
    '1. **PE-2656 - Fix Bot scheduled task confirmation failure**',
    '   - Status: In progress (`Work 3`), implementing native Bot task monitoring.',
    '2. **PE-2646 - Display and handle Waiting for me items in Bot chat**',
    '   - Status: In progress (`Work 2`), implementing main feature and dismiss button.',
    '',
    '另外还有：',
    '',
    '- 1 个任务正在等你回复',
    '- 2 个处于待处理状态',
  ].join('\n');
  b.merge(s, { id:'m-nested', role:'bot', seq:1, rev:0, at:Date.now(), text:md });

  const { document } = parseHTML(`<!doctype html><html><body><div id="root">${b.thread(bot)}</div></body></html>`);
  const bubble = document.querySelector('#root .bt-m.bt-bot-m .bt-bub.md-words');
  assert.ok(bubble, 'bot message bubble rendered');
  const topOls = [...bubble.children].filter(el => el.tagName === 'OL');
  const topUls = [...bubble.children].filter(el => el.tagName === 'UL');
  assert.equal(topOls.length, 1, 'single top-level ordered list');
  assert.equal(topUls.length, 1, 'separate top-level unordered list');

  const topOlItems = [...topOls[0].children].filter(el => el.tagName === 'LI');
  assert.equal(topOlItems.length, 2, 'ordered list has 2 numbered items, not 4');
  for (const [idx, expected] of [
    [0, 'Status: In progress (Work 3), implementing native Bot task monitoring.'],
    [1, 'Status: In progress (Work 2), implementing main feature and dismiss button.'],
  ]) {
    const subUls = [...topOlItems[idx].children].filter(el => el.tagName === 'UL');
    assert.equal(subUls.length, 1, `ordered item ${idx + 1} has one nested unordered list`);
    const subItems = [...subUls[0].children].filter(el => el.tagName === 'LI');
    assert.equal(subItems.length, 1);
    assert.equal(subItems[0].textContent.trim(), expected);
  }
  assert.equal([...topUls[0].children].filter(el => el.tagName === 'LI').length, 2);
});

test('stale grouped picks are invalidated when item rev or work updates', async () => {
  const posts = [];
  const baseFetch = require('../helpers/fake-bots-api.js')();
  const fetchMock = async (url, init = {}) => {
    if (url.endsWith('/pending') && init.method === 'POST') {
      posts.push(JSON.parse(init.body));
      return Response.json({ ok:true, items:[], partial:false });
    }
    return baseFetch(url, init);
  };
  const box = { value:'', focus(){ this.focused = true; } };
  const chatEl = {
    dataset:{ id:'p-shop' },
    contains:() => false,
    querySelector(sel) {
      if (sel === 'textarea') return box;
      if (sel === '.bt-msgs') return { innerHTML:'', scrollHeight:0, clientHeight:0, scrollTop:0 };
      if (sel === '.bt-pending-slot') return { innerHTML:'' };
      if (sel === '.bt-reply-slot') return { innerHTML:'' };
      return null;
    },
  };
  const b = page(false, {}, {
    fetch:fetchMock,
    document:{ addEventListener(){}, querySelector:sel => sel === '.bt-bots .bt-chat' ? chatEl : null, querySelectorAll:() => [] },
    project:() => ({ id:'shop', name:'Shop' }),
    S:{ projects:[{ id:'shop', name:'Shop' }], route:{ view:'bots', botId:'p-shop' } },
  });
  await b.refresh();

  // Case A: rev changes on the same group keys -> prior option pick must be invalidated.
  const g1 = {
    key:'shop/menu/req:work-1:r1:q1', kind:'reply', group:'req:work-1:r1', projectId:'shop', line:'menu',
    ref:'PE-40', title:'Menu', work:'work-1', rev:'rev-1', text:'Color?', options:['Blue','Red'], values:['blue','red'], multi:false, at:1,
  };
  const g2 = {
    key:'shop/menu/req:work-1:r1:q2', kind:'reply', group:'req:work-1:r1', projectId:'shop', line:'menu',
    ref:'PE-40', title:'Menu', work:'work-1', rev:'rev-1', text:'Size?', options:['S','L'], values:['s','l'], multi:false, at:2,
  };
  b.applyPending('p-shop', [g1, g2], false);
  await b.click({ dataset:{ botAction:'pending-pick', key:g1.key, value:'blue' }, closest:() => null });
  assert.equal(posts.length, 0);
  assert.match(b.pendingHTML({ id:'p-shop' }), /bt-picked/);

  const g1Rev2 = { ...g1, rev:'rev-2' };
  const g2Rev2 = { ...g2, rev:'rev-2' };
  b.applyPending('p-shop', [g1Rev2, g2Rev2], false);
  assert.doesNotMatch(b.pendingHTML({ id:'p-shop' }), /bt-picked|data-pending-answered/);

  await b.click({ dataset:{ botAction:'pending-pick', key:g2Rev2.key, value:'l' }, closest:() => null });
  assert.equal(posts.length, 0, 'must not submit stale rev-1 pick after rev updated to rev-2');

  await b.click({ dataset:{ botAction:'pending-pick', key:g1Rev2.key, value:'red' }, closest:() => null });
  assert.equal(posts.length, 1);
  assert.deepEqual(posts[0], {
    key:g1Rev2.key, kind:'reply', answers:{ q1:'red', q2:'l' }, rev:'rev-2', work:'work-1',
  });

  // Case B: work changes on the same group keys -> prior typed grouped pick must be invalidated.
  const w1 = {
    key:'shop/menu/req:g2:q1', kind:'reply', group:'req:g2', projectId:'shop', line:'menu',
    ref:'PE-41', title:'Files', work:'work-1', rev:'rev-same', text:'File name?', options:[], values:[], multi:false, at:3,
  };
  const w2 = {
    key:'shop/menu/req:g2:q2', kind:'reply', group:'req:g2', projectId:'shop', line:'menu',
    ref:'PE-41', title:'Files', work:'work-1', rev:'rev-same', text:'Format?', options:['JSON','YAML'], values:['json','yaml'], multi:false, at:4,
  };
  b.applyPending('p-shop', [w1, w2], false);
  await b.click({ dataset:{ botAction:'pending-reply', key:w1.key, value:w1.key }, closest:() => null });
  box.value = 'old.json';
  b.session('p-shop').draft = 'old.json';
  await b.send('p-shop', 'old.json');
  assert.equal(posts.length, 1);
  assert.match(b.pendingHTML({ id:'p-shop' }), /data-pending-answered="true"[\s\S]*old\.json/);

  const w1Work2 = { ...w1, work:'work-2' };
  const w2Work2 = { ...w2, work:'work-2' };
  b.applyPending('p-shop', [w1Work2, w2Work2], false);
  assert.doesNotMatch(b.pendingHTML({ id:'p-shop' }), /data-pending-answered|old\.json/);

  await b.click({ dataset:{ botAction:'pending-pick', key:w2Work2.key, value:'yaml' }, closest:() => null });
  assert.equal(posts.length, 1, 'must not submit stale work-1 answer after work updated to work-2');

  await b.click({ dataset:{ botAction:'pending-reply', key:w1Work2.key, value:w1Work2.key }, closest:() => null });
  box.value = 'new.yaml';
  b.session('p-shop').draft = 'new.yaml';
  await b.send('p-shop', 'new.yaml');
  assert.equal(posts.length, 2);
  assert.deepEqual(posts[1], {
    key:w1Work2.key, kind:'reply', answers:{ q1:'new.yaml', q2:'yaml' }, rev:'rev-same', work:'work-2',
  });
});

test('slow pending reply response preserves a new draft and switched reply target', async () => {
  const item1 = {
    key:'shop/a/q:q1', kind:'reply', projectId:'shop', line:'a', ref:'PE-50', title:'First',
    work:'work-1', rev:'rev-1', text:'First question?', options:[], values:[], multi:false, at:1,
  };
  const item2 = {
    key:'shop/b/q:q2', kind:'reply', projectId:'shop', line:'b', ref:'PE-51', title:'Second',
    work:'work-1', rev:'rev-2', text:'Second question?', options:[], values:[], multi:false, at:2,
  };
  const g1 = {
    key:'shop/c/req:w1:r1:q1', kind:'reply', group:'req:w1:r1', projectId:'shop', line:'c', ref:'PE-52', title:'Group',
    work:'w1', rev:'rev-g', text:'Color?', options:['Blue','Red'], values:['blue','red'], multi:false, at:3,
  };
  const g2 = {
    key:'shop/c/req:w1:r1:q2', kind:'reply', group:'req:w1:r1', projectId:'shop', line:'c', ref:'PE-52', title:'Group',
    work:'w1', rev:'rev-g', text:'Note?', options:[], values:[], multi:false, at:4,
  };
  const item3 = {
    key:'shop/d/q:q3', kind:'reply', projectId:'shop', line:'d', ref:'PE-53', title:'Third',
    work:'work-1', rev:'rev-3', text:'Third question?', options:[], values:[], multi:false, at:5,
  };

  let onPostStarted = null;
  let releasePost = null;
  let nextResponseItems = [];
  const baseFetch = require('../helpers/fake-bots-api.js')();
  const fetchMock = async (url, init = {}) => {
    if (url.endsWith('/pending') && init.method === 'POST') {
      const started = onPostStarted;
      onPostStarted = null;
      started?.();
      await new Promise(resolve => { releasePost = resolve; });
      return Response.json({ ok:true, items:nextResponseItems, partial:false });
    }
    return baseFetch(url, init);
  };
  const box = { value:'', focus(){ this.focused = true; } };
  const slots = { msgs:'', pending:'', reply:'' };
  const chatEl = {
    dataset:{ id:'p-shop' },
    contains:() => false,
    querySelector(sel) {
      if (sel === 'textarea') return box;
      if (sel === '.bt-msgs') return { get innerHTML(){ return slots.msgs; }, set innerHTML(v){ slots.msgs = v; }, scrollHeight:0, clientHeight:0, scrollTop:0 };
      if (sel === '.bt-pending-slot') return { get innerHTML(){ return slots.pending; }, set innerHTML(v){ slots.pending = v; } };
      if (sel === '.bt-reply-slot') return { get innerHTML(){ return slots.reply; }, set innerHTML(v){ slots.reply = v; } };
      return null;
    },
  };
  const b = page(false, {}, {
    fetch:fetchMock,
    document:{ addEventListener(){}, querySelector:sel => sel === '.bt-bots .bt-chat' ? chatEl : null, querySelectorAll:() => [] },
    project:() => ({ id:'shop', name:'Shop' }),
    S:{ projects:[{ id:'shop', name:'Shop' }], route:{ view:'bots', botId:'p-shop' } },
  });
  await b.refresh();
  const s = b.session('p-shop');
  b.applyPending('p-shop', [item1, item2, g1, g2, item3], false);

  // Case A: single reply in flight while user switches reply target to item2 and types a new draft.
  await b.click({ dataset:{ botAction:'pending-reply', key:item1.key, value:item1.key }, closest:() => null });
  s.draft = 'reply for one';
  box.value = 'reply for one';
  nextResponseItems = [item2, g1, g2, item3];
  const startedA = new Promise(resolve => { onPostStarted = resolve; });
  const sendA = b.send('p-shop', 'reply for one');
  await startedA;

  await b.click({ dataset:{ botAction:'pending-reply', key:item2.key, value:item2.key }, closest:() => null });
  s.draft = 'reply for two';
  box.value = 'reply for two';
  releasePost();
  await sendA;

  assert.equal(s.replyTo, item2.key, 'switched reply target must survive slow prior reply completion');
  assert.equal(s.draft, 'reply for two', 'new draft must survive slow prior reply completion');
  assert.equal(box.value, 'reply for two', 'textarea must preserve new draft');
  assert.match(slots.reply, /data-reply-key="shop\/b\/q:q2"/);

  // Case B: single reply in flight while user keeps same target but edits draft to a follow-up message.
  nextResponseItems = [g1, g2, item3];
  const startedB = new Promise(resolve => { onPostStarted = resolve; });
  const sendB = b.send('p-shop', 'reply for two');
  await startedB;

  s.draft = 'follow-up message';
  box.value = 'follow-up message';
  releasePost();
  await sendB;

  assert.equal(s.replyTo, '', 'resolved target clears when user did not switch targets');
  assert.equal(s.draft, 'follow-up message', 'edited draft must not be wiped by slow response');
  assert.equal(box.value, 'follow-up message');

  // Case C: grouped final reply via composer in flight while user switches target to item3 and types a new draft.
  await b.click({ dataset:{ botAction:'pending-pick', key:g1.key, value:'blue' }, closest:() => null });
  await b.click({ dataset:{ botAction:'pending-reply', key:g2.key, value:g2.key }, closest:() => null });
  s.draft = 'group text';
  box.value = 'group text';
  nextResponseItems = [item3];
  const startedC = new Promise(resolve => { onPostStarted = resolve; });
  const sendC = b.send('p-shop', 'group text');
  await startedC;

  await b.click({ dataset:{ botAction:'pending-reply', key:item3.key, value:item3.key }, closest:() => null });
  s.draft = 'draft for three';
  box.value = 'draft for three';
  releasePost();
  await sendC;

  assert.equal(s.replyTo, item3.key, 'switched target must survive slow grouped reply completion');
  assert.equal(s.draft, 'draft for three', 'new draft must survive slow grouped reply completion');
  assert.equal(box.value, 'draft for three');
  assert.match(slots.reply, /data-reply-key="shop\/d\/q:q3"/);
});

test('complete pending snapshot cleans up redundant resolved keys without regressing partial snapshots', async () => {
  const itemA = {
    key:'shop/menu/q:q1', kind:'reply', projectId:'shop', line:'menu', ref:'PE-60', title:'Menu',
    work:'w1', rev:'r1', text:'Color?', options:['Blue','Red'], values:['blue','red'], multi:false, at:1,
  };
  const itemB = {
    key:'shop/deploy/q:q2', kind:'reply', projectId:'shop', line:'deploy', ref:'PE-61', title:'Deploy',
    work:'w2', rev:'r2', text:'Ship?', options:['Yes','No'], values:['yes','no'], multi:false, at:2,
  };
  const g1 = {
    key:'shop/grp/req:w3:r3:q1', kind:'reply', group:'req:w3:r3', projectId:'shop', line:'grp', ref:'PE-62', title:'Group',
    work:'w3', rev:'r3', text:'One?', options:['A','B'], values:['a','b'], multi:false, at:3,
  };
  const g2 = {
    key:'shop/grp/req:w3:r3:q2', kind:'reply', group:'req:w3:r3', projectId:'shop', line:'grp', ref:'PE-62', title:'Group',
    work:'w3', rev:'r3', text:'Two?', options:['X','Y'], values:['x','y'], multi:false, at:4,
  };

  let postStep = 0;
  const baseFetch = require('../helpers/fake-bots-api.js')();
  const fetchMock = async (url, init = {}) => {
    if (url.endsWith('/pending') && init.method === 'POST') {
      postStep++;
      if (postStep === 1) return Response.json({ ok:true, items:[itemB, g1, g2], partial:true });
      return Response.json({ ok:true, items:[itemB], partial:true });
    }
    return baseFetch(url, init);
  };
  const bot = { id:'p-shop', name:'Bakery site', scope:{ kind:'project', projectId:'shop' }, startedAt:1 };
  const b = page(false, {}, {
    fetch:fetchMock,
    project:() => ({ id:'shop', name:'Bakery site' }),
    S:{ projects:[{ id:'shop', name:'Bakery site' }], route:{ view:'bots', botId:'p-shop' } },
  });
  await b.refresh();
  const s = b.session('p-shop');
  b.merge(s, {
    id:'m-a', seq:1, rev:0, at:100, role:'notice', text:'Color?',
    card:{ type:'needs', key:itemA.key, projectId:'shop', line:'menu', work:'w1', title:'Menu', state:'waiting',
      questions:[{ text:'Color?', options:['Blue','Red'] }] },
  });
  b.merge(s, {
    id:'m-b', seq:2, rev:0, at:200, role:'notice', text:'Ship?',
    card:{ type:'needs', key:itemB.key, projectId:'shop', line:'deploy', work:'w2', title:'Deploy', state:'waiting',
      questions:[{ text:'Ship?', options:['Yes','No'] }] },
  });
  b.merge(s, {
    id:'m-g', seq:3, rev:0, at:300, role:'notice', text:'Group',
    card:{ type:'needs', key:'shop/grp/req:w3:r3', projectId:'shop', line:'grp', work:'w3', title:'Group', state:'waiting',
      questions:[{ text:'One?', options:['A','B'] }, { text:'Two?', options:['X','Y'] }] },
  });

  const part = (h, id, nextId) => nextId ? h.split(`data-message="${id}"`)[1].split(`data-message="${nextId}"`)[0] : h.split(`data-message="${id}"`)[1];

  // Resolve single itemA and grouped g1+g2 while server responds with partial:true.
  b.applyPending('p-shop', [itemA, itemB, g1, g2], true);
  await b.click({ dataset:{ botAction:'pending-pick', key:itemA.key, value:'blue' }, closest:() => null });
  await b.click({ dataset:{ botAction:'pending-pick', key:g1.key, value:'a' }, closest:() => null });
  await b.click({ dataset:{ botAction:'pending-pick', key:g2.key, value:'x' }, closest:() => null });

  // Under partial:true, locally resolved cards stay Handled across another partial snapshot.
  b.applyPending('p-shop', [itemB], true);
  let html = b.thread(bot);
  assert.match(part(html, 'm-a', 'm-b'), /Handled/);
  assert.doesNotMatch(part(html, 'm-b', 'm-g'), /Handled/);
  assert.match(part(html, 'm-g', null), /Handled/);

  // Complete snapshot arrives with itemA and group gone -> still Handled by !partial, and stale resolved keys are pruned.
  b.applyPending('p-shop', [itemB], false);
  html = b.thread(bot);
  assert.match(part(html, 'm-a', 'm-b'), /Handled/);
  assert.match(part(html, 'm-g', null), /Handled/);

  // Later partial:true snapshot omits itemA and group -> because complete snapshot cleaned up pendingResolved,
  // missing keys are treated as unknown under partial:true instead of remaining pinned in the resolved cache.
  b.applyPending('p-shop', [itemB], true);
  html = b.thread(bot);
  assert.doesNotMatch(part(html, 'm-a', 'm-b'), /Handled/);
  assert.match(part(html, 'm-a', 'm-b'), /data-bot-action="answer"/);
  assert.doesNotMatch(part(html, 'm-g', null), /Handled/);
  assert.match(part(html, 'm-g', null), /data-bot-action="answer"/);
});

test('unchanged pending snapshot skips rebuilding the pending list and preserves scroll position', async () => {
  const item1 = {
    key:'shop/a/q:q1', kind:'reply', projectId:'shop', line:'a', ref:'PE-70', title:'First',
    work:'w1', rev:'r1', text:'First question?', options:['Yes','No'], values:['yes','no'], multi:false, at:1,
  };
  const item2 = {
    key:'shop/b/q:q2', kind:'reply', projectId:'shop', line:'b', ref:'PE-71', title:'Second',
    work:'w2', rev:'r2', text:'Second question?', options:['Ok'], values:['ok'], multi:false, at:2,
  };

  let extraMessages = [];
  const baseFetch = require('../helpers/fake-bots-api.js')();
  const fetchMock = async (url, init = {}) => {
    if (url.endsWith('/pending') && (!init.method || init.method === 'GET')) {
      return Response.json({ items:[item1, item2], partial:false });
    }
    if (url.includes('/messages?after=') && extraMessages.length) {
      const m = /after=(\d+)/.exec(url);
      const after = m ? Number(m[1]) : 0;
      return Response.json({ messages:extraMessages.filter(x => x.seq > after), more:false });
    }
    return baseFetch(url, init);
  };

  const pendingList = { scrollTop:0 };
  let pendingHtml = '';
  let pendingWrites = 0;
  const pSlot = {
    dataset:{},
    get innerHTML() { return pendingHtml; },
    set innerHTML(v) {
      pendingWrites++;
      pendingHtml = v;
      pendingList.scrollTop = 0;
    },
    querySelector(sel) {
      if (sel === '.bt-pending-list') return pendingHtml.includes('bt-pending-list') ? pendingList : null;
      return null;
    },
  };
  let replyHtml = '';
  const rSlot = {
    dataset:{},
    get innerHTML() { return replyHtml; },
    set innerHTML(v) { replyHtml = v; },
  };
  const msgsEl = { dataset:{}, innerHTML:'', scrollHeight:600, clientHeight:200, scrollTop:0 };
  const box = { value:'', focus(){} };
  const chatEl = {
    dataset:{},
    innerHTML:'',
    contains:() => false,
    querySelector(sel) {
      if (sel === '.bt-msgs') return chatEl.innerHTML ? msgsEl : null;
      if (sel === '.bt-pending-slot') return chatEl.innerHTML ? pSlot : null;
      if (sel === '.bt-reply-slot') return chatEl.innerHTML ? rSlot : null;
      if (sel === '.bt-pending-list') return pSlot.querySelector('.bt-pending-list');
      if (sel === 'textarea') return box;
      return null;
    },
  };
  const b = page(false, {}, {
    fetch:fetchMock,
    document:{ addEventListener(){}, querySelector:sel => sel === '.bt-bots .bt-chat' ? chatEl : null, querySelectorAll:() => [] },
    project:() => ({ id:'shop', name:'Bakery site' }),
    S:{ projects:[{ id:'shop', name:'Bakery site' }], route:{ view:'bots', botId:'p-shop' } },
  });
  await b.refresh();

  b.applyPending('p-shop', [item1, item2], false);
  assert.match(pSlot.innerHTML, /Waiting for you · 2/);
  const writesAfterFirst = pendingWrites;

  // User scrolls both the pending list and the message thread.
  pendingList.scrollTop = 140;
  msgsEl.scrollTop = 50;

  // Identical pending snapshot must not rebuild .bt-pending-slot or reset scrollTop.
  b.applyPending('p-shop', [{ ...item1 }, { ...item2 }], false);
  assert.equal(pendingList.scrollTop, 140, 'pending list scroll position stays stable on identical snapshot');
  assert.equal(pendingWrites, writesAfterFirst, 'unchanged pending HTML skips rebuilding .bt-pending-slot');
  assert.equal(msgsEl.scrollTop, 50, 'chat thread scroll position stays stable');

  // Incoming chat message repaint while pending items are unchanged must still leave .bt-pending-slot intact.
  extraMessages = [{ id:'m-new', seq:99, rev:0, at:Date.now(), role:'bot', text:'Fresh reply' }];
  await b.refresh();
  assert.match(msgsEl.innerHTML, /Fresh reply/);
  assert.equal(pendingList.scrollTop, 140, 'pending list scroll stays stable across unrelated chat repaints');
  assert.equal(pendingWrites, writesAfterFirst, 'unrelated chat repaint skips unchanged .bt-pending-slot');

  // Actual pending change DOES update .bt-pending-slot and restores scroll position.
  b.applyPending('p-shop', [{ ...item1 }], false);
  assert.equal(pendingWrites, writesAfterFirst + 1);
  assert.match(pSlot.innerHTML, /Waiting for you · 1/);
  assert.equal(pendingList.scrollTop, 140, 'pending list scroll position is restored after changed snapshot');
});
