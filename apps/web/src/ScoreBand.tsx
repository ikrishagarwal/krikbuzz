import { formatOvers, type Delivery, type MatchState } from '@krikbuzz/shared';

export function ballLabel(ball: Delivery) {
  if (ball.wicket) return 'W';
  if (ball.extraType === 'wide') return `${ball.extras}wd`;
  if (ball.extraType === 'no_ball') return `${ball.runsBat + ball.extras}nb`;
  if (ball.extraType === 'bye') return `${ball.extras}b`;
  if (ball.extraType === 'leg_bye') return `${ball.extras}lb`;
  return String(ball.runsBat);
}

export function ballToneClass(ball: Delivery) {
  if (ball.wicket) return 'wicket';
  if (ball.runsBat >= 4) return 'boundary';
  if (ball.extraType !== 'none') return 'extra';
  return 'regular';
}

export function deliveryDescription(ball: Delivery) {
  const outcome = ball.wicket
    ? `wicket, ${ball.wicket.replace('_', ' ')}`
    : `${ball.runsBat + ball.extras} runs, ${ball.extraType.replace('_', ' ')}`;
  return `Over ${ball.over - 1}, ball ${ball.ball}: ${outcome}`;
}

export function ScoreBand({ match, deliveries }: { match: MatchState; deliveries: Delivery[] }) {
  const score = match.scorecards[match.innings - 1]!;
  const batting = match.teams.find(team => team.id === score.battingTeamId)!;
  const bowling = match.teams.find(team => team.id === score.bowlingTeamId)!;
  const runRate = score.legalBalls ? ((score.runs * 6) / score.legalBalls).toFixed(2) : '0.00';
  const remaining = match.maxOvers * 6 - score.legalBalls;

  const inningsDeliveries = deliveries.filter(ball => ball.innings === match.innings);
  const activeOverNumber = inningsDeliveries.length
    ? inningsDeliveries[inningsDeliveries.length - 1]!.over
    : Math.floor(score.legalBalls / 6) + 1;
  const activeOverBalls = inningsDeliveries.filter(ball => ball.over === activeOverNumber);
  const activeOverRuns = activeOverBalls.reduce((sum, ball) => sum + ball.runsBat + ball.extras, 0);
  const legalInOver = activeOverBalls.filter(ball => ball.extraType !== 'wide' && ball.extraType !== 'no_ball').length;
  const remainingPips = Math.max(0, 6 - legalInOver);

  return (
    <section className="score-band" aria-label="Current innings score">
      <div className="score-band-primary">
        <div className="score-band-meta">
          <span className={`live-badge ${match.status === 'completed' ? 'finished' : ''}`}>
            <span className="status-dot" aria-hidden="true" />
            {match.status === 'live' ? 'Live match' : 'Match complete'}
          </span>
          <span className="innings-label">{match.innings === 1 ? 'First innings' : 'Second innings'}</span>
          <span className="batting-team-tag">{batting.name} batting</span>
        </div>

        <div className="score-headline">
          <strong className="score-total">
            {score.runs}
            <span className="score-wickets">/{score.wickets}</span>
          </strong>
          <span className="score-overs">
            {formatOvers(score.legalBalls)} <small>overs</small>
          </span>
        </div>

        <p className="match-equation">
          {match.result ??
            (match.target
              ? `${batting.shortName} need ${Math.max(0, match.target - score.runs)} runs from ${remaining} balls`
              : `${batting.shortName} set the pace. ${bowling.shortName} bowl first.`)}
        </p>

        <div className="opponent-strip">
          <span className={`team-monogram ${bowling.id}`}>{bowling.shortName}</span>
          <span className="opponent-name">{bowling.name}</span>
          {match.innings === 2 ? (
            <strong className="opponent-score">
              {match.scorecards[0].runs}/{match.scorecards[0].wickets}{' '}
              <small>({formatOvers(match.scorecards[0].legalBalls)})</small>
            </strong>
          ) : (
            <small className="opponent-pending">Yet to bat</small>
          )}
        </div>
      </div>

      <dl className="score-metrics">
        <div>
          <dt>Run rate</dt>
          <dd>{runRate}</dd>
        </div>
        <div>
          <dt>{match.target ? 'Target' : 'Format'}</dt>
          <dd>{match.target ?? 'T20'}</dd>
        </div>
        <div>
          <dt>Extras</dt>
          <dd>{score.extras}</dd>
        </div>
        <div>
          <dt>Overs left</dt>
          <dd>{formatOvers(remaining)}</dd>
        </div>
      </dl>

      <div className="active-over-strip" aria-label={`Over ${activeOverNumber} ball strip`}>
        <div className="over-strip-header">
          <span className="over-strip-title">Over {activeOverNumber}</span>
          <span className="over-strip-runs">{activeOverRuns} runs</span>
        </div>
        <div className="over-pips">
          {activeOverBalls.map(ball => (
            <span
              key={ball.seq}
              className={`over-pip ${ballToneClass(ball)}`}
              aria-label={deliveryDescription(ball)}
              title={deliveryDescription(ball)}
            >
              {ballLabel(ball)}
            </span>
          ))}
          {Array.from({ length: remainingPips }).map((_, idx) => (
            <span key={`pending-${idx}`} className="over-pip pending" aria-hidden="true">
              ·
            </span>
          ))}
        </div>
        <div className="delivery-key">
          <span><i className="key-swatch boundary" />Boundary</span>
          <span><i className="key-swatch wicket" />Wicket</span>
          <span><i className="key-swatch extra" />Extra</span>
        </div>
      </div>
    </section>
  );
}
