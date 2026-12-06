import fs from 'node:fs';
import path from 'node:path';
import type { ConnectionTestResult, LipSyncResponse } from '../../../shared/types';

export async function generateLipSyncVideo(params: {
  endpointUrl: string;
  audioBuffer: Buffer;
  audioMimeType: string;
  sourceMediaPath: string | null;
  timeoutMs?: number;
}): Promise<LipSyncResponse> {
  const endpointUrl = params.endpointUrl.trim();
  if (!endpointUrl) {
    return { ok: false, message: '外部リップシンクAPIのエンドポイントURLが未設定です。' };
  }

  const startedAt = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), params.timeoutMs ?? 20000);

  try {
    const form = new FormData();
    const audioExt = params.audioMimeType.includes('mp3') ? 'mp3' : 'wav';
    form.append(
      'audio',
      new Blob([new Uint8Array(params.audioBuffer)], { type: params.audioMimeType || 'audio/wav' }),
      `utterance.${audioExt}`
    );

    if (params.sourceMediaPath && fs.existsSync(params.sourceMediaPath)) {
      const mediaBuf = fs.readFileSync(params.sourceMediaPath);
      const ext = path.extname(params.sourceMediaPath).toLowerCase();
      const mediaMime =
        ext === '.webm'
          ? 'video/webm'
          : ext === '.mp4'
            ? 'video/mp4'
            : ext === '.png'
              ? 'image/png'
              : 'image/jpeg';
      const fieldName = ext === '.webm' || ext === '.mp4' ? 'source_video' : 'source_image';
      form.append(
        fieldName,
        new Blob([new Uint8Array(mediaBuf)], { type: mediaMime }),
        path.basename(params.sourceMediaPath)
      );
    }

    const res = await fetch(endpointUrl, {
      method: 'POST',
      body: form,
      signal: controller.signal,
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      return {
        ok: false,
        endpointUrl,
        message: `外部リップシンクAPIエラー (HTTP ${res.status}): ${errText.slice(0, 240) || res.statusText}`,
      };
    }

    const contentType = res.headers.get('content-type')?.toLowerCase() ?? '';
    if (contentType.includes('application/json')) {
      const json = (await res.json()) as {
        video_base64?: string;
        videoBase64?: string;
        mime_type?: string;
        mimeType?: string;
      };
      const b64 = json.video_base64 ?? json.videoBase64;
      if (!b64) {
        return {
          ok: false,
          endpointUrl,
          message: '外部リップシンクAPI応答に動画データ（video_base64）が含まれていません。',
        };
      }
      return {
        ok: true,
        videoBase64: b64,
        mimeType: json.mime_type ?? json.mimeType ?? 'video/mp4',
        latencyMs: Date.now() - startedAt,
      };
    }

    const bytes = Buffer.from(await res.arrayBuffer());
    if (bytes.byteLength === 0) {
      return {
        ok: false,
        endpointUrl,
        message: '外部リップシンクAPIから空の動画が返されました。',
      };
    }

    return {
      ok: true,
      videoBase64: bytes.toString('base64'),
      mimeType: contentType.split(';')[0]?.trim() || 'video/mp4',
      latencyMs: Date.now() - startedAt,
    };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      ok: false,
      endpointUrl,
      message: isAbort
        ? `外部リップシンクAPIがタイムアウトしました (${endpointUrl})`
        : `外部リップシンクAPIに接続できません (${endpointUrl}): ${
            err instanceof Error ? err.message : String(err)
          }`,
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function testLipSyncEndpoint(endpointUrl: string): Promise<ConnectionTestResult> {
  const clean = endpointUrl.trim();
  if (!clean) {
    return {
      ok: false,
      provider: 'realtime_lipsync',
      latencyMs: 0,
      message: 'エンドポイントURLを入力してください（例: http://127.0.0.1:8090/v1/lipsync）。',
    };
  }

  let healthUrl = clean;
  try {
    const parsed = new URL(clean);
    healthUrl = `${parsed.origin}/health`;
  } catch {
    return {
      ok: false,
      provider: 'realtime_lipsync',
      latencyMs: 0,
      endpointUrl: clean,
      message: `無効なURL形式です: ${clean}`,
    };
  }

  const startedAt = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);

  try {
    const res = await fetch(healthUrl, { signal: controller.signal });
    const latencyMs = Date.now() - startedAt;
    if (res.ok || res.status === 404 || res.status === 405) {
      return {
        ok: true,
        provider: 'realtime_lipsync',
        latencyMs,
        endpointUrl: clean,
        message: `外部リップシンクサーバーへの疎通を確認しました (HTTP ${res.status})`,
      };
    }
    return {
      ok: false,
      provider: 'realtime_lipsync',
      latencyMs,
      endpointUrl: healthUrl,
      message: `サーバー応答エラー (HTTP ${res.status})`,
    };
  } catch (err) {
    return {
      ok: false,
      provider: 'realtime_lipsync',
      latencyMs: Date.now() - startedAt,
      endpointUrl: clean,
      message: `外部リップシンクサーバーに接続できません (${clean}): ${
        err instanceof Error ? err.message : String(err)
      }`,
    };
  } finally {
    clearTimeout(timer);
  }
}
