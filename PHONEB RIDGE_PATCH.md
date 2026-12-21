# PhoneBridge Full Settings Patch

## Step 1: Add Constructor Parameters

After line with `private readonly getQuota`,  add:

```typescript
private readonly getLlmProviders: () => Promise<Array<{ id: string; name: string; model: string; active: boolean }>>,
private readonly getSttProviders: () => Promise<Array<{ id: string; name: string; model: string; active: boolean }>>,
private readonly switchLlmProvider: (profileId: string) => Promise<{ success: boolean; error?: string }>,
private readonly switchSttProvider: (profileId: string) => Promise<{ success: boolean; error?: string }>,
private readonly getVoiceSettings: () => Promise<{ enabled: boolean; provider: string }>,
private readonly saveVoiceSettings: (enabled: boolean, provider: string) => Promise<{ success: boolean; error?: string }>,
private readonly getContext: () => Promise<{ enabled: boolean; text: string }>,
private readonly saveContext: (text: string) => Promise<{ success: boolean; error?: string }>,
```

## Step 2: Add API Endpoints in handleRequest()

After the `/api/save-key` endpoint and before `/api/action`, add:

```typescript
// GET /api/providers/llm
if (req.method === 'GET' && requestUrl.pathname === '/api/providers/llm') {
  if (!originMatches(req, origin, false)) return respond(res, 403, 'Origin rejected');
  const authorization = req.headers.authorization ?? '';
  const token = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
  if (!safeTokenEquals(token, this.token)) return respond(res, 401, 'Pairing token rejected');
  void this.getLlmProviders().then((providers) => respond(res, 200, JSON.stringify(providers), 'application/json; charset=utf-8')).catch(() => respond(res, 500, 'Internal error'));
  return;
}

// GET /api/providers/stt
if (req.method === 'GET' && requestUrl.pathname === '/api/providers/stt') {
  if (!originMatches(req, origin, false)) return respond(res, 403, 'Origin rejected');
  const authorization = req.headers.authorization ?? '';
  const token = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
  if (!safeTokenEquals(token, this.token)) return respond(res, 401, 'Pairing token rejected');
  void this.getSttProviders().then((providers) => respond(res, 200, JSON.stringify(providers), 'application/json; charset=utf-8')).catch(() => respond(res, 500, 'Internal error'));
  return;
}

// POST /api/providers/switch-llm
if (req.method === 'POST' && requestUrl.pathname === '/api/providers/switch-llm') {
  if (!originMatches(req, origin, true)) return respond(res, 403, 'Origin rejected');
  const authorization = req.headers.authorization ?? '';
  const token = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
  if (!safeTokenEquals(token, this.token)) return respond(res, 401, 'Pairing token rejected');
  let body = '';
  req.setEncoding('utf8');
  req.on('data', (chunk: string) => { body += chunk; if (body.length > 10000) req.destroy(); });
  req.on('end', () => {
    if (res.writableEnded) return;
    try {
      const payload = JSON.parse(body) as { profileId?: unknown };
      if (typeof payload.profileId === 'string') {
        void this.switchLlmProvider(payload.profileId).then((result) => respond(res, 200, JSON.stringify(result), 'application/json; charset=utf-8')).catch(() => respond(res, 500, 'Internal error'));
      } else {
        respond(res, 400, 'Invalid request');
      }
    } catch {
      respond(res, 400, 'Invalid JSON');
    }
  });
  return;
}

// POST /api/providers/switch-stt
if (req.method === 'POST' && requestUrl.pathname === '/api/providers/switch-stt') {
  if (!originMatches(req, origin, true)) return respond(res, 403, 'Origin rejected');
  const authorization = req.headers.authorization ?? '';
  const token = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
  if (!safeTokenEquals(token, this.token)) return respond(res, 401, 'Pairing token rejected');
  let body = '';
  req.setEncoding('utf8');
  req.on('data', (chunk: string) => { body += chunk; if (body.length > 10000) req.destroy(); });
  req.on('end', () => {
    if (res.writableEnded) return;
    try {
      const payload = JSON.parse(body) as { profileId?: unknown };
      if (typeof payload.profileId === 'string') {
        void this.switchSttProvider(payload.profileId).then((result) => respond(res, 200, JSON.stringify(result), 'application/json; charset=utf-8')).catch(() => respond(res, 500, 'Internal error'));
      } else {
        respond(res, 400, 'Invalid request');
      }
    } catch {
      respond(res, 400, 'Invalid JSON');
    }
  });
  return;
}

// GET /api/voice/settings
if (req.method === 'GET' && requestUrl.pathname === '/api/voice/settings') {
  if (!originMatches(req, origin, false)) return respond(res, 403, 'Origin rejected');
  const authorization = req.headers.authorization ?? '';
  const token = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
  if (!safeTokenEquals(token, this.token)) return respond(res, 401, 'Pairing token rejected');
  void this.getVoiceSettings().then((settings) => respond(res, 200, JSON.stringify(settings), 'application/json; charset=utf-8')).catch(() => respond(res, 500, 'Internal error'));
  return;
}

// POST /api/voice/settings
if (req.method === 'POST' && requestUrl.pathname === '/api/voice/settings') {
  if (!originMatches(req, origin, true)) return respond(res, 403, 'Origin rejected');
  const authorization = req.headers.authorization ?? '';
  const token = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
  if (!safeTokenEquals(token, this.token)) return respond(res, 401, 'Pairing token rejected');
  let body = '';
  req.setEncoding('utf8');
  req.on('data', (chunk: string) => { body += chunk; if (body.length > 10000) req.destroy(); });
  req.on('end', () => {
    if (res.writableEnded) return;
    try {
      const payload = JSON.parse(body) as { enabled?: unknown; provider?: unknown };
      if (typeof payload.enabled === 'boolean' && typeof payload.provider === 'string') {
        void this.saveVoiceSettings(payload.enabled, payload.provider).then((result) => respond(res, 200, JSON.stringify(result), 'application/json; charset=utf-8')).catch(() => respond(res, 500, 'Internal error'));
      } else {
        respond(res, 400, 'Invalid request');
      }
    } catch {
      respond(res, 400, 'Invalid JSON');
    }
  });
  return;
}

// GET /api/context
if (req.method === 'GET' && requestUrl.pathname === '/api/context') {
  if (!originMatches(req, origin, false)) return respond(res, 403, 'Origin rejected');
  const authorization = req.headers.authorization ?? '';
  const token = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
  if (!safeTokenEquals(token, this.token)) return respond(res, 401, 'Pairing token rejected');
  void this.getContext().then((context) => respond(res, 200, JSON.stringify(context), 'application/json; charset=utf-8')).catch(() => respond(res, 500, 'Internal error'));
  return;
}

// POST /api/context
if (req.method === 'POST' && requestUrl.pathname === '/api/context') {
  if (!originMatches(req, origin, true)) return respond(res, 403, 'Origin rejected');
  const authorization = req.headers.authorization ?? '';
  const token = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
  if (!safeTokenEquals(token, this.token)) return respond(res, 401, 'Pairing token rejected');
  let body = '';
  req.setEncoding('utf8');
  req.on('data', (chunk: string) => { body += chunk; if (body.length > 50000) req.destroy(); });
  req.on('end', () => {
    if (res.writableEnded) return;
    try {
      const payload = JSON.parse(body) as { text?: unknown };
      if (typeof payload.text === 'string') {
        void this.saveContext(payload.text).then((result) => respond(res, 200, JSON.stringify(result), 'application/json; charset=utf-8')).catch(() => respond(res, 500, 'Internal error'));
      } else {
        respond(res, 400, 'Invalid request');
      }
    } catch {
      respond(res, 400, 'Invalid JSON');
    }
  });
  return;
}
```

