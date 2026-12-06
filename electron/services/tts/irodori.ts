import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
  classifyTTSError,
  TTSProviderError,
  type TTSProvider,
  type TTSSynthesisInput,
  type TTSSynthesisOutput,
} from './interface';

export interface IrodoriTTSConfig {
  baseUrl: string;
  voice?: string;
  steps: number;
  speed: number;
  referenceAudioPath?: string | null;
}

function sanitizeVoiceId(raw: string): string {
  const slug = raw
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
  return slug || 'kanna_ref';
}

function extractVoiceIds(parsed: unknown): string[] {
  const results: string[] = [];

  const pushEntry = (item: unknown): void => {
    if (typeof item === 'string' && item.trim()) {
      results.push(item.trim());
    } else if (item && typeof item === 'object') {
      const obj = item as Record<string, unknown>;
      const candidate = obj.id ?? obj.voice_id ?? obj.name ?? obj.voice;
      if (typeof candidate === 'string' && candidate.trim()) {
        results.push(candidate.trim());
      }
    }
  };

  if (Array.isArray(parsed)) {
    for (const item of parsed) pushEntry(item);
  } else if (parsed && typeof parsed === 'object') {
    const obj = parsed as Record<string, unknown>;
    const list = obj.voices ?? obj.data ?? obj.items;
    if (Array.isArray(list)) {
      for (const item of list) pushEntry(item);
    } else if (list && typeof list === 'object') {
      for (const key of Object.keys(list as Record<string, unknown>)) {
        if (key.trim()) results.push(key.trim());
      }
    }
  }

  return Array.from(new Set(results));
}

export async function fetchIrodoriVoices(baseUrl: string, timeoutMs = 4000): Promise<string[]> {
  const base = baseUrl.replace(/\/+$/, '');
  const rootWithoutV1 = base.replace(/\/v1$/i, '');
  const candidates = Array.from(
    new Set([`${base}/audio/voices`, `${base}/voices`, `${rootWithoutV1}/voices`])
  );

  for (const url of candidates) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, { signal: controller.signal });
      if (!res.ok) continue;
      const parsed = (await res.json()) as unknown;
      const voices = extractVoiceIds(parsed);
      if (voices.length > 0) {
        return voices;
      }
    } catch {
      // Try next candidate endpoint
    } finally {
      clearTimeout(timer);
    }
  }

  return [];
}

export async function uploadIrodoriVoice(
  baseUrl: string,
  filePath: string,
  voiceId?: string
): Promise<{ ok: boolean; voiceId?: string; message: string }> {
  const resolved = path.resolve(filePath);
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
    return { ok: false, message: `サンプル音声ファイルが見つかりません: ${resolved}` };
  }

  const base = baseUrl.replace(/\/+$/, '');
  const filename = path.basename(resolved);
  const ext = path.extname(filename).toLowerCase();
  const stem = path.basename(filename, ext);
  const targetVoiceId = sanitizeVoiceId(voiceId?.trim() || stem);

  const mimeMap: Record<string, string> = {
    '.wav': 'audio/wav',
    '.mp3': 'audio/mpeg',
    '.flac': 'audio/flac',
    '.ogg': 'audio/ogg',
    '.opus': 'audio/opus',
    '.aac': 'audio/aac',
    '.m4a': 'audio/mp4',
  };
  let uploadExt = ext || '.wav';
  let mimeType = mimeMap[ext] ?? 'audio/wav';
  let fileBuffer = fs.readFileSync(resolved);

  // Transcode .m4a / .aac / .webm to clean WAV when ffmpeg is available to prevent torchaudio/soundfile codec issues
  if (ext === '.m4a' || ext === '.aac' || ext === '.webm') {
    try {
      const converted = execFileSync(
        'ffmpeg',
        ['-v', 'error', '-i', resolved, '-ac', '1', '-ar', '24000', '-f', 'wav', 'pipe:1'],
        { maxBuffer: 50 * 1024 * 1024 }
      );
      if (converted.byteLength > 44) {
        fileBuffer = converted;
        uploadExt = '.wav';
        mimeType = 'audio/wav';
      }
    } catch {
      // Fallback: upload original .m4a directly (Irodori-TTS-Server also lists .m4a in VOICE_EXTENSIONS)
    }
  }

  const buildForm = (includeVoiceIdField: boolean): FormData => {
    const form = new FormData();
    const blob = new Blob([new Uint8Array(fileBuffer)], { type: mimeType });
    form.append('file', blob, `${targetVoiceId}${uploadExt}`);
    if (includeVoiceIdField) {
      form.append('voice_id', targetVoiceId);
    }
    return form;
  };

  try {
    // Try POST /v1/audio/voices
    let res = await fetch(`${base}/audio/voices`, {
      method: 'POST',
      body: buildForm(true),
    });

    // If voice_id already exists (409 Conflict), replace via PUT /v1/audio/voices/{voice_id}
    if (res.status === 409) {
      res = await fetch(`${base}/audio/voices/${encodeURIComponent(targetVoiceId)}`, {
        method: 'PUT',
        body: buildForm(false),
      });
    }

    const bodyText = await res.text().catch(() => '');
    if (!res.ok) {
      return {
        ok: false,
        message: `サンプル音声の登録に失敗しました (HTTP ${res.status}): ${bodyText.slice(0, 260) || res.statusText}`,
      };
    }

    let returnedId = targetVoiceId;
    try {
      const parsed = JSON.parse(bodyText) as { id?: string; voice_id?: string };
      if (parsed.id) returnedId = parsed.id;
      else if (parsed.voice_id) returnedId = parsed.voice_id;
    } catch {
      // Keep targetVoiceId
    }

    return {
      ok: true,
      voiceId: returnedId,
      message: `サンプル音声をボイス '${returnedId}' として Irodori-TTS-Server へ登録しました。`,
    };
  } catch (err) {
    return {
      ok: false,
      message: `Irodori-TTS-Server (${base}) へ接続できません: ${
        err instanceof Error ? err.message : String(err)
      }`,
    };
  }
}

