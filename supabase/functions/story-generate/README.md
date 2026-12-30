# story-generate

Keeps a stock of unread reading passages so practice never repeats a story.

1. The app asks when it opens and each time a story is used.
2. `claim_story_run()` (migration 012) decides whether one is due.
3. Claude writes a passage and 7 questions. A second pass, which never sees the
   answers, solves them and reports any problem with the passage.
4. Questions both passes agree on go live. Fewer than 5, or any problem, and
   the whole passage is thrown away.

Nobody approves individual stories. Limits are in the `story_settings` table,
which only the service key can change:

| Column | Default | Meaning |
|---|---|---|
| `enabled` | true | false stops all writing |
| `stock` | 10 | unread stories to keep ready |
| `per_day`, `per_month` | 6, 90 | most runs, failed ones included |
| `at_once` | 1 | runs at the same time |
| `rest_days` | 120 | before a used story can return (also `STORY_REST_DAYS` in `index.html`) |

Every run is recorded in `story_runs`, with the reason when one fails.

Test: `node supabase/functions/story-generate/story.test.mjs`
Deploy: `npx supabase functions deploy story-generate --use-api`
