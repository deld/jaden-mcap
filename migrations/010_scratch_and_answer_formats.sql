-- Scratch work, saved with each answer.
--
-- What Jaden typed in the scratchpad while working a question. Never graded;
-- he sees it in the review and a parent sees it in the session drill-down.
-- The app limits it to 2,000 characters and so does the table, because the
-- app's public key can insert here.
ALTER TABLE question_attempts ADD COLUMN IF NOT EXISTS scratch text;
ALTER TABLE question_attempts DROP CONSTRAINT IF EXISTS question_attempts_scratch_len;
ALTER TABLE question_attempts ADD CONSTRAINT question_attempts_scratch_len CHECK (length(scratch) <= 2000);

-- questions.correct for type 'numeric' may now also be a JSON string when the
-- form of the answer matters: "3:00", "3/4", "2 3/5", "$7.75", "25%".
-- The rewording that uses it is in 011.
