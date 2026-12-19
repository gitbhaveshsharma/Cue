import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import os from 'node:os';
import type { ChatMessage, ChatQuota, OcrSnapshot, VoiceState, VoiceTranscript } from '../../shared/voiceProtocol';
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
<meta name="color-scheme" content="dark"><title>Cue Remote</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#10141d;color:#f2f5f8;font:16px system-ui,sans-serif;padding:0 0 180px;min-height:100vh}
main{max-width:520px;margin:0 auto;padding:20px}
.top{display:flex;align-items:center;justify-content:space-between;padding:16px 0;border-bottom:1px solid #2b3340}.brand{display:flex;align-items:center;gap:10px}.brand svg{width:30px;height:30px;flex-shrink:0}.brand h1{font-size:20px;margin:0;font-weight:700}.header-right{display:flex;align-items:center;gap:12px}.connection-status{display:flex;align-items:center;gap:6px;font-size:12px;padding:6px 10px;border-radius:6px;background:#191f2a;border:1px solid #303948}.connection-dot{width:8px;height:8px;border-radius:50%;background:#98a2b2}.connection-status.connected .connection-dot{background:#2bca88;box-shadow:0 0 8px #2bca88}.connection-status.disconnected{cursor:pointer}.connection-status.disconnected:hover{border-color:#4bd897}.quota{font-size:11px;color:#98a2b2;text-align:right}.settings-btn{background:transparent;border:1px solid #303948;color:#98a2b2;padding:8px 12px;font-size:18px;border-radius:8px;cursor:pointer}
textarea{width:100%;min-height:180px;resize:vertical;background:#191f2a;border:1px solid #333d4c;border-radius:12px;color:#fff;padding:13px;font:16px/1.5 system-ui,sans-serif;margin-top:20px;outline:none}textarea:focus{border-color:#4bd897}
button{border:0;border-radius:10px;background:#2bca88;color:#07160f;font-weight:700;font-size:15px;padding:13px 16px;cursor:pointer}.send{width:100%;margin-top:9px}
.bottom-bar{position:fixed;bottom:0;left:0;right:0;background:#0d1118;border-top:1px solid #2b3340;padding:12px 20px;z-index:100}.bottom-bar-inner{max-width:520px;margin:0 auto}.scrollbox{padding:0;background:transparent;border:0}.scrollbox label{font-size:13px;font-weight:600;display:block;margin-bottom:8px;color:#98a2b2}.scrollbox input{width:100%;accent-color:#40d493}.scroll-caption{display:flex;justify-content:space-between;color:#8994a4;font-size:12px;margin-top:4px}.state{min-height:18px;margin-top:8px;color:#92a0af;font-size:12px}
.mode-row{display:flex;align-items:center;justify-content:space-between;margin-top:16px;padding:14px;border:1px solid #303948;border-radius:12px;background:#191f2a}.mode-row span{font-size:13px;font-weight:600}.mode-row input{width:40px;height:22px;accent-color:#40d493}
.actions{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:16px}.actions button{font-size:14px}.actions .secondary{background:#293341;color:#e9eef4}.transcript{width:100%;height:240px;resize:vertical;background:#191f2a;border:1px solid #333d4c;border-radius:12px;color:#e9eef4;padding:12px;font:14px/1.5 system-ui,sans-serif;margin-top:10px;white-space:pre-wrap}
.warning{display:none;margin-top:10px;padding:10px;border:1px solid #705723;border-radius:8px;color:#f1d99e;font-size:13px;line-height:1.4}
.tabs{display:flex;gap:8px;margin-top:14px}.tabs button{flex:1;background:#252d39;color:#bdc7d3}.tabs button.active{background:#2bca88;color:#07160f}.pane[hidden]{display:none}.chat-feed{height:280px;overflow:auto;padding:10px;border:1px solid #303948;border-radius:12px;background:#191f2a;margin-top:10px}.chat-message{max-width:90%;margin:0 0 10px;padding:9px 11px;border-radius:12px;background:#293341;white-space:pre-wrap;overflow-wrap:anywhere;font-size:14px;line-height:1.45}.chat-message.user{margin-left:auto;background:#1c4234}.chat-message.assistant{margin-right:auto}.chat-label{display:block;margin-bottom:3px;color:#a7b4c4;font-size:10px;text-transform:uppercase}.chat-form textarea{min-height:72px;margin-top:10px}.chat-form button{width:100%;margin-top:7px}
.chat-submit-row{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-top:8px}.chat-submit-row label{display:flex;align-items:center;gap:7px;color:#c3cbd6;font-size:14px}.chat-submit-row input{width:20px;height:20px;accent-color:#40d493}.chat-submit-row button{width:auto;margin:0}
.markdown{white-space:normal}.markdown h4{margin:12px 0 5px;font-size:1.05em;color:#8ee7b9}.markdown p{margin:5px 0}.markdown ul,.markdown ol{margin:5px 0;padding-left:22px}.markdown pre{overflow:auto;white-space:pre-wrap;background:#10141d;padding:8px;border-radius:6px}.markdown code{background:#10141d;padding:1px 3px;border-radius:3px}
.markdown{min-width:0;line-height:1.65}.markdown h4:first-child{margin-top:0}.markdown-table{max-width:100%;overflow-x:auto;margin:10px 0;border:1px solid #394553;border-radius:8px}.markdown table{width:100%;border-collapse:collapse;text-align:left}.markdown th,.markdown td{padding:8px 10px;border-bottom:1px solid #394553;vertical-align:top;min-width:90px}.markdown th{background:#293746;color:#b5eccc}.markdown tr:last-child td{border-bottom:0}.markdown td pre{margin:0;min-width:130px}.markdown li{margin:3px 0}
.settings-panel{position:fixed;top:0;left:0;right:0;bottom:0;background:rgba(0,0,0,0.85);z-index:200;display:flex;align-items:center;justify-content:center;padding:20px}.settings-content{background:#191f2a;border:1px solid #303948;border-radius:12px;padding:20px;max-width:400px;width:100%;max-height:80vh;overflow-y:auto}.settings-header{display:flex;align-items:center;justify-content:space-between;margin-bottom:16px}.settings-header h2{margin:0;font-size:18px}.settings-header button{background:transparent;border:0;color:#98a2b2;font-size:24px;cursor:pointer;padding:0;line-height:1}.key-list{margin:16px 0}.key-item{display:flex;align-items:center;justify-content:space-between;padding:12px;border:1px solid #303948;border-radius:8px;margin-bottom:8px;background:#0d1118}.key-item-info{flex:1}.key-item-label{font-size:13px;font-weight:600;margin-bottom:4px}.key-item-value{font-size:11px;color:#98a2b2}.key-item button{background:#293341;color:#e9eef4;padding:8px 12px;font-size:13px}.key-edit{padding:16px;border:1px solid #303948;border-radius:8px;background:#0d1118}.key-edit label{display:block;font-size:13px;font-weight:600;margin-bottom:8px}.key-edit input{width:100%;background:#191f2a;border:1px solid #333d4c;border-radius:8px;color:#fff;padding:10px;font:14px system-ui,sans-serif;outline:none}.key-edit input:focus{border-color:#4bd897}.error-text{color:#f78181;font-size:12px;margin:8px 0 0}.key-actions{display:flex;gap:8px;margin-top:12px}.key-actions button{flex:1}
</style></head><body><main><header class="top"><div class="brand"><svg viewBox="0 0 256 256" width="30" height="30" fill="none"><defs><radialGradient id="fur-main" cx="44%" cy="28%" r="72%"><stop offset="0%" stop-color="#4DFF9F"/><stop offset="48%" stop-color="#22C973"/><stop offset="100%" stop-color="#118248"/></radialGradient><radialGradient id="fur-body" cx="45%" cy="25%" r="75%"><stop offset="0%" stop-color="#3FE88E"/><stop offset="55%" stop-color="#1DB566"/><stop offset="100%" stop-color="#0E6F3D"/></radialGradient><radialGradient id="cream-soft" cx="50%" cy="32%" r="72%"><stop offset="0%" stop-color="#FFFFFF"/><stop offset="68%" stop-color="#ECF4EF"/><stop offset="100%" stop-color="#C6D6CE"/></radialGradient><linearGradient id="ear-inner" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#E7F2EC"/><stop offset="100%" stop-color="#B9CCC2"/></linearGradient><linearGradient id="hp-shell" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#2C3D36"/><stop offset="50%" stop-color="#101815"/><stop offset="100%" stop-color="#050807"/></linearGradient><radialGradient id="eye-warm" cx="45%" cy="55%" r="55%"><stop offset="0%" stop-color="#52260F"/><stop offset="58%" stop-color="#1E0E06"/><stop offset="100%" stop-color="#080504"/></radialGradient><radialGradient id="floor-shadow" cx="50%" cy="50%" r="50%"><stop offset="0%" stop-color="#22FF88" stop-opacity="0.28"/><stop offset="100%" stop-color="#22FF88" stop-opacity="0"/></radialGradient><filter id="neon-glow" x="-60%" y="-60%" width="220%" height="220%"><feGaussianBlur stdDeviation="2.6" result="blur"/><feMerge><feMergeNode in="blur"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs><ellipse cx="128" cy="222" rx="72" ry="12" fill="url(#floor-shadow)"/><g><path d="M150 202 C176 218 214 206 213 176 C212 162 204 150 198 152 C188 155 170 166 154 176 Z" fill="url(#fur-body)"/><path d="M198 152 C189 155 179 160 172 166 C177 166 181 171 183 173 C188 170 194 173 196 177 C200 175 206 180 208 186 C211 182 213 178 213 173 C212 161 205 150 198 152 Z" fill="url(#cream-soft)"/></g><path d="M74 96 C74 52 182 52 182 96" stroke="#18231F" stroke-width="11" stroke-linecap="round"/><path d="M80 90 C84 55 172 55 176 90" stroke="#354A42" stroke-width="2.5" stroke-linecap="round" opacity="0.7"/><path d="M98 164 C84 182 78 212 96 220 C112 226 144 226 160 220 C178 212 172 182 158 164 Z" fill="url(#fur-body)"/><ellipse cx="128" cy="200" rx="22" ry="20" fill="url(#cream-soft)"/><path d="M111 163 C111 174 118 180 122 174 C124 184 132 184 134 174 C138 180 145 174 145 163 Z" fill="url(#cream-soft)"/><path d="M96 172 C88 184 92 200 112 200 C119 200 122 192 117 187 C110 181 106 175 104 169 Z" fill="url(#fur-main)"/><path d="M160 172 C168 184 164 200 144 200 C137 200 134 192 139 187 C146 181 150 175 152 169 Z" fill="url(#fur-main)"/><ellipse cx="107" cy="218" rx="13" ry="7.5" fill="url(#fur-main)"/><ellipse cx="149" cy="218" rx="13" ry="7.5" fill="url(#fur-main)"/><path d="M68 96 C54 68 54 34 68 32 C84 30 108 56 114 78 Z" fill="url(#fur-main)"/><path d="M72 86 C64 68 65 46 73 45 C82 44 98 62 103 78 Z" fill="url(#ear-inner)"/><path d="M82 69 C76 68 74 74 79 77 C74 79 76 85 83 84 Z" fill="url(#cream-soft)"/><path d="M188 96 C202 68 202 34 188 32 C172 30 148 56 142 78 Z" fill="url(#fur-main)"/><path d="M184 86 C192 68 191 46 183 45 C174 44 158 62 153 78 Z" fill="url(#ear-inner)"/><path d="M174 69 C180 68 182 74 177 77 C182 79 180 85 173 84 Z" fill="url(#cream-soft)"/><path d="M128 64 C166 64 190 88 192 114 C194 120 202 126 196 132 C202 138 194 148 178 156 C160 166 142 169 128 169 C114 169 96 166 78 156 C62 148 54 138 60 132 C54 126 62 120 64 114 C66 88 90 64 128 64 Z" fill="url(#fur-main)"/><path d="M62 134 C58 140 66 149 80 156 C98 165 114 169 128 169 C142 169 158 165 176 156 C190 149 198 140 194 134 C180 126 164 126 150 134 C142 139 135 137 128 134 C121 137 114 139 106 134 C92 126 76 126 62 134 Z" fill="url(#cream-soft)"/><ellipse cx="66" cy="103" rx="10" ry="18" transform="rotate(14 66 103)" fill="#183326"/><ellipse cx="60" cy="104" rx="9" ry="16" transform="rotate(14 60 104)" fill="url(#hp-shell)"/><ellipse cx="190" cy="103" rx="10" ry="18" transform="rotate(-14 190 103)" fill="#183326"/><ellipse cx="196" cy="104" rx="9" ry="16" transform="rotate(-14 196 104)" fill="url(#hp-shell)"/><rect x="195" y="97" width="3.6" height="12" rx="1.8" transform="rotate(-14 196.8 103)" fill="#22FF88" filter="url(#neon-glow)"/><ellipse cx="101" cy="123" rx="10.5" ry="11" fill="url(#eye-warm)"/><circle cx="104.5" cy="118.5" r="3.4" fill="#FFFFFF"/><circle cx="97.5" cy="126.5" r="1.4" fill="#D5FFEA" opacity="0.55"/><ellipse cx="155" cy="123" rx="10.5" ry="11" fill="url(#eye-warm)"/><circle cx="158.5" cy="118.5" r="3.4" fill="#FFFFFF"/><circle cx="151.5" cy="126.5" r="1.4" fill="#D5FFEA" opacity="0.55"/><ellipse cx="128" cy="136.5" rx="7.2" ry="4.8" fill="#0B1310"/><ellipse cx="126" cy="135" rx="2.4" ry="1.1" fill="#4E665B" opacity="0.65"/><path d="M117 146.5 C121 151.5 125.5 151 128 145.5 C130.5 151 135 151.5 139 146.5" stroke="#0D1914" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg><h1>Cue</h1></div><div class="header-right"><div class="connection-status" id="connection-status" title="Click to retry connection"><div class="connection-dot"></div><span id="connection-text">Connecting...</span></div><div class="quota" id="quota">API quota pending</div><button class="settings-btn" id="settings-btn" aria-label="Settings">⚙</button></div></header>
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
<div id="chat-warning" class="warning">Ask AI needs the chat API key configured on the desktop. The ElevenLabs key is for transcription only.</div>
</main>
<div class="bottom-bar"><div class="bottom-bar-inner"><div class="scrollbox"><label for="scroll">Overlay scroll position</label><input id="scroll" type="range" min="0" max="1000" value="0"><div class="scroll-caption"><span>Top</span><span>Bottom</span></div></div><div id="state" class="state" role="status"></div></div></div>
<div id="settings-panel" class="settings-panel" style="display:none"><div class="settings-content"><div class="settings-header"><h2>API Keys</h2><button id="settings-close" aria-label="Close">×</button></div><div id="key-list" class="key-list"></div><div id="key-edit" class="key-edit" style="display:none"><label id="key-edit-label">API Key</label><input type="text" id="key-input" placeholder="Enter API key"><p class="error-text" id="key-error" style="display:none"></p><div class="key-actions"><button id="key-cancel" class="secondary">Cancel</button><button id="key-save">Save</button></div></div></div></div>
<script>
const token=new URLSearchParams(location.search).get('token');const status=document.getElementById('state');const notes=document.getElementById('notes');const transcript=document.getElementById('transcript');const listen=document.getElementById('listen');const chatFeed=document.getElementById('chat-messages');const quotaEl=document.getElementById('quota');const connectionStatus=document.getElementById('connection-status');const connectionText=document.getElementById('connection-text');let activeTab='transcript';let isConnected=false;
const markdownToHtml = ${markdownToHtml.toString()};
function compactCount(v){return v===null?'—':new Intl.NumberFormat(undefined,{notation:'compact',maximumFractionDigits:1}).format(v)}
function updateQuota(q){if(!q){quotaEl.textContent='API quota pending';return}if(q.tokensRemaining===null&&q.requestsRemaining===null){quotaEl.textContent=q.provider+' quota unavailable';return}quotaEl.textContent=q.provider+' · TPM '+compactCount(q.tokensRemaining)+'/'+compactCount(q.tokensLimit)+' · RPD '+compactCount(q.requestsRemaining)+'/'+compactCount(q.requestsLimit)}
function updateConnectionStatus(connected){isConnected=connected;connectionStatus.className='connection-status '+(connected?'connected':'disconnected');connectionText.textContent=connected?'Connected':'Disconnected';if(!connected){connectionStatus.title='Click to retry connection';connectionStatus.style.cursor='pointer'}else{connectionStatus.title='Connected to overlay';connectionStatus.style.cursor='default'}}
connectionStatus.addEventListener('click',()=>{if(!isConnected){connectionText.textContent='Retrying...';syncState()}});
async function send(payload,quiet=false){if(!token){if(!quiet)status.textContent='Pairing token missing. Re-scan the QR code.';return}if(!quiet)status.textContent='Sending…';try{const r=await fetch('/api/action',{method:'POST',headers:{'content-type':'application/json','authorization':'Bearer '+token},body:JSON.stringify(payload)});if(!r.ok)throw new Error('Request rejected');if(!quiet)status.textContent='Sent to overlay';}catch(e){status.textContent='Could not reach overlay. Check that both devices are on the same network.'}}
document.getElementById('form').addEventListener('submit',e=>{e.preventDefault();if(notes.value.trim()){send({type:'message',text:notes.value.trim(),forAi:document.getElementById('for-ai').checked});notes.value=''}});const slider=document.getElementById('scroll');let scrollTimer=0;let lastScrollSent=0;let scrollInFlight=false;let pendingScroll=null;function flushScroll(){if(scrollInFlight||!pendingScroll)return;scrollInFlight=true;const next=pendingScroll;pendingScroll=null;void send({type:'scrollTo',progress:next.progress,view:next.view},true).finally(()=>{scrollInFlight=false;if(pendingScroll)flushScroll()})}function queueScroll(){pendingScroll={progress:Number(slider.value)/1000,view:activeTab};if(scrollTimer)return;const delay=Math.max(0,20-(performance.now()-lastScrollSent));scrollTimer=setTimeout(()=>{scrollTimer=0;lastScrollSent=performance.now();flushScroll()},delay)}slider.addEventListener('input',queueScroll);slider.addEventListener('change',()=>{if(scrollTimer){clearTimeout(scrollTimer);scrollTimer=0}pendingScroll={progress:Number(slider.value)/1000,view:activeTab};lastScrollSent=performance.now();flushScroll()});
const auth={authorization:'Bearer '+token};const mode=document.getElementById('click-through');let lastChatFocus=0,pendingChatFocus=null,lastChatSnapshot='';async function getJson(path){const r=await fetch(path,{headers:auth,cache:'no-store'});if(!r.ok)throw new Error('HTTP '+r.status+' '+await r.text());return r.json()}
async function syncState(){try{const s=await getJson('/api/state');mode.checked=s.clickThrough;listen.textContent=s.listening?'Stop listening':'Start listening';document.getElementById('chat-warning').style.display=s.chatConfigured?'none':'block';if(s.chatFocus&&s.chatFocus.revision!==lastChatFocus){lastChatFocus=s.chatFocus.revision;pendingChatFocus=s.chatFocus.id;selectTab('chat')}if(s.quota)updateQuota(s.quota);updateConnectionStatus(true)}catch(e){updateConnectionStatus(false);status.textContent='Could not read overlay state: '+(e instanceof Error?e.message:'network error')}}
async function refreshTranscript(){try{const lines=await getJson('/api/transcripts');transcript.value=lines.map(x=>new Date(x.at).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit',second:'2-digit'})+'  '+x.speaker+': '+x.text).join('\\n');updateConnectionStatus(true)}catch(e){updateConnectionStatus(false);status.textContent='Could not load transcript.'}}
async function refreshChat(){try{const messages=await getJson('/api/chat');const snapshot=JSON.stringify(messages);if(snapshot!==lastChatSnapshot){const nearBottom=chatFeed.scrollHeight-chatFeed.scrollTop-chatFeed.clientHeight<40;chatFeed.replaceChildren();for(const item of messages){const bubble=document.createElement('article');bubble.id='chat-'+item.id;bubble.className='chat-message '+item.role;const label=document.createElement('span');label.className='chat-label';label.textContent=item.source==='phone'?'Phone':item.role==='assistant'?'AI':item.source==='voice'?'Voice':'You';bubble.append(label);if(item.role==='assistant'){const body=document.createElement('div');body.className='markdown';body.innerHTML=markdownToHtml(item.text);bubble.append(body)}else bubble.append(document.createTextNode(item.text));chatFeed.appendChild(bubble)}lastChatSnapshot=snapshot;if(nearBottom)chatFeed.scrollTop=chatFeed.scrollHeight}if(pendingChatFocus){document.getElementById('chat-'+pendingChatFocus)?.scrollIntoView({block:'nearest'});pendingChatFocus=null}updateConnectionStatus(true)}catch(e){updateConnectionStatus(false);status.textContent='Could not load chat: '+(e instanceof Error?e.message:'network error')}}
function selectTab(tab){activeTab=tab;for(const name of ['transcript','chat','ocr']){document.getElementById(name+'-pane').hidden=tab!==name;document.getElementById('tab-'+name).classList.toggle('active',tab===name)}if(tab==='transcript')refreshTranscript();else if(tab==='chat')refreshChat();else refreshOcr()}
document.getElementById('tab-transcript').addEventListener('click',()=>selectTab('transcript'));document.getElementById('tab-chat').addEventListener('click',()=>selectTab('chat'));
const ocrText=document.getElementById('ocr-text'),ocrStatus=document.getElementById('ocr-status'),ocrCapture=document.getElementById('ocr-capture'),ocrSend=document.getElementById('ocr-send');let ocrId=null,ocrBusy=false;
async function refreshOcr(){try{const s=await getJson('/api/ocr');ocrBusy=s.busy;ocrCapture.disabled=s.busy;const r=s.result;if(s.busy){ocrId=null;ocrText.value='';ocrStatus.textContent='Reading desktop…'}else if(r){if(r.id!==ocrId){ocrId=r.id;ocrText.value=r.text}ocrStatus.textContent=r.autoSent?'Sent to AI':(r.truncated?'Captured text shortened.':'Captured text')+' · '+(r.durationMs/1000).toFixed(1)+'s';}else{ocrId=null;ocrStatus.textContent=s.notice||'Capture the desktop display selected in settings.'}ocrSend.disabled=s.busy||!r||r.autoSent||!ocrText.value.trim();updateConnectionStatus(true)}catch(e){updateConnectionStatus(false);ocrStatus.textContent='Could not load OCR state.'}}
async function ocrAction(payload){try{const r=await fetch('/api/action',{method:'POST',headers:{'content-type':'application/json','authorization':'Bearer '+token},body:JSON.stringify(payload)});if(!r.ok)throw new Error('Request rejected');await refreshOcr()}catch(e){ocrStatus.textContent='Could not reach the overlay.'}}
document.getElementById('tab-ocr').addEventListener('click',()=>selectTab('ocr'));
ocrCapture.addEventListener('click',()=>{ocrCapture.disabled=true;ocrStatus.textContent='Starting OCR…';void ocrAction({type:'ocrCapture'})});
ocrText.addEventListener('input',()=>{ocrSend.disabled=ocrBusy||!ocrId||!ocrText.value.trim()});
ocrSend.addEventListener('click',()=>{if(!ocrId||!ocrText.value.trim())return;ocrSend.disabled=true;void ocrAction({type:'ocrSend',id:ocrId,text:ocrText.value.trim()})});
mode.addEventListener('change',()=>send({type:'clickThrough',enabled:mode.checked}).then(syncState));listen.addEventListener('click',()=>send({type:'toggleListening'}).then(()=>setTimeout(syncState,250)));document.getElementById('ask').addEventListener('click',()=>send({type:'askAI'}).then(()=>selectTab('chat')));document.getElementById('refresh-transcript').addEventListener('click',refreshTranscript);
document.getElementById('copy-transcript').addEventListener('click',async()=>{await refreshTranscript();if(!transcript.value){status.textContent='No transcript to copy yet.';return}try{await navigator.clipboard.writeText(transcript.value);status.textContent='Transcript copied.'}catch(e){transcript.focus();transcript.select();status.textContent='Transcript selected. Use your phone’s Copy command.'}});
syncState();refreshTranscript();refreshChat();setInterval(syncState,2500);setInterval(()=>{if(activeTab==='transcript')refreshTranscript();else if(activeTab==='chat')refreshChat();else refreshOcr()},1500);
const settingsPanel=document.getElementById('settings-panel'),keyList=document.getElementById('key-list'),keyEdit=document.getElementById('key-edit'),keyInput=document.getElementById('key-input'),keyError=document.getElementById('key-error'),keyEditLabel=document.getElementById('key-edit-label');let editingKey=null;
document.getElementById('settings-btn').addEventListener('click',async()=>{settingsPanel.style.display='flex';try{const keys=await getJson('/api/keys');keyList.innerHTML='';for(const k of keys){const item=document.createElement('div');item.className='key-item';item.innerHTML='<div class="key-item-info"><div class="key-item-label">'+k.label+'</div><div class="key-item-value">'+(k.value||'Not set')+'</div></div><button>'+(k.value?'Update':'Add')+'</button>';item.querySelector('button').addEventListener('click',()=>{editingKey=k;keyEditLabel.textContent=k.label;keyInput.value='';keyError.style.display='none';keyEdit.style.display='block';keyList.style.display='none'});keyList.appendChild(item)}}catch(e){status.textContent='Could not load keys'}});
document.getElementById('settings-close').addEventListener('click',()=>{settingsPanel.style.display='none';keyEdit.style.display='none';keyList.style.display='block'});
document.getElementById('key-cancel').addEventListener('click',()=>{keyEdit.style.display='none';keyList.style.display='block';editingKey=null});
document.getElementById('key-save').addEventListener('click',async()=>{if(!editingKey||!keyInput.value.trim())return;const saveBtn=document.getElementById('key-save');saveBtn.disabled=true;saveBtn.textContent='Verifying...';keyError.style.display='none';try{const verifyRes=await fetch('/api/verify-key',{method:'POST',headers:{'content-type':'application/json','authorization':'Bearer '+token},body:JSON.stringify({name:editingKey.name,value:keyInput.value.trim()})});const vr=await verifyRes.json();if(!vr.valid){keyError.textContent=vr.error||'Invalid API key';keyError.style.display='block';saveBtn.disabled=false;saveBtn.textContent='Save';return}const saveRes=await fetch('/api/save-key',{method:'POST',headers:{'content-type':'application/json','authorization':'Bearer '+token},body:JSON.stringify({name:editingKey.name,value:keyInput.value.trim()})});const sr=await saveRes.json();if(!sr.success){keyError.textContent=sr.error||'Failed to save';keyError.style.display='block';saveBtn.disabled=false;saveBtn.textContent='Save';return}status.textContent='API key saved';keyEdit.style.display='none';keyList.style.display='block';editingKey=null;document.getElementById('settings-btn').click()}catch(e){keyError.textContent='Network error';keyError.style.display='block'}finally{saveBtn.disabled=false;saveBtn.textContent='Save'}});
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
    private readonly getApiKeys: () => Promise<Array<{ name: string; label: string; value: string }>>,
    private readonly saveApiKey: (name: string, value: string) => Promise<{ success: boolean; error?: string }>,
    private readonly verifyApiKey: (name: string, value: string) => Promise<{ valid: boolean; error?: string }>,
    private readonly getQuota: () => ChatQuota | null,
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
        if (!res.writableEnded) respond(res, 200, JSON.stringify({ clickThrough: this.getClickThrough(), listening: this.getVoiceState().state === 'listening', chatConfigured, chatFocus: this.getChatFocus(), quota: this.getQuota() }), 'application/json; charset=utf-8');
      }).catch(() => respond(res, 200, JSON.stringify({ clickThrough: this.getClickThrough(), listening: this.getVoiceState().state === 'listening', chatConfigured: false, chatFocus: this.getChatFocus(), quota: this.getQuota() }), 'application/json; charset=utf-8'));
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
    if (req.method === 'GET' && requestUrl.pathname === '/api/keys') {
      if (!originMatches(req, origin, false)) return respond(res, 403, 'Origin rejected');
      const authorization = req.headers.authorization ?? '';
      const token = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
      if (!safeTokenEquals(token, this.token)) return respond(res, 401, 'Pairing token rejected');
      void this.getApiKeys().then((keys) => respond(res, 200, JSON.stringify(keys), 'application/json; charset=utf-8')).catch(() => respond(res, 500, 'Internal error'));
      return;
    }
    if (req.method === 'POST' && requestUrl.pathname === '/api/verify-key') {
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
          const payload = JSON.parse(body) as { name?: unknown; value?: unknown };
          if (typeof payload.name === 'string' && typeof payload.value === 'string') {
            void this.verifyApiKey(payload.name, payload.value).then((result) => respond(res, 200, JSON.stringify(result), 'application/json; charset=utf-8')).catch(() => respond(res, 500, 'Internal error'));
          } else {
            respond(res, 400, 'Invalid request');
          }
        } catch {
          respond(res, 400, 'Invalid JSON');
        }
      });
      return;
    }
    if (req.method === 'POST' && requestUrl.pathname === '/api/save-key') {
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
          const payload = JSON.parse(body) as { name?: unknown; value?: unknown };
          if (typeof payload.name === 'string' && typeof payload.value === 'string') {
            void this.saveApiKey(payload.name, payload.value).then((result) => respond(res, 200, JSON.stringify(result), 'application/json; charset=utf-8')).catch(() => respond(res, 500, 'Internal error'));
          } else {
            respond(res, 400, 'Invalid request');
          }
        } catch {
          respond(res, 400, 'Invalid JSON');
        }
      });
      return;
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
