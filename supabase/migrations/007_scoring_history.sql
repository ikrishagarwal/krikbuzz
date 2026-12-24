ALTER TABLE public.predictions DROP CONSTRAINT predictions_points_check;
ALTER TABLE public.predictions ADD CONSTRAINT predictions_points_check CHECK (points IN (0,3,10)) NOT VALID;
WITH totals AS (
 SELECT match_id, loop_id, innings, "over", CASE WHEN sum(runs_bat + extras) <= 5 THEN 0 WHEN sum(runs_bat + extras) <= 10 THEN 1 ELSE 2 END AS bucket
 FROM public.balls GROUP BY match_id, loop_id, innings, "over"
)
UPDATE public.predictions p SET points = CASE abs((CASE p.bucket WHEN '0-5' THEN 0 WHEN '6-10' THEN 1 ELSE 2 END) - t.bucket) WHEN 0 THEN 10 WHEN 1 THEN 3 ELSE 0 END
FROM totals t WHERE p.status = 'settled' AND (p.match_id,p.loop_id,p.innings,p."over") = (t.match_id,t.loop_id,t.innings,t."over");
CREATE INDEX IF NOT EXISTS balls_match_seq_idx ON public.balls(match_id,seq);
-- Old pruned history cannot substantiate an award under the new rules.
UPDATE public.predictions SET points = 0 WHERE status = 'settled' AND points = 1;
ALTER TABLE public.predictions VALIDATE CONSTRAINT predictions_points_check;
