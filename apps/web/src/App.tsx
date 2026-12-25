import { useState } from 'react';
import { MatchConversation } from './MatchConversation';
import { Predictions } from './Predictions';
import { Admin } from './Admin';
import { Features } from './Features';
import { Account } from './Account';
import { BrandMark, ProgrammeHeader } from './ProgrammeHeader';
import { ScoreBand } from './ScoreBand';
import { ScorecardView } from './ScorecardView';
import { useAuth } from './useAuth';
import { useMatch } from './useMatch';
import { useTheme } from './useTheme';

type WorkspaceTab = 'all' | 'scorecard' | 'predictions' | 'ground' | 'account';

const WORKSPACE_TABS: { id: WorkspaceTab; label: string }[] = [
  { id: 'all', label: 'All sections' },
  { id: 'scorecard', label: 'Scorecard' },
  { id: 'predictions', label: 'Predictions & Leaderboard' },
  { id: 'ground', label: 'Ground Feed & Ask AI' },
  { id: 'account', label: 'Account & Alerts' },
];

export function App() {
  const auth = useAuth();
  const match = useMatch();
  const { theme, toggleTheme } = useTheme();
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('all');
  const { snapshot, error, lastSynced, retry, revision } = match;

  const showScorecard = activeTab === 'all' || activeTab === 'scorecard';
  const showPredictions = activeTab === 'all' || activeTab === 'predictions';
  const showGround = activeTab === 'all' || activeTab === 'ground';
  const showAccount = activeTab === 'all' || activeTab === 'account';

  return (
    <div className="programme-app">
      <a className="skip-link" href="#match">
        Skip to match
      </a>

      <ProgrammeHeader connection={match.connection} theme={theme} onToggleTheme={toggleTheme} />

      <main id="match" className="page-shell" tabIndex={-1}>
        <div className="fixture-heading">
          <div>
            <p className="fixture-meta">Twenty20 cricket · The demo ground</p>
            <h1>
              Mumbai Mariners <span>vs</span> Chennai Chargers
            </h1>
            <p className="fixture-subtitle">A fictional fixture. Every delivery, in view.</p>
          </div>
          <span className="fixture-tag">Demo match</span>
        </div>

        {error && (
          <div className="error-banner" role="alert">
            <div>
              <strong>{snapshot ? 'Score updates paused' : 'Match unavailable'}</strong>
              <p>
                {error}
                {snapshot ? ' The last received score is shown below.' : ''}
              </p>
            </div>
            <button type="button" onClick={retry}>
              Try again
            </button>
          </div>
        )}

        {!snapshot && match.connection === 'offline' && (
          <p className="offline-notice" role="status">
            You’re offline and no saved scorecard is available. Connect to load the match.
          </p>
        )}

        {!snapshot && !error && (
          <section className="loading-panel" aria-busy="true" aria-label="Loading match">
            <div className="loading-stumps" aria-hidden="true">
              <i />
              <i />
              <i />
            </div>
            <h2>Getting the match ready</h2>
            <p>Fetching the latest score…</p>
          </section>
        )}

        {snapshot && match.connection === 'offline' && (
          <p className="offline-notice" role="status">
            Saved scorecard · Last received {lastSynced?.toLocaleString() ?? snapshot.updatedAt}. This score may be stale.
          </p>
        )}

        {snapshot && <ScoreBand match={snapshot.match} deliveries={snapshot.recentDeliveries} />}

        <nav className="workspace-tabs" aria-label="Match sections">
          <div className="tab-strip" role="tablist" aria-label="Filter visible sections">
            {WORKSPACE_TABS.map(tab => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={activeTab === tab.id}
                className={`workspace-tab ${activeTab === tab.id ? 'active' : ''}`}
                onClick={() => setActiveTab(tab.id)}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </nav>

        {snapshot && showScorecard && (
          <ScorecardView match={snapshot.match} deliveries={snapshot.recentDeliveries} />
        )}

        {snapshot && showPredictions && (
          <Predictions auth={auth} revision={revision} loopId={snapshot.match.loopId} />
        )}

        {snapshot && showGround && <MatchConversation auth={auth} match={match} />}

        {showAccount && (
          <div className="workspace-section">
            <div className="section-bar">
              <h2>Account &amp; Alerts</h2>
              <span className="panel-meta">Match participation</span>
            </div>
            <div className="account-grid">
              <Account auth={auth} />
              <Features auth={auth} />
              <Admin auth={auth} />
            </div>
          </div>
        )}

        <footer className="match-footer">
          <span>A new delivery every 2.5 seconds</span>
          <span>
            {lastSynced
              ? `Last received ${lastSynced.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`
              : 'Waiting for match data'}
          </span>
        </footer>
      </main>

      <footer className="site-footer">
        <div className="site-footer-inner">
          <BrandMark />
          <p>Cricket. Ball by ball.</p>
        </div>
      </footer>
    </div>
  );
}
