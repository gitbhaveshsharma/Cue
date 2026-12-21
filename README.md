# Cue

**Screen Helper** — A Windows desktop overlay with capture exclusion, voice transcription, and AI chat integration.

![Cue Logo](build-resources/logo.svg)

## What's New in v0.3.0

### Real-Time Streaming Captions (NEW)
- **Two-Pass Transcription**: Live captions appear instantly while speaking, then replaced by accurate batch transcription
- **Offline Mode**: Sherpa-ONNX streaming provider runs 100% offline with auto-downloaded models
- **Cloud Streaming**: AssemblyAI WebSocket provider for ultra-low latency cloud transcription
- **Visual Distinction**: Live captions show with pulsing green indicator, batch results appear as confirmed transcript lines
- **Full Offline Capability**: Choose sherpa-onnx provider for complete local operation with no API calls

### Unified Provider Management System
- **Add Providers from UI**: Select from 7 LLM presets (Groq, Google Gemini, DeepSeek, Cerebras, OpenRouter, Anthropic, Ollama) and 2 STT presets (ElevenLabs, Groq Whisper) directly from Settings
- **Switch Providers**: Change active LLM/STT provider with one click - no manual JSON editing required
- **Edit Providers**: Update provider name, model, base URL, max tokens, API key, and privacy flags through the UI
- **Delete Providers**: Remove unused providers with built-in safeguards (can't delete active or last profile)
- **Multiple Profiles**: Configure up to 8 LLM and STT profiles, switch between them on the fly

### Google Gemini Integration
- Native support for Google Gemini via OpenAI-compatible endpoint
- Pre-configured with `gemini-helium` model (fast, free tier)
- Easily upgrade to `gemini-4-hydrogen`, `gemini-4-neon`, or `gemini-4-carbon` through provider editing
- Full context, documents, and transcript support

### Voice Timing Optimization
- **Shorter Segments**: First segment 10s, continuous segments 15s max (down from 25s)
- **Faster Response**: Reduced silence threshold (1.5s) and min speech (200ms) for better short question handling
- **Less Dropped Audio**: Segments close immediately on natural pauses instead of waiting for long silence

### UI Improvements
- Context indicator moved next to protection toggle for cleaner header
- Color-coded provider action buttons (blue Edit, red Delete)
- Collapsible shortcuts accordion in footer
- Custom classic-style scrollbars throughout the app
- Improved error messages with specific details for all provider operations
- Live captions display with animated pulse indicator

### Settings Tab Reorganization
- **Providers Tab**: Manage LLM and STT providers with Add/Switch/Edit/Delete actions
- **API Keys Tab**: Configure and verify API keys for all providers
- **Context Tab**: Manage session context and presets

## Windows application

### Non-Activating Overlay

The overlay window is configured as **non-activating** (`focusable: false`) to ensure button clicks don't steal focus from your meeting or work application underneath. This means:

✅ **What works without taking focus:**
- All button clicks (Start/Stop listening, Ask AI, Send, etc.)
- Switching tabs and opening panels
- Selecting providers
- Clicking switches and toggles
- Scrolling

⚠️ **Text input behavior:**
When you click into a text field (chat composer, context editor, API key input, OCR preview), the overlay **will** become the active window so you can type. This is a Windows limitation - typing requires OS keyboard focus, which means the meeting app underneath will briefly show as inactive.

**Best practice during active meetings/presentations:**
- Use voice transcription for questions (never takes focus)
- Use buttons and controls freely (never takes focus)
- Save text editing (context, settings) for breaks or non-presenting time

The key improvement: clicking "Start listening" or other buttons won't interrupt your meeting anymore - only typing will.

### Session Context

The overlay supports an optional session context: a brief note (20-100 words) that travels with every AI request. This helps the model tailor answers to your situation, preferred language, tech stack, and disambiguation rules.

### Provider Management

Cue v0.3.0 introduces a unified provider system for managing LLM and STT providers directly from the UI.

**Adding Providers:**
1. Open Settings → Providers tab
2. Click "+ Add LLM Provider" or "+ Add STT Provider"
3. Select a preset from the dropdown (Groq, Gemini, DeepSeek, Cerebras, OpenRouter, Anthropic, Ollama for LLM; ElevenLabs or Groq Whisper for STT)
4. Enter your API key (not required for Ollama)
5. Click "Add Provider"

**Switching Providers:**
- Each provider profile shows an "Active" badge or "Switch" button
- Click "Switch" on any profile to make it active
- Settings are saved automatically and take effect immediately

**Editing Providers:**
- Click "Edit" on any provider to modify:
  - Name and model
  - Base URL and max output tokens
  - API key (leave blank to keep existing)
  - Privacy flags (allow documents, transcript, session context)
- Changes apply to new requests

**Deleting Providers:**
- Click "Delete" on non-active providers
- You cannot delete the active profile (switch first)
- At least one profile must remain configured

**Available LLM Presets:**
- **Groq**: Fast OSS models with free tier (trains on data)
- **Google Gemini**: Free `gemini-helium`, upgrade to `gemini-4-hydrogen/neon/carbon` via Edit
- **DeepSeek**: China-based, affordable, good reasoning
- **Cerebras**: Ultra-fast inference
- **OpenRouter**: Router for many models, flexible pricing
- **Anthropic**: Claude models (Haiku, Sonnet)
- **Ollama**: Local models, no API key needed, fully private

**Available STT Presets:**
- **ElevenLabs Scribe**: High-quality commercial STT
- **Groq Whisper**: Fast Whisper inference with free tier

**Legacy Settings:**
Profiles are stored in `settings.json` under `llm.profiles[]` and `stt.profiles[]`. The old `chat.*` and `voice.*` settings were automatically migrated to the new profile system on first run. Manual JSON editing is still supported for advanced configuration.

**Example context:**
> I'm in a backend developer interview. Answer in about 50 words, in plain spoken English. Language is JavaScript/TypeScript; stack is Node.js, Express.js, PostgreSQL and MongoDB. When a term is ambiguous (like indexing), explain it in the database sense first, not arrays. Give a short example only when it helps.

With this context active, asking "What is indexing?" returns a ~50-word answer about database indexes (PostgreSQL B-tree, MongoDB indexes), in JS/TS terms if code is needed.

**How it works:**
- Context is added to the system prompt before every request (order: base system prompt, session context, document context if any).
- Empty context is allowed (disable feature or leave text blank).
- Non-empty context must be 20-100 words and under 800 characters.
- Save up to 5 presets for quick switching between different meeting types or projects.
- Context is sent only to your configured LLM provider when enabled.
- A one-time privacy notice reminds you that context is included in each request.

**Configuration:**
Open Settings (⚙ in toolbar), then Context. Toggle on/off, edit the text, save presets, and switch between them. The "Context on" indicator appears in the header when active.

Word count splits on whitespace and counts tokens containing letters or digits. Hyphenated terms like "Node.js" or "real-time" count as one word. URLs count as single words.

The context feature uses `context.*` settings in `settings.json`. See `settings.example.json` for schema and defaults, including `promptTemplate` and `useInRetrieval`.

### Transcript answer reuse

Ask AI tracks successfully answered transcript line IDs during the current app session. Repeating a request opens the existing answer. Overlapping requests send only new lines and continue from the prior answer. In-flight duplicates are suppressed, and failed requests can be retried. Original transcript prompts are removed from the retained chat history after a successful answer.

This uses exact transcript IDs. A new recording receives a new ID even if someone repeats the same words. The cache is cleared when the app exits or when the corresponding answer leaves the chat feed. Normal chat messages are unaffected.

Run `npm run test:transcript-dedup` to verify the behavior with a simulated provider.

Run `release/Cue Setup 0.3.0.exe` to install Cue. The installer creates Start menu and desktop shortcuts. After installation, launch it from either shortcut. Node.js and the source folder are not needed to run it.

For a no-install option, run `release/Cue 0.3.0.exe`. Both builds are for 64-bit Windows. The executables are unsigned, so Windows may display a publisher warning.

Quit an existing instance before starting the installed or portable version. Settings and encrypted keys use the existing Electron userData location under `%APPDATA%\screen-helper-overlay`.

To rebuild from source, run `npm run build:win`. Output goes to `release/`. The packaging configuration is in `electron-builder.yml`.

This Windows desktop app provides the protected overlay, opacity and click-through controls, an opt-in phone remote, voice capture/transcription with VAD segmentation, and chat integration. Speech-to-text is configured for ElevenLabs Scribe by default; OpenAI-compatible STT remains selectable.

### Real-Time Streaming Captions

Cue supports **two-pass transcription**: live streaming captions appear instantly as you speak, then get replaced by accurate batch transcription when the segment completes. This gives you immediate feedback while maintaining high accuracy.

**Two Streaming Providers:**

1. **sherpa-onnx (Offline)**: 100% local streaming transcription
   - No API key required
   - No internet needed after initial model download
   - Models auto-download to `%APPDATA%\cue\models\` on first use (~60MB)
   - Uses Zipformer English model from K2-FSA
   - Runs on CPU with 2 threads
   - Lower latency, full privacy

2. **assemblyai (Cloud)**: WebSocket streaming transcription
   - Requires AssemblyAI API key (set `ASSEMBLYAI_API_KEY` in Settings → API Keys)
   - Ultra-low latency cloud transcription
   - Uses `assemblyai-stt-3-7-realtime-agent` model
   - Auto-reconnects with exponential backoff
   - Best accuracy for real-time captions

**Configuration:**

Live captions are configured in `settings.json` under `voice.liveCaptions`:

```json
{
  "voice": {
    "liveCaptions": {
      "enabled": false,
      "provider": "sherpa-onnx",
      "apiKeyName": "ASSEMBLYAI_API_KEY"
    }
  }
}
```

- `enabled`: Set to `true` to enable live captions
- `provider`: Choose `"sherpa-onnx"` (offline), `"assemblyai"` (cloud), or `"none"` (disable)
- `apiKeyName`: API key name for AssemblyAI (ignored for sherpa-onnx)

**How It Works:**

1. **Streaming layer**: Raw audio (50ms intervals) is sent to the streaming provider while VAD is active
2. **Live captions**: Partial results appear in real-time with animated green indicator
3. **Batch layer**: When segment closes (silence/max-length), the complete audio is sent to your configured STT provider (ElevenLabs/Groq)
4. **Final transcript**: Batch result replaces the live caption with confirmed transcript line
5. **Fallback**: If batch transcription fails, the streaming result is kept as the final transcript

Live captions appear in a green-highlighted container above transcript lines. Partial results show with pulsing indicator and italic text. Final streaming results briefly appear before batch confirmation.

**Benefits:**
- Immediate visual feedback that the system is hearing you
- Catch technical issues (mic muted, background noise) instantly
- Full offline mode available with sherpa-onnx
- Accurate final transcripts from your chosen batch STT provider

Voice capture uses silence-based segmentation with voice activity detection (VAD). Audio is recorded continuously per source, and speech is detected using RMS energy levels. When speech starts, a segment begins (including 500ms preroll to avoid clipping the first word). The segment closes when silence exceeds 1.5 seconds, or when it reaches 10 seconds for the first segment, 15 seconds for continuous segments. Short noise bursts under 200ms are discarded. When you press Stop, the app flushes any open segment and shows "Finishing..." until transcription completes.

Consecutive transcript lines from the same speaker within 4 seconds are joined for chat submission, so a question split by a brief pause is sent as one complete thought.

The overlay is excluded from the Windows taskbar. Reopen Cue from Start to show the running instance and restore mouse interaction. Use the overlay's Quit button to exit.

## Requirements

- Windows 10 version 2004 (build 19041) or later, including Windows 11.
- Node.js 22 LTS or newer and npm.
- A supported Electron runtime. `package.json` currently pins the Electron 45 release line.

Electron's `setContentProtection(true)` asks Windows to apply `WDA_EXCLUDEFROMCAPTURE`. Starting with Windows 10 build 19041, supported capture paths omit the window. Older Windows builds can capture a black rectangle, so this starter refuses to open there. The API request and `isContentProtected()` state do not prove that every third-party capture product honors the exclusion; validate each sharing workflow you rely on. Physical cameras, some remote-control paths, and capture software that bypasses supported Windows capture routes are outside this guarantee.

## Install and run

```powershell
cd E:\chat
npm install
npm run dev
```

To create production renderer and main-process outputs:

```powershell
npm run build
npm start
```

The initial `npm install` requires registry access. No native addon or separate Windows SDK is needed for this stage; Electron calls the Windows API internally.

## ElevenLabs speech-to-text

Voice settings are stored in Electron's `userData/settings.json`. `settings.example.json` shows the full schema. The default is `voice.provider: "elevenlabs"`, model `scribe_v3`, and key name `ELEVENLABS_API_KEY`. The app sends each audio chunk to `POST /v1/speech-to-text` using ElevenLabs' `xi-api-key` header and `model_id` multipart field. [ElevenLabs API reference](https://elevenlabs.io/docs/api-reference/speech-to-text/convert).

Set the key in the environment when launching the app for the first time. For example, in PowerShell:

```powershell
$env:ELEVENLABS_API_KEY = '<your-new-key>'
npm run dev
```

The main process seeds Electron `safeStorage` (Windows DPAPI) from this environment variable when transcription starts. The key stays out of renderer IPC and project files. Restart the app after changing `settings.json`. Existing default OpenAI STT settings migrate to ElevenLabs; customized legacy OpenAI settings stay on the OpenAI-compatible provider. To use that provider, set `voice.provider` to `openai-compatible` and configure its base URL, model, and key name. `voice.prompt` applies to OpenAI-compatible transcription; ElevenLabs receives its language setting as `language_code`.

Voice source can be `system`, `mic`, or `both`. When both are selected, the app records the streams separately and labels transcript lines by source. Audio is segmented by silence using voice activity detection (VAD). The VAD monitors RMS energy every 50ms and starts a segment when speech is detected (above `voice.silenceThreshold`). The segment closes after 2 seconds of silence (`voice.endSilenceMs`) or when it reaches 25 seconds (`voice.maxUtteranceMs`). Short noises under 300ms (`voice.minSpeechMs`) are discarded. Each segment includes 500ms of preroll (`voice.prerollMs`) to avoid clipping the first word.

When you press Stop, the app enters a "finishing" state: it flushes any open audio segment and waits for all queued transcripts to complete (up to 8 seconds, `voice.stopFlushTimeoutMs`). Flushed segments are marked "partial" in the transcript panel. This ensures the last thing said is never lost.

Audio is processed in memory; transcript persistence and automatic chat submission are optional and default to off. The deprecated `voice.chunkMs` and `voice.transcriptionBatchSize` settings are kept for migration but ignored in favor of VAD timing.

Chat defaults to Groq's OpenAI-compatible endpoint, model `openai/gpt-oss-120b`, and key name `GROQ_API_KEY`. The ElevenLabs key only covers STT. To enter a key without putting it in source or shell history, run `.\start-groq.ps1` from PowerShell and enter it at the hidden prompt. The app seeds the encrypted `safeStorage` store on startup when encryption is available; subsequent launches can use `npm run dev` without the prompt. An environment value overrides the stored key for rotation.

Chat responses stream into the desktop feed. The header shows the last API-reported remaining tokens per minute (TPM) and requests per day (RPD); hover for reset windows and update time. These are shared rate limits, not a billing balance, and update when a chat request returns. Billing and usage totals are in the [Groq dashboard](https://console.groq.com/usage). [Groq rate-limit headers](https://console.groq.com/docs/rate-limits).

Consecutive transcript lines from the same speaker within `voice.joinWindowMs` (default 4000ms) are grouped when sent to chat with `autoSend` or when using Ask AI. This prevents questions split by a pause from being truncated.

## Voice settings

| Setting | Default | Purpose |
| --- | --- | --- |
| silenceThreshold | 0.012 | RMS energy threshold for speech detection |
| vadIntervalMs | 50 | How often to sample audio for VAD |
| endSilenceMs | 1500 | Silence duration before closing a segment (reduced for faster short questions) |
| maxUtteranceMs | 10000 | Maximum length for first speech segment (10 seconds) |
| maxContinuousUtteranceMs | 15000 | Maximum length for continuous speech segments after first (15 seconds) |
| minSpeechMs | 200 | Minimum speech duration to keep a segment (reduced to capture brief questions) |
| prerollMs | 500 | Audio buffer before speech start to include |
| stopFlushTimeoutMs | 8000 | Max time to wait for finishing transcripts |
| joinWindowMs | 4000 | Window for joining consecutive lines |
| autoSendOnStop | false | Send flushed segments to chat |
| autoStartOnSpeech | false | Auto-start listening when speech detected (future feature) |
| chunkMs | 5000 | Deprecated; kept for migration |
| transcriptionBatchSize | 3 | Deprecated; kept for migration |

The phone remote has Transcript and Chat tabs, listening start/stop, Ask AI, live transcript refresh/copy, click-through, scrolling, and chat input. Phone chat messages are local-only by default; checking **For AI** also submits that message to chat. The separate Ask AI button continues to ask about recent transcript lines. If the phone browser blocks clipboard access over local HTTP, Copy selects the transcript so the phone's native Copy action can be used. Ask AI and checked chat messages require a configured chat key. Restart the desktop app and scan its newly generated QR code after updating the app; the remote page is served by the running desktop process.

## Shortcuts

| Shortcut | Action |
| --- | --- |
| `Ctrl+1` | Toggle click-through |
| `Ctrl+2` | Hide overlay |
| `Ctrl+3` | Quit |
| `Ctrl+4` | Toggle listening |
| `Ctrl+5` | Capture OCR |

Shortcuts work only while Cue has keyboard focus. No system-wide shortcuts are registered. Reopen Cue from Start to restore a hidden or click-through overlay. Customize the `shortcuts`, `voice.toggleHotkey` and `ocr.hotkey` settings, then restart. Empty values disable a shortcut.

When click-through is enabled, mouse events pass to the underlying window and the overlay cannot be dragged. Toggle it off to move or resize the overlay. Drag the overlay by its title bar.

The opacity slider changes the native window opacity from 40% to 100%, so the local screen beneath it shows through. The OS capture-exclusion request applies to the overlay window as a whole.

## Phone remote

Click **Phone** in the overlay toolbar, then scan the QR code with a phone camera. Open the link in the phone browser if prompted. Both devices need to be on the same private Wi-Fi or LAN. The companion can send text that appears as a chat bubble and move the overlay feed with a smooth range slider. It does not send keystrokes to the app underneath.

The bridge starts only after you enable it, binds to a private IPv4 network address on an ephemeral port, and uses a random per-session token. **Stop phone pairing** closes the listener and invalidates the token; quitting the desktop app also stops it. Windows Firewall may ask to allow local network access. Use a trusted network: the companion uses HTTP on the local network, so do not pair over public Wi-Fi. If the machine has no private IPv4 network address, pairing remains unavailable.

## Structure

```text
src/
  main/index.ts                  Window lifecycle, OS protection, hotkeys, IPC
  main/providers/sttProvider.ts  ElevenLabs and OpenAI-compatible STT adapters
  main/providers/chatProvider.ts Chat provider adapter
  main/services/                  Settings, secrets, voice, chat, and phone services
  shared/                         Zod settings and typed event contracts
  renderer/                        React UI, audio capture, and styling
```

Later features should be added as separate services behind small APIs, with the main process owning OS access and the renderer owning presentation. Keep provider keys and privileged integrations out of renderer code.

## Screen OCR

Press Ctrl+Shift+F8 with the overlay focused, or select OCR in the desktop toolbar. The app reads the display under the cursor by default. The editable preview opens in Chat. Send to AI applies the configured prompt template. With autoSend enabled, the app sends once and skips the draft.

On a paired phone, open the OCR tab and select Capture desktop. Review or edit the text, then select Send to AI. The phone uses the same desktop capture and settings. The preview is shared with the desktop and can be sent only once.

Edit the OCR section of Electron's userData/settings.json and restart the app. settings.example.json contains the defaults. Screen images remain in memory. OCR text is not persisted by this feature.

| Setting | Default | Purpose |
| --- | --- | --- |
| provider | tesseract | Local OCR or vision |
| display | cursor | Cursor display or primary |
| languages | eng | Tesseract language codes joined with + |
| psm | 3 | Tesseract page segmentation mode |
| grayscale | true | Convert pixels to grayscale |
| upscale | 1 | Image scale from 1 to 3 |
| invert | false | Invert colors for dark backgrounds |
| visionModel | empty | Override the chat model for vision |
| visionPrompt | Transcribe all visible text exactly. Preserve code indentation. Return only the text. | Vision instruction |
| promptTemplate | Explain and answer the following screen text: followed by {{text}} | Chat request template |
| maxChars | 12000 | Maximum characters sent to chat |
| timeoutMs | 60000 | Capture and recognition timeout |
| hotkey | Control+Shift+F8 | Empty string disables the shortcut |
| autoSend | false | Send directly to chat |
| regionSelect | false | Reserved for future region selection |

English data ships with the app and runs offline. Other language codes use Tesseract's default data source and may need network access on first use. The language cache is under userData/tesseract-cache. Region selection, OCR history and layout reconstruction remain future work.

Vision OCR sends the screenshot to the configured chat endpoint. Set provider to vision and visionModel to a model that accepts image inputs at that endpoint. The default chat model may not support images. The chat key is read through SecretStore.

Capture protection must be enabled before OCR. Windows and Electron capture behavior can vary by capture path. Verify exclusion on your actual system before relying on it.

### Manual OCR test plan

1. Show a page with plain text, focus the overlay and press Ctrl+5. Confirm the text appears in the editable draft within a few seconds after worker warm-up. Edit it and send to AI.
2. Open a dark-theme code editor. Capture with invert off and on, keeping other settings fixed. Compare accuracy and indentation and record which works better on your display.
3. Use two monitors at 100% and 150% scaling. Move the cursor between them and verify each capture reads the corresponding display.
4. Keep the overlay visible over distinctive text. Confirm its own labels are absent from OCR results.
5. Press the shortcut twice quickly. Confirm the second request shows an already-running notice.
6. Capture a blank screen. Confirm No text found appears and the app remains running.
7. Select vision and use an invalid key or disconnect the network. Confirm an in-overlay error appears and the app remains running.
8. While OCR runs, share the display through a getDisplayMedia test page. Confirm the overlay, preview and busy state are absent from the shared stream.
9. Enable autoSend. Capture once and confirm exactly one chat message appears with no duplicate draft.
10. Lower maxChars and capture a long page. Confirm the shortened notice appears.

### OCR implementation files

- src/main/ocr/screenSource.ts — selects and captures the display in memory.
- src/main/ocr/ocrProvider.ts — provides local and vision recognition and preprocessing.
- src/main/services/ocrService.ts — handles timeouts, busy state, results and chat delivery.
- src/main/index.ts — connects the shortcut, IPC, events and shutdown.
- src/shared/settings.ts and settings.example.json — define OCR defaults.
- src/shared/voiceProtocol.ts — defines typed OCR events.
- src/preload/index.ts and src/renderer/env.d.ts — expose typed IPC.
- src/renderer/src.tsx and src/renderer/style.css — provide the toolbar, preview and editing controls.
- package.json and package-lock.json — pin Tesseract and English language data.

## Verification checklist

1. Start the app locally. Confirm the panel is visible and stays above ordinary windows.
2. Focus the overlay and press `Ctrl+2` to hide it. Reopen Cue from Start to restore it.
3. Focus the overlay and press `Ctrl+1`. Confirm clicks pass through. Reopen Cue from Start to restore interaction.
4. Move opacity from 100% down and confirm the local underlying app remains visible through the panel.
5. Open phone pairing, scan the QR from a phone on the same Wi-Fi, send a message, and move the phone range slider. Stop pairing and confirm the phone no longer reaches the bridge.
6. Capture a screenshot with Snipping Tool / Print Screen and use Chrome's `getDisplayMedia` screen or window capture. Confirm whether the overlay is omitted for each capture path on your machine.
7. Repeat in the actual meeting or sharing app and with the window-sharing mode you intend to use. The result is capture-path specific.
8. Test with multiple monitors and mixed scaling (for example 100% and 150%), including moving/resizing the overlay between monitors.
9. With a meeting app focused, press the shortcut combinations. Cue should take no action. Configure a duplicate focused shortcut and confirm the overlay reports it on startup.
10. Configure a valid ElevenLabs key and verify short speech chunks produce transcript lines. Try an invalid/revoked key and confirm the UI reports an authentication error without exposing the key.

The overlay requests capture exclusion as a general Windows feature. Use it in ways permitted by the policies of the apps, meetings, and organizations where you run it.

---

**Cue** — Intelligent screen helper with voice transcription and AI assistance.# Cue
