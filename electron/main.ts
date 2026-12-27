import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import type Database from 'better-sqlite3';
import {
  app,
  BrowserWindow,
  globalShortcut,
  ipcMain,
  protocol,
  screen,
  session,
} from 'electron';
import type { WindowMode } from '../shared/types';
import { RagRepository } from './db/ragRepository';
import { ChatRepository } from './db/repository';
import { initializeDatabase } from './db/sqlite';
import { registerAllIpcHandlers } from './ipc';
import { abortAllChatRequests } from './ipc/chat';
import type { MainAppContext } from './ipc/context';
import { abortAllTTSRequests } from './ipc/tts';
import { SecretStore } from './security/secrets';
import { RuntimeManager } from './services/runtimes';
import { SettingsService } from './services/settings';

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'avatar-asset',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
      corsEnabled: true,
    },
  },
  {
    scheme: 'app',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
    },
  },
]);

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.onnx': 'application/octet-stream',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.webm': 'video/webm',
  '.mp4': 'video/mp4',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.flac': 'audio/flac',
  '.aac': 'audio/aac',
  '.opus': 'audio/opus',
  '.ogg': 'audio/ogg',
};

function getMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  return MIME_TYPES[ext] ?? 'application/octet-stream';
}

function createFileStreamResponse(request: Request, filePath: string): Response {
  const stat = fs.statSync(filePath);
  const totalSize = stat.size;
  const contentType = getMimeType(filePath);
  const rangeHeader = request.headers.get('range');

  if (rangeHeader) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
    if (match) {
      const start = match[1] ? Number.parseInt(match[1], 10) : 0;
      const end = match[2] ? Math.min(Number.parseInt(match[2], 10), totalSize - 1) : totalSize - 1;

      if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= totalSize) {
        return new Response(null, {
          status: 416,
          headers: {
            'Content-Range': `bytes */${totalSize}`,
          },
        });
      }

      const chunkSize = end - start + 1;
      const stream = fs.createReadStream(filePath, { start, end });
      return new Response(Readable.toWeb(stream) as ReadableStream, {
        status: 206,
        headers: {
          'Content-Type': contentType,
          'Content-Length': String(chunkSize),
          'Content-Range': `bytes ${start}-${end}/${totalSize}`,
          'Accept-Ranges': 'bytes',
          'Cache-Control': 'no-cache',
        },
      });
    }
  }

  const stream = fs.createReadStream(filePath);
  return new Response(Readable.toWeb(stream) as ReadableStream, {
    status: 200,
    headers: {
      'Content-Type': contentType,
      'Content-Length': String(totalSize),
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-cache',
    },
  });
}

let activeWindow: BrowserWindow | null = null;
let currentWindowMode: WindowMode = 'normal';
let isSwitchingWindow = false;
let dbInstance: Database.Database | null = null;
let repositoryInstance: ChatRepository | null = null;
let ragRepositoryInstance: RagRepository | null = null;
let settingsServiceInstance: SettingsService | null = null;
let runtimeManagerInstance: RuntimeManager | null = null;

function resolveAppRoot(): string {
  return app.isPackaged ? app.getAppPath() : path.resolve(__dirname, '..');
}

function resolveBundledSampleDir(): string {
  if (app.isPackaged) {
    return path.join(process.resourcesPath, 'assets', 'sample-character');
  }
  return path.resolve(resolveAppRoot(), 'assets', 'sample-character');
}

function resolveBundledSidecarsDir(): string {
  if (app.isPackaged) {
    return path.join(process.resourcesPath, 'sidecars');
  }
  return path.resolve(resolveAppRoot(), 'resources', 'sidecars');
}

function resolveAppIconPath(): string | undefined {
  const filename = process.platform === 'win32' ? 'icon.ico' : 'icon.png';
  const candidate = app.isPackaged
    ? path.join(process.resourcesPath, 'assets', filename)
    : path.resolve(resolveAppRoot(), 'assets', filename);
  return fs.existsSync(candidate) ? candidate : undefined;
}

function resolveRendererOutDir(): string {
  return path.resolve(resolveAppRoot(), 'out');
}

function getTargetUrl(mode: WindowMode): string {
  const devUrl = process.env.ELECTRON_DEV_URL;
  const suffix = mode === 'pet' ? '?mode=pet' : '';
  if (devUrl) {
    const clean = devUrl.replace(/\/+$/, '');
    return `${clean}/${suffix}`;
  }
  return `app://renderer/index.html${suffix}`;
}

