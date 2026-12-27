#!/usr/bin/env node
// Entry point for `npx agent-board` / a global install: starts the server (serves the built frontend + API + WS).
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { existsSync } from "node:fs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const entry = join(root, "server", "src", "index.ts");
const tsx = join(root, "node_modules", ".bin", "tsx");

const bin = existsSync(tsx) ? tsx : "tsx";
const child = spawn(bin, [entry], { stdio: "inherit", cwd: root, env: process.env });
child.on("exit", (code) => process.exit(code ?? 0));
