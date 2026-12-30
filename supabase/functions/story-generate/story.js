// ─────────────────────────────────────────────────────────────────────────
// Pure helpers for story-generate. No network, no Deno: covered by
// story.test.mjs under plain node.
//
// Nobody reads these stories before Jaden does, so the checks here and the
// blind second pass are what stand in for a parent's look. Anything doubtful
// is thrown away; the next request writes another.
// ─────────────────────────────────────────────────────────────────────────
import { reconcile, solverView, toRows } from "../worksheet-intake/worksheet.js";

export const MIN_QUESTIONS = 5;

export const KINDS = {
  story: {
    domain: "RL", byline: "An original story",
    categories: ["Story Elements", "Theme", "Drawing Conclusions", "Figurative Language",
                 "Summarizing", "Point of View", "Vocabulary in Context"],
  },
  article: {
    domain: "RI", byline: "An original article",
    categories: ["Main Idea & Details", "Text Structure", "Author's Viewpoint", "Drawing Conclusions",
                 "Summarizing", "Vocabulary in Context"],
  },
};

// Left to itself the model writes the same gentle story about a lost dog.
// A random pick from each list moves it somewhere new.
const PLACES = ["a fishing town in winter", "a city apartment building", "a desert research station", "a mountain village long ago",
  "a school robotics room", "a traveling circus", "a farm during a storm", "a museum after closing", "a space station",
  "a busy street market", "a lighthouse", "a neighborhood basketball court", "a train crossing the country", "a public library",
  "a tide pool beach", "a family restaurant", "an underground cave", "a bike repair shop", "a kingdom with odd rules", "a summer camp by a river"];
const GENRES = ["realistic fiction", "a mystery", "an adventure", "historical fiction", "science fiction", "a folktale",
  "humorous fiction", "a fantasy", "a sports story", "a survival story"];
const TURNS = ["someone must admit a mistake", "a plan works for the wrong reason", "two friends want opposite things",
  "a small kindness is returned later", "the expert turns out to be wrong", "something thought useless saves the day",
  "a promise becomes hard to keep", "a rival becomes a partner", "someone learns to ask for help", "winning costs too much",
  "a secret is harder to keep than expected", "patience beats speed"];
const TOPICS = ["how an animal survives somewhere extreme", "how a common object was invented", "a natural force such as erosion, tides or lightning",
  "how people built something enormous", "a job most people never see", "how a food gets from farm to table", "a body system and how it works",
  "an ancient civilization's daily life", "how explorers found their way", "something surprising about space", "how a sport or game began",
  "how scientists study something they cannot see", "a plant with an unusual way of living", "how messages traveled before telephones",
  "weather and how it is predicted", "how a city solves a problem such as water or trash", "life in the deep ocean", "how music or sound works"];

const pick = (list, rnd) => list[Math.floor(rnd() * list.length)];

export function seed(kind, rnd = Math.random) {
  return kind === "article"
    ? `Topic area: ${pick(TOPICS, rnd)}. Choose one specific subject within it.`
    : `Kind of story: ${pick(GENRES, rnd)}. Setting: ${pick(PLACES, rnd)}. What it turns on: ${pick(TURNS, rnd)}.`;
}

const str = { type: "string" };
export const STORY_SCHEMA = {
  type: "object", additionalProperties: false,
  required: ["title", "premise", "paragraphs", "questions"],
  properties: {
    title: str, premise: str,
    paragraphs: { type: "array", items: str },
    questions: { type: "array", items: {
      type: "object", additionalProperties: false,
      required: ["category", "text", "options", "answer", "hint", "solution"],
      properties: { category: str, text: str, options: { type: "array", items: str }, answer: str, hint: str, solution: str },
    } },
  },
};
export const CHECK_SCHEMA = {
  type: "object", additionalProperties: false,
  required: ["answers", "problems"],
  properties: {
    answers: { type: "array", items: {
      type: "object", additionalProperties: false, required: ["n", "answer"],
      properties: { n: { type: "integer" }, answer: str },
    } },
    problems: { type: "array", items: str },
  },
};

