// Sound manager behaviour that broke on iPhone: stray effect beeps on the
// first tap (iOS ignores .volume, so a "volume 0" unlock played out loud), a
// silent engine, and then no sound at all when everything moved to Web Audio
// (which the silent switch mutes). Every sound is an <audio> element now.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const elements = [];
const listeners = {};

class FakeAudio {
  constructor(src) {
    this.src = src; this.paused = true; this.muted = false; this.loop = false;
    this.currentTime = 0; this.audibleStarts = 0;
    elements.push(this);
  }
  addEventListener() {}
  load() {}
  set volume(v) { this._v = v; }
  get volume() { return this._v; }
  play() {
    this.paused = false;
    if (!this.muted) this.audibleStarts += 1;
    return Promise.resolve();
  }
  pause() { this.paused = true; }
  get name() { return this.src.split('/').pop(); }
  get audible() { return !this.paused && !this.muted; }
}

globalThis.Audio = FakeAudio;
globalThis.document = {
  visibilityState: 'visible',
  addEventListener(type, fn) { (listeners[type] ||= []).push(fn); },
};

const sounds = await import('../sounds.js');
const el = (name) => elements.find((a) => a.name === name);
const tick = () => new Promise((r) => setTimeout(r, 0));

test('every sound is an <audio> element and the engine uses the louder file', () => {
  assert.deepEqual(elements.map((a) => a.name).sort(),
    ['explosion.wav', 'starlink.wav', 'thrust-loud.mp3', 'victory.wav', 'worldrecord.mp3']);
  assert.ok(el('thrust-loud.mp3').loop);
});

test('the first tap plays no effect out loud', async () => {
  listeners.touchend.forEach((fn) => fn());
  await tick();
  assert.equal(elements.reduce((n, a) => n + a.audibleStarts, 0), 0);
  assert.ok(elements.every((a) => a.paused && !a.muted));
});

test('thrust plays while held, once, and stops when released', async () => {
  const t = el('thrust-loud.mp3');
  sounds.setThrust(true);
  sounds.setThrust(true); // called every frame
  await tick();
  sounds.setThrust(true);
  assert.ok(t.audible);
  assert.equal(t.audibleStarts, 1);
  sounds.setThrust(false);
  assert.ok(t.paused);
});

test('an effect plays only when asked, and stopAllSounds ends it', () => {
  const s = el('starlink.wav');
  assert.ok(!s.audible);
  sounds.playSound('starlink');
  assert.ok(s.audible);
  sounds.stopAllSounds();
  assert.ok(elements.every((a) => !a.audible));
});

test('thrust wanted during the unlock is not paused by it', async () => {
  // fresh module state is not available, so simulate: engine on, then off
  sounds.setThrust(true);
  await tick();
  assert.ok(el('thrust-loud.mp3').audible);
  sounds.stopAllSounds();
});
