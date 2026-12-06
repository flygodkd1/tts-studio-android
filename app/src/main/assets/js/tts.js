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
      <a href="${it.audio}" download="tts-${it.at}.mp3" style="color:#fff;font-size:13px">⬇ Download MP3</a>` : '<div style="font-size:12px;color:#a3a3a3">(audio too large to keep in history)</div>'}
    </div>`).join('');
}
window.TTS = { parseSRT, loadFile, saveHistory, renderHistory };

// --- Generate: direct ElevenLabs call (Key lives only on this phone) ---
async function generate(){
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
  btn.disabled = true; setStatus('⏳ Generate လုပ်နေတယ်… စောင့်ပါ');
  try{
    const r = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voiceId}?output_format=mp3_44100_128`, {
      method:'POST',
      headers:{ 'xi-api-key': key, 'Content-Type':'application/json', 'Accept':'audio/mpeg' },
      body: JSON.stringify({ text, model_id:'eleven_multilingual_v2',
        voice_settings:{ stability:0.5, similarity_boost:0.75, style:0.0, use_speaker_boost:true } })
    });
    if(!r.ok){
      let msg = `ElevenLabs ${r.status}`;
      try{ const j = await r.json(); msg += ' — ' + (j.detail?.message || j.detail || ''); }catch(e){}
      throw new Error(msg);
    }
    const blob = await r.blob();
    const url = URL.createObjectURL(blob);
    player.src = url; player.style.display='block';
    player.playbackRate = speed;
    player.play().catch(()=>{});
    setStatus('✅ ပြီးပြီ — Play နားထောင်ပါ','#4ade80');
    if(blob.size < 1800000){
      const dataUrl = await new Promise(res=>{ const fr=new FileReader(); fr.onload=()=>res(fr.result); fr.readAsDataURL(blob); });
      saveHistory({ text, voiceName, audio: dataUrl });
    } else {
      saveHistory({ text, voiceName });
    }
  }catch(e){
    setStatus('❌ ' + e.message, '#f87171');
  }finally{ btn.disabled = false; }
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
  try{
    const fd = new FormData();
    fd.append('name', name);
    fd.append('description', 'Cloned from TTS Studio app');
    if(hasRec){
      const b64 = window.AndroidRecorder.getSampleBase64();
      if(b64) fd.append('files', base64ToBlob(b64, 'audio/mp4'), 'recorded-sample.m4a');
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
    setStatus(`✅ Train ပြီးပြီ! Voice ID: ${j.voice_id} — အပေါ်က Voice ID နေရာမှာ auto ထည့်ပြီးပြီ၊ Generate မှာ တန်း သုံးလို့ရပြီ`,'#4ade80');
  }catch(e){
    setStatus('❌ ' + e.message, '#f87171');
  }finally{ btn.disabled = false; }
}
window.trainClone = trainClone;

// --- In-app voice recording via the native AndroidRecorder bridge (records .m4a) ---
function base64ToBlob(b64, type){
  const bin = atob(b64); const arr = new Uint8Array(bin.length);
  for(let i=0;i<bin.length;i++) arr[i] = bin.charCodeAt(i);
  return new Blob([arr], { type });
}
const recState = { recording:false, timer:null, hasSample:false, playing:false };
function setRecStatus(t,c){ const el=document.getElementById('rec-status'); if(el){ el.textContent=t; el.style.color=c||'#a3a3a3'; } }
function recToggle(){
  if(!window.AndroidRecorder){ setRecStatus('❌ ဒီ version မှာ record မရဘူး — app update လုပ်ပါ','#f87171'); return; }
  if(!recState.recording) window.AndroidRecorder.startRecord();
  else window.AndroidRecorder.stopRecord();
}
window.NativeRec = {
  onStarted(){
    recState.recording = true; recState.hasSample = false;
    document.getElementById('recBtn').textContent = '⏹ Stop';
    document.getElementById('recPlayBtn').style.display = 'none';
    const t0 = Date.now();
    setRecStatus('🔴 Record နေတယ်… 0s', '#f87171');
    clearInterval(recState.timer);
    recState.timer = setInterval(()=> setRecStatus(`🔴 Record နေတယ်… ${Math.floor((Date.now()-t0)/1000)}s`, '#f87171'), 500);
  },
  onStopped(sec){
    recState.recording = false; clearInterval(recState.timer);
    recState.hasSample = true;
    document.getElementById('recBtn').textContent = '🔴 Record ပြန်စတင်';
    document.getElementById('recPlayBtn').style.display = '';
    setRecStatus(`✅ ${sec} စက္ကန့် record ရပြီ — Train Clone နှိပ်ရင် ဒီ sample ကို သုံးမယ်`, '#4ade80');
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
  else { window.AndroidRecorder.stopSample(); recState.playing = false; btn.textContent = '▶ Record ပြန် နားထောင်'; }
}

document.addEventListener('DOMContentLoaded', ()=>{
  const btn = document.getElementById('genBtn');
  if(btn) btn.addEventListener('click', generate);
  const cbtn = document.getElementById('cloneBtn');
  if(cbtn) cbtn.addEventListener('click', trainClone);
  const rbtn = document.getElementById('recBtn');
  if(rbtn) rbtn.addEventListener('click', recToggle);
  const pbtn = document.getElementById('recPlayBtn');
  if(pbtn) pbtn.addEventListener('click', recPlayToggle);
  const sbtn = document.getElementById('scriptBtn');
  if(sbtn) sbtn.addEventListener('click', nextScript);
  showScript();
  renderHistory();
});
