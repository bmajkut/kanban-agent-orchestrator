import "./helpers.ts";
import { eq } from "drizzle-orm";
import { db } from "../src/db/index.ts";
import { agentJobs, projects, tasks } from "../src/db/schema.ts";
import { api } from "../src/routes/api.ts";
import { activateForTests, idle, tick } from "../src/team/dispatcher.ts";
import { syncProject } from "../src/team/monitor.ts";
import { REPO, initRepo, publishPrRefs } from "./helpers.ts";

export { db, api, tick, idle };
export async function call(method: string, path: string, body?: unknown): Promise<any> {
  const r = await api.request(path, { method, body: body === undefined ? undefined : JSON.stringify(body) });
  return r.json();
}
export async function good(method: string, path: string, body?: unknown): Promise<any> {
  const r = await call(method, path, body);
  if (!r.ok) throw new Error(`${method} ${path}: ${r.error}`);
  return r.data;
}
export let P = "";
export async function setup(automation: any = {}, enable?: any) {
  initRepo();
  P = (await good("POST", "/projects", { name: "app", repoPath: REPO, defaultBranch: "main" })).id;
  await good("POST", `/projects/${P}/team`);
  // Most tests are about the cycle itself, so labels are not required unless a test asks for them.
  await good("PATCH", `/projects/${P}/automation`, { labelIssues: false, labelPrs: false, ...automation });
  await good("POST", `/projects/${P}/automation/enable`, enable);
  await syncProject(P);
  activateForTests();
  return P;
}
export async function settle(ms = 20_000) {
  const end = Date.now() + ms;
  let quiet = 0;
  while (quiet < 3) {
    if (Date.now() > end) throw new Error("akcje nie zakończyły się w czasie");
    tick();
    await new Promise((r) => setTimeout(r, 30));
    quiet = idle() ? quiet + 1 : 0;
  }
}
// Pełny krok świata: odczytaj GitHuba i wykonaj wszystko, co z tego wynika.
export async function step() {
  publishPrRefs();
  await syncProject(P);
  await settle();
}
export const task = (title: string) => db.select().from(tasks).where(eq(tasks.projectId, P)).all().find((t) => t.title.includes(title))!;
export const jobs = (kind?: string) => db.select().from(agentJobs).all().filter((j) => !kind || j.kind === kind);
export const project = () => db.select().from(projects).where(eq(projects.id, P)).get()!;
