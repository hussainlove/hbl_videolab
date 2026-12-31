const { app, BrowserWindow, shell, dialog, session } = require('electron');
const path = require('path');
const fs = require('fs');
const http = require('http');
const net = require('net');
const { pathToFileURL } = require('url');

// Never route local studio loopback traffic through Windows system proxy or VPNs
app.commandLine.appendSwitch('proxy-bypass-list', '<local>;127.0.0.1;localhost');

let mainWindow = null;
let serverStarted = false;

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });
}

function writeStartupLog(message) {
  try {
    const logDir = app.getPath('userData');
    fs.mkdirSync(logDir, { recursive: true });
    fs.appendFileSync(
      path.join(logDir, 'startup.log'),
      `[${new Date().toISOString()}] ${message}\n`
    );
  } catch {
    // ignore log write errors
  }
}

function resolvePackagedBinary(pkgName) {
  try {
    const raw = require(pkgName);
    const binPath = typeof raw === 'string' ? raw : raw && typeof raw.path === 'string' ? raw.path : null;
    if (!binPath) return null;
    const unpacked = binPath.replace(/app\.asar([\\/])/i, 'app.asar.unpacked$1');
    if (fs.existsSync(unpacked)) return unpacked;
    if (fs.existsSync(binPath)) return binPath;
  } catch {
    // optional bundled binary not installed
  }
  return null;
}

function findFreePort(preferredPort = 3417) {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', () => {
      const fallback = net.createServer();
      fallback.unref();
      fallback.on('error', reject);
      fallback.listen(0, '127.0.0.1', () => {
        const addr = fallback.address();
        const port = typeof addr === 'object' && addr ? addr.port : 3417;
        fallback.close(() => resolve(port));
      });
    });
    server.listen(preferredPort, '127.0.0.1', () => {
      server.close(() => resolve(preferredPort));
    });
  });
}

function waitForServer(url, timeoutMs = 20000) {
  const startedAt = Date.now();
  return new Promise((resolve, reject) => {
    const attempt = () => {
      const req = http.get(url, (res) => {
        res.resume();
        if (res.statusCode && res.statusCode < 500) {
          resolve();
        } else {
          retry();
        }
      });
      req.on('error', retry);
      req.setTimeout(1500, () => {
        req.destroy();
        retry();
      });
    };

    const retry = () => {
      if (Date.now() - startedAt > timeoutMs) {
        reject(new Error('Local studio server timed out while starting.'));
        return;
      }
      setTimeout(attempt, 200);
    };

    attempt();
  });
}

