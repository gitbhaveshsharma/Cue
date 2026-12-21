const token=new URLSearchParams(location.search).get('token');
const status=document.getElementById('state');
const notes=document.getElementById('notes');
const transcript=document.getElementById('transcript');
const listen=document.getElementById('listen');
const chatFeed=document.getElementById('chat-messages');
const quotaEl=document.getElementById('quota');
const connectionStatus=document.getElementById('connection-status');
const connectionText=document.getElementById('connection-text');
let activeTab='transcript';
let activeSettingsTab='keys';
let isConnected=false;

function compactCount(v){return v===null?'—':new Intl.NumberFormat(undefined,{notation:'compact',maximumFractionDigits:1}).format(v)}

function updateQuota(q){
  if(!q){quotaEl.textContent='API quota pending';return}
  if(q.tokensRemaining===null&&q.requestsRemaining===null){quotaEl.textContent=q.provider+' quota unavailable';return}
  quotaEl.textContent=q.provider+' · TPM '+compactCount(q.tokensRemaining)+'/'+compactCount(q.tokensLimit)+' · RPD '+compactCount(q.requestsRemaining)+'/'+compactCount(q.requestsLimit)
}

function updateConnectionStatus(connected){
  isConnected=connected;
  connectionStatus.className='connection-status '+(connected?'connected':'disconnected');
  connectionText.textContent=connected?'Connected':'Disconnected';
  if(!connected){connectionStatus.title='Click to retry connection';connectionStatus.style.cursor='pointer'}
  else{connectionStatus.title='Connected to overlay';connectionStatus.style.cursor='default'}
}

connectionStatus.addEventListener('click',()=>{if(!isConnected){connectionText.textContent='Retrying...';syncState()}});

async function send(payload,quiet=false){
  if(!token){if(!quiet)status.textContent='Pairing token missing.';return}
  if(!quiet)status.textContent='Sending…';
  try{
    const r=await fetch('/api/action',{method:'POST',headers:{'content-type':'application/json','authorization':'Bearer '+token},body:JSON.stringify(payload)});
    if(!r.ok)throw new Error('Request rejected');
    if(!quiet)status.textContent='Sent to overlay';
  }catch(e){status.textContent='Could not reach overlay.'}
}

document.getElementById('form').addEventListener('submit',e=>{
  e.preventDefault();
  if(notes.value.trim()){send({type:'message',text:notes.value.trim(),forAi:document.getElementById('for-ai').checked});notes.value=''}
});

const slider=document.getElementById('scroll');
let scrollTimer=0;
let lastScrollSent=0;
let scrollInFlight=false;
let pendingScroll=null;

function flushScroll(){
  if(scrollInFlight||!pendingScroll)return;
  scrollInFlight=true;
  const next=pendingScroll;
  pendingScroll=null;
  void send({type:'scrollTo',progress:next.progress,view:next.view},true).finally(()=>{scrollInFlight=false;if(pendingScroll)flushScroll()})
}

function queueScroll(){
  pendingScroll={progress:Number(slider.value)/1000,view:activeTab};
  if(scrollTimer)return;
  const delay=Math.max(0,20-(performance.now()-lastScrollSent));
  scrollTimer=setTimeout(()=>{scrollTimer=0;lastScrollSent=performance.now();flushScroll()},delay)
}

slider.addEventListener('input',queueScroll);
slider.addEventListener('change',()=>{
  if(scrollTimer){clearTimeout(scrollTimer);scrollTimer=0}
  pendingScroll={progress:Number(slider.value)/1000,view:activeTab};
  lastScrollSent=performance.now();
  flushScroll()
});

const auth={authorization:'Bearer '+token};
const mode=document.getElementById('click-through');
let lastChatFocus=0,pendingChatFocus=null,lastChatSnapshot='';

async function getJson(path){
  const r=await fetch(path,{headers:auth,cache:'no-store'});
  if(!r.ok)throw new Error('HTTP '+r.status);
  return r.json()
}

async function syncState(){
  try{
    const s=await getJson('/api/state');
    mode.checked=s.clickThrough;
    listen.textContent=s.listening?'Stop listening':'Start listening';
    document.getElementById('chat-warning').style.display=s.chatConfigured?'none':'block';
    if(s.chatFocus&&s.chatFocus.revision!==lastChatFocus){lastChatFocus=s.chatFocus.revision;pendingChatFocus=s.chatFocus.id;selectTab('chat')}
    if(s.quota)updateQuota(s.quota);
    updateConnectionStatus(true)
  }catch(e){updateConnectionStatus(false);status.textContent='Could not read state'}
}

