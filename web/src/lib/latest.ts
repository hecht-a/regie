// Envois où seul le dernier réglage compte : un curseur qui glisse produit bien plus de
// valeurs que le PC n'a besoin d'en recevoir. Pour une même clé, les envois partent l'un
// après l'autre, et pendant qu'un envoi est en route seul le plus récent attend.
export function createLatestSender<T>(send: (value: T) => Promise<void>, onError: (error: unknown) => void) {
  const waiting = new Map<string, { latest: T }>();
  return (key: string, value: T) => {
    const queued = waiting.get(key);
    if (queued) {
      queued.latest = value;
      return;
    }
    const entry = { latest: value };
    waiting.set(key, entry);
    const run = (sent: T) => {
      send(sent).catch(onError).finally(() => {
        if (entry.latest !== sent) run(entry.latest);
        else waiting.delete(key);
      });
    };
    run(value);
  };
}
