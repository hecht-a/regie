// Appels au serveur. Une réponse d'erreur porte son explication en clair : elle devient
// le message de l'exception.

async function request(path: string, init?: RequestInit): Promise<Response> {
  const response = await fetch(path, init);
  if (!response.ok) throw new Error(await response.text());
  return response;
}

const jsonBody = (body: unknown): RequestInit => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

export async function post(path: string, body: unknown = {}): Promise<void> {
  await request(path, jsonBody(body));
}

export async function postForJSON<T>(path: string, body: unknown = {}): Promise<T> {
  return (await request(path, jsonBody(body))).json() as Promise<T>;
}

export async function getJSON<T>(path: string): Promise<T> {
  return (await request(path)).json() as Promise<T>;
}

export const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));
