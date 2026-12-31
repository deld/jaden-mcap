// The email a parent gets for one idea. Pure, so email.test.mjs covers it.
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

export function renderIdea(idea, appUrl) {
  const extras = [idea.has_drawing && "a drawing", idea.has_shot && "a picture of the screen"].filter(Boolean).join(" and ");
  const body = (idea.body ?? "").trim();
  const oneLine = body.replace(/\s+/g, " ");   // a line break in a subject could forge a header
  const subject = `${idea.student}'s idea: ${oneLine ? (oneLine.length > 60 ? oneLine.slice(0, 57) + "..." : oneLine) : extras}`;
  const how = "To answer yes, not now or no, open the app and go to the Parent Dashboard.";
  const text = [`${idea.student} has an idea for the app:`, body, extras && `Sent with ${extras}. You can see it in the dashboard.`, how, appUrl]
    .filter(Boolean).join("\n\n");
  const html = `<div style="font:16px/1.5 sans-serif;max-width:560px">
<p>${esc(idea.student)} has an idea for the app:</p>
${body ? `<blockquote style="margin:0 0 16px;padding:10px 16px;border-left:4px solid #2b6349;background:#f2f6f1;white-space:pre-wrap">${esc(body)}</blockquote>` : ""}
${extras ? `<p>Sent with ${extras}. You can see it in the dashboard.</p>` : ""}
<p>${how}</p><p><a href="${esc(appUrl)}">Open the app</a></p></div>`;
  return { subject, text, html };
}
