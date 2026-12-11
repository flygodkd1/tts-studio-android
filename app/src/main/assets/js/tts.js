// tts.js — SRT/TXT parser, ElevenLabs generate flow, history
function parseSRT(srt){
  return srt.replace(/\d+\s*\n\d{2}:\d{2}:\d{2},\d{3} --> .+\n/g,'').replace(/\n{2,}/g,'\n').trim();
}
function loadFile(file, textarea){
  const reader = new FileReader();
  reader.onload = e => {
    let txt = e.target.result;
    if(file.name.endsWith('.srt')) txt = parseSRT(txt);
    textarea.value = txt;
    textarea.dispatchEvent(new Event('input'));
  };
  reader.readAsText(file);
}
function getHistory(){ try{ return JSON.parse(localStorage.getItem('tts_history')||'[]'); }catch(e){ return []; } }
function saveHistory(item){
  const h = getHistory();
  h.unshift({...item, at: Date.now()});
  const trimmed = h.slice(0,20);
  try{ localStorage.setItem('tts_history', JSON.stringify(trimmed)); }
  catch(e){ localStorage.setItem('tts_history', JSON.stringify(trimmed.map(({audio,...rest})=>rest))); }
  renderHistory();
}
function renderHistory(){
  const box = document.getElementById('history');
  if(!box) return;
  const h = getHistory();
  if(!h.length){ box.innerHTML = '<p style="color:#a3a3a3;font-size:13px">No history yet.</p>'; return; }
  box.innerHTML = h.map(it=>`
    <div class="card" style="margin-bottom:10px">
      <div style="font-size:13px;color:#a3a3a3">${new Date(it.at).toLocaleString()} • ${it.voiceName||''}</div>
      <div style="margin:6px 0;font-size:14px">${(it.text||'').slice(0,120).replace(/</g,'&lt;')}</div>
      ${it.audio ? `<audio controls src="${it.audio}" style="width:100%"></audio>
      <button class="btn btn-gray" type="button" onclick="saveHistAudio(${it.at})">⬇ MP3 သိမ်း (Downloads)</button>` : '<div style="font-size:12px;color:#a3a3a3">(audio too large to keep in history)</div>'}
      ${it.srt ? `<button class="btn btn-gray" type="button" style="margin-top:8px" onclick="saveHistSRT(${it.at})">⬇ SRT သိမ်း (Downloads)</button>` : ''}
    </div>`).join('');
}
window.TTS = { parseSRT, loadFile, saveHistory, renderHistory };

// --- Save files into the phone's Downloads via the native bridge ---
function utf8B64(s){ return btoa(unescape(encodeURIComponent(s))); }
// Saves are serialized through a queue: the native bridge streams into ONE
// temp file, so two saves must never overlap.
let _saveQueue = Promise.resolve();
function saveViaBridge(name, mime, b64){
  const p = _saveQueue.then(()=> _saveViaBridgeNow(name, mime, b64));
  _saveQueue = p.catch(()=>{});
  return p;
}
async function _saveViaBridgeNow(name, mime, b64){
  // Chunked save: a single giant base64 string silently fails across the JS
  // bridge for big audio files, so stream it in 256 KB pieces instead.
  if(window.AndroidSave && AndroidSave.saveStart){
    try{
      if(!AndroidSave.saveStart(name, mime)) throw new Error('start');
      const CH = 262144;
      for(let i = 0; i < b64.length; i += CH){
        if(!AndroidSave.saveChunk(b64.substr(i, CH))){ AndroidSave.saveCancel(); throw new Error('chunk'); }
        if(b64.length > CH) await new Promise(r => setTimeout(r, 0));
      }
      AndroidSave.saveFinish();
      return true;
    }catch(e){ /* fall through to the one-shot path */ }
  }
  if(window.AndroidSave){ window.AndroidSave.saveBase64(name, mime, b64); return true; }
  const a = document.createElement('a');
  a.href = 'data:' + mime + ';base64,' + b64; a.download = name; a.click();
  return false;
}
function saveHistAudio(at){
  const it = getHistory().find(x => x.at === at);
  if(it && it.audio) saveViaBridge('tts-' + at + '.mp3', 'audio/mpeg', it.audio.split(',')[1]);
}
function saveHistSRT(at){
  const it = getHistory().find(x => x.at === at);
  if(it && it.srt) saveViaBridge('tts-' + at + '.srt', 'text/plain', utf8B64(it.srt));
}
window.saveHistAudio = saveHistAudio; window.saveHistSRT = saveHistSRT;

