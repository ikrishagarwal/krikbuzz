ALTER TABLE public.balls ADD COLUMN delivery jsonb;
UPDATE public.balls SET delivery = jsonb_build_object(
  'matchId', match_id, 'seq', seq, 'loopId', loop_id, 'innings', innings,
  'over', "over", 'ball', ball, 'batter', batter, 'bowler', bowler,
  'runsBat', runs_bat, 'extras', extras, 'extraType', extra_type,
  'wicket', wicket, 'legal', legal, 'scoreAfter', score_after);
ALTER TABLE public.balls ALTER COLUMN delivery SET NOT NULL;
