import { execFileSync, spawn, spawnSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import type {
  ManagedRuntimeAccelerator,
  ManagedRuntimeId,
  ManagedRuntimeLogEvent,
  ManagedRuntimeState,
  ManagedRuntimeStatus,
} from '../../shared/types';
import type { SettingsService } from './settings';

interface RuntimeMarker {
  version: number;
  accelerator: ManagedRuntimeAccelerator;
  installedAt: number;
}

export interface RuntimeManagerCallbacks {
  onStatusChanged?: (state: ManagedRuntimeState) => void;
  onLog?: (event: ManagedRuntimeLogEvent) => void;
}

const IRODORI_REPO_URL = 'https://github.com/Aratako/Irodori-TTS-Server.git';

function commandExists(cmd: string): boolean {
  const probe = process.platform === 'win32' ? 'where' : 'which';
  const res = spawnSync(probe, [cmd], { stdio: 'ignore' });
  return res.status === 0;
}

function getVenvPythonPath(venvDir: string): string {
  return process.platform === 'win32'
    ? path.join(venvDir, 'Scripts', 'python.exe')
    : path.join(venvDir, 'bin', 'python');
}

function isPortOpenOnce(host: string, port: number, timeoutMs = 450): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('error', () => {
      socket.destroy();
      resolve(false);
    });
    socket.once('timeout', () => {
      socket.destroy();
      resolve(false);
    });
    socket.connect(port, host);
  });
}

function waitForPortOpen(host: string, port: number, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve) => {
    const attempt = () => {
      if (Date.now() > deadline) {
        resolve(false);
        return;
      }
      const socket = new net.Socket();
      socket.setTimeout(500);
      socket.once('connect', () => {
        socket.destroy();
        resolve(true);
      });
      socket.once('error', () => {
        socket.destroy();
        setTimeout(attempt, 450);
      });
      socket.once('timeout', () => {
        socket.destroy();
        setTimeout(attempt, 450);
      });
      socket.connect(port, host);
    };
    attempt();
  });
}

