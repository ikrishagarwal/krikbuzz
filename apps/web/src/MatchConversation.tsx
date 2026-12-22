import { useState, type FormEvent } from 'react';
import type { AskAnswer } from '@krikbuzz/shared';
import type { AuthState } from './useAuth';
import type { useMatch } from './useMatch';

export function MatchConversation({ auth, match }: { auth: AuthState; match: ReturnType<typeof useMatch> }) {
  const [message, setMessage] = useState('');
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState<AskAnswer | null>(null);
  const [chatError, setChatError] = useState('');
  const [askError, setAskError] = useState('');
  const [posting, setPosting] = useState(false);
  const [asking, setAsking] = useState(false);
  const signedIn = !!auth.session && !!auth.profile;
  async function submit(event: FormEvent, kind: 'chat' | 'ask') {
    event.preventDefault();
    if (!auth.session || !auth.profile) return;
    const token = auth.session.access_token;
    const isChat = kind === 'chat';
    const setBusy = isChat ? setPosting : setAsking;
    const setError = isChat ? setChatError : setAskError;
    setBusy(true); setError('');
    if (!isChat) setAnswer(null);
    try {
      const response = await fetch(`/api/matches/demo/${kind}`, { method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(isChat ? { text: message } : { question }), signal: AbortSignal.timeout(10000) });
      const result = await response.json();
      if (!response.ok) throw new Error(`${result.message ?? 'Request failed.'}${response.status === 429 ? ` Try again in ${response.headers.get('Retry-After') ?? 'a few'} seconds.` : ''}`);
      if (isChat) { setMessage(''); match.refreshResources(); } else setAnswer(result as AskAnswer);
    } catch (error) { setError(error instanceof Error ? error.message : 'Request failed. Try again.'); }
    finally { setBusy(false); }
  }
  return <div className="conversation">
    <div className="section-title"><h2>From the ground</h2><span>Follow the play. Join the conversation.</span></div>
    {match.resourceError && <div className="error-banner" role="status"><p>{match.resourceError}</p><button onClick={match.refreshResources}>Retry conversation</button></div>}
    <div className="conversation-grid">
      <section className="conversation-panel commentary-panel" aria-label="Live commentary" aria-busy={match.resourceLoading}>
        <h3>Live commentary</h3>
        {match.resourceLoading && !match.resources.commentary.length ? <p>Loading commentary…</p> : !match.resources.commentary.length ? <p className="muted">Commentary will appear after the next delivery.</p> :
          <ol className="commentary-feed">{[...match.resources.commentary].reverse().map(item => <li key={item.id}><small>Innings {item.innings} · Delivery {item.seq}</small><p>{item.text}</p></li>)}</ol>}
      </section>
      <section className="conversation-panel" aria-label="Match chat" aria-busy={match.resourceLoading}>
        <h3>Match chat</h3>
        {match.resourceLoading && !match.resources.chat.length ? <p>Loading chat…</p> : !match.resources.chat.length ? <p className="muted">No messages yet. Share your take on the match.</p> :
          <ol className="chat-feed">{match.resources.chat.map(item => <li key={item.id}><strong>{item.name}</strong><p>{item.text}</p></li>)}</ol>}
        {!signedIn && <p className="muted">Sign in above to post a message.</p>}
        <form onSubmit={event => void submit(event, 'chat')}>
          <label htmlFor="chat-message">Your message</label><textarea id="chat-message" maxLength={500} value={message} onChange={event => setMessage(event.target.value)} disabled={!signedIn || posting} rows={2} />
          <button disabled={!signedIn || posting || !message.trim()}>{posting ? 'Posting…' : 'Post message'}</button>
        </form>
        {chatError && <p className="form-error" role="alert">{chatError} Your message is saved here; try posting again.</p>}
      </section>
      <section className="conversation-panel" aria-label="Ask the scorebook">
        <h3>Ask the scorebook</h3><p className="muted">Answers from this match’s recorded play.</p>
        <div className="question-suggestions">{['What is the current score?', 'How many runs has Aarav Shah scored?', 'Last 3 completed overs?'].map(text => <button key={text} type="button" disabled={asking} onClick={() => setQuestion(text)}>{text}</button>)}</div>
        {!signedIn && <p className="muted">Sign in above to ask a question.</p>}
        <form onSubmit={event => void submit(event, 'ask')}>
          <label htmlFor="match-question">Your question</label><input id="match-question" maxLength={300} value={question} onChange={event => setQuestion(event.target.value)} disabled={!signedIn || asking} />
          <button disabled={!signedIn || asking || !question.trim()}>{asking ? 'Checking the scorebook…' : 'Ask'}</button>
        </form>
        {askError && <p className="form-error" role="alert">{askError} Your question is saved here; try asking again.</p>}
        {answer && <div className="scorebook-answer" role="status"><p>{answer.text}</p><small>Loop {answer.loopId} · Delivery {answer.seq}{answer.loopId !== match.snapshot?.match.loopId ? ' · Previous loop' : ''}</small></div>}
      </section>
      <section className="conversation-panel" aria-label="Innings summaries" aria-busy={match.resourceLoading}>
        <h3>Innings summaries</h3>
        {match.resourceLoading && !match.resources.summaries.length ? <p>Loading summaries…</p> : !match.resources.summaries.length ? <p className="muted">The first summary arrives when an innings ends.</p> :
          match.resources.summaries.map(item => <article className="innings-summary" key={item.id}><h4>Innings {item.innings}</h4><p>{item.text}</p><ul>{item.highlights.map(text => <li key={text}>{text}</li>)}</ul></article>)}
      </section>
    </div>
  </div>;
}
