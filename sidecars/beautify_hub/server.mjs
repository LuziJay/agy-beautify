import { spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scanPluginConflicts } from './conflict_detector.mjs';
import { buildTaskMonitorSnapshot, compareConversationBenchmarks, createExtSubagentManager, resolveBackendForProvider } from './ext_subagent.mjs';
import { createImBridgeManager } from './im_bridge.mjs';
import { startBeautifyInjector } from './injector.mjs';
import { ensureLoopbackNoProxy, loopbackFetch } from './loopback_fetch.mjs';
import { previewOfficeFile, statOfficeFile } from './office_preview.mjs';
import { openTargetWithDefaultApp, openTerminalInFolder, revealInFileManager } from './path_utils.mjs';
import { createProxyBridge, getProxyLauncherDir } from './proxy_bridge.mjs';
import { disableElectronAsar } from './raw_fs.mjs';

disableElectronAsar();
import {
  createSettingsStore,
  deleteCustomWallpaper,
  FONT_PRESETS,
  getConfigDir,
  getPresetPatch,
  importWallpaperFromLocalPath,
  listWallpapers,
  MODULE_PROFILES,
  MODULES_CATALOG,
  ONBOARDING_VERSION,
  PRESETS,
  resolveWallpaperDataUri,
  saveCustomWallpaper,
} from './settings.mjs';
import { createTelemetryEngine, evaluateTurnCompletion, getConversationDirs } from './telemetry.mjs';
import { createSidebarHtml } from './ui_html.mjs';
import { createSidebarScript } from './ui_script.mjs';
import { createPluginUpdater } from './updater.mjs';

function installEpipeGuard(proc = process) {
  const isEpipe = err => err?.code === 'EPIPE';
  for (const stream of [proc.stdout, proc.stderr]) {
    stream?.on?.('error', err => { if (!isEpipe(err)) throw err; });
  }
  const fatal = err => {
    if (isEpipe(err)) return;
    try { console.error('[agy-beautify] fatal:', err); } catch {}
    proc.exit(1);
  };
  proc.on('uncaughtException', fatal);
  proc.on('unhandledRejection', fatal);
}

function getProductRoots(dataDir) {
  const defaults = ['antigravity', 'antigravity-ide', 'antigravity-cli'].map(p => join(homedir(), '.gemini', p));
  const out = [];
  const push = d => { if (d && !out.includes(d)) out.push(d); };
  if (dataDir) {
    const root = resolve(dataDir);
    for (let dir = root; dir !== dirname(dir); dir = dirname(dir)) {
      if (basename(dir) === 'sidecar_data') { push(dirname(dir)); break; }
    }
    push(root);
  }
  for (const d of defaults) push(d);
  return out;
}

function startSelfReloadWatcher(directory, onChanged) {
  const pluginDirectory = resolve(directory, '../..');
  const snapshot = () => {
    try {
      if (existsSync(join(pluginDirectory, '.update-in-progress'))) return null;
      const files = readdirSync(directory).filter(n => /\.(mjs|js|json|html|css)$/.test(n)).sort();
      return JSON.stringify([...files.map(n => join(directory, n)), join(pluginDirectory, 'plugin.json')].map(f => {
        const st = statSync(f);
        return [f, st.mtimeMs, st.size];
      }));
    } catch {
      return null;
    }
  };
  let baseline = snapshot();
  let pendingSig = null;
  let pendingSince = 0;
  const timer = setInterval(() => {
    const current = snapshot();
    if (!current) return;
    if (!baseline) {
      baseline = current;
      return;
    }
    if (current !== baseline) {
      if (current !== pendingSig) {
        pendingSig = current;
        pendingSince = Date.now();
      } else if (Date.now() - pendingSince >= 1800) {
        clearInterval(timer);
        onChanged();
      }
    } else {
      pendingSig = null;
      pendingSince = 0;
    }
  }, 600);
  timer.unref?.();
  return () => clearInterval(timer);
}

const pluginRootDir = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const settingsStore = createSettingsStore();
const telemetryEngine = createTelemetryEngine({ conversationDirs: getConversationDirs() });
let lastStatus = { cdpState: 'unknown', pageCount: 0, attachedCount: 0 };
let cachedUsage = null;
let cachedUsageAt = 0;
let cachedConflicts = null;
let cachedConflictsAt = 0;
let lastPluginsDiskSig = '';
let lastLiveDomSignals = null;
let lastLiveDomProbedAt = 0;
let liveDomProbeInFlight = null;
let injectorRef = null;
let triggerShutdown = null;
let ackClientRev = 0;
let sidecarRev = 0;

const updater = createPluginUpdater({
  pluginDir: pluginRootDir,
  onUpdated: () => {
    void injectorRef?.tick();
    setTimeout(() => { triggerShutdown?.('updated'); }, 1000);
  },
});

const proxyBridge = createProxyBridge({
  configDir: getConfigDir(),
  getSettings: () => settingsStore.read(),
});
let cachedEffectiveProxyUrl = '';
const resolveLiveProxyUrl = () => {
  const s = settingsStore.read();
  if (s.noTunSource === 'manual' && s.noTunProxyUrl) return s.noTunProxyUrl;
  return cachedEffectiveProxyUrl || process.env.HTTPS_PROXY || process.env.HTTP_PROXY || '';
};
void proxyBridge.getStatus({ force: false }).then(st => {
  if (st?.effectiveProxy?.url) cachedEffectiveProxyUrl = st.effectiveProxy.url;
}).catch(() => {});

const extSubagent = createExtSubagentManager({
  configDir: getConfigDir(),
  getSettings: () => settingsStore.read(),
  getProxyUrl: resolveLiveProxyUrl,
  onChanged: () => {
    sidecarRev++;
    void injectorRef?.tick();
  },
});
extSubagent.syncFromSettings(settingsStore.read());

function formatQuotaLine(quotas) {
  const list = Array.isArray(quotas) ? quotas : (Array.isArray(quotas?.groups) ? quotas.groups : []);
  if (!list.length) return '';
  const parts = [];
  for (const g of list.slice(0, 2)) {
    const shortName = String(g?.name || g?.label || '额度')
      .replace(/\s*Models?\s*$/i, '')
      .replace(/Claude and GPT/i, 'Claude/GPT')
      .trim();
    const wins = Array.isArray(g?.windows) ? g.windows : [];
    const win5h = wins.find(w => w?.window === '5h' && typeof w?.remainingFraction === 'number');
    const winWk = wins.find(w => w?.window === 'weekly' && typeof w?.remainingFraction === 'number');
    if (win5h || winWk) {
      const segs = [];
      if (win5h) segs.push(`5h ${Math.round(win5h.remainingFraction * 100)}%`);
      if (winWk) segs.push(`周 ${Math.round(winWk.remainingFraction * 100)}%`);
      parts.push(`${shortName} ${segs.join('/')}`);
    } else if (typeof g?.remainingFraction === 'number') {
      parts.push(`${shortName} ${Math.round(g.remainingFraction * 100)}%`);
    } else if (typeof g?.remainingPct === 'number' || typeof g?.pct === 'number') {
      parts.push(`${shortName} ${Math.round(g.remainingPct ?? g.pct ?? 0)}%`);
    }
  }
  return parts.join(' · ');
}

function resolveConversationLabel(convId, fallbackTitle = '', fallbackWorkspace = '') {
  const cid = String(convId || '').trim();
  const meta = cid ? telemetryEngine.getConversationMeta(cid) : null;
  const title = (meta?.title || String(fallbackTitle || '').trim() || (cid ? `会话 ${cid.slice(0, 8)}` : '当前对话')).slice(0, 64);
  const workspace = meta?.workspace || String(fallbackWorkspace || '').trim() || '全局对话';
  return {
    convId: cid,
    shortId: cid ? cid.slice(0, 8) : '',
    title,
    workspace,
  };
}

let cachedAgentApiExec = undefined;
function resolveAgentApiExec() {
  if (cachedAgentApiExec !== undefined) return cachedAgentApiExec;
  const home = homedir();
  const isWin = process.platform === 'win32';
  const candidates = isWin
    ? [
      join(home, '.gemini', 'antigravity', 'bin', 'agentapi.bat'),
      join(home, '.gemini', 'antigravity-ide', 'bin', 'agentapi.bat'),
      join(home, '.gemini', 'antigravity-cli', 'bin', 'agentapi.bat'),
    ]
    : [
      join(home, '.gemini', 'antigravity', 'bin', 'agentapi'),
      join(home, '.gemini', 'antigravity-ide', 'bin', 'agentapi'),
      join(home, '.gemini', 'antigravity-cli', 'bin', 'agentapi'),
    ];
  for (const cand of candidates) {
    if (!existsSync(cand)) continue;
    if (isWin && /\.bat$/i.test(cand)) {
      try {
        const txt = readFileSync(cand, 'utf8');
        const m = txt.match(/"([^"]+language_server[^"]*)"/i);
        if (m?.[1] && existsSync(m[1])) {
          cachedAgentApiExec = { command: m[1], prefixArgs: ['agentapi'] };
          return cachedAgentApiExec;
        }
      } catch {}
    } else {
      cachedAgentApiExec = { command: cand, prefixArgs: [] };
      return cachedAgentApiExec;
    }
  }
  cachedAgentApiExec = null;
  return null;
}

