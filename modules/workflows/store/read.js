"use strict";
// Reading a WORKFLOW.md file, and writing it back.
const F = require("../../projects/format.js");
const { ALLOWED_LICENSES, HELPER_ID_RE, ID_RE, LOOP_HEAD_RE, ON_LIMIT_MODES, ROLE_ID_RE, SKIP_WHEN_MODES, STEP_ID_RE, STEP_TYPES_V1, STEP_TYPES_V2, TEXT_MAX, UNTIL_RE, VERDICT_MODES, VERSION_RE, WHEN_RE, splitCsv } = require("./rules.js");

function parseWhen(raw) {
  const value = String(raw || "always").trim() || "always";
  const m = value.match(WHEN_RE);
  if (!m) return null;
  if (!m[1]) return { raw:"always", kind:"always", step:"" };
  const step = m[1].toLowerCase();
  const kind = /P1/i.test(m[2]) ? "p0p1" : "p0";
  return { raw:`${step} found ${kind === "p0p1" ? "P0 or P1" : "P0"}`, kind, step };
}
function parseUntil(raw) {
  const value = String(raw || "").trim();
  if (!value) return null;
  const m = value.match(UNTIL_RE);
  if (!m) return null;
  const step = m[1].toLowerCase();
  const cond = m[2].toLowerCase().replace(/\s+/g, " ");
  if (cond === "checks pass") return { raw:`${step} checks pass`, step, kind:"checks" };
  if (cond === "clean") return { raw:`${step} clean`, step, kind:"p0p1" };
  return { raw:`${step} no P0`, step, kind:"p0" };
}
function parseKvAndBrief(lines) {
  const kv = {};
  let i = 0;
  while (i < lines.length && !lines[i].trim()) i++;
  while (i < lines.length) {
    const m = lines[i].match(/^-\s*([a-z][a-z0-9 -]*?)\s*:\s*(.*)$/i);
    if (!m) break;
    kv[m[1].trim().toLowerCase()] = m[2].trim();
    i++;
  }
  const brief = lines.slice(i).join("\n").trim();
  return { kv, brief };
}
function splitSections(body) {
  const lines = String(body || "").replace(/\r\n?/g, "\n").split("\n");
  const sections = [];
  let inFence = false, fenceChar = "", fenceLen = 0;
  let preamble = [];
  let current = null;
  for (const line of lines) {
    const fm = line.match(/^ {0,3}(`{3,}|~{3,})/);
    if (fm) {
      if (!inFence) { inFence = true; fenceChar = fm[1][0]; fenceLen = fm[1].length; }
      else if (fm[1][0] === fenceChar && fm[1].length >= fenceLen && !line.slice(line.indexOf(fm[1]) + fm[1].length).trim()) {
        inFence = false;
      }
    }
    if (!inFence && /^##\s+/.test(line)) {
      if (current) sections.push(current);
      current = { heading:line.replace(/^##\s+/, "").trim(), lines:[] };
      continue;
    }
    if (current) current.lines.push(line);
    else preamble.push(line);
  }
  if (current) sections.push(current);
  return { preamble:preamble.join("\n").trim(), sections };
}
function splitLoopChildren(loopLines) {
  const headerLines = [];
  const children = [];
  let inFence = false, fenceChar = "", fenceLen = 0;
  let current = null;
  let nestedLoopError = false;
  for (const line of loopLines) {
    const fm = line.match(/^ {0,3}(`{3,}|~{3,})/);
    if (fm) {
      if (!inFence) { inFence = true; fenceChar = fm[1][0]; fenceLen = fm[1].length; }
      else if (fm[1][0] === fenceChar && fm[1].length >= fenceLen && !line.slice(line.indexOf(fm[1]) + fm[1].length).trim()) {
        inFence = false;
      }
    }
    if (!inFence && /^###\s+/.test(line)) {
      const heading = line.replace(/^###\s+/, "").trim();
      if (LOOP_HEAD_RE.test(heading)) {
        nestedLoopError = true;
        continue;
      }
      if (current) children.push(current);
      current = { heading, lines:[] };
      continue;
    }
    if (!inFence && /^####\s+/.test(line)) {
      const heading = line.replace(/^####\s+/, "").trim();
      if (LOOP_HEAD_RE.test(heading)) nestedLoopError = true;
    }
    if (current) current.lines.push(line);
    else headerLines.push(line);
  }
  if (current) children.push(current);
  return { headerLines, children, nestedLoopError };
}
function buildStepObject(heading, lines, loopMeta = null) {
  const cleanName = heading.replace(/^Step(?:\s+\d+)?\s*[·:\-–—]\s*/i, "").trim() || heading;
  const { kv, brief } = parseKvAndBrief(lines);
  const stepId = String(kv.id || "").trim();
  const type = String(kv.type || "").trim().toLowerCase();
  const role = String(kv.role || "").trim().toLowerCase();
  const skills = splitCsv(kv.skills);
  const secondOpinions = [...new Set([...splitCsv(kv.challengers), ...splitCsv(kv["second opinions"])])];
  const checks = splitCsv(kv.checks);
  const inputs = splitCsv(kv.inputs);
  const whenRaw = kv.when !== undefined ? kv.when : "always";
  const whenParsed = parseWhen(whenRaw);
  const continues = String(kv.continues || "").trim();
  const optional = /^(?:yes|true)$/i.test(String(kv.optional || "").trim());
  const thenRaw = String(kv.then || "continue").trim().toLowerCase() || "continue";
  const modelRaw = String(kv.model || "role").trim().toLowerCase() || "role";
  const verdictRaw = String(kv.verdict || "").trim().toLowerCase();
  const isChecking = type === "review" || checks.length > 0;

  const base = {
    id:stepId,
    name:cleanName,
    heading,
    type,
    role:role === "challenger" ? "second-opinion" : role,
    skills,
    secondOpinions,
    checks,
    isChecking,
    when:whenParsed || { raw:whenRaw, kind:"invalid", step:"" },
    whenRaw,
    continues,
    optional,
    then:thenRaw,
    model:modelRaw,
    brief,
  };

  if (inputs.length) base.inputs = inputs;
  if (verdictRaw) base.verdict = verdictRaw;
  if (kv["max questions"] !== undefined) base.maxQuestionsRaw = kv["max questions"];
  if (kv["skip when"] !== undefined) base.skipWhenRaw = kv["skip when"];

  if (loopMeta) {
    base.loopId = loopMeta.id;
    base.loopName = loopMeta.name;
    base.loopMaxRounds = loopMeta.maxRounds;
    base.loopUntil = loopMeta.until;
    base.loopOnLimit = loopMeta.onLimit;
    base.loopStepIndex = loopMeta.stepIndex;
  }

  return base;
}
function parse(text, opts = {}) {
  const errors = [];
  const addErr = (key, message, extra = null) => errors.push({ path:"workflow.md", key, message, ...(extra || {}) });
  const raw = String(text ?? "").replace(/\r\n?/g, "\n");
  if (!raw.trim()) {
    addErr("workflow", "workflow.md is empty.");
    return { ok:false, workflow:null, errors };
  }
  const { front, body } = F.splitFront(raw);
  const rawFormat = String(front.format || "").trim();
  const formatNum = /^\d+$/.test(rawFormat) ? Number(rawFormat) : NaN;
  let needsNewer = false;
  if (!Number.isInteger(formatNum) || formatNum < 1) {
    addErr("format", "format must be 1 or 2.");
  } else if (formatNum > 2) {
    needsNewer = true;
    addErr("format", "Needs a newer PenEcho");
  }
  const isV2 = formatNum === 2;
  const maxStepCount = isV2 ? 16 : 8;
  const maxRunsCap = isV2 ? 32 : 8;
  const allowedStepTypes = isV2 ? STEP_TYPES_V2 : STEP_TYPES_V1;

  const id = String(front.id || "").trim();
  if (!ID_RE.test(id)) addErr("id", "id must be 2 to 64 lowercase letters, digits, or hyphens.");
  else if (opts.expectedId && id !== opts.expectedId) addErr("id", `id "${id}" does not match folder id "${opts.expectedId}".`);

  const name = String(front.name || "").trim();
  if (!name) addErr("name", "name is required.");
  else if (name.length > 40) addErr("name", "name must be at most 40 characters.");

  const version = String(front.version || "").trim();
  if (!VERSION_RE.test(version)) addErr("version", "version must be major.minor.patch.");

  const description = String(front.description || "").trim();
  if (!description) addErr("description", "description is required.");
  else if (description.length > 200) addErr("description", "description must be at most 200 characters.");

  const notFor = String(front["not for"] || "").trim();
  if (!notFor) addErr("not for", "not for is required.");
  else if (notFor.length > 160) addErr("not for", "not for must be at most 160 characters.");

  const author = String(front.author || "").trim();
  if (author.length > 60) addErr("author", "author must be at most 60 characters.");

  const license = String(front.license || "").trim();
  if (opts.requireLicense) {
    if (!license || !ALLOWED_LICENSES.has(license)) {
      addErr("license", `license must be one of: ${[...ALLOWED_LICENSES].join(", ")}.`);
    }
  } else if (license && opts.strictLicense && !ALLOWED_LICENSES.has(license)) {
    addErr("license", `license must be one of: ${[...ALLOWED_LICENSES].join(", ")}.`);
  }
  const auto = front.auto === undefined ? true : !/^(?:no|false)$/i.test(String(front.auto).trim());

  const { preamble, sections } = splitSections(body);
  const titleMatch = preamble.match(/^#\s+(.+)$/m);
  const summary = preamble.replace(/^#\s+.+$/m, "").trim();

  const blocks = [];
  const steps = [];
  const next = [];
  const seenLoopIds = new Set();

  for (const sec of sections) {
    if (/^next$/i.test(sec.heading)) {
      for (const line of sec.lines) {
        const m = line.match(/^\s*-\s+(.+)$/);
        if (!m) continue;
        const item = m[1].trim();
        const bar = item.indexOf("|");
        if (bar < 0) continue;
        const label = item.slice(0, bar).trim().slice(0, 80);
        const ask = item.slice(bar + 1).trim().slice(0, 1200);
        if (label && ask && next.length < 3) next.push({ label, ask });
      }
      continue;
    }

    const loopMatch = sec.heading.match(LOOP_HEAD_RE);
    if (loopMatch) {
      if (!isV2) {
        addErr("loop", "Loop blocks require format: 2.");
        continue;
      }
      const loopName = String(loopMatch[1] || "").trim() || "Loop";
      const { headerLines, children, nestedLoopError } = splitLoopChildren(sec.lines);
      if (nestedLoopError) {
        addErr(`loops.${loopName}`, "Nested loops are not allowed (only 1-level ## Loop containers with ### Step children).");
      }
      const { kv } = parseKvAndBrief(headerLines);
      const rawLoopId = String(kv.id || "").trim() || F.slugify(loopName).slice(0, 32) || `loop-${blocks.length + 1}`;
      const prefix = `loops.${rawLoopId}`;
      if (!STEP_ID_RE.test(rawLoopId)) {
        addErr(`${prefix}.id`, `Loop id "${rawLoopId}" must be 1 to 32 lowercase letters, digits, or hyphens.`);
      } else if (seenLoopIds.has(rawLoopId)) {
        addErr(`${prefix}.id`, `Duplicate loop id "${rawLoopId}".`);
      } else {
        seenLoopIds.add(rawLoopId);
      }

      let maxRounds = 3;
      if (kv["max rounds"] !== undefined && kv["max rounds"] !== "") {
        const n = /^\d+$/.test(kv["max rounds"]) ? Number(kv["max rounds"]) : NaN;
        if (!Number.isInteger(n) || n < 1 || n > 12) addErr(`${prefix}.maxRounds`, `Loop "${rawLoopId}" max rounds must be an integer from 1 to 12.`);
        else maxRounds = n;
      }

      const untilRaw = String(kv.until || "").trim();
      const untilParsed = parseUntil(untilRaw);
      if (!untilRaw) {
        addErr(`${prefix}.until`, `Loop "${rawLoopId}" must specify until (<reviewStepId> checks pass | clean | no P0).`);
      } else if (!untilParsed) {
        addErr(`${prefix}.until`, `Loop "${rawLoopId}" has invalid until "${untilRaw}".`);
      }

      const onLimitRaw = String(kv["on limit"] || "pause").trim().toLowerCase() || "pause";
      if (!ON_LIMIT_MODES.has(onLimitRaw)) {
        addErr(`${prefix}.onLimit`, `Loop "${rawLoopId}" on limit must be pause, continue, or finish.`);
      }

      if (children.length < 1 || children.length > 6) {
        addErr(`${prefix}.steps`, `Loop "${rawLoopId}" must have between 1 and 6 ### Step children.`);
      }

      const loopSteps = children.map((child, childIdx) => {
        const st = buildStepObject(child.heading, child.lines, {
          id:rawLoopId,
          name:loopName,
          maxRounds,
          until:untilParsed,
          onLimit:ON_LIMIT_MODES.has(onLimitRaw) ? onLimitRaw : "pause",
          stepIndex:childIdx,
        });
        steps.push(st);
        return st;
      });

      // Validate that until references a mandatory review step inside this same loop.
      if (untilParsed) {
        const target = loopSteps.find(s => s.id === untilParsed.step);
        if (!target) {
          addErr(`${prefix}.until`, `Loop "${rawLoopId}" until names "${untilParsed.step}", which is not a step inside this loop.`);
        } else if (target.type !== "review") {
          addErr(`${prefix}.until`, `Loop "${rawLoopId}" until names "${untilParsed.step}", which must be a review step.`);
        } else if (target.optional) {
          addErr(`${prefix}.until`, `Loop "${rawLoopId}" until names "${untilParsed.step}", which cannot be optional.`);
        }
      }

      blocks.push({
        kind:"loop",
        id:rawLoopId,
        name:loopName,
        maxRounds,
        until:untilParsed || { raw:untilRaw, step:"", kind:"invalid" },
        onLimit:ON_LIMIT_MODES.has(onLimitRaw) ? onLimitRaw : "pause",
        steps:loopSteps,
      });
      continue;
    }

    const step = buildStepObject(sec.heading, sec.lines, null);
    steps.push(step);
    blocks.push({ kind:"step", step });
  }

  if (steps.length < 1 || steps.length > maxStepCount) {
    addErr("steps", `A workflow must have between 1 and ${maxStepCount} steps.`);
  }

  // Default max works: for format: 2, worst-case execution count across blocks clamped to 32.
  const worstCaseRuns = isV2
    ? blocks.reduce((sum, blk) => sum + (blk.kind === "loop" ? (blk.maxRounds || 3) * (blk.steps.length || 1) : 1), 0)
    : steps.length;
  const rawMaxWorks = front["max runs"] !== undefined ? String(front["max runs"]).trim()
    : front["max works"] !== undefined ? String(front["max works"]).trim() : "";
  const maxWorksKey = front["max runs"] !== undefined ? "max runs" : "max works";
  let maxWorks = Math.max(1, Math.min(maxRunsCap, worstCaseRuns || 1));
  if (rawMaxWorks) {
    const n = /^\d+$/.test(rawMaxWorks) ? Number(rawMaxWorks) : NaN;
    if (!Number.isInteger(n) || n < 1 || n > maxRunsCap) addErr(maxWorksKey, `${maxWorksKey} must be an integer from 1 to ${maxRunsCap}.`);
    else maxWorks = n;
  }

  const seenIds = new Map();
  steps.forEach((step, idx) => {
    const prefix = `steps.${step.id || idx + 1}`;
    if (!STEP_ID_RE.test(step.id)) {
      addErr(`${prefix}.id`, `Step ${idx + 1} id must be 1 to 32 lowercase letters, digits, or hyphens.`);
    } else if (seenIds.has(step.id)) {
      addErr(`${prefix}.id`, `Duplicate step id "${step.id}".`);
    } else if (seenLoopIds.has(step.id)) {
      addErr(`${prefix}.id`, `Step id "${step.id}" collides with a loop id.`);
    }

    if (step.type === "panel") {
      addErr(`${prefix}.type`, `Step "${step.id || idx + 1}" type "panel" is no longer supported; use normal/auto steps and let the agent open Subtasks when needed.`);
    } else if (!allowedStepTypes.has(step.type)) {
      addErr(`${prefix}.type`, isV2
        ? `Step "${step.id || idx + 1}" type must be normal, grill, review, or auto.`
        : `Step "${step.id || idx + 1}" type must be normal, auto, or review.`);
    }
    if (step.type !== "panel" && !ROLE_ID_RE.test(step.role)) {
      addErr(`${prefix}.role`, `Step "${step.id || idx + 1}" role is required.`);
    }
    if (step.then !== "continue" && step.then !== "ask") {
      addErr(`${prefix}.then`, `Step "${step.id || idx + 1}" then must be continue or ask.`);
    }
    if (step.model !== "role" && step.model !== "same") {
      addErr(`${prefix}.model`, `Step "${step.id || idx + 1}" model must be role or same.`);
    }
    if (step.type === "review" && !step.checks.length) {
      addErr(`${prefix}.checks`, `Review step "${step.id || idx + 1}" must specify checks.`);
    }
    if ((step.type === "normal" || step.type === "grill") && step.checks.length) {
      addErr(`${prefix}.checks`, `Step "${step.id || idx + 1}" has checks but type is ${step.type} (use review or auto).`);
    }
    if (idx === 0 && step.isChecking) {
      addErr(`${prefix}.type`, "The first step cannot be a checking step.");
    }
    if (step.when.kind === "invalid") {
      addErr(`${prefix}.when`, `Step "${step.id || idx + 1}" has invalid when "${step.whenRaw}".`);
    } else if (idx === 0 && step.when.kind !== "always") {
      addErr(`${prefix}.when`, "The first step must have when: always.");
    }

    for (const target of step.checks) {
      if (!seenIds.has(target)) {
        addErr(`${prefix}.checks`, `Step "${step.id || idx + 1}" checks "${target}", which is not an earlier step.`);
      }
    }
    if (Array.isArray(step.inputs)) {
      if (!isV2) addErr(`${prefix}.inputs`, `Step "${step.id || idx + 1}" inputs requires format: 2.`);
      for (const target of step.inputs) {
        if (!seenIds.has(target)) {
          addErr(`${prefix}.inputs`, `Step "${step.id || idx + 1}" inputs "${target}", which is not an earlier step.`);
        }
      }
    }
    if (step.when.kind !== "always" && step.when.kind !== "invalid") {
      const target = seenIds.get(step.when.step);
      if (!target) {
        addErr(`${prefix}.when`, `Step "${step.id || idx + 1}" when names "${step.when.step}", which is not an earlier step.`);
      } else if (!target.isChecking) {
        addErr(`${prefix}.when`, `Step "${step.id || idx + 1}" when names "${step.when.step}", which is not a checking step.`);
      }
    }
    if (step.continues) {
      if (step.continues === "self") {
        if (!isV2 || !step.loopId) {
          addErr(`${prefix}.continues`, `Step "${step.id || idx + 1}" continues: self is only allowed on steps inside a format: 2 Loop.`);
        }
      } else if (!seenIds.has(step.continues)) {
        addErr(`${prefix}.continues`, `Step "${step.id || idx + 1}" continues "${step.continues}", which is not an earlier step.`);
      }
    }

    // Verdict mode validation & auto-default for format: 2 review steps.
    if (step.verdict !== undefined) {
      if (!isV2) {
        addErr(`${prefix}.verdict`, `Step "${step.id || idx + 1}" verdict requires format: 2.`);
      } else if (step.type !== "review") {
        addErr(`${prefix}.verdict`, `Step "${step.id || idx + 1}" verdict is only valid on review steps.`);
      } else if (!VERDICT_MODES.has(step.verdict)) {
        addErr(`${prefix}.verdict`, `Step "${step.id || idx + 1}" verdict must be severity or checklist.`);
      }
    } else if (step.type === "review") {
      step.verdict = (step.loopUntil?.step === step.id && step.loopUntil?.kind === "checks") ? "checklist" : "severity";
    }

    // Grill options validation.
    if (step.maxQuestionsRaw !== undefined) {
      if (!isV2 || step.type !== "grill") {
        addErr(`${prefix}.maxQuestions`, `max questions is only valid on format: 2 grill steps.`);
      } else {
        const n = /^\d+$/.test(step.maxQuestionsRaw) ? Number(step.maxQuestionsRaw) : NaN;
        if (!Number.isInteger(n) || n < 1 || n > 8) addErr(`${prefix}.maxQuestions`, `Step "${step.id || idx + 1}" max questions must be an integer from 1 to 8.`);
        else step.maxQuestions = n;
      }
    } else if (step.type === "grill") {
      step.maxQuestions = 5;
    }
    if (step.skipWhenRaw !== undefined) {
      const sw = String(step.skipWhenRaw || "").trim().toLowerCase();
      if (!isV2 || step.type !== "grill") {
        addErr(`${prefix}.skipWhen`, `skip when is only valid on format: 2 grill steps.`);
      } else if (sw && !SKIP_WHEN_MODES.has(sw)) {
        addErr(`${prefix}.skipWhen`, `Step "${step.id || idx + 1}" skip when must be clear or never.`);
      } else if (sw) {
        step.skipWhen = sw;
      }
    }

    for (const sid of step.skills) {
      if (!HELPER_ID_RE.test(sid)) {
        addErr(`${prefix}.skills`, `Invalid Skill id "${sid}".`);
      } else if (opts.resolveSkill && !opts.resolveSkill(sid)) {
        addErr(`${prefix}.skills`, `Skill "${sid}" could not be found.`);
      }
    }
    for (const soid of step.secondOpinions) {
      if (!HELPER_ID_RE.test(soid)) {
        addErr(`${prefix}.secondOpinions`, `Invalid Challenger id "${soid}".`);
      } else if (opts.resolveSecondOpinion && !opts.resolveSecondOpinion(soid)) {
        addErr(`${prefix}.secondOpinions`, `Challenger "${soid}" could not be found.`);
      }
    }

    if (step.id && !seenIds.has(step.id)) seenIds.set(step.id, step);
  });

  const cleanStep = st => {
    const { whenRaw, maxQuestionsRaw, skipWhenRaw, ...rest } = st;
    return rest;
  };
  const cleanedSteps = steps.map(cleanStep);
  const stepByRef = new Map(steps.map((s, i) => [s, cleanedSteps[i]]));
  const cleanedBlocks = blocks.map(blk => (
    blk.kind === "loop"
      ? { ...blk, steps:blk.steps.map(s => stepByRef.get(s)) }
      : { kind:"step", step:stepByRef.get(blk.step) }
  ));

  const workflow = {
    format:Number.isInteger(formatNum) ? formatNum : 0,
    needsNewer,
    id,
    name:name || (titleMatch ? titleMatch[1].trim() : id),
    version,
    description,
    notFor,
    author,
    license,
    auto,
    maxWorks,
    summary,
    blocks:cleanedBlocks,
    steps:cleanedSteps,
    next,
    raw,
  };
  return { ok:errors.length === 0, workflow, errors };
}
function serializeWorkflow(wf) {
  const format = Number(wf?.format) === 2 ? 2 : 1;
  const fm = [
    "---",
    `format: ${format}`,
    `id: ${String(wf.id || "workflow").trim()}`,
    `name: ${String(wf.name || "").trim()}`,
    `version: ${String(wf.version || "1.0.0").trim()}`,
    `description: ${String(wf.description || "").replace(/\s+/g, " ").trim()}`,
    `not for: ${String(wf.notFor || "").replace(/\s+/g, " ").trim()}`,
    ...(wf.author ? [`author: ${String(wf.author).trim()}`] : []),
    ...(wf.license ? [`license: ${String(wf.license).trim()}`] : []),
    ...(wf.auto === false ? ["auto: no"] : []),
    ...(wf.maxWorks > 0 ? [`${format === 2 ? "max runs" : "max works"}: ${Number(wf.maxWorks)}`] : []),
    "---",
  ];
  const parts = [fm.join("\n"), `# ${String(wf.name || "Workflow").trim()}`];
  if (String(wf.summary || "").trim()) parts.push(String(wf.summary).trim());

  const renderStep = (st, level, num) => {
    const hashes = level === 3 ? "###" : "##";
    const head = [`${hashes} Step ${num} · ${String(st.name || `Step ${num}`).trim()}`];
    head.push(`- id: ${String(st.id || `step-${num}`).trim()}`);
    head.push(`- type: ${st.type || "normal"}`);
    if (st.role) head.push(`- role: ${st.role === "second-opinion" ? "challenger" : st.role}`);
    if (st.model === "same") head.push("- model: same");
    if (st.checks?.length) head.push(`- checks: ${st.checks.join(", ")}`);
    if (st.type === "review" && st.verdict && (format === 2 && st.verdict !== "severity")) head.push(`- verdict: ${st.verdict}`);
    if (st.inputs?.length) head.push(`- inputs: ${st.inputs.join(", ")}`);
    const whenStr = typeof st.when === "string" ? st.when : (st.when?.raw || "always");
    if (whenStr && whenStr !== "always") head.push(`- when: ${whenStr}`);
    if (st.continues) head.push(`- continues: ${st.continues}`);
    if (st.type === "grill" && st.maxQuestions && st.maxQuestions !== 5) head.push(`- max questions: ${st.maxQuestions}`);
    if (st.type === "grill" && st.skipWhen) head.push(`- skip when: ${st.skipWhen}`);
    if (st.optional) head.push("- optional: yes");
    if (st.then === "ask") head.push("- then: ask");
    if (st.skills?.length) head.push(`- skills: ${st.skills.join(", ")}`);
    const challengers = [...new Set([...(st.challengers || []), ...(st.secondOpinions || [])])];
    if (challengers.length) head.push(`- challengers: ${challengers.join(", ")}`);
    const brief = String(st.brief || "").trim();
    return brief ? `${head.join("\n")}\n\n${brief}` : head.join("\n");
  };

  const blocks = Array.isArray(wf.blocks) && wf.blocks.length
    ? wf.blocks
    : (wf.steps || []).map(step => ({ kind:"step", step }));

  let topNum = 0;
  for (const blk of blocks) {
    if (blk.kind === "loop") {
      const head = [`## Loop · ${String(blk.name || "Loop").trim()}`];
      if (blk.id) head.push(`- id: ${blk.id}`);
      if (blk.maxRounds) head.push(`- max rounds: ${blk.maxRounds}`);
      const untilStr = typeof blk.until === "string" ? blk.until : (blk.until?.raw || "");
      if (untilStr) head.push(`- until: ${untilStr}`);
      if (blk.onLimit) head.push(`- on limit: ${blk.onLimit}`);
      const childText = (blk.steps || []).map((st, idx) => renderStep(st, 3, idx + 1));
      parts.push([head.join("\n"), ...childText].join("\n\n"));
    } else if (blk.step) {
      topNum += 1;
      parts.push(renderStep(blk.step, 2, topNum));
    }
  }

  const nextItems = (wf.next || []).filter(n => n && (n.label || "").trim() && (n.ask || "").trim()).slice(0, 3);
  if (nextItems.length) {
    parts.push(`## Next\n${nextItems.map(n => `- ${n.label.trim()} | ${n.ask.trim()}`).join("\n")}`);
  }
  return parts.join("\n\n") + "\n";
}
function parseHelperFile(text, { kind = "skill", expectedId = "" } = {}) {
  const raw = String(text ?? "").replace(/\r\n?/g, "\n");
  const { front, body } = F.splitFront(raw);
  const id = String(front.id || expectedId || "").trim();
  const name = String(front.name || id).trim().slice(0, 60);
  const content = body.trim().slice(0, TEXT_MAX);
  const keywords = front.keywords ? splitCsv(front.keywords) : undefined;
  const kinds = front.kinds ? splitCsv(front.kinds) : undefined;
  const base = {
    id,
    name,
    version:String(front.version || "").trim(),
    description:String(front.description || "").trim(),
    author:String(front.author || "").trim(),
    source:String(front.source || "").trim(),
    license:String(front.license || "").trim(),
    stage:String(front.stage || "").trim(),
    sub:String(front.sub || "").trim(),
    applies:String(front.applies || "").trim(),
    practice:String(front.practice || "").trim(),
    example:String(front.example || "").trim(),
    ...(kinds ? { kinds } : {}),
    ...(keywords ? { keywords } : {}),
    ...(front.auto !== undefined ? { auto:!/^(?:no|false)$/i.test(String(front.auto).trim()) } : {}),
  };
  if (kind === "skill") {
    return {
      ...base,
      text:content,
      always:/^(?:yes|true)$/i.test(String(front.always || "").trim()),
      autopilotAlways:/^(?:yes|true)$/i.test(String(front["autopilot always"] || "").trim()),
    };
  }
  return {
    ...base,
    brief:content,
    runBy:String(front["run by"] || "").trim(),
  };
}
function serializeHelperFile(item, kind = "skill") {
  const lines = ["---"];
  const put = (k, v) => {
    const s = String(v ?? "").replace(/\r?\n/g, " ").trim();
    if (s) lines.push(`${k}: ${s}`);
  };
  put("id", item.id);
  put("name", item.name);
  put("version", item.version || "1.0.0");
  put("description", item.description || item.applies || "");
  put("author", item.author || "");
  put("source", item.source || "");
  put("license", item.license || "");
  if (kind === "skill") {
    if (item.always) put("always", "yes");
    if (item.autopilotAlways) put("autopilot always", "yes");
  } else {
    if (item.runBy) put("run by", item.runBy);
  }
  if (item.stage) put("stage", item.stage);
  if (Array.isArray(item.kinds) && item.kinds.length) put("kinds", item.kinds.join(", "));
  if (Array.isArray(item.keywords) && item.keywords.length) put("keywords", item.keywords.join(", "));
  if (item.applies) put("applies", item.applies);
  if (item.sub) put("sub", item.sub);
  if (item.practice) put("practice", item.practice);
  if (item.example) put("example", item.example);
  if (item.auto === false) put("auto", "no");
  lines.push("---", "");
  lines.push(String(kind === "skill" ? (item.text || "") : (item.brief || "")).trim());
  return lines.join("\n") + "\n";
}

module.exports = { parse, serializeWorkflow, parseHelperFile, serializeHelperFile };
