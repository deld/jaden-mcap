// ─────────────────────────────────────────────────────────────────────────
// Pure helpers for worksheet-intake. No network, no Deno: everything here is
// covered by worksheet.test.mjs under plain node.
//
// The function turns a photographed or scanned worksheet into NEW practice
// questions on the same skills - the same thing the upload_*_packet_*.py
// scripts do by hand. The model writes them; this file decides whether what
// it wrote is fit to put in front of Jaden. Like the spelling parser, it is
// strict: a question that fails any check is dropped, and a worksheet that
// leaves too few survivors is refused rather than published thin.
// ─────────────────────────────────────────────────────────────────────────

export const MIN_QUESTIONS = 5;
export const MAX_QUESTIONS = 30;

export const DOMAINS = {
  Math: ["OA", "NBT", "NF", "MD", "G"],
  Reading: ["RL", "RI", "L"],
};

// ── Who gets through the door ────────────────────────────────────────────
// Unlike spelling mail, a worksheet has no school origin to check: it is a
// photo or scan a parent took. So only a known sender gets in. The inbound
// address relays our secret on every message (see the spelling README), so
// the sender check is what keeps a stranger's attachment out.
/** @param {{ from?: string, allowedFrom?: string[] }} [args] */
export function triage({ from = "", allowedFrom = [] } = {}) {
  const fromLc = String(from).toLowerCase();
  if (allowedFrom.some((a) => a && fromLc.includes(a))) {
    return { process: true, detail: "sent by a known sender" };
  }
  return { process: false, detail: `rejected: not from a known sender (from: ${from || "unknown"})` };
}

// ── Attachments ──────────────────────────────────────────────────────────
const IMAGE_TYPES = ["image/jpeg", "image/png", "image/gif", "image/webp"];
const BY_EXT = {
  pdf: "application/pdf", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png",
  gif: "image/gif", webp: "image/webp", heic: "image/heic", heif: "image/heif",
};
// Signature logos and tracking pixels ride along on most email. A phone photo
// of a worksheet page is far larger than this.
const MIN_IMAGE_BYTES = 20_000;
const MAX_TOTAL_BYTES = 25_000_000;

const b64Bytes = (b64) => Math.floor((String(b64).replace(/[^A-Za-z0-9+/]/g, "").length * 3) / 4);

function mediaTypeOf(a) {
  const declared = String(a.content_type ?? a.contentType ?? "").toLowerCase().split(";")[0].trim();
  if (declared && declared !== "application/octet-stream") return declared === "image/jpg" ? "image/jpeg" : declared;
  const ext = String(a.file_name ?? a.filename ?? "").toLowerCase().split(".").pop();
  return BY_EXT[ext] ?? declared;
}

/**
 * The worksheet pages in a CloudMailin JSON payload, in the order sent.
 * Each is { name, mediaType, data?, url?, bytes }: `data` is base64 when
 * CloudMailin embeds the file, `url` when an attachment store is configured.
 * Throws with a reason a parent can act on when nothing usable is attached.
 * @returns {{ name: string, mediaType: string, data?: string, url?: string, bytes: number }[]}
 */
export function pickAttachments(payload) {
  const raw = Array.isArray(payload?.attachments) ? payload.attachments : [];
  const pages = [];
  const skipped = [];
  for (const a of raw) {
    const name = String(a.file_name ?? a.filename ?? "attachment");
    const mediaType = mediaTypeOf(a);
    const data = typeof a.content === "string" ? a.content.replace(/\s+/g, "") : undefined;
    const url = typeof a.url === "string" ? a.url : undefined;
    const bytes = Number(a.size) || (data ? b64Bytes(data) : 0);
    if (!data && !url) { skipped.push(`${name}: empty`); continue; }

    if (mediaType === "image/heic" || mediaType === "image/heif") {
      throw new Error(`${name} is an iPhone HEIC photo, which can't be read. ` +
        `Re-send it as a JPEG (in Photos, Share -> Options -> Most Compatible, or Settings -> Camera -> Formats -> Most Compatible).`);
    }
    if (mediaType === "application/pdf") { pages.push({ name, mediaType, data, url, bytes }); continue; }
    if (IMAGE_TYPES.includes(mediaType)) {
      if (bytes && bytes < MIN_IMAGE_BYTES) { skipped.push(`${name}: too small to be a page`); continue; }
      pages.push({ name, mediaType, data, url, bytes });
      continue;
    }
    skipped.push(`${name}: ${mediaType || "unknown type"}`);
  }
  if (!pages.length) {
    throw new Error("No worksheet attached. Send the pages as photos (JPEG/PNG) or a PDF." +
      (skipped.length ? ` Ignored: ${skipped.join("; ")}` : ""));
  }
  const total = pages.reduce((n, p) => n + (p.bytes || 0), 0);
  if (total > MAX_TOTAL_BYTES) {
    throw new Error(`Attachments total ${(total / 1e6).toFixed(1)} MB; the limit is 25 MB. Send fewer or smaller pages.`);
  }
  return pages;
}