function killProcessTree(proc: ChildProcess): Promise<void> {
  return new Promise((resolve) => {
    const pid = proc.pid;
    if (!pid) {
      resolve();
      return;
    }

    if (process.platform === 'win32') {
      const killer = spawn('taskkill', ['/pid', String(pid), '/t', '/f'], {
        stdio: 'ignore',
      });
      killer.on('close', () => resolve());
      killer.on('error', () => resolve());
      return;
    }

    try {
      proc.kill('SIGTERM');
    } catch {
      resolve();
      return;
    }

    const timer = setTimeout(() => {
      try {
        proc.kill('SIGKILL');
      } catch {
        // Ignore
      }
      resolve();
    }, 3000);

    proc.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

export class RuntimeManager {
  private readonly settingsService: SettingsService;
  private readonly bundledSidecarsDir: string;
  private readonly callbacks: RuntimeManagerCallbacks;

  private readonly processes = new Map<ManagedRuntimeId, ChildProcess>();
  private readonly statuses = new Map<ManagedRuntimeId, ManagedRuntimeStatus>();
  private readonly lastErrors = new Map<ManagedRuntimeId, string | null>();

  constructor(
    settingsService: SettingsService,
    bundledSidecarsDir: string,
    callbacks: RuntimeManagerCallbacks = {}
  ) {
    this.settingsService = settingsService;
    this.bundledSidecarsDir = bundledSidecarsDir;
    this.callbacks = callbacks;
    this.refreshStatusesFromDisk();
  }

  private getRuntimeRoot(id: ManagedRuntimeId): string {
    const folder = id === 'faster_whisper' ? 'faster-whisper' : 'irodori-tts';
    return path.join(this.settingsService.getDataRootPath(), 'runtimes', folder);
  }

  private getMarkerPath(id: ManagedRuntimeId): string {
    return path.join(this.getRuntimeRoot(id), '.installed.json');
  }

  private readMarker(id: ManagedRuntimeId): RuntimeMarker | null {
    const markerPath = this.getMarkerPath(id);
    if (!fs.existsSync(markerPath)) return null;
    try {
      return JSON.parse(fs.readFileSync(markerPath, 'utf-8')) as RuntimeMarker;
    } catch {
      return null;
    }
  }

  private isInstalledOnDisk(id: ManagedRuntimeId): boolean {
    const marker = this.readMarker(id);
    if (!marker) return false;
    const root = this.getRuntimeRoot(id);
    if (id === 'faster_whisper') {
      return (
        fs.existsSync(getVenvPythonPath(path.join(root, '.venv'))) &&
        fs.existsSync(path.join(root, 'faster_whisper_server.py'))
      );
    }
    return fs.existsSync(path.join(root, 'repo', 'pyproject.toml'));
  }

  refreshStatusesFromDisk(): void {
    const ids: ManagedRuntimeId[] = ['faster_whisper', 'irodori_tts'];
    for (const id of ids) {
      if (this.processes.has(id)) continue;
      const current = this.statuses.get(id);
      if (current === 'installing' || current === 'starting') continue;
      this.statuses.set(id, this.isInstalledOnDisk(id) ? 'stopped' : 'not_installed');
    }
  }

  checkPrerequisites(): { hasUv: boolean; hasGit: boolean; hasPython: boolean } {
    return {
      hasUv: commandExists('uv'),
      hasGit: commandExists('git'),
      hasPython: commandExists('python') || commandExists('python3'),
    };
  }

  getState(id: ManagedRuntimeId): ManagedRuntimeState {
    const settings = this.settingsService.getSettings();
    const cfg = settings.runtimes[id];
    const installed = this.isInstalledOnDisk(id);
    const proc = this.processes.get(id);
    const status = this.statuses.get(id) ?? (installed ? 'stopped' : 'not_installed');

    return {
      id,
      status,
      installed,
      installDir: this.getRuntimeRoot(id),
      port: cfg.port,
      accelerator: cfg.accelerator,
      autoStart: cfg.autoStart,
      pid: proc?.pid ?? null,
      lastError: this.lastErrors.get(id) ?? null,
    };
  }

  async getAllStates(): Promise<Record<ManagedRuntimeId, ManagedRuntimeState>> {
    this.refreshStatusesFromDisk();
    const settings = this.settingsService.getSettings();
    const ids: ManagedRuntimeId[] = ['faster_whisper', 'irodori_tts'];

    await Promise.all(
      ids.map(async (id) => {
        if (this.processes.has(id)) return;
        const current = this.statuses.get(id);
        if (current === 'installing' || current === 'starting') return;
        const port = settings.runtimes[id].port;
        const alreadyListening = await isPortOpenOnce('127.0.0.1', port, 350);
        if (alreadyListening) {
          this.statuses.set(id, 'running');
          this.lastErrors.set(id, null);
        }
      })
    );

    return {
      faster_whisper: this.getState('faster_whisper'),
      irodori_tts: this.getState('irodori_tts'),
    };
  }

  private setStatus(id: ManagedRuntimeId, status: ManagedRuntimeStatus, error: string | null = null): void {
    this.statuses.set(id, status);
    this.lastErrors.set(id, error);
    this.callbacks.onStatusChanged?.(this.getState(id));
  }

  private emitLog(id: ManagedRuntimeId, stream: 'stdout' | 'stderr' | 'system', raw: string): void {
    const lines = raw
      .split(/\r?\n/)
      .map((l) => l.trimEnd())
      .filter((l) => l.length > 0);
    const now = Date.now();
    for (const line of lines) {
      this.callbacks.onLog?.({ id, line, stream, timestamp: now });
    }
  }

  private runCommand(
    id: ManagedRuntimeId,
    command: string,
    args: string[],
    cwd: string
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      this.emitLog(id, 'system', `$ ${command} ${args.join(' ')}`);
      const child = spawn(command, args, {
        cwd,
        env: { ...process.env, PYTHONUTF8: '1' },
      });

      child.stdout?.on('data', (chunk: Buffer) => {
        this.emitLog(id, 'stdout', chunk.toString('utf-8'));
      });
      child.stderr?.on('data', (chunk: Buffer) => {
        this.emitLog(id, 'stderr', chunk.toString('utf-8'));
      });
      child.on('error', (err) => {
        reject(new Error(`コマンド '${command}' の起動に失敗しました: ${err.message}`));
      });
      child.on('close', (code) => {
        if (code === 0) {
          resolve();
        } else {
          reject(new Error(`コマンド '${command} ${args.join(' ')}' が終了コード ${code} で失敗しました。`));
        }
      });
    });
  }

  async install(
    id: ManagedRuntimeId,
    options: { accelerator: ManagedRuntimeAccelerator }
  ): Promise<ManagedRuntimeState> {
    if (this.statuses.get(id) === 'installing') {
      return this.getState(id);
    }

    await this.stop(id);
    this.settingsService.updateSettings({
      runtimes: {
        [id]: { accelerator: options.accelerator },
      },
    });

    this.setStatus(id, 'installing', null);

    try {
      const prereqs = this.checkPrerequisites();
      const root = this.getRuntimeRoot(id);
      fs.mkdirSync(root, { recursive: true });

      if (id === 'faster_whisper') {
        await this.installFasterWhisper(root, options.accelerator, prereqs);
      } else {
        await this.installIrodoriTts(root, options.accelerator, prereqs);
      }

      const marker: RuntimeMarker = {
        version: 1,
        accelerator: options.accelerator,
        installedAt: Date.now(),
      };
      fs.writeFileSync(this.getMarkerPath(id), JSON.stringify(marker, null, 2), 'utf-8');
      this.emitLog(id, 'system', 'インストールが完了しました。「起動」ボタンからサーバーを立ち上げられます。');
      this.setStatus(id, 'stopped', null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.emitLog(id, 'stderr', `[ERROR] ${msg}`);
      this.setStatus(id, 'error', msg);
    }

    return this.getState(id);
  }

  private async installFasterWhisper(
    root: string,
    accelerator: ManagedRuntimeAccelerator,
    prereqs: { hasUv: boolean; hasPython: boolean }
  ): Promise<void> {
    const srcServer = path.join(this.bundledSidecarsDir, 'faster_whisper_server.py');
    const destServer = path.join(root, 'faster_whisper_server.py');
    if (!fs.existsSync(srcServer)) {
      throw new Error(`同梱サーバーファイルが見つかりません: ${srcServer}`);
    }
    fs.copyFileSync(srcServer, destServer);

    const venvDir = path.join(root, '.venv');
    const venvPython = getVenvPythonPath(venvDir);

    if (prereqs.hasUv) {
      await this.runCommand('faster_whisper', 'uv', ['venv', venvDir, '--python', '3.12'], root);
      const packages = ['faster-whisper', 'fastapi', 'uvicorn', 'python-multipart'];
      if (accelerator === 'cuda') {
        packages.push('nvidia-cublas-cu12', 'nvidia-cudnn-cu12');
      }
      await this.runCommand(
        'faster_whisper',
        'uv',
        ['pip', 'install', '--python', venvPython, ...packages],
        root
      );
    } else if (prereqs.hasPython) {
      const pyCmd = commandExists('python') ? 'python' : 'python3';
      await this.runCommand('faster_whisper', pyCmd, ['-m', 'venv', venvDir], root);
      await this.runCommand(
        'faster_whisper',
        venvPython,
        ['-m', 'pip', 'install', '--upgrade', 'pip'],
        root
      );
      await this.runCommand(
        'faster_whisper',
        venvPython,
        ['-m', 'pip', 'install', 'faster-whisper', 'fastapi', 'uvicorn', 'python-multipart'],
        root
      );
    } else {
      throw new Error('uv または Python が見つかりません。https://docs.astral.sh/uv/ から uv をインストールしてください。');
    }
  }

  private async installIrodoriTts(
    root: string,
    accelerator: ManagedRuntimeAccelerator,
    prereqs: { hasUv: boolean; hasGit: boolean }
  ): Promise<void> {
    if (!prereqs.hasUv) {
      throw new Error('Irodori-TTS のインストールには uv が必要です（https://docs.astral.sh/uv/）。');
    }
    if (!prereqs.hasGit) {
      throw new Error('Irodori-TTS の取得には git が必要です。');
    }

    const repoDir = path.join(root, 'repo');
    if (!fs.existsSync(path.join(repoDir, '.git'))) {
      fs.rmSync(repoDir, { recursive: true, force: true });
      await this.runCommand('irodori_tts', 'git', ['clone', '--depth', '1', IRODORI_REPO_URL, repoDir], root);
    } else {
      await this.runCommand('irodori_tts', 'git', ['pull', '--ff-only'], repoDir);
    }

    const extra = accelerator === 'cuda' ? 'cu128' : 'cpu';
    await this.runCommand('irodori_tts', 'uv', ['sync', '--extra', extra], repoDir);
  }

  async uninstall(id: ManagedRuntimeId): Promise<ManagedRuntimeState> {
    await this.stop(id);
    const root = this.getRuntimeRoot(id);
    if (fs.existsSync(root)) {
      fs.rmSync(root, { recursive: true, force: true });
    }
    this.emitLog(id, 'system', 'アンインストールしました。');
    this.setStatus(id, 'not_installed', null);
    return this.getState(id);
  }

  async start(id: ManagedRuntimeId): Promise<ManagedRuntimeState> {
    if (this.processes.has(id)) {
      return this.getState(id);
    }

    if (!this.isInstalledOnDisk(id)) {
      const msg = '未インストールです。先に「インストール」を実行してください。';
      this.setStatus(id, 'not_installed', msg);
      return this.getState(id);
    }

    const settings = this.settingsService.getSettings();
    const cfg = settings.runtimes[id];
    const root = this.getRuntimeRoot(id);

    // If a server from a previous session is already listening on this port, adopt it cleanly instead of failing with EADDRINUSE
    const alreadyOpen = await isPortOpenOnce('127.0.0.1', cfg.port, 400);
    if (alreadyOpen) {
      this.emitLog(
        id,
        'system',
        `ポート ${cfg.port} で既にサーバーが起動中です（そのまま接続して利用できます）。`
      );
      this.setStatus(id, 'running', null);
      return this.getState(id);
    }

    this.setStatus(id, 'starting', null);

    let child: ChildProcess;
    if (id === 'faster_whisper') {
      // Keep bundled server script up to date on launch
      const srcServer = path.join(this.bundledSidecarsDir, 'faster_whisper_server.py');
      const destServer = path.join(root, 'faster_whisper_server.py');
      if (fs.existsSync(srcServer)) {
        fs.copyFileSync(srcServer, destServer);
      }
      const venvPython = getVenvPythonPath(path.join(root, '.venv'));
      const args = [
        destServer,
        '--host',
        '127.0.0.1',
        '--port',
        String(cfg.port),
        '--device',
        cfg.accelerator === 'cuda' ? 'cuda' : 'cpu',
      ];
      this.emitLog(id, 'system', `起動中: faster-whisper (127.0.0.1:${cfg.port})`);
      child = spawn(venvPython, args, {
        cwd: root,
        env: { ...process.env, PYTHONUTF8: '1' },
      });
    } else {
      const repoDir = path.join(root, 'repo');
      const args = [
        'run',
        '--no-sync',
        'python',
        '-m',
        'irodori_openai_tts',
        '--host',
        '127.0.0.1',
        '--port',
        String(cfg.port),
      ];
      this.emitLog(id, 'system', `起動中: Irodori-TTS-Server (127.0.0.1:${cfg.port}) ※初回はモデルDLのため時間がかかります`);
      child = spawn('uv', args, {
        cwd: repoDir,
        env: { ...process.env, PYTHONUTF8: '1' },
      });
    }

    this.processes.set(id, child);

    child.stdout?.on('data', (chunk: Buffer) => {
      this.emitLog(id, 'stdout', chunk.toString('utf-8'));
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      this.emitLog(id, 'stderr', chunk.toString('utf-8'));
    });

    child.on('exit', (code) => {
      const wasActive = this.processes.get(id) === child;
      if (wasActive) {
        this.processes.delete(id);
        this.emitLog(id, 'system', `プロセスが終了しました (exit code: ${code ?? 'null'})`);
        if (this.statuses.get(id) === 'running' || this.statuses.get(id) === 'starting') {
          this.setStatus(
            id,
            code === 0 || code === null ? 'stopped' : 'error',
            code && code !== 0 ? `プロセスが異常終了しました (code: ${code})` : null
          );
        }
      }
    });

    // Wait up to 90s for port to open (Irodori-TTS may load/download weights on first start)
    const ready = await waitForPortOpen('127.0.0.1', cfg.port, id === 'irodori_tts' ? 90000 : 30000);
    if (ready && this.processes.get(id) === child) {
      this.emitLog(id, 'system', `準備完了: http://127.0.0.1:${cfg.port}`);
      this.setStatus(id, 'running', null);
    } else if (this.processes.get(id) === child) {
      this.emitLog(
        id,
        'system',
        'ポート応答待機を超過しました（初回モデルダウンロード中の場合はログを確認してください）。'
      );
    }

    return this.getState(id);
  }

  async stop(id: ManagedRuntimeId): Promise<ManagedRuntimeState> {
    const proc = this.processes.get(id);
    if (proc) {
      this.processes.delete(id);
      this.emitLog(id, 'system', 'サーバーを停止しています...');
      await killProcessTree(proc);
    }
    this.setStatus(id, this.isInstalledOnDisk(id) ? 'stopped' : 'not_installed', null);
    return this.getState(id);
  }

  async startAutoStartRuntimes(): Promise<void> {
    const settings = this.settingsService.getSettings();
    const ids: ManagedRuntimeId[] = ['faster_whisper', 'irodori_tts'];
    for (const id of ids) {
      if (settings.runtimes[id].autoStart && this.isInstalledOnDisk(id)) {
        void this.start(id);
      }
    }
  }

  async stopAll(): Promise<void> {
    const ids = Array.from(this.processes.keys());
    await Promise.all(ids.map((id) => this.stop(id)));
  }

  stopAllSync(): void {
    for (const [id, proc] of Array.from(this.processes.entries())) {
      this.processes.delete(id);
      const pid = proc.pid;
      if (!pid) continue;
      if (process.platform === 'win32') {
        try {
          execFileSync('taskkill', ['/pid', String(pid), '/t', '/f'], { stdio: 'ignore' });
        } catch {
          // Ignore already exited process
        }
      } else {
        try {
          proc.kill('SIGTERM');
        } catch {
          // Ignore
        }
      }
    }
  }
}
