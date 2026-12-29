import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { P, db, good, setup, task } from "./kit.ts";
import { tasks } from "../src/db/schema.ts";
import { patchTask } from "../src/team/store.ts";

test("the modification date moves only on a real change", async () => {
  await setup();
  const stages = await good("GET", `/projects/${P}/stages`);
  const { id, updatedAt } = await good("POST", `/projects/${P}/tasks`, { title: "One" });
  await good("POST", `/projects/${P}/tasks`, { title: "Two" });
  assert.ok(updatedAt > 1);
  // Runs `change` on an old task and tells whether its date moved.
  const moves = async (change: () => unknown) => {
    db.update(tasks).set({ updatedAt: 1 }).where(eq(tasks.projectId, P)).run();
    await change();
    return task("One").updatedAt > 1;
  };
  const patch = (body: any) => () => good("PATCH", `/tasks/${id}`, body);
  const move = (stage: number, index: number) => () => good("POST", `/stages/${stages[stage].id}/move-task`, { taskId: id, index });

  assert.equal(await moves(patch({ title: "One", priority: "medium" })), false, "nothing changed");
  assert.equal(await moves(patch({ priority: "high" })), true);
  assert.equal(await moves(patch({ description: "new" })), true);
  assert.equal(await moves(move(0, 1)), false, "order within a column");
  assert.equal(await moves(move(1, 0)), true, "another column");
  assert.equal(task("Two").updatedAt, 1, "neighbours stay untouched");
  assert.equal(await moves(() => patchTask(id, { stageId: stages[2].id })), true, "moved by the team");
  assert.equal(await moves(() => patchTask(id, { rounds: 1 })), false);
});
