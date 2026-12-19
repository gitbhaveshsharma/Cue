import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import os from 'node:os';
import type { ChatMessage, OcrSnapshot, VoiceState, VoiceTranscript } from '../../shared/voiceProtocol';
import { markdownToHtml } from '../../shared/markdown';

export type RemoteAction =
  | { type: 'scrollTo'; progress: number; view: 'transcript' | 'chat' }
  | { type: 'message'; text: string; forAi: boolean }
  | { type: 'clickThrough'; enabled: boolean }
  | { type: 'toggleListening' }
  | { type: 'askAI' }
  | { type: 'ocrCapture' }
  | { type: 'ocrSend'; id: string; text: string };

export type PhonePairing = {
  url: string;
  host: string;
};

const PHONE_PAGE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
<meta name="color-scheme" content="dark"><title>Overlay remote</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#10141d;color:#f2f5f8;font:16px system-ui,sans-serif;padding:20px;min-height:100vh}
main{max-width:520px;margin:0 auto}.top{padding:10px 0 20px;border-bottom:1px solid #2b3340}.eyebrow{color:#5be4a0;font-size:11px;letter-spacing:1.5px;font-weight:700}h1{font-size:24px;margin:6px 0}.muted{color:#98a2b2;font-size:14px;line-height:1.45}
textarea{width:100%;min-height:180px;resize:vertical;background:#191f2a;border:1px solid #333d4c;border-radius:12px;color:#fff;padding:13px;font:16px/1.5 system-ui,sans-serif;margin-top:20px;outline:none}textarea:focus{border-color:#4bd897}
button{border:0;border-radius:10px;background:#2bca88;color:#07160f;font-weight:700;font-size:15px;padding:13px 16px;cursor:pointer}.send{width:100%;margin-top:9px}.scrollbox{margin-top:25px;padding:14px;border:1px solid #303948;border-radius:12px;background:#191f2a}.scrollbox label{font-size:13px;font-weight:600}.scrollbox input{width:100%;margin:18px 0 5px;accent-color:#40d493}.scroll-caption{display:flex;justify-content:space-between;color:#8994a4;font-size:12px}.state{min-height:22px;margin-top:12px;color:#92a0af;font-size:13px}
.mode-row{display:flex;align-items:center;justify-content:space-between;margin-top:16px;padding:14px;border:1px solid #303948;border-radius:12px;background:#191f2a}.mode-row span{font-size:13px;font-weight:600}.mode-row input{width:40px;height:22px;accent-color:#40d493}
.actions{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:16px}.actions button{font-size:14px}.actions .secondary{background:#293341;color:#e9eef4}.transcript{width:100%;height:240px;resize:vertical;background:#191f2a;border:1px solid #333d4c;border-radius:12px;color:#e9eef4;padding:12px;font:14px/1.5 system-ui,sans-serif;margin-top:10px;white-space:pre-wrap}
.warning{display:none;margin-top:10px;padding:10px;border:1px solid #705723;border-radius:8px;color:#f1d99e;font-size:13px;line-height:1.4}
.tabs{display:flex;gap:8px;margin-top:14px}.tabs button{flex:1;background:#252d39;color:#bdc7d3}.tabs button.active{background:#2bca88;color:#07160f}.pane[hidden]{display:none}.chat-feed{height:280px;overflow:auto;padding:10px;border:1px solid #303948;border-radius:12px;background:#191f2a;margin-top:10px}.chat-message{max-width:90%;margin:0 0 10px;padding:9px 11px;border-radius:12px;background:#293341;white-space:pre-wrap;overflow-wrap:anywhere;font-size:14px;line-height:1.45}.chat-message.user{margin-left:auto;background:#1c4234}.chat-message.assistant{margin-right:auto}.chat-label{display:block;margin-bottom:3px;color:#a7b4c4;font-size:10px;text-transform:uppercase}.chat-form textarea{min-height:72px;margin-top:10px}.chat-form button{width:100%;margin-top:7px}
.chat-submit-row{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-top:8px}.chat-submit-row label{display:flex;align-items:center;gap:7px;color:#c3cbd6;font-size:14px}.chat-submit-row input{width:20px;height:20px;accent-color:#40d493}.chat-submit-row button{width:auto;margin:0}
.markdown{white-space:normal}.markdown h4{margin:12px 0 5px;font-size:1.05em;color:#8ee7b9}.markdown p{margin:5px 0}.markdown ul,.markdown ol{margin:5px 0;padding-left:22px}.markdown pre{overflow:auto;white-space:pre-wrap;background:#10141d;padding:8px;border-radius:6px}.markdown code{background:#10141d;padding:1px 3px;border-radius:3px}
.markdown{min-width:0;line-height:1.65}.markdown h4:first-child{margin-top:0}.markdown-table{max-width:100%;overflow-x:auto;margin:10px 0;border:1px solid #394553;border-radius:8px}.markdown table{width:100%;border-collapse:collapse;text-align:left}.markdown th,.markdown td{padding:8px 10px;border-bottom:1px solid #394553;vertical-align:top;min-width:90px}.markdown th{background:#293746;color:#b5eccc}.markdown tr:last-child td{border-bottom:0}.markdown td pre{margin:0;min-width:130px}.markdown li{margin:3px 0}
</style></head><body><main><header class="top"><div class="eyebrow">OVERLAY HELPER</div><h1>Phone remote</h1><div class="muted">Send messages to the overlay and control its scroll position.</div></header>
<nav class="tabs"><button id="tab-transcript" class="active" type="button">Transcript</button><button id="tab-chat" type="button">Chat</button><button id="tab-ocr" type="button">OCR</button></nav>
<section id="transcript-pane" class="pane">
<div class="actions"><button class="secondary" id="refresh-transcript" type="button">Refresh</button><button class="secondary" id="copy-transcript" type="button">Copy transcript</button></div>
<textarea class="transcript" id="transcript" readonly aria-label="Transcript from overlay" placeholder="Transcript will appear here"></textarea>
</section>
<section id="chat-pane" class="pane" hidden>
<div class="chat-feed" id="chat-messages" aria-live="polite"></div>
<form id="form" class="chat-form"><textarea id="notes" maxlength="5000" placeholder="Write a message…"></textarea><div class="chat-submit-row"><label for="for-ai"><input id="for-ai" type="checkbox"> For AI</label><button class="send" type="submit">Send message</button></div></form>
</section>
<section id="ocr-pane" class="pane" hidden>
<div class="actions"><button id="ocr-capture" type="button">Capture desktop</button><button class="secondary" id="ocr-send" type="button" disabled>Send to AI</button></div>
<div id="ocr-status" class="state" role="status"></div>
<textarea class="transcript" id="ocr-text" maxlength="50000" aria-label="Edit captured text" placeholder="Captured text will appear here."></textarea>
</section>
<section class="actions"><button id="listen" type="button">Start listening</button><button class="secondary" id="ask" type="button">Ask AI</button></section>
<section class="mode-row"><span>Click-through</span><input id="click-through" type="checkbox" aria-label="Toggle click-through"></section>
<section class="scrollbox"><label for="scroll">Overlay scroll position</label><input id="scroll" type="range" min="0" max="1000" value="0"><div class="scroll-caption"><span>Top</span><span>Bottom</span></div></section>
<div id="chat-warning" class="warning">Ask AI needs the chat API key configured on the desktop. The ElevenLabs key is for transcription only.</div>
<div id="state" class="state" role="status"></div>
<script>
const token=new URLSearchParams(location.search).get('token');const status=document.getElementById('state');const notes=document.getElementById('notes');const transcript=document.getElementById('transcript');const listen=document.getElementById('listen');const chatFeed=document.getElementById('chat-messages');let activeTab='transcript';
const markdownToHtml = ${markdownToHtml.toString()};
async function send(payload,quiet=false){if(!token){if(!quiet)status.textContent='Pairing token missing. Re-scan the QR code.';return}if(!quiet)status.textContent='Sending…';try{const r=await fetch('/api/action',{method:'POST',headers:{'content-type':'application/json','authorization':'Bearer '+token},body:JSON.stringify(payload)});if(!r.ok)throw new Error('Request rejected');if(!quiet)status.textContent='Sent to overlay';}catch(e){status.textContent='Could not reach overlay. Check that both devices are on the same network.'}}
document.getElementById('form').addEventListener('submit',e=>{e.preventDefault();if(notes.value.trim()){send({type:'message',text:notes.value.trim(),forAi:document.getElementById('for-ai').checked});notes.value=''}});const slider=document.getElementById('scroll');let scrollTimer=0;let lastScrollSent=0;let scrollInFlight=false;let pendingScroll=null;function flushScroll(){if(scrollInFlight||!pendingScroll)return;scrollInFlight=true;const next=pendingScroll;pendingScroll=null;void send({type:'scrollTo',progress:next.progress,view:next.view},true).finally(()=>{scrollInFlight=false;if(pendingScroll)flushScroll()})}function queueScroll(){pendingScroll={progress:Number(slider.value)/1000,view:activeTab};if(scrollTimer)return;const delay=Math.max(0,20-(performance.now()-lastScrollSent));scrollTimer=setTimeout(()=>{scrollTimer=0;lastScrollSent=performance.now();flushScroll()},delay)}slider.addEventListener('input',queueScroll);slider.addEventListener('change',()=>{if(scrollTimer){clearTimeout(scrollTimer);scrollTimer=0}pendingScroll={progress:Number(slider.value)/1000,view:activeTab};lastScrollSent=performance.now();flushScroll()});
const auth={authorization:'Bearer '+token};const mode=document.getElementById('click-through');let lastChatFocus=0,pendingChatFocus=null,lastChatSnapshot='';async function getJson(path){const r=await fetch(path,{headers:auth,cache:'no-store'});if(!r.ok)throw new Error('HTTP '+r.status+' '+await r.text());return r.json()}
async function syncState(){try{const s=await getJson('/api/state');mode.checked=s.clickThrough;listen.textContent=s.listening?'Stop listening':'Start listening';document.getElementById('chat-warning').style.display=s.chatConfigured?'none':'block';if(s.chatFocus&&s.chatFocus.revision!==lastChatFocus){lastChatFocus=s.chatFocus.revision;pendingChatFocus=s.chatFocus.id;selectTab('chat')}}catch(e){status.textContent='Could not read overlay state: '+(e instanceof Error?e.message:'network error')}}
async function refreshTranscript(){try{const lines=await getJson('/api/transcripts');transcript.value=lines.map(x=>new Date(x.at).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit',second:'2-digit'})+'  '+x.speaker+': '+x.text).join('\\n')}catch(e){status.textContent='Could not load transcript.'}}
async function refreshChat(){try{const messages=await getJson('/api/chat');const snapshot=JSON.stringify(messages);if(snapshot!==lastChatSnapshot){const nearBottom=chatFeed.scrollHeight-chatFeed.scrollTop-chatFeed.clientHeight<40;chatFeed.replaceChildren();for(const item of messages){const bubble=document.createElement('article');bubble.id='chat-'+item.id;bubble.className='chat-message '+item.role;const label=document.createElement('span');label.className='chat-label';label.textContent=item.source==='phone'?'Phone':item.role==='assistant'?'AI':item.source==='voice'?'Voice':'You';bubble.append(label);if(item.role==='assistant'){const body=document.createElement('div');body.className='markdown';body.innerHTML=markdownToHtml(item.text);bubble.append(body)}else bubble.append(document.createTextNode(item.text));chatFeed.appendChild(bubble)}lastChatSnapshot=snapshot;if(nearBottom)chatFeed.scrollTop=chatFeed.scrollHeight}if(pendingChatFocus){document.getElementById('chat-'+pendingChatFocus)?.scrollIntoView({block:'nearest'});pendingChatFocus=null}}catch(e){status.textContent='Could not load chat: '+(e instanceof Error?e.message:'network error')}}
function selectTab(tab){activeTab=tab;for(const name of ['transcript','chat','ocr']){document.getElementById(name+'-pane').hidden=tab!==name;document.getElementById('tab-'+name).classList.toggle('active',tab===name)}if(tab==='transcript')refreshTranscript();else if(tab==='chat')refreshChat();else refreshOcr()}
document.getElementById('tab-transcript').addEventListener('click',()=>selectTab('transcript'));document.getElementById('tab-chat').addEventListener('click',()=>selectTab('chat'));
const ocrText=document.getElementById('ocr-text'),ocrStatus=document.getElementById('ocr-status'),ocrCapture=document.getElementById('ocr-capture'),ocrSend=document.getElementById('ocr-send');let ocrId=null,ocrBusy=false;
async function refreshOcr(){try{const s=await getJson('/api/ocr');ocrBusy=s.busy;ocrCapture.disabled=s.busy;const r=s.result;if(s.busy){ocrId=null;ocrText.value='';ocrStatus.textContent='Reading desktop…'}else if(r){if(r.id!==ocrId){ocrId=r.id;ocrText.value=r.text}ocrStatus.textContent=r.autoSent?'Sent to AI':(r.truncated?'Captured text shortened.':'Captured text')+' · '+(r.durationMs/1000).toFixed(1)+'s';}else{ocrId=null;ocrStatus.textContent=s.notice||'Capture the desktop display selected in settings.'}ocrSend.disabled=s.busy||!r||r.autoSent||!ocrText.value.trim()}catch(e){ocrStatus.textContent='Could not load OCR state.'}}
async function ocrAction(payload){try{const r=await fetch('/api/action',{method:'POST',headers:{'content-type':'application/json','authorization':'Bearer '+token},body:JSON.stringify(payload)});if(!r.ok)throw new Error('Request rejected');await refreshOcr()}catch(e){ocrStatus.textContent='Could not reach the overlay.'}}
document.getElementById('tab-ocr').addEventListener('click',()=>selectTab('ocr'));
ocrCapture.addEventListener('click',()=>{ocrCapture.disabled=true;ocrStatus.textContent='Starting OCR…';void ocrAction({type:'ocrCapture'})});
ocrText.addEventListener('input',()=>{ocrSend.disabled=ocrBusy||!ocrId||!ocrText.value.trim()});
ocrSend.addEventListener('click',()=>{if(!ocrId||!ocrText.value.trim())return;ocrSend.disabled=true;void ocrAction({type:'ocrSend',id:ocrId,text:ocrText.value.trim()})});
mode.addEventListener('change',()=>send({type:'clickThrough',enabled:mode.checked}).then(syncState));listen.addEventListener('click',()=>send({type:'toggleListening'}).then(()=>setTimeout(syncState,250)));document.getElementById('ask').addEventListener('click',()=>send({type:'askAI'}).then(()=>selectTab('chat')));document.getElementById('refresh-transcript').addEventListener('click',refreshTranscript);
document.getElementById('copy-transcript').addEventListener('click',async()=>{await refreshTranscript();if(!transcript.value){status.textContent='No transcript to copy yet.';return}try{await navigator.clipboard.writeText(transcript.value);status.textContent='Transcript copied.'}catch(e){transcript.focus();transcript.select();status.textContent='Transcript selected. Use your phone’s Copy command.'}});
syncState();refreshTranscript();refreshChat();setInterval(syncState,2500);setInterval(()=>{if(activeTab==='transcript')refreshTranscript();else if(activeTab==='chat')refreshChat();else refreshOcr()},1500);
</script></main></body></html>`;

function privateIpv4Addresses(): string[] {
  const result: string[] = [];
  for (const records of Object.values(os.networkInterfaces())) {
    for (const record of records ?? []) {
      if (record.family !== 'IPv4' || record.internal) continue;
      const ip = record.address;
      if (/^10\./.test(ip) || /^192\.168\./.test(ip) || /^172\.(1[6-9]|2\d|3[01])\./.test(ip)) {
        result.push(ip);
      }
    }
  }
  return result;
}

function safeTokenEquals(provided: string, expected: Buffer): boolean {
  if (!/^[0-9a-f]{64}$/i.test(provided)) return false;
  const candidate = Buffer.from(provided, 'hex');
  return candidate.length === expected.length && timingSafeEqual(candidate, expected);
}

function originMatches(req: IncomingMessage, expected: string, required: boolean): boolean {
  const supplied = req.headers.origin;
  return supplied === undefined ? !required : supplied === expected;
}

function respond(res: ServerResponse, status: number, body: string, contentType = 'text/plain; charset=utf-8'): void {
  res.writeHead(status, {
    'Content-Type': contentType,
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  });
  res.end(body);
}

export class PhoneBridge {
  private server: Server | null = null;
  private token = randomBytes(32);
  private pairing: PhonePairing | null = null;

  constructor(
    private readonly onAction: (action: RemoteAction) => void,
    private readonly getClickThrough: () => boolean,
    private readonly getVoiceState: () => VoiceState,
    private readonly getTranscripts: () => VoiceTranscript[],
    private readonly getChatMessages: () => ChatMessage[],
    private readonly isChatConfigured: () => Promise<boolean>,
    private readonly getOcr: () => OcrSnapshot,
    private readonly getChatFocus: () => { id: string; revision: number } | null,
  ) {}

  async start(): Promise<PhonePairing> {
    if (this.server && this.pairing) return this.pairing;
    const hosts = privateIpv4Addresses();
    if (hosts.length === 0) throw new Error('No private IPv4 network address is available. Connect to a private Wi-Fi or LAN network.');

    this.token = randomBytes(32);
    const expectedHost = hosts[0];
    const server = createServer((req, res) => this.handleRequest(req, res, expectedHost));
    await new Promise<void>((resolve, reject) => {
      const onError = (error: Error) => reject(error);
      server.once('error', onError);
      server.listen(0, expectedHost, () => {
        server.off('error', onError);
        resolve();
      });
    });
    this.server = server;
    const address = server.address();
    if (!address || typeof address === 'string') {
      await this.stop();
      throw new Error('Could not determine the phone companion address.');
    }
    const origin = `http://${expectedHost}:${address.port}`;
    this.pairing = { url: `${origin}/?token=${this.token.toString('hex')}`, host: origin };
    return this.pairing;
  }

  async stop(): Promise<void> {
    const server = this.server;
    this.server = null;
    this.pairing = null;
    this.token.fill(0);
    if (server?.listening) await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  private handleRequest(req: IncomingMessage, res: ServerResponse, expectedHost: string): void {
    const address = this.server?.address();
    const port = address && typeof address !== 'string' ? address.port : 0;
    const origin = `http://${expectedHost}:${port}`;
    const hostHeader = req.headers.host;
    if (hostHeader !== `${expectedHost}:${port}`) return respond(res, 403, 'Forbidden');

    const requestUrl = new URL(req.url ?? '/', origin);
    if (req.method === 'GET' && requestUrl.pathname === '/') {
      return respond(res, 200, PHONE_PAGE, 'text/html; charset=utf-8');
    }
    if (req.method === 'GET' && requestUrl.pathname === '/api/state') {
      if (!originMatches(req, origin, false)) return respond(res, 403, 'Origin rejected');
      const authorization = req.headers.authorization ?? '';
      const token = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
      if (!safeTokenEquals(token, this.token)) return respond(res, 401, 'Pairing token rejected');
      void this.isChatConfigured().then((chatConfigured) => {
        if (!res.writableEnded) respond(res, 200, JSON.stringify({ clickThrough: this.getClickThrough(), listening: this.getVoiceState().state === 'listening', chatConfigured, chatFocus: this.getChatFocus() }), 'application/json; charset=utf-8');
      }).catch(() => respond(res, 200, JSON.stringify({ clickThrough: this.getClickThrough(), listening: this.getVoiceState().state === 'listening', chatConfigured: false, chatFocus: this.getChatFocus() }), 'application/json; charset=utf-8'));
      return;
    }
    if (req.method === 'GET' && requestUrl.pathname === '/api/transcripts') {
      if (!originMatches(req, origin, false)) return respond(res, 403, 'Origin rejected');
      const authorization = req.headers.authorization ?? '';
      const token = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
      if (!safeTokenEquals(token, this.token)) return respond(res, 401, 'Pairing token rejected');
      return respond(res, 200, JSON.stringify(this.getTranscripts()), 'application/json; charset=utf-8');
    }
    if (req.method === 'GET' && requestUrl.pathname === '/api/chat') {
      if (!originMatches(req, origin, false)) return respond(res, 403, 'Origin rejected');
      const authorization = req.headers.authorization ?? '';
      const token = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
      if (!safeTokenEquals(token, this.token)) return respond(res, 401, 'Pairing token rejected');
      return respond(res, 200, JSON.stringify(this.getChatMessages()), 'application/json; charset=utf-8');
    }
    if (req.method === 'GET' && requestUrl.pathname === '/api/ocr') {
      if (!originMatches(req, origin, false)) return respond(res, 403, 'Origin rejected');
      const authorization = req.headers.authorization ?? '';
      const token = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
      if (!safeTokenEquals(token, this.token)) return respond(res, 401, 'Pairing token rejected');
      return respond(res, 200, JSON.stringify(this.getOcr()), 'application/json; charset=utf-8');
    }
    if (req.method !== 'POST' || requestUrl.pathname !== '/api/action') return respond(res, 404, 'Not found');
    if (!originMatches(req, origin, true)) return respond(res, 403, 'Origin rejected');

    const authorization = req.headers.authorization ?? '';
    const token = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
    if (!safeTokenEquals(token, this.token)) return respond(res, 401, 'Pairing token rejected');

    let body = '';
    let tooLarge = false;
    req.setEncoding('utf8');
    req.on('data', (chunk: string) => {
      if (tooLarge) return;
      body += chunk;
      if (Buffer.byteLength(body, 'utf8') > 310000) {
        tooLarge = true;
        respond(res, 413, 'Request too large');
        req.destroy();
      }
    });
    req.on('end', () => {
      if (tooLarge || res.writableEnded) return;
      try {
        const payload = JSON.parse(body) as { type?: unknown; progress?: unknown; text?: unknown; enabled?: unknown; forAi?: unknown; view?: unknown; id?: unknown };
        if (payload.type === 'ocrCapture') {
          this.onAction({ type: 'ocrCapture' });
          return respond(res, 200, 'OK');
        }
        if (payload.type === 'ocrSend' && typeof payload.id === 'string' && payload.id.length <= 80
          && typeof payload.text === 'string' && payload.text.trim().length > 0 && payload.text.length <= 50000) {
          this.onAction({ type: 'ocrSend', id: payload.id, text: payload.text });
          return respond(res, 200, 'OK');
        }
        if (payload.type === 'toggleListening' || payload.type === 'askAI') {
          this.onAction({ type: payload.type });
          return respond(res, 200, 'OK');
        }
        if (payload.type === 'clickThrough' && typeof payload.enabled === 'boolean') {
          this.onAction({ type: 'clickThrough', enabled: payload.enabled });
          return respond(res, 200, 'OK');
        }
        if (payload.type === 'scrollTo' && typeof payload.progress === 'number' && payload.progress >= 0 && payload.progress <= 1
          && (payload.view === undefined || payload.view === 'transcript' || payload.view === 'chat')) {
          this.onAction({ type: 'scrollTo', progress: payload.progress, view: payload.view === 'chat' ? 'chat' : 'transcript' });
          return respond(res, 200, 'OK');
        }
        if (payload.type === 'message' && typeof payload.text === 'string' && payload.text.trim().length > 0 && payload.text.length <= 5000
          && (payload.forAi === undefined || typeof payload.forAi === 'boolean')) {
          this.onAction({ type: 'message', text: payload.text.trim(), forAi: payload.forAi === true });
          return respond(res, 200, 'OK');
        }
        return respond(res, 400, 'Invalid action');
      } catch {
        return respond(res, 400, 'Invalid JSON');
      }
    });
  }
}
