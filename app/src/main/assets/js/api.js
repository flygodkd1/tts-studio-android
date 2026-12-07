// api.js — Connect & Test for ElevenLabs / Gemini / Worker
// Tests run DIRECT against each provider, so no Worker is required to use the app.
async function testWorker(url){
  if(!url) throw new Error('Worker URL မထည့်ရသေးပါ');
  const r = await fetch(`${url.replace(/\/$/,'')}/api/health`);
  if(!r.ok) throw new Error(`Worker ${r.status}`);
  return r.json();
}
async function testEleven(workerUrl, key){
  if(!key) throw new Error('ElevenLabs Key မထည့်ရသေးပါ');
  const r = await fetch('https://api.elevenlabs.io/v1/user', { headers:{ 'xi-api-key': key } });
  if(!r.ok) throw new Error(`ElevenLabs ${r.status} — Key မှား/သက်တမ်းကုန် ဖြစ်နိုင်တယ်`);
  return r.json();
}
async function testGemini(workerUrl, key){
  if(!key) throw new Error('Gemini Key မထည့်ရသေးပါ');
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(key)}`);
  if(!r.ok) throw new Error(`Gemini ${r.status} — Key စစ်ကြည့်ပါ`);
  return r.json();
}
async function testGoogle(key){
  if(!key) throw new Error('Google Key မထည့်ရသေးပါ');
  const r = await fetch(`https://texttospeech.googleapis.com/v1/voices?languageCode=my-MM&key=${encodeURIComponent(key)}`);
  if(!r.ok) throw new Error(`Google ${r.status} — Key မှား သို့မဟုတ် Cloud Text-to-Speech API enable မလုပ်ရသေး ဖြစ်နိုင်တယ်`);
  return r.json();
}
async function testAzure(key, region){
  if(!key) throw new Error('Azure Key မထည့်ရသေးပါ');
  const r = await fetch(`https://${region || 'southeastasia'}.tts.speech.microsoft.com/cognitiveservices/voices/list`, { headers:{ 'Ocp-Apim-Subscription-Key': key } });
  if(!r.ok) throw new Error(`Azure ${r.status} — Key သို့မဟုတ် Region မှား ဖြစ်နိုင်တယ်`);
  return r.json();
}
async function testOpenAI(key){
  if(!key) throw new Error('OpenAI Key မထည့်ရသေးပါ');
  const r = await fetch('https://api.openai.com/v1/models', { headers:{ 'Authorization': 'Bearer ' + key } });
  if(!r.ok) throw new Error(`OpenAI ${r.status} — Key စစ်ကြည့်ပါ`);
  return r.json();
}
function downloadLog(text){
  const a=document.createElement('a');
  a.href=URL.createObjectURL(new Blob([text],{type:'text/plain'}));
  a.download=`tts-error-${Date.now()}.log`; a.click();
}
window.API = { testWorker, testEleven, testGemini, testGoogle, testAzure, testOpenAI, downloadLog };

// --- Wire the Connect & Test buttons ---
function wireTest(btnId, statusId, fn){
  const btn=document.getElementById(btnId), st=document.getElementById(statusId);
  if(!btn) return;
  btn.addEventListener('click', async ()=>{
    const old=btn.textContent; btn.disabled=true; btn.textContent='Testing…';
    if(st) st.textContent='';
    try{
      await fn();
      if(st){ st.textContent='✅ Connected — အလုပ်လုပ်တယ်'; st.style.color='#4ade80'; }
    }catch(e){
      if(st){ st.textContent='❌ '+e.message; st.style.color='#f87171'; }
    }finally{ btn.disabled=false; btn.textContent=old; }
  });
}
document.addEventListener('DOMContentLoaded', ()=>{
  wireTest('test-eleven','st-eleven', ()=>testEleven(window.Keys.worker(), window.Keys.eleven()));
  wireTest('test-gemini','st-gemini', ()=>testGemini(window.Keys.worker(), window.Keys.gemini()));
  wireTest('test-google','st-google', ()=>testGoogle(window.Keys.google()));
  wireTest('test-azure','st-azure', ()=>testAzure(window.Keys.azure(), window.Keys.azureRegion()));
  wireTest('test-openai','st-openai', ()=>testOpenAI(window.Keys.openai()));
  wireTest('test-worker','st-worker', ()=>testWorker(window.Keys.worker()));
});
