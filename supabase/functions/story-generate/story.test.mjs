import assert from "node:assert/strict";
import { shape, judge, rows, passageId, writePrompt, checkPrompt, KINDS } from "./story.js";

let pass = 0, fail = 0;
const t = (name, fn) => { try { fn(); pass++; console.log("  ok  ", name); } catch (e) { fail++; console.log("  FAIL", name, "-", e.message); } };

const para = Array(60).fill("word").join(" ");
const q = (i, o = {}) => ({ category: "Theme", text: `Question ${i}?`, options: ["a", "b", "c", "d"], answer: "b", hint: "h", solution: "s", ...o });
const out = (o = {}) => ({ title: "The Night Ferry", premise: "p", paragraphs: Array(8).fill(para), questions: [1,2,3,4,5,6,7].map((i) => q(i)), ...o });
const all = (a) => [1,2,3,4,5,6,7].map((n) => ({ n, answer: a }));

t("a good story is numbered and kept", () => {
  const s = shape("story", out());
  assert.ok(s.body.startsWith("1 word") && s.body.includes("\n\n8 word"));
  assert.equal(s.words, 480);
});
t("numbers the model added are not doubled", () =>
  assert.ok(shape("story", out({ paragraphs: ["1 The boat left. " + para, ...Array(7).fill(para)] })).body.startsWith("1 The boat")));
t("too short, too long and untitled are refused", () => {
  assert.throws(() => shape("story", out({ paragraphs: Array(8).fill("Too short.") })), /words/);
  assert.throws(() => shape("story", out({ paragraphs: Array(16).fill(para + " " + para) })), /words/);
  assert.throws(() => shape("story", out({ title: "" })), /title/);
});
t("markup anywhere is refused", () => {
  assert.throws(() => shape("story", out({ title: "<img src=x>" })), /markup/);
  assert.throws(() => shape("story", out({ questions: [q(1, { hint: "<b>" }), ...out().questions] })), /markup/);
});
t("questions in the wrong category are dropped", () =>
  assert.throws(() => shape("article", out()), /only 0/));
t("blind agreement keeps questions; disagreement refuses the story", () => {
  assert.equal(judge(shape("story", out()).questions, { answers: all("b"), problems: [] }).kept.length, 7);
  assert.throws(() => judge(shape("story", out()).questions, { answers: all("none"), problems: [] }), /only 0 of 7/);
});
t("a reported problem refuses the story even when every answer agrees", () =>
  assert.throws(() => judge(shape("story", out()).questions, { answers: all("b"), problems: ["wrong fact"] }), /rejected: wrong fact/));
t("rows go live in test prep under the passage", () => {
  const [r] = rows("article", [{ ...q(1), type: "single" }], "gen-x");
  assert.deepEqual([r.active, r.track, r.domain, r.passage_id, r.correct, r.grade], [true, "test_prep", "RI", "gen-x", ["B"], 4]);
});
t("ids are safe and unique per run", () => assert.equal(passageId("Léo's Big—Day!", "abcdef12-3"), "gen-le-o-s-big-day-abcdef12"));
t("prompts vary, list what to avoid, and never show the checker the key", () => {
  assert.notEqual(writePrompt("story", { rnd: () => 0 }), writePrompt("story", { rnd: () => 0.9 }));
  assert.ok(writePrompt("story", { avoid: ["Old One"] }).includes("- Old One"));
  const c = checkPrompt("story", "1 body", [{ ...q(1), type: "single", solution: "SECRET" }]);
  assert.ok(c.includes("1 body") && !c.includes("SECRET"));
  assert.ok(Object.values(KINDS).every((k) => k.categories.length >= 4));
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