export function writePrompt(kind, { avoid = [], rnd = Math.random } = {}) {
  const k = KINDS[kind];
  return `Write one original ${kind === "article" ? "informational article" : "short story"} and its comprehension questions for Jaden, a 4th grader in Maryland preparing for the state reading test (MCAP).

${seed(kind, rnd)}

The passage:
- 450 to 700 words in 7 to 12 paragraphs, at a solid 4th grade reading level, with a few words worth working out from context.
- It should be worth reading for its own sake: ${kind === "article"
    ? "specific, surprising and clearly organized. Use only well-established facts. Do not invent people, quotations, studies or exact statistics."
    : "a character who wants something, a real difficulty, and an ending that is earned. Let the reader infer feelings and the theme; never state the lesson."}
- Entirely your own. Do not retell or borrow characters from any existing book, film or story.
- Suitable for a 9-year-old. Name characters varied names, and do not name anyone Jaden.
- "paragraphs" holds one paragraph per entry, without numbers. The app numbers them from 1.

The questions:
- Exactly 7, each answerable only by reading this passage, in roughly the order a reader meets the evidence. At least four need inference rather than finding a sentence.
- "category" is one of: ${k.categories.join("; ")}. Use at least four different ones, and "Vocabulary in Context" at most twice.
- 4 options, exactly one correct. Every wrong option is tempting to someone who skimmed, and definitely wrong to someone who read closely. Keep the four about the same length, so the right one does not stand out. No "A." or "B)" prefixes, and no "all of the above".
- "answer" is the exact text of the correct option.
- When a question points to a place in the passage, name the paragraph number, and make sure the number is right.
- "hint" sends the reader back to the right part without giving the answer. "solution" explains in two or three short lines why the answer is right, quoting the passage. Never refer to options by letter; the app shuffles them.

"title" is 2 to 7 words. "premise" is one plain sentence saying what the passage is about.
Use plain text everywhere: no markdown, no HTML, no < or > characters.${avoid.length
    ? `\n\nJaden has already read these. Write something clearly different in subject, setting and characters:\n${avoid.map((a) => `- ${a}`).join("\n")}` : ""}`;
}

export function checkPrompt(kind, body, questions) {
  return `You are checking a reading passage before a 9-year-old sees it. Read it, then answer every question from the passage alone.

For each question give the exact text of the one best option, with "n" set to the question's number. If no option is right, or two are equally right, answer "none".

In "problems", list anything serious enough to keep the passage from a 4th grader: content that is unsuitable or frightening for that age, a contradiction that breaks the ${kind === "article" ? "article, or a statement of fact that is wrong" : "story, or characters or plot taken from an existing book or film"}. Leave it empty if there is nothing serious. Matters of taste do not belong there.

PASSAGE (paragraphs are numbered)

${body}

QUESTIONS

${solverView(questions)}`;
}

const words = (s) => String(s).split(/\s+/).filter(Boolean).length;

/** Tidy the model's story into what the app stores. Throws if it is not fit to use. */
export function shape(kind, out) {
  const title = String(out?.title ?? "").replace(/\s+/g, " ").trim();
  const paras = (out?.paragraphs ?? []).map((p) => String(p).replace(/\s+/g, " ").trim().replace(/^\d+[.)]?\s+(?=[A-Z"“])/, "")).filter(Boolean);
  const n = paras.reduce((t, p) => t + words(p), 0);
  if (!title || title.length > 80) throw new Error("no usable title");
  if (paras.length < 5 || paras.length > 16) throw new Error(`${paras.length} paragraphs`);
  if (n < 350 || n > 950) throw new Error(`${n} words`);
  // The app puts this text straight into the page.
  if (/[<>]/.test(JSON.stringify(out))) throw new Error("contains markup");
  const cats = KINDS[kind].categories;
  const questions = (out.questions ?? []).filter((q) => cats.includes(q.category)).map((q) => ({ ...q, type: "single" }));
  if (questions.length < MIN_QUESTIONS) throw new Error(`only ${questions.length} usable questions`);
  return { title, premise: String(out.premise ?? "").trim().slice(0, 200), questions, words: n,
           body: paras.map((p, i) => `${i + 1} ${p}`).join("\n\n") };
}

/** Keep what the blind reader agreed with. Throws if the passage itself has a problem. */
export function judge(questions, checked) {
  const problems = (checked?.problems ?? []).map((p) => String(p).trim()).filter(Boolean);
  if (problems.length) throw new Error(`rejected: ${problems.join("; ").slice(0, 400)}`);
  const { kept, dropped } = reconcile(questions, checked?.answers);
  if (kept.length < MIN_QUESTIONS) {
    throw new Error(`only ${kept.length} of ${questions.length} questions agreed: ${dropped.map((d) => d.reason).join("; ").slice(0, 400)}`);
  }
  return { kept, dropped };
}

export function passageId(title, unique) {
  const slug = title.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
  return `gen-${slug || "story"}-${unique.slice(0, 8)}`;
}

export function rows(kind, kept, passage_id) {
  return toRows(kept, { subject: "Reading", domain: KINDS[kind].domain, assignment: null, grade: 4 })
    .map((r) => ({ ...r, passage_id, active: true, track: "test_prep", source: "generated" }));
}
