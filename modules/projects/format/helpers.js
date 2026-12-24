"use strict";
// Challengers, skills and workflows chosen for an Ask.

// The Challengers the person chose for an Ask (challengers.js): once its Work is done, PenEcho has them challenge it, once, and hands
// what they found back to the Work's agent. On a line of their own in the Ask, by name:
//   > Challenger · UI design · Slides design
// The two Asks PenEcho writes for that say so in a comment, with the Work that was challenged:
//   <!-- penecho-challenge: brief work-3 -->      what the Challenger is asked
//   <!-- penecho-challenge: feedback work-3 -->   its findings, handed back to that Work's agent
const CHALLENGER = /^>\s*Challenger((?: · [^·\n]+)+)\s*$/;
const CHALLENGE = /^<!-- penecho-challenge: (brief|feedback) ([a-z0-9-]+) -->$/;
const CHALLENGE_VIA = "Challenger", CHALLENGERS_MOST = 3;
const isChallengerLine = line => CHALLENGER.test(line);
const challengerName = name => String(name ?? "").replace(/[·\n\r<>\[\]]/g, " ").replace(/\s+/g, " ").trim().slice(0, 60);
function challengerLine(names) {
  const list = [...new Set((Array.isArray(names) ? names : []).map(challengerName).filter(Boolean))].slice(0, CHALLENGERS_MOST);
  return list.length ? `> Challenger${list.map(name => ` · ${name}`).join("")}` : "";
}
function challengersOfBody(body) {
  const m = String(body || "").split("\n").map(line => line.match(CHALLENGER)).find(Boolean);
  return m ? m[1].split(" · ").map(x => x.trim()).filter(Boolean) : [];
}
// The Skills the person picked for an Ask, or that are always on (skills.js). On a line of their own in the Ask, by name:
//   > Skill · Plain words · Tests with every change
const SKILL = /^>\s*Skill((?: · [^·\n]+)+)\s*$/;
const SKILLS_MOST = 5;
const isSkillLine = line => SKILL.test(line);
const skillName = challengerName;
function skillLine(names) {
  const list = [...new Set((Array.isArray(names) ? names : []).map(skillName).filter(Boolean))].slice(0, SKILLS_MOST);
  return list.length ? `> Skill${list.map(name => ` · ${name}`).join("")}` : "";
}
function skillsOfBody(body) {
  const m = String(body || "").split("\n").map(line => line.match(SKILL)).find(Boolean);
  return m ? m[1].split(" · ").map(x => x.trim()).filter(Boolean).slice(0, SKILLS_MOST) : [];
}
function challengeOfBody(body) {
  const m = String(body || "").split("\n").map(line => line.match(CHALLENGE)).find(Boolean);
  return m ? { role:m[1], work:m[2] } : null;
}
const challengeMark = (role, work) => `<!-- penecho-challenge: ${role} ${work} -->`;
const WORKFLOW_VIA = "Workflow";
const WORKFLOW_MARK = /^<!-- penecho-workflow: (run="\d+" step="[a-z0-9-]{1,32}"(?:\s+(?:round="\d+"|retry="\d+"|loop="[a-z0-9-]{1,32}"|gen="\d+"))*) -->$/;
const WORKFLOW_PICK = /^<!-- penecho-workflow-pick: ([a-z0-9-]{2,64}) -->$/;
// Strip legacy panel comment markers when reading historical Tasks.
const LEGACY_PANEL_MARK = /^<!-- penecho-panel: (.+) -->$/;
function workflowMark(run, step, retry = 0, extra = null) {
  const parts = [`run="${Number(run) || 1}"`, `step="${String(step || "")}"`];
  if (extra && Number(extra.round) > 0) parts.push(`round="${Number(extra.round)}"`);
  if (retry) parts.push(`retry="${Number(retry)}"`);
  if (extra && extra.loop) parts.push(`loop="${String(extra.loop)}"`);
  if (extra && Number(extra.gen) > 1) parts.push(`gen="${Number(extra.gen)}"`);
  return `<!-- penecho-workflow: ${parts.join(" ")} -->`;
}
const workflowPickMark = id => (/^[a-z0-9-]{2,64}$/.test(String(id || "")) ? `<!-- penecho-workflow-pick: ${id} -->` : "");
function workflowOfBody(body) {
  const m = String(body || "").split("\n").map(line => line.match(WORKFLOW_MARK)).find(Boolean);
  if (!m) return null;
  const attrs = {};
  for (const [, k, v] of m[1].matchAll(/([a-z]+)="([^"]*)"/g)) attrs[k] = v;
  if (!attrs.run || !attrs.step) return null;
  return {
    run:Number(attrs.run),
    step:attrs.step,
    ...(attrs.round ? { round:Number(attrs.round) } : {}),
    ...(attrs.retry ? { retry:Number(attrs.retry) } : {}),
    ...(attrs.loop ? { loop:attrs.loop } : {}),
    ...(attrs.gen ? { gen:Number(attrs.gen) } : {}),
  };
}
function workflowPickOfBody(body) {
  const m = String(body || "").split("\n").map(line => line.match(WORKFLOW_PICK)).find(Boolean);
  return m ? m[1] : "";
}

module.exports = { CHALLENGER, CHALLENGE, CHALLENGE_VIA, CHALLENGERS_MOST, isChallengerLine, challengerName, challengerLine, challengersOfBody, SKILL, SKILLS_MOST, isSkillLine, skillName, skillLine, skillsOfBody, challengeOfBody, challengeMark, WORKFLOW_VIA, WORKFLOW_MARK, WORKFLOW_PICK, LEGACY_PANEL_MARK, workflowMark, workflowPickMark, workflowOfBody, workflowPickOfBody };
