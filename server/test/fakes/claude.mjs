#!/usr/bin/env node
// Atrapa `claude -p`: kolejne odpowiedzi roli z $FAKE_DIR/claude/<rola>.json, wywołania w claude.log.
import { readFileSync, writeFileSync, appendFileSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
const dir = process.env.FAKE_DIR;
const prompt = readFileSync(0, "utf8");
const role = prompt.match(/# Your role: (.+)/)[1];
const args = process.argv.slice(2);
appendFileSync(`${dir}/claude.log`, JSON.stringify({ role, args, prompt, cwd: process.cwd(), apiKey: process.env.ANTHROPIC_API_KEY ?? null }) + "\n");
const f = `${dir}/claude/${role}.json`;
const q = existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : [];
const step = q.shift() ?? { fail: `brak scenariusza dla ${role}` };
writeFileSync(f, JSON.stringify(q));
// Unless a scenario says otherwise, every remark gets an answer: fixed by the author, judged like the whole review.
const ids = (prompt.match(/^Remarks to answer: (.+)$/m)?.[1] ?? "").split(", ").filter(Boolean).map(Number);
if (step.out?.verdict) step.out.checked ??= [];
if (step.out?.verdict) step.out.threads ??= ids.map((id) => ({ id, resolved: step.out.verdict === "approve", comment: "ocena" }));
else if (step.out?.status) step.out.replies ??= ids.map((id) => ({ id, action: "fixed", comment: "poprawione" }));
const emit = (e) => process.stdout.write(JSON.stringify(e) + "\n");
if (step.sleep) await new Promise((r) => setTimeout(r, step.sleep));
if (step.limit) {
  emit({ type: "rate_limit_event", rate_limit_info: { status: "rejected", resetsAt: step.limit } });
  emit({ type: "result", is_error: true, result: "You've hit your limit" });
  process.exit(1);
}
if (step.fail) { emit({ type: "result", is_error: true, result: step.fail }); process.exit(1); }
if (step.commit) {
  writeFileSync(step.commit, `${Date.now()}-${Math.random()}\n`);
  execFileSync("git", ["add", "-A"]);
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "zmiana"]);
}
if (step.dirty) writeFileSync(step.dirty, "x");
for (const e of step.events ?? []) emit(e);
emit({ type: "assistant", message: { content: [{ type: "text", text: `pracuje ${role}` }] } });
emit({ type: "result", is_error: false, result: "", structured_output: step.out });
