import { existsSync } from "node:fs";
import { delimiter, join } from "node:path";

// node-pty needs a real, resolvable executable path. A bare command name that maps to a
// Windows shim (e.g. `cursor-agent.cmd`, `claude.cmd`) makes `pty.spawn` fail with
// "File not found:" because node-pty does NOT apply PATHEXT resolution the way
// child_process does. Resolve the command to a full path here first (verified: node-pty
// launches a `.cmd` fine when given its absolute path). Returns null if nothing matches.
export function resolveCommand(command: string): string | null {
  const isWin = process.platform === "win32";

  // Already a path (contains a separator) — trust it if it exists.
  if (command.includes("/") || command.includes("\\")) {
    return existsSync(command) ? command : null;
  }

  const pathDirs = (process.env.PATH || process.env.Path || "")
    .split(delimiter)
    .filter(Boolean);
  const exts = isWin
    ? (process.env.PATHEXT || ".COM;.EXE;.BAT;.CMD").split(";").map((e) => e.trim()).filter(Boolean)
    : [""];

  for (const dir of pathDirs) {
    // Exact name first (POSIX, or a name that already carries its extension).
    const direct = join(dir, command);
    if (existsSync(direct)) return direct;
    if (isWin) {
      for (const ext of exts) {
        const withExt = join(dir, command + ext);
        if (existsSync(withExt)) return withExt;
      }
    }
  }
  return null;
}
