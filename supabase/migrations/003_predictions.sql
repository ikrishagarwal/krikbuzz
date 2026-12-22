CREATE TABLE public.predictions (
  user_id uuid NOT NULL REFERENCES public.profiles(user_id) ON DELETE CASCADE,
  match_id text NOT NULL REFERENCES public.matches(id) ON DELETE CASCADE,
  loop_id integer NOT NULL CHECK (loop_id > 0),
  innings smallint NOT NULL CHECK (innings IN (1, 2)),
  "over" smallint NOT NULL CHECK ("over" BETWEEN 1 AND 20),
  bucket text NOT NULL CHECK (bucket IN ('0-5', '6-10', '11+')),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'settled', 'void')),
  points smallint NOT NULL DEFAULT 0 CHECK (points IN (0, 1)),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, match_id, loop_id, innings, "over"),
  CHECK (status = 'settled' OR points = 0)
);
CREATE INDEX predictions_loop_idx ON public.predictions(match_id, loop_id);
ALTER TABLE public.predictions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.predictions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.predictions TO authenticated;
CREATE POLICY read_own_predictions ON public.predictions FOR SELECT TO authenticated
USING ((SELECT auth.uid()) = user_id);
-- Submissions, settlement and public leaderboard reads go through the backend.
