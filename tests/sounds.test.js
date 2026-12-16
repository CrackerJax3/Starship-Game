// Sound manager behaviour that broke on iPhone: stray effect beeps on the
// first tap, and a silent engine when the thrust loop was wanted before audio
// was unlocked or loaded.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const started = [];
const listeners = {};

class FakeCtx {
  constructor() { this.state = 'suspended'; this.destination = {}; }
  resume() { this.state = 'running'; this.onstatechange?.(); return Promise.resolve(); }
  decodeAudioData(data) { return Promise.resolve({ name: data.name }); }
  createGain() { return { gain: { value: 1 }, connect() {}, disconnect() {} }; }
  createBuffer() { return { name: 'silent' }; }
  createBufferSource() {
    const src = {
      buffer: null, loop: false, stopped: false,
      connect() {}, disconnect() {},
      start() { started.push(src); },
      stop() { src.stopped = true; },
    };
    return src;
  }
}

globalThis.window = { AudioContext: FakeCtx };
globalThis.document = {
  visibilityState: 'visible',
  addEventListener(type, fn) { (listeners[type] ||= []).push(fn); },
};
globalThis.fetch = async (url) => ({
  ok: url.startsWith('./sounds/'),
  status: 200,
  arrayBuffer: async () => ({ name: url.split('/').pop() }),
});

const sounds = await import('../sounds.js');
await sounds.__soundsReady();

const audible = () => started.filter((s) => s.buffer?.name !== 'silent' && !s.stopped);

test('nothing plays before the first tap, and the tap itself plays no effect', () => {
  sounds.setThrust(true); // engine wanted before audio is unlocked
  assert.equal(audible().length, 0);
  listeners.touchend.forEach((fn) => fn());
  // only the thrust loop may start after the tap; no effect beeps
  const names = audible().map((s) => s.buffer.name);
  assert.deepEqual(names, ['thrust.mp3']);
});

test('thrust loops while held and stops when released', () => {
  const loop = audible().find((s) => s.buffer.name === 'thrust.mp3');
  assert.ok(loop.loop);
  sounds.setThrust(true); // called every frame: no second copy
  assert.equal(audible().filter((s) => s.buffer.name === 'thrust.mp3').length, 1);
  sounds.setThrust(false);
  assert.ok(loop.stopped);
});

test('an effect plays only when asked, and stopAllSounds ends it', () => {
  sounds.playSound('starlink');
  assert.equal(audible().filter((s) => s.buffer.name === 'starlink.wav').length, 1);
  sounds.stopAllSounds();
  assert.equal(audible().length, 0);
});
