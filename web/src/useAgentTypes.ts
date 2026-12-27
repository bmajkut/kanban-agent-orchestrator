import { useEffect, useState } from "react";
import { api } from "./api.ts";
import type { AgentTypeInfo } from "./types.ts";

// The list of agent CLIs the server knows how to run (see server/src/agent/agentTypes.ts) —
// shared by the project and workspace "pick an agent" dropdowns so they can't drift apart.
export function useAgentTypes(): AgentTypeInfo[] {
  const [types, setTypes] = useState<AgentTypeInfo[]>([]);
  useEffect(() => {
    api.agentTypes().then(setTypes).catch(() => setTypes([]));
  }, []);
  return types;
}
