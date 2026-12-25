import { bonusEnabled } from './Features';
import { useDraft } from './useDraft';
import { VoiceAsk } from './VoiceAsk';
import { useState, type FormEvent } from 'react';
import type { AskAnswer, ChatMessage } from '@krikbuzz/shared';
import type { AuthState } from './useAuth';
import type { ResourceName, useMatch } from './useMatch';

export function MatchConversation({ auth, match }: { auth: AuthState; match: ReturnType<typeof useMatch> }) {
  const [message, setMessage] = useDraft('krikbuzz-chat-draft');
  const [question, setQuestion] = useDraft('krikbuzz-ask-draft');
  const [answer, setAnswer] = useState<AskAnswer | null>(null);
  const [chatError, setChatError] = useState('');
  const [askError, setAskError] = useState('');
  const [posting, setPosting] = useState(false);
  const [asking, setAsking] = useState(false);
  const signedIn = !!auth.session && !!auth.profile && match.connection !== 'offline';

  function resourceStatus(name: ResourceName) {
    const state = match.requests[name];
    return state.error ? (
      <div className="resource-error" role="status">
        <p>{state.error}</p>
        <button type="button" onClick={() => match.refreshResources(name)}>
          Retry {name}
        </button>
      </div>
    ) : null;
  }

  async function submit(event: FormEvent, kind: 'chat' | 'ask') {
    event.preventDefault();
    if (!auth.session || !auth.profile) return;
    const token = auth.session.access_token;
    const isChat = kind === 'chat';
    const setBusy = isChat ? setPosting : setAsking;
    const setError = isChat ? setChatError : setAskError;
    setBusy(true);
    setError('');
    if (!isChat) setAnswer(null);
    try {
      const response = await fetch(`/api/matches/demo/${kind}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(isChat ? { text: message } : { question }),
        signal: AbortSignal.timeout(10000),
      });
      const result = await response.json();
      if (!response.ok) {
        throw new Error(
          `${result.message ?? 'Request failed.'}${response.status === 429 ? ` Try again in ${response.headers.get('Retry-After') ?? 'a few'} seconds.` : ''}`,
        );
      }
      if (isChat) {
        match.mergeChat([result as ChatMessage]);
        setMessage('');
      } else {
        setAnswer(result as AskAnswer);
      }
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Request failed. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="workspace-section conversation">
      <div className="section-bar">
        <h2>From the ground</h2>
        <span className="panel-meta">Follow the play. Join the conversation.</span>
      </div>
      <div className="conversation-grid">
        <section className="programme-panel commentary-panel" aria-label="Live commentary" aria-busy={match.requests.commentary.loading}>
          <div className="panel-header">
            <h3>Live commentary</h3>
            <span className="panel-meta">Ball by ball</span>
          </div>
          {resourceStatus('commentary')}
          {match.requests.commentary.loading && !match.resources.commentary.length ? (
            <p className="muted">Loading commentary…</p>
          ) : !match.resources.commentary.length && !match.requests.commentary.error ? (
            <p className="muted">Commentary will appear after the next delivery.</p>
          ) : (
            <ol className="commentary-feed" tabIndex={0} aria-label="Commentary feed">
              {[...match.resources.commentary].reverse().map(item => (
                <li key={item.id}>
                  <small>
                    Innings {item.innings} · Delivery {item.seq}
                  </small>
                  <p>{item.text}</p>
                </li>
              ))}
            </ol>
          )}
        </section>

        <section className="programme-panel" aria-label="Match chat" aria-busy={match.requests.chat.loading}>
          <div className="panel-header">
            <h3>Match chat</h3>
            <span className="panel-meta">Fan pavilion</span>
          </div>
          {resourceStatus('chat')}
          {match.requests.chat.loading && !match.resources.chat.length ? (
            <p className="muted">Loading chat…</p>
          ) : !match.resources.chat.length && !match.requests.chat.error ? (
            <p className="muted">No messages yet. Share your take on the match.</p>
          ) : (
            <ol className="chat-feed" tabIndex={0} aria-label="Chat feed">
              {match.resources.chat.map(item => (
                <li key={item.id}>
                  <strong>{item.name}</strong>
                  <p>{item.text}</p>
                </li>
              ))}
            </ol>
          )}
          {!signedIn && <p className="muted">Sign in above to post a message.</p>}
          <form className="programme-form" onSubmit={event => void submit(event, 'chat')}>
            <label htmlFor="chat-message">Your message</label>
            <textarea
              id="chat-message"
              aria-invalid={!!chatError}
              aria-describedby={chatError ? 'chat-error' : undefined}
              maxLength={500}
              value={message}
              onChange={event => setMessage(event.target.value)}
              disabled={!signedIn || posting}
              rows={2}
            />
            <button type="submit" className="btn-primary" disabled={!signedIn || posting || !message.trim()}>
              {posting ? 'Posting…' : 'Post message'}
            </button>
          </form>
          {chatError && (
            <p id="chat-error" className="form-error" role="alert">
              {chatError} Your message is saved here; try posting again.
            </p>
          )}
        </section>

        <section className="programme-panel" aria-label="Ask the scorebook">
          <div className="panel-header">
            <h3>Ask the scorebook</h3>
            <span className="panel-meta">Grounded Q&amp;A</span>
          </div>
          <p className="muted">Answers from this match’s recorded play.</p>
          <div className="question-suggestions">
            {['What is the current score?', 'How many runs has Aarav Shah scored?', 'Last 3 completed overs?'].map(text => (
              <button key={text} type="button" className="suggestion-chip" disabled={asking} onClick={() => setQuestion(text)}>
                {text}
              </button>
            ))}
          </div>
          {!signedIn && <p className="muted">Sign in above to ask a question.</p>}
          {bonusEnabled && <VoiceAsk onTranscript={setQuestion} disabled={!signedIn || asking} />}
          <form className="programme-form" onSubmit={event => void submit(event, 'ask')}>
            <label htmlFor="match-question">Your question</label>
            <input
              id="match-question"
              aria-invalid={!!askError}
              aria-describedby={askError ? 'ask-error' : undefined}
              maxLength={300}
              value={question}
              onChange={event => setQuestion(event.target.value)}
              disabled={!signedIn || asking}
            />
            <button type="submit" className="btn-primary" disabled={!signedIn || asking || !question.trim()}>
              {asking ? 'Checking the scorebook…' : 'Ask'}
            </button>
          </form>
          {askError && (
            <p id="ask-error" className="form-error" role="alert">
              {askError} Your question is saved here; try asking again.
            </p>
          )}
          {answer && (
            <div className="scorebook-answer" role="status">
              <p>{answer.text}</p>
              <small>
                Loop {answer.loopId} · Delivery {answer.seq}
                {answer.loopId !== match.snapshot?.match.loopId ? ' · Previous loop' : ''}
              </small>
            </div>
          )}
        </section>

        <section className="programme-panel" aria-label="Innings summaries" aria-busy={match.requests.summaries.loading}>
          <div className="panel-header">
            <h3>Innings summaries</h3>
            <span className="panel-meta">Match recap</span>
          </div>
          {resourceStatus('summaries')}
          {match.requests.summaries.loading && !match.resources.summaries.length ? (
            <p className="muted">Loading summaries…</p>
          ) : !match.resources.summaries.length && !match.requests.summaries.error ? (
            <p className="muted">The first summary arrives when an innings ends.</p>
          ) : (
            match.resources.summaries.map(item => (
              <article className="innings-summary" key={item.id}>
                <h4>Innings {item.innings}</h4>
                <p>{item.text}</p>
                <ul>
                  {item.highlights.map(text => (
                    <li key={text}>{text}</li>
                  ))}
                </ul>
              </article>
            ))
          )}
        </section>
      </div>
    </div>
  );
}
