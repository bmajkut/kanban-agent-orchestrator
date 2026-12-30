import { isAbsolute } from "node:path";
import { Hono } from "hono";
import {
  createMcpHandler,
  hostHeaderValidationResponse,
  localhostAllowedHostnames,
  McpServer,
  originValidationResponse,
} from "@modelcontextprotocol/server";
import * as z from "zod";
import * as board from "../services/boardService.ts";
import { serializeProject } from "../services/projectService.ts";
import type { Project, Task } from "../db/schema.ts";
import { MCP_ALLOWED_HOSTS } from "../config.ts";
import { emitBoardEvent } from "../events.ts";

// MCP server: lets Claude manage projects and tasks.
// Deliberately no deleting (it also removes worktrees and history, and in YOLO mode nobody
// confirms it) and no starting of workspaces (an agent could launch agents without a limit).

const INSTRUCTIONS = `agent-board (kao): a local task kanban for AI coding agent sessions.
A project is a git repository (or a board without one), a task sits in one stage (column), a workspace is a git worktree with an agent session.
Start with list_projects to learn the IDs.
If you work in a workspace and need your own task, call list_workspaces and match worktreePath to your working directory; its taskId is your task.
A task's description becomes the agent's first prompt, so write it as a self-contained instruction.
Tasks with a teamState are run by the agent team, which moves them itself. Change those only when the user asks.`;

type ToolResult = { content: { type: "text"; text: string }[]; isError?: boolean };

// Failures go back to the model as a tool result, so it can correct itself.
async function read(fn: () => unknown): Promise<ToolResult> {
  try {
    return { content: [{ type: "text", text: JSON.stringify(await fn(), null, 2) }] };
  } catch (e) {
    if (!(e instanceof board.BoardError)) console.error("[mcp]", e);
    return { content: [{ type: "text", text: e instanceof Error ? e.message : String(e) }], isError: true };
  }
}

// Like read, and tells open browsers to refresh.
const write = (fn: () => unknown) =>
  read(async () => {
    const result = await fn();
    emitBoardEvent({ type: "changed" });
    return result;
  });

const projectView = async (p: Project) => {
  const { id, name, repoPath, defaultBranch, available } = await serializeProject(p);
  return { id, name, repoPath, defaultBranch, available };
};

const stageNames = (projectId: string) => new Map(board.listStages(projectId).map((s) => [s.id, s.name]));

const taskSummary = (t: Task, names = stageNames(t.projectId)) => ({
  id: t.id,
  projectId: t.projectId,
  title: t.title,
  stageId: t.stageId,
  stageName: names.get(t.stageId) ?? null,
  priority: t.priority,
  position: t.position,
  createdAt: t.createdAt,
  updatedAt: t.updatedAt,
  teamState: t.autoState,
  issueUrl: t.issueUrl,
  prUrl: t.prUrl,
});
const taskView = (t: Task) => ({ ...taskSummary(t), description: t.description });

const text = z.string().trim().min(1);
const projectId = text.describe("Project ID (from list_projects)");
const taskId = text.describe("Task ID (from list_tasks)");
const stage = text.describe("Stage ID or name, e.g. 'In Review'");
const priority = z.enum(board.PRIORITIES);

const READ = { readOnlyHint: true, openWorldHint: false };
const CREATE = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };
const UPDATE = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false };

