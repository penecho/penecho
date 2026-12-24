"use strict";
const tiers = {direct_def:2,direct_call:1,inferred:0};
const lexical = (a,b) => a<b ? -1 : a>b ? 1 : 0;

function excluded(file) {
  return typeof file!=="string" || !file || /[\\\0]|^\/|^[a-z]:/i.test(file)
    || /(^|\/)(?:\.{1,2}|node_modules|\.git|\.penecho|dist|build|\.tmp[^/]*|\.cache|coverage|__pycache__)(?:\/|$)/i.test(file)
    || /(?:^|\/)(?:public\/lines\/bundle\.[^/]+|public\/build\/[^/]+|package-lock\.json|yarn\.lock|pnpm-lock\.yaml)$|\.min\./i.test(file);
}

function rankPageFiles(page,{entityId,sort="rank",liveFiles=[],outOfScopeFiles=[]}={}) {
  const records = new Map();
  const evidence = page.evidence?.length ? page.evidence : page.relatedFiles || [];
  const defaultRoot = page.scope?.rootId || evidence[0]?.rootId;
  const pins = new Set([...liveFiles,...outOfScopeFiles].map(item=>
    typeof item==="string" ? defaultRoot+":"+item : (item.rootId || defaultRoot)+":"+item.path));
  function add(item,flag) {
    const row = typeof item==="string"?{path:item}:item;
    if (!row || excluded(row.path)) return;
    const rootId = row.rootId || defaultRoot;
    const key = rootId+":"+row.path;
    const old = records.get(key);
    const ids = row.entityIds || (row.entityId?[row.entityId]:[]);
    if (!flag && entityId && !ids.includes(entityId) && !pins.has(key) && !row.liveEditing && !row.outOfScope) return;
    const tier = row.inferred || !Object.hasOwn(tiers,row.tier) ? "inferred" : row.tier;
    const best = old && tiers[old.tier]>=tiers[tier] ? old : {...row,tier};
    const entityIds = [...new Set([...(old?.entityIds || []),...ids])].sort();
    const count = Math.max(old?.inboundRefCount ?? -1,row.inboundRefCount ?? -1);
    records.set(key,{...best,rootId,path:row.path,entityIds,
      symbols:[...new Set([...(old?.symbols || []),...(row.symbols || [])])].sort(),
      linkedEntityCount:entityId?Number(entityIds.includes(entityId)):Math.max(entityIds.length,old?.linkedEntityCount || 0,row.linkedEntityCount || 0),
      inboundRefCount:count<0?null:count,isEntry:!!(old?.isEntry || row.isEntry),inferred:best.tier==="inferred",
      liveEditing:!!(old?.liveEditing || row.liveEditing || flag==="liveEditing"),
      outOfScope:!!(old?.outOfScope || row.outOfScope || flag==="outOfScope")});
  }
  for (const row of evidence) add(row);
  for (const row of liveFiles) add(row,"liveEditing");
  for (const row of outOfScopeFiles) add(row,"outOfScope");
  const pinned = row => Number(row.liveEditing || row.outOfScope);
  return [...records.values()].sort((a,b)=>{
    const links = b.linkedEntityCount-a.linkedEntityCount;
    const inbound = (b.inboundRefCount ?? -1)-(a.inboundRefCount ?? -1);
    return pinned(b)-pinned(a) || (sort==="inbound"?inbound:sort==="links"?links:0)
      || tiers[b.tier]-tiers[a.tier] || links || inbound || Number(b.isEntry)-Number(a.isEntry)
      || lexical(a.path,b.path) || lexical(a.rootId,b.rootId);
  });
}
module.exports = {rankPageFiles,excluded,tiers};
