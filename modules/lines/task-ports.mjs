// The one adapter between existing Lines storage/execution and the application
// modules. No kernel consumer receives Service or its mutable registry.
import { fail } from "../../packages/kernel/errors.mjs";
import F from "../projects/format.js";
import LINE_STATUS from "../../packages/shared/line-status.js";

export function createTaskPorts({ service, open }) {
  const projectOf = async id => { await open(); return service.store.get(id); };
  const linesOf = async project => { const { state } = await service.cachedStateAsync(project); return [...state.lines, ...state.backlog, ...state.landed]; };
  const lineOf = async (project, task) => (await linesOf(project)).find(one => [one.id, one.slug, one.code].includes(task)) || fail("no_task", `There is no Task "${task}" in ${project.name}.`, { status:404 });
  const resolve = (project, task) => service.taskBySlug(project, task) || lineOf(project, task);
  const projectQueries = Object.freeze({
    async projects(archived) {
      await open();
      return service.store.projects.filter(p => archived || !p.archived).map(({ id, name, docsPath, codePaths, archived }) =>
        ({ id, name, docsPath, codePaths:codePaths?.slice(0, 1), archived }));
    },
    async summary(id) { return service.summaryOfAsync(service.store.get(id)); },
    async list(id) {
      const project = await projectOf(id);
      return { id:project.id, name:project.name, lines:await linesOf(project) };
    },
    async task(id, task) {
      const project = await projectOf(id), line = await resolve(project, task);
      const last = line.stations.findLast(one => LINE_STATUS.isWork(one) && one.state === "done");
      return { id:project.id, line, ...(last ? { result:service.stationResult(project, last)?.text || last.text || "" } : {}) };
    },
  });
  const taskCommands = Object.freeze({
    async add({ project:id, task, text, title }) {
      const project = await projectOf(id), saved = await service.saveUnsent(project, { text, title, topic:task ? (await resolve(project, task)).id : "new" });
      return { project:project.id, task:saved.slug, ask:saved.step, added:saved.added ? "ask" : "task" };
    },
  });
  const runControl = Object.freeze({
    async start({ project:id, task, ask, agent }) {
      const project = await projectOf(id), line = await resolve(project, task), step = ask || service.parsedDoc(project, line.id).steps.find(F.isUnsent)?.id;
      if (!step) fail("nothing_to_send", "Every Ask of this Task was sent already.", { status:409 });
      await service.runUnsent(project, line.id, { step, ...(agent ? { agent } : {}) });
      return { project:project.id, task:line.id, ask:step, started:true };
    },
    async stop({ project:id, task }) {
      const project = await projectOf(id), line = await resolve(project, task);
      await service.stopWork(project, line.id);
      return { project:project.id, task:line.id, stopped:true };
    },
  });
  const taskEvents = Object.freeze({
    subscribe(tell) {
      service.tell = tell;
      for (const one of service.untold?.splice(0) || []) tell(...one);
      return () => { if (service.tell === tell) service.tell = null; };
    },
  });
  return { projectQueries, taskCommands, runControl, taskEvents };
}