// --- Voice Library: named voices, stored on this phone ---
function getMyVoices(){ try{ return JSON.parse(localStorage.getItem('tts_my_voices') || '[]'); }catch(e){ return []; } }
function setMyVoices(v){ localStorage.setItem('tts_my_voices', JSON.stringify(v)); renderVoiceLib(); }
function addMyVoice(id, name){
  if(!id) return;
  const v = getMyVoices().filter(x => x.id !== id);
  v.unshift({ id, name: name || 'My Voice', at: Date.now() });
  setMyVoices(v);
}
function useVoice(id){
  localStorage.setItem('tts_custom_voice', id);
  const cv = document.getElementById('custom-voice'); if(cv) cv.value = id;
  const sel = document.getElementById('myVoiceSel'); if(sel) sel.value = id;
  const nm = (getMyVoices().find(x => x.id === id) || {}).name || '';
  alert(`✅ "${nm}" အသံကို ရွေးထားပြီ — Generate မှာ ဒီ အသံနဲ့ ထုတ်မယ်`);
}
async function delVoice(id){
  const alsoCloud = confirm('ElevenLabs account ထဲမှာပါ အပြီးတိုင် ဖျက်မလား?\n\nOK = နှစ်နေရာလုံး ဖျက် (slot လည်း လွတ်မယ်)\nCancel = app ထဲကပဲ ဖျက် (Sync ရင် ပြန် ပေါ်လာမယ်)');
  if(alsoCloud){
    const key = window.Keys.eleven();
    if(!key){ alert('❌ ElevenLabs မှာ ဖျက်ဖို့ API Key လိုတယ် — app ထဲကပဲ ဖျက်လိုက်မယ်'); }
    else {
      try{
        const r = await fetch(`https://api.elevenlabs.io/v1/voices/${id}`, { method:'DELETE', headers:{ 'xi-api-key': key } });
        if(!r.ok) throw new Error('ElevenLabs ' + r.status);
        alert('✅ ElevenLabs မှာပါ ဖျက်ပြီးပြီ');
      }catch(e){ alert('❌ ElevenLabs မှာ ဖျက် မရဘူး: ' + e.message + '\n— app ထဲကတော့ ဖျက်လိုက်မယ်'); }
    }
  }
  setMyVoices(getMyVoices().filter(x => x.id !== id));
  if(localStorage.getItem('tts_custom_voice') === id){
    localStorage.removeItem('tts_custom_voice');
    const cv = document.getElementById('custom-voice'); if(cv) cv.value = '';
    const sel = document.getElementById('myVoiceSel'); if(sel) sel.value = '';
  }
}
async function renameVoice(id){
  const cur = (getMyVoices().find(x => x.id === id) || {}).name || '';
  const nm = prompt('နာမည် အသစ် ရိုက်ပါ (ElevenLabs မှာပါ ပြောင်းပေးမယ်)', cur);
  if(!nm || !nm.trim() || nm.trim() === cur) return;
  const name = nm.trim();
  const v = getMyVoices().map(x => x.id === id ? { ...x, name } : x);
  setMyVoices(v);
  const key = window.Keys.eleven();
  if(key){
    try{
      const fd = new FormData(); fd.append('name', name);
      const r = await fetch(`https://api.elevenlabs.io/v1/voices/${id}/edit`, { method:'POST', headers:{ 'xi-api-key': key }, body: fd });
      if(!r.ok) throw new Error('ElevenLabs ' + r.status);
      alert('✅ နာမည် ပြောင်းပြီးပြီ (app + ElevenLabs နှစ်ခုလုံး)');
    }catch(e){ alert('App ထဲမှာ ပြောင်းပြီးပြီ — ElevenLabs ဘက် မပြောင်းရသေးဘူး: ' + e.message); }
  }
}
window.useVoice = useVoice; window.delVoice = delVoice; window.renameVoice = renameVoice;
function esc(s){ return String(s || '').replace(/</g,'&lt;').replace(/"/g,'&quot;'); }
function renderVoiceLib(){
  const box = document.getElementById('voiceLib');
  const sel = document.getElementById('myVoiceSel');
  const v = getMyVoices();
  const cur = localStorage.getItem('tts_custom_voice') || '';
  if(sel){
    sel.innerHTML = '<option value="">— မရွေးထားဘူး (အပေါ်က Voice သုံးမယ်) —</option>' +
      v.map(x => `<option value="${esc(x.id)}" ${x.id === cur ? 'selected' : ''}>${esc(x.name)}</option>`).join('');
  }
  if(!box) return;
  if(!v.length){ box.innerHTML = '<p style="color:#a3a3a3;font-size:13px">သိမ်းထားတဲ့ အသံ မရှိသေးဘူး — Train လုပ်ရင် ဒီမှာ auto ပေါ်မယ်၊ ဒါမှမဟုတ် ElevenLabs က ဆွဲယူပါ။</p>'; return; }
  box.innerHTML = v.map(x => `
    <div style="border:1px solid #333;border-radius:10px;padding:10px;margin-bottom:8px">
      <div style="font-size:15px">🎙 ${esc(x.name)} ${x.id === cur ? '<span style="color:#4ade80;font-size:12px">• အခု သုံးနေတာ</span>' : ''}</div>
      <div style="font-size:11px;color:#a3a3a3;word-break:break-all">${esc(x.id)}</div>
      <div style="margin-top:8px">
        <button class="btn btn-gray" type="button" style="width:auto;padding:8px 14px" onclick="useVoice('${esc(x.id)}')">ဒီ အသံ သုံး</button>
        <button class="btn btn-gray" type="button" style="width:auto;padding:8px 14px" onclick="renameVoice('${esc(x.id)}')">✏️ နာမည်ပြင်</button>
        <button class="btn btn-gray" type="button" style="width:auto;padding:8px 14px" onclick="delVoice('${esc(x.id)}')">ဖျက်</button>
      </div>
    </div>`).join('');
}
async function syncVoices(){
  const st = document.getElementById('sync-status');
  const key = window.Keys.eleven();
  const setS = (t,c)=>{ if(st){ st.textContent = t; st.style.color = c || '#a3a3a3'; } };
  if(!key){ setS('❌ API page မှာ ElevenLabs Key အရင် ထည့်ပါ','#f87171'); return; }
  setS('⏳ ElevenLabs က အသံတွေ ဆွဲယူနေတယ်…');
  try{
    const r = await fetch('https://api.elevenlabs.io/v1/voices', { headers:{ 'xi-api-key': key } });
    const j = await r.json().catch(()=>({}));
    if(!r.ok) throw new Error('ElevenLabs ' + r.status);
    const mine = (j.voices || []).filter(x => x.category === 'cloned' || x.category === 'generated');
    if(!mine.length){ setS('Account ထဲမှာ Clone အသံ မတွေ့ဘူး — အရင် Train လုပ်ပါ'); return; }
    const existing = getMyVoices();
    const ids = new Set(existing.map(x => x.id));
    let added = 0;
    for(const vo of mine){ if(!ids.has(vo.voice_id)){ existing.push({ id: vo.voice_id, name: vo.name || 'My Voice', at: Date.now() }); added++; } }
    setMyVoices(existing);
    setS(`✅ အသံ ${mine.length} ခု တွေ့တယ် (အသစ် ${added} ခု ထည့်ပြီး)`, '#4ade80');
  }catch(e){ setS('❌ ' + e.message, '#f87171'); }
}
document.addEventListener('DOMContentLoaded', ()=>{
  renderVoiceLib();
  const sb = document.getElementById('syncVoicesBtn'); if(sb) sb.addEventListener('click', syncVoices);
  const ab = document.getElementById('mvAddBtn');
  if(ab) ab.addEventListener('click', ()=>{
    const nm = document.getElementById('mv-name').value.trim();
    const id = document.getElementById('mv-id').value.trim();
    if(!id){ alert('Voice ID အရင် ထည့်ပါ'); return; }
    addMyVoice(id, nm || 'My Voice'); useVoice(id);
    document.getElementById('mv-name').value = ''; document.getElementById('mv-id').value = '';
  });
  const sel = document.getElementById('myVoiceSel');
  if(sel) sel.addEventListener('change', ()=>{
    if(sel.value){ localStorage.setItem('tts_custom_voice', sel.value); const cv = document.getElementById('custom-voice'); if(cv) cv.value = sel.value; }
    else { localStorage.removeItem('tts_custom_voice'); const cv = document.getElementById('custom-voice'); if(cv) cv.value = ''; }
    renderVoiceLib();
  });
});

// --- WAV + SRT mode helpers ---
let lastResult = null;
function fmtTs(sec){
  const ms = Math.round(sec * 1000);
  const p = (n,l)=>String(n).padStart(l,'0');
  return `${p(Math.floor(ms/3600000),2)}:${p(Math.floor(ms%3600000/60000),2)}:${p(Math.floor(ms%60000/1000),2)},${p(ms%1000,3)}`;
}
function cuesFromAlignment(al){
  const chars = al.characters || [], st = al.character_start_times_seconds || [], en = al.character_end_times_seconds || [];
  const cues = []; let cur = '', curStart = null, lastEnd = 0;
  const flush = ()=>{ const t = cur.trim(); if(t && curStart !== null) cues.push({ start: curStart, end: Math.max(lastEnd, curStart + 0.3), text: t }); cur = ''; curStart = null; };
  for(let i = 0; i < chars.length; i++){
    const c = chars[i];
    if(curStart === null){ if(!c.trim()) continue; curStart = st[i]; }
    cur += c; if(typeof en[i] === 'number') lastEnd = en[i];
    const dur = lastEnd - (curStart ?? lastEnd);
    if(c === '။' || c === '\n') flush();
    else if(cur.length >= 30 && (c === ' ' || c === '၊')) flush();
    else if(dur > 6 && c === ' ') flush();
  }
  flush();
  return cues;
}
function buildSRT(al){ return srtFromCues(cuesFromAlignment(al)); }
function pcmB64ToWavB64(pcmB64){
  const bin = atob(pcmB64); const pcm = new Uint8Array(bin.length);
  for(let i = 0; i < bin.length; i++) pcm[i] = bin.charCodeAt(i);
  const wav = new Uint8Array(44 + pcm.length); const dv = new DataView(wav.buffer);
  const wstr = (o,s)=>{ for(let i = 0; i < s.length; i++) dv.setUint8(o + i, s.charCodeAt(i)); };
  wstr(0,'RIFF'); dv.setUint32(4, 36 + pcm.length, true); wstr(8,'WAVE'); wstr(12,'fmt ');
  dv.setUint32(16,16,true); dv.setUint16(20,1,true); dv.setUint16(22,1,true);
  dv.setUint32(24,44100,true); dv.setUint32(28,88200,true); dv.setUint16(32,2,true); dv.setUint16(34,16,true);
  wstr(36,'data'); dv.setUint32(40, pcm.length, true); wav.set(pcm, 44);
  let out = ''; const CH = 0x8000;
  for(let i = 0; i < wav.length; i += CH) out += String.fromCharCode.apply(null, wav.subarray(i, i + CH));
  return btoa(out);
}
function showResult(audioB64, audioName, audioMime, srtText){
  lastResult = { audioB64, audioName, audioMime, srtText };
  const row = document.getElementById('dl-row'); if(!row) return;
  row.style.display = '';
  const aBtn = document.getElementById('dl-audio'), sBtn = document.getElementById('dl-srt');
  aBtn.textContent = '⬇ ' + audioName.split('.').pop().toUpperCase() + ' သိမ်း (Downloads)';
  aBtn.onclick = ()=> saveViaBridge(lastResult.audioName, lastResult.audioMime, lastResult.audioB64);
  if(srtText){ sBtn.style.display = ''; sBtn.onclick = ()=> saveViaBridge('tts-' + Date.now() + '.srt', 'text/plain', utf8B64(lastResult.srtText)); }
  else sBtn.style.display = 'none';
}
// Auto-save every fresh result into Downloads so leaving the app loses nothing.
function autoSaveResult(){
  if(!lastResult) return;
  saveViaBridge(lastResult.audioName, lastResult.audioMime, lastResult.audioB64);
  if(lastResult.srtText) saveViaBridge(lastResult.audioName.replace(/\.[^.]+$/, '') + '.srt', 'text/plain', utf8B64(lastResult.srtText));
}

// --- Generate: direct ElevenLabs call (Key lives only on this phone) ---
// Model choice: Eleven v4 officially supports Burmese ('my') — multilingual v2 does NOT,
// which is why Burmese narration came out garbled on v2. v4 takes only stability + similarity.
function ttsModel(){
  return (document.getElementById('modelSel') || {}).value || localStorage.getItem('tts_model') || 'eleven_v4';
}
function ttsStability(){
  const el = document.getElementById('stabSel');
  const v = parseFloat((el && el.value) || localStorage.getItem('tts_stab') || '0.75');
  return isNaN(v) ? 0.75 : v;
}
function modelBody(model){
  if(model === 'eleven_v4') return { model_id:'eleven_v4', language_code:'my', voice_settings:{ stability: ttsStability(), similarity_boost:0.85 } };
  return { model_id:'eleven_multilingual_v2', voice_settings:{ stability:0.5, similarity_boost:0.85, style:0.0, use_speaker_boost:true } };
}
async function generate(){
  if(curProvider() !== 'eleven'){ await providerGenerate(); return; }
  const status = document.getElementById('status');
  const player = document.getElementById('player');
  const btn = document.getElementById('genBtn');
  const text = document.getElementById('text').value.trim();
  const voiceSel = document.getElementById('voice');
  const customId = window.Keys.customVoice();
  const voiceId = customId || voiceSel.value;
  const voiceName = customId ? 'ကိုယ်ပိုင် Clone Voice' : voiceSel.options[voiceSel.selectedIndex].text;
  const speedEl = document.getElementById('speed');
  const speed = speedEl ? Number(speedEl.value) : 1;
  const key = window.Keys.eleven();
  const setStatus = (t,c)=>{ status.textContent=t; status.style.color=c||'#a3a3a3'; };
  if(!text){ setStatus('❌ စာ အရင် ရိုက်/တင်ပါ','#f87171'); return; }
  if(!key){ setStatus('❌ API page မှာ ElevenLabs Key အရင် ထည့်ပါ','#f87171'); go('api'); return; }
  const fmt = (document.getElementById('fmtSel') || {}).value || 'mp3';
  if(fmt === 'wavsrt'){ await generateWavSrt({ text, voiceId, voiceName, speed, key, setStatus, btn, player, format:'wav' }); return; }
  if(fmt === 'mp3srt'){ await generateWavSrt({ text, voiceId, voiceName, speed, key, setStatus, btn, player, format:'mp3' }); return; }
  if(nativeJobAvailable()){
    const chunks = splitSentences(cleanScript(text));
    runNativeJob({
      jobId: 'job-' + Date.now(), provider: 'eleven', providerLabel: 'ElevenLabs',
      model: ttsModel(), voiceName, textSnippet: text.slice(0, 120),
      speed, output: 'mp3', wantSrt: false, fileBase: 'tts-' + Date.now(), minIntervalMs: 0,
      requests: chunks.map(c => ({
        url: `https://api.elevenlabs.io/v1/text-to-speech/${voiceId}?output_format=mp3_44100_128`,
        headers: { 'xi-api-key': key, 'Content-Type':'application/json', 'Accept':'audio/mpeg' },
        body: JSON.stringify(Object.assign({ text: c }, modelBody(ttsModel()))),
        extract: 'elevenMp3'
      }))
    }, makeJobCtx(text, voiceName, speed));
    return;
  }
  btn.disabled = true; setStatus('⏳ Generate လုပ်နေတယ်… စောင့်ပါ');
  if(window.AndroidGen) AndroidGen.start();
  try{
    const chunks = splitSentences(cleanScript(text));
    const blobs = [];
    for(let ci = 0; ci < chunks.length; ci++){
      if(chunks.length > 1) setStatus(`⏳ Generate လုပ်နေတယ်… အပိုင်း ${ci + 1}/${chunks.length}`);
      const r = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voiceId}?output_format=mp3_44100_128`, {
        method:'POST',
        headers:{ 'xi-api-key': key, 'Content-Type':'application/json', 'Accept':'audio/mpeg' },
        body: JSON.stringify(Object.assign({ text: chunks[ci] }, modelBody(ttsModel())))
      });
      if(!r.ok){
        let msg = `ElevenLabs ${r.status}`;
        try{ const j = await r.json(); msg += ' — ' + (j.detail?.message || j.detail || ''); }catch(e){}
        throw new Error(msg);
      }
      blobs.push(await r.blob());
    }
    const blob = new Blob(blobs, { type:'audio/mpeg' });
    const url = URL.createObjectURL(blob);
    player.src = url; player.style.display='block';
    player.playbackRate = speed;
    player.play().catch(()=>{});
    setStatus('✅ ပြီးပြီ — Downloads ထဲ auto-save လုပ်ထားတယ်','#4ade80');
    { const fr = new FileReader(); fr.onload = ()=>{ showResult(String(fr.result).split(',')[1], 'tts-' + Date.now() + '.mp3', 'audio/mpeg', null); autoSaveResult(); }; fr.readAsDataURL(blob); }
    if(blob.size < 1800000){
      const dataUrl = await new Promise(res=>{ const fr=new FileReader(); fr.onload=()=>res(fr.result); fr.readAsDataURL(blob); });
      saveHistory({ text, voiceName, audio: dataUrl });
    } else {
      saveHistory({ text, voiceName });
    }
  }catch(e){
    setStatus('❌ ' + friendlyFetchError(e, 'eleven'), '#f87171');
  }finally{ btn.disabled = false; if(window.AndroidGen) AndroidGen.stop(); }
}
// --- Multi-provider TTS ---------------------------------------------------
// Every provider has its OWN saved key (API page), so keys never overwrite
// each other. Generate routes by the selected provider; ElevenLabs keeps the
// clone/SRT/stability features, the others are plain TTS with their own voices.
const PROV_VOICES = {
  gemini: ['Charon','Kore','Puck','Zephyr','Fenrir','Leda','Orus','Aoede','Callirrhoe','Autonoe','Enceladus','Iapetus','Umbriel','Algieba','Despina','Erinome','Algenib','Rasalgethi','Laomedeia','Achernar','Alnilam','Schedar','Gacrux','Pulcherrima','Achird','Zubenelgenubi','Vindemiatrix','Sadachbia','Sadaltager','Sulafat'],
  google: ['my-MM-Standard-A','my-MM-Standard-B','my-MM-Standard-C','my-MM-Standard-D','my-MM-Wavenet-A','my-MM-Wavenet-B','my-MM-Wavenet-C','my-MM-Wavenet-D'],
  azure: ['my-MM-ThihaNeural','my-MM-NilarNeural'],
  openai: ['alloy','ash','ballad','coral','echo','fable','nova','onyx','sage','shimmer','verse','marin','cedar'],
};
const PROV_LABEL = { eleven:'ElevenLabs', gemini:'Gemini', google:'Google Cloud', azure:'Azure', openai:'OpenAI' };
const PROV_HINT = {
  eleven:'ကိုယ့်အသံ Clone, SRT, Stability ရတယ် — ElevenLabs key (sk_) လိုတယ်',
  gemini:'Google AI Studio key (AIza) — အသံ ၃၀, WAV ပဲ ထွက်မယ်။ Free က Flash ပဲ ရတယ် (တစ်နေ့ request ၁၀ ခုလောက်), Pro က Billing ချိတ်မှ ရမယ်',
  google:'Google Cloud TTS key (AIza) — မြန်မာ အသံတွေထဲ အမှန်ဆုံး tier ကို ⭐ auto ရွေးပေးတယ်, Speed လည်း အလုပ် လုပ်တယ်',
  azure:'Azure Speech key + Region လိုတယ် — Thiha (ကျား) / Nilar (မ) မြန်မာ neural အသံ, Speed အလုပ် လုပ်တယ်',
  openai:'OpenAI key (sk-) — မြန်မာ အသံထွက် အာမခံ မရှိဘူး, စာကြောင်း တိုတို အရင် စမ်းပါ',
};
const GEMINI_FLASH = 'gemini-2.5-flash-preview-tts';
const GEMINI_PRO = 'gemini-2.5-pro-preview-tts';
const GEMINI_CHUNK_MAX = 3900; // ~4 minutes of Burmese per request (free quota is per-request)
const GEMINI_MIN_INTERVAL_MS = 21000; // free tier ~3 requests/minute
// v1.28 one-time migration: existing installs may have Pro (no free tier,
// limit: 0) and Kore saved. Switch them to Flash + Charon once, without
// touching API keys, history or any other setting. Later user choices persist.
function migrateGeminiDefaultsV128(){
  try{
    if(localStorage.getItem('tts_mig_v128_flash_charon')) return;
    localStorage.setItem('tts_gemini_model', GEMINI_FLASH);
    localStorage.setItem('tts_pvoice_gemini', 'Charon');
    localStorage.setItem('tts_mig_v128_flash_charon', '1');
  }catch(e){}
}
migrateGeminiDefaultsV128();
function curProvider(){ return localStorage.getItem('tts_provider') || 'eleven'; }
function provKey(prov){
  if(prov === 'gemini') return window.Keys.gemini();
  if(prov === 'google') return window.Keys.google();
  if(prov === 'azure') return window.Keys.azure();
  if(prov === 'openai') return window.Keys.openai();
  return window.Keys.eleven();
}
function applyProvider(){
  const prov = curProvider();
  const sel = document.getElementById('provSel'); if(sel) sel.value = prov;
  const hint = document.getElementById('provHint'); if(hint) hint.textContent = PROV_HINT[prov] || '';
  const isEl = prov === 'eleven';
  for(const id of ['elVoiceCard','elLibCard','elCloneCard','elModelBlock']){
    const el = document.getElementById(id); if(el) el.style.display = isEl ? '' : 'none';
  }
  const row = document.getElementById('provVoiceRow'); if(row) row.style.display = isEl ? 'none' : '';
  const mrow = document.getElementById('provModelRow');
  if(mrow){
    mrow.style.display = prov === 'gemini' ? '' : 'none';
    if(prov === 'gemini'){
      const ms = document.getElementById('provModel');
      const savedM = localStorage.getItem('tts_gemini_model') || GEMINI_FLASH;
      ms.innerHTML = `<option value="${GEMINI_FLASH}" ${savedM === GEMINI_FLASH ? 'selected' : ''}>Flash — Free ရတယ် (အကြံပြု)</option><option value="${GEMINI_PRO}" ${savedM === GEMINI_PRO ? 'selected' : ''}>Pro — Billing ချိတ်ထားမှ ရမယ် (Free မရ)</option>`;
    }
  }
  const nrow = document.getElementById('provNatRow');
  if(nrow){
    nrow.style.display = (prov === 'gemini' || prov === 'google') ? '' : 'none';
    const ns = document.getElementById('natSel');
    if(ns) ns.value = localStorage.getItem('tts_nat') || 'on';
  }
  const fs = document.getElementById('fmtSel');
  if(fs){
    const srtOk = isEl || prov === 'gemini';
    for(const o of fs.options) if(o.value === 'wavsrt' || o.value === 'mp3srt') o.disabled = !srtOk;
    if(!srtOk && (fs.value === 'wavsrt' || fs.value === 'mp3srt')){ fs.value = 'mp3'; localStorage.setItem('tts_fmt', 'mp3'); }
  }
  if(!isEl) fillProvVoices(prov);
}
// Google voice tiers, best Burmese accuracy first: Chirp 3 HD > Studio > Neural2 > Wavenet > Standard.
function gTier(name){ if(/Chirp3-HD/i.test(name)) return 5; if(/Studio/i.test(name)) return 4; if(/Neural2/i.test(name)) return 3; if(/Wavenet/i.test(name)) return 2; return 1; }
function gTierLabel(name){ const t = gTier(name); return t === 5 ? 'Chirp 3 HD — အမှန်ဆုံး' : t === 4 ? 'Studio — အရမ်း မှန်' : t === 3 ? 'Neural2 — ပိုမှန်' : t === 2 ? 'Wavenet — မှန်' : 'Standard — ပုံမှန်'; }
function fillProvVoices(prov, liveNames){
  const vs = document.getElementById('provVoice'); if(!vs) return;
  let names = liveNames || PROV_VOICES[prov] || [];
  if(prov === 'google' && liveNames) names = [...names].sort((a,b)=> gTier(b) - gTier(a) || a.localeCompare(b));
  const saved = localStorage.getItem('tts_pvoice_' + prov) || '';
  vs.innerHTML = names.map((n, i) => {
    let label = n;
    if(prov === 'azure') label = n.includes('Thiha') ? 'Thiha — ကျား (Male)' : 'Nilar — မ (Female)';
    if(prov === 'gemini' && n === 'Charon') label = 'Charon — ကျား၊ တည်ငြိမ် ရှင်းပြ (Tech review အကြံပြု)';
    if(prov === 'gemini' && n === 'Alnilam') label = 'Alnilam — ကျား၊ ပြတ်သား အလေးအနက်';
    if(prov === 'gemini' && n === 'Achird') label = 'Achird — ကျား၊ ရင်းနှီး စကားပြောပုံစံ';
    if(prov === 'gemini' && n === 'Kore') label = 'Kore — မ၊ ပြတ်သား';
    if(prov === 'google') label = n + ' • ' + gTierLabel(n) + (liveNames && i === 0 ? ' ⭐ အကြံပြု' : '');
    return `<option value="${n}" ${n === saved ? 'selected' : ''}>${label}</option>`;
  }).join('');
  if(prov === 'google' && liveNames && !names.includes(saved)) vs.selectedIndex = 0; // auto-pick the most accurate tier
  else if(prov === 'gemini' && !saved) vs.value = 'Charon'; // default voice for tech review
  else if(saved && !names.includes(saved)) vs.selectedIndex = 0;
  // Google: replace the static list with the account's real my-MM voices.
  if(prov === 'google' && !liveNames){
    const key = window.Keys.google();
    if(key) fetch(`https://texttospeech.googleapis.com/v1/voices?languageCode=my-MM&key=${encodeURIComponent(key)}`)
      .then(r => r.ok ? r.json() : null)
      .then(j => { const ns = ((j && j.voices) || []).map(v => v.name).filter(Boolean); if(ns.length && curProvider() === 'google') fillProvVoices('google', ns); })
      .catch(()=>{});
  }
}
window.applyProvider = applyProvider;
function escXml(s){ return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&apos;'); }
// Natural-speech formula for the Google providers: engines read flat when fed
// raw text, so (a) Gemini gets a style direction it follows without reading it
// aloud, and (b) Google Cloud gets SSML with human-like pauses at Burmese
// sentence/comma boundaries (SSML only on tiers that fully support it —
// Studio/Chirp already phrase naturally on plain text).
function natOn(){ return (localStorage.getItem('tts_nat') || 'on') === 'on'; }
const GEM_STYLE = 'Speak in a natural, expressive human narration style — lively intonation with ups and downs, clear pronunciation, and natural pauses between sentences, like a person telling a story: ';
function googleSsml(text){
  const esc = escXml(text).replace(/။/g, '။<break time="320ms"/>').replace(/၊/g, '၊<break time="140ms"/>');
  return `<speak>${esc}</speak>`;
}
// Burmese 429 explanations — never dump the huge raw English quota error.
function gemini429Message(model, raw){
  const m = String(raw || '');
  if(model === GEMINI_PRO || /limit:\s*0\b/.test(m))
    return 'Gemini Pro က Free မရဘူး — Model ကို Flash ပြောင်းသုံးပါ (Pro က Billing ချိတ်ထားမှ ရမယ်)';
  if(/per\s*day|PerDay|daily/i.test(m))
    return 'Gemini Free တစ်နေ့စာ limit ကုန်ပြီ — နေ့လယ် ၂:၃၀ ဝန်းကျင် reset ဖြစ်မှ ပြန်ရမယ်';
  if(/per\s*minute|PerMinute/i.test(m))
    return 'Gemini ခဏ limit ပြည့်နေတယ် — ၁ မိနစ်လောက် စောင့်ပြီး ပြန် Generate လုပ်ပါ';
  return 'Gemini Free limit ကုန်ပြီ — ခဏစောင့်ပါ၊ မရရင် နေ့လယ် ၂:၃၀ ဝန်းကျင် reset ဖြစ်မှ ပြန်ရမယ်';
}
// Sentence-level SRT cues inside one large Gemini chunk, timed in proportion
// to each sentence's length within the chunk's actual audio duration.
function proportionalCues(text, offset, duration){
  const sents = splitSentences(cleanScript(text), 80);
  if(!sents.length || !(duration > 0)) return [];
  const weights = sents.map(x => Math.max(1, x.replace(/\s/g, '').length));
  const total = weights.reduce((a, b) => a + b, 0);
  const cues = []; let t = offset;
  for(let i = 0; i < sents.length; i++){
    const end = (i === sents.length - 1) ? offset + duration : t + duration * weights[i] / total;
    cues.push({ start: t, end: Math.max(end, t + 0.3), text: sents[i] });
    t = end;
  }
  return cues;
}
// Build one provider request. The SAME spec shape is executed natively by
// GenEngine (background-safe) or, in a plain browser, by synthChunk below.
function geminiSentences(chunk){
  return splitSentences(cleanScript(chunk), 80)
    .map(x => ({ text: x, weight: Math.max(1, x.replace(/\s/g, '').length) }));
}
function buildChunkRequest(prov, key, text, voice, speed, wantWav){
  if(prov === 'gemini'){
    const model = localStorage.getItem('tts_gemini_model') || GEMINI_FLASH;
    const spoken = natOn() ? GEM_STYLE + text : text;
    return {
      url: `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(key)}`,
      headers: { 'Content-Type':'application/json' },
      body: JSON.stringify({ contents:[{ parts:[{ text: spoken }] }], generationConfig:{ responseModalities:['AUDIO'], speechConfig:{ voiceConfig:{ prebuiltVoiceConfig:{ voiceName: voice } } } } }),
      extract: 'gemini', sentences: geminiSentences(text)
    };
  }
  if(prov === 'google'){
    const useSsml = natOn() && gTier(voice) <= 3;
    return {
      url: `https://texttospeech.googleapis.com/v1/text:synthesize?key=${encodeURIComponent(key)}`,
      headers: { 'Content-Type':'application/json' },
      body: JSON.stringify({ input: useSsml ? { ssml: googleSsml(text) } : { text }, voice:{ languageCode:'my-MM', name: voice }, audioConfig:{ audioEncoding: wantWav ? 'LINEAR16' : 'MP3', speakingRate: Math.min(4, Math.max(0.25, speed)) } }),
      extract: wantWav ? 'googleWav' : 'googleMp3'
    };
  }
  if(prov === 'azure'){
    const region = window.Keys.azureRegion();
    const pct = Math.round((speed - 1) * 100);
    const ssml = `<speak version='1.0' xml:lang='my-MM'><voice name='${voice}'><prosody rate='${pct >= 0 ? '+' : ''}${pct}%'>${escXml(text)}</prosody></voice></speak>`;
    return {
      url: `https://${region}.tts.speech.microsoft.com/cognitiveservices/v1`,
      headers: { 'Ocp-Apim-Subscription-Key': key, 'Content-Type':'application/ssml+xml', 'X-Microsoft-OutputFormat': wantWav ? 'raw-24khz-16bit-mono-pcm' : 'audio-24khz-48kbitrate-mono-mp3', 'User-Agent':'TTSStudio' },
      body: ssml, extract: wantWav ? 'rawPcm' : 'rawMp3', rate: 24000
    };
  }
  // openai
  return {
    url: 'https://api.openai.com/v1/audio/speech',
    headers: { 'Authorization':'Bearer ' + key, 'Content-Type':'application/json' },
    body: JSON.stringify({ model:'gpt-4o-mini-tts', voice, input: text, response_format: wantWav ? 'pcm' : 'mp3', speed: Math.min(4, Math.max(0.25, speed)) }),
    extract: wantWav ? 'rawPcm' : 'rawMp3', rate: 24000
  };
}
// Browser fallback only (no native bridge): one chunk via JS fetch.
// -> { kind:'mp3', bytes } or { kind:'pcm', bytes, rate }
async function synthChunk(prov, key, text, voice, speed, wantWav){
  const req = buildChunkRequest(prov, key, text, voice, speed, wantWav);
  const r = await fetch(req.url, { method:'POST', headers: req.headers, body: req.body });
  if(prov === 'gemini'){
    const model = localStorage.getItem('tts_gemini_model') || GEMINI_FLASH;
    const j = await r.json().catch(()=>({}));
    if(!r.ok){
      const raw = (j.error && j.error.message) || '';
      if(r.status === 429) throw new Error(gemini429Message(model, raw));
      throw new Error('Gemini ' + r.status + ' — ' + (raw || 'Key စစ်ပါ'));
    }
    const parts = (j.candidates && j.candidates[0] && j.candidates[0].content && j.candidates[0].content.parts) || [];
    const hit = parts.find(x => x.inlineData && x.inlineData.data);
    if(!hit) throw new Error('Gemini အသံ ပြန်မရဘူး — ထပ် စမ်းကြည့်ပါ');
    return { kind:'pcm', bytes: b64ToBytes(hit.inlineData.data), rate: 24000 };
  }
  if(prov === 'google'){
    const j = await r.json().catch(()=>({}));
    if(!r.ok || !j.audioContent) throw new Error('Google ' + r.status + ' — ' + ((j.error && j.error.message) || 'Key / API enable စစ်ပါ'));
    if(wantWav){ const dec = await decodeMp3ToPcm(j.audioContent); return { kind:'pcm', bytes: dec.pcm, rate: dec.rate }; }
    return { kind:'mp3', bytes: b64ToBytes(j.audioContent) };
  }
  if(!r.ok){
    let m = PROV_LABEL[prov] + ' ' + r.status;
    try{ const j = await r.json(); m += ' — ' + ((j.error && j.error.message) || 'Key စစ်ပါ'); }catch(e){}
    throw new Error(m);
  }
  const bytes = new Uint8Array(await r.arrayBuffer());
  return wantWav ? { kind:'pcm', bytes, rate: 24000 } : { kind:'mp3', bytes };
}
// A bare "Failed to fetch" is ambiguous: the request may have reached the
// provider and consumed quota/credits. Never auto-retry; say so in Burmese.
function friendlyFetchError(e, prov){
  const m = (e && e.message) || String(e);
  if(/failed to fetch|networkerror|load failed/i.test(m)){
    if(prov === 'gemini')
      return 'Network ပြတ်သွားတယ် — request က Google ဆီ ရောက်သွားပြီး Free quota သုံးပြီးသား ဖြစ်နိုင်တယ်။ ထပ် Generate မနှိပ်ခင် AI Studio Usage မှာ request အရေအတွက် အရင် စစ်ပါ';
    return 'Network ပြတ်သွားတယ် — request က provider ဆီ ရောက်သွားပြီး credit သုံးပြီးသား ဖြစ်နိုင်တယ်။ ထပ် Generate မနှိပ်ခင် usage အရင် စစ်ပါ';
  }
  return m;
}
// --- Native background job (v1.29.0) -------------------------------------
// The chunk loop runs in GenService (native), so leaving the app / screen
// off no longer kills generation. JS builds the spec, starts the job, and
// polls the persisted job state; on reopen it recovers running/done/error.
function nativeJobAvailable(){
  return !!(window.AndroidGen && AndroidGen.startJob && AndroidGen.getJobState);
}
let _jobPoll = null;
let _jobCtx = null;
function makeJobCtx(text, voiceName, speed){
  const status = document.getElementById('status');
  return {
    text, voiceName, speed,
    btn: document.getElementById('genBtn'),
    player: document.getElementById('player'),
    setStatus: (t,c)=>{ if(status){ status.textContent = t; status.style.color = c || '#a3a3a3'; } }
  };
}
// Surface notification/battery guidance before a background job starts.
// Returns false only when the user chose to open battery settings first.
function jobGuidanceOk(ctx){
  try{
    if(window.AndroidGen && AndroidGen.notificationsEnabled && !AndroidGen.notificationsEnabled()){
      AndroidGen.requestNotifications();
      ctx.setStatus('🔔 Notification Allow လုပ်ပေးပါ — Generate ပြီးရင် noti နဲ့ အသိပေးမယ်');
    }
    if(window.AndroidGen && AndroidGen.batteryUnrestricted && !AndroidGen.batteryUnrestricted()){
      const today = new Date().toDateString();
      if(localStorage.getItem('tts_battery_guidance_day') !== today){
        localStorage.setItem('tts_battery_guidance_day', today);
        const open = confirm(
          'App အပြင် ထွက်ထားလည်း Generate ဆက်လုပ်နိုင်အောင်:\n\n' +
          '1) Notification ကို Allow လုပ်ပါ\n' +
          '2) Battery setting မှာ TTS Studio ကို "No restrictions" ထားပါ (MIUI)\n\n' +
          'OK = Battery setting ဖွင့်မယ် (ပြီးရင် app ပြန်လာပြီး Generate ပြန်နှိပ်)\n' +
          'Cancel = ဒီအတိုင်း ဆက်လုပ်မယ်');
        if(open){
          AndroidGen.openBatterySettings();
          ctx.setStatus('⚙️ Battery setting မှာ "No restrictions" ရွေးပြီး app ပြန်လာလို့ Generate ပြန်နှိပ်ပါ', '#fbbf24');
          return false;
        }
      }
    }
  }catch(e){}
  return true;
}
function runNativeJob(spec, ctx){
  _jobCtx = ctx;
  localStorage.setItem('tts_text', ctx.text); // script preserved even if process dies
  if(!jobGuidanceOk(ctx)){ if(ctx.btn) ctx.btn.disabled = false; return; }
  if(ctx.btn) ctx.btn.disabled = true;
  ctx.setStatus(spec.provider === 'gemini'
    ? `⏳ Gemini request ${spec.requests.length} ခု သုံးမယ် (Free တစ်နေ့ ၁၀ ခုလောက်) — app အပြင် ထွက်ထားလည်း ဆက်လုပ်မယ်…`
    : `⏳ ${spec.providerLabel} Generate လုပ်နေတယ်… app အပြင် ထွက်ထားလည်း ဆက်လုပ်မယ်`);
  const ok = AndroidGen.startJob(JSON.stringify(spec));
  if(!ok) ctx.setStatus('⏳ Generate တစ်ခု လုပ်နေဆဲပဲ — ပြီးမှ နောက်တစ်ခု လုပ်ပါ', '#fbbf24');
  pollNativeJob();
}
function pollNativeJob(){
  if(_jobPoll) clearInterval(_jobPoll);
  const tick = ()=>{
    let st = null;
    try{ st = JSON.parse(AndroidGen.getJobState() || '{}'); }catch(e){ return; }
    handleJobState(st);
  };
  tick();
  _jobPoll = setInterval(tick, 1500);
}
function readResultBytes(size){
  if(!size || size > 30 * 1024 * 1024) return null;
  const parts = []; let total = 0;
  for(let off = 0; off < size; off += 262144){
    const b64 = AndroidGen.getResultChunk(off, Math.min(262144, size - off));
    if(!b64) return null;
    const b = b64ToBytes(b64); parts.push(b); total += b.length;
  }
  const out = new Uint8Array(total); let pos = 0;
  for(const part of parts){ out.set(part, pos); pos += part.length; }
  return out;
}
async function handleJobState(st){
  if(!st || !st.status) return;
  const ctx = _jobCtx || makeJobCtx(
    localStorage.getItem('tts_text') || '', st.voiceName || '',
    Number(st.speed || localStorage.getItem('tts_speed') || 1));
  _jobCtx = ctx;
  if(st.status === 'running' || st.status === 'queued'){
    if(ctx.btn) ctx.btn.disabled = true;
    ctx.setStatus(`⏳ ${st.providerLabel || ''} Generate လုပ်နေတယ်… အပိုင်း ${st.chunk || 0}/${st.totalChunks || '?'} — app အပြင် ထွက်ထားလည်း ဆက်လုပ်မယ်`);
    if(!_jobPoll) pollNativeJob();
    return;
  }
  if(_jobPoll){ clearInterval(_jobPoll); _jobPoll = null; }
  if(ctx.btn) ctx.btn.disabled = false;
  const ackKey = (st.jobId || '') + ':' + st.status;
  if(localStorage.getItem('tts_job_ack') === ackKey) return;
  localStorage.setItem('tts_job_ack', ackKey);
  if(st.status === 'done'){
    const bytes = readResultBytes(st.size);
    const srtText = st.hasSrt ? (AndroidGen.getResultSrt() || null) : null;
    if(bytes){
      const url = URL.createObjectURL(new Blob([bytes], { type: st.mime }));
      if(ctx.player){ ctx.player.src = url; ctx.player.style.display = 'block'; ctx.player.playbackRate = ctx.speed || 1; }
      showResult(bytesToB64(bytes), st.fileName, st.mime, srtText);
    }
    ctx.setStatus('✅ ပြီးပြီ — ' + st.fileName + ' ကို Downloads ထဲ သိမ်းပြီးပြီ' +
      (st.hasSrt ? ' (SRT ပါ ပါတယ်)' : '') + (st.note ? ' — ' + st.note : ''), '#4ade80');
    const hist = { text: ctx.text || localStorage.getItem('tts_text') || '', voiceName: st.voiceName || ctx.voiceName, srt: srtText || undefined };
    if(bytes && bytes.length < 1800000){
      hist.audio = await new Promise(res => { const fr = new FileReader(); fr.onload = ()=>res(fr.result); fr.readAsDataURL(new Blob([bytes], { type: st.mime })); });
    }
    saveHistory(hist);
  } else {
    // error / interrupted — Burmese explanation from the native side,
    // never a bare "Failed to fetch", and never an automatic retry.
    ctx.setStatus('❌ ' + (st.error || 'Generate မအောင်မြင်ဘူး'), '#f87171');
  }
}
document.addEventListener('DOMContentLoaded', ()=>{
  if(!nativeJobAvailable()) return;
  let st = null;
  try{ st = JSON.parse(AndroidGen.getJobState() || '{}'); }catch(e){}
  if(st && st.status) handleJobState(st);
  document.addEventListener('visibilitychange', ()=>{
    if(!document.hidden && nativeJobAvailable()){
      try{ handleJobState(JSON.parse(AndroidGen.getJobState() || '{}')); }catch(e){}
    }
  });
});
async function providerGenerate(){
  const status = document.getElementById('status');
  const player = document.getElementById('player');
  const btn = document.getElementById('genBtn');
  const text = document.getElementById('text').value.trim();
  const prov = curProvider();
  const key = provKey(prov);
  const setStatus = (t,c)=>{ status.textContent = t; status.style.color = c || '#a3a3a3'; };
  if(!text){ setStatus('❌ စာ အရင် ရိုက်/တင်ပါ','#f87171'); return; }
  if(!key){ setStatus(`❌ API page မှာ ${PROV_LABEL[prov]} Key အရင် ထည့်ပါ`,'#f87171'); go('api'); return; }
  const voice = (document.getElementById('provVoice') || {}).value || (PROV_VOICES[prov] || [])[0] || '';
  const speed = Number((document.getElementById('speed') || {}).value || 1);
  const fmt = (document.getElementById('fmtSel') || {}).value || 'mp3';
  const wantWav = fmt !== 'mp3' || prov === 'gemini';
  // Gemini free quota counts REQUESTS (~10/day), so it gets ~4-minute
  // chunks; the other providers keep their small anti-repeat units.
  const chunks = splitSentences(cleanScript(text), prov === 'gemini' ? GEMINI_CHUNK_MAX : 300);
  const wantSrt = prov === 'gemini' && (fmt === 'wavsrt' || fmt === 'mp3srt');
  if(nativeJobAvailable()){
    runNativeJob({
      jobId: 'job-' + Date.now(), provider: prov, providerLabel: PROV_LABEL[prov],
      model: prov === 'gemini' ? (localStorage.getItem('tts_gemini_model') || GEMINI_FLASH) : '',
      voiceName: PROV_LABEL[prov] + ' • ' + voice, textSnippet: text.slice(0, 120),
      speed, output: wantWav ? 'wav' : 'mp3', wantSrt,
      fileBase: 'tts-' + Date.now(),
      minIntervalMs: prov === 'gemini' ? GEMINI_MIN_INTERVAL_MS : 0,
      requests: chunks.map(c => buildChunkRequest(prov, key, c, voice, speed, wantWav))
    }, makeJobCtx(text, PROV_LABEL[prov] + ' • ' + voice, speed));
    return;
  }
  btn.disabled = true; setStatus('⏳ Generate လုပ်နေတယ်… စောင့်ပါ');
  if(window.AndroidGen) AndroidGen.start();
  try{
    if(prov === 'gemini') setStatus(`⏳ Gemini request ${chunks.length} ခု သုံးမယ် (Free တစ်နေ့ ၁၀ ခုလောက်)${wantSrt ? ' — WAV + SRT ထွက်မယ်' : ''}…`);
    const mp3Parts = []; const pcmParts = []; let pcmRate = 24000;
    const allCues = []; let cueOffset = 0;
    for(let ci = 0; ci < chunks.length; ci++){
      if(prov === 'gemini'){
        // Keep request starts >=21s apart (~3 RPM free tier). Generation
        // time counts toward the interval, so usually there is no wait.
        const lastStart = Number(localStorage.getItem('tts_gemini_last_req_start') || 0);
        const waitMs = lastStart + GEMINI_MIN_INTERVAL_MS - Date.now();
        if(waitMs > 0){
          setStatus(`⏳ Free limit မထိအောင် ${Math.ceil(waitMs / 1000)} စက္ကန့် စောင့်နေတယ်… (အပိုင်း ${ci + 1}/${chunks.length})`);
          await new Promise(r => setTimeout(r, waitMs));
        }
        localStorage.setItem('tts_gemini_last_req_start', String(Date.now()));
        setStatus(`⏳ Gemini request ${chunks.length} ခု သုံးမယ် — အပိုင်း ${ci + 1}/${chunks.length} ထုတ်နေတယ်…`);
      } else if(chunks.length > 1) setStatus(`⏳ ${PROV_LABEL[prov]} ထုတ်နေတယ်… အပိုင်း ${ci + 1}/${chunks.length}`);
      const out = await synthChunk(prov, key, chunks[ci], voice, speed, wantWav);
      if(out.kind === 'mp3') mp3Parts.push(out.bytes);
      else {
        pcmParts.push(out.bytes); pcmRate = out.rate;
        if(wantSrt){
          const dur = out.bytes.length / (out.rate * 2); // 16-bit mono PCM
          for(const c of proportionalCues(chunks[ci], cueOffset, dur)) allCues.push(c);
          cueOffset += dur;
        }
      }
    }
    const srtText = wantSrt && allCues.length ? srtFromCues(allCues) : null;
    let b64, fname, mime, bytes;
    if(mp3Parts.length){
      const total = mp3Parts.reduce((a,p)=>a + p.length, 0);
      bytes = new Uint8Array(total); let pos = 0;
      for(const p of mp3Parts){ bytes.set(p, pos); pos += p.length; }
      b64 = bytesToB64(bytes); fname = 'tts-' + Date.now() + '.mp3'; mime = 'audio/mpeg';
    } else {
      const total = pcmParts.reduce((a,p)=>a + p.length, 0);
      const pcm = new Uint8Array(total); let pos = 0;
      for(const p of pcmParts){ pcm.set(p, pos); pos += p.length; }
      b64 = pcmBytesToWavB64(pcm, pcmRate); bytes = b64ToBytes(b64);
      fname = 'tts-' + Date.now() + '.wav'; mime = 'audio/wav';
    }
    const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
    player.src = url; player.style.display = 'block';
    player.playbackRate = speed;
    player.play().catch(()=>{});
    // All chunks are merged above into ONE audio file (single WAV/MP3),
    // saved once — never separate part files.
    showResult(b64, fname, mime, srtText);
    autoSaveResult();
    setStatus(srtText ? '✅ ပြီးပြီ — WAV + SRT နှစ်မျိုး လုံး Downloads ထဲ auto-save လုပ်ထားတယ်' : '✅ ပြီးပြီ — Downloads ထဲ auto-save လုပ်ထားတယ်','#4ade80');
    if(bytes.length < 1800000){
      const dataUrl = await new Promise(res => { const fr = new FileReader(); fr.onload = ()=>res(fr.result); fr.readAsDataURL(new Blob([bytes], { type: mime })); });
      saveHistory({ text, voiceName: PROV_LABEL[prov] + ' • ' + voice, audio: dataUrl, srt: srtText || undefined });
    } else {
      saveHistory({ text, voiceName: PROV_LABEL[prov] + ' • ' + voice, srt: srtText || undefined });
    }
  }catch(e){
    setStatus('❌ ' + friendlyFetchError(e, prov), '#f87171');
  }finally{ btn.disabled = false; if(window.AndroidGen) AndroidGen.stop(); }
}

// --- Anti-repeat formula -------------------------------------------------
// Eleven v4 drifts and repeats when it must speak a long stretch in one go.
// The formula that keeps ANY stability setting clean:
//  1) cleanScript: tidy the script and drop back-to-back duplicate sentences
//     (a repeated line in the text is repeated in the audio, guaranteed).
//  2) splitSentences: generate in tiny units of a few sentences (<=~300 chars).
//     A repeat loop needs a long runway to develop; one short unit gives the
//     model no room to loop, whatever stability the user picked.
// Cost stays per character, so small units use no extra credits.
function cleanScript(text){
  let t = String(text).replace(/\r/g, '').replace(/[ \t]+/g, ' ');
  t = t.replace(/([။၊])\1+/g, '$1');
  t = t.replace(/\n{3,}/g, '\n\n');
  const sents = t.match(/[^။\n]+[။\n]*/g) || [t];
  const out = [];
  for(const s of sents){
    const k = s.trim();
    if(k && out.length && k === out[out.length - 1].trim()) continue;
    out.push(s);
  }
  return out.join('').trim();
}
function splitSentences(text, max = 300){
  const sents = (String(text).match(/[^။\n]+[။\n]*/g) || [text]).map(s => s.trim()).filter(Boolean);
  const parts = []; let cur = '';
  const push = ()=>{ if(cur.trim()) parts.push(cur.trim()); cur = ''; };
  for(const s of sents){
    if(s.length > max){
      push();
      let r = s;
      while(r.length > max){
        let cut = r.lastIndexOf('၊', max);
        if(cut < max * 0.4) cut = r.lastIndexOf(' ', max);
        if(cut < max * 0.4) cut = max; else cut = cut + 1;
        const piece = r.slice(0, cut).trim();
        if(piece) parts.push(piece);
        r = r.slice(cut).trim();
      }
      cur = r;
      continue;
    }
    if(cur && (cur + ' ' + s).length > max) push();
    cur = cur ? cur + ' ' + s : s;
  }
  push();
  return parts;
}
// Split a long script into <=max-char chunks at sentence boundaries (ElevenLabs limit ~5,000/req).
function splitText(text, max = 1800){
  const sents = text.match(/[^။\n]+[။\n]*/g) || [text];
  const parts = []; let cur = '';
  for(const s of sents){
    if(cur && (cur + s).length > max){ parts.push(cur); cur = ''; }
    if(s.length > max){
      let r = s;
      while(r.length > max){ let cut = r.lastIndexOf(' ', max); if(cut < max * 0.5) cut = max; parts.push(r.slice(0, cut)); r = r.slice(cut); }
      cur = r;
    } else cur += s;
  }
  if(cur.trim()) parts.push(cur);
  return parts.map(x => x.trim()).filter(Boolean);
}
function b64ToBytes(b64){
  const bin = atob(b64); const arr = new Uint8Array(bin.length);
  for(let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return arr;
}
function bytesToB64(bytes){
  let out = ''; const CH = 0x8000;
  for(let i = 0; i < bytes.length; i += CH) out += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
  return btoa(out);
}
function pcmBytesToWavB64(pcm, rate){
  rate = rate || 44100;
  const wav = new Uint8Array(44 + pcm.length); const dv = new DataView(wav.buffer);
  const wstr = (o,s)=>{ for(let i = 0; i < s.length; i++) dv.setUint8(o + i, s.charCodeAt(i)); };
  wstr(0,'RIFF'); dv.setUint32(4, 36 + pcm.length, true); wstr(8,'WAVE'); wstr(12,'fmt ');
  dv.setUint32(16,16,true); dv.setUint16(20,1,true); dv.setUint16(22,1,true);
  dv.setUint32(24,rate,true); dv.setUint32(28,rate * 2,true); dv.setUint16(32,2,true); dv.setUint16(34,16,true);
  wstr(36,'data'); dv.setUint32(40, pcm.length, true); wav.set(pcm, 44);
  return bytesToB64(wav);
}
// PCM output formats are Pro-tier only on ElevenLabs, so WAV mode requests MP3
// and converts it to a real WAV on-device via WebAudio.
let _actx = null;
async function decodeMp3ToPcm(b64){
  const bytes = b64ToBytes(b64);
  if(!_actx) _actx = new (window.AudioContext || window.webkitAudioContext)();
  if(_actx.state === 'suspended') await _actx.resume();
  const buf = await _actx.decodeAudioData(bytes.buffer.slice(0));
  const n = buf.length, ch = buf.numberOfChannels;
  const chans = []; for(let c = 0; c < ch; c++) chans.push(buf.getChannelData(c));
  const out = new Int16Array(n);
  for(let i = 0; i < n; i++){
    let v = 0; for(let c = 0; c < ch; c++) v += chans[c][i];
    v = Math.max(-1, Math.min(1, v / ch));
    out[i] = v * 0x7FFF;
  }
  return { pcm: new Uint8Array(out.buffer), rate: buf.sampleRate };
}
function srtFromCues(cues){
  return cues.map((c,i)=>`${i+1}\n${fmtTs(c.start)} --> ${fmtTs(c.end)}\n${c.text}\n`).join('\n');
}
// --- Generate audio + SRT: ElevenLabs with-timestamps, auto-chunked for long scripts ---
// format 'wav': MP3 decoded on-device into a real WAV (PCM is Pro-tier only).
// format 'mp3': MP3 chunks concatenated directly (small file, ~1MB/min) + SRT.
async function generateWavSrt({ text, voiceId, voiceName, speed, key, setStatus, btn, player, format }){
  format = format || 'wav';
  const label = format === 'mp3' ? 'MP3 + SRT' : 'WAV + SRT';
  if(nativeJobAvailable()){
    const chunks = splitSentences(cleanScript(text));
    runNativeJob({
      jobId: 'job-' + Date.now(), provider: 'eleven', providerLabel: 'ElevenLabs',
      model: ttsModel(), voiceName, textSnippet: text.slice(0, 120),
      speed, output: format, wantSrt: true, fileBase: 'tts-' + Date.now(), minIntervalMs: 0,
      requests: chunks.map(c => ({
        url: `https://api.elevenlabs.io/v1/text-to-speech/${voiceId}/with-timestamps?output_format=mp3_44100_128`,
        headers: { 'xi-api-key': key, 'Content-Type':'application/json', 'Accept':'application/json' },
        body: JSON.stringify(Object.assign({ text: c }, modelBody(ttsModel()))),
        extract: 'elevenTs'
      }))
    }, makeJobCtx(text, voiceName, speed));
    return;
  }
  btn.disabled = true;
  if(window.AndroidGen) AndroidGen.start();
  try{
    const chunks = splitSentences(cleanScript(text));
    const pcmParts = []; const mp3Parts = []; const allCues = []; let offset = 0; let rate = 44100;
    for(let ci = 0; ci < chunks.length; ci++){
      setStatus(`⏳ ${label} ထုတ်နေတယ်… အပိုင်း ${ci + 1}/${chunks.length}`);
      const r = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voiceId}/with-timestamps?output_format=mp3_44100_128`, {
        method:'POST',
        headers:{ 'xi-api-key': key, 'Content-Type':'application/json', 'Accept':'application/json' },
        body: JSON.stringify(Object.assign({ text: chunks[ci] }, modelBody(ttsModel())))
      });
      const j = await r.json().catch(()=>({}));
      if(!r.ok){
        let msg = `ElevenLabs ${r.status}`;
        if(j.detail) msg += ' — ' + (j.detail.message || j.detail.status || '');
        throw new Error(msg);
      }
      if(!j.audio_base64 || !j.alignment) throw new Error('timestamps ပြန်မရဘူး — ထပ် စမ်းကြည့်ပါ');
      if(format === 'mp3'){ mp3Parts.push(b64ToBytes(j.audio_base64)); }
      else {
        const dec = await decodeMp3ToPcm(j.audio_base64);
        rate = dec.rate;
        pcmParts.push(dec.pcm);
      }
      const cues = cuesFromAlignment(j.alignment);
      for(const c of cues) allCues.push({ start: c.start + offset, end: c.end + offset, text: c.text });
      const en = j.alignment.character_end_times_seconds || [];
      offset += (en.length ? en[en.length - 1] : 0);
    }
    const srt = srtFromCues(allCues);
    let b64, fname, mime, bytes;
    if(format === 'mp3'){
      const total = mp3Parts.reduce((a,p)=>a + p.length, 0);
      bytes = new Uint8Array(total); let pos = 0;
      for(const p of mp3Parts){ bytes.set(p, pos); pos += p.length; }
      b64 = bytesToB64(bytes); fname = 'tts-' + Date.now() + '.mp3'; mime = 'audio/mpeg';
    } else {
      const total = pcmParts.reduce((a,p)=>a + p.length, 0);
      const pcm = new Uint8Array(total); let pos = 0;
      for(const p of pcmParts){ pcm.set(p, pos); pos += p.length; }
      b64 = pcmBytesToWavB64(pcm, rate); bytes = b64ToBytes(b64);
      fname = 'tts-' + Date.now() + '.wav'; mime = 'audio/wav';
    }
    const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
    player.src = url; player.style.display = 'block';
    player.playbackRate = speed;
    player.play().catch(()=>{});
    showResult(b64, fname, mime, srt);
    autoSaveResult();
    setStatus(`✅ ပြီးပြီ — ${label} နှစ်မျိုး လုံး Downloads ထဲ auto-save လုပ်ထားတယ်`,'#4ade80');
    saveHistory({ text, voiceName, srt });
  }catch(e){
    setStatus('❌ ' + friendlyFetchError(e, 'eleven'), '#f87171');
  }finally{ btn.disabled = false; if(window.AndroidGen) AndroidGen.stop(); }
}
// --- Voice Clone training: ElevenLabs Instant Voice Cloning (POST /v1/voices/add) ---
async function trainClone(){
  const status = document.getElementById('clone-status');
  const btn = document.getElementById('cloneBtn');
  const nameEl = document.getElementById('clone-name');
  const filesEl = document.getElementById('clone-files');
  const key = window.Keys.eleven();
  const setStatus = (t,c)=>{ status.textContent=t; status.style.color=c||'#a3a3a3'; };
  if(!key){ setStatus('❌ API page မှာ ElevenLabs Key အရင် ထည့်ပါ','#f87171'); go('api'); return; }
  const files = filesEl.files;
  const name = (nameEl.value || '').trim() || 'My Clone Voice';
  const hasRec = recState.hasSample && window.AndroidRecorder;
  if(!hasRec && (!files || !files.length)){ setStatus('❌ အသံဖိုင် ရွေး သို့မဟုတ် Record အရင် လုပ်ပါ','#f87171'); return; }
  btn.disabled = true; setStatus(`⏳ Train နေတယ်… sample တင်နေတယ်၊ စောင့်ပါ`);
  if(window.AndroidGen) AndroidGen.start();
  try{
    const fd = new FormData();
    fd.append('name', name);
    fd.append('description', 'Cloned from TTS Studio app');
    if(hasRec){
      const n = window.AndroidRecorder.getSampleCount ? window.AndroidRecorder.getSampleCount() : 1;
      for(let i = 0; i < n; i++){
        const b64 = window.AndroidRecorder.getSampleBase64At ? window.AndroidRecorder.getSampleBase64At(i) : window.AndroidRecorder.getSampleBase64();
        if(b64) fd.append('files', base64ToBlob(b64, 'audio/mp4'), `recorded-sample-${i + 1}.m4a`);
      }
    }
    if(files) for(const f of files) fd.append('files', f);
    const r = await fetch('https://api.elevenlabs.io/v1/voices/add', {
      method:'POST', headers:{ 'xi-api-key': key }, body: fd
    });
    const j = await r.json().catch(()=>({}));
    if(!r.ok){
      let msg = `ElevenLabs ${r.status}`;
      const d = j.detail;
      if(d){ msg += ' — ' + (d.message || (d.status === 'can_not_use_instant_voice_cloning' ? 'Clone လုပ်ခွင့် မရှိဘူး — Starter plan နှင့်အထက် လိုတယ်' : d.status) || ''); }
      throw new Error(msg);
    }
    if(!j.voice_id) throw new Error('voice_id ပြန်မရဘူး — ElevenLabs ဘက် စစ်ကြည့်ပါ');
    // Auto-fill the custom Voice ID so Generate uses the clone right away
    localStorage.setItem('tts_custom_voice', j.voice_id);
    const cv = document.getElementById('custom-voice'); if(cv) cv.value = j.voice_id;
    addMyVoice(j.voice_id, name);
    setStatus(`✅ Train ပြီးပြီ! Voice ID: ${j.voice_id} — အပေါ်က Voice ID နေရာမှာ auto ထည့်ပြီးပြီ၊ Generate မှာ တန်း သုံးလို့ရပြီ`,'#4ade80');
  }catch(e){
    setStatus('❌ ' + e.message, '#f87171');
  }finally{ btn.disabled = false; if(window.AndroidGen) AndroidGen.stop(); }
}
window.trainClone = trainClone;

// --- In-app voice recording via the native AndroidRecorder bridge (records .m4a) ---
function base64ToBlob(b64, type){
  const bin = atob(b64); const arr = new Uint8Array(bin.length);
  for(let i=0;i<bin.length;i++) arr[i] = bin.charCodeAt(i);
  return new Blob([arr], { type });
}
const recState = { recording:false, timer:null, hasSample:false, playing:false, count:0, totalSec:0 };
function refreshRecButtons(){
  const clr = document.getElementById('recClearBtn');
  if(clr) clr.style.display = recState.count > 0 ? '' : 'none';
  const pl = document.getElementById('recPlayBtn');
  if(pl && recState.count > 0) pl.style.display = '';
}
function clearRecs(){
  if(window.AndroidRecorder) window.AndroidRecorder.clearSamples();
  recState.count = 0; recState.totalSec = 0; recState.hasSample = false;
  document.getElementById('recPlayBtn').style.display = 'none';
  refreshRecButtons();
  setRecStatus('🗑 Record တွေ ရှင်းပြီးပြီ — အစက ပြန် record လုပ်ပါ');
}
window.clearRecs = clearRecs;
function setRecStatus(t,c){ const el=document.getElementById('rec-status'); if(el){ el.textContent=t; el.style.color=c||'#a3a3a3'; } }
function recToggle(){
  if(!window.AndroidRecorder){ setRecStatus('❌ ဒီ version မှာ record မရဘူး — app update လုပ်ပါ','#f87171'); return; }
  if(!recState.recording) window.AndroidRecorder.startRecord();
  else window.AndroidRecorder.stopRecord();
}
window.NativeRec = {
  onStarted(){
    recState.recording = true;
    document.getElementById('recBtn').textContent = '⏹ Stop';
    document.getElementById('recPlayBtn').style.display = 'none';
    const t0 = Date.now();
    setRecStatus('🔴 Record နေတယ်… 0s', '#f87171');
    clearInterval(recState.timer);
    recState.timer = setInterval(()=> setRecStatus(`🔴 Record နေတယ်… ${Math.floor((Date.now()-t0)/1000)}s`, '#f87171'), 500);
  },
  onStopped(sec){
    recState.recording = false; clearInterval(recState.timer);
    recState.hasSample = true; recState.count++; recState.totalSec += sec;
    document.getElementById('recBtn').textContent = '🔴 Record ထပ်စတင် (sample ထပ်စု)';
    refreshRecButtons();
    setRecStatus(`✅ Sample ${recState.count} ခု စုမိပြီ (စုစုပေါင်း ~${recState.totalSec} စက္ကန့်) — စာသား ပြောင်း record ရင် ထပ်ပေါင်းမယ်။ အကုန် စုံရင် Train Clone နှိပ်ပါ`, '#4ade80');
  },
  onError(msg){
    recState.recording = false; clearInterval(recState.timer);
    document.getElementById('recBtn').textContent = '🔴 Record စတင်';
    setRecStatus('❌ ' + msg, '#f87171');
  }
};
// --- Reading scripts for clone recording (varied tone: review / story / numbers) ---
const SCRIPTS = [
`အားလုံးပဲ မင်္ဂလာပါ။ ဒီနေ့ ကျွန်တော် ပြောပြမှာကတော့ ဖုန်းတစ်လုံးရဲ့ camera အကြောင်းပါ။ ဈေးက နှစ်ဆယ့်လေးသိန်းကျော် ပေးရတယ်။ ဒါပေမဲ့ နေရောင် ထောင့်တိုက်မိတဲ့နေ့မှာ ပုံက ဘာလို့ ပျက်သွားတာလဲ။ စဉ်းစားကြည့်ပါ။ ညဘက် အလင်းနည်းနည်းနဲ့ ရိုက်ရင် အရမ်း ကောင်းတယ်။ မနက်ခင်း နေရောင်အောက်မှာ ရိုက်တော့ အရောင်တွေ ဖျော့သွားတယ်။ ဘယ်ဟာကို ရွေးမလဲ။ ကျွန်တော့် အမြင်ကတော့ battery ကလည်း အရေးကြီးတယ်။ တစ်နေကုန် သုံးလို့ ရမှ ဖုန်းကောင်းတစ်လုံး ဖြစ်မှာပါ။ ဂဏန်းတွေ ပြောရရင် ငါးထောင် mAh battery, refresh rate တစ်ရာ့နှစ်ဆယ် Hz။ ဒါတွေက စာရွက်ပေါ်မှာ ကောင်းနေပေမဲ့ လက်တွေ့ သုံးကြည့်မှ အမှန်အတိုင်း သိရတာပါ။ သတိထားရမှာက update လာတိုင်း အရင် စမ်းကြည့်ပါ။ တစ်ချို့ update တွေက ပြဿနာကို ပြင်ပေးပေမဲ့ တစ်ချို့ကျ ပိုဆိုးသွား စေတယ်။ နောက်ဆုံးအနေနဲ့ ပြောချင်တာက မဝယ်ခင် ကိုယ့် အသုံးနဲ့ ကိုက်မကိုက် အရင် စဉ်းစားပါ။`,
`မနေ့က ကျွန်တော် ဆိုင်မှာ ဖြစ်ခဲ့တဲ့ အကြောင်း ပြောပြမယ်။ လူတစ်ယောက် ဖုန်း လာပြင်တယ်။ မျက်နှာက အရမ်း စိတ်ပူနေတာ။ အစ်ကို ကျွန်တော့် ဖုန်း လုံးဝ မပွင့်တော့ဘူး၊ အထဲမှာ ကလေး ပုံတွေ အများကြီး ရှိတယ် တဲ့။ ကျွန်တော် ရယ်ပြီး ပြောလိုက်တယ်။ စိတ်မပူပါနဲ့၊ အရင် ကြည့်ပေးမယ်။ စစ်ကြည့်တော့ ပြဿနာက သေးသေးလေးပဲ။ အားသွင်းပေါက် ဖုန်ဝင်နေတာ။ ငါး မိနစ်နဲ့ ပြီးသွားတယ်။ သူ အရမ်း ပျော်သွားတာ မြင်တော့ ကျွန်တော်ပါ ပျော်မိတယ်။ ဒီလို အလုပ်မှာ ပိုက်ဆံထက် တန်ဖိုးရှိတဲ့ အရာတွေ ရှိတယ်။ ယုံကြည်မှုဆိုတာ တစ်ခါတည်း ဆောက်လို့ မရဘူး။ နေ့တိုင်း မှန်မှန်ကန်ကန် လုပ်မှ ရတာ။ တစ်ခါတလေ ပင်ပန်းတယ်။ တစ်ခါတလေ စိတ်ဓာတ် ကျတယ်။ ဒါပေမဲ့ မနက်ဖြန် ဆိုတာ အမြဲ ရှိတယ်။`,
`ကဲ စလိုက်ကြရအောင်။ ပထမဆုံး settings ထဲ ဝင်ပါ။ ဒုတိယ အနေနဲ့ software update ကို နှိပ်ပါ။ တတိယကတော့ download ဆွဲပြီး install လုပ်ပါ။ အချိန် ဘယ်လောက် ကြာမလဲ။ ဆယ် မိနစ်၊ ဆယ့်ငါး မိနစ် လောက်ပါပဲ။ ရာခိုင်နှုန်း ပြောရရင် battery က ရှစ်ဆယ် ရာခိုင်နှုန်းကနေ တစ်ရာ အထိ ရှိရမယ်။ နံပါတ်တွေ မှတ်ထားပါ။ တစ်ခု၊ နှစ်ခု၊ သုံးခု၊ လေးခု၊ ငါးခု၊ ခြောက်ခု၊ ခုနစ်ခု၊ ရှစ်ခု၊ ကိုးခု၊ တစ်ဆယ်။ ရက်တွေဆိုရင် တနင်္လာ၊ အင်္ဂါ၊ ဗုဒ္ဓဟူး၊ ကြာသပတေး၊ သောကြာ၊ စနေ၊ တနင်္ဂနွေ။ လ အမည်တွေ တန်ခူး၊ ကဆုန်၊ နယုန်၊ ဝါဆို။ ဒီ အသံတွေကို ရှင်းရှင်းလင်းလင်း ဖတ်ပြပါ။ နောက်ဆုံး မေးခွန်း တစ်ခု မေးမယ်။ မင်းဆိုရင် ဘယ်တစ်ခုကို ရွေးမလဲ။ အဖြေကို comment မှာ ရေးခဲ့ပါ။`
];
let scriptIdx = 0;
function showScript(){
  const el = document.getElementById('read-script');
  if(el) el.textContent = SCRIPTS[scriptIdx];
}
function nextScript(){ scriptIdx = (scriptIdx + 1) % SCRIPTS.length; showScript(); }

function recPlayToggle(){
  if(!window.AndroidRecorder) return;
  const btn = document.getElementById('recPlayBtn');
  if(!recState.playing){ window.AndroidRecorder.playSample(); recState.playing = true; btn.textContent = '⏹ ရပ်'; }
  else { window.AndroidRecorder.stopSample(); recState.playing = false; btn.textContent = '▶ နောက်ဆုံး Record ပြန် နားထောင်'; }
}

document.addEventListener('DOMContentLoaded', ()=>{
  const ps = document.getElementById('provSel');
  if(ps) ps.addEventListener('change', ()=>{ localStorage.setItem('tts_provider', ps.value); applyProvider(); });
  const pv = document.getElementById('provVoice');
  if(pv) pv.addEventListener('change', ()=> localStorage.setItem('tts_pvoice_' + curProvider(), pv.value));
  const pm = document.getElementById('provModel');
  if(pm) pm.addEventListener('change', ()=> localStorage.setItem('tts_gemini_model', pm.value));
  const ns = document.getElementById('natSel');
  if(ns) ns.addEventListener('change', ()=> localStorage.setItem('tts_nat', ns.value));
  applyProvider();
  const btn = document.getElementById('genBtn');
  if(btn) btn.addEventListener('click', generate);
  const cbtn = document.getElementById('cloneBtn');
  if(cbtn) cbtn.addEventListener('click', trainClone);
  const rbtn = document.getElementById('recBtn');
  if(rbtn) rbtn.addEventListener('click', recToggle);
  const pbtn = document.getElementById('recPlayBtn');
  if(pbtn) pbtn.addEventListener('click', recPlayToggle);
  const clrBtn = document.getElementById('recClearBtn');
  if(clrBtn) clrBtn.addEventListener('click', clearRecs);
  const sbtn = document.getElementById('scriptBtn');
  if(sbtn) sbtn.addEventListener('click', nextScript);
  showScript();
  renderHistory();
});
