import { useState } from 'react';
import { formatOvers, type Delivery, type InningsScore, type MatchState } from '@krikbuzz/shared';
import { MatchConversation } from './MatchConversation';
import { Predictions } from './Predictions';
import { Admin } from './Admin';
import { Features } from './Features';
import { Account } from './Account';
import { useAuth } from './useAuth';
import { useMatch } from './useMatch';

function Brand() {
  return <a className="brand" href="/" aria-label="Krikbuzz Live home">
    <svg className="brand-mark" viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <path d="M9 24V10m7 14V10m7 14V10M7 7h8m2 0h8" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
      <circle cx="25" cy="24" r="3" fill="currentColor" />
    </svg>
    <span>Krikbuzz{' '}<span className="brand-live">Live</span></span>
  </a>;
}

function CurrentScore({ match }: { match: MatchState }) {
  const score = match.scorecards[match.innings - 1]!;
  const batting = match.teams.find(team => team.id === score.battingTeamId)!;
  const bowling = match.teams.find(team => team.id === score.bowlingTeamId)!;
  const runRate = score.legalBalls ? (score.runs * 6 / score.legalBalls).toFixed(2) : '0.00';
  const remaining = match.maxOvers * 6 - score.legalBalls;
  return <section className="score-panel" aria-label="Current innings score">
    <div className="score-panel-top">
      <span className={`live-badge ${match.status === 'completed' ? 'finished' : ''}`}>
        <span className="status-dot" />{match.status === 'live' ? 'Live match' : 'Match complete'}
      </span>
      <span>{match.innings === 1 ? 'First innings' : 'Second innings'}</span>
    </div>
    <div className="score-body">
      <div>
        <p className="batting-label">{batting.name} batting</p>
        <div className="score-line"><strong className="total">{score.runs}<span className="wickets">/{score.wickets}</span></strong>
          <span className="overs">{formatOvers(score.legalBalls)} <span>overs</span></span>
        </div>
      </div>
      <div className="opponent">
        <span className={`team-monogram ${bowling.id}`}>{bowling.shortName}</span>
        <span>{bowling.name}</span>
        {match.innings === 2 ? <strong>{match.scorecards[0].runs}/{match.scorecards[0].wickets} <small>({formatOvers(match.scorecards[0].legalBalls)})</small></strong> : <small>Yet to bat</small>}
      </div>
    </div>
    <div className="match-equation">
      {match.result ?? (match.target
        ? `${batting.shortName} need ${Math.max(0, match.target - score.runs)} runs from ${remaining} balls`
        : `${batting.shortName} set the pace. ${bowling.shortName} bowl first.`)}
    </div>
    <dl className="score-metrics">
      <div><dt>Run rate</dt><dd>{runRate}</dd></div>
      <div><dt>{match.target ? 'Target' : 'Format'}</dt><dd>{match.target ?? 'T20'}</dd></div>
      <div><dt>Extras</dt><dd>{score.extras}</dd></div>
      <div><dt>Overs left</dt><dd>{formatOvers(remaining)}</dd></div>
    </dl>
  </section>;
}

function ballLabel(ball: Delivery) {
  if (ball.wicket) return 'W';
  if (ball.extraType === 'wide') return `${ball.extras}wd`;
  if (ball.extraType === 'no_ball') return `${ball.runsBat + ball.extras}nb`;
  if (ball.extraType === 'bye') return `${ball.extras}b`;
  if (ball.extraType === 'leg_bye') return `${ball.extras}lb`;
  return String(ball.runsBat);
}

function deliveryDescription(ball: Delivery) {
  const outcome = ball.wicket
    ? `wicket, ${ball.wicket.replace('_', ' ')}`
    : `${ball.runsBat + ball.extras} runs, ${ball.extraType.replace('_', ' ')}`;
  return `Over ${ball.over - 1}, ball ${ball.ball}: ${outcome}`;
}

