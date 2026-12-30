-- Fresh reading stories (#98).
--
-- Jaden had memorised the passages. Stories are now written ahead of time by
-- the story-generate function, used once, and rested for months.
--
-- The app's public key can ASK for a story but cannot make one cost money at
-- will: claim_story_run() is the only way a run starts, it is callable only
-- with the service key, and it refuses once the stock is full or a daily or
-- monthly cap is reached. The caps live in a table the public key cannot see.

ALTER TABLE passages ADD COLUMN IF NOT EXISTS grade int;
ALTER TABLE passages ADD COLUMN IF NOT EXISTS kind text CHECK (kind IN ('story','article'));
ALTER TABLE passages ADD COLUMN IF NOT EXISTS generated boolean NOT NULL DEFAULT false;
ALTER TABLE passages ADD COLUMN IF NOT EXISTS premise text;   -- one line, so the next story can differ
ALTER TABLE passages ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();

-- One row each time a story is used. Latest row wins.
CREATE TABLE IF NOT EXISTS story_reads (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  student    text NOT NULL DEFAULT 'Jaden' CHECK (length(student) <= 40),
  passage_id text NOT NULL REFERENCES passages(id) ON DELETE CASCADE,
  read_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS story_reads_latest ON story_reads (student, passage_id, read_at DESC);
ALTER TABLE story_reads ENABLE ROW LEVEL SECURITY;
CREATE POLICY story_reads_select ON story_reads FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY story_reads_insert ON story_reads FOR INSERT TO anon, authenticated
  WITH CHECK (read_at <= now() + interval '1 day');
CREATE POLICY story_reads_delete_test ON story_reads FOR DELETE TO anon, authenticated
  USING (student = '__test__');

-- Limits. No policies: only the service key reads or changes these.
-- Set enabled = false to stop all generation.
CREATE TABLE IF NOT EXISTS story_settings (
  one         boolean PRIMARY KEY DEFAULT true CHECK (one),
  enabled     boolean NOT NULL DEFAULT true,
  stock       int NOT NULL DEFAULT 10,   -- unread stories to keep ready
  per_day     int NOT NULL DEFAULT 6,
  per_month   int NOT NULL DEFAULT 90,
  at_once     int NOT NULL DEFAULT 1,
  rest_days   int NOT NULL DEFAULT 120   -- keep in step with STORY_REST_DAYS in index.html
);
INSERT INTO story_settings DEFAULT VALUES ON CONFLICT DO NOTHING;
ALTER TABLE story_settings ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS story_runs (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at  timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  status      text NOT NULL DEFAULT 'processing' CHECK (status IN ('processing','done','failed')),
  kind        text NOT NULL,
  passage_id  text REFERENCES passages(id) ON DELETE SET NULL,
  detail      text
);
ALTER TABLE story_runs ENABLE ROW LEVEL SECURITY;
CREATE POLICY story_runs_parent ON story_runs FOR SELECT TO authenticated USING (public.is_parent());

-- Decide whether to write a story now, and which kind. Returns
-- {go:false, why} or {go:true, id, kind}. The lock makes simultaneous asks
-- queue up, so the caps hold however many arrive at once.
CREATE OR REPLACE FUNCTION public.claim_story_run() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  s public.story_settings; stories int; articles int; running int; k text; rid uuid;
BEGIN
  PERFORM pg_advisory_xact_lock(980098);
  SELECT * INTO s FROM public.story_settings;
  IF NOT FOUND OR NOT s.enabled THEN RETURN jsonb_build_object('go', false, 'why', 'off'); END IF;

  UPDATE public.story_runs SET status = 'failed', finished_at = now(), detail = 'timed out'
   WHERE status = 'processing' AND created_at < now() - interval '15 minutes';
  SELECT count(*) INTO running FROM public.story_runs WHERE status = 'processing';
  IF running >= s.at_once THEN RETURN jsonb_build_object('go', false, 'why', 'busy'); END IF;

  SELECT count(*) FILTER (WHERE p.kind = 'story'), count(*) FILTER (WHERE p.kind = 'article')
    INTO stories, articles
    FROM public.passages p
   WHERE p.generated AND p.grade = 4
     AND NOT EXISTS (SELECT 1 FROM public.story_reads r WHERE r.passage_id = p.id
                       AND r.student = 'Jaden' AND r.read_at > now() - make_interval(days => s.rest_days));
  IF stories + articles + running >= s.stock THEN RETURN jsonb_build_object('go', false, 'why', 'stocked'); END IF;

  -- Failed runs cost money too, so every run counts.
  IF (SELECT count(*) FROM public.story_runs WHERE created_at > now() - interval '1 day') >= s.per_day
  OR (SELECT count(*) FROM public.story_runs WHERE created_at > now() - interval '30 days') >= s.per_month
  THEN RETURN jsonb_build_object('go', false, 'why', 'limit'); END IF;

  -- About two stories for every article.
  SELECT articles + count(*) FILTER (WHERE kind = 'article'), stories + count(*) FILTER (WHERE kind = 'story')
    INTO articles, stories FROM public.story_runs WHERE status = 'processing';
  k := CASE WHEN articles * 2 < stories THEN 'article' ELSE 'story' END;
  INSERT INTO public.story_runs (kind) VALUES (k) RETURNING id INTO rid;
  RETURN jsonb_build_object('go', true, 'id', rid, 'kind', k);
END $$;
REVOKE ALL ON FUNCTION public.claim_story_run() FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_story_run() TO service_role;

-- The three grade 4 passages he already knows by heart start out resting.
INSERT INTO story_reads (passage_id) SELECT id FROM passages WHERE id LIKE 'gr4-%' AND NOT generated;
