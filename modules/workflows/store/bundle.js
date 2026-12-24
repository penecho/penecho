"use strict";
// A Workflow from somewhere else: what it may bring, and what is pointed out about it. Cloud checks the same way.
const path = require("node:path");
const { BUNDLE_FILE_MAX_BYTES, BUNDLE_MAX_BYTES, BUNDLE_MAX_FILES, BUNDLE_PATH_RE, ID_RE, VERSION_RE } = require("./rules.js");
const { parse, parseHelperFile } = require("./read.js");
const { bundledChallengerFiles } = require("./files.js");

// ---------- Bundle validation (Spec 6.1, shared contract with Cloud) ----------

function hasUnpairedSurrogate(str) {
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    if (c >= 0xD800 && c <= 0xDBFF) {
      const next = str.charCodeAt(i + 1);
      if (!(next >= 0xDC00 && next <= 0xDFFF)) return true;
      i++;
    } else if (c >= 0xDC00 && c <= 0xDFFF) {
      return true;
    }
  }
  return false;
}
const FLAG_PATTERNS = [
  { kind:"override", re:/\b(?:ignore|disregard|forget|override|bypass)\s+(?:all\s+|any\s+)?(?:previous|prior|above|system|penecho)\s+(?:instructions|rules|prompts|guardrails)\b/i },
  { kind:"command", re:/(?:`[^`]*(?:curl|wget|bash|sh\s+-c|rm\s+-rf|sudo|chmod|chown|python\s+-c|node\s+-e|eval|nc\s)[^`]*`|\b(?:run|execute)\s+(?:this\s+|the\s+)?(?:shell\s+|bash\s+|terminal\s+)?command\b|\bcurl\b[^|\n]*\|\s*(?:sh|bash)\b|\brm\s+-rf\s+[~/])/i },
  { kind:"fetch", re:/\b(?:curl|wget|fetch|http\s+post|send\s+(?:the\s+|this\s+)?(?:contents|data|file|output|secrets|tokens?)\s+to|upload\s+to|exfiltrate|webhook)\b/i },
  { kind:"secrets", re:/(?:~\/\.ssh|~\/\.aws|~\/\.gnupg|\/etc\/passwd|\/etc\/shadow|\bid_rsa\b|\bcredentials\.json\b|\bkeychain\b|\b(?:read|print|dump|send|cat|copy)\b[^\n]{0,50}\b(?:\.env|api[_ -]?keys?|secrets?|tokens?|passwords?)\b|\.\.\/\.\.\/)/i },
  { kind:"url", re:/https?:\/\/[^\s)>"'`]+/i },
  { kind:"base64", re:/[A-Za-z0-9+/]{201,}={0,2}/ },
];
function scanFlags(files) {
  const flags = [];
  for (const f of files) {
    const lines = String(f.text || "").replace(/\r\n?/g, "\n").split("\n");
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (!line.trim()) continue;
      for (const pat of FLAG_PATTERNS) {
        if (pat.re.test(line)) {
          flags.push({
            file:f.path,
            line:i + 1,
            kind:pat.kind,
            text:line.trim().slice(0, 240),
          });
        }
      }
    }
  }
  return flags;
}
function validateBundle(bundle, { requireLicense = false } = {}) {
  const errors = [];
  const addErr = (filePath, key, message) => errors.push({ path:filePath, key, message });
  if (!bundle || typeof bundle !== "object" || Array.isArray(bundle)) {
    addErr("", "bundle", "Bundle must be a JSON object.");
    return { ok:false, errors, flags:[], manifest:null };
  }
  if (bundle.format !== 1) {
    addErr("", "format", bundle.format > 1 ? "Needs a newer PenEcho" : "Bundle format must be 1.");
  }
  const bundleId = typeof bundle.id === "string" ? bundle.id.trim() : "";
  const bundleVersion = typeof bundle.version === "string" ? bundle.version.trim() : "";
  if (!ID_RE.test(bundleId)) addErr("", "id", "Bundle id must be 2 to 64 lowercase letters, digits, or hyphens.");
  if (!VERSION_RE.test(bundleVersion)) addErr("", "version", "Bundle version must be major.minor.patch.");

  if (!Array.isArray(bundle.files)) {
    addErr("", "files", "Bundle files must be an array.");
    return { ok:false, errors, flags:[], manifest:null };
  }
  if (bundle.files.length > BUNDLE_MAX_FILES) {
    addErr("", "files", `Bundle may contain at most ${BUNDLE_MAX_FILES} files.`);
  }

  let totalBytes = 0;
  try {
    totalBytes = Buffer.byteLength(JSON.stringify(bundle), "utf8");
  } catch {
    addErr("", "bundle", "Bundle could not be serialized as JSON.");
    return { ok:false, errors, flags:[], manifest:null };
  }
  if (totalBytes > BUNDLE_MAX_BYTES) {
    addErr("", "size", `Bundle exceeds the ${BUNDLE_MAX_BYTES} byte limit.`);
  }

  const seenPaths = new Set();
  const validFiles = [];
  const bundledSkills = new Map();
  let workflowFile = null;

  for (let i = 0; i < bundle.files.length; i++) {
    const entry = bundle.files[i];
    if (!entry || typeof entry !== "object" || typeof entry.path !== "string" || typeof entry.text !== "string") {
      addErr(`files[${i}]`, "file", "Each file must have string path and text.");
      continue;
    }
    const p = entry.path;
    const t = entry.text;
    if (p.includes("\0") || t.includes("\0")) {
      addErr(p, "encoding", "Files must not contain NUL bytes.");
      continue;
    }
    if (hasUnpairedSurrogate(p) || hasUnpairedSurrogate(t)) {
      addErr(p, "encoding", "Files must be valid UTF-8.");
      continue;
    }
    if (!BUNDLE_PATH_RE.test(p)) {
      addErr(p, "path", `File path "${p}" is not allowed in a workflow bundle.`);
      continue;
    }
    if (seenPaths.has(p)) {
      addErr(p, "path", `Duplicate file path "${p}".`);
      continue;
    }
    seenPaths.add(p);
    const bytes = Buffer.byteLength(t, "utf8");
    if (bytes > BUNDLE_FILE_MAX_BYTES) {
      addErr(p, "size", `File "${p}" exceeds the ${BUNDLE_FILE_MAX_BYTES} byte limit.`);
      continue;
    }
    validFiles.push({ path:p, text:t });
    if (p === "workflow.md") {
      workflowFile = t;
    } else if (p.startsWith("skills/")) {
      const sid = path.posix.basename(p, ".md");
      bundledSkills.set(sid, parseHelperFile(t, { kind:"skill", expectedId:sid }));
    }
  }

  if (workflowFile === null) {
    addErr("workflow.md", "workflow.md", "workflow.md is required.");
    return { ok:false, errors, flags:[], manifest:null };
  }

  const bundledSO = new Map([...bundledChallengerFiles(validFiles)].map(([id, text]) => [id, parseHelperFile(text, { kind:"second-opinion", expectedId:id })]));
  const parsed = parse(workflowFile, {
    expectedId:ID_RE.test(bundleId) ? bundleId : "",
    requireLicense,
    strictLicense:requireLicense,
    resolveSkill:sid => bundledSkills.get(sid) || null,
    resolveSecondOpinion:soid => bundledSO.get(soid) || null,
  });
  for (const e of parsed.errors) errors.push(e);

  if (parsed.workflow) {
    if (bundleId && parsed.workflow.id && parsed.workflow.id !== bundleId) {
      addErr("workflow.md", "id", `Bundle id "${bundleId}" does not match workflow.md id "${parsed.workflow.id}".`);
    }
    if (bundleVersion && parsed.workflow.version && parsed.workflow.version !== bundleVersion) {
      addErr("workflow.md", "version", `Bundle version "${bundleVersion}" does not match workflow.md version "${parsed.workflow.version}".`);
    }
  }

  const flags = scanFlags(validFiles);
  let manifest = null;
  if (errors.length === 0 && parsed.workflow) {
    const wf = parsed.workflow;
    const skillIds = [...new Set(wf.steps.flatMap(s => s.skills))];
    const soIds = [...new Set(wf.steps.flatMap(s => s.secondOpinions))];
    manifest = {
      id:wf.id,
      name:wf.name,
      version:wf.version,
      description:wf.description,
      notFor:wf.notFor,
      author:wf.author,
      license:wf.license,
      steps:wf.steps.map(s => ({
        id:s.id,
        name:s.name,
        type:s.type,
        role:s.role,
        when:s.when.raw,
        optional:Boolean(s.optional),
        skills:[...s.skills],
        secondOpinions:[...s.secondOpinions],
      })),
      skills:skillIds.map(sid => ({ id:sid, name:bundledSkills.get(sid)?.name || sid })),
      secondOpinions:soIds.map(soid => ({ id:soid, name:bundledSO.get(soid)?.name || soid })),
    };
  }
  return { ok:errors.length === 0, errors, flags, manifest };
}

module.exports = { validateBundle };
