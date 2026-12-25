import { definePlugin } from "@penecho/plugin-sdk";

const MOST = 500, line = task => `- ${task.title}${task.agent ? ` (${task.agent})` : ""}`;

export default definePlugin({
  capabilities:{
    "week-review.write":async ({ days = 7 }, { call }) => {
      const since = new Date(Date.now() - days * 86_400_000).toISOString(), { projects } = await call("projects.list"), parts = [];
      let finished = 0, waiting = 0;
      for (const project of projects.filter(one => !one.missing)) {
        const { tasks } = await call("tasks.list", { project:project.project, limit:MOST });
        const done = tasks.filter(task => ["finished", "to-review"].includes(task.state) && task.updatedAt >= since), wait = tasks.filter(task => task.state === "needs-you");
        if (!done.length && !wait.length) continue;
        finished += done.length; waiting += wait.length;
        parts.push([`## ${project.name}`, ...(done.length ? ["", "Finished", ...done.map(line)] : []), ...(wait.length ? ["", "Waiting for you", ...wait.map(line)] : [])].join("\n"));
      }
      const text = [`# The last ${days} days`, "", `${finished} finished, ${waiting} waiting for you.`, ...parts.flatMap(part => ["", part])].join("\n");
      return { text, finished, waiting };
    },
  },
});
