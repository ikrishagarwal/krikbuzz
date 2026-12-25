import { useState } from 'react';
import { formatOvers, type Delivery, type InningsScore, type MatchState } from '@krikbuzz/shared';
import { ballLabel, ballToneClass, deliveryDescription } from './ScoreBand';

function RecentBalls({ deliveries, innings }: { deliveries: Delivery[]; innings: number }) {
  const recent = deliveries.filter(ball => ball.innings === innings);
  return (
    <section className="programme-panel recent-section" aria-labelledby="recent-title">
      <div className="panel-header">
        <h2 id="recent-title">Recent deliveries</h2>
        <span className="panel-meta">Oldest to newest</span>
      </div>
      {recent.length ? (
        <ol className="deliveries">
          {recent.map(ball => (
            <li key={ball.seq} className="delivery-item">
              <span
                className={`delivery ${ballToneClass(ball)}`}
                aria-label={deliveryDescription(ball)}
              >
                {ballLabel(ball)}
              </span>
              <span className="ball-number">
                {ball.over - 1}.{ball.ball}
              </span>
            </li>
          ))}
        </ol>
      ) : (
        <p className="muted">No deliveries to show for this innings yet.</p>
      )}
    </section>
  );
}

function BattingTable({ score, active }: { score: InningsScore; active: boolean }) {
  return (
    <section className="programme-panel table-section" aria-labelledby="batting-title">
      <div className="panel-header">
        <h2 id="batting-title">Batting</h2>
        <span className="panel-meta">Runs from the crease</span>
      </div>
      <div className="table-scroll" tabIndex={0} role="region" aria-label="Scrollable batting scorecard">
        <table>
          <caption className="sr-only">Batting scorecard</caption>
          <thead>
            <tr>
              <th scope="col">Batter</th>
              <th scope="col">R</th>
              <th scope="col">B</th>
              <th scope="col">4s</th>
              <th scope="col">6s</th>
              <th scope="col">SR</th>
            </tr>
          </thead>
          <tbody>
            {score.batters.slice(0, score.nextBatter).map((batter, index) => {
              const atCrease = active && (index === score.striker || index === score.nonStriker) && !batter.dismissal;
              return (
                <tr key={batter.name} className={atCrease ? 'at-crease' : ''}>
                  <th scope="row">
                    <span className="player-name">
                      {batter.name}
                      {atCrease && index === score.striker && (
                        <span className="strike-marker" aria-label="On strike">*</span>
                      )}
                    </span>
                    <small className="dismissal-note">
                      {batter.dismissal?.replace('_', ' ') ??
                        (atCrease || batter.balls > 0 || index < 2 ? 'Not out' : 'Did not bat')}
                    </small>
                  </th>
                  <td className="runs-cell">{batter.runs}</td>
                  <td>{batter.balls}</td>
                  <td>{batter.fours}</td>
                  <td>{batter.sixes}</td>
                  <td>{batter.balls ? ((batter.runs * 100) / batter.balls).toFixed(1) : '0.0'}</td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row">Extras</th>
              <td>{score.extras}</td>
              <td colSpan={4} />
            </tr>
            <tr className="total-row">
              <th scope="row">
                Total <small>{formatOvers(score.legalBalls)} overs</small>
              </th>
              <td>
                {score.runs}/{score.wickets}
              </td>
              <td colSpan={4} />
            </tr>
          </tfoot>
        </table>
      </div>
    </section>
  );
}

function BowlingTable({ score }: { score: InningsScore }) {
  const bowlers = score.bowlers.filter(bowler => bowler.legalBalls > 0 || bowler.runs > 0 || bowler.wickets > 0);
  return (
    <section className="programme-panel table-section bowling-section" aria-labelledby="bowling-title">
      <div className="panel-header">
        <h2 id="bowling-title">Bowling</h2>
        <span className="panel-meta">Figures so far</span>
      </div>
      {bowlers.length ? (
        <div className="table-scroll" tabIndex={0} role="region" aria-label="Scrollable bowling figures">
          <table>
            <caption className="sr-only">Bowling figures</caption>
            <thead>
              <tr>
                <th scope="col">Bowler</th>
                <th scope="col">O</th>
                <th scope="col">R</th>
                <th scope="col">W</th>
                <th scope="col">Econ</th>
              </tr>
            </thead>
            <tbody>
              {bowlers.map(bowler => (
                <tr key={bowler.name}>
                  <th scope="row">{bowler.name}</th>
                  <td>{formatOvers(bowler.legalBalls)}</td>
                  <td>{bowler.runs}</td>
                  <td className="runs-cell">{bowler.wickets}</td>
                  <td>{bowler.legalBalls ? ((bowler.runs * 6) / bowler.legalBalls).toFixed(2) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="muted bowling-empty">Bowling figures will appear after the first delivery.</p>
      )}
    </section>
  );
}

export function ScorecardView({ match, deliveries }: { match: MatchState; deliveries: Delivery[] }) {
  const [selection, setSelection] = useState<{ loopId: number; innings: 1 | 2 } | null>(null);
  const selected = selection?.loopId === match.loopId ? selection.innings : match.innings;
  const score = match.scorecards[selected - 1]!;

  return (
    <div className="workspace-section">
      <div className="section-bar">
        <h2>Scorecard</h2>
        <div className="innings-switch" role="group" aria-label="Choose innings">
          {match.teams.map((team, index) => (
            <button
              key={team.id}
              type="button"
              aria-pressed={selected === index + 1}
              disabled={index === 1 && match.innings === 1}
              onClick={() => setSelection({ loopId: match.loopId, innings: (index + 1) as 1 | 2 })}
            >
              {team.shortName}
              <span> innings</span>
            </button>
          ))}
          {selection && selected !== match.innings && (
            <button type="button" className="reset-innings" onClick={() => setSelection(null)}>
              Current
            </button>
          )}
        </div>
      </div>

      <RecentBalls deliveries={deliveries} innings={selected} />

      <div className="tables-grid">
        <BattingTable score={score} active={selected === match.innings && match.status === 'live'} />
        <BowlingTable score={score} />
      </div>
    </div>
  );
}