function runAgentApi(subArgs = [], { timeoutMs = 15_000 } = {}) {
  const exec = resolveAgentApiExec();
  if (!exec) return Promise.resolve({ ok: false, error: '未检测到 Antigravity 官方 agentapi 可执行程序' });
  return new Promise(resolvePromise => {
    let stdout = '';
    let stderr = '';
    let settled = false;
    const finish = res => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolvePromise(res);
    };
    const child = spawn(exec.command, [...exec.prefixArgs, ...subArgs], {
      env: process.env,
      windowsHide: true,
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const timer = setTimeout(() => {
      try { child.kill(); } catch {}
      finish({ ok: false, error: 'agentapi 调用超时' });
    }, timeoutMs);
    child.stdout?.on('data', d => { stdout += d.toString('utf8'); });
    child.stderr?.on('data', d => { stderr += d.toString('utf8'); });
    child.on('error', err => finish({ ok: false, error: err?.message || '启动 agentapi 失败' }));
    child.on('close', code => {
      let data = null;
      try { data = JSON.parse(stdout.trim()); } catch {}
      if (code === 0) {
        finish({ ok: true, stdout: stdout.trim(), stderr: stderr.trim(), data });
      } else {
        finish({ ok: false, error: (stderr || stdout || `agentapi 退出码 ${code}`).trim().slice(0, 220), stdout, stderr });
      }
    });
  });
}

function buildConvServiceHeaders() {
  const addr = process.env.ANTIGRAVITY_LS_ADDRESS;
  const csrf = process.env.ANTIGRAVITY_CSRF_TOKEN;
  if (!addr || !csrf) return null;
  return {
    baseUrl: `http://${addr}/product.v1.ConversationService`,
    headers: {
      'Content-Type': 'application/json',
      'Connect-Protocol-Version': '1',
      'x-antigravity-csrf-token': csrf,
    },
  };
}

async function listOfficialConversations(limit = 12) {
  const svc = buildConvServiceHeaders();
  if (!svc) return [];
  try {
    const res = await loopbackFetch(`${svc.baseUrl}/ListConversations`, {
      method: 'POST',
      headers: svc.headers,
      body: JSON.stringify({ pageSize: Math.max(5, Math.min(30, Number(limit) || 12)), includeArchived: false }),
      signal: AbortSignal.timeout(2500),
    });
    if (!res.ok) return [];
    const data = await res.json().catch(() => ({}));
    return Array.isArray(data?.conversations) ? data.conversations : [];
  } catch {
    return [];
  }
}

async function getOfficialConversation(convId) {
  const cid = String(convId || '').trim();
  const svc = buildConvServiceHeaders();
  if (!cid || !svc) return null;
  try {
    const res = await loopbackFetch(`${svc.baseUrl}/GetConversation`, {
      method: 'POST',
      headers: svc.headers,
      body: JSON.stringify({ conversationId: cid }),
      signal: AbortSignal.timeout(2500),
    });
    if (!res.ok) return null;
    const data = await res.json().catch(() => null);
    return data?.conversation || data || null;
  } catch {
    return null;
  }
}

async function countRunningChildConversations(parentConvId) {
  const cid = String(parentConvId || '').trim();
  const svc = buildConvServiceHeaders();
  if (!cid || !svc) return 0;
  try {
    const res = await loopbackFetch(`${svc.baseUrl}/ListConversations`, {
      method: 'POST',
      headers: svc.headers,
      body: JSON.stringify({ parentConversationId: cid, pageSize: 20, includeArchived: false }),
      signal: AbortSignal.timeout(2000),
    });
    if (!res.ok) return 0;
    const data = await res.json().catch(() => ({}));
    const list = Array.isArray(data?.conversations) ? data.conversations : [];
    return list.filter(c => {
      const st = c?.state?.runState || '';
      return st === 'RUN_STATE_RUNNING' || st === 'RUN_STATE_CANCELLING';
    }).length;
  } catch {
    return 0;
  }
}

async function createOfficialConversation({ prompt = '', title = '', projectId = '', model = '' } = {}) {
  const svc = buildConvServiceHeaders();
  if (!svc) return { ok: false, error: '未检测到 Antigravity 本地服务地址 (ANTIGRAVITY_LS_ADDRESS)' };
  const cleanPrompt = String(prompt || '').trim();
  const body = {};
  if (title) body.title = String(title).trim().slice(0, 80);
  if (projectId && projectId !== 'outside-of-project') body.projectId = String(projectId).trim();
  if (model) body.model = String(model).trim();
  if (cleanPrompt) body.prompt = [{ text: cleanPrompt }];
  try {
    const res = await loopbackFetch(`${svc.baseUrl}/CreateConversation`, {
      method: 'POST',
      headers: svc.headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    });
    const data = await res.json().catch(() => ({}));
    const conv = data?.conversation || data;
    const cid = String(conv?.id || '').trim();
    if (!res.ok || !cid) {
      return { ok: false, error: data?.message || `创建后台对话失败 (HTTP ${res.status})` };
    }
    return {
      ok: true,
      convId: cid,
      shortId: cid.slice(0, 8),
      title: conv?.annotations?.title || conv?.state?.summary || title || '新后台对话',
      runState: conv?.state?.runState || '',
    };
  } catch (err) {
    return { ok: false, error: err?.message || '创建后台对话超时' };
  }
}

// Lightweight background completion watcher for silent remote turns & deferred desktop turns
const bgWatchedConvs = new Map();
const desktopVerifyPending = new Set();
const lastNotifiedStepIdxByConv = new Map();
let bgWatchTimer = null;
let bgWatchPollBusy = false;

function stopAllBackgroundWatches() {
  bgWatchedConvs.clear();
  desktopVerifyPending.clear();
  if (bgWatchTimer) {
    clearInterval(bgWatchTimer);
    bgWatchTimer = null;
  }
}

async function evaluateConversationState(cid, { checkDesktopApproval = false } = {}) {
  const [official, latest, runningChildCount] = await Promise.all([
    getOfficialConversation(cid),
    Promise.resolve(telemetryEngine.getLatestConversationReply(cid)),
    countRunningChildConversations(cid),
  ]);
  const dshSnap = extSubagent.getSnapshot(cid);
  const runningDshCount = Number(dshSnap?.runningCount) || 0;
  let waitingApproval = false;
  if (checkDesktopApproval && injectorRef) {
    try {
      const activeDeskCid = injectorRef.getActiveTarget?.()?.convId || '';
      if (activeDeskCid && activeDeskCid === cid) {
        const snap = await injectorRef.readRemoteSnapshot();
        if (snap && snap.convId === cid && snap.waitingApproval) waitingApproval = true;
      }
    } catch {}
  }
  const verdict = evaluateTurnCompletion({
    officialRunState: official?.state?.runState || '',
    latest,
    runningChildCount,
    runningDshCount,
    waitingApproval,
  });
  return { official, latest, runningChildCount, runningDshCount, waitingApproval, verdict };
}

async function emitVerifiedTurnFinished(cid, {
  official = null,
  latest = null,
  baselineReplyIdx = -1,
  fallbackTitle = '',
  fallbackExcerpt = '',
  source = 'background',
} = {}) {
  const replyIdx = Number.isFinite(Number(latest?.replyStepIdx)) ? Number(latest.replyStepIdx) : -1;
  if (replyIdx >= 0 && lastNotifiedStepIdxByConv.get(cid) === replyIdx) {
    return { ok: false, skipped: 'step-dedup' };
  }
  const hasFreshDbReply = Boolean(latest && replyIdx > baselineReplyIdx && latest.replyText);
  const replyText = hasFreshDbReply
    ? latest.replyText
    : (latest ? '' : String(fallbackExcerpt || ''));
  const officialTitle = official?.annotations?.title || official?.state?.summary || fallbackTitle || '';
  const label = resolveConversationLabel(cid, officialTitle);
  const ctx = telemetryEngine.getConversationMetrics(cid);
  const costLine = ctx?.contextPct !== undefined ? `上下文 ${Math.round(ctx.contextPct)}%` : '';
  const quotas = await telemetryEngine.fetchQuota().catch(() => null);
  const qText = formatQuotaLine(quotas);
  const qLine = qText ? `配额 ${qText}` : '';
  const pushRes = await imBridge.handleTurnFinishedEvent({
    convId: cid,
    convTitle: label.title,
    convWorkspace: label.workspace,
    replyExcerpt: replyText,
    costLine,
    quotaLine: qLine,
    source,
  });
  if (replyIdx >= 0 && (pushRes?.ok || pushRes?.skipped === 'dedup')) {
    lastNotifiedStepIdxByConv.set(cid, replyIdx);
    if (lastNotifiedStepIdxByConv.size > 120) {
      const firstKey = lastNotifiedStepIdxByConv.keys().next().value;
      if (firstKey) lastNotifiedStepIdxByConv.delete(firstKey);
    }
  }
  return pushRes;
}

async function pollBackgroundWatchesOnce() {
  if (bgWatchPollBusy) return;
  if (!bgWatchedConvs.size) {
    if (bgWatchTimer) { clearInterval(bgWatchTimer); bgWatchTimer = null; }
    return;
  }
  bgWatchPollBusy = true;
  try {
    const now = Date.now();
    for (const [cid, w] of [...bgWatchedConvs.entries()]) {
      if (now - w.startedAt > 30 * 60_000) {
        bgWatchedConvs.delete(cid);
        continue;
      }
      try {
        const st = await evaluateConversationState(cid, { checkDesktopApproval: true });
        const { latest, verdict } = st;
        if (verdict.busy) {
          w.seenRunning = true;
          w.stableIdleHits = 0;
          w.fallbackIdleHits = 0;
          w.stableMaxStepIdx = -1;
          w.stableReplyIdx = -1;
          continue;
        }

        const maxStepIdx = Number.isFinite(Number(latest?.maxStepIdx)) ? Number(latest.maxStepIdx) : -1;
        const replyStepIdx = Number.isFinite(Number(latest?.replyStepIdx)) ? Number(latest.replyStepIdx) : -1;
        const hasNewFinalReply = Boolean(verdict.ready && replyStepIdx > w.baselineReplyIdx && latest?.replyText);

        if (hasNewFinalReply) {
          if (w.stableMaxStepIdx === maxStepIdx && w.stableReplyIdx === replyStepIdx) {
            w.stableIdleHits++;
          } else {
            w.stableMaxStepIdx = maxStepIdx;
            w.stableReplyIdx = replyStepIdx;
            w.stableIdleHits = 1;
            w.fallbackIdleHits = 0;
          }
          // Require 2 consecutive clean idle polls (~3s sustained idle) with unchanged step indices
          if (w.stableIdleHits >= 2) {
            bgWatchedConvs.delete(cid);
            // Short settle delay so SQLite WAL flushes cleanly, then final sanity re-check
            await new Promise(r => setTimeout(r, 250));
            // If a brand-new remote turn already replaced the watch during the settle window, yield to it!
            if (bgWatchedConvs.has(cid)) continue;
            const recheck = await evaluateConversationState(cid, { checkDesktopApproval: true });
            if (bgWatchedConvs.has(cid)) continue;
            if (recheck.verdict.busy || !recheck.verdict.ready || recheck.latest?.maxStepIdx !== maxStepIdx) {
              w.seenRunning = true;
              w.stableIdleHits = 0;
              w.fallbackIdleHits = 0;
              w.stableMaxStepIdx = -1;
              w.stableReplyIdx = -1;
              bgWatchedConvs.set(cid, w);
              continue;
            }
            await emitVerifiedTurnFinished(cid, {
              official: recheck.official || st.official,
              latest: recheck.latest || latest,
              baselineReplyIdx: w.baselineReplyIdx,
              fallbackTitle: w.fallbackTitle,
              fallbackExcerpt: w.fallbackExcerpt,
              source: w.source || 'background',
            });
          }
          continue;
        }

        // Not a new final reply yet (still waiting for turn start, cancelled, or tool-only completion)
        w.stableIdleHits = 0;
        if (!w.seenRunning) continue;
        if (w.stableMaxStepIdx === maxStepIdx) {
          w.fallbackIdleHits++;
        } else {
          w.stableMaxStepIdx = maxStepIdx;
          w.fallbackIdleHits = 1;
        }
        if (verdict.isCancelled && w.fallbackIdleHits >= 3) {
          bgWatchedConvs.delete(cid);
          continue;
        }
        // Only fall back after ~9s of uninterrupted clean idle (6 polls * 1.5s)
        if (!verdict.isCancelled && w.fallbackIdleHits >= 6) {
          bgWatchedConvs.delete(cid);
          if (maxStepIdx > w.baselineMaxStepIdx || replyStepIdx > w.baselineReplyIdx) {
            await emitVerifiedTurnFinished(cid, {
              official: st.official,
              latest,
              baselineReplyIdx: w.baselineReplyIdx,
              fallbackTitle: w.fallbackTitle,
              fallbackExcerpt: w.fallbackExcerpt,
              source: w.source || 'background',
            });
          }
        }
      } catch {}
    }
  } finally {
    bgWatchPollBusy = false;
    if (!bgWatchedConvs.size && bgWatchTimer) {
      clearInterval(bgWatchTimer);
      bgWatchTimer = null;
    }
  }
}

function watchBackgroundConversation(convId, optsOrBaseline = -1) {
  const cid = String(convId || '').trim();
  if (!cid) return;
  const opts = (optsOrBaseline && typeof optsOrBaseline === 'object')
    ? optsOrBaseline
    : { baselineReplyIdx: optsOrBaseline };
  const baselineReplyIdx = Number.isFinite(Number(opts.baselineReplyIdx)) ? Number(opts.baselineReplyIdx) : -1;
  const baselineMaxStepIdx = Number.isFinite(Number(opts.baselineMaxStepIdx)) ? Number(opts.baselineMaxStepIdx) : baselineReplyIdx;
  bgWatchedConvs.set(cid, {
    convId: cid,
    baselineReplyIdx,
    baselineMaxStepIdx,
    startedAt: Date.now(),
    seenRunning: Boolean(opts.seenRunning),
    stableIdleHits: 0,
    fallbackIdleHits: 0,
    stableMaxStepIdx: -1,
    stableReplyIdx: -1,
    fallbackTitle: String(opts.fallbackTitle || ''),
    fallbackExcerpt: String(opts.fallbackExcerpt || ''),
    source: String(opts.source || 'background'),
  });
  if (!bgWatchTimer) {
    bgWatchTimer = setInterval(() => { void pollBackgroundWatchesOnce(); }, 1500);
    bgWatchTimer.unref?.();
  }
}

async function sendSilentBackgroundMessage(convId, text, { platform = 'feishu' } = {}) {
  const cid = String(convId || '').trim();
  if (!cid) return { ok: false, error: '未指定目标对话 ID' };
  const cleanText = String(text || '').trim();
  if (!cleanText) return { ok: false, error: '消息内容为空' };
  const before = telemetryEngine.getLatestConversationReply(cid);
  const official = await getOfficialConversation(cid);
  if (!before?.totalSteps && !official?.state?.summary) {
    return { ok: false, uninitialized: true, error: '该对话尚无历史消息（空草稿），请先用 /new 你的需求 创建后台对话，或在桌面发出首条消息后再静默连接' };
  }
  // Deliver via `--as-user` (official sidecar capability) so remote messages appear as normal
  // user bubbles inside the Antigravity conversation instead of hidden agent-to-agent system notes.
  // Note: agentapi forbids combining `--title` with `--as-user`.
  let sendRes = await runAgentApi(['send-message', '--as-user', cid, cleanText]);
  let deliveredAsUser = Boolean(sendRes.ok);
  if (!sendRes.ok) {
    const msgTitle = platform === 'wecom' ? '来自企业微信的远程指令' : '来自飞书的远程指令';
    const fallbackRes = await runAgentApi(['send-message', '--title', msgTitle, cid, cleanText]);
    if (fallbackRes.ok) {
      sendRes = fallbackRes;
      deliveredAsUser = false;
    }
  }
  if (!sendRes.ok) {
    return { ok: false, error: sendRes.error || 'agentapi 后台投递失败' };
  }
  watchBackgroundConversation(cid, {
    baselineReplyIdx: before?.replyStepIdx ?? -1,
    baselineMaxStepIdx: before?.maxStepIdx ?? -1,
  });
  const label = resolveConversationLabel(cid, official?.annotations?.title || official?.state?.summary || '');
  return {
    ok: true,
    mode: 'background',
    submitted: true,
    deliveredAsUser,
    ...label,
  };
}

async function buildRemoteConversationList(limit = 10, { pinnedConvId = '', projectId = '' } = {}) {
  const snap = injectorRef ? await injectorRef.readRemoteSnapshot() : null;
  const desktopConvId = snap?.convId || injectorRef?.getActiveTarget?.()?.convId || extSubagent.readState().activeConversationId || '';
  const effectiveActiveId = String(pinnedConvId || '').trim() || desktopConvId;
  const filterPid = String(projectId || '').trim();
  const fetchSize = filterPid ? 40 : Math.max(12, limit + 6);
  const official = await listOfficialConversations(fetchSize);
  const recentLocal = telemetryEngine.listRecentConversations(fetchSize + 6);
  const localById = new Map(recentLocal.map(x => [x.id, x]));
  const sidebarList = Array.isArray(snap?.sidebarConversations) ? snap.sidebarConversations : [];
  const sidebarById = new Map(sidebarList.map(x => [x.id, x]));

  const merged = [];
  const seen = new Set();
  const pushConv = ({ id, title = '', workspace = '', runState = '', projectId: pid = '', updatedAtMs = 0 }) => {
    const cid = String(id || '').trim();
    if (!cid || seen.has(cid)) return;
    seen.add(cid);
    const local = localById.get(cid);
    const sb = sidebarById.get(cid);
    const meta = telemetryEngine.getConversationMeta(cid);
    const resolvedPid = String(pid || meta?.projectId || local?.projectId || '').trim() || 'outside-of-project';
    const resolvedTitle = (title || meta?.title || local?.title || sb?.title || (cid === desktopConvId ? snap?.title : '') || `未命名对话 (${cid.slice(0, 8)})`).trim();
    const resolvedWs = (workspace || meta?.workspace || local?.workspace || (cid === desktopConvId ? snap?.workspaceHint : '') || '全局对话').trim();
    const running = runState === 'RUN_STATE_RUNNING' || (cid === desktopConvId && Boolean(snap?.busy));
    merged.push({
      id: cid,
      shortId: cid.slice(0, 8),
      title: resolvedTitle.slice(0, 60),
      workspace: resolvedWs,
      workspaceParentLabel: meta?.workspaceParentLabel || local?.workspaceParentLabel || resolvedWs,
      workspacePath: meta?.workspacePath || local?.workspacePath || '',
      projectId: resolvedPid,
      running,
      isActive: Boolean(effectiveActiveId && cid === effectiveActiveId),
      isPinned: Boolean(pinnedConvId && cid === pinnedConvId),
      isDesktopActive: Boolean(desktopConvId && cid === desktopConvId),
      updatedAtMs: updatedAtMs || local?.updatedAtMs || 0,
    });
  };

  for (const c of official) {
    pushConv({
      id: c.id,
      title: c.annotations?.title || c.state?.summary || '',
      runState: c.state?.runState || '',
      projectId: c.metadata?.projectId || '',
      updatedAtMs: Date.parse(c.state?.updateTime || '') || 0,
    });
  }
  for (const r of recentLocal) {
    pushConv({ id: r.id, title: r.title, workspace: r.workspace, projectId: r.projectId || '', updatedAtMs: r.updatedAtMs });
  }
  for (const s of sidebarList) {
    pushConv({ id: s.id, title: s.title });
  }
  if (desktopConvId && !seen.has(desktopConvId)) {
    pushConv({ id: desktopConvId, title: snap?.title || '', workspace: snap?.workspaceHint || '' });
  }
  if (pinnedConvId && !seen.has(pinnedConvId)) {
    pushConv({ id: pinnedConvId });
  }

  const filtered = filterPid
    ? merged.filter(c => (c.projectId || 'outside-of-project') === filterPid)
    : merged;

  let items = filtered.slice(0, limit);
  if (!filterPid && effectiveActiveId && !items.some(x => x.id === effectiveActiveId)) {
    const activeItem = filtered.find(x => x.id === effectiveActiveId);
    if (activeItem) items = [activeItem, ...items.slice(0, limit - 1)];
  }
  const activeLabel = resolveConversationLabel(effectiveActiveId, effectiveActiveId === desktopConvId ? (snap?.title || '') : '', effectiveActiveId === desktopConvId ? (snap?.workspaceHint || '') : '');
  return {
    active: activeLabel,
    isPinned: Boolean(pinnedConvId),
    desktopConvId,
    projectId: filterPid,
    conversations: items,
  };
}

async function buildRemoteProjectList(limit = 8, { pinnedConvId = '' } = {}) {
  const full = await buildRemoteConversationList(50, { pinnedConvId });
  const convs = Array.isArray(full?.conversations) ? full.conversations : [];
  const activeConvId = full?.active?.convId || '';
  const byPid = new Map();

  for (const c of convs) {
    const pid = String(c.projectId || '').trim() || 'outside-of-project';
    const isGlobal = pid === 'outside-of-project';
    const baseName = isGlobal ? '全局对话' : (c.workspace && c.workspace !== '全局对话' && c.workspace !== 'Global' ? c.workspace : `项目 ${pid.slice(0, 8)}`);
    const parentName = isGlobal ? '全局对话' : (c.workspaceParentLabel && c.workspaceParentLabel !== '全局对话' && c.workspaceParentLabel !== 'Global' ? c.workspaceParentLabel : baseName);
    let grp = byPid.get(pid);
    if (!grp) {
      grp = {
        projectId: pid,
        isGlobal,
        baseName,
        parentName,
        name: baseName,
        pathHint: c.workspacePath || '',
        convCount: 0,
        runningCount: 0,
        isCurrent: false,
        updatedAtMs: c.updatedAtMs || 0,
        latestConvId: c.id,
        latestConvTitle: c.title,
        conversations: [],
      };
      byPid.set(pid, grp);
    }
    grp.convCount++;
    if (c.running) grp.runningCount++;
    if (activeConvId && c.id === activeConvId) grp.isCurrent = true;
    if ((c.updatedAtMs || 0) > grp.updatedAtMs) {
      grp.updatedAtMs = c.updatedAtMs || 0;
      grp.latestConvId = c.id;
      grp.latestConvTitle = c.title;
    }
    if (!grp.pathHint && c.workspacePath) grp.pathHint = c.workspacePath;
    if (grp.baseName.startsWith('项目 ') && baseName && !baseName.startsWith('项目 ')) {
      grp.baseName = baseName;
      grp.parentName = parentName;
      grp.name = baseName;
    }
    if (grp.conversations.length < 6) {
      grp.conversations.push(c);
    }
  }

  // Disambiguate projects sharing the same folder basename (e.g. gemini/pipe vs Desktop/pipe)
  const nameCounts = new Map();
  for (const g of byPid.values()) {
    const k = g.baseName.toLowerCase();
    nameCounts.set(k, (nameCounts.get(k) || 0) + 1);
  }
  for (const g of byPid.values()) {
    if (!g.isGlobal && (nameCounts.get(g.baseName.toLowerCase()) || 0) > 1 && g.parentName) {
      g.name = g.parentName;
    }
  }

  const projects = [...byPid.values()]
    .sort((a, b) => ((b.updatedAtMs || 0) - (a.updatedAtMs || 0)) || (b.convCount - a.convCount))
    .slice(0, Math.max(1, Number(limit) || 8));

  return {
    active: full.active,
    isPinned: full.isPinned,
    desktopConvId: full.desktopConvId,
    projects,
  };
}

function getActiveRemoteTargetSummary(pinnedConvId = '') {
  const t = injectorRef?.getActiveTarget?.() || { convId: '', pageTitle: '', pageCount: 0 };
  const desktopCid = t.convId || extSubagent.readState().activeConversationId || '';
  const sepIdx = t.pageTitle ? t.pageTitle.lastIndexOf(' - ') : -1;
  const fallbackTitle = sepIdx > 0 ? t.pageTitle.slice(0, sepIdx).trim() : (t.pageTitle || '');
  const fallbackWsRaw = sepIdx > 0 ? t.pageTitle.slice(sepIdx + 3).trim() : '';
  const fallbackWs = /^Outside of Project$/i.test(fallbackWsRaw) ? '全局对话' : fallbackWsRaw;
  const desktopLabel = resolveConversationLabel(desktopCid, fallbackTitle, fallbackWs);
  const pinned = String(pinnedConvId || '').trim();
  const label = pinned ? resolveConversationLabel(pinned) : desktopLabel;
  return {
    ...label,
    mode: pinned ? 'silent-pin' : 'follow-desktop',
    pinnedConvId: pinned,
    desktopConvId: desktopCid,
    desktopTitle: desktopLabel.title,
    backgroundCapable: Boolean(resolveAgentApiExec() && buildConvServiceHeaders()),
    connected: Boolean(pinned ? (resolveAgentApiExec() || t.pageCount > 0) : t.pageCount > 0),
    pageCount: t.pageCount,
  };
}

const imBridge = createImBridgeManager({
  configDir: getConfigDir(),
  getSettings: () => settingsStore.read(),
  getActiveTarget: pinnedConvId => getActiveRemoteTargetSummary(pinnedConvId),
  updateSettings: patch => {
    const next = settingsStore.update(patch || {});
    sidecarRev++;
    void injectorRef?.tick();
    return next;
  },
  onChanged: () => {
    sidecarRev++;
  },
  getRemoteRuntime: () => ({
    resolveConversation: async convId => {
      const official = await getOfficialConversation(convId);
      return resolveConversationLabel(convId, official?.annotations?.title || official?.state?.summary || '');
    },
    getActiveConversation: async ({ targetConvId = '' } = {}) => {
      const pinned = String(targetConvId || '').trim();
      if (pinned) {
        const official = await getOfficialConversation(pinned);
        return { ...resolveConversationLabel(pinned, official?.annotations?.title || official?.state?.summary || ''), mode: 'background' };
      }
      const snap = injectorRef ? await injectorRef.readRemoteSnapshot() : null;
      const cid = snap?.convId || injectorRef?.getActiveTarget?.()?.convId || '';
      return { ...resolveConversationLabel(cid, snap?.title || '', snap?.workspaceHint || ''), mode: 'desktop' };
    },
    listConversations: async ({ pinnedConvId = '', projectId = '' } = {}) => await buildRemoteConversationList(10, { pinnedConvId, projectId }),
    listProjects: async ({ pinnedConvId = '' } = {}) => await buildRemoteProjectList(8, { pinnedConvId }),
    openConversationOnDesktop: async convId => {
      if (!injectorRef) return { ok: false, error: '页面桥接未就绪' };
      const res = await injectorRef.switchRemoteConversation(convId);
      if (!res?.ok) return res;
      const label = resolveConversationLabel(res.convId || convId, res.title || '', res.workspaceHint || '');
      sidecarRev++;
      void injectorRef.tick();
      return { ...res, ...label };
    },
    newConversation: async (initialPrompt = '', { title = '', projectId = '', model = '', platform = 'feishu' } = {}) => {
      const cleanPrompt = String(initialPrompt || '').trim();
      if (cleanPrompt && buildConvServiceHeaders()) {
        const created = await createOfficialConversation({ prompt: cleanPrompt, title, projectId, model });
        if (created.ok) {
          watchBackgroundConversation(created.convId, -1);
          const label = resolveConversationLabel(created.convId, created.title || title || '新后台对话');
          sidecarRev++;
          return { ok: true, mode: 'background', submitted: true, ...label };
        }
        return created;
      }
      if (!buildConvServiceHeaders()) {
        if (!injectorRef) return { ok: false, error: '未检测到本地 Antigravity 服务且页面桥接未就绪' };
        const res = await injectorRef.createRemoteConversation(cleanPrompt);
        if (!res?.ok) return res;
        const label = resolveConversationLabel(res.convId || '', res.title || '新对话', res.workspaceHint || '');
        sidecarRev++;
        void injectorRef.tick();
        return { ...res, mode: 'desktop', ...label };
      }
      return { ok: true, pendingPrompt: true, mode: 'background' };
    },
    sendPrompt: async (text, { targetConvId = '', platform = 'feishu' } = {}) => {
      const pinned = String(targetConvId || '').trim();
      const desktopTarget = injectorRef?.getActiveTarget?.()?.convId || '';
      const destConvId = pinned || desktopTarget;
      // Silent background delivery via official agentapi send-message (zero desktop UI switching / zero focus stealing!)
      if (destConvId && resolveAgentApiExec()) {
        const bgRes = await sendSilentBackgroundMessage(destConvId, text, { platform });
        if (bgRes.ok) return bgRes;
        // If targeting the currently open empty desktop draft, gracefully fall back to DOM composer once
        if (!pinned && bgRes.uninitialized && injectorRef) {
          const domRes = await injectorRef.sendRemotePrompt(text, { submit: true });
          if (!domRes?.ok) return domRes;
          const label = resolveConversationLabel(domRes.convId || '', domRes.title || '', domRes.workspaceHint || '');
          return { ...domRes, mode: 'desktop', ...label };
        }
        if (pinned || destConvId !== desktopTarget) return bgRes;
      }
      if (!injectorRef) return { ok: false, error: '页面桥接未就绪且未检测到 agentapi' };
      const res = await injectorRef.sendRemotePrompt(text, { submit: true });
      if (!res?.ok) return res;
      const label = resolveConversationLabel(res.convId || '', res.title || '', res.workspaceHint || '');
      return { ...res, mode: 'desktop', ...label };
    },
    triggerAction: async (kind, { targetConvId = '' } = {}) => {
      if (!injectorRef) return { ok: false, error: '页面桥接未就绪' };
      const pinned = String(targetConvId || '').trim();
      if (pinned) {
        const desktopCid = injectorRef.getActiveTarget?.()?.convId || '';
        if (desktopCid && desktopCid !== pinned) {
          const pinLabel = resolveConversationLabel(pinned);
          const deskLabel = resolveConversationLabel(desktopCid);
          return {
            ok: false,
            error: `当前手机后台锁定的是「${pinLabel.title}」，而桌面显示的是「${deskLabel.title}」；为避免误操作桌面，请先发 /open 在桌面打开锁定对话，或发 /use auto 解除锁定后再执行`,
          };
        }
      }
      return await injectorRef.triggerRemoteAction(kind);
    },
    captureScreenshot: async (opts = {}) => (injectorRef ? await injectorRef.captureRemoteScreenshot(opts) : { ok: false, error: '页面桥接未就绪' }),
    toggleDsh: async (wantOn, { targetConvId = '' } = {}) => {
      const snap = injectorRef ? await injectorRef.readRemoteSnapshot() : null;
      const cid = String(targetConvId || '').trim() || snap?.convId || '';
      if (wantOn && !settingsStore.read().extSubagentEnabled) {
        const next = settingsStore.update({ extSubagentEnabled: true });
        extSubagent.syncFromSettings(next);
      }
      if (cid) extSubagent.setConversationOverride(cid, wantOn ? 'on' : 'off');
      else extSubagent.setDraftOverride(wantOn ? 'on' : 'off');
      sidecarRev++;
      void injectorRef?.tick();
      return { ok: true };
    },
    getStatusMarkdown: async ({ targetConvId = '' } = {}) => {
      const pinned = String(targetConvId || '').trim();
      const snap = injectorRef ? await injectorRef.readRemoteSnapshot() : null;
      const desktopCid = snap?.convId || extSubagent.readState().activeConversationId || '';
      const cid = pinned || desktopCid;
      const official = cid ? await getOfficialConversation(cid) : null;
      const latest = cid ? telemetryEngine.getLatestConversationReply(cid) : null;
      const runningChildCount = cid ? await countRunningChildConversations(cid) : 0;
      const label = resolveConversationLabel(
        cid,
        official?.annotations?.title || official?.state?.summary || (cid === desktopCid ? snap?.title : '') || '',
        cid === desktopCid ? (snap?.workspaceHint || '') : '',
      );
      const ctx = telemetryEngine.getConversationMetrics(cid);
      const quotas = await telemetryEngine.fetchQuota();
      const usage = readUsageCached(false);
      const dsh = extSubagent.getSnapshot(cid);
      const pendingBgCount = latest?.pendingBackgroundTasks?.length || 0;
      const runningDshCount = Number(dsh?.runningCount) || 0;
      const isRunning = official?.state?.runState === 'RUN_STATE_RUNNING'
        || Boolean(ctx?.activity?.running)
        || Boolean(latest?.hasRunning)
        || pendingBgCount > 0
        || runningChildCount > 0
        || runningDshCount > 0
        || (cid === desktopCid && Boolean(snap?.busy));
      const waitingApproval = cid === desktopCid && Boolean(snap?.waitingApproval);
      const busyDetail = ctx?.activity?.activeTool?.label
        || (pendingBgCount > 0 ? `等待 ${pendingBgCount} 个后台任务` : '')
        || (runningChildCount > 0 ? `等待 ${runningChildCount} 个内置子代理` : '')
        || (runningDshCount > 0 ? `等待 ${runningDshCount} 个 DSH 子代理` : '');
      const stLabel = waitingApproval
        ? `⚠️ 等待审批 (${snap.approvalLabel || '请确认'})`
        : isRunning
          ? `⚡ 正在后台执行${busyDetail ? `（${busyDetail}）` : ''}`
          : '✅ 空闲待命';
      const modeLabel = pinned
        ? '🔇 后台静默锁定（不切换、不打扰电脑桌面）'
        : '🖥️ 后台静默投递 · 默认跟随桌面当前对话';
      const qLines = formatQuotaLine(quotas);
      const todayUsd = Number(usage?.totals?.today?.costUsd ?? usage?.today?.costUsd ?? 0);
      const usedK = Math.round((ctx?.usedContext || 0) / 1000);
      const modelLabel = ctx?.modelName || (cid === desktopCid ? snap?.modelName : '') || '';
      const lines = [
        `- **连接模式**：${modeLabel}`,
        `- **当前连接对话**：${label.title}（${label.workspace}${label.shortId ? ` · \`${label.shortId}\`` : ''}）`,
        `- **运行状态**：${stLabel}`,
        modelLabel ? `- **当前模型**：${modelLabel}` : '',
        ctx?.contextPct !== undefined ? `- **上下文占比**：${Math.round(ctx.contextPct)}% (${usedK}K)` : '',
        qLines ? `- **配额余量**：${qLines}` : '',
        `- **今日预估花费**：$${todayUsd.toFixed(4)}`,
        `- **外部 DSH 子代理**：${dsh.effective ? `已开启 (${dsh.dshModelKey || '自动'}) · 运行中 ${dsh.runningCount || 0}` : '已关闭'}`,
        '',
        '💡 `/list` 查对话 · `/use 序号` 后台静默锁定 · `/new 需求` 后台新建 · `/use auto` 恢复跟随桌面',
      ].filter(x => x !== '');
      return lines.join('\n');
    },
  }),
});
imBridge.syncFromSettings(settingsStore.read());

function bumpAckRev(payload) {
  const r = Number(payload?.clientRev);
  if (Number.isInteger(r) && r > ackClientRev) ackClientRev = r;
}

function readUsageCached(force = false) {
  const now = Date.now();
  if (!force && cachedUsage && now - cachedUsageAt < 15_000) return cachedUsage;
  cachedUsage = telemetryEngine.getUsageDashboard();
  cachedUsageAt = now;
  return cachedUsage;
}

function buildConvMonitor(convId, { allowLatest = true, dshSnap = null } = {}) {
  const cid = String(convId || '').trim();
  const mainAttr = telemetryEngine.getConversationAttribution(cid, { allowLatest });
  const effCid = mainAttr?.conversationId || cid;
  const snap = dshSnap || extSubagent.getSnapshot(effCid);
  return buildTaskMonitorSnapshot({ mainAttr, dshSnapshot: snap });
}

function getPluginsDiskSignature() {
  const pluginsDir = join(homedir(), '.gemini', 'config', 'plugins');
  const configPath = join(homedir(), '.gemini', 'config', 'config.json');
  let pMtime = 0;
  let pCount = 0;
  let cMtime = 0;
  try {
    const st = statSync(pluginsDir);
    pMtime = Math.floor(st.mtimeMs || 0);
    pCount = readdirSync(pluginsDir).length;
  } catch {}
  try {
    const st = statSync(configPath);
    cMtime = Math.floor(st.mtimeMs || 0);
  } catch {}
  return `${pMtime}:${pCount}:${cMtime}`;
}

async function refreshLiveDomSignals(force = false) {
  const now = Date.now();
  if (!injectorRef || typeof injectorRef.probeLiveDom !== 'function') return lastLiveDomSignals;
  if (!force && lastLiveDomSignals && now - lastLiveDomProbedAt < 10_000) return lastLiveDomSignals;
  if (liveDomProbeInFlight) return liveDomProbeInFlight;
  liveDomProbeInFlight = (async () => {
    try {
      const domSignals = await injectorRef.probeLiveDom();
      if (domSignals && typeof domSignals === 'object') {
        lastLiveDomSignals = domSignals;
        lastLiveDomProbedAt = Date.now();
      }
    } catch {} finally {
      liveDomProbeInFlight = null;
    }
    return lastLiveDomSignals;
  })();
  return liveDomProbeInFlight;
}

const RESIDUE_TARGET_TO_MODULE = {
  reveal: 'revealFile',
  capsule: 'contextCapsule',
  effort: 'modelPicker',
  i18n: 'chinese',
  theme: 'appearance',
};

async function cleanupOrphanResidueOnServer(rawTarget = 'all') {
  const curReport = readConflictsCached(true);
  const activeStaticModules = new Set(
    (curReport?.conflicts || [])
      .filter(c => c.sourceType === 'plugin' && c.sourceEnabled)
      .map(c => c.moduleId),
  );
  const requested = Array.isArray(rawTarget)
    ? rawTarget
    : String(rawTarget || 'all').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
  const candidateTargets = requested.includes('all') || requested.length === 0
    ? Object.keys(RESIDUE_TARGET_TO_MODULE)
    : requested.filter(t => Object.prototype.hasOwnProperty.call(RESIDUE_TARGET_TO_MODULE, t));
  const safeTargets = candidateTargets.filter(t => !activeStaticModules.has(RESIDUE_TARGET_TO_MODULE[t]));

  if (!safeTargets.length) {
    return {
      ok: false,
      error: '对应插件当前仍处于启用状态，请先在 Antigravity「自定义 / 插件」中停用或移除后再清理页面残留',
      cleanedGlobals: [],
      cleanedNodes: [],
      conflicts: curReport,
      settings: settingsStore.read(),
    };
  }
  if (!injectorRef || typeof injectorRef.cleanupOrphanedResidue !== 'function') {
    return {
      ok: false,
      error: '页面调试通道尚未就绪，请按 Ctrl+R / ⌘R 重载窗口释放旧插件残留',
      cleanedGlobals: [],
      cleanedNodes: [],
      conflicts: curReport,
      settings: settingsStore.read(),
    };
  }
  const cleanRes = await injectorRef.cleanupOrphanedResidue(safeTargets);
  if (cleanRes?.probe && typeof cleanRes.probe === 'object') {
    lastLiveDomSignals = cleanRes.probe;
    lastLiveDomProbedAt = Date.now();
  } else {
    await refreshLiveDomSignals(true);
  }
  invalidateConflictsCache();
  const nextReport = readConflictsCached(true);
  sidecarRev++;
  void injectorRef?.tick();
  return {
    ok: true,
    cleanedGlobals: cleanRes?.cleanedGlobals || [],
    cleanedNodes: cleanRes?.cleanedNodes || [],
    conflicts: nextReport,
    settings: settingsStore.read(),
  };
}

function readConflictsCached(force = false) {
  const now = Date.now();
  const diskSig = getPluginsDiskSignature();
  const diskChanged = Boolean(lastPluginsDiskSig && diskSig !== lastPluginsDiskSig);
  if (diskChanged) {
    cachedConflicts = null;
    void refreshLiveDomSignals(true);
  }
  lastPluginsDiskSig = diskSig;
  if (!force && !diskChanged && cachedConflicts && now - cachedConflictsAt < 12_000) return cachedConflicts;
  const curSettings = settingsStore.read();
  cachedConflicts = scanPluginConflicts({
    settings: curSettings,
    liveDomSignals: lastLiveDomSignals,
  });
  const detectedVer = cachedConflicts?.officialStatus?.installedVersion || '';
  const detectedSrc = cachedConflicts?.officialStatus?.source || '';
  const savedVer = String(curSettings.lastSeenOfficialVersion || '').trim();
  const curMaj = Number.parseInt(detectedVer.split('.')[0], 10) || 0;
  const savedMaj = Number.parseInt(savedVer.split('.')[0], 10) || 0;
  const shouldMigrateLegacyElectronVer = Boolean(
    detectedVer && detectedSrc !== 'electron-version-file' && savedVer && savedMaj >= 30 && curMaj > 0 && curMaj < 10
  );
  if (detectedVer && (!savedVer || shouldMigrateLegacyElectronVer)) {
    settingsStore.update({ lastSeenOfficialVersion: detectedVer });
  }
  cachedConflictsAt = now;
  return cachedConflicts;
}

function enterSafeMode() {
  const patch = {};
  for (const m of MODULES_CATALOG) patch[m.settingKey] = false;
  const next = settingsStore.update(patch);
  extSubagent.syncFromSettings(next);
  extSubagent.stopAllJobs();
  imBridge.syncFromSettings(next);
  imBridge.stopAll();
  invalidateConflictsCache();
  sidecarRev++;
  const rep = readConflictsCached(true);
  void injectorRef?.tick();
  return { ok: true, settings: next, conflicts: rep };
}

async function performSafeUninstall({ removeUserData = false } = {}) {
  const targetDir = resolve(pluginRootDir);
  const normLower = targetDir.replace(/\\/g, '/').toLowerCase();
  if (basename(targetDir) !== 'agy-beautify' || !normLower.includes('/.gemini/config/plugins/agy-beautify')) {
    return { ok: false, error: '安全校验未通过：目标目录不是标准的 agy-beautify 插件目录，已中止删除' };
  }

  // 1. Fully restore original official shortcuts (keepDebugPort: false) & user env vars
  try {
    const cleanSettings = settingsStore.update({
      noTunEnabled: false,
      noTunStartMenuShortcut: false,
      noTunSyncUserEnv: false,
      noTunShortcutBootstrapped: true,
      noTunNoticeDismissed: true,
    });
    await proxyBridge.applySettings(cleanSettings, { keepDebugPort: false });
  } catch {}

  // 2. Clean launcher artifacts (and optionally user config/wallpapers)
  try {
    const launcherDir = getProxyLauncherDir(getConfigDir());
    if (existsSync(launcherDir)) rmSync(launcherDir, { recursive: true, force: true });
    if (removeUserData) {
      const cfgDir = getConfigDir();
      if (basename(cfgDir) === 'agy-beautify' && existsSync(cfgDir)) {
        rmSync(cfgDir, { recursive: true, force: true });
      }
    }
  } catch {}

  // 3. Dispose live CDP UI/CSS/i18n cleanly before removing plugin folder
  try { imBridge.stopAll(); } catch {}
  try { await injectorRef?.stop(); } catch {}

  // 4. Spawn detached post-exit folder remover so locked files are cleanly deleted after sidecar exits
  if (process.platform === 'win32') {
    const psCmd = `Start-Sleep -Milliseconds 1100; if (Test-Path -LiteralPath $env:AGY_DEL_DIR) { Remove-Item -LiteralPath $env:AGY_DEL_DIR -Recurse -Force -ErrorAction SilentlyContinue }`;
    const child = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-Command', psCmd],
      { env: { ...process.env, AGY_DEL_DIR: targetDir }, detached: true, stdio: 'ignore', windowsHide: true },
    );
    child.unref();
  } else {
    const child = spawn(
      '/bin/sh',
      ['-c', 'sleep 1.1; rm -rf -- "$1"', 'sh', targetDir],
      { detached: true, stdio: 'ignore' },
    );
    child.unref();
  }

  setTimeout(() => { triggerShutdown?.('uninstalled'); }, 250);
  return {
    ok: true,
    removedDir: targetDir,
    removedUserData: Boolean(removeUserData),
    message: '✓ 已还原系统快捷方式/环境变量并卸载 AGY Beautify（零残留）。重启 Antigravity 即可完全移除侧边栏入口。',
  };
}

function invalidateConflictsCache() {
  cachedConflicts = null;
  cachedConflictsAt = 0;
}

function maybeBootstrapNoTunShortcut(curSettings) {
  if (process.platform !== 'win32' && process.platform !== 'darwin' && process.platform !== 'linux') return;
  if (!curSettings?.onboardingCompleted) return;
  if (curSettings.noTunEnabled !== true || curSettings.noTunModuleEnabled === false) return;
  if (curSettings.noTunShortcutBootstrapped) return;
  void proxyBridge.ensureDesktopShortcut(curSettings).then(res => {
    settingsStore.update({ noTunShortcutBootstrapped: true });
    if (res?.ok && res.desktopShortcut) {
      sidecarRev++;
      void injectorRef?.tick();
    }
  }).catch(() => {});
}

function getWallpaperCatalogForPage() {
  return listWallpapers().map(({ id, name, tone, builtin, kind, dataUri }) => ({
    id,
    name,
    tone: tone || 'both',
    builtin: Boolean(builtin),
    kind,
    // Inline tiny SVG data URIs (~1.5KB each) so switching built-in wallpapers/presets is 0ms instant!
    dataUri: kind === 'svg' ? dataUri : '',
  }));
}

const APPEARANCE_PRESET_KEYS = new Set([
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

function handleInvoke(payload = {}) {
  const { action, raw, replyId } = payload;

  // Modular Onboarding Wizard & Conflict Detector Actions
  if (action === 'reportLiveDomSignals') {
    if (payload.signals && typeof payload.signals === 'object') {
      lastLiveDomSignals = payload.signals;
      invalidateConflictsCache();
    }
    const rep = readConflictsCached(true);
    void injectorRef?.tick();
    return { replyId, silent: true, data: rep };
  }
  if (action === 'scanConflicts') {
    if (payload.signals && typeof payload.signals === 'object') {
      lastLiveDomSignals = payload.signals;
    }
    const rep = readConflictsCached(true);
    void injectorRef?.tick();
    return { replyId, silent: true, data: rep };
  }
  if (action === 'completeOnboarding') {
    bumpAckRev(payload);
    const modPatch = payload.patch && typeof payload.patch === 'object' ? { ...payload.patch } : {};
    const next = settingsStore.update({
      ...modPatch,
      onboardingCompleted: true,
      onboardingVersion: ONBOARDING_VERSION,
    });
    extSubagent.syncFromSettings(next);
    imBridge.syncFromSettings(next);
    invalidateConflictsCache();
    sidecarRev++;
    maybeBootstrapNoTunShortcut(next);
    void injectorRef?.tick();
    const enabledCount = MODULES_CATALOG.filter(m => next[m.settingKey] !== false).length;
    return {
      replyId,
      data: { ok: true, settings: next, conflicts: readConflictsCached(true) },
      message: `✓ 已保存你的 DIY 模块组合（已启用 ${enabledCount}/${MODULES_CATALOG.length} 项模块），随时可在「模块 DIY」或侧边栏调整`,
      isError: false,
    };
  }
  if (action === 'applyModules') {
    bumpAckRev(payload);
    const modPatch = payload.patch && typeof payload.patch === 'object' ? { ...payload.patch } : {};
    const next = settingsStore.update(modPatch);
    extSubagent.syncFromSettings(next);
    imBridge.syncFromSettings(next);
    invalidateConflictsCache();
    sidecarRev++;
    if (next.onboardingCompleted && next.noTunEnabled === true && next.noTunModuleEnabled !== false && !next.noTunShortcutBootstrapped) {
      maybeBootstrapNoTunShortcut(next);
    }
    const rep = readConflictsCached(true);
    void injectorRef?.tick();
    return {
      replyId,
      data: { ok: true, settings: next, conflicts: rep },
      message: payload.toast || '',
      silent: !payload.toast,
      isError: false,
    };
  }

  if (action === 'enterSafeMode') {
    const res = enterSafeMode();
    return {
      replyId,
      data: res,
      message: `🛡️ 已进入安全模式（全部 ${MODULES_CATALOG.length} 项模块已静音），Antigravity 已恢复原生外观，可随时重新勾选启用`,
      isError: false,
    };
  }
  if (action === 'ackOfficialVersion') {
    const ver = String(payload.version || '').trim().slice(0, 40);
    if (ver) settingsStore.update({ lastSeenOfficialVersion: ver });
    invalidateConflictsCache();
    sidecarRev++;
    void injectorRef?.tick();
    return { replyId, silent: true, data: readConflictsCached(true) };
  }
  if (action === 'cleanupOrphanResidue') {
    return cleanupOrphanResidueOnServer(payload.target || 'all').then(res => {
      const cleanedTotal = (res.cleanedGlobals?.length || 0) + (res.cleanedNodes?.length || 0);
      return {
        replyId,
        data: res,
        message: res.ok
          ? (cleanedTotal > 0 ? `✓ 已清理 ${cleanedTotal} 处旧插件页面残留，冲突已解除！` : '✓ 当前窗口已无对应残留，可刷新确认')
          : (res.error || '清理残留失败'),
        isError: !res.ok,
      };
    });
  }
  if (action === 'uninstallPlugin') {
    return performSafeUninstall({ removeUserData: Boolean(payload.removeUserData) }).then(res => ({
      replyId,
      data: res,
      message: res.ok ? res.message : `卸载失败：${res.error}`,
      isError: !res.ok,
    }));
  }

  // External CLI Subagent Orchestrator Actions (Conversation-Attached Drawer)
  if (action === 'extSubagentSyncConv') {
    const convId = String(payload.conversationId || '').trim();
    if (convId && extSubagent.readState().activeConversationId !== convId) {
      extSubagent.updateState({ activeConversationId: convId });
    }
    sidecarRev++;
    void injectorRef?.tick();
    return {
      replyId,
      silent: true,
      data: { ok: true, extSubagent: extSubagent.getSnapshot(convId, { strictConversation: true }) },
      isError: false,
    };
  }
  if (action === 'extSubagentToggleSession') {
    bumpAckRev(payload);
    const convId = String(payload.conversationId || '').trim();
    const wantOn = Boolean(payload.enabled);
    if (wantOn && !settingsStore.read().extSubagentEnabled) {
      const nextSet = settingsStore.update({ extSubagentEnabled: true });
      extSubagent.syncFromSettings(nextSet);
    }
    if (convId) {
      extSubagent.setConversationOverride(convId, wantOn ? 'on' : 'off');
    } else {
      extSubagent.setDraftOverride(wantOn ? 'on' : 'off');
    }
    sidecarRev++;
    void injectorRef?.tick();
    const snap = extSubagent.getSnapshot(convId, { strictConversation: true });
    return {
      replyId,
      data: { ok: true, extSubagent: snap, settings: settingsStore.read() },
      message: convId
        ? (wantOn
          ? '🤖 当前会话已开启外部子代理（主模型现在可调度 DeepSeek Harness CLI）'
          : '🔒 当前会话已关闭外部子代理（主模型仅可使用 Antigravity 内置子代理）')
        : (wantOn
          ? '🤖 新对话草稿已预设开启外部子代理（发送首条消息时自动绑定生效）'
          : '🔒 新对话草稿已预设关闭外部子代理（发送首条消息时自动绑定生效）'),
      isError: false,
    };
  }
  if (action === 'extSubagentToggleGlobal') {
    bumpAckRev(payload);
    const wantOn = Boolean(payload.enabled);
    const nextSet = settingsStore.update({
      ...(wantOn ? { extSubagentEnabled: true } : {}),
      extSubagentGlobalEnabled: wantOn,
    });
    extSubagent.syncFromSettings(nextSet);
    sidecarRev++;
    void injectorRef?.tick();
    return {
      replyId,
      data: { ok: true, extSubagent: extSubagent.getSnapshot(payload.conversationId || ''), settings: nextSet },
      message: wantOn ? '✓ 已开启全局默认外部子代理（所有新会话默认可调度 DeepSeek CLI）' : '✓ 已关闭全局默认外部子代理',
      isError: false,
    };
  }
  if (action === 'extSubagentSetPolicy') {
    bumpAckRev(payload);
    const patch = {};
    if (typeof payload.permissionMode === 'string') patch.extSubagentPermissionMode = payload.permissionMode;
    if (typeof payload.provider === 'string') patch.extSubagentProvider = payload.provider.trim();
    if (typeof payload.model === 'string') patch.extSubagentModel = payload.model.trim();
    if (typeof payload.modelKey === 'string' && payload.modelKey.includes('::')) {
      const idx = payload.modelKey.indexOf('::');
      patch.extSubagentProvider = payload.modelKey.slice(0, idx).trim();
      patch.extSubagentModel = payload.modelKey.slice(idx + 2).trim();
      patch.extSubagentBackend = resolveBackendForProvider(patch.extSubagentProvider, settingsStore.read().extSubagentBackend);
    }
    if (typeof payload.routingPolicy === 'string') patch.extSubagentRoutingPolicy = payload.routingPolicy;
    if (typeof payload.orchestrationMode === 'string') patch.extSubagentOrchestrationMode = payload.orchestrationMode;
    if (typeof payload.autoSessionReuse === 'boolean') patch.extSubagentAutoReuseSession = payload.autoSessionReuse;
    const reqImageChannelMode = payload.imageChannelMode !== undefined ? payload.imageChannelMode : payload.extSubagentImageChannelMode;
    if (reqImageChannelMode !== undefined) {
      const legacyMode = typeof payload.lockImageRole === 'boolean'
        ? payload.lockImageRole
        : (typeof payload.extSubagentLockImageRole === 'boolean' ? payload.extSubagentLockImageRole : false);
      const mode = ['default', 'dsh-image', 'gemini-web'].includes(reqImageChannelMode)
        ? reqImageChannelMode
        : (legacyMode ? 'dsh-image' : 'default');
      patch.extSubagentImageChannelMode = mode;
      patch.extSubagentLockImageRole = mode === 'dsh-image';
    } else if (typeof payload.lockImageRole === 'boolean' || typeof payload.extSubagentLockImageRole === 'boolean') {
      const legacyBool = typeof payload.lockImageRole === 'boolean' ? payload.lockImageRole : payload.extSubagentLockImageRole;
      patch.extSubagentImageChannelMode = legacyBool ? 'dsh-image' : 'default';
      patch.extSubagentLockImageRole = legacyBool;
    }
    if (typeof payload.customDirective === 'string') patch.extSubagentCustomDirective = payload.customDirective;
    if (typeof payload.authMode === 'string') patch.extSubagentAuthMode = payload.authMode;
    if (typeof payload.dshCliPath === 'string') patch.extSubagentDshPath = payload.dshCliPath.trim();
    if (payload.maxConcurrent !== undefined) patch.extSubagentMaxConcurrent = Number(payload.maxConcurrent);
    if (payload.cooldownSec !== undefined) patch.extSubagentCooldownSec = Number(payload.cooldownSec);
    if (Array.isArray(payload.allowedModels)) patch.extSubagentAllowedModels = payload.allowedModels;
    if (Array.isArray(payload.rolePresets)) patch.extSubagentRolePresets = payload.rolePresets;
    const nextSet = settingsStore.update(patch);
    extSubagent.syncFromSettings(nextSet);
    sidecarRev++;
    void injectorRef?.tick();
    return {
      replyId,
      data: { ok: true, extSubagent: extSubagent.getSnapshot(payload.conversationId || '', { forceDetect: Boolean(patch.extSubagentDshPath) }), settings: nextSet },
      message: '✓ 已更新子代理模型与编排策略',
      isError: false,
    };
  }
  if (action === 'extSubagentResetBreaker') {
    extSubagent.resetCircuitBreaker(payload.provider || '');
    sidecarRev++;
    void injectorRef?.tick();
    return {
      replyId,
      data: { ok: true, extSubagent: extSubagent.getSnapshot(payload.conversationId || '') },
      message: '✓ 已重置风控熔断冷却',
      isError: false,
    };
  }
  if (action === 'extSubagentResetSessions') {
    extSubagent.resetStickySessions(payload.conversationId || '');
    sidecarRev++;
    void injectorRef?.tick();
    return {
      replyId,
      data: { ok: true, extSubagent: extSubagent.getSnapshot(payload.conversationId || '') },
      message: '✓ 已清空当前热会话缓存，下次调度将开启干净新上下文',
      isError: false,
    };
  }
  if (action === 'extSubagentPing') {
    return extSubagent.ping({
      provider: payload.provider || '',
      model: payload.model || '',
      modelKey: payload.modelKey || '',
      authMode: payload.authMode || '',
    }).then(res => ({
      replyId,
      data: { ok: res.ok, ping: res, extSubagent: extSubagent.getSnapshot(payload.conversationId || '') },
      message: res.ok
        ? `✓ 连通成功！${res.provider ? res.provider + '::' : ''}${res.model}${res.isFreeModel ? ' [免费 0x]' : ''} (${(res.latencyMs / 1000).toFixed(1)}s)`
        : `✗ 连通测试失败：${res.error}`,
      isError: !res.ok,
    }));
  }
  if (action === 'extSubagentManualRun') {
    return extSubagent.runTask({
      task: payload.task || '',
      conversationId: payload.conversationId || '',
      cwd: payload.cwd || '',
      sessionId: payload.sessionId || '',
      newSession: Boolean(payload.newSession),
      provider: payload.provider || '',
      model: payload.model || '',
      modelKey: payload.modelKey || '',
      permissionMode: payload.permissionMode || '',
      roleId: payload.roleId || '',
      role: payload.role || '用户编排',
      fromPanel: true,
      async: true,
    }).then(res => ({
      replyId,
      data: { ...res, extSubagent: extSubagent.getSnapshot(payload.conversationId || '') },
      message: res.ok
        ? `🚀 已派发给 ${res.job?.provider || ''}::${res.job?.model || ''} (${res.job?.jobId})，实时日志同步中...`
        : `派发失败：${res.error}`,
      isError: !res.ok,
    }));
  }
  if (action === 'extSubagentStop') {
    const res = extSubagent.stopJob(payload.jobId || '');
    return {
      replyId,
      data: { ...res, extSubagent: extSubagent.getSnapshot(payload.conversationId || '') },
      message: res.ok ? '🛑 已中止该 DeepSeek 子代理进程' : (res.error || '中止失败'),
      isError: !res.ok,
    };
  }
  if (action === 'extSubagentClear') {
    extSubagent.clearFinishedJobs(payload.conversationId || '');
    return {
      replyId,
      silent: true,
      data: { ok: true, extSubagent: extSubagent.getSnapshot(payload.conversationId || '') },
    };
  }
  if (action === 'imNotifyTurnFinished') {
    const cid = String(payload.convId || '').trim();
    if (!cid) return { ok: true, silent: true };
    // If already owned by the unified background watcher or another verification is in flight, skip duplicate
    if (bgWatchedConvs.has(cid) || desktopVerifyPending.has(cid)) {
      return { ok: true, silent: true };
    }
    desktopVerifyPending.add(cid);
    void (async () => {
      try {
        const st1 = await evaluateConversationState(cid, { checkDesktopApproval: true });
        if (st1.verdict.isCancelled) return;
        const dbMissingButIdle = !st1.latest && !st1.verdict.busy;
        if (st1.verdict.busy || (!st1.verdict.ready && !dbMissingButIdle)) {
          // Task is NOT truly done yet (mid-tool call, background run_command, running subagent/DSH, or waiting approval).
          // Hand off to the unified background completion watcher so the final notification fires only when truly finished!
          const waitForPostInterimReply = Boolean(
            (st1.latest?.pendingBackgroundTasks?.length || 0) > 0
            || st1.runningChildCount > 0
            || st1.runningDshCount > 0
            || st1.latest?.awaitingPlanner,
          );
          const baselineReplyIdx = waitForPostInterimReply
            ? (Number.isFinite(Number(st1.latest?.replyStepIdx)) ? Number(st1.latest.replyStepIdx) : -1)
            : (lastNotifiedStepIdxByConv.has(cid) ? lastNotifiedStepIdxByConv.get(cid) : -1);
          watchBackgroundConversation(cid, {
            baselineReplyIdx,
            baselineMaxStepIdx: Number.isFinite(Number(st1.latest?.maxStepIdx)) ? Number(st1.latest.maxStepIdx) : baselineReplyIdx,
            seenRunning: true,
            fallbackTitle: payload.convTitle || '',
            fallbackExcerpt: payload.replyExcerpt || '',
            source: 'desktop-handoff',
          });
          return;
        }

        // Additional 1.2s settle re-check (combined with desktop 2.2s debounce = ~3.4s sustained clean idle)
        await new Promise(r => setTimeout(r, 1200));
        if (bgWatchedConvs.has(cid)) return;
        const st2 = await evaluateConversationState(cid, { checkDesktopApproval: true });
        if (st2.verdict.isCancelled) return;
        const st2DbMissingIdle = !st2.latest && !st2.verdict.busy;
        const stepMoved = Boolean(st1.latest && st2.latest && st2.latest.maxStepIdx !== st1.latest.maxStepIdx);
        if (st2.verdict.busy || stepMoved || (!st2.verdict.ready && !st2DbMissingIdle)) {
          const waitForPostInterimReply = Boolean(
            (st2.latest?.pendingBackgroundTasks?.length || 0) > 0
            || st2.runningChildCount > 0
            || st2.runningDshCount > 0
            || st2.latest?.awaitingPlanner,
          );
          const baselineReplyIdx = waitForPostInterimReply
            ? (Number.isFinite(Number(st2.latest?.replyStepIdx)) ? Number(st2.latest.replyStepIdx) : -1)
            : (lastNotifiedStepIdxByConv.has(cid) ? lastNotifiedStepIdxByConv.get(cid) : -1);
          watchBackgroundConversation(cid, {
            baselineReplyIdx,
            baselineMaxStepIdx: Number.isFinite(Number(st2.latest?.maxStepIdx)) ? Number(st2.latest.maxStepIdx) : baselineReplyIdx,
            seenRunning: true,
            fallbackTitle: payload.convTitle || '',
            fallbackExcerpt: payload.replyExcerpt || '',
            source: 'desktop-handoff',
          });
          return;
        }

        await emitVerifiedTurnFinished(cid, {
          official: st2.official || st1.official,
          latest: st2.latest || st1.latest,
          baselineReplyIdx: lastNotifiedStepIdxByConv.has(cid) ? lastNotifiedStepIdxByConv.get(cid) : -1,
          fallbackTitle: payload.convTitle || '',
          fallbackExcerpt: payload.replyExcerpt || '',
          source: 'desktop',
        });
      } finally {
        desktopVerifyPending.delete(cid);
      }
    })().catch(() => { desktopVerifyPending.delete(cid); });
    return { ok: true, silent: true };
  }
  if (action === 'imNotifyApprovalPending') {
    const cid = String(payload.convId || '').trim();
    const label = resolveConversationLabel(cid, payload.convTitle || '');
    void imBridge.handleApprovalPendingEvent({
      convId: cid,
      convTitle: label.title,
      convWorkspace: label.workspace,
      label: payload.label || '',
      promptHint: payload.promptHint || '',
    });
    return { ok: true, silent: true };
  }
  if (action === 'extSubagentLaunchDesktop') {
    const res = extSubagent.launchDesktopApp();
    return {
      replyId,
      data: res,
      message: res.ok ? res.message : res.error,
      isError: !res.ok,
    };
  }
  if (action === 'extSubagentRefresh') {
    const snap = extSubagent.getSnapshot(payload.conversationId || '', { forceDetect: true });
    void injectorRef?.tick();
    return { replyId, silent: true, data: { ok: true, extSubagent: snap } };
  }

  // Side-panel Office Document Preview Actions (Word / Excel / PowerPoint / CSV)
  if (action === 'previewOffice') {
    return { replyId, silent: true, data: previewOfficeFile(raw) };
  }
  if (action === 'previewOfficeStat') {
    return { replyId, silent: true, data: statOfficeFile(raw) };
  }

  // Built-in No-TUN Proxy Bridge Actions (from Quick Studio / Page)
  if (action === 'proxyToggle') {
    const cur = settingsStore.read();
    const enable = typeof payload.enabled === 'boolean' ? payload.enabled : !cur.noTunEnabled;
    const next = settingsStore.update({
      noTunEnabled: enable,
      noTunShortcutBootstrapped: true,
      ...(enable ? { noTunNoticeDismissed: false } : {}),
    });
    return proxyBridge.applySettings(next).then(res => {
      sidecarRev++;
      void injectorRef?.tick();
      if (!res.ok) return { message: `免 TUN 代理配置失败：${res.error}`, isError: true };
      if (!enable) return { message: '已关闭免 TUN 代理，并还原原有快捷方式与环境变量', isError: false };
      const px = res.status?.effectiveProxy?.url || '系统代理';
      const hasDesk = Boolean(res.status?.desktopShortcut);
      return {
        message: res.status?.running?.injected
          ? `免 TUN 代理已开启 (${px})${hasDesk ? ' · 桌面已生成「Antigravity (免 TUN)」图标' : ''}`
          : `✓ 免 TUN 已开启 (${px})！${hasDesk ? '已在桌面生成「Antigravity (免 TUN)」快捷方式，以后双击它或点「重启生效」即可关 TUN' : '重启 Antigravity 后即可关闭 TUN 模式'}`,
        isError: false,
      };
    });
  }
  if (action === 'proxyEnsureDesktop') {
    const patch = { noTunShortcutBootstrapped: true };
    if (typeof payload.includeStartMenu === 'boolean') patch.noTunStartMenuShortcut = payload.includeStartMenu;
    const next = settingsStore.update(patch);
    return proxyBridge.ensureDesktopShortcut(next).then(res => {
      sidecarRev++;
      void injectorRef?.tick();
      if (!res.ok) return { message: `生成启动入口失败：${res.error}`, isError: true };
      const isMac = process.platform === 'darwin';
      const isLinux = process.platform === 'linux';
      const smTxt = res.startMenuShortcut
        ? (isMac ? '（并已同步添加到 ~/Applications）' : isLinux ? '（并已同步添加到 Linux 应用菜单）' : '（并已同步添加到开始菜单）')
        : '';
      return {
        message: `✓ 已在桌面生成「${res.status?.desktopShortcutName || 'Antigravity (免 TUN)'}」${smTxt}，关闭 TUN 后双击该图标即可启动`,
        isError: false,
      };
    });
  }
  if (action === 'proxyToggleStartMenu') {
    const cur = settingsStore.read();
    const enableSm = typeof payload.enabled === 'boolean' ? payload.enabled : !cur.noTunStartMenuShortcut;
    const next = settingsStore.update({ noTunStartMenuShortcut: enableSm, noTunShortcutBootstrapped: true });
    const runner = next.noTunEnabled ? proxyBridge.applySettings(next) : proxyBridge.ensureDesktopShortcut(next);
    return runner.then(res => {
      sidecarRev++;
      void injectorRef?.tick();
      const isMac = process.platform === 'darwin';
      const isLinux = process.platform === 'linux';
      const smLbl = isMac ? '~/Applications' : isLinux ? '应用菜单' : '开始菜单';
      if (!res.ok) return { message: `同步${smLbl}入口失败：${res.error}`, isError: true };
      return {
        message: enableSm
          ? (isMac
            ? '✓ 已同步在 ~/Applications 生成「Antigravity (免 TUN).app」'
            : isLinux
              ? '✓ 已同步在应用菜单 (~/.local/share/applications) 生成「Antigravity (免 TUN).desktop」'
              : '✓ 已同步在开始菜单生成「Antigravity (免 TUN).lnk」')
          : (isMac
            ? '✓ 已从 ~/Applications 移除免 TUN 副本'
            : isLinux
              ? '✓ 已从 Linux 应用菜单移除免 TUN 入口'
              : '✓ 已从开始菜单移除「Antigravity (免 TUN).lnk」'),
        isError: false,
      };
    });
  }
  if (action === 'proxyDismissNotice') {
    bumpAckRev(payload);
    settingsStore.update({ noTunNoticeDismissed: true });
    sidecarRev++;
    void injectorRef?.tick();
    return { ok: true, silent: true };
  }
  if (action === 'proxyTest') {
    return proxyBridge.testConnectivity(payload.proxyUrl || '').then(res => {
      if (!res.ok) return { message: `代理测试失败：${res.error}`, isError: true };
      const detail = res.rttMs ? `往返 ${res.rttMs}ms · 首次建连 ${res.latencyMs}ms` : `${res.latencyMs}ms`;
      return {
        message: `✓ HTTP 代理直通正常 (${res.proxyUrl} · ${detail})，可安全关闭 TUN 模式`,
        isError: false,
      };
    });
  }
  if (action === 'proxyRestart') {
    const next = settingsStore.update({ noTunEnabled: true });
    return proxyBridge.restartIntoNoTun(next).then(res => ({
      message: res.ok ? res.message : `重启失败：${res.error}`,
      isError: !res.ok,
    }));
  }

  // Built-in GitHub Release Updater Actions
  if (action === 'checkUpdate') {
    return updater.checkForUpdate({ force: true }).then(st => {
      void injectorRef?.tick();
      if (st.status === 'error') return { message: `检查更新失败：${st.error}`, isError: true };
      if (st.hasUpdate) return { message: `发现新版本 v${st.latestVersion}（当前 v${st.currentVersion}），可点击顶部更新按钮一键升级`, isError: false };
      return { message: `当前已是最新版本 v${st.currentVersion}`, isError: false };
    });
  }
  if (action === 'installUpdate') {
    return updater.installUpdate().then(res => {
      void injectorRef?.tick();
      return { message: res.message, isError: !res.ok };
    });
  }

  // Quick Studio & In-Page Settings Actions
  if (action === 'refreshTelemetry') {
    void injectorRef?.tick();
    return { ok: true, silent: true };
  }
  if (action === 'refreshDashboard') {
    readUsageCached(true);
    void injectorRef?.tick();
    return { ok: true, silent: true };
  }
  if (action === 'updateSettings') {
    bumpAckRev(payload);
    const patch = payload.patch && typeof payload.patch === 'object' ? { ...payload.patch } : {};
    if (!('activePreset' in patch) && Object.keys(patch).some(k => APPEARANCE_PRESET_KEYS.has(k))) patch.activePreset = 'custom';
    const next = settingsStore.update(patch);
    extSubagent.syncFromSettings(next);
    invalidateConflictsCache();
    void injectorRef?.tick();
    return { ok: true, silent: true };
  }
  if (action === 'applyPreset') {
    bumpAckRev(payload);
    const patch = getPresetPatch(payload.presetId);
    if (!patch) return { message: '未找到该预设方案', isError: true };
    settingsStore.update(patch);
    void injectorRef?.tick();
    const meta = PRESETS.find(p => p.id === payload.presetId);
    return { message: `已切换风格：${meta?.name || payload.presetId}`, isError: false };
  }
  if (action === 'uploadWallpaper') {
    bumpAckRev(payload);
    try {
      const id = saveCustomWallpaper(payload.filename, payload.dataUri);
      settingsStore.update({ wallpaperId: id, activePreset: 'custom' });
      void injectorRef?.tick();
      return { message: `已应用自定义壁纸：${payload.filename}`, isError: false };
    } catch (err) {
      return { message: `导入壁纸失败：${err.message}`, isError: true };
    }
  }
  if (action === 'deleteWallpaper') {
    bumpAckRev(payload);
    const id = String(payload.id || '');
    deleteCustomWallpaper(id);
    if (settingsStore.read().wallpaperId === id) {
      settingsStore.update({ wallpaperId: 'none', activePreset: 'custom' });
    }
    void injectorRef?.tick();
    return { message: '已删除自定义壁纸', isError: false };
  }

  // Right-Click Reveal File Actions
  if (!raw) return { message: '未检测到文件路径', isError: true };
  if (action === 'reveal') {
    const res = revealInFileManager(raw);
    if (!res.ok) return { message: res.error || '打开文件夹失败', isError: true };
    settingsStore.recordReveal({ path: res.localPath, folder: res.folderPath, name: basename(res.localPath) || res.localPath });
    return {
      message: res.fallback ? `原文件不存在，已打开上级目录：${res.folderPath}` : `已打开所在文件夹：${res.folderPath}`,
      isError: false,
      result: res,
    };
  }
  if (action === 'open') {
    const res = openTargetWithDefaultApp(raw);
    if (!res.ok) return { message: res.error || '打开文件失败', isError: true };
    settingsStore.recordReveal({ path: res.localPath, folder: res.folderPath, name: basename(res.localPath) || res.localPath });
    return { message: `已打开：${basename(res.targetPath) || res.targetPath}`, isError: false, result: res };
  }
  if (action === 'terminal') {
    const res = openTerminalInFolder(raw);
    if (!res.ok) return { message: res.error || '打开终端失败', isError: true };
    return { message: `已在终端打开：${res.folderPath}`, isError: false, result: res };
  }
  return { message: `未知操作: ${action}`, isError: true };
}

const isMain = (() => {
  try {
    return Boolean(process.argv[1]) && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();

if (isMain) {
  installEpipeGuard();
  ensureLoopbackNoProxy();
  await extSubagent.startBridge();

  const injector = startBeautifyInjector({
    productRoots: getProductRoots(process.env.ANTIGRAVITY_EXECUTABLE_DATA_DIR),
    portCacheFile: join(getConfigDir(), 'cdp-port-cache.json'),
    getSettings: () => settingsStore.read(),
    getSettingsMeta: () => ({ ackClientRev, sidecarRev }),
    getWallpaperDataUri: id => resolveWallpaperDataUri(id),
    getWallpaperCatalog: () => getWallpaperCatalogForPage(),
    getPresets: () => PRESETS.map(({ id, name, desc, icon, patch }) => ({ id, name, desc, icon, patch })),
    getModulesMeta: () => ({ modules: MODULES_CATALOG, profiles: MODULE_PROFILES, onboardingVersion: ONBOARDING_VERSION }),
    isFreshInstall: () => !settingsStore.existedAtStart,
    getTelemetry: async convId => {
      const cleanCid = String(convId || '').trim();
      if (cleanCid && extSubagent.readState().activeConversationId !== cleanCid) {
        extSubagent.updateState({ activeConversationId: cleanCid });
      }
      const extSnap = extSubagent.getSnapshot(cleanCid, { strictConversation: true });
      return {
        context: telemetryEngine.getConversationMetrics(cleanCid),
        quotas: await telemetryEngine.fetchQuota(),
        dashboard: readUsageCached(false),
        update: updater.getState(),
        proxy: await proxyBridge.getStatus({ force: false }),
        conflicts: readConflictsCached(false),
        extSubagent: extSnap,
        taskMonitor: buildConvMonitor(cleanCid, { allowLatest: true, dshSnap: extSnap }),
      };
    },
    onInvoke: handleInvoke,
    onStatus: s => { lastStatus = s; },
  });
  injectorRef = injector;

  if (process.env.ANTIGRAVITY_SIDECAR_WEB_PORT && process.env.ANTIGRAVITY_SIDECAR_UI_TOKEN?.trim()) {
    const { SidecarApp, Response } = await import('sidecar_sdk');
    const app = new SidecarApp();
    const html = createSidebarHtml();
    const script = createSidebarScript();

    app.page('/', () => html);
    app.page('/ui.html', () => html);
    app.page('/app.js', () => script);

    app.api('/wallpaper', data => {
      const id = String(data?.id || '');
      const all = listWallpapers();
      const found = all.find(w => w.id === id);
      if (!found || found.kind === 'none') return new Response('', { status: 404 });
      if (found.kind === 'svg') {
        const b64 = found.dataUri.split(',')[1] || '';
        return new Response(Buffer.from(b64, 'base64'), { contentType: 'image/svg+xml' });
      }
      if (found.filePath && existsSync(found.filePath)) {
        return new Response(readFileSync(found.filePath), { contentType: found.mime || 'image/jpeg' });
      }
      return new Response('', { status: 404 });
    }, 'GET');

    const resolveLiveConv = (explicit = '', { preferExplicit = false } = {}) => {
      const ex = String(explicit || '').trim();
      const target = injector?.getActiveTarget?.();
      const hasDesktop = Boolean(target && target.pageCount > 0);
      const desktopCid = hasDesktop ? String(target.convId || '').trim() : '';
      // Prefer real-time desktop CDP conversation over stale Sidecar URL/cache unless explicitly pinned
      if (preferExplicit && ex) return { convId: ex, strict: true };
      if (hasDesktop) return { convId: desktopCid, strict: true };
      if (ex) return { convId: ex, strict: true };
      return { convId: String(app.config?.conversationId || '').trim(), strict: false };
    };

    app.api('/api/state', async data => {
      const { convId, strict } = resolveLiveConv(data?.conversationId || '');
      const wallpapers = listWallpapers().map(({ id, name, tone, builtin }) => ({ id, name, tone, builtin }));
      const diskSig = getPluginsDiskSignature();
      const diskChanged = Boolean(lastPluginsDiskSig && diskSig !== lastPluginsDiskSig);
      if (data?.forceConflicts || diskChanged || !lastLiveDomSignals || Date.now() - lastLiveDomProbedAt >= 12_000) {
        await refreshLiveDomSignals(Boolean(data?.forceConflicts || diskChanged));
      }
      const extSnap = extSubagent.getSnapshot(convId, { forceDetect: Boolean(data?.forceExtDetect), strictConversation: strict });
      return {
        ...lastStatus,
        cdpState: injector.status(),
        cdpError: injector.lastError?.() || '',
        attachedCount: injector.attachedPages(),
        settings: settingsStore.read(),
        wallpapers,
        presets: PRESETS.map(({ id, name, desc, icon }) => ({ id, name, desc, icon })),
        fontPresets: FONT_PRESETS,
        modules: MODULES_CATALOG,
        moduleProfiles: MODULE_PROFILES,
        context: telemetryEngine.getConversationMetrics(convId),
        quotas: await telemetryEngine.fetchQuota(),
        usage: data?.includeUsage ? readUsageCached(false) : cachedUsage,
        update: updater.getState(),
        proxy: await proxyBridge.getStatus({ force: Boolean(data?.forceProxy) }),
        conflicts: readConflictsCached(Boolean(data?.forceConflicts || diskChanged)),
        extSubagent: extSnap,
        taskMonitor: buildConvMonitor(convId, { allowLatest: true, dshSnap: extSnap }),
        imBridge: imBridge.getSnapshot(),
      };
    }, 'POST');

    app.api('/api/ext-subagent/status', data => {
      const { convId, strict } = resolveLiveConv(data?.conversationId || '');
      return {
        ok: true,
        extSubagent: extSubagent.getSnapshot(convId, { forceDetect: data?.force !== false, strictConversation: strict }),
        settings: settingsStore.read(),
      };
    }, 'POST');

    app.api('/api/ext-subagent/config', data => {
      const patch = {};
      if (typeof data?.extSubagentEnabled === 'boolean') patch.extSubagentEnabled = data.extSubagentEnabled;
      if (typeof data?.extSubagentGlobalEnabled === 'boolean') {
        patch.extSubagentGlobalEnabled = data.extSubagentGlobalEnabled;
        if (data.extSubagentGlobalEnabled) patch.extSubagentEnabled = true;
      }
      if (typeof data?.extSubagentBackend === 'string') patch.extSubagentBackend = data.extSubagentBackend;
      if (typeof data?.extSubagentDshPath === 'string') patch.extSubagentDshPath = data.extSubagentDshPath;
      if (typeof data?.extSubagentCodexPath === 'string') patch.extSubagentCodexPath = data.extSubagentCodexPath;
      if (Array.isArray(data?.extSubagentApiConnections)) patch.extSubagentApiConnections = data.extSubagentApiConnections;
      if (typeof data?.extSubagentAuthMode === 'string') patch.extSubagentAuthMode = data.extSubagentAuthMode;
      if (typeof data?.extSubagentProvider === 'string') patch.extSubagentProvider = data.extSubagentProvider.trim();
      if (typeof data?.extSubagentModel === 'string') patch.extSubagentModel = data.extSubagentModel.trim();
      if (data?.resetModelForBackend && typeof data?.extSubagentBackend === 'string' && !data?.modelKey) {
        patch.extSubagentProvider = '';
        patch.extSubagentModel = '';
      }
      if (typeof data?.modelKey === 'string' && data.modelKey.includes('::')) {
        const idx = data.modelKey.indexOf('::');
        patch.extSubagentProvider = data.modelKey.slice(0, idx).trim();
        patch.extSubagentModel = data.modelKey.slice(idx + 2).trim();
        if (!patch.extSubagentBackend) {
          patch.extSubagentBackend = resolveBackendForProvider(patch.extSubagentProvider, settingsStore.read().extSubagentBackend);
        }
      }
      if (typeof data?.extSubagentRoutingPolicy === 'string') patch.extSubagentRoutingPolicy = data.extSubagentRoutingPolicy;
      if (typeof data?.extSubagentOrchestrationMode === 'string') patch.extSubagentOrchestrationMode = data.extSubagentOrchestrationMode;
      if (typeof data?.extSubagentAutoReuseSession === 'boolean') patch.extSubagentAutoReuseSession = data.extSubagentAutoReuseSession;
      const cfgImageChannelMode = data?.imageChannelMode !== undefined ? data.imageChannelMode : data?.extSubagentImageChannelMode;
      if (cfgImageChannelMode !== undefined) {
        const legacyMode = typeof data?.lockImageRole === 'boolean'
          ? data.lockImageRole
          : (typeof data?.extSubagentLockImageRole === 'boolean' ? data.extSubagentLockImageRole : false);
        const mode = ['default', 'dsh-image', 'gemini-web'].includes(cfgImageChannelMode)
          ? cfgImageChannelMode
          : (legacyMode ? 'dsh-image' : 'default');
        patch.extSubagentImageChannelMode = mode;
        patch.extSubagentLockImageRole = mode === 'dsh-image';
      } else if (typeof data?.extSubagentLockImageRole === 'boolean' || typeof data?.lockImageRole === 'boolean') {
        const legacyBool = typeof data?.lockImageRole === 'boolean' ? data.lockImageRole : data.extSubagentLockImageRole;
        patch.extSubagentImageChannelMode = legacyBool ? 'dsh-image' : 'default';
        patch.extSubagentLockImageRole = legacyBool;
      }
      if (typeof data?.extSubagentCustomDirective === 'string') patch.extSubagentCustomDirective = data.extSubagentCustomDirective;
      if (Array.isArray(data?.extSubagentAllowedModels)) patch.extSubagentAllowedModels = data.extSubagentAllowedModels;
      if (Array.isArray(data?.extSubagentRolePresets)) patch.extSubagentRolePresets = data.extSubagentRolePresets;
      if (typeof data?.extSubagentPermissionMode === 'string') patch.extSubagentPermissionMode = data.extSubagentPermissionMode;
      if (data?.extSubagentTimeoutSec !== undefined) patch.extSubagentTimeoutSec = Number(data.extSubagentTimeoutSec);
      if (data?.extSubagentMaxConcurrent !== undefined) patch.extSubagentMaxConcurrent = Number(data.extSubagentMaxConcurrent);
      if (data?.extSubagentCooldownSec !== undefined) patch.extSubagentCooldownSec = Number(data.extSubagentCooldownSec);
      if (typeof data?.extSubagentShowDrawer === 'boolean') patch.extSubagentShowDrawer = data.extSubagentShowDrawer;

      const { convId, strict } = resolveLiveConv(data?.conversationId || '');
      if (data?.sessionOverride === 'on' || data?.sessionOverride === true) {
        patch.extSubagentEnabled = true;
      }
      const next = Object.keys(patch).length > 0 ? settingsStore.update(patch) : settingsStore.read();
      extSubagent.syncFromSettings(next);
      if (data && 'sessionOverride' in data) {
        if (convId) extSubagent.setConversationOverride(convId, data.sessionOverride);
        else extSubagent.setDraftOverride(data.sessionOverride);
      }
      invalidateConflictsCache();
      sidecarRev++;
      void injector.tick();
      return {
        ok: true,
        settings: next,
        extSubagent: extSubagent.getSnapshot(convId, {
          forceDetect: ('extSubagentDshPath' in patch) || ('extSubagentCodexPath' in patch),
          strictConversation: strict,
        }),
      };
    }, 'POST');

    app.api('/api/ext-subagent/reset-breaker', data => {
      const { convId, strict } = resolveLiveConv(data?.conversationId || '');
      extSubagent.resetCircuitBreaker(data?.provider || '');
      sidecarRev++;
      void injector.tick();
      return { ok: true, extSubagent: extSubagent.getSnapshot(convId, { strictConversation: strict }) };
    }, 'POST');

    app.api('/api/ext-subagent/reset-sessions', data => {
      const { convId, strict } = resolveLiveConv(data?.conversationId || '');
      extSubagent.resetStickySessions(convId);
      sidecarRev++;
      void injector.tick();
      return { ok: true, extSubagent: extSubagent.getSnapshot(convId, { strictConversation: strict }) };
    }, 'POST');

    app.api('/api/ext-subagent/api-key', data => {
      const { convId, strict } = resolveLiveConv(data?.conversationId || '');
      const res = extSubagent.saveApiKey(data?.apiKey || '');
      sidecarRev++;
      void injector.tick();
      return {
        ...res,
        extSubagent: extSubagent.getSnapshot(convId, { forceDetect: true, strictConversation: strict }),
      };
    }, 'POST');

    app.api('/api/ext-subagent/api-conn/save', data => {
      const { convId, strict } = resolveLiveConv(data?.conversationId || '');
      try {
        const res = extSubagent.upsertApiConnection({
          id: data?.id || '',
          name: data?.name || '',
          baseUrl: data?.baseUrl || '',
          apiKey: data?.apiKey,
          clearApiKey: Boolean(data?.clearApiKey),
          wireApi: data?.wireApi || 'auto',
          reasoningEffort: data?.reasoningEffort || '',
          models: Array.isArray(data?.models) ? data.models : undefined,
          enabled: data?.enabled !== false,
        });
        const patch = { extSubagentApiConnections: res.connections };
        if (data?.setAsDefault && res.connections) {
          const savedConn = res.connections.find(c => c.id === res.id);
          const pickModel = String(data?.defaultModel || savedConn?.models?.[0]?.id || '').trim();
          if (pickModel) {
            patch.extSubagentBackend = 'openai-api';
            patch.extSubagentProvider = `api-${res.id}`;
            patch.extSubagentModel = pickModel;
          }
        }
        const next = settingsStore.update(patch);
        extSubagent.syncFromSettings(next);
        sidecarRev++;
        void injector.tick();
        return {
          ok: true,
          id: res.id,
          connections: res.connections,
          settings: next,
          extSubagent: extSubagent.getSnapshot(convId, { strictConversation: strict }),
        };
      } catch (err) {
        return { ok: false, error: err?.message || String(err) };
      }
    }, 'POST');

    app.api('/api/ext-subagent/api-conn/delete', data => {
      const { convId, strict } = resolveLiveConv(data?.conversationId || '');
      const res = extSubagent.deleteApiConnection(data?.id || '');
      if (!res.ok) return res;
      const cur = settingsStore.read();
      const patch = { extSubagentApiConnections: res.connections };
      if (cur.extSubagentProvider === `api-${res.id}`) {
        patch.extSubagentProvider = '';
        patch.extSubagentModel = '';
      }
      const next = settingsStore.update(patch);
      extSubagent.syncFromSettings(next);
      sidecarRev++;
      void injector.tick();
      return {
        ok: true,
        settings: next,
        extSubagent: extSubagent.getSnapshot(convId, { strictConversation: strict }),
      };
    }, 'POST');

    app.api('/api/ext-subagent/api-conn/discover', async data => {
      const { convId, strict } = resolveLiveConv(data?.conversationId || '');
      try {
        const px = await proxyBridge.getStatus({ force: false }).catch(() => null);
        if (px?.effectiveProxy?.url) cachedEffectiveProxyUrl = px.effectiveProxy.url;
        const res = await extSubagent.discoverApiConnectionModels({
          connId: data?.id || data?.connId || '',
          baseUrl: data?.baseUrl || '',
          apiKey: data?.apiKey || '',
        });
        const curState = extSubagent.readState();
        const next = settingsStore.update({ extSubagentApiConnections: curState.apiConnections });
        sidecarRev++;
        void injector.tick();
        return {
          ...res,
          settings: next,
          extSubagent: extSubagent.getSnapshot(convId, { strictConversation: strict }),
        };
      } catch (err) {
        return { ok: false, error: err?.message || String(err) };
      }
    }, 'POST');

    app.api('/api/ext-subagent/ping', async data => {
      const { convId, strict } = resolveLiveConv(data?.conversationId || '');
      const pingRes = await extSubagent.ping({
        provider: data?.provider || '',
        model: data?.model || '',
        modelKey: data?.modelKey || '',
        authMode: data?.authMode || '',
      });
      return {
        ok: pingRes.ok,
        ping: pingRes,
        extSubagent: extSubagent.getSnapshot(convId, { strictConversation: strict }),
      };
    }, 'POST');

    app.api('/api/ext-subagent/run', async data => {
      const { convId, strict } = resolveLiveConv(data?.conversationId || '');
      const res = await extSubagent.runTask({
        task: data?.task || '',
        conversationId: convId,
        cwd: data?.cwd || '',
        sessionId: data?.sessionId || '',
        newSession: Boolean(data?.newSession),
        provider: data?.provider || '',
        model: data?.model || '',
        modelKey: data?.modelKey || '',
        permissionMode: data?.permissionMode || '',
        roleId: data?.roleId || '',
        role: data?.role || '用户编排',
        fromPanel: true,
        async: data?.async !== false,
      });
      return {
        ...res,
        extSubagent: extSubagent.getSnapshot(convId, { strictConversation: strict }),
      };
    }, 'POST');

    app.api('/api/ext-subagent/stop', data => {
      const { convId, strict } = resolveLiveConv(data?.conversationId || '');
      const res = extSubagent.stopJob(data?.jobId || '');
      return {
        ...res,
        extSubagent: extSubagent.getSnapshot(convId, { strictConversation: strict }),
      };
    }, 'POST');

    app.api('/api/ext-subagent/clear', data => {
      const { convId, strict } = resolveLiveConv(data?.conversationId || '');
      extSubagent.clearFinishedJobs(convId);
      return {
        ok: true,
        extSubagent: extSubagent.getSnapshot(convId, { strictConversation: strict }),
      };
    }, 'POST');

    app.api('/api/ext-subagent/launch-desktop', () => extSubagent.launchDesktopApp(), 'POST');

    app.api('/api/ext-subagent/insert-recipe', async data => {
      const { convId, strict } = resolveLiveConv(data?.conversationId || '');
      const perm = typeof data?.permissionMode === 'string' ? data.permissionMode : 'read-only';
      const orch = typeof data?.orchestrationMode === 'string' ? data.orchestrationMode : 'balanced';
      const next = settingsStore.update({
        extSubagentEnabled: true,
        extSubagentPermissionMode: perm,
        extSubagentOrchestrationMode: orch,
        extSubagentRoutingPolicy: 'user-locked',
      });
      extSubagent.syncFromSettings(next);
      if (convId) extSubagent.setConversationOverride(convId, 'on');
      else extSubagent.setDraftOverride('on');
      sidecarRev++;
      void injector.tick();
      const sendRes = await injector.sendRemotePrompt(String(data?.prompt || ''), { submit: false });
      return { ok: Boolean(sendRes?.ok), error: sendRes?.error || '', extSubagent: extSubagent.getSnapshot(convId, { strictConversation: strict }), settings: next };
    }, 'POST');

    // Module #14: Zero-Dependency IM Remote Bridge (Feishu WS + WeCom Smart Robot WS + Webhook)
    app.api('/api/im/status', () => ({ ok: true, imBridge: imBridge.getSnapshot(), settings: settingsStore.read() }), 'POST');

    app.api('/api/im/config', data => {
      const patch = {};
      if (typeof data?.imBridgeEnabled === 'boolean') patch.imBridgeEnabled = data.imBridgeEnabled;
      if (typeof data?.imFeishuEnabled === 'boolean') patch.imFeishuEnabled = data.imFeishuEnabled;
      if (typeof data?.imFeishuAppId === 'string') patch.imFeishuAppId = data.imFeishuAppId.trim();
      if (typeof data?.imFeishuDomain === 'string') patch.imFeishuDomain = data.imFeishuDomain;
      if (typeof data?.imWecomEnabled === 'boolean') patch.imWecomEnabled = data.imWecomEnabled;
      if (typeof data?.imWecomBotId === 'string') patch.imWecomBotId = data.imWecomBotId.trim();
      if (typeof data?.imWecomWsUrl === 'string') patch.imWecomWsUrl = data.imWecomWsUrl.trim();
      if (typeof data?.imWebhookEnabled === 'boolean') patch.imWebhookEnabled = data.imWebhookEnabled;
      if (typeof data?.imNotifyOnDone === 'boolean') patch.imNotifyOnDone = data.imNotifyOnDone;
      if (typeof data?.imNotifyOnApproval === 'boolean') patch.imNotifyOnApproval = data.imNotifyOnApproval;
      if (patch.imFeishuEnabled || patch.imWecomEnabled || patch.imWebhookEnabled) {
        if (patch.imBridgeEnabled === undefined) patch.imBridgeEnabled = true;
      }
      const next = Object.keys(patch).length ? settingsStore.update(patch) : settingsStore.read();
      const secretPatch = {};
      if (typeof data?.feishuAppSecret === 'string' && data.feishuAppSecret.trim()) secretPatch.feishuAppSecret = data.feishuAppSecret.trim();
      if (data?.clearFeishuSecret) secretPatch.feishuAppSecret = '';
      if (typeof data?.wecomBotSecret === 'string' && data.wecomBotSecret.trim()) secretPatch.wecomBotSecret = data.wecomBotSecret.trim();
      if (data?.clearWecomSecret) secretPatch.wecomBotSecret = '';
      if (typeof data?.webhookUrl === 'string' && data.webhookUrl.trim()) secretPatch.webhookUrl = data.webhookUrl.trim();
      if (data?.clearWebhookUrl) secretPatch.webhookUrl = '';
      if (Object.keys(secretPatch).length) {
        imBridge.updateSecrets(secretPatch);
      } else {
        imBridge.syncFromSettings(next, { force: Boolean(data?.reconnect) });
      }
      sidecarRev++;
      void injector.tick();
      return { ok: true, imBridge: imBridge.getSnapshot(), settings: next };
    }, 'POST');

    app.api('/api/im/pair', () => ({ ok: true, pairing: imBridge.generatePairingCode(), imBridge: imBridge.getSnapshot() }), 'POST');

    app.api('/api/im/qr/start', async data => {
      const platform = data?.platform === 'wecom' ? 'wecom' : 'feishu';
      const domain = data?.domain === 'lark' ? 'lark' : 'feishu';
      return await imBridge.startQrOnboarding(platform, { domain });
    }, 'POST');

    app.api('/api/im/qr/cancel', () => {
      imBridge.cancelQrOnboarding();
      return { ok: true, imBridge: imBridge.getSnapshot() };
    }, 'POST');

    app.api('/api/im/clear-bindings', data => {
      imBridge.clearBindings(data?.platform || 'all');
      return { ok: true, imBridge: imBridge.getSnapshot() };
    }, 'POST');

    app.api('/api/im/pin', data => {
      imBridge.setPinnedConversation(data?.platform || 'all', data?.convId || '');
      return { ok: true, imBridge: imBridge.getSnapshot() };
    }, 'POST');

    app.api('/api/im/test', async data => {
      const res = await imBridge.sendTestNotification(data?.target || 'all');
      return { ...res, imBridge: imBridge.getSnapshot() };
    }, 'POST');

    app.api('/api/ext-subagent/compare', data => {
      const dash = readUsageCached(Boolean(data?.refresh));
      const dshJobCounts = extSubagent.getConvJobCounts();
      const convs = [...(dash?.conversations || [])]
        .sort((x, y) => (Number(y.lastUpdatedMs) || 0) - (Number(x.lastUpdatedMs) || 0))
        .slice(0, 40)
        .map(c => ({
          id: c.id,
          title: c.title,
          model: c.model,
          tokens: c.tokens,
          costUsd: c.costUsd,
          dshDispatchCount: Math.max(c.dshDispatchCount || 0, Number(dshJobCounts[c.id]) || 0),
          lastUpdatedMs: c.lastUpdatedMs || 0,
        }));
      const idA = String(data?.convA || '').trim();
      const idB = String(data?.convB || '').trim();
      const comparison = idA && idB
        ? compareConversationBenchmarks({
          convA: buildConvMonitor(idA, { allowLatest: false }),
          convB: buildConvMonitor(idB, { allowLatest: false }),
        })
        : null;
      return { ok: true, conversations: convs, comparison };
    }, 'POST');

    app.api('/api/conflicts', async data => {
      if (data?.force !== false) {
        await refreshLiveDomSignals(true);
      }
      const rep = readConflictsCached(true);
      void injector.tick();
      return { ok: true, conflicts: rep, settings: settingsStore.read() };
    }, 'POST');

    app.api('/api/conflicts/cleanup-residue', async data => {
      return await cleanupOrphanResidueOnServer(data?.target || 'all');
    }, 'POST');

    app.api('/api/conflicts/avoid-all', async () => {
      const rep = readConflictsCached(true);
      const patch = rep.recommendedDisablePatch || {};
      const keys = Object.keys(patch);
      if (keys.length === 0) {
        return { ok: true, disabledCount: 0, settings: settingsStore.read(), conflicts: rep };
      }
      const next = settingsStore.update(patch);
      invalidateConflictsCache();
      sidecarRev++;
      const nextRep = readConflictsCached(true);
      void injector.tick();
      return { ok: true, disabledCount: keys.length, settings: next, conflicts: nextRep };
    }, 'POST');

    app.api('/api/modules/apply', data => {
      const patch = data?.patch && typeof data.patch === 'object' ? { ...data.patch } : {};
      if (data?.completeOnboarding) {
        patch.onboardingCompleted = true;
        patch.onboardingVersion = ONBOARDING_VERSION;
      }
      const next = settingsStore.update(patch);
      extSubagent.syncFromSettings(next);
      imBridge.syncFromSettings(next);
      invalidateConflictsCache();
      sidecarRev++;
      if (next.onboardingCompleted && next.noTunModuleEnabled !== false && !next.noTunShortcutBootstrapped) {
        maybeBootstrapNoTunShortcut(next);
      }
      const rep = readConflictsCached(true);
      void injector.tick();
      return { ok: true, settings: next, conflicts: rep };
    }, 'POST');

    app.api('/api/wizard/open', async data => {
      const step = Number(data?.step) || 1;
      const ok = await injector.openWizard(step);
      return { ok };
    }, 'POST');

    app.api('/api/cdp/repair', async data => {
      return await proxyBridge.repairCdpAndRestart({ restart: data?.restart !== false });
    }, 'POST');

    app.api('/api/plugin/safe-mode', () => enterSafeMode(), 'POST');

    app.api('/api/plugin/ack-official-version', data => {
      const ver = String(data?.version || '').trim().slice(0, 40);
      if (ver) settingsStore.update({ lastSeenOfficialVersion: ver });
      invalidateConflictsCache();
      sidecarRev++;
      void injector.tick();
      return { ok: true, conflicts: readConflictsCached(true) };
    }, 'POST');

    app.api('/api/plugin/uninstall', async data => {
      return await performSafeUninstall({ removeUserData: Boolean(data?.removeUserData) });
    }, 'POST');

    app.api('/api/proxy/status', async data => ({
      ok: true,
      proxy: await proxyBridge.getStatus({ force: data?.force !== false }),
    }), 'POST');

    app.api('/api/proxy/apply', async data => {
      const patch = {};
      if (typeof data?.noTunEnabled === 'boolean') {
        patch.noTunEnabled = data.noTunEnabled;
        if (data.noTunEnabled && typeof data?.noTunModuleEnabled !== 'boolean') {
          patch.noTunModuleEnabled = true;
        }
      }
      if (typeof data?.noTunModuleEnabled === 'boolean') patch.noTunModuleEnabled = data.noTunModuleEnabled;
      if (data?.noTunSource === 'auto' || data?.noTunSource === 'manual') patch.noTunSource = data.noTunSource;
      if (typeof data?.noTunProxyUrl === 'string') patch.noTunProxyUrl = data.noTunProxyUrl;
      if (typeof data?.noTunNoProxy === 'string') patch.noTunNoProxy = data.noTunNoProxy;
      if (typeof data?.noTunSyncShortcuts === 'boolean') patch.noTunSyncShortcuts = data.noTunSyncShortcuts;
      if (typeof data?.noTunStartMenuShortcut === 'boolean') patch.noTunStartMenuShortcut = data.noTunStartMenuShortcut;
      if (typeof data?.noTunSyncUserEnv === 'boolean') patch.noTunSyncUserEnv = data.noTunSyncUserEnv;
      const next = settingsStore.update(patch);
      const onlyStartMenuToggle = Object.keys(patch).length === 1 && 'noTunStartMenuShortcut' in patch && !next.noTunEnabled;
      const res = onlyStartMenuToggle
        ? await proxyBridge.ensureDesktopShortcut(next)
        : await proxyBridge.applySettings(next, { keepDebugPort: true });
      sidecarRev++;
      void injector.tick();
      return { ...res, settings: next };
    }, 'POST');

    app.api('/api/proxy/restore', async data => {
      const keepDebugPort = data?.keepDebugPort !== false;
      const next = settingsStore.update({
        noTunEnabled: false,
        noTunStartMenuShortcut: false,
        noTunSyncUserEnv: false,
        noTunShortcutBootstrapped: true,
        noTunNoticeDismissed: true,
      });
      const res = await proxyBridge.applySettings(next, { keepDebugPort });
      sidecarRev++;
      void injector.tick();
      return { ...res, keepDebugPort, settings: next };
    }, 'POST');

    app.api('/api/proxy/desktop-shortcut', async data => {
      const patch = { noTunShortcutBootstrapped: true };
      if (typeof data?.noTunStartMenuShortcut === 'boolean') patch.noTunStartMenuShortcut = data.noTunStartMenuShortcut;
      const next = settingsStore.update(patch);
      const res = await proxyBridge.ensureDesktopShortcut(next);
      sidecarRev++;
      void injector.tick();
      return { ...res, settings: next };
    }, 'POST');

    app.api('/api/proxy/test', async data => {
      return await proxyBridge.testConnectivity(data?.proxyUrl || '');
    }, 'POST');

    app.api('/api/proxy/restart', async () => {
      const next = settingsStore.update({ noTunEnabled: true, noTunModuleEnabled: true });
      sidecarRev++;
      void injector.tick();
      return await proxyBridge.restartIntoNoTun(next);
    }, 'POST');

    app.api('/api/update/check', async data => {
      const state = await updater.checkForUpdate({ force: data?.force !== false });
      void injector.tick();
      return { ok: state.status !== 'error', update: state };
    }, 'POST');

    app.api('/api/update/install', async () => {
      const res = await updater.installUpdate();
      void injector.tick();
      return { ...res, update: updater.getState() };
    }, 'POST');

    app.api('/api/settings', data => {
      const patch = data && typeof data === 'object' ? { ...data } : {};
      if (!('activePreset' in patch) && Object.keys(patch).some(k => APPEARANCE_PRESET_KEYS.has(k))) patch.activePreset = 'custom';
      if ('themeMode' in patch && !('wallpaperId' in patch)) {
        const curWp = settingsStore.read().wallpaperId;
        if (patch.themeMode === 'light' && ['deep-ocean-glass', 'gemini-aurora', 'midnight-grid', 'cyberpunk-neon-city'].includes(curWp)) {
          patch.wallpaperId = 'liquid-prism-light';
        } else if (patch.themeMode === 'dark' && ['liquid-prism-light', 'sakura-mist-light', 'organic-biophilic-grove'].includes(curWp)) {
          patch.wallpaperId = 'deep-ocean-glass';
        }
      }
      const next = settingsStore.update(patch);
      extSubagent.syncFromSettings(next);
      imBridge.syncFromSettings(next);
      invalidateConflictsCache();
      sidecarRev++;
      void injector.tick();
      return { ok: true, settings: next };
    }, 'POST');

    app.api('/api/compact', async () => {
      const ok = await injector.triggerCompact();
      return { ok };
    }, 'POST');

    app.api('/api/preset', data => {
      const patch = getPresetPatch(data?.presetId);
      if (!patch) return { ok: false, error: '未找到预设方案' };
      const next = settingsStore.update(patch);
      extSubagent.syncFromSettings(next);
      imBridge.syncFromSettings(next);
      invalidateConflictsCache();
      sidecarRev++;
      void injector.tick();
      return { ok: true, settings: next };
    }, 'POST');

    app.api('/api/wallpaper/upload', data => {
      try {
        const id = saveCustomWallpaper(data?.filename, data?.dataUri);
        const next = settingsStore.update({ wallpaperId: id, activePreset: 'custom' });
        sidecarRev++;
        void injector.tick();
        return { ok: true, id, settings: next };
      } catch (err) {
        return { ok: false, error: err.message };
      }
    }, 'POST');

    app.api('/api/wallpaper/import-path', data => {
      try {
        const id = importWallpaperFromLocalPath(data?.path);
        const next = settingsStore.update({ wallpaperId: id, activePreset: 'custom' });
        sidecarRev++;
        void injector.tick();
        return { ok: true, id, settings: next };
      } catch (err) {
        return { ok: false, error: err.message };
      }
    }, 'POST');

    app.api('/api/wallpaper/delete', data => {
      const id = String(data?.id || '');
      deleteCustomWallpaper(id);
      const cur = settingsStore.read();
      if (cur.wallpaperId === id) settingsStore.update({ wallpaperId: 'none', activePreset: 'custom' });
      sidecarRev++;
      void injector.tick();
      return { ok: true, settings: settingsStore.read() };
    }, 'POST');

    app.api('/api/reveal', data => handleInvoke({ action: 'reveal', raw: data?.raw }), 'POST');
    app.api('/api/clear-reveals', () => ({ ok: true, settings: settingsStore.clearReveals() }), 'POST');
    await app.run();
  }

  let stopping = false;
  const shutdown = async reason => {
    if (stopping) return;
    stopping = true;
    clearTimeout(initUpdateTimer);
    clearTimeout(initShortcutTimer);
    clearInterval(periodicUpdateTimer);
    stopWatching();
    console.log('[agy-beautify] stopping:', reason);
    try {
      stopAllBackgroundWatches();
      imBridge.stopAll();
      await extSubagent.stopBridge();
      await injector.stop();
    }
    finally { process.exit(0); }
  };
  triggerShutdown = reason => { void shutdown(reason); };

  // First-run Windows / macOS / Linux convenience: automatically prepare the non-invasive Desktop
  // "Antigravity (免 TUN)" launcher once — ONLY after onboarding is completed AND No-TUN module is enabled!
  const initShortcutTimer = setTimeout(() => {
    maybeBootstrapNoTunShortcut(settingsStore.read());
  }, 1500);
  initShortcutTimer.unref?.();

  // Passive background check on startup (10s delay) & every 6 hours when enabled
  const runAutoUpdateCheck = () => {
    if (settingsStore.read().autoCheckUpdate === false) return;
    void updater.checkForUpdate({ force: false }).then(() => { void injector.tick(); }).catch(() => {});
  };
  const initUpdateTimer = setTimeout(runAutoUpdateCheck, 10_000);
  initUpdateTimer.unref?.();
  const periodicUpdateTimer = setInterval(runAutoUpdateCheck, 6 * 3600_000);
  periodicUpdateTimer.unref?.();

  const stopWatching = startSelfReloadWatcher(dirname(fileURLToPath(import.meta.url)), () => void shutdown('files changed'));
  for (const sig of ['SIGTERM', 'SIGINT']) process.once(sig, () => void shutdown(sig));
}
