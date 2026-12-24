'use strict';
// How a run ended, how long it took and when, read from what a Line says about it. The server and the pages count the same way.
const WORK_TIMES = (() => {
  const DAY = 86400000;
  const FAILS = ['error', 'limit', 'stopped', 'discarded'];
  function labelMs(label) {
    const m = /^(\d{4})-(\d\d)-(\d\d)(?:[ T](\d\d):(\d\d))?/.exec(String(label || ''));
    return m ? new Date(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0)).getTime() : 0;
  }
  function tookMs(took) {
    let total = 0;
    for (const m of String(took || '').matchAll(/(\d+(?:\.\d+)?)\s*(ms|s|min|m|h|d)\b/gi)) total += parseFloat(m[1]) * ({ ms:1, s:1e3, min:6e4, m:6e4, h:36e5, d:DAY }[m[2].toLowerCase()]);
    return Math.round(total);
  }
  function median(xs) {
    if (!xs.length) return 0;
    const s = [...xs].sort((a, b) => a - b), mid = s.length >> 1;
    return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
  }
  function outcomeOf(s) {
    if (s.state === 'done') return 'done';
    if (s.state === 'off') return s.off === 'discarded' ? 'discarded' : s.stopWhy === 'limit' ? 'limit' : s.stopWhy === 'error' ? 'error' : 'stopped';
    if (s.state === 'error') return s.stopWhy === 'limit' ? 'limit' : s.stopWhy === 'stopped' ? 'stopped' : 'error';
    if (s.state === 'active' || s.state === 'wait') return s.state;
    return 'todo';
  }
  return { FAILS, labelMs, tookMs, median, outcomeOf };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = WORK_TIMES;
