import { useState } from "react";
import type { Priority, Task } from "./types.ts";

export type SortKey = "position" | "updatedAt" | "createdAt" | "priority";
export type SortDir = "asc" | "desc";
export interface ColumnSort {
  key: SortKey;
  dir: SortDir;
}

export const SORT_OPTIONS: { value: SortKey; label: string }[] = [
  { value: "position", label: "Manual" },
  { value: "updatedAt", label: "Modified" },
  { value: "createdAt", label: "Created" },
  { value: "priority", label: "Priority" },
];

export const DEFAULT_SORT: ColumnSort = { key: "position", dir: "asc" };

const PRIORITY_RANK: Record<Priority, number> = { low: 0, medium: 1, high: 2, urgent: 3 };

const sortValue = (t: Task, key: SortKey) => (key === "priority" ? PRIORITY_RANK[t.priority] ?? 1 : t[key]);

// Returns a new array; ties keep the manual order.
export function sortTasks(tasks: Task[], { key, dir }: ColumnSort): Task[] {
  const sign = dir === "asc" ? 1 : -1;
  return [...tasks].sort((a, b) => sign * (sortValue(a, key) - sortValue(b, key)) || a.position - b.position || a.createdAt - b.createdAt);
}

const STORAGE_KEY = "agent-board:column-sort";

function readSorts(): Record<string, ColumnSort> {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}") as Record<string, ColumnSort>;
    return Object.fromEntries(
      Object.entries(raw).filter(
        ([, s]) => SORT_OPTIONS.some((o) => o.value === s?.key) && (s.dir === "asc" || s.dir === "desc"),
      ),
    );
  } catch {
    return {};
  }
}

// Sorting per column (stage.id), remembered in the browser.
export function useColumnSorts() {
  const [sorts, setSorts] = useState(readSorts);
  const setSort = (stageId: string, sort: ColumnSort) => {
    // Re-read storage so changes made in another tab aren't overwritten.
    const next = { ...readSorts(), [stageId]: sort };
    setSorts(next);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // no storage access — sorting lasts until the page is reloaded
    }
  };
  return { sortFor: (stageId: string) => sorts[stageId] ?? DEFAULT_SORT, setSort };
}
