## 0. Phase 0 — Spike: Claude Code session_id (KEY RISK)

- [x] 0.1 Prototype spawning `claude` — verified via a `claude -p` round-trip (PTY in Phase 3)
- [x] 0.2 ~~Watch the session directory~~ — unnecessary: use an application-generated `--session-id <uuid>` instead (verified: returns exactly that id, creates `<uuid>.jsonl`)
- [x] 0.3 Verified `--resume <uuid>`: resumes the context; **it's tied to cwd** (from a different directory: "No conversation found")
- [x] 0.4 Fallback unnecessary — the `--session-id` approach works deterministically
- [x] 0.5 Documented in design.md (D3, Risks, Open Questions): `--session-id`/`--resume`, dependency on the worktree path

## 1. Phase 1 — Skeleton: project, DB, kanban

- [x] 1.1 Monorepo init (backend + frontend), `package.json`, TypeScript, Vite, Tailwind, `npx agent-board` script that starts the server and opens the browser
- [x] 1.2 Drizzle + `better-sqlite3` setup; schema: `projects`, `stages`, `tasks`, `workspaces`, `terminal_logs`; initial migration
- [x] 1.3 Backend: Hono server with basic endpoints and serving the frontend build
- [x] 1.4 `GitService`: validate `repo_path` as a git repo and that `default_branch` exists (`project-management` capability)
- [x] 1.5 Project API + UI: create/edit/delete with validation, mark a project unavailable when `repo_path` is gone
- [x] 1.6 Stage API + UI (`stages`): default kanban set for a new project, add/rename/reorder, block deleting a stage that has tasks
- [x] 1.7 Task API + UI: create/edit/delete, assign to a stage, move between stages (drag & drop) preserving order
- [x] 1.8 Kanban board rendering columns from `stages` and cards from `tasks`

## 2. Phase 2 — Workspace → automatic worktree

- [x] 2.1 `GitService`: generate a unique branch name (slug + suffix on collision) and `git worktree add -b <branch> <base>` under `<repo>/.worktrees/<branch>`
- [x] 2.2 Workspace creation API: worktree + `workspaces` record created atomically (`worktree_path`, `branch`, `base_branch`, `status=active`); rollback on `worktree add` failure (no orphaned records)
- [x] 2.3 Support multiple workspaces per task; `is_primary` flag
- [x] 2.4 UI: workspace list on the task card + "New workspace" action (one click creates the worktree)
- [x] 2.5 Reconciliation of orphaned worktrees: `git worktree prune` + comparison against DB records

## 3. Phase 3 — Live session + live terminal + replay

- [x] 3.1 `AgentRunner`: spawn `claude` in `node-pty` with `cwd = worktree_path`, set `runtime_status=running`
- [x] 3.2 Implement `session_id` capture (approach chosen in Phase 0) and save to `workspaces.agent_session_id`; explicit marker on failure
- [x] 3.3 PTY bridge over WebSocket: `pty.onData` → `terminal_logs` buffer + broadcast; client input → `pty.write`; `resize` → `pty.resize`
- [x] 3.4 Frontend: `@xterm/xterm` terminal wired to the WebSocket (live output, input, resize)
- [x] 3.5 Replay from the buffer on connect/refresh/reconnect; buffer size limit + rotation
- [x] 3.6 Resuming a session: `claude --resume <agent_session_id>` in the worktree, terminal reattached
- [x] 3.7 Track `runtime_status` (`idle|running|waiting-for-input|exited`); set `exited` after the process ends while keeping `session_id`
- [x] 3.8 Block starting a second concurrent session on the same worktree

## 4. Phase 4 — Worktree diff

- [x] 4.1 `GitService`: compute the `base_branch...HEAD` diff in the worktree, including uncommitted changes
- [x] 4.2 Diff API per workspace (file list + content)
- [x] 4.3 Diff preview UI split by file, "no changes" state
- [x] 4.4 Virtualization/progressive rendering for a large number of files

## 5. Phase 5 — Workspace lifecycle + UI polish

- [x] 5.1 Archiving: `git worktree remove`, `status=archived`, `worktree_path=null`, keep `terminal_logs` and the session file, branch untouched
- [x] 5.2 Resume from archive (decision B): recreate the worktree on the same branch + `--resume` + `status=active`
- [x] 5.3 Deletion: `git worktree remove` + delete `terminal_logs` and the `.jsonl` session file + delete the record; "delete the branch?" dialog (`git branch -d`/`-D`)
- [x] 5.4 Workspace action UI (Archive / Resume / Delete) with appropriate confirmations
- [x] 5.5 Apply `DESIGN.md` (awesome-design-md, Linear-esque look): palette, typography, density, board/terminal/diff components
- [x] 5.6 Full review for maximum automation (minimum clicks for: new task → workspace → live session)