function RecentBalls({ deliveries, innings }: { deliveries: Delivery[]; innings: number }) {
  const recent = deliveries.filter(ball => ball.innings === innings);
  return <section className="recent-section" aria-labelledby="recent-title">
    <div className="section-title"><h2 id="recent-title">Recent deliveries</h2><span>Oldest to newest</span></div>
    {recent.length ? <ol className="deliveries">
      {recent.map(ball => <li key={ball.seq}>
        <span className={`delivery ${ball.wicket ? 'wicket' : ball.runsBat >= 4 ? 'boundary' : ball.extraType !== 'none' ? 'extra' : ''}`}
          aria-label={deliveryDescription(ball)}>
          {ballLabel(ball)}
        </span><span className="ball-number">{ball.over - 1}.{ball.ball}</span>
      </li>)}
    </ol> : <p className="muted">No deliveries to show for this innings yet.</p>}
    <div className="delivery-key"><span><i className="boundary-key" />Boundary</span><span><i className="wicket-key" />Wicket</span><span><i className="extra-key" />Extra</span></div>
  </section>;
}

function BattingTable({ score, active }: { score: InningsScore; active: boolean }) {
  return <section className="table-section" aria-labelledby="batting-title">
    <div className="section-title"><h2 id="batting-title">Batting</h2><span>Runs from the crease</span></div>
    <div className="table-scroll" tabIndex={0} role="region" aria-label="Scrollable scorecard"><table>
      <caption className="sr-only">Batting scorecard</caption>
      <thead><tr><th scope="col">Batter</th><th scope="col">R</th><th scope="col">B</th><th scope="col">4s</th><th scope="col">6s</th><th scope="col">SR</th></tr></thead>
      <tbody>{score.batters.slice(0, score.nextBatter).map((batter, index) => {
        const atCrease = active && (index === score.striker || index === score.nonStriker) && !batter.dismissal;
        return <tr key={batter.name} className={atCrease ? 'at-crease' : ''}>
          <th scope="row"><span className="player-name">{batter.name}{atCrease && index === score.striker && <span className="strike-marker" aria-label="On strike">*</span>}</span>
            <small>{batter.dismissal?.replace('_', ' ') ?? (atCrease || batter.balls > 0 || index < 2 ? 'Not out' : 'Did not bat')}</small></th>
          <td className="runs-cell">{batter.runs}</td><td>{batter.balls}</td><td>{batter.fours}</td><td>{batter.sixes}</td>
          <td>{batter.balls ? (batter.runs * 100 / batter.balls).toFixed(1) : '0.0'}</td>
        </tr>;
      })}</tbody>
      <tfoot><tr><th scope="row">Extras</th><td>{score.extras}</td><td colSpan={4} /></tr>
        <tr className="total-row"><th scope="row">Total <small>{formatOvers(score.legalBalls)} overs</small></th><td>{score.runs}/{score.wickets}</td><td colSpan={4} /></tr>
      </tfoot>
    </table></div>
  </section>;
}

function BowlingTable({ score }: { score: InningsScore }) {
  const bowlers = score.bowlers.filter(bowler => bowler.legalBalls > 0 || bowler.runs > 0 || bowler.wickets > 0);
  return <section className="table-section bowling-section" aria-labelledby="bowling-title">
    <div className="section-title"><h2 id="bowling-title">Bowling</h2><span>Figures so far</span></div>
    {bowlers.length ? <div className="table-scroll" tabIndex={0} role="region" aria-label="Scrollable scorecard"><table>
      <caption className="sr-only">Bowling figures</caption>
      <thead><tr><th scope="col">Bowler</th><th scope="col">O</th><th scope="col">R</th><th scope="col">W</th><th scope="col">Econ</th></tr></thead>
      <tbody>{bowlers.map(bowler => <tr key={bowler.name}>
        <th scope="row">{bowler.name}</th><td>{formatOvers(bowler.legalBalls)}</td><td>{bowler.runs}</td>
        <td className="runs-cell">{bowler.wickets}</td><td>{bowler.legalBalls ? (bowler.runs * 6 / bowler.legalBalls).toFixed(2) : '—'}</td>
      </tr>)}</tbody>
    </table></div> : <p className="muted bowling-empty">Bowling figures will appear after the first delivery.</p>}
  </section>;
}

