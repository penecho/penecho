import { definePlugin } from "@penecho/plugin-sdk";

// Each service wants the words under another name.
export function bodyFor(address, text, event) {
  const { hostname } = new URL(address);
  if (/(?:^|\.)slack\.com$/.test(hostname)) return { text };
  if (/(?:^|\.)discord(?:app)?\.com$/.test(hostname)) return { content:text.slice(0, 2000), allowed_mentions:{ parse:[] } };
  if (/(?:^|\.)feishu\.cn$|(?:^|\.)larksuite\.com$/.test(hostname)) return { msg_type:"text", content:{ text } };
  if (/(?:^|\.)dingtalk\.com$|^qyapi\.weixin\.qq\.com$/.test(hostname)) return { msgtype:"text", text:{ content:text } };
  return { text, ...(event ? { event } : {}) };                                        // Teams, and an address of your own
}

async function send({ settings, fetch }, text, event) {
  if (!settings.address) throw new Error("Fill in the webhook address first.");
  const answer = await fetch(settings.address, { method:"POST", headers:{ "content-type":"application/json" }, body:JSON.stringify(bodyFor(settings.address, text, event)) });
  if (!answer.ok) throw new Error(`The address answered ${answer.status}.`);
}
const first = text => String(text || "").replace(/[*_`#]/g, "").trim().split("\n")[0].slice(0, 300);

export default definePlugin({
  on:{
    "task.finished":async (task, context) => {
      if (context.settings.finished === false || !context.settings.address) return;
      await send(context, [`${task.result === "done" ? "Finished" : "Stopped"}: ${task.title} (${task.projectName}, ${task.agent}, ${task.minutes} min)`, first(task.result === "done" ? task.summary : task.why)].filter(Boolean).join("\n"), { name:"task.finished", ...task });
    },
    "task.asked":async (task, context) => {
      if (context.settings.asked === false || !context.settings.address) return;
      await send(context, [`Needs your answer: ${task.title} (${task.projectName})`, first(task.question)].filter(Boolean).join("\n"), { name:"task.asked", ...task });
    },
  },
  capabilities:{ "task-webhook.send":async ({ text }, context) => { await send(context, text); return { text:"Sent." }; } },
});