function buildServer(): McpServer {
  const server = new McpServer({ name: "agent-board", version: "0.1.0" }, { instructions: INSTRUCTIONS });

  server.registerTool(
    "list_projects",
    {
      description: "List projects. repoPath is null for a board without a repository; available=false means the repository folder is missing.",
      inputSchema: z.object({}),
      annotations: READ,
    },
    () => read(() => Promise.all(board.listProjects().map(projectView))),
  );

  server.registerTool(
    "create_project",
    {
      description: "Create a project with the default stages, for an existing git repository or without one.",
      inputSchema: z.object({
        name: text,
        repoPath: text
          .refine((p) => isAbsolute(p), "repoPath must be an absolute path")
          .optional()
          .describe("Absolute path to the repository's main folder on the server's machine (not a worktree). Omit for a board without a repository"),
        defaultBranch: text.optional().describe("Existing local base branch, e.g. main. Required with repoPath"),
      }),
      annotations: CREATE,
    },
    (input) => write(async () => projectView(await board.createProject(input))),
  );

  server.registerTool(
    "update_project",
    {
      description: "Change a project's name or base branch. Omitted fields stay as they are.",
      inputSchema: z.object({ projectId, name: text.optional(), defaultBranch: text.optional() }),
      annotations: UPDATE,
    },
    ({ projectId, ...patch }) => write(async () => projectView(await board.updateProject(projectId, patch))),
  );

  server.registerTool(
    "list_stages",
    { description: "List a project's stages (columns) in board order.", inputSchema: z.object({ projectId }), annotations: READ },
    ({ projectId }) =>
      read(() => {
        board.getProject(projectId);
        return board.listStages(projectId);
      }),
  );

  server.registerTool(
    "list_tasks",
    {
      description: "List a project's tasks, optionally from one stage. Without descriptions; get_task returns the full task.",
      inputSchema: z.object({ projectId, stage: stage.optional() }),
      annotations: READ,
    },
    ({ projectId, stage }) =>
      read(() => {
        board.getProject(projectId);
        const stageId = stage ? board.resolveStage(projectId, stage).id : undefined;
        const names = stageNames(projectId);
        return board.listTasks(projectId, stageId).map((t) => taskSummary(t, names));
      }),
  );

  server.registerTool(
    "get_task",
    { description: "Get a task with its description.", inputSchema: z.object({ taskId }), annotations: READ },
    ({ taskId }) => read(() => taskView(board.getTask(taskId))),
  );

  server.registerTool(
    "create_task",
    {
      description: "Create a task at the bottom of a stage. Does not start an agent.",
      inputSchema: z.object({
        projectId,
        title: text,
        description: z.string().optional().describe("The agent's first prompt once a workspace is started"),
        stage: stage.optional().describe("Stage ID or name. Defaults to the project's first stage"),
        priority: priority.optional().describe("Defaults to medium"),
      }),
      annotations: CREATE,
    },
    ({ projectId, stage, ...input }) =>
      write(() => {
        board.getProject(projectId);
        const stageId = stage ? board.resolveStage(projectId, stage).id : undefined;
        return taskView(board.createTask(projectId, { ...input, stageId }));
      }),
  );

  server.registerTool(
    "update_task",
    {
      description: "Change a task's title, description or priority. Omitted fields stay as they are; a description is replaced as a whole.",
      inputSchema: z.object({
        taskId,
        title: text.optional(),
        description: z.string().optional(),
        priority: priority.optional(),
      }),
      annotations: { ...UPDATE, destructiveHint: true },
    },
    ({ taskId, ...patch }) => write(() => taskView(board.updateTask(taskId, patch))),
  );

  server.registerTool(
    "move_task",
    {
      description: "Move a task to the bottom of another stage in its project. Does nothing if it is already there.",
      inputSchema: z.object({ taskId, stage }),
      annotations: UPDATE,
    },
    ({ taskId, stage }) =>
      write(() => {
        const t = board.getTask(taskId);
        return taskView(board.updateTask(taskId, { stageId: board.resolveStage(t.projectId, stage).id }));
      }),
  );

  server.registerTool(
    "list_workspaces",
    {
      description: "List active workspaces with their agent's status (read-only), most recently active first.",
      inputSchema: z.object({ projectId: projectId.optional(), taskId: taskId.optional() }),
      annotations: READ,
    },
    ({ projectId, taskId }) =>
      read(() =>
        board
          .listActiveWorkspaces()
          .filter((w) => (!projectId || w.projectId === projectId) && (!taskId || w.taskId === taskId))
          .map((w) => ({
            id: w.id,
            name: w.name,
            taskId: w.taskId,
            taskTitle: w.taskTitle,
            projectId: w.projectId,
            projectName: w.projectName,
            kind: w.kind,
            branch: w.branch || null,
            baseBranch: w.baseBranch || null,
            worktreePath: w.worktreePath,
            agentType: w.agentType,
            live: w.live,
            runtimeStatus: w.runtimeStatus,
            lastActivity: w.lastActivity,
          })),
      ),
  );

  return server;
}

const handler = createMcpHandler(buildServer, { onerror: (e) => console.error("[mcp]", e.message) });
const allowedHosts = [...localhostAllowedHostnames(), ...MCP_ALLOWED_HOSTS];

export const mcp = new Hono();

mcp.all("/", (c) => {
  const req = c.req.raw;
  // Blocks DNS rebinding and requests from other sites open in a browser.
  return hostHeaderValidationResponse(req, allowedHosts) ?? originValidationResponse(req, allowedHosts) ?? handler.fetch(req);
});
