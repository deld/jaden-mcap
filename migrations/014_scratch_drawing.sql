-- Drawn scratch work, saved next to the typed kind (010).
--
-- JSON text: a list of strokes, each [pen, x, y, x, y, ...] in whole numbers.
-- Strokes rather than a picture, so it stays small, works in light and dark,
-- and can be drawn from numbers alone: the app never puts this text in a page.
-- The app stops at 50,000 characters; the table allows a little more, because
-- a refused row would lose the answer it belongs to.
ALTER TABLE question_attempts ADD COLUMN IF NOT EXISTS scratch_drawing text;
ALTER TABLE question_attempts ADD CONSTRAINT question_attempts_drawing_len CHECK (length(scratch_drawing) <= 60000);
