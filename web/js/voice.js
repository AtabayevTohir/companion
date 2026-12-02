/* Voice: speaks with the server's free neural voice (edge-tts) when installed, otherwise the browser's built-in voices.
   Listening uses the browser's speech recognition (Chrome/Edge/Safari). */
import { api } from "./util.js";

const LANGS = { en: /^en(-|_|$)/i, uz: /^uz/i, ru: /^ru/i };
let neural = false, audio = null, token = 0;
export const voice = { enabled: true, lang: "en", onTalk: () => {} };

export function setNeural(on) { neural = !!on; }

function browserVoice(lang) {
  const vs = "speechSynthesis" in window ? speechSynthesis.getVoices() : [];
  const re = LANGS[lang] || LANGS.en, mine = vs.filter(v => re.test(v.lang));
  return mine.find(v => /natural|neural|online|google|samantha|aria|jenny/i.test(v.name)) || mine[0] || null;
}

export function stop() {
  token++;
  if (audio) { audio.pause(); audio = null; }
  if ("speechSynthesis" in window) speechSynthesis.cancel();
  voice.onTalk(false);
}

/* resolves when speech ends (or immediately when voice is off) */
export async function say(text, lang = voice.lang) {
  stop();
  if (!voice.enabled || !text) return;
  const my = token;
  voice.onTalk(true);
  try {
    if (neural) {
      const r = await api("/api/tts", { body: { text, voice: lang }, raw: true });
      if (r.ok && my === token) {
        const url = URL.createObjectURL(await r.blob());
        audio = new Audio(url);
        await new Promise(res => { audio.onended = audio.onerror = res; audio.play().catch(res); });
        URL.revokeObjectURL(url);
        return;
      }
    }
    if (!("speechSynthesis" in window) || my !== token) return;
    await new Promise(res => {
      const u = new SpeechSynthesisUtterance(text);
      const v = browserVoice(lang); if (v) u.voice = v;
      u.lang = v ? v.lang : { uz: "uz-UZ", ru: "ru-RU" }[lang] || "en-US";
      u.rate = 1.02;
      u.onend = u.onerror = res;
      speechSynthesis.speak(u);
      setTimeout(res, 2000 + text.length * 90); // some browsers never fire onend
    });
  } finally { if (my === token) voice.onTalk(false); }
}

export const canListen = () => !!(window.SpeechRecognition || window.webkitSpeechRecognition);
export function listen(lang = voice.lang, onText) {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) throw new Error("Voice input isn't supported in this browser. Try Chrome or Edge.");
  const rec = new SR();
  rec.lang = { uz: "uz-UZ", ru: "ru-RU" }[lang] || "en-US";
  rec.interimResults = true;
  rec.onresult = e => onText([...e.results].map(r => r[0].transcript).join(" "), e.results[e.results.length - 1].isFinal);
  rec.start();
  return rec;
}
if ("speechSynthesis" in window) speechSynthesis.getVoices();
