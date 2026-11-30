import { AI_MODELS, AI_MODEL_FALLBACKS, aiGatewayFetch } from "./aiModels.ts";

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}

const GATEWAY = "https://ai.gateway.lovable.dev/v1/chat/completions";

Deno.test("falls back when the gateway rejects the model id", async () => {
  const seen: string[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = ((_u: string, init: RequestInit) => {
    const model = JSON.parse(init.body as string).model;
    seen.push(model);
    return Promise.resolve(
      model === AI_MODELS.chat
        ? new Response('{"error":"Invalid model: not found"}', { status: 400 })
        : new Response('{"choices":[]}', { status: 200 }),
    );
  }) as typeof fetch;
  try {
    const res = await aiGatewayFetch(GATEWAY, { method: "POST", body: JSON.stringify({ model: AI_MODELS.chat, messages: [] }) });
    assert(res.ok, "expected the fallback to succeed");
    assert(seen.join(",") === [AI_MODELS.chat, ...AI_MODEL_FALLBACKS[AI_MODELS.chat]].join(","), `unexpected order ${seen}`);
  } finally {
    globalThis.fetch = realFetch;
  }
});

Deno.test("does not retry errors that are not about the model", async () => {
  let calls = 0;
  const realFetch = globalThis.fetch;
  globalThis.fetch = (() => {
    calls++;
    return Promise.resolve(new Response('{"error":"Rate limit exceeded"}', { status: 429 }));
  }) as typeof fetch;
  try {
    const res = await aiGatewayFetch(GATEWAY, { method: "POST", body: JSON.stringify({ model: AI_MODELS.image, messages: [] }) });
    assert(res.status === 429 && calls === 1, "a rate limit must pass straight through");
  } finally {
    globalThis.fetch = realFetch;
  }
});

Deno.test("no edge function hardcodes a model id", async () => {
  const offenders: string[] = [];
  const root = new URL("..", import.meta.url);
  async function walk(dir: URL) {
    for await (const e of Deno.readDir(dir)) {
      const p = new URL(e.name + (e.isDirectory ? "/" : ""), dir);
      if (e.isDirectory) await walk(p);
      else if (e.name.endsWith(".ts") && !p.pathname.endsWith("_shared/aiModels.ts") && !e.name.endsWith(".test.ts")) {
        const text = await Deno.readTextFile(p);
        if (/["'](google|openai|anthropic)\/[a-z0-9.\-]+["']/i.test(text)) offenders.push(p.pathname);
      }
    }
  }
  await walk(root);
  assert(offenders.length === 0, `model ids outside _shared/aiModels.ts: ${offenders.join(", ")}`);
});
