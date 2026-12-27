import type Database from 'better-sqlite3';
import type { RagRepository } from '../db/ragRepository';
import type { ChatRepository } from '../db/repository';
import type { SecretStore } from '../security/secrets';
import type { RuntimeManager } from '../services/runtimes';
import type { SettingsService } from '../services/settings';

export interface MainAppContext {
  settingsService: SettingsService;
  secretStore: SecretStore;
  runtimeManager: RuntimeManager;
  getDb: () => Database.Database;
  getRepository: () => ChatRepository;
  getRagRepository: () => RagRepository;
  reloadDataRoot: () => void;
}
