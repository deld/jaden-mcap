-- Stories to go with the novel being read at school (#99).
--
-- Jaden types a title. A signed-in parent says yes or no, once per book. Only
-- an approved book is ever sent to the story writer. What he types is
-- untrusted: the public key can create a request but not approve one, and
-- cannot set anything on it except the title.

CREATE TABLE IF NOT EXISTS book_requests (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  student    text NOT NULL DEFAULT 'Jaden' CHECK (student IN ('Jaden','__test__')),
  title      text NOT NULL CHECK (length(btrim(title)) BETWEEN 2 AND 100 AND title !~ '[<>[:cntrl:]]'),
  status     text NOT NULL DEFAULT 'pending'
             CHECK (status IN ('pending','approved','declined','finished','unknown')),
  profile    jsonb,          -- what the writer worked out about the book, once
  note       text,           -- why a book could not be used
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS book_requests_live ON book_requests (student, lower(btrim(title)))
  WHERE status IN ('pending','approved');
ALTER TABLE book_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON book_requests FROM anon, authenticated;
GRANT SELECT, DELETE ON book_requests TO anon, authenticated;
GRANT INSERT (id, student, title) ON book_requests TO anon, authenticated;
GRANT UPDATE (status) ON book_requests TO authenticated;
CREATE POLICY book_requests_read   ON book_requests FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY book_requests_ask    ON book_requests FOR INSERT TO anon, authenticated WITH CHECK (status = 'pending');
CREATE POLICY book_requests_decide ON book_requests FOR UPDATE TO authenticated
  USING (public.is_parent()) WITH CHECK (public.is_parent() AND status IN ('approved','declined','finished'));
CREATE POLICY book_requests_tests  ON book_requests FOR DELETE TO anon, authenticated USING (student = '__test__');

-- At most 5 waiting at once, so nobody can bury the parent in requests.
CREATE OR REPLACE FUNCTION public.book_request_rules() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM pg_advisory_xact_lock(980099);
    IF (SELECT count(*) FROM public.book_requests WHERE student = NEW.student AND status = 'pending') >= 5 THEN
      RAISE EXCEPTION 'too many books are waiting for a parent';
    END IF;
  ELSIF NEW.status IS DISTINCT FROM OLD.status THEN
    NEW.decided_at := now();
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.book_request_rules() FROM public, anon, authenticated;
CREATE TRIGGER book_request_rules BEFORE INSERT OR UPDATE ON book_requests
  FOR EACH ROW EXECUTE FUNCTION public.book_request_rules();

ALTER TABLE passages   ADD COLUMN IF NOT EXISTS book_id uuid REFERENCES book_requests(id) ON DELETE SET NULL;
ALTER TABLE story_runs ADD COLUMN IF NOT EXISTS book_id uuid REFERENCES book_requests(id) ON DELETE SET NULL;
ALTER TABLE story_settings ADD COLUMN IF NOT EXISTS book_stock    int NOT NULL DEFAULT 4;  -- unread stories per approved book
ALTER TABLE story_settings ADD COLUMN IF NOT EXISTS book_per_day  int NOT NULL DEFAULT 6;  -- on top of per_day

-- As in 012, but an approved book short of stories goes first, with its own
-- stock and daily cap. The monthly cap covers everything.
CREATE OR REPLACE FUNCTION public.claim_story_run() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  s public.story_settings; b record; stories int; articles int; running int; k text; rid uuid;
BEGIN
  PERFORM pg_advisory_xact_lock(980098);
  SELECT * INTO s FROM public.story_settings;
  IF NOT FOUND OR NOT s.enabled THEN RETURN jsonb_build_object('go', false, 'why', 'off'); END IF;

  UPDATE public.story_runs SET status = 'failed', finished_at = now(), detail = 'timed out'
   WHERE status = 'processing' AND created_at < now() - interval '15 minutes';
  SELECT count(*) INTO running FROM public.story_runs WHERE status = 'processing';
  IF running >= s.at_once THEN RETURN jsonb_build_object('go', false, 'why', 'busy'); END IF;

  -- Failed runs cost money too, so every run counts.
  IF (SELECT count(*) FROM public.story_runs WHERE created_at > now() - interval '30 days') >= s.per_month
  THEN RETURN jsonb_build_object('go', false, 'why', 'limit'); END IF;

  IF (SELECT count(*) FROM public.story_runs WHERE book_id IS NOT NULL AND created_at > now() - interval '1 day') < s.book_per_day THEN
    SELECT q.* INTO b FROM (
      SELECT r.id, r.title, r.profile, r.decided_at,
        (SELECT count(*) FROM public.passages p WHERE p.book_id = r.id
            AND NOT EXISTS (SELECT 1 FROM public.story_reads x WHERE x.passage_id = p.id AND x.student = 'Jaden'
                              AND x.read_at > now() - make_interval(days => s.rest_days)))
        + (SELECT count(*) FROM public.story_runs w WHERE w.book_id = r.id AND w.status = 'processing') AS ready
      FROM public.book_requests r WHERE r.status = 'approved' AND r.student = 'Jaden') q
    WHERE q.ready < s.book_stock ORDER BY q.ready, q.decided_at DESC LIMIT 1;
    IF FOUND THEN
      INSERT INTO public.story_runs (kind, book_id) VALUES ('story', b.id) RETURNING id INTO rid;
      RETURN jsonb_build_object('go', true, 'id', rid, 'kind', 'story',
        'book', jsonb_build_object('id', b.id, 'title', b.title, 'profile', b.profile));
    END IF;
  END IF;

  SELECT count(*) FILTER (WHERE p.kind = 'story'), count(*) FILTER (WHERE p.kind = 'article')
    INTO stories, articles
    FROM public.passages p
   WHERE p.generated AND p.grade = 4 AND p.book_id IS NULL
     AND NOT EXISTS (SELECT 1 FROM public.story_reads r WHERE r.passage_id = p.id
                       AND r.student = 'Jaden' AND r.read_at > now() - make_interval(days => s.rest_days));
  SELECT stories + count(*) FILTER (WHERE kind = 'story'), articles + count(*) FILTER (WHERE kind = 'article')
    INTO stories, articles FROM public.story_runs WHERE status = 'processing' AND book_id IS NULL;
  IF stories + articles >= s.stock THEN RETURN jsonb_build_object('go', false, 'why', 'stocked'); END IF;
  IF (SELECT count(*) FROM public.story_runs WHERE book_id IS NULL AND created_at > now() - interval '1 day') >= s.per_day
  THEN RETURN jsonb_build_object('go', false, 'why', 'limit'); END IF;

  -- About two stories for every article.
  k := CASE WHEN articles * 2 < stories THEN 'article' ELSE 'story' END;
  INSERT INTO public.story_runs (kind) VALUES (k) RETURNING id INTO rid;
  RETURN jsonb_build_object('go', true, 'id', rid, 'kind', k);
END $$;