## Step 3: Replace PHONE_PAGE constant

Replace the entire PHONE_PAGE constant with the contents of `phone-remote-combined.html`

## Step 4: Update index.ts PhoneBridge Instantiation

After the existing callbacks in `new PhoneBridge(...)`, add:

```typescript
async () => {
  if (!settingsStore) return [];
  const llm = settingsStore.current.llm;
  return llm.profiles.map(p => ({ id: p.id, name: p.name, model: p.model, active: p.id === llm.activeProfileId }));
},
async () => {
  if (!settingsStore) return [];
  const stt = settingsStore.current.stt;
  return stt.profiles.map(p => ({ id: p.id, name: p.name, model: p.model, active: p.id === stt.activeProfileId }));
},
async (profileId: string) => {
  if (!settingsStore) return { success: false, error: 'Settings unavailable' };
  try {
    await settingsStore.updateLlm({ activeProfileId: profileId });
    return { success: true };
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : 'Switch failed' };
  }
},
async (profileId: string) => {
  if (!settingsStore) return { success: false, error: 'Settings unavailable' };
  try {
    await settingsStore.updateStt({ activeProfileId: profileId });
    return { success: true };
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : 'Switch failed' };
  }
},
async () => {
  if (!settingsStore) return { enabled: false, provider: 'none' };
  const voice = settingsStore.current.voice;
  return { enabled: voice.liveCaptions?.enabled ?? false, provider: voice.liveCaptions?.provider ?? 'none' };
},
async (enabled: boolean, provider: string) => {
  if (!settingsStore) return { success: false, error: 'Settings unavailable' };
  try {
    await settingsStore.updateVoice({ liveCaptions: { ...settingsStore.current.voice.liveCaptions, enabled, provider } });
    return { success: true };
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : 'Save failed' };
  }
},
async () => {
  if (!settingsStore) return { enabled: false, text: '' };
  const context = settingsStore.current.context;
  return { enabled: context.enabled, text: context.text };
},
async (text: string) => {
  if (!settingsStore) return { success: false, error: 'Settings unavailable' };
  try {
    await settingsStore.updateContext({ text });
    return { success: true };
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : 'Save failed' };
  }
},
```

## Implementation Note

This is a large change (~400 lines). The combined HTML file `phone-remote-combined.html` contains the full phone remote interface with all tabs.

Test after implementation:
1. Desktop overlay Settings → Voice tab works
2. Phone remote shows all 5 tabs: Providers, Voice, API Keys, Context, Phone
3. Can switch providers from phone
4. Can configure voice settings from phone
5. Can edit context from phone
