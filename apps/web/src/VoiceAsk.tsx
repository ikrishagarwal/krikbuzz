import { useEffect, useRef, useState } from 'react';
interface Recognition {
  lang: string; continuous: boolean; interimResults: boolean;
  onresult: ((event: { results: { isFinal: boolean; [index: number]: { transcript: string } }[] }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void; stop(): void; abort(): void;
}
export function VoiceAsk({ onTranscript, disabled }: { onTranscript: (text: string) => void; disabled: boolean }) {
  const browser = window as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };
  const Constructor = browser.SpeechRecognition ?? browser.webkitSpeechRecognition;
  const active = useRef<Recognition | null>(null);
  const [recording, setRecording] = useState(false);
  const [status, setStatus] = useState('');
  useEffect(() => {
    const cancel = () => { active.current?.abort(); active.current = null; };
    window.addEventListener('pagehide', cancel);
    return () => { window.removeEventListener('pagehide', cancel); cancel(); };
  }, []);
  useEffect(() => { if (disabled) { active.current?.abort(); setRecording(false); } }, [disabled]);
  function start() {
    if (!Constructor) return;
    try {
      const recognition = new Constructor(); active.current = recognition;
      recognition.lang = 'en-IN'; recognition.continuous = false; recognition.interimResults = false;
      recognition.onresult = event => {
        const text = Array.from(event.results).filter(r => r.isFinal).map(r => r[0]?.transcript ?? '').join(' ');
        if (text) { onTranscript(text.slice(0, 300)); setStatus('Transcript ready. Edit your question and press Ask to submit.'); }
      };
      recognition.onerror = event => { setRecording(false); setStatus(event.error === 'not-allowed' ? 'Microphone permission denied. You can still type your question.' : `Voice unavailable (${event.error}). You can still type your question.`); };
      recognition.onend = () => { setRecording(false); active.current = null; };
      recognition.start(); setRecording(true); setStatus('Listening…');
    } catch { setRecording(false); setStatus('Could not start the microphone. You can still type your question.'); }
  }
  return <div>
    <p className="muted">Voice recognition may send audio to your browser’s external recognition service. An internet connection may be required. Review the transcript before submitting.</p>
    {!Constructor ? <p>Voice recognition is not supported by this browser. Type your question below.</p> : <button type="button" disabled={disabled} onClick={() => recording ? active.current?.stop() : start()}>{recording ? 'Stop recording' : 'Start voice question'}</button>}
    {status && <p role="status">{status}</p>}
  </div>;
}
