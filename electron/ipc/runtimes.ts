import { ipcMain } from 'electron';
import type { ManagedRuntimeAccelerator, ManagedRuntimeId } from '../../shared/types';
import type { MainAppContext } from './context';

export function registerRuntimesIpc(ctx: MainAppContext): void {
  ipcMain.handle('runtimes:get-states', () => {
    return ctx.runtimeManager.getAllStates();
  });

  ipcMain.handle(
    'runtimes:install',
    (_event, id: ManagedRuntimeId, options: { accelerator: ManagedRuntimeAccelerator }) => {
      return ctx.runtimeManager.install(id, options);
    }
  );

  ipcMain.handle('runtimes:uninstall', (_event, id: ManagedRuntimeId) => {
    return ctx.runtimeManager.uninstall(id);
  });

  ipcMain.handle('runtimes:start', (_event, id: ManagedRuntimeId) => {
    return ctx.runtimeManager.start(id);
  });

  ipcMain.handle('runtimes:stop', (_event, id: ManagedRuntimeId) => {
    return ctx.runtimeManager.stop(id);
  });

  ipcMain.handle('runtimes:check-prerequisites', () => {
    return ctx.runtimeManager.checkPrerequisites();
  });
}
