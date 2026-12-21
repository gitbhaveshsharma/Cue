# Changelog

## [0.3.0] - 2024-12-20

### Added
- **Real-Time Streaming Captions**
  - Two-pass transcription: live captions during speech, batch STT for accuracy
  - Sherpa-ONNX offline streaming provider (100% local, auto-downloads models)
  - AssemblyAI WebSocket streaming provider (cloud, ultra-low latency)
  - Live captions display with animated green pulse indicator
  - Partial vs final caption visual distinction (italic partial, confirmed final)
  - Fallback to streaming result if batch transcription fails
  - Configure via `voice.liveCaptions` settings (enabled, provider, apiKeyName)
  
- **Non-Activating Overlay**: Window configured with `focusable: false` and `showInactive()` - button clicks never steal focus from meeting apps
  - Start/Stop listening, Ask AI, Send, and all buttons work without activating the overlay
  - Only text input fields (chat, context, settings) temporarily take focus when clicked
  - Meeting apps stay marked as active during button interactions
  
- **Unified Provider Management System**
  - Add LLM/STT providers from UI with preset dropdown
  - Switch between configured providers with one click
  - Edit provider settings (name, model, base URL, tokens, API key, privacy flags)
  - Delete unused providers with safeguards
  - Support for up to 8 LLM and STT profiles

- **LLM Provider Presets**
  - Groq (OSS models with free tier)
  - Google Gemini (gemini-helium, upgradable to gemini-4-hydrogen/neon/carbon)
  - DeepSeek (affordable, good reasoning)
  - Cerebras (ultra-fast inference)
  - OpenRouter (multi-model router)
  - Anthropic (Claude Haiku/Sonnet)
  - Ollama (local models, no API key)

- **STT Provider Presets**
  - ElevenLabs Scribe (high-quality commercial)
  - Groq Whisper (fast with free tier)

- **Google Gemini Integration**
  - Native support via OpenAI-compatible endpoint
  - Correct model name (gemini-helium)
  - Standard Bearer token authentication
  - Full context, documents, and transcript support

### Changed
- Settings reorganized into tabs: Providers | API Keys | Context
- Context indicator moved from header to left of protection toggle
- Shortcuts moved to collapsible accordion in footer
- Custom classic-style scrollbars throughout the app
- Improved error messages with specific details for all operations
- **Voice timing optimized**: First segment max 10s, continuous speech up to 15s (down from 25s)
- Raw audio streaming (50ms intervals) sent to streaming provider alongside VAD segments
- Live captions container appears above transcript lines during active session

### Fixed
- Google Gemini authentication (now uses standard Bearer token)
- Google Gemini model name (gemini-helium instead of gemini-2.0-flash-exp)
- Provider privacy flags now editable through UI
- Delete provider validation (can't delete active or last profile)
- **Short question handling**: Reduced `endSilenceMs` from 2000ms to 1500ms and `minSpeechMs` from 300ms to 200ms
- **"Incomplete audio" error**: Now captures brief questions (1-2 seconds) without discarding them
- VAD segments close faster after speech stops, improving responsiveness for short utterances
- **Copy transcripts with non-activating window**: Uses `document.execCommand('copy')` fallback since clipboard API requires focus

### Technical
- StreamingSttProvider interface with shared session events (partial, final, error, closed)
- SherpaOnnxStreamingProvider with OnlineRecognizer, model auto-download, and PCM resampling
- AssemblyAIStreamingProvider with WebSocket, reconnection backoff, and PCM s16le encoding
- IPC handler `voice:streaming-audio` for Float32Array samples from renderer
- VoiceService feeds raw audio to streaming session alongside batch queue
- LiveCaptionLine type with partial flag and animated UI rendering
- Type definitions for sherpa-onnx-node native module
- Dependencies: `sherpa-onnx-node@1.10.42`, `ws@8.18.0`
- Automatic migration from legacy `chat.*` and `voice.*` settings to `llm.profiles[]` and `stt.profiles[]`
- Backend IPC handlers for provider CRUD operations
- Profile-based architecture with failover support
- Privacy gating per profile (allow documents, transcript, context)

## [0.2.1] - Previous Release

- Session context system with presets
- Transcript answer reuse
- Voice transcription with VAD segmentation
- ElevenLabs STT integration
- Phone remote control
- Screen OCR with Tesseract
- Capture exclusion support

---

**Installation**: Run `Cue Setup 0.3.0.exe` for installer or `Cue 0.3.0.exe` for portable version.

**Upgrade Note**: Existing settings will be automatically migrated. Your API keys and context are preserved. After upgrade, restart the app to load the new provider management UI.
