ALTER TABLE public.balls ADD COLUMN final_scorecard jsonb;
CREATE TABLE public.innings_summaries (
  match_id text NOT NULL REFERENCES public.matches(id) ON DELETE CASCADE,
  loop_id integer NOT NULL,
  innings smallint NOT NULL CHECK (innings IN (1, 2)),
  facts jsonb NOT NULL,
  text text NOT NULL,
  highlights jsonb NOT NULL,
  PRIMARY KEY (match_id, loop_id, innings)
);
ALTER TABLE public.innings_summaries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.innings_summaries FROM anon, authenticated;
GRANT SELECT ON public.innings_summaries TO anon, authenticated;
CREATE POLICY read_summaries ON public.innings_summaries FOR SELECT TO anon, authenticated USING (true);
