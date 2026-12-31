# idea-email

Emails a parent about each idea sent from the app's idea board.

    Jaden sends an idea -> `ideas` row (migration 015)
      -> the app calls this function, with no input
      -> claim_idea_emails(): each idea once, at most 10 emails a day
      -> one email to each linked parent with receives_ideas = true

It uses the same `GMAIL_USER` and `GMAIL_APP_PASSWORD` secrets as
`weekly-report`; see that README to create them. Until they are set, ideas
still show in the Parent Dashboard, and any still unanswered are emailed the
next time the app is opened on the device that sent them.

    npx supabase functions deploy idea-email --use-api

Ideas a parent said yes to, for a working session:

    select id, body, note, drawing, has_shot from ideas where status = 'yes' order by decided_at;

Ideas are private: this repo is public, so don't copy them into issues. When
one is in the app, set its status to `built` and Jaden's list says so.
