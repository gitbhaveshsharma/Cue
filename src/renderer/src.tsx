import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import * as QRCode from 'qrcode';
import type { OverlayState, RemoteAction } from '../preload';
import type { ChatMessage, ChatQuota, VoiceNotice, VoiceState, VoiceTranscript, LiveCaptionLine, VoiceUiSettings } from '../shared/voiceProtocol';
import './style.css';
import { useVoiceCapture } from './voice/useVoiceCapture';
import { markdownToHtml } from '../shared/markdown';
import type { ShortcutBindings } from '../shared/settings';
import type { InterviewQaInfo } from '../shared/interviewQa';

type ChatFeedItem = { id: string; text: string; from: 'phone' | 'user' | 'assistant' | 'voice'; at: string; meetingContext?: ChatMessage['meetingContext'] };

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
  const [voiceSettings, setVoiceSettings] = useState<VoiceUiSettings>({ source: 'system', autoSend: false, askLastLines: 10, toggleHotkey: 'Control+Shift+F7', persistTranscripts: false, maxTranscriptLines: 500, autoSendOnStop: false, liveCaptions: { enabled: false, provider: 'sherpa-onnx' } });
  const [shortcuts, setShortcuts] = useState<ShortcutBindings | null>(null);
  const voiceSettingsRef = useRef(voiceSettings);
  voiceSettingsRef.current = voiceSettings;
  const [transcripts, setTranscripts] = useState<VoiceTranscript[]>([]);
  const [liveCaptions, setLiveCaptions] = useState<LiveCaptionLine[]>([]);
  const [notices, setNotices] = useState<VoiceNotice[]>([]);
  const [chatMessages, setChatMessages] = useState<ChatFeedItem[]>([]);
  const [chatQuota, setChatQuota] = useState<ChatQuota | null>(null);
  const [draft, setDraft] = useState('');
  const [ocrBusy, setOcrBusy] = useState(false);
  const [includeOcrTranscript, setIncludeOcrTranscript] = useState(false);
  const [confirmClearHistory, setConfirmClearHistory] = useState(false);
  const [ocrPreview, setOcrPreview] = useState<{ id: string; durationMs: number; truncated: boolean } | null>(null);
  const ocrPreviewRef = useRef(ocrPreview);
  ocrPreviewRef.current = ocrPreview;
  const [pairingUrl, setPairingUrl] = useState('');
  const [qrData, setQrData] = useState('');
  const [phoneError, setPhoneError] = useState('');
  const [phonePanelOpen, setPhonePanelOpen] = useState(false);
  const [settingsPanelOpen, setSettingsPanelOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<'providers' | 'voice' | 'keys' | 'context' | 'qa'>('providers');
  const [interviewQaInfo, setInterviewQaInfo] = useState<InterviewQaInfo>({ count: 0, reviewCount: 0, categories: [], sourceFiles: [], updatedAt: null });
  const [interviewQaBusy, setInterviewQaBusy] = useState(false);
  const [interviewQaMessage, setInterviewQaMessage] = useState('');
  const [llmProfiles, setLlmProfiles] = useState<Array<{ id: string; name: string; model: string; active: boolean }>>([]);
  const [sttProfiles, setSttProfiles] = useState<Array<{ id: string; name: string; model: string; active: boolean }>>([]);
  const [showAddLlmForm, setShowAddLlmForm] = useState(false);
  const [showAddSttForm, setShowAddSttForm] = useState(false);
  const [editingLlmProfile, setEditingLlmProfile] = useState<{ id: string; name: string; model: string; baseUrl: string; maxOutputTokens: number; notes: string } | null>(null);
  const [editingSttProfile, setEditingSttProfile] = useState<{ id: string; name: string; model: string; baseUrl: string; language: string; notes: string } | null>(null);
  const [selectedPreset, setSelectedPreset] = useState('');
  const [newProviderKey, setNewProviderKey] = useState('');
  const [providerError, setProviderError] = useState('');
  const [apiKeys, setApiKeys] = useState<Array<{ name: string; label: string; value: string }>>([]);
  const [editingKey, setEditingKey] = useState<{ name: string; label: string; value: string } | null>(null);
  const [keyInput, setKeyInput] = useState('');
  const [keyVerifying, setKeyVerifying] = useState(false);
  const [keyError, setKeyError] = useState('');
  const [confirmDisable, setConfirmDisable] = useState(false);
  const [activeTab, setActiveTab] = useState<'transcript' | 'chat'>('transcript');
  const [shortcutsExpanded, setShortcutsExpanded] = useState(false);
  
  // Context settings state (moved from separate panel to settings panel)
  const [contextEnabled, setContextEnabled] = useState(true);
  const [contextText, setContextText] = useState('');
  const [contextMinWords, setContextMinWords] = useState(20);
  const [contextMaxWords, setContextMaxWords] = useState(100);
  const [contextMaxChars, setContextMaxChars] = useState(800);
  const [contextPresets, setContextPresets] = useState<Array<{ id: string; name: string; text: string }>>([]);
  const [contextActivePresetId, setContextActivePresetId] = useState('');
  const [contextError, setContextError] = useState('');
  const [contextSaving, setContextSaving] = useState(false);
  const [contextPresetName, setContextPresetName] = useState('');
  const [contextShowPresetForm, setContextShowPresetForm] = useState(false);
  const [contextShowPrivacyNotice, setContextShowPrivacyNotice] = useState(false);
  
  // Live captions settings
  const [liveCaptionsEnabled, setLiveCaptionsEnabled] = useState(false);
  const [liveCaptionsProvider, setLiveCaptionsProvider] = useState<'sherpa-onnx' | 'assemblyai' | 'none'>('sherpa-onnx');
  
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
      if (event.type === 'voice:history-cleared') {
        setTranscripts([]);
        setLiveCaptions([]);
        setConfirmClearHistory(false);
      }
      if (event.type === 'voice:live-caption') {
        setLiveCaptions((current) => {
          const existing = current.findIndex((c) => c.id === event.payload.id);
          if (existing >= 0) {
            const updated = [...current];
            updated[existing] = event.payload;
            return updated;
          }
          return [...current, event.payload].slice(-20);
        });
      }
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
        setIncludeOcrTranscript(false);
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
          meetingContext: event.payload.meetingContext,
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
    void window.overlay.getVoiceSettings().then((settings) => {
      setVoiceSettings(settings);
      setLiveCaptionsEnabled(settings.liveCaptions.enabled);
      setLiveCaptionsProvider(settings.liveCaptions.provider);
    }).catch(() => undefined);
    void window.overlay.getChatQuota().then(setChatQuota).catch(() => undefined);
    return () => { unsubscribeState(); unsubscribeRemote(); unsubscribeApp(); };
  }, []);

  useEffect(() => {
    if (activeTab === 'transcript' && transcriptRef.current) transcriptRef.current.scrollTo({ top: transcriptRef.current.scrollHeight, behavior: 'smooth' });
  }, [transcripts.length, activeTab]);
  useEffect(() => {
    if (activeTab === 'transcript' && transcriptRef.current) transcriptRef.current.scrollTop = transcriptRef.current.scrollHeight;
  }, [liveCaptions, activeTab]);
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
      if (!ocrPreview || !await window.overlay.sendOcr(ocrPreview.id, text, includeOcrTranscript)) throw new Error('Preview unavailable');
      setOcrPreview(null);
      setIncludeOcrTranscript(false);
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

  async function toggleSettingsPanel(): Promise<void> {
    if (settingsPanelOpen) {
      setSettingsPanelOpen(false);
      setEditingKey(null);
      setKeyInput('');
      setKeyError('');
      setContextError('');
      setContextShowPresetForm(false);
      return;
    }
    try {
      const keys = await window.overlay.getApiKeys();
      setApiKeys(keys);
      
      // Load provider data
      const llmData = await window.overlay.getLlmProviders();
      setLlmProfiles(llmData.profiles);
      
      const sttData = await window.overlay.getSttProviders();
      setSttProfiles(sttData.profiles);
      
      // Load context settings
      const contextData = await window.overlay.getContext();
      setContextEnabled(contextData.enabled);
      setContextText(contextData.text);
      setContextMinWords(contextData.minWords);
      setContextMaxWords(contextData.maxWords);
      setContextMaxChars(contextData.maxChars);
      setContextPresets(contextData.presets);
      setContextActivePresetId(contextData.activePresetId);
      setContextShowPrivacyNotice(!contextData.dismissedPrivacyNotice);
      
      setSettingsPanelOpen(true);
    } catch (error) {
      const notice: VoiceNotice = { id: String(Date.now()), text: 'Could not load settings.', kind: 'error', dismissible: true };
      setNotices((current) => [...current, notice].slice(-4));
    }
  }

  async function refreshInterviewQaInfo(): Promise<void> {
    try {
      setInterviewQaInfo(await window.overlay.getInterviewQaInfo());
    } catch {
      setInterviewQaMessage('Could not load the interview Q&A bank.');
    }
  }

  async function importInterviewQa(): Promise<void> {
    setInterviewQaBusy(true);
    setInterviewQaMessage('Choose a JSON file to add or update interview answers.');
    try {
      const result = await window.overlay.importInterviewQa();
      if (!result.success) {
        if (result.error !== 'Import canceled.') setInterviewQaMessage(result.error || 'Could not import the JSON file.');
        return;
      }
      await refreshInterviewQaInfo();
      setInterviewQaMessage(`Imported ${result.added ?? 0} new and updated ${result.updated ?? 0} entries. ${result.total ?? 0} stored.`);
    } catch (error) {
      setInterviewQaMessage(error instanceof Error ? error.message : 'Could not import the JSON file.');
    } finally {
      setInterviewQaBusy(false);
    }
  }

  async function switchLlmProvider(profileId: string): Promise<void> {
    try {
      const result = await window.overlay.switchLlmProvider(profileId);
      if (result.success) {
        setLlmProfiles((current) => current.map((p) => ({ ...p, active: p.id === profileId })));
        const notice: VoiceNotice = { id: String(Date.now()), text: 'LLM provider switched', kind: 'info', dismissible: true };
        setNotices((current) => [...current, notice].slice(-4));
      } else {
        const notice: VoiceNotice = { id: String(Date.now()), text: result.error || 'Switch failed', kind: 'error', dismissible: true };
        setNotices((current) => [...current, notice].slice(-4));
      }
    } catch (error) {
      const notice: VoiceNotice = { id: String(Date.now()), text: 'Failed to switch LLM provider', kind: 'error', dismissible: true };
      setNotices((current) => [...current, notice].slice(-4));
    }
  }

  async function switchSttProvider(profileId: string): Promise<void> {
    try {
      const result = await window.overlay.switchSttProvider(profileId);
      if (result.success) {
        setSttProfiles((current) => current.map((p) => ({ ...p, active: p.id === profileId })));
        const notice: VoiceNotice = { id: String(Date.now()), text: 'STT provider switched', kind: 'info', dismissible: true };
        setNotices((current) => [...current, notice].slice(-4));
      } else {
        const notice: VoiceNotice = { id: String(Date.now()), text: result.error || 'Switch failed', kind: 'error', dismissible: true };
        setNotices((current) => [...current, notice].slice(-4));
      }
    } catch (error) {
      const notice: VoiceNotice = { id: String(Date.now()), text: 'Failed to switch STT provider', kind: 'error', dismissible: true };
      setNotices((current) => [...current, notice].slice(-4));
    }
  }

  function startEditKey(key: typeof apiKeys[0]): void {
    setEditingKey(key);
    setKeyInput('');
    setKeyError('');
  }

  async function saveKey(): Promise<void> {
    if (!editingKey || !keyInput.trim()) return;
    setKeyVerifying(true);
    setKeyError('');
    
    try {
      const verifyResult = await window.overlay.verifyApiKey(editingKey.name, keyInput.trim());
      if (!verifyResult.valid) {
        setKeyError(verifyResult.error || 'Invalid API key');
        setKeyVerifying(false);
        return;
      }
      
      const saveResult = await window.overlay.saveApiKey(editingKey.name, keyInput.trim());
      if (!saveResult.success) {
        setKeyError(saveResult.error || 'Failed to save key');
        setKeyVerifying(false);
        return;
      }
      
      const keys = await window.overlay.getApiKeys();
      setApiKeys(keys);
      setEditingKey(null);
      setKeyInput('');
      setKeyError('');
    } catch (error) {
      setKeyError(error instanceof Error ? error.message : 'Save failed');
    } finally {
      setKeyVerifying(false);
    }
  }

  // Context functions
  function countContextWords(text: string): number {
    if (!text || !text.trim()) return 0;
    const tokens = text.trim().split(/\s+/);
    return tokens.filter((token) => /[a-zA-Z0-9]/.test(token)).length;
  }

  async function saveContextText(): Promise<void> {
    setContextSaving(true);
    setContextError('');
    
    try {
      const result = await window.overlay.saveContext(contextText);
      if (!result.success) {
        setContextError(result.error || 'Save failed');
        setContextSaving(false);
        return;
      }
      
      setContextActivePresetId('');
      setContextError('');
    } catch (error) {
      setContextError(error instanceof Error ? error.message : 'Save failed');
    } finally {
      setContextSaving(false);
    }
  }

  async function toggleContextEnabled(enabled: boolean): Promise<void> {
    try {
      const result = await window.overlay.setContextEnabled(enabled);
      if (result.success) {
        setContextEnabled(enabled);
        if (enabled && contextText.trim().length > 0 && !contextShowPrivacyNotice) {
          const data = await window.overlay.getContext();
          setContextShowPrivacyNotice(!data.dismissedPrivacyNotice);
        }
      } else {
        const notice: VoiceNotice = { id: String(Date.now()), text: result.error || 'Failed to toggle context', kind: 'error', dismissible: true };
        setNotices((current) => [...current, notice].slice(-4));
      }
    } catch (error) {
      const notice: VoiceNotice = { id: String(Date.now()), text: 'Failed to toggle context', kind: 'error', dismissible: true };
      setNotices((current) => [...current, notice].slice(-4));
    }
  }

  async function dismissContextPrivacyNotice(): Promise<void> {
    try {
      await window.overlay.dismissContextPrivacyNotice();
      setContextShowPrivacyNotice(false);
    } catch {
      // Ignore error
    }
  }

  async function saveContextAsPreset(): Promise<void> {
    const trimmedName = contextPresetName.trim();
    if (!trimmedName || !contextText.trim()) return;
    
    setContextError('');
    try {
      const result = await window.overlay.saveContextPreset(trimmedName, contextText);
      if (!result.success) {
        setContextError(result.error || 'Failed to save preset');
        return;
      }
      
      const data = await window.overlay.getContext();
      setContextPresets(data.presets);
      setContextShowPresetForm(false);
      setContextPresetName('');
      setContextActivePresetId(result.id || '');
    } catch (error) {
      setContextError(error instanceof Error ? error.message : 'Save failed');
    }
  }

  async function loadContextPreset(id: string): Promise<void> {
    try {
      const result = await window.overlay.loadContextPreset(id);
      if (!result.success) {
        setContextError(result.error || 'Failed to load preset');
        return;
      }
      
      setContextText(result.text || '');
      setContextActivePresetId(id);
      setContextError('');
    } catch (error) {
      setContextError(error instanceof Error ? error.message : 'Load failed');
    }
  }

  async function deleteContextPreset(id: string): Promise<void> {
    try {
      const result = await window.overlay.deleteContextPreset(id);
      if (!result.success) {
        setContextError(result.error || 'Failed to delete preset');
        return;
      }
      
      const data = await window.overlay.getContext();
      setContextPresets(data.presets);
      if (contextActivePresetId === id) {
        setContextActivePresetId('');
      }
    } catch (error) {
      setContextError(error instanceof Error ? error.message : 'Delete failed');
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
      // With focusable:false, we need to use a different approach
      // Create a temporary textarea, select it, and use execCommand
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      
      const success = document.execCommand('copy');
      document.body.removeChild(textarea);
      
      if (success) {
        setCopyStatus('Copied');
        window.setTimeout(() => setCopyStatus(''), 1500);
      } else {
        // Fallback to clipboard API
        await navigator.clipboard.writeText(text);
        setCopyStatus('Copied');
        window.setTimeout(() => setCopyStatus(''), 1500);
      }
    } catch {
      setCopyStatus('Copy failed - click to focus first');
      window.setTimeout(() => setCopyStatus(''), 2500);
    }
  }

  function dismissNotice(notice: VoiceNotice): void {
    setNotices((current) => current.filter((item) => item.id !== notice.id));
    if (notice.kind === 'consent') void window.overlay.dismissConsentReminder();
  }

  async function addLlmProvider(): Promise<void> {
    if (!selectedPreset) return;
    
    // Ollama doesn't require an API key
    const apiKey = selectedPreset === 'ollama' ? '' : newProviderKey.trim();
    if (selectedPreset !== 'ollama' && !apiKey) {
      setProviderError('API key is required for this provider');
      return;
    }
    
    setProviderError('');
    
    try {
      const result = await window.overlay.addLlmProvider(selectedPreset, apiKey);
      if (!result.success) {
        setProviderError(result.error || 'Failed to add provider');
        return;
      }
      
      // Refresh provider list
      const llmData = await window.overlay.getLlmProviders();
      setLlmProfiles(llmData.profiles);
      
      // Reset form
      setShowAddLlmForm(false);
      setSelectedPreset('');
      setNewProviderKey('');
      setProviderError('');
      
      // Show success notice
      const notice: VoiceNotice = { id: String(Date.now()), text: 'LLM provider added successfully', kind: 'info', dismissible: true };
      setNotices((current) => [...current, notice].slice(-4));
    } catch (error) {
      setProviderError(error instanceof Error ? error.message : 'Failed to add provider');
    }
  }

  async function addSttProvider(): Promise<void> {
    const apiKey = newProviderKey.trim();
    if (!selectedPreset || !apiKey) {
      setProviderError('Both preset and API key are required');
      return;
    }
    
    setProviderError('');
    
    try {
      const result = await window.overlay.addSttProvider(selectedPreset, apiKey);
      if (!result.success) {
        setProviderError(result.error || 'Failed to add provider');
        return;
      }
      
      // Refresh provider list
      const sttData = await window.overlay.getSttProviders();
      setSttProfiles(sttData.profiles);
      
      // Reset form
      setShowAddSttForm(false);
      setSelectedPreset('');
      setNewProviderKey('');
      setProviderError('');
      
      // Show success notice
      const notice: VoiceNotice = { id: String(Date.now()), text: 'STT provider added successfully', kind: 'info', dismissible: true };
      setNotices((current) => [...current, notice].slice(-4));
    } catch (error) {
      setProviderError(error instanceof Error ? error.message : 'Failed to add provider');
    }
  }

  async function deleteLlmProvider(profileId: string): Promise<void> {
    if (!confirm('Are you sure you want to delete this provider?')) return;
    
    try {
      const result = await window.overlay.deleteLlmProvider(profileId);
      if (!result.success) {
        const errorMsg = result.error || 'Delete failed';
        console.error('Delete LLM provider failed:', errorMsg);
        const notice: VoiceNotice = { id: String(Date.now()), text: errorMsg, kind: 'error', dismissible: true };
        setNotices((current) => [...current, notice].slice(-4));
        return;
      }
      
      // Refresh provider list
      const llmData = await window.overlay.getLlmProviders();
      setLlmProfiles(llmData.profiles);
      
      const notice: VoiceNotice = { id: String(Date.now()), text: 'Provider deleted', kind: 'info', dismissible: true };
      setNotices((current) => [...current, notice].slice(-4));
    } catch (error) {
      console.error('Delete LLM provider exception:', error);
      const notice: VoiceNotice = { id: String(Date.now()), text: `Failed to delete provider: ${error instanceof Error ? error.message : String(error)}`, kind: 'error', dismissible: true };
      setNotices((current) => [...current, notice].slice(-4));
    }
  }

  async function deleteSttProvider(profileId: string): Promise<void> {
    if (!confirm('Are you sure you want to delete this provider?')) return;
    
    try {
      const result = await window.overlay.deleteSttProvider(profileId);
      if (!result.success) {
        const errorMsg = result.error || 'Delete failed';
        console.error('Delete STT provider failed:', errorMsg);
        const notice: VoiceNotice = { id: String(Date.now()), text: errorMsg, kind: 'error', dismissible: true };
        setNotices((current) => [...current, notice].slice(-4));
        return;
      }
      
      // Refresh provider list
      const sttData = await window.overlay.getSttProviders();
      setSttProfiles(sttData.profiles);
      
      const notice: VoiceNotice = { id: String(Date.now()), text: 'Provider deleted', kind: 'info', dismissible: true };
      setNotices((current) => [...current, notice].slice(-4));
    } catch (error) {
      console.error('Delete STT provider exception:', error);
      const notice: VoiceNotice = { id: String(Date.now()), text: `Failed to delete provider: ${error instanceof Error ? error.message : String(error)}`, kind: 'error', dismissible: true };
      setNotices((current) => [...current, notice].slice(-4));
    }
  }

  function startEditLlmProvider(profile: typeof llmProfiles[0]): void {
    setEditingLlmProfile({
      id: profile.id,
      name: profile.name,
      model: profile.model,
      baseUrl: '',
      maxOutputTokens: 4096,
      notes: '',
    });
    setNewProviderKey('');
    setProviderError('');
  }

  function startEditSttProvider(profile: typeof sttProfiles[0]): void {
    setEditingSttProfile({
      id: profile.id,
      name: profile.name,
      model: profile.model,
      baseUrl: '',
      language: '',
      notes: '',
    });
    setNewProviderKey('');
    setProviderError('');
  }

  async function saveEditLlmProvider(): Promise<void> {
    if (!editingLlmProfile) return;
    
    const updates: Record<string, unknown> = {
      name: editingLlmProfile.name,
      model: editingLlmProfile.model,
    };
    
    if (editingLlmProfile.baseUrl) updates.baseUrl = editingLlmProfile.baseUrl;
    if (editingLlmProfile.maxOutputTokens) updates.maxOutputTokens = editingLlmProfile.maxOutputTokens;
    if (editingLlmProfile.notes) updates.notes = editingLlmProfile.notes;
    if (newProviderKey.trim()) updates.apiKey = newProviderKey.trim();
    
    try {
      const result = await window.overlay.editLlmProvider(editingLlmProfile.id, updates);
      if (!result.success) {
        setProviderError(result.error || 'Failed to edit provider');
        return;
      }
      
      // Refresh provider list
      const llmData = await window.overlay.getLlmProviders();
      setLlmProfiles(llmData.profiles);
      
      // Reset form
      setEditingLlmProfile(null);
      setNewProviderKey('');
      setProviderError('');
      
      const notice: VoiceNotice = { id: String(Date.now()), text: 'Provider updated', kind: 'info', dismissible: true };
      setNotices((current) => [...current, notice].slice(-4));
    } catch (error) {
      setProviderError(error instanceof Error ? error.message : 'Failed to edit provider');
    }
  }

  async function saveEditSttProvider(): Promise<void> {
    if (!editingSttProfile) return;
    
    const updates: Record<string, unknown> = {
      name: editingSttProfile.name,
      model: editingSttProfile.model,
    };
    
    if (editingSttProfile.baseUrl) updates.baseUrl = editingSttProfile.baseUrl;
    if (editingSttProfile.language) updates.language = editingSttProfile.language;
    if (editingSttProfile.notes) updates.notes = editingSttProfile.notes;
    if (newProviderKey.trim()) updates.apiKey = newProviderKey.trim();
    
    try {
      const result = await window.overlay.editSttProvider(editingSttProfile.id, updates);
      if (!result.success) {
        setProviderError(result.error || 'Failed to edit provider');
        return;
      }
      
      // Refresh provider list
      const sttData = await window.overlay.getSttProviders();
      setSttProfiles(sttData.profiles);
      
      // Reset form
      setEditingSttProfile(null);
      setNewProviderKey('');
      setProviderError('');
      
      const notice: VoiceNotice = { id: String(Date.now()), text: 'Provider updated', kind: 'info', dismissible: true };
      setNotices((current) => [...current, notice].slice(-4));
    } catch (error) {
      setProviderError(error instanceof Error ? error.message : 'Failed to edit provider');
    }
  }

  return (
    <main className={`panel ${state.clickThrough ? 'click-through' : ''}`}>
      <header className="header">
        <svg className="brand-mark" viewBox="0 0 256 256" width="30" height="30" fill="none" aria-label="Cue fox mascot">
          <defs>
            <radialGradient id="fur-main" cx="44%" cy="28%" r="72%">
              <stop offset="0%" stopColor="#4DFF9F"/>
              <stop offset="48%" stopColor="#22C973"/>
              <stop offset="100%" stopColor="#118248"/>
            </radialGradient>
            <radialGradient id="fur-body" cx="45%" cy="25%" r="75%">
              <stop offset="0%" stopColor="#3FE88E"/>
              <stop offset="55%" stopColor="#1DB566"/>
              <stop offset="100%" stopColor="#0E6F3D"/>
            </radialGradient>
            <radialGradient id="cream-soft" cx="50%" cy="32%" r="72%">
              <stop offset="0%" stopColor="#FFFFFF"/>
              <stop offset="68%" stopColor="#ECF4EF"/>
              <stop offset="100%" stopColor="#C6D6CE"/>
            </radialGradient>
            <linearGradient id="ear-inner" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#E7F2EC"/>
              <stop offset="100%" stopColor="#B9CCC2"/>
            </linearGradient>
            <linearGradient id="hp-shell" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#2C3D36"/>
              <stop offset="50%" stopColor="#101815"/>
              <stop offset="100%" stopColor="#050807"/>
            </linearGradient>
            <radialGradient id="eye-warm" cx="45%" cy="55%" r="55%">
              <stop offset="0%" stopColor="#52260F"/>
              <stop offset="58%" stopColor="#1E0E06"/>
              <stop offset="100%" stopColor="#080504"/>
            </radialGradient>
            <radialGradient id="floor-shadow" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#22FF88" stopOpacity="0.28"/>
              <stop offset="100%" stopColor="#22FF88" stopOpacity="0"/>
            </radialGradient>
            <filter id="neon-glow" x="-60%" y="-60%" width="220%" height="220%">
              <feGaussianBlur stdDeviation="2.6" result="blur"/>
              <feMerge>
                <feMergeNode in="blur"/>
                <feMergeNode in="SourceGraphic"/>
              </feMerge>
            </filter>
          </defs>
          <ellipse cx="128" cy="222" rx="72" ry="12" fill="url(#floor-shadow)"/>
          <g>
            <path d="M150 202 C176 218 214 206 213 176 C212 162 204 150 198 152 C188 155 170 166 154 176 Z" fill="url(#fur-body)"/>
            <path d="M198 152 C189 155 179 160 172 166 C177 166 181 171 183 173 C188 170 194 173 196 177 C200 175 206 180 208 186 C211 182 213 178 213 173 C212 161 205 150 198 152 Z" fill="url(#cream-soft)"/>
          </g>
          <path d="M74 96 C74 52 182 52 182 96" stroke="#18231F" strokeWidth="11" strokeLinecap="round"/>
          <path d="M80 90 C84 55 172 55 176 90" stroke="#354A42" strokeWidth="2.5" strokeLinecap="round" opacity="0.7"/>
          <path d="M98 164 C84 182 78 212 96 220 C112 226 144 226 160 220 C178 212 172 182 158 164 Z" fill="url(#fur-body)"/>
          <ellipse cx="128" cy="200" rx="22" ry="20" fill="url(#cream-soft)"/>
          <path d="M111 163 C111 174 118 180 122 174 C124 184 132 184 134 174 C138 180 145 174 145 163 Z" fill="url(#cream-soft)"/>
          <path d="M96 172 C88 184 92 200 112 200 C119 200 122 192 117 187 C110 181 106 175 104 169 Z" fill="url(#fur-main)"/>
          <path d="M160 172 C168 184 164 200 144 200 C137 200 134 192 139 187 C146 181 150 175 152 169 Z" fill="url(#fur-main)"/>
          <ellipse cx="107" cy="218" rx="13" ry="7.5" fill="url(#fur-main)"/>
          <ellipse cx="149" cy="218" rx="13" ry="7.5" fill="url(#fur-main)"/>
          <path d="M68 96 C54 68 54 34 68 32 C84 30 108 56 114 78 Z" fill="url(#fur-main)"/>
          <path d="M72 86 C64 68 65 46 73 45 C82 44 98 62 103 78 Z" fill="url(#ear-inner)"/>
          <path d="M82 69 C76 68 74 74 79 77 C74 79 76 85 83 84 Z" fill="url(#cream-soft)"/>
          <path d="M188 96 C202 68 202 34 188 32 C172 30 148 56 142 78 Z" fill="url(#fur-main)"/>
          <path d="M184 86 C192 68 191 46 183 45 C174 44 158 62 153 78 Z" fill="url(#ear-inner)"/>
          <path d="M174 69 C180 68 182 74 177 77 C182 79 180 85 173 84 Z" fill="url(#cream-soft)"/>
          <path d="M128 64 C166 64 190 88 192 114 C194 120 202 126 196 132 C202 138 194 148 178 156 C160 166 142 169 128 169 C114 169 96 166 78 156 C62 148 54 138 60 132 C54 126 62 120 64 114 C66 88 90 64 128 64 Z" fill="url(#fur-main)"/>
          <path d="M62 134 C58 140 66 149 80 156 C98 165 114 169 128 169 C142 169 158 165 176 156 C190 149 198 140 194 134 C180 126 164 126 150 134 C142 139 135 137 128 134 C121 137 114 139 106 134 C92 126 76 126 62 134 Z" fill="url(#cream-soft)"/>
          <ellipse cx="66" cy="103" rx="10" ry="18" transform="rotate(14 66 103)" fill="#183326"/>
          <ellipse cx="60" cy="104" rx="9" ry="16" transform="rotate(14 60 104)" fill="url(#hp-shell)"/>
          <ellipse cx="190" cy="103" rx="10" ry="18" transform="rotate(-14 190 103)" fill="#183326"/>
          <ellipse cx="196" cy="104" rx="9" ry="16" transform="rotate(-14 196 104)" fill="url(#hp-shell)"/>
          <rect x="195" y="97" width="3.6" height="12" rx="1.8" transform="rotate(-14 196.8 103)" fill="#22FF88" filter="url(#neon-glow)"/>
          <ellipse cx="101" cy="123" rx="10.5" ry="11" fill="url(#eye-warm)"/>
          <circle cx="104.5" cy="118.5" r="3.4" fill="#FFFFFF"/>
          <circle cx="97.5" cy="126.5" r="1.4" fill="#D5FFEA" opacity="0.55"/>
          <ellipse cx="155" cy="123" rx="10.5" ry="11" fill="url(#eye-warm)"/>
          <circle cx="158.5" cy="118.5" r="3.4" fill="#FFFFFF"/>
          <circle cx="151.5" cy="126.5" r="1.4" fill="#D5FFEA" opacity="0.55"/>
          <ellipse cx="128" cy="136.5" rx="7.2" ry="4.8" fill="#0B1310"/>
          <ellipse cx="126" cy="135" rx="2.4" ry="1.1" fill="#4E665B" opacity="0.65"/>
          <path d="M117 146.5 C121 151.5 125.5 151 128 145.5 C130.5 151 135 151.5 139 146.5" stroke="#0D1914" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"/>
        </svg>
        <div className="brand-copy">
          <strong>Cue</strong>
          <span>
            {voiceState.state === 'listening' ? 'Listening' : voiceState.state === 'finishing' ? 'Finishing...' : 'Ready'}
            {voiceState.state === 'listening' && voiceState.speaking && ' · speaking'}
             · Screen Helper
          </span>
          <span className="quota-indicator" title={quotaDescription(chatQuota)}>{quotaLabel(chatQuota)}</span>
        </div>
        <div className="header-toggle" title={`${state.protectionStatus}. Capture protection does not hide the overlay locally.`}>
          {contextEnabled && contextText.trim().length > 0 && <span className="context-indicator" title="Session context is active">Context on</span>}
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
        {liveCaptions.length > 0 && (
          <div className="live-captions-container" aria-label="Live captions">
            <div className="live-captions-heading"><span className="live-indicator">●</span> Live captions</div>
            {liveCaptions.slice(-3).map((caption) => (
              <article key={caption.id} className={`live-caption ${caption.partial ? 'partial' : 'final'}`}>
                <strong className="live-caption-speaker">{caption.speakerLabel ? (caption.speakerLabel === 'PENDING' ? 'Speaker pending' : `Speaker ${caption.speakerLabel}`) : 'Speaker'}</strong>
                <p>{caption.text}</p>
              </article>
            ))}
          </div>
        )}
      </section> : <section className="chat-feed" ref={chatRef} aria-label="Chat messages">
        {chatMessages.length === 0 ? <div className="empty-state"><span className="empty-dot" /><p>Ask about the meeting or send a message.</p></div> : chatMessages.map((message) => (
          <article key={message.id} id={'chat-' + message.id} className={`message from-${message.from}`}>
            <div className="message-meta"><span>{message.from === 'assistant' ? 'AI' : message.from === 'phone' ? 'PHONE' : message.from === 'voice' ? 'VOICE' : 'YOU'}</span><time>{formatTime(message.at)}</time></div>
              {message.from === 'assistant'
                ? <div className="bubble markdown" dangerouslySetInnerHTML={{ __html: markdownToHtml(message.text) }} />
                : <div className="bubble">{message.text}
                  {message.meetingContext && <details className="meeting-context">
                    <summary>{message.meetingContext.lines.length ? `OCR + transcript · ${message.meetingContext.lines.length} lines` : 'OCR only · no recent transcript available'}</summary>
                    {message.meetingContext.lines.map((line, index) => <p key={index}><strong>{line.speaker}</strong> {line.text}</p>)}
                  </details>}
                </div>}
          </article>
        ))}
      </section>}

      {activeTab === 'transcript' ? <div className="transcript-actions">
        <button disabled={transcripts.length === 0 && liveCaptions.length === 0} onClick={() => void window.overlay.askAboutRecentVoice()}>Ask AI about recent lines</button>
        <button disabled={transcripts.length === 0} onClick={() => void copyTranscripts()}>{copyStatus || 'Copy'}</button>
        {confirmClearHistory ? <>
          <button onClick={() => void window.overlay.clearVoiceHistory().catch(() => setConfirmClearHistory(false))}>Confirm clear</button>
          <button onClick={() => setConfirmClearHistory(false)}>Cancel</button>
        </> : <button disabled={transcripts.length === 0 && liveCaptions.length === 0} onClick={() => setConfirmClearHistory(true)}>Clear history</button>}
      </div> : <>
      {ocrPreview && <section className="ocr-preview" aria-label="Captured text">
        <div className="ocr-preview-heading"><strong>Captured text</strong><span>{(ocrPreview.durationMs / 1000).toFixed(1)}s{ocrPreview.truncated ? ' · shortened' : ''}</span></div>
        <textarea value={draft} onChange={(event) => setDraft(event.target.value)} aria-label="Edit captured text" />
        <label><input type="checkbox" checked={includeOcrTranscript} onChange={(event) => setIncludeOcrTranscript(event.target.checked)} /> Include recent transcript</label>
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

      {settingsPanelOpen && <aside className="phone-popover settings-panel">
        <div className="popover-heading">
          <strong>Settings</strong>
          <button onClick={() => setSettingsPanelOpen(false)} aria-label="Close settings">×</button>
        </div>
        
        <nav className="settings-tabs">
          <button className={settingsTab === 'providers' ? 'active' : ''} onClick={() => setSettingsTab('providers')}>Providers</button>
          <button className={settingsTab === 'voice' ? 'active' : ''} onClick={() => setSettingsTab('voice')}>Voice</button>
          <button className={settingsTab === 'keys' ? 'active' : ''} onClick={() => setSettingsTab('keys')}>API Keys</button>
          <button className={settingsTab === 'context' ? 'active' : ''} onClick={() => setSettingsTab('context')}>Context</button>
          <button className={settingsTab === 'qa' ? 'active' : ''} onClick={() => { setSettingsTab('qa'); void refreshInterviewQaInfo(); }}>Q&A</button>
        </nav>
        
        {settingsTab === 'voice' && (<div className="voice-settings">
          <div className="voice-section">
            <h3>Live Captions (Real-Time Streaming)</h3>
            <div className="voice-controls">
              <label className="voice-toggle">
                <input type="checkbox" checked={liveCaptionsEnabled} onChange={(e) => setLiveCaptionsEnabled(e.target.checked)} />
                <span>Enable live captions</span>
              </label>
            </div>
            
            <div className="voice-provider-select">
              <label>Streaming Provider:</label>
              <select value={liveCaptionsProvider} onChange={(e) => setLiveCaptionsProvider(e.target.value as 'sherpa-onnx' | 'assemblyai' | 'none')} disabled={!liveCaptionsEnabled}>
                <option value="sherpa-onnx">Sherpa-ONNX (Offline)</option>
                <option value="assemblyai">AssemblyAI (Cloud)</option>
                <option value="none">None</option>
              </select>
            </div>
            
            <div className="provider-note">
              <strong>Sherpa-ONNX (Offline):</strong> 100% local streaming transcription. Models auto-download on first use (~60MB). No API key needed. Full privacy.
            </div>
            
            <div className="provider-note">
              <strong>AssemblyAI (Cloud):</strong> Live captions include speaker labels such as Speaker A and Speaker B. Requires <code>ASSEMBLYAI_API_KEY</code> in API Keys tab.
            </div>
            
            <div className="provider-note">
              <strong>How it works:</strong> Live captions appear instantly while speaking (green pulsing indicator). When you pause, the accurate batch transcription replaces the live caption. This gives immediate feedback while maintaining high accuracy.
            </div>
            
            <div className="voice-actions">
              <button onClick={async () => {
                const result = await window.overlay.saveLiveCaptionSettings(liveCaptionsEnabled, liveCaptionsProvider);
                if (!result.success) {
                  setNotices((current) => [...current, { id: String(Date.now()), text: result.error || 'Could not save live caption settings.', kind: 'error' as const, dismissible: true }].slice(-4));
                  return;
                }
                setNotices((current) => [...current, { id: String(Date.now()), text: 'Live caption settings saved and applied.', kind: 'info' as const, dismissible: true }].slice(-4));
              }}>
                Save Settings
              </button>
            </div>
          </div>
        </div>)}
        
        {settingsTab === 'providers' && (<div className="providers-settings">
          <div className="provider-section">
            <h3>LLM Provider</h3>
            {llmProfiles.length === 0 ? (
              <p className="provider-info">No LLM profiles configured.</p>
            ) : (
              <div className="provider-list">
                {llmProfiles.map((profile) => (
                  <div key={profile.id} className={`provider-item ${profile.active ? 'active' : ''}`}>
                    <div className="provider-info-row">
                      <strong>{profile.name}</strong>
                      <span className="provider-model">{profile.model}</span>
                    </div>
                    <div className="provider-actions">
                      {profile.active ? (
                        <span className="provider-badge">Active</span>
                      ) : (
                        <button onClick={() => void switchLlmProvider(profile.id)}>Switch</button>
                      )}
                      <button onClick={() => startEditLlmProvider(profile)} className="provider-edit-btn">Edit</button>
                      {!profile.active && <button onClick={() => void deleteLlmProvider(profile.id)} className="provider-delete-btn">Delete</button>}
                    </div>
                  </div>
                ))}
              </div>
            )}
            
            {editingLlmProfile && (
              <div className="add-provider-form">
                <h4>Edit Provider</h4>
                <label>Name</label>
                <input type="text" value={editingLlmProfile.name} onChange={(e) => setEditingLlmProfile({ ...editingLlmProfile, name: e.target.value })} />
                
                <label>Model</label>
                <input type="text" value={editingLlmProfile.model} onChange={(e) => setEditingLlmProfile({ ...editingLlmProfile, model: e.target.value })} />
                
                <label>Base URL (optional)</label>
                <input type="text" value={editingLlmProfile.baseUrl} onChange={(e) => setEditingLlmProfile({ ...editingLlmProfile, baseUrl: e.target.value })} placeholder="Leave empty to keep current" />
                
                <label>Max Output Tokens (optional)</label>
                <input type="number" value={editingLlmProfile.maxOutputTokens || ''} onChange={(e) => setEditingLlmProfile({ ...editingLlmProfile, maxOutputTokens: parseInt(e.target.value) || 0 })} placeholder="Leave 0 to keep current" />
                
                <label>API Key (optional)</label>
                <input type="password" value={newProviderKey} onChange={(e) => setNewProviderKey(e.target.value)} placeholder="Leave empty to keep current key" />
                
                {providerError && <p className="error-text">{providerError}</p>}
                
                <div className="provider-form-actions">
                  <button onClick={() => { setEditingLlmProfile(null); setNewProviderKey(''); setProviderError(''); }}>Cancel</button>
                  <button onClick={() => void saveEditLlmProvider()}>Save Changes</button>
                </div>
              </div>
            )}
            
            {!showAddLlmForm && !editingLlmProfile && (
              <button className="add-provider-btn" onClick={() => { setShowAddLlmForm(true); setProviderError(''); }}>+ Add LLM Provider</button>
            )}
            
            {showAddLlmForm && (
              <div className="add-provider-form">
                <label>Select Preset</label>
                <select value={selectedPreset} onChange={(e) => setSelectedPreset(e.target.value)}>
                  <option value="">Choose a provider...</option>
                  <option value="groq">Groq (OSS models, free tier)</option>
                  <option value="gemini">Google Gemini Flash</option>
                  <option value="deepseek">DeepSeek</option>
                  <option value="cerebras">Cerebras</option>
                  <option value="openrouter">OpenRouter</option>
                  <option value="anthropic">Anthropic Claude</option>
                  <option value="ollama">Local Ollama (no key needed)</option>
                </select>
                
                {selectedPreset && selectedPreset !== 'ollama' && (
                  <div className="provider-key-input">
                    <label>API Key</label>
                    <input type="password" value={newProviderKey} onChange={(e) => setNewProviderKey(e.target.value)} placeholder="Enter API key" />
                  </div>
                )}
                
                {providerError && <p className="error-text">{providerError}</p>}
                
                <div className="provider-form-actions">
                  <button onClick={() => { setShowAddLlmForm(false); setSelectedPreset(''); setNewProviderKey(''); setProviderError(''); }}>Cancel</button>
                  <button onClick={() => void addLlmProvider()} disabled={!selectedPreset || (selectedPreset !== 'ollama' && !newProviderKey.trim())}>Add Provider</button>
                </div>
                
                <p className="provider-form-note">Note: This will edit your settings.json file. Manual editing gives you full control over all provider options.</p>
              </div>
            )}
          </div>
          
          <div className="provider-section">
            <h3>STT Provider</h3>
            {sttProfiles.length === 0 ? (
              <p className="provider-info">No STT profiles configured.</p>
            ) : (
              <div className="provider-list">
                {sttProfiles.map((profile) => (
                  <div key={profile.id} className={`provider-item ${profile.active ? 'active' : ''}`}>
                    <div className="provider-info-row">
                      <strong>{profile.name}</strong>
                      <span className="provider-model">{profile.model}</span>
                    </div>
                    <div className="provider-actions">
                      {profile.active ? (
                        <span className="provider-badge">Active</span>
                      ) : (
                        <button onClick={() => void switchSttProvider(profile.id)}>Switch</button>
                      )}
                      <button onClick={() => startEditSttProvider(profile)} className="provider-edit-btn">Edit</button>
                      {!profile.active && <button onClick={() => void deleteSttProvider(profile.id)} className="provider-delete-btn">Delete</button>}
                    </div>
                  </div>
                ))}
              </div>
            )}
            
            {editingSttProfile && (
              <div className="add-provider-form">
                <h4>Edit Provider</h4>
                <label>Name</label>
                <input type="text" value={editingSttProfile.name} onChange={(e) => setEditingSttProfile({ ...editingSttProfile, name: e.target.value })} />
                
                <label>Model</label>
                <input type="text" value={editingSttProfile.model} onChange={(e) => setEditingSttProfile({ ...editingSttProfile, model: e.target.value })} />
                
                <label>Base URL (optional)</label>
                <input type="text" value={editingSttProfile.baseUrl} onChange={(e) => setEditingSttProfile({ ...editingSttProfile, baseUrl: e.target.value })} placeholder="Leave empty to keep current" />
                
                <label>API Key (optional)</label>
                <input type="password" value={newProviderKey} onChange={(e) => setNewProviderKey(e.target.value)} placeholder="Leave empty to keep current key" />
                
                {providerError && <p className="error-text">{providerError}</p>}
                
                <div className="provider-form-actions">
                  <button onClick={() => { setEditingSttProfile(null); setNewProviderKey(''); setProviderError(''); }}>Cancel</button>
                  <button onClick={() => void saveEditSttProvider()}>Save Changes</button>
                </div>
              </div>
            )}
            
            {!showAddSttForm && !editingSttProfile && (
              <button className="add-provider-btn" onClick={() => { setShowAddSttForm(true); setProviderError(''); }}>+ Add STT Provider</button>
            )}
            
            {showAddSttForm && (
              <div className="add-provider-form">
                <label>Select Preset</label>
                <select value={selectedPreset} onChange={(e) => setSelectedPreset(e.target.value)}>
                  <option value="">Choose a provider...</option>
                  <option value="elevenlabs">ElevenLabs Scribe</option>
                  <option value="groq-whisper">Groq Whisper</option>
                  <option value="assemblyai">AssemblyAI</option>
                </select>
                
                {selectedPreset && (
                  <div className="provider-key-input">
                    <label>API Key</label>
                    <input type="password" value={newProviderKey} onChange={(e) => setNewProviderKey(e.target.value)} placeholder="Enter API key" />
                  </div>
                )}
                
                {providerError && <p className="error-text">{providerError}</p>}
                
                <div className="provider-form-actions">
                  <button onClick={() => { setShowAddSttForm(false); setSelectedPreset(''); setNewProviderKey(''); setProviderError(''); }}>Cancel</button>
                  <button onClick={() => void addSttProvider()} disabled={!selectedPreset || !newProviderKey.trim()}>Add Provider</button>
                </div>
                
                <p className="provider-form-note">Note: This will edit your settings.json file.</p>
              </div>
            )}
          </div>
          
          <div className="provider-help">
            <h4>Quick Start</h4>
            <p>Click "+ Add Provider" above to add from presets. For manual configuration, edit <code>settings.json</code> in app data folder.</p>
            <p><strong>Coming soon:</strong> Full provider management (add, edit, delete) from this UI.</p>
          </div>
        </div>)}
        
        {settingsTab === 'keys' && (<>
          {editingKey ? (
            <div className="key-edit">
              <label><strong>{editingKey.label}</strong></label>
              <input type="password" value={keyInput} onChange={(e) => setKeyInput(e.target.value)} placeholder="Enter API key" autoFocus />
              {keyError && <p className="error-text">{keyError}</p>}
              <div className="key-actions">
                <button onClick={() => { setEditingKey(null); setKeyInput(''); setKeyError(''); }}>Cancel</button>
                <button onClick={() => void saveKey()} disabled={!keyInput.trim() || keyVerifying}>
                  {keyVerifying ? 'Verifying...' : 'Save'}
                </button>
              </div>
            </div>
          ) : (
            <div className="key-list">
              {apiKeys.map((key) => (
                <div key={key.name} className="key-item">
                  <div className="key-info">
                    <strong>{key.label}</strong>
                    <span>{key.value || 'Not set'}</span>
                  </div>
                  <button onClick={() => startEditKey(key)}>{key.value ? 'Update' : 'Add'}</button>
                </div>
              ))}
            </div>
          )}
        </>)}
        
        {settingsTab === 'context' && (<div className="context-settings">
          {contextShowPrivacyNotice && <div className="context-privacy-notice">
            <p><strong>Privacy note:</strong> Your context is sent with each AI request.</p>
            <button onClick={() => void dismissContextPrivacyNotice()}>Got it</button>
          </div>}
          
          <div className="context-controls">
            <label className="context-toggle">
              <input type="checkbox" checked={contextEnabled} onChange={(e) => void toggleContextEnabled(e.target.checked)} />
              <span>Enable context</span>
            </label>
          </div>
          
          {contextPresets.length > 0 && <div className="context-presets">
            <div className="preset-chips">
              {contextPresets.map((preset) => (
                <div key={preset.id} className={`preset-chip ${contextActivePresetId === preset.id ? 'active' : ''}`}>
                  <button onClick={() => void loadContextPreset(preset.id)} disabled={!contextEnabled}>
                    {preset.name}
                  </button>
                  <button className="preset-delete" onClick={() => void deleteContextPreset(preset.id)} aria-label={`Delete ${preset.name}`}>×</button>
                </div>
              ))}
            </div>
          </div>}
          
          <div className="context-editor">
            <textarea
              value={contextText}
              onChange={(e) => setContextText(e.target.value)}
              placeholder={`Example: "I'm in a backend developer interview. Answer in about 50 words, in plain spoken English. Language is JavaScript/TypeScript; stack is Node.js, Express.js, PostgreSQL and MongoDB. When a term is ambiguous (like indexing), explain it in the database sense first, not arrays."`}
              maxLength={contextMaxChars}
              disabled={!contextEnabled}
              rows={8}
            />
            <div className="context-counter">
              <span className={countContextWords(contextText) < contextMinWords || countContextWords(contextText) > contextMaxWords ? 'out-of-range' : ''}>
                {countContextWords(contextText)} / {contextMinWords}-{contextMaxWords} words
              </span>
              <span className="char-count">{contextText.length} / {contextMaxChars} chars</span>
            </div>
          </div>
          
          {contextError && <p className="error-text">{contextError}</p>}
          
          <div className="context-actions">
            <button
              onClick={() => void saveContextText()}
              disabled={!contextEnabled || contextSaving || (contextText.trim().length > 0 && (countContextWords(contextText) < contextMinWords || countContextWords(contextText) > contextMaxWords))}
            >
              {contextSaving ? 'Saving...' : 'Save'}
            </button>
            {contextText.trim().length > 0 && contextPresets.length < 5 && (
              <button onClick={() => setContextShowPresetForm(!contextShowPresetForm)} disabled={!contextEnabled}>
                Save as preset
              </button>
            )}
          </div>
          
          {contextShowPresetForm && <div className="preset-form">
            <input
              type="text"
              value={contextPresetName}
              onChange={(e) => setContextPresetName(e.target.value)}
              placeholder="Preset name"
              maxLength={50}
            />
            <div className="preset-form-actions">
              <button onClick={() => { setContextShowPresetForm(false); setContextPresetName(''); }}>Cancel</button>
              <button onClick={() => void saveContextAsPreset()} disabled={!contextPresetName.trim()}>Save preset</button>
            </div>
          </div>}
        </div>)}

        {settingsTab === 'qa' && (<div className="qa-bank-settings">
          <h3>Interview Q&A bank</h3>
          <p>Import a JSON array with <code>category</code>, <code>question</code>, <code>answer</code>, and optional <code>check_before_use</code> fields. The bank stays on this device; up to three matching entries are sent to your active AI provider with relevant questions.</p>
          <div className="qa-bank-summary" aria-live="polite">
            <strong>{interviewQaInfo.count} stored answers</strong>
            <span>{interviewQaInfo.categories.length} categories · {interviewQaInfo.reviewCount} flagged to verify</span>
            {interviewQaInfo.sourceFiles.length > 0 && <span>Files: {interviewQaInfo.sourceFiles.join(', ')}</span>}
          </div>
          <button onClick={() => void importInterviewQa()} disabled={interviewQaBusy}>
            {interviewQaBusy ? 'Opening file…' : interviewQaInfo.count > 0 ? 'Add or update JSON' : 'Import JSON'}
          </button>
          {interviewQaMessage && <p className="qa-bank-message" role="status">{interviewQaMessage}</p>}
        </div>)}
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
          <button className={`phone-button ${settingsPanelOpen ? 'active' : ''}`} onClick={() => void toggleSettingsPanel()} aria-label="Settings">⚙</button>
        </div>
        
        <button className="shortcuts-accordion" onClick={() => setShortcutsExpanded(!shortcutsExpanded)} aria-expanded={shortcutsExpanded}>
          <span className="shortcut-label">Shortcuts · overlay focused</span>
          <span className="accordion-icon">{shortcutsExpanded ? '▼' : '▶'}</span>
        </button>
        
        {shortcutsExpanded && (<>
          {shortcuts && <div className="shortcut-hints">
            {([['Clicks', shortcuts.clickThrough], ['Voice', shortcuts.voice], ['OCR', shortcuts.ocr], ['Hide', shortcuts.hide], ['Quit', shortcuts.quit]] as const)
              .filter(([, key]) => key.trim()).map(([label, key]) => <span key={label}><kbd>{key.replace('Control', 'Ctrl')}</kbd><em>{label}</em></span>)}
          </div>}
          <div className="shortcut-help">Reopen Cue from Start to restore clicks or show it.
            <button onClick={() => window.overlay.hide()}>Hide</button>
            <button onClick={() => window.overlay.quit()}>Quit</button>
          </div>
        </>)}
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
