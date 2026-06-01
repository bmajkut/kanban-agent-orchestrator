const { homedir } = require("node:os");
const { join } = require("node:path");

// pm2 ecosystem dla agent-board.
// Uruchamia serwer jako pojedynczy proces przez `node --import tsx server/src/index.ts`.
//
// BEZPIECZEŃSTWO: HOST=127.0.0.1 jest celowe — aplikacja nie ma autoryzacji i działa w trybie
// YOLO (--dangerously-skip-permissions). Nasłuch tylko na loopbacku, a port 80 w tailnecie
// wystawia Tailscale Serve:  tailscale serve --bg --http=80 http://127.0.0.1:3001
// NIGDY nie ustawiaj HOST=0.0.0.0 w produkcji.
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
        PORT: 3001,
        HOST: "127.0.0.1",
        AGENT_BOARD_DATA_DIR: join(homedir(), ".agent-board"),
        // AGENT_BOARD_YOLO: "true" (domyślnie włączone)
      },
      autorestart: true,
      max_restarts: 10,
      kill_timeout: 5000,
      // Frontend musi być zbudowany (npm run build → server/public) przed startem.
    },
  ],
};