function getAppIconPath() {
  const candidates = [
    path.join(__dirname, '..', 'electron-resources', 'icon.ico'),
    path.join(__dirname, '..', 'electron-resources', 'icon.png'),
    path.join(__dirname, '..', 'build', 'icon.ico'),
    path.join(__dirname, '..', 'build', 'icon.png'),
    path.join(__dirname, '..', 'public', 'app-icon.png'),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return undefined;
}

function resolveServerEntryPath() {
  const appPath = app.getAppPath();
  const unpackedBase = appPath.replace(/app\.asar([\\/]?)$/i, 'app.asar.unpacked$1');
  const candidates = [
    path.join(unpackedBase, 'electron', 'server.cjs'),
    path.join(appPath, 'electron', 'server.cjs'),
    path.join(__dirname, 'server.cjs'),
    path.join(unpackedBase, 'electron', 'server.mjs'),
    path.join(appPath, 'electron', 'server.mjs'),
    path.join(__dirname, 'server.mjs'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  throw new Error(`Could not locate server bundle. Checked: ${candidates.join(', ')}`);
}

async function startLocalServer() {
  if (!app.isPackaged && process.env.HBL_DESKTOP_DEV_URL) {
    return process.env.HBL_DESKTOP_DEV_URL;
  }

  const port = await findFreePort(3417);
  const userDataDir = app.getPath('userData');
  fs.mkdirSync(userDataDir, { recursive: true });

  // Load optional .env from userData, next to the .exe (portable), or project root
  const envCandidates = [
    path.join(userDataDir, '.env'),
    path.join(path.dirname(process.execPath), '.env'),
    path.join(process.cwd(), '.env'),
  ];
  for (const envPath of envCandidates) {
    try {
      if (!fs.existsSync(envPath)) continue;
      const content = fs.readFileSync(envPath, 'utf8');
      for (const rawLine of content.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line || line.startsWith('#')) continue;
        const eqIdx = line.indexOf('=');
        if (eqIdx <= 0) continue;
        const key = line.slice(0, eqIdx).trim();
        if (!key || process.env[key] !== undefined) continue;
        let val = line.slice(eqIdx + 1).trim();
        if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
          val = val.slice(1, -1);
        }
        process.env[key] = val;
      }
    } catch {
      // ignore unreadable .env files
    }
  }

  // Configure env BEFORE loading server bundle in-process (eliminates child_process ENOENT inside app.asar!)
  process.env.NODE_ENV = 'production';
  process.env.PORT = String(port);
  process.env.HOST = '127.0.0.1';
  process.env.HBL_DATA_DIR = userDataDir;
  const appPath = app.getAppPath();
  const unpackedDist = path.join(
    appPath.replace(/app\.asar([\\/]?)$/i, 'app.asar.unpacked$1'),
    'dist'
  );
  const packedDist = path.join(appPath, 'dist');
  const distCandidates = [unpackedDist, packedDist, path.join(__dirname, '..', 'dist')];
  const resolvedDist =
    distCandidates.find((dir) => fs.existsSync(path.join(dir, 'index.html'))) ||
    distCandidates.find((dir) => fs.existsSync(dir)) ||
    unpackedDist;
  process.env.HBL_DIST_DIR = resolvedDist;

  // Point server to bundled FFmpeg / FFprobe binaries if installed inside app.asar.unpacked
  const bundledFfmpeg = resolvePackagedBinary('ffmpeg-static');
  if (bundledFfmpeg && !process.env.FFMPEG_PATH) {
    process.env.FFMPEG_PATH = bundledFfmpeg;
  }
  const bundledFfprobe = resolvePackagedBinary('ffprobe-static');
  if (bundledFfprobe && !process.env.FFPROBE_PATH) {
    process.env.FFPROBE_PATH = bundledFfprobe;
  }

  const serverEntry = resolveServerEntryPath();
  writeStartupLog(
    `Starting in-process server: ${serverEntry} on 127.0.0.1:${port} (dist=${resolvedDist}, hasIndex=${fs.existsSync(path.join(resolvedDist, 'index.html'))}, ffmpeg=${process.env.FFMPEG_PATH || 'system'})`
  );

  if (!serverStarted) {
    serverStarted = true;
    if (serverEntry.endsWith('.cjs')) {
      require(serverEntry);
    } else {
      await import(pathToFileURL(serverEntry).href);
    }
  }

  const serverUrl = `http://127.0.0.1:${port}`;
  await waitForServer(`${serverUrl}/api/health`);
  await waitForServer(`${serverUrl}/`);
  writeStartupLog(`Server healthy and serving UI at ${serverUrl}/`);
  return serverUrl;
}

async function loadUrlWithRetry(win, url, maxAttempts = 4) {
  let lastErr = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      await win.loadURL(url);
      return;
    } catch (err) {
      lastErr = err;
      writeStartupLog(
        `loadURL attempt ${attempt}/${maxAttempts} failed for ${url}: ${err instanceof Error ? err.message : String(err)}`
      );
      if (attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 450 * attempt));
      }
    }
  }
  throw lastErr || new Error(`Failed to load ${url}`);
}

async function createWindow() {
  const startUrl = await startLocalServer();
  const normalizedUrl = startUrl.endsWith('/') ? startUrl : `${startUrl}/`;
  const iconPath = getAppIconPath();

  try {
    await session.defaultSession.setProxy({
      mode: 'system',
      proxyBypassRules: '<local>;127.0.0.1;localhost',
    });
  } catch (err) {
    writeStartupLog(`setProxy skipped: ${err instanceof Error ? err.message : String(err)}`);
  }

  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 640,
    title: 'HBL VidEdit',
    icon: iconPath,
    backgroundColor: '#05070C',
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
  });

  mainWindow.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    if (isMainFrame) {
      writeStartupLog(`did-fail-load (${errorCode}): ${errorDescription} url=${validatedURL}`);
    }
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http://') || url.startsWith('https://')) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  await loadUrlWithRetry(mainWindow, normalizedUrl, 4);
  if (mainWindow && !mainWindow.isVisible()) {
    mainWindow.show();
  }
}

app.whenReady().then(async () => {
  if (!gotSingleInstanceLock) return;
  if (process.platform === 'win32') {
    app.setAppUserModelId('com.hbl.videdit');
  }
  try {
    await createWindow();
  } catch (err) {
    const detail = err instanceof Error ? err.stack || err.message : String(err);
    writeStartupLog(`Startup error: ${detail}`);
    dialog.showErrorBox(
      'HBL VidEdit Startup Error',
      `${err instanceof Error ? err.message : String(err)}\n\nLog: ${path.join(app.getPath('userData'), 'startup.log')}`
    );
    app.quit();
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      void createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
