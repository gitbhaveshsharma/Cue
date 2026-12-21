# Phone Remote - Full Settings Implementation TODO

## Current State
Phone remote currently has:
- Transcript tab ✅
- Chat tab ✅  
- OCR tab ✅
- API Keys in settings panel ✅

## Missing from Phone Remote
Need to add ALL settings tabs accessible from phone:
- ❌ Providers tab (LLM & STT switch/edit)
- ❌ Voice tab (live captions settings)
- ❌ Context tab (session context editor)
- ❌ Phone tab (move QR pairing here)

## Implementation Plan

### 1. Backend (phoneBridge.ts)
Add new callback functions to constructor:
```typescript
private readonly getLlmProviders: () => Promise<Array<{ id: string; name: string; model: string; active: boolean }>>,
private readonly getSttProviders: () => Promise<Array<{ id: string; name: string; model: string; active: boolean }>>,
private readonly switchLlmProvider: (profileId: string) => Promise<{ success: boolean; error?: string }>,
private readonly switchSttProvider: (profileId: string) => Promise<{ success: boolean; error?: string }>,
private readonly getVoiceSettings: () => Promise<{ liveCaptionsEnabled: boolean; liveCaptionsProvider: string }>,
private readonly saveVoiceSettings: (settings: any) => Promise<{ success: boolean; error?: string }>,
private readonly getContext: () => Promise<{ enabled: boolean; text: string; presets: any[] }>,
private readonly saveContext: (text: string) => Promise<{ success: boolean; error?: string }>,
```

Add new API endpoints in handleRequest():
```typescript
// GET /api/providers/llm
// GET /api/providers/stt
// POST /api/providers/switch-llm with { profileId }
// POST /api/providers/switch-stt with { profileId }
// GET /api/voice/settings
// POST /api/voice/settings with { enabled, provider }
// GET /api/context
// POST /api/context with { text }
```

### 2. Frontend (PHONE_PAGE HTML)

#### Update Settings Panel Structure
Replace single settings panel with tabbed interface:
```html
<div class="settings-panel">
  <div class="settings-content">
    <div class="settings-header">
      <h2>Settings</h2>
      <button id="settings-close">×</button>
    </div>
    
    <!-- Add settings tabs -->
    <nav class="settings-tabs">
      <button id="settings-tab-providers">Providers</button>
      <button id="settings-tab-voice">Voice</button>
      <button id="settings-tab-keys" class="active">API Keys</button>
      <button id="settings-tab-context">Context</button>
      <button id="settings-tab-phone">Phone</button>
    </nav>
    
    <!-- Providers pane -->
    <div id="providers-pane" class="settings-pane" hidden>
      <h3>LLM Provider</h3>
      <div id="llm-list" class="provider-list"></div>
      
      <h3>STT Provider</h3>
      <div id="stt-list" class="provider-list"></div>
    </div>
    
    <!-- Voice pane -->
    <div id="voice-pane" class="settings-pane" hidden>
      <h3>Live Captions</h3>
      <label><input type="checkbox" id="live-captions-enabled"> Enable live captions</label>
      <select id="live-captions-provider">
        <option value="sherpa-onnx">Sherpa-ONNX (Offline)</option>
        <option value="assemblyai">AssemblyAI (Cloud)</option>
        <option value="none">None</option>
      </select>
      <button id="save-voice-settings">Save</button>
    </div>
    
    <!-- API Keys pane (existing) -->
    <div id="keys-pane" class="settings-pane">
      <!-- Existing key-list and key-edit -->
    </div>
    
    <!-- Context pane -->
    <div id="context-pane" class="settings-pane" hidden>
      <label><input type="checkbox" id="context-enabled"> Enable context</label>
      <textarea id="context-text" placeholder="Session context..."></textarea>
      <button id="save-context">Save</button>
    </div>
    
    <!-- Phone pane -->
    <div id="phone-pane" class="settings-pane" hidden>
      <h3>Phone Pairing</h3>
      <div id="qr-display"></div>
      <code id="pairing-url-display"></code>
      <button id="stop-pairing">Stop Pairing</button>
    </div>
  </div>
</div>
```

