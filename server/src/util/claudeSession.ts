import { readdirSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { CLAUDE_PROJECTS_DIR } from "../config.ts";

// Deletes the Claude Code session file(s) for a given session_id (when a workspace is deleted).
// Scans every project directory, since the cwd->directory-name mangling can be non-trivial.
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

// cursor-agent keeps each chat in ~/.cursor/chats/<hash of the folder>/<chat id>/.
export function deleteCursorChat(chatId: string): void {
  if (!/^[0-9a-f-]{36}$/i.test(chatId)) return;
  const root = join(homedir(), ".cursor", "chats");
  let dirs: string[];
  try {
    dirs = readdirSync(root);
  } catch {
    return;
  }
  for (const dir of dirs) {
    try {
      rmSync(join(root, dir, chatId), { recursive: true, force: true });
    } catch {
      /* ignore — e.g. still locked by a process that hasn't exited yet */
    }
  }
}

export function deleteAgentConversation(agentType: string, id: string | null): void {
  if (!id) return;
  if (agentType === "cursor") deleteCursorChat(id);
  else deleteClaudeSession(id);
}
