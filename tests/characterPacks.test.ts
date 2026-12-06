import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { afterEach, describe, expect, it } from 'vitest';
import { SettingsService } from '../electron/services/settings';

const tempDirs: string[] = [];

function createTempDir(prefix = 'ai-avatar-char-test-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('SettingsService Character Pack Management (CRUD + ZIP Import/Export)', () => {
  it('creates anime and photorealistic characters, assigns assets, and exports/imports ZIP packs', () => {
    const userData = createTempDir();
    const bundledSample = path.resolve(process.cwd(), 'assets', 'sample-character');
    const service = new SettingsService(userData, bundledSample);

    expect(service.listCharacters()).toHaveLength(1);

    const created = service.saveCharacter({
      name: 'リアルキャスター',
      style: 'photorealistic',
      systemPrompt: '# リアルキャスター\n明瞭なアナウンサー口調で話します。',
      voiceOverride: {
        voicevox: { speakerId: 2, speedScale: 1.05 },
        gemini_tts: { voiceName: 'Aoede', styleInstruction: 'ニュースキャスター風に話す' },
      },
      tagMapping: {
        'action:explaining': 'explaining',
        'emotion:smile': 'speaking_smile',
      },
    });

    expect(created.profile.style).toBe('photorealistic');
    expect(created.profile.voiceOverride.voicevox?.speakerId).toBe(2);
    expect(service.listCharacters()).toHaveLength(2);

    // Assign motion video & sheet image
    const sampleVideo = path.join(bundledSample, 'motions', 'idle.webm');
    const sampleImg = path.join(bundledSample, 'sheets', 'front_bust.png');
    if (fs.existsSync(sampleVideo) && fs.existsSync(sampleImg)) {
      const afterVideo = service.assignCharacterAsset(
        created.profile.id,
        { kind: 'motion', state: 'idle' },
        sampleVideo
      );
      expect(afterVideo?.assetUrls.motions.idle).toContain('motions/idle.webm');

      const afterImg = service.assignCharacterAsset(
        created.profile.id,
        { kind: 'sheet', key: 'front_bust' },
        sampleImg
      );
      expect(afterImg?.assetUrls.sheets.front_bust).toContain('sheets/front_bust.png');
    }

    // Export as ZIP and re-import as a new distinct character pack
    const zipPath = path.join(createTempDir('zip-out-'), 'caster.zip');
    service.exportCharacterToZip(created.profile.id, zipPath);
    expect(fs.existsSync(zipPath)).toBe(true);

    const imported = service.importCharacterFromZip(zipPath);
    expect(imported.profile.id).not.toBe(created.profile.id);
    expect(imported.profile.name).toBe('リアルキャスター');
    expect(imported.profile.style).toBe('photorealistic');
    expect(imported.systemPrompt).toContain('アナウンサー口調');
    expect(service.listCharacters()).toHaveLength(3);

    // Delete imported character cleanly
    expect(service.deleteCharacter(imported.profile.id)).toBe(true);
    expect(service.listCharacters()).toHaveLength(2);
  });

  it('rejects malicious ZIP archives containing path traversal entries (Zip-Slip)', () => {
    const userData = createTempDir();
    const service = new SettingsService(userData, path.resolve(process.cwd(), 'assets', 'sample-character'));

    const maliciousZip = path.join(createTempDir('zip-evil-'), 'evil.zip');
    const zip = new AdmZip();
    zip.addFile('placeholder.txt', Buffer.from('pwned', 'utf-8'));
    zip.getEntries()[0]!.entryName = '../../escaped.txt';
    zip.writeZip(maliciousZip);

    expect(() => service.importCharacterFromZip(maliciousZip)).toThrow(/不正なZIPパス/);
  });
});
