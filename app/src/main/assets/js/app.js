// app.js — Router + API key persistence (localStorage, phone-only)
const pages = document.querySelectorAll('.page');
const navBtns = document.querySelectorAll('[data-nav]');
function go(id){
  pages.forEach(p=>p.classList.toggle('active', p.id===`page-${id}`));
  navBtns.forEach(b=>b.classList.toggle('active', b.dataset.nav===id));
  localStorage.setItem('tts_last_page', id);
  window.scrollTo({top:0, behavior:'smooth'});
}
navBtns.forEach(b=>b.addEventListener('click',()=>go(b.dataset.nav)));
window.go = go;

// --- Key store: one source of truth, synced across Home + API inputs ---
const KEY_FIELDS = {
  tts_eleven_key: ['gs-eleven','api-eleven'],
  tts_gemini_key: ['api-gemini'],
  tts_worker_url: ['gs-worker','api-worker'],
  tts_custom_voice: ['custom-voice'],
};
function syncKeys(){
  for(const [storeId, inputIds] of Object.entries(KEY_FIELDS)){
    const v = localStorage.getItem(storeId) || '';
    inputIds.forEach(id=>{ const el=document.getElementById(id); if(el && el.value!==v) el.value=v; });
  }
}
function bindKeys(){
  for(const [storeId, inputIds] of Object.entries(KEY_FIELDS)){
    inputIds.forEach(id=>{
      const el=document.getElementById(id);
      if(el) el.addEventListener('input', ()=>{
        localStorage.setItem(storeId, el.value.trim());
        syncKeys();
      });
    });
  }
  syncKeys();
}
window.Keys = {
  eleven: ()=> localStorage.getItem('tts_eleven_key') || '',
  gemini: ()=> localStorage.getItem('tts_gemini_key') || '',
  worker: ()=> (localStorage.getItem('tts_worker_url') || '').replace(/\/$/,''),
  customVoice: ()=> (localStorage.getItem('tts_custom_voice') || '').trim(),
};
document.addEventListener('DOMContentLoaded', bindKeys);
document.addEventListener('DOMContentLoaded', ()=>{
  const ms = document.getElementById('modelSel');
  if(ms){
    ms.value = localStorage.getItem('tts_model') || 'eleven_v4';
    ms.addEventListener('change', ()=> localStorage.setItem('tts_model', ms.value));
  }
});

// --- In-app update check via GitHub Releases (repo: flygodkd1/tts-studio-android) ---
const APP_VERSION = '1.15.0';
const UPDATE_REPO = 'flygodkd1/tts-studio-android';
function verNewer(a, b){ // is a > b ? (x.y.z)
  const pa = a.split('.').map(Number), pb = b.split('.').map(Number);
  for(let i=0;i<3;i++){ if(pa[i]!==pb[i]) return pa[i] > pb[i]; }
  return false;
}
async function checkUpdate(manual){
  const st = document.getElementById('update-status');
  try{
    const r = await fetch(`https://api.github.com/repos/${UPDATE_REPO}/releases/latest?ts=${Date.now()}`, { cache:'no-store', headers:{ 'Accept':'application/vnd.github+json' } });
    if(!r.ok) throw new Error('GitHub ' + r.status);
    const j = await r.json();
    const latest = (j.tag_name || '').replace(/^v/, '');
    const asset = (j.assets || []).find(a => a.name === 'tts-studio.apk');
    if(latest && asset && verNewer(latest, APP_VERSION)){
      const banner = document.getElementById('update-banner');
      if(banner){
        banner.style.display = '';
        document.getElementById('update-text').textContent = `🔄 Update အသစ် v${latest} ရှိတယ် (အခု v${APP_VERSION})`;
        document.getElementById('updateBtn').onclick = ()=>{ location.href = asset.browser_download_url; };
      }
      if(st) st.textContent = `🔄 v${latest} ရပြီ — Start page က banner ကနေ download လုပ်ပါ`;
      return;
    }
    if(st) st.textContent = `✅ နောက်ဆုံး version v${APP_VERSION} ပဲ`;
    else if(manual) alert('နောက်ဆုံး version ပဲ ✅');
  }catch(e){
    if(st) st.textContent = '❌ Update စစ် မရဘူး: ' + e.message;
  }
}
window.checkUpdate = checkUpdate;
document.addEventListener('DOMContentLoaded', ()=> setTimeout(()=>checkUpdate(false), 1500));