// ── What the model is asked for ──────────────────────────────────────────
// Structured outputs guarantee the shape; everything about MEANING (is the
// marked answer one of the options, is a numeric answer a number) is checked
// below, because the schema cannot express it.
const QUESTION_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["type", "category", "text", "options", "answer", "hint", "solution"],
  properties: {
    type: { type: "string", enum: ["single", "numeric"] },
    category: { type: "string" },
    text: { type: "string" },
    options: { type: "array", items: { type: "string" } },
    answer: { type: "string" },
    hint: { type: "string" },
    solution: { type: "string" },
  },
};

export const GENERATE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["readable", "problem", "subject", "domain", "title", "skills", "questions"],
  properties: {
    readable: { type: "boolean" },
    problem: { type: "string" },
    subject: { type: "string", enum: ["Math", "Reading"] },
    domain: { type: "string", enum: [...DOMAINS.Math, ...DOMAINS.Reading] },
    title: { type: "string" },
    skills: { type: "string" },
    questions: { type: "array", items: QUESTION_SCHEMA },
  },
};

export const SOLVE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["answers"],
  properties: {
    answers: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["n", "answer"],
        properties: { n: { type: "integer" }, answer: { type: "string" } },
      },
    },
  },
};

export const GENERATE_PROMPT = `You are preparing practice for Jaden, a 4th grader in Maryland, from a worksheet his teacher sent home. The attached pages are the worksheet.

Write NEW practice questions that exercise the same skills as the worksheet, the way a teacher would write a second worksheet: different numbers, different names and contexts, same kind of thinking. Do not copy the worksheet's own problems, and do not copy its reading passages - write short original passages instead.

Rules for every question:
- It must stand on its own as text. Jaden will not see the worksheet or any picture. If the skill uses a model or diagram, describe it in words (e.g. "Write a mixed number: 2 wholes and 3 fourths").
- type "single": 3 to 5 options, exactly one correct. Options are plain text with no "A." or "B)" prefixes. Every wrong option is a mistake a 4th grader would plausibly make, and is definitely wrong. "answer" is the exact text of the correct option.
- type "numeric": Jaden types the answer. "options" is []. "answer" is one of: a plain number such as 42 or 3.5 (no units, no commas); a fraction or mixed number in simplest form such as 3/4 or 2 3/5; a clock time such as 3:00; money such as $7.75; a percent such as 25%. Ask for the answer the way a teacher would. Never ask for only part of an answer (just the numerator, just the minutes, the amount in cents) to make it easier to type. If the answer is a fraction, say in the question to write it in simplest form.
- "category" is a short topic name such as "Mixed Numbers" or "Main Idea"; reuse the same name for questions on the same skill.
- "hint" nudges without giving the answer away. "solution" shows the working in short lines a 9-year-old can follow, separated by newlines.
- Reading questions quote the passage they ask about inside "text", starting with "Read: '...'".

Write between 10 and 20 questions, roughly in the worksheet's order, covering each skill it practises.

"title" names the worksheet the way a parent would, in 2-5 words, such as "Fractions Exercises 20-23" or "Main Idea Practice". "skills" is one or two sentences on what the worksheet covers. "domain" is the Common Core domain that fits best (Math: OA, NBT, NF, MD, G; Reading: RL, RI, L).

If the pages are not a school worksheet, or are too blurry, cropped or dark to read reliably, set "readable" to false, explain why in "problem", and return no questions. Otherwise set "readable" to true and "problem" to "".`;

export const SOLVE_PROMPT = `Below are practice questions for a 4th grader. Solve each one independently and carefully.

For a question with options, answer with the exact text of the one correct option. For a question without options, answer with only the value: a plain number, a fraction or mixed number in simplest form (3/4, 2 3/5), a clock time (3:00), money ($7.75) or a percent (25%), whichever the question asks for.

Return one answer per question, with "n" set to the question's number.`;

