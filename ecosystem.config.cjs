const { homedir } = require("node:os");
const { join } = require("node:path");

// pm2 ecosystem for agent-board.
// Runs the server as a single process via `node --import tsx server/src/index.ts`.
//
// SECURITY: HOST=127.0.0.1 is intentional — the app has no authorization and runs in
// YOLO mode (--dangerously-skip-permissions). It listens on loopback only, and port 80 on
// the tailnet is exposed by Tailscale Serve:  tailscale serve --bg --http=80 http://127.0.0.1:3001
// NEVER set HOST=0.0.0.0 in production.
module.exports = {
  apps: [
    {
      name: "agent-board",
      script: "server/src/index.ts",
      interpreter: "node",
      node_args: "--import tsx",
      cwd: __dirname,
      env: {
        NODE_ENV: "production",
        // Overridable via PORT in the environment `pm2 start` runs in (e.g. the launcher
        // scripts do this when the default 3001 is taken) — defaults to 3001 otherwise.
        PORT: Number(process.env.PORT) || 3001,
        HOST: "127.0.0.1",
        AGENT_BOARD_DATA_DIR: join(homedir(), ".agent-board"),
        // AGENT_BOARD_YOLO: "true" (enabled by default)
      },
      autorestart: true,
      max_restarts: 10,
      // Stop via a 'shutdown' IPC message rather than a signal: on Windows a signal can't be
      // handled, and the server needs to stop every agent's process tree before it exits
      // (otherwise orphaned agents keep running and lock their session files).
      shutdown_with_message: true,
      kill_timeout: 8000,
      // The frontend must be built (npm run build → server/public) before starting.
    },
  ],
};
