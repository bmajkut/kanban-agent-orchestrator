import { useEffect, useState } from "react";
import { api, ApiError } from "../api.ts";
import { navigate } from "../router.ts";
import { notifyChanged } from "../store.ts";
import type { Priority, Project, Stage, Task, WorkspaceMode } from "../types.ts";
import { useAgentTypes } from "../useAgentTypes.ts";
import { Btn, ErrorBox, Field, Modal, ModalActions, PRIORITIES, Segmented } from "../ui.tsx";

type Template = "blank" | "jira" | "review" | "nocode";

const jiraPrompt = (key: string, hasRepo: boolean) =>
  [
    `Work on Jira ticket ${key}.`,
    "Use the Atlassian MCP to read it first: description, acceptance criteria, comments and linked issues.",
    hasRepo
      ? "Then implement it in this repository: find the relevant code, make the changes, add or update tests and run them."
      : "Then do what it asks.",
    "If the ticket leaves a decision open, ask me before going ahead.",
    "When you're done, summarize what you changed.",
  ].join("\n");

const reviewPrompt = (ref: string) =>
  [
    `Review pull request ${ref} in Azure DevOps.`,
    "Read its description and diff (check out the PR's source branch here if you need to — this workspace has no branch of its own).",
    "Look for bugs, missed edge cases, missing tests, security issues and inconsistencies with the rest of the codebase.",
    "Report your findings grouped by severity, with file and line references. Don't push anything.",
  ].join("\n");

const MODE_FOR: Record<Template, WorkspaceMode> = { blank: "new", jira: "new", review: "detached", nocode: "scratch" };

interface Draft {
  template: Template;
  title: string;
  description: string;
  reference: string;
  touched: boolean;
}

const EMPTY: Draft = { template: "blank", title: "", description: "", reference: "", touched: false };
const draftKey = (projectId: string) => `agent-board:draft:${projectId}`;

function loadDraft(projectId: string): Draft {
  try {
    return { ...EMPTY, ...JSON.parse(localStorage.getItem(draftKey(projectId)) || "{}") };
  } catch {
    return EMPTY;
  }
}

// "Create & start" moves the task to the first column that looks like "in progress".
const workingStage = (stages: Stage[]) => stages.find((s) => /progress|doing|wip|active|w toku/i.test(s.name)) ?? stages[1];

