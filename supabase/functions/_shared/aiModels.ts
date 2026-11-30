/**
 * The ONE place this project names its AI models.
 *
 * Every edge function reads its model from here, so moving to a newer model is a
 * one-line change. The daily "AI model freshness" GitHub workflow
 * (scripts/check-ai-models.mjs) reads Lovable's current and retired model lists and
 * updates the ids below by itself when one is retired or a newer one of the same kind
 * ships. Do not hardcode a model id anywhere else.
 */
export const AI_MODELS = {
  /** Text, JSON and vision-reading work: moderation, jokes, recipes, descriptions. */
  chat: "google/gemini-3.8-flash",
  /** Image generation and image editing (modalities: ["image", "text"]). */
  image: "google/gemini-3-pro-image",
} as const;

/**
 * Models to fall back to, in order, if the gateway rejects a model id (for example
 * the day a new id is not yet served). The newest model is always tried first.
 * The daily workflow keeps this list to the previous id of each kind.
 */
export const AI_MODEL_FALLBACKS: Record<string, string[]> = {
  [AI_MODELS.chat]: ["google/gemini-3-flash-preview"],
  [AI_MODELS.image]: ["google/gemini-3-pro-image-preview", "google/gemini-3.1-flash-image-preview"],
};

function looksLikeModelRejection(status: number, text: string): boolean {
  if (status !== 400 && status !== 404 && status !== 410 && status !== 422) return false;
  return /model/i.test(text);
}

/**
 * Drop-in replacement for fetch() to the Lovable AI gateway. Sends the request as
 * given; if the gateway rejects the model id, retries with the fallbacks above and
 * logs loudly so the switch shows up in the function logs.
 */
export async function aiGatewayFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const response = await fetch(url, init);
  if (response.ok || typeof init.body !== "string") return response;

  let body: Record<string, unknown>;
  try {
    body = JSON.parse(init.body);
  } catch {
    return response;
  }
  const model = typeof body.model === "string" ? body.model : "";
  const fallbacks = AI_MODEL_FALLBACKS[model] ?? [];
  if (!fallbacks.length) return response;

  const text = await response.clone().text().catch(() => "");
  if (!looksLikeModelRejection(response.status, text)) return response;

  let last = response;
  for (const fallback of fallbacks) {
    console.error(
      `AI MODEL REJECTED: gateway refused "${model}" (${response.status}: ${text.slice(0, 200)}). Retrying with "${fallback}".`,
    );
    last = await fetch(url, { ...init, body: JSON.stringify({ ...body, model: fallback }) });
    if (last.ok) return last;
  }
  return last;
}
