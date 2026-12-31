// ─────────────────────────────────────────────────────────────────────────
// idea-email - emails a parent about each idea sent from the idea board.
//
// The app calls this after sending an idea. Jaden has no account, so anyone
// could call it, and that is why it takes no input at all: claim_idea_emails()
// (migration 015) decides what still needs an email and enforces the daily
// limit, and mail only ever goes to parents already linked in `parents`.
// ─────────────────────────────────────────────────────────────────────────
import nodemailer from "npm:nodemailer@7.0.13";
import { renderIdea } from "./email.js";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY  = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const GMAIL_USER   = Deno.env.get("GMAIL_USER") ?? "";
const GMAIL_PASS   = Deno.env.get("GMAIL_APP_PASSWORD") ?? "";
const APP_URL      = Deno.env.get("APP_URL") || "https://deld.github.io/jaden-mcap/";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "content-type, apikey, authorization",
};
const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: CORS });

async function db(path: string, init: RequestInit = {}) {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, ...(init.headers ?? {}) },
  });
  if (!r.ok) throw new Error(`${path.split("?")[0]}: HTTP ${r.status}`);
  return r.status === 204 ? null : r.json();
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return reply({ ok: false }, 405);
  // Checked before claiming, so ideas sent before email is set up are kept
  // and go out once it is.
  if (!GMAIL_USER || !GMAIL_PASS) return reply({ ok: false, error: "email is not set up" });
  try {
    const parents = await db("parents?receives_ideas=eq.true&select=email,student");
    if (!parents.length) return reply({ ok: false, error: "no parent gets idea emails" });
    const ideas = await db("rpc/claim_idea_emails", { method: "POST", body: "{}" });
    if (!ideas.length) return reply({ ok: true, sent: 0 });

    // Port 465 (implicit TLS): Supabase Edge Functions block outbound 25 and 587.
    const mailer = nodemailer.createTransport({
      host: "smtp.gmail.com", port: 465, secure: true, auth: { user: GMAIL_USER, pass: GMAIL_PASS },
    });
    let sent = 0;
    for (const idea of ideas) {
      const to = parents.filter((p: any) => p.student === idea.student).map((p: any) => p.email);
      try {
        await mailer.sendMail({ from: `"After School Knowledge" <${GMAIL_USER}>`, to, ...renderIdea(idea, APP_URL) });
        sent++;
      } catch (e) {
        console.error("idea email failed:", (e as Error).message);
        await db(`ideas?id=eq.${idea.id}`, { method: "PATCH", headers: { Prefer: "return=minimal" }, body: '{"notified_at":null}' }).catch(() => {});
      }
    }
    return reply({ ok: sent === ideas.length, sent });
  } catch (e) {
    console.error(e);
    return reply({ ok: false, error: "could not send" }, 500);
  }
});
