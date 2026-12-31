// node supabase/functions/idea-email/email.test.mjs
import assert from "node:assert/strict";
import { renderIdea } from "./email.js";
const url = "https://example.com/";
let e = renderIdea({ student: "Jaden", body: "More <b>math</b>\nBcc: x@y.z", has_drawing: true, has_shot: true }, url);
assert(!/[\r\n]/.test(e.subject));
assert(e.html.includes("&lt;b&gt;") && !e.html.includes("<b>math"));
assert(e.text.includes("a drawing and a picture of the screen"));
e = renderIdea({ student: "Jaden", body: "", has_drawing: true, has_shot: false }, url);
assert.equal(e.subject, "Jaden's idea: a drawing");
e = renderIdea({ student: "Jaden", body: "x".repeat(500) }, url);
assert(e.subject.length < 80 && !e.text.includes("Sent with"));
console.log("idea-email: all passed");