#### Add CSS
```css
.settings-tabs{display:flex;gap:6px;margin-bottom:16px;overflow-x:auto}.settings-tabs button{flex:1;min-width:70px;background:#252d39;color:#bdc7d3;padding:8px 10px;font-size:12px;border-radius:6px;white-space:nowrap}.settings-tabs button.active{background:#2bca88;color:#07160f}
.settings-pane[hidden]{display:none}
.provider-list{margin:12px 0}.provider-item{display:flex;align-items:center;justify-content:space-between;padding:10px;border:1px solid #303948;border-radius:8px;margin-bottom:8px;background:#0d1118}.provider-item.active{border-color:#2bca88}.provider-item-info{flex:1}.provider-item-name{font-size:13px;font-weight:600}.provider-item-model{font-size:11px;color:#98a2b2}.provider-item button{background:#293341;color:#e9eef4;padding:6px 12px;font-size:12px}
#live-captions-provider{width:100%;background:#191f2a;border:1px solid #333d4c;border-radius:8px;color:#fff;padding:10px;margin:12px 0}
#context-text{min-height:120px}
```

#### Add JavaScript
```javascript
// Settings tab switching
let activeSettingsTab = 'keys';
function selectSettingsTab(tab) {
  activeSettingsTab = tab;
  ['providers', 'voice', 'keys', 'context', 'phone'].forEach(t => {
    document.getElementById(t + '-pane').hidden = t !== tab;
    document.getElementById('settings-tab-' + t).classList.toggle('active', t === tab);
  });
  
  if (tab === 'providers') loadProviders();
  else if (tab === 'voice') loadVoiceSettings();
  else if (tab === 'context') loadContext();
}

// Load and display providers
async function loadProviders() {
  const llm = await getJson('/api/providers/llm');
  const stt = await getJson('/api/providers/stt');
  
  const llmList = document.getElementById('llm-list');
  llmList.innerHTML = '';
  llm.forEach(p => {
    const item = document.createElement('div');
    item.className = 'provider-item' + (p.active ? ' active' : '');
    item.innerHTML = `
      <div class="provider-item-info">
        <div class="provider-item-name">${p.name}</div>
        <div class="provider-item-model">${p.model}</div>
      </div>
      ${p.active ? '<span>Active</span>' : '<button onclick="switchLlm(\\''+p.id+'\\')">Switch</button>'}
    `;
    llmList.appendChild(item);
  });
  
  // Similar for STT...
}

async function switchLlm(id) {
  await fetch('/api/providers/switch-llm', {
    method: 'POST',
    headers: {'content-type': 'application/json', 'authorization': 'Bearer ' + token},
    body: JSON.stringify({profileId: id})
  });
  loadProviders();
}

// Similar functions for voice settings and context...
```

### 3. Main Process Integration (index.ts)

Update PhoneBridge instantiation to pass new callbacks:
```typescript
phoneBridge = new PhoneBridge(
  deliverRemoteAction,
  // ... existing callbacks ...
  async () => {
    const llm = settingsStore.current.llm;
    return llm.profiles.map(p => ({
      id: p.id,
      name: p.name,
      model: p.model,
      active: p.id === llm.activeProfileId
    }));
  },
  async () => {
    const stt = settingsStore.current.stt;
    return stt.profiles.map(p => ({
      id: p.id,
      name: p.name,
      model: p.model,
      active: p.id === stt.activeProfileId
    }));
  },
  async (profileId) => {
    // Switch LLM logic
  },
  async (profileId) => {
    // Switch STT logic
  },
  // ... voice and context callbacks ...
);
```

## Complexity Estimate
- **Lines of code to add**: ~800-1000 lines
- **Files to modify**: 2 (phoneBridge.ts, index.ts)
- **Testing effort**: High (need to test on actual phone)
- **Time estimate**: 2-3 hours for full implementation

## Alternative: Desktop-Only Settings
Current approach (desktop settings only) is simpler and allows phone remote to focus on remote control features (transcript, chat, OCR, voice control). Settings are typically configured once on desktop and rarely changed from phone.

## Recommendation
**Test current implementation first:**
1. Verify Voice settings tab works on desktop
2. Verify live captions display correctly
3. Verify phone remote basic functions work
4. Then decide if full phone settings are needed

Most users will configure settings on desktop once and use phone remote for monitoring/control, not configuration.
