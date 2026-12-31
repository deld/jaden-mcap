-- Idea board: Jaden suggests something for the app, a parent answers.
--
-- Same posture as book_requests (013). The public key can only add a new,
-- length-limited idea. It cannot read ideas back in general, answer them, or
-- change them. The app reads its own through my_ideas(), which needs the
-- idea's random id, so a device sees the ideas that were sent from it.
-- Only a signed-in parent sees them all and can answer.
CREATE TABLE IF NOT EXISTS ideas (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  student     text NOT NULL DEFAULT 'Jaden' CHECK (student IN ('Jaden','__test__')),
  body        text NOT NULL DEFAULT '' CHECK (length(body) <= 2000),
  drawing     text CHECK (length(drawing) <= 60000),
  shot        text CHECK (length(shot) <= 500000 AND shot ~ '^data:image/jpeg;base64,[A-Za-z0-9+/=]+$'),
  has_shot    boolean GENERATED ALWAYS AS (shot IS NOT NULL) STORED,
  status      text NOT NULL DEFAULT 'sent' CHECK (status IN ('sent','yes','later','no','built')),
  note        text CHECK (length(note) <= 500),
  created_at  timestamptz NOT NULL DEFAULT now(),
  decided_at  timestamptz,
  notified_at timestamptz,
  email_tries int NOT NULL DEFAULT 0,
  CHECK (btrim(body) <> '' OR drawing IS NOT NULL OR shot IS NOT NULL)
);
ALTER TABLE ideas ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ideas FROM anon, authenticated;
GRANT INSERT (id, student, body, drawing, shot) ON ideas TO anon, authenticated;
GRANT SELECT, DELETE ON ideas TO anon, authenticated;     -- rows limited by the policies below
GRANT UPDATE (status, note) ON ideas TO authenticated;
CREATE POLICY ideas_send        ON ideas FOR INSERT TO anon, authenticated WITH CHECK (status = 'sent');
CREATE POLICY ideas_parent_read ON ideas FOR SELECT TO authenticated USING (public.is_parent());
CREATE POLICY ideas_parent_edit ON ideas FOR UPDATE TO authenticated USING (public.is_parent()) WITH CHECK (public.is_parent());
CREATE POLICY ideas_test_read   ON ideas FOR SELECT TO anon USING (student = '__test__');
CREATE POLICY ideas_test_delete ON ideas FOR DELETE TO anon USING (student = '__test__');

-- At most 20 ideas a day, and the time of each answer.
CREATE OR REPLACE FUNCTION public.idea_rules() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM pg_advisory_xact_lock(980100);
    IF (SELECT count(*) FROM public.ideas WHERE student = NEW.student AND created_at > now() - interval '1 day') >= 20 THEN
      RAISE EXCEPTION 'that is a lot of ideas for one day';
    END IF;
  ELSIF NEW.status IS DISTINCT FROM OLD.status THEN
    NEW.decided_at := now();
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.idea_rules() FROM public, anon, authenticated;
CREATE TRIGGER idea_rules BEFORE INSERT OR UPDATE ON ideas FOR EACH ROW EXECUTE FUNCTION public.idea_rules();

CREATE OR REPLACE FUNCTION public.my_ideas(ids uuid[])
RETURNS TABLE (id uuid, body text, drawing text, has_shot boolean, status text, note text, created_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT i.id, i.body, i.drawing, i.has_shot, i.status, i.note, i.created_at
    FROM public.ideas i WHERE i.id = ANY (ids[1:200]) ORDER BY i.created_at DESC;
$$;
REVOKE ALL ON FUNCTION public.my_ideas(uuid[]) FROM public;
GRANT EXECUTE ON FUNCTION public.my_ideas(uuid[]) TO anon, authenticated;

-- Which linked parents get an email for each idea.
ALTER TABLE parents ADD COLUMN IF NOT EXISTS receives_ideas boolean NOT NULL DEFAULT false;

-- Hands the idea-email function what still needs an email: at most 10 a day,
-- each idea once, and up to 5 tries if sending fails.
CREATE OR REPLACE FUNCTION public.claim_idea_emails()
RETURNS TABLE (id uuid, student text, body text, has_drawing boolean, has_shot boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE room int;
BEGIN
  PERFORM pg_advisory_xact_lock(980101);
  SELECT 10 - count(*) INTO room FROM public.ideas x WHERE x.notified_at > now() - interval '1 day';
  RETURN QUERY
  UPDATE public.ideas u SET notified_at = now(), email_tries = u.email_tries + 1
   WHERE u.id IN (SELECT x.id FROM public.ideas x
                   WHERE x.student = 'Jaden' AND x.notified_at IS NULL AND x.email_tries < 5 AND x.status = 'sent'
                   ORDER BY x.created_at LIMIT greatest(room, 0))
  RETURNING u.id, u.student, u.body, u.drawing IS NOT NULL, u.has_shot;
END $$;
REVOKE ALL ON FUNCTION public.claim_idea_emails() FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_idea_emails() TO service_role;
