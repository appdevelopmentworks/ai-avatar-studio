import fs from 'node:fs';
import path from 'node:path';
import { safeStorage } from 'electron';
import type { SecretKeyName, SecretStatusMap } from '../../shared/types';

interface SecretsFileFormat {
  version: number;
  encrypted: Partial<Record<SecretKeyName, string>>;
}

const ALL_SECRET_KEYS: readonly SecretKeyName[] = [
  'GEMINI_API_KEY',
  'OPENROUTER_API_KEY',
  'OPENAI_COMPATIBLE_API_KEY',
  'TAVILY_API_KEY',
] as const;

export class SecretStore {
  private secretsFilePath: string;

  constructor(dataRootPath: string) {
    this.secretsFilePath = path.join(dataRootPath, 'secrets.enc');
  }

  setDataRoot(dataRootPath: string): void {
    this.secretsFilePath = path.join(dataRootPath, 'secrets.enc');
  }

  isEncryptionAvailable(): boolean {
    try {
      return safeStorage.isEncryptionAvailable();
    } catch {
      return false;
    }
  }

  private readStore(): SecretsFileFormat {
    if (!fs.existsSync(this.secretsFilePath)) {
      return { version: 1, encrypted: {} };
    }
    try {
      const raw = fs.readFileSync(this.secretsFilePath, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<SecretsFileFormat>;
      return {
        version: typeof parsed.version === 'number' ? parsed.version : 1,
        encrypted: parsed.encrypted && typeof parsed.encrypted === 'object' ? parsed.encrypted : {},
      };
    } catch {
      return { version: 1, encrypted: {} };
    }
  }

  private writeStore(store: SecretsFileFormat): void {
    fs.mkdirSync(path.dirname(this.secretsFilePath), { recursive: true });
    fs.writeFileSync(this.secretsFilePath, JSON.stringify(store, null, 2), {
      encoding: 'utf-8',
      mode: 0o600,
    });
  }

  setSecret(key: SecretKeyName, value: string): SecretStatusMap {
    const trimmed = value.trim();
    if (!trimmed) {
      return this.deleteSecret(key);
    }

    if (!this.isEncryptionAvailable()) {
      throw new Error(
        'OSネイティブ暗号化（safeStorage）が利用できないため、APIキーを安全に保存できません。'
      );
    }

    const encryptedBuffer = safeStorage.encryptString(trimmed);
    const store = this.readStore();
    store.encrypted[key] = encryptedBuffer.toString('base64');
    this.writeStore(store);

    return this.getStatus();
  }

  getSecret(key: SecretKeyName): string | null {
    const store = this.readStore();
    const encoded = store.encrypted[key];
    if (!encoded) {
      return null;
    }

    if (!this.isEncryptionAvailable()) {
      return null;
    }

    try {
      const buffer = Buffer.from(encoded, 'base64');
      return safeStorage.decryptString(buffer);
    } catch {
      return null;
    }
  }

  deleteSecret(key: SecretKeyName): SecretStatusMap {
    const store = this.readStore();
    delete store.encrypted[key];
    this.writeStore(store);
    return this.getStatus();
  }

  getStatus(): SecretStatusMap {
    const store = this.readStore();
    const status = {} as SecretStatusMap;
    for (const key of ALL_SECRET_KEYS) {
      status[key] = Boolean(store.encrypted[key]);
    }
    return status;
  }
}
