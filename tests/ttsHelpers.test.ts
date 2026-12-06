import { describe, expect, it } from 'vitest';
import {
  classifyTTSError,
  parsePcmRateFromMime,
  wrapPcm16ToWav,
} from '../electron/services/tts/interface';

describe('TTS helpers (WAV wrapping & error classification)', () => {
  it('wraps raw PCM16 bytes into a valid 44-byte RIFF/WAVE header', () => {
    const pcm = Buffer.from([0x00, 0x01, 0xff, 0x7f, 0x00, 0x80]);
    const wav = wrapPcm16ToWav(pcm, 24000, 1, 16);

    expect(wav.byteLength).toBe(44 + pcm.byteLength);
    expect(wav.toString('ascii', 0, 4)).toBe('RIFF');
    expect(wav.readUInt32LE(4)).toBe(36 + pcm.byteLength);
    expect(wav.toString('ascii', 8, 12)).toBe('WAVE');
    expect(wav.toString('ascii', 12, 16)).toBe('fmt ');
    expect(wav.readUInt16LE(20)).toBe(1); // PCM
    expect(wav.readUInt16LE(22)).toBe(1); // mono
    expect(wav.readUInt32LE(24)).toBe(24000); // sampleRate
    expect(wav.readUInt32LE(40)).toBe(pcm.byteLength);
    expect(wav.subarray(44).equals(pcm)).toBe(true);
  });

  it('extracts sample rate from Gemini PCM MIME strings with safe fallback', () => {
    expect(parsePcmRateFromMime('audio/L16;codec=pcm;rate=24000')).toBe(24000);
    expect(parsePcmRateFromMime('audio/pcm; rate=16000')).toBe(16000);
    expect(parsePcmRateFromMime('audio/wav', 24000)).toBe(24000);
  });

  it('classifies ECONNREFUSED and timeout errors cleanly with URL context', () => {
    const connErr = Object.assign(new Error('fetch failed'), {
      cause: { code: 'ECONNREFUSED' },
    });
    const classified = classifyTTSError(connErr, 'voicevox', 'http://127.0.0.1:50021', false);
    expect(classified.code).toBe('CONNECTION_REFUSED');
    expect(classified.endpointUrl).toBe('http://127.0.0.1:50021');
    expect(classified.message).toContain('VOICEVOX ENGINE');

    const timeoutClassified = classifyTTSError(
      new Error('aborted'),
      'irodori',
      'http://127.0.0.1:8088/v1/audio/speech',
      true
    );
    expect(timeoutClassified.code).toBe('TIMEOUT');
    expect(timeoutClassified.message).toContain('Irodori-TTS-Server');
  });
});
