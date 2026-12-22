CREATE TABLE public.commentary_templates (
  version integer NOT NULL,
  outcome text NOT NULL,
  template text NOT NULL,
  PRIMARY KEY (version, outcome)
);
ALTER TABLE public.commentary_templates ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.commentary_templates FROM anon, authenticated;
