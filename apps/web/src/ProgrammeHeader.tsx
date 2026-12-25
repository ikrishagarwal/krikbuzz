import type { ConnectionState } from './useMatch';
import type { ThemeMode } from './useTheme';

const CONNECTION_LABELS: Record<ConnectionState, string> = {
  connecting: 'Connecting to live scores…',
  live: 'Live score connection',
  reconnecting: 'Reconnecting to live scores…',
  offline: 'Offline. Showing the last received score.',
};

export function BrandMark() {
  return (
    <a className="brand" href="/" aria-label="Krikbuzz Live home">
      <svg className="brand-mark" viewBox="0 0 32 32" fill="none" aria-hidden="true">
        <path d="M9 24V10m7 14V10m7 14V10M7 7h8m2 0h8" stroke="currentColor" strokeWidth="2.75" strokeLinecap="round" />
        <circle cx="25" cy="24" r="3" fill="currentColor" />
      </svg>
      <span className="brand-name">
        Krikbuzz <span className="brand-live">Live</span>
      </span>
    </a>
  );
}

export function ProgrammeHeader({
  connection,
  theme,
  onToggleTheme,
}: {
  connection: ConnectionState;
  theme: ThemeMode;
  onToggleTheme: () => void;
}) {
  return (
    <header className="programme-rail">
      <div className="rail-inner">
        <BrandMark />
        <div className="rail-controls">
          <p
            className={`connection-status status-${connection}`}
            role="status"
            aria-live="polite"
            aria-atomic="true"
            aria-label="Score connection"
          >
            <span className="status-pulse" aria-hidden="true" />
            {CONNECTION_LABELS[connection]}
          </p>
          <button
            type="button"
            className="theme-toggle"
            onClick={onToggleTheme}
            aria-pressed={theme === 'night'}
          >
            {theme === 'day' ? 'Night mode' : 'Day mode'}
          </button>
        </div>
      </div>
    </header>
  );
}
