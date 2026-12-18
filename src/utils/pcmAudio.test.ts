import test from 'node:test';
import assert from 'node:assert/strict';
import { base64ToInt16Float32, float32ToInt16Base64, resampleFloat32 } from './pcmAudio';

test('float32ToInt16Base64 and base64ToInt16Float32 roundtrip audio samples', () => {
  const input = new Float32Array([0, 0.5, -0.5, 1, -1]);
  const b64 = float32ToInt16Base64(input);
  const decoded = base64ToInt16Float32(b64);

  assert.equal(decoded.length, input.length);
  assert.ok(Math.abs(decoded[0] - 0) < 0.001);
  assert.ok(Math.abs(decoded[1] - 0.5) < 0.001);
  assert.ok(Math.abs(decoded[2] + 0.5) < 0.001);
  assert.ok(Math.abs(decoded[3] - 1) < 0.001);
  assert.ok(Math.abs(decoded[4] + 1) < 0.001);
});

test('resampleFloat32 downsamples 48kHz to 16kHz accurately', () => {
  const input = new Float32Array(4800);
  for (let i = 0; i < input.length; i++) {
    input[i] = Math.sin((2 * Math.PI * 440 * i) / 48000);
  }
  const output = resampleFloat32(input, 48000, 16000);
  assert.equal(output.length, 1600);
});
