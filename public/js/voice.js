// Reading comments out loud with the voices the browser offers.
// Systems list joke and robot voices next to the good ones, so they have to be told apart by name.

const CHOICE = 'voice:choice';
const POOR = /^(albert|agnes|bad news|bahh|bells|boing|bruce|bubbles|cellos|deranged|eddy|flo|fred|good news|grandma|grandpa|hysterical|jester|junior|kathy|organ|pipe organ|princess|ralph|reed|rocko|sandy|shelley|superstar|trinoids|vicki|victoria|whisper|wobble|zarvox)\b|espeak/i;

/** Higher is better; 0 is not worth hearing. */
export function voiceQuality(v) {
  if (!/^en\b/i.test(v.lang.replace('_', '-')) || POOR.test(v.name)) return 0;
  const all = `${v.name} ${v.voiceURI}`; // Safari only tells the quality in the address
  if (/premium/i.test(all)) return 6;
  if (/enhanced|natural|neural|siri/i.test(all)) return 5;
  if (/^google/i.test(v.name)) return 4;
  if (/^samantha\b/i.test(v.name)) return 3;
  if (/^(daniel|karen|moira|tessa)\b/i.test(v.name)) return 2;
  return 1;
}

/** The usable voices, best first. */
export const rankVoices = (list) => list.filter(voiceQuality).sort((a, b) => voiceQuality(b) - voiceQuality(a) || a.name.localeCompare(b.name));

/** The one chosen, or the best that works without sending the text to a server. */
export const chooseVoice = (list, wanted) => list.find((v) => v.voiceURI === wanted) || rankVoices(list).find((v) => v.localService) || null;

const synth = () => globalThis.speechSynthesis;
export const voices = () => rankVoices(synth()?.getVoices() || []);
export const chosenVoice = () => localStorage.getItem(CHOICE) || '';
export const setVoice = (uri) => localStorage.setItem(CHOICE, uri);

export function hush() {
  synth()?.cancel();
}

/** Says nothing if there is no decent voice. */
export function say(text, queue = false) {
  const voice = chooseVoice(voices(), chosenVoice());
  if (!voice || !text) return;
  if (!queue) hush();
  const u = new SpeechSynthesisUtterance(speakable(text));
  u.voice = voice;
  u.lang = voice.lang;
  synth().speak(u);
}

/** "Nxf6+" -> "knight takes f 6, check". */
export function speakable(text) {
  const P = { N: 'knight', B: 'bishop', R: 'rook', Q: 'queen', K: 'king' };
  return text
    .replace(/\b\d+\.(\.\.)? (?=[NBRQKOa-h][\w-]*[\d-])/g, '')
    .replace(/O-O-O/g, 'castles queenside')
    .replace(/O-O/g, 'castles')
    .replace(/\b([NBRQK])?([a-h]?[1-8]?)(x)?([a-h])([1-8])(=[QRBN])?([+#])?/g, (m, p, dis, x, f, r, promo, chk) => {
      if (!p && !x && !promo && !chk && dis) return m;
      return `${p ? P[p] + ' ' : ''}${dis ? dis.split('').join(' ') + ' ' : ''}${x ? 'takes ' : ''}${f} ${r}${promo ? ' promoting to a ' + P[promo[1]] : ''}${chk === '+' ? ', check' : chk ? ', checkmate' : ''}`;
    });
}