export function NewTaskModal({
  project,
  stages,
  defaultStageId,
  onClose,
  onCreated,
}: {
  project: Project;
  stages: Stage[];
  defaultStageId: string;
  onClose: () => void;
  onCreated?: (task: Task) => void;
}) {
  const agentTypes = useAgentTypes();
  const [draft, setDraft] = useState<Draft>(() => loadDraft(project.id));
  const [stageId, setStageId] = useState(defaultStageId);
  const [stageTouched, setStageTouched] = useState(defaultStageId !== stages[0]?.id);
  const [priority, setPriority] = useState<Priority>("medium");
  const [agentType, setAgentType] = useState(project.defaultAgentType);
  const [created, setCreated] = useState<Task | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const { template, title, description, reference } = draft;
  const empty = !title.trim() && !description.trim() && !reference.trim();

  useEffect(() => {
    if (empty && template === "blank") localStorage.removeItem(draftKey(project.id));
    else localStorage.setItem(draftKey(project.id), JSON.stringify(draft));
  }, [draft, project.id]);

  const update = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));

  const generated = (t: Template, ref: string) => {
    const r = ref.trim();
    if (t === "jira") return r ? jiraPrompt(r.toUpperCase(), project.hasRepo) : "";
    if (t === "review") return r ? reviewPrompt(r) : "";
    return "";
  };
  const generatedTitle = (t: Template, ref: string) => {
    const r = ref.trim();
    if (t === "jira") return r.toUpperCase();
    if (t === "review") return r ? `Review PR ${r}` : "";
    return "";
  };

  const setTemplate = (t: Template) =>
    setDraft((d) => ({
      ...d,
      template: t,
      title: d.touched || !d.reference ? d.title : generatedTitle(t, d.reference) || d.title,
      description: d.touched ? d.description : generated(t, d.reference),
    }));

  const setReference = (ref: string) =>
    setDraft((d) => {
      const prevTitle = generatedTitle(d.template, d.reference);
      return {
        ...d,
        reference: ref,
        // Follow the reference while the user hasn't typed their own title / description.
        title: !d.title || d.title === prevTitle ? generatedTitle(d.template, ref) : d.title,
        description: d.touched ? d.description : generated(d.template, ref),
      };
    });

  const create = async (startNow: boolean) => {
    if (!title.trim() || busy) return;
    setBusy(true);
    setError(null);
    let task = created;
    try {
      if (!task) {
        const target = startNow && !stageTouched ? workingStage(stages)?.id ?? stageId : stageId;
        task = await api.createTask(project.id, { title: title.trim(), description: description.trim(), stageId: target, priority });
        setCreated(task);
        localStorage.removeItem(draftKey(project.id));
        notifyChanged();
        onCreated?.(task);
      }
      if (!startNow) return onClose();
      const ws = await api.createWorkspace(task.id, { mode: MODE_FOR[template], agentType });
      notifyChanged();
      onClose();
      navigate(`/workspaces/${ws.id}`);
    } catch (e) {
      setError(e);
      setBusy(false);
    }
  };

  const enableLongPathsAndRetry = async () => {
    try {
      await api.enableLongPaths(project.id);
      await create(true);
    } catch (e) {
      setError(e);
    }
  };

  const refLabel = template === "jira" ? "Ticket key" : "Pull request";
  const longPaths = error instanceof ApiError && error.code === "LONG_PATHS";

  return (
    <Modal
      title="New task"
      size="wide"
      onClose={() => !busy && onClose()}
      onSubmit={() => create(true)}
      footer={
        <ModalActions
          onClose={onClose}
          onSubmit={() => create(true)}
          disabled={!title.trim() || busy}
          label={busy ? "Starting…" : created ? "Retry" : "Create & start"}
          secondary={
            !created && (
              <Btn onClick={() => create(false)} disabled={!title.trim() || busy}>
                Create
              </Btn>
            )
          }
        />
      }
    >
      <Segmented<Template>
        value={template}
        onChange={setTemplate}
        options={[
          { value: "blank", label: "Blank" },
          { value: "jira", label: "Jira ticket", title: "The agent reads the ticket through the Atlassian MCP" },
          {
            value: "review",
            label: "PR review",
            disabled: !project.hasRepo,
            title: project.hasRepo ? "Reviews a pull request in a workspace without its own branch" : "Needs a project with a repository",
          },
          {
            value: "nocode",
            label: "No code",
            title: "The agent works in a plain folder — no branch, no worktree",
          },
        ]}
      />

      {(template === "jira" || template === "review") && (
        <Field label={refLabel} hint={template === "jira" ? "e.g. SYN-247 — becomes the task title" : "a PR number or link"}>
          <input
            autoFocus
            value={reference}
            onChange={(e) => setReference(e.target.value)}
            placeholder={template === "jira" ? "PROJ-123" : "1234 or https://dev.azure.com/…/pullrequest/1234"}
            className="input font-mono"
          />
        </Field>
      )}

      <Field label="Title" required>
        <input
          autoFocus={template === "blank" || template === "nocode"}
          value={title}
          onChange={(e) => update({ title: e.target.value })}
          placeholder="What should the agent do?"
          className="input"
        />
      </Field>
      <Field
        label="Description"
        hint={
          template === "nocode" || !project.hasRepo
            ? "Sent to the agent as its first message. It works in an empty folder of its own."
            : "Sent to the agent as its first message."
        }
      >
        <textarea
          value={description}
          onChange={(e) => update({ description: e.target.value, touched: true })}
          rows={template === "blank" || template === "nocode" ? 5 : 7}
          className="input resize-y font-mono text-xs"
        />
      </Field>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Column">
          <select
            value={stageId}
            onChange={(e) => {
              setStageId(e.target.value);
              setStageTouched(true);
            }}
            className="input"
          >
            {stages.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Priority">
          <select value={priority} onChange={(e) => setPriority(e.target.value as Priority)} className="input">
            {PRIORITIES.map((p) => (
              <option key={p.value} value={p.value}>
                {p.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Agent">
          <select value={agentType} onChange={(e) => setAgentType(e.target.value)} className="input">
            {(agentTypes.length ? agentTypes : [{ id: agentType, label: agentType, supportsResume: true }]).map((a) => (
              <option key={a.id} value={a.id}>
                {a.label}
              </option>
            ))}
          </select>
        </Field>
      </div>

      <ErrorBox error={error}>
        {longPaths && (
          <button onClick={enableLongPathsAndRetry} className="btn-secondary">
            Enable long paths and retry
          </button>
        )}
        {created && (
          <>
            <span className="text-xs text-text-muted">The task was created, but its workspace wasn't.</span>
            <button
              onClick={() => {
                onClose();
                navigate(`/tasks/${created.id}`);
              }}
              className="btn-secondary"
            >
              Open the task
            </button>
          </>
        )}
      </ErrorBox>
    </Modal>
  );
}
