import { registerCharactersIpc } from './characters';
import { registerChatIpc } from './chat';
import { registerConnectionTestIpc } from './connectionTest';
import type { MainAppContext } from './context';
import { registerLipSyncIpc } from './lipsync';
import { registerMemoryIpc } from './memory';
import { registerRagIpc } from './rag';
import { registerRuntimesIpc } from './runtimes';
import { registerSessionsIpc } from './sessions';
import { registerSettingsIpc } from './settings';
import { registerSttIpc } from './stt';
import { registerTtsIpc } from './tts';

export function registerAllIpcHandlers(ctx: MainAppContext): void {
  registerSettingsIpc(ctx);
  registerSessionsIpc(ctx);
  registerCharactersIpc(ctx);
  registerChatIpc(ctx);
  registerTtsIpc(ctx);
  registerSttIpc(ctx);
  registerConnectionTestIpc(ctx);
  registerRuntimesIpc(ctx);
  registerMemoryIpc(ctx);
  registerRagIpc(ctx);
  registerLipSyncIpc(ctx);
}