/** The questions as the solver sees them: numbered, no answers, no hints. */
export function solverView(questions) {
  return questions.map((q, i) => {
    const opts = q.type === "single" ? "\nOptions:\n" + q.options.map((o) => `- ${o}`).join("\n") : "\n(Type the answer.)";
    return `Question ${i + 1}:\n${q.text}${opts}`;
  }).join("\n\n");
}

// ── Checking what came back ──────────────────────────────────────────────
const squash = (s) => String(s ?? "").trim().replace(/\s+/g, " ").toLowerCase();
const LETTER_PREFIX = /^\(?[A-Ha-h][.):]\s+/;
// Questions that lean on something Jaden cannot see.
const NEEDS_PICTURE = /\b(the|this) (picture|diagram|figure|model|graph|chart|image|table) (above|below|shown)\b|\bshown (above|below)\b|\bon the worksheet\b|\bsee (the )?(picture|diagram|figure)\b/i;

export function parseNumber(s) {
  const t = String(s ?? "").trim().replace(/,/g, "");
  if (!/^-?\d+(\.\d+)?$/.test(t)) return null;
  return Number(t);
}

const gcd = (a, b) => (b ? gcd(b, a % b) : a);

/**
 * A typed answer as the app stores and grades it: a number, or a string when
 * the form matters ("3/4", "2 3/5", "3:00", "$7.75", "25%"). Null if it is
 * none of those, or a fraction that is not in simplest form - the app marks
 * an unsimplified answer wrong, so the key can never be one.
 */
export function typedAnswer(s) {
  const n = parseNumber(s);
  if (n !== null) return n;
  const t = String(s ?? "").trim().replace(/\s+/g, " ");
  if (/^([1-9]|1\d|2[0-3]):[0-5]\d$/.test(t)) return t;
  if (/^\$\d{1,3}(,?\d{3})*(\.\d{2})?$/.test(t)) return t.replace(/,/g, "");
  if (/^\d+(\.\d+)?%$/.test(t)) return t;
  const m = t.match(/^(?:([1-9]\d*) )?([1-9]\d*)\/([1-9]\d*)$/);
  if (!m) return null;
  const top = Number(m[2]), bottom = Number(m[3]);
  return bottom > 1 && gcd(top, bottom) === 1 && !(m[1] && top > bottom) ? t : null;
}

/** A failure reason for one generated question, or null if it is usable. */
export function checkQuestion(q) {
  if (!q || typeof q !== "object") return "not a question";
  for (const k of ["text", "category", "hint", "solution"]) {
    if (!String(q[k] ?? "").trim()) return `missing ${k}`;
  }
  if (NEEDS_PICTURE.test(q.text)) return "refers to a picture Jaden cannot see";

  if (q.type === "numeric") {
    if (typedAnswer(q.answer) === null) return `answer "${q.answer}" is not a number, simplest-form fraction, time, money or percent`;
    return null;
  }
  if (q.type !== "single") return `unknown type "${q.type}"`;

  const opts = Array.isArray(q.options) ? q.options.map((o) => String(o).trim()) : [];
  if (opts.length < 3 || opts.length > 5) return `${opts.length} options (need 3-5)`;
  if (opts.some((o) => !o)) return "an option is blank";
  if (opts.filter((o) => LETTER_PREFIX.test(o)).length >= 2) return "options carry A/B/C letter prefixes";
  if (new Set(opts.map(squash)).size !== opts.length) return "two options are the same";
  const hits = opts.filter((o) => squash(o) === squash(q.answer)).length;
  if (hits !== 1) return `answer "${q.answer}" is not exactly one of the options`;
  return null;
}

/** Does the independent solver's answer match the generator's? */
export function agrees(q, solved) {
  if (solved == null) return false;
  if (q.type === "numeric") {
    const a = typedAnswer(q.answer), b = typedAnswer(solved);
    if (a === null || b === null) return false;
    if (typeof a === "number" && typeof b === "number") return Math.abs(a - b) < 1e-9;
    // "$5" and "$5.00" are one amount; every other form must match exactly.
    const money = (v) => (String(v).startsWith("$") ? Number(String(v).slice(1)) : null);
    return money(a) !== null ? money(a) === money(b) : a === b;
  }
  return squash(q.answer) === squash(solved);
}

/**
 * Keep a question only if it passes every check AND the solver, working
 * blind, reached the same answer. Disagreement does not tell us which side is
 * wrong, so the question goes either way - the same generate-then-solve idea
 * as the packet scripts' `verify`, without a hand-written expression.
 */
