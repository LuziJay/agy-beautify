import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { ZH_ATTR_PATTERNS, ZH_EXACT, ZH_PATTERNS } from './i18n_dict.mjs';
import { ensureLoopbackNoProxy, loopbackFetch } from './loopback_fetch.mjs';
import {
  UI_EN_EXACT,
  UI_EN_PATTERNS,
  applyPluginDomLanguage,
  resolveUiLanguage,
  translatePluginUiText,
} from './ui_i18n.mjs';

const execFileAsync = promisify(execFile);
const INSTANCE_TS = Date.now();
const INTERVAL_MS = 1500;
const BINDING_NAME = '__agyBeautifyInvoke';

export function parseWindowsTasklistPids(stdout = '') {
  const pids = new Set();
  for (const line of String(stdout || '').split(/\r?\n/)) {
    const m = /^"[^"]+","(\d+)"/.exec(line.trim());
    if (m) pids.add(m[1]);
  }
  return pids;
}

export function parseWindowsListeningPortsForPids(netstatStdout = '', pids = new Set()) {
  const pidSet = pids instanceof Set ? pids : new Set((Array.isArray(pids) ? pids : []).map(String));
  const ports = [];
  const seen = new Set();
  for (const line of String(netstatStdout || '').split(/\r?\n/)) {
    const m = /^\s*TCP\s+(?:127\.0\.0\.1|\[::1\]):(\d+)\s+\S+\s+LISTENING\s+(\d+)\s*$/i.exec(line);
    if (!m) continue;
    const port = m[1];
    const pid = m[2];
    const n = Number.parseInt(port, 10);
    if (!pidSet.has(pid) || !Number.isInteger(n) || n < 1024 || n > 65535 || seen.has(port)) continue;
    seen.add(port);
    ports.push(port);
  }
  return ports;
}

export function parseLsofListeningPorts(lsofStdout = '') {
  const ports = [];
  const seen = new Set();
  for (const line of String(lsofStdout || '').split(/\r?\n/)) {
    const m = /(?:127\.0\.0\.1|\[::1\]|localhost|\*):(\d+)\s+\(LISTEN\)/i.exec(line);
    if (!m) continue;
    const port = m[1];
    const n = Number.parseInt(port, 10);
    if (!Number.isInteger(n) || n < 1024 || n > 65535 || seen.has(port)) continue;
    seen.add(port);
    ports.push(port);
  }
  return ports;
}

export async function discoverHostAntigravityCdpPorts({
  platform = process.platform,
  execFileImpl = execFileAsync,
  excludePids = new Set([String(process.pid)]),
} = {}) {
  try {
    if (platform === 'win32') {
      const [{ stdout: tlOut }, { stdout: nsOut }] = await Promise.all([
        execFileImpl('tasklist', ['/FI', 'IMAGENAME eq Antigravity.exe', '/FO', 'CSV', '/NH'], { timeout: 2500, windowsHide: true }),
        execFileImpl('netstat', ['-ano', '-p', 'tcp'], { timeout: 2500, windowsHide: true }),
      ]);
      const pids = parseWindowsTasklistPids(tlOut);
      for (const ex of excludePids) pids.delete(String(ex));
      return parseWindowsListeningPortsForPids(nsOut, pids);
    }
    if (platform === 'darwin') {
      const { stdout } = await execFileImpl('lsof', ['-nP', '-iTCP', '-sTCP:LISTEN', '-a', '-c', 'Antigravity'], { timeout: 2500 });
      return parseLsofListeningPorts(stdout);
    }
  } catch {}
  return [];
}

export function discoverLinuxProcCdpHints({ procDir = '/proc' } = {}) {
  const userDataDirs = [];
  const directPorts = [];
  const seenDirs = new Set();
  const seenPorts = new Set();
  const addDir = d => {
    const clean = String(d || '').trim().replace(/^["']|["']$/g, '');
    if (clean && !seenDirs.has(clean)) {
      seenDirs.add(clean);
      userDataDirs.push(clean);
    }
  };
  const addPort = p => {
    const n = Number.parseInt(String(p || '').trim(), 10);
    if (Number.isInteger(n) && n > 0 && n <= 65535 && !seenPorts.has(n)) {
      seenPorts.add(n);
      directPorts.push(String(n));
    }
  };
  let entries;
  try { entries = readdirSync(procDir); } catch { return { userDataDirs, directPorts }; }
  for (const name of entries) {
    if (!/^\d+$/.test(name)) continue;
    let raw;
    try { raw = readFileSync(join(procDir, name, 'cmdline'), 'utf8'); } catch { continue; }
    if (!raw || !/antigravity/i.test(raw)) continue;
    const args = raw.split('\0').filter(Boolean);
    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      if (a.startsWith('--user-data-dir=')) {
        addDir(a.slice('--user-data-dir='.length));
      } else if (a === '--user-data-dir' && args[i + 1]) {
        addDir(args[++i]);
      } else if (a.startsWith('--remote-debugging-port=')) {
        addPort(a.slice('--remote-debugging-port='.length));
      } else if (a === '--remote-debugging-port' && args[i + 1]) {
        addPort(args[++i]);
      }
    }
  }
  return { userDataDirs, directPorts };
}

export function resolveDevToolsPortCandidates({
  platform = process.platform,
  env = process.env,
  home = homedir(),
  existsImpl = existsSync,
  statImpl = statSync,
  procDir = '/proc',
} = {}) {
  const rawFiles = [];
  const pushFile = p => {
    if (p && !rawFiles.includes(p)) rawFiles.push(p);
  };
  let directPorts = [];

  if (platform === 'darwin') {
    for (const p of [
      join(home, 'Library', 'Application Support', 'Antigravity', 'DevToolsActivePort'),
      join(home, 'Library', 'Application Support', 'Antigravity - Insiders', 'DevToolsActivePort'),
      join(home, 'Library', 'Application Support', 'Antigravity IDE', 'DevToolsActivePort'),
      join(home, 'Library', 'Application Support', 'Google', 'Antigravity', 'DevToolsActivePort'),
    ]) pushFile(p);
  } else if (platform === 'win32') {
    const appData = env.APPDATA || join(home, 'AppData', 'Roaming');
    for (const p of [
      join(appData, 'Antigravity', 'DevToolsActivePort'),
      join(appData, 'Antigravity - Insiders', 'DevToolsActivePort'),
      join(appData, 'Antigravity IDE', 'DevToolsActivePort'),
    ]) pushFile(p);
  } else {
    const hints = discoverLinuxProcCdpHints({ procDir });
    for (const ud of hints.userDataDirs) pushFile(join(ud, 'DevToolsActivePort'));
    directPorts = hints.directPorts;
    const xdg = env.XDG_CONFIG_HOME || join(home, '.config');
    for (const p of [
      join(xdg, 'Antigravity', 'DevToolsActivePort'),
      join(xdg, 'antigravity', 'DevToolsActivePort'),
      join(xdg, 'Antigravity - Insiders', 'DevToolsActivePort'),
      join(xdg, 'Antigravity IDE', 'DevToolsActivePort'),
      join(xdg, 'Google', 'Antigravity', 'DevToolsActivePort'),
      join(xdg, 'google-antigravity', 'DevToolsActivePort'),
      join(home, '.config', 'Antigravity', 'DevToolsActivePort'),
      join(home, '.config', 'antigravity', 'DevToolsActivePort'),
      join(home, '.gemini', 'antigravity', 'DevToolsActivePort'),
      join(home, 'snap', 'antigravity', 'current', '.config', 'Antigravity', 'DevToolsActivePort'),
      join(home, 'snap', 'antigravity', 'common', '.config', 'Antigravity', 'DevToolsActivePort'),
      join(home, '.var', 'app', 'com.google.antigravity', 'config', 'Antigravity', 'DevToolsActivePort'),
      join(home, '.var', 'app', 'com.google.Antigravity', 'config', 'Antigravity', 'DevToolsActivePort'),
    ]) pushFile(p);
    if (env.ANTIGRAVITY_EXECUTABLE_DATA_DIR) {
      pushFile(join(env.ANTIGRAVITY_EXECUTABLE_DATA_DIR, 'DevToolsActivePort'));
    }
  }
  if (env.AGY_BROWSER_ACTIVE_PORT_FILE) {
    pushFile(env.AGY_BROWSER_ACTIVE_PORT_FILE);
  }

  const existing = rawFiles
    .filter(p => {
      try { return Boolean(existsImpl(p)); } catch { return false; }
    })
    .map(p => {
      let mtimeMs = 0;
      try { mtimeMs = Number(statImpl(p)?.mtimeMs) || 0; } catch {}
      return { path: p, mtimeMs };
    })
    .sort((a, b) => b.mtimeMs - a.mtimeMs)
    .map(x => x.path);

  return { files: existing, fallbackFile: rawFiles[0] || '', directPorts };
}

export function resolveDevToolsPortFile(opts = {}) {
  const { files, fallbackFile } = resolveDevToolsPortCandidates(opts);
  return files[0] || fallbackFile;
}

export function createComposerOriginResolver(productRoots = [], env = process.env, now = Date.now) {
  let session = null;
  return async function composerOrigin() {
    const address = env.ANTIGRAVITY_LS_ADDRESS;
    const token = env.ANTIGRAVITY_CSRF_TOKEN;
    const match = /^(127\.0\.0\.1|localhost|\[::1\]):([1-9]\d{0,4})$/.exec(address || '');
    if (!match || +match[2] > 65535 || !token) {
      session = null;
      return null;
    }
    for (const root of productRoots) {
      let hub;
      try {
        hub = JSON.parse(readFileSync(join(root, 'daemon', 'hub_' + match[2] + '.json'), 'utf8'));
      } catch {
        continue;
      }
      if (hub?.httpPort !== +match[2]) continue;
      // Antigravity v2.40.0+ serves the main hub page over http://127.0.0.1:<httpPort>,
      // while v2.39.0 and earlier served it over https://127.0.0.1:<httpsPort>. Accept both!
      const origins = [new URL('http://127.0.0.1:' + hub.httpPort).origin];
      if (Number.isInteger(hub.httpsPort) && hub.httpsPort >= 1 && hub.httpsPort <= 65535) {
        origins.push(new URL('https://127.0.0.1:' + hub.httpsPort).origin);
      }
      const sig = origins.join('|');
      if (!session || session.address !== address || session.token !== token || session.sig !== sig || session.pid !== hub.pid) {
        session = { address, token, origins, sig, pid: hub.pid, verified: false, retryAt: 0, delay: 3000 };
      }
      if (session.verified) return session.origins;
      if (now() < session.retryAt) return null;
      try {
        const res = await loopbackFetch(`http://${match[1]}:${match[2]}/exa.language_server_pb.LanguageServerService/RetrieveUserQuotaSummary`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-codeium-csrf-token': token },
          body: '{}',
          redirect: 'error',
          signal: AbortSignal.timeout(3000),
        });
        await res.body?.cancel();
        if (res.ok) {
          session.verified = true;
          return session.origins;
        }
      } catch {}
      session.retryAt = now() + session.delay;
      session.delay = Math.min(30_000, session.delay * 2);
      return null;
    }
    return null;
  };
}

export function inspectQueuedItemIsCompact(item) {
  if (!item) return false;
  if (typeof item === 'string') return /^\s*\/compact(?:\s|$)/i.test(item);
  if (typeof item !== 'object') return false;
  try {
    const step = item.step && typeof item.step === 'object' ? item.step : item;
    if (typeof step.userResponse === 'string' && /^\s*\/compact(?:\s|$)/i.test(step.userResponse)) {
      return true;
    }
    if (typeof step.text === 'string' && /^\s*\/compact(?:\s|$)/i.test(step.text)) {
      return true;
    }
    const items = Array.isArray(step.items) ? step.items : [];
    for (const entry of items) {
      if (!entry || typeof entry !== 'object') continue;
      const ch = entry.chunk && typeof entry.chunk === 'object' ? entry.chunk : entry;
      if (ch.case === 'text' && typeof ch.value === 'string' && /^\s*\/compact(?:\s|$)/i.test(ch.value)) {
        return true;
      }
      if (ch.case === 'item' && ch.value && typeof ch.value === 'object') {
        const sc = ch.value.scopeItem;
        if (sc && sc.case === 'slashCommand') {
          const name = String(sc.value?.info?.name || sc.value?.name || '').trim().toLowerCase();
          if (name === 'compact') return true;
        }
      }
    }
  } catch {}
  return false;
}

export function evaluateAutoCompactGuard({
  threshold = 80,
  context = null,
  control = null,
  prevRecord = null,
  activeConversationId = '',
  now = Date.now(),
} = {}) {
  if (!control || control.isRunning) return { allow: false, reason: 'agent-running' };
  if (control.hasQueuedCompact) return { allow: false, reason: 'queued-compact-exists' };
  if (Number(control.queuedCount || 0) > 0) return { allow: false, reason: 'queued-messages-pending' };
  if (control.hasActiveBackgroundWork) return { allow: false, reason: 'background-work-active' };
  if (!context || typeof context !== 'object') return { allow: false, reason: 'no-context' };
  if (activeConversationId && context.conversationId && activeConversationId !== context.conversationId) {
    return { allow: false, reason: 'conversation-mismatch' };
  }
  if (context.hasPendingCompact) return { allow: false, reason: 'pending-compact-step' };
  if (context.activity?.running) return { allow: false, reason: 'telemetry-step-running' };
  if (context.compacted) return { allow: false, reason: 'already-compacted' };

  const pct = Number(context.contextPct || 0);
  if (pct <= Number(threshold ?? 80)) return { allow: false, reason: 'below-threshold' };

  if (prevRecord && typeof prevRecord === 'object') {
    const curCompleted = Number(context.completedCompactCount ?? 0);
    const prevCompleted = Number(prevRecord.completedCompactCount);
    // Do NOT auto-trigger another /compact until the previously triggered /compact actually completes in SQLite!
    if (Number.isFinite(prevCompleted) && prevCompleted >= 0 && curCompleted <= prevCompleted) {
      return { allow: false, reason: 'awaiting-previous-compact-completion' };
    }
    if (now - Number(prevRecord.at || 0) < 60_000) {
      return { allow: false, reason: 'cooldown' };
    }
    const reqCount = Number(context.requestCount || 0);
    if (reqCount > 0 && reqCount <= Number(prevRecord.reqCount || 0)) {
      return { allow: false, reason: 'no-new-requests' };
    }
  }
  return { allow: true, reason: 'ok' };
}

export function isForeignThemeStyle({
  id = '',
  text = '',
  inRoot = false,
  inHomeGreeting = false,
  isReactOwned = false,
  hasViteDevId = false,
} = {}) {
  const sid = String(id || '').trim();
  if (sid && sid.startsWith('agy-beautify')) return false;
  if (hasViteDevId) return false;
  if (inHomeGreeting) return false;
  const txt = String(text || '');
  if (!txt || txt.length > 140000) return false;

  const isKnownForeignThemeId = Boolean(
    sid && /^(agy-|antigravity-)(capsule|theme|wallpaper|glass|motion|beautify|backdrop|acrylic|mica)/i.test(sid)
  );

  // Skip Antigravity's own React-mounted component <style> tags (e.g. [data-testid="home-greeting"],
  // .agy-layout-vars, remark-github-blockquote-alert, xterm) unless tagged with a foreign plugin id.
  if (!isKnownForeignThemeId) {
    if (isReactOwned) return false;
    if (inRoot && !sid) return false;
    if (!sid && /(?:^|[\s,}])\.(?:home-greeting-mark|home-greeting-frosted|home-greeting-title|agy-layout-vars|markdown-alert|xterm)\b/.test(txt)) {
      return false;
    }
  }

  // Require an actual global shell/root target OR a CSS theme variable override (`--background:`,
  // NOT merely reading `var(--background)` inside a scoped component) paired with a theme/wallpaper/blur rule.
  const hasGlobalThemeTarget =
    /(?:^|[\s},])(?::root|html\b|body\b|\.agy-shell\b|\.agy-inset-shell\b|\[data-testid=["']conversation-view["']\]|\[data-agy-(?:theme|wallpaper|glass))/im.test(txt)
    || /(?:^|[\s{;])(?:--background|--card|--sidebar|--foreground|--agy-bg)\s*:/i.test(txt);

  const hasVisualThemeOverride =
    /backdrop-filter\s*:/i.test(txt)
    || /background-image\s*:\s*url\(/i.test(txt)
    || /(?:--wallpaper|wallpaper-layer|motion-theme)/i.test(txt)
    || /(?:^|[\s{;])--background\s*:[^;{}]*!important/i.test(txt);

  if (isKnownForeignThemeId && (hasGlobalThemeTarget || hasVisualThemeOverride)) return true;
  return hasGlobalThemeTarget && hasVisualThemeOverride;
}

export function computeChatPopoverLayout({
  viewportWidth = 1280,
  viewportHeight = 800,
  anchorRect = null,
  inputBoxRect = null,
  chatPaneRect = null,
  rightPaneLefts = [],
  preferredWidth = 360,
  measuredWidth = 360,
  measuredHeight = 320,
  align = 'left-offset',
  pad = 12,
  minWidth = 240,
} = {}) {
  const vw = Math.max(260, Number(viewportWidth) || 1280);
  const vh = Math.max(240, Number(viewportHeight) || 800);
  const hardLeft = pad;

  let safeRight = vw - pad;
  if (chatPaneRect && chatPaneRect.width > 80 && chatPaneRect.right > pad + 80) {
    safeRight = Math.min(safeRight, chatPaneRect.right - pad);
  }
  const refLeft = (inputBoxRect && inputBoxRect.width > 0)
    ? inputBoxRect.left
    : (anchorRect ? anchorRect.left : 0);
  for (const paneLeft of rightPaneLefts) {
    if (Number.isFinite(paneLeft) && paneLeft > 120 && paneLeft >= refLeft + 80) {
      safeRight = Math.min(safeRight, paneLeft - pad);
    }
  }
  const minRight = Math.min(vw - pad, hardLeft + minWidth);
  safeRight = Math.min(vw - pad, Math.max(minRight, safeRight));

  const maxWidth = Math.max(Math.min(minWidth, Math.floor(vw - pad * 2)), Math.floor(safeRight - hardLeft));
  const effectiveWidth = Math.min(Math.max(1, Number(measuredWidth) || preferredWidth), maxWidth);
  const effectiveHeight = Math.max(1, Number(measuredHeight) || 200);
  const chatLeft = (chatPaneRect && chatPaneRect.width > 80 && chatPaneRect.left >= 0)
    ? Math.max(hardLeft, chatPaneRect.left + 8)
    : hardLeft;

  let preferredLeft;
  if (align === 'center') {
    preferredLeft = anchorRect
      ? (anchorRect.left + anchorRect.width / 2 - effectiveWidth / 2)
      : (chatLeft + (safeRight - chatLeft - effectiveWidth) / 2);
  } else if (align === 'input-left') {
    preferredLeft = (inputBoxRect && inputBoxRect.width > 0)
      ? Math.max(inputBoxRect.left + 4, (anchorRect?.left ?? inputBoxRect.left) - 8)
      : (anchorRect?.left ?? chatLeft);
  } else {
    preferredLeft = anchorRect
      ? (anchorRect.left - 24)
      : (chatLeft + (safeRight - chatLeft - effectiveWidth) / 2);
  }

  // Prefer keeping the popover inside the chat column; when a right-side WebContentsView pane
  // makes the chat column narrower than the popover, allow shifting left over the renderer DOM sidebar.
  const minLeft = effectiveWidth <= (safeRight - chatLeft) ? chatLeft : hardLeft;
  const maxLeft = Math.max(minLeft, safeRight - effectiveWidth);
  const left = Math.round(Math.max(minLeft, Math.min(maxLeft, preferredLeft)));

  let anchorTop;
  if (align === 'input-left') {
    anchorTop = (inputBoxRect && inputBoxRect.height > 0 && anchorRect)
      ? Math.min(anchorRect.top, inputBoxRect.top)
      : (anchorRect?.top ?? vh - 90);
  } else {
    anchorTop = (inputBoxRect && inputBoxRect.height > 0)
      ? inputBoxRect.top
      : (anchorRect ? anchorRect.top : vh - 90);
  }
  const top = Math.round(Math.max(pad, Math.min(vh - effectiveHeight - pad, anchorTop - effectiveHeight - 10)));

  return {
    left,
    top,
    maxWidth,
    safeRight: Math.round(safeRight),
    isNarrow: maxWidth < 400,
  };
}

function pageInstallBeautifyRuntime(
  owner,
  hash,
  bindingName,
  zhExact,
  zhPatterns,
  zhAttrPatterns,
  initialSettings,
  inspectQueuedItemIsCompactFn,
  evaluateAutoCompactGuardFn,
  isForeignThemeStyleFn,
  computeChatPopoverLayoutFn,
  uiEnExact,
  uiEnPatterns,
  resolveUiLanguageFn,
  translatePluginUiTextFn,
  applyPluginDomLanguageFn,
) {
  if (globalThis.__agyBeautifyRuntime?.owner > owner) return 'superseded';
  if (globalThis.__agyBeautifyRuntime?.owner === owner && globalThis.__agyBeautifyRuntime?.hash === hash) return true;
  globalThis.__agyBeautifyRuntime?.dispose?.();

  let settings = { ...initialSettings };
  let localRev = 0;
  let lastSidecarRev = 0;
  let studioDragging = false;
  let dockDragging = false;
  let wallpaperDataUri = '';
  const wpUriCache = new Map();
  let wallpaperCatalog = [];
  let presetsCatalog = [];
  let telemetry = null;
  let disposed = false;
  const isFreshHold = () => Boolean(settings._freshInstallHold && !settings.onboardingCompleted);

  const getUiLang = () => resolveUiLanguageFn(settings);
  const isEnUi = () => getUiLang() === 'en';
  const uiTr = (zh, en) => (isEnUi() ? en : zh);
  const trUiStr = str => translatePluginUiTextFn(str, getUiLang(), uiEnExact, uiEnPatterns);
  const plugOrigText = new WeakMap();
  const plugOrigAttr = new WeakMap();
  const plugLastText = new WeakMap();
  const plugLastAttr = new WeakMap();
  const localizeOwnRoot = root => {
    if (!root) return;
    applyPluginDomLanguageFn(root, getUiLang(), uiEnExact, uiEnPatterns, plugOrigText, plugOrigAttr, translatePluginUiTextFn, plugLastText, plugLastAttr);
  };
  const STUDIO_PRESET_KEYS = new Set([
    'themeMode',
    'themeSkin',
    'glassStyle',
    'glassStrength',
    'readingSurface',
    'wallpaperId',
    'wallpaperOpacity',
    'wallpaperScrim',
    'wallpaperBlur',
    'wallpaperPosition',
  ]);

  const nativeBodyClasses = {
    dark: document.body.classList.contains('dark'),
    darkTheme: document.body.classList.contains('dark-theme'),
    themeDark: document.body.classList.contains('theme-dark'),
    themeLight: document.body.classList.contains('theme-light'),
  };
  const nativeHtmlClasses = {
    dark: document.documentElement.classList.contains('dark'),
    darkTheme: document.documentElement.classList.contains('dark-theme'),
    themeDark: document.documentElement.classList.contains('theme-dark'),
    themeLight: document.documentElement.classList.contains('theme-light'),
  };

  const isColorDark = raw => {
    const v = String(raw || '').trim();
    const hex = /^#([0-9a-f]{6})$/i.exec(v);
    if (hex) {
      const n = parseInt(hex[1], 16);
      return (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) < 130;
    }
    const rgb = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/i.exec(v);
    if (rgb) return (0.299 * +rgb[1] + 0.587 * +rgb[2] + 0.114 * +rgb[3]) < 130;
    return null;
  };

  // Detect Antigravity's real native host theme from inline <html style> (which our stylesheet never mutates)
  const isHostDark = () => {
    const inlineScheme = document.documentElement.style.colorScheme;
    if (inlineScheme === 'dark') return true;
    if (inlineScheme === 'light') return false;
    const inlineBg = document.documentElement.style.getPropertyValue('--background');
    const bgDark = isColorDark(inlineBg);
    if (bgDark !== null) return bgDark;
    if (nativeBodyClasses.themeDark || nativeBodyClasses.dark) return true;
    if (nativeBodyClasses.themeLight) return false;
    return Boolean(window.matchMedia?.('(prefers-color-scheme: dark)')?.matches);
  };

  const isDarkTheme = () => {
    if (settings.appearanceEnabled === false) return isHostDark();
    if (settings.themeMode === 'dark') return true;
    if (settings.themeMode === 'light') return false;
    return isHostDark();
  };

  let lastTboSig = '';
  let titleBarModified = false;
  const syncTitleBarOverlay = (force = false) => {
    if (settings.appearanceEnabled === false) return;
    const tbo = window.electronNative?.setTitleBarOverlay;
    if (typeof tbo !== 'function' || window.electronNative?.customWindowControls === true) return;
    const dark = isDarkTheme();
    const bar = document.querySelector('[data-testid="title-menu-bar"]');
    const barH = bar ? Math.round(bar.getBoundingClientRect().height) : 29;
    const height = Math.max(24, Math.min(48, barH || 29));
    // Transparent overlay (#00000000) lets Liquid Glass / Frosted / Solid titlebar & wallpaper flow seamlessly behind Win32 window controls
    const color = '#00000000';
    const skin = settings.themeSkin || 'default';
    const symbolColor = skin === 'cyberpunk'
      ? '#22d3ee'
      : skin === 'organic-biophilic'
        ? '#3e4a32'
        : skin === 'pixel-art'
          ? '#9bbc0f'
          : (dark ? '#e2e8f0' : '#1e293b');
    const sig = `${color}:${symbolColor}:${height}`;
    if (!force && sig === lastTboSig) return;
    lastTboSig = sig;
    try {
      tbo({ color, symbolColor, height });
      titleBarModified = true;
    } catch {}
  };

  const restoreNativeTitleBarOverlay = () => {
    if (!titleBarModified) return;
    titleBarModified = false;
    lastTboSig = '';
    const tbo = window.electronNative?.setTitleBarOverlay;
    if (typeof tbo !== 'function' || window.electronNative?.customWindowControls === true) return;
    const hostDark = isHostDark();
    const bar = document.querySelector('[data-testid="title-menu-bar"]');
    const height = Math.max(24, Math.min(48, Math.round(bar?.getBoundingClientRect()?.height || 29)));
    const inlineSide = document.documentElement.style.getPropertyValue('--sidebar').trim();
    const inlineFg = document.documentElement.style.getPropertyValue('--secondary-foreground').trim();
    const isHex = s => /^#[0-9a-f]{6}$/i.test(s);
    try {
      tbo({
        color: isHex(inlineSide) ? inlineSide : (hostDark ? '#131313' : '#FAFAFA'),
        symbolColor: isHex(inlineFg) ? inlineFg : (hostDark ? '#FAFAFA' : '#3F3F46'),
        height,
      });
    } catch {}
  };

  let bodyClassesModified = false;
  const restoreNativeThemeClasses = () => {
    document.documentElement.removeAttribute('data-agy-beautify-theme');
    document.documentElement.removeAttribute('data-agy-beautify-skin');
    if (!bodyClassesModified) return;
    bodyClassesModified = false;
    document.documentElement.classList.toggle('dark', nativeHtmlClasses.dark);
    document.documentElement.classList.toggle('dark-theme', nativeHtmlClasses.darkTheme);
    document.documentElement.classList.toggle('theme-dark', nativeHtmlClasses.themeDark);
    document.documentElement.classList.toggle('theme-light', nativeHtmlClasses.themeLight);
    document.body.classList.toggle('dark', nativeBodyClasses.dark);
    document.body.classList.toggle('dark-theme', nativeBodyClasses.darkTheme);
    document.body.classList.toggle('theme-dark', nativeBodyClasses.themeDark);
    document.body.classList.toggle('theme-light', nativeBodyClasses.themeLight);
  };

  const syncBodyThemeClasses = () => {
    if (settings.appearanceEnabled === false) {
      restoreNativeThemeClasses();
      return;
    }
    const mode = settings.themeMode || 'auto';
    const dark = mode === 'auto' ? isHostDark() : mode === 'dark';
    for (const el of [document.documentElement, document.body]) {
      el.classList.toggle('dark', dark);
      el.classList.toggle('dark-theme', dark);
      el.classList.toggle('theme-dark', dark);
      el.classList.toggle('theme-light', !dark);
    }
    bodyClassesModified = true;
    document.documentElement.setAttribute('data-agy-beautify-theme', dark ? 'dark' : 'light');
    const skin = settings.themeSkin || 'default';
    if (skin !== 'default') document.documentElement.setAttribute('data-agy-beautify-skin', skin);
    else document.documentElement.removeAttribute('data-agy-beautify-skin');
  };

  const onWindowResize = () => {
    if (!disposed) {
      syncTitleBarOverlay(false);
      repositionOpenPopovers();
    }
  };
  window.addEventListener('resize', onWindowResize);

  const invokeSidecar = payload => {
    const fn = globalThis[bindingName];
    if (typeof fn === 'function') fn(JSON.stringify(payload));
    else showToast('AGY Beautify 桥接尚未就绪', true);
  };

  const pendingInvokes = new Map();
  let invokeSeq = 1;
  const invokeSidecarAsync = (payload, timeoutMs = 15000) => new Promise((resolve, reject) => {
    const fn = globalThis[bindingName];
    if (typeof fn !== 'function') return reject(new Error('AGY Beautify 桥接尚未就绪'));
    const replyId = 'r_' + (invokeSeq++) + '_' + Date.now();
    const timer = setTimeout(() => {
      pendingInvokes.delete(replyId);
      reject(new Error('请求超时'));
    }, timeoutMs);
    pendingInvokes.set(replyId, data => { clearTimeout(timer); resolve(data); });
    try {
      fn(JSON.stringify({ ...payload, replyId }));
    } catch (err) {
      clearTimeout(timer);
      pendingInvokes.delete(replyId);
      reject(err);
    }
  });

  // ---------------- Shared Liquid Toast ----------------
  let toastHost = null;
  let toastTimer = null;
  const showToast = (msg, isError = false) => {
    if (disposed || !msg) return;
    const shownMsg = trUiStr(msg);
    if (!toastHost || !toastHost.isConnected) {
      toastHost = document.createElement('div');
      toastHost.id = 'agy-beautify-toast-host';
      toastHost.style.cssText = 'position:fixed;right:18px;bottom:58px;z-index:2147483647;pointer-events:none;';
      toastHost.attachShadow({ mode: 'open' });
      document.documentElement.appendChild(toastHost);
    }
    const dark = isDarkTheme();
    const root = toastHost.shadowRoot;
    root.innerHTML = '';
    const box = document.createElement('div');
    box.textContent = shownMsg;
    box.style.cssText = [
      'font-family:system-ui,-apple-system,"Segoe UI","Microsoft YaHei",sans-serif',
      'font-size:12px',
      'line-height:1.4',
      'max-width:380px',
      'padding:8px 13px',
      'border-radius:13px',
      'box-shadow:' + (dark
        ? '0 14px 36px rgba(0,0,0,0.45), inset 0 1px 0 rgba(255,255,255,0.18)'
        : '0 12px 30px rgba(15,23,42,0.16), inset 0 1px 0 rgba(255,255,255,0.92)'),
      'border:1px solid ' + (isError ? 'rgba(248,113,113,0.48)' : dark ? 'rgba(255,255,255,0.16)' : 'rgba(255,255,255,0.75)'),
      'background:' + (dark
        ? 'linear-gradient(135deg, rgba(24,30,48,0.88), rgba(16,20,34,0.82))'
        : 'linear-gradient(135deg, rgba(255,255,255,0.88), rgba(244,247,255,0.82))'),
      'color:' + (isError ? (dark ? '#fca5a5' : '#b91c1c') : (dark ? '#f8fafc' : '#0f172a')),
      'backdrop-filter:blur(20px) saturate(180%)',
      'word-break:break-all',
    ].join(';');
    root.appendChild(box);
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      if (toastHost?.shadowRoot) toastHost.shadowRoot.innerHTML = '';
    }, String(msg).length > 26 ? 4200 : 2600);
  };

  // ---------------- First-Run No-TUN Desktop Shortcut Onboarding Banner ----------------
  let noTunNoticeHost = null;
  let noTunNoticeSig = '';
  const syncNoTunNoticeBanner = () => {
    const px = telemetry?.proxy;
    const shouldShow = !disposed
      && settings.noTunEnabled === true
      && settings.noTunModuleEnabled !== false
      && Boolean(settings.onboardingCompleted)
      && (px?.platform === 'win32' || px?.platform === 'darwin' || px?.platform === 'linux')
      && Boolean(px?.desktopShortcut)
      && !px?.running?.injected
      && !settings.noTunNoticeDismissed;
    if (!shouldShow) {
      noTunNoticeHost?.remove();
      noTunNoticeHost = null;
      noTunNoticeSig = '';
      return;
    }
    const dark = isDarkTheme();
    const pxUrl = px.effectiveProxy?.url || '系统代理';
    const isMac = px.platform === 'darwin';
    const isLinux = px.platform === 'linux';
    const smChecked = Boolean(px.startMenuShortcutEnabled ?? settings.noTunStartMenuShortcut);
    const sig = `${getUiLang()}:${dark}:${pxUrl}:${px.tun?.active ? 1 : 0}:${smChecked ? 1 : 0}:${px.startMenuShortcut ? 1 : 0}`;
    if (noTunNoticeHost?.isConnected && sig === noTunNoticeSig) return;
    noTunNoticeSig = sig;
    if (!noTunNoticeHost || !noTunNoticeHost.isConnected) {
      noTunNoticeHost = document.createElement('div');
      noTunNoticeHost.id = 'agy-beautify-notun-notice';
      noTunNoticeHost.style.cssText = 'position:fixed;right:18px;bottom:64px;z-index:2147483645;pointer-events:none;';
      noTunNoticeHost.attachShadow({ mode: 'open' });
      document.documentElement.appendChild(noTunNoticeHost);
    }
    const shadow = noTunNoticeHost.shadowRoot;
    shadow.innerHTML = `
      <style>
        * { box-sizing: border-box; }
        @keyframes agySlideUp { from { opacity: 0; transform: translateY(10px); } to { opacity: 1; transform: translateY(0); } }
        .card {
          width: 334px; pointer-events: auto; border-radius: 16px; padding: 11px 13px;
          font-family: system-ui,-apple-system,"Segoe UI","Microsoft YaHei",sans-serif;
          color: ${dark ? '#f1f5f9' : '#0f172a'};
          background: ${dark ? 'linear-gradient(145deg, rgba(22,30,52,0.92), rgba(14,20,36,0.88))' : 'linear-gradient(145deg, rgba(255,255,255,0.94), rgba(242,247,255,0.9))'};
          border: 1px solid ${dark ? 'rgba(56,189,248,0.38)' : 'rgba(37,99,235,0.28)'};
          box-shadow: ${dark ? '0 18px 44px rgba(0,0,0,0.52), inset 0 1px 0 rgba(255,255,255,0.16)' : '0 14px 36px rgba(15,23,42,0.16), inset 0 1px 0 rgba(255,255,255,0.95)'};
          backdrop-filter: blur(22px) saturate(185%);
          animation: agySlideUp 180ms cubic-bezier(.16,1,.3,1);
        }
        .top { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; }
        .title { font-size: 12px; font-weight: 700; line-height: 1.35; }
        .x {
          border: 0; background: transparent; color: ${dark ? '#94a3b8' : '#64748b'};
          cursor: pointer; font-size: 14px; line-height: 1; padding: 0 2px;
        }
        .x:hover { color: ${dark ? '#f8fafc' : '#0f172a'}; }
        .desc { font-size: 11px; line-height: 1.5; color: ${dark ? '#cbd5e1' : '#334155'}; margin-top: 5px; }
        .desc b { color: ${dark ? '#7dd3fc' : '#1d4ed8'}; }
        .sm-opt {
          display: flex; align-items: center; gap: 6px; margin-top: 7px; padding: 5px 8px; border-radius: 8px;
          background: ${dark ? 'rgba(255,255,255,0.05)' : 'rgba(15,23,42,0.04)'};
          border: 1px solid ${dark ? 'rgba(255,255,255,0.10)' : 'rgba(15,23,42,0.09)'};
          font-size: 11px; color: ${dark ? '#e2e8f0' : '#334155'}; cursor: pointer; user-select: none;
        }
        .sm-opt input { margin: 0; accent-color: #3b82f6; cursor: pointer; }
        .acts { display: flex; align-items: center; gap: 6px; margin-top: 9px; }
        .btn {
          border: 1px solid ${dark ? 'rgba(255,255,255,0.15)' : 'rgba(15,23,42,0.12)'};
          background: ${dark ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.05)'};
          color: ${dark ? '#e2e8f0' : '#334155'};
          border-radius: 9px; padding: 5px 10px; font-size: 11px; font-weight: 600; cursor: pointer;
        }
        .btn.pri {
          border-color: transparent; color: #ffffff;
          background: linear-gradient(135deg, #2563eb, #7c3aed);
          box-shadow: 0 2px 10px rgba(79,70,229,0.3);
        }
        .btn:hover { filter: brightness(1.08); }
      </style>
      <div class="card">
        <div class="top">
          <div class="title">🌐 已在桌面生成「Antigravity (免 TUN)」</div>
          <button type="button" class="x" id="ntClose" title="不再提示">✕</button>
        </div>
        <div class="desc">
          以后无需开启梯子的 TUN 模式：保留普通<b>系统代理</b>（已检测到 ${escHtml(pxUrl)}），双击桌面 <b>Antigravity (免 TUN)</b> 图标启动即可畅连，零修改原程序。
        </div>
        <label class="sm-opt">
          <input type="checkbox" id="ntStartMenu" ${smChecked ? 'checked' : ''} />
          <span>${isMac ? '同时在 ~/Applications 也放一份（方便 Spotlight 搜索）' : isLinux ? '同时添加到应用菜单（~/.local/share/applications）' : '同时往「开始菜单」也发一份快捷方式'}</span>
        </label>
        <div class="acts">
          <button type="button" class="btn pri" id="ntRestart">⚡ 立即免 TUN 重启</button>
          <button type="button" class="btn" id="ntOk">我知道了</button>
        </div>
      </div>
    `;
    const dismiss = () => {
      const rev = ++localRev;
      settings = { ...settings, noTunNoticeDismissed: true };
      noTunNoticeHost?.remove();
      noTunNoticeHost = null;
      noTunNoticeSig = '';
      invokeSidecar({ action: 'proxyDismissNotice', clientRev: rev });
    };
    shadow.getElementById('ntClose').onclick = dismiss;
    shadow.getElementById('ntOk').onclick = dismiss;
    const smChk = shadow.getElementById('ntStartMenu');
    if (smChk) {
      smChk.onchange = () => {
        const on = smChk.checked;
        settings = { ...settings, noTunStartMenuShortcut: on };
        invokeSidecar({ action: 'proxyToggleStartMenu', enabled: on });
      };
    }
    const rsBtn = shadow.getElementById('ntRestart');
    let armed = false;
    rsBtn.onclick = () => {
      if (!armed) {
        armed = true;
        rsBtn.textContent = uiTr('确认重启进入免 TUN？', 'Confirm No-TUN Restart?');
        showToast('再次点击按钮将重启 Antigravity 进入免 TUN 模式');
        return;
      }
      rsBtn.textContent = uiTr('正在重启...', 'Restarting...');
      rsBtn.disabled = true;
      invokeSidecar({ action: 'proxyRestart' });
    };
    localizeOwnRoot(shadow);
  };

  // ---------------- Module 5: Humanized Theme + Liquid Glass + Wallpaper Engine ----------------
  let wpLayer = null;
  let wpStyle = null;
  let utilStyle = null;
  let loadedFontKey = '';

  const DEFAULT_UI_FONT = 'system-ui, -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif';
  const NATIVE_SANS_FALLBACK = '"Google Sans Flex", "Google Sans", system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", "Microsoft YaHei", sans-serif';
  const NATIVE_MONO_FALLBACK = '"Google Sans Code", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Courier New", monospace';

  const THEME_FONT_PACKS = {
    cyberpunk: {
      key: 'cyberpunk',
      name: '⚡ 赛博机甲',
      urls: [
        'https://fonts.googleapis.com/css2?family=Chakra+Petch:wght@400;500;600;700&family=Orbitron:wght@500;600;700;800&family=Share+Tech+Mono&family=ZCOOL+QingKe+HuangYou&family=Noto+Sans+SC:wght@400;500;700&display=swap',
      ],
      body: '"Chakra Petch", "Noto Sans SC", "PingFang SC", "Microsoft YaHei UI", sans-serif',
      display: '"Orbitron", "ZCOOL QingKe HuangYou", "Chakra Petch", "Noto Sans SC", sans-serif',
      mono: '"Share Tech Mono", "JetBrains Mono", Consolas, ui-monospace, monospace',
      ui: '"Chakra Petch", "Noto Sans SC", "PingFang SC", "Microsoft YaHei UI", sans-serif',
      pixel: false,
      extraCss: `
        [data-testid="planner-response-text"] :is(h1, h2, h3),
        .home-greeting-title {
          letter-spacing: 0.03em !important;
        }
      `,
    },
    'organic-biophilic': {
      key: 'organic-biophilic',
      name: '🌿 森屿人文',
      urls: [
        'https://fonts.googleapis.com/css2?family=Cormorant+Garamond:wght@500;600;700&family=Nunito:wght@400;500;600;700&family=Noto+Serif+SC:wght@400;500;600;700&display=swap',
        'https://cdn.jsdelivr.net/npm/lxgw-wenkai-screen-webfont@1.7.0/lxgwwenkaigbscreen.css',
      ],
      body: '"Nunito", "LXGW WenKai Screen", "Noto Serif SC", "PingFang SC", "Microsoft YaHei", sans-serif',
      display: '"Cormorant Garamond", "Noto Serif SC", "STZhongsong", "Songti SC", Georgia, serif',
      mono: NATIVE_MONO_FALLBACK,
      ui: '"Nunito", "LXGW WenKai Screen", "PingFang SC", "Microsoft YaHei", sans-serif',
      pixel: false,
      extraCss: `
        [data-testid="planner-response-text"] :is(h1, h2, h3),
        .home-greeting-title {
          font-weight: 600 !important;
          letter-spacing: 0.015em !important;
        }
      `,
    },
    wenkai: {
      key: 'wenkai',
      name: '✒️ 霞鹜文楷',
      urls: [
        'https://fonts.googleapis.com/css2?family=Nunito:wght@400;500;600;700&display=swap',
        'https://cdn.jsdelivr.net/npm/lxgw-wenkai-screen-webfont@1.7.0/lxgwwenkaigbscreen.css',
      ],
      body: '"Nunito", "LXGW WenKai Screen", "Kaiti SC", "KaiTi", "PingFang SC", "Microsoft YaHei", sans-serif',
      display: '"LXGW WenKai Screen", "Nunito", "Kaiti SC", "KaiTi", serif',
      mono: NATIVE_MONO_FALLBACK,
      ui: '"Nunito", "LXGW WenKai Screen", "PingFang SC", "Microsoft YaHei", sans-serif',
      pixel: false,
      extraCss: '',
    },
    editorial: {
      key: 'editorial',
      name: '📖 书卷衬线',
      urls: [
        'https://fonts.googleapis.com/css2?family=Cormorant+Garamond:wght@500;600;700&family=Noto+Serif+SC:wght@400;500;600;700&display=swap',
      ],
      body: '"Cormorant Garamond", "Noto Serif SC", "STZhongsong", "Songti SC", "SimSun", Georgia, serif',
      display: '"Cormorant Garamond", "Noto Serif SC", "STZhongsong", "Songti SC", Georgia, serif',
      mono: NATIVE_MONO_FALLBACK,
      ui: '"Noto Serif SC", "STZhongsong", "Songti SC", Georgia, serif',
      pixel: false,
      extraCss: '',
    },
    mono: {
      key: 'mono',
      name: '💻 极客等宽',
      urls: [
        'https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;500;600;700&display=swap',
      ],
      body: '"JetBrains Mono", "Noto Sans SC", "PingFang SC", "Microsoft YaHei", ui-monospace, Consolas, monospace',
      display: '"JetBrains Mono", "Noto Sans SC", "PingFang SC", "Microsoft YaHei", monospace',
      mono: '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
      ui: '"JetBrains Mono", "Microsoft YaHei", ui-monospace, monospace',
      pixel: false,
      extraCss: '',
    },
  };

  const resolveEffectiveFontKey = () => {
    const tf = settings.themeFont || 'auto';
    if (tf !== 'auto') return tf;
    const sk = settings.themeSkin || 'default';
    if (sk === 'cyberpunk') return 'cyberpunk';
    if (sk === 'organic-biophilic') return 'organic-biophilic';
    return 'native';
  };

  const sanitizeFontCssToken = raw => String(raw || '').replace(/[\r\n\t;{}<>\\/*`]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);

  const getActiveFontPack = () => {
    if (settings.appearanceEnabled === false) {
      return { key: 'native', active: false, urls: [], body: NATIVE_SANS_FALLBACK, display: NATIVE_SANS_FALLBACK, mono: NATIVE_MONO_FALLBACK, ui: DEFAULT_UI_FONT, pixel: false, extraCss: '' };
    }
    const key = resolveEffectiveFontKey();
    if (key === 'custom') {
      const clean = sanitizeFontCssToken(settings.customFontFamily);
      if (!clean) {
        return { key: 'native', active: false, urls: [], body: NATIVE_SANS_FALLBACK, display: NATIVE_SANS_FALLBACK, mono: NATIVE_MONO_FALLBACK, ui: DEFAULT_UI_FONT, pixel: false, extraCss: '' };
      }
      const wrapped = clean.includes(',') ? clean : `"${clean.replace(/"/g, '')}"`;
      const stack = `${wrapped}, ${NATIVE_SANS_FALLBACK}`;
      return { key: 'custom', active: true, urls: [], body: stack, display: stack, mono: NATIVE_MONO_FALLBACK, ui: `${wrapped}, ${DEFAULT_UI_FONT}`, pixel: false, extraCss: '' };
    }
    const pack = THEME_FONT_PACKS[key];
    if (!pack) {
      return { key: 'native', active: false, urls: [], body: NATIVE_SANS_FALLBACK, display: NATIVE_SANS_FALLBACK, mono: NATIVE_MONO_FALLBACK, ui: DEFAULT_UI_FONT, pixel: false, extraCss: '' };
    }
    return { ...pack, active: true };
  };

  const clearThemeFontLinks = () => {
    for (const el of document.querySelectorAll('link[data-agy-beautify-font="1"]')) {
      el.remove();
    }
    loadedFontKey = '';
    document.documentElement.removeAttribute('data-agy-beautify-font');
  };

  const syncThemeFontLinks = pack => {
    const urls = Array.isArray(pack?.urls) ? pack.urls : [];
    const targetKey = pack?.active ? `${pack.key}:${urls.join('|')}` : '';
    if (!targetKey) {
      clearThemeFontLinks();
      return;
    }
    document.documentElement.setAttribute('data-agy-beautify-font', pack.key);
    if (targetKey === loadedFontKey) {
      const existing = document.querySelectorAll('link[data-agy-beautify-font="1"]');
      if (existing.length === urls.length) return;
    }
    for (const el of document.querySelectorAll('link[data-agy-beautify-font="1"]')) {
      el.remove();
    }
    urls.forEach((href, idx) => {
      const lnk = document.createElement('link');
      lnk.id = `agy-beautify-theme-font-${idx}`;
      lnk.rel = 'stylesheet';
      lnk.href = href;
      lnk.setAttribute('data-agy-beautify-font', '1');
      document.head.appendChild(lnk);
    });
    loadedFontKey = targetKey;
  };

  const ensureUtilStyle = () => {
    if (!utilStyle || !utilStyle.isConnected) {
      const existing = [...document.querySelectorAll('#agy-beautify-util-style')];
      utilStyle = existing[0] || document.createElement('style');
      for (let i = 1; i < existing.length; i++) existing[i].remove();
      utilStyle.id = 'agy-beautify-util-style';
      utilStyle.textContent = `
        html[data-agy-monitor-open="1"] .agy-sheet { z-index: 60 !important; }
        html[data-agy-beautify-popover-open="1"] [role="tooltip"],
        html[data-agy-beautify-popover-open="1"] .react-tooltip { opacity: 0 !important; pointer-events: none !important; }
      `;
      if (!utilStyle.isConnected) document.head.appendChild(utilStyle);
    }
  };

  const applyWallpaperAndTheme = () => {
    ensureUtilStyle();
    if (settings.appearanceEnabled === false) {
      wpLayer?.remove();
      wpLayer = null;
      wpStyle?.remove();
      wpStyle = null;
      clearThemeFontLinks();
      restoreNativeThemeClasses();
      restoreNativeTitleBarOverlay();
      return;
    }
    const activeFont = getActiveFontPack();
    syncThemeFontLinks(activeFont);
    const hasWp = Boolean(settings.wallpaperId && settings.wallpaperId !== 'none' && wallpaperDataUri);
    const themeMode = settings.themeMode || 'auto';
    const themeSkin = settings.themeSkin || 'default';
    const glassStyle = settings.glassStyle || (settings.wallpaperGlass === false ? 'solid' : 'liquid');
    const dark = isDarkTheme();
    const hostDark = isHostDark();
    const needThemeOverride = (themeMode === 'dark' && !hostDark) || (themeMode === 'light' && hostDark);
    const needStyleTag = true;

    syncBodyThemeClasses();
    syncTitleBarOverlay(false);

    if (!hasWp) {
      wpLayer?.remove();
      wpLayer = null;
    } else {
      if (!wpLayer || !wpLayer.isConnected) {
        wpLayer = document.createElement('div');
        wpLayer.id = 'agy-beautify-wallpaper-layer';
        document.body.prepend(wpLayer);
      }
      const opacity = Number(settings.wallpaperOpacity ?? 0.94);
      const blur = Number(settings.wallpaperBlur ?? 0);
      const scrim = Number(settings.wallpaperScrim ?? 0.42);
      const fit = settings.wallpaperFit === 'contain' ? 'contain' : 'cover';
      const posMap = { top: 'center top', center: 'center center', bottom: 'center bottom' };
      const pos = posMap[settings.wallpaperPosition] || 'center top';
      const bright = Number(settings.wallpaperBrightness ?? 1.0);
      const sat = Number(settings.wallpaperSaturation ?? 1.08);
      const filterStr = `blur(${blur}px) brightness(${bright}) saturate(${sat})`;
      const baseColor = themeSkin === 'cyberpunk'
        ? '#05050b'
        : themeSkin === 'organic-biophilic'
          ? '#f5f1e8'
          : themeSkin === 'pixel-art'
            ? '#0f380f'
            : (dark ? '#090d16' : '#f4f7fc');
      const veil = themeSkin === 'cyberpunk'
        ? `linear-gradient(180deg, rgba(5,4,14,${(scrim * 0.92).toFixed(3)}) 0%, rgba(11,5,24,${scrim.toFixed(3)}) 55%, rgba(4,9,18,${Math.min(0.95, scrim + 0.1).toFixed(3)}) 100%)`
        : themeSkin === 'organic-biophilic'
          ? `linear-gradient(180deg, rgba(245,241,232,${(scrim * 0.85).toFixed(3)}) 0%, rgba(242,237,225,${scrim.toFixed(3)}) 55%, rgba(235,228,214,${Math.min(0.9, scrim + 0.08).toFixed(3)}) 100%)`
          : themeSkin === 'pixel-art'
            ? `linear-gradient(180deg, rgba(15,56,15,${(scrim * 0.9).toFixed(3)}) 0%, rgba(15,56,15,${scrim.toFixed(3)}) 55%, rgba(10,40,10,${Math.min(0.92, scrim + 0.1).toFixed(3)}) 100%)`
            : dark
              ? `linear-gradient(180deg, rgba(7,11,22,${(scrim * 0.94).toFixed(3)}) 0%, rgba(9,13,26,${scrim.toFixed(3)}) 55%, rgba(6,10,20,${Math.min(0.95, scrim + 0.1).toFixed(3)}) 100%)`
              : `linear-gradient(180deg, rgba(248,250,255,${(scrim * 0.88).toFixed(3)}) 0%, rgba(245,248,255,${scrim.toFixed(3)}) 55%, rgba(242,246,255,${Math.min(0.93, scrim + 0.08).toFixed(3)}) 100%)`;

      wpLayer.style.cssText = 'position:fixed;inset:0;z-index:0;pointer-events:none;overflow:hidden;';
      wpLayer.innerHTML = '';
      const baseBg = document.createElement('div');
      baseBg.style.cssText = `position:absolute;inset:0;background:${baseColor};`;
      const imgDiv = document.createElement('div');
      imgDiv.style.cssText = [
        'position:absolute',
        `inset:-${Math.max(0, blur * 2)}px`,
        `background-image:url("${wallpaperDataUri}")`,
        `background-size:${fit}`,
        `background-position:${pos}`,
        'background-repeat:no-repeat',
        `opacity:${opacity}`,
        `filter:${filterStr}`,
        themeSkin === 'pixel-art' ? 'image-rendering:pixelated' : '',
        'transition:opacity .25s ease, filter .25s ease, background-position .25s ease',
      ].filter(Boolean).join(';');
      const scrimDiv = document.createElement('div');
      scrimDiv.style.cssText = `position:absolute;inset:0;background:${veil};transition:background .25s ease;`;
      wpLayer.append(baseBg, imgDiv, scrimDiv);
      if (themeSkin === 'cyberpunk') {
        const scanDiv = document.createElement('div');
        scanDiv.style.cssText = 'position:absolute;inset:0;pointer-events:none;background:repeating-linear-gradient(0deg,rgba(0,245,255,0.032) 0px,rgba(0,245,255,0.032) 1px,transparent 1px,transparent 3px);';
        wpLayer.appendChild(scanDiv);
      } else if (themeSkin === 'pixel-art') {
        const dotDiv = document.createElement('div');
        dotDiv.style.cssText = 'position:absolute;inset:0;pointer-events:none;background-image:radial-gradient(rgba(7,28,7,0.28) 1px,transparent 1px);background-size:4px 4px;';
        wpLayer.appendChild(dotDiv);
      }
    }

    if (!needStyleTag) {
      wpStyle?.remove();
      wpStyle = null;
      return;
    }

    if (!wpStyle || !wpStyle.isConnected) {
      wpStyle = document.createElement('style');
      wpStyle.id = 'agy-beautify-wallpaper-style';
      document.head.appendChild(wpStyle);
    }

    const strength = Math.max(0.2, Math.min(1, Number(settings.glassStrength ?? 0.78)));
    const blurPx = glassStyle === 'liquid'
      ? Math.round(14 + strength * 14)
      : glassStyle === 'frosted'
        ? Math.round(8 + strength * 10)
        : 0;
    const satPct = glassStyle === 'liquid' ? Math.round(150 + strength * 55) : 130;
    const readingOn = settings.readingSurface !== false;

    const cssParts = [];

    // 1. Complete Light / Dark theme token override (zero app.asar modification, 100% reversible)
    if (themeMode === 'dark') {
      cssParts.push(`
        :root, html, body {
          color-scheme: dark !important;
          --background: #0c101b !important;
          --foreground: #f1f5f9 !important;
          --primary: #60a5fa !important;
          --primary-foreground: #090d16 !important;
          --link: #93c5fd !important;
          --error: #f87171 !important;
          --warning: #fbbf24 !important;
          --success: #4ade80 !important;
          --secondary: rgba(255, 255, 255, 0.085) !important;
          --secondary-foreground: #cbd5e1 !important;
          --muted: rgba(255, 255, 255, 0.05) !important;
          --muted-foreground: #a8b7cc !important;
          --placeholder: #94a3b8 !important;
          --sidebar: #0e1320 !important;
          --sidebar-secondary: rgba(255, 255, 255, 0.095) !important;
          --sidebar-muted: rgba(255, 255, 255, 0.055) !important;
          --content: #0c101b !important;
          --card: rgba(18, 24, 38, 0.88) !important;
          --card-border: rgba(255, 255, 255, 0.13) !important;
          --card-edge: rgba(255, 255, 255, 0.12) !important;
          --border: rgba(255, 255, 255, 0.1) !important;
          --shell: #090d17 !important;
          --shell-canvas: ${hasWp ? 'transparent' : '#090d17'} !important;
          --scrim: rgba(2, 6, 18, 0.56) !important;
          --glass: rgba(18, 24, 38, 0.82) !important;
          --glass-border: rgba(255, 255, 255, 0.14) !important;
          --glass-highlight: rgba(255, 255, 255, 0.22) !important;
          --onyx-frame: rgba(255, 255, 255, 0.09) !important;
          --onyx-well: rgba(255, 255, 255, 0.07) !important;
          --onyx-raised: rgba(24, 31, 48, 0.9) !important;
          --onyx-selected: rgba(96, 165, 250, 0.2) !important;
          --onyx-key: rgba(30, 38, 58, 0.92) !important;
          --home-glow: rgba(96, 165, 250, 0.12) !important;
          --editor-selection-background: rgba(96, 165, 250, 0.3) !important;
          --editor-comment-selection-background: rgba(96, 165, 250, 0.2) !important;
          --editor-diff-inserted-line-background: rgba(34, 197, 94, 0.15) !important;
          --editor-diff-removed-line-background: rgba(248, 113, 113, 0.18) !important;
          --editor-diff-inserted-text-background: rgba(34, 197, 94, 0.28) !important;
          --editor-diff-removed-text-background: rgba(248, 113, 113, 0.3) !important;
          --chart-1: #60a5fa !important;
          --chart-2: #fbbf24 !important;
          --chart-3: #34d399 !important;
          --chart-4: #c084fc !important;
          --chart-5: #fb7185 !important;
          --chart-6: #38bdf8 !important;
          --code-foreground: #e2e8f0 !important;
          --syntax-comment: #7f8ea3 !important;
          --syntax-punctuation: #94a3b8 !important;
          --syntax-property: #f472b6 !important;
          --syntax-string: #86efac !important;
          --syntax-keyword: #7dd3fc !important;
          --syntax-function: #c4b5fd !important;
          --syntax-variable: #fcd34d !important;
          --syntax-default-fg: #e2e8f0 !important;
        }
        [data-testid="conversation-row-sidebar"][data-selected="true"],
        [data-testid="conversation-row-sidebar"][aria-current="page"],
        [data-testid="conversation-row-sidebar"].bg-sidebar-secondary {
          background: rgba(96, 165, 250, 0.18) !important;
        }
      `);
    } else if (themeMode === 'light') {
      cssParts.push(`
        :root, html, body {
          color-scheme: light !important;
          --background: #ffffff !important;
          --foreground: #0f172a !important;
          --primary: #2563eb !important;
          --primary-foreground: #ffffff !important;
          --link: #1d4ed8 !important;
          --error: #dc2626 !important;
          --warning: #b45309 !important;
          --success: #15803d !important;
          --secondary: rgba(15, 23, 42, 0.065) !important;
          --secondary-foreground: #334155 !important;
          --muted: rgba(15, 23, 42, 0.048) !important;
          --muted-foreground: #475569 !important;
          --placeholder: #64748b !important;
          --sidebar: #f8fafc !important;
          --sidebar-secondary: rgba(15, 23, 42, 0.08) !important;
          --sidebar-muted: rgba(15, 23, 42, 0.05) !important;
          --content: ${hasWp ? 'transparent' : '#ffffff'} !important;
          --card: ${hasWp ? 'rgba(255, 255, 255, 0.84)' : '#ffffff'} !important;
          --card-border: rgba(15, 23, 42, 0.11) !important;
          --card-edge: rgba(15, 23, 42, 0.12) !important;
          --border: rgba(15, 23, 42, 0.1) !important;
          --shell: ${hasWp ? 'transparent' : '#f8fafc'} !important;
          --shell-canvas: ${hasWp ? 'transparent' : '#f8fafc'} !important;
          --scrim: rgba(15, 23, 42, 0.24) !important;
          --glass: rgba(255, 255, 255, 0.84) !important;
          --glass-border: rgba(15, 23, 42, 0.1) !important;
          --glass-highlight: rgba(255, 255, 255, 0.96) !important;
          --onyx-frame: rgba(241, 245, 249, 0.88) !important;
          --onyx-well: rgba(15, 23, 42, 0.06) !important;
          --onyx-raised: rgba(255, 255, 255, 0.94) !important;
          --onyx-selected: rgba(37, 99, 235, 0.13) !important;
          --onyx-key: rgba(255, 255, 255, 0.96) !important;
          --home-glow: rgba(37, 99, 235, 0.08) !important;
          --editor-selection-background: rgba(47, 117, 195, 0.3) !important;
          --editor-comment-selection-background: rgba(47, 117, 195, 0.2) !important;
          --editor-diff-inserted-line-background: rgba(34, 197, 94, 0.16) !important;
          --editor-diff-removed-line-background: rgba(239, 68, 68, 0.16) !important;
          --editor-diff-inserted-text-background: rgba(34, 197, 94, 0.28) !important;
          --editor-diff-removed-text-background: rgba(239, 68, 68, 0.28) !important;
          --chart-1: #1d4ed8 !important;
          --chart-2: #b45309 !important;
          --chart-3: #15803d !important;
          --chart-4: #7e22ce !important;
          --chart-5: #be123c !important;
          --chart-6: #0369a1 !important;
          --code-foreground: #0f172a !important;
          --syntax-comment: #64748b !important;
          --syntax-punctuation: #475569 !important;
          --syntax-property: #be185d !important;
          --syntax-string: #15803d !important;
          --syntax-keyword: #0369a1 !important;
          --syntax-function: #6d28d9 !important;
          --syntax-variable: #b45309 !important;
          --syntax-default-fg: #0f172a !important;
        }
        /* Light mode dialogs, popovers, command palette & settings stay crisp and legible even if host OS is dark */
        [role="dialog"],
        [role="menu"],
        .agy-fastpick,
        .quick-input-widget,
        body[data-agy-theme] .surface-opaque,
        body[data-agy-theme] .surface-glass {
          color: #0f172a !important;
        }
        [role="dialog"]:not(.agy-office-preview-host),
        [role="menu"],
        .agy-fastpick.surface-glass,
        .quick-input-widget.surface-glass {
          background-color: rgba(255, 255, 255, 0.94) !important;
          border-color: rgba(15, 23, 42, 0.12) !important;
        }
        [data-testid="conversation-row-sidebar"][data-selected="true"],
        [data-testid="conversation-row-sidebar"][aria-current="page"],
        [data-testid="conversation-row-sidebar"].bg-sidebar-secondary {
          background: rgba(37, 99, 235, 0.13) !important;
          color: #0f172a !important;
        }
      `);
    } else if (hasWp) {
      cssParts.push(`:root, html, body { --shell-canvas: transparent !important; --shell: transparent !important; }`);
    }

    // 2. Full Edge-to-Edge Immersion (fixes macOS inset-sheet opaque slabs, light mode white boxes, & bottom scroll fade band)
    if (hasWp) {
      const auxGlassBg = glassStyle === 'solid'
        ? (dark ? '#111827' : '#ffffff')
        : glassStyle === 'frosted'
          ? (dark ? 'rgba(15, 21, 35, 0.86)' : 'rgba(255, 255, 255, 0.86)')
          : (dark ? 'linear-gradient(165deg, rgba(14,20,35,0.74), rgba(10,15,28,0.64))' : 'linear-gradient(165deg, rgba(255,255,255,0.74), rgba(246,249,255,0.62))');
      cssParts.push(`
        html, body { background-color: transparent !important; }
        #root,
        .agy-shell,
        body[data-agy-theme] .agy-shell,
        .agy-inset-shell,
        body[data-agy-theme] .agy-inset-shell,
        .agy-sheet,
        .agy-sheet[data-sheet-inset],
        .agy-sheet[data-sheet-inset] [data-main-content-body],
        [data-main-content-body],
        [data-testid="conversation-view"],
        .browser-hole-opaque > .flex-1.min-h-0.flex.flex-col {
          background: transparent !important;
          background-color: transparent !important;
        }
        /* Soften macOS/Windows inset sheet hairline frame so wallpaper flows seamlessly edge-to-edge */
        .agy-sheet[data-sheet-inset] [data-main-content-body]::after {
          box-shadow: inset 0 0 0 0.5px ${dark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.06)'} !important;
        }
        /* Right-hand Aux Pane / File Viewer / Terminal uses matching translucent glass instead of opaque slab */
        .agy-inset-shell [data-side-panel-body] {
          background: ${auxGlassBg} !important;
          ${glassStyle !== 'solid' ? `backdrop-filter: blur(${Math.max(12, blurPx - 4)}px) saturate(${satPct}%) !important;` : ''}
          border-color: ${dark ? 'rgba(255,255,255,0.12)' : 'rgba(15,23,42,0.1)'} !important;
        }
        .agy-inset-shell [data-side-panel-strip] {
          background: transparent !important;
          border-bottom-color: ${dark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.07)'} !important;
        }
        #root { position: relative !important; z-index: 1 !important; }
        [data-testid="conversation-list-sidebar"],
        [data-testid="conversation-list-sidebar"] .bg-sidebar {
          background: transparent !important;
        }
        /* Remove harsh horizontal white/black scroll fade band above the floating composer */
        .absolute.bottom-0.z-10.pointer-events-none.left-4,
        .absolute.bottom-0.z-10.pointer-events-none {
          background: transparent !important;
          background-image: none !important;
        }
      `);
    }

    // 3. True Liquid Glass vs Frosted vs Solid surface styling
    if (glassStyle === 'liquid') {
      const titleBg = dark
        ? 'linear-gradient(180deg, rgba(14,19,34,0.72), rgba(12,17,30,0.58))'
        : 'linear-gradient(180deg, rgba(255,255,255,0.68), rgba(246,249,255,0.52))';
      const sidebarBg = dark
        ? 'linear-gradient(180deg, rgba(16,22,38,0.66) 0%, rgba(11,16,30,0.56) 100%)'
        : 'linear-gradient(180deg, rgba(255,255,255,0.64) 0%, rgba(246,249,255,0.48) 100%)';
      const composerBg = dark
        ? 'linear-gradient(145deg, rgba(28,35,58,0.72) 0%, rgba(16,22,38,0.58) 54%, rgba(24,31,52,0.68) 100%)'
        : 'linear-gradient(145deg, rgba(255,255,255,0.76) 0%, rgba(246,249,255,0.56) 54%, rgba(240,245,255,0.66) 100%)';
      const bubbleBg = dark
        ? 'linear-gradient(135deg, rgba(40,52,86,0.74) 0%, rgba(26,34,58,0.62) 100%)'
        : 'linear-gradient(135deg, rgba(255,255,255,0.82) 0%, rgba(242,247,255,0.66) 100%)';
      const cardBg = dark
        ? 'linear-gradient(145deg, rgba(22,29,48,0.68) 0%, rgba(14,19,34,0.56) 100%)'
        : 'linear-gradient(145deg, rgba(255,255,255,0.74) 0%, rgba(246,249,255,0.58) 100%)';
      const readingBg = dark
        ? 'linear-gradient(160deg, rgba(14,19,33,0.62) 0%, rgba(11,15,27,0.52) 100%)'
        : 'linear-gradient(160deg, rgba(255,255,255,0.66) 0%, rgba(248,250,255,0.54) 100%)';
      const rim = dark ? 'rgba(255,255,255,0.16)' : 'rgba(255,255,255,0.82)';
      const innerTop = dark ? 'rgba(255,255,255,0.22)' : 'rgba(255,255,255,0.95)';
      const innerBot = dark ? 'rgba(129,140,248,0.18)' : 'rgba(99,102,241,0.13)';
      const shadow = dark
        ? '0 16px 42px rgba(0,0,0,0.44), 0 2px 10px rgba(0,0,0,0.24)'
        : '0 14px 36px rgba(15,23,42,0.12), 0 2px 8px rgba(15,23,42,0.05)';
      const softShadow = dark
        ? '0 10px 26px rgba(0,0,0,0.34)'
        : '0 8px 24px rgba(15,23,42,0.08)';

      cssParts.push(`
        /* Top Menu Bar - Single-Layer Liquid Glass Ribbon (z-index: 90 keeps menu dropdowns above sidebar & monitor!) */
        .shrink-0.flex.bg-sidebar {
          position: relative !important;
          z-index: 90 !important;
          background: ${titleBg} !important;
          backdrop-filter: blur(${Math.max(12, blurPx - 4)}px) saturate(${satPct}%) !important;
          border-bottom: 1px solid ${dark ? 'rgba(255,255,255,0.09)' : 'rgba(255,255,255,0.62)'} !important;
          box-shadow: inset 0 -1px 0 ${dark ? 'rgba(0,0,0,0.25)' : 'rgba(15,23,42,0.04)'} !important;
        }
        [data-testid="title-menu-bar"] {
          background: transparent !important;
          backdrop-filter: none !important;
          border: 0 !important;
          box-shadow: none !important;
        }
        /* Left Sidebar - Unified Liquid Glass Column */
        [data-testid="sidebar-split"] > div:first-child .bg-sidebar.h-full {
          background: ${sidebarBg} !important;
          backdrop-filter: blur(${blurPx}px) saturate(${satPct}%) !important;
          border-right: 1px solid ${dark ? 'rgba(255,255,255,0.11)' : 'rgba(255,255,255,0.7)'} !important;
          box-shadow: inset -1px 0 0 ${dark ? 'rgba(255,255,255,0.08)' : 'rgba(255,255,255,0.85)'} !important;
        }
        /* Sidebar New Conversation & Active Row - Liquid Glass Pills */
        [data-testid="sidebar-split"] > div:first-child .bg-background,
        [data-testid="sidebar-split"] > div:first-child .bg-card {
          background: ${dark ? 'rgba(255,255,255,0.085)' : 'rgba(255,255,255,0.68)'} !important;
          border: 1px solid ${dark ? 'rgba(255,255,255,0.13)' : 'rgba(255,255,255,0.84)'} !important;
          box-shadow: ${dark ? 'inset 0 1px 0 rgba(255,255,255,0.14)' : '0 2px 8px rgba(15,23,42,0.05), inset 0 1px 0 rgba(255,255,255,0.92)'} !important;
          backdrop-filter: blur(12px) saturate(160%) !important;
        }
        [data-testid="conversation-row-sidebar"][data-selected="true"],
        [data-testid="conversation-row-sidebar"][data-active="true"],
        [data-testid="conversation-row-sidebar"][aria-current="page"],
        [data-testid="conversation-row-sidebar"].bg-onyx-selected {
          background: ${dark ? 'rgba(99,102,241,0.22)' : 'rgba(255,255,255,0.72)'} !important;
          box-shadow: inset 0 1px 0 ${dark ? 'rgba(255,255,255,0.16)' : 'rgba(255,255,255,0.9)'} !important;
        }
        /* Floating Liquid Glass Composer Dock */
        [data-testid="agent-input-box"] {
          background: transparent !important;
          backdrop-filter: none !important;
        }
        .surface-composer {
          background: transparent !important;
          padding: 0 !important;
          border-radius: 22px !important;
        }
        .surface-composer-card {
          background: ${composerBg} !important;
          backdrop-filter: blur(${blurPx}px) saturate(${satPct}%) brightness(${dark ? 1.04 : 1.05}) !important;
          border: 1px solid ${rim} !important;
          border-radius: 21px !important;
          box-shadow: ${shadow}, inset 0 1.5px 1px ${innerTop}, inset 0 -1px 2px ${innerBot} !important;
          transition: box-shadow .2s ease, border-color .2s ease !important;
        }
        .surface-composer-card:focus-within {
          border-color: ${dark ? 'rgba(129,140,248,0.52)' : 'rgba(99,102,241,0.45)'} !important;
          box-shadow: ${shadow}, 0 0 0 1px ${dark ? 'rgba(129,140,248,0.25)' : 'rgba(99,102,241,0.18)'}, inset 0 1.5px 1px ${innerTop} !important;
        }
        /* User Message Bubble - Liquid Glass Droplet */
        [data-testid="user-message-bubble"],
        .agy-user-bubble {
          background: ${bubbleBg} !important;
          backdrop-filter: blur(${Math.max(12, blurPx - 4)}px) saturate(${satPct}%) !important;
          border: 1px solid ${rim} !important;
          box-shadow: ${softShadow}, inset 0 1px 0 ${innerTop}, inset 0 -1px 1px ${innerBot} !important;
        }
        /* Cards: Artifacts, Changed Files, Live Task Checklists */
        .artifact-card,
        [data-testid="step-plan"],
        [data-testid="changed-files-card"] > div,
        [data-testid="changed-files-card-header"] {
          background: ${cardBg} !important;
          backdrop-filter: blur(${Math.max(12, blurPx - 6)}px) saturate(${satPct}%) !important;
          border-color: ${rim} !important;
          box-shadow: ${softShadow}, inset 0 1px 0 ${innerTop} !important;
        }
        ${readingOn && hasWp ? `
        /* Soft Reading Glass Backdrop for AI Replies */
        [data-testid="planner-response-text"],
        [data-testid="agent-response"] > div:has(> .prose, > .markdown-body) {
          background: ${readingBg} !important;
          backdrop-filter: blur(${Math.max(10, blurPx - 8)}px) saturate(145%) !important;
          border: 1px solid ${dark ? 'rgba(255,255,255,0.10)' : 'rgba(255,255,255,0.68)'} !important;
          border-radius: 16px !important;
          padding: 12px 16px !important;
          box-shadow: ${dark ? '0 8px 24px rgba(0,0,0,0.22)' : '0 6px 20px rgba(15,23,42,0.06)'}, inset 0 1px 0 ${dark ? 'rgba(255,255,255,0.12)' : 'rgba(255,255,255,0.85)'} !important;
        }
        ` : ''}
        /* Crisp Code Blocks in Glass Mode */
        [data-testid="planner-response-text"] pre {
          background: ${dark ? 'rgba(9,13,24,0.78)' : 'rgba(248,250,255,0.82)'} !important;
          border: 1px solid ${dark ? 'rgba(255,255,255,0.1)' : 'rgba(15,23,42,0.08)'} !important;
          border-radius: 12px !important;
        }
      `);
    } else if (glassStyle === 'frosted') {
      // Matte satin frosted glass: noticeably calmer, flatter, higher opacity & softer blur than Liquid Glass
      const fBg = dark ? 'rgba(18, 24, 39, 0.84)' : 'rgba(255, 255, 255, 0.84)';
      const fSide = dark ? 'rgba(14, 19, 32, 0.88)' : 'rgba(248, 250, 252, 0.88)';
      const fBorder = dark ? 'rgba(148, 163, 184, 0.22)' : 'rgba(15, 23, 42, 0.11)';
      const fBlur = Math.max(8, Math.round(8 + strength * 6));
      cssParts.push(`
        .shrink-0.flex.bg-sidebar {
          position: relative !important;
          z-index: 90 !important;
          background: ${fSide} !important;
          backdrop-filter: blur(${fBlur}px) saturate(118%) !important;
          border-color: ${fBorder} !important;
          box-shadow: none !important;
        }
        [data-testid="title-menu-bar"] {
          background: transparent !important;
          backdrop-filter: none !important;
          border: 0 !important;
          box-shadow: none !important;
        }
        [data-testid="sidebar-split"] > div:first-child .bg-sidebar.h-full {
          background: ${fSide} !important;
          backdrop-filter: blur(${fBlur}px) saturate(118%) !important;
          border-color: ${fBorder} !important;
          box-shadow: none !important;
        }
        [data-testid="sidebar-split"] > div:first-child .bg-background,
        [data-testid="sidebar-split"] > div:first-child .bg-card {
          background: ${dark ? 'rgba(30, 38, 56, 0.84)' : 'rgba(255, 255, 255, 0.86)'} !important;
          border: 1px solid ${fBorder} !important;
          box-shadow: none !important;
          backdrop-filter: blur(8px) !important;
        }
        [data-testid="agent-input-box"] { background: transparent !important; backdrop-filter: none !important; }
        .surface-composer { background: transparent !important; padding: 0 !important; border-radius: 16px !important; }
        .surface-composer-card, [data-testid="user-message-bubble"], .agy-user-bubble,
        .artifact-card, [data-testid="step-plan"], [data-testid="changed-files-card"] > div, [data-testid="changed-files-card-header"] {
          background: ${fBg} !important;
          backdrop-filter: blur(${fBlur}px) saturate(118%) !important;
          border: 1px solid ${fBorder} !important;
          box-shadow: 0 4px 14px rgba(0, 0, 0, ${dark ? '0.26' : '0.06'}) !important;
        }
        ${readingOn && hasWp ? `
        [data-testid="planner-response-text"],
        [data-testid="agent-response"] > div:has(> .prose, > .markdown-body) {
          background: ${dark ? 'rgba(16, 22, 36, 0.82)' : 'rgba(255, 255, 255, 0.84)'} !important;
          backdrop-filter: blur(${fBlur}px) !important;
          border: 1px solid ${fBorder} !important;
          border-radius: 14px !important;
          padding: 12px 15px !important;
          box-shadow: none !important;
        }
        ` : ''}
      `);
    } else if (glassStyle === 'solid') {
      // Pure solid opaque chrome: zero backdrop-filter, crisp opaque panels & cards
      const sSide = dark ? '#0f1422' : '#f8fafc';
      const sCard = dark ? '#161e31' : '#ffffff';
      const sBubble = dark ? '#1e2942' : '#f1f5f9';
      const sBorder = dark ? 'rgba(148, 163, 184, 0.2)' : 'rgba(15, 23, 42, 0.12)';
      cssParts.push(`
        .shrink-0.flex.bg-sidebar {
          position: relative !important;
          z-index: 90 !important;
          background: ${sSide} !important;
          backdrop-filter: none !important;
          border-color: ${sBorder} !important;
          box-shadow: none !important;
        }
        [data-testid="title-menu-bar"] {
          background: transparent !important;
          backdrop-filter: none !important;
          border: 0 !important;
          box-shadow: none !important;
        }
        [data-testid="sidebar-split"] > div:first-child .bg-sidebar.h-full {
          background: ${sSide} !important;
          backdrop-filter: none !important;
          border-color: ${sBorder} !important;
          box-shadow: none !important;
        }
        [data-testid="sidebar-split"] > div:first-child .bg-background,
        [data-testid="sidebar-split"] > div:first-child .bg-card {
          background: ${sCard} !important;
          border: 1px solid ${sBorder} !important;
          backdrop-filter: none !important;
          box-shadow: none !important;
        }
        [data-testid="agent-input-box"] { background: transparent !important; backdrop-filter: none !important; }
        .surface-composer { background: transparent !important; padding: 0 !important; border-radius: 16px !important; }
        .surface-composer-card, .artifact-card, [data-testid="step-plan"],
        [data-testid="changed-files-card"] > div, [data-testid="changed-files-card-header"] {
          background: ${sCard} !important;
          backdrop-filter: none !important;
          border: 1px solid ${sBorder} !important;
          box-shadow: 0 2px 10px rgba(0, 0, 0, ${dark ? '0.28' : '0.05'}) !important;
        }
        [data-testid="user-message-bubble"], .agy-user-bubble {
          background: ${sBubble} !important;
          backdrop-filter: none !important;
          border: 1px solid ${sBorder} !important;
          box-shadow: none !important;
        }
        ${readingOn && hasWp ? `
        [data-testid="planner-response-text"],
        [data-testid="agent-response"] > div:has(> .prose, > .markdown-body) {
          background: ${sCard} !important;
          backdrop-filter: none !important;
          border: 1px solid ${sBorder} !important;
          border-radius: 14px !important;
          padding: 12px 16px !important;
          box-shadow: none !important;
        }
        ` : ''}
      `);
    }

    // 4. Card Overflow Containment (fixes wide Markdown tables & code blocks bleeding past Reading Glass / macOS sheet cards!),
    //    crisp step action highlights, topbar menu dropdowns, Monitor z-index layering, & popover tooltip suppression
    cssParts.push(`
      /* Strictly contain .md-table-host inside AI reply cards (prevents Antigravity's 100cqw table bleed from breaking out of cards) */
      [data-testid="planner-response-text"],
      [data-testid="agent-response"] > div:has(> .prose, > .markdown-body) {
        max-width: 100% !important;
        min-width: 0 !important;
        box-sizing: border-box !important;
        overflow-x: clip !important;
      }
      .md-table-bleed [data-testid="planner-response-text"] .md-table-host,
      .md-table-bleed [data-testid="planner-response-text"] .md-table-host[data-width-mode],
      .md-table-bleed [data-testid="agent-response"] .md-table-host[data-width-mode],
      [data-testid="planner-response-text"] .md-table-host {
        width: 100% !important;
        min-width: 0 !important;
        max-width: 100% !important;
        margin-inline: 0 !important;
        margin-inline-start: 0 !important;
        transform: none !important;
      }
      [data-testid="planner-response-text"] .md-table-scroll {
        width: 100% !important;
        max-width: 100% !important;
        overflow-x: auto !important;
        box-sizing: border-box !important;
      }
      [data-testid="planner-response-text"] .agy-md-table {
        background: ${dark ? 'rgba(15, 23, 42, 0.52)' : 'rgba(255, 255, 255, 0.88)'} !important;
        border-color: ${dark ? 'rgba(255, 255, 255, 0.14)' : 'rgba(15, 23, 42, 0.13)'} !important;
      }
      [data-testid="planner-response-text"] table.md-table-el thead th {
        background: ${dark ? 'rgba(30, 41, 59, 0.72)' : 'rgba(241, 245, 249, 0.92)'} !important;
        color: ${dark ? '#f1f5f9' : '#0f172a'} !important;
      }
      [data-testid="planner-response-text"] :is(pre, img, svg, .katex-display, .md-math-display, blockquote) {
        max-width: 100% !important;
        box-sizing: border-box !important;
      }
      [data-testid="planner-response-text"] pre {
        overflow-x: auto !important;
      }
      /* Crisp cyan/teal step & tool-group summary links (stands out clearly on both dark & light wallpapers) */
      [data-testid="tool-group-collapsible"],
      [data-testid="worked-for-collapsible"] {
        color: ${dark ? '#67e8f9' : '#0369a1'} !important;
        font-weight: 500 !important;
      }
      [data-testid="tool-group-collapsible"]:hover,
      [data-testid="worked-for-collapsible"]:hover {
        background: ${dark ? 'rgba(56, 189, 248, 0.13)' : 'rgba(2, 132, 199, 0.1)'} !important;
      }
      [data-testid="title-menu-bar"] .border-menu-border {
        background: ${dark ? 'rgba(18, 24, 38, 0.94)' : 'rgba(255, 255, 255, 0.96)'} !important;
        backdrop-filter: blur(18px) saturate(160%) !important;
        border-color: ${dark ? 'rgba(255, 255, 255, 0.14)' : 'rgba(15, 23, 42, 0.12)'} !important;
        box-shadow: ${dark ? '0 14px 36px rgba(0, 0, 0, 0.5)' : '0 10px 28px rgba(15, 23, 42, 0.14)'} !important;
      }
      html[data-agy-monitor-open="1"] .agy-sheet {
        z-index: 60 !important;
      }
      html[data-agy-beautify-popover-open="1"] [role="tooltip"],
      html[data-agy-beautify-popover-open="1"] .react-tooltip {
        opacity: 0 !important;
        pointer-events: none !important;
      }
    `);

    // 5. Signature Atmosphere Skins (Style #41 Cyberpunk, Style #42 Organic Biophilic, Style #52 Pixel Art)
    if (themeSkin === 'cyberpunk') {
      cssParts.push(`
        :root, html, body {
          color-scheme: dark !important;
          --background: #06070d !important;
          --foreground: #eef6ff !important;
          --primary: #00f5ff !important;
          --primary-foreground: #05060c !important;
          --link: #38f9ff !important;
          --error: #ff3366 !important;
          --warning: #facc15 !important;
          --success: #4ade80 !important;
          --secondary: rgba(0, 245, 255, 0.09) !important;
          --secondary-foreground: #e0d4ff !important;
          --muted: rgba(217, 70, 239, 0.08) !important;
          --muted-foreground: #95add0 !important;
          --placeholder: #7a8fb4 !important;
          --sidebar: #080915 !important;
          --sidebar-secondary: rgba(0, 245, 255, 0.14) !important;
          --sidebar-muted: rgba(217, 70, 239, 0.08) !important;
          --content: ${hasWp ? 'transparent' : '#06070d'} !important;
          --card: rgba(10, 12, 24, 0.88) !important;
          --card-border: rgba(0, 245, 255, 0.28) !important;
          --card-edge: rgba(232, 121, 249, 0.24) !important;
          --border: rgba(0, 245, 255, 0.22) !important;
          --shell: ${hasWp ? 'transparent' : '#05060c'} !important;
          --shell-canvas: ${hasWp ? 'transparent' : '#05060c'} !important;
          --glass: rgba(9, 11, 23, 0.84) !important;
          --glass-border: rgba(0, 245, 255, 0.30) !important;
          --glass-highlight: rgba(232, 121, 249, 0.35) !important;
          --onyx-selected: rgba(217, 70, 239, 0.24) !important;
          --home-glow: rgba(217, 70, 239, 0.18) !important;
          --code-foreground: #dffef5 !important;
          --syntax-comment: #6e86a8 !important;
          --syntax-property: #f472b6 !important;
          --syntax-string: #4ade80 !important;
          --syntax-keyword: #00f5ff !important;
          --syntax-function: #e879f9 !important;
          --syntax-variable: #facc15 !important;
        }
        .shrink-0.flex.bg-sidebar {
          background: linear-gradient(180deg, rgba(8, 8, 18, 0.86), rgba(6, 9, 20, 0.78)) !important;
          border-bottom: 1px solid rgba(0, 245, 255, 0.34) !important;
          box-shadow: 0 1px 18px rgba(0, 245, 255, 0.12), inset 0 -1px 0 rgba(217, 70, 239, 0.24) !important;
        }
        [data-testid="sidebar-split"] > div:first-child .bg-sidebar.h-full {
          background: linear-gradient(180deg, rgba(9, 10, 22, 0.82) 0%, rgba(6, 8, 18, 0.76) 100%) !important;
          border-right: 1px solid rgba(0, 245, 255, 0.26) !important;
          box-shadow: inset -1px 0 0 rgba(232, 121, 249, 0.14) !important;
        }
        [data-testid="sidebar-split"] > div:first-child .bg-background,
        [data-testid="sidebar-split"] > div:first-child .bg-card {
          background: rgba(12, 16, 32, 0.78) !important;
          border: 1px solid rgba(0, 245, 255, 0.34) !important;
          border-radius: 6px !important;
          box-shadow: 0 0 12px rgba(0, 245, 255, 0.12), inset 0 1px 0 rgba(0, 245, 255, 0.25) !important;
        }
        [data-testid="conversation-row-sidebar"][data-selected="true"],
        [data-testid="conversation-row-sidebar"][data-active="true"],
        [data-testid="conversation-row-sidebar"][aria-current="page"],
        [data-testid="conversation-row-sidebar"].bg-onyx-selected,
        [data-testid="conversation-row-sidebar"].bg-sidebar-secondary {
          background: linear-gradient(90deg, rgba(217, 70, 239, 0.28), rgba(0, 245, 255, 0.16)) !important;
          border-left: 2.5px solid #e879f9 !important;
          border-radius: 4px !important;
          box-shadow: inset 0 0 0 1px rgba(0, 245, 255, 0.24) !important;
        }
        .surface-composer { border-radius: 8px !important; }
        .surface-composer-card {
          background: linear-gradient(145deg, rgba(12, 13, 28, 0.86) 0%, rgba(7, 10, 22, 0.80) 100%) !important;
          border: 1px solid rgba(0, 245, 255, 0.44) !important;
          border-radius: 8px !important;
          box-shadow: 0 14px 36px rgba(0, 0, 0, 0.56), 0 0 18px rgba(0, 245, 255, 0.14), inset 0 1.5px 0 rgba(232, 121, 249, 0.42) !important;
        }
        .surface-composer-card:focus-within {
          border-color: rgba(232, 121, 249, 0.78) !important;
          box-shadow: 0 14px 40px rgba(0, 0, 0, 0.62), 0 0 22px rgba(217, 70, 239, 0.28), 0 0 10px rgba(0, 245, 255, 0.24) !important;
        }
        [data-testid="user-message-bubble"],
        .agy-user-bubble {
          background: linear-gradient(135deg, rgba(66, 14, 82, 0.76) 0%, rgba(16, 20, 44, 0.84) 100%) !important;
          border: 1px solid rgba(232, 121, 249, 0.48) !important;
          border-radius: 8px !important;
          box-shadow: 0 8px 24px rgba(0, 0, 0, 0.42), 0 0 14px rgba(217, 70, 239, 0.16), inset 0 1px 0 rgba(244, 114, 182, 0.34) !important;
        }
        .artifact-card,
        [data-testid="step-plan"],
        [data-testid="changed-files-card"] > div,
        [data-testid="changed-files-card-header"] {
          background: linear-gradient(155deg, rgba(12, 16, 30, 0.84), rgba(7, 10, 22, 0.78)) !important;
          border: 1px solid rgba(0, 245, 255, 0.32) !important;
          border-radius: 7px !important;
          box-shadow: 0 8px 24px rgba(0, 0, 0, 0.4), inset 0 1px 0 rgba(0, 245, 255, 0.22) !important;
        }
        ${readingOn ? `
        [data-testid="planner-response-text"],
        [data-testid="agent-response"] > div:has(> .prose, > .markdown-body) {
          background: linear-gradient(160deg, rgba(10, 12, 24, 0.78) 0%, rgba(7, 9, 20, 0.72) 100%) !important;
          border: 1px solid rgba(0, 245, 255, 0.24) !important;
          border-radius: 8px !important;
          padding: 12px 16px !important;
          box-shadow: 0 10px 28px rgba(0, 0, 0, 0.38), inset 0 1px 0 rgba(0, 245, 255, 0.18) !important;
        }
        ` : ''}
        [data-testid="planner-response-text"] pre {
          background: rgba(5, 9, 16, 0.92) !important;
          border: 1px solid rgba(34, 197, 94, 0.38) !important;
          border-radius: 6px !important;
          box-shadow: inset 0 1px 0 rgba(74, 222, 128, 0.16) !important;
        }
        [data-testid="planner-response-text"] .agy-md-table {
          background: rgba(8, 12, 24, 0.82) !important;
          border-color: rgba(0, 245, 255, 0.26) !important;
        }
        [data-testid="planner-response-text"] table.md-table-el thead th {
          background: rgba(20, 14, 42, 0.90) !important;
          color: #67e8f9 !important;
        }
        [data-testid="tool-group-collapsible"],
        [data-testid="worked-for-collapsible"] {
          color: #00f5ff !important;
          text-shadow: 0 0 8px rgba(0, 245, 255, 0.28) !important;
        }
        [data-testid="title-menu-bar"] .border-menu-border,
        [role="menu"],
        [role="dialog"]:not(.agy-office-preview-host) {
          background: rgba(9, 11, 22, 0.96) !important;
          border-color: rgba(0, 245, 255, 0.36) !important;
          border-radius: 8px !important;
          box-shadow: 0 14px 38px rgba(0, 0, 0, 0.65), 0 0 16px rgba(0, 245, 255, 0.15) !important;
        }
      `);
    } else if (themeSkin === 'organic-biophilic') {
      cssParts.push(`
        :root, html, body {
          color-scheme: light !important;
          --background: #f5f1e8 !important;
          --foreground: #2c3623 !important;
          --primary: #5d6b4d !important;
          --primary-foreground: #faf8f2 !important;
          --link: #3e5a2e !important;
          --error: #b54534 !important;
          --warning: #a66c1f !important;
          --success: #3e6b3a !important;
          --secondary: rgba(93, 107, 77, 0.10) !important;
          --secondary-foreground: #465339 !important;
          --muted: rgba(200, 184, 158, 0.24) !important;
          --muted-foreground: #5d6b4d !important;
          --placeholder: #8a9a7b !important;
          --sidebar: #efe8da !important;
          --sidebar-secondary: rgba(93, 107, 77, 0.14) !important;
          --sidebar-muted: rgba(200, 184, 158, 0.24) !important;
          --content: ${hasWp ? 'transparent' : '#f5f1e8'} !important;
          --card: rgba(252, 249, 242, 0.90) !important;
          --card-border: #d8ceba !important;
          --card-edge: #e0d8c8 !important;
          --border: #ded5c3 !important;
          --shell: ${hasWp ? 'transparent' : '#f5f1e8'} !important;
          --shell-canvas: ${hasWp ? 'transparent' : '#f5f1e8'} !important;
          --glass: rgba(252, 249, 242, 0.86) !important;
          --glass-border: rgba(93, 107, 77, 0.16) !important;
          --glass-highlight: rgba(255, 255, 255, 0.92) !important;
          --onyx-frame: rgba(232, 224, 208, 0.88) !important;
          --onyx-well: rgba(93, 107, 77, 0.08) !important;
          --onyx-raised: rgba(253, 251, 246, 0.94) !important;
          --onyx-selected: rgba(212, 228, 193, 0.85) !important;
          --home-glow: rgba(143, 188, 143, 0.18) !important;
          --code-foreground: #2c3623 !important;
          --syntax-comment: #7c8a6d !important;
          --syntax-punctuation: #5d6b4d !important;
          --syntax-property: #9a4f2d !important;
          --syntax-string: #2f6c3b !important;
          --syntax-keyword: #3e5a2e !important;
          --syntax-function: #5d4b7a !important;
          --syntax-variable: #9c6621 !important;
        }
        .shrink-0.flex.bg-sidebar {
          background: rgba(245, 241, 232, 0.84) !important;
          border-bottom: 1px solid #dfd6c4 !important;
          box-shadow: none !important;
        }
        [data-testid="sidebar-split"] > div:first-child .bg-sidebar.h-full {
          background: linear-gradient(180deg, rgba(243, 238, 227, 0.84) 0%, rgba(237, 230, 216, 0.78) 100%) !important;
          border-right: 1px solid #ddd3bf !important;
        }
        [data-testid="sidebar-split"] > div:first-child .bg-background,
        [data-testid="sidebar-split"] > div:first-child .bg-card {
          background: rgba(253, 251, 246, 0.84) !important;
          border: 1px solid #dad0bc !important;
          border-radius: 16px !important;
          box-shadow: 0 3px 10px rgba(62, 74, 50, 0.06) !important;
        }
        [data-testid="conversation-row-sidebar"][data-selected="true"],
        [data-testid="conversation-row-sidebar"][data-active="true"],
        [data-testid="conversation-row-sidebar"][aria-current="page"],
        [data-testid="conversation-row-sidebar"].bg-onyx-selected,
        [data-testid="conversation-row-sidebar"].bg-sidebar-secondary {
          background: rgba(212, 228, 193, 0.86) !important;
          color: #2c3623 !important;
          border-radius: 14px !important;
          box-shadow: inset 0 0 0 1px rgba(93, 107, 77, 0.24) !important;
        }
        .surface-composer { border-radius: 26px !important; }
        .surface-composer-card {
          background: rgba(253, 251, 246, 0.90) !important;
          border: 1.5px solid rgba(143, 188, 143, 0.50) !important;
          border-radius: 26px !important;
          box-shadow: 0 12px 32px rgba(62, 74, 50, 0.10), inset 0 1px 0 rgba(255, 255, 255, 0.9) !important;
        }
        .surface-composer-card:focus-within {
          border-color: #5d6b4d !important;
          box-shadow: 0 12px 34px rgba(62, 74, 50, 0.14), 0 0 0 2px rgba(143, 188, 143, 0.34) !important;
        }
        [data-testid="user-message-bubble"],
        .agy-user-bubble {
          background: linear-gradient(135deg, rgba(212, 228, 193, 0.80) 0%, rgba(232, 224, 208, 0.76) 100%) !important;
          border: 1px solid rgba(93, 107, 77, 0.26) !important;
          border-radius: 22px !important;
          color: #2c3623 !important;
          box-shadow: 0 6px 18px rgba(62, 74, 50, 0.08) !important;
        }
        .artifact-card,
        [data-testid="step-plan"],
        [data-testid="changed-files-card"] > div,
        [data-testid="changed-files-card-header"] {
          background: rgba(252, 249, 242, 0.88) !important;
          border: 1px solid #d8ceba !important;
          border-radius: 20px !important;
          box-shadow: 0 6px 18px rgba(62, 74, 50, 0.07) !important;
        }
        ${readingOn ? `
        [data-testid="planner-response-text"],
        [data-testid="agent-response"] > div:has(> .prose, > .markdown-body) {
          background: rgba(253, 251, 246, 0.86) !important;
          border: 1px solid rgba(200, 184, 158, 0.56) !important;
          border-radius: 22px !important;
          padding: 14px 18px !important;
          box-shadow: 0 8px 22px rgba(62, 74, 50, 0.07) !important;
        }
        ` : ''}
        [data-testid="planner-response-text"] :is(h1, h2) {
          color: #3e4a32 !important;
        }
        [data-testid="planner-response-text"] pre {
          background: #efe9dc !important;
          border: 1px solid #d7cbb7 !important;
          border-radius: 16px !important;
        }
        [data-testid="planner-response-text"] .agy-md-table {
          background: rgba(252, 249, 242, 0.92) !important;
          border-color: #d8ceba !important;
        }
        [data-testid="planner-response-text"] table.md-table-el thead th {
          background: #ebe3d2 !important;
          color: #3e4a32 !important;
        }
        [data-testid="tool-group-collapsible"],
        [data-testid="worked-for-collapsible"] {
          color: #466036 !important;
        }
        [data-testid="title-menu-bar"] .border-menu-border,
        [role="menu"],
        [role="dialog"]:not(.agy-office-preview-host) {
          background: rgba(252, 249, 242, 0.97) !important;
          border-color: #d8ceba !important;
          border-radius: 18px !important;
          color: #2c3623 !important;
        }
      `);
    } else if (themeSkin === 'pixel-art') {
      cssParts.push(`
        :root, html, body {
          color-scheme: dark !important;
          --background: #0f380f !important;
          --foreground: #bfe245 !important;
          --primary: #9bbc0f !important;
          --primary-foreground: #0f380f !important;
          --link: #d9fa61 !important;
          --error: #f87171 !important;
          --warning: #e9e457 !important;
          --success: #9bbc0f !important;
          --secondary: rgba(139, 172, 15, 0.18) !important;
          --secondary-foreground: #a8ce26 !important;
          --muted: rgba(48, 98, 48, 0.56) !important;
          --muted-foreground: #8bac0f !important;
          --placeholder: #709418 !important;
          --sidebar: #184418 !important;
          --sidebar-secondary: #8bac0f !important;
          --sidebar-muted: rgba(48, 98, 48, 0.5) !important;
          --content: ${hasWp ? 'transparent' : '#0f380f'} !important;
          --card: rgba(26, 70, 26, 0.94) !important;
          --card-border: #8bac0f !important;
          --card-edge: #8bac0f !important;
          --border: #638a24 !important;
          --shell: ${hasWp ? 'transparent' : '#0f380f'} !important;
          --shell-canvas: ${hasWp ? 'transparent' : '#0f380f'} !important;
          --glass: rgba(24, 66, 24, 0.94) !important;
          --glass-border: #8bac0f !important;
          --glass-highlight: #9bbc0f !important;
          --onyx-frame: #204f20 !important;
          --onyx-well: #123b12 !important;
          --onyx-raised: #245724 !important;
          --onyx-selected: #8bac0f !important;
          --home-glow: rgba(155, 188, 15, 0.16) !important;
          --code-foreground: #d3f25c !important;
          --syntax-comment: #6f9628 !important;
          --syntax-punctuation: #8bac0f !important;
          --syntax-property: #e9ee6c !important;
          --syntax-string: #a7e85d !important;
          --syntax-keyword: #d8fb62 !important;
          --syntax-function: #9bbc0f !important;
          --syntax-variable: #f2f487 !important;
        }
        .shrink-0.flex.bg-sidebar {
          background: #235423 !important;
          backdrop-filter: none !important;
          border-bottom: 3px solid #081e08 !important;
          box-shadow: inset 0 -2px 0 #8bac0f !important;
        }
        [data-testid="sidebar-split"] > div:first-child .bg-sidebar.h-full {
          background: rgba(22, 62, 22, 0.93) !important;
          backdrop-filter: none !important;
          border-right: 3px solid #8bac0f !important;
        }
        [data-testid="sidebar-split"] > div:first-child .bg-background,
        [data-testid="sidebar-split"] > div:first-child .bg-card {
          background: #143d14 !important;
          border: 2px solid #8bac0f !important;
          border-radius: 0px !important;
          box-shadow: 3px 3px 0 #071d07 !important;
        }
        [data-testid="conversation-row-sidebar"],
        [data-testid="conversation-row-sidebar"] * {
          border-radius: 0px !important;
        }
        [data-testid="conversation-row-sidebar"][data-selected="true"],
        [data-testid="conversation-row-sidebar"][data-active="true"],
        [data-testid="conversation-row-sidebar"][aria-current="page"],
        [data-testid="conversation-row-sidebar"].bg-onyx-selected,
        [data-testid="conversation-row-sidebar"].bg-sidebar-secondary {
          background: #8bac0f !important;
          color: #0f380f !important;
          font-weight: 700 !important;
          box-shadow: 3px 3px 0 #071d07 !important;
        }
        [data-testid="conversation-row-sidebar"][data-selected="true"] *,
        [data-testid="conversation-row-sidebar"][data-active="true"] *,
        [data-testid="conversation-row-sidebar"][aria-current="page"] * {
          color: #0f380f !important;
        }
        .surface-composer { border-radius: 0px !important; }
        .surface-composer-card {
          background: #164016 !important;
          backdrop-filter: none !important;
          border: 3px solid #9bbc0f !important;
          border-radius: 0px !important;
          box-shadow: 5px 5px 0 #071d07 !important;
        }
        .surface-composer-card:focus-within {
          border-color: #d6f75e !important;
          box-shadow: 5px 5px 0 #071d07, 0 0 0 2px #306230 !important;
        }
        [data-testid="user-message-bubble"],
        .agy-user-bubble {
          background: #306230 !important;
          backdrop-filter: none !important;
          border: 2px solid #9bbc0f !important;
          border-radius: 0px !important;
          color: #d8f864 !important;
          box-shadow: 4px 4px 0 #071d07 !important;
        }
        .artifact-card,
        [data-testid="step-plan"],
        [data-testid="changed-files-card"] > div,
        [data-testid="changed-files-card-header"] {
          background: #1e4d1e !important;
          backdrop-filter: none !important;
          border: 2px solid #8bac0f !important;
          border-radius: 0px !important;
          box-shadow: 4px 4px 0 #071d07 !important;
        }
        ${readingOn ? `
        [data-testid="planner-response-text"],
        [data-testid="agent-response"] > div:has(> .prose, > .markdown-body) {
          background: rgba(17, 56, 17, 0.92) !important;
          backdrop-filter: none !important;
          border: 2px solid #8bac0f !important;
          border-radius: 0px !important;
          padding: 12px 16px !important;
          box-shadow: 4px 4px 0 #071d07 !important;
        }
        ` : ''}
        [data-testid="planner-response-text"] :is(h1, h2, h3) {
          color: #d6f75e !important;
          letter-spacing: 0.03em !important;
        }
        [data-testid="planner-response-text"] pre {
          background: #0b2b0b !important;
          border: 2px solid #638a24 !important;
          border-radius: 0px !important;
          box-shadow: inset 2px 2px 0 #061806 !important;
        }
        [data-testid="planner-response-text"] .agy-md-table {
          background: #143d14 !important;
          border-color: #8bac0f !important;
          border-radius: 0px !important;
        }
        [data-testid="planner-response-text"] table.md-table-el thead th {
          background: #306230 !important;
          color: #d8f864 !important;
        }
        [data-testid="tool-group-collapsible"],
        [data-testid="worked-for-collapsible"] {
          color: #d4f758 !important;
        }
        [data-testid="title-menu-bar"] .border-menu-border,
        [role="menu"],
        [role="dialog"]:not(.agy-office-preview-host) {
          background: #184418 !important;
          backdrop-filter: none !important;
          border: 2px solid #9bbc0f !important;
          border-radius: 0px !important;
          box-shadow: 5px 5px 0 #071d07 !important;
        }
      `);
    }

    // 6. Theme-Matched Typography (Zero app.asar patch, KaTeX & icon-font safe)
    if (activeFont.active) {
      cssParts.push(`
        :root, html, body {
          --font-sans: ${activeFont.body} !important;
          --default-font-family: ${activeFont.body} !important;
          --sdk-font-family: ${activeFont.body} !important;
          --font-mono: ${activeFont.mono} !important;
          --default-mono-font-family: ${activeFont.mono} !important;
          --sdk-font-family-mono: ${activeFont.mono} !important;
          font-family: ${activeFont.body} !important;
        }
        body, button, input, textarea, select, [contenteditable="true"],
        [data-testid="conversation-view"], [data-testid="planner-response-text"],
        [data-testid="user-message-bubble"], .agy-user-bubble,
        [data-testid="sidebar-split"], [data-testid="title-menu-bar"],
        [role="menu"], [role="dialog"]:not(.agy-office-preview-host) {
          font-family: ${activeFont.body} !important;
        }
        [data-testid="planner-response-text"] :is(h1, h2, h3),
        .home-greeting-title,
        [data-testid="planner-response-text"] table.md-table-el thead th {
          font-family: ${activeFont.display} !important;
        }
        code, pre, pre code, kbd, samp, .font-mono,
        [data-testid="planner-response-text"] code,
        [data-testid="planner-response-text"] pre {
          font-family: ${activeFont.mono} !important;
        }
        /* Keep KaTeX math & icon fonts intact */
        .katex, .katex * { font-family: KaTeX_Main, "Times New Roman", serif; }
        .codicon { font-family: codicon !important; }
        .material-symbols-outlined { font-family: "Material Symbols Outlined" !important; }
        ${activeFont.extraCss || ''}
      `);
    }

    wpStyle.textContent = cssParts.join('\n');
  };

  // ---------------- Module 2: Auto Chinese Localization ----------------
  const compiledPatterns = zhPatterns.map(([p, r]) => [new RegExp(p), r]);
  const compiledAttrPatterns = (Array.isArray(zhAttrPatterns) ? zhAttrPatterns : []).map(([p, r]) => [new RegExp(p), r]);
  const zhExactLower = new Map();
  for (const [k, v] of Object.entries(zhExact || {})) {
    const lk = k.toLowerCase();
    if (!zhExactLower.has(lk)) zhExactLower.set(lk, v);
  }
  const origTextMap = new WeakMap();
  const origAttrMap = new WeakMap();
  const agyOwnUiSel = '#agy-beautify-model-host, #agy-beautify-studio-host, #agy-beautify-capsule-host, #agy-beautify-dsh-host, #agy-beautify-dsh-drawer-host, #agy-beautify-menu-host, #agy-beautify-toast-host, #agy-beautify-monitor-nav, #agy-beautify-monitor-overlay, #agy-beautify-sidebar-dock, .agy-office-preview-host, .agy-thought-stream-host, #agy-beautify-wizard-host, #agy-beautify-notun-notice';
  // Text walker skips user content, code/file viewers, editors, project folder names, and inputs
  const i18nTextSkipSelector = `style, script, noscript, [data-testid="planner-response-text"], [data-testid="user-message-content"], [data-testid="project-header"], [data-testid="artifact-row"], .file-viewer-root, .monaco-editor, .cm-editor, .xterm, code, pre, textarea, input, [contenteditable="true"], ${agyOwnUiSel}`;
  // Attribute walker must NOT skip input/textarea/[contenteditable="true"] so placeholders & aria-labels translate!
  const i18nAttrSkipSelector = `style, script, noscript, [data-testid="planner-response-text"], [data-testid="user-message-content"], [data-testid="artifact-row"], code, pre, ${agyOwnUiSel}`;

  const translateStr = (raw, isAttr = false) => {
    if (typeof raw !== 'string') return null;
    const trimmed = raw.trim();
    if (!trimmed || trimmed.length > 360) return null;
    if (Object.prototype.hasOwnProperty.call(zhExact, trimmed)) {
      return raw.replace(trimmed, zhExact[trimmed]);
    }
    if (trimmed.length >= 3) {
      const ci = zhExactLower.get(trimmed.toLowerCase());
      if (ci) return raw.replace(trimmed, ci);
    }
    for (const [re, rep] of compiledPatterns) {
      if (re.test(trimmed)) return raw.replace(trimmed, trimmed.replace(re, rep));
    }
    if (isAttr) {
      for (const [re, rep] of compiledAttrPatterns) {
        if (re.test(trimmed)) return raw.replace(trimmed, trimmed.replace(re, rep));
      }
    }
    return null;
  };

  const runLocalization = (root = document.body) => {
    if (!root || isFreshHold() || settings.autoChinese === false) return;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      const parent = node.parentElement;
      if (!parent || parent.closest(i18nTextSkipSelector)) continue;
      // Protect code lines inside File Viewer while still translating its header chrome
      if (parent.closest('[aria-label="File Viewer"], [aria-label="文件查看器"]') && !parent.closest('[aria-label="File Viewer header"], [aria-label="文件查看器顶栏"]')) continue;
      const cur = node.nodeValue || '';
      const translated = translateStr(cur, false);
      if (translated && translated !== cur) {
        if (!origTextMap.has(node)) origTextMap.set(node, cur);
        node.nodeValue = translated;
      }
    }
    for (const el of root.querySelectorAll?.('[aria-label], [placeholder], [data-placeholder], [title], [data-tooltip-content]') || []) {
      if (el.closest(i18nAttrSkipSelector)) continue;
      for (const attr of ['aria-label', 'placeholder', 'data-placeholder', 'title', 'data-tooltip-content']) {
        const val = el.getAttribute(attr);
        if (!val) continue;
        const t = translateStr(val, true);
        if (t && t !== val) {
          let rec = origAttrMap.get(el);
          if (!rec) { rec = {}; origAttrMap.set(el, rec); }
          if (!(attr in rec)) rec[attr] = val;
          el.setAttribute(attr, t);
        }
      }
    }
  };

  const restoreLocalization = () => {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      if (origTextMap.has(node)) {
        node.nodeValue = origTextMap.get(node);
        origTextMap.delete(node);
      }
    }
    for (const el of document.querySelectorAll('[aria-label], [placeholder], [data-placeholder], [title], [data-tooltip-content]')) {
      const rec = origAttrMap.get(el);
      if (!rec) continue;
      for (const [k, v] of Object.entries(rec)) el.setAttribute(k, v);
      origAttrMap.delete(el);
    }
  };

  let i18nRaf = 0;
  const i18nObserver = new MutationObserver(() => {
    if (disposed || i18nRaf) return;
    i18nRaf = requestAnimationFrame(() => {
      i18nRaf = 0;
      if (disposed) return;
      if (settings.autoChinese !== false) runLocalization(document.body);
      if (typeof syncOfficePreviews === 'function') syncOfficePreviews();
      if (typeof syncLiveThoughtChain === 'function') syncLiveThoughtChain();
    });
  });
  i18nObserver.observe(document.body, { childList: true, subtree: true, characterData: true });

  // ---------------- Module 1: Gemini Starlight Liquid Glass Model & Effort Picker ----------------
  const TIER_ORDER = ['off', 'minimal', 'low', 'medium', 'high', 'extra', 'extra high', 'xhigh', 'max', 'ultra'];
  const TIER_RE = /^(.*?)\s*\((off|minimal|low|medium|high|extra\s+high|extra|xhigh|max|ultra)(?:\s+thinking)?\)$/i;
  const BARE_TIER_RE = /^(.*?)\s+(off|minimal|low|medium|high|extra\s+high|extra|xhigh|max|ultra)\s*$/i;
  const MODEL_ID_TIER_RE = /-(off|minimal|low|medium|high|xhigh|max|ultra)$/i;

  const formatTierDisplay = tier => {
    const k = String(tier || '').toLowerCase().trim();
    if (k === 'xhigh' || k === 'extra' || k === 'extra high') return 'XHigh';
    if (k === 'max') return 'Max';
    if (k === 'ultra') return 'Ultra';
    if (k === 'high') return 'High';
    if (k === 'medium') return 'Medium';
    if (k === 'low') return 'Low';
    if (k === 'minimal') return 'Minimal';
    if (k === 'off') return 'Off';
    return tier ? tier.charAt(0).toUpperCase() + tier.slice(1) : 'Standard';
  };

  const tierRank = tier => {
    const idx = TIER_ORDER.indexOf(String(tier || '').toLowerCase().trim());
    return idx === -1 ? 50 : idx;
  };

  const modelAccentColor = name => {
    const n = String(name || '').toLowerCase();
    if (n.includes('neon')) return '#818cf8';
    if (n.includes('hydrogen')) return '#38bdf8';
    if (n.includes('argon')) return '#2dd4bf';
    if (n.includes('carbon')) return '#34d399';
    if (n.includes('claude')) return '#fb923c';
    return '#60a5fa';
  };

  const readPickerState = trigger => {
    if (!trigger) return null;
    const key = Object.keys(trigger).find(k => k.startsWith('__reactFiber$'));
    let fiber = key && trigger[key];
    if (!fiber) return null;
    if (fiber.alternate) {
      let root = fiber;
      while (root.return) root = root.return;
      if (root.stateNode?.current && root !== root.stateNode.current) fiber = fiber.alternate;
    }

    let selector = null;
    let legacyProvider = null;
    let conversationId = '';
    let plannerPreference;
    for (let node = fiber; node; node = node.return) {
      const props = node.memoizedProps;
      if (!props || typeof props !== 'object') continue;
      if (!conversationId && 'conversationId' in props && typeof props.conversationId === 'string') {
        conversationId = props.conversationId;
      }
      const cand = props.value && typeof props.value === 'object' ? props.value : props;
      if (!selector && typeof cand.setSelectedModel === 'function' && cand.selectedModel && Array.isArray(cand.modelOptions)) {
        selector = cand;
      }
      if (selector?.orchestratorPick && plannerPreference === undefined && typeof props.value?.getState === 'function') {
        plannerPreference = props.value.getState()?.getPrefValue?.('orchestratorModel');
      }
      if (!legacyProvider && typeof props.value?.getModelConfigForConversation === 'function' && typeof props.value?.setModelConfigByLabelForConversation === 'function') {
        legacyProvider = props.value;
      }
    }

    const usable = list => {
      const map = new Map();
      for (const opt of list || []) {
        if (!opt || opt.disabled || opt.isDisabled || opt.isAvailable === false || opt.isHidden) continue;
        if (typeof opt.label !== 'string' || !opt.label.trim()) continue;
        if (!map.has(opt.label)) map.set(opt.label, opt);
      }
      return map;
    };

    const buildFamilies = (byLabel, skipOrchestrator) => {
      const isOrch = opt => /^(gemini-pro-coordinator|gemini-pro-orchestrator(?:-.+)?)$/.test(opt?.modelId || '');
      const famMap = new Map();
      for (const [label, opt] of byLabel) {
        if (skipOrchestrator && isOrch(opt)) continue;
        const mParen = TIER_RE.exec(label);
        const mId = MODEL_ID_TIER_RE.exec(String(opt?.modelId || ''));
        const mBare = !mParen ? BARE_TIER_RE.exec(label) : null;
        const famName = mParen
          ? mParen[1].trim()
          : (mBare && (mId || byLabel.has(`${mBare[1].trim()} (High)`) || byLabel.has(`${mBare[1].trim()} (Medium)`)) ? mBare[1].trim() : (mBare && mId ? mBare[1].trim() : label));
        const tier = mParen ? mParen[2].trim() : (mId ? mId[1].trim() : (mBare ? mBare[2].trim() : null));
        if (!famMap.has(famName)) famMap.set(famName, { name: famName, tiers: [] });
        famMap.get(famName).tiers.push({ label, tier, opt });
      }
      for (const fam of famMap.values()) {
        fam.tiers.sort((a, b) => tierRank(a.tier) - tierRank(b.tier));
      }
      return [...famMap.values()];
    };

    if (selector) {
      const byLabel = usable(selector.modelOptions);
      let selected = selector.selectedModel?.label || '';
      if (!byLabel.has(selected)) return null;
      const selectedOpt = byLabel.get(selected);
      const isOrch = opt => /^(gemini-pro-coordinator|gemini-pro-orchestrator(?:-.+)?)$/.test(opt?.modelId || '');
      const orchRoot = [...byLabel.values()].find(opt => isOrch(opt));
      const pick = selector.orchestratorPick;
      const plannerOpts = Array.isArray(selector.orchestratorPlanners) ? usable(selector.orchestratorPlanners) : new Map();

      let orchestrator = null;
      if (orchRoot && typeof pick?.select === 'function' && plannerOpts.size && !selector.bestOfNConfig?.isBestOfNEnabled) {
        const defaultPlanner = [...plannerOpts.values()].find(o => o.value === plannerPreference)
          ?? plannerOpts.get(selector.orchestratorDefaultPlanner?.label);
        const currentPlanner = [...plannerOpts.values()].find(o => o.value === pick.model) ?? defaultPlanner;
        const active = isOrch(selectedOpt);
        const plannerByLabel = new Map();
        for (const o of plannerOpts.values()) plannerByLabel.set(o.label, o);
        if (active && currentPlanner) selected = currentPlanner.label;
        orchestrator = {
          active,
          supported: true,
          canToggleFor(label) { return plannerByLabel.has(label); },
          toggle(currentLabel) {
            if (active) {
              const standalone = byLabel.get(currentLabel);
              if (standalone) return selector.setSelectedModel(standalone);
            } else {
              const targetPlanner = plannerByLabel.get(currentLabel) || currentPlanner || defaultPlanner;
              if (targetPlanner) {
                pick.select(targetPlanner.value === defaultPlanner?.value ? 0 : targetPlanner.value);
                return selector.setSelectedModel(orchRoot);
              }
            }
          },
          choosePlanner(label) {
            const p = plannerByLabel.get(label);
            if (p) {
              pick.select(p.value === defaultPlanner?.value ? 0 : p.value);
              return selector.setSelectedModel(orchRoot);
            }
          },
        };
      }

      const families = buildFamilies(byLabel, Boolean(orchestrator));
      return {
        families,
        selected,
        orchestrator,
        choose(label) {
          if (orchestrator?.active && orchestrator.canToggleFor(label)) return orchestrator.choosePlanner(label);
          const opt = byLabel.get(label);
          if (opt) return selector.setSelectedModel(opt);
        },
      };
    }

    if (legacyProvider && conversationId) {
      const byLabel = usable(legacyProvider.visibleModelConfigs);
      const selected = legacyProvider.getModelConfigForConversation(conversationId)?.label || '';
      if (!byLabel.has(selected)) return null;
      return {
        families: buildFamilies(byLabel, false),
        selected,
        orchestrator: null,
        choose(label) { return legacyProvider.setModelConfigByLabelForConversation(label, conversationId, false); },
      };
    }
    return null;
  };

  let modelPopoverHost = null;
  let allowNativeModelMenuUntil = 0;
  let suppressTriggerClickUntil = 0;
  let activeModelReposition = null;
  let popoverResizeObserver = null;
  let popoverResizeRaf = 0;

  const collectChatPopoverGeometry = (anchorEl, explicitInputBox = null) => {
    const ibEl = explicitInputBox || anchorEl?.closest?.('[data-testid="agent-input-box"]') || findMainComposerBox();
    const chatEl = anchorEl?.closest?.('[data-testid="conversation-view"], [data-main-content-body]')
      || ibEl?.closest?.('[data-testid="conversation-view"], [data-main-content-body]')
      || document.querySelector('[data-testid="conversation-view"]')
      || document.querySelector('[data-main-content-body]');
    const anchorRect = anchorEl?.getBoundingClientRect?.() || null;
    const inputBoxRect = ibEl?.getBoundingClientRect?.() || null;
    const chatPaneRect = chatEl?.getBoundingClientRect?.() || null;
    const rightPaneLefts = [];
    for (const el of document.querySelectorAll('.browser-hole-opaque, [data-side-panel-body], [data-side-panel-strip], [data-testid="aux-pane-split"]')) {
      if ((ibEl && el.contains(ibEl)) || (anchorEl && el.contains(anchorEl))) continue;
      const r = el.getBoundingClientRect();
      if (r.width > 40 && r.height > 40 && r.left > 120) rightPaneLefts.push(r.left);
    }
    return { anchorRect, inputBoxRect, chatPaneRect, rightPaneLefts, chatEl, ibEl };
  };

  const applyBoundedPopoverPosition = (box, {
    anchorEl = null,
    inputBoxEl = null,
    preferredWidth = 360,
    align = 'left-offset',
    pad = 12,
    minWidth = 240,
    narrowAttr = false,
  } = {}) => {
    if (!box) return null;
    const geo = collectChatPopoverGeometry(anchorEl, inputBoxEl);
    const layout1 = computeChatPopoverLayoutFn({
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      anchorRect: geo.anchorRect,
      inputBoxRect: geo.inputBoxRect,
      chatPaneRect: geo.chatPaneRect,
      rightPaneLefts: geo.rightPaneLefts,
      preferredWidth,
      measuredWidth: preferredWidth,
      measuredHeight: 320,
      align,
      pad,
      minWidth,
    });
    box.style.maxWidth = `${layout1.maxWidth}px`;
    if (narrowAttr) box.toggleAttribute('data-narrow', Boolean(layout1.isNarrow));
    const br = box.getBoundingClientRect();
    const layout2 = computeChatPopoverLayoutFn({
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      anchorRect: geo.anchorRect,
      inputBoxRect: geo.inputBoxRect,
      chatPaneRect: geo.chatPaneRect,
      rightPaneLefts: geo.rightPaneLefts,
      preferredWidth,
      measuredWidth: br.width || preferredWidth,
      measuredHeight: br.height || 260,
      align,
      pad,
      minWidth,
    });
    box.style.left = `${layout2.left}px`;
    box.style.top = `${layout2.top}px`;
    return layout2;
  };

  const repositionOpenPopovers = () => {
    if (dshDrawerHost) repositionDshDrawer();
    if (studioPopoverHost) repositionStudio();
    if (modelPopoverHost && activeModelReposition) activeModelReposition();
  };

  const detachPopoverResizeObserver = () => {
    if (popoverResizeRaf) { cancelAnimationFrame(popoverResizeRaf); popoverResizeRaf = 0; }
    if (popoverResizeObserver) {
      popoverResizeObserver.disconnect();
      popoverResizeObserver = null;
    }
  };

  const attachPopoverResizeObserver = () => {
    if (disposed || typeof ResizeObserver !== 'function') return;
    detachPopoverResizeObserver();
    popoverResizeObserver = new ResizeObserver(() => {
      if (popoverResizeRaf) return;
      popoverResizeRaf = requestAnimationFrame(() => {
        popoverResizeRaf = 0;
        if (!disposed) repositionOpenPopovers();
      });
    });
    const geo = collectChatPopoverGeometry(dshPillHost || capsuleHost);
    for (const target of [
      geo.chatEl,
      geo.ibEl,
      document.body,
      document.querySelector('[data-side-panel-body]'),
      document.querySelector('.browser-hole-opaque'),
    ]) {
      if (target) try { popoverResizeObserver.observe(target); } catch {}
    }
  };

  const syncPopoverFlag = () => {
    if (modelPopoverHost || studioPopoverHost || dshDrawerHost) {
      document.documentElement.setAttribute('data-agy-beautify-popover-open', '1');
      attachPopoverResizeObserver();
    } else {
      document.documentElement.removeAttribute('data-agy-beautify-popover-open');
      detachPopoverResizeObserver();
    }
  };

  const closeModelPopover = () => {
    if (modelPopoverHost) {
      modelPopoverHost.remove();
      modelPopoverHost = null;
    }
    activeModelReposition = null;
    document.removeEventListener('pointerdown', onModelOutsideDown, true);
    document.removeEventListener('keydown', onModelKeyDown, true);
    syncPopoverFlag();
  };
  const onModelOutsideDown = ev => {
    if (!modelPopoverHost) return;
    if (ev.target === modelPopoverHost || modelPopoverHost.contains(ev.target)) return;
    if (ev.target instanceof Element && ev.target.closest('button[data-testid="model-selector-trigger"]')) return;
    closeModelPopover();
  };
  const onModelKeyDown = ev => {
    if (ev.key === 'Escape') closeModelPopover();
  };

  const openGeminiModelPopover = trigger => {
    if (modelPopoverHost) {
      closeModelPopover();
      return;
    }
    closeStudioPopover();
    if (trigger.getAttribute('aria-expanded') === 'true') {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    }
    const state = readPickerState(trigger);
    if (!state || !state.families.length) return;

    const findCurrent = () => {
      for (const fam of state.families) {
        const idx = fam.tiers.findIndex(t => t.label === state.selected);
        if (idx !== -1) return { fam, idx };
      }
      return { fam: state.families[0], idx: 0 };
    };

    let { fam: activeFam, idx: activeIdx } = findCurrent();
    let listOpen = false;
    let previewIdx = activeIdx;

    modelPopoverHost = document.createElement('div');
    modelPopoverHost.id = 'agy-beautify-model-host';
    modelPopoverHost.style.cssText = 'position:fixed;inset:0;z-index:2147483646;pointer-events:none;';
    const shadow = modelPopoverHost.attachShadow({ mode: 'open' });
    const dark = isDarkTheme();
    const isLiquid = (settings.glassStyle || 'liquid') === 'liquid';

    const style = document.createElement('style');
    style.textContent = `
      * { box-sizing: border-box; }
      @keyframes starDrift {
        0% { background-position: 0 0, 12px 4px, 24px -4px, 6px 8px, 18px -2px, 0% 50%; }
        50% { background-position: 22px -3px, 34px 7px, 10px 5px, 28px -3px, 36px 4px, 100% 50%; }
        100% { background-position: 44px 0, 56px 4px, 24px -4px, 50px 8px, 58px -2px, 0% 50%; }
      }
      @keyframes cardIn {
        from { opacity: 0; transform: translateY(6px) scale(0.97); }
        to { opacity: 1; transform: translateY(0) scale(1); }
      }
      .card {
        position: fixed;
        width: 262px;
        max-width: calc(100vw - 20px);
        pointer-events: auto;
        border-radius: 19px;
        padding: 11px 13px 11px;
        font-family: system-ui, -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif;
        background: ${dark
          ? (isLiquid ? 'linear-gradient(145deg, rgba(28,34,56,0.78), rgba(16,20,36,0.68))' : 'rgba(20, 23, 36, 0.92)')
          : (isLiquid ? 'linear-gradient(145deg, rgba(255,255,255,0.82), rgba(244,248,255,0.68))' : 'rgba(248, 250, 255, 0.94)')};
        border: 1px solid ${dark
          ? (isLiquid ? 'rgba(255,255,255,0.18)' : 'rgba(139,92,246,0.26)')
          : (isLiquid ? 'rgba(255,255,255,0.88)' : 'rgba(99,102,241,0.18)')};
        box-shadow: ${dark
          ? '0 20px 48px rgba(0,0,0,0.52), inset 0 1px 0 rgba(255,255,255,0.22), inset 0 -1px 2px rgba(129,140,248,0.18)'
          : '0 16px 38px rgba(15,23,42,0.15), inset 0 1.5px 1px rgba(255,255,255,0.96), inset 0 -1px 2px rgba(99,102,241,0.12)'};
        backdrop-filter: blur(26px) saturate(195%);
        color: ${dark ? '#f8fafc' : '#0f172a'};
        animation: cardIn 140ms cubic-bezier(.16,1,.3,1);
        user-select: none;
      }
      .top-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
        margin-bottom: 9px;
      }
      .icon-btn {
        position: relative;
        width: 28px;
        height: 28px;
        border-radius: 9px;
        border: 1px solid ${dark ? 'rgba(255,255,255,0.08)' : 'rgba(255,255,255,0.65)'};
        background: ${dark ? 'rgba(255,255,255,0.07)' : 'rgba(15,23,42,0.045)'};
        color: ${dark ? '#cbd5e1' : '#475569'};
        display: grid;
        place-items: center;
        cursor: pointer;
        transition: all .16s ease;
        flex-shrink: 0;
        padding: 0;
      }
      .icon-btn:hover {
        background: ${dark ? 'rgba(99,102,241,0.24)' : 'rgba(79,70,229,0.11)'};
        color: ${dark ? '#e0e7ff' : '#4338ca'};
      }
      .icon-btn.active {
        background: linear-gradient(135deg, rgba(59,130,246,0.25), rgba(124,58,237,0.32));
        border-color: rgba(129,140,248,0.52);
        color: ${dark ? '#c4b5fd' : '#6d28d9'};
        box-shadow: 0 0 10px rgba(124,58,237,0.28);
      }
      .icon-btn.disabled { opacity: 0.36; cursor: default; }
      .bolt-tip {
        position: absolute;
        left: -4px;
        bottom: calc(100% + 8px);
        padding: 5px 9px;
        border-radius: 10px;
        background: ${dark ? 'rgba(20,25,42,0.94)' : 'rgba(255,255,255,0.95)'};
        border: 1px solid ${dark ? 'rgba(255,255,255,0.16)' : 'rgba(15,23,42,0.09)'};
        box-shadow: 0 8px 20px rgba(0,0,0,0.18);
        backdrop-filter: blur(16px);
        color: ${dark ? '#f1f5f9' : '#1e293b'};
        font-size: 11px;
        line-height: 1.35;
        white-space: nowrap;
        pointer-events: none;
        opacity: 0;
        transform: translateY(3px);
        transition: opacity .14s ease, transform .14s ease;
      }
      .bolt-tip b { display: block; font-weight: 600; color: ${dark ? '#a5b4fc' : '#4f46e5'}; }
      .icon-btn:hover .bolt-tip { opacity: 1; transform: translateY(0); }
      .center-btn {
        flex: 1;
        min-width: 0;
        border: 0;
        background: transparent;
        cursor: pointer;
        text-align: center;
        padding: 2px 4px;
        border-radius: 8px;
        transition: background .14s ease;
      }
      .center-btn:hover { background: ${dark ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.04)'}; }
      .tier-title {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 3px;
        font-size: 14px;
        font-weight: 700;
        letter-spacing: -0.01em;
        line-height: 1.2;
        background: linear-gradient(90deg, ${dark ? '#60a5fa, #a78bfa, #38bdf8' : '#2563eb, #7c3aed, #0284c7'});
        -webkit-background-clip: text;
        -webkit-text-fill-color: transparent;
      }
      .model-sub {
        font-size: 11px;
        line-height: 1.25;
        color: ${dark ? '#94a3b8' : '#64748b'};
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        margin-top: 1px;
      }
      .slider-shell {
        position: relative;
        height: 20px;
        border-radius: 999px;
        background: ${dark ? 'rgba(15, 23, 42, 0.72)' : 'rgba(15, 23, 42, 0.085)'};
        box-shadow: inset 0 1px 2px ${dark ? 'rgba(0,0,0,0.45)' : 'rgba(15,23,42,0.1)'};
        cursor: pointer;
        touch-action: none;
        overflow: hidden;
      }
      .slider-fill {
        position: absolute;
        left: 0;
        top: 0;
        bottom: 0;
        border-radius: 999px;
        background-image:
          radial-gradient(circle at 14% 34%, rgba(255,255,255,0.95) 0 0.85px, transparent 1.3px),
          radial-gradient(circle at 32% 72%, rgba(224,242,254,0.88) 0 0.75px, transparent 1.2px),
          radial-gradient(circle at 54% 28%, rgba(255,255,255,0.92) 0 0.95px, transparent 1.4px),
          radial-gradient(circle at 71% 68%, rgba(196,181,253,0.9) 0 0.8px, transparent 1.25px),
          radial-gradient(circle at 86% 38%, rgba(255,255,255,0.95) 0 0.85px, transparent 1.3px),
          linear-gradient(90deg, #2563eb 0%, #4f46e5 38%, #7c3aed 76%, #2563eb 100%);
        background-size: 44px 20px, 58px 20px, 50px 20px, 66px 20px, 40px 20px, 200% 100%;
        animation: starDrift 8s linear infinite;
        transition: width 100ms cubic-bezier(.22,1,.36,1);
        box-shadow: inset 0 1px 0 rgba(255,255,255,0.32), 0 0 12px rgba(99, 102, 241, 0.34);
      }
      .slider-ticks { position: absolute; inset: 0; pointer-events: none; }
      .tick {
        position: absolute;
        top: 50%;
        width: 3px;
        height: 3px;
        border-radius: 50%;
        transform: translate(-50%, -50%);
        background: ${dark ? 'rgba(255,255,255,0.34)' : 'rgba(255,255,255,0.52)'};
      }
      .slider-thumb {
        position: absolute;
        top: 50%;
        width: 16px;
        height: 16px;
        border-radius: 50%;
        background: #ffffff;
        box-shadow: 0 1px 4px rgba(15,23,42,0.28), 0 0 0 0.5px rgba(15,23,42,0.08);
        transform: translate(-50%, -50%);
        transition: left 100ms cubic-bezier(.22,1,.36,1), transform 120ms ease;
        pointer-events: none;
      }
      .slider-shell:hover .slider-thumb { transform: translate(-50%, -50%) scale(1.07); }
      .tier-labels {
        display: flex;
        justify-content: space-between;
        margin-top: 5px;
        padding: 0 2px;
      }
      .tier-lbl {
        border: 0;
        background: transparent;
        padding: 1px 3px;
        border-radius: 5px;
        font-family: inherit;
        font-size: 10px;
        color: ${dark ? '#94a3b8' : '#64748b'};
        cursor: pointer;
        transition: color .14s ease, background .14s ease;
      }
      .tier-lbl:hover {
        color: ${dark ? '#e2e8f0' : '#1e293b'};
        background: ${dark ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.05)'};
      }
      .tier-lbl.on {
        color: ${dark ? '#93c5fd' : '#4f46e5'};
        font-weight: 600;
      }
      .family-list {
        margin-top: 8px;
        padding-top: 7px;
        border-top: 1px solid ${dark ? 'rgba(255,255,255,0.11)' : 'rgba(15,23,42,0.08)'};
        max-height: 204px;
        overflow-y: auto;
        display: flex;
        flex-direction: column;
        gap: 2px;
      }
      .fam-item {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
        width: 100%;
        border: 0;
        background: transparent;
        color: inherit;
        border-radius: 8px;
        padding: 5px 7px;
        font-size: 12px;
        cursor: pointer;
        text-align: left;
      }
      .fam-item:hover { background: ${dark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.05)'}; }
      .fam-item.active {
        background: ${dark ? 'rgba(79,70,229,0.26)' : 'rgba(79,70,229,0.11)'};
        font-weight: 600;
      }
      .fam-left { display: flex; align-items: center; gap: 7px; min-width: 0; }
      .fam-dot { width: 7px; height: 7px; border-radius: 50%; flex-shrink: 0; }
      .fam-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .fam-count { font-size: 10px; color: ${dark ? '#94a3b8' : '#64748b'}; flex-shrink: 0; }
      .native-link {
        margin-top: 4px;
        padding: 5px 7px;
        border: 0;
        border-top: 1px solid ${dark ? 'rgba(255,255,255,0.09)' : 'rgba(15,23,42,0.06)'};
        background: transparent;
        color: ${dark ? '#94a3b8' : '#64748b'};
        font-size: 10.5px;
        cursor: pointer;
        text-align: center;
        width: 100%;
      }
      .native-link:hover { color: ${dark ? '#e2e8f0' : '#0f172a'}; }
    `;

    const card = document.createElement('div');
    card.className = 'card';

    const applySliderPosition = (fillEl, thumbEl, ratio) => {
      const r = Math.max(0, Math.min(1, ratio));
      fillEl.style.width = `calc(20px + (100% - 20px) * ${r})`;
      thumbEl.style.left = `calc(10px + (100% - 20px) * ${r})`;
    };

    const renderCard = () => {
      card.innerHTML = '';
      const tiers = activeFam.tiers;
      const curTier = tiers[previewIdx] || tiers[0];
      const count = tiers.length;
      const ratio = count <= 1 ? 1 : previewIdx / (count - 1);
      const orch = state.orchestrator;
      const orchSupported = Boolean(orch?.supported && orch.canToggleFor(curTier.label));
      const orchActive = Boolean(orch?.active);

      const topRow = document.createElement('div');
      topRow.className = 'top-row';

      const boltBtn = document.createElement('button');
      boltBtn.type = 'button';
      boltBtn.className = 'icon-btn' + (orchActive ? ' active' : '') + (!orchSupported && !orchActive ? ' disabled' : '');
      boltBtn.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M13 2L4.5 13.5h6.5L10 22l9.5-12h-6.5L13 2z"/></svg>`;
      const tip = document.createElement('div');
      tip.className = 'bolt-tip';
      tip.innerHTML = orchActive
        ? '<b>2x Orchestrator</b>常规步骤提速中'
        : orchSupported
          ? '<b>2x speed</b>开启 Orchestrator 提速'
          : '<b>Gemini Starlight</b>当前模型直连运行';
      boltBtn.appendChild(tip);
      boltBtn.onclick = () => {
        if (!orchSupported && !orchActive) return;
        orch.toggle(curTier.label);
        closeModelPopover();
        showToast(orchActive ? '已关闭 Orchestrator 加速模式' : '已开启 Orchestrator 加速模式');
      };

      const centerBtn = document.createElement('button');
      centerBtn.type = 'button';
      centerBtn.className = 'center-btn';
      centerBtn.title = '点击展开全部模型列表';
      const tierTitle = document.createElement('div');
      tierTitle.className = 'tier-title';
      tierTitle.textContent = `${formatTierDisplay(curTier.tier)} ${listOpen ? '▾' : '›'}`;
      const modelSub = document.createElement('div');
      modelSub.className = 'model-sub';
      modelSub.textContent = (orchActive ? '⚡ ' : '') + activeFam.name;
      centerBtn.append(tierTitle, modelSub);
      centerBtn.onclick = () => {
        listOpen = !listOpen;
        renderCard();
        repositionCard();
      };

      const resetBtn = document.createElement('button');
      resetBtn.type = 'button';
      resetBtn.className = 'icon-btn';
      resetBtn.title = '重置思考强度为默认档位';
      resetBtn.innerHTML = `<svg width="13.5" height="13.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>`;
      resetBtn.onclick = () => {
        const defIdx = Math.max(0, tiers.findIndex(t => /^(high|medium)$/i.test(t.tier || '')));
        previewIdx = defIdx;
        activeIdx = defIdx;
        state.choose(tiers[defIdx].label);
        renderCard();
      };

      topRow.append(boltBtn, centerBtn, resetBtn);
      card.appendChild(topRow);

      const sliderShell = document.createElement('div');
      sliderShell.className = 'slider-shell';
      sliderShell.tabIndex = 0;

      const fill = document.createElement('div');
      fill.className = 'slider-fill';

      const ticks = document.createElement('div');
      ticks.className = 'slider-ticks';
      if (count > 1) {
        for (let i = 0; i < count; i++) {
          const dot = document.createElement('span');
          dot.className = 'tick';
          dot.style.left = `calc(10px + (100% - 20px) * ${i / (count - 1)})`;
          ticks.appendChild(dot);
        }
      }

      const thumb = document.createElement('div');
      thumb.className = 'slider-thumb';
      applySliderPosition(fill, thumb, ratio);
      sliderShell.append(fill, ticks, thumb);

      const idxFromClientX = clientX => {
        if (count <= 1) return 0;
        const rect = sliderShell.getBoundingClientRect();
        const norm = Math.max(0, Math.min(1, (clientX - rect.left - 10) / Math.max(1, rect.width - 20)));
        return Math.round(norm * (count - 1));
      };

      let dragging = false;
      const updatePreview = nextIdx => {
        if (nextIdx === previewIdx) return;
        previewIdx = nextIdx;
        applySliderPosition(fill, thumb, count <= 1 ? 1 : previewIdx / (count - 1));
        tierTitle.textContent = `${formatTierDisplay(tiers[previewIdx].tier)} ${listOpen ? '▾' : '›'}`;
      };
      sliderShell.onpointerdown = ev => {
        if (count <= 1) return;
        dragging = true;
        sliderShell.setPointerCapture(ev.pointerId);
        updatePreview(idxFromClientX(ev.clientX));
      };
      sliderShell.onpointermove = ev => {
        if (!dragging || count <= 1) return;
        updatePreview(idxFromClientX(ev.clientX));
      };
      sliderShell.onpointerup = ev => {
        if (!dragging) return;
        dragging = false;
        try { sliderShell.releasePointerCapture(ev.pointerId); } catch {}
        activeIdx = previewIdx;
        state.choose(tiers[activeIdx].label);
        renderCard();
      };
      sliderShell.onkeydown = ev => {
        if (count <= 1) return;
        if (ev.key === 'ArrowLeft' && previewIdx > 0) {
          ev.preventDefault();
          previewIdx--;
          activeIdx = previewIdx;
          state.choose(tiers[activeIdx].label);
          renderCard();
        } else if (ev.key === 'ArrowRight' && previewIdx < count - 1) {
          ev.preventDefault();
          previewIdx++;
          activeIdx = previewIdx;
          state.choose(tiers[activeIdx].label);
          renderCard();
        }
      };

      card.appendChild(sliderShell);

      if (count > 1) {
        const labelsRow = document.createElement('div');
        labelsRow.className = 'tier-labels';
        tiers.forEach((t, i) => {
          const sp = document.createElement('button');
          sp.type = 'button';
          sp.className = 'tier-lbl' + (i === previewIdx ? ' on' : '');
          sp.textContent = formatTierDisplay(t.tier);
          sp.onclick = () => {
            previewIdx = i;
            activeIdx = i;
            state.choose(tiers[i].label);
            renderCard();
          };
          labelsRow.appendChild(sp);
        });
        card.appendChild(labelsRow);
      }

      if (listOpen) {
        const list = document.createElement('div');
        list.className = 'family-list';
        for (const fam of state.families) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'fam-item' + (fam.name === activeFam.name ? ' active' : '');
          const left = document.createElement('span');
          left.className = 'fam-left';
          const dot = document.createElement('span');
          dot.className = 'fam-dot';
          dot.style.background = modelAccentColor(fam.name);
          const nm = document.createElement('span');
          nm.className = 'fam-name';
          nm.textContent = fam.name;
          left.append(dot, nm);
          const cnt = document.createElement('span');
          cnt.className = 'fam-count';
          cnt.textContent = fam.tiers.length > 1 ? `${fam.tiers.length} 档` : '单档';
          btn.append(left, cnt);
          btn.onclick = () => {
            const desiredTier = String(curTier.tier || '').toLowerCase();
            let nextIdx = fam.tiers.findIndex(t => String(t.tier || '').toLowerCase() === desiredTier);
            if (nextIdx === -1) nextIdx = Math.max(0, fam.tiers.findIndex(t => /high|medium/i.test(t.tier || '')));
            activeFam = fam;
            activeIdx = nextIdx;
            previewIdx = nextIdx;
            state.choose(fam.tiers[nextIdx].label);
            listOpen = false;
            renderCard();
            repositionCard();
          };
          list.appendChild(btn);
        }
        const nativeBtn = document.createElement('button');
        nativeBtn.type = 'button';
        nativeBtn.className = 'native-link';
        nativeBtn.textContent = '打开原生模型菜单 (或按住 Shift 点击)';
        nativeBtn.onclick = () => {
          closeModelPopover();
          allowNativeModelMenuUntil = Date.now() + 800;
          trigger.click();
        };
        list.appendChild(nativeBtn);
        card.appendChild(list);
      }
      localizeOwnRoot(shadow);
    };

    const repositionCard = () => {
      if (!modelPopoverHost || !card.isConnected) return;
      const inputBox = trigger.closest('[data-testid="agent-input-box"]') || findMainComposerBox();
      applyBoundedPopoverPosition(card, {
        anchorEl: trigger,
        inputBoxEl: inputBox,
        preferredWidth: 262,
        align: 'input-left',
        pad: 10,
        minWidth: 220,
      });
    };
    activeModelReposition = repositionCard;

    shadow.append(style, card);
    document.documentElement.appendChild(modelPopoverHost);
    syncPopoverFlag();
    renderCard();
    repositionCard();
    document.addEventListener('pointerdown', onModelOutsideDown, true);
    document.addEventListener('keydown', onModelKeyDown, true);
  };

  const findModelTrigger = ev => {
    if (disposed || isFreshHold() || settings.geminiModelPicker === false || ev.shiftKey) return null;
    if (Date.now() < allowNativeModelMenuUntil) return null;
    const target = ev.target instanceof Element ? ev.target : ev.target?.parentElement;
    const trigger = target?.closest?.('button[data-testid="model-selector-trigger"]');
    if (!trigger) return null;
    const state = readPickerState(trigger);
    return state && state.families.length ? trigger : null;
  };

  const stopEvent = ev => {
    ev.preventDefault();
    ev.stopImmediatePropagation();
    ev.stopPropagation();
  };

  const onModelTriggerPointerDown = ev => {
    if (ev.button !== 0) return;
    const trigger = findModelTrigger(ev);
    if (!trigger) return;
    stopEvent(ev);
    suppressTriggerClickUntil = Date.now() + 600;
    openGeminiModelPopover(trigger);
  };
  const onModelTriggerMouseGuard = ev => {
    if (ev.button !== 0) return;
    const trigger = findModelTrigger(ev);
    if (!trigger) return;
    stopEvent(ev);
  };
  const onModelTriggerClick = ev => {
    const trigger = findModelTrigger(ev);
    if (!trigger) return;
    stopEvent(ev);
    if (Date.now() > suppressTriggerClickUntil) openGeminiModelPopover(trigger);
  };
  const onModelTriggerKeyDown = ev => {
    if (!['Enter', ' ', 'ArrowDown', 'ArrowUp'].includes(ev.key)) return;
    const trigger = findModelTrigger(ev);
    if (!trigger) return;
    stopEvent(ev);
    openGeminiModelPopover(trigger);
  };
  window.addEventListener('pointerdown', onModelTriggerPointerDown, true);
  window.addEventListener('mousedown', onModelTriggerMouseGuard, true);
  window.addEventListener('mouseup', onModelTriggerMouseGuard, true);
  window.addEventListener('click', onModelTriggerClick, true);
  window.addEventListener('keydown', onModelTriggerKeyDown, true);

  // ---------------- Module 3 + Quick Beautify Control Center (Liquid Glass) ----------------
  const fmtTok = n => {
    const v = Number(n) || 0;
    if (v >= 1_000_000_000) return (v / 1_000_000_000).toFixed(2) + 'B';
    if (v >= 1_000_000) return (v / 1_000_000).toFixed(2) + 'M';
    if (v >= 1_000) return (v / 1_000).toFixed(v >= 100_000 ? 0 : 1) + 'K';
    return String(v);
  };
  const fmtUsd = v => {
    const n = Number(v) || 0;
    if (n >= 1000) return '$' + n.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
    if (n >= 0.01 || n === 0) return '$' + n.toFixed(2);
    return '$' + n.toFixed(4);
  };
  const fmtCny = v => '≈ ¥' + Math.round((Number(v) || 0) * 7.25).toLocaleString('en-US');
  const escHtml = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmtResetTime = (iso, compact = false) => {
    if (!iso) return '';
    const ts = Date.parse(iso);
    if (!Number.isFinite(ts)) return '';
    const diffMs = ts - Date.now();
    if (diffMs <= 60_000) return compact ? '即将' : '即将重置';
    const totalMin = Math.ceil(diffMs / 60_000);
    const days = Math.floor(totalMin / 1440);
    const hrs = Math.floor((totalMin % 1440) / 60);
    const mins = totalMin % 60;
    const d = new Date(ts);
    const hhmm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    const mmdd = `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    if (compact) {
      if (days > 0) return `${days}d${hrs}h`;
      if (hrs > 0) return mins > 0 ? `${hrs}h${String(mins).padStart(2, '0')}m` : `${hrs}h`;
      return `${mins}m`;
    }
    if (days > 0) return `${days}天${hrs}h 后 (${mmdd} ${hhmm})`;
    if (hrs > 0) return `${hrs}h${mins > 0 ? mins + 'm' : ''} 后 (${hhmm})`;
    return `${mins}m 后 (${hhmm})`;
  };
  const collectQuotaWindows = quotas => {
    const rows = [];
    for (const q of Array.isArray(quotas) ? quotas : []) {
      const ws = Array.isArray(q.windows) && q.windows.length
        ? q.windows
        : (typeof q.remainingFraction === 'number' ? [{ label: '', remainingFraction: q.remainingFraction, resetTime: q.resetTime || '' }] : []);
      const validWs = ws.filter(w => typeof w.remainingFraction === 'number');
      if (!validWs.length) continue;
      rows.push({
        name: q.name || 'Model Pool',
        windows: validWs.map(w => ({
          label: w.label || (w.window === '5h' ? '5 小时' : w.window === 'weekly' ? '周额度' : '配额'),
          window: w.window || '',
          pct: Math.max(0, Math.min(100, Math.round(w.remainingFraction * 100))),
          resetTime: w.resetTime || '',
        })),
      });
    }
    return rows;
  };
  const pickPrimaryReset = quotas => {
    const groups = collectQuotaWindows(quotas);
    const allWins = groups.flatMap(g => g.windows.map(w => ({ ...w, group: g.name, ts: Date.parse(w.resetTime || '') })));
    const active = allWins
      .filter(w => Number.isFinite(w.ts) && w.ts > Date.now())
      .sort((a, b) => a.ts - b.ts);
    return active[0] || null;
  };

  let studioPopoverHost = null;
  let studioActiveTab = 'beautify'; // 'beautify' | 'usage'
  let studioAnchorEl = null;

  const closeStudioPopover = () => {
    if (studioPopoverHost) {
      studioPopoverHost.remove();
      studioPopoverHost = null;
    }
    document.removeEventListener('pointerdown', onStudioOutsideDown, true);
    document.removeEventListener('keydown', onStudioKeyDown, true);
    syncPopoverFlag();
  };
  const onStudioOutsideDown = ev => {
    if (!studioPopoverHost) return;
    if (ev.target === studioPopoverHost || studioPopoverHost.contains(ev.target)) return;
    if (capsuleHost && (ev.target === capsuleHost || capsuleHost.contains(ev.target))) return;
    closeStudioPopover();
  };
  const onStudioKeyDown = ev => {
    if (ev.key === 'Escape') closeStudioPopover();
  };

  const wpSwatchStyle = wp => {
    if (wp.id === 'none') return 'background:linear-gradient(135deg,#e2e8f0,#f8fafc);color:#475569;';
    if (wp.id === 'liquid-prism-light') return 'background:linear-gradient(135deg,#dbeafe,#ede9fe,#cffafe);color:#1e3a8a;';
    if (wp.id === 'sakura-mist-light') return 'background:linear-gradient(135deg,#ffe4e6,#ffedd5,#dbeafe);color:#9f1239;';
    if (wp.id === 'deep-ocean-glass') return 'background:linear-gradient(135deg,#0c4a6e,#1e3a8a,#115e59);color:#e0f2fe;';
    if (wp.id === 'gemini-aurora') return 'background:linear-gradient(135deg,#1d4ed8,#7c3aed,#06b6d4);color:#fff;';
    if (wp.id === 'midnight-grid') return 'background:linear-gradient(135deg,#090d16,#1e293b);color:#7dd3fc;';
    return 'background:linear-gradient(135deg,#4f46e5,#0ea5e9);color:#fff;';
  };

  // ---------------- Module 7: Manual & Auto-Compact Context Engine ----------------
  let oneShotCompactPending = false;
  let oneShotCompactConvId = '';
  let autoCompactTimer = null;
  let autoCompactTimerKind = ''; // 'oneshot' | 'auto' | ''
  let compactSubmitting = false;
  const lastCompactByConv = new Map(); // convId -> { at, reqCount, completedCompactCount }

  const readComposerControl = () => {
    const ib = document.querySelector('[data-testid="agent-input-box"]');
    if (!ib) return null;
    const fk = Object.keys(ib).find(k => k.startsWith('__reactFiber$'));
    let f = fk && ib[fk];
    if (f?.alternate) {
      let root = f;
      while (root.return) root = root.return;
      if (root.stateNode?.current && root !== root.stateNode.current) f = f.alternate;
    }
    let propsFound = null;
    for (let i = 0; f && i < 16; f = f.return, i++) {
      const p = f.memoizedProps;
      if (p && typeof p === 'object' && typeof p.handleSubmit === 'function') {
        propsFound = p;
        break;
      }
    }
    const hasCancelBtn = Boolean(document.querySelector('button[data-testid="input-cancel-button"]'));
    const isRunning = Boolean(propsFound?.isRunning) || hasCancelBtn;

    // 1. Inspect Queued Messages card ([data-testid="queued-messages-card"]) for pending/queued items & queued /compact
    let queuedCount = 0;
    let hasQueuedCompact = false;
    const qCard = ib.querySelector('[data-testid="queued-messages-card"]')
      || document.querySelector('[data-testid="queued-messages-card"]');
    if (qCard) {
      try {
        const qfk = Object.keys(qCard).find(k => k.startsWith('__reactFiber$'));
        let qf = qfk && qCard[qfk];
        if (qf?.alternate) {
          let qroot = qf;
          while (qroot.return) qroot = qroot.return;
          if (qroot.stateNode?.current && qroot !== qroot.stateNode.current) qf = qf.alternate;
        }
        const seenItems = [];
        for (let i = 0; qf && i < 10; qf = qf.return, i++) {
          const qp = qf.memoizedProps;
          if (Array.isArray(qp?.queuedUserInputs) && qp.queuedUserInputs.length > 0) {
            queuedCount = Math.max(queuedCount, qp.queuedUserInputs.length);
            seenItems.push(...qp.queuedUserInputs);
          }
          if (Array.isArray(qp?.pendingUserInputs) && qp.pendingUserInputs.length > 0) {
            queuedCount = Math.max(queuedCount, qp.pendingUserInputs.length);
            seenItems.push(...qp.pendingUserInputs);
          }
        }
        for (const item of seenItems) {
          if (typeof inspectQueuedItemIsCompactFn === 'function' && inspectQueuedItemIsCompactFn(item)) {
            hasQueuedCompact = true;
            break;
          }
        }
        const qRect = qCard.getBoundingClientRect();
        if (qRect.height > 0 && qRect.width > 0) {
          if (queuedCount === 0 && qCard.querySelector('[data-testid="queued-decorators"], [data-testid="queued-messages-status"]')) {
            queuedCount = 1;
          }
          if (!hasQueuedCompact && /\/compact(?:\s|$)/i.test(qCard.textContent || '')) {
            hasQueuedCompact = true;
          }
        }
      } catch {}
    }

    // 2. Detect active background subagents / async tasks still running while main composer looks idle
    const isVisibleEl = el => {
      if (!el || el.closest?.('[id^="agy-beautify-"]')) return false;
      const r = el.getBoundingClientRect?.();
      if (!r || r.width <= 0 || r.height <= 0) return false;
      const cs = getComputedStyle(el);
      return cs.display !== 'none' && cs.visibility !== 'hidden' && Number(cs.opacity || '1') > 0;
    };
    let hasActiveBackgroundWork = false;
    try {
      const convView = document.querySelector('[data-testid="conversation-view"]');
      if (convView) {
        const convSpinners = convView.querySelectorAll(
          '[data-testid="status-loading-spinner"], [data-testid*="subagent"] .animate-spin, [data-testid*="background-task"] .animate-spin',
        );
        for (const sp of convSpinners) {
          if (isVisibleEl(sp)) { hasActiveBackgroundWork = true; break; }
        }
      }
      if (!hasActiveBackgroundWork) {
        // Active conversation row in sidebar retains status-loading-spinner while subagents / background tasks run
        const activeRow = document.querySelector(
          '[data-testid="conversation-row-sidebar"][data-selected="true"], [data-testid="conversation-row-sidebar"][data-active="true"], [data-testid="conversation-row-sidebar"][aria-current="page"], [data-testid="conversation-row-sidebar"].bg-onyx-selected',
        );
        const rowSpinner = activeRow?.querySelector?.('[data-testid="status-loading-spinner"]');
        if (rowSpinner && isVisibleEl(rowSpinner)) {
          hasActiveBackgroundWork = true;
        }
      }
    } catch {}

    return { ib, props: propsFound, isRunning, queuedCount, hasQueuedCompact, hasActiveBackgroundWork };
  };

  const isControlBusy = ctrl => Boolean(ctrl && (ctrl.isRunning || ctrl.hasActiveBackgroundWork || ctrl.queuedCount > 0));
  let wasAgentBusy = isControlBusy(readComposerControl());
  let lastObservedConvId = null;
  let imDoneTimer = null;

  const triggerCompactContext = async ({ auto = false } = {}) => {
    if (compactSubmitting) return false;
    const ctrl = readComposerControl();
    if (!ctrl) {
      if (!auto) showToast('未找到当前对话输入框', true);
      return false;
    }
    if (ctrl.hasQueuedCompact) {
      if (!auto) showToast('排队队列中已存在待执行的 /compact，无需重复提交');
      return false;
    }
    if (auto && (ctrl.isRunning || ctrl.queuedCount > 0 || ctrl.hasActiveBackgroundWork)) {
      return false;
    }
    if (ctrl.isRunning) {
      if (!auto) {
        if (oneShotCompactPending) {
          oneShotCompactPending = false;
          oneShotCompactConvId = '';
          showToast('已取消预约压缩');
        } else {
          oneShotCompactPending = true;
          oneShotCompactConvId = api.readConversationId() || '';
          showToast('当前正在回复中，已预约在本轮对话结束后自动压缩上下文');
        }
        if (studioPopoverHost) renderStudioContent();
        syncSidebarDock(true);
      }
      return false;
    }

    const convId = api.readConversationId() || telemetry?.context?.conversationId || 'current';
    const reqCount = telemetry?.context?.requestCount || 0;
    const completedCompactCount = Number(telemetry?.context?.completedCompactCount || 0);
    const prevRecord = lastCompactByConv.get(convId);
    const nextRecord = { at: Date.now(), reqCount, completedCompactCount };

    const p = ctrl.props;
    const compactDef = Array.isArray(p?.slashCommandItems)
      ? p.slashCommandItems.find(x => x?.info?.name === 'compact' || x?.title === 'compact')
      : null;
    if (typeof p?.handleSubmit === 'function' && compactDef?.info) {
      compactSubmitting = true;
      lastCompactByConv.set(convId, nextRecord);
      oneShotCompactPending = false;
      oneShotCompactConvId = '';
      try {
        const chunk = {
          $typeName: 'exa.codeium_common_pb.TextOrScopeItem',
          chunk: {
            case: 'item',
            value: {
              $typeName: 'exa.codeium_common_pb.ContextScopeItem',
              scopeItem: {
                case: 'slashCommand',
                value: {
                  $typeName: 'exa.codeium_common_pb.SlashCommandScopeItem',
                  info: compactDef.info,
                  argumentValues: {},
                },
              },
            },
          },
        };
        await p.handleSubmit([chunk], [], () => {});
        const pctNow = Math.round(telemetry?.context?.contextPct || 0);
        showToast(auto
          ? `上下文已达 ${pctNow}%（> ${settings.autoCompactThreshold ?? 80}%），已自动执行 /compact 压缩`
          : '已触发 /compact 上下文压缩，完成后将立即更新占比');
        if (studioPopoverHost) renderStudioContent();
        syncSidebarDock(true);
        // Poll quickly in case /compact completes rapidly so UI drops to post-compact % immediately
        setTimeout(() => { if (!disposed) invokeSidecar({ action: 'refreshTelemetry' }); }, 1800);
        setTimeout(() => { if (!disposed) invokeSidecar({ action: 'refreshTelemetry' }); }, 4200);
        return true;
      } catch {
        if (prevRecord) lastCompactByConv.set(convId, prevRecord);
        else lastCompactByConv.delete(convId);
      } finally {
        compactSubmitting = false;
      }
    }

    const editor = ctrl.ib.querySelector('[contenteditable="true"]');
    if (editor && !(editor.textContent || '').trim()) {
      compactSubmitting = true;
      lastCompactByConv.set(convId, nextRecord);
      oneShotCompactPending = false;
      oneShotCompactConvId = '';
      try {
        editor.focus();
        document.execCommand('insertText', false, '/compact');
        await new Promise(r => setTimeout(r, 120));
        const sendBtn = ctrl.ib.querySelector('button[data-testid="send-button"]');
        if (sendBtn && !sendBtn.disabled) sendBtn.click();
        else editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }));
        showToast(auto ? '已自动发送 /compact 压缩上下文' : '已发送 /compact 压缩上下文，完成后将立即更新占比');
        if (studioPopoverHost) renderStudioContent();
        syncSidebarDock(true);
        setTimeout(() => { if (!disposed) invokeSidecar({ action: 'refreshTelemetry' }); }, 1800);
        setTimeout(() => { if (!disposed) invokeSidecar({ action: 'refreshTelemetry' }); }, 4200);
        return true;
      } catch {
        if (prevRecord) lastCompactByConv.set(convId, prevRecord);
        else lastCompactByConv.delete(convId);
      } finally {
        compactSubmitting = false;
      }
    }

    if (!auto) showToast('输入框中有未发送草稿，请清空后重试或手动输入 /compact', true);
    return false;
  };

  const checkAutoCompactTick = () => {
    if (disposed) return;
    const ctrl = readComposerControl();
    if (!ctrl) return;
    const curConvIdNow = api.readConversationId() || '';
    const busyNow = isControlBusy(ctrl);
    if (lastObservedConvId === null) {
      lastObservedConvId = curConvIdNow;
      wasAgentBusy = busyNow;
      return;
    }
    if (curConvIdNow !== lastObservedConvId) {
      lastObservedConvId = curConvIdNow;
      wasAgentBusy = busyNow;
      if (imDoneTimer) {
        clearTimeout(imDoneTimer);
        imDoneTimer = null;
      }
      return;
    }
    const justFinishedTurn = wasAgentBusy && !busyNow;
    wasAgentBusy = busyNow;

    if (busyNow) {
      if (autoCompactTimer) {
        clearTimeout(autoCompactTimer);
        autoCompactTimer = null;
        autoCompactTimerKind = '';
      }
      if (imDoneTimer) {
        clearTimeout(imDoneTimer);
        imDoneTimer = null;
      }
      return;
    }

    // 1. Reserved one-shot compact ("已预约压缩"): fire once after 900ms fully idle without resetting existing timer
    if (oneShotCompactPending) {
      const curConvId = api.readConversationId() || '';
      if (oneShotCompactConvId && curConvId && oneShotCompactConvId !== curConvId) {
        oneShotCompactPending = false;
        oneShotCompactConvId = '';
        if (studioPopoverHost) renderStudioContent();
        syncSidebarDock(true);
        return;
      }
      if (autoCompactTimer && autoCompactTimerKind === 'oneshot') return;
      if (autoCompactTimer) clearTimeout(autoCompactTimer);
      autoCompactTimerKind = 'oneshot';
      autoCompactTimer = setTimeout(() => {
        autoCompactTimer = null;
        autoCompactTimerKind = '';
        if (disposed || !oneShotCompactPending) return;
        const latestCtrl = readComposerControl();
        if (!latestCtrl || isControlBusy(latestCtrl) || latestCtrl.hasQueuedCompact) return;
        void triggerCompactContext({ auto: false });
      }, 900);
      return;
    }

    // 2. Always refresh live context telemetry immediately when ANY turn (including subagents & /compact) finishes!
    if (!justFinishedTurn) return;
    invokeSidecar({ action: 'refreshTelemetry' });
    setTimeout(() => { if (!disposed) invokeSidecar({ action: 'refreshTelemetry' }); }, 1200);

    // 2b. Proactive IM Remote Bridge notification when turn finishes (Feishu / WeCom / Webhook)
    if (settings.imBridgeEnabled && settings.imNotifyOnDone !== false) {
      const doneConvId = curConvIdNow;
      if (imDoneTimer) clearTimeout(imDoneTimer);
      imDoneTimer = setTimeout(() => {
        imDoneTimer = null;
        if (disposed) return;
        const activeNow = api.readConversationId() || '';
        if (doneConvId && activeNow && activeNow !== doneConvId) return;
        const snap = readRemoteSnapshot();
        if (snap.busy || snap.waitingApproval) return;
        invokeSidecar({
          action: 'imNotifyTurnFinished',
          convId: doneConvId || snap.convId,
          convTitle: snap.title || '',
          replyExcerpt: snap.lastReplyExcerpt,
        });
      }, 2200);
    }

    if (settings.contextCompactEnabled === false || !settings.autoCompactEnabled) return;

    invokeSidecar({ action: 'refreshDashboard' });
    if (autoCompactTimer) clearTimeout(autoCompactTimer);
    autoCompactTimerKind = 'auto';
    autoCompactTimer = setTimeout(() => {
      autoCompactTimer = null;
      autoCompactTimerKind = '';
      if (disposed || settings.contextCompactEnabled === false || !settings.autoCompactEnabled) return;
      const latestCtrl = readComposerControl();
      const activeConvId = api.readConversationId() || '';
      const ctx = telemetry?.context;
      const convId = activeConvId || ctx?.conversationId || 'current';
      const guard = evaluateAutoCompactGuardFn({
        threshold: Number(settings.autoCompactThreshold ?? 80),
        context: ctx,
        control: latestCtrl,
        prevRecord: lastCompactByConv.get(convId) || null,
        activeConversationId: activeConvId,
        now: Date.now(),
      });
      if (!guard.allow) return;

      void triggerCompactContext({ auto: true });
    }, 1800);
  };

  const compactWatchTimer = setInterval(checkAutoCompactTick, 500);

  let studioStyleThemeKey = '';

  const renderStudioContent = () => {
    if (!studioPopoverHost) return;
    const shadow = studioPopoverHost.shadowRoot;
    const dark = isDarkTheme();
    const s = settings;
    const glassStyle = s.glassStyle || 'liquid';
    const ctx = telemetry?.context || {};
    const quotas = Array.isArray(telemetry?.quotas) ? telemetry.quotas : [];
    const pct = Math.min(100, Math.round(ctx.contextPct || 0));
    const activeFont = getActiveFontPack();
    const themeKey = `${dark ? 'dark' : 'light'}:${glassStyle}:${activeFont.key}:${s.customFontFamily || ''}`;

    let style = shadow.getElementById('agy-studio-style');
    let box = shadow.getElementById('agy-studio-box');
    const isFirstMount = !box;
    if (!style) {
      style = document.createElement('style');
      style.id = 'agy-studio-style';
      shadow.appendChild(style);
      studioStyleThemeKey = '';
    }
    if (studioStyleThemeKey !== themeKey) {
      studioStyleThemeKey = themeKey;
      const studioBgColor = glassStyle === 'solid'
        ? (dark ? '#151c2e' : '#ffffff')
        : glassStyle === 'frosted'
          ? (dark ? 'rgba(18,24,40,0.9)' : 'rgba(255,255,255,0.92)')
          : (dark ? 'rgba(18,24,42,0.8)' : 'rgba(250,252,255,0.82)');
      const studioBgImage = glassStyle === 'liquid'
        ? (dark
          ? 'linear-gradient(145deg, rgba(24,31,52,0.82), rgba(14,19,34,0.74))'
          : 'linear-gradient(145deg, rgba(255,255,255,0.84), rgba(244,248,255,0.74))')
        : 'none';
      const studioBlur = glassStyle === 'solid' ? 'none' : glassStyle === 'frosted' ? 'blur(12px) saturate(120%)' : 'blur(28px) saturate(195%)';
      const studioBorder = glassStyle === 'solid'
        ? (dark ? 'rgba(148,163,184,0.26)' : 'rgba(15,23,42,0.14)')
        : (dark ? 'rgba(255,255,255,0.18)' : 'rgba(255,255,255,0.9)');
      const studioShadow = glassStyle === 'solid'
        ? (dark ? '0 14px 36px rgba(0,0,0,0.48)' : '0 10px 28px rgba(15,23,42,0.14)')
        : (dark
          ? '0 22px 54px rgba(0,0,0,0.56), inset 0 1px 0 rgba(255,255,255,0.22)'
          : '0 18px 44px rgba(15,23,42,0.16), inset 0 1.5px 1px rgba(255,255,255,0.96)');
      style.textContent = `
      * { box-sizing: border-box; }
      @keyframes popIn {
        from { opacity: 0; transform: translateY(8px) scale(0.97); }
        to { opacity: 1; transform: translateY(0) scale(1); }
      }
      .studio {
        position: fixed;
        width: 342px;
        max-width: calc(100vw - 20px);
        max-height: calc(100vh - 72px);
        overflow-y: auto;
        overflow-x: hidden;
        pointer-events: auto;
        border-radius: 20px;
        padding: 11px 13px 12px;
        font-family: ${activeFont.ui};
        font-size: 12px;
        color: ${dark ? '#f1f5f9' : '#0f172a'};
        background-color: ${studioBgColor};
        background-image: ${studioBgImage};
        border: 1px solid ${studioBorder};
        box-shadow: ${studioShadow};
        backdrop-filter: ${studioBlur};
        user-select: none;
      }
      .studio.entering { animation: popIn 150ms cubic-bezier(.16,1,.3,1); }
      .hdr {
        display: flex;
        flex-direction: column;
        gap: 8px;
        margin-bottom: 10px;
      }
      .hdr-top {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
      }
      .brand { display: flex; align-items: center; gap: 6px; font-weight: 700; font-size: 12.5px; min-width: 0; }
      .ver-tag {
        font-size: 10px; font-weight: 600;
        color: ${dark ? '#94a3b8' : '#64748b'};
        padding: 1px 5px; border-radius: 6px;
        background: ${dark ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.05)'};
      }
      .upd-pill {
        border: 1px solid ${dark ? 'rgba(129,140,248,0.48)' : 'rgba(79,70,229,0.34)'};
        background: ${dark ? 'rgba(79,70,229,0.22)' : 'rgba(79,70,229,0.10)'};
        color: ${dark ? '#c7d2fe' : '#3730a3'};
        border-radius: 999px; padding: 3px 9px; font-size: 10.5px; font-weight: 700;
        cursor: pointer; white-space: nowrap; transition: all .12s ease;
        display: inline-flex; align-items: center; gap: 4px; flex-shrink: 0;
      }
      .upd-pill.has-upd {
        border-color: rgba(52,211,153,0.62);
        background: ${dark ? 'linear-gradient(135deg, rgba(16,185,129,0.30), rgba(6,182,212,0.26))' : 'linear-gradient(135deg, rgba(16,185,129,0.18), rgba(6,182,212,0.16))'};
        color: ${dark ? '#6ee7b7' : '#047857'};
        box-shadow: 0 0 10px rgba(16,185,129,0.22);
      }
      .upd-pill.is-ok {
        border-color: rgba(52,211,153,0.36);
        background: ${dark ? 'rgba(16,185,129,0.12)' : 'rgba(16,185,129,0.09)'};
        color: ${dark ? '#86efac' : '#047857'};
      }
      .upd-pill:hover { filter: brightness(1.12); transform: translateY(-0.5px); }
      .upd-pill:disabled { opacity: 0.7; cursor: wait; }
      .upd-foot {
        margin-top: 8px; padding-top: 7px;
        border-top: 1px solid ${dark ? 'rgba(255,255,255,0.09)' : 'rgba(15,23,42,0.08)'};
        display: flex; align-items: center; justify-content: space-between; gap: 8px;
        font-size: 10.5px; color: ${dark ? '#94a3b8' : '#64748b'};
      }
      .upd-link {
        border: 1px solid ${dark ? 'rgba(129,140,248,0.42)' : 'rgba(79,70,229,0.28)'};
        background: ${dark ? 'rgba(79,70,229,0.18)' : 'rgba(79,70,229,0.08)'};
        padding: 2.5px 9px; border-radius: 999px; cursor: pointer;
        color: ${dark ? '#c7d2fe' : '#3730a3'}; font-size: 10.5px; font-weight: 600;
        transition: all .12s ease;
      }
      .upd-link:hover { filter: brightness(1.12); }
      .spark {
        width: 20px; height: 20px; border-radius: 7px;
        background: linear-gradient(135deg, #2563eb, #7c3aed, #06b6d4);
        display: grid; place-items: center; color: #fff; font-size: 11px;
      }
      .tabs {
        display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 3px;
        padding: 3px; border-radius: 10px;
        background: ${dark ? 'rgba(255,255,255,0.07)' : 'rgba(15,23,42,0.06)'};
      }
      .tab {
        border: 0; background: transparent; color: ${dark ? '#94a3b8' : '#64748b'};
        padding: 4px 6px; border-radius: 7px; font-size: 11px; font-weight: 600; cursor: pointer;
        text-align: center; white-space: nowrap;
      }
      .tab.on {
        background: ${dark ? 'rgba(99,102,241,0.38)' : '#ffffff'};
        color: ${dark ? '#f8fafc' : '#1e293b'};
        box-shadow: 0 1px 4px rgba(0,0,0,0.12);
      }
      .sec-label {
        font-size: 10.5px; font-weight: 600; color: ${dark ? '#9fb0c7' : '#64748b'};
        margin: 8px 0 5px; display: flex; align-items: center; justify-content: space-between; gap: 6px;
      }
      .sec-label:first-of-type { margin-top: 2px; }
      .seg {
        display: grid; grid-template-columns: repeat(3, 1fr); gap: 3px;
        padding: 3px; border-radius: 11px;
        background: ${dark ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.055)'};
      }
      .seg button {
        border: 0; background: transparent; color: ${dark ? '#cbd5e1' : '#475569'};
        padding: 5px 4px; border-radius: 8px; font-size: 11px; font-weight: 500;
        cursor: pointer; transition: all .12s ease;
      }
      .seg button.on {
        background: ${dark ? 'linear-gradient(135deg, rgba(59,130,246,0.42), rgba(124,58,237,0.42))' : '#ffffff'};
        color: ${dark ? '#ffffff' : '#1d4ed8'}; font-weight: 600;
        box-shadow: 0 2px 6px rgba(15,23,42,0.12);
      }
      .presets { display: grid; grid-template-columns: 1fr 1fr; gap: 5px; }
      .preset-btn {
        border: 1px solid ${dark ? 'rgba(255,255,255,0.1)' : 'rgba(15,23,42,0.08)'};
        background: ${dark ? 'rgba(255,255,255,0.05)' : 'rgba(255,255,255,0.68)'};
        color: inherit; border-radius: 10px; padding: 6px 8px; text-align: left;
        cursor: pointer; font-size: 11px; display: flex; align-items: center; gap: 6px;
        transition: all .12s ease;
      }
      .preset-btn:hover { border-color: rgba(99,102,241,0.52); }
      .preset-btn.on {
        border-color: ${dark ? '#818cf8' : '#4f46e5'};
        background: ${dark ? 'rgba(79,70,229,0.28)' : 'rgba(79,70,229,0.1)'};
        font-weight: 600;
      }
      .wp-strip {
        display: flex; gap: 6px; overflow-x: auto; padding-bottom: 5px;
      }
      .wp-strip::-webkit-scrollbar { height: 4px; }
      .wp-strip::-webkit-scrollbar-button { display: none; width: 0; height: 0; }
      .wp-strip::-webkit-scrollbar-track { background: transparent; }
      .wp-strip::-webkit-scrollbar-thumb {
        background: ${dark ? 'rgba(148,163,184,0.38)' : 'rgba(15,23,42,0.22)'};
        border-radius: 999px;
      }
      .wp-chip {
        flex: 0 0 auto; width: 72px; border-radius: 10px; padding: 6px 6px 5px;
        border: 1.5px solid transparent; cursor: pointer; text-align: left;
        font-size: 10px; font-weight: 600; line-height: 1.25;
        display: flex; flex-direction: column; justify-content: space-between;
        height: 45px; box-shadow: 0 3px 10px rgba(0,0,0,0.12);
        transition: transform .12s ease, border-color .12s ease;
      }
      .wp-chip:hover { transform: translateY(-1px); }
      .wp-chip.on { border-color: #38bdf8; box-shadow: 0 0 0 2px rgba(56,189,248,0.35); }
      .wp-chip span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .wp-tag { font-size: 9px; opacity: 0.85; font-weight: 500; }
      .upload-btn {
        border: 0; background: transparent; color: ${dark ? '#93c5fd' : '#2563eb'};
        font-size: 10.5px; font-weight: 600; cursor: pointer; padding: 0;
      }
      .range-row { display: flex; align-items: center; gap: 8px; margin-top: 3px; }
      .range-row input { flex: 1; accent-color: #6366f1; cursor: pointer; }
      /* Context Auto-Compact Card inside Quick Studio */
      .compact-box {
        margin-top: 9px; padding: 9px 10px; border-radius: 13px;
        background: ${dark ? 'rgba(255,255,255,0.045)' : 'rgba(15,23,42,0.038)'};
        border: 1px solid ${dark ? 'rgba(255,255,255,0.1)' : 'rgba(15,23,42,0.08)'};
      }
      .compact-top {
        display: flex; align-items: center; justify-content: space-between; gap: 6px;
        margin-bottom: 7px;
      }
      .compact-title { font-size: 11.5px; font-weight: 700; display: flex; align-items: center; gap: 5px; }
      .compact-actions { display: inline-flex; align-items: center; gap: 5px; }
      .mini-btn {
        border: 1px solid ${dark ? 'rgba(129,140,248,0.45)' : 'rgba(79,70,229,0.3)'};
        background: ${dark ? 'linear-gradient(135deg, rgba(37,99,235,0.34), rgba(124,58,237,0.34))' : 'linear-gradient(135deg, rgba(37,99,235,0.12), rgba(124,58,237,0.12))'};
        color: ${dark ? '#e0e7ff' : '#3730a3'};
        border-radius: 7px; padding: 3px 8px; font-size: 10.5px; font-weight: 600;
        cursor: pointer; transition: all .12s ease;
      }
      .mini-btn:hover { filter: brightness(1.12); }
      .auto-switch {
        border: 1px solid ${dark ? 'rgba(255,255,255,0.15)' : 'rgba(15,23,42,0.12)'};
        background: ${dark ? 'rgba(255,255,255,0.06)' : 'rgba(255,255,255,0.75)'};
        color: ${dark ? '#cbd5e1' : '#475569'};
        border-radius: 999px; padding: 3px 8px; font-size: 10.5px; font-weight: 600; cursor: pointer;
      }
      .auto-switch.on {
        border-color: rgba(52,211,153,0.55);
        background: ${dark ? 'rgba(16,185,129,0.24)' : 'rgba(16,185,129,0.14)'};
        color: ${dark ? '#6ee7b7' : '#047857'};
      }
      .ctx-meter-wrap { position: relative; padding: 6px 0 4px; }
      .ctx-track {
        position: relative; height: 10px; border-radius: 999px;
        background: ${dark ? 'rgba(15,23,42,0.78)' : 'rgba(15,23,42,0.1)'};
        overflow: hidden;
      }
      .ctx-fill {
        position: absolute; left: 0; top: 0; bottom: 0; border-radius: 999px;
        transition: width .18s ease;
      }
      .ctx-marker {
        position: absolute; top: 3px; bottom: 1px; width: 2.5px; border-radius: 2px;
        background: #ffffff; box-shadow: 0 0 6px rgba(99,102,241,0.9);
        pointer-events: none; transform: translateX(-50%);
      }
      .ctx-marker::after {
        content: '';
        position: absolute;
        left: 50%;
        top: 50%;
        width: 13px;
        height: 13px;
        border-radius: 50%;
        transform: translate(-50%, -50%);
        background: #ffffff;
        border: 2.5px solid #6366f1;
        box-shadow: 0 1px 6px rgba(15,23,42,0.42);
      }
      .ctx-range {
        position: absolute; inset: 0; width: 100%; height: 100%; margin: 0;
        opacity: 0; cursor: ew-resize;
      }
      .ctx-sub {
        display: flex; align-items: center; justify-content: space-between;
        font-size: 10.5px; color: ${dark ? '#9fb0c7' : '#64748b'}; margin-top: 4px;
      }
      .ctx-sub b { color: ${dark ? '#f1f5f9' : '#1e293b'}; }
      .quick-checks { display: flex; flex-wrap: wrap; gap: 5px; margin-top: 8px; }
      .chk-pill {
        border: 1px solid ${dark ? 'rgba(255,255,255,0.12)' : 'rgba(15,23,42,0.1)'};
        background: ${dark ? 'rgba(255,255,255,0.05)' : 'rgba(255,255,255,0.62)'};
        color: ${dark ? '#cbd5e1' : '#475569'};
        border-radius: 999px; padding: 4px 9px; font-size: 10.5px; cursor: pointer;
      }
      .chk-pill.on {
        border-color: rgba(99,102,241,0.5);
        background: ${dark ? 'rgba(79,70,229,0.28)' : 'rgba(79,70,229,0.11)'};
        color: ${dark ? '#e0e7ff' : '#4338ca'}; font-weight: 600;
      }
      .bar { height: 6px; border-radius: 999px; background: ${dark ? 'rgba(255,255,255,0.1)' : 'rgba(15,23,42,0.09)'}; overflow: hidden; margin: 5px 0 8px; }
      .bar > i { display: block; height: 100%; border-radius: 999px; background: linear-gradient(90deg,#2563eb,#7c3aed,#06b6d4); }
      .u-row { display: flex; justify-content: space-between; padding: 3px 0; font-size: 11.5px; }
      .muted { color: ${dark ? '#94a3b8' : '#64748b'}; }
    `;
    }

    const prevWpScroll = box?.querySelector('.wp-strip')?.scrollLeft || 0;
    if (!box) {
      box = document.createElement('div');
      box.id = 'agy-studio-box';
      box.className = 'studio entering';
      box.addEventListener('animationend', () => box.classList.remove('entering'), { once: true });
      shadow.appendChild(box);
    }
    box.innerHTML = '';

    const hdr = document.createElement('div');
    hdr.className = 'hdr';
    const hdrTop = document.createElement('div');
    hdrTop.className = 'hdr-top';
    const upd = telemetry?.update;
    const brandWrap = document.createElement('div');
    brandWrap.className = 'brand';
    const verBadge = upd?.currentVersion ? `<span class="ver-tag">v${escHtml(upd.currentVersion)}</span>` : '';
    brandWrap.innerHTML = `<span class="spark">✦</span><span>AGY Beautify</span>${verBadge}`;

    const upBtn = document.createElement('button');
    upBtn.type = 'button';
    if (upd?.status === 'updating') {
      upBtn.className = 'upd-pill has-upd';
      upBtn.disabled = true;
      upBtn.textContent = '⏳ 更新中...';
      upBtn.title = '正在下载并校验更新包，完成后自动热重载';
    } else if (upd?.hasUpdate && upd.latestVersion) {
      upBtn.className = 'upd-pill has-upd';
      upBtn.textContent = `⬆ 升级 v${upd.latestVersion}`;
      upBtn.title = `发现新版本 v${upd.latestVersion}（当前 v${upd.currentVersion || ''}），点击一键下载更新并自动重载`;
      upBtn.onclick = () => {
        upBtn.disabled = true;
        upBtn.textContent = '⏳ 更新中...';
        showToast(`正在从 GitHub 下载并安装 v${upd.latestVersion}...`);
        invokeSidecar({ action: 'installUpdate' });
      };
    } else if (upd?.status === 'checking') {
      upBtn.className = 'upd-pill';
      upBtn.disabled = true;
      upBtn.textContent = '⏳ 检查中...';
      upBtn.title = '正在连接 GitHub Releases 检查最新版本';
    } else if (upd?.status === 'up-to-date') {
      upBtn.className = 'upd-pill is-ok';
      upBtn.textContent = '✓ 已是最新 · 复查';
      upBtn.title = `当前 v${upd.currentVersion || ''} 已是最新版，点击立即重新检查 GitHub Releases`;
      upBtn.onclick = () => {
        upBtn.disabled = true;
        upBtn.textContent = '⏳ 检查中...';
        invokeSidecar({ action: 'checkUpdate' });
      };
    } else if (upd?.status === 'error') {
      upBtn.className = 'upd-pill';
      upBtn.textContent = '↻ 重试检查更新';
      upBtn.title = upd.error ? `上次检查失败：${upd.error}，点击重试` : '点击检查 GitHub 最新版本';
      upBtn.onclick = () => {
        upBtn.disabled = true;
        upBtn.textContent = '⏳ 检查中...';
        invokeSidecar({ action: 'checkUpdate' });
      };
    } else {
      upBtn.className = 'upd-pill';
      upBtn.textContent = '🔄 检查更新';
      upBtn.title = '从 GitHub Releases 检查最新版本并支持一键热更新';
      upBtn.onclick = () => {
        upBtn.disabled = true;
        upBtn.textContent = '⏳ 检查中...';
        invokeSidecar({ action: 'checkUpdate' });
      };
    }
    hdrTop.append(brandWrap, upBtn);
    hdr.appendChild(hdrTop);
    const tabs = document.createElement('div');
    tabs.className = 'tabs';
    for (const [id, lbl] of [['beautify', '快捷美化'], ['usage', '用量速览']]) {
      const tb = document.createElement('button');
      tb.type = 'button';
      tb.className = 'tab' + (studioActiveTab === id ? ' on' : '');
      tb.textContent = lbl;
      tb.onclick = () => {
        studioActiveTab = id;
        renderStudioContent();
        repositionStudio();
      };
      tabs.appendChild(tb);
    }
    const activeConflictNum = telemetry?.conflicts?.summary?.activeConflicts || 0;
    const modBtn = document.createElement('button');
    modBtn.type = 'button';
    modBtn.className = 'tab';
    modBtn.style.cssText = activeConflictNum > 0
      ? 'color:#fecaca;background:rgba(239,68,68,0.22);border:1px solid rgba(248,113,113,0.45);'
      : '';
    modBtn.textContent = activeConflictNum > 0 ? `⚠ 冲突(${activeConflictNum})` : '🧩 模块';
    modBtn.title = activeConflictNum > 0
      ? `检测到 ${activeConflictNum} 项活跃插件冲突，点击打开冲突检测与模块 DIY 面板`
      : '打开模块化 DIY 配置与插件冲突检测';
    modBtn.onclick = () => {
      closeStudioPopover();
      openWizardModal(activeConflictNum > 0 ? 3 : 2);
    };
    tabs.appendChild(modBtn);
    hdr.appendChild(tabs);
    box.appendChild(hdr);

    // Unified real-time local applier so EVERY button inside Quick Studio takes effect in <16ms!
    const applyLocalPatch = (patch, presetId = null) => {
      const prevZh = settings.autoChinese;
      const prevUiLang = getUiLang();
      const next = { ...settings, ...patch };
      if (presetId !== null) next.activePreset = presetId;
      else if (!('activePreset' in patch) && Object.keys(patch).some(k => STUDIO_PRESET_KEYS.has(k))) next.activePreset = 'custom';
      settings = next;

      // Instant wallpaper resolution from in-memory cache / built-in SVG catalog
      if ('wallpaperId' in patch) {
        if (!patch.wallpaperId || patch.wallpaperId === 'none') {
          wallpaperDataUri = '';
        } else if (wpUriCache.has(patch.wallpaperId)) {
          wallpaperDataUri = wpUriCache.get(patch.wallpaperId);
        } else {
          const hit = wallpaperCatalog.find(w => w.id === patch.wallpaperId && w.dataUri);
          if (hit) {
            wallpaperDataUri = hit.dataUri;
            wpUriCache.set(hit.id, hit.dataUri);
          }
        }
      }
      if ('autoChinese' in patch) {
        if (settings.autoChinese === false && prevZh !== false) restoreLocalization();
        else if (settings.autoChinese !== false) runLocalization(document.body);
      }
      if (settings.geminiModelPicker === false && modelPopoverHost) closeModelPopover();

      applyWallpaperAndTheme();
      if (getUiLang() !== prevUiLang) {
        refreshAllOwnUiForLanguage();
      } else {
        syncContextCapsule();
        updateMonitorNavVisual();
        syncSidebarDock(true);
        if (monitorOpen) renderMonitorOverlay(true);
        renderStudioContent();
        repositionStudio();
      }
    };

    const pushSetting = patch => {
      const rev = ++localRev;
      applyLocalPatch(patch, null);
      invokeSidecar({ action: 'updateSettings', patch, clientRev: rev });
    };

    if (studioActiveTab === 'beautify') {
      if (s.appearanceEnabled === false) {
        const offBox = document.createElement('div');
        offBox.className = 'compact-box';
        offBox.style.cssText = 'margin-top:4px;text-align:center;padding:12px 10px;';
        offBox.innerHTML = `<div style="font-size:12px;font-weight:700;margin-bottom:4px;">🎨 外观美化模块已禁用（纯净兼容模式）</div>
          <div class="muted" style="font-size:10.5px;line-height:1.5;margin-bottom:8px;">当前零注入主题、壁纸与液态玻璃样式，可与其他美化插件和平共存。</div>`;
        const enBtn = document.createElement('button');
        enBtn.type = 'button';
        enBtn.className = 'mini-btn';
        enBtn.textContent = '✨ 重新启用外观美化模块';
        enBtn.onclick = () => pushSetting({ appearanceEnabled: true });
        offBox.appendChild(enBtn);
        box.appendChild(offBox);
      } else {
      // Theme Mode: Auto / Light / Dark (auto-pairs opposite-tone built-in wallpaper while preserving custom/none)
      const DARK_BUILTIN_WPS = new Set(['deep-ocean-glass', 'gemini-aurora', 'midnight-grid', 'cyberpunk-neon-city']);
      const LIGHT_BUILTIN_WPS = new Set(['liquid-prism-light', 'sakura-mist-light', 'organic-biophilic-grove']);
      const lblTheme = document.createElement('div');
      lblTheme.className = 'sec-label';
      lblTheme.textContent = '界面深浅色模式';
      box.appendChild(lblTheme);
      const segTheme = document.createElement('div');
      segTheme.className = 'seg';
      for (const [val, txt] of [['auto', '跟随系统'], ['light', '☀ 浅色'], ['dark', '🌙 深色']]) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = (s.themeMode || 'auto') === val ? 'on' : '';
        b.textContent = txt;
        b.onclick = () => {
          const patch = { themeMode: val };
          const effectiveDark = val === 'dark' ? true : val === 'light' ? false : isHostDark();
          if (!effectiveDark && DARK_BUILTIN_WPS.has(settings.wallpaperId)) {
            patch.wallpaperId = 'liquid-prism-light';
          } else if (effectiveDark && LIGHT_BUILTIN_WPS.has(settings.wallpaperId)) {
            patch.wallpaperId = 'deep-ocean-glass';
          }
          if ((!effectiveDark && settings.themeSkin === 'cyberpunk')
              || (effectiveDark && settings.themeSkin === 'organic-biophilic')) {
            patch.themeSkin = 'default';
          }
          pushSetting(patch);
        };
        segTheme.appendChild(b);
      }
      box.appendChild(segTheme);

      // Surface Material: Liquid Glass / Frosted / Solid
      const lblGlass = document.createElement('div');
      lblGlass.className = 'sec-label';
      lblGlass.textContent = '玻璃与表面材质';
      box.appendChild(lblGlass);
      const segGlass = document.createElement('div');
      segGlass.className = 'seg';
      for (const [val, txt] of [['liquid', '💧 液态玻璃'], ['frosted', '🧊 轻柔磨砂'], ['solid', '■ 纯净实体']]) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = (s.glassStyle || 'liquid') === val ? 'on' : '';
        b.textContent = txt;
        b.onclick = () => pushSetting({ glassStyle: val, wallpaperGlass: val !== 'solid' });
        segGlass.appendChild(b);
      }
      box.appendChild(segGlass);

      // One-Click Presets (0ms optimistic instant apply!)
      if (presetsCatalog.length) {
        const lblPre = document.createElement('div');
        lblPre.className = 'sec-label';
        lblPre.textContent = '一键氛围预设';
        box.appendChild(lblPre);
        const pGrid = document.createElement('div');
        pGrid.className = 'presets';
        for (const p of presetsCatalog) {
          const pb = document.createElement('button');
          pb.type = 'button';
          pb.className = 'preset-btn' + (s.activePreset === p.id ? ' on' : '');
          pb.innerHTML = `<span>${p.icon || '✨'}</span><span>${p.name}</span>`;
          pb.title = p.desc || p.name;
          pb.onclick = () => {
            const rev = ++localRev;
            if (p.patch) applyLocalPatch(p.patch, p.id);
            invokeSidecar({ action: 'applyPreset', presetId: p.id, clientRev: rev });
          };
          pGrid.appendChild(pb);
        }
        box.appendChild(pGrid);
      }

      // Quick Font Selector inside Quick Studio
      const lblFont = document.createElement('div');
      lblFont.className = 'sec-label';
      const curFontKey = s.themeFont || 'auto';
      const effFont = getActiveFontPack();
      lblFont.innerHTML = `<span>主题字体</span><span style="opacity:.82;font-weight:500;">${escHtml(curFontKey === 'auto' ? ('跟随: ' + (effFont.name || '原生')) : (effFont.name || (curFontKey === 'custom' ? (s.customFontFamily || '自定义') : '原生')))}</span>`;
      box.appendChild(lblFont);
      const fStrip = document.createElement('div');
      fStrip.className = 'wp-strip';
      fStrip.style.cssText = 'display:flex;gap:4px;overflow-x:auto;padding-bottom:4px;';
      fStrip.addEventListener('wheel', ev => {
        if (Math.abs(ev.deltaY) > Math.abs(ev.deltaX)) {
          ev.preventDefault();
          fStrip.scrollLeft += ev.deltaY;
        }
      }, { passive: false });
      const quickFonts = [
        ['auto', '✨ 跟随主题'],
        ['native', '🔤 原生'],
        ['cyberpunk', '⚡ 赛博'],
        ['organic-biophilic', '🌿 森屿'],
        ['wenkai', '✒️ 文楷'],
        ['editorial', '📖 宋体'],
        ['mono', '💻 等宽'],
      ];
      for (const [fid, flbl] of quickFonts) {
        const fb = document.createElement('button');
        fb.type = 'button';
        fb.className = 'preset-btn' + (curFontKey === fid ? ' on' : '');
        fb.style.cssText = 'flex:0 0 auto;padding:4px 8px;font-size:10.5px;border-radius:8px;white-space:nowrap;';
        fb.textContent = flbl;
        fb.onclick = () => pushSetting({ themeFont: fid, activePreset: settings.activePreset });
        fStrip.appendChild(fb);
      }
      box.appendChild(fStrip);

      // Wallpaper Quick Strip + Instant Local Upload
      const lblWp = document.createElement('div');
      lblWp.className = 'sec-label';
      lblWp.innerHTML = '<span>壁纸快选（支持自选本地图）</span>';
      const upBtn = document.createElement('button');
      upBtn.type = 'button';
      upBtn.className = 'upload-btn';
      upBtn.textContent = '+ 自选图片';
      const fileInp = document.createElement('input');
      fileInp.type = 'file';
      fileInp.accept = 'image/*';
      fileInp.style.display = 'none';
      fileInp.onchange = () => {
        const f = fileInp.files?.[0];
        if (!f) return;
        const reader = new FileReader();
        reader.onload = () => {
          const rev = ++localRev;
          wallpaperDataUri = String(reader.result || '');
          applyWallpaperAndTheme();
          invokeSidecar({ action: 'uploadWallpaper', filename: f.name, dataUri: reader.result, clientRev: rev });
        };
        reader.readAsDataURL(f);
      };
      upBtn.onclick = () => fileInp.click();
      lblWp.append(upBtn, fileInp);
      box.appendChild(lblWp);

      const strip = document.createElement('div');
      strip.className = 'wp-strip';
      strip.addEventListener('wheel', ev => {
        if (Math.abs(ev.deltaY) > Math.abs(ev.deltaX)) {
          ev.preventDefault();
          strip.scrollLeft += ev.deltaY;
        }
      }, { passive: false });
      const wps = wallpaperCatalog.length
        ? wallpaperCatalog
        : [{ id: 'deep-ocean-glass', name: '深海流光', tone: 'dark' }, { id: 'liquid-prism-light', name: '液态棱镜', tone: 'light' }, { id: 'gemini-aurora', name: 'Gemini 星云', tone: 'dark' }, { id: 'none', name: '无壁纸', tone: 'both' }];
      for (const wp of wps) {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'wp-chip' + (s.wallpaperId === wp.id ? ' on' : '');
        chip.style.cssText = wpSwatchStyle(wp);
        const toneTxt = wp.tone === 'light' ? '浅色' : wp.tone === 'dark' ? '深色' : wp.tone === 'custom' ? '自定义' : '通用';
        chip.innerHTML = `<span class="wp-tag">${toneTxt}</span><span>${wp.name}</span>`;
        chip.title = wp.name;
        chip.onclick = () => pushSetting({ wallpaperId: wp.id });
        strip.appendChild(chip);
      }
      box.appendChild(strip);
      if (prevWpScroll) strip.scrollLeft = prevWpScroll;

      // Quick Scrim slider
      if (s.wallpaperId && s.wallpaperId !== 'none') {
        const lblSc = document.createElement('div');
        lblSc.className = 'sec-label';
        const scVal = Math.round((s.wallpaperScrim ?? 0.36) * 100);
        lblSc.innerHTML = `<span>壁纸清晰度 / 遮罩浓度</span><span id="scVal">${scVal}%</span>`;
        box.appendChild(lblSc);
        const rRow = document.createElement('div');
        rRow.className = 'range-row';
        const rng = document.createElement('input');
        rng.type = 'range';
        rng.min = '0';
        rng.max = '88';
        rng.step = '2';
        rng.value = String(scVal);
        rng.onpointerdown = () => { studioDragging = true; };
        rng.onpointerup = () => { studioDragging = false; };
        rng.onpointercancel = () => { studioDragging = false; };
        rng.oninput = () => {
          localRev++;
          lblSc.querySelector('#scVal').textContent = rng.value + '%';
          settings = { ...settings, wallpaperScrim: Number(rng.value) / 100, activePreset: 'custom' };
          applyWallpaperAndTheme();
        };
        rng.onchange = () => {
          studioDragging = false;
          const rev = ++localRev;
          invokeSidecar({ action: 'updateSettings', patch: { wallpaperScrim: Number(rng.value) / 100 }, clientRev: rev });
        };
        rRow.appendChild(rng);
        box.appendChild(rRow);
      }
      } // end appearanceEnabled

      // Context Auto-Compact Module (Manual Trigger + Toggle + Draggable Threshold Progress Bar!)
      if (s.contextCompactEnabled !== false) {
      const compactBox = document.createElement('div');
      compactBox.className = 'compact-box';
      const autoOn = Boolean(s.autoCompactEnabled);
      const thresh = Math.round(Number(s.autoCompactThreshold ?? 80));
      const fillCol = pct > thresh ? 'linear-gradient(90deg,#f59e0b,#ef4444)' : 'linear-gradient(90deg,#2563eb,#38bdf8)';

      const cTop = document.createElement('div');
      cTop.className = 'compact-top';
      cTop.innerHTML = `<span class="compact-title"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" style="opacity:0.9;flex-shrink:0;"><path d="M4 14h6v6"/><path d="M20 10h-6V4"/><path d="M14 10l7-7"/><path d="M3 21l7-7"/></svg><span>上下文压缩</span></span>`;
      const cActs = document.createElement('div');
      cActs.className = 'compact-actions';
      const nowBtn = document.createElement('button');
      nowBtn.type = 'button';
      nowBtn.className = 'mini-btn';
      nowBtn.textContent = oneShotCompactPending ? '已预约压缩' : '⚡ 立即压缩';
      nowBtn.onclick = () => void triggerCompactContext({ auto: false });
      const autoBtn = document.createElement('button');
      autoBtn.type = 'button';
      autoBtn.className = 'auto-switch' + (autoOn ? ' on' : '');
      autoBtn.textContent = autoOn ? '自动：开' : '自动：关';
      autoBtn.onclick = () => pushSetting({ autoCompactEnabled: !autoOn });
      cActs.append(nowBtn, autoBtn);
      cTop.appendChild(cActs);
      compactBox.appendChild(cTop);

      // Interactive dual-layer progress bar (0..100 visual scale matches live context % 1:1; threshold clamped 40..95%)
      const meter = document.createElement('div');
      meter.className = 'ctx-meter-wrap';
      const track = document.createElement('div');
      track.className = 'ctx-track';
      const fill = document.createElement('div');
      fill.id = 'agyCtxFill';
      fill.className = 'ctx-fill';
      fill.style.width = `${pct}%`;
      fill.style.background = fillCol;
      track.appendChild(fill);
      const marker = document.createElement('div');
      marker.className = 'ctx-marker';
      marker.style.left = `${thresh}%`;
      const rngTh = document.createElement('input');
      rngTh.type = 'range';
      rngTh.className = 'ctx-range';
      rngTh.min = '0';
      rngTh.max = '100';
      rngTh.step = '1';
      rngTh.value = String(thresh);
      rngTh.title = '左右拖动进度条上的圆点，设置自动压缩阈值（40%–95%）';
      meter.append(track, marker, rngTh);
      compactBox.appendChild(meter);

      const cSub = document.createElement('div');
      cSub.className = 'ctx-sub';
      const subLeft = document.createElement('span');
      subLeft.innerHTML = `当前上下文 <b id="agyCtxPctVal">${pct}%${ctx?.compacted ? ' (已压缩)' : ''}</b>`;
      const subRight = document.createElement('span');
      subRight.innerHTML = `> <b id="agyThVal">${thresh}%</b> 结束自动压缩`;
      cSub.append(subLeft, subRight);
      compactBox.appendChild(cSub);

      rngTh.onpointerdown = () => { studioDragging = true; };
      rngTh.onpointerup = () => { studioDragging = false; };
      rngTh.onpointercancel = () => { studioDragging = false; };
      rngTh.oninput = () => {
        const v = Math.max(40, Math.min(95, Math.round(Number(rngTh.value))));
        rngTh.value = String(v);
        localRev++;
        marker.style.left = `${v}%`;
        subRight.querySelector('#agyThVal').textContent = `${v}%`;
        const livePct = Math.min(100, Math.round(telemetry?.context?.contextPct || 0));
        fill.style.background = livePct > v ? 'linear-gradient(90deg,#f59e0b,#ef4444)' : 'linear-gradient(90deg,#2563eb,#38bdf8)';
        settings = { ...settings, autoCompactThreshold: v };
      };
      rngTh.onchange = () => {
        studioDragging = false;
        const v = Math.max(40, Math.min(95, Math.round(Number(rngTh.value))));
        rngTh.value = String(v);
        const patch = { autoCompactThreshold: v, ...(settings.autoCompactEnabled ? {} : { autoCompactEnabled: true }) };
        pushSetting(patch);
        showToast(`已设置上下文 > ${v}% 时对话结束自动压缩`);
      };
      box.appendChild(compactBox);
      } // end contextCompactEnabled

      // Quick Toggles
      const checks = document.createElement('div');
      checks.className = 'quick-checks';
      const toggles = [
        ...(s.appearanceEnabled !== false ? [['readingSurface', '阅读护眼玻璃', s.readingSurface !== false]] : []),
        ['autoChinese', '中文界面', s.autoChinese !== false],
        ['geminiModelPicker', '星尘模型滑条', s.geminiModelPicker !== false],
        ['showLiveThoughtChain', '实时思维链', s.showLiveThoughtChain !== false],
      ];
      for (const [k, label, on] of toggles) {
        const p = document.createElement('button');
        p.type = 'button';
        p.className = 'chk-pill' + (on ? ' on' : '');
        p.textContent = (on ? '✓ ' : '') + label;
        p.onclick = () => pushSetting({ [k]: !on });
        checks.appendChild(p);
      }
      const langPill = document.createElement('button');
      langPill.type = 'button';
      langPill.className = 'chk-pill' + (s.uiLanguage && s.uiLanguage !== 'auto' ? ' on' : '');
      langPill.setAttribute('data-i18n-skip', '1');
      langPill.textContent = isEnUi() ? '🌐 中文' : '🌐 EN';
      langPill.title = isEnUi() ? 'Switch plugin UI to Simplified Chinese' : 'Switch plugin UI to English';
      langPill.onclick = () => pushSetting({ uiLanguage: isEnUi() ? 'zh-CN' : 'en' });
      checks.appendChild(langPill);
      const pxSnap = telemetry?.proxy;
      if (pxSnap && s.noTunModuleEnabled !== false && (pxSnap.enabled || pxSnap.running?.injected)) {
        const pxPill = document.createElement('button');
        pxPill.type = 'button';
        const pxLive = Boolean(pxSnap.running?.injected);
        pxPill.className = 'chk-pill' + (pxLive || pxSnap.enabled ? ' on' : '');
        pxPill.textContent = pxLive ? '✓ 免 TUN 运行中' : (pxSnap.enabled ? '🌐 免 TUN · 待重启' : '🌐 免 TUN 代理');
        pxPill.title = '切换到「用量速览」管理免 TUN 代理与桌面快捷方式';
        pxPill.onclick = () => {
          studioActiveTab = 'usage';
          renderStudioContent();
          repositionStudio();
        };
        checks.appendChild(pxPill);
      }
      box.appendChild(checks);
    } else {
      // Tab 2: Live Context & Quota Usage Summary
      const head = document.createElement('div');
      head.className = 'u-row';
      head.innerHTML = `<strong>上下文窗口</strong><span>${fmtTok(ctx.usedContext || 0)} / ${fmtTok(ctx.maxContext || 200000)} (${pct}%${ctx.compacted ? ' · 已压缩' : ''})</span>`;
      const bar = document.createElement('div');
      bar.className = 'bar';
      bar.innerHTML = `<i style="width:${pct}%"></i>`;
      box.append(head, bar);
      const rows = [
        ['缓存读取', `${fmtTok(ctx.cachedIn || 0)}${ctx.cacheHitPct != null ? ` (${ctx.cacheHitPct}%)` : ''}`],
        ['未缓存输入', fmtTok(ctx.uncachedIn || 0)],
        ['思考 Token', fmtTok(ctx.thinkTokens || 0)],
        ['回复输出', fmtTok(ctx.replyTokens || 0)],
        ['最近生成速率', ctx.speedTokPerSec ? `${ctx.speedTokPerSec} tok/s` : '—'],
      ];
      for (const [k, v] of rows) {
        const r = document.createElement('div');
        r.className = 'u-row';
        r.innerHTML = `<span class="muted">${k}</span><span>${v}</span>`;
        box.appendChild(r);
      }
      const quotaGroups = collectQuotaWindows(quotas);
      if (quotaGroups.length) {
        const ql = document.createElement('div');
        ql.className = 'sec-label';
        ql.textContent = '模型配额与重置时间';
        box.appendChild(ql);
        for (const g of quotaGroups.slice(0, 3)) {
          const gBox = document.createElement('div');
          gBox.style.cssText = 'margin-bottom:7px;padding:7px 9px;border-radius:10px;background:' + (dark ? 'rgba(255,255,255,0.04)' : 'rgba(15,23,42,0.035)') + ';border:1px solid ' + (dark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.07)') + ';';
          let html = `<div style="font-size:11px;font-weight:700;margin-bottom:4px;">${escHtml(g.name)}</div>`;
          for (const w of g.windows) {
            const resetTxt = fmtResetTime(w.resetTime, false) || (w.pct >= 100 ? '满额' : '');
            const barCol = w.pct <= 20 ? '#ef4444' : w.pct <= 50 ? '#f59e0b' : 'linear-gradient(90deg,#2563eb,#38bdf8)';
            html += `<div style="margin-top:4px;">
              <div style="display:flex;justify-content:space-between;align-items:baseline;gap:6px;font-size:10.5px;margin-bottom:2px;">
                <span class="muted">${escHtml(w.label)} <b style="color:${dark ? '#f1f5f9' : '#0f172a'};">${w.pct}%</b></span>
                <span class="muted" style="font-size:10px;">${escHtml(resetTxt)}</span>
              </div>
              <div class="bar" style="margin:2px 0 0;height:5px;"><i style="width:${w.pct}%;background:${barCol};"></i></div>
            </div>`;
          }
          gBox.innerHTML = html;
          box.appendChild(gBox);
        }
      }
      // Compact No-TUN Proxy Bridge card inside Quick Studio Usage tab
      const px = telemetry?.proxy;
      if (px && s.noTunModuleEnabled !== false) {
        const pxBox = document.createElement('div');
        pxBox.style.cssText = 'margin-top:8px;padding:8px 10px;border-radius:11px;background:' + (dark ? 'rgba(255,255,255,0.045)' : 'rgba(15,23,42,0.038)') + ';border:1px solid ' + (dark ? 'rgba(255,255,255,0.1)' : 'rgba(15,23,42,0.08)') + ';';
        const pxRunning = Boolean(px.running?.injected);
        const pxEnabled = Boolean(px.enabled);
        const pxUrl = px.running?.proxyUrl || px.effectiveProxy?.url || '未检测到代理';
        const stBadgeColor = pxRunning ? (dark ? '#6ee7b7' : '#047857') : pxEnabled ? (dark ? '#fcd34d' : '#b45309') : (dark ? '#94a3b8' : '#64748b');
        const stBadgeTxt = pxRunning ? '✓ 已免 TUN' : pxEnabled ? '待重启生效' : '未启用';
        const supportsDesk = px.platform === 'win32' || px.platform === 'darwin' || px.platform === 'linux';
        const deskName = px.desktopShortcutName || 'Antigravity (免 TUN)';
        pxBox.innerHTML = `<div style="display:flex;align-items:center;justify-content:space-between;gap:6px;margin-bottom:4px;">
          <span style="font-size:11px;font-weight:700;">🌐 免 TUN 代理</span>
          <span style="font-size:10px;font-weight:600;color:${stBadgeColor};">${escHtml(stBadgeTxt)}</span>
        </div>
        <div class="muted" style="font-size:10px;margin-bottom:4px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escHtml(pxUrl)}${px.tun?.active ? (pxRunning ? ' · 可关 TUN' : ' · 当前 TUN 开启') : ' · TUN 已关'}</div>
        ${px.desktopShortcut
          ? `<div class="muted" style="font-size:10px;margin-bottom:6px;line-height:1.4;">${pxRunning ? `✓ 桌面「${escHtml(deskName)}」已就绪，以后直接双击打开即可` : `📌 桌面已生成「${escHtml(deskName)}」，关 TUN 后双击启动或点重启`}</div>`
          : (supportsDesk ? `<div class="muted" style="font-size:10px;margin-bottom:6px;line-height:1.4;">可生成桌面「${escHtml(deskName)}」，关闭 TUN 后双击即用</div>` : '')}`;
        const pxActs = document.createElement('div');
        pxActs.style.cssText = 'display:flex;align-items:center;gap:5px;flex-wrap:wrap;';
        const btnTog = document.createElement('button');
        btnTog.type = 'button';
        btnTog.className = 'auto-switch' + (pxEnabled ? ' on' : '');
        btnTog.textContent = pxEnabled ? '已开启' : '开启免 TUN';
        btnTog.onclick = () => {
          btnTog.textContent = '应用中...';
          invokeSidecar({ action: 'proxyToggle', enabled: !pxEnabled });
        };
        const btnTest = document.createElement('button');
        btnTest.type = 'button';
        btnTest.className = 'mini-btn';
        btnTest.textContent = '测速';
        btnTest.onclick = () => {
          btnTest.textContent = '测速中...';
          invokeSidecar({ action: 'proxyTest' });
        };
        pxActs.append(btnTog, btnTest);
        if (supportsDesk && !px.desktopShortcut) {
          const btnDesk = document.createElement('button');
          btnDesk.type = 'button';
          btnDesk.className = 'mini-btn';
          btnDesk.textContent = '生成桌面图标';
          btnDesk.onclick = () => {
            btnDesk.textContent = '生成中...';
            invokeSidecar({ action: 'proxyEnsureDesktop' });
          };
          pxActs.appendChild(btnDesk);
        }
        if (supportsDesk) {
          const smOn = Boolean(px.startMenuShortcutEnabled ?? settings.noTunStartMenuShortcut);
          const smLbl = px.platform === 'darwin' ? '应用程序' : px.platform === 'linux' ? '应用菜单' : '开始菜单';
          const btnSm = document.createElement('button');
          btnSm.type = 'button';
          btnSm.className = 'auto-switch' + (smOn ? ' on' : '');
          btnSm.title = smOn ? `点击从${smLbl}移除免 TUN 快捷方式` : `同时往${smLbl}发一份免 TUN 快捷方式`;
          btnSm.textContent = smOn ? `✓ ${smLbl}` : `+ ${smLbl}`;
          btnSm.onclick = () => {
            btnSm.textContent = '同步中...';
            settings = { ...settings, noTunStartMenuShortcut: !smOn };
            invokeSidecar({ action: 'proxyToggleStartMenu', enabled: !smOn });
          };
          pxActs.appendChild(btnSm);
        }
        if (pxEnabled && !pxRunning && supportsDesk) {
          const btnRs = document.createElement('button');
          btnRs.type = 'button';
          btnRs.className = 'mini-btn';
          let armed = false;
          btnRs.textContent = '重启生效';
          btnRs.onclick = () => {
            if (!armed) {
              armed = true;
              btnRs.textContent = '确认重启?';
              showToast('再次点击「确认重启?」将重启 Antigravity 进入免 TUN 模式');
              return;
            }
            btnRs.textContent = '重启中...';
            invokeSidecar({ action: 'proxyRestart' });
          };
          pxActs.appendChild(btnRs);
        }
        pxBox.appendChild(pxActs);
        box.appendChild(pxBox);
      }
      // Subtle version & manual update check footer in Usage tab
      const uFoot = document.createElement('div');
      uFoot.className = 'upd-foot';
      const curVer = upd?.currentVersion ? `v${upd.currentVersion}` : 'AGY Beautify';
      const stTxt = upd?.hasUpdate
        ? `发现新版 v${upd.latestVersion}`
        : upd?.status === 'updating'
          ? '正在更新...'
          : upd?.status === 'checking'
            ? '正在检查更新...'
            : upd?.status === 'up-to-date'
              ? `${curVer} · 已是最新`
              : curVer;
      uFoot.innerHTML = `<span>${escHtml(stTxt)}</span>`;
      const actLink = document.createElement('button');
      actLink.type = 'button';
      actLink.className = 'upd-link';
      if (upd?.hasUpdate) {
        actLink.textContent = `⬆ 一键更新 v${upd.latestVersion}`;
        actLink.onclick = () => {
          actLink.textContent = '更新中...';
          showToast(`正在下载并更新至 v${upd.latestVersion}...`);
          invokeSidecar({ action: 'installUpdate' });
        };
      } else {
        actLink.textContent = '🔄 检查更新';
        actLink.onclick = () => {
          actLink.textContent = '检查中...';
          invokeSidecar({ action: 'checkUpdate' });
        };
      }
      uFoot.appendChild(actLink);
      box.appendChild(uFoot);
    }
    localizeOwnRoot(shadow);
    if (isFirstMount) repositionStudio();
  };

  const updateStudioTelemetryInPlace = () => {
    if (!studioPopoverHost) return;
    if (studioActiveTab !== 'beautify') {
      if (!studioDragging) { renderStudioContent(); repositionStudio(); }
      return;
    }
    const shadow = studioPopoverHost.shadowRoot;
    const pct = Math.min(100, Math.round(telemetry?.context?.contextPct || 0));
    const thresh = Math.round(Number(settings.autoCompactThreshold ?? 80));
    const fill = shadow?.getElementById('agyCtxFill');
    const lbl = shadow?.getElementById('agyCtxPctVal');
    if (fill) {
      fill.style.width = `${pct}%`;
      fill.style.background = pct > thresh ? 'linear-gradient(90deg,#f59e0b,#ef4444)' : 'linear-gradient(90deg,#2563eb,#38bdf8)';
    }
    if (lbl) lbl.textContent = `${pct}%${telemetry?.context?.compacted ? uiTr(' (已压缩)', ' (compacted)') : ''}`;
  };

  const repositionStudio = () => {
    if (!studioPopoverHost) return;
    const box = studioPopoverHost.shadowRoot?.querySelector('.studio');
    if (!box) return;
    applyBoundedPopoverPosition(box, {
      anchorEl: studioAnchorEl || capsuleHost,
      preferredWidth: 342,
      align: 'center',
      pad: 10,
      minWidth: 240,
    });
  };

  const toggleStudioPopover = anchorEl => {
    if (studioPopoverHost) {
      closeStudioPopover();
      return;
    }
    closeModelPopover();
    closeDshDrawer();
    studioAnchorEl = anchorEl;
    studioPopoverHost = document.createElement('div');
    studioPopoverHost.id = 'agy-beautify-studio-host';
    studioPopoverHost.style.cssText = 'position:fixed;inset:0;z-index:2147483646;pointer-events:none;';
    studioPopoverHost.attachShadow({ mode: 'open' });
    document.documentElement.appendChild(studioPopoverHost);
    syncPopoverFlag();
    renderStudioContent();
    repositionStudio();
    document.addEventListener('pointerdown', onStudioOutsideDown, true);
    document.addEventListener('keydown', onStudioKeyDown, true);
  };

  let capsuleHost = null;
  let lastCapsuleSig = '';
  const findMainFooterLeft = () => {
    const nonMain = '[data-side-panel-composer], [data-testid="side-question-tab-content"], [data-testid="subagent-tab-composer"], [data-testid="voice-dock-composer"]';
    for (const el of document.querySelectorAll('.agy-composer-footer > div:first-child')) {
      if (el.closest(nonMain)) continue;
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) return el;
    }
    return null;
  };

  const hasSiblingAgyCapsule = footer => {
    const ext = footer?.querySelector('#agy-capsule-host');
    if (!ext) return false;
    return Boolean(ext.shadowRoot?.childElementCount || ext.childElementCount);
  };

  const syncContextCapsule = () => {
    if (disposed || settings.showContextCapsule === false) {
      capsuleHost?.remove();
      capsuleHost = null;
      return;
    }
    const footer = findMainFooterLeft();
    if (!footer) return;
    if (!capsuleHost || !capsuleHost.isConnected || capsuleHost.parentElement !== footer) {
      capsuleHost?.remove();
      capsuleHost = document.createElement('div');
      capsuleHost.id = 'agy-beautify-capsule-host';
      capsuleHost.style.cssText = 'display:inline-flex;align-items:center;margin-left:5px;position:relative;';
      capsuleHost.attachShadow({ mode: 'open' });
      footer.appendChild(capsuleHost);
      lastCapsuleSig = '';
    }
    const shadow = capsuleHost.shadowRoot;
    const dark = isDarkTheme();
    const glassStyle = settings.glassStyle || 'liquid';
    const isLiquid = glassStyle === 'liquid';
    const isSolid = glassStyle === 'solid';
    const ctx = telemetry?.context;
    const quotas = Array.isArray(telemetry?.quotas) ? telemetry.quotas : [];
    const pct = ctx ? Math.min(100, Math.round(ctx.contextPct || 0)) : 0;
    const ringColor = pct >= 90 ? '#ef4444' : pct >= 70 ? '#f59e0b' : '#38bdf8';
    const dashTotal = 40.84;
    const dashOffset = dashTotal * (1 - pct / 100);
    const quotaGroups = collectQuotaWindows(quotas);
    const firstWin = quotaGroups[0]?.windows?.[0] || null;
    const quotaPct = firstWin ? firstWin.pct : null;
    const soonestReset = pickPrimaryReset(quotas);
    const resetShort = soonestReset ? fmtResetTime(soonestReset.resetTime, true) : '';
    const resetTipLines = quotaGroups.flatMap(g =>
      g.windows.map(w => `${g.name} · ${w.label}: ${w.pct}%${w.resetTime ? ' · ' + fmtResetTime(w.resetTime, false) : (w.pct >= 100 ? ' · 满额' : '')}`),
    );
    const pillTitle = [
      uiTr('点击打开 AGY Beautify 美化与用量快捷面板', 'Click to open AGY Beautify Quick Studio & Usage')
        + (ctx?.compacted ? uiTr('（当前上下文已压缩）', ' (context compacted)') : ''),
      ...resetTipLines.map(trUiStr),
    ].join('\n');
    const useCompact = settings.compactCapsule === 'compact'
      || (settings.compactCapsule !== 'full' && hasSiblingAgyCapsule(footer));
    const skin = settings.themeSkin || 'default';
    const activeFont = getActiveFontPack();
    const capSig = `${getUiLang()}:${dark}:${skin}:${activeFont.key}:${settings.customFontFamily || ''}:${glassStyle}:${pct}:${ctx?.compacted ? 1 : 0}:${ctx?.usedContext || 0}:${ctx?.speedTokPerSec || ''}:${quotaPct}:${resetShort}:${useCompact}:${settings.showQuotaInFooter !== false}`;
    if (capSig === lastCapsuleSig) return;
    lastCapsuleSig = capSig;

    const pillRadius = skin === 'pixel-art' ? '0px' : skin === 'cyberpunk' ? '5px' : '999px';
    const pillBorder = skin === 'pixel-art'
      ? '2px solid #9bbc0f'
      : skin === 'cyberpunk'
        ? '1px solid rgba(0,245,255,0.44)'
        : skin === 'organic-biophilic'
          ? '1px solid rgba(93,107,77,0.3)'
          : `1px solid ${dark ? (isLiquid ? 'rgba(255,255,255,0.18)' : 'rgba(148,163,184,0.24)') : (isLiquid ? 'rgba(255,255,255,0.86)' : 'rgba(15,23,42,0.12)')}`;
    const pillBg = skin === 'pixel-art'
      ? '#164016'
      : skin === 'cyberpunk'
        ? 'linear-gradient(135deg, rgba(14,16,34,0.88), rgba(9,11,24,0.82))'
        : skin === 'organic-biophilic'
          ? 'rgba(252,249,242,0.92)'
          : isSolid
            ? (dark ? '#172033' : '#ffffff')
            : dark
              ? (isLiquid ? 'linear-gradient(135deg, rgba(36,44,72,0.72), rgba(22,28,48,0.62))' : 'rgba(24,29,46,0.84)')
              : (isLiquid ? 'linear-gradient(135deg, rgba(255,255,255,0.78), rgba(240,246,255,0.62))' : 'rgba(255,255,255,0.88)');
    const pillShadow = skin === 'pixel-art'
      ? '2px 2px 0 #071d07'
      : skin === 'cyberpunk'
        ? '0 0 10px rgba(0,245,255,0.14)'
        : isSolid ? 'none' : dark ? 'inset 0 1px 0 rgba(255,255,255,0.16)' : '0 2px 8px rgba(15,23,42,0.06), inset 0 1px 0 rgba(255,255,255,0.92)';
    const pillFg = skin === 'pixel-art' ? '#d4f758' : skin === 'organic-biophilic' ? '#2c3623' : (dark ? '#e2e8f0' : '#1e293b');
    const pillMuted = skin === 'pixel-art' ? '#8bac0f' : skin === 'organic-biophilic' ? '#5d6b4d' : (dark ? '#94a3b8' : '#64748b');
    const pillRst = skin === 'pixel-art' ? '#c5ea48' : skin === 'cyberpunk' ? '#00f5ff' : skin === 'organic-biophilic' ? '#3e5a2e' : (dark ? '#7dd3fc' : '#0369a1');
    const pillFont = activeFont.ui;

    shadow.innerHTML = `
      <style>
        .wrap { position:relative; display:inline-flex; align-items:center; font-family:${pillFont}; }
        .pill {
          display:inline-flex; align-items:center; gap:5px; height:25px; padding:0 9px;
          border-radius:${pillRadius};
          border:${pillBorder};
          background:${pillBg};
          box-shadow:${pillShadow};
          color:${pillFg}; font-size:11.5px; cursor:pointer;
          backdrop-filter:${isSolid || skin === 'pixel-art' ? 'none' : isLiquid ? 'blur(14px) saturate(175%)' : 'blur(8px)'}; white-space:nowrap;
          transition:border-color .15s ease, transform .14s ease;
        }
        .pill:hover { border-color: ${skin === 'pixel-art' ? '#d8fb62' : skin === 'cyberpunk' ? '#e879f9' : skin === 'organic-biophilic' ? '#3e4a32' : 'rgba(99,102,241,0.58)'}; transform: translateY(-0.5px); }
        .spark { font-size: 10.5px; background: ${skin === 'pixel-art' ? 'linear-gradient(135deg,#9bbc0f,#d8fb62)' : skin === 'cyberpunk' ? 'linear-gradient(135deg,#e879f9,#00f5ff)' : skin === 'organic-biophilic' ? 'linear-gradient(135deg,#5d6b4d,#3e4a32)' : 'linear-gradient(135deg,#3b82f6,#8b5cf6)'}; -webkit-background-clip: text; -webkit-text-fill-color: transparent; font-weight: 700; }
        .sep { opacity:0.32; }
        .muted { color:${pillMuted}; }
        .spd { font-weight:700; font-variant-numeric:tabular-nums; color:${skin === 'pixel-art' ? '#d8fb62' : (ctx?.speedTokPerSec || 0) >= 60 ? (dark ? '#34d399' : '#059669') : (ctx?.speedTokPerSec || 0) >= 30 ? (dark ? '#38bdf8' : '#0284c7') : (ctx?.speedTokPerSec || 0) >= 15 ? (dark ? '#fbbf24' : '#d97706') : (dark ? '#fb7185' : '#e11d48')}; }
        .rst { display:inline-flex; align-items:center; gap:2.5px; color:${pillRst}; font-weight:600; font-size:11px; }
      </style>
      <div class="wrap">
        <button type="button" class="pill" title="${escHtml(pillTitle)}">
          <span class="spark">✦</span>
          <svg width="13" height="13" viewBox="0 0 18 18" style="transform:rotate(-90deg)">
            <circle cx="9" cy="9" r="6.5" fill="none" stroke="rgba(148,163,184,0.28)" stroke-width="2.4"/>
            <circle cx="9" cy="9" r="6.5" fill="none" stroke="${ringColor}" stroke-width="2.4" stroke-linecap="round" stroke-dasharray="${dashTotal}" stroke-dashoffset="${dashOffset.toFixed(2)}"/>
          </svg>
          <span>${pct}%</span>
          ${!useCompact ? `<span class="muted">${fmtTok(ctx?.usedContext || 0)}</span>` : ''}
          ${!useCompact && ctx?.speedTokPerSec ? `<span class="sep">·</span><span class="spd">⚡ ${ctx.speedTokPerSec} t/s</span>` : ''}
          ${!useCompact && settings.showQuotaInFooter !== false && quotaPct !== null ? `<span class="sep">·</span><span>额度 ${quotaPct}%</span>` : ''}
          ${settings.showQuotaInFooter !== false && resetShort ? `<span class="sep">·</span><span class="rst">↻ ${escHtml(resetShort)}</span>` : ''}
        </button>
      </div>
    `;
    const btn = shadow.querySelector('.pill');
    if (btn) {
      btn.onclick = ev => {
        ev.stopPropagation();
        toggleStudioPopover(capsuleHost);
      };
    }
    localizeOwnRoot(shadow);
  };

  // ---------------- Module 13: Conversation-Attached External CLI Subagent Control Window ----------------
  let dshPillHost = null;
  let dshDrawerHost = null;
  let lastDshPillSig = '';
  let lastDshDrawerBodySig = '';
  let dshDrawerPinned = false;
  let dshDrawerModelFilter = 'free';
  let dshDrawerResumeSid = '';
  let dshDrawerRoleId = '';

  let lastSyncedDshConvId = null;

  // Strictly bind to the live DOM conversationId; empty string means a brand-new unsent draft (NEVER hijack previous conv!)
  const getActiveDshConvId = () => {
    try {
      return api.readConversationId?.() || '';
    } catch {}
    return '';
  };

  const resolveLocalDshEffective = (ext, liveConvId) => {
    if (!ext || !ext.moduleEnabled) return false;
    const cid = String(liveConvId || '').trim();
    if (cid) {
      if (ext.sessionOverrides && Object.prototype.hasOwnProperty.call(ext.sessionOverrides, cid)) {
        return Boolean(ext.sessionOverrides[cid]);
      }
      if (ext.conversationId === cid && typeof ext.effective === 'boolean') {
        return ext.effective;
      }
      return Boolean(ext.globalEnabled);
    }
    if (typeof ext.pendingDraftOverride === 'boolean') return ext.pendingDraftOverride;
    return Boolean(ext.globalEnabled);
  };

  const insertTextToMainComposer = (text, toastMsg = '✓ 已填入当前对话框，按回车即可发送') => {
    const clean = String(text || '').trim();
    if (!clean) return false;
    const ib = document.querySelector('[data-testid="agent-input-box"]');
    const editor = ib?.querySelector('[contenteditable="true"]');
    if (!editor) {
      showToast('未找到当前对话输入框，已复制到剪贴板');
      try { navigator.clipboard?.writeText(clean); } catch {}
      return false;
    }
    try {
      editor.focus();
      document.execCommand('insertText', false, clean);
      if (toastMsg) showToast(toastMsg);
      return true;
    } catch {
      try { navigator.clipboard?.writeText(clean); } catch {}
      showToast('已复制到剪贴板，请直接粘贴进对话框');
      return false;
    }
  };

  // ---------------- Module 14: Remote Control & Approval Helpers (Feishu / WeCom) ----------------
  const findMainComposerBox = () => {
    const nonMain = '[data-side-panel-composer], [data-testid="side-question-tab-content"], [data-testid="subagent-tab-composer"], [data-testid="voice-dock-composer"]';
    for (const ib of document.querySelectorAll('[data-testid="agent-input-box"]')) {
      if (ib.closest(nonMain)) continue;
      const r = ib.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) return ib;
    }
    return document.querySelector('[data-testid="agent-input-box"]');
  };

  const readCurrentConvTitle = () => {
    const raw = String(document.title || '').replace(/\s*[-–—]\s*Antigravity\s*$/i, '').trim();
    if (!raw || /^Antigravity$/i.test(raw)) return { title: '', workspaceHint: '' };
    const sepIdx = raw.lastIndexOf(' - ');
    if (sepIdx > 0) {
      const left = raw.slice(0, sepIdx).trim();
      const right = raw.slice(sepIdx + 3).trim();
      const ws = /^Outside of Project$/i.test(right) ? '全局对话' : right;
      return { title: left, workspaceHint: ws };
    }
    return { title: raw, workspaceHint: '' };
  };

  const readSidebarConversations = () => {
    const out = [];
    const seen = new Set();
    for (const row of document.querySelectorAll('[data-testid="conversation-row-sidebar"]')) {
      const a = row.querySelector('a[href*="/c/"]');
      const href = a?.getAttribute('href') || '';
      const m = href.match(/\/c\/([0-9a-f-]{36})/i);
      const id = m?.[1] || row.getAttribute('data-conversation-id') || '';
      if (!id || seen.has(id)) continue;
      seen.add(id);
      const rawLines = String(row.innerText || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean);
      const title = rawLines[0] || '';
      out.push({ id, title, href: href || `/c/${id}` });
      if (out.length >= 20) break;
    }
    return out;
  };

  const extractCleanLastReply = () => {
    const responses = [...document.querySelectorAll('[data-testid="agent-response"]')];
    const lastResp = responses.length ? responses[responses.length - 1] : null;
    if (!lastResp) {
      const planners = [...document.querySelectorAll('[data-testid="planner-response-text"]')];
      const lp = planners.length ? planners[planners.length - 1] : null;
      return (lp?.innerText || lp?.textContent || '').trim().slice(0, 1800);
    }
    const planners = [...lastResp.querySelectorAll('[data-testid="planner-response-text"]')];
    if (planners.length) {
      const txt = planners
        .map(el => (el.innerText || el.textContent || '').trim())
        .filter(Boolean)
        .join('\n\n')
        .trim();
      if (txt) return txt.slice(0, 1800);
    }
    return (lastResp.innerText || lastResp.textContent || '')
      .replace(/^\s*(?:Agent\s+said|Agent\s+回复)\s*[:：]?\s*/i, '')
      .trim()
      .slice(0, 1800);
  };

  const findPendingApprovalButton = () => {
    const scope = document.querySelector('[data-testid="conversation-view"]') || document.body;
    const approveRe = /^(Allow|Approve|Accept|Confirm|Run|Yes|允许|同意|批准|继续|确认|运行|放行|执行)(\b|\s|$)/i;
    const rejectRe = /^(Deny|Reject|Decline|Cancel|Dismiss|Skip|No|拒绝|取消|不允许|跳过|否|中止)(\b|\s|$)/i;
    const approvalBoxSel = '[role="dialog"], [role="alertdialog"], [data-testid*="approval" i], [data-testid*="permission" i], [data-testid*="confirm" i], [data-testid*="consent" i]';
    const isVis = el => {
      if (!el) return false;
      const r = el.getBoundingClientRect();
      if (r.width < 28 || r.height < 18 || r.top < 50 || r.bottom > window.innerHeight - 60) return false;
      const cs = getComputedStyle(el);
      return cs.display !== 'none' && cs.visibility !== 'hidden' && Number(cs.opacity || '1') > 0;
    };
    const btns = [...scope.querySelectorAll('button')].filter(b => {
      if (b.disabled || b.closest('[id^="agy-beautify-"], [data-testid="planner-response-text"], pre, code')) return false;
      if (!isVis(b)) return false;
      const txt = (b.textContent || '').trim();
      if (!approveRe.test(txt) || txt.length > 28) return false;
      if (b.closest(approvalBoxSel)) return true;
      // Require a paired reject/deny/cancel sibling button in the immediate action bar so ordinary "Run"/"Confirm" buttons never false-trigger
      const bar = b.parentElement?.parentElement || b.parentElement;
      if (!bar) return false;
      return [...bar.querySelectorAll('button')].some(other => {
        if (other === b || other.disabled) return false;
        const ot = (other.textContent || '').trim();
        return ot.length <= 28 && rejectRe.test(ot) && isVis(other);
      });
    });
    return btns.length ? btns[btns.length - 1] : null;
  };

  let wasApprovalVisible = false;
  let lastApprovalConvId = null;
  const checkImApprovalTick = () => {
    if (disposed || !settings.imBridgeEnabled || settings.imNotifyOnApproval === false) {
      wasApprovalVisible = false;
      return;
    }
    const curCid = api.readConversationId() || '';
    const btn = findPendingApprovalButton();
    const hasNow = Boolean(btn);
    if (lastApprovalConvId === null || curCid !== lastApprovalConvId) {
      lastApprovalConvId = curCid;
      wasApprovalVisible = hasNow;
      return;
    }
    if (hasNow && !wasApprovalVisible) {
      const label = (btn.textContent || '').trim();
      const card = btn.closest('[data-testid], section, article, div');
      const hint = (card?.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 220);
      const tInfo = readCurrentConvTitle();
      invokeSidecar({
        action: 'imNotifyApprovalPending',
        convId: curCid,
        convTitle: tInfo.title || '',
        label,
        promptHint: hint,
      });
    }
    wasApprovalVisible = hasNow;
  };

  const remoteSendPrompt = async (text, { submit = true } = {}) => {
    const clean = String(text || '').trim();
    if (!clean) return { ok: false, error: '消息内容为空' };
    const ib = findMainComposerBox();
    const editor = ib?.querySelector('[contenteditable="true"]');
    if (!editor) return { ok: false, error: '未找到活跃的 Antigravity 对话输入框' };
    try {
      editor.focus();
      document.execCommand('insertText', false, clean);
      const tInfo = readCurrentConvTitle();
      if (!submit) {
        showToast('✓ 已填入编排配方，补充你的需求后回车即可执行');
        return { ok: true, submitted: false, convId: api.readConversationId() || '', title: tInfo.title, workspaceHint: tInfo.workspaceHint };
      }
      await new Promise(r => setTimeout(r, 150));
      const sendBtn = ib.querySelector('button[data-testid="send-button"], button[aria-label*="Send" i], button[aria-label*="发送"]');
      if (sendBtn && !sendBtn.disabled) {
        sendBtn.click();
      } else {
        editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }));
      }
      showToast('📱 已收到远程消息并投递到当前对话');
      return { ok: true, submitted: true, convId: api.readConversationId() || '', title: tInfo.title, workspaceHint: tInfo.workspaceHint };
    } catch (err) {
      return { ok: false, error: err?.message || '写入输入框失败' };
    }
  };

  const remoteSwitchConversation = async targetConvId => {
    const cid = String(targetConvId || '').trim();
    if (!/^[0-9a-zA-Z_-]{6,80}$/.test(cid)) return { ok: false, error: '无效的对话 ID' };
    const cur = api.readConversationId() || '';
    if (cur === cid) {
      const tInfo = readCurrentConvTitle();
      return { ok: true, already: true, convId: cur, title: tInfo.title, workspaceHint: tInfo.workspaceHint };
    }
    const selector = `a[href="/c/${cid}"], a[href^="/c/${cid}?"]`;
    const link = document.querySelector(selector);
    if (link) {
      link.click();
    } else {
      const keepSearch = location.search || '';
      location.assign(`/c/${encodeURIComponent(cid)}${keepSearch}`);
      return { ok: true, navigating: true, convId: cid, title: '', workspaceHint: '' };
    }
    const deadline = Date.now() + 2600;
    while (Date.now() < deadline) {
      await new Promise(r => setTimeout(r, 140));
      if (api.readConversationId() === cid && findMainComposerBox()) break;
    }
    const tInfo = readCurrentConvTitle();
    showToast(`📱 已远程切换对话：${tInfo.title || cid.slice(0, 8)}`);
    return { ok: true, convId: api.readConversationId() || cid, title: tInfo.title, workspaceHint: tInfo.workspaceHint };
  };

  const remoteNewConversation = async (initialPrompt = '') => {
    const prevId = api.readConversationId() || '';
    const newBtn = document.querySelector('[data-testid="new-conversation-button"], a[href="/"]');
    if (newBtn) {
      newBtn.click();
    } else {
      location.assign(`/${location.search || ''}`);
      return { ok: true, navigating: true, submitted: false, convId: '', title: '新对话' };
    }
    const deadline = Date.now() + 2400;
    while (Date.now() < deadline) {
      await new Promise(r => setTimeout(r, 150));
      const nowId = api.readConversationId() || '';
      if (nowId !== prevId && findMainComposerBox()) break;
    }
    const cleanPrompt = String(initialPrompt || '').trim();
    if (cleanPrompt) {
      await new Promise(r => setTimeout(r, 180));
      const sent = await remoteSendPrompt(cleanPrompt, { submit: true });
      if (!sent?.ok) return { ok: false, error: sent?.error || '新建对话后投递首条指令失败' };
      await new Promise(r => setTimeout(r, 450));
      const tInfo = readCurrentConvTitle();
      return {
        ok: true,
        submitted: true,
        convId: api.readConversationId() || sent.convId || '',
        title: tInfo.title || sent.title || '新对话',
        workspaceHint: tInfo.workspaceHint || sent.workspaceHint || '',
      };
    }
    const tInfo = readCurrentConvTitle();
    showToast('📱 已远程新建空白对话');
    return { ok: true, submitted: false, convId: api.readConversationId() || '', title: tInfo.title || '新对话', workspaceHint: tInfo.workspaceHint };
  };

  const remoteTriggerAction = async kind => {
    if (kind === 'compact') {
      const ok = await triggerCompactContext({ auto: false });
      return { ok, error: ok ? '' : '当前无法触发 /compact（可能正在回复或存在草稿）' };
    }
    if (kind === 'cancel') {
      const btn = document.querySelector('button[data-testid="input-cancel-button"]');
      if (!btn || btn.disabled) return { ok: false, error: '当前没有正在运行的可中止任务' };
      btn.click();
      showToast('📱 已响应远程中止指令');
      return { ok: true };
    }
    if (kind === 'approve') {
      const btn = findPendingApprovalButton();
      if (!btn) return { ok: false, error: '当前页面未检测到待审批按钮' };
      const label = (btn.textContent || '').trim();
      btn.click();
      showToast(`📱 已远程点击审批：${label}`);
      return { ok: true, label };
    }
    return { ok: false, error: `未知动作: ${kind}` };
  };

  const readRemoteSnapshot = () => {
    const ctrl = readComposerControl();
    const busy = isControlBusy(ctrl);
    const approvalBtn = findPendingApprovalButton();
    const lastReplyExcerpt = extractCleanLastReply();
    const modelBtn = document.querySelector('[data-testid="model-selector-trigger"]');
    const tInfo = readCurrentConvTitle();
    return {
      convId: api.readConversationId() || '',
      title: tInfo.title,
      workspaceHint: tInfo.workspaceHint,
      hasFocus: document.hasFocus(),
      busy,
      waitingApproval: Boolean(approvalBtn),
      approvalLabel: approvalBtn ? (approvalBtn.textContent || '').trim() : '',
      modelName: (modelBtn?.textContent || '').trim(),
      lastReplyExcerpt,
      sidebarConversations: readSidebarConversations(),
    };
  };

  const DSH_RECIPES = [
    {
      id: 'research',
      label: '🔍 双路源码调研',
      perm: 'read-only',
      orch: 'balanced',
      prompt: '【我的需求】：\n\n（编排提示：请将相关文件分成 2 组，用 dsh_run(async=true, role="research") 并行做只读调研，要求子代理只返回精简表格与带行号的证据摘录；你仅对最终报告列出的关键结论各做 1 次小范围代码抽查后汇总输出。）',
    },
    {
      id: 'code-test',
      label: '🛠️ 编码+单测并行',
      perm: 'workspace-write',
      orch: 'balanced',
      prompt: '【我的需求】：\n\n（编排提示：请你先定好目录结构与导出接口契约，再用 dsh_run(async=true) 并行派发 2 个子代理：1) coder 直接落盘编写核心业务模块且只返回 <2000 字摘要；2) tester 按同一契约落盘编写单元测试。两路完成后由你用 dsh_status 回收并亲自运行测试验收。）',
    },
    {
      id: 'debug',
      label: '🐛 根因排查',
      perm: 'read-only',
      orch: 'balanced',
      prompt: '【报错/问题现象】：\n\n（编排提示：请派发 dsh_run(async=true, role="debugger") 在只读模式下追踪相关模块与调用链，定位根因与涉及行号后回传精简结论，再由你核验并给出精准修复方案。）',
    },
  ];

  const closeDshDrawer = () => {
    if (!dshDrawerHost) return;
    dshDrawerHost.remove();
    dshDrawerHost = null;
    lastDshDrawerBodySig = '';
    document.removeEventListener('pointerdown', onDshOutsideDown, true);
    document.removeEventListener('keydown', onDshKeyDown, true);
    syncPopoverFlag();
  };

  const onDshOutsideDown = ev => {
    if (!dshDrawerHost || dshDrawerPinned) return;
    const path = typeof ev.composedPath === 'function' ? ev.composedPath() : [ev.target];
    if (path.includes(dshDrawerHost) || (dshPillHost && path.includes(dshPillHost))) return;
    closeDshDrawer();
  };

  const onDshKeyDown = ev => {
    if (ev.key === 'Escape' && dshDrawerHost) closeDshDrawer();
  };

  const repositionDshDrawer = () => {
    if (!dshDrawerHost) return;
    const box = dshDrawerHost.shadowRoot?.querySelector('.dsh-win');
    if (!box) return;
    applyBoundedPopoverPosition(box, {
      anchorEl: dshPillHost || capsuleHost,
      preferredWidth: 446,
      align: 'left-offset',
      pad: 12,
      minWidth: 260,
      narrowAttr: true,
    });
  };

  const updateDshDrawerDynamicBody = () => {
    if (!dshDrawerHost) return;
    const shadow = dshDrawerHost.shadowRoot;
    const bodyEl = shadow?.getElementById('dshBody');
    const hdrBadge = shadow?.getElementById('dshHdrBadge');
    const convTag = shadow?.getElementById('dshConvTag');
    const pinBtn = shadow?.getElementById('dshPinBtn');
    const resumeBar = shadow?.getElementById('dshResumeBar');
    if (!bodyEl) return;
    // Don't rebuild select controls while user is actively interacting with a dropdown inside dshBody
    if (shadow.activeElement && shadow.activeElement.tagName === 'SELECT' && bodyEl.contains(shadow.activeElement)) return;

    const ext = telemetry?.extSubagent || {};
    const mon = telemetry?.taskMonitor || null;
    const convId = getActiveDshConvId();
    const effOn = resolveLocalDshEffective(ext, convId);
    const runCnt = Number(ext.runningCount) || 0;
    const det = ext.detected || {};
    const cat = ext.catalog || { models: [], freeCount: 0, totalCount: 0 };
    const jobs = Array.isArray(ext.convJobs) && ext.convJobs.length > 0
      ? ext.convJobs
      : (Array.isArray(ext.recentJobs) ? ext.recentJobs : []);

    const bodySig = JSON.stringify([
      getUiLang(),
      convId, effOn, ext.globalEnabled, ext.backend, ext.effectiveBackend, ext.dshModelKey, ext.modelRoutingPolicy,
      ext.orchestrationMode, ext.autoSessionReuse, ext.warmSessions, ext.convStats,
      ext.permissionMode, ext.maxConcurrent, ext.cooldownSec, ext.circuitBreakers,
      runCnt, det.installed, det.desktopFreeModelCount, det.mode, ext.codexDetected?.installed, ext.lastPing,
      dshDrawerPinned, dshDrawerModelFilter, dshDrawerResumeSid, dshDrawerRoleId, JSON.stringify(ext.rolePresets || []),
      cat.totalCount, jobs.slice(0, 6),
      mon?.main?.totalTokens, mon?.main?.directToolCount, mon?.main?.dshDispatchCount,
      mon?.dsh?.runs, mon?.dsh?.totalTokens, mon?.timeline?.length,
    ]);
    if (bodySig === lastDshDrawerBodySig) return;
    lastDshDrawerBodySig = bodySig;

    if (hdrBadge) {
      hdrBadge.textContent = runCnt > 0
        ? `运行中 (${runCnt})`
        : effOn ? '✓ 外部子代理已开启' : '🔒 仅内置子代理';
      hdrBadge.className = 'pill-st ' + (runCnt > 0 ? 'run' : effOn ? 'on' : 'off');
    }
    if (convTag) {
      convTag.textContent = convId ? `附属会话 ${convId.slice(0, 8)}` : '新对话草稿（发首条自动绑定）';
    }
    if (pinBtn) {
      pinBtn.classList.toggle('active', dshDrawerPinned);
      pinBtn.title = dshDrawerPinned ? '取消固定（点击外部自动收起）' : '固定窗口（操作页面时不收起）';
    }
    if (resumeBar) {
      if (dshDrawerResumeSid) {
        resumeBar.style.display = 'flex';
        resumeBar.innerHTML = `<span>💬 续接子代理：<code>${escHtml(dshDrawerResumeSid.slice(0, 18))}</code></span><button type="button" class="mini-btn" id="dshClrRes">改为新建</button>`;
        const clr = resumeBar.querySelector('#dshClrRes');
        if (clr) clr.onclick = () => { dshDrawerResumeSid = ''; lastDshDrawerBodySig = ''; updateDshDrawerDynamicBody(); };
      } else {
        resumeBar.style.display = 'none';
      }
    }

    const perm = ext.permissionMode || 'read-only';
    const routePol = ext.modelRoutingPolicy || 'orchestrator-free';
    const orchMode = ext.orchestrationMode || 'balanced';
    const autoReuse = ext.autoSessionReuse !== false;
    const warmCnt = Array.isArray(ext.warmSessions) ? ext.warmSessions.length : 0;
    const cs = ext.convStats || {};
    const convHitLabel = (cs.promptTokens || 0) > 0 ? ` · 输入缓存 ${cs.cacheHitPct || 0}%` : '';
    const curKey = ext.dshModelKey || '';
    const allModels = Array.isArray(cat.models) ? cat.models : [];
    const sortedModels = [...allModels].sort((a, b) => {
      const score = m => (m.free && !m.isPaidOfficial ? 0 : !m.isPaidOfficial ? 1 : 2);
      return score(a) - score(b);
    });
    const modelOptsHtml = sortedModels.map(m => {
      const tag = (m.backend === 'codex-cli' || m.provider === 'codex-cli')
        ? '🧬 Codex · '
        : (m.backend === 'openai-api' || String(m.provider || '').startsWith('api-'))
          ? (m.free ? '🟢 本地API · ' : '🔌 API · ')
          : m.free && !m.isPaidOfficial
            ? '🟢 免费 · '
            : m.isPaidOfficial
              ? '🔴 官方 · '
              : m.creditMultiplier !== null && m.creditMultiplier !== undefined
                ? `🟡 ${m.creditMultiplier}x · `
                : '🔵 ';
      return `<option value="${escHtml(m.key)}" ${m.key === curKey ? 'selected' : ''}>${escHtml(tag + (m.name || m.id) + ' (' + m.provider + ')')}</option>`;
    }).join('') || `<option value="${escHtml(curKey)}">${escHtml(curKey || '请在侧边栏配置 DSH / Codex / OpenAI API')}</option>`;

    const breakers = Object.entries(ext.circuitBreakers || {});
    const breakerHtml = breakers.length
      ? `<div class="brk-bar"><span>🛡️ 熔断冷却：${breakers.map(([p, i]) => `${escHtml(p)} (${i.remainSec}s)`).join(', ')}</span><button type="button" class="mini-btn" id="dshResetBrk">重置</button></div>`
      : '';

    const effBk = ext.effectiveBackend || ext.backend || 'deepseek-harness';
    const codexDet = ext.codexDetected || {};
    const authLine = effBk === 'codex-cli'
      ? (codexDet.installed ? `✓ 官方 Codex CLI 已就绪${convHitLabel}` : '⚠ 未检测到本机 codex CLI，请安装 @openai/codex')
      : effBk === 'openai-api'
        ? `✓ 通用 OpenAI 兼容 API 已就绪${convHitLabel}`
        : (!det.installed
          ? '⚠ 未检测到 DSH CLI（可在侧边栏切换至 Codex / OpenAI API）'
          : `✓ 已连 DSH (${det.desktopFreeModelCount || 0} 免费 / ${det.desktopModelCount || 0} 模型)${convHitLabel}`);

    const modeKey = perm === 'danger-full-access' ? 'auto' : (perm === 'workspace-write' ? 'code' : 'research');
    const rolePresets = Array.isArray(ext.rolePresets) ? ext.rolePresets : []; if (dshDrawerRoleId && !rolePresets.some(r => r && r.id === dshDrawerRoleId)) dshDrawerRoleId = ''; const shortMk = k => { const raw = String(k || '').trim(); const i = raw.indexOf('::'); return i > 0 ? raw.slice(i + 2) : raw; }; const roleOptsHtml = [`<option value=""${dshDrawerRoleId ? '' : ' selected'}>🎭 通用子代理（跟随上方模型）</option>`, ...rolePresets.filter(r => r && r.id).map(r => { const mk = shortMk(r.modelKey); const lbl = `${r.icon ? r.icon + ' ' : ''}${r.name || r.id}${mk ? ' · ' + mk : ''}`; return `<option value="${escHtml(r.id)}"${r.id === dshDrawerRoleId ? ' selected' : ''}>${escHtml(lbl)}</option>`; })].join('');
    const recipeBtnsHtml = DSH_RECIPES.map(r =>
      `<button type="button" class="chip" data-dsh-recipe="${escHtml(r.id)}" title="自动切好对应权限并把编排模板填入对话框">${escHtml(r.label)}</button>`,
    ).join('');

    const monMain = mon?.main || null;
    const monDsh = mon?.dsh || null;
    const monSum = mon?.summary || null;
    const monHtml = monMain ? (() => {
      const offloadPct = Math.max(0, Math.min(100, Number(monSum?.offloadTokenPct) || 0));
      return `
        <div class="mon-box" style="margin-top:6px;">
          <div class="mon-top">
            <span class="model-lbl">🧭 本会话分工</span>
            <button type="button" class="mini-btn" id="dshCopyMon">📋 复制账单</button>
          </div>
          <div class="mon-grid">
            <div class="mon-cell">
              <div class="mon-k">🧠 主模型</div>
              <div class="mon-v">${fmtTok(monMain.totalTokens || 0)} · $${(Number(monMain.costUsd) || 0).toFixed(3)}</div>
            </div>
            <div class="mon-cell dsh">
              <div class="mon-k">🤖 DSH 分担 (${monDsh?.runs || 0}次)</div>
              <div class="mon-v">${fmtTok(monDsh?.totalTokens || 0)}${(monDsh?.promptTokens || 0) > 0 ? ` · 缓存 ${monDsh.cacheHitPct}%` : ''}</div>
            </div>
          </div>
          <div class="mon-bar"><div class="mon-bm" style="width:${100 - offloadPct}%"></div><div class="mon-bd" style="width:${offloadPct}%"></div></div>
        </div>`;
    })() : '';

    const jobsHtml = !jobs.length
      ? '<div class="empty">暂无运行记录。点上方「一键编排配方」填入提示词即可开始省流协作。</div>'
      : jobs.slice(0, 3).map(j => {
        const u = j.usage || {};
        const promptTok = (Number(u.inputTokens) || 0) + (Number(u.cacheReadTokens) || 0) + (Number(u.cacheWriteTokens) || 0);
        const cPct = Number.isFinite(Number(j.cacheHitPct)) ? j.cacheHitPct : (promptTok > 0 ? Math.round(((u.cacheReadTokens || 0) / promptTok) * 100) : 0);
        const dur = `${((j.durationMs || 0) / 1000).toFixed(1)}s`;
        const stCls = j.status === 'running' ? 'run' : j.status === 'completed' ? 'on' : 'err';
        const stTxt = j.status === 'running' ? `⏳ ${j.phase || '执行中'}` : j.status === 'completed' ? '✓ 完成' : j.status === 'aborted' ? '🛑 已中止' : '✗ 失败';
        const evLines = (j.events || []).slice(-3).map(ev =>
          `<div class="ev ${ev.kind === 'error' ? 'err' : ''}"><b>[${escHtml(ev.kind)}]</b> ${escHtml(ev.title)}${ev.detail ? ' · ' + escHtml(ev.detail.slice(0, 95)) : ''}</div>`,
        ).join('');
        const finHtml = j.status !== 'running' && (j.finalText || j.error)
          ? `<div class="fin ${j.error && !j.finalText ? 'err' : ''}">${escHtml((j.finalText || j.error).slice(0, 260))}</div>`
          : '';
        return `
          <div class="job ${escHtml(j.status || '')}">
            <div class="job-h">
              <span class="job-t">🤖 ${escHtml(j.role || '子代理')} · ${escHtml(j.model || '')}</span>
              <span class="pill-st ${stCls}">${escHtml(stTxt)}</span>
            </div>
            <div class="job-m">${escHtml(j.taskPreview || '')}</div>
            <div class="job-meta">
              <span>${dur} · ${fmtTok(u.totalTokens || 0)} tok${promptTok > 0 ? ` · 缓存 ${cPct}%` : ''}</span>
              <div class="job-acts">
                ${j.status !== 'running' && j.finalText ? `<button type="button" class="mini-btn" data-handoff-job="${escHtml(j.jobId)}">📨 交给主模型</button>` : ''}
                ${j.status === 'running' ? `<button type="button" class="mini-btn danger" data-stop-job="${escHtml(j.jobId)}">🛑 中止</button>` : ''}
              </div>
            </div>
            ${evLines ? `<div class="logs">${evLines}</div>` : ''}
            ${finHtml}
          </div>`;
      }).join('');

    bodyEl.innerHTML = `
      <div class="switch-card ${effOn ? 'on' : ''}">
        <div class="sw-left">
          <div class="sw-title">开启外部子代理省流（当前会话）</div>
          <div class="sw-sub">${effOn ? '已开启：由 DeepSeek Harness 子模型协助调研/编码' : '进阶实验功能 · 新手建议保持关闭'}</div>
        </div>
        <label class="toggle">
          <input type="checkbox" id="dshToggleSess" ${effOn ? 'checked' : ''} />
          <span class="track"></span>
        </label>
      </div>

      <div class="model-box">
        <div class="model-top">
          <span class="model-lbl">${escHtml(authLine)}</span>
          <button type="button" class="mini-btn" id="dshBtnPing">⚡ 测通</button>
        </div>
        <select id="dshModelSel" class="sel">${modelOptsHtml}</select>
      </div>
      <div class="row-bar"><span class="model-lbl">角色</span><select id="dshRoleSel" class="sel">${roleOptsHtml}</select></div>

      <div class="row-bar">
        <span class="model-lbl">工作模式</span>
        <div class="grp" title="一键联动沙箱权限与编排策略">
          <button type="button" class="chip ${modeKey === 'research' ? 'active' : ''}" data-dsh-mode="research">🔍 只读调研</button>
          <button type="button" class="chip ${modeKey === 'code' ? 'active' : ''}" data-dsh-mode="code">🛠️ 编码单测</button>
          <button type="button" class="chip ${modeKey === 'auto' ? 'active' : ''}" data-dsh-mode="auto">⚡ 全自动</button>
        </div>
      </div>

      <div class="role-strip">
        <span class="model-lbl">一键配方</span>
        <div class="grp">${recipeBtnsHtml}</div>
      </div>

      ${breakerHtml}

      <div class="jobs-wrap">${jobsHtml}</div>

      <details class="mon-tl dsh-more">
        <summary>⚙️ 更多设置与分工账单</summary>
        <div class="row-bar" style="margin-top:6px;">
          <button type="button" class="mini-btn" id="dshBtnGlobal">新会话默认：${ext.globalEnabled ? '开启' : '关闭'}</button>
          <button type="button" class="mini-btn" id="dshBtnAutoReuse">热会话缓存：${autoReuse ? '开' : '关'}</button>
          <button type="button" class="mini-btn" id="dshBtnResetSess">🧹 清空热会话</button>
        </div>
        ${monHtml}
      </details>
    `;

    const sw = bodyEl.querySelector('#dshToggleSess');
    if (sw) {
      sw.onchange = () => {
        const nextChecked = Boolean(sw.checked);
        if (telemetry?.extSubagent) {
          if (convId) {
            telemetry.extSubagent.sessionOverrides = { ...(telemetry.extSubagent.sessionOverrides || {}), [convId]: nextChecked };
          } else {
            telemetry.extSubagent.pendingDraftOverride = nextChecked;
          }
          if (nextChecked) telemetry.extSubagent.moduleEnabled = true;
          telemetry.extSubagent.effective = nextChecked;
          lastDshPillSig = '';
          lastDshDrawerBodySig = '';
          syncDshSubagentPill();
        }
        invokeSidecar({ action: 'extSubagentToggleSession', conversationId: convId, enabled: nextChecked });
      };
    }
    const sel = bodyEl.querySelector('#dshModelSel');
    if (sel) sel.onchange = () => invokeSidecar({ action: 'extSubagentSetPolicy', conversationId: convId, modelKey: sel.value, routingPolicy: 'user-locked' });
    const selRo = bodyEl.querySelector('#dshRoleSel');
    if (selRo) selRo.onchange = () => { dshDrawerRoleId = selRo.value; lastDshDrawerBodySig = ''; updateDshDrawerDynamicBody(); };
    for (const mb of bodyEl.querySelectorAll('[data-dsh-mode]')) {
      mb.onclick = () => {
        const m = mb.dataset.dshMode;
        const patch = m === 'auto'
          ? { permissionMode: 'danger-full-access', orchestrationMode: 'aggressive', routingPolicy: 'user-locked' }
          : m === 'code'
            ? { permissionMode: 'workspace-write', orchestrationMode: 'balanced', routingPolicy: 'user-locked' }
            : { permissionMode: 'read-only', orchestrationMode: 'balanced', routingPolicy: 'user-locked' };
        invokeSidecar({ action: 'extSubagentSetPolicy', conversationId: convId, ...patch });
      };
    }
    for (const rbtn of bodyEl.querySelectorAll('[data-dsh-recipe]')) {
      rbtn.onclick = () => {
        const rec = DSH_RECIPES.find(x => x.id === rbtn.dataset.dshRecipe);
        if (!rec) return;
        if (!effOn) invokeSidecar({ action: 'extSubagentToggleSession', conversationId: convId, enabled: true });
        invokeSidecar({ action: 'extSubagentSetPolicy', conversationId: convId, permissionMode: rec.perm, orchestrationMode: rec.orch, routingPolicy: 'user-locked' });
        insertTextToMainComposer(rec.prompt, `✓ 已切至「${rec.label}」并填入编排提示词，补充你的需求后发送即可`);
        closeDshDrawer();
      };
    }
    const arBtn = bodyEl.querySelector('#dshBtnAutoReuse');
    if (arBtn) arBtn.onclick = () => invokeSidecar({ action: 'extSubagentSetPolicy', conversationId: convId, autoSessionReuse: !autoReuse });
    const rsBtn = bodyEl.querySelector('#dshBtnResetSess');
    if (rsBtn) rsBtn.onclick = () => { dshDrawerResumeSid = ''; invokeSidecar({ action: 'extSubagentResetSessions', conversationId: convId }); };
    const gBtn = bodyEl.querySelector('#dshBtnGlobal');
    if (gBtn) gBtn.onclick = () => invokeSidecar({ action: 'extSubagentToggleGlobal', conversationId: convId, enabled: !ext.globalEnabled });
    const pBtn = bodyEl.querySelector('#dshBtnPing');
    if (pBtn) {
      pBtn.onclick = () => {
        pBtn.disabled = true;
        pBtn.textContent = '测通中...';
        invokeSidecar({ action: 'extSubagentPing', conversationId: convId });
      };
    }
    const rstBrk = bodyEl.querySelector('#dshResetBrk');
    if (rstBrk) rstBrk.onclick = () => invokeSidecar({ action: 'extSubagentResetBreaker', conversationId: convId });
    const cpMon = bodyEl.querySelector('#dshCopyMon');
    if (cpMon) {
      cpMon.onclick = async () => {
        const md = mon?.markdown || '';
        if (!md) return;
        try {
          await navigator.clipboard.writeText(md);
          showToast('✓ 已复制本会话主/子分工与 Token 账单');
        } catch {}
      };
    }
    for (const sb of bodyEl.querySelectorAll('[data-stop-job]')) {
      sb.onclick = () => {
        sb.disabled = true;
        invokeSidecar({ action: 'extSubagentStop', conversationId: convId, jobId: sb.dataset.stopJob });
      };
    }
    for (const hb of bodyEl.querySelectorAll('[data-handoff-job]')) {
      hb.onclick = () => {
        const found = jobs.find(x => x.jobId === hb.dataset.handoffJob);
        if (!found) return;
        const filesNote = Array.isArray(found.changedFiles) && found.changedFiles.length
          ? `\n改动文件：${found.changedFiles.join(', ')}`
          : '';
        const text = `[外部子代理汇报 · ${found.role} · ${found.provider}::${found.model}${found.sessionId ? ` · session=${found.sessionId}` : ''}]${filesNote}\n\n${(found.finalText || '').slice(0, 3500)}\n\n请主模型验收以上外部子代理结果并决定下一步编排。`;
        insertTextToMainComposer(text, '✓ 已将外部子代理结论填入当前对话框，按回车即可交给主模型验收');
      };
    }
    localizeOwnRoot(shadow);
    repositionDshDrawer();
  };

  const openDshDrawer = () => {
    if (dshDrawerHost) {
      closeDshDrawer();
      return;
    }
    closeModelPopover();
    closeStudioPopover();
    dshDrawerHost = document.createElement('div');
    dshDrawerHost.id = 'agy-beautify-dsh-drawer-host';
    dshDrawerHost.style.cssText = 'position:fixed;inset:0;z-index:2147483646;pointer-events:none;';
    dshDrawerHost.attachShadow({ mode: 'open' });
    document.documentElement.appendChild(dshDrawerHost);
    syncPopoverFlag();

    const dark = isDarkTheme();
    const skin = settings.themeSkin || 'default';
    const activeFont = getActiveFontPack();
    const isPixel = skin === 'pixel-art';
    const isCyber = skin === 'cyberpunk';
    const isBio = skin === 'organic-biophilic';
    const bg = isPixel ? '#123812' : isCyber ? 'rgba(9,11,24,0.95)' : isBio ? 'rgba(252,249,242,0.97)' : (dark ? 'rgba(15,21,36,0.94)' : 'rgba(255,255,255,0.96)');
    const cardBg = isPixel ? '#1b4a1b' : isCyber ? 'rgba(0,245,255,0.06)' : isBio ? '#f2ece0' : (dark ? 'rgba(255,255,255,0.05)' : '#f3f6fc');
    const border = isPixel ? '#8bac0f' : isCyber ? 'rgba(0,245,255,0.36)' : isBio ? '#d5cab4' : (dark ? 'rgba(148,163,184,0.26)' : 'rgba(15,23,42,0.14)');
    const fg = isPixel ? '#d4f758' : isBio ? '#2c3623' : (dark ? '#f1f5f9' : '#0f172a');
    const muted = isPixel ? '#9bbc0f' : isBio ? '#5d6b4d' : (dark ? '#94a3b8' : '#64748b');
    const accent = isPixel ? '#9bbc0f' : isCyber ? '#d946ef' : isBio ? '#5d6b4d' : '#6366f1';
    const rad = isPixel ? '0px' : isCyber ? '8px' : '14px';

    dshDrawerHost.shadowRoot.innerHTML = `
      <style>
        * { box-sizing: border-box; }
        .dsh-win {
          position: fixed; width: 446px; min-width: 0; max-width: calc(100vw - 24px); max-height: min(600px, calc(100vh - 104px));
          display: flex; flex-direction: column; pointer-events: auto; overflow-x: hidden;
          background: ${bg}; color: ${fg}; border: ${isPixel ? '2px' : '1px'} solid ${border};
          border-radius: ${rad}; padding: 11px 12px; font-family: ${activeFont.ui}; font-size: 12px;
          backdrop-filter: ${isPixel ? 'none' : 'blur(20px) saturate(165%)'};
          box-shadow: ${isPixel ? '4px 4px 0 #071d07' : '0 18px 46px rgba(0,0,0,0.42)'};
        }
        .hdr { display: flex; align-items: center; justify-content: space-between; gap: 6px; margin-bottom: 8px; flex-wrap: wrap; }
        .hdr-l { display: flex; align-items: center; gap: 6px; min-width: 0; flex: 1 1 auto; }
        .hdr-title { font-weight: 700; font-size: 12.5px; white-space: nowrap; }
        .conv-tag { font-size: 10px; padding: 1.5px 6px; border-radius: 999px; background: ${cardBg}; border: 1px solid ${border}; color: ${muted}; }
        .hdr-r { display: flex; align-items: center; gap: 4px; flex-shrink: 0; }
        .icon-btn { border: 1px solid ${border}; background: ${cardBg}; color: ${fg}; width: 22px; height: 22px; border-radius: 6px; cursor: pointer; display: grid; place-items: center; font-size: 11px; }
        .icon-btn.active { border-color: ${accent}; color: ${accent}; }
        .pill-st { font-size: 10px; font-weight: 700; padding: 2px 7px; border-radius: 999px; white-space: nowrap; }
        .pill-st.on { background: rgba(16,185,129,0.2); color: #34d399; }
        .pill-st.run { background: rgba(56,189,248,0.22); color: #38bdf8; }
        .pill-st.off { background: rgba(148,163,184,0.18); color: ${muted}; }
        .pill-st.err { background: rgba(248,113,113,0.22); color: #f87171; }
        .body { overflow-y: auto; overflow-x: hidden; flex: 1; min-height: 0; padding-right: 2px; }
        .switch-card {
          display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap;
          padding: 8px 10px; border-radius: 10px; background: ${cardBg}; border: 1px solid ${border}; margin-bottom: 7px;
        }
        .switch-card > div:first-child { min-width: 0; flex: 1 1 160px; }
        .switch-card.on { border-color: rgba(52,211,153,0.52); background: rgba(16,185,129,0.09); }
        .sw-title { font-weight: 700; font-size: 11.5px; }
        .sw-sub { font-size: 10.2px; color: ${muted}; margin-top: 2px; line-height: 1.35; }
        .toggle { position: relative; width: 38px; height: 21px; flex-shrink: 0; cursor: pointer; }
        .toggle input { opacity: 0; width: 0; height: 0; }
        .track { position: absolute; inset: 0; border-radius: 999px; background: rgba(148,163,184,0.34); transition: .16s; }
        .track:before { content: ''; position: absolute; width: 15px; height: 15px; left: 3px; top: 3px; border-radius: 50%; background: #fff; transition: .16s; }
        .toggle input:checked + .track { background: #10b981; }
        .toggle input:checked + .track:before { transform: translateX(17px); }
        .model-box { padding: 7px 8px; border-radius: 9px; background: ${cardBg}; border: 1px solid ${border}; margin-bottom: 7px; }
        .model-top { display: flex; align-items: center; justify-content: space-between; gap: 6px; margin-bottom: 5px; flex-wrap: wrap; }
        .model-lbl { font-size: 10.5px; font-weight: 700; color: ${muted}; white-space: nowrap; }
        .sel { width: 100%; border: 1px solid ${border}; background: ${bg}; color: ${fg}; border-radius: 7px; padding: 5px 7px; font-size: 11px; font-family: inherit; outline: none; }
        .row-bar { display: flex; align-items: center; justify-content: space-between; gap: 5px; margin-bottom: 7px; flex-wrap: wrap; }
        .role-strip { display: flex; align-items: center; justify-content: space-between; gap: 6px; margin-bottom: 7px; flex-wrap: wrap; }
        .grp { display: inline-flex; gap: 2.5px; padding: 2px; border-radius: 8px; background: ${cardBg}; border: 1px solid ${border}; flex-wrap: wrap; max-width: 100%; }
        .chip { border: 0; background: transparent; color: ${muted}; padding: 2.5px 6px; border-radius: 6px; font-size: 10.2px; font-weight: 600; cursor: pointer; font-family: inherit; white-space: nowrap; }
        .chip.active { background: ${accent}; color: #fff; }
        .auth-bar { display: flex; align-items: center; justify-content: space-between; gap: 6px; padding: 5px 8px; border-radius: 8px; background: ${cardBg}; border: 1px solid ${border}; margin-bottom: 7px; flex-wrap: wrap; }
        .auth-txt { font-size: 10.2px; color: ${muted}; line-height: 1.35; min-width: 0; flex: 1 1 140px; }
        .auth-acts, .job-acts { display: flex; gap: 4px; flex-shrink: 0; align-items: center; flex-wrap: wrap; }
        .brk-bar { display: flex; align-items: center; justify-content: space-between; gap: 6px; padding: 5px 8px; border-radius: 8px; background: rgba(239,68,68,0.14); border: 1px solid rgba(248,113,113,0.5); font-size: 10.5px; color: #fca5a5; margin-bottom: 7px; flex-wrap: wrap; }
        .mon-box { padding: 7px 8px; border-radius: 9px; background: ${cardBg}; border: 1px solid ${border}; margin-bottom: 7px; }
        .mon-top { display: flex; align-items: center; justify-content: space-between; gap: 6px; margin-bottom: 5px; flex-wrap: wrap; }
        .mon-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 5px; }
        .mon-cell { padding: 4.5px 6px; border-radius: 7px; background: ${dark ? 'rgba(99,102,241,0.10)' : 'rgba(99,102,241,0.07)'}; border: 1px solid rgba(99,102,241,0.32); min-width: 0; }
        .mon-cell.dsh { background: ${dark ? 'rgba(16,185,129,0.10)' : 'rgba(16,185,129,0.07)'}; border-color: rgba(52,211,153,0.35); }
        .mon-k { font-size: 9.6px; color: ${muted}; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .mon-v { font-size: 10.8px; font-weight: 700; margin-top: 1.5px; }
        .mon-bar { height: 5px; border-radius: 999px; overflow: hidden; display: flex; background: rgba(148,163,184,0.2); margin-top: 5px; }
        .mon-bm { background: #6366f1; height: 100%; }
        .mon-bd { background: #10b981; height: 100%; }
        .mon-tl { margin-top: 5px; font-size: 10px; color: ${muted}; }
        .mon-tl.dsh-more { margin-top: 8px; padding-top: 6px; border-top: 1px solid ${border}; }
        .mon-tl summary { cursor: pointer; font-weight: 600; color: ${fg}; user-select: none; }
        .tl-list { margin-top: 4px; max-height: 92px; overflow-y: auto; display: flex; flex-direction: column; gap: 2.5px; }
        .tl-row { padding: 2.5px 5px; border-radius: 5px; border-left: 2.5px solid #6366f1; background: ${dark ? 'rgba(0,0,0,0.22)' : 'rgba(15,23,42,0.04)'}; font-size: 9.8px; line-height: 1.35; word-break: break-word; }
        .tl-row.dsh { border-left-color: #10b981; background: ${dark ? 'rgba(16,185,129,0.12)' : 'rgba(16,185,129,0.08)'}; }
        .mini-btn { border: 1px solid ${border}; background: transparent; color: ${fg}; padding: 2px 6.5px; border-radius: 6px; font-size: 10px; cursor: pointer; font-family: inherit; white-space: nowrap; }
        .mini-btn:hover { border-color: ${accent}; }
        .mini-btn.danger { border-color: rgba(248,113,113,0.6); color: #f87171; }
        .jobs-wrap { display: flex; flex-direction: column; gap: 6px; }
        .empty { font-size: 10.8px; color: ${muted}; padding: 10px 8px; text-align: center; line-height: 1.5; border: 1px dashed ${border}; border-radius: 9px; }
        .job { padding: 7px 9px; border-radius: 9px; background: ${cardBg}; border: 1px solid ${border}; }
        .job.running { border-color: rgba(56,189,248,0.62); }
        .job-h { display: flex; align-items: center; justify-content: space-between; gap: 6px; font-weight: 700; font-size: 10.8px; flex-wrap: wrap; }
        .job-m { font-size: 10.2px; color: ${muted}; margin-top: 2px; word-break: break-word; }
        .job-meta { display: flex; align-items: center; justify-content: space-between; gap: 6px; font-size: 10px; color: ${muted}; margin-top: 4px; flex-wrap: wrap; }
        .logs { margin-top: 5px; padding: 5px 7px; border-radius: 6px; background: ${dark ? 'rgba(0,0,0,0.32)' : 'rgba(15,23,42,0.05)'}; font-family: ${activeFont.mono}; font-size: 9.8px; max-height: 86px; overflow-y: auto; line-height: 1.4; }
        .ev { margin-bottom: 2px; word-break: break-word; }
        .ev.err, .fin.err { color: #f87171; }
        .fin { margin-top: 5px; padding: 5px 7px; border-radius: 6px; background: ${dark ? 'rgba(255,255,255,0.04)' : '#fff'}; border: 1px solid ${border}; font-size: 10.4px; max-height: 98px; overflow-y: auto; white-space: pre-wrap; word-break: break-word; line-height: 1.4; }
        .resume-bar { display: none; align-items: center; justify-content: space-between; gap: 6px; margin-top: 6px; padding: 4px 7px; border-radius: 7px; background: rgba(56,189,248,0.12); border: 1px solid rgba(56,189,248,0.35); font-size: 10.2px; flex-wrap: wrap; }
        .foot { display: flex; gap: 6px; margin-top: 7px; padding-top: 7px; border-top: 1px solid ${border}; flex-wrap: wrap; align-items: center; }
        .foot input { flex: 1 1 120px; min-width: 120px; border: 1px solid ${border}; background: ${cardBg}; color: ${fg}; border-radius: 8px; padding: 5px 8px; font-size: 11px; font-family: inherit; outline: none; }
        .foot input:focus { border-color: ${accent}; }
        .send-btn { border: 0; background: ${accent}; color: #fff; padding: 5px 10px; border-radius: 8px; font-size: 11px; font-weight: 700; cursor: pointer; font-family: inherit; white-space: nowrap; flex-shrink: 0; }
        .dsh-win[data-narrow] { padding: 9px 10px; }
        .dsh-win[data-narrow] .hdr-title { font-size: 11.8px; }
        .dsh-win[data-narrow] .chip { padding: 2px 5px; font-size: 9.8px; }
        .dsh-win[data-narrow] .mon-grid { grid-template-columns: 1fr; }
        .dsh-win[data-narrow] .send-btn { padding: 5px 8px; }
      </style>
      <div class="dsh-win">
        <div class="hdr">
          <div class="hdr-l">
            <span class="hdr-title">🤖 DeepSeek Harness</span>
            <span id="dshConvTag" class="conv-tag">当前会话</span>
          </div>
          <div class="hdr-r">
            <span id="dshHdrBadge" class="pill-st off">检测中</span>
            <button type="button" id="dshPinBtn" class="icon-btn" title="固定窗口">📌</button>
            <button type="button" id="dshCloseBtn" class="icon-btn" title="关闭">✕</button>
          </div>
        </div>
        <div id="dshBody" class="body"></div>
        <div id="dshResumeBar" class="resume-bar"></div>
        <div class="foot">
          <input id="dshQuickInp" type="text" placeholder="直接派发一条独立任务给所选子模型（回车发送）..." />
          <button type="button" id="dshQuickSend" class="send-btn">🚀 派发</button>
        </div>
      </div>
    `;

    const shadow = dshDrawerHost.shadowRoot;
    shadow.getElementById('dshCloseBtn').onclick = () => closeDshDrawer();
    shadow.getElementById('dshPinBtn').onclick = () => {
      dshDrawerPinned = !dshDrawerPinned;
      lastDshDrawerBodySig = '';
      updateDshDrawerDynamicBody();
    };
    const sendManual = () => {
      const inp = shadow.getElementById('dshQuickInp');
      const task = (inp?.value || '').trim();
      if (!task) return;
      inp.value = '';
      const selKey = shadow.getElementById('dshModelSel')?.value || '';
      invokeSidecar({
        action: 'extSubagentManualRun',
        conversationId: getActiveDshConvId(),
        task,
        roleId: dshDrawerRoleId,
        modelKey: dshDrawerRoleId ? '' : selKey,
        sessionId: dshDrawerResumeSid,
      });
    };
    shadow.getElementById('dshQuickSend').onclick = sendManual;
    shadow.getElementById('dshQuickInp').onkeydown = ev => {
      if (ev.key === 'Enter') { ev.preventDefault(); sendManual(); }
    };

    lastDshDrawerBodySig = '';
    updateDshDrawerDynamicBody();
    localizeOwnRoot(shadow);
    document.addEventListener('pointerdown', onDshOutsideDown, true);
    document.addEventListener('keydown', onDshKeyDown, true);
  };

  const syncDshSubagentPill = () => {
    if (disposed || !settings.extSubagentEnabled || settings.extSubagentShowDrawer === false) {
      dshPillHost?.remove();
      dshPillHost = null;
      lastDshPillSig = '';
      closeDshDrawer();
      return;
    }
    const footer = findMainFooterLeft();
    if (!footer) return;
    if (!dshPillHost || !dshPillHost.isConnected || dshPillHost.parentElement !== footer) {
      dshPillHost?.remove();
      dshPillHost = document.createElement('div');
      dshPillHost.id = 'agy-beautify-dsh-host';
      dshPillHost.style.cssText = 'display:inline-flex;align-items:center;margin-left:5px;position:relative;';
      dshPillHost.attachShadow({ mode: 'open' });
      footer.appendChild(dshPillHost);
      lastDshPillSig = '';
    }
    const ext = telemetry?.extSubagent || {};
    const liveConvId = getActiveDshConvId();
    if (lastSyncedDshConvId !== null && liveConvId !== lastSyncedDshConvId) {
      lastSyncedDshConvId = liveConvId;
      invokeSidecar({ action: 'extSubagentSyncConv', conversationId: liveConvId });
    } else if (lastSyncedDshConvId === null) {
      lastSyncedDshConvId = liveConvId;
    }
    const effOn = resolveLocalDshEffective(ext, liveConvId);
    const runCnt = Number(ext.runningCount) || 0;
    const dark = isDarkTheme();
    const skin = settings.themeSkin || 'default';
    const activeFont = getActiveFontPack();
    const sig = `${getUiLang()}:${dark}:${skin}:${activeFont.key}:${liveConvId}:${effOn}:${runCnt}:${ext.dshModel || ''}:${ext.permissionMode || ''}`;
    if (sig !== lastDshPillSig) {
      lastDshPillSig = sig;
      const isPixel = skin === 'pixel-art';
      const isCyber = skin === 'cyberpunk';
      const isBio = skin === 'organic-biophilic';
      const rad = isPixel ? '0px' : isCyber ? '5px' : '999px';
      const border = runCnt > 0
        ? '1px solid rgba(56,189,248,0.72)'
        : effOn
          ? '1px solid rgba(52,211,153,0.58)'
          : (isPixel ? '2px solid #8bac0f' : isCyber ? '1px solid rgba(0,245,255,0.34)' : isBio ? '1px solid rgba(93,107,77,0.28)' : `1px solid ${dark ? 'rgba(148,163,184,0.25)' : 'rgba(15,23,42,0.14)'}`);
      const bg = isPixel ? '#164016' : isCyber ? 'rgba(12,14,30,0.88)' : isBio ? 'rgba(252,249,242,0.92)' : (dark ? 'rgba(24,29,46,0.82)' : 'rgba(255,255,255,0.88)');
      const fg = isPixel ? '#d4f758' : isBio ? '#2c3623' : (dark ? '#e2e8f0' : '#1e293b');
      const dotColor = runCnt > 0 ? '#38bdf8' : effOn ? '#34d399' : '#94a3b8';
      const label = runCnt > 0 ? `DSH 运行(${runCnt})` : effOn ? 'DSH 开' : 'DSH 关';
      dshPillHost.shadowRoot.innerHTML = `
        <style>
          .dsh-pill {
            display: inline-flex; align-items: center; gap: 5px; height: 25px; padding: 0 8px;
            border-radius: ${rad}; border: ${border}; background: ${bg}; color: ${fg};
            font-family: ${activeFont.ui}; font-size: 11px; font-weight: 600; cursor: pointer;
            white-space: nowrap; transition: transform .14s ease, border-color .14s ease;
          }
          .dsh-pill:hover { transform: translateY(-0.5px); border-color: ${effOn ? '#34d399' : '#818cf8'}; }
          .dot { width: 7px; height: 7px; border-radius: 50%; background: ${dotColor}; box-shadow: ${effOn || runCnt > 0 ? `0 0 7px ${dotColor}` : 'none'}; }
        </style>
        <button type="button" class="dsh-pill" title="打开当前会话的 DeepSeek Harness CLI 子代理控制窗口">
          <span class="dot"></span>
          <span>🤖 ${escHtml(label)}</span>
        </button>
      `;
      const btn = dshPillHost.shadowRoot.querySelector('.dsh-pill');
      if (btn) {
        btn.onclick = ev => {
          ev.stopPropagation();
          openDshDrawer();
        };
      }
      localizeOwnRoot(dshPillHost.shadowRoot);
    }
    if (dshDrawerHost) updateDshDrawerDynamicBody();
  };

  // ---------------- Module 4: Capture-Phase Right-Click Reveal File ----------------
  const isLocalRef = val => {
    if (typeof val !== 'string') return false;
    const v = val.trim();
    if (!v || /^(?:https?|mailto|javascript|data|blob|sidecar|customization|plugin|conversation):/i.test(v)) return false;
    return /^file:\//i.test(v)
      || /^[A-Za-z]:[\\/]/.test(v)
      || /^\\\\[^\\/]+\\[^\\/]+/.test(v)
      || /^~[\\/]\S/.test(v)
      || /^\/(?:Users|home|tmp|var|opt|etc|mnt|media|srv|run|data|workspace|nix|snap|root|usr|Applications)\/\S/.test(v);
  };

  const normalizePreviewPath = raw => {
    let v = String(raw || '').trim();
    if (/^file:\//i.test(v)) {
      v = v.replace(/[#?].*$/, '').replace(/^file:\/\/(?:localhost)?/i, '').replace(/^file:/i, '');
      try { v = decodeURIComponent(v); } catch {}
      if (/^\/[A-Za-z]:/.test(v)) v = v.slice(1);
      if (/^[A-Za-z]:/.test(v)) v = v.replace(/\//g, '\\').replace(/^[a-z]:/, c => c.toUpperCase());
    }
    return v;
  };

  const displayParts = raw => {
    const clean = normalizePreviewPath(raw).replace(/#L?\d+(?:-L?\d+)?$/i, '').replace(/:(\d+)(?::(\d+))?$/, (m, _l, _c, offset, str) => {
      return offset <= 2 && /^[A-Za-z]:/.test(str) ? m : '';
    });
    const parts = clean.split(/[\\/]+/).filter(Boolean);
    const name = parts[parts.length - 1] || clean;
    const isWin = /^[A-Za-z]:/.test(clean) || /^\\\\/.test(clean);
    const sep = isWin ? '\\' : '/';
    const idx = Math.max(clean.lastIndexOf('/'), clean.lastIndexOf('\\'));
    const dir = idx > 0 ? clean.slice(0, idx) : clean;
    return { clean, name, dir: dir || sep };
  };

  const findPathInFiber = startEl => {
    const fk = Object.keys(startEl).find(k => k.startsWith('__reactFiber$'));
    if (!fk) return '';
    const propKeys = ['fileUri', 'uri', 'filePath', 'path', 'absolutePath', 'targetUri', 'artifactUri', 'href'];
    const stopIds = new Set([
      'conversation-view', 'planner-response-text', 'agent-response', 'turn-cards-container',
      'tool-group-collapsible', 'worked-for-collapsible', 'user-message', 'agent-input-box', 'aux-pane-split', 'overview-panel',
    ]);
    for (let fiber = startEl[fk], depth = 0; fiber && depth < 16; fiber = fiber.return, depth++) {
      const p = fiber.memoizedProps;
      if (!p || typeof p !== 'object') continue;
      if (stopIds.has(p['data-testid'])) break;
      for (const k of propKeys) if (isLocalRef(p[k])) return p[k].trim();
      for (const nk of ['entry', 'item', 'file', 'node']) {
        const nested = p[nk];
        if (nested && typeof nested === 'object') {
          for (const k of propKeys) if (isLocalRef(nested[k])) return nested[k].trim();
        }
      }
      if (startEl.closest?.('[data-testid="tool-group-collapsible"], [data-testid="worked-for-collapsible"]')) {
        const argsJson = p.step?.metadata?.toolCall?.argumentsJson;
        if (typeof argsJson === 'string' && argsJson.length < 4000) {
          try {
            const parsed = JSON.parse(argsJson);
            for (const ak of ['TargetFile', 'AbsolutePath', 'Path', 'FilePath', 'DirectoryPath', 'SearchPath']) {
              if (isLocalRef(parsed?.[ak])) return parsed[ak].trim();
            }
          } catch {}
        }
      }
    }
    return '';
  };

  const resolveFileFromTarget = rawTarget => {
    const target = rawTarget instanceof Element ? rawTarget : rawTarget?.parentElement;
    if (!(target instanceof Element)) return '';
    if (target.closest('#agy-beautify-menu-host, #agy-beautify-model-host, #agy-beautify-studio-host, #agy-beautify-dsh-host, #agy-beautify-dsh-drawer-host, #agy-beautify-monitor-overlay, #agy-beautify-monitor-nav, #agy-beautify-sidebar-dock, .agy-thought-stream-host')) return '';
    const inInputBox = target.closest('[data-testid="agent-input-box"]');
    if (inInputBox && !target.closest('[data-uri]')) return '';

    let el = target;
    for (let depth = 0; el && depth < 14; el = el.parentElement, depth++) {
      const tid = el.getAttribute?.('data-testid');
      if (tid === 'planner-response-text' || tid === 'conversation-view' || tid === 'user-message-content') break;
      const dataUri = el.getAttribute?.('data-uri');
      if (isLocalRef(dataUri)) return dataUri.trim();
      if (el.tagName === 'A') {
        const href = el.getAttribute('href');
        if (isLocalRef(href)) return href.trim();
      }
      for (const attr of ['data-path', 'data-file', 'data-filepath']) {
        const av = el.getAttribute?.(attr);
        if (isLocalRef(av)) return av.trim();
      }
      const title = el.getAttribute?.('title');
      if (isLocalRef(title)) return title.trim();
      const fiberRef = findPathInFiber(el);
      if (fiberRef) return fiberRef;
    }

    if (settings.revealDetectCodePaths !== false) {
      const codeEl = target.closest('code');
      if (codeEl && !codeEl.closest('pre')) {
        const sel = window.getSelection?.()?.toString?.()?.trim() || '';
        const text = codeEl.textContent?.trim() || '';
        if ((!sel || sel === text) && text.length <= 500 && !/[\r\n]/.test(text) && isLocalRef(text)) return text;
      }
      const sel = window.getSelection?.()?.toString?.()?.trim() || '';
      if (sel && sel.length <= 500 && !/[\r\n]/.test(sel) && isLocalRef(sel)) return sel;
    }
    return '';
  };

  const copyText = async text => {
    try { await navigator.clipboard.writeText(text); return true; } catch {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.cssText = 'position:fixed;left:-9999px;top:-9999px;opacity:0;';
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand('copy');
        ta.remove();
        return ok;
      } catch { return false; }
    }
  };

  let menuHost = null;
  const closeRevealMenu = () => {
    if (menuHost) { menuHost.remove(); menuHost = null; }
    document.removeEventListener('mousedown', onRevealDocDown, true);
    document.removeEventListener('keydown', onRevealDocKey, true);
    window.removeEventListener('blur', closeRevealMenu);
    window.removeEventListener('resize', closeRevealMenu);
  };
  const onRevealDocDown = ev => {
    if (menuHost && (ev.target === menuHost || menuHost.contains(ev.target))) return;
    closeRevealMenu();
  };
  const onRevealDocKey = ev => { if (ev.key === 'Escape') closeRevealMenu(); };

  const executeRevealAction = async (id, raw, selectedText = '') => {
    const info = displayParts(raw);
    if (id === 'copy-selection' && selectedText) {
      const ok = await copyText(selectedText);
      showToast(ok ? '已复制选中文本' : '复制失败', !ok);
      return;
    }
    if (id === 'copy-path') {
      const ok = await copyText(info.clean);
      showToast(ok ? `已复制路径：${info.clean}` : '复制失败', !ok);
      return;
    }
    if (id === 'copy-dir') {
      const ok = await copyText(info.dir);
      showToast(ok ? `已复制文件夹路径：${info.dir}` : '复制失败', !ok);
      return;
    }
    if (id === 'reveal' || id === 'open' || id === 'terminal') invokeSidecar({ action: id, raw });
  };

  const showFallbackMenu = (x, y, items, raw, selectedText = '') => {
    closeRevealMenu();
    menuHost = document.createElement('div');
    menuHost.id = 'agy-beautify-menu-host';
    menuHost.style.cssText = 'position:fixed;inset:0;z-index:2147483647;pointer-events:none;';
    const shadow = menuHost.attachShadow({ mode: 'open' });
    const dark = isDarkTheme();
    const menu = document.createElement('div');
    menu.style.cssText = [
      'position:fixed', `left:${Math.max(8, x)}px`, `top:${Math.max(8, y)}px`,
      'min-width:215px', 'max-width:320px', 'padding:5px', 'border-radius:13px',
      'pointer-events:auto', 'font-family:system-ui,-apple-system,"Segoe UI","Microsoft YaHei",sans-serif',
      'font-size:12.5px', 'user-select:none',
      'box-shadow:' + (dark ? '0 16px 40px rgba(0,0,0,0.48), inset 0 1px 0 rgba(255,255,255,0.18)' : '0 14px 36px rgba(15,23,42,0.18), inset 0 1px 0 rgba(255,255,255,0.92)'),
      'border:1px solid ' + (dark ? 'rgba(255,255,255,0.16)' : 'rgba(255,255,255,0.82)'),
      'background:' + (dark ? 'rgba(22,27,44,0.88)' : 'rgba(255,255,255,0.88)'),
      'color:' + (dark ? '#f8fafc' : '#0f172a'), 'backdrop-filter:blur(22px) saturate(185%)',
    ].join(';');
    for (const item of items) {
      if (item.type === 'separator') {
        const sep = document.createElement('div');
        sep.style.cssText = 'height:1px;margin:4px 6px;background:' + (dark ? 'rgba(255,255,255,0.09)' : 'rgba(15,23,42,0.08)');
        menu.appendChild(sep);
        continue;
      }
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = item.label;
      btn.disabled = !!item.disabled;
      btn.style.cssText = [
        'display:block', 'width:100%', 'text-align:left', 'border:0', 'background:transparent',
        'border-radius:7px', 'padding:6px 10px', 'font-size:12.5px', 'line-height:1.35',
        'white-space:nowrap', 'overflow:hidden', 'text-overflow:ellipsis',
        item.disabled ? ('color:' + (dark ? '#94a3b8' : '#64748b') + ';font-size:11.5px;cursor:default;') : 'color:inherit;cursor:pointer;',
      ].join(';');
      if (!item.disabled) {
        btn.onmouseenter = () => { btn.style.background = dark ? 'rgba(99,102,241,0.22)' : 'rgba(79,70,229,0.11)'; };
        btn.onmouseleave = () => { btn.style.background = 'transparent'; };
        btn.onclick = ev => { ev.stopPropagation(); closeRevealMenu(); void executeRevealAction(item.id, raw, selectedText); };
      }
      menu.appendChild(btn);
    }
    shadow.appendChild(menu);
    document.documentElement.appendChild(menuHost);
    const rect = menu.getBoundingClientRect();
    menu.style.left = `${Math.min(x, Math.max(8, window.innerWidth - rect.width - 8))}px`;
    menu.style.top = `${Math.min(y, Math.max(8, window.innerHeight - rect.height - 8))}px`;
    document.addEventListener('mousedown', onRevealDocDown, true);
    document.addEventListener('keydown', onRevealDocKey, true);
    window.addEventListener('blur', closeRevealMenu);
    window.addEventListener('resize', closeRevealMenu);
  };

  const onContextMenu = ev => {
    if (disposed || isFreshHold() || settings.revealEnabled === false || ev.defaultPrevented) return;
    const raw = resolveFileFromTarget(ev.target);
    if (!raw) return;
    ev.preventDefault();
    ev.stopImmediatePropagation();
    ev.stopPropagation();

    const selectedText = window.getSelection?.()?.toString?.() || '';
    const info = displayParts(raw);
    const items = [
      { id: 'header', label: info.name, type: 'normal', disabled: true },
      { id: 'sep-1', type: 'separator' },
      { id: 'reveal', label: uiTr('打开所在文件夹 (Open in Folder)', 'Reveal in Folder'), type: 'normal', disabled: false },
    ];
    if (settings.revealShowOpenFile !== false) items.push({ id: 'open', label: uiTr('用默认程序打开', 'Open with Default App'), type: 'normal', disabled: false });
    if (settings.revealShowCopyActions !== false || selectedText.trim()) items.push({ id: 'sep-2', type: 'separator' });
    if (selectedText.trim()) items.push({ id: 'copy-selection', label: uiTr('复制', 'Copy'), type: 'normal', disabled: false });
    if (settings.revealShowCopyActions !== false) {
      items.push({ id: 'copy-path', label: uiTr('复制完整路径', 'Copy Full Path'), type: 'normal', disabled: false });
      items.push({ id: 'copy-dir', label: uiTr('复制文件夹路径', 'Copy Folder Path'), type: 'normal', disabled: false });
    }
    if (settings.revealShowTerminal !== false) {
      items.push({ id: 'sep-3', type: 'separator' });
      items.push({ id: 'terminal', label: uiTr('在终端中打开此目录', 'Open Folder in Terminal'), type: 'normal', disabled: false });
    }

    if (settings.revealUseNativeMenu !== false && typeof window.electronNative?.showContextMenu === 'function') {
      window.electronNative.showContextMenu(items)
        .then(id => { if (id) void executeRevealAction(id, raw, selectedText); })
        .catch(() => showFallbackMenu(ev.clientX, ev.clientY, items, raw, selectedText));
    } else {
      showFallbackMenu(ev.clientX, ev.clientY, items, raw, selectedText);
    }
  };
  window.addEventListener('contextmenu', onContextMenu, true);

  // ---------------- Module 6: Left-Sidebar "监控台" + Full Right-Pane Rich Analytics Monitor ----------------
  const fmtDur = sec => {
    const s = Math.max(0, Math.round(Number(sec) || 0));
    if (s === 0) return '0s';
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const rem = s % 60;
    if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m`;
    if (m > 0) return `${m}m ${String(rem).padStart(2, '0')}s`;
    return `${rem}s`;
  };
  const fmtRelTime = ms => {
    const diff = Math.max(0, Date.now() - (Number(ms) || 0));
    const min = Math.floor(diff / 60000);
    if (min < 2) return uiTr('刚刚', 'just now');
    if (min < 60) return uiTr(`${min} 分钟前`, `${min}m ago`);
    const hr = Math.floor(min / 60);
    if (hr < 24) return uiTr(`${hr} 小时前`, `${hr}h ago`);
    const day = Math.floor(hr / 24);
    if (day < 30) return uiTr(`${day} 天前`, `${day}d ago`);
    return new Date(ms).toISOString().slice(0, 10);
  };
  const buildDonutSvg = (segments, centerTop, centerSub, trackColor, textColor, mutedColor) => {
    const r = 48;
    const c = 2 * Math.PI * r;
    const total = segments.reduce((acc, s) => acc + Math.max(0, Number(s.value) || 0), 0);
    const nonZero = segments.filter(s => (Number(s.value) || 0) > 0);
    const gap = nonZero.length > 1 ? 2.2 : 0;
    let offset = 0;
    const arcs = total > 0 ? nonZero.map(s => {
      const len = (s.value / total) * c;
      const dash = Math.max(2, len - gap);
      const html = `<circle cx="64" cy="64" r="${r}" fill="none" stroke="${s.color}" stroke-width="14" stroke-linecap="butt" stroke-dasharray="${dash.toFixed(2)} ${(c - dash).toFixed(2)}" stroke-dashoffset="${(-offset).toFixed(2)}" transform="rotate(-90 64 64)"/>`;
      offset += len;
      return html;
    }).join('') : '';
    return `<svg width="128" height="128" viewBox="0 0 128 128" style="flex-shrink:0;">
      <circle cx="64" cy="64" r="${r}" fill="none" stroke="${trackColor}" stroke-width="14"/>
      ${arcs}
      <text x="64" y="61" text-anchor="middle" fill="${textColor}" font-size="15.5" font-weight="800">${escHtml(centerTop)}</text>
      <text x="64" y="77" text-anchor="middle" fill="${mutedColor}" font-size="10.5" font-weight="600">${escHtml(centerSub)}</text>
    </svg>`;
  };
  const buildContextRingSvg = (pct, usedLabel, trackColor, textColor, mutedColor) => {
    const p = Math.max(0, Math.min(100, Number(pct) || 0));
    const r = 22;
    const c = 2 * Math.PI * r;
    const col = p >= 85 ? '#ef4444' : p >= 65 ? '#f59e0b' : '#38bdf8';
    return `<svg width="56" height="56" viewBox="0 0 56 56" style="flex-shrink:0;">
      <circle cx="28" cy="28" r="${r}" fill="none" stroke="${trackColor}" stroke-width="4.8"/>
      <circle cx="28" cy="28" r="${r}" fill="none" stroke="${col}" stroke-width="4.8" stroke-linecap="round" stroke-dasharray="${c.toFixed(2)}" stroke-dashoffset="${(c * (1 - p / 100)).toFixed(2)}" transform="rotate(-90 28 28)"/>
      <text x="28" y="27" text-anchor="middle" fill="${textColor}" font-size="11.5" font-weight="800">${Math.round(p)}%</text>
      <text x="28" y="38" text-anchor="middle" fill="${mutedColor}" font-size="8.5" font-weight="600">${escHtml(usedLabel)}</text>
    </svg>`;
  };
  const openConversationById = convId => {
    if (!convId) return;
    closeMonitorOverlay();
    if (location.pathname.includes(convId)) return;
    // Try clicking matching native sidebar link/button if present, else navigate directly
    const link = document.querySelector(`a[href*="${convId}"]`);
    if (link) { link.click(); return; }
    window.location.assign(`/c/${convId}`);
  };

  let monitorNavBtn = null;
  let monitorOverlayHost = null;
  let monitorOpen = false;
  let monitorTab = 'overview'; // 'overview' | 'logs' | 'insights' | 'sessions'
  let monitorPeriod = 'all'; // 'all' | 'month' | 'week' | 'today'
  let monitorChartMode = 'usd'; // 'usd' | 'tokens'
  let monitorOverviewDonut = 'tokens'; // 'tokens' | 'time'
  let monitorHeatMode = 'usd'; // 'usd' | 'tokens'
  let monitorSelectedDay = '';
  let monitorCol3Mode = 'skills'; // 'skills' | 'workspaces'
  let monitorSearch = '';
  let monitorWorkspace = 'all';
  let monitorSort = 'cost'; // 'cost' | 'tokens' | 'recent' | 'context'
  let monitorLogSearch = '';
  let monitorLogModel = 'all';
  let monitorLogSort = 'time'; // 'time' | 'cost' | 'ttft' | 'speed'
  let monitorLogLimit = 50;

  const closeMonitorOverlay = () => {
    monitorOpen = false;
    document.documentElement.removeAttribute('data-agy-monitor-open');
    if (monitorOverlayHost) {
      monitorOverlayHost.remove();
      monitorOverlayHost = null;
    }
    document.removeEventListener('keydown', onMonitorKeyDown, true);
    updateMonitorNavVisual();
  };

  const onMonitorKeyDown = ev => {
    if (ev.key === 'Escape' && monitorOpen) closeMonitorOverlay();
  };

  const onSidebarOtherClick = ev => {
    if (!monitorOpen || disposed) return;
    const t = ev.target instanceof Element ? ev.target : ev.target?.parentElement;
    if (!t) return;
    if (t.closest('#agy-beautify-monitor-nav') || t.closest('#agy-beautify-monitor-overlay') || t.closest('#agy-beautify-sidebar-dock')) return;
    if (t.closest('[data-testid="sidebar-split"] > div:first-child')) {
      closeMonitorOverlay();
    }
  };
  window.addEventListener('click', onSidebarOtherClick, true);

  const updateMonitorNavVisual = () => {
    if (!monitorNavBtn) return;
    const dark = isDarkTheme();
    const dash = telemetry?.dashboard;
    const allUsd = dash?.totals?.all?.costUsd;
    const badge = monitorNavBtn.querySelector('.agy-mon-badge');
    if (badge) {
      badge.textContent = typeof allUsd === 'number' && allUsd > 0 ? fmtUsd(allUsd) : '';
      badge.style.display = badge.textContent ? 'inline-flex' : 'none';
      badge.style.background = dark ? 'rgba(16,185,129,0.18)' : 'rgba(5,150,105,0.14)';
      badge.style.color = dark ? '#34d399' : '#047857';
    }
    if (monitorOpen) {
      monitorNavBtn.style.background = dark ? 'rgba(99, 102, 241, 0.24)' : 'rgba(79, 70, 229, 0.12)';
      monitorNavBtn.style.color = dark ? '#f8fafc' : '#1e1b4b';
      monitorNavBtn.style.boxShadow = dark
        ? 'inset 0 1px 0 rgba(255,255,255,0.18), 0 2px 10px rgba(79,70,229,0.22)'
        : 'inset 0 1px 0 rgba(255,255,255,0.9), 0 2px 8px rgba(79,70,229,0.1)';
    } else {
      monitorNavBtn.style.background = '';
      monitorNavBtn.style.color = '';
      monitorNavBtn.style.boxShadow = '';
    }
  };

  let monitorThemeKey = '';
  let monitorRenderSig = '';

  const renderMonitorOverlay = (force = false) => {
    if (!monitorOpen) return;
    const sheet = document.querySelector('.agy-sheet') || document.querySelector('[data-testid="aux-pane-split"]');
    if (!sheet) return;
    let firstMount = false;
    if (!monitorOverlayHost || !monitorOverlayHost.isConnected || monitorOverlayHost.parentElement !== sheet) {
      monitorOverlayHost?.remove();
      monitorOverlayHost = document.createElement('div');
      monitorOverlayHost.id = 'agy-beautify-monitor-overlay';
      monitorOverlayHost.style.cssText = 'position:absolute;inset:0;z-index:55;overflow:hidden;';
      monitorOverlayHost.attachShadow({ mode: 'open' });
      sheet.appendChild(monitorOverlayHost);
      monitorThemeKey = '';
      monitorRenderSig = '';
      firstMount = true;
    }

    const shadow = monitorOverlayHost.shadowRoot;
    // Skip re-render while user is typing in search box unless explicitly forced
    if (!force && !firstMount && (shadow.activeElement?.id === 'monSearch' || shadow.activeElement?.id === 'monLogSearch')) return;

    const dark = isDarkTheme();
    const glassStyle = settings.glassStyle || 'liquid';
    const isLiquid = glassStyle === 'liquid';
    const isSolid = glassStyle === 'solid';
    const dash = telemetry?.dashboard;
    const quotas = Array.isArray(telemetry?.quotas) ? telemetry.quotas : [];
    const themeKey = `${dark ? 'd' : 'l'}:${glassStyle}`;
    const nextSig = JSON.stringify([
      getUiLang(),
      themeKey, monitorTab, monitorPeriod, monitorChartMode, monitorOverviewDonut,
      monitorHeatMode, monitorCol3Mode, monitorWorkspace, monitorSort,
      monitorLogModel, monitorLogSort, monitorLogLimit,
      dash?.updatedAt || 0, dash?.totals?.[monitorPeriod]?.tokens || 0,
      Array.isArray(dash?.recentRequests) ? dash.recentRequests.length : 0,
      quotas.length,
      telemetry?.update?.status || '', telemetry?.update?.latestVersion || '',
    ]);
    if (!force && !firstMount && nextSig === monitorRenderSig) return;
    monitorRenderSig = nextSig;

    const totals = dash?.totals || {};
    const b = totals[monitorPeriod] || totals.all || {
      tokens: 0, requests: 0, cached: 0, uncached: 0, output: 0, think: 0, reply: 0,
      costUsd: 0, savedUsd: 0, inputUsd: 0, cachedUsd: 0, outputUsd: 0, avgSpeed: null, avgTtft: null, p95Ttft: null,
      toolCalls: 0, turns: 0, sessions: 0,
      timings: { waitSec: 0, thinkSec: 0, replySec: 0, toolSec: 0, totalSec: 0 },
      byModel: [], topTools: [], topCommands: [], topSkills: [],
    };
    const daily14 = Array.isArray(dash?.daily14) ? dash.daily14 : [];
    const heatmap = Array.isArray(dash?.heatmap) ? dash.heatmap : [];
    const byModel = Array.isArray(b.byModel) && b.byModel.length ? b.byModel : (Array.isArray(dash?.byModel) ? dash.byModel : []);
    const topTools = Array.isArray(b.topTools) ? b.topTools : [];
    const topCommands = Array.isArray(b.topCommands) ? b.topCommands : [];
    const topSkills = Array.isArray(b.topSkills) ? b.topSkills : [];
    const byWorkspace = Array.isArray(dash?.byWorkspace) ? dash.byWorkspace : [];
    const allConvs = Array.isArray(dash?.conversations) ? dash.conversations : (Array.isArray(dash?.topConversations) ? dash.topConversations : []);
    const allReqLogs = Array.isArray(dash?.recentRequests) ? dash.recentRequests : [];
    const periodReqLogs = (() => {
      if (monitorPeriod === 'all') return allReqLogs;
      const nowMs = Date.now();
      const dNow = new Date(nowMs);
      const todayKeyStr = `${dNow.getFullYear()}-${String(dNow.getMonth() + 1).padStart(2, '0')}-${String(dNow.getDate()).padStart(2, '0')}`;
      if (monitorPeriod === 'today') return allReqLogs.filter(r => r.dateKey === todayKeyStr);
      const cutoff = monitorPeriod === 'week' ? (nowMs - 7 * 86400_000) : (nowMs - 30 * 86400_000);
      return allReqLogs.filter(r => (r.atMs || 0) >= cutoff);
    })();
    const timings = b.timings || { waitSec: 0, thinkSec: 0, replySec: 0, toolSec: 0, totalSec: 0 };

    const inputTotal = b.cached + b.uncached;
    const cacheHitPct = inputTotal > 0 ? ((b.cached / inputTotal) * 100).toFixed(1) : '0.0';
    const periodLabel = { all: '全部累计', month: '近 30 天', week: '近 7 天', today: '今日' }[monitorPeriod] || '全部累计';
    const avgCostPerConv = b.sessions > 0 ? b.costUsd / b.sessions : 0;

    const cardBg = isSolid
      ? (dark ? '#151c2e' : '#ffffff')
      : dark
        ? (isLiquid ? 'linear-gradient(145deg, rgba(24,31,52,0.74), rgba(14,19,34,0.64))' : 'rgba(18,24,40,0.88)')
        : (isLiquid ? 'linear-gradient(145deg, rgba(255,255,255,0.84), rgba(245,248,255,0.7))' : 'rgba(255,255,255,0.94)');
    const borderCol = dark ? 'rgba(255,255,255,0.13)' : 'rgba(15,23,42,0.1)';
    const innerTop = dark ? 'rgba(255,255,255,0.16)' : 'rgba(255,255,255,0.96)';
    const textMain = dark ? '#f8fafc' : '#0f172a';
    const textSub = dark ? '#cbd5e1' : '#334155';
    const textMuted = dark ? '#9fb0c7' : '#64748b';
    const trackBg = dark ? 'rgba(255,255,255,0.085)' : 'rgba(15,23,42,0.085)';
    const subCardBg = dark ? 'rgba(255,255,255,0.045)' : 'rgba(15,23,42,0.035)';

    let style = shadow.getElementById('agy-mon-style');
    let shell = shadow.getElementById('agy-mon-shell');
    let container = shadow.getElementById('agy-mon-container');
    if (!style) {
      style = document.createElement('style');
      style.id = 'agy-mon-style';
      shadow.appendChild(style);
    }
    if (monitorThemeKey !== themeKey) {
      monitorThemeKey = themeKey;
      style.textContent = `
      * { box-sizing: border-box; }
      @keyframes fadeSlide {
        from { opacity: 0; transform: translateY(6px); }
        to { opacity: 1; transform: translateY(0); }
      }
      .shell {
        width: 100%; height: 100%; overflow-y: auto;
        padding: 22px 28px 40px;
        font-family: system-ui, -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif;
        color: ${textMain};
        background: ${isSolid ? (dark ? '#0c101b' : '#f3f6fc') : (dark ? 'rgba(7, 11, 22, 0.56)' : 'rgba(243, 246, 252, 0.58)')};
        backdrop-filter: ${isSolid ? 'none' : isLiquid ? 'blur(20px) saturate(165%)' : 'blur(10px) saturate(120%)'};
      }
      .shell.entering { animation: fadeSlide 150ms cubic-bezier(.16,1,.3,1); }
      .shell::-webkit-scrollbar { width: 6px; }
      .shell::-webkit-scrollbar-thumb { background: ${dark ? 'rgba(148,163,184,0.28)' : 'rgba(15,23,42,0.18)'}; border-radius: 999px; }
      .container { max-width: 1280px; margin: 0 auto; }
      .topbar {
        display: flex; align-items: center; justify-content: space-between;
        flex-wrap: wrap; gap: 12px; margin-bottom: 18px;
      }
      .title-wrap { display: flex; align-items: center; gap: 12px; }
      .logo-box {
        width: 38px; height: 38px; border-radius: 12px;
        background: linear-gradient(135deg, #2563eb, #7c3aed, #10b981);
        display: grid; place-items: center; color: #fff; font-size: 17px; font-weight: 700;
        box-shadow: 0 8px 20px rgba(79,70,229,0.34), inset 0 1px 1px rgba(255,255,255,0.45);
      }
      .title-h h1 { margin: 0; font-size: 19px; font-weight: 800; letter-spacing: -0.02em; }
      .subtitle { font-size: 11.5px; color: ${textMuted}; margin-top: 2px; }
      .nav-tabs {
        display: inline-flex; gap: 4px; padding: 4px; border-radius: 13px;
        background: ${dark ? 'rgba(15,23,42,0.62)' : 'rgba(255,255,255,0.78)'};
        border: 1px solid ${borderCol};
      }
      .nav-tabs button {
        border: 0; background: transparent; color: ${textSub};
        padding: 6px 14px; border-radius: 9px; font-size: 12.5px; font-weight: 600;
        cursor: pointer; display: inline-flex; align-items: center; gap: 6px;
        transition: all .14s ease;
      }
      .nav-tabs button:hover { color: ${textMain}; }
      .nav-tabs button.on {
        background: linear-gradient(135deg, #2563eb, #7c3aed);
        color: #ffffff; box-shadow: 0 3px 12px rgba(79,70,229,0.32);
      }
      .tab-cnt {
        font-size: 10.5px; padding: 0 6px; border-radius: 999px;
        background: rgba(255,255,255,0.18); font-weight: 700;
      }
      .actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
      .seg {
        display: inline-flex; gap: 2px; padding: 3px; border-radius: 11px;
        background: ${dark ? 'rgba(15,23,42,0.58)' : 'rgba(255,255,255,0.75)'};
        border: 1px solid ${borderCol};
      }
      .seg button {
        border: 0; background: transparent; color: ${textSub};
        padding: 5px 10px; border-radius: 8px; font-size: 11.5px; font-weight: 600;
        cursor: pointer; transition: all .14s ease;
      }
      .seg button:hover { color: ${textMain}; }
      .seg button.on {
        background: ${dark ? 'rgba(99,102,241,0.42)' : '#2563eb'};
        color: #ffffff;
      }
      .act-btn {
        border: 1px solid ${borderCol}; background: ${cardBg}; color: ${textMain};
        border-radius: 10px; padding: 6px 12px; font-size: 12px; font-weight: 600;
        cursor: pointer; box-shadow: inset 0 1px 0 ${innerTop};
        transition: border-color .14s ease;
      }
      .act-btn:hover { border-color: rgba(99,102,241,0.65); }
      .kpi-grid-6 {
        display: grid; grid-template-columns: repeat(6, minmax(0, 1fr));
        gap: 12px; margin-bottom: 14px;
      }
      @media (max-width: 1280px) { .kpi-grid-6 { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
      @media (max-width: 720px) { .kpi-grid-6 { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
      .card {
        background: ${cardBg}; border: 1px solid ${borderCol};
        border-radius: 17px; padding: 15px 17px;
        box-shadow: ${dark
          ? '0 12px 32px rgba(0,0,0,0.32), inset 0 1px 0 ' + innerTop
          : '0 8px 24px rgba(15,23,42,0.07), inset 0 1px 0 ' + innerTop};
      }
      .kpi-card { padding: 13px 15px; }
      .kpi-lbl { font-size: 11.5px; font-weight: 600; color: ${textMuted}; display: flex; justify-content: space-between; align-items: center; gap: 4px; }
      .kpi-val { font-size: 25px; font-weight: 800; letter-spacing: -0.03em; margin: 7px 0 4px; line-height: 1.1; white-space: nowrap; }
      .grad-blue { background: linear-gradient(90deg, ${dark ? '#60a5fa, #a78bfa, #38bdf8' : '#1d4ed8, #7c3aed, #0284c7'}); -webkit-background-clip: text; -webkit-text-fill-color: transparent; }
      .grad-usd { background: linear-gradient(90deg, ${dark ? '#34d399, #fde047, #2dd4bf' : '#059669, #d97706, #0d9488'}); -webkit-background-clip: text; -webkit-text-fill-color: transparent; }
      .grad-save { background: linear-gradient(90deg, ${dark ? '#38bdf8, #c084fc' : '#0284c7, #7c3aed'}); -webkit-background-clip: text; -webkit-text-fill-color: transparent; }
      .kpi-sub { font-size: 11px; color: ${textSub}; line-height: 1.4; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .kpi-tag {
        font-size: 10px; padding: 2px 6px; border-radius: 999px; font-weight: 700; white-space: nowrap;
        background: ${dark ? 'rgba(52,211,153,0.16)' : 'rgba(16,185,129,0.14)'};
        color: ${dark ? '#6ee7b7' : '#047857'};
      }
      .grid-2-wide { display: grid; grid-template-columns: 1.32fr 1fr; gap: 14px; margin-bottom: 14px; }
      .grid-2-eq { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; margin-bottom: 14px; }
      .grid-3 { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 14px; }
      @media (max-width: 1020px) { .grid-2-wide, .grid-2-eq, .grid-3 { grid-template-columns: 1fr; } }
      .card-hd {
        display: flex; align-items: center; justify-content: space-between; gap: 8px;
        margin-bottom: 13px;
      }
      .card-hd h2 { margin: 0; font-size: 13.5px; font-weight: 700; color: ${textMain}; }
      .hd-meta { font-size: 11px; color: ${textMuted}; }
      .mini-seg { display: inline-flex; gap: 2px; padding: 2px; border-radius: 8px; background: ${trackBg}; }
      .mini-seg button {
        border: 0; background: transparent; color: ${textSub}; padding: 3px 9px;
        border-radius: 6px; font-size: 11px; font-weight: 600; cursor: pointer;
      }
      .mini-seg button.on {
        background: ${dark ? 'rgba(99,102,241,0.48)' : '#ffffff'};
        color: ${dark ? '#fff' : '#1d4ed8'};
      }
      /* 14-day Bar Chart */
      .chart-wrap { display: flex; align-items: flex-end; gap: 7px; height: 190px; padding: 18px 4px 2px; }
      .c-col { flex: 1; min-width: 0; height: 100%; display: flex; flex-direction: column; align-items: center; justify-content: flex-end; }
      .c-val { font-size: 9.5px; font-weight: 600; color: ${textMuted}; margin-bottom: 4px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 100%; }
      .c-bar {
        width: 100%; max-width: 32px; min-height: 4px; border-radius: 7px 7px 3px 3px;
        background: linear-gradient(180deg, #34d399 0%, #3b82f6 55%, #7c3aed 100%);
        box-shadow: 0 4px 12px rgba(59,130,246,0.24);
        transition: transform .14s ease, filter .14s ease;
      }
      .c-col:hover .c-bar { transform: scaleY(1.03); filter: brightness(1.15); }
      .c-col:hover .c-val { color: ${textMain}; }
      .c-lbl { font-size: 10px; color: ${textMuted}; margin-top: 6px; }
      /* Donut Layout */
      .donut-layout { display: flex; align-items: center; gap: 18px; }
      @media (max-width: 560px) { .donut-layout { flex-direction: column; align-items: flex-start; } }
      .donut-legend { flex: 1; min-width: 0; display: grid; grid-template-columns: 1fr 1fr; gap: 9px; }
      .leg-item {
        padding: 9px 11px; border-radius: 11px;
        background: ${subCardBg}; border: 1px solid ${dark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.07)'};
      }
      .leg-top { display: flex; align-items: center; justify-content: space-between; font-size: 11px; color: ${textSub}; gap: 4px; }
      .leg-name { display: inline-flex; align-items: center; gap: 6px; font-weight: 600; }
      .leg-val { font-size: 14.5px; font-weight: 700; margin-top: 4px; display: flex; align-items: baseline; justify-content: space-between; gap: 4px; }
      .leg-extra { font-size: 11px; font-weight: 700; color: ${dark ? '#6ee7b7' : '#059669'}; }
      .dot { width: 8px; height: 8px; border-radius: 50%; flex-shrink: 0; }
      /* Heatmap */
      .heat-body { display: flex; gap: 10px; align-items: flex-start; }
      .heat-days { display: grid; grid-template-rows: repeat(7, 17px); gap: 5px; padding-top: 21px; font-size: 10px; color: ${textMuted}; flex-shrink: 0; }
      .heat-days span { line-height: 17px; }
      .heat-grid-wrap { flex: 1; min-width: 0; overflow-x: auto; padding-bottom: 2px; }
      .heat-months { display: grid; gap: 5px; height: 16px; margin-bottom: 5px; font-size: 10px; color: ${textMuted}; }
      .heat-months span { white-space: nowrap; overflow: visible; line-height: 16px; }
      .heat-cols { display: grid; gap: 5px; }
      .heat-col { display: grid; grid-template-rows: repeat(7, 17px); gap: 5px; }
      .h-cell {
        width: 100%; min-width: 16px; height: 17px; border-radius: 4px; cursor: pointer;
        border: 1px solid transparent; transition: transform .1s ease, border-color .1s ease;
      }
      .h-cell.empty { background: transparent; cursor: default; pointer-events: none; }
      .h-cell.lv0 { background: ${dark ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.06)'}; }
      .h-cell.lv1 { background: ${dark ? 'rgba(56,189,248,0.28)' : 'rgba(59,130,246,0.22)'}; }
      .h-cell.lv2 { background: ${dark ? 'rgba(59,130,246,0.52)' : 'rgba(59,130,246,0.45)'}; }
      .h-cell.lv3 { background: ${dark ? 'rgba(99,102,241,0.78)' : 'rgba(79,70,229,0.7)'}; }
      .h-cell.lv4 { background: ${dark ? '#34d399' : '#059669'}; }
      .h-cell:hover { transform: scale(1.18); border-color: ${dark ? '#fff' : '#0f172a'}; }
      .h-cell.sel { border-color: #fde047; box-shadow: 0 0 0 1px #fde047; }
      .heat-foot {
        margin-top: 12px; padding-top: 10px; border-top: 1px solid ${dark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.07)'};
        display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap;
        font-size: 11.5px; color: ${textSub};
      }
      .heat-foot b { color: ${textMain}; }
      .heat-scale { display: inline-flex; align-items: center; gap: 4px; font-size: 10.5px; color: ${textMuted}; }
      .heat-scale i { display: inline-block; width: 10px; height: 10px; border-radius: 3px; }
      /* Ranked Bars (Models / Tools / Commands / Skills) */
      .m-row { margin-bottom: 11px; }
      .m-row:last-child { margin-bottom: 0; }
      .m-top { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 4px; font-size: 12px; }
      .m-name { display: flex; align-items: center; gap: 7px; font-weight: 600; min-width: 0; }
      .m-name span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .m-nums { display: flex; align-items: baseline; gap: 7px; flex-shrink: 0; }
      .m-usd { font-weight: 700; color: ${dark ? '#6ee7b7' : '#059669'}; }
      .m-tok { font-size: 11px; color: ${textMuted}; }
      .track { height: 6px; border-radius: 999px; background: ${trackBg}; overflow: hidden; }
      .fill { height: 100%; border-radius: 999px; background: linear-gradient(90deg, #2563eb, #7c3aed, #10b981); }
      .m-rate { font-size: 10px; color: ${textMuted}; margin-top: 3px; display: flex; justify-content: space-between; }
      .rank-row { margin-bottom: 9px; }
      .rank-row:last-child { margin-bottom: 0; }
      .rank-top { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 12px; margin-bottom: 4px; }
      .rank-lbl { display: flex; align-items: center; gap: 7px; min-width: 0; font-family: ui-monospace, "Cascadia Code", Consolas, monospace; font-weight: 600; }
      .rank-lbl span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .rank-val { display: flex; align-items: baseline; gap: 7px; flex-shrink: 0; font-size: 11.5px; color: ${textSub}; font-weight: 700; }
      .rank-sub { font-size: 10.5px; font-weight: 500; color: ${textMuted}; }
      /* Sessions Explorer Tab */
      .sess-toolbar {
        display: flex; align-items: center; justify-content: space-between;
        flex-wrap: wrap; gap: 10px; margin-bottom: 14px;
      }
      .sess-left { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; flex: 1; min-width: 240px; }
      .search-inp {
        width: 240px; max-width: 100%; padding: 7px 12px; border-radius: 10px;
        border: 1px solid ${borderCol}; background: ${dark ? 'rgba(15,23,42,0.68)' : '#ffffff'};
        color: ${textMain}; font-size: 12px; outline: none;
      }
      .search-inp:focus { border-color: #6366f1; }
      .ws-pills { display: flex; align-items: center; gap: 5px; flex-wrap: wrap; }
      .ws-pill {
        border: 1px solid ${borderCol}; background: ${subCardBg}; color: ${textSub};
        border-radius: 999px; padding: 4px 10px; font-size: 11px; font-weight: 600; cursor: pointer;
      }
      .ws-pill.on {
        border-color: #6366f1;
        background: ${dark ? 'rgba(79,70,229,0.34)' : 'rgba(79,70,229,0.12)'};
        color: ${dark ? '#e0e7ff' : '#3730a3'};
      }
      .sess-grid {
        display: grid; grid-template-columns: repeat(auto-fill, minmax(320px, 1fr));
        gap: 13px;
      }
      .sess-card {
        background: ${cardBg}; border: 1px solid ${borderCol};
        border-radius: 16px; padding: 14px 15px; cursor: pointer;
        box-shadow: ${dark ? '0 8px 24px rgba(0,0,0,0.26), inset 0 1px 0 ' + innerTop : '0 6px 18px rgba(15,23,42,0.06), inset 0 1px 0 ' + innerTop};
        transition: transform .14s ease, border-color .14s ease;
      }
      .sess-card:hover { transform: translateY(-2px); border-color: rgba(99,102,241,0.62); }
      .sess-head { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; margin-bottom: 7px; }
      .sess-title { font-size: 13px; font-weight: 700; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .sess-time { font-size: 10.5px; color: ${textMuted}; flex-shrink: 0; }
      .sess-tags { display: flex; align-items: center; gap: 5px; margin-bottom: 11px; flex-wrap: wrap; }
      .s-tag {
        font-size: 10px; font-weight: 600; padding: 2px 7px; border-radius: 999px;
        background: ${subCardBg}; color: ${textSub}; border: 1px solid ${dark ? 'rgba(255,255,255,0.09)' : 'rgba(15,23,42,0.08)'};
      }
      .sess-body { display: flex; align-items: center; gap: 14px; }
      .sess-metrics { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 4px; font-size: 11.5px; }
      .sm-row { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; }
      .sm-k { color: ${textMuted}; }
      .sm-v { font-weight: 700; color: ${textMain}; }
      .sm-usd { font-weight: 800; color: ${dark ? '#34d399' : '#059669'}; font-size: 13px; }
      .quota-strip {
        margin-top: 12px; padding-top: 10px;
        border-top: 1px solid ${dark ? 'rgba(255,255,255,0.09)' : 'rgba(15,23,42,0.08)'};
      }
      /* Per-Request Call Log Table (Time, App, Provider, Model, Cost, In, Out, Cache, Speed, TTFT) */
      .log-kpis {
        display: grid; grid-template-columns: repeat(4, minmax(0, 1fr));
        gap: 12px; margin-bottom: 14px;
      }
      @media (max-width: 860px) { .log-kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
      .log-kpi {
        background: ${cardBg}; border: 1px solid ${borderCol};
        border-radius: 15px; padding: 13px 15px;
        box-shadow: ${dark ? '0 10px 26px rgba(0,0,0,0.28), inset 0 1px 0 ' + innerTop : '0 6px 18px rgba(15,23,42,0.06), inset 0 1px 0 ' + innerTop};
      }
      .log-kpi-top {
        display: flex; align-items: center; justify-content: space-between; gap: 6px;
        font-size: 11.5px; font-weight: 600; color: ${textMuted}; margin-bottom: 6px;
      }
      .log-kpi-pill {
        font-size: 10px; font-weight: 700; padding: 2px 7px; border-radius: 999px;
        background: ${subCardBg}; color: ${textSub};
        border: 1px solid ${dark ? 'rgba(255,255,255,0.09)' : 'rgba(15,23,42,0.08)'};
      }
      .log-kpi-val {
        font-size: 21px; font-weight: 800; color: ${textMain}; line-height: 1.2;
        font-variant-numeric: tabular-nums;
      }
      .log-kpi-sub { font-size: 11px; color: ${textMuted}; margin-top: 4px; }
      .log-card {
        background: ${cardBg}; border: 1px solid ${borderCol};
        border-radius: 16px; overflow: hidden;
        box-shadow: ${dark ? '0 10px 28px rgba(0,0,0,0.28), inset 0 1px 0 ' + innerTop : '0 8px 22px rgba(15,23,42,0.06), inset 0 1px 0 ' + innerTop};
      }
      .log-table-wrap { width: 100%; overflow-x: auto; }
      table.log-tbl {
        width: 100%; border-collapse: collapse; min-width: 860px;
        font-size: 12.5px; font-variant-numeric: tabular-nums;
      }
      table.log-tbl thead th {
        text-align: left; font-size: 11.5px; font-weight: 600; color: ${textMuted};
        padding: 11px 13px; white-space: nowrap;
        background: ${dark ? 'rgba(255,255,255,0.035)' : 'rgba(15,23,42,0.03)'};
        border-bottom: 1px solid ${dark ? 'rgba(255,255,255,0.09)' : 'rgba(15,23,42,0.09)'};
        user-select: none;
      }
      table.log-tbl thead th.num, table.log-tbl tbody td.num { text-align: right; }
      table.log-tbl tbody tr {
        cursor: pointer; transition: background .12s ease;
        border-bottom: 1px solid ${dark ? 'rgba(255,255,255,0.065)' : 'rgba(15,23,42,0.065)'};
      }
      table.log-tbl tbody tr:last-child { border-bottom: 0; }
      table.log-tbl tbody tr:hover {
        background: ${dark ? 'rgba(255,255,255,0.045)' : 'rgba(79,70,229,0.048)'};
      }
      table.log-tbl tbody td {
        padding: 11px 13px; white-space: nowrap; color: ${textMain}; vertical-align: middle;
      }
      .log-time { font-family: ui-monospace, "Cascadia Code", Consolas, monospace; color: ${textSub}; font-size: 12px; }
      .log-app { display: inline-flex; align-items: center; gap: 6px; font-weight: 600; color: ${textMain}; }
      .log-app-ic {
        width: 17px; height: 17px; border-radius: 5px; display: inline-grid; place-items: center;
        background: linear-gradient(135deg, rgba(59,130,246,0.22), rgba(139,92,246,0.26));
        border: 1px solid ${dark ? 'rgba(129,140,248,0.34)' : 'rgba(99,102,241,0.26)'};
        color: ${dark ? '#a5b4fc' : '#4f46e5'}; font-size: 10.5px; line-height: 1; flex-shrink: 0;
      }
      .log-prov { color: ${textSub}; font-size: 12px; }
      .log-model {
        font-family: ui-monospace, "Cascadia Code", Consolas, monospace;
        font-size: 12px; color: ${textMain}; max-width: 210px;
        overflow: hidden; text-overflow: ellipsis; display: inline-block; vertical-align: bottom;
      }
      .log-cost { font-weight: 700; color: ${textMain}; font-family: ui-monospace, "Cascadia Code", Consolas, monospace; }
      .log-num { font-family: ui-monospace, "Cascadia Code", Consolas, monospace; color: ${textSub}; }
      .log-spd { font-family: ui-monospace, "Cascadia Code", Consolas, monospace; font-weight: 700; color: ${textMain}; }
      .log-spd .u { font-weight: 500; font-size: 11px; color: ${textMuted}; margin-left: 2px; }
      .log-ttft { font-family: ui-monospace, "Cascadia Code", Consolas, monospace; font-weight: 600; color: ${textMain}; }
      .log-ttft.fast { color: ${dark ? '#4ade80' : '#15803d'}; }
      .log-ttft.slow { color: ${dark ? '#fbbf24' : '#b45309'}; }
      .th-q {
        display: inline-grid; place-items: center; width: 14px; height: 14px; margin-left: 4px;
        border-radius: 50%; border: 1px solid ${textMuted}; color: ${textMuted};
        font-size: 9.5px; font-weight: 700; line-height: 1; cursor: help; vertical-align: -1px;
        opacity: 0.78;
      }
      .th-q:hover { opacity: 1; color: ${textMain}; border-color: ${textMain}; }
      .log-foot {
        display: flex; align-items: center; justify-content: space-between; gap: 10px;
        padding: 10px 14px; border-top: 1px solid ${dark ? 'rgba(255,255,255,0.07)' : 'rgba(15,23,42,0.07)'};
        background: ${dark ? 'rgba(255,255,255,0.02)' : 'rgba(15,23,42,0.02)'};
        font-size: 11.5px; color: ${textMuted};
      }
    `;
    }

    if (!shell) {
      shell = document.createElement('div');
      shell.id = 'agy-mon-shell';
      shell.className = 'shell entering';
      shell.addEventListener('animationend', () => shell.classList.remove('entering'), { once: true });
      container = document.createElement('div');
      container.id = 'agy-mon-container';
      container.className = 'container';
      shell.appendChild(container);
      shadow.appendChild(shell);
    }

    // Shared computations
    const totalTokComp = Math.max(1, b.cached + b.uncached + b.think + b.reply);
    const tokenSegs = [
      { label: '缓存读取', value: b.cached, pct: (b.cached / totalTokComp) * 100, main: fmtTok(b.cached), extra: fmtUsd(b.cachedUsd), color: '#06b6d4' },
      { label: '未缓存输入', value: b.uncached, pct: (b.uncached / totalTokComp) * 100, main: fmtTok(b.uncached), extra: fmtUsd(b.inputUsd), color: '#3b82f6' },
      { label: '深度思考', value: b.think, pct: (b.think / totalTokComp) * 100, main: fmtTok(b.think), extra: '含于输出', color: '#8b5cf6' },
      { label: '回复输出', value: b.reply, pct: (b.reply / totalTokComp) * 100, main: fmtTok(b.reply), extra: fmtUsd(b.outputUsd), color: '#10b981' },
    ];
    const totalTimeSec = Math.max(0.01, timings.totalSec || (timings.waitSec + timings.thinkSec + timings.replySec + timings.toolSec));
    const timeSegs = [
      { label: '工具执行', value: timings.toolSec, pct: (timings.toolSec / totalTimeSec) * 100, main: fmtDur(timings.toolSec), extra: `${b.toolCalls} 次`, color: '#f59e0b' },
      { label: '模型等待', value: timings.waitSec, pct: (timings.waitSec / totalTimeSec) * 100, main: fmtDur(timings.waitSec), extra: `${b.requests} 次`, color: '#3b82f6' },
      { label: '模型回复', value: timings.replySec, pct: (timings.replySec / totalTimeSec) * 100, main: fmtDur(timings.replySec), extra: b.avgSpeed ? `${b.avgSpeed} t/s` : '', color: '#10b981' },
      { label: '模型思考', value: timings.thinkSec, pct: (timings.thinkSec / totalTimeSec) * 100, main: fmtDur(timings.thinkSec), extra: fmtTok(b.think), color: '#a855f7' },
    ];
    const renderDonutCardBody = (segs, centerTop, centerSub) => `
      <div class="donut-layout">
        ${buildDonutSvg(segs, centerTop, centerSub, trackBg, textMain, textMuted)}
        <div class="donut-legend">
          ${segs.map(s => `
            <div class="leg-item">
              <div class="leg-top">
                <span class="leg-name"><i class="dot" style="background:${s.color}"></i>${s.label}</span>
                <span>${s.pct.toFixed(1)}%</span>
              </div>
              <div class="leg-val"><span>${s.main}</span><span class="leg-extra">${s.extra}</span></div>
            </div>
          `).join('')}
        </div>
      </div>
    `;

    // Shared formatters for the per-request Call Log table (matches Time / App / Provider / Model / Cost / In / Out / Cache / Speed / TTFT)
    const nowDateObj = new Date();
    const todayDatePrefix = `${nowDateObj.getFullYear()}-${String(nowDateObj.getMonth() + 1).padStart(2, '0')}-${String(nowDateObj.getDate()).padStart(2, '0')}`;
    const fmtReqTime = ms => {
      if (!ms) return '—';
      const d = new Date(ms);
      const pad = n => String(n).padStart(2, '0');
      const hhmmss = `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
      const dk = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
      return dk === todayDatePrefix ? hhmmss : `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${hhmmss}`;
    };
    const fmtReqFullTime = ms => {
      if (!ms) return '';
      const d = new Date(ms);
      const pad = n => String(n).padStart(2, '0');
      return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
    };
    const fmtReqNum = n => {
      const v = Math.max(0, Math.round(Number(n) || 0));
      return v < 10_000 ? v.toLocaleString('en-US') : fmtTok(v);
    };
    const fmtReqCost = v => '$' + (Number(v) || 0).toFixed(4);
    const buildRequestRowsHtml = rows => {
      if (!rows.length) {
        return `<tr><td colspan="10" style="text-align:center;color:${textMuted};padding:28px 12px;">该时段暂无模型调用记录</td></tr>`;
      }
      return rows.map(r => {
        const hitBase = (r.cachedIn || 0) + (r.uncachedIn || 0);
        const hitPct = hitBase > 0 ? Math.round((r.cachedIn / hitBase) * 100) : 0;
        const spdHtml = typeof r.speed === 'number' && r.speed > 0
          ? `<span class="log-spd">≈${Math.round(r.speed)}<span class="u">tok/s</span></span>`
          : r.speedSkipReason === 'short_step'
            ? `<span class="log-num" style="opacity:0.62;font-size:10.5px;">短步</span>`
            : `<span class="log-num">—</span>`;
        const ttftCls = typeof r.ttft === 'number'
          ? (r.ttft <= 3 ? ' fast' : r.ttft >= 20 ? ' slow' : '')
          : '';
        const ttftHtml = typeof r.ttft === 'number'
          ? `<span class="log-ttft${ttftCls}">≈${r.ttft.toFixed(1)}s</span>`
          : `<span class="log-num">—</span>`;
        const rowTip = `${fmtReqFullTime(r.atMs)} · ${r.convTitle || r.convId} (${r.workspace || '全局对话'})\n点击跳转到该会话`;
        const outTip = `总输出 ${fmtReqNum(r.totalOut)}（思考 ${fmtReqNum(r.thinkTokens)} + 回复 ${fmtReqNum(r.replyTokens)}）`;
        const cacheTip = `缓存命中 ${fmtReqNum(r.cachedIn)}（命中率 ${hitPct}% · 节省 ${fmtReqCost(r.savedUsd)}）`;
        const spdTip = typeof r.speed === 'number' && r.speed > 0
          ? `纯流式解码速率：输出 ${r.totalOut} tok ÷ 流式 ${(r.streaming || 0).toFixed(1)}s（不含首字 ${typeof r.ttft === 'number' ? r.ttft.toFixed(1) + 's' : '—'}${r.e2eSpeed ? `；含首字端到端 ${r.e2eSpeed} tok/s` : ''}）`
          : r.speedSkipReason === 'short_step'
            ? `短步未计入测速（输出 ${r.totalOut} tok · 流式 ${(r.streaming || 0).toFixed(2)}s，需 ≥50 tok 且流式 ≥0.35s）`
            : r.speedSkipReason === 'buffered_burst'
              ? `单包缓冲突发样本（输出 ${r.totalOut} tok / 流式 ${(r.streaming || 0).toFixed(2)}s），已自动剔除以免干扰对比`
              : '缺少有效流式耗时，未计入解码速率';
        return `<tr data-cid="${escHtml(r.convId || '')}" title="${escHtml(rowTip)}">
          <td class="log-time">${escHtml(fmtReqTime(r.atMs))}</td>
          <td><span class="log-app"><span class="log-app-ic">✦</span><span>${escHtml(r.app || 'Antigravity')}</span></span></td>
          <td class="log-prov">${escHtml(r.provider || '会话日志')}</td>
          <td><span class="log-model" title="${escHtml(r.modelId || r.model)}">${escHtml(r.model || 'Unknown')}</span></td>
          <td class="num log-cost">${fmtReqCost(r.costUsd)}</td>
          <td class="num log-num">${fmtReqNum(r.uncachedIn)}</td>
          <td class="num log-num" title="${escHtml(outTip)}">${fmtReqNum(r.totalOut)}</td>
          <td class="num log-num" title="${escHtml(cacheTip)}">${fmtReqNum(r.cachedIn)}</td>
          <td class="num" title="${escHtml(spdTip)}">${spdHtml}</td>
          <td class="num" title="TTFT 首字响应耗时">${ttftHtml}</td>
        </tr>`;
      }).join('');
    };
    const buildRequestTableShell = (tbodyId, rowsHtml) => `
      <div class="log-table-wrap">
        <table class="log-tbl">
          <thead>
            <tr>
              <th>时间</th>
              <th>${uiTr('应用', 'App')}</th>
              <th>供应商</th>
              <th>模型</th>
              <th class="num">成本</th>
              <th class="num">新增输入</th>
              <th class="num">输出</th>
              <th class="num">缓存命中</th>
              <th class="num">速度<span class="th-q" title="纯流式解码速率：输出 Token ÷ 流式生成耗时（不含 TTFT 首字等待，自动过滤 <50 tok 或 <0.35s 短步与缓冲异常样本，支持各模型横向对比）">?</span></th>
              <th class="num">首字<span class="th-q" title="TTFT（Time To First Token）：从发出请求到收到首个响应 Token 的耗时">?</span></th>
            </tr>
          </thead>
          <tbody${tbodyId ? ` id="${tbodyId}"` : ''}>${rowsHtml}</tbody>
        </table>
      </div>
    `;

    // Build body HTML for current tab
    let bodyHtml = '';

    if (monitorTab === 'overview') {
      const maxBarVal = Math.max(0.0001, ...daily14.map(d => (monitorChartMode === 'usd' ? d.costUsd : d.tokens)));
      const maxModelUsd = Math.max(0.0001, ...byModel.map(m => m.costUsd));
      const totalModelUsd = Math.max(0.0001, byModel.reduce((a, m) => a + m.costUsd, 0));

      // Align 84-day heatmap into Monday-first columns
      const padLead = heatmap.length ? heatmap[0].dow : 0;
      const heatCells = [...Array.from({ length: padLead }, () => null), ...heatmap];
      const weeks = [];
      for (let i = 0; i < heatCells.length; i += 7) weeks.push(heatCells.slice(i, i + 7));
      const maxHeat = Math.max(0.0001, ...heatmap.map(d => (monitorHeatMode === 'usd' ? d.costUsd : d.tokens)));
      const defaultDay = [...heatmap].reverse().find(d => d.tokens > 0) || heatmap[heatmap.length - 1] || null;
      const activeDayObj = heatmap.find(d => d.date === monitorSelectedDay) || defaultDay;
      if (activeDayObj && !monitorSelectedDay) monitorSelectedDay = activeDayObj.date;

      const monthMarks = [];
      let lastMo = '';
      weeks.forEach((wk, idx) => {
        const firstReal = wk.find(Boolean);
        const mo = firstReal ? firstReal.date.slice(5, 7) + '月' : '';
        monthMarks.push(mo && mo !== lastMo ? (lastMo = mo, mo) : '');
      });

      const ovSegs = monitorOverviewDonut === 'time' ? timeSegs : tokenSegs;
      const ovCenterTop = monitorOverviewDonut === 'time' ? fmtDur(timings.totalSec) : fmtTok(b.tokens);
      const ovCenterSub = monitorOverviewDonut === 'time' ? '活跃时长' : '总 Token';

      bodyHtml = `
        <div class="kpi-grid-6">
          <div class="card kpi-card">
            <div class="kpi-lbl"><span>总 Token</span><span class="kpi-tag">${periodLabel}</span></div>
            <div class="kpi-val grad-blue">${fmtTok(b.tokens)}</div>
            <div class="kpi-sub">输入 ${fmtTok(b.uncached)} · 缓存 ${fmtTok(b.cached)}</div>
          </div>
          <div class="card kpi-card">
            <div class="kpi-lbl"><span>美元</span><span class="kpi-tag">${fmtCny(b.costUsd)}</span></div>
            <div class="kpi-val grad-usd">${fmtUsd(b.costUsd)}</div>
            <div class="kpi-sub">入 ${fmtUsd(b.inputUsd)} · 缓 ${fmtUsd(b.cachedUsd)} · 出 ${fmtUsd(b.outputUsd)}</div>
          </div>
          <div class="card kpi-card">
            <div class="kpi-lbl"><span>缓存节省</span><span class="kpi-tag">命中 ${cacheHitPct}%</span></div>
            <div class="kpi-val grad-save">${fmtUsd(b.savedUsd)}</div>
            <div class="kpi-sub">相比无缓存省下 ${fmtCny(b.savedUsd).replace(/^≈\s*/, '')}</div>
          </div>
          <div class="card kpi-card">
            <div class="kpi-lbl"><span>工具调用</span><span class="kpi-tag">${fmtDur(timings.toolSec)}</span></div>
            <div class="kpi-val">${b.toolCalls.toLocaleString('en-US')}</div>
            <div class="kpi-sub">模型调用 ${b.requests.toLocaleString('en-US')} 次</div>
          </div>
          <div class="card kpi-card">
            <div class="kpi-lbl"><span>活跃时长</span><span class="kpi-tag">${b.avgSpeed ? b.avgSpeed + ' t/s' : '—'}</span></div>
            <div class="kpi-val">${fmtDur(timings.totalSec)}</div>
            <div class="kpi-sub">模型 ${fmtDur(timings.waitSec + timings.thinkSec + timings.replySec)} · 工具 ${fmtDur(timings.toolSec)}</div>
          </div>
          <div class="card kpi-card">
            <div class="kpi-lbl"><span>会话数</span><span class="kpi-tag">${b.turns} 轮</span></div>
            <div class="kpi-val">${b.sessions}</div>
            <div class="kpi-sub">均价 ${fmtUsd(avgCostPerConv)} / 会话</div>
          </div>
        </div>

        <div class="grid-2-wide">
          <div class="card">
            <div class="card-hd">
              <h2>近 14 天趋势（${monitorChartMode === 'usd' ? '美元' : 'Token'}）</h2>
              <div class="mini-seg" id="monChartMode">
                <button type="button" data-m="usd" class="${monitorChartMode === 'usd' ? 'on' : ''}">$ 美元</button>
                <button type="button" data-m="tokens" class="${monitorChartMode === 'tokens' ? 'on' : ''}">Token</button>
              </div>
            </div>
            <div class="chart-wrap">
              ${daily14.map(d => {
                const v = monitorChartMode === 'usd' ? d.costUsd : d.tokens;
                const h = v > 0 ? Math.max(8, Math.round((v / maxBarVal) * 136)) : 4;
                const topTxt = v > 0 ? (monitorChartMode === 'usd' ? fmtUsd(v) : fmtTok(v)) : '';
                const tip = `${d.date}\n美元：${fmtUsd(d.costUsd)} (${fmtCny(d.costUsd)})\nToken：${fmtTok(d.tokens)}\n调用：${d.requests} 次 · ${d.sessions} 个会话`;
                return `<div class="c-col" title="${escHtml(tip)}">
                  <div class="c-val">${topTxt}</div>
                  <div class="c-bar" style="height:${h}px;opacity:${v > 0 ? 1 : 0.25}"></div>
                  <div class="c-lbl">${d.date.slice(5)}</div>
                </div>`;
              }).join('')}
            </div>
          </div>

          <div class="card">
            <div class="card-hd">
              <h2>${monitorOverviewDonut === 'time' ? '耗时分布' : 'Token 构成'}（${periodLabel}）</h2>
              <div class="mini-seg" id="monOvDonut">
                <button type="button" data-d="tokens" class="${monitorOverviewDonut === 'tokens' ? 'on' : ''}">Token</button>
                <button type="button" data-d="time" class="${monitorOverviewDonut === 'time' ? 'on' : ''}">耗时</button>
              </div>
            </div>
            ${renderDonutCardBody(ovSegs, ovCenterTop, ovCenterSub)}
          </div>
        </div>

        <div class="grid-2-eq">
          <div class="card">
            <div class="card-hd">
              <h2>近 20 周活跃度</h2>
              <div class="mini-seg" id="monHeatMode">
                <button type="button" data-h="usd" class="${monitorHeatMode === 'usd' ? 'on' : ''}">$ 美元</button>
                <button type="button" data-h="tokens" class="${monitorHeatMode === 'tokens' ? 'on' : ''}">Token</button>
              </div>
            </div>
            <div class="heat-body">
              <div class="heat-days">
                ${isEnUi() ? '<span>Mon</span><span></span><span>Wed</span><span></span><span>Fri</span><span></span><span>Sun</span>' : '<span>一</span><span></span><span>三</span><span></span><span>五</span><span></span><span>日</span>'}
              </div>
              <div class="heat-grid-wrap">
                <div class="heat-months" style="grid-template-columns:repeat(${weeks.length}, minmax(16px, 1fr));">
                  ${monthMarks.map(m => `<span>${m}</span>`).join('')}
                </div>
                <div class="heat-cols" style="grid-template-columns:repeat(${weeks.length}, minmax(16px, 1fr));">
                  ${weeks.map(wk => `<div class="heat-col">${wk.map(d => {
                    if (!d) return '<div class="h-cell empty"></div>';
                    const v = monitorHeatMode === 'usd' ? d.costUsd : d.tokens;
                    const lv = v <= 0 ? 0 : v <= maxHeat * 0.25 ? 1 : v <= maxHeat * 0.5 ? 2 : v <= maxHeat * 0.78 ? 3 : 4;
                    const sel = d.date === monitorSelectedDay ? ' sel' : '';
                    const tip = `${d.date} · 美元 ${fmtUsd(d.costUsd)} · Token ${fmtTok(d.tokens)} · ${d.requests} 次调用`;
                    return `<div class="h-cell lv${lv}${sel}" data-day="${d.date}" title="${escHtml(tip)}"></div>`;
                  }).join('')}</div>`).join('')}
                </div>
              </div>
            </div>
            <div class="heat-foot">
              <span id="monHeatInfo">${activeDayObj
                ? `<b>${activeDayObj.date}</b> · 美元 <b>${fmtUsd(activeDayObj.costUsd)}</b> · Token <b>${fmtTok(activeDayObj.tokens)}</b> · ${activeDayObj.requests} 次调用 · ${activeDayObj.sessions} 个会话`
                : '暂无活跃记录'}</span>
              <span class="heat-scale">
                少
                <i style="background:${dark ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.06)'}"></i>
                <i style="background:${dark ? 'rgba(56,189,248,0.28)' : 'rgba(59,130,246,0.22)'}"></i>
                <i style="background:${dark ? 'rgba(59,130,246,0.52)' : 'rgba(59,130,246,0.45)'}"></i>
                <i style="background:${dark ? 'rgba(99,102,241,0.78)' : 'rgba(79,70,229,0.7)'}"></i>
                <i style="background:${dark ? '#34d399' : '#059669'}"></i>
                多
              </span>
            </div>
          </div>

          <div class="card">
            <div class="card-hd">
              <h2>模型费用排行</h2>
              <span class="hd-meta">合计 ${fmtUsd(b.costUsd)}</span>
            </div>
            ${byModel.length ? byModel.slice(0, 5).map(m => {
              const pct = Math.round((m.costUsd / totalModelUsd) * 100);
              const barW = Math.max(4, Math.round((m.costUsd / maxModelUsd) * 100));
              return `<div class="m-row">
                <div class="m-top">
                  <div class="m-name"><span class="dot" style="background:${modelAccentColor(m.model)}"></span><span>${escHtml(m.model)}</span></div>
                  <div class="m-nums"><span class="m-usd">${fmtUsd(m.costUsd)}</span><span class="m-tok">${fmtTok(m.tokens)} · ${pct}%</span></div>
                </div>
                <div class="track"><div class="fill" style="width:${barW}%"></div></div>
                <div class="m-rate"><span>${m.requests} 次 · ${m.avgSpeed ? `⚡ ${m.avgSpeed} t/s` : '速度待采样'}${m.avgTtft != null ? ` · 首字 ${m.avgTtft.toFixed(1)}s` : ''} · 省 ${fmtUsd(m.savedUsd)}</span><span>$${m.inPerM}/$${m.cachedPerM}/$${m.outPerM} per 1M</span></div>
              </div>`;
            }).join('') : `<div style="color:${textMuted};padding:20px 0;text-align:center;">该时段暂无模型调用记录</div>`}
            ${(() => {
              const qGroups = collectQuotaWindows(quotas);
              if (!qGroups.length) return '';
              return `<div class="quota-strip">
                <div style="font-size:11.5px;font-weight:700;color:${textMain};margin-bottom:8px;">实时配额与重置时间</div>
                <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:10px;">
                  ${qGroups.slice(0, 2).map(g => `<div style="padding:8px 10px;border-radius:11px;background:${subCardBg};border:1px solid ${dark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.07)'};">
                    <div style="font-size:11.5px;font-weight:700;color:${textMain};margin-bottom:6px;">${escHtml(g.name)}</div>
                    ${g.windows.map(w => {
                      const rst = fmtResetTime(w.resetTime, false) || (w.pct >= 100 ? '满额' : '');
                      const col = w.pct <= 20 ? '#ef4444' : w.pct <= 50 ? '#f59e0b' : 'linear-gradient(90deg,#2563eb,#38bdf8,#10b981)';
                      return `<div style="margin-bottom:6px;">
                        <div style="display:flex;justify-content:space-between;align-items:baseline;gap:6px;font-size:10.5px;margin-bottom:3px;">
                          <span style="color:${textSub};font-weight:600;">${escHtml(w.label)} · <b style="color:${textMain};">${w.pct}%</b></span>
                          <span style="color:${textMuted};font-size:10px;">${escHtml(rst)}</span>
                        </div>
                        <div class="track"><div class="fill" style="width:${w.pct}%;background:${col};"></div></div>
                      </div>`;
                    }).join('')}
                  </div>`).join('')}
                </div>
              </div>`;
            })()}
          </div>
        </div>

        <div class="log-card" style="margin-top:14px;">
          <div class="card-hd" style="padding:14px 16px 10px;margin-bottom:0;">
            <h2>最近调用明细（时间 · 速度 · 首字）</h2>
            <div style="display:flex;align-items:center;gap:10px;">
              <span class="hd-meta">平均首字 ${b.avgTtft != null ? '≈' + b.avgTtft.toFixed(1) + 's' : '—'} · 均速 ${b.avgSpeed != null ? '≈' + Math.round(b.avgSpeed) + ' tok/s' : '—'}</span>
              <button type="button" class="act-btn" id="monOpenAllLogs" style="padding:4px 10px;font-size:11px;">查看全部明细 →</button>
            </div>
          </div>
          ${buildRequestTableShell('', buildRequestRowsHtml(periodReqLogs.slice(0, 6)))}
        </div>
      `;
    } else if (monitorTab === 'logs') {
      // Tab 2: Full Per-Request Call Log Explorer (Time / App / Provider / Model / Cost / In / Out / Cache / Speed / TTFT)
      const logModels = [...new Set(periodReqLogs.map(r => r.modelFamily || r.model).filter(Boolean))].slice(0, 6);
      bodyHtml = `
        <div class="log-kpis">
          <div class="log-kpi">
            <div class="log-kpi-top"><span>本时段调用</span><span class="log-kpi-pill">${periodLabel}</span></div>
            <div class="log-kpi-val">${b.requests.toLocaleString()} <span style="font-size:13px;font-weight:600;color:${textMuted};">次</span></div>
            <div class="log-kpi-sub">明细保留最近 ${periodReqLogs.length} 条记录</div>
          </div>
          <div class="log-kpi">
            <div class="log-kpi-top"><span>估算总成本</span><span class="log-kpi-pill">API 计价</span></div>
            <div class="log-kpi-val" style="color:${dark ? '#34d399' : '#059669'};">${fmtUsd(b.costUsd)}</div>
            <div class="log-kpi-sub">缓存命中累计省 ${fmtUsd(b.savedUsd)}</div>
          </div>
          <div class="log-kpi">
            <div class="log-kpi-top"><span>平均输出速度</span><span class="log-kpi-pill">纯解码 tok/s</span></div>
            <div class="log-kpi-val">${b.avgSpeed != null ? '≈' + b.avgSpeed + ' <span style="font-size:12.5px;font-weight:600;color:' + textMuted + ';">tok/s</span>' : '—'}</div>
            <div class="log-kpi-sub">流式加权 · 已过滤短步与 TTFT（输出 ${fmtTok(b.output)}）</div>
          </div>
          <div class="log-kpi">
            <div class="log-kpi-top"><span>平均首字 (TTFT)</span><span class="log-kpi-pill">P95 ${b.p95Ttft != null ? b.p95Ttft.toFixed(1) + 's' : '—'}</span></div>
            <div class="log-kpi-val">${b.avgTtft != null ? '≈' + b.avgTtft.toFixed(1) + 's' : '—'}</div>
            <div class="log-kpi-sub">从发出请求到首个 Token 返回</div>
          </div>
        </div>

        <div class="sess-toolbar">
          <div class="sess-left">
            <input id="monLogSearch" class="search-inp" type="text" placeholder="搜索模型、会话标题、项目或供应商..." value="${escHtml(monitorLogSearch)}" />
            <div class="ws-pills" id="monLogModelPills">
              <button type="button" data-lm="all" class="ws-pill ${monitorLogModel === 'all' ? 'on' : ''}">全部模型 ${periodReqLogs.length}</button>
              ${logModels.map(m => {
                const cnt = periodReqLogs.filter(r => (r.modelFamily || r.model) === m).length;
                return `<button type="button" data-lm="${escHtml(m)}" class="ws-pill ${monitorLogModel === m ? 'on' : ''}">${escHtml(m)} ${cnt}</button>`;
              }).join('')}
            </div>
          </div>
          <div class="seg" id="monLogSort">
            <button type="button" data-ls="time" class="${monitorLogSort === 'time' ? 'on' : ''}">最新时间</button>
            <button type="button" data-ls="cost" class="${monitorLogSort === 'cost' ? 'on' : ''}">成本最高</button>
            <button type="button" data-ls="ttft" class="${monitorLogSort === 'ttft' ? 'on' : ''}">首字最慢</button>
            <button type="button" data-ls="speed" class="${monitorLogSort === 'speed' ? 'on' : ''}">速度最快</button>
          </div>
        </div>

        <div class="log-card">
          ${buildRequestTableShell('monLogTbody', '')}
          <div class="log-foot" id="monLogFoot"></div>
        </div>
      `;
    } else if (monitorTab === 'insights') {
      const toolColors = ['#38bdf8', '#818cf8', '#34d399', '#f59e0b', '#f472b6', '#2dd4bf', '#a78bfa', '#60a5fa', '#fb923c', '#94a3b8'];
      const maxTool = Math.max(1, ...topTools.map(t => t.count));
      const maxCmd = Math.max(1, ...topCommands.map(c => c.count));
      const maxSkill = Math.max(1, ...topSkills.map(s => s.count));
      const maxWs = Math.max(0.0001, ...byWorkspace.map(w => w.costUsd));

      bodyHtml = `
        <div class="grid-2-eq">
          <div class="card">
            <div class="card-hd">
              <h2>Token 构成（${periodLabel}）</h2>
              <span class="hd-meta">合计 ${fmtTok(b.tokens)} · ${fmtUsd(b.costUsd)}</span>
            </div>
            ${renderDonutCardBody(tokenSegs, fmtTok(b.tokens), '总 Token')}
          </div>
          <div class="card">
            <div class="card-hd">
              <h2>耗时分布（${periodLabel}）</h2>
              <span class="hd-meta">输出速率 ${b.avgSpeed ? b.avgSpeed + ' tok/s' : '—'}</span>
            </div>
            ${renderDonutCardBody(timeSegs, fmtDur(timings.totalSec), '活跃时长')}
          </div>
        </div>

        <div class="grid-3">
          <div class="card">
            <div class="card-hd">
              <h2>工具调用 TOP 10</h2>
              <span class="hd-meta">${b.toolCalls.toLocaleString('en-US')} 次</span>
            </div>
            ${topTools.length ? topTools.map((t, i) => `
              <div class="rank-row">
                <div class="rank-top">
                  <div class="rank-lbl"><i class="dot" style="background:${toolColors[i % toolColors.length]}"></i><span>${escHtml(t.name)}</span></div>
                  <div class="rank-val"><span class="rank-sub">${t.durationSec > 0 ? fmtDur(t.durationSec) : ''}</span><span>×${t.count}</span></div>
                </div>
                <div class="track"><div class="fill" style="width:${Math.max(4, Math.round((t.count / maxTool) * 100))}%;background:${toolColors[i % toolColors.length]}"></div></div>
              </div>
            `).join('') : `<div style="color:${textMuted};padding:20px 0;text-align:center;">该时段暂无工具调用</div>`}
          </div>

          <div class="card">
            <div class="card-hd">
              <h2>命令执行 TOP 10</h2>
              <span class="hd-meta">${topCommands.reduce((a, c) => a + c.count, 0)} 次</span>
            </div>
            ${topCommands.length ? topCommands.map((c, i) => `
              <div class="rank-row">
                <div class="rank-top">
                  <div class="rank-lbl"><i class="dot" style="background:${toolColors[(i + 2) % toolColors.length]}"></i><span>${escHtml(c.name)}</span></div>
                  <div class="rank-val"><span>×${c.count}</span></div>
                </div>
                <div class="track"><div class="fill" style="width:${Math.max(4, Math.round((c.count / maxCmd) * 100))}%;background:${toolColors[(i + 2) % toolColors.length]}"></div></div>
              </div>
            `).join('') : `<div style="color:${textMuted};padding:20px 0;text-align:center;">该时段暂无终端命令记录</div>`}
          </div>

          <div class="card">
            <div class="card-hd">
              <h2>${monitorCol3Mode === 'skills' ? '技能调用' : '项目分布'}</h2>
              <div class="mini-seg" id="monCol3Mode">
                <button type="button" data-c3="skills" class="${monitorCol3Mode === 'skills' ? 'on' : ''}">技能</button>
                <button type="button" data-c3="workspaces" class="${monitorCol3Mode === 'workspaces' ? 'on' : ''}">项目</button>
              </div>
            </div>
            ${monitorCol3Mode === 'skills'
              ? (topSkills.length ? topSkills.map((sk, i) => `
                <div class="rank-row">
                  <div class="rank-top">
                    <div class="rank-lbl"><i class="dot" style="background:${toolColors[(i + 4) % toolColors.length]}"></i><span>${escHtml(sk.name)}</span></div>
                    <div class="rank-val"><span class="rank-sub">${sk.lastUsedMs ? fmtRelTime(sk.lastUsedMs) : ''}</span><span>×${sk.count}</span></div>
                  </div>
                  <div class="track"><div class="fill" style="width:${Math.max(6, Math.round((sk.count / maxSkill) * 100))}%;background:${toolColors[(i + 4) % toolColors.length]}"></div></div>
                </div>
              `).join('') : `<div style="color:${textMuted};padding:20px 0;text-align:center;">该时段暂无技能加载记录</div>`)
              : (byWorkspace.length ? byWorkspace.slice(0, 8).map((w, i) => `
                <div class="rank-row">
                  <div class="rank-top">
                    <div class="rank-lbl" style="font-family:inherit;"><i class="dot" style="background:${toolColors[i % toolColors.length]}"></i><span>${escHtml(w.name)}</span></div>
                    <div class="rank-val"><span class="rank-sub">${w.sessions} 会话 · ${fmtTok(w.tokens)}</span><span class="m-usd">${fmtUsd(w.costUsd)}</span></div>
                  </div>
                  <div class="track"><div class="fill" style="width:${Math.max(4, Math.round((w.costUsd / maxWs) * 100))}%"></div></div>
                </div>
              `).join('') : `<div style="color:${textMuted};padding:20px 0;text-align:center;">暂无项目统计</div>`)}
          </div>
        </div>
      `;
    } else {
      // Tab 3: Searchable & Sortable All-Sessions Explorer
      const wsChips = byWorkspace.slice(0, 6);
      bodyHtml = `
        <div class="sess-toolbar">
          <div class="sess-left">
            <input id="monSearch" class="search-inp" type="text" placeholder="搜索会话标题、项目或模型..." value="${escHtml(monitorSearch)}" />
            <div class="ws-pills" id="monWsPills">
              <button type="button" data-ws="all" class="ws-pill ${monitorWorkspace === 'all' ? 'on' : ''}">全部 ${allConvs.length}</button>
              ${wsChips.map(w => `<button type="button" data-ws="${escHtml(w.name)}" class="ws-pill ${monitorWorkspace === w.name ? 'on' : ''}">${escHtml(w.name)} ${w.sessions}</button>`).join('')}
            </div>
          </div>
          <div class="seg" id="monSort">
            <button type="button" data-s="cost" class="${monitorSort === 'cost' ? 'on' : ''}">按美元</button>
            <button type="button" data-s="tokens" class="${monitorSort === 'tokens' ? 'on' : ''}">按 Token</button>
            <button type="button" data-s="recent" class="${monitorSort === 'recent' ? 'on' : ''}">最近更新</button>
            <button type="button" data-s="context" class="${monitorSort === 'context' ? 'on' : ''}">当前上下文</button>
          </div>
        </div>
        <div class="sess-grid" id="monSessGrid"></div>
      `;
    }

    container.innerHTML = `
      <div class="topbar">
        <div class="title-wrap">
          <div class="logo-box">✦</div>
          <div>
            <div class="title-h"><h1>Token 与美元监控台</h1></div>
            <div class="subtitle">${dash?.scannedConversations || 0} 个本地会话 · ${periodLabel}</div>
          </div>
        </div>
        <div class="nav-tabs" id="monTabs">
          <button type="button" data-t="overview" class="${monitorTab === 'overview' ? 'on' : ''}">总览</button>
          <button type="button" data-t="logs" class="${monitorTab === 'logs' ? 'on' : ''}">调用明细 <span class="tab-cnt">${periodReqLogs.length}</span></button>
          <button type="button" data-t="insights" class="${monitorTab === 'insights' ? 'on' : ''}">工具与耗时</button>
          <button type="button" data-t="sessions" class="${monitorTab === 'sessions' ? 'on' : ''}">全部会话 <span class="tab-cnt">${allConvs.length}</span></button>
        </div>
        <div class="actions">
          <div class="seg" id="monPeriods" style="${monitorTab === 'sessions' ? 'opacity:0.45;pointer-events:none;' : ''}">
            <button type="button" data-p="today" class="${monitorPeriod === 'today' ? 'on' : ''}">今日</button>
            <button type="button" data-p="week" class="${monitorPeriod === 'week' ? 'on' : ''}">近 7 天</button>
            <button type="button" data-p="month" class="${monitorPeriod === 'month' ? 'on' : ''}">近 30 天</button>
            <button type="button" data-p="all" class="${monitorPeriod === 'all' ? 'on' : ''}">全部</button>
          </div>
          ${telemetry?.update?.hasUpdate
            ? `<button type="button" class="act-btn" id="monUpdate" style="border-color:rgba(52,211,153,0.55);color:${dark ? '#6ee7b7' : '#047857'};" title="发现新版本 v${escHtml(telemetry.update.latestVersion)}，点击一键下载更新">${telemetry.update.status === 'updating' ? '⏳ 更新中...' : `⬆ 更新 v${escHtml(telemetry.update.latestVersion)}`}</button>`
            : `<button type="button" class="act-btn" id="monUpdate" title="从 GitHub Releases 检查插件最新版本">${telemetry?.update?.status === 'checking' ? '⏳ 检查中...' : telemetry?.update?.status === 'up-to-date' ? `✓ v${escHtml(telemetry.update.currentVersion || '')} 最新` : '🔄 检查更新'}</button>`}
          <button type="button" class="act-btn" id="monRefresh">↻ 刷新</button>
          <button type="button" class="act-btn" id="monClose">✕ 返回对话</button>
        </div>
      </div>
      ${bodyHtml}
    `;

    // Bind Topbar Controls
    for (const btn of container.querySelectorAll('#monTabs button')) {
      btn.onclick = () => {
        if (monitorTab === btn.dataset.t) return;
        monitorTab = btn.dataset.t;
        renderMonitorOverlay(true);
      };
    }
    for (const btn of container.querySelectorAll('#monPeriods button')) {
      btn.onclick = () => {
        if (monitorPeriod === btn.dataset.p) return;
        monitorPeriod = btn.dataset.p;
        renderMonitorOverlay(true);
      };
    }
    container.querySelector('#monUpdate')?.addEventListener('click', ev => {
      const btn = ev.currentTarget;
      if (telemetry?.update?.hasUpdate) {
        btn.textContent = '⏳ 更新中...';
        showToast(`正在从 GitHub 下载并安装 v${telemetry?.update?.latestVersion || ''}...`);
        invokeSidecar({ action: 'installUpdate' });
      } else {
        btn.textContent = '⏳ 检查中...';
        invokeSidecar({ action: 'checkUpdate' });
      }
    });
    container.querySelector('#monRefresh').onclick = () => {
      invokeSidecar({ action: 'refreshDashboard' });
      showToast('已刷新用量统计');
    };
    container.querySelector('#monClose').onclick = closeMonitorOverlay;

    // Bind Overview Controls
    for (const btn of container.querySelectorAll('#monChartMode button')) {
      btn.onclick = () => {
        if (monitorChartMode === btn.dataset.m) return;
        monitorChartMode = btn.dataset.m;
        renderMonitorOverlay(true);
      };
    }
    for (const btn of container.querySelectorAll('#monOvDonut button')) {
      btn.onclick = () => {
        if (monitorOverviewDonut === btn.dataset.d) return;
        monitorOverviewDonut = btn.dataset.d;
        renderMonitorOverlay(true);
      };
    }
    for (const btn of container.querySelectorAll('#monHeatMode button')) {
      btn.onclick = () => {
        if (monitorHeatMode === btn.dataset.h) return;
        monitorHeatMode = btn.dataset.h;
        renderMonitorOverlay(true);
      };
    }
    const heatInfoEl = container.querySelector('#monHeatInfo');
    for (const cell of container.querySelectorAll('.h-cell[data-day]')) {
      cell.onclick = () => {
        monitorSelectedDay = cell.dataset.day;
        for (const c of container.querySelectorAll('.h-cell.sel')) c.classList.remove('sel');
        cell.classList.add('sel');
        const d = heatmap.find(x => x.date === monitorSelectedDay);
        if (d && heatInfoEl) {
          heatInfoEl.innerHTML = `<b>${d.date}</b> · 美元 <b>${fmtUsd(d.costUsd)}</b> · Token <b>${fmtTok(d.tokens)}</b> · ${d.requests} 次调用 · ${d.sessions} 个会话`;
        }
      };
    }

    // Bind Overview recent call log jump & row click
    container.querySelector('#monOpenAllLogs')?.addEventListener('click', () => {
      monitorTab = 'logs';
      renderMonitorOverlay(true);
    });
    if (monitorTab === 'overview') {
      for (const tr of container.querySelectorAll('table.log-tbl tbody tr[data-cid]')) {
        if (tr.dataset.cid) tr.onclick = () => openConversationById(tr.dataset.cid);
      }
    }

    // Bind Call Logs Tab (independent re-render keeps #monLogSearch focus intact!)
    if (monitorTab === 'logs') {
      const tbody = container.querySelector('#monLogTbody');
      const foot = container.querySelector('#monLogFoot');
      const renderLogRows = () => {
        if (!tbody) return;
        const q = monitorLogSearch.trim().toLowerCase();
        const filtered = periodReqLogs.filter(r => {
          if (monitorLogModel !== 'all' && (r.modelFamily || r.model) !== monitorLogModel) return false;
          if (!q) return true;
          return `${r.model} ${r.modelId} ${r.provider} ${r.app} ${r.convTitle} ${r.workspace}`.toLowerCase().includes(q);
        });
        const sorted = [...filtered].sort((a, b2) => {
          if (monitorLogSort === 'cost') return (b2.costUsd || 0) - (a.costUsd || 0);
          if (monitorLogSort === 'ttft') return (b2.ttft ?? -1) - (a.ttft ?? -1);
          if (monitorLogSort === 'speed') return (b2.speed ?? -1) - (a.speed ?? -1);
          return (b2.atMs - a.atMs) || ((b2.idx || 0) - (a.idx || 0));
        });
        const shown = sorted.slice(0, monitorLogLimit);
        tbody.innerHTML = buildRequestRowsHtml(shown);
        for (const tr of tbody.querySelectorAll('tr[data-cid]')) {
          if (tr.dataset.cid) tr.onclick = () => openConversationById(tr.dataset.cid);
        }
        if (foot) {
          const remain = Math.max(0, sorted.length - shown.length);
          foot.innerHTML = `<span>已显示 ${shown.length} / ${sorted.length} 条调用明细（点击任意行可跳转至对应会话）</span>${
            remain > 0
              ? `<button type="button" class="act-btn" id="monLogMore" style="padding:4px 11px;font-size:11px;">加载更多（剩余 ${remain} 条）</button>`
              : '<span>已展示全部匹配记录</span>'
          }`;
          foot.querySelector('#monLogMore')?.addEventListener('click', () => {
            monitorLogLimit += 50;
            renderLogRows();
          });
        }
        localizeOwnRoot(shadow);
      };
      renderLogRows();

      const logSearchEl = container.querySelector('#monLogSearch');
      if (logSearchEl) {
        logSearchEl.oninput = () => {
          monitorLogSearch = logSearchEl.value;
          monitorLogLimit = 50;
          renderLogRows();
        };
      }
      for (const btn of container.querySelectorAll('#monLogModelPills button')) {
        btn.onclick = () => {
          monitorLogModel = btn.dataset.lm;
          monitorLogLimit = 50;
          for (const b2 of container.querySelectorAll('#monLogModelPills button')) b2.classList.toggle('on', b2 === btn);
          renderLogRows();
        };
      }
      for (const btn of container.querySelectorAll('#monLogSort button')) {
        btn.onclick = () => {
          monitorLogSort = btn.dataset.ls;
          for (const b2 of container.querySelectorAll('#monLogSort button')) b2.classList.toggle('on', b2 === btn);
          renderLogRows();
        };
      }
    }

    // Bind Insights Controls
    for (const btn of container.querySelectorAll('#monCol3Mode button')) {
      btn.onclick = () => {
        if (monitorCol3Mode === btn.dataset.c3) return;
        monitorCol3Mode = btn.dataset.c3;
        renderMonitorOverlay(true);
      };
    }

    // Bind Sessions Tab (renders cards independently so typing in search NEVER drops focus!)
    if (monitorTab === 'sessions') {
      const grid = container.querySelector('#monSessGrid');
      const renderSessionCards = () => {
        if (!grid) return;
        const q = monitorSearch.trim().toLowerCase();
        const filtered = allConvs.filter(c => {
          if (monitorWorkspace !== 'all' && c.workspace !== monitorWorkspace) return false;
          if (!q) return true;
          return `${c.title} ${c.workspace} ${c.model} ${c.id}`.toLowerCase().includes(q);
        });
        const sorted = [...filtered].sort((a, c2) => {
          if (monitorSort === 'tokens') return c2.tokens - a.tokens;
          if (monitorSort === 'recent') return (c2.lastUpdatedMs || 0) - (a.lastUpdatedMs || 0);
          if (monitorSort === 'context') return (c2.contextPct || 0) - (a.contextPct || 0);
          return c2.costUsd - a.costUsd;
        });
        if (!sorted.length) {
          grid.innerHTML = `<div class="card" style="grid-column:1/-1;text-align:center;color:${textMuted};padding:28px;">没有匹配的会话记录</div>`;
          return;
        }
        grid.innerHTML = sorted.map(c => `
          <div class="sess-card" data-cid="${escHtml(c.id)}" title="点击跳转到该会话">
            <div class="sess-head">
              <div class="sess-title">${escHtml(c.title)}</div>
              <div class="sess-time">${fmtRelTime(c.lastUpdatedMs)}</div>
            </div>
            <div class="sess-tags">
              <span class="s-tag">${escHtml(c.workspace || '全局对话')}</span>
              <span class="s-tag" style="display:inline-flex;align-items:center;gap:4px;"><i class="dot" style="width:6px;height:6px;background:${modelAccentColor(c.model)}"></i>${escHtml(c.model)}</span>
            </div>
            <div class="sess-body">
              ${buildContextRingSvg(c.contextPct, fmtTok(c.usedContext), trackBg, textMain, textMuted)}
              <div class="sess-metrics">
                <div class="sm-row"><span class="sm-k">美元</span><span class="sm-usd">${fmtUsd(c.costUsd)}</span></div>
                <div class="sm-row"><span class="sm-k">总 Token</span><span class="sm-v">${fmtTok(c.tokens)}</span></div>
                <div class="sm-row"><span class="sm-k">轮次 / 工具</span><span class="sm-v">${c.turns || 0} 轮 · ${c.toolCalls || 0} 工具</span></div>
                <div class="sm-row"><span class="sm-k">活跃时长</span><span class="sm-v">${fmtDur(c.activeSec)}</span></div>
              </div>
            </div>
          </div>
        `).join('');
        for (const card of grid.querySelectorAll('.sess-card[data-cid]')) {
          card.onclick = () => openConversationById(card.dataset.cid);
        }
        localizeOwnRoot(shadow);
      };
      renderSessionCards();

      const searchEl = container.querySelector('#monSearch');
      if (searchEl) {
        searchEl.oninput = () => {
          monitorSearch = searchEl.value;
          renderSessionCards();
        };
      }
      for (const btn of container.querySelectorAll('#monWsPills button')) {
        btn.onclick = () => {
          monitorWorkspace = btn.dataset.ws;
          for (const b2 of container.querySelectorAll('#monWsPills button')) b2.classList.toggle('on', b2 === btn);
          renderSessionCards();
        };
      }
      for (const btn of container.querySelectorAll('#monSort button')) {
        btn.onclick = () => {
          monitorSort = btn.dataset.s;
          for (const b2 of container.querySelectorAll('#monSort button')) b2.classList.toggle('on', b2 === btn);
          renderSessionCards();
        };
      }
    }
    localizeOwnRoot(shadow);
  };

  const toggleMonitorOverlay = () => {
    if (monitorOpen) {
      closeMonitorOverlay();
      return;
    }
    closeModelPopover();
    closeStudioPopover();
    closeDshDrawer();
    monitorOpen = true;
    document.documentElement.setAttribute('data-agy-monitor-open', '1');
    invokeSidecar({ action: 'refreshDashboard' });
    renderMonitorOverlay();
    updateMonitorNavVisual();
    document.addEventListener('keydown', onMonitorKeyDown, true);
  };

  const syncMonitorNav = () => {
    if (disposed || settings.showSidebarMonitor === false) {
      monitorNavBtn?.remove();
      monitorNavBtn = null;
      if (monitorOpen) closeMonitorOverlay();
      return;
    }
    const autoBtn = document.querySelector('button[data-testid="automations-button"]');
    const navParent = autoBtn?.parentElement;
    if (!navParent) return;
    if (!monitorNavBtn || !monitorNavBtn.isConnected || monitorNavBtn.parentElement !== navParent) {
      monitorNavBtn?.remove();
      monitorNavBtn = document.createElement('button');
      monitorNavBtn.id = 'agy-beautify-monitor-nav';
      monitorNavBtn.type = 'button';
      monitorNavBtn.className = 'agy-button agy-button-custom inline-flex items-center font-medium transition-colors select-none outline-none cursor-pointer flex-grow w-full justify-between font-normal min-w-0 gap-1.5 px-2 rounded-lg py-1.5 bg-transparent text-secondary-foreground hover:bg-sidebar-muted hover:text-foreground';
      monitorNavBtn.innerHTML = `
        <span style="display:inline-flex;align-items:center;gap:8px;min-width:0;overflow:hidden;">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0;opacity:0.9;">
            <path d="M3 3v18h18"/><path d="M7 15l4-4 3 3 6-7"/>
          </svg>
          <span class="agy-mon-label" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${uiTr('监控台', 'Monitor')}</span>
        </span>
        <span class="agy-mon-badge" style="display:none;font-size:10.5px;font-weight:700;padding:1px 6px;border-radius:999px;background:rgba(16,185,129,0.16);color:#34d399;flex-shrink:0;"></span>
      `;
      monitorNavBtn.onclick = ev => {
        ev.preventDefault();
        ev.stopPropagation();
        toggleMonitorOverlay();
      };
      navParent.appendChild(monitorNavBtn);
    }
    const navLbl = monitorNavBtn?.querySelector('.agy-mon-label');
    if (navLbl) navLbl.textContent = uiTr('监控台', 'Monitor');
    updateMonitorNavVisual();
  };

  // ---------------- Module 6B: Bottom-Left Sidebar Dock (Quota Reset Countdown + Context Compact) ----------------
  let sidebarDockHost = null;
  let lastDockSig = '';
  let dockPoolPref = null; // null = auto match active model, or explicit group index

  const fmtDockReset = iso => {
    if (!iso) return '';
    const ts = Date.parse(iso);
    if (!Number.isFinite(ts)) return '';
    const diffMs = ts - Date.now();
    if (diffMs <= 60_000) return uiTr('即将重置', 'Resetting soon');
    const totalMin = Math.ceil(diffMs / 60_000);
    const days = Math.floor(totalMin / 1440);
    const hrs = Math.floor((totalMin % 1440) / 60);
    const mins = totalMin % 60;
    const d = new Date(ts);
    const hhmm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    const mmdd = `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    if (days > 0) return `${days}${uiTr('天', 'd ')}${hrs}h · ${mmdd}`;
    if (hrs > 0) return `${hrs}h${mins > 0 ? String(mins).padStart(2, '0') + 'm' : ''} · ${hhmm}`;
    return `${mins}m · ${hhmm}`;
  };

  const shortPoolName = name => {
    const n = String(name || '').trim();
    if (/gemini/i.test(n)) return 'Gemini';
    if (/claude|gpt|3p/i.test(n)) return 'Claude';
    return n.split(/\s+/)[0].slice(0, 8) || uiTr('配额', 'Quota');
  };

  const findSidebarDockAnchor = () => {
    const settingsBtn = document.querySelector('button[data-testid="settings-button"]');
    const footerWrap = settingsBtn?.parentElement;
    const sidebarCol = footerWrap?.parentElement;
    if (!sidebarCol || !footerWrap) return null;
    const prev = footerWrap.previousElementSibling;
    const anchor = prev && prev !== sidebarDockHost && prev.childElementCount === 0 && String(prev.className || '').includes('h-px')
      ? prev
      : footerWrap;
    return { parent: sidebarCol, anchor };
  };

  const pushDockSetting = patch => {
    const rev = ++localRev;
    const fullPatch = { activePreset: settings.activePreset, ...patch };
    settings = { ...settings, ...fullPatch };
    syncSidebarDock(true);
    if (studioPopoverHost) renderStudioContent();
    invokeSidecar({ action: 'updateSettings', patch: fullPatch, clientRev: rev });
  };

  const syncSidebarDock = (force = false) => {
    if (disposed || settings.showSidebarDock === false) {
      sidebarDockHost?.remove();
      sidebarDockHost = null;
      lastDockSig = '';
      return;
    }
    if (dockDragging && !force) return;

    const spot = findSidebarDockAnchor();
    if (!spot) return;

    if (!sidebarDockHost || !sidebarDockHost.isConnected || sidebarDockHost.parentElement !== spot.parent || sidebarDockHost.nextElementSibling !== spot.anchor) {
      sidebarDockHost?.remove();
      sidebarDockHost = document.createElement('div');
      sidebarDockHost.id = 'agy-beautify-sidebar-dock';
      sidebarDockHost.style.cssText = 'flex-shrink:0;width:100%;padding:4px 8px 6px;box-sizing:border-box;min-width:0;';
      sidebarDockHost.attachShadow({ mode: 'open' });
      spot.parent.insertBefore(sidebarDockHost, spot.anchor);
      lastDockSig = '';
    }

    const dark = isDarkTheme();
    const glassStyle = settings.glassStyle || 'liquid';
    const isLiquid = glassStyle === 'liquid';
    const isSolid = glassStyle === 'solid';
    const collapsed = Boolean(settings.sidebarDockCollapsed);
    const ctx = telemetry?.context || {};
    const pct = Math.min(100, Math.round(ctx.contextPct || 0));
    const usedTok = ctx.usedContext || 0;
    const maxTok = ctx.maxContext || 200000;
    const compacted = Boolean(ctx.compacted);
    const speed = typeof ctx.speedTokPerSec === 'number' && Number.isFinite(ctx.speedTokPerSec) && ctx.speedTokPerSec > 0
      ? ctx.speedTokPerSec
      : null;
    const compactOn = settings.contextCompactEnabled !== false;
    const autoOn = Boolean(settings.autoCompactEnabled);
    const thresh = Math.round(Number(settings.autoCompactThreshold ?? 80));
    const quotas = Array.isArray(telemetry?.quotas) ? telemetry.quotas : [];
    const quotaGroups = collectQuotaWindows(quotas);

    let activePoolIdx = 0;
    if (quotaGroups.length > 1) {
      if (dockPoolPref !== null && dockPoolPref >= 0 && dockPoolPref < quotaGroups.length) {
        activePoolIdx = dockPoolPref;
      } else if (/claude|gpt|openai/i.test(ctx.modelName || '')) {
        const idx = quotaGroups.findIndex(g => /claude|gpt|3p/i.test(g.name));
        if (idx !== -1) activePoolIdx = idx;
      }
    }
    const activeGroup = quotaGroups[activePoolIdx] || null;
    const soonestReset = pickPrimaryReset(quotas);
    const resetCompact = soonestReset ? fmtResetTime(soonestReset.resetTime, true) : '';
    const winSig = activeGroup
      ? activeGroup.windows.map(w => `${w.label}:${w.pct}:${fmtDockReset(w.resetTime)}`).join('|')
      : 'none';
    const skin = settings.themeSkin || 'default';
    const activeFont = getActiveFontPack();
    const sig = `${getUiLang()}:${dark}:${skin}:${activeFont.key}:${settings.customFontFamily || ''}:${glassStyle}:${collapsed ? 1 : 0}:${compactOn ? 1 : 0}:${pct}:${usedTok}:${maxTok}:${compacted ? 1 : 0}:${speed ?? 'none'}:${autoOn ? 1 : 0}:${thresh}:${oneShotCompactPending ? 1 : 0}:${activePoolIdx}:${quotaGroups.length}:${winSig}:${resetCompact}`;
    if (!force && sig === lastDockSig) return;
    lastDockSig = sig;

    const spdTone = skin === 'pixel-art'
      ? { fg: '#d8fb62', bg: '#0f380f', bd: '#8bac0f', glow: '2px 2px 0 #071d07', tag: speed === null ? '待测' : '8-BIT' }
      : speed === null
        ? { fg: dark ? '#94a3b8' : '#64748b', bg: dark ? 'rgba(148,163,184,0.12)' : 'rgba(15,23,42,0.06)', bd: dark ? 'rgba(148,163,184,0.22)' : 'rgba(15,23,42,0.12)', glow: 'none', tag: '待测' }
        : speed >= 60
          ? { fg: dark ? '#34d399' : '#047857', bg: dark ? 'rgba(16,185,129,0.20)' : 'rgba(16,185,129,0.14)', bd: dark ? 'rgba(52,211,153,0.52)' : 'rgba(5,150,105,0.38)', glow: dark ? '0 0 12px rgba(52,211,153,0.24)' : 'none', tag: '极速' }
          : speed >= 30
            ? { fg: dark ? '#38bdf8' : '#0369a1', bg: dark ? 'rgba(56,189,248,0.18)' : 'rgba(2,132,199,0.12)', bd: dark ? 'rgba(56,189,248,0.48)' : 'rgba(2,132,199,0.34)', glow: dark ? '0 0 12px rgba(56,189,248,0.22)' : 'none', tag: '流畅' }
            : speed >= 15
              ? { fg: dark ? '#fbbf24' : '#b45309', bg: dark ? 'rgba(245,158,11,0.20)' : 'rgba(245,158,11,0.14)', bd: dark ? 'rgba(251,191,36,0.50)' : 'rgba(217,119,6,0.36)', glow: dark ? '0 0 10px rgba(251,191,36,0.20)' : 'none', tag: '平稳' }
              : { fg: dark ? '#fb7185' : '#be123c', bg: dark ? 'rgba(244,63,94,0.20)' : 'rgba(244,63,94,0.13)', bd: dark ? 'rgba(251,113,133,0.48)' : 'rgba(225,29,72,0.34)', glow: 'none', tag: '偏慢' };

    const cardBg = skin === 'pixel-art'
      ? '#184418'
      : skin === 'cyberpunk'
        ? 'linear-gradient(155deg, rgba(12,14,28,0.88), rgba(7,10,22,0.84))'
        : skin === 'organic-biophilic'
          ? 'rgba(252,249,242,0.92)'
          : isSolid
            ? (dark ? '#151c2e' : '#ffffff')
            : dark
              ? (isLiquid ? 'linear-gradient(155deg, rgba(28,37,62,0.72), rgba(15,21,38,0.62))' : 'rgba(20,27,44,0.86)')
              : (isLiquid ? 'linear-gradient(155deg, rgba(255,255,255,0.82), rgba(242,247,255,0.66))' : 'rgba(255,255,255,0.9)');
    const borderCol = skin === 'pixel-art'
      ? '#9bbc0f'
      : skin === 'cyberpunk'
        ? 'rgba(0,245,255,0.34)'
        : skin === 'organic-biophilic'
          ? '#d8ceba'
          : isSolid
            ? (dark ? 'rgba(148,163,184,0.22)' : 'rgba(15,23,42,0.12)')
            : dark ? 'rgba(255,255,255,0.14)' : 'rgba(255,255,255,0.86)';
    const cardShadow = skin === 'pixel-art'
      ? '3px 3px 0 #071d07'
      : skin === 'cyberpunk'
        ? '0 8px 22px rgba(0,0,0,0.44), 0 0 12px rgba(0,245,255,0.10), inset 0 1px 0 rgba(232,121,249,0.28)'
        : skin === 'organic-biophilic'
          ? '0 6px 18px rgba(62,74,50,0.08)'
          : isSolid
            ? (dark ? '0 2px 10px rgba(0,0,0,0.26)' : '0 2px 8px rgba(15,23,42,0.06)')
            : dark
              ? '0 8px 22px rgba(0,0,0,0.28), inset 0 1px 0 rgba(255,255,255,0.15)'
              : '0 6px 18px rgba(15,23,42,0.08), inset 0 1px 0 rgba(255,255,255,0.95)';
    const dockRadius = skin === 'pixel-art' ? '0px' : skin === 'cyberpunk' ? '7px' : skin === 'organic-biophilic' ? '18px' : '13px';
    const dockBtnRadius = skin === 'pixel-art' ? '0px' : skin === 'cyberpunk' ? '5px' : skin === 'organic-biophilic' ? '12px' : '8px';
    const dockFont = activeFont.ui;
    const textMain = skin === 'pixel-art' ? '#d0f258' : skin === 'organic-biophilic' ? '#2c3623' : (dark ? '#f1f5f9' : '#0f172a');
    const textSub = skin === 'pixel-art' ? '#9bbc0f' : skin === 'organic-biophilic' ? '#465339' : (dark ? '#cbd5e1' : '#334155');
    const textMuted = skin === 'pixel-art' ? '#8bac0f' : skin === 'organic-biophilic' ? '#5d6b4d' : (dark ? '#94a3b8' : '#64748b');
    const trackBg = skin === 'pixel-art' ? '#0f380f' : skin === 'organic-biophilic' ? 'rgba(93,107,77,0.14)' : (dark ? 'rgba(255,255,255,0.1)' : 'rgba(15,23,42,0.095)');
    const divCol = skin === 'pixel-art' ? '#306230' : skin === 'organic-biophilic' ? '#ded5c3' : (dark ? 'rgba(255,255,255,0.09)' : 'rgba(15,23,42,0.08)');
    const pctColor = skin === 'pixel-art'
      ? '#d8fb62'
      : compacted
        ? (dark ? '#6ee7b7' : '#047857')
        : pct >= 90 ? '#ef4444' : pct >= 70 ? '#f59e0b' : (skin === 'organic-biophilic' ? '#3e5a2e' : dark ? '#7dd3fc' : '#0284c7');
    const ctxFillCol = skin === 'pixel-art'
      ? '#9bbc0f'
      : skin === 'cyberpunk'
        ? (pct > thresh ? 'linear-gradient(90deg,#facc15,#ff3366)' : 'linear-gradient(90deg,#d946ef,#00f5ff)')
        : skin === 'organic-biophilic'
          ? (pct > thresh ? 'linear-gradient(90deg,#d97706,#b54534)' : 'linear-gradient(90deg,#5d6b4d,#8fbc8f)')
          : pct > thresh
            ? 'linear-gradient(90deg,#f59e0b,#ef4444)'
            : compacted
              ? 'linear-gradient(90deg,#10b981,#38bdf8)'
              : 'linear-gradient(90deg,#2563eb,#38bdf8)';

    const shadow = sidebarDockHost.shadowRoot;
    const baseStyle = `
      <style>
        * { box-sizing: border-box; }
        .dock {
          width: 100%; min-width: 0; overflow: hidden;
          border-radius: ${dockRadius};
          padding: ${collapsed ? '5px 7px' : '9px 10px 8px'};
          font-family: ${dockFont};
          font-size: 11px;
          color: ${textMain};
          background: ${cardBg};
          border: ${skin === 'pixel-art' ? '2px' : '1px'} solid ${borderCol};
          box-shadow: ${cardShadow};
          backdrop-filter: ${isSolid || skin === 'pixel-art' ? 'none' : isLiquid ? 'blur(18px) saturate(175%)' : 'blur(10px) saturate(120%)'};
          user-select: none;
        }
        .hd {
          display: flex; align-items: center; justify-content: space-between; gap: 6px;
        }
        .hd-left {
          display: inline-flex; align-items: center; gap: 5px; min-width: 0;
          font-weight: 700; font-size: 11px; color: ${textMain};
        }
        .hd-right {
          display: inline-flex; align-items: center; gap: 4px; flex-shrink: 0;
        }
        .pct-val { font-weight: 800; font-variant-numeric: tabular-nums; color: ${pctColor}; }
        .tok-muted { font-size: 10px; font-weight: 500; color: ${textMuted}; font-variant-numeric: tabular-nums; }
        .fold-btn {
          border: 0; background: transparent; color: ${textMuted};
          width: 20px; height: 20px; border-radius: 6px; padding: 0;
          display: grid; place-items: center; cursor: pointer; font-size: 11px;
          transition: background .12s ease, color .12s ease;
        }
        .fold-btn:hover { background: ${dark ? 'rgba(255,255,255,0.09)' : 'rgba(15,23,42,0.06)'}; color: ${textMain}; }
        .meter-wrap { position: relative; padding: 6px 0 3px; }
        .track {
          position: relative; height: 7px; border-radius: 999px;
          background: ${trackBg}; overflow: hidden;
        }
        .fill {
          position: absolute; left: 0; top: 0; bottom: 0; border-radius: 999px;
          transition: width .18s ease;
        }
        .marker {
          position: absolute; top: 3px; bottom: 0; width: 2px; border-radius: 2px;
          background: #ffffff; box-shadow: 0 0 5px rgba(99,102,241,0.9);
          pointer-events: none; transform: translateX(-50%);
        }
        .marker::after {
          content: ''; position: absolute; left: 50%; top: 50%;
          width: 11px; height: 11px; border-radius: 50%;
          transform: translate(-50%, -50%);
          background: #ffffff; border: 2px solid #6366f1;
          box-shadow: 0 1px 4px rgba(15,23,42,0.45);
        }
        .rng {
          position: absolute; inset: 0; width: 100%; height: 100%; margin: 0;
          opacity: 0; cursor: ew-resize;
        }
        .acts { display: flex; align-items: center; gap: 5px; margin-top: 6px; }
        .btn-cmp {
          flex: 1; min-width: 0; height: 25px; padding: 0 8px;
          border-radius: ${dockBtnRadius}; font-size: 11px; font-weight: 600;
          cursor: pointer; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
          border: ${skin === 'pixel-art' ? '2px' : '1px'} solid ${oneShotCompactPending ? 'rgba(251,191,36,0.55)' : skin === 'pixel-art' ? '#9bbc0f' : skin === 'cyberpunk' ? 'rgba(232,121,249,0.58)' : skin === 'organic-biophilic' ? 'rgba(93,107,77,0.4)' : (dark ? 'rgba(129,140,248,0.46)' : 'rgba(79,70,229,0.32)')};
          background: ${oneShotCompactPending
            ? (dark ? 'rgba(245,158,11,0.24)' : 'rgba(245,158,11,0.16)')
            : skin === 'pixel-art'
              ? '#306230'
              : skin === 'cyberpunk'
                ? 'linear-gradient(135deg, rgba(192,38,211,0.45), rgba(8,145,178,0.38))'
                : skin === 'organic-biophilic'
                  ? 'rgba(212,228,193,0.72)'
                  : (dark ? 'linear-gradient(135deg, rgba(37,99,235,0.4), rgba(124,58,237,0.4))' : 'linear-gradient(135deg, rgba(37,99,235,0.14), rgba(124,58,237,0.14))')};
          color: ${oneShotCompactPending ? (dark ? '#fde68a' : '#b45309') : skin === 'pixel-art' ? '#d8fb62' : skin === 'organic-biophilic' ? '#2c3623' : (dark ? '#e0e7ff' : '#3730a3')};
          transition: filter .12s ease, transform .1s ease;
        }
        .btn-cmp:hover { filter: brightness(1.12); }
        .btn-cmp:active { transform: scale(0.98); }
        .btn-auto {
          flex-shrink: 0; height: 25px; padding: 0 8px;
          border-radius: ${dockBtnRadius}; font-size: 10.5px; font-weight: 600; cursor: pointer;
          font-variant-numeric: tabular-nums;
          border: ${skin === 'pixel-art' ? '2px' : '1px'} solid ${autoOn ? (skin === 'pixel-art' ? '#9bbc0f' : 'rgba(52,211,153,0.52)') : (skin === 'pixel-art' ? '#638a24' : dark ? 'rgba(255,255,255,0.13)' : 'rgba(15,23,42,0.12)')};
          background: ${autoOn
            ? (skin === 'pixel-art' ? '#8bac0f' : dark ? 'rgba(16,185,129,0.22)' : 'rgba(16,185,129,0.14)')
            : (skin === 'pixel-art' ? '#0f380f' : dark ? 'rgba(255,255,255,0.05)' : 'rgba(15,23,42,0.04)')};
          color: ${autoOn ? (skin === 'pixel-art' ? '#0f380f' : dark ? '#6ee7b7' : '#047857') : textMuted};
          transition: filter .12s ease;
        }
        .btn-auto:hover { filter: brightness(1.1); }
        .spd-row {
          display: flex; align-items: center; justify-content: space-between; gap: 6px;
          margin-top: 7px; padding: 5px 8px; border-radius: ${dockBtnRadius};
          background: ${spdTone.bg};
          border: ${skin === 'pixel-art' ? '2px' : '1px'} solid ${spdTone.bd};
          box-shadow: ${spdTone.glow};
        }
        .spd-lbl {
          display: inline-flex; align-items: center; gap: 4px;
          font-size: 10.5px; font-weight: 700; color: ${textSub}; white-space: nowrap;
        }
        .spd-val {
          display: inline-flex; align-items: baseline; gap: 3px;
          font-family: ${activeFont.key === 'cyberpunk' ? activeFont.display : activeFont.ui};
          font-size: ${activeFont.key === 'cyberpunk' ? '11.5px' : '12.5px'}; font-weight: 800; letter-spacing: ${activeFont.key === 'cyberpunk' ? '0.02em' : '-0.2px'};
          font-variant-numeric: tabular-nums; color: ${spdTone.fg}; white-space: nowrap;
        }
        .spd-unit { font-size: 9.5px; font-weight: 700; opacity: 0.88; }
        .mini-spd {
          font-size: 10px; font-weight: 800; font-variant-numeric: tabular-nums;
          padding: 2px 5px; border-radius: 6px; white-space: nowrap;
          color: ${spdTone.fg}; background: ${spdTone.bg}; border: 1px solid ${spdTone.bd};
        }
        .div { height: 1px; background: ${divCol}; margin: 8px 0 7px; }
        .q-tabs {
          display: inline-flex; padding: 1.5px; border-radius: 7px;
          background: ${dark ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.06)'};
        }
        .q-tab {
          border: 0; background: transparent; color: ${textMuted};
          padding: 1.5px 6px; border-radius: 5.5px; font-size: 9.5px; font-weight: 600;
          cursor: pointer; line-height: 1.3;
        }
        .q-tab.on {
          background: ${dark ? 'rgba(99,102,241,0.42)' : '#ffffff'};
          color: ${dark ? '#f8fafc' : '#1e293b'};
          box-shadow: 0 1px 3px rgba(0,0,0,0.12);
        }
        .q-row { margin-top: 5px; }
        .q-top {
          display: flex; align-items: baseline; justify-content: space-between; gap: 4px;
          font-size: 10.5px; margin-bottom: 2.5px;
        }
        .q-lbl { color: ${textSub}; white-space: nowrap; }
        .q-pct { font-weight: 700; color: ${textMain}; font-variant-numeric: tabular-nums; margin-left: 3px; }
        .q-rst {
          font-size: 10px; font-weight: 600; font-variant-numeric: tabular-nums;
          color: ${dark ? '#7dd3fc' : '#0369a1'};
          white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
        }
        .q-rst.full { color: ${dark ? '#6ee7b7' : '#059669'}; }
        .q-bar { height: 4px; border-radius: 999px; background: ${trackBg}; overflow: hidden; }
        .q-bar > i { display: block; height: 100%; border-radius: 999px; transition: width .2s ease; }
        .mini-row { display: flex; align-items: center; justify-content: space-between; gap: 5px; }
        .mini-cmp {
          display: inline-flex; align-items: center; gap: 4px;
          border: 1px solid ${dark ? 'rgba(129,140,248,0.4)' : 'rgba(79,70,229,0.28)'};
          background: ${dark ? 'rgba(79,70,229,0.26)' : 'rgba(79,70,229,0.1)'};
          color: ${dark ? '#e0e7ff' : '#3730a3'};
          border-radius: 7px; padding: 3px 7px; font-size: 10.5px; font-weight: 700;
          cursor: pointer; font-variant-numeric: tabular-nums; white-space: nowrap;
        }
        .mini-cmp:hover { filter: brightness(1.12); }
        .mini-rst {
          flex: 1; min-width: 0; border: 0; background: transparent;
          color: ${dark ? '#7dd3fc' : '#0369a1'}; font-size: 10.5px; font-weight: 600;
          font-variant-numeric: tabular-nums; text-align: center; cursor: pointer;
          white-space: nowrap; overflow: hidden; text-overflow: ellipsis; padding: 2px 2px;
        }
      </style>
    `;

    if (collapsed) {
      shadow.innerHTML = `${baseStyle}
        <div class="dock">
          <div class="mini-row">
            ${compactOn ? `<button type="button" class="mini-cmp" id="dkMiniCmp" title="当前上下文 ${pct}% (${fmtTok(usedTok)} / ${fmtTok(maxTok)})，点击立即压缩">
              ⚡ ${oneShotCompactPending ? '已预约' : `${pct}%`}
            </button>` : ''}
            ${speed !== null ? `<span class="mini-spd" title="最近生成速率 ${speed} tok/s">${speed} t/s</span>` : ''}
            <button type="button" class="mini-rst" id="dkMiniExp" title="点击展开配额重置、生成速率与状态卡片">
              ${resetCompact ? `↻ ${escHtml(resetCompact)}` : '配额'}
            </button>
            <button type="button" class="fold-btn" id="dkFold" title="展开面板">▴</button>
          </div>
        </div>
      `;
      const miniCmp = shadow.getElementById('dkMiniCmp');
      if (miniCmp) miniCmp.onclick = () => void triggerCompactContext({ auto: false });
      const expand = () => pushDockSetting({ sidebarDockCollapsed: false });
      shadow.getElementById('dkMiniExp').onclick = expand;
      shadow.getElementById('dkFold').onclick = expand;
      return;
    }

    const qRowsHtml = activeGroup
      ? activeGroup.windows.map(w => {
          const rstTxt = fmtDockReset(w.resetTime);
          const isFull = !rstTxt && w.pct >= 100;
          const barCol = w.pct <= 20 ? '#ef4444' : w.pct <= 50 ? '#f59e0b' : 'linear-gradient(90deg,#2563eb,#38bdf8,#10b981)';
          const fullTip = `${activeGroup.name} · ${w.label}: 剩余 ${w.pct}%${w.resetTime ? ' · ' + fmtResetTime(w.resetTime, false) : (w.pct >= 100 ? ' · 满额' : '')}`;
          return `<div class="q-row" title="${escHtml(fullTip)}">
            <div class="q-top">
              <span class="q-lbl">${escHtml(w.label)}<b class="q-pct">${w.pct}%</b></span>
              <span class="q-rst${isFull ? ' full' : ''}">${escHtml(rstTxt || (isFull ? '满额' : '—'))}</span>
            </div>
            <div class="q-bar"><i style="width:${w.pct}%;background:${barCol};"></i></div>
          </div>`;
        }).join('')
      : `<div style="margin-top:4px;font-size:10px;color:${textMuted};">正在读取配额与重置时间...</div>`;

    const poolTabsHtml = quotaGroups.length > 1
      ? `<div class="q-tabs">${quotaGroups.slice(0, 2).map((g, i) => `<button type="button" class="q-tab${i === activePoolIdx ? ' on' : ''}" data-pidx="${i}">${escHtml(shortPoolName(g.name))}</button>`).join('')}</div>`
      : '';

    shadow.innerHTML = `${baseStyle}
      <div class="dock">
        <div class="hd">
          <div class="hd-left" title="当前会话上下文：${fmtTok(usedTok)} / ${fmtTok(maxTok)}">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" style="opacity:0.85;flex-shrink:0;"><path d="M4 14h6v6"/><path d="M20 10h-6V4"/><path d="M14 10l7-7"/><path d="M3 21l7-7"/></svg>
            <span>上下文</span>
            <span class="pct-val" id="dkPctVal">${pct}%${compacted ? ' 已压' : ''}</span>
          </div>
          <div class="hd-right">
            <span class="tok-muted">${fmtTok(usedTok)}</span>
            <button type="button" class="fold-btn" id="dkFold" title="收起左下角面板">▾</button>
          </div>
        </div>
        ${compactOn ? `
        <div class="meter-wrap" title="拖动圆点调整自动压缩阈值（40%–95%）">
          <div class="track"><div class="fill" id="dkCtxFill" style="width:${pct}%;background:${ctxFillCol};"></div></div>
          <div class="marker" id="dkMarker" style="left:${thresh}%;"></div>
          <input type="range" class="rng" id="dkRng" min="0" max="100" step="1" value="${thresh}" />
        </div>
        <div class="acts">
          <button type="button" class="btn-cmp" id="dkCompactBtn">${oneShotCompactPending ? '⏳ 已预约压缩' : '⚡ 立即压缩'}</button>
          <button type="button" class="btn-auto" id="dkAutoBtn" title="${autoOn ? `上下文 > ${thresh}% 时对话结束自动压缩（点击关闭）` : `点击开启自动压缩（阈值 ${thresh}%）`}">${autoOn ? `自动 ${thresh}%` : '自动：关'}</button>
        </div>` : ''}
        <div class="spd-row" title="${speed !== null ? `最近回复输出速率：${speed} tok/s（${spdTone.tag}）${ctx.modelName ? ' · 模型：' + ctx.modelName : ''}` : '等待本会话产生回复后自动显示输出速率'}">
          <span class="spd-lbl">
            <svg width="11.5" height="11.5" viewBox="0 0 24 24" fill="none" stroke="${spdTone.fg}" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0;"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>
            <span>输出速率</span>
          </span>
          <span class="spd-val">${speed !== null ? `${speed}` : '—'}<span class="spd-unit">tok/s</span></span>
        </div>
        <div class="div"></div>
        <div class="hd">
          <div class="hd-left" style="font-size:10.5px;color:${textSub};">
            <svg width="11.5" height="11.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" style="opacity:0.85;flex-shrink:0;"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l3 2"/></svg>
            <span>配额重置</span>
          </div>
          ${poolTabsHtml}
        </div>
        ${qRowsHtml}
      </div>
    `;

    shadow.getElementById('dkFold').onclick = () => pushDockSetting({ sidebarDockCollapsed: true });
    const cmpBtn = shadow.getElementById('dkCompactBtn');
    if (cmpBtn) cmpBtn.onclick = () => void triggerCompactContext({ auto: false });
    const autoBtnInit = shadow.getElementById('dkAutoBtn');
    if (autoBtnInit) autoBtnInit.onclick = () => pushDockSetting({ autoCompactEnabled: !autoOn });

    for (const tabBtn of shadow.querySelectorAll('.q-tab[data-pidx]')) {
      tabBtn.onclick = () => {
        dockPoolPref = Number(tabBtn.dataset.pidx) || 0;
        syncSidebarDock(true);
      };
    }

    const rng = shadow.getElementById('dkRng');
    const marker = shadow.getElementById('dkMarker');
    const fill = shadow.getElementById('dkCtxFill');
    const autoBtn = shadow.getElementById('dkAutoBtn');
    if (rng) {
      rng.onpointerdown = () => { dockDragging = true; };
      rng.onpointerup = () => { dockDragging = false; };
      rng.onpointercancel = () => { dockDragging = false; };
      rng.oninput = () => {
        const v = Math.max(40, Math.min(95, Math.round(Number(rng.value))));
        rng.value = String(v);
        localRev++;
        if (marker) marker.style.left = `${v}%`;
        if (fill) {
          const livePct = Math.min(100, Math.round(telemetry?.context?.contextPct || 0));
          fill.style.background = livePct > v ? 'linear-gradient(90deg,#f59e0b,#ef4444)' : 'linear-gradient(90deg,#2563eb,#38bdf8)';
        }
        if (autoBtn && settings.autoCompactEnabled) autoBtn.textContent = uiTr(`自动 ${v}%`, `Auto ${v}%`);
        settings = { ...settings, autoCompactThreshold: v };
      };
      rng.onchange = () => {
        dockDragging = false;
        const v = Math.max(40, Math.min(95, Math.round(Number(rng.value))));
        rng.value = String(v);
        pushDockSetting({ autoCompactThreshold: v, ...(settings.autoCompactEnabled ? {} : { autoCompactEnabled: true }) });
        showToast(`已设置上下文 > ${v}% 时对话结束自动压缩`);
      };
    }
    localizeOwnRoot(shadow);
  };

  // ---------------- Module 10: In-Pane Office Document Preview (Word / Excel / PowerPoint / CSV) ----------------
  const OFFICE_EXT_RE = /\.(docx|xlsx|pptx|csv|tsv|doc|xls|ppt|wps|et|dps|odt|ods|odp|rtf)$/i;
  const officeMounts = new Map(); // bodyWrap -> mountRecord
  let officeStatTick = 0;

  const colIndexToLetters = idx => {
    let n = idx + 1;
    let s = '';
    while (n > 0) {
      const r = (n - 1) % 26;
      s = String.fromCharCode(65 + r) + s;
      n = Math.floor((n - 1) / 26);
    }
    return s;
  };

  const fmtFileSize = bytes => {
    const b = Number(bytes) || 0;
    if (b >= 1024 * 1024) return (b / (1024 * 1024)).toFixed(2) + ' MB';
    if (b >= 1024) return (b / 1024).toFixed(1) + ' KB';
    return b + ' B';
  };

  const resolveViewerFileUri = (fv, noPreview) => {
    try {
      let crumbs = fv?.querySelectorAll?.('nav[aria-label="File path breadcrumbs"] [data-uri], nav[aria-label="文件路径导航"] [data-uri]');
      if (!crumbs || crumbs.length === 0) {
        crumbs = fv?.querySelectorAll?.('nav [data-uri]');
      }
      if (crumbs && crumbs.length > 0) {
        const lastUri = crumbs[crumbs.length - 1].getAttribute('data-uri');
        if (lastUri) return lastUri;
      }
    } catch {}
    try {
      const directUri = noPreview?.closest?.('[data-uri]')?.getAttribute?.('data-uri')
        || noPreview?.querySelector?.('[data-uri]')?.getAttribute?.('data-uri');
      if (directUri) return directUri;
    } catch {}
    try {
      const tabParam = new URLSearchParams(location.search).get('tab') || '';
      if (tabParam.startsWith('file__')) return tabParam.slice(6);
    } catch {}
    try {
      const dlText = noPreview?.querySelector?.('button, a')?.textContent?.trim() || '';
      const rawName = dlText.replace(/^(?:Download|下载)\s+/i, '').trim();
      let decodedName = rawName;
      try { decodedName = decodeURIComponent(rawName); } catch {}
      if (decodedName) {
        for (const tabEl of document.querySelectorAll('[data-tab-id^="file__"]')) {
          const tid = tabEl.getAttribute('data-tab-id') || '';
          const tTitle = tabEl.getAttribute('title') || origAttrMap.get(tabEl)?.title || '';
          let decTid = tid;
          try { decTid = decodeURIComponent(tid); } catch {}
          if (tTitle === decodedName || decTid.endsWith('/' + decodedName) || decTid.endsWith('\\' + decodedName)) {
            return tid.slice(6);
          }
        }
      }
    } catch {}
    return '';
  };

  const unmountOfficeRecord = (bodyWrap, rec) => {
    try { rec?.resizeObs?.disconnect?.(); } catch {}
    try { rec?.host?.remove(); } catch {}
    if (rec?.noPreview) {
      try { rec.noPreview.style.visibility = ''; } catch {}
    }
    if (rec?.forcedPos && bodyWrap) {
      try { bodyWrap.style.position = ''; } catch {}
    }
    officeMounts.delete(bodyWrap);
  };

  const disposeOfficePreviews = () => {
    for (const [wrap, rec] of [...officeMounts.entries()]) unmountOfficeRecord(wrap, rec);
    officeMounts.clear();
  };

  const renderOfficeShadow = rec => {
    if (!rec?.host?.shadowRoot) return;
    const shadow = rec.host.shadowRoot;
    const dark = isDarkTheme();
    const d = rec.data;
    const surfaceBg = dark ? 'rgba(13,18,32,0.96)' : 'rgba(248,250,252,0.98)';
    const barBg = dark ? 'rgba(20,27,45,0.92)' : 'rgba(255,255,255,0.94)';
    const borderCol = dark ? 'rgba(255,255,255,0.10)' : 'rgba(15,23,42,0.10)';
    const textCol = dark ? '#e2e8f0' : '#0f172a';
    const subCol = dark ? '#94a3b8' : '#64748b';
    const btnBg = dark ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.05)';
    const btnHover = dark ? 'rgba(255,255,255,0.12)' : 'rgba(15,23,42,0.10)';
    const accent = d?.accent || '#3b82f6';
    const badge = d?.badge || 'FILE';
    const fileName = d?.fileName || decodeURIComponent((rec.uri.split(/[\\/]/).pop() || '文档'));

    const prevScrollEl = shadow.querySelector('.ov-body');
    const savedScrollTop = prevScrollEl ? prevScrollEl.scrollTop : 0;

    let statsTxt = '';
    if (d?.ok && d.kind === 'docx') {
      const s = d.stats || {};
      const parts = [];
      if (s.words) parts.push(`${s.words} 字`);
      if (s.tables) parts.push(`${s.tables} 表格`);
      if (s.images) parts.push(`${s.images} 图`);
      parts.push(fmtFileSize(d.size));
      statsTxt = parts.join(' · ');
    } else if (d?.ok && d.kind === 'xlsx') {
      const s = d.stats || {};
      statsTxt = `${s.sheetCount || 1} 个工作表 · ${s.totalRows || 0} 行 · ${fmtFileSize(d.size)}`;
    } else if (d?.ok && d.kind === 'pptx') {
      const s = d.stats || {};
      statsTxt = `${s.slideCount || 0} 页幻灯片${s.images ? ` · ${s.images} 图` : ''} · ${fmtFileSize(d.size)}`;
    } else if (d?.size) {
      statsTxt = fmtFileSize(d.size);
    }

    const commonCss = `
      * { box-sizing: border-box; }
      :host { display: flex; flex-direction: column; width: 100%; height: 100%; overflow: hidden; }
      .ov-root {
        display: flex; flex-direction: column; width: 100%; height: 100%; overflow: hidden;
        background: ${surfaceBg}; color: ${textCol};
        font-family: system-ui,-apple-system,"Segoe UI","Microsoft YaHei","PingFang SC",sans-serif;
        position: relative;
      }
      .ov-bar {
        flex-shrink: 0; display: flex; align-items: center; justify-content: space-between; gap: 8px;
        min-height: 40px; padding: 6px 12px;
        background: ${barBg}; border-bottom: 1px solid ${borderCol};
        backdrop-filter: blur(14px);
      }
      .ov-left { display: flex; align-items: center; gap: 8px; min-width: 0; flex: 1; }
      .ov-badge {
        flex-shrink: 0; font-size: 10px; font-weight: 800; letter-spacing: 0.4px;
        padding: 2px 7px; border-radius: 6px; color: #fff; background: ${accent};
      }
      .ov-name { font-size: 12px; font-weight: 700; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .ov-stat { font-size: 11px; color: ${subCol}; white-space: nowrap; flex-shrink: 0; }
      .ov-live-pill {
        font-size: 10px; font-weight: 700; color: #10b981; background: rgba(16,185,129,0.14);
        border: 1px solid rgba(16,185,129,0.35); border-radius: 999px; padding: 1px 7px;
        flex-shrink: 0;
      }
      .ov-acts { display: flex; align-items: center; gap: 5px; flex-shrink: 0; flex-wrap: wrap; }
      .ov-btn {
        border: 1px solid ${borderCol}; background: ${btnBg}; color: ${textCol};
        border-radius: 7px; padding: 4px 8px; font-size: 11px; font-weight: 600;
        cursor: pointer; display: inline-flex; align-items: center; gap: 4px; white-space: nowrap;
        transition: background 120ms ease;
      }
      .ov-btn:hover { background: ${btnHover}; }
      .ov-btn.pri {
        border-color: transparent; color: #fff;
        background: linear-gradient(135deg, ${accent}, #4f46e5);
      }
      .ov-btn.on { border-color: ${accent}; color: ${dark ? '#93c5fd' : accent}; background: ${dark ? 'rgba(59,130,246,0.18)' : 'rgba(59,130,246,0.10)'}; }
      .ov-inp {
        width: 150px; padding: 4px 8px; border-radius: 7px; font-size: 11px; outline: none;
        border: 1px solid ${borderCol}; background: ${dark ? 'rgba(0,0,0,0.28)' : '#ffffff'}; color: ${textCol};
      }
      .ov-inp:focus { border-color: ${accent}; }
      .ov-main { flex: 1; min-height: 0; display: flex; overflow: hidden; position: relative; }
      .ov-body { flex: 1; min-width: 0; min-height: 0; overflow: auto; position: relative; }
      .ov-center {
        height: 100%; display: flex; flex-direction: column; align-items: center; justify-content: center;
        gap: 12px; padding: 28px; text-align: center;
      }
      .ov-card {
        max-width: 440px; padding: 22px 24px; border-radius: 16px;
        background: ${barBg}; border: 1px solid ${borderCol};
        box-shadow: 0 14px 36px rgba(0,0,0,${dark ? '0.36' : '0.08'});
      }
      .ov-card h4 { margin: 0 0 8px; font-size: 14px; font-weight: 700; }
      .ov-card p { margin: 0 0 14px; font-size: 12px; line-height: 1.6; color: ${subCol}; }

      /* Word Paper & Outline */
      .ov-outline {
        width: 210px; flex-shrink: 0; overflow-y: auto; padding: 10px 8px;
        background: ${barBg}; border-right: 1px solid ${borderCol};
      }
      .ov-ol-hd { font-size: 11px; font-weight: 700; color: ${subCol}; padding: 2px 8px 8px; }
      .ov-ol-item {
        display: block; width: 100%; text-align: left; border: 0; background: transparent;
        color: ${textCol}; font-size: 11.5px; line-height: 1.4; padding: 5px 8px; border-radius: 6px;
        cursor: pointer; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
      }
      .ov-ol-item:hover { background: ${btnHover}; }
      .doc-stage {
        padding: 20px 18px 42px; display: flex; justify-content: center; min-height: 100%;
      }
      .doc-paper {
        width: 100%; max-width: ${Math.round((d?.pageWidthPt || 595) * 1.28)}px;
        border-radius: 10px; padding: 36px 42px;
        font-family: "Microsoft YaHei","PingFang SC","SimSun",Georgia,serif;
        font-size: 11pt; line-height: 1.72; word-break: break-word;
        transform-origin: top center;
        ${rec.paperLight
          ? 'background:#ffffff; color:#1e293b; box-shadow:0 12px 36px rgba(0,0,0,0.22); border:1px solid rgba(15,23,42,0.08);'
          : 'background:#111827; color:#e2e8f0; box-shadow:0 12px 36px rgba(0,0,0,0.45); border:1px solid rgba(255,255,255,0.10);'}
      }
      .doc-paper.dark-paper .doc-tbl td, .doc-paper.dark-paper .doc-tbl th { border-color: rgba(203,213,225,0.55) !important; }
      .doc-paper.dark-paper [data-ink="dark"] { color: #f1f5f9 !important; }
      .doc-paper.dark-paper [data-ink="darkblue"] { color: #7dd3fc !important; }
      .doc-paper.dark-paper .doc-link { color: #60a5fa !important; }
      .doc-h { margin: 14pt 0 6pt; font-weight: 800; line-height: 1.35; }
      .doc-h1 { font-size: 19pt; }
      .doc-h2 { font-size: 15pt; }
      .doc-h3 { font-size: 12.5pt; }
      .doc-h4, .doc-h5, .doc-h6 { font-size: 11pt; }
      .doc-p { margin: 0 0 6pt; }
      .doc-empty { margin: 0; line-height: 0.7; }
      .doc-list-marker { position: absolute; left: 0; font-weight: 700; opacity: 0.85; }
      .doc-hr { border: 0; margin: 10pt 0; }
      .doc-link { color: #2563eb; text-decoration: underline; }
      .doc-img { display: block; max-width: 100%; height: auto; margin: 10px auto; border-radius: 6px; cursor: zoom-in; }
      .doc-page-break {
        display: flex; align-items: center; gap: 10px; margin: 18px 0; color: #94a3b8; font-size: 10px;
      }
      .doc-page-break::before, .doc-page-break::after { content: ''; flex: 1; height: 1px; background: rgba(148,163,184,0.35); }
      .doc-tbl-wrap { width: 100%; overflow-x: auto; margin: 10pt 0 12pt; }
      .doc-tbl { width: 100%; border-collapse: collapse; font-size: 10pt; line-height: 1.5; }
      .doc-tbl th, .doc-tbl td { padding: 6px 9px; text-align: left; }
      .doc-tbl p { margin: 0 0 2pt; }
      .doc-tbl p:last-child { margin-bottom: 0; }

      /* Excel / CSV Grid */
      .xl-wrap { width: 100%; height: 100%; overflow: auto; }
      .xl-tbl { border-collapse: separate; border-spacing: 0; font-size: 12px; min-width: 100%; }
      .xl-tbl th, .xl-tbl td {
        border-right: 1px solid ${borderCol}; border-bottom: 1px solid ${borderCol};
        padding: 5px 9px; white-space: pre-wrap; word-break: break-word; max-width: 360px; vertical-align: middle;
      }
      .xl-col-hd {
        position: sticky; top: 0; z-index: 4; text-align: center; font-weight: 700; font-size: 11px;
        color: ${subCol}; background: ${dark ? '#172033' : '#f1f5f9'}; user-select: none;
      }
      .xl-row-hd {
        position: sticky; left: 0; z-index: 3; text-align: center; font-weight: 600; font-size: 11px; width: 42px; min-width: 42px;
        color: ${subCol}; background: ${dark ? '#172033' : '#f1f5f9'}; user-select: none;
      }
      .xl-corner { position: sticky; top: 0; left: 0; z-index: 5; background: ${dark ? '#1e293b' : '#e2e8f0'}; }
      .xl-cell { cursor: copy; background: ${dark ? 'rgba(15,23,42,0.5)' : '#ffffff'}; }
      .xl-cell:hover { outline: 1.5px solid ${accent}; outline-offset: -1.5px; }
      .xl-cell.hit { background: ${dark ? 'rgba(250,204,21,0.22)' : '#fef9c3'} !important; }
      .xl-tabs {
        flex-shrink: 0; display: flex; align-items: center; gap: 4px; padding: 5px 10px;
        overflow-x: auto; background: ${barBg}; border-top: 1px solid ${borderCol};
      }
      .xl-tab {
        border: 1px solid transparent; background: transparent; color: ${subCol};
        border-radius: 7px; padding: 4px 11px; font-size: 11.5px; font-weight: 600; cursor: pointer; white-space: nowrap;
      }
      .xl-tab:hover { background: ${btnHover}; color: ${textCol}; }
      .xl-tab.active {
        background: ${dark ? 'rgba(22,163,74,0.22)' : 'rgba(22,163,74,0.12)'};
        border-color: rgba(22,163,74,0.45); color: ${dark ? '#86efac' : '#15803d'};
      }
      .xl-trunc {
        padding: 7px 12px; font-size: 11px; color: ${dark ? '#fde047' : '#a16207'};
        background: ${dark ? 'rgba(234,179,8,0.12)' : '#fefce8'}; border-bottom: 1px solid ${borderCol};
      }

      /* PowerPoint Slide Stage */
      .ppt-stage { padding: 18px 20px 32px; display: flex; flex-direction: column; align-items: center; gap: 18px; }
      .ppt-slide-shell { width: 100%; max-width: 980px; }
      .ppt-slide-num { font-size: 11px; font-weight: 700; color: ${subCol}; margin-bottom: 6px; display: flex; justify-content: space-between; }
      .ppt-frame-outer {
        width: 100%; position: relative; overflow: hidden; border-radius: 10px;
        box-shadow: 0 14px 38px rgba(0,0,0,0.34); border: 1px solid ${borderCol}; background: #ffffff;
      }
      .ppt-canvas {
        position: absolute; left: 0; top: 0; transform-origin: top left; overflow: hidden;
        color: #111827; font-family: "Microsoft YaHei","PingFang SC","Segoe UI",sans-serif;
      }
      .sl-el { position: absolute; overflow: hidden; }
      .sl-shape { padding: 6px 10px; line-height: 1.38; font-size: 18px; }
      .sl-title-p { font-size: 32px; font-weight: 800; }
      .sl-p { margin-bottom: 5px; }
      .sl-bu { display: inline-block; margin-right: 6px; opacity: 0.8; }
      .sl-img { width: 100%; height: 100%; object-fit: contain; display: block; }
      .sl-tbl { width: 100%; height: 100%; border-collapse: collapse; font-size: 13px; background: #ffffff; color: #111827; }
      .sl-tbl td { border: 1px solid #cbd5e1; padding: 5px 8px; vertical-align: middle; }
      .ppt-notes {
        margin-top: 8px; padding: 8px 12px; border-radius: 8px; font-size: 11.5px; line-height: 1.5;
        background: ${barBg}; border: 1px solid ${borderCol}; color: ${subCol};
      }
      .ppt-thumbs {
        flex-shrink: 0; display: flex; align-items: center; gap: 6px; padding: 6px 12px;
        overflow-x: auto; background: ${barBg}; border-top: 1px solid ${borderCol};
      }
      .ppt-th {
        border: 1px solid ${borderCol}; background: ${btnBg}; color: ${textCol};
        border-radius: 7px; padding: 4px 10px; font-size: 11px; font-weight: 700; cursor: pointer; white-space: nowrap;
      }
      .ppt-th.active { border-color: ${accent}; background: ${accent}; color: #fff; }

      /* Image Lightbox */
      .ov-lb {
        position: absolute; inset: 0; z-index: 40; display: none; align-items: center; justify-content: center;
        background: rgba(2,6,23,0.82); backdrop-filter: blur(8px); padding: 24px; cursor: zoom-out;
      }
      .ov-lb.open { display: flex; }
      .ov-lb img { max-width: 96%; max-height: 94%; border-radius: 8px; box-shadow: 0 20px 60px rgba(0,0,0,0.6); }
    `;

    // Build format-specific toolbar controls
    let extraControls = '';
    if (d?.ok && d.kind === 'docx') {
      if (d.outline?.length) {
        extraControls += `<button type="button" class="ov-btn${rec.showOutline ? ' on' : ''}" id="ovOlBtn">📑 目录</button>`;
      }
      extraControls += `<button type="button" class="ov-btn" id="ovPaperBtn">${rec.paperLight ? '🌙 深色阅读' : '📄 白纸模式'}</button>`;
      extraControls += `<button type="button" class="ov-btn" id="ovZmOut" title="缩小">−</button><span class="ov-stat" id="ovZmLbl">${Math.round(rec.zoom * 100)}%</span><button type="button" class="ov-btn" id="ovZmIn" title="放大">+</button>`;
    } else if (d?.ok && d.kind === 'xlsx') {
      extraControls += `<input type="text" class="ov-inp" id="ovSearch" placeholder="🔍 搜索单元格..." value="${escHtml(rec.searchQuery || '')}" />`;
    } else if (d?.ok && d.kind === 'pptx' && d.slides?.length) {
      const n = d.slides.length;
      extraControls += `<button type="button" class="ov-btn${rec.slideMode === 'deck' ? ' on' : ''}" id="ovPptMode">${rec.slideMode === 'deck' ? '📜 连续滚动' : '🎞 逐页放映'}</button>`;
      if (rec.slideMode === 'deck') {
        extraControls += `<button type="button" class="ov-btn" id="ovPrev">◀</button><span class="ov-stat">${rec.slideIdx + 1} / ${n}</span><button type="button" class="ov-btn" id="ovNext">▶</button>`;
      }
    }

    // Build body HTML
    let mainHtml = '';
    let footerHtml = '';

    if (rec.loading && !d) {
      mainHtml = `<div class="ov-body"><div class="ov-center"><div class="ov-card"><h4>正在解析 ${escHtml(fileName)}...</h4><p>零依赖本地即时渲染中，请稍候片刻。</p></div></div></div>`;
    } else if (!d || !d.ok || d.kind === 'error') {
      mainHtml = `<div class="ov-body"><div class="ov-center"><div class="ov-card">
        <h4>暂无法预览此文件</h4>
        <p>${escHtml(d?.error || '文件解析异常，可使用系统默认程序直接打开。')}</p>
        <div style="display:flex;gap:8px;justify-content:center;">
          <button type="button" class="ov-btn pri" id="ovOpenCard">↗ 用本机应用打开</button>
          <button type="button" class="ov-btn" id="ovRevCard">📂 打开所在文件夹</button>
        </div>
      </div></div></div>`;
    } else if (d.kind === 'legacy') {
      mainHtml = `<div class="ov-body"><div class="ov-center"><div class="ov-card">
        <div style="margin-bottom:10px;"><span class="ov-badge">${escHtml(d.badge)}</span></div>
        <h4>${escHtml(fileName)}</h4>
        <p>${escHtml(d.message)}</p>
        <div style="display:flex;gap:8px;justify-content:center;">
          <button type="button" class="ov-btn pri" id="ovOpenCard">↗ 用系统默认程序打开</button>
          <button type="button" class="ov-btn" id="ovRevCard">📂 打开所在文件夹</button>
        </div>
      </div></div></div>`;
    } else if (d.kind === 'docx') {
      const olHtml = rec.showOutline && d.outline?.length
        ? `<div class="ov-outline"><div class="ov-ol-hd">文档大纲 (${d.outline.length})</div>${d.outline.map(o => `<button type="button" class="ov-ol-item" data-hid="${escHtml(o.id)}" style="padding-left:${8 + (o.level - 1) * 12}px" title="${escHtml(o.text)}">${escHtml(o.text)}</button>`).join('')}</div>`
        : '';
      const zStyle = rec.zoom !== 1 ? `style="zoom:${rec.zoom.toFixed(2)}"` : '';
      mainHtml = `${olHtml}<div class="ov-body"><div class="doc-stage"><article class="doc-paper${rec.paperLight ? '' : ' dark-paper'}" ${zStyle}>${d.html}</article></div></div>`;
    } else if (d.kind === 'xlsx') {
      const sheets = d.sheets || [];
      const sIdx = Math.max(0, Math.min(sheets.length - 1, rec.sheetIdx || 0));
      const sh = sheets[sIdx];
      if (!sh || !sh.rows?.length) {
        mainHtml = `<div class="ov-body"><div class="ov-center"><div class="ov-card"><h4>工作表为空</h4><p>当前工作表「${escHtml(sh?.name || 'Sheet1')}」暂无单元格数据。</p></div></div></div>`;
      } else {
        const q = (rec.searchQuery || '').trim().toLowerCase();
        const cols = sh.renderCols || 0;
        let headCols = '<th class="xl-corner"></th>';
        for (let c = 0; c < cols; c++) {
          const w = sh.colWidths?.[c] ? ` style="min-width:${sh.colWidths[c]}px"` : '';
          headCols += `<th class="xl-col-hd"${w}>${colIndexToLetters(c)}</th>`;
        }
        let bodyRows = '';
        let matchCount = 0;
        for (let r = 0; r < sh.rows.length; r++) {
          const row = sh.rows[r];
          if (q && r > 0) {
            const matched = row.some(cell => cell && String(cell.v || '').toLowerCase().includes(q));
            if (!matched) continue;
            matchCount++;
          }
          let tds = `<td class="xl-row-hd">${r + 1}</td>`;
          for (let c = 0; c < row.length; c++) {
            const cell = row[c];
            if (cell === null) continue;
            const val = String(cell.v ?? '');
            const isHit = Boolean(q && val.toLowerCase().includes(q));
            const css = [];
            if (cell.b) css.push('font-weight:700');
            if (cell.bg) {
              const bgM = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(cell.bg);
              const bgLum = bgM ? (0.299 * parseInt(bgM[1], 16) + 0.587 * parseInt(bgM[2], 16) + 0.114 * parseInt(bgM[3], 16)) : 255;
              const autoFg = bgLum < 140 ? '#f8fafc' : '#0f172a';
              let fg = autoFg;
              if (cell.c) {
                const cM = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(cell.c);
                const cLum = cM ? (0.299 * parseInt(cM[1], 16) + 0.587 * parseInt(cM[2], 16) + 0.114 * parseInt(cM[3], 16)) : 128;
                if (Math.abs(cLum - bgLum) >= 70) fg = cell.c;
              }
              css.push(`background:${cell.bg};color:${fg}`);
            } else if (cell.c && !dark) {
              css.push(`color:${cell.c}`);
            }
            if (cell.a) css.push(`text-align:${cell.a}`);
            const attrs = [`class="xl-cell${isHit ? ' hit' : ''}"`];
            if (cell.cs > 1) attrs.push(`colspan="${cell.cs}"`);
            if (cell.rs > 1) attrs.push(`rowspan="${cell.rs}"`);
            if (css.length) attrs.push(`style="${css.join(';')}"`);
            tds += `<td ${attrs.join(' ')}>${escHtml(val)}</td>`;
          }
          bodyRows += `<tr>${tds}</tr>`;
        }
        const truncBar = sh.truncated
          ? `<div class="xl-trunc">当前工作表共 ${sh.totalRows} 行 × ${sh.totalCols} 列，侧边栏已截取前 ${sh.rows.length} 行 × ${cols} 列以保证流畅，点击右上角「↗ 默认程序」查看完整数据。</div>`
          : (q ? `<div class="xl-trunc">筛选「${escHtml(rec.searchQuery)}」：命中 ${matchCount} 行（点击任意单元格可快速复制内容）</div>` : '');
        mainHtml = `<div class="ov-body">${truncBar}<div class="xl-wrap"><table class="xl-tbl"><thead><tr>${headCols}</tr></thead><tbody>${bodyRows}</tbody></table></div></div>`;
      }
      if (sheets.length > 0) {
        footerHtml = `<div class="xl-tabs">${sheets.map((s, i) => `<button type="button" class="xl-tab${i === sIdx ? ' active' : ''}" data-sidx="${i}">${escHtml(s.name)} <span style="opacity:0.65;font-size:10px;">(${s.totalRows})</span></button>`).join('')}</div>`;
      }
    } else if (d.kind === 'pptx') {
      const slides = d.slides || [];
      if (!slides.length) {
        mainHtml = `<div class="ov-body"><div class="ov-center"><div class="ov-card"><h4>演示文稿为空</h4><p>未检测到可显示的幻灯片页面。</p></div></div></div>`;
      } else {
        const renderSlideHtml = sl => {
          const bgCss = sl.bgImage
            ? `background:url('${sl.bgImage}') center/cover no-repeat`
            : `background:${sl.bgColor || '#ffffff'}`;
          const elsHtml = (sl.elements || []).map(el => {
            const b = el.box || { left: 5, top: 10, width: 90, height: 80 };
            const pos = `left:${b.left.toFixed(2)}%;top:${b.top.toFixed(2)}%;width:${b.width.toFixed(2)}%;height:${b.height.toFixed(2)}%;`;
            if (el.type === 'image') {
              return `<div class="sl-el" style="${pos}"><img class="sl-img" src="${el.src}" alt="" /></div>`;
            }
            if (el.type === 'table') {
              return `<div class="sl-el" style="${pos}overflow:auto;">${el.html}</div>`;
            }
            const fillCss = el.fill ? `background:${el.fill};border-radius:6px;` : '';
            return `<div class="sl-el sl-shape" style="${pos}${fillCss}">${el.html || ''}</div>`;
          }).join('');
          const notesHtml = sl.notes ? `<div class="ppt-notes"><b>演讲者备注：</b>${escHtml(sl.notes)}</div>` : '';
          return `<div class="ppt-slide-shell">
            <div class="ppt-slide-num"><span>第 ${sl.index} 页 / 共 ${d.totalSlides || slides.length} 页</span></div>
            <div class="ppt-frame-outer" data-refw="${d.refWidthPx || 960}" data-refh="${d.refHeightPx || 540}">
              <div class="ppt-canvas" style="width:${d.refWidthPx || 960}px;height:${d.refHeightPx || 540}px;${bgCss}">${elsHtml}</div>
            </div>
            ${notesHtml}
          </div>`;
        };
        const toShow = rec.slideMode === 'deck'
          ? [slides[Math.max(0, Math.min(slides.length - 1, rec.slideIdx || 0))]]
          : slides;
        mainHtml = `<div class="ov-body"><div class="ppt-stage">${toShow.map(renderSlideHtml).join('')}</div></div>`;
        if (rec.slideMode === 'deck' && slides.length > 1) {
          footerHtml = `<div class="ppt-thumbs">${slides.map((s, i) => `<button type="button" class="ppt-th${i === rec.slideIdx ? ' active' : ''}" data-pidx="${i}">P${s.index}</button>`).join('')}</div>`;
        }
      }
    }

    shadow.innerHTML = `
      <style>${commonCss}</style>
      <div class="ov-root">
        <div class="ov-bar">
          <div class="ov-left">
            <span class="ov-badge">${escHtml(badge)}</span>
            <span class="ov-name" title="${escHtml(d?.localPath || fileName)}">${escHtml(fileName)}</span>
            ${statsTxt ? `<span class="ov-stat">${escHtml(statsTxt)}</span>` : ''}
            ${rec.justUpdated ? '<span class="ov-live-pill">✓ 已实时同步</span>' : ''}
          </div>
          <div class="ov-acts">
            ${extraControls}
            <button type="button" class="ov-btn" id="ovReload" title="重新加载最新文档">🔄 刷新</button>
            <button type="button" class="ov-btn pri" id="ovOpen" title="用本机 Word / Excel / PowerPoint / WPS 打开">↗ 默认程序</button>
            <button type="button" class="ov-btn" id="ovReveal" title="在文件夹中定位">📂</button>
          </div>
        </div>
        <div class="ov-main">${mainHtml}</div>
        ${footerHtml}
        <div class="ov-lb" id="ovLb"><img id="ovLbImg" src="" alt="" /></div>
      </div>
    `;
    localizeOwnRoot(shadow);

    // Restore scroll position when refreshing in-place
    const bodyEl = shadow.querySelector('.ov-body');
    if (bodyEl && savedScrollTop > 0) bodyEl.scrollTop = savedScrollTop;

    // Wire common buttons
    const doOpen = () => invokeSidecar({ action: 'open', raw: rec.uri });
    const doReveal = () => invokeSidecar({ action: 'reveal', raw: rec.uri });
    shadow.getElementById('ovOpen')?.addEventListener('click', doOpen);
    shadow.getElementById('ovOpenCard')?.addEventListener('click', doOpen);
    shadow.getElementById('ovReveal')?.addEventListener('click', doReveal);
    shadow.getElementById('ovRevCard')?.addEventListener('click', doReveal);
    shadow.getElementById('ovReload')?.addEventListener('click', () => void loadOfficeRecord(rec, true));

    // Word interactions
    shadow.getElementById('ovPaperBtn')?.addEventListener('click', () => {
      rec.paperLight = !rec.paperLight;
      renderOfficeShadow(rec);
    });
    shadow.getElementById('ovOlBtn')?.addEventListener('click', () => {
      rec.showOutline = !rec.showOutline;
      renderOfficeShadow(rec);
    });
    shadow.getElementById('ovZmOut')?.addEventListener('click', () => {
      rec.zoom = Math.max(0.7, Number((rec.zoom - 0.1).toFixed(2)));
      renderOfficeShadow(rec);
    });
    shadow.getElementById('ovZmIn')?.addEventListener('click', () => {
      rec.zoom = Math.min(1.6, Number((rec.zoom + 0.1).toFixed(2)));
      renderOfficeShadow(rec);
    });
    for (const btn of shadow.querySelectorAll('.ov-ol-item[data-hid]')) {
      btn.addEventListener('click', () => {
        const target = shadow.getElementById(btn.dataset.hid);
        target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    }
    const lb = shadow.getElementById('ovLb');
    const lbImg = shadow.getElementById('ovLbImg');
    if (lb && lbImg) {
      lb.addEventListener('click', () => lb.classList.remove('open'));
      for (const im of shadow.querySelectorAll('.doc-img')) {
        im.addEventListener('click', () => {
          lbImg.src = im.src;
          lb.classList.add('open');
        });
      }
    }

    // Excel / CSV interactions
    const searchInp = shadow.getElementById('ovSearch');
    if (searchInp) {
      let stmr = null;
      searchInp.addEventListener('input', () => {
        clearTimeout(stmr);
        stmr = setTimeout(() => {
          rec.searchQuery = searchInp.value;
          const pos = searchInp.selectionStart;
          renderOfficeShadow(rec);
          const nextInp = shadow.getElementById('ovSearch');
          if (nextInp) { nextInp.focus(); try { nextInp.setSelectionRange(pos, pos); } catch {} }
        }, 160);
      });
    }
    for (const tab of shadow.querySelectorAll('.xl-tab[data-sidx]')) {
      tab.addEventListener('click', () => {
        rec.sheetIdx = Number(tab.dataset.sidx) || 0;
        renderOfficeShadow(rec);
      });
    }
    for (const td of shadow.querySelectorAll('.xl-cell')) {
      td.addEventListener('click', () => {
        const txt = td.textContent || '';
        if (!txt) return;
        navigator.clipboard?.writeText(txt).then(() => showToast(`已复制：${txt.slice(0, 40)}`)).catch(() => {});
      });
    }

    // PowerPoint interactions + responsive slide canvas scaling
    shadow.getElementById('ovPptMode')?.addEventListener('click', () => {
      rec.slideMode = rec.slideMode === 'deck' ? 'scroll' : 'deck';
      renderOfficeShadow(rec);
    });
    shadow.getElementById('ovPrev')?.addEventListener('click', () => {
      rec.slideIdx = Math.max(0, (rec.slideIdx || 0) - 1);
      renderOfficeShadow(rec);
    });
    shadow.getElementById('ovNext')?.addEventListener('click', () => {
      const max = (d?.slides?.length || 1) - 1;
      rec.slideIdx = Math.min(max, (rec.slideIdx || 0) + 1);
      renderOfficeShadow(rec);
    });
    for (const th of shadow.querySelectorAll('.ppt-th[data-pidx]')) {
      th.addEventListener('click', () => {
        rec.slideIdx = Number(th.dataset.pidx) || 0;
        renderOfficeShadow(rec);
      });
    }
    if (d?.kind === 'pptx') {
      const rescaleSlides = () => {
        for (const outer of shadow.querySelectorAll('.ppt-frame-outer')) {
          const refW = Number(outer.dataset.refw) || 960;
          const refH = Number(outer.dataset.refh) || 540;
          const w = outer.clientWidth || 640;
          const scale = w / refW;
          outer.style.height = Math.max(120, Math.round(refH * scale)) + 'px';
          const cvs = outer.querySelector('.ppt-canvas');
          if (cvs) cvs.style.transform = `scale(${scale.toFixed(4)})`;
        }
      };
      rescaleSlides();
      try { rec.resizeObs?.disconnect?.(); } catch {}
      const stageEl = shadow.querySelector('.ov-body');
      if (stageEl && typeof ResizeObserver === 'function') {
        rec.resizeObs = new ResizeObserver(rescaleSlides);
        rec.resizeObs.observe(stageEl);
      }
    }
  };

  const loadOfficeRecord = async (rec, isRefresh = false) => {
    if (!rec || rec.loading) return;
    rec.loading = true;
    const reqUri = rec.uri;
    if (!isRefresh) renderOfficeShadow(rec);
    try {
      const data = await invokeSidecarAsync({ action: 'previewOffice', raw: reqUri }, 18000);
      if (disposed || rec.uri !== reqUri || !rec.host?.isConnected) return;
      rec.data = data;
      rec.mtimeMs = data?.mtimeMs || 0;
      rec.size = data?.size || 0;
      rec.loading = false;
      if (isRefresh) {
        rec.justUpdated = true;
        clearTimeout(rec.livePillTimer);
        rec.livePillTimer = setTimeout(() => {
          rec.justUpdated = false;
          if (!disposed && rec.host?.isConnected) renderOfficeShadow(rec);
        }, 2600);
      }
      renderOfficeShadow(rec);
    } catch (err) {
      if (disposed || rec.uri !== reqUri || !rec.host?.isConnected) return;
      rec.data = { ok: false, error: err?.message || '预览加载失败' };
      rec.loading = false;
      renderOfficeShadow(rec);
    }
  };

  const syncOfficePreviews = () => {
    if (disposed || settings.officePreviewEnabled === false) {
      disposeOfficePreviews();
      return;
    }
    const activeWraps = new Set();
    const darkSig = isDarkTheme() ? 'dark' : 'light';

    for (const noPreview of document.querySelectorAll('[data-testid="binary-file-no-preview"]')) {
      let fv = noPreview.closest('[role="region"][aria-label="File Viewer"], [role="region"][aria-label="文件查看器"]');
      if (!fv) {
        let cur = noPreview.parentElement;
        while (cur && cur !== document.body) {
          if (cur.getAttribute?.('role') === 'region') {
            const origLabel = origAttrMap.get(cur)?.['aria-label'];
            if (origLabel === 'File Viewer' || cur.querySelector?.('nav [data-uri]')) {
              fv = cur;
              break;
            }
            if (!fv) fv = cur;
          }
          cur = cur.parentElement;
        }
      }
      if (!fv) fv = noPreview.parentElement;
      if (!fv) continue;
      const uri = resolveViewerFileUri(fv, noPreview);
      if (!uri) continue;
      let decoded = uri;
      try { decoded = decodeURIComponent(uri); } catch {}
      if (!OFFICE_EXT_RE.test(decoded.split(/[?#]/)[0])) continue;

      const bodyWrap = noPreview.closest('.relative.h-full.w-full') || noPreview.parentElement?.parentElement || noPreview.parentElement;
      if (!bodyWrap) continue;
      activeWraps.add(bodyWrap);

      let rec = officeMounts.get(bodyWrap);
      if (rec && rec.host?.isConnected) {
        if (rec.noPreview !== noPreview) {
          if (rec.noPreview) try { rec.noPreview.style.visibility = ''; } catch {}
          rec.noPreview = noPreview;
          noPreview.style.visibility = 'hidden';
        }
        if (rec.uri !== uri) {
          rec.uri = uri;
          rec.data = null;
          rec.sheetIdx = 0;
          rec.slideIdx = 0;
          rec.searchQuery = '';
          rec.darkSig = darkSig;
          void loadOfficeRecord(rec, false);
        } else if (rec.darkSig !== darkSig) {
          rec.darkSig = darkSig;
          renderOfficeShadow(rec);
        }
        continue;
      }

      if (rec) unmountOfficeRecord(bodyWrap, rec);

      let forcedPos = false;
      try {
        if (getComputedStyle(bodyWrap).position === 'static') {
          bodyWrap.style.position = 'relative';
          forcedPos = true;
        }
      } catch {}

      const host = document.createElement('div');
      host.className = 'agy-office-preview-host';
      host.style.cssText = 'position:absolute;inset:0;z-index:25;overflow:hidden;display:flex;flex-direction:column;';
      host.attachShadow({ mode: 'open' });
      bodyWrap.appendChild(host);
      noPreview.style.visibility = 'hidden';

      rec = {
        host,
        noPreview,
        forcedPos,
        uri,
        darkSig,
        data: null,
        mtimeMs: 0,
        size: 0,
        sheetIdx: 0,
        slideIdx: 0,
        slideMode: 'deck',
        paperLight: true,
        zoom: 1,
        showOutline: false,
        searchQuery: '',
        loading: false,
        justUpdated: false,
        livePillTimer: null,
        resizeObs: null,
      };
      officeMounts.set(bodyWrap, rec);
      void loadOfficeRecord(rec, false);
    }

    for (const [wrap, rec] of [...officeMounts.entries()]) {
      if (!activeWraps.has(wrap) || !wrap.isConnected || !rec.host?.isConnected) {
        unmountOfficeRecord(wrap, rec);
      }
    }
  };

  const pollOfficePreviewChanges = () => {
    if (disposed || settings.officePreviewEnabled === false || officeMounts.size === 0) return;
    officeStatTick++;
    if (officeStatTick % 2 !== 0) return;
    for (const rec of officeMounts.values()) {
      if (!rec.host?.isConnected || rec.loading || !rec.mtimeMs) continue;
      const checkUri = rec.uri;
      invokeSidecarAsync({ action: 'previewOfficeStat', raw: checkUri }, 4000)
        .then(st => {
          if (disposed || rec.uri !== checkUri || !rec.host?.isConnected || rec.loading) return;
          if (st?.ok && (st.mtimeMs !== rec.mtimeMs || st.size !== rec.size)) {
            void loadOfficeRecord(rec, true);
          }
        })
        .catch(() => {});
    }
  };

  // ---------------- Module 11: Live Chain-of-Thought & Step Heartbeat Ticker ----------------
  let thoughtHost = null;
  let thoughtSig = '';
  let thoughtExpanded = false;
  let domWorkingSinceMs = 0;

  const disposeThoughtStream = () => {
    thoughtHost?.remove();
    thoughtHost = null;
    thoughtSig = '';
    domWorkingSinceMs = 0;
  };

  const findActiveWorkingTurn = () => {
    const responses = [...document.querySelectorAll('[data-testid="agent-response"]')];
    if (!responses.length) return { el: null, domWorking: false };
    for (let i = responses.length - 1; i >= 0; i--) {
      const r = responses[i];
      const sr = (r.querySelector('h6.sr-only')?.textContent || '').trim();
      if (/working|正在工作/i.test(sr)) return { el: r, domWorking: true };
    }
    return { el: responses[responses.length - 1], domWorking: false };
  };

  const fmtSecShort = sec => {
    const s = Math.max(0, Math.floor(sec || 0));
    if (s < 60) return `${s}s`;
    const m = Math.floor(s / 60);
    const rem = s % 60;
    return `${m}m ${rem}s`;
  };

  const syncLiveThoughtChain = () => {
    if (disposed || settings.showLiveThoughtChain === false) {
      disposeThoughtStream();
      return;
    }
    const act = telemetry?.context?.activity || null;
    const { el: turnEl, domWorking } = findActiveWorkingTurn();
    const isWorking = Boolean(domWorking || act?.running);
    if (!isWorking || !turnEl || !turnEl.isConnected) {
      disposeThoughtStream();
      return;
    }

    const now = Date.now();
    if (!domWorkingSinceMs) domWorkingSinceMs = act?.startedAtMs || now;
    const startedMs = act?.startedAtMs && act.startedAtMs > 0 ? act.startedAtMs : domWorkingSinceMs;
    const elapsedSec = Math.max(0, Math.floor((now - startedMs) / 1000));
    const lastActMs = act?.lastActivityMs && act.lastActivityMs > 0 ? act.lastActivityMs : now;
    const idleSec = Math.max(0, Math.floor((now - lastActMs) / 1000));

    const dark = isDarkTheme();
    const glassStyle = settings.glassStyle || 'liquid';
    const isSolid = glassStyle === 'solid';
    const phase = act?.phase && act.phase !== 'idle' ? act.phase : 'thinking';
    const domFocusTxt = (turnEl.querySelector('[data-testid="tool-group-collapsible"]')?.textContent || '')
      .replace(/\d+\s*[ms](?:\s*\d+\s*s)?\s*$/i, '')
      .trim();

    let phaseTitle = '正在深度思考推理';
    let phaseIcon = '✦';
    if (phase === 'tool' && act?.activeTool?.label) {
      phaseTitle = `正在执行：${act.activeTool.label}`;
      phaseIcon = act.activeTool.icon || '⚡';
    } else if (phase === 'responding') {
      phaseTitle = '正在流式生成回复';
      phaseIcon = '✍';
    } else if (phase === 'connecting') {
      phaseTitle = '正在连接模型并构建思维链';
      phaseIcon = '⏳';
    } else if (domFocusTxt && domFocusTxt.length > 2 && domFocusTxt.length < 100) {
      phaseTitle = domFocusTxt;
      phaseIcon = '✦';
    }

    const rawThought = String(act?.thoughtText || '').trim();
    const displayThought = rawThought
      || (domFocusTxt ? `当前焦点：${domFocusTxt}` : '模型正在后台分析上下文并规划下一步操作，连接正常，请放心等待...');
    const isLongThought = displayThought.length > 175;
    const shownThought = (!thoughtExpanded && isLongThought) ? (displayThought.slice(0, 175) + '…') : displayThought;
    const steps = Array.isArray(act?.recentSteps) ? act.recentSteps.slice(-4) : [];
    const heartbeatOk = idleSec < 45;
    const heartbeatTxt = idleSec <= 4
      ? '连接正常 · 刚刚活跃'
      : heartbeatOk
        ? `连接正常 · ${idleSec}s 前活跃`
        : `深度推理中 · ${idleSec}s`;

    const skin = settings.themeSkin || 'default';
    const activeFont = getActiveFontPack();
    const sig = `${getUiLang()}:${dark}:${skin}:${activeFont.key}:${settings.customFontFamily || ''}:${glassStyle}:${phaseTitle}:${shownThought}:${thoughtExpanded ? 1 : 0}:${elapsedSec}:${heartbeatTxt}:${steps.map(s => s.idx + ':' + s.status + ':' + s.label).join('|')}`;
    if (!thoughtHost || !thoughtHost.isConnected || thoughtHost.parentElement !== turnEl) {
      thoughtHost?.remove();
      thoughtHost = document.createElement('div');
      thoughtHost.className = 'agy-thought-stream-host';
      thoughtHost.style.cssText = 'display:block;width:100%;max-width:100%;margin:8px 0 4px;box-sizing:border-box;';
      thoughtHost.attachShadow({ mode: 'open' });
      turnEl.appendChild(thoughtHost);
      thoughtSig = '';
    }
    if (sig === thoughtSig) return;
    thoughtSig = sig;

    const cardBg = skin === 'pixel-art'
      ? '#164016'
      : skin === 'cyberpunk'
        ? 'linear-gradient(145deg, rgba(12,14,28,0.88), rgba(7,10,22,0.82))'
        : skin === 'organic-biophilic'
          ? 'rgba(253,251,246,0.92)'
          : isSolid
            ? (dark ? '#141c2f' : '#f8fafc')
            : dark
              ? 'linear-gradient(145deg, rgba(16,25,44,0.78), rgba(11,18,34,0.68))'
              : 'linear-gradient(145deg, rgba(255,255,255,0.88), rgba(240,247,255,0.78))';
    const cardBd = skin === 'pixel-art'
      ? '#9bbc0f'
      : skin === 'cyberpunk'
        ? 'rgba(0,245,255,0.42)'
        : skin === 'organic-biophilic'
          ? '#d4c9b2'
          : (dark ? 'rgba(56,189,248,0.34)' : 'rgba(2,132,199,0.28)');
    const cardRadius = skin === 'pixel-art' ? '0px' : skin === 'cyberpunk' ? '7px' : skin === 'organic-biophilic' ? '18px' : '13px';
    const cardShadow = skin === 'pixel-art'
      ? '4px 4px 0 #071d07'
      : skin === 'cyberpunk'
        ? '0 8px 26px rgba(0,0,0,0.46), 0 0 14px rgba(0,245,255,0.12), inset 0 1px 0 rgba(232,121,249,0.28)'
        : skin === 'organic-biophilic'
          ? '0 6px 20px rgba(62,74,50,0.08)'
          : (dark ? '0 8px 24px rgba(0,0,0,0.32), inset 0 1px 0 rgba(255,255,255,0.12)' : '0 6px 20px rgba(15,23,42,0.07), inset 0 1px 0 rgba(255,255,255,0.94)');
    const textMain = skin === 'pixel-art' ? '#d0f258' : skin === 'organic-biophilic' ? '#2c3623' : (dark ? '#e2e8f0' : '#0f172a');
    const textSub = skin === 'pixel-art' ? '#9bbc0f' : skin === 'organic-biophilic' ? '#465339' : (dark ? '#cbd5e1' : '#334155');
    const accent = skin === 'pixel-art' ? '#d8fb62' : skin === 'cyberpunk' ? '#00f5ff' : skin === 'organic-biophilic' ? '#3e5a2e' : (dark ? '#38bdf8' : '#0284c7');
    const okCol = skin === 'pixel-art' ? '#9bbc0f' : skin === 'organic-biophilic' ? '#3e6b3a' : (dark ? '#34d399' : '#059669');
    const warnCol = skin === 'pixel-art' ? '#e9e457' : (dark ? '#fbbf24' : '#d97706');
    const dotCol = heartbeatOk ? okCol : warnCol;
    const tBoxBg = skin === 'pixel-art' ? '#0f380f' : skin === 'organic-biophilic' ? 'rgba(212,228,193,0.34)' : (dark ? 'rgba(255,255,255,0.045)' : 'rgba(15,23,42,0.038)');
    const tBoxBd = skin === 'pixel-art' ? '#638a24' : skin === 'organic-biophilic' ? 'rgba(93,107,77,0.18)' : (dark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.07)');
    const tFont = activeFont.ui;

    const stepsHtml = steps.length
      ? `<div class="st-list">${steps.map(st => {
          const runCls = st.status === 'running' ? ' run' : '';
          const mark = st.status === 'running' ? '<span class="spin">◌</span>' : '<span class="chk">✓</span>';
          return `<div class="st-item${runCls}">${mark}<span class="st-ic">${escHtml(st.icon || '•')}</span><span class="st-txt">${escHtml(st.label || '')}</span></div>`;
        }).join('')}</div>`
      : '';

    const shadow = thoughtHost.shadowRoot;
    shadow.innerHTML = `
      <style>
        * { box-sizing: border-box; }
        @keyframes agyPulse { 0%,100% { transform: scale(1); opacity: 1; } 50% { transform: scale(1.45); opacity: 0.45; } }
        @keyframes agySpin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
        .card {
          width: 100%; border-radius: ${cardRadius}; padding: 10px 12px;
          font-family: ${tFont};
          background: ${cardBg};
          border: ${skin === 'pixel-art' ? '2px' : '1px'} solid ${cardBd};
          color: ${textMain};
          box-shadow: ${cardShadow};
          ${isSolid || skin === 'pixel-art' ? '' : 'backdrop-filter: blur(16px) saturate(165%);'}
        }
        .top { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
        .top-l { display: inline-flex; align-items: center; gap: 7px; min-width: 0; flex: 1; }
        .pulse-wrap { position: relative; width: 9px; height: 9px; flex-shrink: 0; }
        .pulse-ring {
          position: absolute; inset: 0; border-radius: ${skin === 'pixel-art' ? '0px' : '50%'}; background: ${dotCol};
          animation: agyPulse 1.6s ease-in-out infinite;
        }
        .pulse-core { position: absolute; inset: 1.5px; border-radius: ${skin === 'pixel-art' ? '0px' : '50%'}; background: ${dotCol}; }
        .phase {
          font-size: 12px; font-weight: 700; color: ${accent};
          overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
        }
        .top-r { display: inline-flex; align-items: center; gap: 6px; flex-shrink: 0; }
        .hb-pill {
          font-size: 10.5px; font-weight: 600; font-variant-numeric: tabular-nums;
          padding: 2px 7px; border-radius: ${skin === 'pixel-art' ? '0px' : '999px'};
          color: ${dotCol};
          background: ${skin === 'pixel-art' ? '#0f380f' : heartbeatOk ? (dark ? 'rgba(16,185,129,0.15)' : 'rgba(16,185,129,0.11)') : (dark ? 'rgba(245,158,11,0.16)' : 'rgba(245,158,11,0.12)')};
          border: 1px solid ${skin === 'pixel-art' ? '#8bac0f' : heartbeatOk ? (dark ? 'rgba(52,211,153,0.35)' : 'rgba(5,150,105,0.28)') : (dark ? 'rgba(251,191,36,0.35)' : 'rgba(217,119,6,0.28)')};
        }
        .elap { font-size: 11px; font-weight: 700; font-variant-numeric: tabular-nums; color: ${textSub}; }
        .t-box {
          display: flex; align-items: flex-start; gap: 8px; margin-top: 8px;
          padding: 7px 9px; border-radius: ${skin === 'pixel-art' ? '0px' : skin === 'cyberpunk' ? '5px' : '10px'};
          background: ${tBoxBg};
          border: 1px solid ${tBoxBd};
        }
        .t-star {
          flex-shrink: 0; width: 20px; height: 20px; border-radius: 7px;
          display: grid; place-items: center; font-size: 11px; font-weight: 800;
          color: ${accent}; background: ${dark ? 'rgba(56,189,248,0.14)' : 'rgba(2,132,199,0.1)'};
          border: 1px solid ${dark ? 'rgba(56,189,248,0.28)' : 'rgba(2,132,199,0.22)'};
        }
        .t-body { flex: 1; min-width: 0; font-size: 12px; line-height: 1.55; color: ${textSub}; white-space: pre-wrap; word-break: break-word; }
        .st-list { display: flex; flex-direction: column; gap: 4px; margin-top: 7px; }
        .st-item {
          display: flex; align-items: center; gap: 6px; font-size: 11.5px; line-height: 1.35;
          color: ${dark ? '#67e8f9' : '#0369a1'};
        }
        .st-item.run { color: ${dark ? '#7dd3fc' : '#1d4ed8'}; font-weight: 700; }
        .chk { color: ${okCol}; font-weight: 800; flex-shrink: 0; }
        .spin { display: inline-block; color: ${accent}; font-weight: 800; flex-shrink: 0; animation: agySpin 1.1s linear infinite; }
        .st-ic { flex-shrink: 0; opacity: 0.9; }
        .st-txt { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .foot { display: flex; align-items: center; justify-content: flex-end; gap: 8px; margin-top: 6px; }
        .lk {
          border: 0; background: transparent; padding: 1px 4px; border-radius: 5px;
          font-size: 10.5px; font-weight: 600; color: ${accent}; cursor: pointer;
        }
        .lk:hover { background: ${dark ? 'rgba(56,189,248,0.14)' : 'rgba(2,132,199,0.1)'}; }
      </style>
      <div class="card">
        <div class="top">
          <div class="top-l">
            <span class="pulse-wrap"><span class="pulse-ring"></span><span class="pulse-core"></span></span>
            <span class="phase">${escHtml(phaseIcon)} ${escHtml(phaseTitle)}</span>
          </div>
          <div class="top-r">
            <span class="elap">⏱ ${fmtSecShort(elapsedSec)}</span>
            <span class="hb-pill">● ${escHtml(heartbeatTxt)}</span>
          </div>
        </div>
        <div class="t-box">
          <span class="t-star">✦</span>
          <div class="t-body">${escHtml(shownThought)}</div>
        </div>
        ${stepsHtml}
        <div class="foot">
          ${isLongThought ? `<button type="button" class="lk" id="thToggle">${thoughtExpanded ? '收起思维链 ▴' : '展开完整思维链 ▾'}</button>` : ''}
          <button type="button" class="lk" id="thNative">查看原生步骤 ›</button>
        </div>
      </div>
    `;

    shadow.getElementById('thToggle')?.addEventListener('click', () => {
      thoughtExpanded = !thoughtExpanded;
      thoughtSig = '';
      syncLiveThoughtChain();
    });
    shadow.getElementById('thNative')?.addEventListener('click', () => {
      const btn = turnEl.querySelector('[data-testid="tool-group-collapsible"], [data-testid="worked-for-collapsible"]');
      btn?.click?.();
    });
    localizeOwnRoot(shadow);
  };

  // ---------------- Module 12: Live DOM Conflict Probe + Welcome / DIY Module & Conflict Wizard ----------------
  let modulesCatalog = [];
  let moduleProfiles = [];
  let targetOnboardingVersion = 1;
  let wizardHost = null;
  let wizardStep = 1; // 1 = Welcome & Intro, 2 = 12-Module DIY Checkboxes, 3 = Plugin Conflict Detection Report
  let wizardIsOnboarding = false;
  let wizardDraft = null; // { [settingKey]: boolean }
  let wizardScanning = false;
  let wizardAutoTriggered = false;
  let liveDomProbeSent = false;
  let wizardOpenTimer = null;
  const cleanedResidueGlobals = new Set();

  const probeLiveDomConflicts = () => {
    const foreignThemeStyles = [];
    try {
      for (const st of document.querySelectorAll('style')) {
        const txt = st.textContent || '';
        const isReactOwned = Object.keys(st).some(k => k.startsWith('__reactFiber$') || k.startsWith('__reactProps$'));
        const hitsTheme = isForeignThemeStyleFn({
          id: st.id || '',
          text: txt,
          inRoot: Boolean(st.closest?.('#root')),
          inHomeGreeting: Boolean(st.closest?.('[data-testid="home-greeting"]')),
          isReactOwned,
          hasViteDevId: st.hasAttribute('data-vite-dev-id'),
        });
        if (hitsTheme) {
          foreignThemeStyles.push(st.id || `inline-style(${txt.length}B)`);
          if (foreignThemeStyles.length >= 5) break;
        }
      }
    } catch {}

    const foreignGlobals = [];
    try {
      for (const k of Object.keys(globalThis)) {
        if (!/^__(agy|antigravity)/i.test(k)) continue;
        if (/^__agyExpected/i.test(k)) continue;
        if (k === '__agyBeautifyRuntime' || k === '__agyBeautifyInvoke' || k === bindingName) continue;
        if (cleanedResidueGlobals.has(k) || globalThis[k] == null) continue;
        foreignGlobals.push(k);
        if (foreignGlobals.length >= 8) break;
      }
    } catch {}

    const foreignWidgets = [];
    try {
      for (const el of document.querySelectorAll('[id]')) {
        const id = el.id || '';
        if (!id || id.startsWith('agy-beautify')) continue;
        if (/^(agy-|antigravity-)(capsule|reveal|hans|theme|wallpaper|effort|picker|beautify|compact|thought)/i.test(id)) {
          foreignWidgets.push('#' + id);
          if (foreignWidgets.length >= 8) break;
        }
      }
    } catch {}

    const domAnchors = [
      ['.agy-shell', Boolean(document.querySelector('.agy-shell, .agy-inset-shell'))],
      ['core-layout', Boolean(document.querySelector('[data-testid="sidebar-split"], [data-testid="conversation-view"], [data-testid="settings-button"], [data-testid="title-menu-bar"]'))],
    ];
    const missingAnchors = domAnchors.filter(([, ok]) => !ok).map(([name]) => name);

    return {
      foreignThemeStyles,
      foreignGlobals,
      foreignWidgets,
      domHealth: { missingAnchors, checkedAt: Date.now() },
      probedAt: Date.now(),
    };
  };

  const cleanupOrphanedResidue = (targetsInput = ['all']) => {
    const targetList = Array.isArray(targetsInput) ? targetsInput : [String(targetsInput || 'all')];
    const want = new Set(targetList.map(t => String(t || '').trim().toLowerCase()).filter(Boolean));
    const wantAll = want.has('all');
    const cleanedGlobals = [];
    const cleanedNodes = [];

    const globalMatchers = [];
    const idMatchers = [];
    if (wantAll || want.has('reveal')) {
      globalMatchers.push(/^__(agy|antigravity)reveal/i);
      idMatchers.push(/^(agy-|antigravity-)reveal/i);
    }
    if (wantAll || want.has('capsule')) {
      globalMatchers.push(/^__(agy|antigravity)capsule/i);
      idMatchers.push(/^(agy-|antigravity-)capsule/i);
    }
    if (wantAll || want.has('effort')) {
      globalMatchers.push(/^__(agy|antigravity)(effort|model[-_]?picker|picker)/i);
      idMatchers.push(/^(agy-|antigravity-)(effort|picker)/i);
    }
    if (wantAll || want.has('i18n')) {
      globalMatchers.push(/^__(agy|antigravity)(hans|i18n|zh)/i);
      idMatchers.push(/^(agy-|antigravity-)(hans|i18n)/i);
    }
    if (wantAll || want.has('theme')) {
      globalMatchers.push(/^__(agy|antigravity)(theme|wallpaper|motion)/i);
      idMatchers.push(/^(agy-|antigravity-)(theme|wallpaper|motion)/i);
    }

    try {
      for (const k of Object.keys(globalThis)) {
        if (k === '__agyBeautifyRuntime' || k === '__agyBeautifyInvoke' || k === bindingName) continue;
        if (/^__agyExpected/i.test(k)) continue;
        if (!globalMatchers.some(re => re.test(k))) continue;
        try {
          const val = globalThis[k];
          if (val && typeof val.dispose === 'function') val.dispose();
        } catch {}
        let removed = false;
        try { removed = delete globalThis[k]; } catch {}
        if (!removed) {
          try { globalThis[k] = undefined; } catch {}
          cleanedResidueGlobals.add(k);
        }
        cleanedGlobals.push(k);
      }
    } catch {}

    try {
      for (const el of [...document.querySelectorAll('[id]')]) {
        const id = el.id || '';
        if (!id || id.startsWith('agy-beautify')) continue;
        if (idMatchers.some(re => re.test(id))) {
          el.remove();
          cleanedNodes.push('#' + id);
        }
      }
    } catch {}

    if (wantAll || want.has('theme')) {
      try {
        for (const st of [...document.querySelectorAll('style')]) {
          const txt = st.textContent || '';
          const isReactOwned = Object.keys(st).some(k => k.startsWith('__reactFiber$') || k.startsWith('__reactProps$'));
          if (isForeignThemeStyleFn({
            id: st.id || '',
            text: txt,
            inRoot: Boolean(st.closest?.('#root')),
            inHomeGreeting: Boolean(st.closest?.('[data-testid="home-greeting"]')),
            isReactOwned,
            hasViteDevId: st.hasAttribute('data-vite-dev-id'),
          })) {
            const label = st.id ? ('#' + st.id) : `inline-style(${txt.length}B)`;
            st.remove();
            cleanedNodes.push(label);
          }
        }
      } catch {}
    }

    return {
      ok: true,
      cleanedGlobals,
      cleanedNodes,
      probe: probeLiveDomConflicts(),
    };
  };

  const getFallbackModules = () => (modulesCatalog.length ? modulesCatalog : [
    { id: 'appearance', settingKey: 'appearanceEnabled', name: '液态玻璃、主题与壁纸美化', shortName: '外观美化', icon: '🎨', category: '视觉美化', desc: '深浅色切换、液态玻璃/磨砂材质、壁纸与宽表格防溢出' },
    { id: 'chinese', settingKey: 'autoChinese', name: '全界面自动汉化 (zh-CN)', shortName: '界面汉化', icon: '🔤', category: '视觉美化', desc: '自动汉化 Antigravity 菜单与按钮，关闭即时还原英文' },
    { id: 'modelPicker', settingKey: 'geminiModelPicker', name: 'Gemini 星尘模型与推理滑条', shortName: '星尘滑条', icon: '✦', category: '对话增强', desc: '悬浮于对话框上方的液态玻璃模型家族切换与推理滑条' },
    { id: 'liveThought', settingKey: 'showLiveThoughtChain', name: '运行中实时思维链与心跳提示', shortName: '实时思维链', icon: '🧠', category: '对话增强', desc: '长任务执行期间实时显示思考摘要、当前调用工具与心跳' },
    { id: 'contextCompact', settingKey: 'contextCompactEnabled', name: '上下文压缩与自动阈值 (/compact)', shortName: '上下文压缩', icon: '⚡', category: '效率工具', desc: '一键立即压缩或拖动阈值进度条，超限自动执行 /compact' },
    { id: 'sidebarDock', settingKey: 'showSidebarDock', name: '左下角配额重置、速率与状态卡', shortName: '左下角状态卡', icon: '📊', category: '监控配额', desc: '常驻显示 5h/周配额重置倒计时、高亮 tok/s 速率与状态' },
    { id: 'sidebarMonitor', settingKey: 'showSidebarMonitor', name: '左侧导航栏「监控台」与 Token/美元分析', shortName: '全屏监控台', icon: '📈', category: '监控配额', desc: '全屏展示今日/7天/30天 Token、美元费用与模型统计' },
    { id: 'contextCapsule', settingKey: 'showContextCapsule', name: '底栏快捷胶囊与浮窗控制中心', shortName: '底栏胶囊', icon: '💊', category: '监控配额', desc: '底栏上下文占比、生成速率胶囊与液态玻璃快捷浮窗' },
    { id: 'officePreview', settingKey: 'officePreviewEnabled', name: '侧边栏 Office 文档实时预览', shortName: 'Office 预览', icon: '📄', category: '文档文件', desc: '侧边栏直接渲染 Word / Excel / PowerPoint / CSV 文档' },
    { id: 'revealFile', settingKey: 'revealEnabled', name: '文件右键定位 (打开文件夹 / 终端)', shortName: '右键定位', icon: '📂', category: '文档文件', desc: '右键文件链接或代码路径打开所在文件夹、复制路径或终端' },
    { id: 'noTunProxy', settingKey: 'noTunModuleEnabled', name: '免 TUN 代理兜底助手 (旧版/异常备用)', shortName: '免 TUN 代理', icon: '🌐', category: '网络系统', desc: 'Antigravity 2.39+ 已原生支持系统代理，默认关闭作兜底备用；异常时可按需开启' },
    { id: 'autoUpdate', settingKey: 'autoCheckUpdate', name: 'GitHub Release 自动检查更新', shortName: '自动更新', icon: '🔄', category: '网络系统', desc: '自动检查新版并支持 SHA-256 校验一键无损热更新' },
  ]);

  const buildDraftFromSettings = () => {
    const draft = {};
    for (const m of getFallbackModules()) {
      draft[m.settingKey] = settings[m.settingKey] !== false;
    }
    return draft;
  };

  const closeWizardModal = () => {
    wizardHost?.remove();
    wizardHost = null;
    wizardDraft = null;
    wizardIsOnboarding = false;
    window.removeEventListener('keydown', onWizardKeyDown, true);
  };

  const onWizardKeyDown = ev => {
    if (ev.key === 'Escape' && wizardHost && !wizardIsOnboarding) {
      ev.preventDefault();
      closeWizardModal();
    }
  };

  const evaluateDraftConflicts = () => {
    const report = telemetry?.conflicts;
    const rawList = Array.isArray(report?.conflicts) ? report.conflicts : [];
    const draft = wizardDraft || buildDraftFromSettings();
    const list = rawList.map(c => {
      const modOn = draft[c.settingKey] !== false;
      return {
        ...c,
        moduleEnabled: modOn,
        active: Boolean(c.sourceEnabled) && modOn,
        avoided: Boolean(c.sourceEnabled) && !modOn,
      };
    });
    const byMod = {};
    for (const m of getFallbackModules()) byMod[m.id] = [];
    for (const c of list) {
      if (!byMod[c.moduleId]) byMod[c.moduleId] = [];
      byMod[c.moduleId].push(c);
    }
    const active = list.filter(c => c.active);
    const avoided = list.filter(c => c.avoided);
    const inactive = list.filter(c => !c.sourceEnabled);
    return {
      report,
      list,
      byMod,
      active,
      activeHigh: active.filter(c => c.severity === 'high'),
      avoided,
      inactive,
      plugins: Array.isArray(report?.plugins) ? report.plugins : [],
      scannedPlugins: report?.summary?.scannedPlugins ?? 0,
    };
  };

  const commitWizardSelection = ({ skipDefaults = false } = {}) => {
    const patch = skipDefaults ? {} : { ...(wizardDraft || buildDraftFromSettings()) };
    const rev = ++localRev;
    const prevZh = settings.autoChinese;
    settings = {
      ...settings,
      ...patch,
      onboardingCompleted: true,
      onboardingVersion: targetOnboardingVersion,
    };
    if (settings.autoChinese === false && prevZh !== false) restoreLocalization();
    else if (settings.autoChinese !== false) runLocalization(document.body);
    if (settings.geminiModelPicker === false && modelPopoverHost) closeModelPopover();
    applyWallpaperAndTheme();
    syncContextCapsule();
    syncDshSubagentPill();
    syncMonitorNav();
    syncSidebarDock(true);
    syncOfficePreviews();
    syncLiveThoughtChain();
    syncNoTunNoticeBanner();
    if (studioPopoverHost) { renderStudioContent(); repositionStudio(); }
    if (monitorOpen) renderMonitorOverlay(true);
    const wasOnboarding = wizardIsOnboarding;
    closeWizardModal();
    if (wasOnboarding) {
      invokeSidecar({ action: 'completeOnboarding', patch, clientRev: rev });
    } else {
      const enabledCount = getFallbackModules().filter(m => settings[m.settingKey] !== false).length;
      invokeSidecar({
        action: 'applyModules',
        patch,
        clientRev: rev,
        toast: `✓ 已更新 DIY 模块组合（当前启用 ${enabledCount}/${getFallbackModules().length} 项）`,
      });
    }
  };

  const triggerWizardConflictRescan = () => {
    if (wizardScanning) return;
    wizardScanning = true;
    renderWizardModal();
    const signals = probeLiveDomConflicts();
    invokeSidecarAsync({ action: 'scanConflicts', signals }, 8000)
      .then(rep => {
        if (rep && typeof rep === 'object') {
          telemetry = { ...(telemetry || {}), conflicts: rep };
        }
      })
      .catch(() => {})
      .finally(() => {
        wizardScanning = false;
        if (wizardHost) renderWizardModal();
      });
  };

  const renderWizardModal = () => {
    if (disposed || !wizardHost) return;
    const shadow = wizardHost.shadowRoot;
    const dark = isDarkTheme();
    const mods = getFallbackModules();
    if (!wizardDraft) wizardDraft = buildDraftFromSettings();
    const cInfo = evaluateDraftConflicts();
    const selectedCount = mods.filter(m => wizardDraft[m.settingKey] !== false).length;
    const curVer = telemetry?.update?.currentVersion ? `v${telemetry.update.currentVersion}` : '';

    const bgCard = dark
      ? 'linear-gradient(155deg, rgba(16,23,42,0.95), rgba(11,16,30,0.94))'
      : 'linear-gradient(155deg, rgba(255,255,255,0.97), rgba(243,247,255,0.96))';
    const subBg = dark ? 'rgba(255,255,255,0.045)' : 'rgba(15,23,42,0.038)';
    const borderCol = dark ? 'rgba(148,163,184,0.22)' : 'rgba(15,23,42,0.12)';
    const textMain = dark ? '#f8fafc' : '#0f172a';
    const textSub = dark ? '#cbd5e1' : '#334155';
    const textMuted = dark ? '#94a3b8' : '#64748b';

    const prevBodyScroll = shadow.getElementById('wzBody')?.scrollTop || 0;

    let bodyHtml = '';
    if (wizardStep === 1) {
      const scanBanner = cInfo.active.length > 0
        ? `<div class="scan-banner warn">
            <div class="sb-l">
              <span class="sb-ico">⚠️</span>
              <div>
                <div class="sb-t">实时冲突预检：扫描了 ${cInfo.scannedPlugins} 个已安装插件，发现 <b>${cInfo.active.length} 处活跃模块冲突</b></div>
                <div class="sb-s">冲突来源：${escHtml([...new Set(cInfo.active.map(x => x.sourceName))].join('、'))}。下一步将精准标出冲突模块，支持一键智能避让。</div>
              </div>
            </div>
            <button type="button" class="btn-sm warn" id="wzJumpConflict">查看报告 →</button>
          </div>`
        : `<div class="scan-banner ok">
            <div class="sb-l">
              <span class="sb-ico">✅</span>
              <div>
                <div class="sb-t">实时冲突预检完成：已扫描 ${cInfo.scannedPlugins} 个已安装插件，当前无活跃冲突</div>
                <div class="sb-s">${cInfo.inactive.length > 0 ? `检测到 ${cInfo.inactive.length} 处来自已停用插件的潜在重叠（当前安全），` : ''}你可以安心自由 DIY 需要的功能模块。</div>
              </div>
            </div>
            <button type="button" class="btn-sm" id="wzJumpConflict">冲突详情</button>
          </div>`;

      bodyHtml = `
        <div class="hero">
          <div class="hero-emblem">✦</div>
          <div class="hero-copy">
            <div class="hero-title">欢迎使用 AGY Beautify <span class="ver-chip">${escHtml(curVer || '模块化套件')}</span></div>
            <div class="hero-sub">专为 Google Antigravity 打造的模块化全能美化与效率增强插件</div>
          </div>
        </div>
        <div class="intro-box">
          <p>你好！感谢安装 <b>AGY Beautify</b>。它为你带来液态玻璃壁纸美化、全界面自动汉化、Gemini 星尘模型滑条、运行中实时思维链心跳、上下文自动压缩、Token 与美元费用监控台、侧边栏 Office 文档预览、文件右键定位与跨平台免 TUN 代理等 <b>${mods.length} 项实用能力</b>。</p>
          <p style="margin-top:7px;">如果你<b>已经安装了自己喜欢的美化、汉化或效率插件</b>，不用担心两个插件打架！下一步你可以像搭积木一样<b>自由勾选需要的模块</b>；被取消勾选的模块会彻底停止样式注入与事件监听，实现真正的零冲突和平共存。</p>
        </div>
        <div class="feat-grid">
          <div class="feat-card">
            <div class="feat-ico">🧩</div>
            <div class="feat-t">12 项功能完全独立</div>
            <div class="feat-d">美化、汉化、压缩、监控、思维链、右键定位、免 TUN 全部可单独开关</div>
          </div>
          <div class="feat-card">
            <div class="feat-ico">🛡️</div>
            <div class="feat-t">智能插件冲突检测</div>
            <div class="feat-d">自动扫描已安装插件与页面 DOM 注入，精准定位哪个模块与哪个插件冲突</div>
          </div>
          <div class="feat-card">
            <div class="feat-ico">✨</div>
            <div class="feat-t">零入侵 · 随时可改</div>
            <div class="feat-d">不改 app.asar，禁用即刻无痕还原，随时可通过侧边栏或底栏胶囊重新调整</div>
          </div>
        </div>
        ${scanBanner}
      `;
    } else if (wizardStep === 2) {
      const smartDisabledCount = new Set(cInfo.list.filter(c => c.sourceEnabled && (c.severity === 'high' || c.severity === 'medium')).map(c => c.settingKey)).size;
      const cardsHtml = mods.map(m => {
        const on = wizardDraft[m.settingKey] !== false;
        const mConflicts = cInfo.byMod[m.id] || [];
        const activeHit = mConflicts.find(c => c.sourceEnabled && on);
        const avoidedHit = mConflicts.find(c => c.sourceEnabled && !on);
        const inactiveHit = !activeHit && !avoidedHit ? mConflicts.find(c => !c.sourceEnabled) : null;
        let badgeHtml = '';
        if (activeHit) {
          badgeHtml = `<div class="mc-tag err" data-go-conflict="1" title="${escHtml(activeHit.reason)}">⚠ 与「${escHtml(activeHit.sourceName)}」冲突 · 点击查看</div>`;
        } else if (avoidedHit) {
          badgeHtml = `<div class="mc-tag ok" data-go-conflict="1">✓ 已取消勾选，安全避让「${escHtml(avoidedHit.sourceName)}」</div>`;
        } else if (inactiveHit) {
          badgeHtml = `<div class="mc-tag muted" data-go-conflict="1">ℹ 与已停用插件「${escHtml(inactiveHit.sourceName)}」重叠</div>`;
        }
        return `
          <label class="mod-card${on ? ' checked' : ''}${activeHit ? ' has-conflict' : ''}" data-mkey="${escHtml(m.settingKey)}">
            <div class="mc-top">
              <input type="checkbox" class="mc-chk" data-mkey="${escHtml(m.settingKey)}" ${on ? 'checked' : ''} />
              <span class="mc-ico">${m.icon}</span>
              <span class="mc-name">${escHtml(m.name)}</span>
              <span class="mc-cat">${escHtml(m.category)}</span>
            </div>
            <div class="mc-desc">${escHtml(m.desc)}</div>
            ${badgeHtml}
          </label>
        `;
      }).join('');

      bodyHtml = `
        <div class="diy-bar">
          <div class="diy-presets">
            <button type="button" class="pill-btn" data-prof="full">✨ 全能满血</button>
            <button type="button" class="pill-btn${smartDisabledCount > 0 ? ' smart' : ''}" data-prof="smart-avoid">🛡️ 智能防冲突${smartDisabledCount > 0 ? ` (避让${smartDisabledCount}项)` : ''}</button>
            <button type="button" class="pill-btn" data-prof="efficiency">⚡ 纯效率 (关美化)</button>
            <button type="button" class="pill-btn" data-prof="visual">🎨 纯美学轻享</button>
            <button type="button" class="pill-btn" data-prof="none">清空</button>
          </div>
          <div class="diy-count">已选 <b>${selectedCount}</b> / ${mods.length}</div>
        </div>
        <div class="mod-grid">${cardsHtml}</div>
      `;
    } else {
      // Step 3: Conflict Detection Report
      const hasAnyConflict = cInfo.list.length > 0;
      const conflictCardsHtml = !hasAnyConflict
        ? `<div class="empty-ok">
            <div style="font-size:26px;margin-bottom:6px;">🛡️</div>
            <div style="font-size:13.5px;font-weight:700;margin-bottom:4px;">未检测到任何插件冲突</div>
            <div style="font-size:11.5px;color:${textMuted};line-height:1.5;">已扫描 ${cInfo.scannedPlugins} 个已安装插件与当前页面 DOM 注入节点，全部模块均可安全共存。</div>
          </div>`
        : cInfo.list.map(c => {
            const sevLbl = c.severity === 'high' ? '高风险冲突' : c.severity === 'medium' ? '功能重叠' : '共存提示';
            const stateTag = c.active
              ? (c.isOrphanResidue
                ? `<span class="c-pill warn">🧹 窗口内存残留 · 可一键清理</span>`
                : `<span class="c-pill err">🔴 活跃冲突 · 建议处理</span>`)
              : c.avoided
                ? `<span class="c-pill ok">✓ 已禁用我方模块 (安全避让)</span>`
                : `<span class="c-pill muted">对方插件已停用 · 暂无冲突</span>`;
            const srcTag = c.sourceType === 'plugin'
              ? `<span class="c-src">${escHtml(c.sourceName)}${c.sourceVersion ? ` v${escHtml(c.sourceVersion)}` : ''} · ${c.sourceEnabled ? '已启用' : '已停用'}</span>`
              : `<span class="c-src">${escHtml(c.sourceName)}</span>`;
            const evHtml = (c.evidence || []).map(e => `<span class="ev-chip">${escHtml(e)}</span>`).join('');
            const cleanBtn = c.canCleanupResidue && c.cleanupTarget
              ? `<button type="button" class="btn-sm warn" data-cleanup-residue="${escHtml(c.cleanupTarget)}">🧹 一键清理残留</button>`
              : '';
            const actBtn = c.sourceEnabled
              ? (c.moduleEnabled
                ? `<button type="button" class="btn-sm err" data-toggle-mod="${escHtml(c.settingKey)}" data-val="0">禁用我方「${escHtml(c.moduleShortName || c.moduleName)}」</button>`
                : `<button type="button" class="btn-sm" data-toggle-mod="${escHtml(c.settingKey)}" data-val="1">恢复启用该模块</button>`)
              : '';
            return `
              <div class="cf-card${c.active ? ' active' : c.avoided ? ' avoided' : ''}">
                <div class="cf-head">
                  <div class="cf-pair">
                    <span class="cf-mod">${c.moduleIcon} ${escHtml(c.moduleName)}</span>
                    <span class="cf-vs">⚡</span>
                    ${srcTag}
                  </div>
                  <div class="cf-badges">
                    <span class="c-pill ${c.severity === 'high' ? 'err' : 'warn'}">${sevLbl}</span>
                    ${stateTag}
                  </div>
                </div>
                <div class="cf-reason">${escHtml(c.reason)}</div>
                <div class="cf-foot">
                  <div class="cf-ev">${evHtml}</div>
                  <div style="display:flex;gap:6px;flex-wrap:wrap;">${cleanBtn}${actBtn}</div>
                </div>
              </div>
            `;
          }).join('');

      const pluginRowsHtml = cInfo.plugins.length
        ? cInfo.plugins.map(p => `
            <div class="pl-row">
              <div class="pl-l">
                <span class="pl-dot ${p.enabled ? 'on' : 'off'}"></span>
                <b>${escHtml(p.displayName)}</b>
                ${p.version ? `<span class="pl-v">v${escHtml(p.version)}</span>` : ''}
                <span class="pl-st">${p.enabled ? '已启用' : '已停用'}</span>
                ${p.usesCdp ? '<span class="ev-chip">CDP 注入</span>' : ''}
              </div>
              <div class="pl-r">
                ${p.activeConflictCount > 0
                  ? `<span style="color:#f87171;font-weight:700;">${p.activeConflictCount} 项活跃冲突</span>`
                  : p.conflictCount > 0
                    ? `<span style="color:${textMuted};">${p.conflictCount} 项潜在重叠</span>`
                    : `<span style="color:${dark ? '#4ade80' : '#16a34a'};">✓ 无冲突</span>`}
              </div>
            </div>
          `).join('')
        : `<div style="font-size:11px;color:${textMuted};padding:6px 0;">未检测到其他第三方插件。</div>`;

      const offSt = cInfo.report?.officialStatus;
      const offTone = offSt?.status === 'dom-changed' ? 'err' : offSt?.status === 'updated' ? 'warn' : 'ok';
      const officialCardHtml = offSt ? `
        <div class="cf-card${offTone === 'err' ? ' active' : offTone === 'ok' ? ' avoided' : ''}" style="margin-bottom:10px;">
          <div class="cf-head">
            <div class="cf-pair">
              <span class="cf-mod">🏛️ Antigravity 官方版本状态</span>
              <span class="cf-src">${escHtml(offSt.installedVersion ? 'v' + offSt.installedVersion : '未知版本')}</span>
            </div>
            <div class="cf-badges">
              <span class="c-pill ${offTone}">${escHtml(offSt.label || '检测中')}</span>
            </div>
          </div>
          <div class="cf-reason">${escHtml(offSt.detail || '')}</div>
          <div class="cf-foot">
            <div class="cf-ev">
              <span class="ev-chip">插件已验证: v${escHtml(offSt.testedVersion || '44.9.1')}</span>
              <span class="ev-chip">${offSt.domHealth?.ok !== false ? '✓ 页面锚点正常' : '⚠ 页面锚点异常'}</span>
            </div>
            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
              <button type="button" class="btn-sm" id="wzSafeMode">🛡️ 一键安全模式 (全静音)</button>
              <button type="button" class="btn-sm err" id="wzUninstallBtn">🗑️ 一键卸载本插件</button>
            </div>
          </div>
        </div>
      ` : '';

      bodyHtml = `
        ${officialCardHtml}
        <div class="kpi-row">
          <div class="kpi"><div class="kpi-n">${cInfo.scannedPlugins}</div><div class="kpi-l">已扫描插件</div></div>
          <div class="kpi ${cInfo.active.length > 0 ? 'err' : 'ok'}"><div class="kpi-n">${cInfo.active.length}</div><div class="kpi-l">活跃冲突</div></div>
          <div class="kpi ok"><div class="kpi-n">${cInfo.avoided.length}</div><div class="kpi-l">已安全避让</div></div>
          <div class="kpi"><div class="kpi-n">${cInfo.inactive.length}</div><div class="kpi-l">已停用插件重叠</div></div>
        </div>
        <div class="cf-toolbar">
          <div class="cf-tb-txt">精准对照「本插件模块 ↔ 其他已安装插件 / DOM 注入 / 代理 DLL」，点击右侧即可一键避让</div>
          <div class="cf-tb-acts">
            <button type="button" class="btn-sm" id="wzRescan" ${wizardScanning ? 'disabled' : ''}>${wizardScanning ? '扫描中...' : '↻ 重新扫描'}</button>
            ${cInfo.active.length > 0 ? `<button type="button" class="btn-sm pri" id="wzAvoidAll">🛡️ 一键避让全部 (${cInfo.active.length})</button>` : ''}
          </div>
        </div>
        <div class="cf-list">${conflictCardsHtml}</div>
        <details class="pl-details">
          <summary>查看已扫描的全部插件明细 (${cInfo.plugins.length} 个)</summary>
          <div class="pl-list">${pluginRowsHtml}</div>
        </details>
      `;
    }

    let footLeft = '';
    let footRight = '';
    if (wizardStep === 1) {
      footLeft = `<button type="button" class="btn" id="wzSkip">${wizardIsOnboarding ? '跳过（使用默认全部功能）' : '关闭'}</button>`;
      footRight = `<button type="button" class="btn pri" id="wzNext1">下一步：DIY 选择模块 →</button>`;
    } else if (wizardStep === 2) {
      footLeft = `<button type="button" class="btn" id="wzPrev2">← 上一步</button>
        <button type="button" class="btn${cInfo.active.length > 0 ? ' warn-btn' : ''}" id="wzToStep3">🛡️ 冲突检测报告${cInfo.active.length > 0 ? ` (${cInfo.active.length})` : ''}</button>`;
      footRight = `<button type="button" class="btn pri" id="wzFinish">✓ 完成配置并立即生效 (${selectedCount}/${mods.length})</button>`;
    } else {
      footLeft = `<button type="button" class="btn" id="wzBack2">← 返回 DIY 模块选择</button>`;
      footRight = `<button type="button" class="btn pri" id="wzFinish">✓ 保存当前方案并生效 (${selectedCount}/${mods.length})</button>`;
    }

    shadow.innerHTML = `
      <style>
        * { box-sizing: border-box; }
        @keyframes wzFadeIn { from { opacity: 0; } to { opacity: 1; } }
        @keyframes wzPop { from { opacity: 0; transform: translateY(10px) scale(0.985); } to { opacity: 1; transform: translateY(0) scale(1); } }
        .backdrop {
          position: fixed; inset: 0;
          background: ${dark ? 'rgba(3, 7, 18, 0.62)' : 'rgba(15, 23, 42, 0.34)'};
          backdrop-filter: blur(10px);
          display: flex; align-items: center; justify-content: center;
          padding: 18px;
          animation: wzFadeIn 150ms ease;
        }
        .modal {
          width: min(780px, 100%);
          max-height: min(690px, calc(100vh - 36px));
          display: flex; flex-direction: column;
          border-radius: 20px; overflow: hidden;
          font-family: system-ui, -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif;
          color: ${textMain};
          background: ${bgCard};
          border: 1px solid ${dark ? 'rgba(148,163,184,0.28)' : 'rgba(15,23,42,0.14)'};
          box-shadow: ${dark
            ? '0 28px 80px rgba(0,0,0,0.68), inset 0 1px 0 rgba(255,255,255,0.15)'
            : '0 24px 64px rgba(15,23,42,0.22), inset 0 1px 0 rgba(255,255,255,0.95)'};
          animation: wzPop 200ms cubic-bezier(.16,1,.3,1);
        }
        .top-bar {
          display: flex; align-items: center; justify-content: space-between; gap: 10px;
          padding: 13px 18px;
          border-bottom: 1px solid ${borderCol};
          background: ${dark ? 'rgba(255,255,255,0.03)' : 'rgba(15,23,42,0.02)'};
          flex-shrink: 0;
        }
        .steps { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
        .step-tab {
          display: inline-flex; align-items: center; gap: 5px;
          border: 1px solid transparent; background: transparent; color: ${textMuted};
          padding: 5px 10px; border-radius: 999px; font-size: 11.5px; font-weight: 600;
          cursor: pointer; transition: all .14s ease;
        }
        .step-tab:hover { color: ${textMain}; background: ${subBg}; }
        .step-tab.on {
          color: #ffffff;
          background: linear-gradient(135deg, #2563eb, #7c3aed);
          box-shadow: 0 2px 10px rgba(79,70,229,0.32);
        }
        .step-badge {
          background: #ef4444; color: #fff; font-size: 10px; font-weight: 800;
          padding: 1px 5px; border-radius: 999px; line-height: 1.25;
        }
        .x-btn {
          border: 0; background: transparent; color: ${textMuted};
          width: 28px; height: 28px; border-radius: 8px; cursor: pointer;
          font-size: 15px; display: grid; place-items: center;
        }
        .x-btn:hover { background: ${subBg}; color: ${textMain}; }
        .body {
          flex: 1; min-height: 0; overflow-y: auto; padding: 16px 20px;
        }
        .body::-webkit-scrollbar { width: 6px; }
        .body::-webkit-scrollbar-thumb { background: ${dark ? 'rgba(148,163,184,0.28)' : 'rgba(15,23,42,0.18)'}; border-radius: 999px; }
        .hero { display: flex; align-items: center; gap: 14px; margin-bottom: 14px; }
        .hero-emblem {
          width: 50px; height: 50px; border-radius: 15px; flex-shrink: 0;
          background: linear-gradient(135deg, #2563eb, #7c3aed, #06b6d4);
          display: grid; place-items: center; color: #fff; font-size: 24px; font-weight: 700;
          box-shadow: 0 10px 26px rgba(79,70,229,0.42);
        }
        .hero-title { font-size: 18px; font-weight: 800; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
        .ver-chip {
          font-size: 11px; font-weight: 700; padding: 2px 8px; border-radius: 999px;
          background: rgba(56,189,248,0.16); color: ${dark ? '#7dd3fc' : '#0369a1'};
          border: 1px solid rgba(56,189,248,0.34);
        }
        .hero-sub { font-size: 12.5px; color: ${textMuted}; margin-top: 3px; }
        .intro-box {
          padding: 13px 15px; border-radius: 14px;
          background: ${subBg}; border: 1px solid ${borderCol};
          font-size: 12.5px; line-height: 1.65; color: ${textSub}; margin-bottom: 13px;
        }
        .intro-box p { margin: 0; }
        .intro-box b { color: ${textMain}; }
        .feat-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; margin-bottom: 13px; }
        .feat-card {
          padding: 11px 12px; border-radius: 13px;
          background: ${subBg}; border: 1px solid ${borderCol};
        }
        .feat-ico { font-size: 18px; margin-bottom: 5px; }
        .feat-t { font-size: 12px; font-weight: 700; color: ${textMain}; margin-bottom: 3px; }
        .feat-d { font-size: 11px; color: ${textMuted}; line-height: 1.45; }
        .scan-banner {
          display: flex; align-items: center; justify-content: space-between; gap: 10px;
          padding: 11px 13px; border-radius: 13px; border: 1px solid;
        }
        .scan-banner.ok {
          background: ${dark ? 'rgba(16,185,129,0.12)' : 'rgba(16,185,129,0.09)'};
          border-color: ${dark ? 'rgba(52,211,153,0.38)' : 'rgba(5,150,105,0.30)'};
        }
        .scan-banner.warn {
          background: ${dark ? 'rgba(245,158,11,0.13)' : 'rgba(245,158,11,0.10)'};
          border-color: ${dark ? 'rgba(251,191,36,0.46)' : 'rgba(217,119,6,0.36)'};
        }
        .sb-l { display: flex; align-items: flex-start; gap: 9px; min-width: 0; }
        .sb-ico { font-size: 16px; flex-shrink: 0; margin-top: 1px; }
        .sb-t { font-size: 12px; font-weight: 700; color: ${textMain}; }
        .sb-s { font-size: 11px; color: ${textSub}; margin-top: 2px; line-height: 1.45; }
        .diy-bar {
          display: flex; align-items: center; justify-content: space-between; gap: 8px;
          flex-wrap: wrap; margin-bottom: 11px;
        }
        .diy-presets { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
        .diy-count { font-size: 11.5px; color: ${textMuted}; white-space: nowrap; }
        .diy-count b { color: ${dark ? '#7dd3fc' : '#2563eb'}; }
        .pill-btn {
          border: 1px solid ${borderCol}; background: ${subBg}; color: ${textSub};
          border-radius: 999px; padding: 5px 10px; font-size: 11px; font-weight: 600;
          cursor: pointer; transition: all .14s ease;
        }
        .pill-btn:hover { color: ${textMain}; border-color: rgba(99,102,241,0.55); }
        .pill-btn.smart {
          background: ${dark ? 'rgba(245,158,11,0.18)' : 'rgba(245,158,11,0.13)'};
          border-color: ${dark ? 'rgba(251,191,36,0.52)' : 'rgba(217,119,6,0.4)'};
          color: ${dark ? '#fde68a' : '#92400e'};
        }
        .mod-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 9px; }
        .mod-card {
          display: flex; flex-direction: column; gap: 5px;
          padding: 10px 12px; border-radius: 13px; cursor: pointer;
          border: 1.5px solid ${borderCol}; background: ${subBg};
          transition: all .14s ease; user-select: none;
        }
        .mod-card:hover { border-color: rgba(99,102,241,0.5); }
        .mod-card.checked {
          border-color: ${dark ? 'rgba(99,102,241,0.68)' : 'rgba(79,70,229,0.55)'};
          background: ${dark ? 'linear-gradient(145deg, rgba(37,99,235,0.15), rgba(124,58,237,0.13))' : 'linear-gradient(145deg, rgba(37,99,235,0.08), rgba(124,58,237,0.07))'};
        }
        .mod-card.has-conflict {
          border-color: ${dark ? 'rgba(248,113,113,0.72)' : 'rgba(220,38,38,0.55)'};
          background: ${dark ? 'rgba(239,68,68,0.12)' : 'rgba(239,68,68,0.06)'};
        }
        .mc-top { display: flex; align-items: center; gap: 7px; }
        .mc-chk { width: 15px; height: 15px; accent-color: #6366f1; margin: 0; cursor: pointer; flex-shrink: 0; }
        .mc-ico { font-size: 14px; flex-shrink: 0; }
        .mc-name { font-size: 12px; font-weight: 700; color: ${textMain}; flex: 1; min-width: 0; }
        .mc-cat {
          font-size: 9.5px; font-weight: 600; padding: 1.5px 6px; border-radius: 999px;
          background: ${dark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.06)'};
          color: ${textMuted}; flex-shrink: 0;
        }
        .mc-desc { font-size: 11px; color: ${textMuted}; line-height: 1.42; padding-left: 22px; }
        .mc-tag {
          margin-left: 22px; margin-top: 2px; font-size: 10.5px; font-weight: 600;
          padding: 3px 8px; border-radius: 7px; align-self: flex-start; cursor: pointer;
        }
        .mc-tag.err { background: rgba(239,68,68,0.2); color: ${dark ? '#fca5a5' : '#b91c1c'}; border: 1px solid rgba(248,113,113,0.42); }
        .mc-tag.ok { background: rgba(16,185,129,0.16); color: ${dark ? '#6ee7b7' : '#047857'}; border: 1px solid rgba(52,211,153,0.36); }
        .mc-tag.muted { background: ${dark ? 'rgba(148,163,184,0.12)' : 'rgba(15,23,42,0.06)'}; color: ${textMuted}; }
        .kpi-row { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin-bottom: 11px; }
        .kpi {
          padding: 9px 11px; border-radius: 12px; text-align: center;
          background: ${subBg}; border: 1px solid ${borderCol};
        }
        .kpi.err { border-color: rgba(248,113,113,0.45); background: rgba(239,68,68,0.11); }
        .kpi.ok { border-color: rgba(52,211,153,0.38); background: rgba(16,185,129,0.09); }
        .kpi-n { font-size: 19px; font-weight: 800; font-variant-numeric: tabular-nums; }
        .kpi.err .kpi-n { color: ${dark ? '#fca5a5' : '#dc2626'}; }
        .kpi.ok .kpi-n { color: ${dark ? '#4ade80' : '#16a34a'}; }
        .kpi-l { font-size: 10.5px; color: ${textMuted}; margin-top: 1px; }
        .cf-toolbar {
          display: flex; align-items: center; justify-content: space-between; gap: 10px;
          flex-wrap: wrap; margin-bottom: 10px;
        }
        .cf-tb-txt { font-size: 11.5px; color: ${textMuted}; }
        .cf-tb-acts { display: flex; align-items: center; gap: 6px; }
        .cf-list { display: flex; flex-direction: column; gap: 9px; }
        .cf-card {
          padding: 11px 13px; border-radius: 13px;
          background: ${subBg}; border: 1px solid ${borderCol};
        }
        .cf-card.active {
          border-color: rgba(248,113,113,0.52);
          background: ${dark ? 'rgba(239,68,68,0.09)' : 'rgba(239,68,68,0.05)'};
        }
        .cf-card.avoided {
          border-color: rgba(52,211,153,0.42);
          background: ${dark ? 'rgba(16,185,129,0.08)' : 'rgba(16,185,129,0.05)'};
        }
        .cf-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; margin-bottom: 6px; }
        .cf-pair { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; font-size: 12px; font-weight: 700; }
        .cf-vs { color: #f59e0b; font-size: 12px; }
        .cf-src {
          font-size: 11.5px; padding: 2px 8px; border-radius: 7px;
          background: ${dark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.07)'};
          color: ${textMain};
        }
        .cf-badges { display: flex; align-items: center; gap: 5px; flex-wrap: wrap; }
        .c-pill { font-size: 10px; font-weight: 700; padding: 2px 7px; border-radius: 999px; }
        .c-pill.err { background: rgba(239,68,68,0.2); color: ${dark ? '#fca5a5' : '#b91c1c'}; }
        .c-pill.warn { background: rgba(245,158,11,0.2); color: ${dark ? '#fcd34d' : '#b45309'}; }
        .c-pill.ok { background: rgba(16,185,129,0.2); color: ${dark ? '#6ee7b7' : '#047857'}; }
        .c-pill.muted { background: ${dark ? 'rgba(148,163,184,0.14)' : 'rgba(15,23,42,0.07)'}; color: ${textMuted}; }
        .cf-reason { font-size: 11.5px; color: ${textSub}; line-height: 1.5; margin-bottom: 8px; }
        .cf-foot { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
        .cf-ev { display: flex; align-items: center; gap: 5px; flex-wrap: wrap; }
        .ev-chip {
          font-size: 10px; padding: 2px 6px; border-radius: 6px;
          background: ${dark ? 'rgba(15,23,42,0.6)' : 'rgba(15,23,42,0.06)'};
          border: 1px solid ${borderCol}; color: ${textMuted};
          font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        }
        .empty-ok {
          padding: 24px 16px; text-align: center; border-radius: 14px;
          background: ${dark ? 'rgba(16,185,129,0.09)' : 'rgba(16,185,129,0.06)'};
          border: 1px solid rgba(52,211,153,0.32);
        }
        .pl-details { margin-top: 12px; border-top: 1px solid ${borderCol}; padding-top: 10px; }
        .pl-details summary { cursor: pointer; font-size: 11.5px; font-weight: 600; color: ${textSub}; }
        .pl-list { margin-top: 8px; display: flex; flex-direction: column; gap: 5px; }
        .pl-row {
          display: flex; align-items: center; justify-content: space-between; gap: 8px;
          padding: 6px 9px; border-radius: 9px; background: ${subBg}; font-size: 11px;
        }
        .pl-l { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
        .pl-dot { width: 7px; height: 7px; border-radius: 50%; flex-shrink: 0; }
        .pl-dot.on { background: #22c55e; }
        .pl-dot.off { background: #64748b; }
        .pl-v { color: ${textMuted}; font-size: 10.5px; }
        .pl-st { font-size: 10px; color: ${textMuted}; }
        .foot-bar {
          display: flex; align-items: center; justify-content: space-between; gap: 10px;
          padding: 12px 18px; border-top: 1px solid ${borderCol};
          background: ${dark ? 'rgba(255,255,255,0.025)' : 'rgba(15,23,42,0.02)'};
          flex-shrink: 0; flex-wrap: wrap;
        }
        .foot-grp { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
        .btn {
          border: 1px solid ${borderCol}; background: ${subBg}; color: ${textMain};
          border-radius: 10px; padding: 8px 14px; font-size: 12px; font-weight: 600;
          cursor: pointer; transition: all .14s ease;
        }
        .btn:hover { border-color: rgba(99,102,241,0.55); filter: brightness(1.06); }
        .btn.pri {
          border-color: transparent; color: #ffffff;
          background: linear-gradient(135deg, #2563eb, #7c3aed);
          box-shadow: 0 4px 16px rgba(79,70,229,0.36);
        }
        .btn.warn-btn {
          border-color: rgba(248,113,113,0.45);
          background: rgba(239,68,68,0.14);
          color: ${dark ? '#fca5a5' : '#b91c1c'};
        }
        .btn-sm {
          border: 1px solid ${borderCol}; background: ${subBg}; color: ${textMain};
          border-radius: 8px; padding: 5px 10px; font-size: 11px; font-weight: 600;
          cursor: pointer; white-space: nowrap;
        }
        .btn-sm:hover { border-color: rgba(99,102,241,0.55); }
        .btn-sm.pri { border-color: transparent; color: #fff; background: linear-gradient(135deg, #2563eb, #7c3aed); }
        .btn-sm.warn { border-color: rgba(251,191,36,0.5); color: ${dark ? '#fde68a' : '#92400e'}; background: rgba(245,158,11,0.16); }
        .btn-sm.err { border-color: rgba(248,113,113,0.5); color: ${dark ? '#fecaca' : '#b91c1c'}; background: rgba(239,68,68,0.18); }
        @media (max-width: 640px) {
          .feat-grid { grid-template-columns: 1fr; }
          .mod-grid { grid-template-columns: 1fr; }
          .kpi-row { grid-template-columns: 1fr 1fr; }
        }
      </style>
      <div class="backdrop" id="wzBackdrop">
        <div class="modal" role="dialog" aria-modal="true" aria-label="AGY Beautify 模块 DIY 与冲突检测">
          <div class="top-bar">
            <div class="steps">
              <button type="button" class="step-tab${wizardStep === 1 ? ' on' : ''}" data-step="1">① 欢迎介绍</button>
              <button type="button" class="step-tab${wizardStep === 2 ? ' on' : ''}" data-step="2">② DIY 模块 (${selectedCount}/${mods.length})</button>
              <button type="button" class="step-tab${wizardStep === 3 ? ' on' : ''}" data-step="3">③ 冲突检测${cInfo.active.length > 0 ? `<span class="step-badge">${cInfo.active.length}</span>` : ''}</button>
            </div>
            <div style="display:flex;align-items:center;gap:6px;">
              <button type="button" class="btn-sm" id="wzLangToggle" data-i18n-skip="1">${isEnUi() ? '中文' : 'EN'}</button>
              <button type="button" class="x-btn" id="wzClose" title="关闭窗口">✕</button>
            </div>
          </div>
          <div class="body" id="wzBody">${bodyHtml}</div>
          <div class="foot-bar">
            <div class="foot-grp">${footLeft}</div>
            <div class="foot-grp">${footRight}</div>
          </div>
        </div>
      </div>
    `;

    const bodyEl = shadow.getElementById('wzBody');
    if (bodyEl && prevBodyScroll) bodyEl.scrollTop = prevBodyScroll;

    // Step header tabs
    for (const tab of shadow.querySelectorAll('.step-tab[data-step]')) {
      tab.onclick = () => {
        wizardStep = Number(tab.dataset.step) || 1;
        renderWizardModal();
      };
    }

    shadow.getElementById('wzClose')?.addEventListener('click', () => {
      if (wizardIsOnboarding) commitWizardSelection({ skipDefaults: true });
      else closeWizardModal();
    });
    shadow.getElementById('wzBackdrop')?.addEventListener('click', ev => {
      if (ev.target?.id === 'wzBackdrop' && !wizardIsOnboarding) closeWizardModal();
    });

    // Step 1 bindings
    shadow.getElementById('wzSkip')?.addEventListener('click', () => {
      if (wizardIsOnboarding) commitWizardSelection({ skipDefaults: true });
      else closeWizardModal();
    });
    shadow.getElementById('wzNext1')?.addEventListener('click', () => {
      wizardStep = 2;
      renderWizardModal();
    });
    shadow.getElementById('wzJumpConflict')?.addEventListener('click', () => {
      wizardStep = 3;
      renderWizardModal();
    });

    // Step 2 bindings
    for (const chk of shadow.querySelectorAll('.mc-chk[data-mkey]')) {
      chk.onchange = () => {
        wizardDraft[chk.dataset.mkey] = chk.checked;
        renderWizardModal();
      };
    }
    for (const tag of shadow.querySelectorAll('[data-go-conflict="1"]')) {
      tag.onclick = ev => {
        ev.preventDefault();
        ev.stopPropagation();
        wizardStep = 3;
        renderWizardModal();
      };
    }
    for (const pb of shadow.querySelectorAll('.pill-btn[data-prof]')) {
      pb.onclick = () => {
        const pid = pb.dataset.prof;
        if (pid === 'none') {
          for (const m of mods) wizardDraft[m.settingKey] = false;
        } else if (pid === 'smart-avoid') {
          for (const m of mods) wizardDraft[m.settingKey] = true;
          for (const c of cInfo.list) {
            if (c.sourceEnabled && (c.severity === 'high' || c.severity === 'medium')) {
              wizardDraft[c.settingKey] = false;
            }
          }
          showToast('已自动取消与当前已启用插件冲突的模块');
        } else {
          const found = moduleProfiles.find(p => p.id === pid);
          if (found?.patch) {
            wizardDraft = { ...wizardDraft, ...found.patch };
          } else if (pid === 'full') {
            for (const m of mods) wizardDraft[m.settingKey] = true;
          } else if (pid === 'efficiency') {
            for (const m of mods) wizardDraft[m.settingKey] = m.id !== 'appearance';
          } else if (pid === 'visual') {
            for (const m of mods) wizardDraft[m.settingKey] = ['appearance', 'chinese', 'modelPicker', 'contextCapsule', 'autoUpdate'].includes(m.id);
          }
        }
        renderWizardModal();
      };
    }
    shadow.getElementById('wzPrev2')?.addEventListener('click', () => { wizardStep = 1; renderWizardModal(); });
    shadow.getElementById('wzToStep3')?.addEventListener('click', () => { wizardStep = 3; renderWizardModal(); });

    // Step 3 bindings
    shadow.getElementById('wzBack2')?.addEventListener('click', () => { wizardStep = 2; renderWizardModal(); });
    shadow.getElementById('wzRescan')?.addEventListener('click', () => triggerWizardConflictRescan());
    shadow.getElementById('wzSafeMode')?.addEventListener('click', () => {
      for (const m of mods) wizardDraft[m.settingKey] = false;
      commitWizardSelection({ skipDefaults: false });
      showToast('🛡️ 已进入安全模式（全部 12 项模块已关闭），Antigravity 已恢复原生外观');
    });
    const uninstBtn = shadow.getElementById('wzUninstallBtn');
    if (uninstBtn) {
      let armedUninstall = false;
      uninstBtn.onclick = () => {
        if (!armedUninstall) {
          armedUninstall = true;
          uninstBtn.textContent = '⚠ 再次点击确认彻底卸载 (还原快捷方式)';
          showToast('将自动还原官方快捷方式/环境变量并删除 AGY Beautify 插件目录（保留个人壁纸），再次点击确认');
          return;
        }
        uninstBtn.disabled = true;
        uninstBtn.textContent = '正在安全卸载...';
        invokeSidecar({ action: 'uninstallPlugin', removeUserData: false });
      };
    }
    shadow.getElementById('wzAvoidAll')?.addEventListener('click', () => {
      let n = 0;
      for (const c of cInfo.active) {
        if (wizardDraft[c.settingKey] !== false) {
          wizardDraft[c.settingKey] = false;
          n++;
        }
      }
      if (n > 0) showToast(`已勾选避让 ${n} 项冲突模块，点击右下角「保存」即生效`);
      renderWizardModal();
    });
    for (const btn of shadow.querySelectorAll('[data-cleanup-residue]')) {
      btn.onclick = () => {
        const target = btn.dataset.cleanupResidue || 'all';
        btn.disabled = true;
        btn.textContent = '正在清理...';
        invokeSidecar({ action: 'cleanupOrphanResidue', target }, res => {
          if (res?.conflicts) {
            telemetry = { ...(telemetry || {}), conflicts: res.conflicts };
          }
          renderWizardModal();
        });
      };
    }
    for (const btn of shadow.querySelectorAll('[data-toggle-mod]')) {
      btn.onclick = () => {
        const key = btn.dataset.toggleMod;
        const val = btn.dataset.val === '1';
        wizardDraft[key] = val;
        renderWizardModal();
      };
    }

    shadow.getElementById('wzLangToggle')?.addEventListener('click', () => {
      const rev = ++localRev;
      const nextLang = isEnUi() ? 'zh-CN' : 'en';
      settings = { ...settings, uiLanguage: nextLang };
      refreshAllOwnUiForLanguage();
      invokeSidecar({ action: 'updateSettings', patch: { uiLanguage: nextLang }, clientRev: rev });
    });

    // Finish / Save button
    shadow.getElementById('wzFinish')?.addEventListener('click', () => commitWizardSelection({ skipDefaults: false }));
    localizeOwnRoot(shadow);
  };

  const openWizardModal = (step = 1, opts = {}) => {
    if (disposed) return false;
    wizardStep = step === 2 || step === 3 ? step : 1;
    wizardIsOnboarding = Boolean(opts.isOnboarding);
    wizardDraft = buildDraftFromSettings();
    if (!wizardHost || !wizardHost.isConnected) {
      wizardHost = document.createElement('div');
      wizardHost.id = 'agy-beautify-wizard-host';
      wizardHost.style.cssText = 'position:fixed;inset:0;z-index:2147483646;';
      wizardHost.attachShadow({ mode: 'open' });
      document.documentElement.appendChild(wizardHost);
      window.addEventListener('keydown', onWizardKeyDown, true);
    }
    renderWizardModal();
    if (!liveDomProbeSent || wizardStep === 3) {
      liveDomProbeSent = true;
      triggerWizardConflictRescan();
    }
    return true;
  };

  const maybeAutoOpenOnboarding = () => {
    if (disposed || wizardAutoTriggered) return;
    if (settings.onboardingCompleted && (settings.onboardingVersion || 0) >= targetOnboardingVersion) return;
    wizardAutoTriggered = true;
    clearTimeout(wizardOpenTimer);
    wizardOpenTimer = setTimeout(() => {
      if (disposed) return;
      if (settings.onboardingCompleted && (settings.onboardingVersion || 0) >= targetOnboardingVersion) return;
      openWizardModal(1, { isOnboarding: true });
    }, 650);
  };

  // Report live DOM probe once after startup so background conflict badge stays accurate
  setTimeout(() => {
    if (disposed || liveDomProbeSent) return;
    liveDomProbeSent = true;
    invokeSidecar({ action: 'reportLiveDomSignals', signals: probeLiveDomConflicts() });
  }, 1800);

  const safeSync = fn => {
    try { fn(); } catch {}
  };

  const syncTimer = setInterval(() => {
    if (disposed || isFreshHold()) return;
    if (settings.autoChinese !== false) safeSync(() => runLocalization(document.body));
    safeSync(syncContextCapsule);
    safeSync(syncDshSubagentPill);
    safeSync(syncMonitorNav);
    safeSync(syncSidebarDock);
    safeSync(syncOfficePreviews);
    safeSync(syncLiveThoughtChain);
    safeSync(checkImApprovalTick);
    safeSync(pollOfficePreviewChanges);
    safeSync(() => syncTitleBarOverlay(false));
    if (settings.appearanceEnabled !== false && settings.wallpaperId && settings.wallpaperId !== 'none' && wallpaperDataUri && (!wpLayer || !wpLayer.isConnected)) {
      safeSync(applyWallpaperAndTheme);
    }
  }, 1500);

  if (!isFreshHold()) {
    if (settings.autoChinese !== false) runLocalization(document.body);
    applyWallpaperAndTheme();
    syncMonitorNav();
    syncSidebarDock();
    syncOfficePreviews();
    syncLiveThoughtChain();
  }
  maybeAutoOpenOnboarding();

  const refreshAllOwnUiForLanguage = () => {
    lastCapsuleSig = '';
    lastDockSig = '';
    monitorRenderSig = '';
    thoughtSig = '';
    lastDshPillSig = '';
    lastDshDrawerBodySig = '';
    noTunNoticeSig = '';
    syncMonitorNav();
    syncContextCapsule();
    syncDshSubagentPill();
    syncSidebarDock(true);
    syncLiveThoughtChain();
    syncNoTunNoticeBanner();
    for (const rec of officeMounts.values()) {
      if (rec?.host?.shadowRoot) localizeOwnRoot(rec.host.shadowRoot);
    }
    if (dshDrawerHost?.shadowRoot) {
      updateDshDrawerDynamicBody();
      localizeOwnRoot(dshDrawerHost.shadowRoot);
    }
    if (studioPopoverHost) { renderStudioContent(); repositionStudio(); }
    if (monitorOpen) renderMonitorOverlay(true);
    if (wizardHost) renderWizardModal();
  };

  const api = {
    owner,
    hash,
    resolveFileFromTarget,
    probeLiveDom: probeLiveDomConflicts,
    cleanupOrphanedResidue,
    openWizard(step = 1) { return openWizardModal(Number(step) || 1, { isOnboarding: false }); },
    readConversationId() {
      const view = document.querySelector('[data-testid="conversation-view"][data-cascade-id]');
      const id = view?.getAttribute('data-cascade-id') || location.pathname.match(/\/c\/([0-9a-f-]{36})/i)?.[1] || '';
      return /^[0-9a-f-]{36}$/i.test(id) ? id : '';
    },
    updateSettings(next, meta) {
      if (!next || typeof next !== 'object') return false;
      const fromSidecar = meta && typeof meta.sidecarRev === 'number' && meta.sidecarRev > lastSidecarRev;
      if (fromSidecar) {
        lastSidecarRev = meta.sidecarRev;
      } else if (meta && typeof meta.ackClientRev === 'number' && meta.ackClientRev < localRev) {
        // Ignore stale in-flight tick snapshot from before newer local Quick Studio clicks/drags
        return false;
      }
      if ((studioDragging || dockDragging) && !fromSidecar) return false;
      const prevZh = settings.autoChinese;
      const prevUiLang = getUiLang();
      const prevAutoCompact = settings.autoCompactEnabled;
      settings = { ...settings, ...next };
      if (settings.autoCompactEnabled && !prevAutoCompact) {
        lastCompactByConv.clear();
      }
      if ('wallpaperId' in next) {
        if (!next.wallpaperId || next.wallpaperId === 'none') {
          wallpaperDataUri = '';
        } else if (wpUriCache.has(next.wallpaperId)) {
          wallpaperDataUri = wpUriCache.get(next.wallpaperId);
        }
      }
      if (settings.autoChinese === false && prevZh !== false) restoreLocalization();
      else if (settings.autoChinese !== false) runLocalization(document.body);
      if (settings.geminiModelPicker === false && modelPopoverHost) closeModelPopover();
      applyWallpaperAndTheme();
      if (getUiLang() !== prevUiLang) {
        refreshAllOwnUiForLanguage();
      } else {
        syncContextCapsule();
        syncDshSubagentPill();
        syncMonitorNav();
        syncSidebarDock();
        syncOfficePreviews();
        syncLiveThoughtChain();
        syncNoTunNoticeBanner();
        if (studioPopoverHost) { renderStudioContent(); repositionStudio(); }
        if (monitorOpen) renderMonitorOverlay();
      }
      if (wizardHost && fromSidecar) {
        wizardDraft = buildDraftFromSettings();
        renderWizardModal();
      }
      return true;
    },
    setCatalogs(wps, presets, modMeta) {
      if (Array.isArray(wps)) {
        wallpaperCatalog = wps;
        for (const w of wps) {
          if (w?.id && w?.dataUri) wpUriCache.set(w.id, w.dataUri);
        }
      }
      if (Array.isArray(presets)) presetsCatalog = presets;
      if (modMeta && typeof modMeta === 'object') {
        if (Array.isArray(modMeta.modules)) modulesCatalog = modMeta.modules;
        if (Array.isArray(modMeta.profiles)) moduleProfiles = modMeta.profiles;
        if (Number.isFinite(Number(modMeta.onboardingVersion))) {
          targetOnboardingVersion = Number(modMeta.onboardingVersion);
        }
        maybeAutoOpenOnboarding();
        if (wizardHost) renderWizardModal();
      }
      if (studioPopoverHost && !studioDragging) { renderStudioContent(); repositionStudio(); }
      return true;
    },
    setWallpaperDataUri(dataUri, wpId) {
      const uri = typeof dataUri === 'string' ? dataUri : '';
      const targetId = wpId || settings.wallpaperId;
      if (targetId && uri) wpUriCache.set(targetId, uri);
      if (wpId && wpId !== settings.wallpaperId) return false;
      wallpaperDataUri = uri;
      if (!isFreshHold()) applyWallpaperAndTheme();
      return true;
    },
    updateTelemetry(next) {
      const prevCfAt = telemetry?.conflicts?.scannedAt || 0;
      const nextCfAt = next?.conflicts?.scannedAt || 0;
      const prevCfSig = JSON.stringify(telemetry?.conflicts?.summary || null);
      const nextCfSig = JSON.stringify(next?.conflicts?.summary || null);
      telemetry = next;
      if (!isFreshHold()) {
        safeSync(syncContextCapsule);
        safeSync(syncDshSubagentPill);
        safeSync(updateMonitorNavVisual);
        safeSync(syncSidebarDock);
        safeSync(syncLiveThoughtChain);
        safeSync(syncNoTunNoticeBanner);
        if (studioPopoverHost) safeSync(updateStudioTelemetryInPlace);
        if (monitorOpen) safeSync(renderMonitorOverlay);
      }
      if (wizardHost && !wizardScanning && (prevCfAt !== nextCfAt || prevCfSig !== nextCfSig)) {
        renderWizardModal();
      }
      return true;
    },
    triggerCompact: opts => triggerCompactContext(opts),
    remoteSendPrompt: (text, opts) => remoteSendPrompt(text, opts),
    remoteSwitchConversation: cid => remoteSwitchConversation(cid),
    remoteNewConversation: initialPrompt => remoteNewConversation(initialPrompt),
    remoteTriggerAction: kind => remoteTriggerAction(kind),
    readRemoteSnapshot: () => readRemoteSnapshot(),
    resolveInvoke(replyId, data) {
      const fn = pendingInvokes.get(replyId);
      if (!fn) return false;
      pendingInvokes.delete(replyId);
      fn(data);
      return true;
    },
    notify(msg, isError) { showToast(msg, !!isError); },
    dispose() {
      if (disposed) return;
      disposed = true;
      clearInterval(syncTimer);
      clearInterval(compactWatchTimer);
      clearTimeout(autoCompactTimer);
      clearTimeout(imDoneTimer);
      clearTimeout(toastTimer);
      clearTimeout(wizardOpenTimer);
      if (i18nRaf) cancelAnimationFrame(i18nRaf);
      i18nObserver.disconnect();
      restoreLocalization();
      closeModelPopover();
      closeStudioPopover();
      closeDshDrawer();
      closeMonitorOverlay();
      closeRevealMenu();
      closeWizardModal();
      detachPopoverResizeObserver();
      disposeOfficePreviews();
      disposeThoughtStream();
      pendingInvokes.clear();
      monitorNavBtn?.remove();
      sidebarDockHost?.remove();
      sidebarDockHost = null;
      capsuleHost?.remove();
      dshPillHost?.remove();
      dshPillHost = null;
      toastHost?.remove();
      noTunNoticeHost?.remove();
      noTunNoticeHost = null;
      wpLayer?.remove();
      wpStyle?.remove();
      clearThemeFontLinks();
      utilStyle?.remove();
      utilStyle = null;
      document.documentElement.removeAttribute('data-agy-beautify-popover-open');
      document.documentElement.removeAttribute('data-agy-monitor-open');
      restoreNativeThemeClasses();
      restoreNativeTitleBarOverlay();
      window.removeEventListener('resize', onWindowResize);
      window.removeEventListener('click', onSidebarOtherClick, true);
      window.removeEventListener('pointerdown', onModelTriggerPointerDown, true);
      window.removeEventListener('mousedown', onModelTriggerMouseGuard, true);
      window.removeEventListener('mouseup', onModelTriggerMouseGuard, true);
      window.removeEventListener('click', onModelTriggerClick, true);
      window.removeEventListener('keydown', onModelTriggerKeyDown, true);
      window.removeEventListener('contextmenu', onContextMenu, true);
      if (globalThis.__agyBeautifyRuntime === api) delete globalThis.__agyBeautifyRuntime;
    },
  };

  globalThis.__agyBeautifyRuntime = api;
  return true;
}

function buildRuntimeBundle(owner, initialSettings) {
  const fnSrc = pageInstallBeautifyRuntime.toString();
  const qHelperSrc = inspectQueuedItemIsCompact.toString();
  const guardHelperSrc = evaluateAutoCompactGuard.toString();
  const styleHelperSrc = isForeignThemeStyle.toString();
  const popoverLayoutHelperSrc = computeChatPopoverLayout.toString();
  const resolveLangSrc = resolveUiLanguage.toString();
  const translateUiSrc = translatePluginUiText.toString();
  const applyDomLangSrc = applyPluginDomLanguage.toString();
  const dictSrc = JSON.stringify(ZH_EXACT) + JSON.stringify(ZH_PATTERNS) + JSON.stringify(ZH_ATTR_PATTERNS) + JSON.stringify(UI_EN_EXACT) + JSON.stringify(UI_EN_PATTERNS);
  const hash = createHash('sha256').update(fnSrc + qHelperSrc + guardHelperSrc + styleHelperSrc + popoverLayoutHelperSrc + resolveLangSrc + translateUiSrc + applyDomLangSrc + dictSrc).digest('hex').slice(0, 16);
  const code = `(${fnSrc})(${Number(owner)},${JSON.stringify(hash)},${JSON.stringify(BINDING_NAME)},${JSON.stringify(ZH_EXACT)},${JSON.stringify(ZH_PATTERNS)},${JSON.stringify(ZH_ATTR_PATTERNS)},${JSON.stringify(initialSettings)},(${qHelperSrc}),(${guardHelperSrc}),(${styleHelperSrc}),(${popoverLayoutHelperSrc}),${JSON.stringify(UI_EN_EXACT)},${JSON.stringify(UI_EN_PATTERNS)},(${resolveLangSrc}),(${translateUiSrc}),(${applyDomLangSrc}))`;
  return { code, hash };
}

export function startBeautifyInjector({
  productRoots = [],
  portCacheFile = join(homedir(), '.gemini', 'config', 'agy-beautify', 'cdp-port-cache.json'),
  discoverHostPorts = discoverHostAntigravityCdpPorts,
  getSettings,
  getSettingsMeta,
  getWallpaperDataUri,
  getWallpaperCatalog,
  getPresets,
  getModulesMeta,
  isFreshInstall,
  getTelemetry,
  onInvoke,
  onStatus,
} = {}) {
  const owner = INSTANCE_TS;
  ensureLoopbackNoProxy();
  const sockets = new Map();
  const composerOrigin = createComposerOriginResolver(productRoots);
  let cachedPages = [];
  let lastListAt = 0;
  let lastErr = '';
  let cdpState = 'unknown';
  let stopped = false;
  let busy = false;
  let tickQueued = false;
  let lastWorkingPort = '';
  let lastWrittenCachedPort = '';
  let lastProcessScanAt = 0;
  let processScanPorts = [];

  const readPersistedPort = () => {
    if (!portCacheFile) return '';
    try {
      const obj = JSON.parse(readFileSync(portCacheFile, 'utf8'));
      const p = String(obj?.port || '').trim();
      return /^\d{1,5}$/.test(p) ? p : '';
    } catch {
      return '';
    }
  };

  const writePersistedPort = port => {
    const p = String(port || '').trim();
    if (!portCacheFile || !p || p === lastWrittenCachedPort) return;
    try {
      mkdirSync(dirname(portCacheFile), { recursive: true });
      writeFileSync(portCacheFile, JSON.stringify({ port: p, updatedAt: Date.now() }), 'utf8');
      lastWrittenCachedPort = p;
    } catch {}
  };

  const logOnce = msg => {
    if (lastErr !== msg) { lastErr = msg; console.error('[agy-beautify]', msg); }
  };

  const retire = (entry, id) => {
    if (entry.closed) return;
    entry.closed = true;
    for (const cb of entry.pending.values()) cb(undefined);
    entry.pending.clear();
    try { entry.ws.close(); } catch {}
    if (sockets.get(id) === entry) sockets.delete(id);
  };

  const command = (entry, method, params, timeoutMs = 6000) => new Promise(resolve => {
    if (entry.ws.readyState !== 1) return resolve(undefined);
    const id = entry.nextId++;
    const timer = setTimeout(() => { entry.pending.delete(id); resolve(undefined); }, timeoutMs);
    entry.pending.set(id, msg => { clearTimeout(timer); resolve(msg?.result); });
    try { entry.ws.send(JSON.stringify({ id, method, params })); }
    catch { clearTimeout(timer); entry.pending.delete(id); resolve(undefined); }
  });

  const evaluate = async (entry, context, expression, timeoutMs = 6000, { awaitPromise = false } = {}) => {
    if (!context || context !== entry.context) return undefined;
    const res = await command(entry, 'Runtime.evaluate', {
      uniqueContextId: context,
      expression,
      returnByValue: true,
      ...(awaitPromise ? { awaitPromise: true } : {}),
    }, timeoutMs);
    return res?.result?.value;
  };

  const connect = async target => {
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    const entry = {
      ws, pending: new Map(), nextId: 1, context: null, frameId: null,
      lastSettingsJson: '', lastWallpaperKey: '', lastCatalogJson: '', lastTelemetryJson: '',
      convId: '', pageTitle: String(target.title || ''), lastActiveAt: Date.now(),
      origin: new URL(target.url).origin, closed: false,
    };
    await new Promise((resolve, reject) => {
      const fail = m => { clearTimeout(timer); retire(entry, target.id); reject(new Error(m)); };
      const timer = setTimeout(() => fail('ws timeout'), 3000);
      ws.onopen = () => { clearTimeout(timer); resolve(); };
      ws.onerror = () => fail('ws error');
    });
    if (stopped) { retire(entry, target.id); throw new Error('stopped'); }
    ws.onmessage = event => {
      try {
        const msg = JSON.parse(event.data);
        if (msg.method === 'Runtime.executionContextCreated') {
          const ctx = msg.params.context;
          if (ctx.auxData?.isDefault && ctx.auxData.frameId === entry.frameId) {
            entry.context = ctx.origin === entry.origin ? ctx.uniqueId : null;
            entry.lastSettingsJson = '';
            entry.lastWallpaperKey = '';
            entry.lastCatalogJson = '';
            entry.lastTelemetryJson = '';
          }
        } else if (
          msg.method === 'Runtime.executionContextsCleared'
          || (msg.method === 'Runtime.executionContextDestroyed' && msg.params.executionContextUniqueId === entry.context)
        ) {
          entry.context = null;
        } else if (msg.method === 'Runtime.bindingCalled' && msg.params?.name === BINDING_NAME) {
          Promise.resolve()
            .then(() => onInvoke?.(JSON.parse(msg.params.payload)))
            .then(fb => {
              if (fb?.replyId && entry.context) {
                void evaluate(
                  entry,
                  entry.context,
                  `globalThis.__agyBeautifyRuntime?.resolveInvoke(${JSON.stringify(fb.replyId)},${JSON.stringify(fb.data ?? null)})`,
                  12000,
                );
              }
              if (fb?.message && !fb?.silent && entry.context) {
                void evaluate(entry, entry.context, `globalThis.__agyBeautifyRuntime?.notify(${JSON.stringify(fb.message)},${Boolean(fb.isError)})`);
              }
            })
            .catch(() => {});
        }
        const cb = entry.pending.get(msg.id);
        if (cb) { entry.pending.delete(msg.id); cb(msg); }
      } catch {}
    };
    ws.onerror = ws.onclose = () => retire(entry, target.id);
    sockets.set(target.id, entry);
    const tree = await command(entry, 'Page.getFrameTree', {});
    entry.frameId = tree?.frameTree?.frame?.id;
    if (!entry.frameId || !(await command(entry, 'Runtime.enable', {}))) {
      retire(entry, target.id);
      throw new Error('could not attach Runtime');
    }
    await command(entry, 'Runtime.addBinding', { name: BINDING_NAME });
    return entry;
  };

  const isSameLoopbackOrigin = (targetUrl, expectedOrigins) => {
    const list = Array.isArray(expectedOrigins) ? expectedOrigins : (expectedOrigins ? [expectedOrigins] : []);
    if (!list.length) return false;
    try {
      const tu = new URL(targetUrl);
      const loopHosts = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);
      if (!loopHosts.has(tu.hostname.toLowerCase())) return false;
      for (const exp of list) {
        try {
          const eu = new URL(exp);
          if (tu.protocol === eu.protocol && tu.port === eu.port && loopHosts.has(eu.hostname.toLowerCase())) {
            return true;
          }
        } catch {}
      }
      return false;
    } catch {
      return false;
    }
  };

  const listPages = async () => {
    const now = Date.now();
    if (lastListAt && now - lastListAt < 4000) return cachedPages;
    const { files, directPorts } = resolveDevToolsPortCandidates();
    const portCandidates = [];
    const seenPorts = new Set();
    const addPort = p => {
      const s = String(p || '').trim();
      if (/^\d{1,5}$/.test(s) && Number(s) >= 1 && Number(s) <= 65535 && !seenPorts.has(s)) {
        seenPorts.add(s);
        portCandidates.push(s);
      }
    };
    for (const file of files) {
      try {
        addPort(readFileSync(file, 'utf8').split(/\r?\n/)[0].trim());
      } catch {}
    }
    for (const dp of directPorts) addPort(dp);
    // Recover from Antigravity deleting DevToolsActivePort when a second instance launches without --remote-debugging-port:
    // keep probing live connected WebSocket ports, cached target ports, and persisted fallback port.
    for (const entry of sockets.values()) {
      try {
        if (!entry.closed && entry.ws?.url) addPort(new URL(entry.ws.url).port);
      } catch {}
    }
    for (const t of cachedPages) {
      try {
        if (t?.webSocketDebuggerUrl) addPort(new URL(t.webSocketDebuggerUrl).port);
      } catch {}
    }
    if (lastWorkingPort) addPort(lastWorkingPort);
    const persistedPort = readPersistedPort();
    if (persistedPort) addPort(persistedPort);

    let hadRealCdpEndpoint = false;
    const probePort = async port => {
      const res = await loopbackFetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(2000), redirect: 'error' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const targets = await res.json();
      if (!Array.isArray(targets)) throw new Error('invalid /json/list');
      hadRealCdpEndpoint = true;
      const origin = await composerOrigin();
      const loopHosts = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);
      const matched = targets.filter(t => {
        if (!origin || t?.type !== 'page' || typeof t.id !== 'string' || !t.id || !URL.canParse(t.url) || !isSameLoopbackOrigin(t.url, origin) || !URL.canParse(t.webSocketDebuggerUrl)) return false;
        const ws = new URL(t.webSocketDebuggerUrl);
        return ws.protocol === 'ws:'
          && Number(ws.port) === Number(port)
          && loopHosts.has(ws.hostname.toLowerCase())
          && ws.pathname === '/devtools/page/' + t.id
          && !ws.username
          && !ws.password;
      });
      if (origin && matched.length === 0 && targets.some(t => t?.type === 'page')) {
        // Not the active Antigravity renderer window (e.g. a different process or non-target port)
        return null;
      }
      cachedPages = matched;
      lastListAt = now;
      cdpState = origin ? 'ok' : 'unverified';
      if (matched.length > 0) {
        lastWorkingPort = String(port);
        writePersistedPort(port);
      }
      const ids = new Set(cachedPages.map(t => t.id));
      for (const [id, entry] of sockets) if (!ids.has(id) || !isSameLoopbackOrigin(entry.origin, origin)) retire(entry, id);
      return cachedPages;
    };

    let lastFetchErr = null;
    for (const port of portCandidates) {
      try {
        const res = await probePort(port);
        if (res !== null) return res;
      } catch (err) {
        lastFetchErr = err;
        if (String(port) === lastWorkingPort) lastWorkingPort = '';
      }
    }

    // Throttled host process fallback when DevToolsActivePort was deleted before sidecar started
    if (now - lastProcessScanAt >= 15_000) {
      lastProcessScanAt = now;
      processScanPorts = await discoverHostPorts();
    }
    let probedExtra = false;
    for (const port of processScanPorts) {
      if (seenPorts.has(String(port))) continue;
      addPort(port);
      probedExtra = true;
      try {
        const res = await probePort(port);
        if (res !== null) return res;
      } catch (err) {
        lastFetchErr = err;
      }
    }

    const hasExplicitCdpSource = files.length > 0 || directPorts.length > 0 || hadRealCdpEndpoint;
    if (!hasExplicitCdpSource || (portCandidates.length === 0 && !probedExtra)) {
      cdpState = 'missing';
      logOnce('DevToolsActivePort not found');
      return [];
    }
    cdpState = 'unreachable';
    logOnce('CDP list failed: ' + (lastFetchErr?.message || 'unreachable'));
    return [];
  };

  const tick = async () => {
    if (stopped) return;
    if (busy) { tickQueued = true; return; }
    busy = true;
    try {
      const pages = await listPages();
      const rawSettings = getSettings ? getSettings() : {};
      const { recentReveals: _omit, ...basePageSettings } = rawSettings;
      const freshHold = Boolean(isFreshInstall && isFreshInstall() && !basePageSettings.onboardingCompleted);
      const pageSettings = freshHold ? { ...basePageSettings, _freshInstallHold: true } : basePageSettings;
      const revMeta = getSettingsMeta ? getSettingsMeta() : { ackClientRev: 0, sidecarRev: 0 };
      const settingsJson = JSON.stringify(pageSettings);
      const settingsSyncKey = settingsJson + ':' + revMeta.ackClientRev + ':' + revMeta.sidecarRev;
      const bundle = buildRuntimeBundle(owner, pageSettings);
      const wpId = pageSettings.wallpaperId || 'none';
      const wpDataUri = getWallpaperDataUri ? getWallpaperDataUri(wpId) : '';
      const wpKey = wpId + ':' + wpDataUri.length;
      const wpCatalog = getWallpaperCatalog ? getWallpaperCatalog() : [];
      const presets = getPresets ? getPresets() : [];
      const modulesMeta = getModulesMeta ? getModulesMeta() : null;
      const catalogJson = JSON.stringify([wpCatalog, presets, modulesMeta]);
      let okPages = 0;

      for (const target of pages) {
        if (stopped) break;
        try {
          const entry = sockets.get(target.id) || (await connect(target));
          const ctx = entry.context;
          if (!ctx) continue;
          const status = await evaluate(entry, ctx, `globalThis.__agyBeautifyRuntime ? { owner: globalThis.__agyBeautifyRuntime.owner, hash: globalThis.__agyBeautifyRuntime.hash, convId: globalThis.__agyBeautifyRuntime.readConversationId() } : null`);
          if (status === undefined || stopped) continue;
          if (status?.owner > owner) { await stop(); return; }

          let convId = status?.convId || '';
          if (!status || status.owner !== owner || status.hash !== bundle.hash) {
            const installed = await evaluate(entry, ctx, bundle.code);
            if (installed === 'superseded') { await stop(); return; }
            if (!installed) continue;
            entry.lastSettingsJson = settingsSyncKey;
            entry.lastWallpaperKey = '';
            entry.lastCatalogJson = '';
            entry.lastTelemetryJson = '';
            convId = (await evaluate(entry, ctx, `globalThis.__agyBeautifyRuntime?.readConversationId() || ''`)) || '';
          } else if (entry.lastSettingsJson !== settingsSyncKey) {
            await evaluate(entry, ctx, `globalThis.__agyBeautifyRuntime?.updateSettings(${settingsJson},${JSON.stringify(revMeta)})`);
            entry.lastSettingsJson = settingsSyncKey;
          }

          if (entry.lastCatalogJson !== catalogJson) {
            await evaluate(entry, ctx, `globalThis.__agyBeautifyRuntime?.setCatalogs(${JSON.stringify(wpCatalog)},${JSON.stringify(presets)},${JSON.stringify(modulesMeta)})`);
            entry.lastCatalogJson = catalogJson;
          }

          if (entry.lastWallpaperKey !== wpKey) {
            await evaluate(entry, ctx, `globalThis.__agyBeautifyRuntime?.setWallpaperDataUri(${JSON.stringify(wpDataUri)},${JSON.stringify(wpId)})`);
            entry.lastWallpaperKey = wpKey;
          }

          if (getTelemetry) {
            const tele = await getTelemetry(convId);
            const teleJson = JSON.stringify(tele);
            if (entry.lastTelemetryJson !== teleJson) {
              await evaluate(entry, ctx, `globalThis.__agyBeautifyRuntime?.updateTelemetry(${teleJson})`);
              entry.lastTelemetryJson = teleJson;
            }
          }
          if (convId && convId !== entry.convId) entry.lastActiveAt = Date.now();
          entry.convId = convId || '';
          if (target.title) entry.pageTitle = String(target.title);
          okPages++;
          lastErr = '';
        } catch (err) {
          const entry = sockets.get(target.id);
          if (entry) retire(entry, target.id);
          logOnce('page ' + target.id + ': ' + err.message);
        }
      }
      onStatus?.({ cdpState, pageCount: pages.length, attachedCount: okPages });
    } finally {
      busy = false;
      if (tickQueued && !stopped) {
        tickQueued = false;
        void tick();
      }
    }
  };

  const stop = async () => {
    if (stopped) return;
    stopped = true;
    clearInterval(timer);
    await Promise.all([...sockets].map(async ([id, entry]) => {
      try { await evaluate(entry, entry.context, `globalThis.__agyBeautifyRuntime?.owner===${owner}&&globalThis.__agyBeautifyRuntime.dispose()`); }
      finally { retire(entry, id); }
    }));
  };

  const pickRemoteEntries = async (preferredConvId = '') => {
    const active = [...sockets.values()].filter(e => e.context && !e.closed);
    if (active.length <= 1) return active;
    const pref = String(preferredConvId || '').trim();
    const scored = [];
    for (const entry of active) {
      let focused = false;
      try {
        focused = Boolean(await evaluate(entry, entry.context, `document.hasFocus()`, 1200));
      } catch {}
      const score = (pref && entry.convId === pref ? 1000 : 0)
        + (focused ? 100 : 0)
        + (entry.convId ? 10 : 0);
      scored.push({ entry, score, at: entry.lastActiveAt || 0 });
    }
    scored.sort((a, b) => (b.score - a.score) || (b.at - a.at));
    return scored.map(x => x.entry);
  };

  const getActiveTarget = () => {
    const active = [...sockets.values()].filter(e => e.context && !e.closed);
    if (!active.length) return { convId: '', pageTitle: '', pageCount: 0 };
    const sorted = [...active].sort((a, b) => ((b.convId ? 1 : 0) - (a.convId ? 1 : 0)) || ((b.lastActiveAt || 0) - (a.lastActiveAt || 0)));
    const top = sorted[0];
    return {
      convId: top.convId || '',
      pageTitle: String(top.pageTitle || '').replace(/\s*[-–—]\s*Antigravity\s*$/i, '').trim(),
      pageCount: active.length,
    };
  };

  const triggerCompact = async () => {
    for (const entry of await pickRemoteEntries()) {
      const ok = await evaluate(entry, entry.context, `globalThis.__agyBeautifyRuntime?.triggerCompact({ auto: false })`, 10000, { awaitPromise: true });
      if (ok !== undefined) return Boolean(ok);
    }
    return false;
  };

  const openWizard = async (step = 1) => {
    for (const entry of sockets.values()) {
      if (!entry.context) continue;
      const ok = await evaluate(entry, entry.context, `globalThis.__agyBeautifyRuntime?.openWizard(${Number(step) || 1})`);
      if (ok !== undefined) return Boolean(ok);
    }
    return false;
  };

  const probeLiveDom = async () => {
    for (const entry of sockets.values()) {
      if (!entry.context) continue;
      const res = await evaluate(entry, entry.context, `globalThis.__agyBeautifyRuntime?.probeLiveDom()`);
      if (res && typeof res === 'object') return res;
    }
    return null;
  };

  const cleanupOrphanedResidue = async (targets = ['all']) => {
    const arr = Array.isArray(targets) ? targets : [String(targets || 'all')];
    for (const entry of sockets.values()) {
      if (!entry.context) continue;
      const res = await evaluate(entry, entry.context, `globalThis.__agyBeautifyRuntime?.cleanupOrphanedResidue(${JSON.stringify(arr)})`);
      if (res && typeof res === 'object') return res;
    }
    return { ok: false, cleanedGlobals: [], cleanedNodes: [], probe: null };
  };

  const sendRemotePrompt = async (text, opts = { submit: true }) => {
    const ordered = await pickRemoteEntries(opts?.preferredConvId || '');
    for (const entry of ordered) {
      const res = await evaluate(
        entry,
        entry.context,
        `globalThis.__agyBeautifyRuntime?.remoteSendPrompt(${JSON.stringify(String(text || ''))},${JSON.stringify(opts || { submit: true })})`,
        12000,
        { awaitPromise: true },
      );
      if (res && typeof res === 'object' && ('ok' in res)) {
        if (res.convId) entry.convId = res.convId;
        entry.lastActiveAt = Date.now();
        return res;
      }
    }
    return { ok: false, error: '未连接到 Antigravity 调试页面' };
  };

  const switchRemoteConversation = async convId => {
    const ordered = await pickRemoteEntries(convId);
    for (const entry of ordered) {
      const res = await evaluate(
        entry,
        entry.context,
        `globalThis.__agyBeautifyRuntime?.remoteSwitchConversation(${JSON.stringify(String(convId || ''))})`,
        12000,
        { awaitPromise: true },
      );
      if (res && typeof res === 'object' && ('ok' in res)) {
        if (res.convId) entry.convId = res.convId;
        entry.lastActiveAt = Date.now();
        return res;
      }
    }
    return { ok: false, error: '未连接到 Antigravity 调试页面' };
  };

  const createRemoteConversation = async (initialPrompt = '') => {
    const ordered = await pickRemoteEntries();
    for (const entry of ordered) {
      const res = await evaluate(
        entry,
        entry.context,
        `globalThis.__agyBeautifyRuntime?.remoteNewConversation(${JSON.stringify(String(initialPrompt || ''))})`,
        15000,
        { awaitPromise: true },
      );
      if (res && typeof res === 'object' && ('ok' in res)) {
        if (res.convId) entry.convId = res.convId;
        entry.lastActiveAt = Date.now();
        return res;
      }
    }
    return { ok: false, error: '未连接到 Antigravity 调试页面' };
  };

  const triggerRemoteAction = async kind => {
    const ordered = await pickRemoteEntries();
    for (const entry of ordered) {
      const res = await evaluate(
        entry,
        entry.context,
        `globalThis.__agyBeautifyRuntime?.remoteTriggerAction(${JSON.stringify(String(kind || ''))})`,
        12000,
        { awaitPromise: true },
      );
      if (res && typeof res === 'object' && ('ok' in res)) return res;
    }
    return { ok: false, error: '未连接到 Antigravity 调试页面' };
  };

  const readRemoteSnapshot = async () => {
    const ordered = await pickRemoteEntries();
    for (const entry of ordered) {
      const res = await evaluate(entry, entry.context, `globalThis.__agyBeautifyRuntime?.readRemoteSnapshot()`, 8000);
      if (res && typeof res === 'object') {
        if (res.convId) entry.convId = res.convId;
        return res;
      }
    }
    return null;
  };

  const captureRemoteScreenshot = async ({ mode = 'viewport', maxTiles = 10 } = {}) => {
    const ordered = await pickRemoteEntries();
    for (const entry of ordered) {
      try {
        if (mode !== 'full') {
          const res = await command(entry, 'Page.captureScreenshot', { format: 'jpeg', quality: 76 });
          if (res?.data) return { ok: true, buffer: Buffer.from(res.data, 'base64'), mode: 'viewport', tiles: 1 };
          continue;
        }
        // Full-conversation stitched long screenshot: crop cleanly to the message column
        // (excluding floating Overview panel & bottom composer), scroll step by step, restore scrollTop in finally.
        const layout = await evaluate(entry, entry.context, `(() => {
          const conv = document.querySelector('[data-testid="conversation-view"]');
          let scroller = conv?.querySelector('[data-testid="autoscroll-viewport"]') || null;
          if (!scroller && conv) {
            let best = null;
            let bestH = 0;
            for (const el of [conv, ...conv.querySelectorAll('*')]) {
              const cs = getComputedStyle(el);
              if ((cs.overflowY === 'auto' || cs.overflowY === 'scroll') && el.scrollHeight > el.clientHeight + 20 && el.clientHeight > bestH) {
                best = el;
                bestH = el.clientHeight;
              }
            }
            scroller = best;
          }
          if (!scroller) return null;
          const r = scroller.getBoundingClientRect();
          if (r.width < 120 || r.height < 120) return null;
          // Measure centered message column so floating Overview panel & side rails never duplicate across tiles
          let minX = Infinity;
          let maxX = 0;
          for (const m of scroller.querySelectorAll('[data-testid="agent-response"], [data-testid="user-message"]')) {
            const mr = m.getBoundingClientRect();
            if (mr.width > 40) {
              minX = Math.min(minX, mr.left);
              maxX = Math.max(maxX, mr.right);
            }
          }
          const clipX = Number.isFinite(minX) && maxX > minX
            ? Math.max(Math.round(r.left), Math.round(minX) - 24)
            : Math.max(0, Math.round(r.left));
          const clipRight = Number.isFinite(minX) && maxX > minX
            ? Math.min(Math.round(r.right), Math.round(maxX) + 24)
            : Math.round(r.right);
          const composer = document.querySelector('[data-testid="agent-input-box"]');
          const compRect = composer ? composer.getBoundingClientRect() : null;
          const clipY = Math.max(0, Math.round(r.top));
          const clipBottom = (compRect && compRect.top > clipY + 140 && compRect.top < r.bottom)
            ? Math.round(compRect.top) - 10
            : Math.round(r.bottom);
          const clipW = Math.max(200, clipRight - clipX);
          const clipH = Math.max(160, clipBottom - clipY);
          const loadOlderBtn = scroller.querySelector('[data-testid="load-older-messages-button"]');
          const minTop = loadOlderBtn ? Math.min(120, Math.max(48, Math.round(loadOlderBtn.offsetTop + loadOlderBtn.offsetHeight + 12))) : 0;
          return {
            x: clipX,
            y: clipY,
            w: clipW,
            h: clipH,
            minTop,
            scrollHeight: Math.round(scroller.scrollHeight),
            clientHeight: Math.round(scroller.clientHeight),
            origScrollTop: Math.round(scroller.scrollTop),
          };
        })()`, 6000);

        if (!layout || layout.scrollHeight <= layout.clientHeight + 40) {
          const clip = layout ? { x: layout.x, y: layout.y, width: layout.w, height: layout.h, scale: 1 } : undefined;
          const res = await command(entry, 'Page.captureScreenshot', { format: 'jpeg', quality: 82, ...(clip ? { clip } : {}) });
          if (res?.data) return { ok: true, buffer: Buffer.from(res.data, 'base64'), mode: 'full', tiles: 1, totalHeight: layout?.h || 0, truncatedTop: false };
          continue;
        }

        const capTiles = Math.max(2, Math.min(12, Number(maxTiles) || 10));
        // Step by visible clip height minus 24px safety margin so every line is covered cleanly
        const stepH = Math.max(160, layout.h - 24);
        const maxCaptureHeight = stepH * capTiles;
        const maxScrollTop = Math.max(0, layout.scrollHeight - layout.clientHeight);
        const safeFloor = Math.min(maxScrollTop, Number(layout.minTop) || 0);
        const startTop = layout.scrollHeight > maxCaptureHeight
          ? Math.max(safeFloor, layout.scrollHeight - maxCaptureHeight)
          : safeFloor;
        const truncatedTop = startTop > safeFloor;
        const stops = [];
        for (let pos = startTop; pos < maxScrollTop; pos += stepH) {
          stops.push(Math.round(pos));
          if (stops.length >= capTiles - 1) break;
        }
        if (stops.length === 0 || stops[stops.length - 1] !== maxScrollTop) {
          stops.push(maxScrollTop);
        }

        const capturedTiles = [];
        try {
          // Disengage auto-scroll latch cleanly and temporarily hide floating scroll-to-bottom pill
          await evaluate(entry, entry.context, `(() => {
            const conv = document.querySelector('[data-testid="conversation-view"]');
            const sc = conv?.querySelector('[data-testid="autoscroll-viewport"]');
            if (!sc) return;
            sc.dataset.agyPrevScrollBeh = sc.style.scrollBehavior || '';
            sc.style.scrollBehavior = 'auto';
            try { sc.dispatchEvent(new WheelEvent('wheel', { deltaY: -120, bubbles: true, cancelable: true })); } catch {}
            for (const b of document.querySelectorAll('button[aria-label*="Scroll to Bottom" i], button[aria-label*="滚动到底部"]')) {
              b.dataset.agyPrevVis = b.style.visibility || '';
              b.style.visibility = 'hidden';
            }
          })()`, 4000);

          for (let i = 0; i < stops.length; i++) {
            const targetTop = stops[i];
            const actualTop = await evaluate(entry, entry.context, `(async () => {
              const conv = document.querySelector('[data-testid="conversation-view"]');
              const sc = conv?.querySelector('[data-testid="autoscroll-viewport"]') || [...(conv?.querySelectorAll('*') || [])].find(el => {
                const cs = getComputedStyle(el);
                return (cs.overflowY === 'auto' || cs.overflowY === 'scroll') && el.scrollHeight > el.clientHeight + 20;
              });
              if (!sc) return -1;
              sc.scrollTo({ top: ${targetTop}, behavior: 'instant' });
              await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
              if (Math.abs(sc.scrollTop - ${targetTop}) > 40) {
                sc.scrollTo({ top: ${targetTop}, behavior: 'instant' });
                await new Promise(r => requestAnimationFrame(r));
              }
              return Math.round(sc.scrollTop);
            })()`, 5000, { awaitPromise: true });
            const resolvedTop = actualTop >= 0 ? actualTop : targetTop;
            if (capturedTiles.length && Math.abs(resolvedTop - capturedTiles[capturedTiles.length - 1].top) < 16) {
              continue;
            }
            const shotRes = await command(entry, 'Page.captureScreenshot', {
              format: 'jpeg',
              quality: 80,
              clip: { x: layout.x, y: layout.y, width: layout.w, height: layout.h, scale: 1 },
            });
            if (shotRes?.data) {
              capturedTiles.push({ top: resolvedTop, b64: shotRes.data });
            }
          }
        } finally {
          await evaluate(entry, entry.context, `(() => {
            const conv = document.querySelector('[data-testid="conversation-view"]');
            const sc = conv?.querySelector('[data-testid="autoscroll-viewport"]') || [...(conv?.querySelectorAll('*') || [])].find(el => {
              const cs = getComputedStyle(el);
              return (cs.overflowY === 'auto' || cs.overflowY === 'scroll') && el.scrollHeight > el.clientHeight + 20;
            });
            if (sc) {
              sc.scrollTo({ top: ${layout.origScrollTop}, behavior: 'instant' });
              sc.style.scrollBehavior = sc.dataset.agyPrevScrollBeh || '';
              delete sc.dataset.agyPrevScrollBeh;
            }
            for (const b of document.querySelectorAll('button[data-agy-prev-vis]')) {
              b.style.visibility = b.dataset.agyPrevVis || '';
              delete b.dataset.agyPrevVis;
            }
          })()`, 4000).catch(() => {});
        }

        if (!capturedTiles.length) continue;
        if (capturedTiles.length === 1) {
          return { ok: true, buffer: Buffer.from(capturedTiles[0].b64, 'base64'), mode: 'full', tiles: 1, totalHeight: layout.h, truncatedTop };
        }

        // Stitch vertically inside the page's offscreen canvas ordered by ascending scrollTop
        const stitched = await evaluate(entry, entry.context, `(async () => {
          const tiles = ${JSON.stringify(capturedTiles)}.sort((a, b) => a.top - b.top);
          const viewH = ${layout.h};
          const viewW = ${layout.w};
          const baseTop = tiles[0].top;
          const totalH = Math.max(viewH, (tiles[tiles.length - 1].top - baseTop) + viewH);
          const scale = viewW > 1100 ? (1100 / viewW) : 1;
          const outW = Math.max(1, Math.round(viewW * scale));
          const outH = Math.min(14000, Math.max(1, Math.round(totalH * scale)));
          const canvas = document.createElement('canvas');
          canvas.width = outW;
          canvas.height = outH;
          const ctx = canvas.getContext('2d');
          ctx.fillStyle = '#0f172a';
          ctx.fillRect(0, 0, outW, outH);
          for (const t of tiles) {
            const img = new Image();
            await new Promise((res, rej) => {
              img.onload = res;
              img.onerror = rej;
              img.src = 'data:image/jpeg;base64,' + t.b64;
            });
            const dy = Math.round((t.top - baseTop) * scale);
            const dh = Math.round(viewH * scale);
            ctx.drawImage(img, 0, dy, outW, dh);
          }
          const dataUrl = canvas.toDataURL('image/jpeg', 0.80);
          return { b64: dataUrl.split(',')[1] || '', width: outW, height: outH };
        })()`, 15000, { awaitPromise: true });

        if (stitched?.b64) {
          return {
            ok: true,
            buffer: Buffer.from(stitched.b64, 'base64'),
            mode: 'full',
            tiles: capturedTiles.length,
            totalHeight: stitched.height || 0,
            truncatedTop,
          };
        }
      } catch (err) {
        return { ok: false, error: err?.message || '截屏失败' };
      }
    }
    return { ok: false, error: '未连接到 Antigravity 调试页面' };
  };

  const timer = setInterval(tick, INTERVAL_MS);
  void tick();
  return {
    stop, tick, triggerCompact, openWizard, probeLiveDom, cleanupOrphanedResidue,
    sendRemotePrompt, switchRemoteConversation, createRemoteConversation,
    triggerRemoteAction, readRemoteSnapshot, captureRemoteScreenshot, getActiveTarget,
    status: () => cdpState, lastError: () => lastErr, attachedPages: () => sockets.size,
  };
}
