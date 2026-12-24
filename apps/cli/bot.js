"use strict";
const usage = 'penecho bot [list|say BOT "message"|watch [BOT]] [--port PORT] [--json]\n';
async function bot(argv, { output, server, fetchImpl = fetch }) {
  if (argv.includes("--help")) { output.write(usage); return 0; }
  const values = {}, words = [], options = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--json") values.json = true;
    else if (["--port","--config"].includes(arg)) {
      if (++i === argv.length) throw Error("Missing value for " + arg);
      options.push(arg,argv[i]);
    } else if (arg.startsWith("--")) throw Error("Unknown option " + arg);
    else words.push(arg);
  }
  const command = words.shift() || "list", id = words.shift(), text = words.join(" ").trim();
  if (!["list","say","watch"].includes(command) || command === "list" && id || (command === "say") !== Boolean(text)) throw Error(usage);
  const port = server(options);
  const origin = "http://127.0.0.1:" + port;
  const write = (data,human) => output.write((values.json ? JSON.stringify(data) : human) + "\n");
  async function request(path, body, stream = false) {
    const res = await fetchImpl(origin + "/api/lines" + path,{ method:body ? "POST" : "GET", headers:{ origin,"content-type":"application/json" },body:body && JSON.stringify(body),redirect:"error" });
    if (stream && res.ok) return res.body;
    const data = await res.json();
    if (!res.ok) throw Error(data.error || data.code || "Bot request failed.");
    return data;
  }
  if (command === "list") {
    const { bots } = await request("/bots");
    for (const item of bots) write(item,item.id+" · "+item.name+" · "+item.unread+" unread");
    return 0;
  }
  const stream = command === "watch" ? await request("/events",null,true) :
    await request("/bots/"+encodeURIComponent(id)+"/messages",{ id:require("node:crypto").randomUUID(),text },true);
  let buf = "";
  for await (const chunk of stream.pipeThrough(new TextDecoderStream())) {
    const frames = (buf + chunk).split(/\r?\n\r?\n/);
    buf = frames.pop();
    for (const frame of frames) {
      const event = frame.match(/^event: *(.*)$/m)?.[1];
      if (!["bot-message","message","error"].includes(event)) continue;
      const data = JSON.parse(frame.match(/^data: *(.*)$/m)[1]);
      if (event === "error") throw Error(data.message);
      if (event === "bot-message") {
        if (!id || id === data.botId) write(data,data.botId+" · "+data.role+" · "+data.unread+" unread");
      } else if (data.message.role !== "user") write(data.message,data.message.text);
    }
  }
  return 0;
}
module.exports = { bot };
