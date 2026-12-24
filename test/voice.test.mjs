import '../scripts/node-hooks.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
const { chooseVoice, rankVoices, speakable } = await import('../public/js/voice.js');

const v = (name, lang = 'en-US', localService = true, voiceURI = name) => ({ name, lang, localService, voiceURI });
const mac = ['Albert', 'Bad News', 'Bahh', 'Daniel (English (UK))', 'Eddy (English (US))', 'Fred', 'Grandma (English (UK))', 'Samantha', 'Zarvox'].map((n) => v(n));

test('joke, robot and foreign voices are never used', () => {
  assert.deepEqual(rankVoices([...mac, v('Anna', 'de-DE')]).map((x) => x.name), ['Samantha', 'Daniel (English (UK))']);
  assert.equal(chooseVoice([v('Albert'), v('Zarvox')]), null);
});

test('better voices win, online ones only when picked', () => {
  const google = v('Google US English', 'en-US', false);
  assert.equal(chooseVoice([...mac, google]).name, 'Samantha');
  assert.equal(chooseVoice([...mac, google], google.voiceURI), google);
  assert.equal(chooseVoice([...mac, v('Ava', 'en-US', true, 'com.apple.voice.premium.en-US.Ava')]).name, 'Ava');
  assert.equal(chooseVoice([...mac, google], 'gone').name, 'Samantha');
});

test('moves are read as words', () => {
  assert.equal(speakable('Nxf6+ is strong'), 'knight takes f 6, check is strong');
});
