import { statSync } from "node:fs";
import { sqlite } from "./index.ts";
import { DB_PATH, LOG_CAP_BYTES } from "../config.ts";

// Keeps only the newest ~capBytes of terminal output for one workspace (by cumulative chunk
// size, newest first). Uses the (workspace_id, id) index, so it's cheap once a workspace is
// already near the cap.
const pruneStmt = sqlite.prepare(`
  DELETE FROM terminal_logs WHERE workspace_id = @ws AND id < (
    SELECT id FROM (
      SELECT id, SUM(length(chunk)) OVER (ORDER BY id DESC) AS acc
      FROM terminal_logs WHERE workspace_id = @ws
    ) WHERE acc >= @cap ORDER BY id DESC LIMIT 1
  )
`);

export function pruneWorkspaceLogs(workspaceId: string, capBytes = LOG_CAP_BYTES): number {
  return pruneStmt.run({ ws: workspaceId, cap: capBytes }).changes;
}

export function getMeta(key: string): string | null {
  const row = sqlite.prepare("SELECT value FROM meta WHERE key = ?").get(key) as { value: string } | undefined;
  return row?.value ?? null;
}

export function setMeta(key: string, value: string): void {
  sqlite.prepare("INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value);
}

const mb = (bytes: number) => `${(bytes / 1048576).toFixed(1)} MB`;

// Runs once before the server starts listening: nothing is live yet, so this is the one
// moment a VACUUM can't stall a request.
export function startupMaintenance(): void {
  // No PTY survives a server restart — statuses left over from the previous process are stale.
  sqlite
    .prepare("UPDATE workspaces SET runtime_status = 'idle' WHERE runtime_status IN ('running', 'waiting-for-input')")
    .run();

  const ids = (sqlite.prepare("SELECT DISTINCT workspace_id AS id FROM terminal_logs").all() as { id: string }[]).map((r) => r.id);
  let deleted = 0;
  const t0 = Date.now();
  for (const id of ids) deleted += pruneWorkspaceLogs(id);
  if (deleted > 0) console.log(`  agent-board: pruned ${deleted} old terminal log rows in ${Date.now() - t0} ms`);

  const pageSize = sqlite.pragma("page_size", { simple: true }) as number;
  const freePages = sqlite.pragma("freelist_count", { simple: true }) as number;
  const freeBytes = pageSize * freePages;
  if (freeBytes > 32 * 1048576) {
    const before = statSync(DB_PATH).size;
    const t1 = Date.now();
    sqlite.exec("VACUUM");
    sqlite.pragma("wal_checkpoint(TRUNCATE)");
    console.log(`  agent-board: compacted database ${mb(before)} -> ${mb(statSync(DB_PATH).size)} in ${Date.now() - t1} ms`);
  }
}
