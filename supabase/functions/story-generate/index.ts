// ─────────────────────────────────────────────────────────────────────────
// story-generate - writes one reading passage with questions, if one is due.
//
//   The app asks (after a story is used, or on opening)
//   ->  claim_story_run() decides: stock full? cap reached? already running?
//   ->  Claude writes a passage and 7 questions
//   ->  a second, blind pass answers them and looks for problems
//   ->  survivors go live; a doubtful passage is thrown away
//
// PUBLIC endpoint: Jaden has no account, so anyone may ask. Asking takes no
// input at all, and every limit is enforced in the database (migration 012),
// so the most a stranger can do is have the day's stories written early.
// ─────────────────────────────────────────────────────────────────────────
import Anthropic from "npm:@anthropic-ai/sdk@0.132.1";
import {
  shape, judge, rows, passageId, writePrompt, checkPrompt, KINDS, STORY_SCHEMA, CHECK_SCHEMA,
} from "./story.js";

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined;

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY  = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const MODEL = "claude-opus-5-6";

const anthropic = new Anthropic(); // ANTHROPIC_API_KEY from the function's secrets

async function db(path: string, init: RequestInit = {}) {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`,
               ...(init.headers ?? {}) },
  });
  if (!r.ok) throw new Error(`${path.split("?")[0]}: HTTP ${r.status} ${(await r.text()).slice(0, 200)}`);
  const text = await r.text();
  return text ? JSON.parse(text) : null;
}

/** One structured-output call. Throws unless the answer is complete and valid. */
async function ask(prompt: string, schema: Record<string, unknown>) {
  const msg = await anthropic.beta.messages.stream({
    model: MODEL,
    max_tokens: 32000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort: "medium", format: { type: "json_schema", schema } },
    messages: [{ role: "user", content: prompt }],
  }).finalMessage();
  if (msg.stop_reason !== "end_turn") throw new Error(`the model stopped early (${msg.stop_reason})`);
  return JSON.parse(msg.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join(""));
}

async function write(run: { id: string; kind: "story" | "article" }) {
  let id: string | null = null;
  try {
    const recent = await db("passages?select=title,premise&generated=eq.true&order=created_at.desc&limit=60");
    const avoid = recent.map((p: { title: string; premise: string }) => `${p.title}: ${p.premise ?? ""}`);
    const s = shape(run.kind, await ask(writePrompt(run.kind, { avoid }), STORY_SCHEMA));
    const { kept, dropped } = judge(s.questions, await ask(checkPrompt(run.kind, s.body, s.questions), CHECK_SCHEMA));

    const pid = passageId(s.title, run.id);
    await db("passages", { method: "POST", body: JSON.stringify({
      id: pid, subject: "Reading", title: s.title, byline: KINDS[run.kind].byline, body: s.body,
      grade: 4, kind: run.kind, generated: true, premise: s.premise,
    }) });
    id = pid;
    await db("questions", { method: "POST", body: JSON.stringify(rows(run.kind, kept, pid)) });
    await finish(run.id, { status: "done", passage_id: pid,
      detail: `${s.words} words, ${kept.length} questions${dropped.length ? `; dropped: ${dropped.map((d: { reason: string }) => d.reason).join("; ")}` : ""}` });
  } catch (e) {
    // A passage without its questions must not count as stock.
    if (id) await db(`passages?id=eq.${id}`, { method: "DELETE" }).catch(() => {});
    await finish(run.id, { status: "failed", passage_id: null, detail: String((e as Error).message ?? e).slice(0, 1000) });
  }
}

const finish = (id: string, row: Record<string, unknown>) =>
  db(`story_runs?id=eq.${id}`, { method: "PATCH", body: JSON.stringify({ ...row, finished_at: new Date().toISOString() }) })
    .catch((e) => console.error("could not record run", id, e));

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "POST") return new Response("POST only", { status: 405, headers: CORS });
  try {
    const run = await db("rpc/claim_story_run", { method: "POST", body: "{}" });
    if (!run.go) return Response.json({ ok: true, writing: false, why: run.why }, { headers: CORS });
    // Writing takes a minute or two, so answer now and finish in the background.
    const work = write(run);
    if (typeof EdgeRuntime !== "undefined") EdgeRuntime.waitUntil(work); else await work;
    return Response.json({ ok: true, writing: true, kind: run.kind }, { headers: CORS });
  } catch (e) {
    console.error(e);
    return Response.json({ ok: false }, { status: 500, headers: CORS });
  }
});
