import { describe, expect, it } from 'vitest';
import {
  computeVadThresholds,
  EchoSuppressionGate,
  encodeFloat32ToWavBase64,
} from '../src/lib/vad';

describe('Silero VAD utilities & EchoSuppressionGate', () => {
  it('suppresses mic speech during AI playback and post-speech cooldown by default', () => {
    const gate = new EchoSuppressionGate({
      autoMuteWhileSpeaking: true,
      enableBargeIn: false,
      postSpeechCooldownMs: 450,
    });

    expect(gate.evaluateSpeechStart(1000)).toBe('accept');

    gate.setAiSpeaking(true, 1100);
    expect(gate.shouldSuppressHardwareMic()).toBe(true);
    expect(gate.evaluateSpeechStart(1200)).toBe('suppress');
    expect(gate.evaluateSpeechEnd(1250)).toBe(false);

    // AI stops speaking at 2000ms -> cooldown lasts until 2450ms
    gate.setAiSpeaking(false, 2000);
    expect(gate.shouldSuppressHardwareMic()).toBe(false);
    expect(gate.evaluateSpeechStart(2200)).toBe('suppress');
    expect(gate.evaluateSpeechEnd(2300)).toBe(false);

    // After cooldown expires -> accepts speech normally
    expect(gate.evaluateSpeechStart(2500)).toBe('accept');
    expect(gate.evaluateSpeechEnd(2600)).toBe(true);
  });

  it('triggers barge_in immediately while AI is speaking when enableBargeIn is true', () => {
    const gate = new EchoSuppressionGate({
      autoMuteWhileSpeaking: true,
      enableBargeIn: true,
      postSpeechCooldownMs: 450,
    });

    gate.setAiSpeaking(true, 1000);
    expect(gate.shouldSuppressHardwareMic()).toBe(false);
    expect(gate.evaluateSpeechStart(1200)).toBe('barge_in');
    expect(gate.evaluateSpeechEnd(1500)).toBe(true);
  });

  it('encodes Float32 PCM audio into a valid 16kHz mono RIFF/WAV base64 payload', () => {
    const samples = new Float32Array([0, 0.5, -0.5, 1.0, -1.0]);
    const base64 = encodeFloat32ToWavBase64(samples, 16000);
    const wav = Buffer.from(base64, 'base64');

    expect(wav.byteLength).toBe(44 + samples.length * 2);
    expect(wav.toString('ascii', 0, 4)).toBe('RIFF');
    expect(wav.toString('ascii', 8, 12)).toBe('WAVE');
    expect(wav.readUInt32LE(24)).toBe(16000);
    expect(wav.readUInt16LE(22)).toBe(1);
    expect(wav.readInt16LE(44)).toBe(0);
    expect(wav.readInt16LE(44 + 6)).toBe(32767);
    expect(wav.readInt16LE(44 + 8)).toBe(-32768);
  });

  it('maps sensitivity values to bounded positive/negative VAD thresholds', () => {
    const low = computeVadThresholds(0.1);
    const high = computeVadThresholds(0.9);
    expect(high.positiveSpeechThreshold).toBeLessThan(low.positiveSpeechThreshold);
    expect(low.negativeSpeechThreshold).toBeLessThan(low.positiveSpeechThreshold);
    expect(high.negativeSpeechThreshold).toBeLessThan(high.positiveSpeechThreshold);
  });
});
