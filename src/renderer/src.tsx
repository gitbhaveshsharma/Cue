import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import * as QRCode from 'qrcode';
import type { OverlayState, RemoteAction } from '../preload';
import type { ChatMessage, ChatQuota, VoiceNotice, VoiceState, VoiceTranscript, VoiceUiSettings } from '../shared/voiceProtocol';
import './style.css';
import { useVoiceCapture } from './voice/useVoiceCapture';
import { markdownToHtml } from '../shared/markdown';
import type { ShortcutBindings } from '../shared/settings';

type ChatFeedItem = { id: string; text: string; from: 'phone' | 'user' | 'assistant' | 'voice'; at: string };

const initialOverlayState: OverlayState = {
  visible: true,
  clickThrough: false,
  opacity: 0.9,
  protectionRequested: true,
  protectionStatus: 'Capture protection on',
  phoneEnabled: false,
};

const initialVoiceState: VoiceState = { state: 'idle', source: 'system', speaking: false };

function App() {
  useVoiceCapture();
  const [state, setState] = useState(initialOverlayState);
  const [voiceState, setVoiceState] = useState(initialVoiceState);
  const [voiceSettings, setVoiceSettings] = useState<VoiceUiSettings>({ source: 'system', autoSend: false, askLastLines: 10, toggleHotkey: 'Control+Shift+F7', persistTranscripts: false, maxTranscriptLines: 500, autoSendOnStop: false });
  const [shortcuts, setShortcuts] = useState<ShortcutBindings | null>(null);
  const voiceSettingsRef = useRef(voiceSettings);
  voiceSettingsRef.current = voiceSettings;
  const [transcripts, setTranscripts] = useState<VoiceTranscript[]>([]);
  const [notices, setNotices] = useState<VoiceNotice[]>([]);
  const [chatMessages, setChatMessages] = useState<ChatFeedItem[]>([]);
  const [chatQuota, setChatQuota] = useState<ChatQuota | null>(null);
  const [draft, setDraft] = useState('');
  const [ocrBusy, setOcrBusy] = useState(false);
  const [ocrPreview, setOcrPreview] = useState<{ id: string; durationMs: number; truncated: boolean } | null>(null);
  const ocrPreviewRef = useRef(ocrPreview);
  ocrPreviewRef.current = ocrPreview;
  const [pairingUrl, setPairingUrl] = useState('');
  const [qrData, setQrData] = useState('');
  const [phoneError, setPhoneError] = useState('');
  const [phonePanelOpen, setPhonePanelOpen] = useState(false);
  const [confirmDisable, setConfirmDisable] = useState(false);
  const [activeTab, setActiveTab] = useState<'transcript' | 'chat'>('transcript');
  const activeTabRef = useRef(activeTab);
  activeTabRef.current = activeTab;
  const [copyStatus, setCopyStatus] = useState('');
  const transcriptRef = useRef<HTMLElement>(null);
  const chatRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const unsubscribeState = window.overlay.onState(setState);
    const unsubscribeRemote = window.overlay.onRemoteAction((action: RemoteAction) => {
      if (action.type === 'message') {
        setChatMessages((current) => [...current, { id: `${Date.now()}-${current.length}`, text: action.text, from: 'phone', at: new Date().toISOString() }]);
        setActiveTab('chat');
      } else if (action.type === 'scrollTo') {
        scrollActiveFeed(action.progress, action.view);
      }
    });
    const unsubscribeApp = window.overlay.onAppEvent((event) => {
      if (event.type === 'voice:state') setVoiceState(event.payload);
      if (event.type === 'voice:speaking') setVoiceState((current) => ({ ...current, speaking: event.payload }));
      if (event.type === 'voice:transcript') setTranscripts((current) => [...current, event.payload].slice(-voiceSettingsRef.current.maxTranscriptLines));
      if (event.type === 'voice:notice') setNotices((current) => [...current, event.payload].slice(-4));
      if (event.type === 'chat:quota') setChatQuota(event.payload);
      if (event.type === 'chat:reuse') {
        setActiveTab('chat');
        const id = event.payload;
        requestAnimationFrame(() => requestAnimationFrame(() => {
          document.getElementById('chat-' + id)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        }));
      }
      if (event.type === 'ocr:busy') {
        setOcrBusy(event.payload);
        if (event.payload && ocrPreviewRef.current) {
          setOcrPreview(null);
          setDraft('');
        }
      }
      if (event.type === 'ocr:result') {
        setActiveTab('chat');
        if (!event.payload.autoSent) {
          setDraft(event.payload.text);
          setOcrPreview({ id: event.payload.id, durationMs: event.payload.durationMs, truncated: event.payload.truncated });
        }
      }
      if (event.type === 'ocr:sent') {
        if (ocrPreviewRef.current?.id === event.payload) {
          setOcrPreview(null);
          setDraft('');
        }
      }
      if (event.type === 'chat:delta') {
        const { id, delta, at, source } = event.payload;
        setChatMessages((current) => {
          const existing = current.findIndex((item) => item.id === id);
          if (existing < 0) return [...current, { id, text: delta, from: 'assistant', at }];
          return current.map((item) => item.id === id ? { ...item, text: item.text + delta } : item);
        });
        if (source !== 'voice') setActiveTab('chat');
      }
      if (event.type === 'chat:message') {
        const item: ChatFeedItem = {
          id: event.payload.id,
          text: event.payload.text,
          from: event.payload.role === 'assistant' ? 'assistant' : event.payload.source === 'voice' ? 'voice' : event.payload.source === 'phone' ? 'phone' : 'user',
          at: event.payload.at,
        };
        setChatMessages((current) => current.some((message) => message.id === item.id)
          ? current.map((message) => message.id === item.id ? item : message)
          : [...current, item]);
        if (event.payload.source !== 'voice') setActiveTab('chat');
      }
    });
    window.overlay.ocrReady();
    void window.overlay.getState().then(setState).catch(() => undefined);
    void window.overlay.getShortcuts().then(setShortcuts).catch(() => undefined);
    void window.overlay.getVoiceState().then(setVoiceState).catch(() => undefined);
    void window.overlay.getVoiceSettings().then(setVoiceSettings).catch(() => undefined);
    void window.overlay.getChatQuota().then(setChatQuota).catch(() => undefined);
    return () => { unsubscribeState(); unsubscribeRemote(); unsubscribeApp(); };
  }, []);

  useEffect(() => {
    if (activeTab === 'transcript' && transcriptRef.current) transcriptRef.current.scrollTo({ top: transcriptRef.current.scrollHeight, behavior: 'smooth' });
  }, [transcripts.length, activeTab]);
  useEffect(() => {
    if (activeTab === 'chat' && chatRef.current) chatRef.current.scrollTo({ top: chatRef.current.scrollHeight, behavior: 'smooth' });
  }, [chatMessages, activeTab]);

  function scrollActiveFeed(progress: number, target: 'transcript' | 'chat' = activeTabRef.current): void {
    const applyPosition = (): void => {
      const feed = target === 'transcript' ? transcriptRef.current : chatRef.current;
      if (!feed) return;
      const max = feed.scrollHeight - feed.clientHeight;
      // Continuous slider updates should track the finger instead of restarting
      // a smooth-scroll animation on each remote position.
      feed.scrollTop = Math.max(0, max) * Math.max(0, Math.min(1, progress));
    };
    if (activeTabRef.current !== target) {
      setActiveTab(target);
      requestAnimationFrame(() => requestAnimationFrame(applyPosition));
    } else {
      applyPosition();
    }
  }

  function toggleProtection(): void {
    if (state.protectionRequested) setConfirmDisable(true);
    else void window.overlay.setProtection(true);
  }

  function confirmProtectionOff(): void {
    flushSync(() => setConfirmDisable(false));
    requestAnimationFrame(() => requestAnimationFrame(() => { void window.overlay.setProtection(false); }));
  }

  function sendDesktopMessage(event: React.FormEvent): void {
    event.preventDefault();
    const text = draft.trim();
    if (!text) return;
    window.overlay.sendChat(text);
    setDraft('');
  }

  async function sendOcrToAi(): Promise<void> {
    const text = draft.trim();
    if (!text) return;
    try {
      if (!ocrPreview || !await window.overlay.sendOcr(ocrPreview.id, text)) throw new Error('Preview unavailable');
      setOcrPreview(null);
      setDraft('');
    } catch {
      const notice: VoiceNotice = { id: String(Date.now()), text: 'Could not send OCR text.', kind: 'error', dismissible: true };
      setNotices((current) => [...current, notice].slice(-4));
    }
  }

  async function togglePhonePanel(): Promise<void> {
    setPhoneError('');
    if (phonePanelOpen) { setPhonePanelOpen(false); return; }
    try {
      const pairing = await window.overlay.startPhone();
      setPairingUrl(pairing.url);
      setQrData(await QRCode.toDataURL(pairing.url, { width: 176, margin: 1, color: { dark: '#10141d', light: '#f3f5f7' } }));
      setPhonePanelOpen(true);
    } catch (error) {
      setPhoneError(error instanceof Error ? error.message : String(error));
      setPhonePanelOpen(true);
    }
  }

  async function stopPhone(): Promise<void> {
    await window.overlay.stopPhone();
    setPhonePanelOpen(false);
    setPairingUrl('');
    setQrData('');
  }

  async function copyTranscripts(): Promise<void> {
    const text = transcripts.map((line) => `${formatTime(line.at)}  ${line.speaker}: ${line.text}`).join('\n');
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopyStatus('Copied');
      window.setTimeout(() => setCopyStatus(''), 1500);
    } catch {
      setCopyStatus('Clipboard unavailable');
      window.setTimeout(() => setCopyStatus(''), 2500);
    }
  }

  function dismissNotice(notice: VoiceNotice): void {
    setNotices((current) => current.filter((item) => item.id !== notice.id));
    if (notice.kind === 'consent') void window.overlay.dismissConsentReminder();
  }

  return (
    <main className={`panel ${state.clickThrough ? 'click-through' : ''}`}>
      <header className="header">
        <div className="brand-mark" aria-hidden="true">O</div>
        <div className="brand-copy">
          <strong>Overlay</strong>
          <span>
            {voiceState.state === 'listening' ? 'Listening' : voiceState.state === 'finishing' ? 'Finishing...' : 'Ready'}
            {voiceState.state === 'listening' && voiceState.speaking && ' · speaking'}
             · visible locally
          </span>
          <span className="quota-indicator" title={quotaDescription(chatQuota)}>{quotaLabel(chatQuota)}</span>
        </div>
        <div className="header-toggle" title={`${state.protectionStatus}. Capture protection does not hide the overlay locally.`}>
          <span>{state.protectionRequested ? 'Protected' : 'Share visible'}</span>
          <button className={`toggle ${state.protectionRequested ? 'enabled' : ''}`} role="switch" aria-checked={state.protectionRequested}
            aria-label={state.protectionRequested ? 'Disable capture protection' : 'Enable capture protection'} onClick={toggleProtection}><span /></button>
        </div>
      </header>

      <div className="voice-toolbar">
        <div className="listening-state">
          <span className={`listening-dot ${voiceState.state === 'listening' ? 'active' : ''}`} />
          <span>{voiceState.state === 'listening' ? 'Listening' : voiceState.state === 'finishing' ? 'Finishing' : 'Not listening'}</span>
          <small>{voiceState.source}</small>
        </div>
        <button className={`listen-button ${voiceState.state === 'listening' ? 'stop' : ''}`} onClick={() => void window.overlay.toggleVoice()} disabled={voiceState.state === 'finishing'}>
          {voiceState.state === 'listening' ? 'Stop' : voiceState.state === 'finishing' ? 'Stopping...' : 'Start listening'}
        </button>
      </div>

      {notices.map((notice) => <div key={notice.id} className={`notice notice-${notice.kind}`} role="status">
        <span>{notice.text}</span>{notice.dismissible && <button onClick={() => dismissNotice(notice)} aria-label="Dismiss notice">×</button>}
      </div>)}

      <nav className="tabs" aria-label="Overlay views">
        <button className={activeTab === 'transcript' ? 'selected' : ''} onClick={() => setActiveTab('transcript')}>Transcript</button>
        <button className={activeTab === 'chat' ? 'selected' : ''} onClick={() => setActiveTab('chat')}>Chat</button>
      </nav>

      {activeTab === 'transcript' ? <section className="transcript-feed" ref={transcriptRef} aria-label="Live transcript">
        {transcripts.length === 0 ? <div className="empty-state"><span className="empty-dot" /><p>Start listening to see the live transcript.</p></div> : transcripts.map((line) => (
          <article key={line.id} className={`transcript-line speaker-${line.speaker} ${line.reason === 'stop' ? 'partial' : ''}`}>
            <div className="transcript-meta">
              <time>{formatTime(line.at)}</time>
              <strong>{line.speaker}</strong>
              {line.reason === 'stop' && <span className="reason-marker" title="Flushed when listening stopped">partial</span>}
            </div>
            <p>{line.text}</p>
          </article>
        ))}
      </section> : <section className="chat-feed" ref={chatRef} aria-label="Chat messages">
        {chatMessages.length === 0 ? <div className="empty-state"><span className="empty-dot" /><p>Ask about the meeting or send a message.</p></div> : chatMessages.map((message) => (
          <article key={message.id} id={'chat-' + message.id} className={`message from-${message.from}`}>
            <div className="message-meta"><span>{message.from === 'assistant' ? 'AI' : message.from === 'phone' ? 'PHONE' : message.from === 'voice' ? 'VOICE' : 'YOU'}</span><time>{formatTime(message.at)}</time></div>
              {message.from === 'assistant'
                ? <div className="bubble markdown" dangerouslySetInnerHTML={{ __html: markdownToHtml(message.text) }} />
                : <div className="bubble">{message.text}</div>}
          </article>
        ))}
      </section>}

      {activeTab === 'transcript' ? <div className="transcript-actions">
        <button disabled={transcripts.length === 0} onClick={() => void window.overlay.askAboutRecentVoice()}>Ask AI about last {voiceSettings.askLastLines} lines</button>
        <button disabled={transcripts.length === 0} onClick={() => void copyTranscripts()}>{copyStatus || 'Copy'}</button>
      </div> : <>
      {ocrPreview && <section className="ocr-preview" aria-label="Captured text">
        <div className="ocr-preview-heading"><strong>Captured text</strong><span>{(ocrPreview.durationMs / 1000).toFixed(1)}s{ocrPreview.truncated ? ' · shortened' : ''}</span></div>
        <textarea value={draft} onChange={(event) => setDraft(event.target.value)} aria-label="Edit captured text" />
        <div className="ocr-preview-actions"><button onClick={() => { setOcrPreview(null); setDraft(''); }}>Discard</button><button disabled={!draft.trim()} onClick={() => void sendOcrToAi()}>Send to AI</button></div>
      </section>}
      <form className="composer" onSubmit={ocrPreview ? (event) => { event.preventDefault(); void sendOcrToAi(); } : sendDesktopMessage}>
        <textarea value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="Write a message…" aria-label="Message" rows={1}
          onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); event.currentTarget.form?.requestSubmit(); } }} />
        <button type="submit" disabled={!draft.trim()} aria-label="Send message">↑</button>
      </form></>}

      {phonePanelOpen && <aside className="phone-popover">
        <div className="popover-heading"><strong>Phone pairing</strong><button onClick={() => setPhonePanelOpen(false)} aria-label="Close phone pairing">×</button></div>
        {qrData ? <div className="qr-row"><img src={qrData} alt="QR code for phone pairing" /><p>Scan on the same private Wi-Fi to send messages and control scrolling.</p></div> : <p className="error-text">{phoneError || 'Could not start phone pairing.'}</p>}
        {phoneError && <p className="error-text">{phoneError}</p>}
        {pairingUrl && <code className="pairing-url">{pairingUrl}</code>}
        <button className="stop-phone" onClick={() => void stopPhone()}>Stop pairing</button>
      </aside>}

      {confirmDisable && <div className="confirm-backdrop">
        <section className="confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="confirm-title" aria-describedby="confirm-copy">
          <strong id="confirm-title">Turn off capture protection?</strong>
          <p id="confirm-copy">This overlay may become visible in screenshots and supported screen shares. The confirmation closes before protection is turned off.</p>
          <div className="confirm-actions"><button className="keep-protection" onClick={() => setConfirmDisable(false)}>Keep it on</button><button className="turn-off-protection" onClick={confirmProtectionOff}>Turn off</button></div>
        </section>
      </div>}

      <footer className="toolbar">
        <div className="toolbar-row">
          <div className="mini-control" title="Click-through mode">
            <button className={`mini-toggle ${state.clickThrough ? 'enabled' : ''}`} role="switch" aria-checked={state.clickThrough}
              onClick={() => void window.overlay.setClickThrough(!state.clickThrough)}><span /></button><span>Pass clicks</span>
          </div>
          <label className="opacity-control"><span>Opacity</span><input type="range" min="0.4" max="1" step="0.05" value={state.opacity}
            onChange={(event) => void window.overlay.setOpacity(Number(event.target.value))} /></label>
          <button className="phone-button" disabled={ocrBusy} onClick={() => void window.overlay.captureOcr()}>{ocrBusy ? 'Reading…' : 'OCR'}</button>
          <button className={`phone-button ${state.phoneEnabled ? 'active' : ''}`} onClick={() => void togglePhonePanel()} aria-label="Phone pairing">Phone</button>
        </div>
        <div className="shortcut-label">Shortcuts · overlay focused</div>
        {shortcuts && <div className="shortcut-hints">
          {([['Clicks', shortcuts.clickThrough], ['Voice', shortcuts.voice], ['OCR', shortcuts.ocr], ['Hide', shortcuts.hide], ['Quit', shortcuts.quit]] as const)
            .filter(([, key]) => key.trim()).map(([label, key]) => <span key={label}><kbd>{key.replace('Control', 'Ctrl')}</kbd><em>{label}</em></span>)}
        </div>}
        <div className="shortcut-help">Reopen Screen Helper from Start to restore clicks or show it.
          <button onClick={() => window.overlay.hide()}>Hide</button>
          <button onClick={() => window.overlay.quit()}>Quit</button>
        </div>
      </footer>
    </main>
  );
}

