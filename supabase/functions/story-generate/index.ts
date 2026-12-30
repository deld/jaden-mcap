// ─────────────────────────────────────────────────────────────────────────
// story-generate - writes one reading passage with questions, if one is due.
//
//   The app asks (after a story is used, or on opening)
//   ->  claim_story_run() decides: stock full? cap reached? already running?
//   ->  Claude writes a passage and 7 questions
//   ->  a second, blind pass answers them and looks for problems
//   ->  survivors go live; a doubtful passage is thrown away
//   ->  ask again, until the database says there is enough
//
// A book a parent has approved is served first. The first run for a book also
// works out, once, how that book reads and what must not be borrowed from it.
//
// PUBLIC endpoint: Jaden has no account, so anyone may ask. Asking takes no
// input at all, and every limit is enforced in the database (migration 012),
// so the most a stranger can do is have the day's stories written early.
// ─────────────────────────────────────────────────────────────────────────
import Anthropic from "npm:@anthropic-ai/sdk@0.132.1";
import {
  shape, judge, rows, bookPrompt, checkBook, borrowed, BOOK_SCHEMA, passageId, writePrompt, checkPrompt, KINDS, STORY_SCHEMA, CHECK_SCHEMA,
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

type Tokens = { in: number; out: number };
type Profile = ReturnType<typeof checkBook>;
type Run = { id: string; kind: "story" | "article"; book?: { id: string; title: string; profile: Profile | null } };

/** One structured-output call. Throws unless the answer is complete and valid. */
async function ask(tokens: Tokens, prompt: string, schema: Record<string, unknown>) {
  const msg = await anthropic.beta.messages.stream({
    model: MODEL,
    max_tokens: 32000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort: "medium", format: { type: "json_schema", schema } },
    messages: [{ role: "user", content: prompt }],
  }).finalMessage();
  tokens.in += msg.usage.input_tokens; tokens.out += msg.usage.output_tokens;
  if (msg.stop_reason !== "end_turn") throw new Error(`the model stopped early (${msg.stop_reason})`);
  return JSON.parse(msg.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join(""));
}

/** How the book reads. Worked out once, then kept with the request. Null if it can't be used. */
async function profileOf(book: NonNullable<Run["book"]>, tokens: Tokens): Promise<Profile | null> {
  if (book.profile) return book.profile;
  const out = await ask(tokens, bookPrompt(book.title), BOOK_SCHEMA);
  try {
    const profile = checkBook(out);
    await db(`book_requests?id=eq.${book.id}`, { method: "PATCH", body: JSON.stringify({ profile }) });
    return profile;
  } catch (e) {
    await db(`book_requests?id=eq.${book.id}`, { method: "PATCH",
      body: JSON.stringify({ status: "unknown", note: (e as Error).message }) });
    return null;
  }
}

async function write(run: Run) {
  let id: string | null = null;
  const tokens: Tokens = { in: 0, out: 0 };
  const spent = () => ` [${tokens.in} in, ${tokens.out} out]`;
  try {
    const book = run.book ? await profileOf(run.book, tokens) : null;
    if (run.book && !book) {
      await finish(run.id, { status: "failed", detail: `book not usable: ${run.book.title}` + spent() });
      return;
    }
    const recent = await db("passages?select=title,premise&generated=eq.true&order=created_at.desc&limit=60");
    const avoid = recent.map((p: { title: string; premise: string }) => `${p.title}: ${p.premise ?? ""}`);
    const s = shape(run.kind, await ask(tokens, writePrompt(run.kind, { avoid, book }), STORY_SCHEMA));
    const taken = book ? borrowed(book, `${s.title} ${s.body}`) : [];
    if (taken.length) throw new Error(`rejected: uses names from the book (${taken.join(", ")})`);
    const { kept, dropped } = judge(s.questions,
      await ask(tokens, checkPrompt(run.kind, `${s.title}\n\n${s.body}`, s.questions, book), CHECK_SCHEMA));

    const pid = passageId(s.title, run.id);
    await db("passages", { method: "POST", body: JSON.stringify({
      id: pid, subject: "Reading", title: s.title, body: s.body,
      byline: book ? `An original story, to go with your reading of ${book.title}` : KINDS[run.kind].byline,
      grade: 4, kind: run.kind, generated: true, premise: s.premise, book_id: run.book?.id ?? null,
    }) });
    id = pid;
    await db("questions", { method: "POST", body: JSON.stringify(rows(run.kind, kept, pid)) });
    await finish(run.id, { status: "done", passage_id: pid,
      detail: `${s.words} words, ${kept.length} questions${dropped.length ? `; dropped: ${dropped.map((d: { reason: string }) => d.reason).join("; ")}` : ""}` + spent() });
  } catch (e) {
    // A passage without its questions must not count as stock.
    if (id) await db(`passages?id=eq.${id}`, { method: "DELETE" }).catch(() => {});
    await finish(run.id, { status: "failed", passage_id: null, detail: String((e as Error).message ?? e).slice(0, 1000) + spent() });
    return;   // don't chain after a failure: the next ask will try again
  }
  await fetch(`${SUPABASE_URL}/functions/v1/story-generate`, { method: "POST" }).catch(() => {});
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