function Scorecard({ match, deliveries }: { match: MatchState; deliveries: Delivery[] }) {
  const [selection, setSelection] = useState<{ loopId: number; innings: 1 | 2 } | null>(null);
  const selected = selection?.loopId === match.loopId ? selection.innings : match.innings;
  const score = match.scorecards[selected - 1]!;
  return <>
    <CurrentScore match={match} />
    <div className="scorecard-heading"><h2>Scorecard</h2>
      <div className="innings-switch" role="group" aria-label="Choose innings">
        {match.teams.map((team, index) => <button key={team.id} type="button"
          aria-pressed={selected === index + 1} disabled={index === 1 && match.innings === 1}
          onClick={() => setSelection({ loopId: match.loopId, innings: index + 1 as 1 | 2 })}>
          {team.shortName}<span> innings</span>
        </button>)}
        {selection && selected !== match.innings && <button type="button" onClick={() => setSelection(null)}>Current</button>}
      </div>
    </div>
    <RecentBalls deliveries={deliveries} innings={selected} />
    <div className="tables"><BattingTable score={score} active={selected === match.innings && match.status === 'live'} /><BowlingTable score={score} /></div>
  </>;
}

export function App() {
  const auth = useAuth();
  const match = useMatch();
  const { snapshot, error, lastSynced, retry, revision } = match;
  return <>
    <a className="skip-link" href="#match">Skip to match</a>
    <header className="site-header"><div className="header-inner"><Brand /><span className="demo-label">The demo ground</span></div></header>
    <main id="match" className="page-shell" tabIndex={-1}>
      <div className="fixture-heading"><div><p className="fixture-meta">Twenty20 cricket</p>
        <h1>Mumbai Mariners <span>vs</span> Chennai Chargers</h1>
        <p className="fixture-subtitle">A fictional fixture. Every delivery, in view.</p>
      </div><span className="fixture-tag">Demo match</span></div>
      <p className="connection-status" role="status" aria-live="polite" aria-atomic="true" aria-label="Score connection">{({ connecting: 'Connecting to live scores…', live: 'Live score connection', reconnecting: 'Reconnecting to live scores…', offline: 'Offline. Showing the last received score.' })[match.connection]}</p>
      {error && <div className="error-banner"><div><strong>{snapshot ? 'Score updates paused' : 'Match unavailable'}</strong>
        <p>{error}{snapshot ? ' The last received score is shown below.' : ''}</p></div><button type="button" onClick={retry}>Try again</button></div>}
      {!snapshot && match.connection === 'offline' && <p role="status">You’re offline and no saved scorecard is available. Connect to load the match.</p>}
      {!snapshot && !error && <section className="loading-panel" aria-busy="true" aria-label="Loading match"><div className="loading-stumps" aria-hidden="true"><i /><i /><i /></div><h2>Getting the match ready</h2><p>Fetching the latest score…</p></section>}
      {snapshot && match.connection === 'offline' && <p role="status">Saved scorecard · Last received {lastSynced?.toLocaleString() ?? snapshot.updatedAt}. This score may be stale.</p>}
      {snapshot && <Scorecard match={snapshot.match} deliveries={snapshot.recentDeliveries} />}
      <Account auth={auth} />
      <Features auth={auth} />
      {snapshot && <Predictions auth={auth} revision={revision} loopId={snapshot.match.loopId} />}
      {snapshot && <MatchConversation auth={auth} match={match} />}
      <Admin auth={auth} />
      <footer className="match-footer"><span>A new delivery every 2.5 seconds</span>
        <span>{lastSynced ? `Last received ${lastSynced.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}` : 'Waiting for match data'}</span>
      </footer>
    </main>
    <footer className="site-footer"><Brand /><p>Cricket. Ball by ball.</p></footer>
  </>;
}