function registerProtocols(settingsService: SettingsService): void {
  protocol.handle('avatar-asset', (request) => {
    try {
      const parsed = new URL(request.url);
      const characterId = decodeURIComponent(parsed.hostname);
      const relativePath = decodeURIComponent(parsed.pathname).replace(/^\/+/, '');
      const resolvedPath = settingsService.resolveCharacterAssetPath(characterId, relativePath);

      if (!resolvedPath) {
        return new Response('Asset Not Found', { status: 404 });
      }
      return createFileStreamResponse(request, resolvedPath);
    } catch {
      return new Response('Invalid Asset URL', { status: 400 });
    }
  });

  protocol.handle('app', (request) => {
    try {
      const outDir = resolveRendererOutDir();
      const parsed = new URL(request.url);
      let reqPath = decodeURIComponent(parsed.pathname);
      if (reqPath === '/' || reqPath === '') {
        reqPath = '/index.html';
      }

      const candidate = path.resolve(outDir, reqPath.replace(/^\/+/, ''));
      const rel = path.relative(outDir, candidate);
      if (rel.startsWith('..') || path.isAbsolute(rel)) {
        return new Response('Forbidden', { status: 403 });
      }

      let targetFile = candidate;
      if (fs.existsSync(targetFile) && fs.statSync(targetFile).isDirectory()) {
        targetFile = path.join(targetFile, 'index.html');
      } else if (!fs.existsSync(targetFile) && fs.existsSync(`${targetFile}.html`)) {
        targetFile = `${targetFile}.html`;
      } else if (!fs.existsSync(targetFile)) {
        const indexFallback = path.join(targetFile, 'index.html');
        if (fs.existsSync(indexFallback)) {
          targetFile = indexFallback;
        }
      }

      if (!fs.existsSync(targetFile) || !fs.statSync(targetFile).isFile()) {
        return new Response('Not Found', { status: 404 });
      }

      return createFileStreamResponse(request, targetFile);
    } catch {
      return new Response('Internal Server Error', { status: 500 });
    }
  });
}

function configureMediaPermissions(): void {
  const allowedPermissions = new Set(['media', 'clipboard-sanitized-write']);
  const defaultSession = session.defaultSession;
  defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    callback(allowedPermissions.has(permission));
  });

  defaultSession.setPermissionCheckHandler((_webContents, permission) => {
    return allowedPermissions.has(permission);
  });
}

function createWindowForMode(mode: WindowMode): BrowserWindow {
  const isPet = mode === 'pet';
  const workArea = screen.getPrimaryDisplay().workArea;
  const petWidth = 380;
  const petHeight = 460;

  const win = new BrowserWindow({
    width: isPet ? petWidth : 1280,
    height: isPet ? petHeight : 820,
    x: isPet ? Math.max(workArea.x, workArea.x + workArea.width - petWidth - 28) : undefined,
    y: isPet ? Math.max(workArea.y, workArea.y + workArea.height - petHeight - 28) : undefined,
    minWidth: isPet ? 260 : 920,
    minHeight: isPet ? 300 : 620,
    frame: !isPet,
    transparent: isPet,
    hasShadow: !isPet,
    alwaysOnTop: isPet,
    resizable: true,
    backgroundColor: isPet ? '#00000000' : '#020617',
    icon: resolveAppIconPath(),
    title: isPet ? 'AI Avatar Studio (Pet Mode)' : 'AI Avatar Studio',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  if (isPet) {
    win.setAlwaysOnTop(true, 'floating');
    win.setIgnoreMouseEvents(true, { forward: true });
  }

  void win.loadURL(getTargetUrl(mode));

  win.on('closed', () => {
    if (activeWindow === win) {
      activeWindow = null;
    }
  });

  return win;
}

function switchWindowMode(nextMode: WindowMode): WindowMode {
  if (currentWindowMode === nextMode && activeWindow && !activeWindow.isDestroyed()) {
    if (!activeWindow.isVisible()) {
      activeWindow.show();
    }
    activeWindow.focus();
    return currentWindowMode;
  }

  abortAllChatRequests();
  abortAllTTSRequests();

  const previous = activeWindow;
  currentWindowMode = nextMode;
  settingsServiceInstance?.updateSettings({
    window: {
      mode: nextMode,
      alwaysOnTop: nextMode === 'pet',
    },
  });

  isSwitchingWindow = true;
  try {
    activeWindow = createWindowForMode(nextMode);
    if (previous && !previous.isDestroyed()) {
      previous.close();
    }
  } finally {
    isSwitchingWindow = false;
  }

  return currentWindowMode;
}

function registerWindowIpc(): void {
  ipcMain.handle('window:get-mode', (): WindowMode => currentWindowMode);

  ipcMain.handle('window:set-mode', (_event, mode: WindowMode): WindowMode => {
    return switchWindowMode(mode);
  });

  ipcMain.handle('window:set-ignore-mouse-events', (event, ignore: boolean): void => {
    if (currentWindowMode !== 'pet') return;
    const win = BrowserWindow.fromWebContents(event.sender);
    if (win && !win.isDestroyed()) {
      win.setIgnoreMouseEvents(ignore, { forward: true });
    }
  });

  ipcMain.handle('window:move-by', (event, dx: number, dy: number): void => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win || win.isDestroyed()) return;
    const bounds = win.getBounds();
    win.setBounds(
      {
        x: Math.round(bounds.x + dx),
        y: Math.round(bounds.y + dy),
        width: bounds.width,
        height: bounds.height,
      },
      false
    );
  });

  ipcMain.handle('window:hide', (event): void => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (win && !win.isDestroyed()) {
      win.hide();
    }
  });
}

