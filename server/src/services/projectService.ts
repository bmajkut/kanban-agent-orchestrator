import { eq } from "drizzle-orm";
import { nanoid } from "nanoid";
import { db } from "../db/index.ts";
import { projects, stages, type Project } from "../db/schema.ts";
import { getMeta, setMeta } from "../db/maintenance.ts";
import { DEFAULT_AGENT_TYPE } from "../agent/agentTypes.ts";
import * as gitSvc from "../git/gitService.ts";

export const DEFAULT_STAGES = ["Todo", "In Progress", "In Review", "Done"];

export function insertProject(values: {
  name: string;
  repoPath: string;
  defaultBranch: string;
  defaultAgentType: string;
  baseFromRemote?: boolean;
  branchPrefix?: string;
}): Project {
  const id = nanoid();
  db.insert(projects).values({ id, ...values }).run();
  DEFAULT_STAGES.forEach((name, i) => {
    db.insert(stages).values({ id: nanoid(), projectId: id, name, position: i }).run();
  });
  return db.select().from(projects).where(eq(projects.id, id)).get()!;
}

// A board for work that doesn't touch any repository, created once — the user may rename or
// delete it like any other project.
export function seedGeneralBoard(): void {
  if (getMeta("general_board_seeded")) return;
  const all = db.select().from(projects).all();
  if (!all.some((p) => !p.repoPath)) {
    insertProject({
      name: "General",
      repoPath: "",
      defaultBranch: "",
      defaultAgentType: all[0]?.defaultAgentType || DEFAULT_AGENT_TYPE,
      baseFromRemote: false,
    });
  }
  setMeta("general_board_seeded", "1");
}

export async function serializeProject(p: Project) {
  return {
    ...p,
    repoPath: p.repoPath || null,
    defaultBranch: p.defaultBranch || null,
    hasRepo: !!p.repoPath,
    available: p.repoPath ? await gitSvc.isGitRepo(p.repoPath) : true,
  };
}
