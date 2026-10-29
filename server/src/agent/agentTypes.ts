// Registry of supported agent CLIs. Each workspace picks one (`workspaces.agent_type`);
// agentRunner looks it up here instead of hardcoding `claude`.
//
// Flags were verified against each tool's current docs (Aug 2026) for the "skip all approval
// prompts" equivalent of Claude's --dangerously-skip-permissions:
//   - Claude Code: --dangerously-skip-permissions
//   - Cursor CLI (cursor-agent): --force
//   - Codex CLI: --dangerously-bypass-approvals-and-sandbox
//   - Gemini CLI: --approval-mode=yolo
//   - Aider: --yes-always (interactive REPL — no --message, that would be a one-shot run instead)
//   - OpenCode: --auto
//   - GitHub Copilot CLI: --allow-all-tools --allow-all-paths (its own --allow-all flag is
//     reported buggy as of this writing — see github/copilot-cli#1586 — so avoided here)
//
// Session resume needs a conversation id known before (or at) the first start, so a stopped
// session can be reopened deterministically:
//   - Claude Code: we pre-assign it (--session-id <uuid>, later --resume <uuid>)
//   - Cursor: `cursor-agent create-chat` prints a new chat id, then --resume <id> every time
// The others do have their own resume features, but no documented way to pin the id, so a
// stopped session for them starts a new conversation (without re-sending the task prompt)
// instead of guessing at an integration that could silently resume the wrong conversation.
export interface AgentTypeDef {
  id: string;
  label: string;
  command: string;
  yoloArgs: string[];
  supportsResume: boolean;
  // Exactly one of these provides the id of a new conversation (see above).
  sessionIdArgs?: (sessionId: string) => string[];
  createSessionArgs?: string[];
  resumeArgs?: (sessionId: string) => string[];
  // Continues the most recent conversation in the working directory — for workspaces that
  // ran before their conversation id was recorded.
  continueArgs?: string[];
  // true: the first-prompt text is passed as a positional CLI argument (Claude Code's convention).
  // false: nothing on the command line supports this reliably, so agentRunner types the prompt
  // into the PTY shortly after the CLI starts, like a user would.
  seedPromptViaArg: boolean;
}

export const AGENT_TYPES: Record<string, AgentTypeDef> = {
  claude: {
    id: "claude",
    label: "Claude Code",
    command: "claude",
    yoloArgs: ["--dangerously-skip-permissions"],
    supportsResume: true,
    sessionIdArgs: (sessionId) => ["--session-id", sessionId],
    resumeArgs: (sessionId) => ["--resume", sessionId],
    seedPromptViaArg: true,
  },
  cursor: {
    id: "cursor",
    label: "Cursor",
    command: "cursor-agent",
    // --trust: don't block on the "trust this folder?" prompt in a fresh worktree.
    // --approve-mcps: don't block on MCP server approval in a fresh folder.
    yoloArgs: ["--force", "--trust", "--approve-mcps"],
    supportsResume: true,
    createSessionArgs: ["create-chat"],
    resumeArgs: (chatId) => ["--resume", chatId],
    continueArgs: ["--continue"],
    // cursor-agent takes the initial prompt as a positional arg ([prompt...]), which is more
    // reliable than typing it into the PTY after a fixed delay.
    seedPromptViaArg: true,
  },
  codex: {
    id: "codex",
    label: "Codex",
    command: "codex",
    yoloArgs: ["--dangerously-bypass-approvals-and-sandbox"],
    supportsResume: false,
    seedPromptViaArg: false,
  },
  gemini: {
    id: "gemini",
    label: "Gemini CLI",
    command: "gemini",
    yoloArgs: ["--approval-mode=yolo"],
    supportsResume: false,
    seedPromptViaArg: false,
  },
  aider: {
    id: "aider",
    label: "Aider",
    command: "aider",
    yoloArgs: ["--yes-always"],
    supportsResume: false,
    seedPromptViaArg: false,
  },
  opencode: {
    id: "opencode",
    label: "OpenCode",
    command: "opencode",
    yoloArgs: ["--auto"],
    supportsResume: false,
    seedPromptViaArg: false,
  },
  copilot: {
    id: "copilot",
    label: "GitHub Copilot CLI",
    command: "copilot",
    yoloArgs: ["--allow-all-tools", "--allow-all-paths"],
    supportsResume: false,
    seedPromptViaArg: false,
  },
};

export const DEFAULT_AGENT_TYPE = "claude";

export function resolveAgentType(agentType: string | null | undefined): AgentTypeDef {
  return (agentType && AGENT_TYPES[agentType]) || AGENT_TYPES[DEFAULT_AGENT_TYPE];
}
