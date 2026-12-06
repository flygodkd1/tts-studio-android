# TTS Studio — Android WebView Project

ဒီ Project ကို APK ဖြစ်အောင် လုပ်နည်း ၃ နည်း ရှိတယ်။ Tun ဖုန်းပဲ ရှိရင် **နည်း ၁ (GitHub)** က အလွယ်ဆုံးပဲ — PC မလိုဘူး။

---

## နည်း ၁ — ဖုန်းပဲ သုံးပြီး APK ထုတ်နည်း (GitHub Actions) ⭐ Recommended

1. Chrome နဲ့ github.com မှာ account ဖွင့် / ဝင်
2. New Repository > နာမည် `tts-studio-android` > Create
3. ဒီ zip ကို ZArchiver နဲ့ extract လုပ်၊ ဖိုင်တွေ အကုန် GitHub repo ထဲ Upload လုပ်
   (GitHub website မှာ `Add file > Upload files`)
4. Repo ထဲက **Actions** tab ကိုသွား > `Build APK` workflow က အလိုလို run လိမ့်မယ် (3-5 မိနစ် စောင့်)
5. ပြီးရင် Actions > အဲ့ run ကိုနှိပ် > အောက်ဆုံး **Artifacts > TTS-Studio-APK** ကို Download
6. Download ရတဲ့ zip ထဲက `app-debug.apk` ကို နှိပ် > **Install** > ပြီးပြီ

> Install လုပ်ချိန် "Unknown app" မေးရင် Allow / Install anyway နှိပ်ပါ — ကိုယ်ပိုင် build မို့ safe တယ်။

## နည်း ၂ — PC ရှိရင် (Android Studio)

1. Android Studio မှာ ဒီ folder ကို Open
2. Gradle sync ပြီးအောင် စောင့်
3. Menu: **Build > Build App Bundle(s) / APK(s) > Build APK(s)**
4. APK က `app/build/outputs/apk/debug/app-debug.apk` မှာ ရမယ် — ဖုန်းထဲ ကူးပြီး Install

## နည်း ၃ — ဖုန်းထဲမှာပဲ Build (AIDE)

Play Store က **AIDE** app ထည့်ပြီး ဒီ project ကို import လုပ်ပြီး Run နှိပ်လို့လည်း ရတယ်။ နည်းနည်း နှေးပြီး error တက်လွယ်လို့ နည်း ၁ ကို အရင် သုံးစေချင်တယ်။

---

## APK Install ပြီးရင် ဘယ်လို သုံးမလဲ

1. Home screen က **TTS Studio** icon နှိပ်
2. ပထမဆုံး **API Page** ကိုသွား:
   - ElevenLabs API Key ထည့် > Connect & Test
   - Gemini API Key ထည့် > Connect & Test
   - Worker URL ထည့် > Connect & Test
   - ၃ ခု လုံး ✅ ဖြစ်မှ TTS အလုပ်လုပ်မယ် (Worker မရှိသေးရင် Get Started မှာ ကျော်လို့ရတယ် — နောက်မှ ထည့်လို့ရ)
3. **TTS Page** ကိုသွား:
   - Voice ရွေး > စာရိုက်ထည့် (ဒါမှမဟုတ် .txt / .srt file Upload)
   - Speed ချိန် > **Generate** နှိပ် > စောင့် (animation ပေါ်မယ်)
   - Play နှိပ် နားထောင်၊ History မှာ အရင် လုပ်ထားတာတွေ ပြန်ဖွင့်လို့ရ၊ Download လည်း ရတယ်
4. Key တွေက ဖုန်းထဲ localStorage မှာပဲ သိမ်းတယ် — ပြန်ထည့်စရာ မလိုဘူး

## ပြောင်းချင်ရင်
- Web design ပြင်ချင်ရင်: `app/src/main/assets/index.html`, `css/`, `js/` ကိုပဲ ပြင်၊ ပြန် build ရင် APK အသစ် ရမယ်
- Hosted version သုံးချင်ရင်: `MainActivity.kt` မှာ `file:///android_asset/index.html` နေရာမှာ ကိုယ့် URL ပြောင်း