export class IrodoriTTSProvider implements TTSProvider {
  readonly id = 'irodori' as const;
  private readonly config: IrodoriTTSConfig;

  constructor(config: IrodoriTTSConfig) {
    this.config = config;
  }

  async synthesize(input: TTSSynthesisInput): Promise<TTSSynthesisOutput> {
    const base = this.config.baseUrl.replace(/\/+$/, '');
    const endpointUrl = `${base}/audio/speech`;
    const startedAt = Date.now();

    const controller = new AbortController();
    let didTimeout = false;

    const onExternalAbort = (): void => {
      controller.abort();
    };
    if (input.signal.aborted) {
      controller.abort();
    } else {
      input.signal.addEventListener('abort', onExternalAbort, { once: true });
    }

    // Irodori-TTS lazy-loads weights on first request, so ensure generous timeout floor
    const effectiveTimeoutMs = Math.max(input.timeoutMs, 90000);
    const timeoutHandle = setTimeout(() => {
      didTimeout = true;
      controller.abort();
    }, effectiveTimeoutMs);

    try {
      const refPath = this.config.referenceAudioPath?.trim() || '';
      let voiceName = this.config.voice?.trim() ?? '';

      // If voiceName is empty, check server voices or auto-upload configured sample reference audio
      if (!voiceName) {
        if (refPath && fs.existsSync(refPath)) {
          const uploaded = await uploadIrodoriVoice(base, refPath);
          if (uploaded.ok && uploaded.voiceId) {
            voiceName = uploaded.voiceId;
          }
        }
        if (!voiceName) {
          const discovered = await fetchIrodoriVoices(base, 3000);
          voiceName = discovered[0] ?? 'none';
        }
      }

      const sendSpeechRequest = async (selectedVoice: string): Promise<Response> => {
        const payload: Record<string, unknown> = {
          model: 'irodori-tts',
          voice: selectedVoice,
          input: input.text,
          response_format: 'wav',
          speed: this.config.speed,
          irodori: {
            num_steps: this.config.steps,
          },
        };
        return fetch(endpointUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(payload),
          signal: controller.signal,
        });
      };

      const isMissingVoiceBody = (body: string): boolean =>
        body.includes('voice_not_found') ||
        body.includes('Unknown voice') ||
        body.includes('was not found');

      let response = await sendSpeechRequest(voiceName);

      // If server reports unknown/missing voice and a local reference sample audio exists, auto-upload it and retry once
      if (response.status === 400 && refPath && fs.existsSync(refPath)) {
        const errPreview = await response.clone().text().catch(() => '');
        if (isMissingVoiceBody(errPreview)) {
          const uploaded = await uploadIrodoriVoice(
            base,
            refPath,
            voiceName === 'default' || voiceName === 'none' ? undefined : voiceName
          );
          if (uploaded.ok && uploaded.voiceId) {
            voiceName = uploaded.voiceId;
            response = await sendSpeechRequest(voiceName);
          }
        }
      }

      if (!response.ok) {
        const errorBody = await response.text().catch(() => '');
        let hint = '';
        if (response.status === 400 && isMissingVoiceBody(errorBody)) {
          const available = await fetchIrodoriVoices(base, 2500);
          hint =
            available.length > 0
              ? ` 利用可能なボイス: ${available.join(', ')}（設定画面の「ボイス名」に指定してください）`
              : ' 設定画面の Irodori-TTS「参照サンプル音声」から音声ファイル(.wav/.m4a等)を選択して登録してください。';
        }
        throw new TTSProviderError(
          'API_ERROR',
          'irodori',
          `Irodori-TTS-Server エラー (HTTP ${response.status}): ${errorBody.slice(0, 300) || response.statusText}${hint}`,
          endpointUrl
        );
      }

      const arrayBuffer = await response.arrayBuffer();
      const audio = Buffer.from(arrayBuffer);
      if (audio.byteLength === 0) {
        throw new TTSProviderError(
          'API_ERROR',
          'irodori',
          'Irodori-TTS-Server から空の音声データが返されました。',
          endpointUrl
        );
      }

      const contentType = response.headers.get('content-type')?.split(';')[0]?.trim() || 'audio/wav';
      return {
        audio,
        mimeType: contentType,
        latencyMs: Date.now() - startedAt,
      };
    } catch (error) {
      throw classifyTTSError(error, 'irodori', endpointUrl, didTimeout);
    } finally {
      clearTimeout(timeoutHandle);
      input.signal.removeEventListener('abort', onExternalAbort);
    }
  }
}