async function refreshTranscript(){
  try{
    const lines=await getJson('/api/transcripts');
    transcript.value=lines.map(x=>new Date(x.at).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit',second:'2-digit'})+'  '+x.speaker+': '+x.text).join('\n');
    updateConnectionStatus(true)
  }catch(e){updateConnectionStatus(false);status.textContent='Could not load transcript'}
}

async function refreshChat(){
  try{
    const messages=await getJson('/api/chat');
    const snapshot=JSON.stringify(messages);
    if(snapshot!==lastChatSnapshot){
      const nearBottom=chatFeed.scrollHeight-chatFeed.scrollTop-chatFeed.clientHeight<40;
      chatFeed.replaceChildren();
      for(const item of messages){
        const bubble=document.createElement('article');
        bubble.id='chat-'+item.id;
        bubble.className='chat-message '+item.role;
        const label=document.createElement('span');
        label.className='chat-label';
        label.textContent=item.source==='phone'?'Phone':item.role==='assistant'?'AI':item.source==='voice'?'Voice':'You';
        bubble.append(label);
        bubble.append(document.createTextNode(item.text));
        chatFeed.appendChild(bubble)
      }
      lastChatSnapshot=snapshot;
      if(nearBottom)chatFeed.scrollTop=chatFeed.scrollHeight
    }
    if(pendingChatFocus){document.getElementById('chat-'+pendingChatFocus)?.scrollIntoView({block:'nearest'});pendingChatFocus=null}
    updateConnectionStatus(true)
  }catch(e){updateConnectionStatus(false);status.textContent='Could not load chat'}
}

function selectTab(tab){
  activeTab=tab;
  for(const name of ['transcript','chat','ocr']){
    document.getElementById(name+'-pane').hidden=tab!==name;
    document.getElementById('tab-'+name).classList.toggle('active',tab===name)
  }
  if(tab==='transcript')refreshTranscript();
  else if(tab==='chat')refreshChat();
  else refreshOcr()
}

document.getElementById('tab-transcript').addEventListener('click',()=>selectTab('transcript'));
document.getElementById('tab-chat').addEventListener('click',()=>selectTab('chat'));

const ocrText=document.getElementById('ocr-text'),ocrStatus=document.getElementById('ocr-status'),ocrCapture=document.getElementById('ocr-capture'),ocrSend=document.getElementById('ocr-send');
let ocrId=null,ocrBusy=false;

async function refreshOcr(){
  try{
    const s=await getJson('/api/ocr');
    ocrBusy=s.busy;
    ocrCapture.disabled=s.busy;
    const r=s.result;
    if(s.busy){ocrId=null;ocrText.value='';ocrStatus.textContent='Reading desktop…'}
    else if(r){
      if(r.id!==ocrId){ocrId=r.id;ocrText.value=r.text}
      ocrStatus.textContent=r.autoSent?'Sent to AI':(r.truncated?'Text shortened · ':'')+(r.durationMs/1000).toFixed(1)+'s'
    }else{ocrId=null;ocrStatus.textContent=s.notice||'Capture desktop'}
    ocrSend.disabled=s.busy||!r||r.autoSent||!ocrText.value.trim();
    updateConnectionStatus(true)
  }catch(e){updateConnectionStatus(false);ocrStatus.textContent='Could not load OCR state'}
}

async function ocrAction(payload){
  try{
    const r=await fetch('/api/action',{method:'POST',headers:{'content-type':'application/json','authorization':'Bearer '+token},body:JSON.stringify(payload)});
    if(!r.ok)throw new Error('Request rejected');
    await refreshOcr()
  }catch(e){ocrStatus.textContent='Could not reach overlay'}
}

document.getElementById('tab-ocr').addEventListener('click',()=>selectTab('ocr'));
ocrCapture.addEventListener('click',()=>{ocrCapture.disabled=true;ocrStatus.textContent='Starting OCR…';void ocrAction({type:'ocrCapture'})});
ocrText.addEventListener('input',()=>{ocrSend.disabled=ocrBusy||!ocrId||!ocrText.value.trim()});
ocrSend.addEventListener('click',()=>{if(!ocrId||!ocrText.value.trim())return;ocrSend.disabled=true;void ocrAction({type:'ocrSend',id:ocrId,text:ocrText.value.trim()})});

mode.addEventListener('change',()=>send({type:'clickThrough',enabled:mode.checked}).then(syncState));
listen.addEventListener('click',()=>send({type:'toggleListening'}).then(()=>setTimeout(syncState,250)));
document.getElementById('ask').addEventListener('click',()=>send({type:'askAI'}).then(()=>selectTab('chat')));
document.getElementById('refresh-transcript').addEventListener('click',refreshTranscript);
document.getElementById('copy-transcript').addEventListener('click',async()=>{
  await refreshTranscript();
  if(!transcript.value){status.textContent='No transcript yet';return}
  try{await navigator.clipboard.writeText(transcript.value);status.textContent='Transcript copied'}
  catch(e){transcript.focus();transcript.select();status.textContent='Transcript selected'}
});

// Settings panel
const settingsPanel=document.getElementById('settings-panel');
let editingKey=null;

function selectSettingsTab(tab){
  activeSettingsTab=tab;
  for(const t of ['providers','voice','keys','context','phone']){
    document.getElementById(t+'-pane').hidden=t!==tab;
    document.getElementById('settings-tab-'+t).classList.toggle('active',t===tab)
  }
  if(tab==='providers')loadProviders();
  else if(tab==='voice')loadVoiceSettings();
  else if(tab==='keys')loadApiKeys();
  else if(tab==='context')loadContext();
  else if(tab==='phone')loadPhoneInfo()
}

document.getElementById('settings-btn').addEventListener('click',()=>{settingsPanel.style.display='flex';selectSettingsTab('keys')});
document.getElementById('settings-close').addEventListener('click',()=>{settingsPanel.style.display='none';document.getElementById('key-edit').style.display='none';document.getElementById('key-list').style.display='block'});

document.getElementById('settings-tab-providers').addEventListener('click',()=>selectSettingsTab('providers'));
document.getElementById('settings-tab-voice').addEventListener('click',()=>selectSettingsTab('voice'));
document.getElementById('settings-tab-keys').addEventListener('click',()=>selectSettingsTab('keys'));
document.getElementById('settings-tab-context').addEventListener('click',()=>selectSettingsTab('context'));
document.getElementById('settings-tab-phone').addEventListener('click',()=>selectSettingsTab('phone'));

// Providers
async function loadProviders(){
  try{
    const llm=await getJson('/api/providers/llm');
    const stt=await getJson('/api/providers/stt');
    
    const llmList=document.getElementById('llm-list');
    llmList.innerHTML='';
    llm.forEach(p=>{
      const item=document.createElement('div');
      item.className='provider-item'+(p.active?' active':'');
      item.innerHTML='<div class="provider-item-info"><div class="provider-item-name">'+p.name+'</div><div class="provider-item-model">'+p.model+'</div></div>'+(p.active?'<span class="active-badge">Active</span>':'<button onclick="switchLlm(\''+p.id+'\')">Switch</button>');
      llmList.appendChild(item)
    });
    
    const sttList=document.getElementById('stt-list');
    sttList.innerHTML='';
    stt.forEach(p=>{
      const item=document.createElement('div');
      item.className='provider-item'+(p.active?' active':'');
      item.innerHTML='<div class="provider-item-info"><div class="provider-item-name">'+p.name+'</div><div class="provider-item-model">'+p.model+'</div></div>'+(p.active?'<span class="active-badge">Active</span>':'<button onclick="switchStt(\''+p.id+'\')">Switch</button>');
      sttList.appendChild(item)
    })
  }catch(e){status.textContent='Could not load providers'}
}

async function switchLlm(id){
  try{
    const r=await fetch('/api/providers/switch-llm',{method:'POST',headers:{'content-type':'application/json','authorization':'Bearer '+token},body:JSON.stringify({profileId:id})});
    const result=await r.json();
    if(result.success){status.textContent='LLM provider switched';loadProviders()}
    else status.textContent=result.error||'Switch failed'
  }catch(e){status.textContent='Could not switch provider'}
}

async function switchStt(id){
  try{
    const r=await fetch('/api/providers/switch-stt',{method:'POST',headers:{'content-type':'application/json','authorization':'Bearer '+token},body:JSON.stringify({profileId:id})});
    const result=await r.json();
    if(result.success){status.textContent='STT provider switched';loadProviders()}
    else status.textContent=result.error||'Switch failed'
  }catch(e){status.textContent='Could not switch provider'}
}

// Voice settings
async function loadVoiceSettings(){
  try{
    const v=await getJson('/api/voice/settings');
    document.getElementById('live-captions-enabled').checked=v.enabled;
    document.getElementById('live-captions-provider').value=v.provider;
    document.getElementById('live-captions-provider').disabled=!v.enabled
  }catch(e){status.textContent='Could not load voice settings'}
}

document.getElementById('live-captions-enabled').addEventListener('change',e=>{
  document.getElementById('live-captions-provider').disabled=!e.target.checked
});

document.getElementById('save-voice-settings').addEventListener('click',async()=>{
  try{
    const enabled=document.getElementById('live-captions-enabled').checked;
    const provider=document.getElementById('live-captions-provider').value;
    const r=await fetch('/api/voice/settings',{method:'POST',headers:{'content-type':'application/json','authorization':'Bearer '+token},body:JSON.stringify({enabled,provider})});
    const result=await r.json();
    if(result.success)status.textContent='Voice settings saved. Restart listening to apply.';
    else status.textContent=result.error||'Save failed'
  }catch(e){status.textContent='Could not save voice settings'}
});

// API Keys
async function loadApiKeys(){
  try{
    const keys=await getJson('/api/keys');
    const keyList=document.getElementById('key-list');
    keyList.innerHTML='';
    for(const k of keys){
      const item=document.createElement('div');
      item.className='key-item';
      item.innerHTML='<div class="key-item-info"><div class="key-item-label">'+k.label+'</div><div class="key-item-value">'+(k.value||'Not set')+'</div></div><button>'+(k.value?'Update':'Add')+'</button>';
      item.querySelector('button').addEventListener('click',()=>{
        editingKey=k;
        document.getElementById('key-edit-label').textContent=k.label;
        document.getElementById('key-input').value='';
        document.getElementById('key-error').style.display='none';
        document.getElementById('key-edit').style.display='block';
        document.getElementById('key-list').style.display='none'
      });
      keyList.appendChild(item)
    }
  }catch(e){status.textContent='Could not load keys'}
}

document.getElementById('key-cancel').addEventListener('click',()=>{
  document.getElementById('key-edit').style.display='none';
  document.getElementById('key-list').style.display='block';
  editingKey=null
});

document.getElementById('key-save').addEventListener('click',async()=>{
  if(!editingKey||!document.getElementById('key-input').value.trim())return;
  const saveBtn=document.getElementById('key-save');
  saveBtn.disabled=true;
  saveBtn.textContent='Verifying...';
  document.getElementById('key-error').style.display='none';
  try{
    const verifyRes=await fetch('/api/verify-key',{method:'POST',headers:{'content-type':'application/json','authorization':'Bearer '+token},body:JSON.stringify({name:editingKey.name,value:document.getElementById('key-input').value.trim()})});
    const vr=await verifyRes.json();
    if(!vr.valid){
      document.getElementById('key-error').textContent=vr.error||'Invalid API key';
      document.getElementById('key-error').style.display='block';
      saveBtn.disabled=false;
      saveBtn.textContent='Save';
      return
    }
    const saveRes=await fetch('/api/save-key',{method:'POST',headers:{'content-type':'application/json','authorization':'Bearer '+token},body:JSON.stringify({name:editingKey.name,value:document.getElementById('key-input').value.trim()})});
    const sr=await saveRes.json();
    if(!sr.success){
      document.getElementById('key-error').textContent=sr.error||'Failed to save';
      document.getElementById('key-error').style.display='block';
      saveBtn.disabled=false;
      saveBtn.textContent='Save';
      return
    }
    status.textContent='API key saved';
    document.getElementById('key-edit').style.display='none';
    document.getElementById('key-list').style.display='block';
    editingKey=null;
    loadApiKeys()
  }catch(e){
    document.getElementById('key-error').textContent='Network error';
    document.getElementById('key-error').style.display='block'
  }finally{
    saveBtn.disabled=false;
    saveBtn.textContent='Save'
  }
});

// Context
async function loadContext(){
  try{
    const c=await getJson('/api/context');
    document.getElementById('context-enabled').checked=c.enabled;
    document.getElementById('context-text').value=c.text;
    document.getElementById('context-text').disabled=!c.enabled;
    document.getElementById('save-context').disabled=!c.enabled
  }catch(e){status.textContent='Could not load context'}
}

document.getElementById('context-enabled').addEventListener('change',e=>{
  document.getElementById('context-text').disabled=!e.target.checked;
  document.getElementById('save-context').disabled=!e.target.checked
});

document.getElementById('save-context').addEventListener('click',async()=>{
  try{
    const text=document.getElementById('context-text').value;
    const r=await fetch('/api/context',{method:'POST',headers:{'content-type':'application/json','authorization':'Bearer '+token},body:JSON.stringify({text})});
    const result=await r.json();
    if(result.success)status.textContent='Context saved';
    else status.textContent=result.error||'Save failed'
  }catch(e){status.textContent='Could not save context'}
});

// Phone info
async function loadPhoneInfo(){
  const qrDisplay=document.getElementById('qr-display');
  const urlDisplay=document.getElementById('pairing-url-display');
  qrDisplay.innerHTML='<p style="color:#98a2b2;font-size:14px;">This IS the phone remote. Scan the QR code from the desktop overlay to connect.</p>';
  urlDisplay.textContent=location.origin+location.pathname+location.search
}

syncState();
refreshTranscript();
refreshChat();
setInterval(syncState,2500);
setInterval(()=>{
  if(activeTab==='transcript')refreshTranscript();
  else if(activeTab==='chat')refreshChat();
  else refreshOcr()
},1500);
