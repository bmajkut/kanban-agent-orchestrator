// Podgląd na żywo przebiegów nieinteraktywnych. Klucz: `ws:<id>` albo `job:<id>`.
type Client = { send: (data: string) => void };
const channels = new Map<string, Set<Client>>();

export function subscribe(key: string, client: Client): () => void {
  let set = channels.get(key);
  if (!set) channels.set(key, (set = new Set()));
  set.add(client);
  return () => {
    set.delete(client);
    if (set.size === 0) channels.delete(key);
  };
}

export function broadcast(key: string, data: string): void {
  for (const c of channels.get(key) ?? []) c.send(data);
}
