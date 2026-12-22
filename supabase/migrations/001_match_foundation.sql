CREATE TABLE public.profiles (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  role text NOT NULL DEFAULT 'fan' CHECK (role IN ('fan', 'admin'))
);

CREATE FUNCTION public.create_fan_profile() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  INSERT INTO public.profiles (user_id, name)
  VALUES (NEW.id, coalesce(nullif(left(NEW.raw_user_meta_data ->> 'name', 80), ''), 'Cricket fan'));
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.create_fan_profile() FROM PUBLIC;
CREATE TRIGGER on_auth_user_created AFTER INSERT ON auth.users
FOR EACH ROW EXECUTE FUNCTION public.create_fan_profile();

CREATE TABLE public.matches (
  id text PRIMARY KEY,
  teams jsonb NOT NULL,
  status text NOT NULL CHECK (status IN ('live', 'completed')),
  loop_id integer NOT NULL CHECK (loop_id > 0),
  seq bigint NOT NULL DEFAULT 0 CHECK (seq >= 0),
  state jsonb NOT NULL,
  next_ball_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.balls (
  match_id text NOT NULL REFERENCES public.matches(id) ON DELETE CASCADE,
  seq bigint NOT NULL CHECK (seq > 0),
  loop_id integer NOT NULL CHECK (loop_id > 0),
  innings smallint NOT NULL CHECK (innings IN (1, 2)),
  "over" smallint NOT NULL CHECK ("over" BETWEEN 1 AND 20),
  ball smallint NOT NULL CHECK (ball BETWEEN 1 AND 6),
  batter text NOT NULL,
  bowler text NOT NULL,
  runs_bat smallint NOT NULL CHECK (runs_bat BETWEEN 0 AND 6),
  extras smallint NOT NULL CHECK (extras BETWEEN 0 AND 6),
  extra_type text NOT NULL CHECK (extra_type IN ('none', 'wide', 'no_ball', 'bye', 'leg_bye')),
  wicket text CHECK (wicket IN ('bowled', 'caught', 'run_out')),
  legal boolean NOT NULL,
  score_after jsonb NOT NULL,
  commentary text,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (match_id, seq)
);
CREATE INDEX balls_loop_idx ON public.balls (match_id, loop_id, innings, seq);

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.matches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.balls ENABLE ROW LEVEL SECURITY;

-- Remove Supabase's possible default grants before granting the minimum access.
REVOKE ALL ON public.profiles, public.matches, public.balls FROM anon, authenticated;
GRANT SELECT ON public.profiles TO authenticated;
GRANT UPDATE (name) ON public.profiles TO authenticated;
CREATE POLICY read_own_profile ON public.profiles FOR SELECT TO authenticated
USING ((SELECT auth.uid()) = user_id);
CREATE POLICY update_own_name ON public.profiles FOR UPDATE TO authenticated
USING ((SELECT auth.uid()) = user_id) WITH CHECK ((SELECT auth.uid()) = user_id);

GRANT SELECT ON public.matches, public.balls TO anon, authenticated;
CREATE POLICY read_matches ON public.matches FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY read_balls ON public.balls FOR SELECT TO anon, authenticated USING (true);
-- No client write policies. The backend's database connection owns match writes.
