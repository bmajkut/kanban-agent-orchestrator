import { readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { CLAUDE_PROJECTS_DIR } from "../config.ts";

// Kasuje plik(i) sesji Claude Code dla danego session_id (przy usuwaniu workspace'a).
// Skanuje wszystkie katalogi projektów, bo munging cwd->nazwa katalogu bywa nietrywialny.
export function deleteClaudeSession(sessionId: string): void {
  if (!sessionId) return;
  let dirs: string[];
  try {
    dirs = readdirSync(CLAUDE_PROJECTS_DIR);
  } catch {
    return;
  }
  for (const dir of dirs) {
    const file = join(CLAUDE_PROJECTS_DIR, dir, `${sessionId}.jsonl`);
    try {
      rmSync(file, { force: true });
    } catch {
      /* ignore */
    }
  }
}
