-- Reword the 18 questions that were written around the old number-only box.
--
-- "Write the minutes only (e.g. 60 for 3:00 PM)" existed because the box could
-- not take a colon. It can now, so these ask for the real answer. Found by
-- searching the text of all 820 numeric questions for times, fractions, money
-- and phrases like "the numerator" or "in cents".
-- (Fill-in-the-blank ones such as "2/5 = ?/15" really do want one number.)
--
-- Apply AFTER the app that understands these formats is live: the old app
-- would mark every one of them wrong.
--
-- questions_backup_011 keeps the originals of both tables. To undo:
--   UPDATE questions q SET text=b.row->>'text', correct=b.row->'correct', hint=b.row->>'hint',
--     solution=b.row->>'solution' FROM questions_backup_011 b
--     WHERE b.src='questions' AND q.id=(b.row->>'id')::uuid;

CREATE TABLE IF NOT EXISTS questions_backup_011 (
  src text NOT NULL, saved_at timestamptz NOT NULL DEFAULT now(), row jsonb NOT NULL);
ALTER TABLE questions_backup_011 ENABLE ROW LEVEL SECURITY;  -- no policies: service role only

CREATE TEMP TABLE reword (old text, new text, correct jsonb, hint text, solution text) ON COMMIT DROP;
INSERT INTO reword VALUES
('A movie starts at 2:10 PM and lasts 50 minutes. At what time (in minutes past 2 PM) does it end? Write the minutes only (e.g. 60 for 3:00 PM).',
 'A movie starts at 2:10 PM and lasts 50 minutes. What time does it end?', '"3:00"',
 'How many minutes from 2:10 to the next hour?', E'2:10 + 50 minutes = 3:00\nThe movie ends at 3:00 PM.'),
('A swim class starts at 10:15 AM and lasts 45 minutes. At what minute does it end (write as 24-hour minutes, e.g., for 11:00 write 1100)?',
 'A swim class starts at 10:15 AM and lasts 45 minutes. What time does it end?', '"11:00"',
 'How many minutes from 10:15 to the next hour?', E'10:15 + 45 minutes = 11:00\nThe class ends at 11:00 AM.'),
('A clock shows 7:55. What time will it show in 35 minutes? Enter the minutes part (0-59).',
 'A clock shows 7:55. What time will it show in 35 minutes?', '"8:30"',
 '55 + 35 crosses the hour.', E'7:55 + 5 min = 8:00\n8:00 + 30 min = 8:30'),
('What is 2/8 + 4/8?', 'What is 2/8 + 4/8? Write your answer in simplest form.', '"3/4"',
 'Add the tops. Then divide the top and bottom by the same number.', E'2/8 + 4/8 = 6/8\nDivide top and bottom by 2.\n6/8 = 3/4'),
('What is 5/6 − 1/6?', 'What is 5/6 − 1/6? Write your answer in simplest form.', '"2/3"',
 'Subtract the tops. Then divide the top and bottom by the same number.', E'5/6 − 1/6 = 4/6\nDivide top and bottom by 2.\n4/6 = 2/3'),
('What is 3/8 + 2/8? Give the numerator of the answer (over 8).', 'What is 3/8 + 2/8?', '"5/8"',
 'Same denominator - just add the tops.', '3/8 + 2/8 = 5/8'),
('What is 3/8 + 3/8 + 2/8? Give the numerator (over 8).', 'What is 3/8 + 3/8 + 2/8? Write your answer in simplest form.', '1',
 'Add all three numerators. What do you have when the top and bottom match?', E'3 + 3 + 2 = 8\n3/8 + 3/8 + 2/8 = 8/8 = 1'),
('What is 3/10 + 45/100? Give the numerator over 100.', 'What is 3/10 + 45/100? Write your answer as a fraction in simplest form.', '"3/4"',
 'Change 3/10 to hundredths first.', E'3/10 = 30/100\n30/100 + 45/100 = 75/100\nDivide top and bottom by 25.\n75/100 = 3/4'),