function formatTime(value: string): string {
  return new Date(value).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function compactCount(value: number | null): string {
  return value === null ? '—' : new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 }).format(value);
}

function quotaLabel(quota: ChatQuota | null): string {
  if (!quota) return 'API quota pending';
  if (quota.tokensRemaining === null && quota.requestsRemaining === null) return `${quota.provider} quota unavailable`;
  return `${quota.provider} · TPM ${compactCount(quota.tokensRemaining)}/${compactCount(quota.tokensLimit)} · RPD ${compactCount(quota.requestsRemaining)}/${compactCount(quota.requestsLimit)}`;
}

function quotaDescription(quota: ChatQuota | null): string {
  if (!quota) return 'Rate limits appear after the first chat request.';
  return `${quota.provider} · ${quota.model}\nTokens per minute: ${quota.tokensRemaining ?? '—'} of ${quota.tokensLimit ?? '—'} remaining; reset: ${quota.tokensReset ?? '—'}\nRequests per day: ${quota.requestsRemaining ?? '—'} of ${quota.requestsLimit ?? '—'} remaining; reset: ${quota.requestsReset ?? '—'}\nUpdated ${formatTime(quota.updatedAt)}`;
}

createRoot(document.getElementById('root')!).render(<React.StrictMode><App /></React.StrictMode>);