function registerGlobalShortcuts(): void {
  globalShortcut.register('CommandOrControl+Shift+H', () => {
    if (currentWindowMode === 'pet' && activeWindow && !activeWindow.isDestroyed()) {
      if (activeWindow.isVisible()) {
        activeWindow.hide();
      } else {
        activeWindow.show();
        activeWindow.focus();
      }
      return;
    }

    switchWindowMode('pet');
  });
}

function broadcastToWindows(channel: string, payload: unknown): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      win.webContents.send(channel, payload);
    }
  }
}

function bootstrapServices(): MainAppContext {
  const settingsService = new SettingsService(
    app.getPath('userData'),
    resolveBundledSampleDir()
  );
  settingsServiceInstance = settingsService;

  const secretStore = new SecretStore(settingsService.getDataRootPath());
  const runtimeManager = new RuntimeManager(settingsService, resolveBundledSidecarsDir(), {
    onStatusChanged: (state) => broadcastToWindows('runtimes:status-changed', state),
    onLog: (logEvent) => broadcastToWindows('runtimes:log', logEvent),
  });
  runtimeManagerInstance = runtimeManager;

  const openDb = (): void => {
    if (dbInstance) {
      try {
        dbInstance.close();
      } catch {
        // Ignore close errors
      }
    }
    dbInstance = initializeDatabase(settingsService.getDatabasePath());
    repositoryInstance = new ChatRepository(dbInstance);
    ragRepositoryInstance = new RagRepository(dbInstance);
  };

  openDb();

  return {
    settingsService,
    secretStore,
    runtimeManager,
    getDb: () => {
      if (!dbInstance) {
        openDb();
      }
      return dbInstance!;
    },
    getRepository: () => {
      if (!repositoryInstance) {
        openDb();
      }
      return repositoryInstance!;
    },
    getRagRepository: () => {
      if (!ragRepositoryInstance) {
        openDb();
      }
      return ragRepositoryInstance!;
    },
    reloadDataRoot: () => {
      secretStore.setDataRoot(settingsService.getDataRootPath());
      void runtimeManager.stopAll().then(() => runtimeManager.refreshStatusesFromDisk());
      openDb();
    },
  };
}

app.whenReady().then(() => {
  const ctx = bootstrapServices();
  configureMediaPermissions();
  registerProtocols(ctx.settingsService);
  registerAllIpcHandlers(ctx);
  registerWindowIpc();
  registerGlobalShortcuts();
  void ctx.runtimeManager.startAutoStartRuntimes();

  currentWindowMode = 'normal';
  activeWindow = createWindowForMode('normal');

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      activeWindow = createWindowForMode(currentWindowMode);
    } else if (activeWindow && !activeWindow.isVisible()) {
      activeWindow.show();
    }
  });
});

app.on('window-all-closed', () => {
  if (isSwitchingWindow) return;
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
});

app.on('before-quit', () => {
  abortAllChatRequests();
  abortAllTTSRequests();
  if (runtimeManagerInstance) {
    runtimeManagerInstance.stopAllSync();
    runtimeManagerInstance = null;
  }
  if (dbInstance) {
    try {
      dbInstance.close();
    } catch {
      // Ignore close errors during shutdown
    }
    dbInstance = null;
    repositoryInstance = null;
    ragRepositoryInstance = null;
  }
  settingsServiceInstance = null;
});