('Simplify 6/9. What is the numerator of the simplest form?', 'Write 6/9 in simplest form.', '"2/3"',
 'Divide top and bottom by their common factor.', E'6 and 9 are both divisible by 3.\n6/9 = 2/3'),
('Write 5/10 in its simplest form. What is the denominator?', 'Write 5/10 in simplest form.', '"1/2"',
 'Divide top and bottom by their biggest common factor.', E'5 and 10 share the factor 5.\n5/10 = 1/2'),
('How many quarters are in 3 1/4? (Give the numerator over 4.)', 'Write 3 1/4 as an improper fraction.', '"13/4"',
 'Each whole is 4 fourths.', E'3 wholes = 12 fourths\n12 + 1 = 13\n3 1/4 = 13/4'),
('What is the whole-number part of 13/5?', 'Write 13/5 as a mixed number.', '"2 3/5"',
 'How many times does 5 go into 13? What is left over?', E'13 ÷ 5 = 2 remainder 3\n13/5 = 2 3/5'),
('What is the numerator of the fraction equivalent to 1/2 with denominator 10?', 'Write a fraction equal to 1/2 with a denominator of 10.', '"5/10"',
 'What did 2 get multiplied by to become 10? Do the same to the top.', E'2 × 5 = 10, so 1 × 5 = 5\n1/2 = 5/10'),
('A ribbon is 9/10 m long. 4/10 m is cut off. How many tenths of a meter are left?',
 'A ribbon is 9/10 m long. 4/10 m is cut off. What fraction of a meter is left? Write your answer in simplest form.', '"1/2"',
 'Draw a bar in 10 parts. Take away 4.', E'9/10 − 4/10 = 5/10\nDivide top and bottom by 5.\n5/10 = 1/2'),
('What is 0.3 + 0.4? Give the answer as tenths (the digit after the point).', 'What is 0.3 + 0.4?', '0.7',
 '3 tenths + 4 tenths = how many tenths?', E'3 tenths + 4 tenths = 7 tenths\n0.3 + 0.4 = 0.7'),
('Mia buys 4 packs of gum at $1.25 each. She pays with a $10 bill. How much change does she get, in cents?',
 'Mia buys 4 packs of gum at $1.25 each. She pays with a $10 bill. How much change does she get?', '"$5.00"',
 'Find the total cost first, then subtract from $10.', E'Cost: 4 × $1.25 = $5.00\nChange: $10.00 − $5.00 = $5.00'),
('A toy costs $8.60. Leo has $5.35. How much more does he need, in cents?',
 'A toy costs $8.60. Leo has $5.35. How much more money does he need?', '"$3.25"',
 'Difference between the price and what he has.', '$8.60 − $5.35 = $3.25'),
('Jaden has $12.50. He spends $4.75. How much is left, in cents?',
 'Jaden has $12.50. He spends $4.75. How much money is left?', '"$7.75"',
 'Line up the decimal points, then subtract.', '$12.50 − $4.75 = $7.75');

INSERT INTO questions_backup_011 (src, row)
  SELECT 'questions', to_jsonb(q) FROM questions q JOIN reword r ON q.text = r.old AND q.type = 'numeric';
INSERT INTO questions_backup_011 (src, row)
  SELECT 'wrong_answers', to_jsonb(w) FROM wrong_answers w JOIN reword r ON w.question_text = r.old AND w.question_json->>'type' = 'numeric';

UPDATE questions q SET text = r.new, correct = r.correct, hint = r.hint, solution = r.solution
  FROM reword r WHERE q.text = r.old AND q.type = 'numeric';

-- His missed-question bank keeps its own copy of each question.
UPDATE wrong_answers w SET question_text = r.new,
    question_json = w.question_json || jsonb_build_object('text', r.new, 'correct', r.correct, 'hint', r.hint, 'solution', r.solution)
  FROM reword r WHERE w.question_text = r.old AND w.question_json->>'type' = 'numeric';
