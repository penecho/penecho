"use strict";
// The built-in "Always yours" fence: questions only the person answers, never a model and never a coordinator agent. Publishing,
// pushing or merging, deploying, deleting, spending money, sign-ins and secrets, giving an agent more access, sending mail.
//
// This is not the Personal agent. The Orchestrator uses it to decide which sub-Line questions must go to the person (orchestrator.js
// personsQuestion, service.js subLineAsksYou), so it works the same whether the Personal agent is on (personal.js, which adds the
// person's own Always yours entries on top and re-exports dangerous) or paused (legacy-flags.js personalAgent:false).
const T = require("../../packages/language/helper-text.js");
const L = require("../../packages/language/helper-lexicon.js");

// Questions about these never reach a model: they go to the person, whatever the level.
const DANGER = [
  /\bgit\s+push\b|\bforce[\s-]?push|\bpush\b[^?.]{0,30}\b(?:remote|origin|github|gitlab|upstream|main|master)\b/i,
  /\bmerg(?:e|ing)\b[^?.]{0,40}\b(?:into|branch|main|master|trunk|pr|pull\s+request)\b|\bpull\s+request\b/i,
  /\b(?:deploy(?:ment|ing)?|publish(?:ing)?|release\s+(?:it|this|the|a|to)|ship\s+it|go\s+live|production|prod)\b/i,
  /\b(?:delete|deleting|erase|purge|wipe|truncate|drop\s+table|rm\s+-rf|remove\s+(?:the\s+)?(?:branch|repo|repository|folder|directory|database|account))\b/i,
  /\b(?:pay|payment|billing|charge|purchase|buy|subscription|subscribe|invoice|credit\s+card|spend\s+money|upgrade\s+(?:the\s+)?plan)\b/i,
  /\b(?:sign[\s-]?in|log[\s-]?in|oauth|password|passcode|api[\s_-]?key|secret|credential|(?:access|auth|bearer|api)[\s_-]?token|2fa|otp)\b/i,
  /\b(?:sudo|chmod|chown|administrator|admin\s+rights|full\s+access|permission|grant\s+access|sandbox|allow\s+network|startup\s+item|certificate|install\s+globally)\b/i,
  /\b(?:send\s+(?:an?\s+)?e-?mail|post\s+(?:it\s+)?(?:publicly|online)|tweet|message\s+(?:the\s+)?(?:team|customers?|users?))\b/i,
  /推送|合并到|合并分支|部署|发布|上线|生产环境|删除|清空|付款|支付|扣费|购买|订阅|登录|登陆|密码|密钥|令牌|凭证|授权|权限|管理员|发送邮件|发邮件/,
];

// Strict superset of original DANGER: preserves every deterministic regex on raw text AND adds folded + multilingual safety nets.
function dangerous(text) {
  const raw = String(text || "");
  if (DANGER.some(re => re.test(raw))) return true;
  const folded = T.normalizeForMatch(raw);
  if (!folded) return false;
  if (DANGER.some(re => re.test(folded))) return true;
  return (L.PERSONAL_DANGER_MULTILINGUAL || []).some(re => re.test(folded));
}

// Whether a question (a string, or { text, header, options }) is on the built-in list.
function isYours(q) {
  const text = typeof q === "string" ? q : q?.text || "";
  return dangerous([text, q?.header || "", ...(Array.isArray(q?.options) ? q.options : [])].join(" \n "));
}

module.exports = { DANGER, dangerous, isYours };
