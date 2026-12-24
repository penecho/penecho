"use strict";
// A part of a page's Structure diagram: the chosen nodes, the links among them and the
// frames that hold them. Everything else is left out, so the part is laid out on its own.
function structurePart(structure,keep) {
  const pick = (map,ids)=>Object.fromEntries(Object.entries(map || {}).filter(([id])=>ids.has(id)));
  const {semantic,elementMap} = structure;
  const nodes = semantic.nodes.filter(n=>keep.has(n.id));
  const groupIds = new Set(nodes.map(n=>n.group).filter(Boolean));
  const groups = (semantic.groups || []).filter(g=>groupIds.has(g.id));
  const domainIds = new Set([...groups.map(g=>g.domain),...nodes.map(n=>n.domain)].filter(Boolean));
  return {...structure,
    semantic:{...semantic,nodes,groups,edges:(semantic.edges || []).filter(e=>keep.has(e.from) && keep.has(e.to)),
      ...(semantic.domains && {domains:semantic.domains.filter(d=>domainIds.has(d.id))})},
    elementMap:{...elementMap,nodes:pick(elementMap.nodes,keep),...(elementMap.groups && {groups:pick(elementMap.groups,groupIds)})}};
}
// Chosen subsystems: the nodes bound to those regions, with the links inside and across them.
// One id, a comma-separated list or an iterable of ids. Null when the diagram has none there.
function structureArea(structure,regionIds) {
  const bound = structure?.elementMap?.nodes || {};
  const list = typeof regionIds==="string" ? regionIds.split(",") : [...(regionIds || [])];
  const chosen = new Set(list.map(id=>String(id).trim()).filter(Boolean));
  if (!chosen.size) return null;
  const keep = new Set(structure.semantic.nodes.filter(n=>chosen.has(bound[n.id]?.regionId)).map(n=>n.id));
  return keep.size ? structurePart(structure,keep) : null;
}
module.exports = {structurePart,structureArea};
