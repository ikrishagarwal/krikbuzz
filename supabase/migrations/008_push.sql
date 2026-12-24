CREATE TABLE public.push_subscriptions (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 user_id uuid NOT NULL REFERENCES public.profiles(user_id) ON DELETE CASCADE,
 match_id text NOT NULL REFERENCES public.matches(id) ON DELETE CASCADE,
 endpoint text NOT NULL UNIQUE,
 subscription jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.push_outbox (
 match_id text NOT NULL REFERENCES public.matches(id) ON DELETE CASCADE,
 seq bigint NOT NULL,
 subscription_id bigint NOT NULL REFERENCES public.push_subscriptions(id) ON DELETE CASCADE,
 payload jsonb NOT NULL,
 attempts integer NOT NULL DEFAULT 0,
 next_attempt_at timestamptz NOT NULL DEFAULT now(),
 expires_at timestamptz NOT NULL DEFAULT now() + interval '10 minutes',
 PRIMARY KEY (match_id,seq,subscription_id)
);
CREATE INDEX push_outbox_due_idx ON public.push_outbox(next_attempt_at);
ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.push_outbox ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.push_subscriptions, public.push_outbox FROM PUBLIC, anon, authenticated;