export function reconcile(questions, solvedAnswers) {
  const byN = new Map((solvedAnswers ?? []).map((a) => [Number(a.n), a.answer]));
  const kept = [], dropped = [];
  questions.forEach((q, i) => {
    const bad = checkQuestion(q);
    if (bad) { dropped.push({ text: q?.text, reason: bad }); return; }
    const solved = byN.get(i + 1);
    if (!agrees(q, solved)) {
      dropped.push({ text: q.text, reason: `solver answered "${solved ?? "nothing"}", key says "${q.answer}"` });
      return;
    }
    kept.push(q);
  });
  return { kept, dropped };
}

/** Throws if the worksheet-level fields are unusable. */
export function checkWorksheet(out) {
  if (!out || typeof out !== "object") throw new Error("The model returned nothing usable");
  if (!out.readable) throw new Error(`Couldn't read the worksheet: ${out.problem || "no reason given"}`);
  if (!DOMAINS[out.subject]) throw new Error(`Unknown subject "${out.subject}"`);
  if (!DOMAINS[out.subject].includes(out.domain)) {
    throw new Error(`Domain "${out.domain}" does not belong to ${out.subject}`);
  }
  if (!String(out.title ?? "").trim()) throw new Error("No worksheet title");
  if (!Array.isArray(out.questions) || !out.questions.length) throw new Error("No questions were written");
}

// ── Naming and rows ──────────────────────────────────────────────────────
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sept", "Oct", "Nov", "Dec"];

/** "Oct 20 Fractions Exercises 20-23" - how the classwork list groups sheets. */
export function assignmentName(title, date = new Date(), taken = []) {
  const clean = String(title).replace(/\s+/g, " ").trim().slice(0, 60);
  const base = `${MONTHS[date.getUTCMonth()]} ${date.getUTCDate()} ${clean}`;
  const used = new Set(taken.map((t) => String(t).toLowerCase()));
  if (!used.has(base.toLowerCase())) return base;
  for (let n = 2; ; n++) {
    const next = `${base} (${n})`;
    if (!used.has(next.toLowerCase())) return next;
  }
}

const L = "ABCDEFGH";

/**
 * Question rows, inserted INACTIVE. Nothing reaches Jaden until a parent
 * presses Publish in the app, which flips `active`.
 */
export function toRows(questions, { subject, domain, assignment, grade = 4 }) {
  return questions.map((q) => {
    const single = q.type === "single";
    const options = single ? q.options.map((o) => String(o).trim()) : null;
    const correct = single
      ? [L[options.findIndex((o) => squash(o) === squash(q.answer))]]
      : typedAnswer(q.answer);
    return {
      grade, subject, domain, category: String(q.category).trim(),
      type: q.type, text: String(q.text).trim(), options, correct,
      hint: String(q.hint).trim(), solution: String(q.solution).trim(),
      active: false, source: "packet", track: "classwork", assignment,
    };
  });
}

// ── Keeping the original ─────────────────────────────────────────────────
// Every worksheet's source file is kept in the private `worksheets` bucket,
// so a parent can look at the real page behind a set of questions - to check
// one, or to re-run it later. Emailed pages are saved here by the function
// (email/<run>/...); in-app uploads are saved full-size by the browser first
// (uploads/...), because the copy sent for reading has been shrunk.
export const BUCKET = "worksheets";

/** A storage-safe file name: letters, digits, dot, dash, underscore. */
export function safeName(name) {
  const clean = String(name ?? "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^\w.-]+/g, "-")
    .replace(/-+\./g, ".").replace(/^[-.]+|-+$/g, "");
  return clean.slice(-80) || "file";
}

/** Where an emailed page is kept: email/<run>/01-page.jpg */
export function emailSourcePath(runKey, i, name) {
  return `email/${safeName(runKey)}/${String(i + 1).padStart(2, "0")}-${safeName(name)}`;
}

/**
 * The originals an in-app upload says it saved. The browser chose these
 * paths, so they are held to the shape it is allowed to write (see the
 * storage policy in migration 008): under uploads/, no traversal.
 * @returns {{ path: string, name: string, type: string, bytes: number }[]}
 */
export function checkSourceFiles(list) {
  if (list == null) return [];
  if (!Array.isArray(list) || list.length > 20) throw new Error("source_files must be a list of at most 20 files");
  return list.map((f) => {
    const path = String(f?.path ?? "");
    if (!/^uploads\/[\w.\/-]+$/.test(path) || path.includes("..") || path.includes("//")) {
      throw new Error(`Not an upload path: "${path}"`);
    }
    return { path, name: String(f.name ?? path.split("/").pop()).slice(0, 120),
             type: String(f.type ?? "").slice(0, 80), bytes: Number(f.bytes) || 0 };
  });
}
