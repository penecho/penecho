// Fetch-compatible fixture, also usable in a static browser page.
function fakeBotsApi({limit, error, delay = 0} = {}) {
  const now = Date.now();
  const profile = (id,name,scope,startedAt=0,unread=0,text='') => ({
    id,name,scope,startedAt,unread,last:text ? {text,at:startedAt} : null,
    agent:'',origin:'computer',isDefault:!id.startsWith('b-'),createdAt:now,updated:now,
    archivedAt:0,sync:false,note:'',notify:{ready:true,needs:true,stopped:true,routine:false},
    askFirst:{startTask:false},summary:'',readSeq:0,dirty:'',online:true,model:{label:'Auto',slow:false}
  });
  const bots = [
    {...profile('b-000000000001','Old bot',{kind:'all'},now),archivedAt:now},
    profile('canvases','My Canvases',{kind:'canvases'}),
    profile('p-book','Thesis',{kind:'project',projectId:'book'},now-600000,3,'Two chapters are ready.'),
    profile('p-shop','Bakery site',{kind:'project',projectId:'shop'},now-20000,2,'I found the summer menu.'),
    profile('penecho','PenEcho',{kind:'all'})
  ];
  const history = new Map();
  for (const b of bots) history.set(b.id,b.last ? [{id:'first',seq:1,rev:0,role:'bot',from:'computer',...b.last}] : []);
  return async (url,{method='GET',body}={}) => {
    const u = new URL(url,'http://localhost');
    if (!/^\/api\/(lines|v1)\/bots(\/|$)/.test(u.pathname)) throw Error(url);
    const [,id,action] = u.pathname.split('/bots')[1].split('/');
    const data = body ? JSON.parse(body) : {};
    const json = Response.json.bind(Response);
    if (limit && method !== 'GET' && action !== 'read') return json({code:'BOT_LIMIT',limit,used:limit==='cloud'?1:3,max:limit==='cloud'?1:3,plan:'free'},{status:409});
    if (!id && method==='GET') return json({bots,limits:{plan:'free',local:{used:limit==='local'?3:2,max:3},sync:{used:limit==='sync'?3:2,max:3}}});
    if (!id) {
      const bot = {...profile('b-'+String(bots.length).padStart(12,'0'),data.name,data.scope),...data};
      bots.push(bot); history.set(bot.id,[]);
      return json({bot});
    }
    const bot = bots.find(b=>b.id===id);
    if (!bot) return json({code:'BOT_NOT_FOUND'},{status:404});
    if (method==='PATCH') Object.assign(bot,data);
    if (method==='DELETE') bot.archivedAt=Date.now();
    if (action==='restore') bot.archivedAt=0;
    if (action==='read') { bot.readSeq=data.seq; bot.unread=0; }
    if (action!=='messages') return json({bot});
    const messages = history.get(id);
    if (method==='GET') {
      const rows = messages.filter(m=>m.seq>Number(u.searchParams.get('after')));
      const count = Number(u.searchParams.get('limit')) || 50;
      return json({messages:rows.slice(0,count),more:rows.length>count});
    }
    const add = m => {
      const seq = messages.length+1, at = Date.now();
      bot.startedAt ||= at; bot.last={at,text:m.text || m.card?.title};
      messages.push({seq,id:String(seq),rev:0,from:'computer',at,...m});
      return messages.at(-1);
    };
    add({...data,role:'user'});
    return new Response(new ReadableStream({async start(controller) {
      const emit = (event,value) => controller.enqueue(new TextEncoder().encode('event: '+event+'\ndata: '+JSON.stringify(value)+'\n\n'));
      emit('typing',{});
      if (error) emit('error',{message:'No agent',code:'BOT_NO_AGENT'});
      else {
        const wait = () => new Promise(resolve=>setTimeout(resolve,delay));
        await wait(); emit('delta',{text:'On it. '});
        await wait(); emit('delta',{text:'I’ll update the menu.'});
        const message = add({role:'bot',text:'On it. I’ll update the menu.',card:{type:'task',projectId:'shop',line:'menu',work:'work-1',title:'Update the summer menu',state:'running'}});
        emit('message',{message}); emit('done',{messageId:message.id});
      }
      controller.close();
    }}),{headers:{'Content-Type':'text/event-stream'}});
  };
}
if (typeof module !== 'undefined') module.exports = fakeBotsApi;
