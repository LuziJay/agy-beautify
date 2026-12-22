import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { deflateRawSync } from 'node:zlib';
import { detectOfficialAntigravityVersion, readPackageVersionFromAsar, scanPluginConflicts, TESTED_OFFICIAL_VERSION } from './conflict_detector.mjs';
import {
  AUTO_FINALIZE_PROMPT,
  bridgeHttpRequest,
  buildDshOverlayYaml,
  buildDshSpawnSpec,
  buildProviderProxyEnv,
  buildSubagentPrompt,
  buildTaskMonitorSnapshot,
  buildUnifiedModelCatalog,
  capPermissionMode,
  claimDraftOverrideForConversation,
  compareConversationBenchmarks,
  computeCacheHitPct,
  computePromptTokens,
  computeTimeoutPlan,
  createExtSubagentManager,
  DEFAULT_EXT_SUBAGENT_STATE,
  DEFAULT_ROLE_PRESETS,
  getConversationToggleState,
  isExtSubagentEffective,
  isRiskOrRateLimitError,
  makeStickySessionKey,
  MCP_SAFE_SYNC_WAIT_MS,
  mutateExtSubagentState,
  parseDesktopModelCatalog,
  parseDshJsonLine,
  pickDefaultModelTarget,
  readExtSubagentState,
  readNativeDshOfficialModels,
  redactSecrets,
  resolveDesktopBundleFromPath,
  resolveEffectiveModelTarget,
  sanitizeDshModel,
  sanitizeExtSubagentState,
  sanitizeRoleId,
  sanitizeRolePresets,
  sanitizeRolePrompt,
  setConversationOverride,
  setDraftOverride,
  updateExtSubagentState,
} from './ext_subagent.mjs';
import {
  buildCodexSpawnSpec,
  CODEX_DEFAULT_MODELS,
  detectCodexCli,
  executeWorkspaceTool,
  normalizeOpenAiBaseUrl,
  OPENAI_API_PRESETS,
  parseCodexJsonLine,
  resolveBackendForProvider,
} from './ext_providers.mjs';
import {
  buildCompactReminderInstruction,
  buildEnabledSystemInstruction,
  EXT_ANCHOR_MARKER,
  EXT_REMINDER_MARKER,
  hasCheckpointAfterMarker,
  processExtSubagentHook,
} from '../../hooks/ext_subagent_hook.mjs';
import { DSH_MCP_TOOLS, handleMcpJsonRpc } from '../../mcp/dsh_mcp_server.mjs';
import { translateUiText } from './i18n_dict.mjs';
import { encodeQrMatrix, renderQrSvg } from './qr_svg.mjs';
import {
  buildFeishuInteractiveCard,
  buildWebhookPayload,
  buildWecomButtonCard,
  createImBridgeManager,
  decodePbbp2Frame,
  decodePbbp2Header,
  decodeVarint,
  decodeWecomActionKey,
  DirectWebSocket,
  encodePbbp2Frame,
  encodePbbp2Header,
  encodeVarint,
  encodeWecomActionKey,
  FeishuFragmentAssembler,
} from './im_bridge.mjs';
import {
  computeChatPopoverLayout,
  createComposerOriginResolver,
  discoverHostAntigravityCdpPorts,
  discoverLinuxProcCdpHints,
  evaluateAutoCompactGuard,
  inspectQueuedItemIsCompact,
  isForeignThemeStyle,
  parseLsofListeningPorts,
  parseWindowsListeningPortsForPids,
  parseWindowsTasklistPids,
  resolveDevToolsPortCandidates,
  resolveDevToolsPortFile,
} from './injector.mjs';
import { ensureLoopbackNoProxy, loopbackFetch } from './loopback_fetch.mjs';
import { isOfficePreviewable, previewOfficeFile, statOfficeFile } from './office_preview.mjs';
import { rawFs, withNoAsar } from './raw_fs.mjs';
import { resolveUiLanguage, translatePluginUiText } from './ui_i18n.mjs';
import {
  buildExplorerSelectArgs,
  buildLinuxRevealCommand,
  buildLinuxTerminalCommand,
  posixPathToFileUrl,
  resolveRevealTarget,
  uriOrPathToLocal,
} from './path_utils.mjs';
import {
  buildPosixCliProxySh,
  buildPosixLauncherSh,
  buildWindowsLauncherPs1,
  DEFAULT_NO_PROXY,
  detectActiveTunAdapter,
  detectRunningProcessProxy,
  ensureCdpArgs,
  ensureDesktopShortcutOnly,
  normalizeProxyUrl,
  patchDesktopExecWithCdp,
  readLinuxUserEnvState,
  repairLinuxCdpDesktopEntry,
  repairWindowsCdpShortcuts,
  resolveAntigravityExecutable,
  restoreLinuxCdpDesktopEntry,
  syncLinuxDesktopEntries,
  syncLinuxUserEnv,
  syncMacDesktopApp,
  syncWindowsShortcuts,
  testProxyConnectivity,
  writeLauncherFiles,
} from './proxy_bridge.mjs';
import {
  createSettingsStore,
  DEFAULT_SETTINGS,
  deleteCustomWallpaper,
  FONT_PRESETS,
  getPresetPatch,
  importWallpaperFromLocalPath,
  listWallpapers,
  MODULE_PROFILES,
  MODULES_CATALOG,
  ONBOARDING_VERSION,
  PRESETS,
  resolveEffectiveFontKey,
  resolveWallpaperDataUri,
  sanitizeCustomFontFamily,
  sanitizeSettings,
  saveCustomWallpaper,
} from './settings.mjs';
import {
  classifyToolCategory,
  computeDecodeSpeed,
  createTelemetryEngine,
  detectModelProvider,
  estimatePostCompactContext,
  estimateRequestCostUsd,
  evaluateTurnCompletion,
  extractPrimaryCommand,
  extractThoughtFromStepPayload,
  formatToolStepLabel,
  normalizeModelFamily,
  parseQuotaGroups,
} from './telemetry.mjs';
import { applyUpdateFromZip, compareSemver, extractZipPureNode, pickReleaseZipAsset } from './updater.mjs';
import { createSidebarHtml } from './ui_html.mjs';
import { createSidebarScript } from './ui_script.mjs';

test('i18n dictionary translates exact and patterned Antigravity UI strings', () => {
  assert.equal(translateUiText('New Conversation'), '新建对话');
  assert.equal(translateUiText('Workspace'), '工作区');
  assert.equal(translateUiText('View'), '查看');
  assert.equal(translateUiText('Window'), '窗口');
  assert.equal(translateUiText('Interface Layout'), '界面布局');
  assert.equal(translateUiText('Software Engineering'), '软件工程');
  assert.equal(
    translateUiText('When toggled on, Antigravity collects usage data to help Google enhance performance and features.'),
    '开启后，Antigravity 将收集使用数据以帮助 Google 改进性能与功能。',
  );
  assert.equal(
    translateUiText('You have used some of your 5-hour limit, it will fully refresh in 4 hours, 2 minutes.'),
    '你已使用部分 5 小时额度，将在 4 小时 2 分钟后完全重置。',
  );
  assert.equal(translateUiText('Worked for 18s'), '已工作 18s');
  assert.equal(translateUiText('3 files changed'), '已变更 3 个文件');
  assert.equal(translateUiText('4/5 steps'), '4/5 步骤');
  assert.equal(translateUiText('Unrelated arbitrary code foo()'), null);
});

test('wallpapers provide curated light/dark themes (without gta6) and support upload, path import and delete', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-beautify-wp-'));
  try {
    const builtIns = listWallpapers(dir);
    assert.ok(!builtIns.some(w => w.id === 'gta6'));
    assert.ok(builtIns.some(w => w.id === 'liquid-prism-light' && w.tone === 'light'));
    assert.ok(builtIns.some(w => w.id === 'sakura-mist-light' && w.tone === 'light'));
    assert.ok(builtIns.some(w => w.id === 'deep-ocean-glass' && w.tone === 'dark'));
    assert.ok(builtIns.some(w => w.id === 'gemini-aurora' && w.tone === 'dark'));
    assert.ok(resolveWallpaperDataUri('deep-ocean-glass', dir).startsWith('data:image/svg+xml;base64,'));

    const png1x1 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const customId = saveCustomWallpaper('my-bg.png', png1x1, dir);
    assert.equal(customId, 'custom:my-bg.png');
    assert.ok(resolveWallpaperDataUri(customId, dir).startsWith('data:image/png;base64,'));
    assert.equal(deleteCustomWallpaper(customId, dir), true);
    assert.equal(resolveWallpaperDataUri(customId, dir), '');

    const srcFile = join(dir, 'local_sample.png');
    writeFileSync(srcFile, Buffer.from(png1x1, 'base64'));
    const importedId = importWallpaperFromLocalPath(srcFile, join(dir, 'custom_store'));
    assert.equal(importedId, 'custom:local_sample.png');
    assert.ok(resolveWallpaperDataUri(importedId, join(dir, 'custom_store')).startsWith('data:image/png;base64,'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('settings store persists Liquid Glass, sidebar monitor, presets and migrates legacy gta6', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-beautify-cfg-'));
  try {
    const cfgPath = join(dir, 'settings.json');
    const store = createSettingsStore(cfgPath);
    const init = store.read();
    assert.equal(init.geminiModelPicker, true);
    assert.equal(init.autoChinese, true);
    assert.equal(init.wallpaperId, 'deep-ocean-glass');
    assert.equal(init.showSidebarMonitor, true);
    assert.equal(init.showSidebarDock, true);
    assert.equal(init.sidebarDockCollapsed, false);
    assert.equal(init.themeMode, 'dark');
    assert.equal(init.glassStyle, 'liquid');
    assert.equal(init.autoCompactEnabled, false);
    assert.equal(init.autoCompactThreshold, 80);

    // Auto-compact threshold clamping check
    store.update({ autoCompactEnabled: true, autoCompactThreshold: 70 });
    assert.equal(store.read().autoCompactEnabled, true);
    assert.equal(store.read().autoCompactThreshold, 70);
    store.update({ autoCompactThreshold: 10 });
    assert.equal(store.read().autoCompactThreshold, 40);
    store.update({ autoCompactThreshold: 120 });
    assert.equal(store.read().autoCompactThreshold, 95);

    // Legacy gta6 migration check
    store.update({ wallpaperId: 'gta6', activePreset: 'gta-neon' });
    assert.equal(store.read().wallpaperId, 'deep-ocean-glass');
    assert.equal(store.read().activePreset, 'liquid-dark');

    assert.ok(PRESETS.length >= 5);
    const lightPreset = getPresetPatch('liquid-light');
    assert.equal(lightPreset.themeMode, 'light');
    store.update(lightPreset);
    store.recordReveal({ path: 'C:\\a.py', folder: 'C:\\', name: 'a.py' });
    const reloaded = createSettingsStore(cfgPath).read();
    assert.equal(reloaded.themeMode, 'light');
    assert.equal(reloaded.activePreset, 'liquid-light');
    assert.equal(reloaded.recentReveals[0].path, 'C:\\a.py');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('path_utils resolves Windows file URIs and explorer select args cleanly', () => {
  assert.equal(
    uriOrPathToLocal('file:///c%3A/Users/demo/my%20doc.md#L10-L20', { platform: 'win32' }),
    'C:\\Users\\demo\\my doc.md',
  );
  assert.deepEqual(buildExplorerSelectArgs('C:\\My Dir\\a.txt'), ['/select,"C:\\My Dir\\a.txt"']);
  const res = resolveRevealTarget('C:\\Work\\missing.txt', {
    platform: 'win32',
    statImpl: p => {
      if (p === 'C:\\Work') return { isDirectory: () => true };
      throw new Error('ENOENT');
    },
  });
  assert.equal(res.ok, true);
  assert.equal(res.fallback, true);
  assert.equal(res.folderPath, 'C:\\Work');
});

test('telemetry engine estimates USD cost, cache savings, achievements and reads real local DBs', () => {
  assert.equal(normalizeModelFamily('Gemini 4 Neon (XHigh)'), 'Gemini 4 Neon');
  const cost = estimateRequestCostUsd({ modelDisplayName: 'Gemini 4 Neon (XHigh)', uncachedIn: 1_000_000, cachedIn: 2_000_000, totalOut: 100_000 });
  assert.equal(Math.round(cost.totalUsd * 100) / 100, 4.5); // 2.5 + 0.5 + 1.5
  assert.equal(Math.round(cost.savedUsd * 100) / 100, 4.5); // 2M * (2.5 - 0.25)

  const engine = createTelemetryEngine();
  const dash = engine.getUsageDashboard();
  assert.ok(dash.scannedConversations >= 1);
  assert.equal(dash.daily14.length, 14);
  assert.equal(dash.heatmap.length, 140);
  assert.ok(dash.totals.all.tokens > 0);
  assert.ok(dash.totals.all.costUsd > 0);
  assert.ok(dash.totals.all.toolCalls >= 0);
  assert.ok(typeof dash.totals.all.timings?.totalSec === 'number');
  assert.ok(Array.isArray(dash.totals.all.topTools));
  assert.ok(Array.isArray(dash.totals.all.topCommands));
  assert.ok(Array.isArray(dash.byWorkspace));
  assert.ok(Array.isArray(dash.conversations));
  assert.ok(dash.achievement.title.length > 0);
  assert.ok(Array.isArray(dash.topConversations));

  const parsedQuotas = parseQuotaGroups({
    response: {
      groups: [
        {
          displayName: 'Gemini Models',
          buckets: [
            { bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: 0.7, resetTime: '2026-12-03T07:20:03Z' },
            { bucketId: 'gemini-5h', window: '5h', remainingFraction: 0.66, resetTime: '2026-11-26T17:20:03Z' },
          ],
        },
      ],
    },
  });
  assert.equal(parsedQuotas.length, 1);
  assert.equal(parsedQuotas[0].windows[0].window, '5h');
  assert.equal(parsedQuotas[0].windows[0].label, '5 小时');
  assert.equal(parsedQuotas[0].windows[0].resetTime, '2026-11-26T17:20:03Z');
  assert.equal(parsedQuotas[0].windows[1].window, 'weekly');
});

test('updater compares semver, picks release zip assets, and applies atomic verified zip updates', async () => {
  assert.equal(compareSemver('1.5.0', '1.4.0'), 1);
  assert.equal(compareSemver('v1.10.0', '1.9.9'), 1);
  assert.equal(compareSemver('v1.4.0', '1.4.0'), 0);
  assert.equal(compareSemver('1.3.9', '1.4.0'), -1);

  const asset = pickReleaseZipAsset({
    tag_name: 'v1.5.0',
    assets: [
      { name: 'notes.txt', browser_download_url: 'https://example.com/notes.txt' },
      {
        name: 'agy-beautify-v1.5.0.zip',
        browser_download_url: 'https://example.com/agy-beautify-v1.5.0.zip',
        size: 102400,
        digest: 'sha256:' + 'a'.repeat(64),
      },
    ],
  });
  assert.equal(asset.name, 'agy-beautify-v1.5.0.zip');
  assert.equal(asset.sha256, 'a'.repeat(64));

  // End-to-end atomic zip update test inside an isolated temp sandbox
  const { execFileSync } = await import('node:child_process');
  const { createHash } = await import('node:crypto');
  const { existsSync, mkdirSync, readFileSync } = await import('node:fs');
  const root = mkdtempSync(join(tmpdir(), 'agy-beautify-upd-test-'));
  try {
    const installedDir = join(root, 'installed');
    mkdirSync(join(installedDir, 'sidecars', 'beautify_hub'), { recursive: true });
    writeFileSync(join(installedDir, 'plugin.json'), JSON.stringify({ name: 'agy-beautify', version: '1.4.0' }));
    writeFileSync(join(installedDir, 'sidecars', 'beautify_hub', 'server.mjs'), '// v1.4.0\n');

    const pkgSrc = join(root, 'pkg', 'agy-beautify');
    mkdirSync(join(pkgSrc, 'sidecars', 'beautify_hub'), { recursive: true });
    writeFileSync(join(pkgSrc, 'plugin.json'), JSON.stringify({ name: 'agy-beautify', version: '1.5.0' }));
    writeFileSync(join(pkgSrc, 'sidecars', 'beautify_hub', 'server.mjs'), '// v1.5.0 updated\n');

    const zipPath = join(root, 'agy-beautify-v1.5.0.zip');
    if (process.platform === 'win32') {
      execFileSync(
        'powershell',
        ['-NoProfile', '-NonInteractive', '-Command', 'Compress-Archive -Path $env:SRC -DestinationPath $env:DST -Force'],
        { env: { ...process.env, SRC: pkgSrc, DST: zipPath }, windowsHide: true },
      );
    } else {
      execFileSync('zip', ['-qr', zipPath, 'agy-beautify'], { cwd: join(root, 'pkg') });
    }
    const sha = createHash('sha256').update(readFileSync(zipPath)).digest('hex');

    // Wrong SHA-256 must fail before touching installedDir
    await assert.rejects(
      () => applyUpdateFromZip({ zipPath, pluginDir: installedDir, expectedSha256: '0'.repeat(64) }),
      /SHA-256/,
    );
    assert.equal(JSON.parse(readFileSync(join(installedDir, 'plugin.json'), 'utf8')).version, '1.4.0');

    // Valid SHA-256 upgrades files cleanly and removes .update-in-progress lock
    const res = await applyUpdateFromZip({ zipPath, pluginDir: installedDir, expectedSha256: sha });
    assert.equal(res.ok, true);
    assert.equal(res.version, '1.5.0');
    assert.equal(JSON.parse(readFileSync(join(installedDir, 'plugin.json'), 'utf8')).version, '1.5.0');
    assert.equal(readFileSync(join(installedDir, 'sidecars', 'beautify_hub', 'server.mjs'), 'utf8'), '// v1.5.0 updated\n');
    assert.equal(existsSync(join(installedDir, '.update-in-progress')), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('proxy_bridge normalizes proxy URLs, detects TUN/env state, generates launchers, and backs up/restores shortcuts cleanly', async () => {
  // Guard against unescaped newlines/tokens inside sidecar script template literal
  assert.doesNotThrow(() => new Function(createSidebarScript()));
  assert.equal(normalizeProxyUrl('127.0.0.1:7897'), 'http://127.0.0.1:7897');
  assert.equal(normalizeProxyUrl('http=127.0.0.1:7890;https=127.0.0.1:7897'), 'http://127.0.0.1:7897');
  assert.equal(normalizeProxyUrl('socks5://127.0.0.1:10808/'), 'socks5://127.0.0.1:10808');
  assert.equal(normalizeProxyUrl('http://127.0.0.1:7897; rm -rf /'), '');
  assert.equal(normalizeProxyUrl('not-a-proxy'), '');

  const tunYes = detectActiveTunAdapter({ Mihomo: [{ family: 'IPv4', address: '198.18.0.1', internal: false }] });
  assert.equal(tunYes.active, true);
  const tunNo = detectActiveTunAdapter({ WLAN: [{ family: 'IPv4', address: '192.168.1.5', internal: false }] });
  assert.equal(tunNo.active, false);

  const runYes = detectRunningProcessProxy({ HTTPS_PROXY: 'http://127.0.0.1:7897', NO_PROXY: DEFAULT_NO_PROXY, NODE_USE_ENV_PROXY: '1' });
  assert.equal(runYes.injected, true);
  assert.equal(runYes.proxyUrl, 'http://127.0.0.1:7897');
  assert.equal(runYes.nodeUseEnvProxy, true);
  assert.equal(detectRunningProcessProxy({}).injected, false);

  // Dead local port connectivity check must fail gracefully without throwing
  const failProbe = await testProxyConnectivity('http://127.0.0.1:1', 'daily-cloudcode-pa.googleapis.com', 1200);
  assert.equal(failProbe.ok, false);

  // Isolated sandbox test for launcher file generation + Windows shortcut wrap & byte-accurate restore
  const { existsSync, mkdirSync, readFileSync } = await import('node:fs');
  const { execFileSync } = await import('node:child_process');
  const root = mkdtempSync(join(tmpdir(), 'agy-beautify-proxy-test-'));
  try {
    const cfgDir = join(root, 'cfg');
    const fakeExe = join(root, 'Antigravity.exe');
    writeFileSync(fakeExe, 'mock');
    const built = writeLauncherFiles({
      configDir: cfgDir,
      settings: { noTunEnabled: true, noTunSource: 'auto', noTunProxyUrl: 'http://127.0.0.1:7897', noTunNoProxy: DEFAULT_NO_PROXY },
      antigravityExe: fakeExe,
    });
    assert.equal(existsSync(built.cfgPath), true);
    assert.equal(existsSync(built.entryPath), true);
    const savedCfg = JSON.parse(readFileSync(built.cfgPath, 'utf8'));
    assert.equal(savedCfg.enabled, true);
    assert.equal(savedCfg.proxyUrl, 'http://127.0.0.1:7897');

    if (process.platform === 'win32') {
      const fakeDesktop = join(root, 'Desktop');
      mkdirSync(fakeDesktop, { recursive: true });
      const fakeLnk = join(fakeDesktop, 'Antigravity.lnk');
      execFileSync(
        'powershell',
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          '$ws = New-Object -ComObject WScript.Shell; $s = $ws.CreateShortcut($env:LNK); $s.TargetPath = $env:EXE; $s.Arguments = $env:ARG; $s.Save()',
        ],
        { env: { ...process.env, LNK: fakeLnk, EXE: fakeExe, ARG: '--remote-debugging-port=0' }, windowsHide: true },
      );

      // Non-invasive first-run bootstrap: creates ONLY "Antigravity (免 TUN).lnk" with --agy-force-notun without mutating official Antigravity.lnk
      const bootRes = await ensureDesktopShortcutOnly({
        configDir: cfgDir,
        antigravityExe: fakeExe,
        vbsPath: built.entryPath,
        shortcutTargets: [fakeLnk],
        desktopDir: fakeDesktop,
      });
      assert.equal(bootRes.ok, true);
      assert.equal(bootRes.created, true);
      assert.equal(bootRes.preservedArgs, '--remote-debugging-port=0');
      assert.equal(existsSync(join(fakeDesktop, 'Antigravity (免 TUN).lnk')), true);
      const untouchedTarget = execFileSync(
        'powershell',
        ['-NoProfile', '-NonInteractive', '-Command', '(New-Object -ComObject WScript.Shell).CreateShortcut($env:LNK).TargetPath'],
        { env: { ...process.env, LNK: fakeLnk }, encoding: 'utf8', windowsHide: true },
      ).trim();
      assert.equal(untouchedTarget.toLowerCase(), fakeExe.toLowerCase());
      const deskArgs = execFileSync(
        'powershell',
        ['-NoProfile', '-NonInteractive', '-Command', '(New-Object -ComObject WScript.Shell).CreateShortcut($env:LNK).Arguments'],
        { env: { ...process.env, LNK: join(fakeDesktop, 'Antigravity (免 TUN).lnk') }, encoding: 'utf8', windowsHide: true },
      ).trim();
      assert.match(deskArgs, /--agy-force-notun/);

      // Wrap shortcut (ZERO VBScript — pure PowerShell WindowStyle=7!)
      const wrapRes = await syncWindowsShortcuts({
        enable: true,
        configDir: cfgDir,
        antigravityExe: fakeExe,
        ps1Path: built.entryPath,
        shortcutTargets: [fakeLnk],
        desktopDir: fakeDesktop,
      });
      assert.equal(wrapRes.ok, true);
      assert.equal(existsSync(join(fakeDesktop, 'Antigravity (免 TUN).lnk')), true);
      assert.equal(existsSync(join(built.launcherDir, 'shortcut_backup.json')), true);
      assert.equal(existsSync(join(built.launcherDir, 'launch_antigravity_notun.vbs')), false);
      assert.equal(existsSync(join(built.launcherDir, 'agy-proxy.cmd')), true);
      assert.equal(wrapRes.preservedArgs, '--remote-debugging-port=0');

      const wrappedTarget = execFileSync(
        'powershell',
        ['-NoProfile', '-NonInteractive', '-Command', '(New-Object -ComObject WScript.Shell).CreateShortcut($env:LNK).TargetPath'],
        { env: { ...process.env, LNK: fakeLnk }, encoding: 'utf8', windowsHide: true },
      ).trim();
      assert.match(wrappedTarget, /powershell\.exe$/i);
      assert.ok(!/wscript\.exe/i.test(wrappedTarget), 'must never depend on deprecated VBScript wscript.exe');

      // Smart Restore (keepDebugPort: true) preserves --remote-debugging-port=0 so i18n/dashboard keep working!
      const smartRestore = await syncWindowsShortcuts({
        enable: false,
        configDir: cfgDir,
        desktopDir: fakeDesktop,
        keepDebugPort: true,
      });
      assert.equal(smartRestore.ok, true);
      assert.equal(existsSync(join(fakeDesktop, 'Antigravity (免 TUN).lnk')), false);
      const smartRestoredArgs = execFileSync(
        'powershell',
        ['-NoProfile', '-NonInteractive', '-Command', '(New-Object -ComObject WScript.Shell).CreateShortcut($env:LNK).Arguments'],
        { env: { ...process.env, LNK: fakeLnk }, encoding: 'utf8', windowsHide: true },
      ).trim();
      assert.match(smartRestoredArgs, /--remote-debugging-port=0/);

      // Full Clean Restore (keepDebugPort: false) removes backup cleanly
      const restoreRes = await syncWindowsShortcuts({
        enable: false,
        configDir: cfgDir,
        desktopDir: fakeDesktop,
        keepDebugPort: false,
      });
      assert.equal(restoreRes.ok, true);
      assert.equal(existsSync(join(fakeDesktop, 'Antigravity (免 TUN).lnk')), false);
      assert.equal(existsSync(join(built.launcherDir, 'shortcut_backup.json')), false);

      const restoredTarget = execFileSync(
        'powershell',
        ['-NoProfile', '-NonInteractive', '-Command', '(New-Object -ComObject WScript.Shell).CreateShortcut($env:LNK).TargetPath'],
        { env: { ...process.env, LNK: fakeLnk }, encoding: 'utf8', windowsHide: true },
      ).trim();
      assert.equal(restoredTarget.toLowerCase(), fakeExe.toLowerCase());

      // Dedicated CDP repair helper (no No-TUN, just adds --remote-debugging-port=0)
      const emptyLnk = join(root, 'OfficialEmpty.lnk');
      execFileSync(
        'powershell',
        ['-NoProfile', '-NonInteractive', '-Command', '$ws=New-Object -ComObject WScript.Shell; $s=$ws.CreateShortcut($env:LNK); $s.TargetPath=$env:EXE; $s.Arguments=""; $s.Save()'],
        { env: { ...process.env, LNK: emptyLnk, EXE: fakeExe }, windowsHide: true },
      );
      const repCdp = await repairWindowsCdpShortcuts({ configDir: cfgDir, antigravityExe: fakeExe, shortcutTargets: [emptyLnk], desktopDir: fakeDesktop });
      assert.equal(repCdp.ok, true);
      const repairedArgs = execFileSync(
        'powershell',
        ['-NoProfile', '-NonInteractive', '-Command', '(New-Object -ComObject WScript.Shell).CreateShortcut($env:LNK).Arguments'],
        { env: { ...process.env, LNK: emptyLnk }, encoding: 'utf8', windowsHide: true },
      ).trim();
      assert.match(repairedArgs, /--remote-debugging-port=0/);
    }

    // Cloud-safe Windows PS1 & POSIX SH launcher verification
    const winPs1 = buildWindowsLauncherPs1();
    assert.match(winPs1, /if \(-not \$fromSys\)/);
    assert.match(winPs1, /--proxy-bypass-list=localhost;127\.0\.0\.1;\[::1\];<local>/);
    assert.match(winPs1, /--remote-debugging-port=0/);
    assert.deepEqual(ensureCdpArgs(['--foo']), ['--remote-debugging-port=0', '--foo', '--remote-debugging-address=127.0.0.1']);

    // macOS pure-bash launcher & native .app desktop bundle creation + clean removal
    const posixSh = buildPosixLauncherSh();
    assert.match(posixSh, /scutil --proxy/);
    assert.match(posixSh, /--agy-force-notun/);
    assert.match(posixSh, /FROM_SYS/);
    assert.match(posixSh, /6152/);
    assert.ok(!posixSh.includes('exec node -e'), 'macOS launcher must not depend on node in Finder PATH');

    const macDesk = join(root, 'MacDesktop');
    const fakeMacAppRes = join(root, 'FakeMacApp', 'Contents', 'Resources');
    const fakeMacBin = join(root, 'FakeMacApp', 'Contents', 'MacOS', 'Antigravity');
    mkdirSync(macDesk, { recursive: true });
    mkdirSync(fakeMacAppRes, { recursive: true });
    mkdirSync(join(root, 'FakeMacApp', 'Contents', 'MacOS'), { recursive: true });
    writeFileSync(join(fakeMacAppRes, 'electron.icns'), 'mock-icns');
    writeFileSync(fakeMacBin, '#!/bin/sh\n');

    const macRes = syncMacDesktopApp({
      enable: true,
      antigravityExe: fakeMacBin,
      shPath: '/tmp/launch_antigravity_notun.sh',
      desktopDir: macDesk,
    });
    assert.equal(macRes.ok, true);
    assert.equal(macRes.created, true);
    assert.equal(macRes.iconCopied, true);
    assert.equal(existsSync(join(macRes.desktopShortcut, 'Contents', 'Info.plist')), true);
    assert.equal(existsSync(join(macRes.desktopShortcut, 'Contents', 'Resources', 'AppIcon.icns')), true);
    const macLauncher = readFileSync(join(macRes.desktopShortcut, 'Contents', 'MacOS', 'launcher'), 'utf8');
    assert.match(macLauncher, /--agy-force-notun/);

    const macDel = syncMacDesktopApp({ enable: false, desktopDir: macDesk });
    assert.equal(macDel.ok, true);
    assert.equal(macDel.removed, true);
    assert.equal(existsSync(macRes.desktopShortcut), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('telemetry immediately reflects post-/compact context drop before the next user turn', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const { mkdirSync } = await import('node:fs');
  const root = mkdtempSync(join(tmpdir(), 'agy-beautify-compact-test-'));

  const encodeVarint = n => {
    const out = [];
    let v = BigInt(n);
    while (v >= 0x80n) {
      out.push(Number((v & 0x7fn) | 0x80n));
      v >>= 7n;
    }
    out.push(Number(v));
    return Buffer.from(out);
  };
  const pbVarint = (fn, val) => Buffer.concat([encodeVarint((fn << 3) | 0), encodeVarint(val)]);
  const pbBytes = (fn, buf) => {
    const b = Buffer.isBuffer(buf) ? buf : Buffer.from(String(buf), 'utf8');
    return Buffer.concat([encodeVarint((fn << 3) | 2), encodeVarint(b.length), b]);
  };
  const makeGenRow = ({ uncachedIn, cachedIn, replyTokens, maxCtx, stepIdx }) => {
    const usage = Buffer.concat([
      pbVarint(2, uncachedIn),
      pbVarint(3, replyTokens),
      pbVarint(5, cachedIn),
      pbVarint(10, replyTokens),
    ]);
    const m10 = pbVarint(4, maxCtx);
    const m9 = pbBytes(10, m10);
    const m1 = Buffer.concat([pbBytes(4, usage), pbBytes(9, m9), pbBytes(21, 'Gemini 4 Neon (XHigh)')]);
    return Buffer.concat([pbBytes(1, m1), pbVarint(2, stepIdx)]);
  };

  try {
    const convDir = join(root, 'conversations');
    mkdirSync(convDir, { recursive: true });
    const dbPath = join(convDir, 'conv-compact-demo.db');
    const db = new DatabaseSync(dbPath);
    db.exec(`
      CREATE TABLE steps (idx integer PRIMARY KEY, step_type integer NOT NULL DEFAULT 0, status integer NOT NULL DEFAULT 0, metadata blob, step_payload blob);
      CREATE TABLE gen_metadata (idx integer PRIMARY KEY, data blob);
    `);

    // Turn 1: fresh baseline (~28K)
    db.prepare('INSERT INTO steps (idx, step_type, status) VALUES (1, 14, 3), (2, 15, 3)').run();
    db.prepare('INSERT INTO gen_metadata (idx, data) VALUES (0, ?)').run(
      makeGenRow({ uncachedIn: 28_500, cachedIn: 0, replyTokens: 500, maxCtx: 512_000, stepIdx: 2 }),
    );
    // Turn N: grew to 340K (~66.5%)
    db.prepare('INSERT INTO steps (idx, step_type, status) VALUES (10, 15, 3)').run();
    db.prepare('INSERT INTO gen_metadata (idx, data) VALUES (1, ?)').run(
      makeGenRow({ uncachedIn: 3_000, cachedIn: 337_000, replyTokens: 1_000, maxCtx: 512_000, stepIdx: 10 }),
    );

    const engine = createTelemetryEngine({ conversationDirs: [convDir] });
    const before = engine.getConversationMetrics('conv-compact-demo');
    assert.equal(before.compacted, false);
    assert.ok(before.contextPct > 60 && before.contextPct < 70);

    // User triggers /compact -> step 12 (step_type=23, status=3) completes, NO new gen_metadata row yet!
    const compactMeta = pbBytes(9, Buffer.concat([pbVarint(3, 5165), pbVarint(9, 71), pbVarint(10, 5094)]));
    const compactPayload = pbBytes(30, pbBytes(5, '<summary>Compacted context</summary>'.repeat(100)));
    db.prepare('INSERT INTO steps (idx, step_type, status, metadata, step_payload) VALUES (11, 14, 3, NULL, NULL), (12, 23, 3, ?, ?)').run(
      compactMeta,
      compactPayload,
    );

    const immediatelyAfter = engine.getConversationMetrics('conv-compact-demo');
    assert.equal(immediatelyAfter.compacted, true);
    assert.ok(immediatelyAfter.usedContext > 30_000 && immediatelyAfter.usedContext < 40_000);
    assert.ok(immediatelyAfter.contextPct < 10, `expected <10% right after compact, got ${immediatelyAfter.contextPct}%`);

    // Next user turn produces actual gen_metadata row -> seamlessly switches back to server-reported tokens
    db.prepare('INSERT INTO steps (idx, step_type, status) VALUES (13, 14, 3), (14, 15, 3)').run();
    db.prepare('INSERT INTO gen_metadata (idx, data) VALUES (2, ?)').run(
      makeGenRow({ uncachedIn: 36_800, cachedIn: 0, replyTokens: 900, maxCtx: 512_000, stepIdx: 14 }),
    );
    const nextTurn = engine.getConversationMetrics('conv-compact-demo');
    assert.equal(nextTurn.compacted, false);
    assert.equal(nextTurn.usedContext, 37_700);

    // Direct helper check
    const est = estimatePostCompactContext({ firstGenCtx: 28_500, maxContext: 512_000, prevUsedContext: 340_000, compactMetaBuf: compactMeta });
    assert.equal(est, 28_500 + 5094);
    db.close();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// Helper: minimal valid Deflate ZIP builder for OOXML unit tests
function buildTestZip(files) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, raw] of Object.entries(files)) {
    const nameBuf = Buffer.from(name, 'utf8');
    const dataBuf = Buffer.isBuffer(raw) ? raw : Buffer.from(String(raw), 'utf8');
    const compBuf = deflateRawSync(dataBuf);
    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(compBuf.length, 18);
    local.writeUInt32LE(dataBuf.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    nameBuf.copy(local, 30);
    locals.push(local, compBuf);

    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(compBuf.length, 20);
    central.writeUInt32LE(dataBuf.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    nameBuf.copy(central, 46);
    centrals.push(central);
    offset += local.length + compBuf.length;
  }
  const cdBuf = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(centrals.length, 8);
  eocd.writeUInt16LE(centrals.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cdBuf, eocd]);
}

test('office_preview parses docx (with three-line tables & headings), xlsx (sheets/merges/dates), pptx (slides/notes), csv and legacy files', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-office-test-'));
  try {
    assert.equal(isOfficePreviewable('file:///c:/demo/report.docx'), true);
    assert.equal(isOfficePreviewable('file:///c:/demo/deck.pptx'), true);
    assert.equal(isOfficePreviewable('file:///c:/demo/sheet.xlsx'), true);
    assert.equal(isOfficePreviewable('file:///c:/demo/index.js'), false);

    // 1. Word (.docx) with heading + academic three-line table + gridSpan
    const docxPath = join(dir, '三线表测试.docx');
    const docxZip = buildTestZip({
      'word/styles.xml': `<?xml version="1.0" encoding="UTF-8"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/></w:style></w:styles>`,
      'word/document.xml': `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>
        <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>底盘选型对比</w:t></w:r></w:p>
        <w:p><w:r><w:rPr><w:b/></w:rPr><w:t>关键结论</w:t></w:r><w:r><w:t>：采用三线表排版</w:t></w:r></w:p>
        <w:tbl>
          <w:tblPr><w:tblBorders>
            <w:top w:val="single" w:sz="12" w:color="000000"/>
            <w:bottom w:val="single" w:sz="12" w:color="000000"/>
            <w:left w:val="none"/><w:right w:val="none"/><w:insideV w:val="none"/><w:insideH w:val="none"/>
          </w:tblBorders></w:tblPr>
          <w:tr><w:trPr><w:tblHeader/></w:trPr>
            <w:tc><w:tcPr><w:tcBorders><w:bottom w:val="single" w:sz="6" w:color="000000"/></w:tcBorders></w:tcPr><w:p><w:r><w:t>型号</w:t></w:r></w:p></w:tc>
            <w:tc><w:tcPr><w:tcBorders><w:bottom w:val="single" w:sz="6" w:color="000000"/></w:tcBorders></w:tcPr><w:p><w:r><w:t>载重</w:t></w:r></w:p></w:tc>
          </w:tr>
          <w:tr>
            <w:tc><w:p><w:r><w:t>WAVE ROVER</w:t></w:r></w:p></w:tc>
            <w:tc><w:p><w:r><w:t>4.5 kg</w:t></w:r></w:p></w:tc>
          </w:tr>
        </w:tbl>
      </w:body></w:document>`,
    });
    writeFileSync(docxPath, docxZip);
    const docRes = previewOfficeFile(docxPath);
    assert.equal(docRes.ok, true);
    assert.equal(docRes.kind, 'docx');
    assert.equal(docRes.stats.tables, 1);
    assert.equal(docRes.outline.length, 1);
    assert.equal(docRes.outline[0].text, '底盘选型对比');
    assert.match(docRes.html, /<h1[^>]*>底盘选型对比<\/h1>/);
    assert.match(docRes.html, /border-top:1\.50pt solid #000000/);
    assert.match(docRes.html, /border-left:none/);
    assert.match(docRes.html, /WAVE ROVER/);

    // 2. Excel (.xlsx) with shared strings, mergeCells, date & percentage formats
    const xlsxPath = join(dir, '预算表.xlsx');
    const xlsxZip = buildTestZip({
      'xl/workbook.xml': `<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="总览" sheetId="1" r:id="rId1"/></sheets></workbook>`,
      'xl/_rels/workbook.xml.rels': `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
      'xl/sharedStrings.xml': `<?xml version="1.0"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><si><t>项目名称</t></si><si><t>AGY Beautify</t></si></sst>`,
      'xl/styles.xml': `<?xml version="1.0"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts><font/></fonts><fills><fill/></fills><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="10"/></cellXfs></styleSheet>`,
      'xl/worksheets/sheet1.xml': `<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
        <sheetData>
          <row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="inlineStr"><is><t>日期</t></is></c><c r="C1" t="inlineStr"><is><t>命中率</t></is></c></row>
          <row r="2"><c r="A2" t="s"><v>1</v></c><c r="B2" s="1"><v>45658</v></c><c r="C2" s="2"><v>0.938</v></c></row>
        </sheetData>
        <mergeCells><mergeCell ref="A3:C3"/></mergeCells>
      </worksheet>`,
    });
    writeFileSync(xlsxPath, xlsxZip);
    const xlRes = previewOfficeFile(xlsxPath);
    assert.equal(xlRes.ok, true);
    assert.equal(xlRes.kind, 'xlsx');
    assert.equal(xlRes.sheets.length, 1);
    assert.equal(xlRes.sheets[0].name, '总览');
    assert.equal(xlRes.sheets[0].rows[0][0].v, '项目名称');
    assert.equal(xlRes.sheets[0].rows[1][0].v, 'AGY Beautify');
    assert.equal(xlRes.sheets[0].rows[1][1].v, '2025-01-01');
    assert.equal(xlRes.sheets[0].rows[1][2].v, '93.8%');

    // 3. PowerPoint (.pptx) with 16:9 slide, shape text & speaker notes
    const pptxPath = join(dir, '方案汇报.pptx');
    const pptxZip = buildTestZip({
      'ppt/presentation.xml': `<?xml version="1.0"?><p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst><p:sldSz cx="12192000" cy="6858000"/></p:presentation>`,
      'ppt/_rels/presentation.xml.rels': `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide1.xml"/></Relationships>`,
      'ppt/slides/slide1.xml': `<?xml version="1.0"?><p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:cSld><p:spTree><p:sp><p:nvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="609600" y="685800"/><a:ext cx="10972800" cy="1371600"/></a:xfrm></p:spPr><p:txBody><a:p><a:r><a:rPr b="1" sz="3600"/><a:t>第一页核心亮点</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>`,
      'ppt/slides/_rels/slide1.xml.rels': `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide" Target="../notesSlides/notesSlide1.xml"/></Relationships>`,
      'ppt/notesSlides/notesSlide1.xml': `<?xml version="1.0"?><p:notes xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>这里重点介绍免 TUN 功能</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:notes>`,
    });
    writeFileSync(pptxPath, pptxZip);
    const pptRes = previewOfficeFile(pptxPath);
    assert.equal(pptRes.ok, true);
    assert.equal(pptRes.kind, 'pptx');
    assert.equal(pptRes.slides.length, 1);
    assert.match(pptRes.slides[0].elements[0].html, /第一页核心亮点/);
    assert.match(pptRes.slides[0].notes, /这里重点介绍免 TUN 功能/);

    // 4. CSV + Legacy .doc + statOfficeFile
    const csvPath = join(dir, '数据.csv');
    writeFileSync(csvPath, '\ufeff名称,数值,说明\n"A,1",42,"正常"\n', 'utf8');
    const csvRes = previewOfficeFile(csvPath);
    assert.equal(csvRes.ok, true);
    assert.equal(csvRes.kind, 'xlsx');
    assert.equal(csvRes.sheets[0].rows[1][0].v, 'A,1');

    const legacyPath = join(dir, 'old.doc');
    writeFileSync(legacyPath, 'legacy binary placeholder');
    const legRes = previewOfficeFile(legacyPath);
    assert.equal(legRes.ok, true);
    assert.equal(legRes.kind, 'legacy');

    const st = statOfficeFile(docxPath);
    assert.equal(st.ok, true);
    assert.ok(st.size > 0 && st.mtimeMs > 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('proxy_bridge Start Menu / ~/Applications shortcut option creates and removes cleanly', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-startmenu-test-'));
  try {
    const deskDir = join(dir, 'Desktop');
    const smDir = join(dir, 'StartMenu');
    const appsDir = join(dir, 'Applications');
    mkdirSync(deskDir, { recursive: true });
    mkdirSync(smDir, { recursive: true });
    mkdirSync(appsDir, { recursive: true });

    // Cross-platform macOS .app bundle test (works on Windows & macOS!)
    const fakeSh = join(dir, 'launch.sh');
    writeFileSync(fakeSh, '#!/bin/bash\n', 'utf8');
    const macOn = syncMacDesktopApp({
      enable: true,
      shPath: fakeSh,
      desktopDir: deskDir,
      includeStartMenu: true,
      appsDir,
    });
    assert.equal(macOn.ok, true);
    assert.equal(existsSync(join(deskDir, 'Antigravity (免 TUN).app')), true);
    assert.equal(existsSync(join(appsDir, 'Antigravity (免 TUN).app')), true);
    assert.ok(macOn.startMenuShortcut.endsWith('Antigravity (免 TUN).app'));

    const macSmOff = syncMacDesktopApp({
      enable: true,
      shPath: fakeSh,
      desktopDir: deskDir,
      includeStartMenu: false,
      appsDir,
    });
    assert.equal(macSmOff.ok, true);
    assert.equal(existsSync(join(deskDir, 'Antigravity (免 TUN).app')), true);
    assert.equal(existsSync(join(appsDir, 'Antigravity (免 TUN).app')), false);

    // Windows isolated Desktop + StartMenu shortcut test
    if (process.platform === 'win32') {
      const fakeExe = join(dir, 'Antigravity.exe');
      const fakeVbs = join(dir, 'launch_antigravity_notun.vbs');
      writeFileSync(fakeExe, '');
      writeFileSync(fakeVbs, '');
      const onRes = await ensureDesktopShortcutOnly({
        configDir: dir,
        antigravityExe: fakeExe,
        vbsPath: fakeVbs,
        shortcutTargets: [],
        desktopDir: deskDir,
        includeStartMenu: true,
        startMenuDir: smDir,
      });
      assert.equal(onRes.ok, true);
      assert.equal(existsSync(join(deskDir, 'Antigravity (免 TUN).lnk')), true);
      assert.equal(existsSync(join(smDir, 'Antigravity (免 TUN).lnk')), true);

      const offSm = await ensureDesktopShortcutOnly({
        configDir: dir,
        antigravityExe: fakeExe,
        vbsPath: fakeVbs,
        shortcutTargets: [],
        desktopDir: deskDir,
        includeStartMenu: false,
        startMenuDir: smDir,
      });
      assert.equal(offSm.ok, true);
      assert.equal(existsSync(join(deskDir, 'Antigravity (免 TUN).lnk')), true);
      assert.equal(existsSync(join(smDir, 'Antigravity (免 TUN).lnk')), false);

      // Re-enable then disable all via syncWindowsShortcuts(enable: false) -> both removed
      await ensureDesktopShortcutOnly({
        configDir: dir,
        antigravityExe: fakeExe,
        vbsPath: fakeVbs,
        shortcutTargets: [],
        desktopDir: deskDir,
        includeStartMenu: true,
        startMenuDir: smDir,
      });
      const restored = await syncWindowsShortcuts({
        enable: false,
        configDir: dir,
        desktopDir: deskDir,
        startMenuDir: smDir,
      });
      assert.equal(restored.ok, true);
      assert.equal(existsSync(join(deskDir, 'Antigravity (免 TUN).lnk')), false);
      assert.equal(existsSync(join(smDir, 'Antigravity (免 TUN).lnk')), false);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Linux platform adaptation: .desktop launchers, environment.d sync, CDP port resolution, reveal & terminal helpers', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-linux-test-'));
  try {
    // 1. Linux .desktop Desktop + Application Menu launchers
    const deskDir = join(dir, 'Desktop');
    const appsDir = join(dir, 'applications');
    const envDir = join(dir, 'environment.d');
    const fakeSh = join(dir, 'launch_antigravity_notun.sh');
    writeFileSync(fakeSh, '#!/usr/bin/env bash\n', 'utf8');

    const on = syncLinuxDesktopEntries({
      enable: true,
      shPath: fakeSh,
      desktopDir: deskDir,
      includeStartMenu: true,
      appsDir,
    });
    assert.equal(on.ok, true);
    assert.equal(existsSync(join(deskDir, 'Antigravity (免 TUN).desktop')), true);
    assert.equal(existsSync(join(appsDir, 'antigravity-notun.desktop')), true);
    const desktopTxt = readFileSync(join(deskDir, 'Antigravity (免 TUN).desktop'), 'utf8');
    assert.match(desktopTxt, /\[Desktop Entry\]/);
    assert.match(desktopTxt, /--agy-force-notun/);
    assert.match(desktopTxt, /StartupWMClass=antigravity/);

    // Disable application menu copy only
    const offMenu = syncLinuxDesktopEntries({
      enable: true,
      shPath: fakeSh,
      desktopDir: deskDir,
      includeStartMenu: false,
      appsDir,
    });
    assert.equal(offMenu.ok, true);
    assert.equal(existsSync(join(deskDir, 'Antigravity (免 TUN).desktop')), true);
    assert.equal(existsSync(join(appsDir, 'antigravity-notun.desktop')), false);

    // Disable all
    const offAll = syncLinuxDesktopEntries({ enable: false, desktopDir: deskDir, appsDir });
    assert.equal(offAll.ok, true);
    assert.equal(existsSync(join(deskDir, 'Antigravity (免 TUN).desktop')), false);

    // 2. Linux environment.d sync & clean restore
    const envOn = await syncLinuxUserEnv({
      enable: true,
      configDir: dir,
      proxyUrl: 'http://127.0.0.1:7897',
      envDir,
    });
    assert.equal(envOn.ok, true);
    const envState = readLinuxUserEnvState({ envDir });
    assert.equal(envState.synced, true);
    assert.equal(envState.httpsProxy, 'http://127.0.0.1:7897');

    const envOff = await syncLinuxUserEnv({ enable: false, configDir: dir, envDir });
    assert.equal(envOff.ok, true);
    assert.equal(readLinuxUserEnvState({ envDir }).synced, false);

    // 3. POSIX launcher includes Linux GNOME/KDE system proxy reader
    const sh = buildPosixLauncherSh();
    assert.match(sh, /read_linux_os_proxy/);
    assert.match(sh, /org\.gnome\.system\.proxy/);
    assert.match(sh, /kreadconfig6/);

    // 4. Linux CDP port file discovery & reveal/terminal builders
    const foundPort = resolveDevToolsPortFile({
      platform: 'linux',
      env: { XDG_CONFIG_HOME: '/home/demo/.config' },
      home: '/home/demo',
      existsImpl: p => p.replace(/\\/g, '/') === '/home/demo/.config/antigravity/DevToolsActivePort',
    });
    assert.equal(foundPort.replace(/\\/g, '/'), '/home/demo/.config/antigravity/DevToolsActivePort');

    const revDbus = buildLinuxRevealCommand(
      { isDirectory: false, targetPath: '/home/demo/report.docx', folderPath: '/home/demo' },
      { hasCommand: cmd => cmd === 'dbus-send', env: { DBUS_SESSION_BUS_ADDRESS: 'unix:path=/run/user/1000/bus' } },
    );
    assert.equal(revDbus.command, 'dbus-send');
    assert.ok(revDbus.args.some(a => a.includes('ShowItems')));
    assert.ok(revDbus.args.some(a => a === 'array:string:file:///home/demo/report.docx'));

    const termKitty = buildLinuxTerminalCommand('/home/demo/proj', { hasCommand: cmd => cmd === 'kitty' });
    assert.equal(termKitty.command, 'kitty');
    assert.deepEqual(termKitty.args, ['--directory', '/home/demo/proj']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('telemetry live chain-of-thought extraction parses running thoughts & tool calls', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const root = mkdtempSync(join(tmpdir(), 'agy-thought-test-'));
  const encodeVarint = n => {
    const out = [];
    let v = BigInt(n);
    while (v >= 0x80n) { out.push(Number((v & 0x7fn) | 0x80n)); v >>= 7n; }
    out.push(Number(v));
    return Buffer.from(out);
  };
  const pbVarint = (fn, val) => Buffer.concat([encodeVarint((fn << 3) | 0), encodeVarint(val)]);
  const pbBytes = (fn, buf) => {
    const b = Buffer.isBuffer(buf) ? buf : Buffer.from(String(buf), 'utf8');
    return Buffer.concat([encodeVarint((fn << 3) | 2), encodeVarint(b.length), b]);
  };
  try {
    const convDir = join(root, 'conversations');
    mkdirSync(convDir, { recursive: true });
    const db = new DatabaseSync(join(convDir, 'conv-thought-demo.db'));
    db.exec(`
      CREATE TABLE steps (idx integer PRIMARY KEY, step_type integer NOT NULL DEFAULT 0, status integer NOT NULL DEFAULT 0, metadata blob, step_payload blob);
      CREATE TABLE gen_metadata (idx integer PRIMARY KEY, data blob);
    `);

    const nowSec = Math.floor(Date.now() / 1000);
    const tsMeta = pbBytes(1, pbVarint(1, nowSec));
    const thoughtPayload = pbBytes(20, pbBytes(3, '正在分析 Linux 与 macOS 浅色模式样式溢出问题...'));
    const toolMeta = Buffer.concat([
      tsMeta,
      pbBytes(4, Buffer.concat([
        pbBytes(2, 'run_command'),
        pbBytes(3, JSON.stringify({ CommandLine: 'node --test beautify.test.mjs', toolSummary: '执行单元测试' })),
      ])),
    ]);

    db.prepare('INSERT INTO steps (idx, step_type, status, metadata, step_payload) VALUES (1, 14, 3, ?, NULL)').run(tsMeta);
    db.prepare('INSERT INTO steps (idx, step_type, status, metadata, step_payload) VALUES (2, 15, 3, ?, ?)').run(tsMeta, thoughtPayload);
    db.prepare('INSERT INTO steps (idx, step_type, status, metadata, step_payload) VALUES (3, 132, 2, ?, NULL)').run(toolMeta);

    const parsedThought = extractThoughtFromStepPayload(thoughtPayload);
    assert.match(parsedThought.thought, /浅色模式样式溢出/);
    assert.equal(formatToolStepLabel({ name: 'read_file', targetPath: '/a/b/injector.mjs' }).label, '读取文件 injector.mjs');

    const engine = createTelemetryEngine({ conversationDirs: [convDir] });
    const metrics = engine.getConversationMetrics('conv-thought-demo');
    assert.equal(metrics.activity.running, true);
    assert.equal(metrics.activity.phase, 'tool');
    assert.match(metrics.activity.thoughtText, /浅色模式样式溢出/);
    assert.equal(metrics.activity.activeTool.label, '执行单元测试');
    assert.equal(metrics.activity.recentSteps.length, 1);
    assert.equal(metrics.activity.recentSteps[0].status, 'running');
    db.close();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('modular catalog covers all 14 independent feature toggles and onboarding persistence', () => {
  assert.equal(MODULES_CATALOG.length, 14);
  const keys = new Set(MODULES_CATALOG.map(m => m.settingKey));
  assert.equal(keys.size, 14);
  assert.ok(MODULES_CATALOG.some(m => m.id === 'imBridge' && m.settingKey === 'imBridgeEnabled' && m.defaultEnabled === false));
  for (const m of MODULES_CATALOG) {
    assert.ok(m.settingKey in DEFAULT_SETTINGS, `DEFAULT_SETTINGS should include ${m.settingKey}`);
  }
  assert.ok(MODULE_PROFILES.some(p => p.id === 'efficiency' && p.patch.appearanceEnabled === false));

  const dir = mkdtempSync(join(tmpdir(), 'agy-mod-settings-'));
  try {
    const fp = join(dir, 'settings.json');
    const store = createSettingsStore(fp);
    assert.equal(store.existedAtStart, false);
    const init = store.read();
    assert.equal(init.onboardingCompleted, false);
    assert.equal(init.appearanceEnabled, true);
    assert.equal(init.contextCompactEnabled, true);
    assert.equal(init.noTunModuleEnabled, false);
    assert.equal(sanitizeSettings({ noTunEnabled: true }).noTunModuleEnabled, true);
    assert.equal(sanitizeSettings({ noTunEnabled: true, noTunModuleEnabled: false }).noTunModuleEnabled, false);

    const updated = store.update({
      appearanceEnabled: false,
      contextCompactEnabled: false,
      noTunModuleEnabled: false,
      onboardingCompleted: true,
      onboardingVersion: ONBOARDING_VERSION,
    });
    assert.equal(updated.appearanceEnabled, false);
    assert.equal(updated.contextCompactEnabled, false);
    assert.equal(updated.noTunModuleEnabled, false);
    assert.equal(updated.onboardingCompleted, true);
    assert.equal(updated.onboardingVersion, ONBOARDING_VERSION);

    const reloaded = createSettingsStore(fp);
    assert.equal(reloaded.existedAtStart, true);
    assert.equal(reloaded.read().appearanceEnabled, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('conflict detector accurately identifies active, disabled, avoided, DLL, and live DOM conflicts with zero false positives', () => {
  const root = mkdtempSync(join(tmpdir(), 'agy-conflicts-'));
  try {
    const pluginsDir = join(root, 'plugins');
    const configPath = join(root, 'config.json');
    const agyInstallDir = join(root, 'Antigravity');
    mkdirSync(pluginsDir, { recursive: true });
    mkdirSync(agyInstallDir, { recursive: true });

    // 1. Enabled third-party theme/glass CDP plugin -> active high conflict with appearance
    mkdirSync(join(pluginsDir, 'other-glass-theme', 'sidecars', 'glass'), { recursive: true });
    writeFileSync(join(pluginsDir, 'other-glass-theme', 'plugin.json'), JSON.stringify({
      name: 'other-glass-theme',
      displayName: 'Other Glass Theme',
      version: '1.2.0',
      description: 'Custom liquid glass wallpaper theme for Antigravity',
    }));
    writeFileSync(join(pluginsDir, 'other-glass-theme', 'sidecars', 'glass', 'injector.mjs'), `
      const port = readFileSync('DevToolsActivePort');
      const css = '.agy-shell { backdrop-filter: blur(20px); background-image: url(x); }';
      document.head.appendChild(style);
    `);

    // 2. Enabled Chinese localization plugin -> active high conflict with chinese
    mkdirSync(join(pluginsDir, 'antigravity-hans', 'sidecars', 'hans'), { recursive: true });
    writeFileSync(join(pluginsDir, 'antigravity-hans', 'plugin.json'), JSON.stringify({
      name: 'antigravity-hans',
      displayName: 'Antigravity 汉化插件',
      version: '2.0.0',
      description: 'Antigravity 全界面中文化',
    }));
    writeFileSync(join(pluginsDir, 'antigravity-hans', 'sidecars', 'hans', 'main.mjs'), `
      // DevToolsActivePort
      const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      const dict = { 'New Chat': '新对话', 'Settings': '设置' };
    `);

    // 3. Disabled reveal-file plugin -> inactive (should NOT count as active conflict!)
    mkdirSync(join(pluginsDir, 'agy-reveal-file', 'sidecars', 'reveal_bridge'), { recursive: true });
    writeFileSync(join(pluginsDir, 'agy-reveal-file', 'plugin.json'), JSON.stringify({
      name: 'agy-reveal-file',
      displayName: 'Reveal File',
      version: '1.0.0',
      description: 'Right-click reveal file in folder',
    }));
    writeFileSync(join(pluginsDir, 'agy-reveal-file', 'sidecars', 'reveal_bridge', 'injector.mjs'), `
      // DevToolsActivePort
      window.addEventListener('contextmenu', () => revealInFileManager());
    `);

    // 4. Official non-UI science plugin (skills only) -> MUST have 0 conflicts!
    mkdirSync(join(pluginsDir, 'chemistry', 'skills', 'demo'), { recursive: true });
    writeFileSync(join(pluginsDir, 'chemistry', 'plugin.json'), JSON.stringify({
      name: 'chemistry',
      displayName: 'Chemistry',
      version: '1.0.0',
      description: 'RDKit cheminformatics tools',
    }));
    writeFileSync(join(pluginsDir, 'chemistry', 'skills', 'demo', 'SKILL.md'), 'wallpaper theme chinese contextmenu');

    // 5. Third-party DLL proxy inside Antigravity install dir -> active conflict with noTunProxy
    writeFileSync(join(agyInstallDir, 'version.dll'), 'MZ');

    writeFileSync(configPath, JSON.stringify({
      plugins: {
        'agy-reveal-file': { enabled: false },
      },
    }));

    const rep1 = scanPluginConflicts({
      pluginsDir,
      configPath,
      antigravityInstallDir: agyInstallDir,
      settings: { appearanceEnabled: true, autoChinese: true, noTunModuleEnabled: true, contextCapsule: true },
      liveDomSignals: {
        foreignThemeStyles: ['other-style'], // should dedupe against active other-glass-theme!
        foreignGlobals: ['__agyCapsuleRuntime'], // should create live-dom conflict for contextCapsule!
        foreignWidgets: [],
      },
    });

    assert.equal(rep1.summary.scannedPlugins, 4);
    assert.equal(rep1.summary.status, 'conflict');
    // Active conflicts: appearance (plugin), chinese (plugin), noTunProxy (DLL), contextCapsule (live-dom)
    assert.equal(rep1.summary.activeConflicts, 4);
    assert.equal(rep1.summary.inactiveConflicts, 1); // disabled agy-reveal-file
    assert.equal(rep1.plugins.find(p => p.id === 'chemistry').conflictCount, 0);
    assert.equal(rep1.recommendedDisablePatch.appearanceEnabled, false);
    assert.equal(rep1.recommendedDisablePatch.autoChinese, false);
    assert.equal(rep1.recommendedDisablePatch.noTunModuleEnabled, false);
    assert.equal(rep1.recommendedDisablePatch.showContextCapsule, false);
    // Ensure live-dom theme conflict was deduplicated since active plugin already covers appearance
    assert.equal(rep1.conflicts.filter(c => c.moduleId === 'appearance').length, 1);

    // Apply recommendedDisablePatch -> ALL active conflicts become safely avoided!
    const rep2 = scanPluginConflicts({
      pluginsDir,
      configPath,
      antigravityInstallDir: agyInstallDir,
      settings: { ...DEFAULT_SETTINGS, ...rep1.recommendedDisablePatch },
      liveDomSignals: {
        foreignThemeStyles: ['other-style'],
        foreignGlobals: ['__agyCapsuleRuntime'],
        foreignWidgets: [],
      },
    });
    assert.equal(rep2.summary.activeConflicts, 0);
    assert.equal(rep2.summary.avoidedCount, 4);
    assert.equal(rep2.summary.status, 'avoided');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('official Antigravity version detector flags verified, updated, and DOM-changed states accurately', () => {
  const root = mkdtempSync(join(tmpdir(), 'agy-official-ver-'));
  try {
    const installDir = join(root, 'antigravity');
    mkdirSync(installDir, { recursive: true });
    writeFileSync(join(installDir, 'version'), '44.9.1\n', 'utf8');

    const v1 = detectOfficialAntigravityVersion({
      antigravityInstallDir: installDir,
      lastSeenVersion: '44.9.1',
      liveDomSignals: { domHealth: { missingAnchors: [] } },
    });
    assert.equal(v1.installedVersion, '44.9.1');
    assert.equal(v1.status, 'verified');
    assert.equal(v1.domHealth.ok, true);

    // Simulate official client upgrade -> should flag updated!
    writeFileSync(join(installDir, 'version'), '45.2.0\n', 'utf8');
    const v2 = detectOfficialAntigravityVersion({
      antigravityInstallDir: installDir,
      lastSeenVersion: '44.9.1',
      liveDomSignals: { domHealth: { missingAnchors: [] } },
    });
    assert.equal(v2.status, 'updated');
    assert.equal(v2.changedSinceLastRun, true);
    assert.equal(v2.newerThanTested, true);

    // Simulate missing DOM anchor after breaking official release -> should flag dom-changed!
    const v3 = detectOfficialAntigravityVersion({
      antigravityInstallDir: installDir,
      lastSeenVersion: '45.2.0',
      liveDomSignals: { domHealth: { missingAnchors: ['.agy-shell'] } },
    });
    assert.equal(v3.status, 'dom-changed');
    assert.equal(v3.domHealth.ok, false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('macOS & Linux full parity: POSIX launchers, Linux .desktop CDP repair, macOS/Linux version & conflict detection, path & shell helpers', async () => {
  const { spawnSync } = await import('node:child_process');
  const root = mkdtempSync(join(tmpdir(), 'agy-posix-parity-'));
  try {
    // 1. POSIX launcher & CLI proxy scripts: zero set -e trap, full live OS proxy, cross-distro port_alive, valid bash syntax
    const launchSh = buildPosixLauncherSh();
    const cliSh = buildPosixCliProxySh();
    assert.equal(/^set -e$/m.test(launchSh), false);
    assert.equal(/^set -e$/m.test(cliSh), false);
    assert.match(launchSh, /read_macos_proxy/);
    assert.match(launchSh, /read_linux_os_proxy/);
    assert.match(launchSh, /ensure_safe_no_proxy/);
    assert.match(launchSh, /extraArgs/);
    assert.match(launchSh, /FROM_SYS/);
    assert.match(launchSh, /<\/dev\/null >\/dev\/null 2>&1 &/);
    assert.match(cliSh, /read_macos_proxy/);
    assert.match(cliSh, /read_linux_os_proxy/);
    assert.match(cliSh, /ensure_safe_no_proxy/);

    // Verify real bash syntax with `bash -n` when bash is available
    const bashCands = process.platform === 'win32'
      ? ['C:\\Program Files\\Git\\bin\\bash.exe', 'C:\\Program Files\\Git\\usr\\bin\\bash.exe']
      : ['/bin/bash', '/usr/bin/bash'];
    const bashExe = bashCands.find(p => existsSync(p));
    if (bashExe) {
      const f1 = join(root, 'launch.sh');
      const f2 = join(root, 'cli.sh');
      writeFileSync(f1, launchSh, 'utf8');
      writeFileSync(f2, cliSh, 'utf8');
      const r1 = spawnSync(bashExe, ['-n', f1], { encoding: 'utf8' });
      const r2 = spawnSync(bashExe, ['-n', f2], { encoding: 'utf8' });
      assert.equal(r1.status, 0, `launch.sh bash -n failed: ${r1.stderr}`);
      assert.equal(r2.status, 0, `cli.sh bash -n failed: ${r2.stderr}`);
    }

    // 2. Linux .desktop CDP Exec patching, user override repair, and 100% clean restore
    const sampleDesktop = `[Desktop Entry]\nType=Application\nName=Antigravity\nExec=/usr/share/antigravity/antigravity %U\n`;
    const patched = patchDesktopExecWithCdp(sampleDesktop);
    assert.match(patched, /Exec=\/usr\/share\/antigravity\/antigravity --remote-debugging-port=0 --remote-debugging-address=127\.0\.0\.1 %U/);
    assert.equal(patchDesktopExecWithCdp(patched), patched); // idempotent

    const sysApps = join(root, 'sys-apps');
    const userApps = join(root, 'user-apps');
    const cfgDir = join(root, 'cfg');
    mkdirSync(sysApps, { recursive: true });
    writeFileSync(join(sysApps, 'antigravity.desktop'), sampleDesktop, 'utf8');

    const repLinux = repairLinuxCdpDesktopEntry({ configDir: cfgDir, appsDir: userApps, sysAppsDirs: [sysApps] });
    assert.equal(repLinux.ok, true);
    const userDesktop = join(userApps, 'antigravity.desktop');
    assert.equal(existsSync(userDesktop), true);
    assert.match(readFileSync(userDesktop, 'utf8'), /--remote-debugging-port=0/);

    const restLinux = restoreLinuxCdpDesktopEntry({ configDir: cfgDir });
    assert.equal(restLinux.ok, true);
    assert.equal(restLinux.restored, true);
    assert.equal(existsSync(userDesktop), false); // override removed cleanly

    // 3. macOS .app Info.plist version detection (both .app root and Contents/MacOS)
    const macApp = join(root, 'Antigravity.app');
    const macContents = join(macApp, 'Contents');
    const macBinDir = join(macContents, 'MacOS');
    mkdirSync(macBinDir, { recursive: true });
    writeFileSync(
      join(macContents, 'Info.plist'),
      '<?xml version="1.0"?><plist><dict><key>CFBundleShortVersionString</key><string>2.36.0</string></dict></plist>',
      'utf8',
    );
    assert.equal(detectOfficialAntigravityVersion({ antigravityInstallDir: macApp }).installedVersion, '2.36.0');
    assert.equal(detectOfficialAntigravityVersion({ antigravityInstallDir: macBinDir }).installedVersion, '2.36.0');
    assert.equal(detectOfficialAntigravityVersion({ antigravityInstallDir: macApp }).status, 'verified');

    // 4. Linux wrapper script version detection (/usr/bin/antigravity -> /opt/antigravity)
    const fakeShare = join(root, 'share', 'antigravity');
    const fakeBin = join(root, 'bin');
    mkdirSync(fakeShare, { recursive: true });
    mkdirSync(fakeBin, { recursive: true });
    const fakeRealBin = join(fakeShare, 'antigravity');
    writeFileSync(fakeRealBin, 'ELF', 'utf8');
    writeFileSync(join(fakeShare, 'version'), '44.9.1\n', 'utf8');
    const wrapper = join(fakeBin, 'antigravity');
    writeFileSync(wrapper, `#!/usr/bin/env sh\nexec "${fakeRealBin.replace(/\\/g, '/')}" "$@"\n`, 'utf8');
    const linuxVer = detectOfficialAntigravityVersion({ antigravityExe: wrapper });
    assert.equal(linuxVer.installedVersion, '44.9.1');
    assert.equal(linuxVer.status, 'verified');

    // 5. macOS DYLD_INSERT_LIBRARIES & Linux LD_PRELOAD proxy conflict detection
    const emptyPlugins = join(root, 'empty-plugins');
    mkdirSync(emptyPlugins, { recursive: true });
    const macCf = scanPluginConflicts({
      pluginsDir: emptyPlugins,
      configPath: join(root, 'no-cfg.json'),
      antigravityInstallDir: macBinDir,
      settings: { ...DEFAULT_SETTINGS },
      env: { DYLD_INSERT_LIBRARIES: '/usr/local/lib/libantigravity_proxy.dylib' },
      platform: 'darwin',
    });
    assert.ok(macCf.conflicts.some(c => c.sourceId === 'env:dyld-proxy' && c.moduleId === 'noTunProxy'));

    const linuxCf = scanPluginConflicts({
      pluginsDir: emptyPlugins,
      configPath: join(root, 'no-cfg.json'),
      antigravityInstallDir: fakeShare,
      settings: { ...DEFAULT_SETTINGS },
      env: { LD_PRELOAD: '/usr/lib/libproxychains4.so' },
      platform: 'linux',
    });
    assert.ok(linuxCf.conflicts.some(c => c.sourceId === 'env:ld-preload-proxy' && c.moduleId === 'noTunProxy'));

    // 6. POSIX file URL encoding, D-Bus-absent Linux reveal fallback & modern Linux terminals
    assert.equal(posixPathToFileUrl('/home/alice/my doc #1.pdf'), 'file:///home/alice/my%20doc%20%231.pdf');
    const revNoDbus = buildLinuxRevealCommand(
      { isDirectory: false, targetPath: '/home/alice/a.txt', folderPath: '/home/alice' },
      { hasCommand: cmd => cmd === 'dbus-send' || cmd === 'nautilus', env: {} },
    );
    assert.equal(revNoDbus.command, 'nautilus');
    assert.deepEqual(revNoDbus.args, ['--select', '/home/alice/a.txt']);

    const termPtyxis = buildLinuxTerminalCommand('/home/alice/proj', { hasCommand: cmd => cmd === 'ptyxis' || cmd === 'x-terminal-emulator' });
    assert.equal(termPtyxis.command, 'ptyxis');
    const termFallback = buildLinuxTerminalCommand('/home/alice/proj', { hasCommand: cmd => cmd === 'x-terminal-emulator' });
    assert.equal(termFallback.command, 'x-terminal-emulator');
    assert.deepEqual(termFallback.args, []);

    // 7. macOS/Linux wallpaper import with ~/ and file:// URI
    const fakeHome = join(root, 'fakehome');
    const picDir = join(fakeHome, 'Pictures');
    const wpStore = join(root, 'wps');
    mkdirSync(picDir, { recursive: true });
    writeFileSync(join(picDir, 'sea.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    const importedTilde = importWallpaperFromLocalPath('~/Pictures/sea.png', wpStore, fakeHome);
    assert.equal(importedTilde, 'custom:sea.png');

    // 8. POSIX shell primary command parsing & Snap/Flatpak DevToolsActivePort discovery
    assert.equal(extractPrimaryCommand('export NODE_ENV=test && pytest -q', 'linux'), 'pytest');
    assert.equal(extractPrimaryCommand('sudo npm run build', 'darwin'), 'npm');
    assert.equal(extractPrimaryCommand('if true; then\nfi', 'linux'), 'bash');
    const snapPort = resolveDevToolsPortFile({
      platform: 'linux',
      env: {},
      home: '/home/demo',
      existsImpl: p => p.replace(/\\/g, '/') === '/home/demo/snap/antigravity/current/.config/Antigravity/DevToolsActivePort',
    });
    assert.equal(snapPort.replace(/\\/g, '/'), '/home/demo/snap/antigravity/current/.config/Antigravity/DevToolsActivePort');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('Issue #4 auto-compact guard prevents duplicate /compact during subagents, queued messages, and long >60s turns', async () => {
  const { DatabaseSync } = await import('node:sqlite');

  // 1. inspectQueuedItemIsCompact detects structured slashCommand & plain /compact without false positives
  const slashCompactItem = {
    msgId: 'm1',
    step: {
      items: [
        {
          $typeName: 'exa.codeium_common_pb.TextOrScopeItem',
          chunk: {
            case: 'item',
            value: {
              scopeItem: {
                case: 'slashCommand',
                value: { info: { name: 'compact' } },
              },
            },
          },
        },
      ],
    },
  };
  assert.equal(inspectQueuedItemIsCompact(slashCompactItem), true);
  assert.equal(inspectQueuedItemIsCompact({ step: { userResponse: '/compact' } }), true);
  assert.equal(inspectQueuedItemIsCompact({ step: { items: [{ chunk: { case: 'text', value: '  /compact  ' } }] } }), true);
  assert.equal(inspectQueuedItemIsCompact({ step: { userResponse: '继续优化 macOS 适配' } }), false);
  assert.equal(inspectQueuedItemIsCompact(null), false);

  const idleCtrl = { isRunning: false, queuedCount: 0, hasQueuedCompact: false, hasActiveBackgroundWork: false };
  const t0 = 1_700_000_000_000;

  // 2. Main agent yields while background subagent is active -> skip even 1st /compact!
  assert.deepEqual(
    evaluateAutoCompactGuard({
      threshold: 80,
      context: { conversationId: 'conv-1', contextPct: 88, requestCount: 10, completedCompactCount: 0, hasPendingCompact: false, compacted: false },
      control: { ...idleCtrl, hasActiveBackgroundWork: true },
      prevRecord: null,
      activeConversationId: 'conv-1',
      now: t0,
    }),
    { allow: false, reason: 'background-work-active' },
  );

  // 3. Exact Issue #4 reproduction: subagent runs 3 minutes (> 60s), reqCount increases 10 -> 11, contextPct still > threshold!
  const prevAfterFirstCompact = { at: t0, reqCount: 10, completedCompactCount: 0 };

  // 3a. Blocked by queued /compact detection
  assert.deepEqual(
    evaluateAutoCompactGuard({
      threshold: 80,
      context: { conversationId: 'conv-1', contextPct: 89, requestCount: 11, completedCompactCount: 0, hasPendingCompact: false, compacted: false },
      control: { ...idleCtrl, queuedCount: 1, hasQueuedCompact: true },
      prevRecord: prevAfterFirstCompact,
      activeConversationId: 'conv-1',
      now: t0 + 180_000,
    }),
    { allow: false, reason: 'queued-compact-exists' },
  );

  // 3b. Blocked by any pending queued user messages
  assert.deepEqual(
    evaluateAutoCompactGuard({
      threshold: 80,
      context: { conversationId: 'conv-1', contextPct: 89, requestCount: 11, completedCompactCount: 0, hasPendingCompact: false, compacted: false },
      control: { ...idleCtrl, queuedCount: 2, hasQueuedCompact: false },
      prevRecord: prevAfterFirstCompact,
      activeConversationId: 'conv-1',
      now: t0 + 180_000,
    }),
    { allow: false, reason: 'queued-messages-pending' },
  );

  // 3c. Even if DOM queue appeared empty, completedCompactCount did NOT advance (0 <= 0) -> MUST NOT bypass after 60s!
  assert.deepEqual(
    evaluateAutoCompactGuard({
      threshold: 80,
      context: { conversationId: 'conv-1', contextPct: 89, requestCount: 11, completedCompactCount: 0, hasPendingCompact: false, compacted: false },
      control: idleCtrl,
      prevRecord: prevAfterFirstCompact,
      activeConversationId: 'conv-1',
      now: t0 + 180_000,
    }),
    { allow: false, reason: 'awaiting-previous-compact-completion' },
  );

  // 4. Backend step_type=23 running/pending -> blocked
  assert.deepEqual(
    evaluateAutoCompactGuard({
      threshold: 80,
      context: { conversationId: 'conv-1', contextPct: 89, requestCount: 11, completedCompactCount: 0, hasPendingCompact: true, compacted: false },
      control: idleCtrl,
      prevRecord: null,
      activeConversationId: 'conv-1',
      now: t0 + 180_000,
    }),
    { allow: false, reason: 'pending-compact-step' },
  );

  // 5. After 1st /compact actually completes (completedCompactCount: 0 -> 1) and later turns push context back > threshold -> allowed!
  assert.deepEqual(
    evaluateAutoCompactGuard({
      threshold: 80,
      context: { conversationId: 'conv-1', contextPct: 85, requestCount: 20, completedCompactCount: 1, hasPendingCompact: false, compacted: false },
      control: idleCtrl,
      prevRecord: prevAfterFirstCompact,
      activeConversationId: 'conv-1',
      now: t0 + 240_000,
    }),
    { allow: true, reason: 'ok' },
  );

  // 6. Conversation ID mismatch protection
  assert.deepEqual(
    evaluateAutoCompactGuard({
      threshold: 80,
      context: { conversationId: 'conv-old', contextPct: 92, requestCount: 20, completedCompactCount: 1, hasPendingCompact: false, compacted: false },
      control: idleCtrl,
      prevRecord: null,
      activeConversationId: 'conv-new',
      now: t0 + 240_000,
    }),
    { allow: false, reason: 'conversation-mismatch' },
  );

  // 7. SQLite telemetry exposes completedCompactCount & hasPendingCompact accurately
  const root = mkdtempSync(join(tmpdir(), 'agy-compact-count-'));
  try {
    const dbPath = join(root, 'conv-compact-guard.db');
    const db = new DatabaseSync(dbPath);
    db.exec(`
      CREATE TABLE steps (idx INTEGER PRIMARY KEY, step_type INTEGER, status INTEGER, metadata BLOB, step_payload BLOB);
      CREATE TABLE gen_metadata (idx INTEGER PRIMARY KEY, data BLOB);
    `);
    db.prepare('INSERT INTO steps VALUES (1, 14, 3, NULL, NULL)').run();
    db.prepare('INSERT INTO steps VALUES (2, 23, 2, NULL, NULL)').run(); // pending/running /compact!
    db.close();

    const eng = createTelemetryEngine({ conversationDirs: [root] });
    const m1 = eng.getConversationMetrics('conv-compact-guard');
    assert.equal(m1.completedCompactCount, 0);
    assert.equal(m1.hasPendingCompact, true);

    // Mark compact completed (status = 3)
    const db2 = new DatabaseSync(dbPath);
    db2.prepare('UPDATE steps SET status = 3 WHERE idx = 2').run();
    db2.prepare('INSERT INTO steps VALUES (3, 14, 3, NULL, NULL)').run();
    db2.prepare('INSERT INTO steps VALUES (4, 23, 3, NULL, NULL)').run();
    db2.close();

    const m2 = eng.getConversationMetrics('conv-compact-guard');
    assert.equal(m2.completedCompactCount, 2);
    assert.equal(m2.hasPendingCompact, false);
    assert.equal(m2.lastCompactStepIdx, 4);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('telemetry exposes per-request recentRequests with timestamps, TTFT, speed, provider, and bucket avgTtft/p95Ttft', async () => {
  assert.equal(detectModelProvider('Gemini 4 Neon (XHigh)'), 'Google');
  assert.equal(detectModelProvider('Claude 3.7 Sonnet'), 'Anthropic');
  assert.equal(detectModelProvider('gpt-6.2-sol'), 'OpenAI');
  assert.equal(detectModelProvider('custom-local'), '会话日志');

  const { DatabaseSync } = await import('node:sqlite');
  const root = mkdtempSync(join(tmpdir(), 'agy-reqlogs-'));
  try {
    const convDir = join(root, 'antigravity', 'conversations');
    mkdirSync(convDir, { recursive: true });
    const dbPath = join(convDir, 'conv-logs.db');
    const db = new DatabaseSync(dbPath);
    db.exec(`
      CREATE TABLE steps (idx INTEGER PRIMARY KEY, step_type INTEGER, status INTEGER, metadata BLOB, step_payload BLOB);
      CREATE TABLE gen_metadata (idx INTEGER PRIMARY KEY, data BLOB);
    `);

    const encVarint = n => {
      const out = [];
      let v = BigInt(n);
      do {
        let b = Number(v & 0x7fn);
        v >>= 7n;
        if (v > 0n) b |= 0x80;
        out.push(b);
      } while (v > 0n);
      return Buffer.from(out);
    };
    const pbVar = (fn, n) => Buffer.concat([encVarint((fn << 3) | 0), encVarint(n)]);
    const pbBytes = (fn, buf) => Buffer.concat([encVarint((fn << 3) | 2), encVarint(buf.length), buf]);
    const pbStr = (fn, s) => pbBytes(fn, Buffer.from(s, 'utf8'));
    const pbDur = sec => {
      const s = Math.floor(sec);
      const ns = Math.round((sec - s) * 1e9);
      return Buffer.concat([pbVar(1, s), pbVar(2, ns)]);
    };
    const pbStepMeta = tsSec => pbBytes(8, pbVar(1, tsSec));
    const pbGen = ({ stepIdx, uncachedIn, cachedIn, totalOut, thinkTok, ttft, streaming, display, modelId }) => {
      const usage = Buffer.concat([
        pbVar(2, uncachedIn),
        pbVar(5, cachedIn),
        pbVar(3, totalOut),
        pbVar(9, thinkTok),
        pbVar(10, Math.max(0, totalOut - thinkTok)),
      ]);
      const m1 = Buffer.concat([
        pbBytes(4, usage),
        pbBytes(11, pbDur(ttft)),
        pbBytes(12, pbDur(streaming)),
        pbStr(19, modelId),
        pbStr(21, display),
      ]);
      return Buffer.concat([pbBytes(1, m1), pbVar(2, stepIdx)]);
    };

    const nowSec = Math.floor(Date.now() / 1000);
    db.prepare('INSERT INTO steps VALUES (1, 15, 3, ?, NULL)').run(pbStepMeta(nowSec - 120));
    db.prepare('INSERT INTO steps VALUES (2, 15, 3, ?, NULL)').run(pbStepMeta(nowSec - 10));
    db.prepare('INSERT INTO gen_metadata VALUES (1, ?)').run(
      pbGen({ stepIdx: 1, uncachedIn: 6473, cachedIn: 344000, totalOut: 955, thinkTok: 200, ttft: 20.4, streaming: 12.5, display: 'Gemini 4 Neon (XHigh)', modelId: 'gemini-4-neon' }),
    );
    db.prepare('INSERT INTO gen_metadata VALUES (2, ?)').run(
      pbGen({ stepIdx: 2, uncachedIn: 2400, cachedIn: 350000, totalOut: 800, thinkTok: 150, ttft: 4.2, streaming: 5.8, display: 'Claude 3.7 Sonnet', modelId: 'claude-3-7-sonnet' }),
    );
    db.close();

    const eng = createTelemetryEngine({ conversationDirs: [convDir] });
    const dash = eng.getUsageDashboard();
    assert.equal(dash.recentRequests.length, 2);
    // Newest first (idx=2 at nowSec-10 comes before idx=1 at nowSec-120)
    const r0 = dash.recentRequests[0];
    const r1 = dash.recentRequests[1];
    assert.equal(r0.idx, 2);
    assert.equal(r0.app, 'Antigravity');
    assert.equal(r0.provider, 'Anthropic');
    assert.equal(r0.ttft, 4.2);
    assert.equal(r0.speed, 137.9);
    assert.equal(r0.e2eSpeed, 80);
    assert.equal(r1.idx, 1);
    assert.equal(r1.provider, 'Google');
    assert.equal(r1.ttft, 20.4);
    assert.equal(r1.uncachedIn, 6473);
    assert.equal(r1.cachedIn, 344000);
    assert.equal(r1.totalOut, 955);
    assert.equal(dash.totals.all.avgTtft, 12.3);
    assert.equal(dash.totals.all.p95Ttft, 20.4);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('Issue #6 regression: live DOM style probe ignores Antigravity native home-greeting/React styles while detecting real external theme injectors, and official version reads app.asar (2.36.0) over Electron version (44.9.1)', () => {
  // 1. Exact native Antigravity [data-testid="home-greeting"] <style> (2830B) MUST NOT trigger false positive
  const homeGreetingCss = `
    .home-greeting-mark { opacity: 0.9; }
    .home-greeting-title.home-greeting-frosted {
      margin-top: 0;
      background-color: color-mix(in srgb, var(--card) 52%, transparent);
      border: 1px solid color-mix(in srgb, var(--foreground) 10%, transparent);
      -webkit-backdrop-filter: blur(20px) saturate(1.4);
      backdrop-filter: blur(20px) saturate(1.4);
      box-shadow:
        inset 0 1px 0 color-mix(in srgb, var(--card) 65%, transparent),
        var(--glass-shadow, 0 8px 24px -8px rgb(0 0 0 / 0.14));
    }
    .dark .home-greeting-title.home-greeting-frosted {
      background-color: color-mix(in srgb, var(--background) 42%, transparent);
    }
  `;
  // Safe with DOM flags (real browser state)
  assert.equal(isForeignThemeStyle({
    id: '',
    text: homeGreetingCss,
    inRoot: true,
    inHomeGreeting: true,
    isReactOwned: true,
  }), false);
  // Safe even without DOM flags (defense-in-depth CSS-only check)
  assert.equal(isForeignThemeStyle({ id: '', text: homeGreetingCss }), false);

  // 2. Unknown future native scoped component reading var(--background) + backdrop-filter MUST NOT false positive
  const futureNativeCss = `
    .some-new-panel-card {
      background-color: color-mix(in srgb, var(--background) 48%, transparent);
      backdrop-filter: blur(18px);
      box-shadow: var(--glass-shadow);
    }
  `;
  assert.equal(isForeignThemeStyle({ id: '', text: futureNativeCss, inRoot: true, isReactOwned: true }), false);
  assert.equal(isForeignThemeStyle({ id: '', text: futureNativeCss }), false);

  // 3. Antigravity's native <head> bootstrap style & own agy-beautify style MUST NOT trigger
  assert.equal(isForeignThemeStyle({
    id: '',
    text: 'html, body, #root { height: 100%; margin: 0; overflow: hidden; background-color: transparent; }',
  }), false);
  assert.equal(isForeignThemeStyle({
    id: 'agy-beautify-wallpaper-style',
    text: ':root { --background: #0c101b !important; } .agy-shell { backdrop-filter: blur(20px); }',
  }), false);

  // 4. Real third-party theme/wallpaper injectors MUST still be caught accurately
  assert.equal(isForeignThemeStyle({
    id: 'agy-capsule-theme',
    text: ':root { --background: #0d1117 !important; } .agy-shell { backdrop-filter: blur(16px); }',
  }), true);
  assert.equal(isForeignThemeStyle({
    id: '',
    text: 'body { background-image: url("data:image/png;base64,AAA"); } .agy-shell { backdrop-filter: blur(14px); }',
  }), true);
  assert.equal(isForeignThemeStyle({
    id: '',
    text: ':root { --background: #111827 !important; --foreground: #f8fafc !important; }',
  }), true);

  // 5. Official version detection prefers resources/app.asar (2.36.0) over Electron `version` file (44.9.1)
  const root = mkdtempSync(join(tmpdir(), 'agy-asar-ver-'));
  try {
    const installDir = join(root, 'antigravity');
    const resDir = join(installDir, 'resources');
    mkdirSync(resDir, { recursive: true });
    writeFileSync(join(installDir, 'version'), '44.9.1\n', 'utf8');

    // Build minimal valid Electron ASAR archive containing package.json {"version":"2.36.0"}
    const pkgBytes = Buffer.from(JSON.stringify({ name: 'antigravity', version: '2.36.0' }), 'utf8');
    const metaBytes = Buffer.from(JSON.stringify({ files: { 'package.json': { size: pkgBytes.length, offset: '0' } } }), 'utf8');
    const padLen = (4 - (metaBytes.length % 4)) % 4;
    const innerPicklePayload = 4 + metaBytes.length + padLen;
    const headerSize = 4 + innerPicklePayload;
    const hdr = Buffer.alloc(16);
    hdr.writeUInt32LE(4, 0);
    hdr.writeUInt32LE(headerSize, 4);
    hdr.writeUInt32LE(innerPicklePayload, 8);
    hdr.writeUInt32LE(metaBytes.length, 12);
    const asarFile = join(resDir, 'app.asar');
    writeFileSync(asarFile, Buffer.concat([hdr, metaBytes, Buffer.alloc(padLen), pkgBytes]));

    assert.equal(readPackageVersionFromAsar(asarFile), '2.36.0');
    const det = detectOfficialAntigravityVersion({
      antigravityInstallDir: installDir,
      lastSeenVersion: '44.9.1', // legacy Electron version stored by v2.0.0 should NOT cause fake upgrade warning
      liveDomSignals: { domHealth: { missingAnchors: [] } },
    });
    assert.equal(det.installedVersion, '2.36.0');
    assert.equal(det.source, 'app.asar');
    assert.equal(det.status, 'verified');
    assert.equal(det.changedSinceLastRun, false);

    // Genuine future Antigravity release 2.41.0 after 2.40.0 SHOULD flag updated
    const pkgBytesNew = Buffer.from(JSON.stringify({ name: 'antigravity', version: '2.41.0' }), 'utf8');
    const metaBytesNew = Buffer.from(JSON.stringify({ files: { 'package.json': { size: pkgBytesNew.length, offset: '0' } } }), 'utf8');
    const padNew = (4 - (metaBytesNew.length % 4)) % 4;
    const innerNew = 4 + metaBytesNew.length + padNew;
    const hdrNew = Buffer.alloc(16);
    hdrNew.writeUInt32LE(4, 0);
    hdrNew.writeUInt32LE(4 + innerNew, 4);
    hdrNew.writeUInt32LE(innerNew, 8);
    hdrNew.writeUInt32LE(metaBytesNew.length, 12);
    writeFileSync(asarFile, Buffer.concat([hdrNew, metaBytesNew, Buffer.alloc(padNew), pkgBytesNew]));

    const detNew = detectOfficialAntigravityVersion({
      antigravityInstallDir: installDir,
      lastSeenVersion: '2.40.0',
      liveDomSignals: { domHealth: { missingAnchors: [] } },
    });
    assert.equal(detNew.installedVersion, '2.41.0');
    assert.equal(detNew.status, 'updated');
    assert.equal(detNew.changedSinceLastRun, true);
    assert.equal(detNew.newerThanTested, true);

    // 6. Removed/disabled plugin leaving orphaned DOM runtime is marked as cleanable residue
    const emptyPluginsDir = join(root, 'empty-plugins');
    mkdirSync(emptyPluginsDir, { recursive: true });
    const orphanRep = scanPluginConflicts({
      pluginsDir: emptyPluginsDir,
      configPath: join(root, 'no-cfg.json'),
      antigravityInstallDir: installDir,
      skipEnvDllScan: true,
      settings: { revealEnabled: true },
      liveDomSignals: {
        foreignThemeStyles: [],
        foreignGlobals: ['__agyRevealRuntime', '__agyRevealInvoke'],
        foreignWidgets: ['#agy-reveal-toast-host'],
      },
    });
    const revHit = orphanRep.conflicts.find(c => c.sourceId === 'dom:foreign-reveal');
    assert.ok(revHit);
    assert.equal(revHit.isOrphanResidue, true);
    assert.equal(revHit.canCleanupResidue, true);
    assert.equal(revHit.cleanupTarget, 'reveal');
    assert.match(revHit.sourceName, /残留/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('atmosphere presets include Cyberpunk (#41) and Organic Biophilic (#42), remove Pixel Art / Minimal Frost, and migrate legacy settings', () => {
  const root = mkdtempSync(join(tmpdir(), 'agy-themes-'));
  try {
    const ids = new Set(PRESETS.map(p => p.id));
    assert.equal(ids.has('cyberpunk-night'), true);
    assert.equal(ids.has('organic-biophilic'), true);
    assert.equal(ids.has('pixel-art-retro'), false);
    assert.equal(ids.has('focus-minimal'), false);

    const wps = listWallpapers(join(root, 'empty-wps'));
    assert.equal(wps.some(w => w.id === 'pixel-art-gameboy'), false);
    for (const [presetId, expectedSkin, expectedWp, expectedMode, expectedPrefix] of [
      ['cyberpunk-night', 'cyberpunk', 'cyberpunk-neon-city', 'dark', 'data:image/jpeg;base64,'],
      ['organic-biophilic', 'organic-biophilic', 'organic-biophilic-grove', 'light', 'data:image/svg+xml;base64,'],
    ]) {
      const patch = getPresetPatch(presetId);
      assert.ok(patch, `missing preset patch for ${presetId}`);
      assert.equal(patch.themeSkin, expectedSkin);
      assert.equal(patch.wallpaperId, expectedWp);
      assert.equal(patch.themeMode, expectedMode);
      assert.equal(wps.some(w => w.id === expectedWp && w.builtin), true);
      assert.ok(resolveWallpaperDataUri(expectedWp, join(root, 'empty-wps')).startsWith(expectedPrefix));
    }

    // Classic presets cleanly reset themeSkin to default
    assert.equal(getPresetPatch('liquid-dark')?.themeSkin, 'default');
    assert.equal(getPresetPatch('clean-native')?.themeSkin, 'default');

    // Settings store persists valid themeSkin and gracefully migrates removed presets/wallpapers
    const store = createSettingsStore(join(root, 'settings.json'));
    store.update(getPresetPatch('cyberpunk-night'));
    assert.equal(store.read().themeSkin, 'cyberpunk');
    assert.equal(store.read().activePreset, 'cyberpunk-night');
    store.update({ activePreset: 'pixel-art-retro', themeSkin: 'pixel-art', wallpaperId: 'pixel-art-gameboy', themeFont: 'pixel-art' });
    assert.equal(store.read().activePreset, DEFAULT_SETTINGS.activePreset);
    assert.equal(store.read().themeSkin, 'default');
    assert.equal(store.read().wallpaperId, DEFAULT_SETTINGS.wallpaperId);
    assert.equal(store.read().themeFont, 'auto');
    store.update({ activePreset: 'focus-minimal' });
    assert.equal(store.read().activePreset, DEFAULT_SETTINGS.activePreset);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('theme font presets, auto-matching per atmosphere skin, custom font sanitization & UI script syntax', () => {
  assert.ok(FONT_PRESETS.length >= 8);
  for (const id of ['auto', 'native', 'cyberpunk', 'organic-biophilic', 'wenkai', 'editorial', 'mono', 'custom']) {
    assert.ok(FONT_PRESETS.some(f => f.id === id), `missing font preset: ${id}`);
  }
  assert.equal(FONT_PRESETS.some(f => f.id === 'pixel-art'), false);
  assert.equal(DEFAULT_SETTINGS.themeFont, 'auto');
  assert.equal(resolveEffectiveFontKey({ themeFont: 'auto', themeSkin: 'cyberpunk' }), 'cyberpunk');
  assert.equal(resolveEffectiveFontKey({ themeFont: 'auto', themeSkin: 'organic-biophilic' }), 'organic-biophilic');
  assert.equal(resolveEffectiveFontKey({ themeFont: 'auto', themeSkin: 'default' }), 'native');
  assert.equal(resolveEffectiveFontKey({ themeFont: 'wenkai', themeSkin: 'cyberpunk' }), 'wenkai');
  assert.equal(resolveEffectiveFontKey({ themeFont: 'native', themeSkin: 'cyberpunk' }), 'native');

  assert.equal(sanitizeCustomFontFamily('Maple Mono; body { display:none }'), 'Maple Mono body display:none');
  assert.equal(sanitizeCustomFontFamily('  霞鹜文楷  '), '霞鹜文楷');

  const dir = mkdtempSync(join(tmpdir(), 'agy-font-test-'));
  try {
    const store = createSettingsStore(join(dir, 'settings.json'));
    assert.equal(store.read().themeFont, 'auto');
    const u1 = store.update({ themeFont: 'wenkai', customFontFamily: 'Maple Mono' });
    assert.equal(u1.themeFont, 'wenkai');
    assert.equal(u1.customFontFamily, 'Maple Mono');
    const u2 = store.update({ themeFont: 'invalid-font-id' });
    assert.equal(u2.themeFont, 'auto');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  const scriptSrc = createSidebarScript();
  assert.doesNotThrow(() => new Function(scriptSrc));
});

test('Linux hardening: LF-only POSIX scripts/.desktop, loopbackFetch proxy bypass, /proc CDP discovery, AppImage/Flatpak, $TERMINAL, and pure-Node ZIP extract', async () => {
  // 1. Generated POSIX shell scripts MUST contain zero CR (\r) bytes
  const launchSh = buildPosixLauncherSh();
  const cliSh = buildPosixCliProxySh();
  assert.equal(launchSh.includes('\r'), false, 'launch_antigravity_notun.sh must be LF-only');
  assert.equal(cliSh.includes('\r'), false, 'agy-proxy.sh must be LF-only');
  assert.ok(launchSh.startsWith('#!/usr/bin/env bash\n'));
  assert.ok(cliSh.startsWith('#!/usr/bin/env bash\n'));

  // 2. loopbackFetch bypasses broken HTTP_PROXY + NODE_USE_ENV_PROXY=1
  const http = await import('node:http');
  const srv = http.createServer((req, res) => { res.end('LOOPBACK_OK'); });
  await new Promise(resolve => srv.listen(0, '127.0.0.1', resolve));
  const prevProxy = process.env.HTTP_PROXY;
  const prevUse = process.env.NODE_USE_ENV_PROXY;
  const prevNoProxy = process.env.NO_PROXY;
  try {
    const port = srv.address().port;
    process.env.HTTP_PROXY = 'http://127.0.0.1:19999';
    process.env.NODE_USE_ENV_PROXY = '1';
    process.env.NO_PROXY = '';
    const r = await loopbackFetch(`http://127.0.0.1:${port}/ping`);
    assert.equal(r.status, 200);
    assert.equal(await r.text(), 'LOOPBACK_OK');
    const np = ensureLoopbackNoProxy({});
    assert.ok(np.includes('127.0.0.1') && np.includes('localhost') && np.includes('[::1]'));
  } finally {
    srv.close();
    if (prevProxy === undefined) delete process.env.HTTP_PROXY; else process.env.HTTP_PROXY = prevProxy;
    if (prevUse === undefined) delete process.env.NODE_USE_ENV_PROXY; else process.env.NODE_USE_ENV_PROXY = prevUse;
    if (prevNoProxy === undefined) delete process.env.NO_PROXY; else process.env.NO_PROXY = prevNoProxy;
  }

  // 3. Linux /proc CDP discovery + multi-candidate newest-mtime sorting + AppImage/Flatpak resolution
  const root = mkdtempSync(join(tmpdir(), 'agy-linux-hardening-'));
  try {
    const procDir = join(root, 'proc');
    const p1 = join(procDir, '1234');
    mkdirSync(p1, { recursive: true });
    const customProfile = join(root, 'custom-agy-profile');
    mkdirSync(customProfile, { recursive: true });
    writeFileSync(join(customProfile, 'DevToolsActivePort'), '41234\n/devtools/browser/abc\n', 'utf8');
    writeFileSync(
      join(p1, 'cmdline'),
      ['/opt/google/antigravity/antigravity', `--user-data-dir=${customProfile}`, '--remote-debugging-port=42222'].join('\0'),
      'utf8',
    );
    const hints = discoverLinuxProcCdpHints({ procDir });
    assert.deepEqual(hints.userDataDirs, [customProfile]);
    assert.deepEqual(hints.directPorts, ['42222']);

    const cands = resolveDevToolsPortCandidates({
      platform: 'linux',
      home: join(root, 'fakehome'),
      env: { XDG_CONFIG_HOME: join(root, 'fakehome', '.config') },
      procDir,
    });
    assert.equal(cands.files[0], join(customProfile, 'DevToolsActivePort'));
    assert.deepEqual(cands.directPorts, ['42222']);

    // AppImage & AUR binary detection
    const appImg = join(root, 'Antigravity-2.36.0.AppImage');
    writeFileSync(appImg, '', 'utf8');
    assert.equal(
      resolveAntigravityExecutable('/usr/bin/node', { platform: 'linux', env: { APPIMAGE: appImg }, home: root }),
      appImg,
    );

    // Desktop override preserves matched filename (google-antigravity.desktop) and stays LF-only
    const sysApps = join(root, 'sys-apps');
    const userApps = join(root, 'user-apps');
    mkdirSync(sysApps, { recursive: true });
    writeFileSync(join(sysApps, 'google-antigravity.desktop'), '[Desktop Entry]\r\nName=Antigravity\r\nExec=/opt/google/antigravity/antigravity %U\r\n', 'utf8');
    const rep = repairLinuxCdpDesktopEntry({
      configDir: join(root, 'cfg'),
      appsDir: userApps,
      sysAppsDirs: [sysApps],
    });
    assert.equal(rep.ok, true);
    assert.equal(rep.patched[0], join(userApps, 'google-antigravity.desktop'));
    const patchedTxt = readFileSync(rep.patched[0], 'utf8');
    assert.equal(patchedTxt.includes('\r'), false, 'patched .desktop must be LF-only');
    assert.ok(patchedTxt.includes('--remote-debugging-port=0'));

    // Desktop launcher uses /usr/bin/env bash and LF-only
    const deskDir = join(root, 'Desktop');
    const deskRes = syncLinuxDesktopEntries({
      enable: true,
      shPath: '/home/demo/launch.sh',
      desktopDir: deskDir,
      appsDir: userApps,
      includeStartMenu: false,
    });
    assert.equal(deskRes.ok, true);
    const deskTxt = readFileSync(deskRes.desktopShortcut, 'utf8');
    assert.equal(deskTxt.includes('\r'), false);
    assert.ok(deskTxt.includes('Exec=/usr/bin/env bash'));

    // $TERMINAL preference in buildLinuxTerminalCommand
    const termCmd = buildLinuxTerminalCommand('/srv/demo', {
      hasCommand: cmd => cmd === 'kitty' || cmd === 'gnome-terminal',
      env: { TERMINAL: 'kitty' },
    });
    assert.equal(termCmd.command, 'kitty');

    // Pure-Node ZIP extraction works without unzip/bsdtar/python3 and blocks path traversal
    const zipFile = join(root, 'pkg.zip');
    writeFileSync(zipFile, buildTestZip({ 'agy-beautify/plugin.json': '{"name":"agy-beautify","version":"2.1.0"}' }));
    const extDir = join(root, 'extracted');
    extractZipPureNode(zipFile, extDir);
    assert.equal(JSON.parse(readFileSync(join(extDir, 'agy-beautify', 'plugin.json'), 'utf8')).version, '2.1.0');

    const evilZip = join(root, 'evil.zip');
    writeFileSync(evilZip, buildTestZip({ '../escape.txt': 'bad' }));
    assert.throws(() => extractZipPureNode(evilZip, join(root, 'safe-out')), /非法路径/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('External CLI Subagent (DeepSeek Harness): state gating, permission ceiling, overlay YAML, hooks, MCP & bridge', async () => {
  const root = mkdtempSync(join(tmpdir(), 'agy-dsh-subagent-'));
  try {
    const statePath = join(root, 'ext-subagent-state.json');

    // 1. Default OFF state & module/global/per-session override precedence
    const st0 = readExtSubagentState(statePath);
    assert.equal(st0.moduleEnabled, false);
    assert.equal(isExtSubagentEffective(st0, 'conv-a'), false);

    // Module enabled + global disabled + per-session override ON/OFF
    updateExtSubagentState({ moduleEnabled: true, globalEnabled: false }, statePath);
    assert.equal(isExtSubagentEffective(readExtSubagentState(statePath), 'conv-a'), false);
    setConversationOverride('conv-a', 'on', statePath);
    assert.equal(isExtSubagentEffective(readExtSubagentState(statePath), 'conv-a'), true);
    assert.equal(isExtSubagentEffective(readExtSubagentState(statePath), 'conv-b'), false);

    // Global ON, but conv-a explicitly OFF
    updateExtSubagentState({ globalEnabled: true }, statePath);
    setConversationOverride('conv-a', 'off', statePath);
    assert.equal(isExtSubagentEffective(readExtSubagentState(statePath), 'conv-a'), false);
    assert.equal(isExtSubagentEffective(readExtSubagentState(statePath), 'conv-b'), true);

    // Module disabled overrides everything
    updateExtSubagentState({ moduleEnabled: false }, statePath);
    assert.equal(isExtSubagentEffective(readExtSubagentState(statePath), 'conv-b'), false);

    // 2. Permission ceiling never allows MCP caller to escalate past user lock
    assert.equal(capPermissionMode('workspace-write', 'read-only'), 'read-only');
    assert.equal(capPermissionMode('danger-full-access', 'read-only'), 'read-only');
    assert.equal(capPermissionMode('read-only', 'workspace-write'), 'read-only');
    assert.equal(capPermissionMode('danger-full-access', 'workspace-write'), 'workspace-write');
    assert.equal(capPermissionMode('', 'workspace-write'), 'workspace-write');

    // 3. Overlay YAML generation (LF-only, model injection guard, native deepseek-flash default)
    assert.equal(sanitizeDshModel('deepseek-reasoner'), 'deepseek-reasoner');
    assert.equal(sanitizeDshModel('bad\nmodel: hacked'), 'deepseek-flash');
    const ymlAcc = buildDshOverlayYaml({ authMode: 'auto', model: 'deepseek-reasoner', hasAccountHint: true, platform: 'win32' });
    assert.equal(ymlAcc.includes('\r'), false);
    assert.ok(ymlAcc.includes('provider: deepseek-account'));
    assert.ok(ymlAcc.includes('model: deepseek-reasoner'));
    assert.ok(ymlAcc.includes('id: authorization'));

    const ymlKey = buildDshOverlayYaml({ authMode: 'deepseek-official', model: 'deepseek-chat', hasAccountHint: true });
    assert.ok(ymlKey.includes('provider: deepseek-official'));
    assert.equal(ymlKey.includes('deepseek-account'), false);

    // 4. Direct Electron spawn spec uses ELECTRON_RUN_AS_NODE=1, stdin '-', shell=false, windowsHide=true
    const spec = buildDshSpawnSpec({
      detected: {
        installed: true,
        mode: 'electron-direct',
        exePath: 'E:\\dsh\\DeepSeek Harness.exe',
        cliJsPath: 'E:\\dsh\\resources\\app.asar\\dsh\\node_modules\\@deepseek-ai\\dsh-desktop-host\\lib\\cli.js',
        displayPath: 'E:\\dsh\\resources\\runtime\\cli\\bin\\dsh.cmd',
      },
      overlayPath: join(root, 'overlay.yml'),
      permissionMode: 'read-only',
      sessionId: 'session-abc-123',
    });
    assert.equal(spec.shell, false);
    assert.equal(spec.windowsHide, true);
    assert.equal(spec.env.ELECTRON_RUN_AS_NODE, '1');
    assert.equal(spec.args[0], '--expose-internals');
    assert.ok(spec.args.includes('--session-id'));
    assert.equal(spec.args[spec.args.length - 1], '-');

    // 5. Secret redaction & NDJSON parsing
    assert.equal(redactSecrets('key sk-1234567890abcdef1234 Bearer abcdefghijklmnopqrst', ['my-secret-val']).includes('1234567890'), false);
    assert.equal(redactSecrets('leak my-secret-val here', ['my-secret-val']).includes('my-secret-val'), false);
    assert.equal(parseDshJsonLine('{"type":"final","text":"PONG"}')?.text, 'PONG');
    assert.equal(parseDshJsonLine('not-json'), null);

    // 6. Lifecycle Hooks: zero-bloat prefix-cache-safe injection + PreToolUse hard gate
    updateExtSubagentState({ moduleEnabled: true, globalEnabled: false, sessionOverrides: {}, conversations: {} }, statePath);
    const hOff1 = processExtSubagentHook({ hookEventName: 'PreInvocation', conversationId: 'conv-hook', cwd: root }, { statePath });
    assert.deepEqual(hOff1, {}, 'OFF conversation injects nothing (zero cache impact)');

    const hDeny = processExtSubagentHook({ hookEventName: 'PreToolUse', conversationId: 'conv-hook', toolCall: { name: 'mcp_agy-dsh-subagent_dsh_run' } }, { statePath });
    assert.equal(hDeny.decision, 'deny');

    const hStopAllow = processExtSubagentHook({ hookEventName: 'PreToolUse', conversationId: 'conv-hook', toolCall: { name: 'dsh_stop' } }, { statePath });
    assert.equal(hStopAllow.decision, 'allow');

    // Flip ON -> injects once, second turn injects nothing
    setConversationOverride('conv-hook', 'on', statePath);
    const hOn1 = processExtSubagentHook({ hookEventName: 'PreInvocation', conversationId: 'conv-hook', cwd: root }, { statePath });
    assert.equal(hOn1.injectSteps?.length, 1);
    assert.match(hOn1.injectSteps[0].systemMessage.systemMessage, /External Subagent ON/);

    const hOn2 = processExtSubagentHook({ hookEventName: 'PreInvocation', conversationId: 'conv-hook', cwd: root }, { statePath });
    assert.deepEqual(hOn2, {}, 'Repeat turn while unchanged injects nothing');

    const hAllow = processExtSubagentHook({ hookEventName: 'PreToolUse', conversationId: 'conv-hook', toolCall: { name: 'dsh_run' } }, { statePath });
    assert.equal(hAllow.decision, 'allow');

    // Flip OFF -> injects one-time OFF notice, next turn injects nothing
    setConversationOverride('conv-hook', 'off', statePath);
    const hOffNotice = processExtSubagentHook({ hookEventName: 'PreInvocation', conversationId: 'conv-hook', cwd: root }, { statePath });
    assert.equal(hOffNotice.injectSteps?.length, 1);
    assert.match(hOffNotice.injectSteps[0].systemMessage.systemMessage, /External Subagent OFF/);
    const hOffSteady = processExtSubagentHook({ hookEventName: 'PreInvocation', conversationId: 'conv-hook', cwd: root }, { statePath });
    assert.deepEqual(hOffSteady, {});

    // 7. MCP JSON-RPC 2.0 handler + hard refusal when OFF
    const initRes = await handleMcpJsonRpc({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05' } }, { configDir: root });
    assert.equal(initRes.result.serverInfo.name, 'agy-dsh-subagent');
    const listRes = await handleMcpJsonRpc({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, { configDir: root });
    assert.deepEqual(listRes.result.tools.map(t => t.name), ['dsh_run', 'dsh_status', 'dsh_stop', 'dsh_info']);

    const callBlocked = await handleMcpJsonRpc({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'dsh_run', arguments: { task: 'hello', conversation_id: 'conv-hook' } },
    }, { configDir: root });
    assert.equal(callBlocked.result.isError, true);
    assert.match(callBlocked.result.content[0].text, /DISABLED/);

    // 8. Loopback bridge auth guard & health check
    const mgr = createExtSubagentManager({ configDir: root });
    const bridge = await mgr.startBridge();
    try {
      assert.ok(bridge && bridge.port > 0);
      await assert.rejects(
        () => bridgeHttpRequest({ port: bridge.port, token: 'wrong-token', method: 'GET', path: '/bridge/health' }),
        /Forbidden/,
      );
      const health = await bridgeHttpRequest({ port: bridge.port, token: bridge.token, method: 'GET', path: '/bridge/health' });
      assert.equal(health.ok, true);
      const infoRes = await handleMcpJsonRpc({
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: { name: 'dsh_info', arguments: { conversation_id: 'conv-hook' } },
      }, { configDir: root });
      assert.equal(infoRes.result.isError, false);
      assert.equal(JSON.parse(infoRes.result.content[0].text).enabledForConversation, false);
    } finally {
      await mgr.stopBridge();
    }

    // 9. Sidecar HTML & JS integrity
    const html = createSidebarHtml();
    assert.ok(html.includes('id="tab-subagent"'));
    assert.ok(html.includes('id="chkExtSessionEnabled"'));
    assert.ok(html.includes('id="btnExtPing"'));
    assert.ok(html.includes('id="selExtDefaultModel"'));
    assert.ok(html.includes('id="segExtRouting"'));
    assert.doesNotThrow(() => new Function(createSidebarScript()));
    assert.ok(MODULES_CATALOG.some(m => m.id === 'extSubagent' && m.defaultEnabled === false));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('External CLI Subagent v2: Desktop free model catalog, dual-orchestration routing, proxy isolation & anti-ban guards', () => {
  const root = mkdtempSync(join(tmpdir(), 'agy-dsh-catalog-'));
  try {
    const fakeDshHome = join(root, '.dsh');
    const deskDir = join(fakeDshHome, 'profiles', 'desktop');
    const wbDir = join(deskDir, 'node_modules', 'dsh-connect-workbuddy', 'lib');
    mkdirSync(wbDir, { recursive: true });
    writeFileSync(join(wbDir, 'index.js'), 'export default {};\n', 'utf8');
    writeFileSync(join(deskDir, 'cordis.patch.yml'), [
      '- id: agent-default-model',
      '  config:',
      '    provider: magpie',
      '    model: qoder/fast',
      '- id: llm-pi-ai',
      '  name: "@deepseek-ai/dsh-llm-pi-ai"',
      '  config:',
      '    providers:',
      '      magpie:',
      '        displayName: Magpie',
      '        baseURL: http://127.0.0.1:3425/v1',
      '        models:',
      '          - id: qoder/fast',
      '            name: Fast · Qoder',
      '- id: dsh-connect-workbuddy',
      '  name: dsh-connect-workbuddy',
      '  config:',
      '    regions:',
      '      global:',
      '        lastCatalog:',
      '          - id: deepseek-v4.1-flash',
      '            name: Deepseek-V4.1-Flash',
      '            creditMultiplier: 0',
      '          - id: gpt-6-astra',
      '            name: GPT-6-Astra',
      '            creditMultiplier: 6.67',
      '      cn:',
      '        lastCatalog:',
      '          - id: hy4flash-free',
      '            name: Hy4 flash',
      '            creditMultiplier: 0',
    ].join('\n') + '\n', 'utf8');

    // 1. Desktop model catalog parses 0x free models and prioritizes them first
    const cat = parseDesktopModelCatalog(fakeDshHome);
    assert.equal(cat.freeModels.length, 2);
    assert.equal(cat.models[0].provider, 'workbuddy-global');
    assert.equal(cat.models[0].id, 'deepseek-v4.1-flash');
    assert.equal(cat.models[0].free, true);
    assert.ok(cat.models.some(m => m.provider === 'magpie' && m.id === 'qoder/fast'));

    // 2. Default target auto-picks 0x free Desktop model (never paid DeepSeek API!)
    const state = readExtSubagentState(join(root, 'state.json'));
    const def = pickDefaultModelTarget(state, cat);
    assert.equal(def.provider, 'workbuddy-global');
    assert.equal(def.model, 'deepseek-v4.1-flash');

    // 3. Dual-orchestration routing policies
    // (a) orchestrator-free allows free models, blocks expensive 6.67x model & falls back safely
    const rFreeOk = resolveEffectiveModelTarget({
      state: { ...state, modelRoutingPolicy: 'orchestrator-free' },
      catalog: cat,
      requestedModelKey: 'workbuddy::hy4flash-free',
      fromPanel: false,
    });
    assert.equal(rFreeOk.provider, 'workbuddy');
    assert.equal(rFreeOk.model, 'hy4flash-free');
    assert.equal(rFreeOk.enforcedFallback, false);

    const rExpBlocked = resolveEffectiveModelTarget({
      state: { ...state, modelRoutingPolicy: 'orchestrator-free' },
      catalog: cat,
      requestedModelKey: 'workbuddy-global::gpt-6-astra',
      fromPanel: false,
    });
    assert.equal(rExpBlocked.enforcedFallback, true);
    assert.equal(rExpBlocked.model, 'deepseek-v4.1-flash');

    // (b) user-locked strictly enforces user's default model even when main model asks for another free model
    const rLocked = resolveEffectiveModelTarget({
      state: { ...state, modelRoutingPolicy: 'user-locked' },
      catalog: cat,
      requestedModelKey: 'workbuddy::hy4flash-free',
      fromPanel: false,
    });
    assert.equal(rLocked.enforcedFallback, true);
    assert.equal(rLocked.model, 'deepseek-v4.1-flash');

    // (c) User panel manual orchestration ALWAYS honors user's explicit model choice
    const rUser = resolveEffectiveModelTarget({
      state: { ...state, modelRoutingPolicy: 'user-locked' },
      catalog: cat,
      requestedModelKey: 'magpie::qoder/fast',
      fromPanel: true,
    });
    assert.equal(rUser.provider, 'magpie');
    assert.equal(rUser.model, 'qoder/fast');
    assert.equal(rUser.enforcedFallback, false);

    // (d) Role preset routing
    const rRole = resolveEffectiveModelTarget({
      state: {
        ...state,
        rolePresets: [{ id: 'debugger', name: '排错架构师', icon: '🧠', permissionMode: 'read-only', modelKey: 'magpie::qoder/fast' }],
      },
      catalog: cat,
      roleId: 'debugger',
      fromPanel: false,
    });
    assert.equal(rRole.provider, 'magpie');
    assert.equal(rRole.model, 'qoder/fast');

    // 4. Overlay YAML injects WorkBuddy plugin file:// URL or llm-pi-ai provider cleanly
    const wbYml = buildDshOverlayYaml({ provider: 'workbuddy-global', model: 'deepseek-v4.1-flash', dshHome: fakeDshHome });
    assert.equal(wbYml.includes('\r'), false);
    assert.ok(wbYml.includes('- insert:'));
    assert.ok(wbYml.includes('file://'));
    assert.ok(wbYml.includes('provider: workbuddy-global'));

    const piYml = buildDshOverlayYaml({ provider: 'magpie', model: 'qoder/fast', dshHome: fakeDshHome });
    assert.ok(piYml.includes('- id: llm-pi-ai'));
    assert.ok(piYml.includes('provider: magpie'));

    // 5. Proxy isolation: CN workbuddy drops inherited foreign proxy; loopback always in NO_PROXY
    const baseEnv = { HTTP_PROXY: 'http://127.0.0.1:7897', HTTPS_PROXY: 'http://127.0.0.1:7897', NODE_USE_ENV_PROXY: '1' };
    const cnEnv = buildProviderProxyEnv('workbuddy', baseEnv);
    assert.equal(cnEnv.HTTP_PROXY, undefined);
    assert.equal(cnEnv.NODE_USE_ENV_PROXY, undefined);
    assert.ok(cnEnv.NO_PROXY.includes('127.0.0.1'));

    const glEnv = buildProviderProxyEnv('workbuddy-global', baseEnv);
    assert.equal(glEnv.HTTP_PROXY, 'http://127.0.0.1:7897');
    assert.ok(glEnv.NO_PROXY.includes('127.0.0.1'));

    // 6. Anti-ban circuit breaker error detector & default staggered 2-way concurrency
    assert.equal(state.maxConcurrent, 2);
    assert.equal(state.cooldownSec, 2);
    assert.equal(isRiskOrRateLimitError('http 429 Too Many Requests'), true);
    assert.equal(isRiskOrRateLimitError('401 Authorization Required'), true);
    assert.equal(isRiskOrRateLimitError('ENOENT file not found'), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('External CLI Subagent v3: accurate input cache hit math, Ping exclusion, prefix-stable prompt & orchestration modes', () => {
  const root = mkdtempSync(join(tmpdir(), 'agy-dsh-cache-'));
  try {
    // 1. Prompt KV cache hit formula MUST exclude outputTokens from denominator
    const usage = { inputTokens: 975, outputTokens: 1162, cacheReadTokens: 6400, cacheWriteTokens: 0, totalTokens: 8537 };
    assert.equal(computePromptTokens(usage), 7375);
    assert.equal(computeCacheHitPct(usage), 87); // 6400 / 7375 = 86.78% -> 87% (NOT 6400/8537 = 75%!)
    assert.equal(computeCacheHitPct({ inputTokens: 6270, outputTokens: 24, cacheReadTokens: 0 }), 0);

    // 2. Prefix-stable prompt builder: zero overhead when no extras; deterministic order when structured
    assert.equal(buildSubagentPrompt({ task: 'plain task' }), 'plain task');
    const structuredFresh = buildSubagentPrompt({
      task: 'Find cache bug',
      roleName: '排错架构师',
      contextFiles: ['a.mjs', 'b.mjs'],
      acceptanceCriteria: 'Return root cause + line numbers',
      outputFormat: 'bullets',
      maxOutputChars: 1500,
      isResumedSession: false,
    });
    assert.ok(structuredFresh.startsWith('[Role] 排错架构师'));
    assert.ok(structuredFresh.indexOf('[Output Contract]') < structuredFresh.indexOf('[Task]'));
    assert.ok(structuredFresh.includes('- a.mjs'));
    assert.ok(structuredFresh.includes('under 1500 chars'));

    const structuredResumed = buildSubagentPrompt({
      task: 'Follow up',
      roleName: '排错架构师',
      outputFormat: 'concise',
      isResumedSession: true,
    });
    assert.equal(structuredResumed.includes('[Role]'), false);

    // 3. Sticky session key & Ping exclusion in getSnapshot()
    assert.equal(
      makeStickySessionKey('workbuddy-global', 'deepseek-v4.1-flash', 'read-only', 'research'),
      'workbuddy-global::deepseek-v4.1-flash|read-only|research',
    );
    const histPath = join(root, 'dsh-jobs-history.json');
    const statePath = join(root, 'ext-subagent-state.json');
    writeFileSync(histPath, JSON.stringify([
      {
        jobId: 'dsh-ping-cold',
        conversationId: 'conv-1',
        role: '连通性测试',
        provider: 'workbuddy',
        model: 'deepseek-v4.1-flash',
        status: 'completed',
        startedAt: Date.now() - 20_000,
        endedAt: Date.now() - 15_000,
        usage: { inputTokens: 6447, outputTokens: 3, cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: 6450 },
      },
      {
        jobId: 'dsh-real-warm',
        conversationId: 'conv-1',
        role: '调研员',
        provider: 'workbuddy',
        model: 'deepseek-v4.1-flash',
        status: 'completed',
        startedAt: Date.now() - 10_000,
        endedAt: Date.now() - 2_000,
        usage,
      },
    ]), 'utf8');
    updateExtSubagentState({
      moduleEnabled: true,
      globalEnabled: true,
      orchestrationMode: 'aggressive',
      autoSessionReuse: true,
      customDirective: '先调研后改动',
      conversations: {
        'conv-1': {
          cwd: root,
          lastSeenAt: Date.now(),
          stickySessions: {
            'workbuddy::deepseek-v4.1-flash|read-only|research': {
              sessionId: 'sess-warm-1',
              updatedAt: Date.now() - 5000,
              totalTokens: 8537,
              turns: 2,
              cwd: root,
              modelKey: 'workbuddy::deepseek-v4.1-flash',
              roleId: 'research',
              permissionMode: 'read-only',
            },
          },
        },
      },
    }, statePath);

    const mgr = createExtSubagentManager({ configDir: root });
    const snap = mgr.getSnapshot('conv-1');
    assert.equal(snap.convStats.runs, 1); // Ping excluded!
    assert.equal(snap.convStats.pingRuns, 1);
    assert.equal(snap.convStats.cacheHitPct, 87); // Accurate input cache hit, not dragged down by cold Ping!
    assert.equal(snap.convStats.lastCacheHitPct, 87);
    assert.equal(snap.warmSessions.length, 1);
    assert.equal(snap.warmSessions[0].sessionId, 'sess-warm-1');

    mgr.resetStickySessions('conv-1');
    assert.equal(mgr.getSnapshot('conv-1').warmSessions.length, 0);

    // 4. PreInvocation hook injects orchestration mode + custom directive ONCE and re-injects on change
    const h1 = processExtSubagentHook({ hookEventName: 'PreInvocation', conversationId: 'conv-orch', cwd: root }, { statePath });
    assert.equal(h1.injectSteps.length, 1);
    assert.match(h1.injectSteps[0].systemMessage.systemMessage, /AGGRESSIVE TOKEN-SAVER/);
    assert.match(h1.injectSteps[0].systemMessage.systemMessage, /AUTO-STICKY WARM SESSIONS ON/);
    assert.match(h1.injectSteps[0].systemMessage.systemMessage, /先调研后改动/);
    const h2 = processExtSubagentHook({ hookEventName: 'PreInvocation', conversationId: 'conv-orch', cwd: root }, { statePath });
    assert.deepEqual(h2, {}); // Zero injection on steady turn!
    updateExtSubagentState({ orchestrationMode: 'balanced' }, statePath);
    const h3 = processExtSubagentHook({ hookEventName: 'PreInvocation', conversationId: 'conv-orch', cwd: root }, { statePath });
    assert.equal(h3.injectSteps.length, 1);
    assert.match(h3.injectSteps[0].systemMessage.systemMessage, /BALANCED ORCHESTRATOR/);

    // 5. Sidecar HTML & JS still compile cleanly with new orchestration controls
    const html = createSidebarHtml();
    assert.ok(html.includes('id="segExtOrchMode"'));
    assert.ok(html.includes('id="chkExtAutoReuse"'));
    assert.ok(html.includes('id="txtExtDirective"'));
    assert.doesNotThrow(() => new Function(createSidebarScript()));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('Issue #8 output speed fix: pure decode speed excludes TTFT, filters short steps & buffered bursts, and computes weighted per-model speed', async () => {
  // 1. High-TTFT moderate step MUST report pure streaming decode speed, NOT single-digit e2e speed!
  const s1 = computeDecodeSpeed({ totalOut: 107, ttft: 13.34, streaming: 0.74 });
  assert.equal(s1.speed, 144.6); // 107 / 0.74 = 144.59 (previously 107 / 14.08 = 7.6 tok/s!)
  assert.equal(s1.e2eSpeed, 7.6);
  assert.equal(s1.speedSkipReason, '');

  // 2. Short steps (<50 tok or <0.35s streaming) are excluded from speed measurement
  const shortTok = computeDecodeSpeed({ totalOut: 32, ttft: 8.5, streaming: 0.4 });
  assert.equal(shortTok.speed, null);
  assert.equal(shortTok.speedSkipReason, 'short_step');

  const shortStream = computeDecodeSpeed({ totalOut: 120, ttft: 6.0, streaming: 0.12 });
  assert.equal(shortStream.speed, null);
  assert.equal(shortStream.speedSkipReason, 'short_step');

  // 3. Server-buffered burst anomalies (>800 tok/s) are excluded instead of producing fake 1400 tok/s spikes
  const burst = computeDecodeSpeed({ totalOut: 1317, ttft: 17.2, streaming: 0.94 });
  assert.equal(burst.speed, null);
  assert.equal(burst.speedSkipReason, 'buffered_burst');

  // 4. End-to-end SQLite DB verification: weighted avgSpeed, per-model speed comparison, and live speedTokPerSec skipping trailing short steps
  const { DatabaseSync } = await import('node:sqlite');
  const root = mkdtempSync(join(tmpdir(), 'agy-speed-issue8-'));
  const encodeVarint = n => {
    const out = [];
    let v = BigInt(n);
    while (v >= 0x80n) { out.push(Number((v & 0x7fn) | 0x80n)); v >>= 7n; }
    out.push(Number(v));
    return Buffer.from(out);
  };
  const pbVarint = (fn, val) => Buffer.concat([encodeVarint((fn << 3) | 0), encodeVarint(val)]);
  const pbBytes = (fn, buf) => {
    const b = Buffer.isBuffer(buf) ? buf : Buffer.from(String(buf), 'utf8');
    return Buffer.concat([encodeVarint((fn << 3) | 2), encodeVarint(b.length), b]);
  };
  const pbDur = sec => {
    const whole = Math.floor(sec);
    const nanos = Math.round((sec - whole) * 1e9);
    return Buffer.concat([pbVarint(1, whole), pbVarint(2, nanos)]);
  };
  const makeGenRow = ({ model, out, ttft, stream }) => {
    const usage = Buffer.concat([pbVarint(2, 1000), pbVarint(3, out), pbVarint(5, 8000), pbVarint(10, out)]);
    const m1 = Buffer.concat([
      pbBytes(4, usage),
      pbBytes(11, pbDur(ttft)),
      pbBytes(12, pbDur(stream)),
      pbBytes(21, model),
    ]);
    return pbBytes(1, m1);
  };

  try {
    const convDir = join(root, 'conversations');
    mkdirSync(convDir, { recursive: true });
    const db = new DatabaseSync(join(convDir, 'conv-speed-test.db'));
    db.exec(`
      CREATE TABLE steps (idx integer PRIMARY KEY, step_type integer NOT NULL DEFAULT 0, status integer NOT NULL DEFAULT 0, metadata blob, step_payload blob);
      CREATE TABLE gen_metadata (idx integer PRIMARY KEY, data blob);
    `);
    // Row 1: Gemini 4 Neon substantial step -> 1500 tok / 10.0s = 150.0 tok/s (ttft 8s)
    db.prepare('INSERT INTO gen_metadata (idx, data) VALUES (1, ?)').run(makeGenRow({ model: 'Gemini 4 Neon (XHigh)', out: 1500, ttft: 8.0, stream: 10.0 }));
    // Row 2: Gemini 3.8 Flash substantial step -> 1000 tok / 3.0s = 333.3 tok/s (ttft 10s; old formula gave 76.9 tok/s!)
    db.prepare('INSERT INTO gen_metadata (idx, data) VALUES (2, ?)').run(makeGenRow({ model: 'Gemini 3.8 Flash', out: 1000, ttft: 10.0, stream: 3.0 }));
    // Row 3: Trailing tiny short tool-call step (35 tok, 0.2s stream, 12s ttft) -> MUST NOT overwrite live speedTokPerSec with 2.9 tok/s!
    db.prepare('INSERT INTO gen_metadata (idx, data) VALUES (3, ?)').run(makeGenRow({ model: 'Gemini 4 Neon (XHigh)', out: 35, ttft: 12.0, stream: 0.2 }));
    db.close();

    const engine = createTelemetryEngine({ conversationDirs: [convDir] });
    const metrics = engine.getConversationMetrics('conv-speed-test');
    assert.equal(metrics.speedTokPerSec, 333.3); // Skipped row 3 short step!

    const dash = engine.getUsageDashboard();
    // Token-weighted decode speed across qualified rows (1500 + 1000) / (10.0 + 3.0) = 192.3 tok/s
    assert.equal(dash.totals.all.avgSpeed, 192.3);
    const neon = dash.totals.all.byModel.find(m => m.model === 'Gemini 4 Neon');
    const flash = dash.totals.all.byModel.find(m => m.model === 'Gemini 3.8 Flash');
    assert.equal(neon?.avgSpeed, 150);
    assert.equal(flash?.avgSpeed, 333.3);
    assert.ok(flash.avgSpeed > neon.avgSpeed, 'Flash must clearly rank faster than Neon horizontally');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('External CLI Subagent v4: proactive 4-scenario trigger hook, lazy call_mcp_tool gating, main-vs-DSH attribution & A/B benchmark comparator', () => {
  const root = mkdtempSync(join(tmpdir(), 'agy-dsh-monitor-'));
  try {
    const statePath = join(root, 'ext-subagent-state.json');

    // 1. PreToolUse lazy call_mcp_tool gating: blocks dsh_run when OFF, allows non-DSH MCP, allows dsh_run when ON
    updateExtSubagentState({ moduleEnabled: true, globalEnabled: false }, statePath);
    const denyLazy = processExtSubagentHook({
      hookEventName: 'PreToolUse',
      conversationId: 'conv-off',
      toolCall: {
        name: 'call_mcp_tool',
        arguments: { ServerName: 'agy-beautify_agy-dsh-subagent', ToolName: 'dsh_run', Arguments: { task: 'audit' } },
      },
    }, { statePath });
    assert.equal(denyLazy.decision, 'deny');

    const allowOtherMcp = processExtSubagentHook({
      hookEventName: 'PreToolUse',
      conversationId: 'conv-off',
      toolCall: {
        name: 'call_mcp_tool',
        arguments: { ServerName: 'other-server', ToolName: 'list_items', Arguments: {} },
      },
    }, { statePath });
    assert.equal(allowOtherMcp.decision, 'allow');

    updateExtSubagentState({ moduleEnabled: true, globalEnabled: true, orchestrationMode: 'balanced' }, statePath);
    const allowLazy = processExtSubagentHook({
      hookEventName: 'PreToolUse',
      conversationId: 'conv-on',
      toolCall: {
        name: 'call_mcp_tool',
        arguments: { ServerName: 'agy-beautify_agy-dsh-subagent', ToolName: 'dsh_run', Arguments: { task: 'audit' } },
      },
    }, { statePath });
    assert.equal(allowLazy.decision, 'allow');

    // 2. PreInvocation proactive trigger instruction includes exact lazy MCP call syntax & all 4 workflow roles
    const h = processExtSubagentHook({ hookEventName: 'PreInvocation', conversationId: 'conv-on', cwd: root }, { statePath });
    const sys = h.injectSteps?.[0]?.systemMessage?.systemMessage || '';
    assert.match(sys, /agy-beautify_agy-dsh-subagent/);
    assert.match(sys, /call_mcp_tool/);
    assert.match(sys, /research.*coder.*debugger.*tester/s);
    assert.match(sys, /does NOT mention subagents/i);

    // 3. Tool classification & labeling recognizes unwrapped DSH MCP dispatches vs main-model direct actions
    assert.equal(classifyToolCategory({ name: 'call_mcp_tool', mcpTool: 'dsh_run', isDshSubagent: true }), 'dshSubagent');
    assert.equal(classifyToolCategory({ name: 'read_file' }), 'read');
    assert.equal(classifyToolCategory({ name: 'edit_file' }), 'edit');
    assert.equal(classifyToolCategory({ name: 'run_command' }), 'command');
    assert.equal(classifyToolCategory({ name: 'update_focus' }), 'housekeeping');
    const lbl = formatToolStepLabel({ name: 'call_mcp_tool', mcpTool: 'dsh_run', isDshSubagent: true, dshRole: '代码调研员', dshTask: 'Analyze telemetry' });
    assert.equal(lbl.icon, '🤖');
    assert.match(lbl.label, /代码调研员/);

    // 4. Unified Main-vs-DSH task monitor snapshot & A/B benchmark comparator
    const monA = buildTaskMonitorSnapshot({
      mainAttr: {
        conversationId: 'conv-A',
        title: '代码调研-对照组A',
        modelName: 'Gemini 4 Neon',
        requests: 8,
        turns: 1,
        totalTokens: 120_000,
        uncachedIn: 45_000,
        cachedIn: 65_000,
        totalOut: 10_000,
        cacheHitPct: 59,
        costUsd: 0.2788,
        directToolCount: 14,
        dshDispatchCount: 0,
        categoryCounts: { read: 10, edit: 0, command: 4, search: 0, builtinSubagent: 0, dshSubagent: 0, other: 0 },
        actions: [{ idx: 1, atMs: 1000, category: 'read', icon: '📖', label: '读取文件 telemetry.mjs', detail: 'telemetry.mjs', durationSec: 0.2 }],
      },
      dshSnapshot: { effective: false, conversationId: 'conv-A', strictConvJobs: [], convStats: { runs: 0 } },
    });
    assert.equal(monA.dsh.triggeredProactively, false);
    assert.equal(monA.summary.offloadTokenPct, 0);

    const monB = buildTaskMonitorSnapshot({
      mainAttr: {
        conversationId: 'conv-B',
        title: '代码调研-实验组B',
        modelName: 'Gemini 4 Neon',
        requests: 3,
        turns: 1,
        totalTokens: 48_000,
        uncachedIn: 14_000,
        cachedIn: 30_000,
        totalOut: 4_000,
        cacheHitPct: 68,
        costUsd: 0.1025,
        directToolCount: 2,
        dshDispatchCount: 1,
        categoryCounts: { read: 1, edit: 0, command: 1, search: 0, builtinSubagent: 0, dshSubagent: 1, other: 0 },
        actions: [
          { idx: 1, atMs: 1000, category: 'dshSubagent', isDshRun: true, icon: '🤖', label: '派发 DSH 子代理', detail: '调研', durationSec: 12.1 },
          { idx: 2, atMs: 2000, category: 'read', icon: '📖', label: '读取文件 settings.mjs', detail: 'settings.mjs', durationSec: 0.1 },
        ],
      },
      dshSnapshot: {
        effective: true,
        conversationId: 'conv-B',
        strictConvJobs: [
          {
            jobId: 'dsh-b1',
            conversationId: 'conv-B',
            role: '代码调研员',
            provider: 'workbuddy-global',
            model: 'deepseek-v4.1-flash',
            isFreeModel: true,
            fromPanel: false,
            status: 'completed',
            sessionReuseMode: 'auto-sticky',
            startedAt: 1500,
            durationMs: 11_400,
            taskPreview: 'Survey telemetry and injector architecture',
            usage: { inputTokens: 1200, outputTokens: 1800, cacheReadTokens: 8800, cacheWriteTokens: 0, totalTokens: 11_800 },
            events: [
              { kind: 'tool_call', title: '调用工具 read_file' },
              { kind: 'tool_call', title: '调用工具 read_file' },
              { kind: 'tool_call', title: '调用工具 grep' },
            ],
          },
        ],
        convStats: { runs: 1, tokens: 11_800, promptTokens: 10_000, cacheReadTokens: 8800, cacheHitPct: 88 },
      },
    });
    assert.equal(monB.dsh.triggeredProactively, true);
    assert.equal(monB.dsh.autoTriggeredRuns, 1);
    assert.equal(monB.dsh.cacheHitPct, 88);
    assert.equal(monB.dsh.internalToolCalls, 3);
    assert.equal(monB.timeline.length, 2); // Enriched DSH job replaced raw SQLite dsh_run duplicate + 1 main read
    assert.match(monB.timeline.find(x => x.actor === 'main->dsh')?.internalToolsSummary || '', /read_file×2/);

    const cmp = compareConversationBenchmarks({ convA: monA, convB: monB });
    assert.equal(cmp.delta.mainTokensSaved, 72_000);
    assert.equal(cmp.delta.mainTokensSavedPct, 60);
    assert.equal(cmp.delta.mainOutputSaved, 6_000);
    assert.equal(cmp.delta.requestsSaved, 5);
    assert.equal(cmp.delta.directToolsSaved, 12);
    assert.match(cmp.markdown, /A\/B 对比报告/);
    assert.match(cmp.markdown, /省 72\.0K/);

    // 5. Sidecar UI renders attribution card & timeline cleanly
    const html = createSidebarHtml();
    assert.ok(html.includes('id="dshAttrCard"'));
    assert.ok(html.includes('id="btnCopyTaskMonitor"'));
    assert.ok(html.includes('id="dshAttrTimeline"'));
    assert.doesNotThrow(() => new Function(createSidebarScript()));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('External CLI Subagent v4.1: scope/step discipline guardrails, soft-timeout auto-finalize budget & 360s default timeout', () => {
  const root = mkdtempSync(join(tmpdir(), 'agy-dsh-timeout-'));
  try {
    // 1. Default timeout raised to 360s across both state & settings
    assert.equal(DEFAULT_EXT_SUBAGENT_STATE.timeoutSec, 360);
    assert.equal(DEFAULT_SETTINGS.extSubagentTimeoutSec, 360);

    // 2. Soft-timeout plan reserves finalization window inside total budget & caps runaway exploration steps
    const roPlan = computeTimeoutPlan(360, 'read-only');
    assert.equal(roPlan.totalMs, 360_000);
    assert.equal(roPlan.canAutoFinalize, true);
    assert.equal(roPlan.finalizeReserveMs, 65_000);
    assert.equal(roPlan.softTimeoutMs, 295_000);
    assert.equal(roPlan.maxExplorationSteps, 14);

    const wwPlan = computeTimeoutPlan(360, 'workspace-write');
    assert.equal(wwPlan.maxExplorationSteps, 22);

    const shortPlan = computeTimeoutPlan(45, 'read-only');
    assert.equal(shortPlan.canAutoFinalize, false);
    assert.equal(shortPlan.softTimeoutMs, 45_000);

    // 3. Execution discipline injected prefix-first on fresh sessions & omitted on resumed sessions to protect KV cache
    const freshPrompt = buildSubagentPrompt({
      task: 'Survey proxy_bridge.mjs and updater.mjs',
      roleName: '代码调研员',
      enforceDiscipline: true,
      permissionMode: 'read-only',
      isResumedSession: false,
    });
    assert.match(freshPrompt, /\[Execution Discipline\]/);
    assert.match(freshPrompt, /NEVER full-read huge unrelated files/);
    assert.match(freshPrompt, /Target <= 10 tool steps/);
    assert.ok(freshPrompt.indexOf('[Execution Discipline]') < freshPrompt.indexOf('[Task]'));

    const resumedPrompt = buildSubagentPrompt({
      task: 'Now compare error handling',
      roleName: '代码调研员',
      enforceDiscipline: true,
      permissionMode: 'read-only',
      isResumedSession: true,
    });
    assert.equal(resumedPrompt, 'Now compare error handling'); // Zero prefix churn on resumed warm sessions!
    assert.match(AUTO_FINALIZE_PROMPT, /STOP calling tools immediately/);

    // 4. PreInvocation hook teaches main model NO DOUBLE-READING, 2-way parallel fan-out, strict scoping & timeout recovery
    const statePath = join(root, 'ext-subagent-state.json');
    updateExtSubagentState({ moduleEnabled: true, globalEnabled: true }, statePath);
    const h = processExtSubagentHook({ hookEventName: 'PreInvocation', conversationId: 'conv-scope', cwd: root }, { statePath });
    const sys = h.injectSteps?.[0]?.systemMessage?.systemMessage || '';
    assert.match(sys, /NO DOUBLE-READING/);
    assert.match(sys, /2-WAY PARALLEL FAN-OUT/);
    assert.match(sys, /NEVER full-read those same files again/);
    assert.match(sys, /STOP calling tools; synthesize final answer/);
    assert.match(freshPrompt, /Self-Verifying Compact Return/);

    // 5. A/B comparator includes end-to-end active time delta alongside token & cost savings
    const cmp = compareConversationBenchmarks({
      convA: buildTaskMonitorSnapshot({ mainAttr: { conversationId: 'a', totalTokens: 1_000_000, costUsd: 1.2, activeSec: 460 } }),
      convB: buildTaskMonitorSnapshot({ mainAttr: { conversationId: 'b', totalTokens: 320_000, costUsd: 0.36, activeSec: 230 } }),
    });
    assert.equal(cmp.delta.activeSecSaved, 230);
    assert.equal(cmp.delta.activeSecSavedPct, 50);
    assert.match(cmp.markdown, /端到端活跃用时/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('External CLI Subagent v4.3: 140s safe sync-wait cap, true async 2-way fan-out, permission-aware coding guard, anti-false-positive verification & A/B badge counts', () => {
  const root = mkdtempSync(join(tmpdir(), 'agy-dsh-v43-'));
  try {
    // 1. Safe sync-wait cap stays strictly below Antigravity host 180s MCP timeout
    assert.equal(MCP_SAFE_SYNC_WAIT_MS, 140_000);
    assert.ok(MCP_SAFE_SYNC_WAIT_MS < 180_000);

    // 2. Execution discipline includes anti-false-positive guard check & write-mode disk-first contract
    const roPrompt = buildSubagentPrompt({
      task: 'Audit conflict_detector.mjs',
      roleName: '代码调研员',
      enforceDiscipline: true,
      permissionMode: 'read-only',
    });
    assert.match(roPrompt, /Anti-False-Positive Guard Check/);
    assert.match(roPrompt, /20 lines BEFORE/);
    assert.match(roPrompt, /Self-Verifying Compact Return/);

    const wwPrompt = buildSubagentPrompt({
      task: 'Implement log-vault CLI',
      roleName: '编码实现员',
      enforceDiscipline: true,
      permissionMode: 'workspace-write',
    });
    assert.match(wwPrompt, /Write-Mode Disk-First Rule/);
    assert.match(wwPrompt, /NEVER paste complete file contents back/);

    // 3. Permission-aware hook rules: read-only forbids text-dump coding; write-enabled mandates direct disk writes + async parallel + verify-every-claim
    const statePath = join(root, 'ext-subagent-state.json');
    updateExtSubagentState({ moduleEnabled: true, globalEnabled: true, permissionMode: 'read-only', maxConcurrent: 2 }, statePath);
    const hRo = processExtSubagentHook({ hookEventName: 'PreInvocation', conversationId: 'conv-v43', cwd: root }, { statePath });
    const sysRo = hRo.injectSteps?.[0]?.systemMessage?.systemMessage || '';
    assert.match(sysRo, /NEVER ask `dsh_run` to draft\/return full source files as text/);
    assert.match(sysRo, /"async": true/);
    assert.match(sysRo, /VERIFY EVERY CLAIM/);
    assert.match(sysRo, />=20 lines BEFORE/);

    updateExtSubagentState({ permissionMode: 'danger-full-access' }, statePath);
    const hFull = processExtSubagentHook({ hookEventName: 'PreInvocation', conversationId: 'conv-v43', cwd: root }, { statePath });
    const sysFull = hFull.injectSteps?.[0]?.systemMessage?.systemMessage || '';
    assert.match(sysFull, /FULL-AUTO sandbox/);
    assert.match(sysFull, /CREATE\/EDIT all target files directly on disk/);

    // 4. Disabling after on43: signature still injects the OFF system message cleanly
    updateExtSubagentState({ globalEnabled: false }, statePath);
    const hOff = processExtSubagentHook({ hookEventName: 'PreInvocation', conversationId: 'conv-v43', cwd: root }, { statePath });
    const sysOff = hOff.injectSteps?.[0]?.systemMessage?.systemMessage || '';
    assert.match(sysOff, /External Subagent OFF/);

    // 5. Manager exposes per-conversation non-ping DSH job counts for accurate A/B dropdown badges
    const mgr = createExtSubagentManager({ configDir: root });
    assert.deepEqual(mgr.getConvJobCounts(), {});
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('Module #14 IM Remote Bridge: pbbp2 protobuf codec, fragment assembly, Feishu & WeCom WS handshakes, 6-digit pairing allowlist & commands', async () => {
  // 1. Protobuf varint + Header + Frame roundtrip (including large 64-bit SeqID/LogID)
  const bigVal = 1765432109876543n;
  const vBuf = encodeVarint(bigVal);
  const vDec = decodeVarint(vBuf, 0);
  assert.equal(vDec.value, bigVal);
  assert.equal(vDec.next, vBuf.length);

  const hBuf = encodePbbp2Header({ key: 'biz_rt', value: '42' });
  const hDec = decodePbbp2Header(hBuf);
  assert.deepEqual(hDec, { key: 'biz_rt', value: '42' });

  const samplePayload = Buffer.from(JSON.stringify({ header: { event_type: 'im.message.receive_v1' }, event: { ok: true } }), 'utf8');
  const frameBuf = encodePbbp2Frame({
    SeqID: 9007199254740995n,
    LogID: 123456789012345n,
    service: 33554433,
    method: 1,
    headers: [
      { key: 'type', value: 'event' },
      { key: 'message_id', value: 'om_test_001' },
      { key: 'sum', value: '1' },
      { key: 'seq', value: '0' },
    ],
    payloadEncoding: 'utf8',
    payloadType: 'application/json',
    payload: samplePayload,
    LogIDNew: 'log-new-abc',
  });
  const decFrame = decodePbbp2Frame(frameBuf);
  assert.equal(decFrame.SeqID, 9007199254740995n);
  assert.equal(decFrame.LogID, 123456789012345n);
  assert.equal(decFrame.service, 33554433);
  assert.equal(decFrame.method, 1);
  assert.equal(decFrame.headers.length, 4);
  assert.equal(decFrame.headers[1].value, 'om_test_001');
  assert.equal(decFrame.payloadEncoding, 'utf8');
  assert.equal(decFrame.payloadType, 'application/json');
  assert.equal(decFrame.payload.toString('utf8'), samplePayload.toString('utf8'));
  assert.equal(decFrame.LogIDNew, 'log-new-abc');

  // 2. Feishu multi-fragment out-of-order reassembly
  const asm = new FeishuFragmentAssembler();
  assert.equal(asm.merge({ messageId: 'm1', sum: 3, seq: 2, data: Buffer.from('CCC') }), null);
  assert.equal(asm.merge({ messageId: 'm1', sum: 3, seq: 0, data: Buffer.from('AAA') }), null);
  const full = asm.merge({ messageId: 'm1', sum: 3, seq: 1, data: Buffer.from('BBB') });
  assert.equal(full?.toString('utf8'), 'AAABBBCCC');

  // 3. Universal group webhook payloads (Feishu / WeCom / DingTalk)
  const fsWh = buildWebhookPayload('https://open.feishu.cn/open-apis/bot/v2/hook/abc', 'Title', 'Body');
  assert.equal(fsWh.msg_type, 'interactive');
  assert.equal(fsWh.card.header.title.content, 'Title');
  const wcWh = buildWebhookPayload('https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=xyz', 'Title', 'Body');
  assert.equal(wcWh.msgtype, 'markdown');
  assert.match(wcWh.markdown.content, /### Title/);
  const dtWh = buildWebhookPayload('https://oapi.dingtalk.com/robot/send?access_token=123', 'Title', 'Body');
  assert.equal(dtWh.msgtype, 'markdown');
  assert.equal(dtWh.markdown.title, 'Title');

  // 4. End-to-end manager: mock WeCom AI Bot WS + Feishu WS + strict 6-digit pairing + commands + proactive push
  const root = mkdtempSync(join(tmpdir(), 'agy-im-bridge-'));
  try {
    const sockets = [];
    class MockWebSocket {
      constructor(url) {
        this.url = url;
        this.readyState = 0; // CONNECTING
        this.sent = [];
        this.binaryType = 'blob';
        sockets.push(this);
        queueMicrotask(() => {
          this.readyState = 1; // OPEN
          this.onopen?.();
        });
      }
      send(data) {
        this.sent.push(data);
        if (typeof data === 'string') {
          try {
            const parsed = JSON.parse(data);
            if ((parsed?.cmd === 'aibot_respond_msg' || parsed?.cmd === 'aibot_send_msg') && parsed?.headers?.req_id) {
              queueMicrotask(() => {
                this.onmessage?.({ data: JSON.stringify({ headers: { req_id: parsed.headers.req_id }, errcode: 0, errmsg: 'ok' }) });
              });
            }
          } catch {}
        }
      }
      close() {
        this.readyState = 3;
      }
    }
    MockWebSocket.OPEN = 1;

    const fetchCalls = [];
    const mockFetch = async (url, opts = {}) => {
      fetchCalls.push({ url, opts });
      if (String(url).includes('/callback/ws/endpoint')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ code: 0, data: { URL: 'wss://msg-frontier.feishu.cn/ws/v2?service_id=7788', ClientConfig: { PingInterval: 120 } } }),
        };
      }
      if (String(url).includes('/auth/v3/tenant_access_token/internal')) {
        return { ok: true, status: 200, json: async () => ({ code: 0, tenant_access_token: 't-mock-token', expire: 7200 }) };
      }
      if (String(url).includes('/im/v1/messages')) {
        return { ok: true, status: 200, json: async () => ({ code: 0, data: { message_id: 'om_sent_1' } }) };
      }
      if (String(url).includes('qyapi.weixin.qq.com/cgi-bin/webhook/send')) {
        return { ok: true, status: 200, text: async () => JSON.stringify({ errcode: 0, errmsg: 'ok' }), json: async () => ({ errcode: 0, errmsg: 'ok' }) };
      }
      return { ok: true, status: 200, text: async () => JSON.stringify({ code: 0, errcode: 0 }), json: async () => ({ code: 0, errcode: 0 }) };
    };

    const actionsLog = [];
    let settings = {
      imBridgeEnabled: true,
      imFeishuEnabled: true,
      imFeishuAppId: 'cli_aabbcc',
      imFeishuDomain: 'feishu',
      imWecomEnabled: true,
      imWecomBotId: 'aibot_123',
      imWecomWsUrl: 'wss://openws.work.weixin.qq.com',
      imWebhookEnabled: true,
      imNotifyOnDone: true,
      imNotifyOnApproval: true,
    };

    const mgr = createImBridgeManager({
      configDir: root,
      getSettings: () => settings,
      getRemoteRuntime: () => ({
        sendPrompt: async text => { actionsLog.push(['prompt', text]); return { ok: true }; },
        triggerAction: async kind => { actionsLog.push(['action', kind]); return { ok: true, label: 'Allow Once' }; },
        captureScreenshot: async () => ({ ok: true, buffer: Buffer.from([0xff, 0xd8, 0xff, 0xd9]) }),
        toggleDsh: async on => { actionsLog.push(['dsh', on]); return { ok: true }; },
        getStatusMarkdown: async () => '- **运行状态**：✅ 空闲待命',
      }),
      fetchImpl: mockFetch,
      WebSocketImpl: MockWebSocket,
    });

    mgr.updateSecrets({
      feishuAppSecret: 'fs_secret_super_private_1234',
      wecomBotSecret: 'wc_secret_super_private_5678',
      webhookUrl: 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=mockkey',
    });

    // Wait for async fetch + microtask WS open
    await new Promise(r => setTimeout(r, 40));

    // Secrets are saved separately in im-secrets.json and masked in getSnapshot()
    assert.ok(existsSync(join(root, 'im-secrets.json')));
    const snap0 = mgr.getSnapshot();
    assert.equal(snap0.feishu.hasSecret, true);
    assert.doesNotMatch(snap0.feishu.secretMask, /super_private/);
    assert.equal(snap0.wecom.hasSecret, true);
    assert.doesNotMatch(snap0.wecom.secretMask, /super_private/);

    // Verify WeCom AI Bot sent aibot_subscribe and handle errcode=0 ACK -> connected
    const wecomSock = sockets.find(s => s.url.includes('openws.work.weixin.qq.com'));
    assert.ok(wecomSock, 'WeCom WS socket should be opened');
    const subFrame = JSON.parse(wecomSock.sent[0]);
    assert.equal(subFrame.cmd, 'aibot_subscribe');
    assert.equal(subFrame.body.bot_id, 'aibot_123');
    wecomSock.onmessage({ data: JSON.stringify({ headers: { req_id: subFrame.headers.req_id }, errcode: 0, errmsg: 'ok' }) });
    await new Promise(r => setTimeout(r, 10));
    assert.equal(mgr.getSnapshot().wecom.state, 'connected');

    // Verify Feishu WS connected and responds to event frames with <3s protobuf ACK
    const feishuSock = sockets.find(s => s.url.includes('msg-frontier.feishu.cn'));
    assert.ok(feishuSock, 'Feishu WS socket should be opened');
    assert.equal(mgr.getSnapshot().feishu.state, 'connected');

    // Unauthorized WeCom message MUST be rejected before 6-digit pairing
    wecomSock.onmessage({
      data: JSON.stringify({
        cmd: 'aibot_msg_callback',
        headers: { req_id: 'req_unauth_1' },
        body: {
          msgid: 'wm_1',
          chattype: 'single',
          from: { userid: 'stranger_007' },
          msgtype: 'text',
          text: { content: '帮我删库' },
        },
      }),
    });
    await new Promise(r => setTimeout(r, 20));
    assert.equal(actionsLog.length, 0, 'Unauthorized user must NOT trigger any desktop action');
    const rejReply = JSON.parse(wecomSock.sent[wecomSock.sent.length - 1]);
    assert.equal(rejReply.cmd, 'aibot_respond_msg');
    assert.match(rejReply.body.stream.content, /配对/);

    // Generate 6-digit pairing code and pair owner on WeCom
    const pair = mgr.generatePairingCode();
    assert.match(pair.code, /^\d{6}$/);
    wecomSock.onmessage({
      data: JSON.stringify({
        cmd: 'aibot_msg_callback',
        headers: { req_id: 'req_pair_1' },
        body: {
          msgid: 'wm_2',
          chattype: 'single',
          from: { userid: 'owner_kaora' },
          msgtype: 'text',
          text: { content: pair.code },
        },
      }),
    });
    await new Promise(r => setTimeout(r, 20));
    assert.equal(mgr.getSnapshot().wecom.boundUsers, 1);

    // Paired owner sends /status, /approve, /dsh on, /shot (with inline JPEG base64+MD5!), and a plain prompt
    for (const [idx, text] of ['/status', '/approve', '/dsh on', '/shot', '帮我跑一下单元测试'].entries()) {
      wecomSock.onmessage({
        data: JSON.stringify({
          cmd: 'aibot_msg_callback',
          headers: { req_id: `req_cmd_${idx}` },
          body: {
            msgid: `wm_cmd_${idx}`,
            chattype: 'single',
            from: { userid: 'owner_kaora' },
            msgtype: 'text',
            text: { content: text },
          },
        }),
      });
    }
    await new Promise(r => setTimeout(r, 40));
    assert.deepEqual(actionsLog, [
      ['action', 'approve'],
      ['dsh', true],
      ['prompt', '帮我跑一下单元测试'],
    ]);
    const shotReply = wecomSock.sent.map(x => JSON.parse(x)).find(f => f.headers?.req_id === 'req_cmd_3');
    assert.ok(shotReply?.body?.stream?.msg_item?.[0]?.image?.base64, 'WeCom /shot should return inline base64 image in msg_item');
    assert.equal(shotReply.body.stream.msg_item[0].image.md5.length, 32);

    // Feishu inbound binary pbbp2 frame -> ACKs with biz_rt + {"code":200}
    const feishuEventPayload = Buffer.from(JSON.stringify({
      header: { event_type: 'im.message.receive_v1' },
      event: {
        sender: { sender_id: { open_id: 'ou_stranger' } },
        message: { message_id: 'om_in_1', chat_id: 'oc_chat_1', message_type: 'text', content: JSON.stringify({ text: 'hello' }) },
      },
    }), 'utf8');
    const feishuInBuf = encodePbbp2Frame({
      SeqID: 101n,
      LogID: 202n,
      service: 7788,
      method: 1,
      headers: [
        { key: 'type', value: 'event' },
        { key: 'message_id', value: 'om_in_1' },
        { key: 'sum', value: '1' },
        { key: 'seq', value: '0' },
      ],
      payload: feishuEventPayload,
    });
    feishuSock.onmessage({ data: feishuInBuf });
    await new Promise(r => setTimeout(r, 30));
    const ackFrameBuf = feishuSock.sent.find(x => Buffer.isBuffer(x) || x instanceof Uint8Array);
    assert.ok(ackFrameBuf, 'Feishu WS should send protobuf ACK frame');
    const decodedAck = decodePbbp2Frame(Buffer.from(ackFrameBuf));
    assert.ok(decodedAck.headers.some(h => h.key === 'biz_rt'));
    assert.deepEqual(JSON.parse(decodedAck.payload.toString('utf8')), { code: 200 });

    // Proactive turn-finished push delivers to WeCom aibot_send_msg + Webhook
    const pushRes = await mgr.handleTurnFinishedEvent({
      convId: 'conv-1',
      replyExcerpt: '已完成测试修复，全部 31 项单测通过。',
      costLine: '上下文 32%',
      quotaLine: '配额 90%',
    });
    assert.equal(pushRes.ok, true);
    assert.ok(pushRes.results.some(r => r.target === 'wecom' && r.ok));
    assert.ok(pushRes.results.some(r => r.target === 'webhook' && r.ok));

    // Respects notify-off toggle
    settings.imNotifyOnDone = false;
    const skipRes = await mgr.handleTurnFinishedEvent({ convId: 'conv-2', replyExcerpt: 'skip me' });
    assert.equal(skipRes.skipped, 'notify-done-off');

    mgr.stopAll();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});


test('Simplified DSH Subagent UI & Module #14 Remote Tab: clean 3-step controls, 3 recipes, folded advanced drawer & valid script', () => {
  const html = createSidebarHtml();
  // 7th Remote tab & QR onboarding controls
  assert.match(html, /data-tab="remote"/);
  assert.match(html, /id="tab-remote"/);
  assert.match(html, /id="btnImQrFeishu"/);
  assert.match(html, /id="btnImQrWecom"/);
  assert.match(html, /id="imQrStage"/);
  assert.match(html, /id="imFeishuChatBar"/);
  assert.match(html, /id="btnImGenPair"/);
  assert.match(html, /id="btnImSaveFeishu"/);
  assert.match(html, /id="btnImSaveWecom"/);
  assert.match(html, /id="btnImSaveWebhook"/);
  // Simplified DSH subagent controls
  assert.match(html, /id="segExtSimpleMode"/);
  assert.match(html, /data-side-recipe="research"/);
  assert.match(html, /data-side-recipe="code-test"/);
  assert.match(html, /data-side-recipe="debug"/);
  // Legacy power-user IDs remain intact inside collapsible <details>
  assert.match(html, /<details[^>]*class="advanced"[\s\S]*id="inpExtQuickTask"/);
  assert.match(html, /id="dshAttrCard"/);
  // Generated UI script parses cleanly with zero syntax errors
  const script = createSidebarScript();
  assert.doesNotThrow(() => new Function(script));
});

test('Module #14 QR Code Onboarding: zero-dep ISO QR SVG generator, Feishu Device Reg auto-bind + AppLink & WeCom AIBot QR auto-claim', async () => {
  // 1. Verify zero-dep ISO/IEC 18004 QR generator across short, Feishu, WeCom, and V8+ URLs
  for (const sample of [
    'Hello QR',
    'https://open.feishu.cn/page/launcher?user_code=QGAJ-4TMR&from=onboard',
    'https://work.weixin.qq.com/ai/qc/c?s=09KvHqiHo8TRnnXH&hide_more_btn=true&for_native=true',
    'https://example.com/' + 'x'.repeat(145),
  ]) {
    const qr = encodeQrMatrix(sample, 'M');
    assert.ok(qr.version >= 1 && qr.version <= 10);
    assert.equal(qr.size, qr.version * 4 + 17);
    // Finder top-left 7x7 outer border & center 3x3 dark checks + fixed dark module
    assert.equal(qr.modules[0][0], 1);
    assert.equal(qr.modules[3][3], 1);
    assert.equal(qr.modules[qr.size - 8][8], 1);
    const svg = renderQrSvg(sample, { pxSize: 196 });
    assert.match(svg, /^<svg[^>]*viewBox="0 0 \d+ \d+"[^>]*width="196"/);
    assert.match(svg, /<path d="M/);
  }
  assert.equal(typeof DirectWebSocket, 'function');

  // 2. End-to-end Feishu & WeCom QR onboarding with mock fetch & mock WS
  const root = mkdtempSync(join(tmpdir(), 'agy-im-qr-'));
  try {
    const sockets = [];
    class MockWs {
      constructor(url) {
        this.url = url;
        this.readyState = 0;
        this.sent = [];
        sockets.push(this);
        queueMicrotask(() => {
          this.readyState = 1;
          this.onopen?.();
        });
      }
      send(data) {
        this.sent.push(data);
        if (typeof data === 'string') {
          try {
            const p = JSON.parse(data);
            if ((p?.cmd === 'aibot_subscribe' || p?.cmd === 'aibot_respond_msg' || p?.cmd === 'aibot_send_msg') && p?.headers?.req_id) {
              queueMicrotask(() => {
                this.onmessage?.({ data: JSON.stringify({ headers: { req_id: p.headers.req_id }, errcode: 0, errmsg: 'ok' }) });
              });
            }
          } catch {}
        }
      }
      close() { this.readyState = 3; }
    }
    MockWs.OPEN = 1;

    let feishuPolls = 0;
    let wecomPolls = 0;
    const mockFetch = async (url, opts = {}) => {
      const u = String(url);
      if (u.includes('/oauth/v1/app/registration')) {
        const params = new URLSearchParams(String(opts.body || ''));
        const action = params.get('action');
        if (action === 'init') {
          return { ok: true, status: 200, json: async () => ({ supported_auth_methods: ['client_secret'] }) };
        }
        if (action === 'begin') {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              device_code: 'dev_code_xyz',
              user_code: 'ABCD-1234',
              verification_uri_complete: 'https://open.feishu.cn/page/launcher?user_code=ABCD-1234',
              expires_in: 300,
              interval: 1,
            }),
          };
        }
        if (action === 'poll') {
          feishuPolls++;
          if (feishuPolls === 1) {
            return { ok: false, status: 400, json: async () => ({ error: 'authorization_pending' }) };
          }
          return {
            ok: true,
            status: 200,
            json: async () => ({
              client_id: 'cli_qr_auto_001',
              client_secret: 'sec_qr_feishu_9999',
              user_info: { open_id: 'ou_owner_qr_1', tenant_brand: 'feishu' },
            }),
          };
        }
      }
      if (u.includes('/callback/ws/endpoint')) {
        return { ok: true, status: 200, json: async () => ({ code: 0, data: { URL: 'wss://msg-frontier.feishu.cn/ws/v2?service_id=99', ClientConfig: { PingInterval: 120 } } }) };
      }
      if (u.includes('/ai/qc/generate')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ data: { scode: 'SCODE_MOCK_88', auth_url: 'https://work.weixin.qq.com/ai/qc/c?s=SCODE_MOCK_88' } }),
        };
      }
      if (u.includes('/ai/qc/query_result')) {
        wecomPolls++;
        if (wecomPolls === 1) {
          return { ok: true, status: 200, json: async () => ({ data: { status: 'waiting' } }) };
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({ data: { status: 'success', bot_info: { botid: 'aibot_qr_777', secret: 'wc_qr_secret_777' } } }),
        };
      }
      return { ok: true, status: 200, json: async () => ({ code: 0, errcode: 0 }) };
    };

    let settings = { imBridgeEnabled: false, imFeishuEnabled: false, imWecomEnabled: false };
    const mgr = createImBridgeManager({
      configDir: root,
      getSettings: () => settings,
      updateSettings: patch => { settings = { ...settings, ...patch }; return settings; },
      fetchImpl: mockFetch,
      WebSocketImpl: MockWs,
    });

    // A) Feishu QR onboarding
    const fStart = await mgr.startQrOnboarding('feishu', { pollIntervalMs: 25 });
    assert.equal(fStart.ok, true);
    assert.equal(fStart.imBridge.qrSession.status, 'waiting');
    assert.match(fStart.imBridge.qrSession.qrSvg, /<svg/);
    assert.match(fStart.imBridge.qrSession.qrUrl, /from=onboard/);

    await new Promise(r => setTimeout(r, 120));
    const snapF = mgr.getSnapshot();
    assert.equal(snapF.qrSession.status, 'success');
    assert.equal(settings.imFeishuAppId, 'cli_qr_auto_001');
    assert.equal(snapF.feishu.boundUsers, 1);
    assert.equal(snapF.feishu.hasPushChat, true);
    assert.match(snapF.feishu.chatUrl, /applink\.feishu\.cn\/client\/bot\/open\?appId=cli_qr_auto_001/);
    assert.match(snapF.feishu.chatQrSvg, /<svg/);
    assert.equal(snapF.feishu.state, 'connected');

    // B) WeCom Smart Robot QR onboarding + 5-min first-message owner auto-claim
    const wStart = await mgr.startQrOnboarding('wecom', { pollIntervalMs: 25 });
    assert.equal(wStart.ok, true);
    assert.equal(wStart.imBridge.qrSession.status, 'waiting');
    assert.match(wStart.imBridge.qrSession.qrSvg, /<svg/);

    await new Promise(r => setTimeout(r, 120));
    const snapW = mgr.getSnapshot();
    assert.equal(snapW.qrSession.status, 'success');
    assert.equal(settings.imWecomBotId, 'aibot_qr_777');
    assert.equal(snapW.wecom.state, 'connected');
    assert.ok(snapW.wecom.autoClaimRemainSec > 0, 'Should open 5-min auto-claim window for brand-new WeCom bot');

    // First message to brand-new WeCom bot auto-claims owner and closes the window
    const wecomSock = sockets.find(s => s.url.includes('openws.work.weixin.qq.com'));
    assert.ok(wecomSock);
    wecomSock.onmessage({
      data: JSON.stringify({
        cmd: 'aibot_msg_callback',
        headers: { req_id: 'req_claim_1' },
        body: { msgid: 'wc_claim_1', chattype: 'single', from: { userid: 'first_owner' }, msgtype: 'text', text: { content: '你好' } },
      }),
    });
    await new Promise(r => setTimeout(r, 25));
    const afterClaim = mgr.getSnapshot();
    assert.equal(afterClaim.wecom.boundUsers, 1);
    assert.equal(afterClaim.wecom.autoClaimRemainSec, 0);

    // Second different user MUST be rejected once owner claimed
    wecomSock.onmessage({
      data: JSON.stringify({
        cmd: 'aibot_msg_callback',
        headers: { req_id: 'req_intruder_1' },
        body: { msgid: 'wc_intruder_1', chattype: 'single', from: { userid: 'stranger_2' }, msgtype: 'text', text: { content: 'hello' } },
      }),
    });
    await new Promise(r => setTimeout(r, 25));
    assert.equal(mgr.getSnapshot().wecom.boundUsers, 1);

    mgr.stopAll();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});


test('IM remote bridge: awaitPromise CDP fix, silent background pinning (/list /use /new /open), pin-filtered push & DB reply reader', async () => {
  // 1. Regression guard: async CDP page calls MUST pass awaitPromise: true so Promises do not serialize to {}
  const injSrc = readFileSync(join(import.meta.dirname, 'injector.mjs'), 'utf8');
  assert.match(injSrc, /awaitPromise\s*\?\s*\{\s*awaitPromise:\s*true\s*\}/);
  assert.match(injSrc, /remoteSendPrompt\([\s\S]{0,220}awaitPromise:\s*true/);
  assert.match(injSrc, /remoteTriggerAction\([\s\S]{0,220}awaitPromise:\s*true/);
  assert.match(injSrc, /remoteSwitchConversation\([\s\S]{0,220}awaitPromise:\s*true/);
  assert.match(injSrc, /remoteNewConversation\([\s\S]{0,220}awaitPromise:\s*true/);
  assert.match(injSrc, /triggerCompact\(\{ auto: false \}\)[\s\S]{0,120}awaitPromise:\s*true/);

  // 2. Remote tab UI includes live active target conversation banner & unlock button
  const html = createSidebarHtml();
  assert.match(html, /id="imTargetConvBar"/);
  assert.match(html, /id="imTargetConvTitle"/);
  assert.match(html, /id="imTargetConvMeta"/);
  assert.match(html, /id="btnImUnpinConv"/);

  // 3. Silent background routing (/list, /use without switching desktop, bare /new, /open, /use auto, pin-filtered pushes)
  const root = mkdtempSync(join(tmpdir(), 'agy-im-conv-'));
  try {
    const desktopId = 'c8be2130-d431-45c6-82d8-794ff53bd5f8';
    const convStore = [
      { id: 'c8be2130-d431-45c6-82d8-794ff53bd5f8', shortId: 'c8be2130', title: 'AGY 插件开发', workspace: '全局对话', running: false },
      { id: '40513a1a-73ac-4feb-947a-26f09fac60cc', shortId: '40513a1a', title: '电缆监测硬件方案设计', workspace: 'pipe', running: true },
      { id: '9df0cc99-a532-4efa-938d-21f05612b9e3', shortId: '9df0cc99', title: '减脂增肌小程序需求文档', workspace: 'app', running: false },
    ];
    const desktopOpens = [];
    const createdPrompts = [];
    const sentPrompts = [];
    const feishuPushes = [];
    const webhookBodies = [];

    class MockWs {
      constructor() {
        this.readyState = 1;
        queueMicrotask(() => this.onopen?.());
      }
      send() {}
      close() { this.readyState = 3; }
    }
    const mockFetch = async (url, opts = {}) => {
      const u = String(url);
      if (u.includes('/callback/ws/endpoint')) {
        return { ok: true, status: 200, json: async () => ({ code: 0, data: { URL: 'wss://msg-frontier.feishu.cn/ws/v2?service_id=1' } }) };
      }
      if (u.includes('/tenant_access_token/internal')) {
        return { ok: true, status: 200, json: async () => ({ code: 0, tenant_access_token: 't_mock', expire: 7200 }) };
      }
      if (u.includes('/open-apis/im/v1/messages')) {
        feishuPushes.push(JSON.parse(opts.body));
        return { ok: true, status: 200, json: async () => ({ code: 0 }) };
      }
      webhookBodies.push(JSON.parse(opts.body));
      return { ok: true, status: 200, text: async () => JSON.stringify({ code: 0 }) };
    };

    const mgr = createImBridgeManager({
      configDir: root,
      getSettings: () => ({
        imBridgeEnabled: true,
        imFeishuEnabled: true,
        imFeishuAppId: 'cli_pin_test',
        imWebhookEnabled: true,
        imNotifyOnDone: true,
      }),
      getActiveTarget: pinnedId => {
        const effId = pinnedId || desktopId;
        const cur = convStore.find(c => c.id === effId) || convStore[0];
        return {
          convId: cur.id,
          shortId: cur.shortId,
          title: cur.title,
          workspace: cur.workspace,
          mode: pinnedId ? 'silent-pin' : 'follow-desktop',
          pinnedConvId: pinnedId || '',
          connected: true,
          pageCount: 1,
        };
      },
      fetchImpl: mockFetch,
      WebSocketImpl: MockWs,
      getRemoteRuntime: () => ({
        resolveConversation: async cid => {
          const cur = convStore.find(c => c.id === cid) || { id: cid, shortId: cid.slice(0, 8), title: '未知对话', workspace: '全局对话' };
          return { convId: cur.id, shortId: cur.shortId, title: cur.title, workspace: cur.workspace };
        },
        getActiveConversation: async ({ targetConvId = '' } = {}) => {
          const effId = targetConvId || desktopId;
          const cur = convStore.find(c => c.id === effId) || convStore[0];
          return { convId: cur.id, shortId: cur.shortId, title: cur.title, workspace: cur.workspace };
        },
        listConversations: async ({ pinnedConvId = '' } = {}) => {
          const effId = pinnedConvId || desktopId;
          const cur = convStore.find(c => c.id === effId) || convStore[0];
          return {
            active: { convId: cur.id, shortId: cur.shortId, title: cur.title, workspace: cur.workspace },
            isPinned: Boolean(pinnedConvId),
            desktopConvId: desktopId,
            conversations: convStore.map(c => ({
              ...c,
              isActive: c.id === effId,
              isPinned: Boolean(pinnedConvId && c.id === pinnedConvId),
              isDesktopActive: c.id === desktopId,
            })),
          };
        },
        openConversationOnDesktop: async cid => {
          desktopOpens.push(cid);
          const cur = convStore.find(c => c.id === cid) || { id: cid, shortId: cid.slice(0, 8), title: '未知对话', workspace: '全局对话' };
          return { ok: true, convId: cur.id, shortId: cur.shortId, title: cur.title, workspace: cur.workspace };
        },
        newConversation: async initPrompt => {
          createdPrompts.push(initPrompt);
          const nid = 'new00001-0000-4000-8000-000000000001';
          convStore.unshift({ id: nid, shortId: 'new00001', title: '新后台对话', workspace: '全局对话', running: Boolean(initPrompt) });
          return { ok: true, mode: 'background', submitted: Boolean(initPrompt), convId: nid, shortId: 'new00001', title: '新后台对话', workspace: '全局对话' };
        },
        sendPrompt: async (txt, { targetConvId = '' } = {}) => {
          const effId = targetConvId || desktopId;
          sentPrompts.push({ targetConvId, effId, txt });
          const cur = convStore.find(c => c.id === effId) || convStore[0];
          return { ok: true, mode: 'background', submitted: true, convId: cur.id, shortId: cur.shortId, title: cur.title, workspace: cur.workspace };
        },
        triggerAction: async () => ({ ok: true }),
        captureScreenshot: async () => ({ ok: true, buffer: Buffer.from([1, 2, 3]) }),
        toggleDsh: async () => ({ ok: true }),
        getStatusMarkdown: async ({ targetConvId = '' } = {}) => `- **当前连接对话**：${targetConvId || desktopId}`,
      }),
    });

    mgr.updateSecrets({ feishuAppSecret: 'sec_pin', webhookUrl: 'https://open.feishu.cn/open-apis/bot/v2/hook/mock-conv' });
    await new Promise(r => setTimeout(r, 30));

    // Pair owner
    const { code } = mgr.generatePairingCode();
    const replies = [];
    const send = text => mgr._handleInboundForTest({
      platform: 'feishu',
      msgId: 'm_' + Math.random(),
      userId: 'ou_owner_conv',
      chatId: 'oc_chat_conv',
      chatType: 'single',
      text,
      reply: async (t, meta) => { replies.push({ text: t, meta }); },
    });
    await send(code);

    // A) /list shows numbered conversations
    replies.length = 0;
    await send('/list');
    assert.match(replies[0].text, /👉 \*\*1\.\*\* AGY 插件开发/);
    assert.match(replies[0].text, /\*\*2\.\*\* 电缆监测硬件方案设计.*⚡运行中/);

    // B) /use 2 silently pins WITHOUT touching desktop UI!
    replies.length = 0;
    await send('/use 2');
    assert.equal(desktopOpens.length, 0, '/use MUST NOT switch desktop UI');
    assert.match(replies[0].text, /已在后台静默锁定目标对话/);
    assert.match(replies[0].text, /电缆监测硬件方案设计/);
    assert.equal(mgr.getSnapshot().activeTarget.mode, 'silent-pin');
    assert.equal(mgr.getSnapshot().activeTarget.convId, '40513a1a-73ac-4feb-947a-26f09fac60cc');

    // C) Plain message delivers silently to pinned targetConvId (NOT desktopId!)
    replies.length = 0;
    await send('帮我总结方案');
    assert.equal(sentPrompts[0].targetConvId, '40513a1a-73ac-4feb-947a-26f09fac60cc');
    assert.match(replies[0].text, /📌 \*\*目标对话\*\*：\*\*电缆监测硬件方案设计\*\*（pipe · `40513a1a`）/);
    assert.match(replies[0].text, /后台静默投递/);

    // D) Pin-filtered push: desktop convA finishing MUST NOT spam Feishu while pinned to convB!
    feishuPushes.length = 0;
    webhookBodies.length = 0;
    await mgr.handleTurnFinishedEvent({
      convId: desktopId,
      convTitle: 'AGY 插件开发',
      convWorkspace: '全局对话',
      replyExcerpt: '桌面自己的普通对话',
      costLine: '上下文 10%',
    });
    assert.equal(feishuPushes.length, 0, 'Desktop convA turn must NOT spam Feishu while pinned to convB');

    // ConvB finishing DOES push to Feishu, strips leading "Agent said", and includes quota
    await mgr.handleTurnFinishedEvent({
      convId: '40513a1a-73ac-4feb-947a-26f09fac60cc',
      convTitle: '电缆监测硬件方案设计',
      convWorkspace: 'pipe',
      replyExcerpt: 'Agent said\n已完成硬件选型总结！',
      costLine: '上下文 18%',
      quotaLine: '配额 Gemini 5h 77%/周 37%',
    });
    assert.equal(feishuPushes.length, 1);
    const cardMd = JSON.parse(feishuPushes[0].content).elements[0].content;
    assert.match(cardMd, /📌 \*\*来自对话\*\*：\*\*电缆监测硬件方案设计\*\*（pipe · `40513a1a`）/);
    assert.doesNotMatch(cardMd, /Agent said/);
    assert.match(cardMd, /已完成硬件选型总结！/);
    assert.match(cardMd, /Gemini 5h 77%\/周 37%/);

    // E) Explicit /open opens pinned conversation on desktop ONLY when asked
    replies.length = 0;
    await send('/open');
    assert.equal(desktopOpens.length, 1);
    assert.equal(desktopOpens[0], '40513a1a-73ac-4feb-947a-26f09fac60cc');

    // F) Bare /new enters pending background-create mode; next plain message creates & pins silently
    replies.length = 0;
    await send('/new');
    assert.equal(createdPrompts.length, 0);
    assert.match(replies[0].text, /已进入后台静默新建模式/);
    replies.length = 0;
    await send('帮我调研后台方案');
    assert.equal(createdPrompts[0], '帮我调研后台方案');
    assert.equal(desktopOpens.length, 1, 'Background /new MUST NOT open on desktop');
    assert.equal(mgr.getSnapshot().feishu.pinnedConvId, 'new00001-0000-4000-8000-000000000001');

    // G) /use auto unpins back to follow-desktop mode
    replies.length = 0;
    await send('/use auto');
    assert.equal(mgr.getSnapshot().feishu.pinnedConvId, '');
    assert.equal(mgr.getSnapshot().activeTarget.mode, 'follow-desktop');

    // H) telemetryEngine.getLatestConversationReply extracts reply after step_type=101 (agentapi send-message)
    const { DatabaseSync } = await import('node:sqlite');
    const convDir = join(root, 'conversations');
    mkdirSync(convDir, { recursive: true });
    const encV = n => { const o = []; let v = BigInt(n); while (v >= 0x80n) { o.push(Number((v & 0x7fn) | 0x80n)); v >>= 7n; } o.push(Number(v)); return Buffer.from(o); };
    const pbB = (fn, b) => { const buf = Buffer.isBuffer(b) ? b : Buffer.from(String(b), 'utf8'); return Buffer.concat([encV((fn << 3) | 2), encV(buf.length), buf]); };
    const db = new DatabaseSync(join(convDir, 'bg-conv-1.db'));
    db.exec('CREATE TABLE steps (idx integer PRIMARY KEY, step_type integer, status integer, metadata blob, step_payload blob); CREATE TABLE gen_metadata (idx integer PRIMARY KEY, data blob);');
    db.prepare('INSERT INTO steps VALUES (0, 14, 3, NULL, NULL)').run();
    db.prepare('INSERT INTO steps VALUES (1, 15, 3, NULL, ?)').run(pbB(20, pbB(1, '第一轮回复')));
    db.prepare('INSERT INTO steps VALUES (2, 101, 3, NULL, NULL)').run();
    db.prepare('INSERT INTO steps VALUES (3, 15, 3, NULL, ?)').run(pbB(20, pbB(1, '后台静默第二轮回复')));
    db.close();
    const te = createTelemetryEngine({ conversationDirs: [convDir] });
    const latest = te.getLatestConversationReply('bg-conv-1');
    assert.equal(latest.totalSteps, 4);
    assert.equal(latest.replyStepIdx, 3);
    assert.equal(latest.replyText, '后台静默第二轮回复');
    assert.equal(latest.hasRunning, false);

    mgr.stopAll();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('IM completion gate blocks premature notifications across background tasks, mid-turn tools, subagents and desktop switches', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const root = mkdtempSync(join(tmpdir(), 'agy-im-done-gate-'));
  const convDir = join(root, 'conversations');
  mkdirSync(convDir, { recursive: true });
  const encV = n => { const o = []; let v = BigInt(n); while (v >= 0x80n) { o.push(Number((v & 0x7fn) | 0x80n)); v >>= 7n; } o.push(Number(v)); return Buffer.from(o); };
  const pbB = (fn, b) => { const buf = Buffer.isBuffer(b) ? b : Buffer.from(String(b), 'utf8'); return Buffer.concat([encV((fn << 3) | 2), encV(buf.length), buf]); };

  try {
    const cid = 'conv-premature-test-1';
    const dbPath = join(convDir, `${cid}.db`);
    const db = new DatabaseSync(dbPath);
    db.exec('CREATE TABLE steps (idx integer PRIMARY KEY, step_type integer, status integer, metadata blob, step_payload blob); CREATE TABLE gen_metadata (idx integer PRIMARY KEY, data blob);');
    const te = createTelemetryEngine({ conversationDirs: [convDir] });

    // 1) Mid-turn planner reply WITH tool calls (field 7 present) must NOT be treated as final reply
    db.prepare('INSERT INTO steps VALUES (0, 14, 3, NULL, NULL)').run();
    db.prepare('INSERT INTO steps VALUES (1, 15, 3, NULL, ?)').run(
      Buffer.concat([pbB(20, Buffer.concat([pbB(1, '我先帮你查一下代码...'), pbB(7, 'call_1 run_command')]))]),
    );
    let latest = te.getLatestConversationReply(cid);
    assert.equal(latest.lastStepToolCalls, 1);
    assert.equal(latest.awaitingPlanner, true);
    assert.equal(latest.isFinalReply, false);
    let v = evaluateTurnCompletion({ officialRunState: 'RUN_STATE_IDLE', latest });
    assert.equal(v.ready, false);
    assert.equal(v.busy, true);
    assert.equal(v.reason, 'awaiting-planner');

    // 2) Trailing completed tool step (step_type=132, status=3) after interim text -> still awaiting planner
    db.prepare('INSERT INTO steps VALUES (2, 132, 3, NULL, ?)').run(Buffer.from('run_command {"CommandLine":"npm test"}'));
    latest = te.getLatestConversationReply(cid);
    assert.equal(latest.awaitingPlanner, true);
    assert.equal(latest.isFinalReply, false);
    v = evaluateTurnCompletion({ officialRunState: 'RUN_STATE_IDLE', latest });
    assert.equal(v.ready, false);
    assert.equal(v.reason, 'awaiting-planner');

    // 3) Backgrounded run_command (<cid>/task-3) followed by interim status reply (toolCalls=0) while LS reports RUN_STATE_IDLE!
    db.prepare('INSERT INTO steps VALUES (3, 132, 3, NULL, ?)').run(
      Buffer.from(`run_command {"CommandLine":"node --test"} ${cid}/task-3`),
    );
    db.prepare('INSERT INTO steps VALUES (4, 15, 3, NULL, ?)').run(pbB(20, pbB(1, '正在跑单元测试，完成后回报...')));
    latest = te.getLatestConversationReply(cid);
    assert.deepEqual(latest.pendingBackgroundTasks, [`${cid}/task-3`]);
    assert.equal(latest.isFinalReply, false);
    v = evaluateTurnCompletion({ officialRunState: 'RUN_STATE_IDLE', latest });
    assert.equal(v.ready, false);
    assert.equal(v.busy, true);
    assert.equal(v.reason, 'pending-bg-tasks');

    // 3b) NotificationTimeoutSeconds "still running" ping must NOT clear the pending background task
    db.prepare('INSERT INTO steps VALUES (5, 101, 3, NULL, ?)').run(
      Buffer.from(`[Message] sender=${cid}/task-3 content=Task id "${cid}/task-3" is still running`),
    );
    latest = te.getLatestConversationReply(cid);
    assert.deepEqual(latest.pendingBackgroundTasks, [`${cid}/task-3`]);
    v = evaluateTurnCompletion({ officialRunState: 'RUN_STATE_IDLE', latest });
    assert.equal(v.ready, false);
    assert.equal(v.reason, 'pending-bg-tasks');

    // 4) Background task finishes (step_type=101 finished) -> task clears, still awaits final planner reply
    db.prepare('INSERT INTO steps VALUES (6, 101, 3, NULL, ?)').run(
      Buffer.from(`[Message] sender=${cid}/task-3 content=Task id "${cid}/task-3" finished with result: exit 0`),
    );
    latest = te.getLatestConversationReply(cid);
    assert.deepEqual(latest.pendingBackgroundTasks, []);
    assert.equal(latest.awaitingPlanner, true);
    v = evaluateTurnCompletion({ officialRunState: 'RUN_STATE_IDLE', latest });
    assert.equal(v.ready, false);
    assert.equal(v.reason, 'awaiting-planner');

    // 5) Daemon server (IsDaemon: true) and future timer (DurationSeconds) must NOT block completion
    db.prepare('INSERT INTO steps VALUES (7, 132, 3, NULL, ?)').run(
      Buffer.from(`run_command {"CommandLine":"npm run dev","IsDaemon":true} ${cid}/task-7`),
    );
    db.prepare('INSERT INTO steps VALUES (8, 132, 3, NULL, ?)').run(
      Buffer.from(`schedule {"DurationSeconds":600,"Prompt":"喝水"} ${cid}/task-8`),
    );
    db.prepare('INSERT INTO steps VALUES (9, 15, 3, NULL, ?)').run(pbB(20, pbB(1, '全部 34 项测试通过，开发服务器已就绪！')));
    latest = te.getLatestConversationReply(cid);
    assert.deepEqual(latest.pendingBackgroundTasks, []);
    assert.equal(latest.isFinalReply, true);
    assert.equal(latest.replyStepIdx, 9);
    assert.equal(latest.replyText, '全部 34 项测试通过，开发服务器已就绪！');
    v = evaluateTurnCompletion({ officialRunState: 'RUN_STATE_IDLE', latest });
    assert.equal(v.ready, true);
    assert.equal(v.busy, false);
    assert.equal(v.reason, 'final-reply');

    // 6) Running child subagents, running DSH subagents, approval prompt, or LS running all block completion
    assert.equal(evaluateTurnCompletion({ officialRunState: 'RUN_STATE_IDLE', latest, runningChildCount: 1 }).reason, 'running-subagents');
    assert.equal(evaluateTurnCompletion({ officialRunState: 'RUN_STATE_IDLE', latest, runningDshCount: 2 }).reason, 'running-dsh');
    assert.equal(evaluateTurnCompletion({ officialRunState: 'RUN_STATE_IDLE', latest, waitingApproval: true }).reason, 'waiting-approval');
    assert.equal(evaluateTurnCompletion({ officialRunState: 'RUN_STATE_RUNNING', latest }).reason, 'ls-running');

    // 7) manage_task kill clears an active background task
    db.prepare('INSERT INTO steps VALUES (10, 132, 3, NULL, ?)').run(
      Buffer.from(`run_command {"CommandLine":"sleep 999"} ${cid}/task-10`),
    );
    assert.deepEqual(te.getLatestConversationReply(cid).pendingBackgroundTasks, [`${cid}/task-10`]);
    db.prepare('INSERT INTO steps VALUES (11, 132, 3, NULL, ?)').run(
      Buffer.from(`manage_task {"Action":"kill","TaskId":"${cid}/task-10"}`),
    );
    assert.deepEqual(te.getLatestConversationReply(cid).pendingBackgroundTasks, []);

    // 8) Cancelled tail step (status=7) reports isCancelled=true and ready=false
    db.prepare('INSERT INTO steps VALUES (12, 132, 7, NULL, ?)').run(Buffer.from('run_command {"CommandLine":"long"}'));
    const cancelLatest = te.getLatestConversationReply(cid);
    const cancelVerdict = evaluateTurnCompletion({ officialRunState: 'RUN_STATE_IDLE', latest: cancelLatest });
    assert.equal(cancelVerdict.ready, false);
    assert.equal(cancelVerdict.isCancelled, true);

    db.close();

    // 9) Static verification of injector & server guards (no TDZ api call before declaration, no conv-switch false trigger, approval block, consecutive-idle debounce)
    const injSrc = readFileSync(join(import.meta.dirname, 'injector.mjs'), 'utf8');
    assert.match(injSrc, /let lastObservedConvId = null;/);
    assert.match(injSrc, /if \(curConvIdNow !== lastObservedConvId\)/);
    assert.match(injSrc, /if \(snap\.busy \|\| snap\.waitingApproval\) return;/);
    // Ensure top-level page init (2-space indent) before `const api = {` never invokes `api.` synchronously
    const apiDeclIdx = injSrc.indexOf('const api = {');
    assert.ok(apiDeclIdx > 0);
    const beforeApi = injSrc.slice(0, apiDeclIdx);
    assert.doesNotMatch(beforeApi, /^  (?:const|let|var)\s+\w+\s*=\s*api\./m);

    const srvSrc = readFileSync(join(import.meta.dirname, 'server.mjs'), 'utf8');
    assert.match(srvSrc, /async function countRunningChildConversations/);
    assert.match(srvSrc, /if \(bgWatchPollBusy\) return;/);
    assert.match(srvSrc, /w\.stableIdleHits >= 2/);
    assert.match(srvSrc, /source: 'desktop-handoff'/);
    assert.match(srvSrc, /baselineMaxStepIdx/);
    assert.match(srvSrc, /if \(bgWatchedConvs\.has\(cid\)\) continue;/);
    assert.match(srvSrc, /pushRes\?\.ok \|\| pushRes\?\.skipped === 'dedup'/);
    assert.match(srvSrc, /为避免误操作桌面/);
    assert.match(injSrc, /let lastApprovalConvId = null;/);
    assert.match(injSrc, /rejectRe\.test\(ot\)/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('IM interactive project/conversation cards: Feishu/WeCom card builders, button clicks, project-scoped /new, numeric fallback and allowlist', async () => {
  const root = mkdtempSync(join(tmpdir(), 'agy-im-cards-'));
  try {
    // 1) Feishu interactive card chunks buttons into rows of <= 3
    const fCard = buildFeishuInteractiveCard({
      title: '📂 选择 Antigravity 项目 (4)',
      markdown: '**1.** G_read',
      buttons: [
        { label: '1. 📂 G_read', kind: 'primary', value: { act: 'pick_project', pid: 'proj-1' } },
        { label: '2. 📂 pipe', kind: 'default', value: { act: 'pick_project', pid: 'proj-2' } },
        { label: '3. 🌐 全局', kind: 'default', value: { act: 'pick_project', pid: 'outside-of-project' } },
        { label: '💬 全部对话', kind: 'default', value: { act: 'show_convs' } },
      ],
    });
    assert.equal(fCard.config.update_multi, true);
    const actionBlocks = fCard.elements.filter(e => e.tag === 'action');
    assert.equal(actionBlocks.length, 2);
    assert.equal(actionBlocks[0].actions.length, 3);
    assert.equal(actionBlocks[1].actions.length, 1);
    assert.deepEqual(actionBlocks[0].actions[0].value, { act: 'pick_project', pid: 'proj-1' });

    // 2) WeCom button_interaction card & compact key codec round-trip
    const wCard = buildWecomButtonCard({
      title: '📂 选择项目',
      markdown: '**1.** G_read',
      buttons: [
        { label: '1. G_read', kind: 'primary', value: { act: 'pick_project', pid: 'proj-1' } },
        { label: '✨ 新建', kind: 'default', value: { act: 'new_in_project', pid: 'proj-1' } },
      ],
    });
    assert.equal(wCard.card_type, 'button_interaction');
    assert.equal(wCard.button_list.length, 2);
    assert.deepEqual(decodeWecomActionKey(wCard.button_list[0].key), { act: 'pick_project', pid: 'proj-1' });
    assert.deepEqual(decodeWecomActionKey(encodeWecomActionKey({ act: 'pick_conv', cid: 'conv-abc' })), { act: 'pick_conv', cid: 'conv-abc' });
    assert.deepEqual(decodeWecomActionKey(encodeWecomActionKey({ act: 'use_auto' })), { act: 'use_auto' });

    // 3) Full interactive manager flow (projects card -> button click -> project-scoped new conv -> numeric fallback -> approval click)
    const createdCalls = [];
    const actionCalls = [];
    const projectsFixture = [
      {
        projectId: 'proj-1',
        isGlobal: false,
        name: 'G_read',
        pathHint: 'e:/gemini/G_read',
        convCount: 1,
        runningCount: 0,
        isCurrent: true,
        latestConvId: 'conv-g1',
        latestConvTitle: '开发鸿蒙电子书',
        conversations: [{ id: 'conv-g1', shortId: 'conv-g1', title: '开发鸿蒙电子书', workspace: 'G_read', projectId: 'proj-1', isPinned: false, isActive: true }],
      },
      {
        projectId: 'proj-2',
        isGlobal: false,
        name: 'Desktop/pipe',
        pathHint: 'c:/Users/demo/Desktop/pipe',
        convCount: 1,
        runningCount: 1,
        isCurrent: false,
        latestConvId: 'conv-p1',
        latestConvTitle: '电缆监测硬件方案',
        conversations: [{ id: 'conv-p1', shortId: 'conv-p1', title: '电缆监测硬件方案', workspace: 'pipe', projectId: 'proj-2', isPinned: false, isActive: false, running: true }],
      },
    ];
    const mgr = createImBridgeManager({
      configDir: root,
      getSettings: () => ({ imBridgeEnabled: true, imNotifyOnDone: true, imNotifyOnApproval: true }),
      getRemoteRuntime: () => ({
        listProjects: async () => ({ active: { convId: 'conv-g1', title: '开发鸿蒙电子书', workspace: 'G_read' }, isPinned: false, projects: projectsFixture }),
        listConversations: async ({ projectId = '' } = {}) => {
          const all = projectsFixture.flatMap(p => p.conversations);
          return {
            active: { convId: 'conv-g1', title: '开发鸿蒙电子书', workspace: 'G_read' },
            conversations: projectId ? all.filter(c => c.projectId === projectId) : all,
          };
        },
        resolveConversation: async cid => {
          const all = projectsFixture.flatMap(p => p.conversations);
          const hit = all.find(c => c.id === cid);
          return { convId: cid, title: hit?.title || cid, workspace: hit?.workspace || '' };
        },
        newConversation: async (prompt, opts) => {
          createdCalls.push({ prompt, opts });
          return { ok: true, mode: 'background', convId: 'conv-new-g1', title: '新任务', workspace: 'G_read' };
        },
        triggerAction: async (kind, opts) => {
          actionCalls.push({ kind, opts });
          return { ok: true, label: '允许运行' };
        },
        sendPrompt: async () => ({ ok: true, mode: 'background', convId: 'conv-g1', title: '开发鸿蒙电子书' }),
        getStatusMarkdown: async () => '- 状态：空闲',
      }),
    });

    const pair = mgr.generatePairingCode();
    const replies = [];
    const send = text => mgr._handleInboundForTest({
      platform: 'feishu',
      userId: 'ou_owner_card',
      chatId: 'oc_chat_card',
      text,
      reply: async (t, meta) => { replies.push({ text: t, meta }); },
    });
    await send(pair.code);
    replies.length = 0;

    // A) Send "项目" -> returns interactive project card with clickable buttons
    await send('项目');
    assert.equal(replies.length, 1);
    assert.match(replies[0].meta.title, /选择 Antigravity 项目/);
    assert.ok(Array.isArray(replies[0].meta.buttons) && replies[0].meta.buttons.length >= 2);
    assert.equal(replies[0].meta.buttons[0].value.act, 'pick_project');
    assert.equal(replies[0].meta.buttons[0].value.pid, 'proj-1');

    // B) Unauthorized user clicking card button is rejected
    const denyRes = await mgr._handleCardActionForTest({
      platform: 'feishu',
      userId: 'ou_intruder',
      chatId: 'oc_chat_card',
      actionValue: { act: 'pick_project', pid: 'proj-1' },
    });
    assert.equal(denyRes.toast.type, 'warning');
    assert.match(denyRes.toast.content, /无权操作/);

    // C) Owner clicks project button -> receives in-place project detail card with "在此项目新建对话"
    const detailRes = await mgr._handleCardActionForTest({
      platform: 'feishu',
      userId: 'ou_owner_card',
      chatId: 'oc_chat_card',
      actionValue: { act: 'pick_project', pid: 'proj-1' },
    });
    assert.ok(detailRes.feishuCard);
    assert.match(detailRes.title, /G_read/);
    const newBtn = detailRes.buttons.find(b => b.value?.act === 'new_in_project');
    assert.ok(newBtn);
    assert.equal(newBtn.value.pid, 'proj-1');

    // D) Owner clicks "在此项目新建对话" -> next text message creates background conv with projectId='proj-1'!
    const prepNewRes = await mgr._handleCardActionForTest({
      platform: 'feishu',
      userId: 'ou_owner_card',
      chatId: 'oc_chat_card',
      actionValue: newBtn.value,
    });
    assert.match(prepNewRes.title, /G_read/);
    replies.length = 0;
    await send('帮我优化阅读器翻页动画');
    assert.equal(createdCalls.length, 1);
    assert.equal(createdCalls[0].prompt, '帮我优化阅读器翻页动画');
    assert.equal(createdCalls[0].opts.projectId, 'proj-1');
    assert.equal(mgr.getSnapshot().feishu.pinnedConvId, 'conv-new-g1');

    // E) Direct numeric fallback (zero /use prefix): "项目" -> "2" -> "1" locks conv-p1!
    replies.length = 0;
    await send('项目');
    await send('2');
    assert.match(replies[1].meta.title, /Desktop\/pipe/);
    await send('1');
    assert.equal(mgr.getSnapshot().feishu.pinnedConvId, 'conv-p1');
    assert.match(replies[2].meta.title, /已后台静默切换对话/);

    // F) One-tap approval button click calls rt.triggerAction('approve', { targetConvId })
    const apprRes = await mgr._handleCardActionForTest({
      platform: 'feishu',
      userId: 'ou_owner_card',
      chatId: 'oc_chat_card',
      actionValue: { act: 'approve' },
    });
    assert.equal(actionCalls.length, 1);
    assert.equal(actionCalls[0].kind, 'approve');
    assert.equal(actionCalls[0].opts.targetConvId, 'conv-p1');
    assert.equal(apprRes.toast.type, 'success');

    mgr.stopAll();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('Issue #12 regression: DeepSeek native official models (deepseek-flash/deepseek-v4-pro) + strict session toggle & draft override isolation', () => {
  const root = mkdtempSync(join(tmpdir(), 'agy-issue12-'));
  const statePath = join(root, 'ext-subagent-state.json');
  const fakeDshHome = join(root, 'dsh-home');
  mkdirSync(fakeDshHome, { recursive: true });

  try {
    // 1. Official model catalog includes deepseek-flash & deepseek-v4-pro BEFORE legacy aliases for both account & API key
    const cat = parseDesktopModelCatalog(fakeDshHome);
    const accModels = cat.models.filter(m => m.provider === 'deepseek-account').map(m => m.id);
    const apiModels = cat.models.filter(m => m.provider === 'deepseek-official').map(m => m.id);
    assert.ok(accModels.includes('deepseek-flash'), 'deepseek-account must include deepseek-flash');
    assert.ok(accModels.includes('deepseek-v4-pro'), 'deepseek-account must include deepseek-v4-pro');
    assert.ok(apiModels.includes('deepseek-flash'), 'deepseek-official must include deepseek-flash');
    assert.ok(apiModels.includes('deepseek-v4-pro'), 'deepseek-official must include deepseek-v4-pro');
    assert.ok(accModels.indexOf('deepseek-flash') < accModels.indexOf('deepseek-chat'), 'deepseek-flash must rank ahead of legacy deepseek-chat');
    assert.ok(apiModels.indexOf('deepseek-flash') < apiModels.indexOf('deepseek-chat'), 'API deepseek-flash must rank ahead of legacy deepseek-chat');

    // Official default target falls back to deepseek-flash when no free desktop models exist
    const defOfficial = pickDefaultModelTarget({ dshAuthMode: 'deepseek-official', dshModel: '' }, cat);
    assert.equal(defOfficial.provider, 'deepseek-official');
    assert.equal(defOfficial.model, 'deepseek-flash');
    const ymlDef = buildDshOverlayYaml({ authMode: 'deepseek-official', model: '' });
    assert.ok(ymlDef.includes('model: deepseek-flash'));

    // Real ASAR parser tolerates missing path cleanly and extracts DEFAULT_MODELS when valid ASAR is present
    assert.deepEqual(readNativeDshOfficialModels(join(root, 'nonexistent.asar')), []);
    const fakeIndexJs = Buffer.from('const DEFAULT_MODELS = [{ id: "deepseek-flash", name: "DeepSeek-V4.1-Flash" }, { id: "deepseek-v5-next", name: "DeepSeek-V5-Next" }];\n', 'utf8');
    const headerObj = { files: { dsh: { files: { node_modules: { files: { '@deepseek-ai': { files: { 'dsh-llm-deepseek': { files: { lib: { files: { 'index.js': { size: fakeIndexJs.length, offset: '0' } } } } } } } } } } } } };
    const headerJson = Buffer.from(JSON.stringify(headerObj), 'utf8');
    const pad = (4 - (headerJson.length % 4)) % 4;
    const headerSize = 8 + headerJson.length + pad;
    const hdr = Buffer.alloc(16);
    hdr.writeUInt32LE(4, 0);
    hdr.writeUInt32LE(headerSize, 4);
    hdr.writeUInt32LE(headerSize - 4, 8);
    hdr.writeUInt32LE(headerJson.length, 12);
    const asarPath = join(root, 'app.asar');
    writeFileSync(asarPath, Buffer.concat([hdr, headerJson, Buffer.alloc(pad), fakeIndexJs]));
    const extracted = readNativeDshOfficialModels(asarPath);
    assert.deepEqual(extracted.map(m => m.id), ['deepseek-flash', 'deepseek-v5-next']);
    const catWithAsar = parseDesktopModelCatalog(fakeDshHome, { appAsarPath: asarPath });
    assert.ok(catWithAsar.models.some(m => m.provider === 'deepseek-official' && m.id === 'deepseek-v5-next'));

    // 2. Strict session toggle isolation: draft override does NOT pollute globalEnabled or previous conversations
    updateExtSubagentState({ moduleEnabled: true, globalEnabled: false }, statePath);
    setConversationOverride('conv-old', 'on', statePath);
    assert.equal(getConversationToggleState(readExtSubagentState(statePath), 'conv-old', { strictConversation: true }).effective, true);

    // Opening a brand-new draft (empty convId with strictConversation=true) MUST NOT inherit conv-old's ON state!
    const draftBefore = getConversationToggleState(readExtSubagentState(statePath), '', { strictConversation: true });
    assert.equal(draftBefore.isDraft, true);
    assert.equal(draftBefore.conversationId, '');
    assert.equal(draftBefore.effective, false);

    // User toggles DSH ON inside the new draft -> only sets pendingDraftOverride, globalEnabled remains false!
    setDraftOverride('on', statePath);
    const stDraftOn = readExtSubagentState(statePath);
    assert.equal(stDraftOn.globalEnabled, false);
    assert.equal(getConversationToggleState(stDraftOn, '', { strictConversation: true }).effective, true);

    // First message sent in brand-new conv-new -> Hook atomically claims pendingDraftOverride into sessionOverrides['conv-new']!
    const hookRes = processExtSubagentHook({
      hookEventName: 'PreInvocation',
      conversationId: 'conv-new',
      cwd: root,
    }, { statePath, dshHome: fakeDshHome });
    assert.ok(Array.isArray(hookRes.injectSteps) && hookRes.injectSteps.length === 1, 'New conv must inherit user draft ON toggle on first turn');
    const stAfterClaim = readExtSubagentState(statePath);
    assert.equal(stAfterClaim.sessionOverrides['conv-new'], true);
    assert.equal(stAfterClaim.pendingDraftOverride, null);
    // Hook MUST NOT clobber existing foreground activeConversationId ('conv-old')!
    assert.equal(stAfterClaim.activeConversationId, 'conv-old');

    // A background conversation running PreInvocation must NOT overwrite foreground activeConversationId or user overrides
    setConversationOverride('conv-new', 'off', statePath);
    const bgHookRes = processExtSubagentHook({
      hookEventName: 'PreInvocation',
      conversationId: 'conv-bg-cron',
      cwd: root,
    }, { statePath, dshHome: fakeDshHome });
    assert.deepEqual(bgHookRes, {});
    const stAfterBg = readExtSubagentState(statePath);
    assert.equal(stAfterBg.activeConversationId, 'conv-new', 'Background hook must never overwrite foreground activeConversationId');
    assert.equal(stAfterBg.sessionOverrides['conv-old'], true);
    assert.equal(stAfterBg.sessionOverrides['conv-new'], false);

    // Locked functional mutator preserves sibling overrides safely
    mutateExtSubagentState(cur => ({
      ...cur,
      conversations: { ...cur.conversations, 'conv-lock': { cwd: root, lastSeenAt: Date.now() } },
    }), statePath);
    assert.equal(readExtSubagentState(statePath).sessionOverrides['conv-old'], true);
    assert.equal(readExtSubagentState(statePath).sessionOverrides['conv-new'], false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('IM remote full-conversation screenshot (/shot full) & sidecar --as-user delivery', async () => {
  const root = mkdtempSync(join(tmpdir(), 'agy-im-shotfull-'));
  try {
    // 1. Verify server.mjs uses official sidecar `--as-user` (without conflicting `--title`) so Feishu messages render as visible user bubbles
    const serverSrc = readFileSync(join(import.meta.dirname, 'server.mjs'), 'utf8');
    assert.match(serverSrc, /runAgentApi\(\['send-message',\s*'--as-user',\s*cid,\s*cleanText\]\)/);

    // 2. Verify /shot vs /shot full / 长截图 & card action shot_full pass mode='viewport' vs mode='full'
    const shotCalls = [];
    const mgr = createImBridgeManager({
      configDir: root,
      getSettings: () => ({ imBridgeEnabled: true, imFeishuEnabled: true }),
      getRemoteRuntime: () => ({
        captureScreenshot: async (opts = {}) => {
          shotCalls.push(opts);
          return {
            ok: true,
            buffer: Buffer.from([0xff, 0xd8, 0xff, 0xd9]),
            mode: opts.mode || 'viewport',
            tiles: opts.mode === 'full' ? 4 : 1,
            truncatedTop: false,
          };
        },
        getActiveConversation: async () => ({ convId: 'conv-shot', title: '截图测试', workspace: 'demo' }),
      }),
    });
    const pair = mgr.generatePairingCode();
    const replies = [];
    const send = async text => {
      await mgr._handleInboundForTest({
        platform: 'feishu',
        userId: 'ou_owner_shot',
        chatId: 'oc_chat_shot',
        text,
        reply: async (md, meta = {}) => replies.push({ md, meta }),
      });
    };
    await send(pair.code);
    replies.length = 0;

    await send('/shot');
    assert.equal(shotCalls[0]?.mode, 'viewport');
    assert.ok(replies[0].meta.imageJpeg);
    assert.ok(replies[0].meta.buttons.some(b => b.value?.act === 'shot_full'), '/shot reply should offer full-conversation button');

    replies.length = 0;
    await send('长截图');
    assert.equal(shotCalls[1]?.mode, 'full');
    assert.match(replies[0].md, /共拼接 4 屏/);
    assert.ok(replies[0].meta.imageJpeg);

    const cardFullRes = await mgr._handleCardActionForTest({
      platform: 'feishu',
      userId: 'ou_owner_shot',
      chatId: 'oc_chat_shot',
      actionValue: { act: 'shot_full' },
    });
    assert.equal(cardFullRes.toast.type, 'info');
    assert.match(cardFullRes.toast.content, /长图/);

    mgr.stopAll();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('Expanded zh-CN i18n dictionary covers Antigravity 2.37+ panels, case-insensitive chrome & attr-only safety', () => {
  // Newly added UI chrome
  assert.equal(translateUiText('Overview'), '概览');
  assert.equal(translateUiText('Subagents'), '子代理');
  assert.equal(translateUiText('Background Tasks'), '后台任务');
  assert.equal(translateUiText('Documents'), '文档');
  assert.equal(translateUiText('Marketplace'), '插件市场');
  assert.equal(translateUiText('Hide snow'), '隐藏雪花');
  assert.equal(translateUiText('Seasonal touches'), '节日氛围装饰');
  assert.equal(translateUiText('Local Permissions'), '本地权限');
  assert.equal(translateUiText('Customize Sidebar'), '自定义侧边栏');
  assert.equal(translateUiText('Agent said'), 'Agent 回复');
  assert.equal(translateUiText('You said'), '你问');

  // Case-insensitive exact fallback
  assert.equal(translateUiText('Toggle sidebar'), '切换左侧边栏');
  assert.equal(translateUiText('Search Conversations'), '搜索对话');
  assert.equal(translateUiText('New tab'), '新建标签页');

  // Dynamic patterns
  assert.equal(translateUiText('See 9 more'), '展开其余 9 项');
  assert.equal(translateUiText('3 active conversations'), '3 个活跃对话');
  assert.equal(translateUiText('Fold lines 21-24'), '折叠第 21-24 行');
  assert.equal(translateUiText('5/5 steps. Show plan'), '5/5 步骤 · 查看计划');
  assert.equal(translateUiText('Select model, current: Gemini 4 Neon Extra High'), '选择模型，当前：Gemini 4 Neon Extra High');

  // Attribute-only patterns translate aria-labels without polluting normal text nodes
  assert.equal(translateUiText('Close main.js', { isAttr: false }), null);
  assert.equal(translateUiText('Close main.js', { isAttr: true }), '关闭 main.js');
  assert.equal(translateUiText('Install Firebase', { isAttr: false }), null);
  assert.equal(translateUiText('Install Firebase', { isAttr: true }), '安装 Firebase');

  // Verify injector.mjs splits text vs attribute skip selectors so input placeholders are translated
  const injSrc = readFileSync(join(import.meta.dirname, 'injector.mjs'), 'utf8');
  assert.match(injSrc, /const i18nTextSkipSelector =/);
  assert.match(injSrc, /const i18nAttrSkipSelector =/);
  assert.ok(!/i18nAttrSkipSelector\s*=[^\n]*\binput\b/.test(injSrc), 'i18nAttrSkipSelector must NOT skip input/textarea placeholders');
});

test('Scheme A multi-backend: URL safety, Codex CLI spawn/JSONL parser, unified catalog & dynamic hook label', () => {
  // 1. Base URL safety rules: HTTPS anywhere, HTTP only on loopback/private LAN, no embedded creds
  assert.equal(normalizeOpenAiBaseUrl('https://api.openai.com/v1/chat/completions'), 'https://api.openai.com/v1');
  assert.equal(normalizeOpenAiBaseUrl('https://api.deepseek.com/v1/responses/'), 'https://api.deepseek.com/v1');
  assert.equal(normalizeOpenAiBaseUrl('http://127.0.0.1:11434/v1/'), 'http://127.0.0.1:11434/v1');
  assert.equal(normalizeOpenAiBaseUrl('http://192.168.1.50:8000/v1'), 'http://192.168.1.50:8000/v1');
  assert.throws(() => normalizeOpenAiBaseUrl('http://api.example.com/v1'), /HTTPS/);
  assert.throws(() => normalizeOpenAiBaseUrl('https://user:pass@api.openai.com/v1'), /内嵌凭据/);

  // 2. Backend resolution by provider prefix (legacy chatgpt-siwc degrades safely to deepseek-harness)
  assert.equal(resolveBackendForProvider('codex-cli'), 'codex-cli');
  assert.equal(resolveBackendForProvider('chatgpt-siwc'), 'deepseek-harness');
  assert.equal(resolveBackendForProvider('api-openrouter'), 'openai-api');
  assert.equal(resolveBackendForProvider('workbuddy-global'), 'deepseek-harness');
  const sanLegacy = sanitizeSettings({ extSubagentBackend: 'chatgpt-siwc', extSubagentProvider: 'chatgpt-siwc', extSubagentModel: 'gpt-5.4' });
  assert.equal(sanLegacy.extSubagentBackend, 'deepseek-harness');
  assert.equal(sanLegacy.extSubagentProvider, '');
  assert.equal(sanLegacy.extSubagentModel, '');

  // 3. Official Codex CLI spawn spec (fresh & resume) + JSONL parser
  const fakeCodex = { installed: true, binPath: '/usr/local/bin/codex' };
  const freshSpec = buildCodexSpawnSpec({
    detected: fakeCodex,
    permissionMode: 'workspace-write',
    model: 'gpt-5.3-codex',
  });
  assert.equal(freshSpec.command, '/usr/local/bin/codex');
  assert.ok(freshSpec.args.includes('-a') && freshSpec.args.includes('never'));
  assert.ok(freshSpec.args.includes('exec'));
  assert.ok(freshSpec.args.includes('--json'));
  assert.ok(freshSpec.args.includes('--sandbox'));
  assert.ok(freshSpec.args.includes('workspace-write'));
  assert.ok(freshSpec.args.includes('-m') && freshSpec.args.includes('gpt-5.3-codex'));
  assert.ok(!freshSpec.args.some(a => a.includes('"')), 'codex args must avoid embedded quotes for Windows cmd.exe safety');
  assert.equal(freshSpec.args.at(-1), '-');

  const resumeSpec = buildCodexSpawnSpec({
    detected: fakeCodex,
    permissionMode: 'read-only',
    model: 'default',
    sessionId: '0199a213-81c0-7800-8aa1-bbab2a035a53',
  });
  assert.ok(resumeSpec.args.includes('resume'));
  assert.ok(resumeSpec.args.indexOf('--sandbox') < resumeSpec.args.indexOf('resume'), '--sandbox must precede resume');
  assert.ok(resumeSpec.args.includes('0199a213-81c0-7800-8aa1-bbab2a035a53'));
  assert.ok(!resumeSpec.args.includes('-m'), 'default model must omit -m flag');

  const evThread = parseCodexJsonLine('{"type":"thread.started","thread_id":"thr_123"}');
  assert.equal(evThread?.thread_id, 'thr_123');
  assert.equal(parseCodexJsonLine('not json'), null);

  // 4. Unified model catalog merges DSH + Codex + OpenAI API (local=free)
  const baseCat = parseDesktopModelCatalog(join(tmpdir(), 'nonexistent-dsh-' + Date.now()));
  const unified = buildUnifiedModelCatalog(baseCat, {
    backend: 'openai-api',
    apiConnections: [
      { id: 'ollama', name: 'Ollama', baseUrl: 'http://127.0.0.1:11434/v1', models: [{ id: 'qwen2.5-coder:14b', name: 'Qwen2.5 Coder' }] },
      { id: 'openrouter', name: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', models: [{ id: 'openai/gpt-4.1-mini', name: 'GPT-4.1 Mini' }] },
    ],
  }, { codexDetected: { installed: true, configuredModel: 'gpt-5.3-codex' } });

  const ollamaMod = unified.models.find(m => m.key === 'api-ollama::qwen2.5-coder:14b');
  const orMod = unified.models.find(m => m.key === 'api-openrouter::openai/gpt-4.1-mini');
  const codexMod = unified.models.find(m => m.key === 'codex-cli::gpt-5.3-codex');
  assert.ok(ollamaMod && ollamaMod.free === true && ollamaMod.backend === 'openai-api');
  assert.ok(orMod && orMod.free === false && orMod.backend === 'openai-api');
  assert.ok(codexMod && codexMod.backend === 'codex-cli');

  // Empty openai-api backend must NOT silently fall back to DeepSeek Harness models
  const emptyApiDef = pickDefaultModelTarget({ backend: 'openai-api', apiConnections: [] }, baseCat);
  assert.equal(emptyApiDef.provider, 'openai-api');
  assert.equal(emptyApiDef.model, '');

  // Codex proxy forwarding in No-TUN mode
  const codexEnv = buildProviderProxyEnv('codex-cli', { PATH: '/usr/bin' }, 'http://127.0.0.1:7897');
  assert.equal(codexEnv.HTTPS_PROXY, 'http://127.0.0.1:7897');
  assert.ok(codexEnv.NO_PROXY.includes('127.0.0.1'));

  // 5. Hook adapts system instruction label to active backend
  const root = mkdtempSync(join(tmpdir(), 'agy-hook-multi-'));
  try {
    const stPath = join(root, 'ext-subagent-state.json');
    updateExtSubagentState({
      moduleEnabled: true,
      globalEnabled: true,
      backend: 'codex-cli',
      dshProvider: 'codex-cli',
      dshModel: 'gpt-5.3-codex',
    }, stPath);
    const out = processExtSubagentHook({
      hookEventName: 'PreInvocation',
      conversationId: 'conv-codex-1',
      cwd: root,
    }, { statePath: stPath, dshHome: join(root, 'empty-dsh') });
    const msg = out?.injectSteps?.[0]?.systemMessage?.systemMessage || '';
    assert.match(msg, /OpenAI Codex CLI/);
    assert.match(msg, /codex-cli::gpt-5\.3-codex/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('Scheme A multi-backend: OpenAI-compatible Chat Completions agent loop, workspace sandbox & secret redaction', async () => {
  const root = mkdtempSync(join(tmpdir(), 'agy-openai-loop-'));
  const workDir = join(root, 'workspace');
  mkdirSync(workDir, { recursive: true });
  writeFileSync(join(workDir, 'hello.txt'), 'line1\nsecret-needle=42\nline3\n', 'utf8');

  let chatTurn = 0;
  let capturedAuth = '';
  const mockSrv = http.createServer(async (req, res) => {
    capturedAuth = req.headers.authorization || '';
    if (req.method === 'GET' && req.url === '/v1/models') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ data: [{ id: 'mock-coder-1', context_length: 131072 }] }));
      return;
    }
    if (req.method === 'POST' && req.url === '/v1/chat/completions') {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      chatTurn++;
      res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8' });
      if (chatTurn === 1) {
        // Turn 1: call read_file + write_file
        res.write('data: ' + JSON.stringify({
          choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_read_1', type: 'function', function: { name: 'read_file', arguments: '{"path":"hello.txt"}' } }] } }],
        }) + '\n\n');
        res.write('data: ' + JSON.stringify({
          choices: [{ delta: { tool_calls: [{ index: 1, id: 'call_write_2', type: 'function', function: { name: 'write_file', arguments: '{"path":"out.txt","content":"generated by mock"}' } }] } }],
        }) + '\n\n');
        res.write('data: ' + JSON.stringify({
          choices: [],
          usage: { prompt_tokens: 1000, completion_tokens: 50, total_tokens: 1050, prompt_tokens_details: { cached_tokens: 800 } },
        }) + '\n\n');
        res.write('data: [DONE]\n\n');
        res.end();
        return;
      }
      // Turn 2: verify tool results arrived and output final answer
      const toolMsgs = (body.messages || []).filter(m => m.role === 'tool');
      assert.equal(toolMsgs.length, 2);
      assert.match(toolMsgs[0].content, /secret-needle=42/);
      res.write('data: ' + JSON.stringify({
        choices: [{ delta: { content: 'Verified needle=42 and wrote out.txt (leak check: sk-supersecretkey1234567890)' } }],
      }) + '\n\n');
      res.write('data: ' + JSON.stringify({
        choices: [],
        usage: { prompt_tokens: 1200, completion_tokens: 30, total_tokens: 1230, prompt_tokens_details: { cached_tokens: 960 } },
      }) + '\n\n');
      res.write('data: [DONE]\n\n');
      res.end();
      return;
    }
    res.writeHead(404).end();
  });

  await new Promise(r => mockSrv.listen(0, '127.0.0.1', r));
  const port = mockSrv.address().port;
  const baseUrl = `http://127.0.0.1:${port}/v1`;

  try {
    // Workspace write confinement check: reject path traversal outside workspace, allow dotfiles like ..env inside workspace
    await assert.rejects(
      executeWorkspaceTool('write_file', { path: '../escape.txt', content: 'nope' }, { cwd: workDir, permissionMode: 'workspace-write' }),
      /路径越界/,
    );
    await executeWorkspaceTool('write_file', { path: '..env', content: 'ok' }, { cwd: workDir, permissionMode: 'workspace-write' });
    assert.equal(readFileSync(join(workDir, '..env'), 'utf8'), 'ok');
    await assert.rejects(
      executeWorkspaceTool('write_file', { path: 'blocked.txt', content: 'nope' }, { cwd: workDir, permissionMode: 'read-only' }),
      /只读模式/,
    );

    const mgr = createExtSubagentManager({ configDir: root });
    // Pure Chinese connection names must derive unique host-based slugs rather than colliding onto 'custom'
    const cn1 = mgr.upsertApiConnection({ name: '硅基流动', baseUrl: 'https://api.siliconflow.cn/v1', models: [{ id: 'm1', name: 'm1' }] });
    const cn2 = mgr.upsertApiConnection({ name: '火山引擎', baseUrl: 'https://ark.cn-beijing.volces.com/api/v3', models: [{ id: 'm2', name: 'm2' }] });
    assert.notEqual(cn1.id, cn2.id);
    mgr.deleteApiConnection(cn1.id);
    mgr.deleteApiConnection(cn2.id);
    const saved = mgr.upsertApiConnection({
      id: 'localmock',
      name: 'Local Mock API',
      baseUrl,
      apiKey: 'sk-supersecretkey1234567890',
      wireApi: 'chat',
    });
    assert.equal(saved.ok, true);
    const disc = await mgr.discoverApiConnectionModels({ connId: 'localmock' });
    assert.equal(disc.count, 1);
    assert.equal(disc.models[0].id, 'mock-coder-1');

    // Verify snapshot never exposes raw API key
    const snap = mgr.getSnapshot('conv-api-1');
    const snapJson = JSON.stringify(snap);
    assert.ok(!snapJson.includes('sk-supersecretkey1234567890'), 'raw API key must never appear in snapshot');
    assert.equal(snap.apiConnections[0].hasApiKey, true);

    mgr.updateState({
      moduleEnabled: true,
      globalEnabled: true,
      backend: 'openai-api',
      dshProvider: 'api-localmock',
      dshModel: 'mock-coder-1',
      permissionMode: 'workspace-write',
    });

    const runRes = await mgr.runTask({
      task: 'Read hello.txt and write out.txt',
      conversationId: 'conv-api-1',
      cwd: workDir,
      permissionMode: 'workspace-write',
    });
    assert.equal(runRes.ok, true, runRes.error);
    assert.equal(capturedAuth, 'Bearer sk-supersecretkey1234567890');
    assert.equal(runRes.job.backend, 'openai-api');
    assert.equal(readFileSync(join(workDir, 'out.txt'), 'utf8'), 'generated by mock');
    assert.ok(runRes.job.changedFiles.includes('out.txt'));
    assert.ok(!runRes.job.finalText.includes('sk-supersecretkey1234567890'), 'secrets must be redacted from finalText');
    assert.equal(runRes.job.cacheHitPct, 80); // (800+960)/(1000+1200) = 80%
    assert.ok(runRes.job.sessionId.startsWith('api-'));
  } finally {
    await new Promise(r => mockSrv.close(() => r()));
    rmSync(root, { recursive: true, force: true });
  }
});

test('Scheme A multi-backend: OpenAI Responses API wire protocol, usage cache metrics & 429 breaker', async () => {
  const root = mkdtempSync(join(tmpdir(), 'agy-responses-test-'));
  let lastResponsesPayload = null;
  let forceRateLimit = false;

  const mockOpenAi = http.createServer(async (req, res) => {
    if (req.method === 'POST' && req.url === '/v1/responses') {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      lastResponsesPayload = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (forceRateLimit) {
        res.writeHead(429, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: { code: 'rate_limit_exceeded', message: 'Too Many Requests' } }));
        return;
      }
      res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8' });
      res.write('event: response.output_text.delta\ndata: ' + JSON.stringify({ type: 'response.output_text.delta', delta: 'PONG' }) + '\n\n');
      res.write('event: response.completed\ndata: ' + JSON.stringify({
        type: 'response.completed',
        response: { usage: { input_tokens: 200, output_tokens: 5, total_tokens: 205, input_tokens_details: { cached_tokens: 100 } } },
      }) + '\n\n');
      res.end();
      return;
    }
    res.writeHead(404).end();
  });

  await new Promise(r => mockOpenAi.listen(0, '127.0.0.1', r));
  const baseUrl = `http://127.0.0.1:${mockOpenAi.address().port}/v1`;

  try {
    const mgr = createExtSubagentManager({ configDir: root });
    mgr.upsertApiConnection({
      id: 'openai-resp',
      name: 'OpenAI Responses Mock',
      baseUrl,
      apiKey: 'sk-resp-test-secret-001',
      wireApi: 'responses',
      models: [{ id: 'gpt-5.4', name: 'GPT-5.4' }],
    });
    mgr.updateState({
      moduleEnabled: true,
      globalEnabled: true,
      backend: 'openai-api',
      dshProvider: 'api-openai-resp',
      dshModel: 'gpt-5.4',
    });

    const pingRes = await mgr.ping({ modelKey: 'api-openai-resp::gpt-5.4' });
    assert.equal(pingRes.ok, true, pingRes.error);
    assert.equal(lastResponsesPayload.store, false);
    assert.equal(lastResponsesPayload.stream, true);
    assert.equal(lastResponsesPayload.input[0].role, 'developer');

    // Trigger 429 rate limit -> must open anti-ban breaker and block next automated call
    forceRateLimit = true;
    const errRes = await mgr.runTask({
      task: 'Run automated check',
      conversationId: 'conv-resp-1',
      cwd: root,
      fromPanel: false,
    });
    assert.equal(errRes.ok, false);
    const blockedRes = await mgr.runTask({
      task: 'Second call must be blocked by breaker',
      conversationId: 'conv-resp-1',
      cwd: root,
      fromPanel: false,
    });
    assert.equal(blockedRes.ok, false);
    assert.equal(blockedRes.circuitOpen, true);
  } finally {
    await new Promise(r => mockOpenAi.close(() => r()));
    rmSync(root, { recursive: true, force: true });
  }
});

test('office preview selectors stay compatible when autoChinese translates File Viewer & breadcrumbs aria-labels', () => {
  const fvZh = translateUiText('File Viewer', { isAttr: true });
  const crumbsZh = translateUiText('File path breadcrumbs', { isAttr: true });
  assert.equal(fvZh, '文件查看器');
  assert.equal(crumbsZh, '文件路径导航');

  const injPath = new URL('./injector.mjs', import.meta.url);
  const injSrc = readFileSync(injPath, 'utf8');

  // syncOfficePreviews must match both English and autoChinese-translated File Viewer aria-label
  assert.match(
    injSrc,
    /\[role="region"\]\[aria-label="File Viewer"\],\s*\[role="region"\]\[aria-label="文件查看器"\]/,
    'syncOfficePreviews must match translated File Viewer region',
  );
  // resolveViewerFileUri must match both English and autoChinese-translated breadcrumbs nav + generic nav [data-uri] fallback
  assert.match(
    injSrc,
    /nav\[aria-label="File path breadcrumbs"\] \[data-uri\],\s*nav\[aria-label="文件路径导航"\] \[data-uri\]/,
    'resolveViewerFileUri must match translated breadcrumbs nav',
  );
  assert.match(
    injSrc,
    /fv\?\.querySelectorAll\?\.\('nav \[data-uri\]'\)/,
    'resolveViewerFileUri should fall back to generic nav [data-uri]',
  );

  // Guardrail: every exact [aria-label="..."] selector in injector.mjs whose English label is translated by i18n_dict
  // must also include its translated Chinese label on the same line so autoChinese cannot silently break DOM queries.
  const lines = injSrc.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const re = /\[aria-label="([^"]+)"\]/g;
    let m;
    while ((m = re.exec(line))) {
      const label = m[1];
      const translated = translateUiText(label, { isAttr: true });
      if (translated && translated !== label) {
        assert.ok(
          line.includes(`[aria-label="${translated}"]`),
          `injector.mjs:${i + 1} queries [aria-label="${label}"] without also matching autoChinese translation [aria-label="${translated}"]`,
        );
      }
    }
  }
});

test('CDP port discovery recovers live Antigravity ports even if DevToolsActivePort was deleted', async () => {
  const tlSample = [
    '"Antigravity.exe","25280","Console","1","120,000 K"',
    '"Antigravity.exe","26768","Console","1","45,000 K"',
  ].join('\r\n');
  const pids = parseWindowsTasklistPids(tlSample);
  assert.deepEqual([...pids], ['25280', '26768']);

  const nsSample = [
    '  TCP    127.0.0.1:51556        0.0.0.0:0              LISTENING       25280',
    '  TCP    127.0.0.1:14572        0.0.0.0:0              LISTENING       26768',
    '  TCP    127.0.0.1:8080         0.0.0.0:0              LISTENING       99999',
    '  TCP    [::1]:52222            [::]:0                 LISTENING       25280',
  ].join('\r\n');
  assert.deepEqual(parseWindowsListeningPortsForPids(nsSample, new Set(['25280'])), ['51556', '52222']);

  const lsofSample = [
    'Antigravi 101 user 44u IPv4 0x123 0t0 TCP 127.0.0.1:53123 (LISTEN)',
    'Antigravi 101 user 45u IPv6 0x124 0t0 TCP [::1]:53124 (LISTEN)',
  ].join('\n');
  assert.deepEqual(parseLsofListeningPorts(lsofSample), ['53123', '53124']);

  const winPorts = await discoverHostAntigravityCdpPorts({
    platform: 'win32',
    excludePids: new Set(['26768']),
    execFileImpl: async cmd => {
      if (cmd === 'tasklist') return { stdout: tlSample };
      if (cmd === 'netstat') return { stdout: nsSample };
      throw new Error('unexpected cmd ' + cmd);
    },
  });
  assert.deepEqual(winPorts, ['51556', '52222']);

  const macPorts = await discoverHostAntigravityCdpPorts({
    platform: 'darwin',
    execFileImpl: async () => ({ stdout: lsofSample }),
  });
  assert.deepEqual(macPorts, ['53123', '53124']);
});

test('Antigravity v2.40.0 compatibility: official version target, HTTP+HTTPS hub origins, data-selected CSS, model effort tiers & i18n coverage', async () => {
  assert.equal(TESTED_OFFICIAL_VERSION, '2.40.0');
  const injSrc = readFileSync(new URL('./injector.mjs', import.meta.url), 'utf8');
  assert.match(injSrc, /\[data-testid="conversation-row-sidebar"\]\[data-selected="true"\]/);
  assert.match(injSrc, /MODEL_ID_TIER_RE/);
  assert.match(injSrc, /hasExplicitCdpSource/);
  assert.equal(translateUiText('Virtual File Viewer', { isAttr: true }), '虚拟文件查看器');
  assert.equal(translateUiText('Covered by Banked Resets'), '由储备重置额度覆盖');

  // Verify createComposerOriginResolver accepts both v2.40.0 http://127.0.0.1:<httpPort> and legacy https://127.0.0.1:<httpsPort>
  const root = mkdtempSync(join(tmpdir(), 'agy-origin-test-'));
  const srv = http.createServer((req, res) => {
    if (req.url === '/exa.language_server_pb.LanguageServerService/RetrieveUserQuotaSummary' && req.headers['x-codeium-csrf-token'] === 'tok-240') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{}');
      return;
    }
    res.writeHead(403).end();
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  try {
    const httpPort = srv.address().port;
    const httpsPort = httpPort === 65535 ? httpPort - 1 : httpPort + 1;
    mkdirSync(join(root, 'daemon'), { recursive: true });
    writeFileSync(join(root, 'daemon', `hub_${httpPort}.json`), JSON.stringify({
      pid: 12345,
      httpPort,
      httpsPort,
      lsVersion: '2.40.0',
      csrfToken: 'tok-240',
    }), 'utf8');
    const resolveOrigins = createComposerOriginResolver([root], {
      ANTIGRAVITY_LS_ADDRESS: `127.0.0.1:${httpPort}`,
      ANTIGRAVITY_CSRF_TOKEN: 'tok-240',
    });
    const origins = await resolveOrigins();
    assert.deepEqual(origins, [`http://127.0.0.1:${httpPort}`, `https://127.0.0.1:${httpsPort}`]);
  } finally {
    await new Promise(r => srv.close(() => r()));
    rmSync(root, { recursive: true, force: true });
  }
});

test('Issue #14 regression: custom OpenAI API model IDs with "s" are not truncated & template literals preserve regex escapes', () => {
  const script = createSidebarScript();
  assert.doesNotMatch(script, /\.split\(\/\[s,;\]\+\/\)/, 'Emitted script must NOT split custom model IDs on literal "s"');
  const match = script.match(/const manualIds = \(mEl\?\.value \|\| ''\)\.split\((\/[^/]+\/)\)/);
  assert.ok(match, 'Should emit manualIds split regex');
  const splitFn = new Function('val', `return val.split(${match[1]}).map(s => s.trim()).filter(Boolean);`);
  const parsed = splitFn('deepseek-v4.1-flash-1017, claude-sonnet-4; gpt-4o-mini；\nglm-4.5-air');
  assert.deepEqual(parsed, [
    'deepseek-v4.1-flash-1017',
    'claude-sonnet-4',
    'gpt-4o-mini',
    'glm-4.5-air',
  ]);

  // Guardrail: inside createSidebarScript() / createSidebarHtml() template source, backslash escapes before regex tokens
  // like \s, \d, \w, \b must never be written with a single unescaped backslash (which JS eats before sending to browser).
  for (const fname of ['ui_script.mjs', 'ui_html.mjs']) {
    const rawSrc = readFileSync(new URL(`./${fname}`, import.meta.url), 'utf8');
    // Match inside template body where an odd number of backslashes precedes s/S/d/D/w/W inside /.../
    const lines = rawSrc.split('\n');
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      if (!l.includes('.split(/') && !l.includes('.match(/') && !l.includes('.replace(/')) continue;
      const m = /(?:^|[^\\])(\\[sSdDwWbB])/.exec(l);
      if (m && !l.includes('${')) {
        assert.fail(`${fname}:${i + 1} contains single-escaped regex token "${m[1]}" inside template literal: ${l.trim()}`);
      }
    }
  }
  assert.doesNotThrow(() => new Function(script));
});

test('Issue #15 regression: bottom-capsule popovers clamp to chat column / right browser pane, adapt when narrow, and observe pane resize', () => {
  // 1. Wide layout with no right pane: DSH keeps 446px inside chat column
  const wide = computeChatPopoverLayout({
    viewportWidth: 1440,
    viewportHeight: 900,
    anchorRect: { left: 420, top: 820, width: 70, height: 25 },
    inputBoxRect: { left: 280, top: 750, width: 820, height: 110 },
    chatPaneRect: { left: 240, right: 1440, width: 1200, height: 900 },
    rightPaneLefts: [],
    preferredWidth: 446,
    measuredWidth: 446,
    measuredHeight: 420,
    align: 'left-offset',
    pad: 12,
    minWidth: 260,
  });
  assert.equal(wide.isNarrow, false);
  assert.ok(wide.left >= 248 && wide.left + 446 <= wide.safeRight);

  // 2. Narrowed chat column with left sidebar (0..240) + right built-in browser WebContentsView (580..1280):
  //    Chat column itself is 340px wide, so 446px DSH drawer shifts left over the DOM sidebar to avoid right-pane clipping.
  const splitRight = computeChatPopoverLayout({
    viewportWidth: 1280,
    viewportHeight: 800,
    anchorRect: { left: 490, top: 730, width: 72, height: 25 },
    inputBoxRect: { left: 252, top: 660, width: 316, height: 100 },
    chatPaneRect: { left: 240, right: 580, width: 340, height: 800 },
    rightPaneLefts: [580],
    preferredWidth: 446,
    measuredWidth: 446,
    measuredHeight: 400,
    align: 'left-offset',
    pad: 12,
    minWidth: 260,
  });
  assert.equal(splitRight.safeRight, 568);
  assert.ok(splitRight.left >= 12);
  assert.ok(splitRight.left + 446 <= 568, `DSH drawer (${splitRight.left}..${splitRight.left + 446}) must stay left of right browser pane (568)`);

  // 3. Very narrow viewport (sidebar collapsed, chatPaneRect 0..370, browser pane starts at 370):
  //    maxWidth shrinks to <= 346px and enters compact narrow mode without crossing safeRight.
  const ultraNarrow = computeChatPopoverLayout({
    viewportWidth: 1024,
    viewportHeight: 760,
    anchorRect: { left: 280, top: 700, width: 68, height: 25 },
    inputBoxRect: { left: 16, top: 640, width: 338, height: 95 },
    chatPaneRect: { left: 0, right: 370, width: 370, height: 760 },
    rightPaneLefts: [370],
    preferredWidth: 446,
    measuredWidth: 346,
    measuredHeight: 420,
    align: 'left-offset',
    pad: 12,
    minWidth: 260,
  });
  assert.equal(ultraNarrow.isNarrow, true);
  assert.ok(ultraNarrow.maxWidth <= 346);
  assert.ok(ultraNarrow.left >= 12 && ultraNarrow.left + Math.min(346, ultraNarrow.maxWidth) <= 358);

  // 4. Quick Studio (center) and Gemini Model Picker (input-left) also obey safeRight
  const studioLayout = computeChatPopoverLayout({
    viewportWidth: 1280,
    viewportHeight: 800,
    anchorRect: { left: 410, top: 730, width: 120, height: 25 },
    inputBoxRect: { left: 252, top: 660, width: 316, height: 100 },
    chatPaneRect: { left: 240, right: 580, width: 340, height: 800 },
    rightPaneLefts: [580],
    preferredWidth: 342,
    measuredWidth: 342,
    measuredHeight: 480,
    align: 'center',
    pad: 10,
    minWidth: 240,
  });
  assert.ok(studioLayout.left + 342 <= 570);

  const injSrc = readFileSync(new URL('./injector.mjs', import.meta.url), 'utf8');
  assert.match(injSrc, /ResizeObserver/);
  assert.match(injSrc, /repositionOpenPopovers/);
  assert.match(injSrc, /\.dsh-win\[data-narrow\]/);
});

test('Issue #18: official English UI language option (auto / zh-CN / en) persists and covers sidecar + all injected surfaces', () => {
  // 1. Settings default, sanitization & autoChinese resolution matrix
  assert.equal(DEFAULT_SETTINGS.uiLanguage, 'auto');
  assert.equal(sanitizeSettings({ uiLanguage: 'en' }).uiLanguage, 'en');
  assert.equal(sanitizeSettings({ uiLanguage: 'zh-CN' }).uiLanguage, 'zh-CN');
  assert.equal(sanitizeSettings({ uiLanguage: 'invalid' }).uiLanguage, 'auto');
  assert.equal(resolveUiLanguage({ uiLanguage: 'auto', autoChinese: true }), 'zh-CN');
  assert.equal(resolveUiLanguage({ uiLanguage: 'auto', autoChinese: false }), 'en');
  assert.equal(resolveUiLanguage({ uiLanguage: 'en', autoChinese: true }), 'en');
  assert.equal(resolveUiLanguage({ uiLanguage: 'zh-CN', autoChinese: false }), 'zh-CN');

  // 2. Sidecar HTML includes language controls (#hdrLangBtn & #segUiLang) and 100% of visible HTML segments translate cleanly
  const rawHtml = createSidebarHtml();
  assert.match(rawHtml, /id="hdrLangBtn"/);
  assert.match(rawHtml, /id="segUiLang"/);
  assert.match(rawHtml, /data-uilang="en"/);

  const cleanHtml = rawHtml
    .replace(/<style[\s\S]*?<\/style>/gi, '\n')
    .replace(/<script[\s\S]*?<\/script>/gi, '\n')
    .replace(/<(code|pre)\b[^>]*>[\s\S]*?<\/\1>/gi, '\n')
    .replace(/<([a-z0-9]+)\b[^>]*data-i18n-skip="1"[^>]*>[\s\S]*?<\/\1>/gi, '\n');

  const segs = new Set();
  for (const piece of cleanHtml.replace(/<[^>]+>/g, '\n').split('\n')) {
    const t = piece.replace(/\s+/g, ' ').trim();
    if (/[\u3400-\u9fff]/.test(t)) segs.add(t);
  }
  for (const attrRe of [/\btitle="([^"]+)"/g, /\bplaceholder="([^"]+)"/g, /\baria-label="([^"]+)"/g]) {
    let m;
    while ((m = attrRe.exec(cleanHtml))) {
      if (/[\u3400-\u9fff]/.test(m[1])) segs.add(m[1]);
    }
  }
  for (const seg of segs) {
    const out = translatePluginUiText(seg, 'en').replace(/Antigravity \(免 TUN\)(?:\.lnk|\.app|\.desktop)?/g, 'Antigravity (No-TUN)');
    assert.ok(!/[\u3400-\u9fff]/.test(out), `Untranslated Sidecar HTML segment: ${JSON.stringify(seg)} -> ${JSON.stringify(out)}`);
  }

  // 3. Representative strings across all 6 Issue #18 surfaces + bonus surfaces translate cleanly
  const samplePairs = [
    ['外观', 'Appearance'],
    ['快捷美化', 'Beautify'],
    ['用量速览', 'Usage'],
    ['配额重置', 'Quota Reset'],
    ['监控台', 'Monitor'],
    ['Token 与美元监控台', 'Tokens & Cost Monitor'],
    ['正在深度思考推理', 'Deep reasoning in progress'],
    ['读取文件 injector.mjs', 'Reading injector.mjs'],
    ['打开所在文件夹 (Open in Folder)', 'Reveal in Folder'],
    ['用默认程序打开', 'Open with Default App'],
    ['⚡ 立即压缩', '⚡ Compact Now'],
    ['5 小时', '5h'],
    ['周额度', 'Weekly'],
    ['3天4h · 12-16', '3d 4h · 12-16'],
    ['DSH 运行(2)', 'DSH Run (2)'],
  ];
  for (const [zh, en] of samplePairs) {
    assert.equal(translatePluginUiText(zh, 'en'), en);
    assert.equal(translatePluginUiText(zh, 'zh-CN'), zh);
  }

  // 4. Sidecar script & injector bundle compile cleanly and toggling uiLanguage doesn't clobber activePreset
  const script = createSidebarScript();
  assert.doesNotThrow(() => new Function(script));
  const srvSrc = readFileSync(new URL('./server.mjs', import.meta.url), 'utf8');
  assert.match(srvSrc, /APPEARANCE_PRESET_KEYS/);
});

test('GPT-6.3 Astra presets, default-off No-TUN fallback, layered UI, and conflict scanner precision', () => {
  // 1. Codex CLI & OpenAI API presets updated to gpt-6.3-astra
  assert.equal(CODEX_DEFAULT_MODELS[0].id, 'default');
  assert.equal(CODEX_DEFAULT_MODELS[1].id, 'gpt-6.3-astra');
  assert.equal(CODEX_DEFAULT_MODELS[1].name, 'GPT-6.3 Astra');
  assert.equal(CODEX_DEFAULT_MODELS[2].id, 'gpt-6.2-sol');
  assert.equal(CODEX_DEFAULT_MODELS[3].id, 'gpt-6.2-astra');
  const openaiPreset = OPENAI_API_PRESETS.find(p => p.id === 'openai');
  assert.equal(openaiPreset?.sampleModel, 'gpt-6.3-astra');
  const openrouterPreset = OPENAI_API_PRESETS.find(p => p.id === 'openrouter');
  assert.equal(openrouterPreset?.sampleModel, 'openai/gpt-6.3-astra');

  // 2. Sidecar UI is layered cleanly with Settings tab, shortcut-only repair, and collapsed No-TUN drawer
  const html = createSidebarHtml();
  assert.match(html, /data-tab="ui">设置</);
  assert.match(html, /id="btnTabRepairCdpOnly"/);
  assert.match(html, /id="btnTabRepairCdpRestart"/);
  assert.match(html, /<details class="advanced" id="noTunDrawer">/);
  for (const id of ['wpDropzone', 'ctxCached', 'modelUsageList', 'segCapsule', 'cliProxyBox', 'dshStatConvRuns', 'chkImNotifyDone', 'revealDetectCodePaths']) {
    assert.ok(html.includes(`id="${id}"`) || html.includes(`data-setting="${id}"`), `Missing layered control: ${id}`);
  }
  const script = createSidebarScript();
  assert.doesNotThrow(() => new Function(script));
  assert.match(script, /btnTabRepairCdpOnly/);

  // 3. Conflict detector avoids false positives on custom skin plugins & sidecar UI code
  const root = mkdtempSync(join(tmpdir(), 'agy-skin-cf-'));
  try {
    const pluginsDir = join(root, 'plugins');
    mkdirSync(join(pluginsDir, 'custom-skin-plugin', 'sidecars', 'skin'), { recursive: true });
    writeFileSync(join(pluginsDir, 'custom-skin-plugin', 'plugin.json'), JSON.stringify({
      name: 'custom-skin-plugin',
      displayName: 'Custom Skin Plugin',
      version: '1.0.0',
      description: 'My custom Antigravity glass skin',
    }));
    // Sidecar HTML uses theme-dark / theme-light, attachShadow, capsule/Settings mentions — must be ignored
    writeFileSync(join(pluginsDir, 'custom-skin-plugin', 'sidecars', 'skin', 'panel.html'), `
      <html><body class="theme-dark theme-light">
        <script>
          const el = document.createElement('div');
          el.attachShadow({ mode: 'open' });
          document.head.appendChild(document.createElement('style'));
          // 监控台 auto-compact
        </script>
      </body></html>
    `);
    // CDP injector mentions 监控台 / auto-compact only in comments, plus uses generic TreeWalker with Settings comment
    writeFileSync(join(pluginsDir, 'custom-skin-plugin', 'sidecars', 'skin', 'inject.mjs'), `
      const wsUrl = readFileSync('DevToolsActivePort');
      // 监控台 auto-compact TreeWalker Settings New Chat
      /* document.createTreeWalker Conversation */
      const w = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT);
      const settingsPanel = document.querySelector('.settings-panel');
      const css = '.agy-shell { backdrop-filter: blur(18px); }';
    `);

    // Non-CDP helper plugin with local theme switcher CSS
    mkdirSync(join(pluginsDir, 'my-palette-helper', 'sidecars', 'palette'), { recursive: true });
    writeFileSync(join(pluginsDir, 'my-palette-helper', 'plugin.json'), JSON.stringify({
      name: 'my-palette-helper',
      displayName: 'Palette Helper',
      version: '1.0.0',
      description: 'Standalone palette utility',
    }));
    writeFileSync(join(pluginsDir, 'my-palette-helper', 'sidecars', 'palette', 'ui.js'), `
      document.head.appendChild(document.createElement('style'));
      const cls = ['theme-dark', 'theme-light'];
    `);

    const rep = scanPluginConflicts({
      pluginsDir,
      configPath: join(root, 'missing-config.json'),
      skipEnvDllScan: true,
      settings: {
        appearanceEnabled: true,
        autoChinese: true,
        sidebarMonitor: true,
        contextCompactEnabled: true,
        showSidebarMonitor: true,
      },
      liveDomSignals: {
        foreignThemeStyles: [],
        foreignGlobals: ['__mySkin_i18nHelper'],
        foreignWidgets: ['#custom-capsule-preview'],
      },
    });

    const skinPlugin = rep.plugins.find(p => p.id === 'custom-skin-plugin');
    assert.deepEqual(skinPlugin?.detectedCapabilities, ['appearance']);
    assert.equal(skinPlugin?.conflictCount, 1);

    const helperPlugin = rep.plugins.find(p => p.id === 'my-palette-helper');
    assert.equal(helperPlugin?.conflictCount, 0);
    assert.equal(rep.summary.activeConflicts, 1);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('detectCodexCli discovers Codex Desktop App + models_cache.json and merges into catalog', () => {
  const root = mkdtempSync(join(tmpdir(), 'agy-codex-desktop-'));
  try {
    const codexHome = join(root, '.codex');
    mkdirSync(codexHome, { recursive: true });
    writeFileSync(join(codexHome, 'auth.json'), '{"tokens":{}}', 'utf8');
    writeFileSync(join(codexHome, 'models_cache.json'), JSON.stringify({
      models: [
        { slug: 'gpt-6.3-astra', display_name: 'GPT-6.3 Astra', visibility: 'list' },
        { slug: 'gpt-6.2-sol', display_name: 'GPT-6.2 Sol', visibility: 'list' },
        { slug: 'gpt-hidden', display_name: 'Hidden Model', visibility: 'hide' },
      ],
    }), 'utf8');

    const pkgDir = join(root, 'Program Files', 'WindowsApps', 'OpenAI.Codex_26.1209.5187.0_x64__testpkg');
    const desktopExe = join(pkgDir, 'app', 'resources', 'codex.exe');
    if (process.platform === 'win32') {
      mkdirSync(join(pkgDir, 'app', 'resources'), { recursive: true });
      writeFileSync(desktopExe, '', 'utf8');
    }
    const tomlPkg = pkgDir.replace(/\\/g, '\\\\');
    writeFileSync(
      join(codexHome, 'config.toml'),
      `notify = [ "${tomlPkg}\\\\app\\\\resources\\\\cua\\\\codex-computer-use.exe", "turn-ended" ]\n`,
      'utf8',
    );

    const det = detectCodexCli({
      home: root,
      env: { PATH: '', LOCALAPPDATA: join(root, 'LocalApp'), APPDATA: join(root, 'Roaming'), CODEX_HOME: codexHome },
    });
    assert.equal(det.authReadyHint, true);
    assert.deepEqual(det.cachedModels.map(m => m.id), ['gpt-6.3-astra', 'gpt-6.2-sol']);
    if (process.platform === 'win32') {
      assert.equal(det.installed, true);
      assert.equal(det.source, 'desktop-app');
      assert.equal(det.binPath, desktopExe);
    }

    const cat = buildUnifiedModelCatalog(null, { backend: 'codex-cli' }, { codexDetected: { ...det, installed: true } });
    const ids = cat.models.filter(m => m.provider === 'codex-cli').map(m => m.id);
    assert.equal(ids[0], 'default');
    assert.ok(ids.includes('gpt-6.3-astra'));
    assert.ok(ids.includes('gpt-6.2-sol'));
    assert.ok(!ids.includes('gpt-hidden'));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('Issue #19 regression: .asar probes use original-fs/noAsar without locking file handles under Electron', () => {
  // 1. rawFs provides sync primitives and withNoAsar safely sets & restores process.noAsar
  assert.equal(typeof rawFs.existsSync, 'function');
  assert.equal(typeof rawFs.statSync, 'function');
  assert.equal(typeof rawFs.openSync, 'function');
  assert.equal(typeof rawFs.readSync, 'function');
  assert.equal(typeof rawFs.closeSync, 'function');

  const hadPrev = Object.prototype.hasOwnProperty.call(process, 'noAsar');
  const prevNoAsar = process.noAsar;
  try {
    delete process.noAsar;
    assert.equal(withNoAsar(() => process.noAsar), true);
    assert.equal(Object.prototype.hasOwnProperty.call(process, 'noAsar'), false);

    assert.throws(() => withNoAsar(() => {
      assert.equal(process.noAsar, true);
      throw new Error('boom');
    }), /boom/);
    assert.equal(Object.prototype.hasOwnProperty.call(process, 'noAsar'), false);
  } finally {
    if (hadPrev) process.noAsar = prevNoAsar;
    else delete process.noAsar;
  }

  // 2. Build a synthetic .asar containing package.json + DeepSeek DEFAULT_MODELS, parse both & verify immediate rename
  const root = mkdtempSync(join(tmpdir(), 'agy-asar-i19-'));
  try {
    const asarFile = join(root, 'app.asar');
    const pkgBytes = Buffer.from('{"version":"0.3.0-rc.1"}', 'utf8');
    const dshBytes = Buffer.from("const DEFAULT_MODELS = [{ id: 'deepseek-chat', name: 'DeepSeek Chat' }];\n", 'utf8');
    const treeJson = JSON.stringify({
      files: {
        'package.json': { size: pkgBytes.length, offset: '0' },
        dsh: {
          files: {
            node_modules: {
              files: {
                '@deepseek-ai': {
                  files: {
                    'dsh-llm-deepseek': {
                      files: {
                        lib: {
                          files: {
                            'index.js': { size: dshBytes.length, offset: String(pkgBytes.length) },
                          },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    });
    const metaBuf = Buffer.from(treeJson, 'utf8');
    const pad = (4 - (metaBuf.length % 4)) % 4;
    const paddedMeta = Buffer.concat([metaBuf, Buffer.alloc(pad)]);
    const hdr = Buffer.alloc(16);
    hdr.writeUInt32LE(4, 0);
    hdr.writeUInt32LE(paddedMeta.length + 8, 4);
    hdr.writeUInt32LE(paddedMeta.length + 4, 8);
    hdr.writeUInt32LE(metaBuf.length, 12);
    writeFileSync(asarFile, Buffer.concat([hdr, paddedMeta, pkgBytes, dshBytes]));

    assert.equal(readPackageVersionFromAsar(asarFile), '0.3.0-rc.1');
    const models = readNativeDshOfficialModels(asarFile);
    assert.equal(models.length, 1);
    assert.equal(models[0].id, 'deepseek-chat');

    const moved = join(root, 'app.asar.moved');
    renameSync(asarFile, moved);
    assert.equal(existsSync(moved), true);

    // 3. Entrypoints disable Electron virtual ASAR handling at startup
    for (const rel of ['./server.mjs', '../../mcp/dsh_mcp_server.mjs', '../../hooks/ext_subagent_hook.mjs']) {
      const src = readFileSync(new URL(rel, import.meta.url), 'utf8');
      assert.match(src, /disableElectronAsar\(\)/, `${rel} must call disableElectronAsar()`);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('DSH bundle detection & model parsing support unpacked resources/app and app.asar.unpacked layouts', () => {
  const root = mkdtempSync(join(tmpdir(), 'agy-dsh-unpacked-'));
  try {
    const installDir = join(root, 'DeepSeek Harness');
    const resourcesDir = join(installDir, 'resources');
    const exeFile = process.platform === 'win32'
      ? join(installDir, 'DeepSeek Harness.exe')
      : (process.platform === 'darwin'
        ? join(installDir, 'Contents', 'MacOS', 'DeepSeek Harness')
        : join(installDir, 'deepseek-harness'));
    const realResourcesDir = process.platform === 'darwin'
      ? join(installDir, 'Contents', 'Resources')
      : resourcesDir;
    const dshBin = process.platform === 'win32'
      ? join(realResourcesDir, 'runtime', 'cli', 'bin', 'dsh.cmd')
      : join(realResourcesDir, 'runtime', 'cli', 'bin', 'dsh');
    mkdirSync(join(exeFile, '..'), { recursive: true });
    mkdirSync(join(dshBin, '..'), { recursive: true });
    writeFileSync(exeFile, 'stub');
    writeFileSync(dshBin, 'stub');

    const appDir = join(realResourcesDir, 'app');
    const cliJs = join(appDir, 'dsh', 'node_modules', '@deepseek-ai', 'dsh-desktop-host', 'lib', 'cli.js');
    const llmIndex = join(appDir, 'dsh', 'node_modules', '@deepseek-ai', 'dsh-llm-deepseek', 'lib', 'index.js');
    mkdirSync(join(cliJs, '..'), { recursive: true });
    mkdirSync(join(llmIndex, '..'), { recursive: true });
    writeFileSync(cliJs, '// stub cli');
    writeFileSync(llmIndex, "const DEFAULT_MODELS = [{ id: 'deepseek-flash', name: 'DeepSeek-V4.1-Flash' }];\n");

    const detApp = resolveDesktopBundleFromPath(dshBin);
    assert.ok(detApp);
    assert.equal(detApp.mode, 'electron-direct');
    assert.equal(detApp.appAsarPath, appDir);
    assert.equal(detApp.cliJsPath, cliJs);

    const spec = buildDshSpawnSpec({ detected: { ...detApp, installed: true }, permissionMode: 'read-only' });
    assert.equal(spec.env.ELECTRON_RUN_AS_NODE, '1');
    assert.equal(spec.args[0], '--expose-internals');
    assert.equal(spec.args[1], cliJs);

    const nativeModels = readNativeDshOfficialModels(detApp.appAsarPath);
    assert.equal(nativeModels.length, 1);
    assert.equal(nativeModels[0].id, 'deepseek-flash');

    // Also verify resources/app.asar.unpacked fallback takes precedence over resources/app when both exist
    const unpackedDir = join(realResourcesDir, 'app.asar.unpacked');
    const unpackedCli = join(unpackedDir, 'dsh', 'node_modules', '@deepseek-ai', 'dsh-desktop-host', 'lib', 'cli.js');
    mkdirSync(join(unpackedCli, '..'), { recursive: true });
    writeFileSync(unpackedCli, '// stub unpacked cli');
    const detUnpacked = resolveDesktopBundleFromPath(installDir);
    assert.ok(detUnpacked);
    assert.equal(detUnpacked.appAsarPath, unpackedDir);
    assert.equal(detUnpacked.cliJsPath, unpackedCli);

  } finally {
    
    rmSync(root, { recursive: true, force: true });
    
  }
  
});


test('Antigravity executable resolution, launcher stale-exe refresh & Linux desktop override recovery', () => {
  const root = mkdtempSync(join(tmpdir(), 'agy-exe-desktop-fix-'));
  try {
    // 1. resolveAntigravityExecutable: language_server from /proc/<ppid>/exe must be ignored
    const langServer = '/usr/share/antigravity/resources/bin/language_server';
    const ignored = resolveAntigravityExecutable('/usr/bin/node', {
      platform: 'linux',
      env: { PATH: '' },
      home: join(root, 'home'),
      existsImpl: p => p === langServer,
      ppid: 4242,
      readlinkImpl: p => (p === '/proc/4242/exe' ? langServer : ''),
    });
    assert.equal(ignored, '', 'language_server parent exe must not match antigravity');
    const validParent = join(root, 'opt', 'antigravity', 'antigravity');
    const accepted = resolveAntigravityExecutable('/usr/bin/node', {
      platform: 'linux',
      env: { PATH: '' },
      home: join(root, 'home'),
      existsImpl: p => p === validParent,
      ppid: 4242,
      readlinkImpl: p => (p === '/proc/4242/exe' ? validParent : ''),
    });
    assert.equal(accepted, validParent, 'antigravity parent exe should still match');

    // 2. writeLauncherFiles: stale/deleted prevCfg.antigravityExe is refreshed or dropped
    const cfgDir = join(root, 'cfg-launcher');
    const oldExe = join(root, 'old', 'Antigravity.exe');
    const newExe = join(root, 'new', 'Antigravity.exe');
    const missingExe = join(root, 'gone', 'Antigravity.exe');
    mkdirSync(join(root, 'old'), { recursive: true });
    mkdirSync(join(root, 'new'), { recursive: true });
    writeFileSync(oldExe, 'old');
    writeFileSync(newExe, 'new');
    const settings = { noTunEnabled: false, noTunSource: 'auto', noTunProxyUrl: '', noTunNoProxy: DEFAULT_NO_PROXY };
    writeLauncherFiles({ configDir: cfgDir, settings, antigravityExe: oldExe });
    const refreshed = writeLauncherFiles({ configDir: cfgDir, settings, resolveExeImpl: () => newExe });
    assert.equal(refreshed.config.antigravityExe, newExe, 'stale prevCfg.antigravityExe must not pin old install');
    rmSync(oldExe);
    writeLauncherFiles({ configDir: cfgDir, settings, antigravityExe: oldExe });
    const dropped = writeLauncherFiles({ configDir: cfgDir, settings, resolveExeImpl: () => '' });
    assert.equal(dropped.config.antigravityExe, '', 'nonexistent prevCfg fallback must be dropped');
    rmSync(oldExe, { force: true });
    writeLauncherFiles({ configDir: cfgDir, settings, antigravityExe: missingExe });
    const droppedMissing = writeLauncherFiles({ configDir: cfgDir, settings, resolveExeImpl: () => '' });
    assert.equal(droppedMissing.config.antigravityExe, '');

    // 3a. repairLinuxCdpDesktopEntry: broken user override missing Exec target falls back to system .desktop
    const sysApps = join(root, 'sys-apps');
    const sysBinDir = join(root, 'sys-bin');
    mkdirSync(sysApps, { recursive: true });
    mkdirSync(sysBinDir, { recursive: true });
    const sysExe = join(sysBinDir, 'antigravity');
    const userExe = join(root, 'user-bin', 'antigravity');
    const missingUserExe = join(root, 'missing-bin', 'antigravity');
    writeFileSync(sysExe, 'sys');
    const sysDesktopPath = join(sysApps, 'antigravity.desktop');
    writeFileSync(sysDesktopPath, `[Desktop Entry]\nType=Application\nName=Antigravity\nExec=${sysExe} %U\n`, 'utf8');
    const userAppsFallback = join(root, 'user-apps-fallback');
    mkdirSync(userAppsFallback, { recursive: true });
    const brokenUserContent = `[Desktop Entry]\nType=Application\nName=Antigravity\nExec="${missingUserExe}" %U\n`;
    const userDesktopFallback = join(userAppsFallback, 'antigravity.desktop');
    writeFileSync(userDesktopFallback, brokenUserContent, 'utf8');
    const cfgFallback = join(root, 'cfg-fallback');
    const fallbackRes = repairLinuxCdpDesktopEntry({
      configDir: cfgFallback,
      appsDir: userAppsFallback,
      sysAppsDirs: [sysApps],
    });
    assert.equal(fallbackRes.ok, true);
    assert.equal(fallbackRes.overrideMismatch, undefined);
    const fallbackTxt = readFileSync(userDesktopFallback, 'utf8');
    assert.ok(fallbackTxt.includes(`Exec=${sysExe} --remote-debugging-port=0`), 'should recover from system desktop');
    assert.equal(fallbackTxt.includes(missingUserExe), false);
    const backup = JSON.parse(readFileSync(join(cfgFallback, 'proxy-launcher', 'linux_desktop_backup.json'), 'utf8'));
    assert.equal(backup.existedOriginally, true);
    assert.equal(backup.originalContent, brokenUserContent, 'backup must keep original user .desktop content');
    assert.equal(backup.userDesktopFile, userDesktopFallback);

    // 3b. overrideMismatch when existing user/system Exec resolve to different binaries
    const userApps = join(root, 'user-apps-mismatch');
    mkdirSync(userApps, { recursive: true });
    mkdirSync(join(root, 'user-bin'), { recursive: true });
    writeFileSync(userExe, 'user');
    const userDesktop = join(userApps, 'antigravity.desktop');
    writeFileSync(userDesktop, `[Desktop Entry]\nType=Application\nName=Antigravity\nExec="${userExe}" %U\n`, 'utf8');
    const cfgMismatch = join(root, 'cfg-mismatch');
    const mismatchRes = repairLinuxCdpDesktopEntry({
      configDir: cfgMismatch,
      appsDir: userApps,
      sysAppsDirs: [sysApps],
      existsImpl: existsSync,
      realpathImpl: p => (p === userExe ? '/real/user/antigravity' : '/real/sys/antigravity'),
    });
    assert.equal(mismatchRes.ok, true);
    assert.deepEqual(mismatchRes.overrideMismatch, {
      userDesktopFile: userDesktop,
      userExec: userExe,
      systemDesktopFile: sysDesktopPath,
      systemExec: sysExe,
    });
    // Same resolved path via realpathImpl -> no overrideMismatch
    const cfgSame = join(root, 'cfg-same');
    const sameRes = repairLinuxCdpDesktopEntry({
      configDir: cfgSame,
      appsDir: userApps,
      sysAppsDirs: [sysApps],
      existsImpl: existsSync,
      realpathImpl: () => '/real/common/antigravity',
    });
    assert.equal(sameRes.ok, true);
    assert.equal(sameRes.overrideMismatch, undefined);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});


test('External Subagent custom roles: 5 builtin presets incl. image, immutable builtin deletion, <=24 custom cap, sanitizers & role prompt injection', () => {
  // 1. 5 built-in roles including image (生图设计员 🎨) and builtin: true
  assert.equal(DEFAULT_ROLE_PRESETS.length, 5);
  assert.deepEqual(DEFAULT_ROLE_PRESETS.map(r => r.id), ['research', 'coder', 'debugger', 'tester', 'image']);
  const img = DEFAULT_ROLE_PRESETS.find(r => r.id === 'image');
  assert.equal(img.name, '生图设计员');
  assert.equal(img.icon, '🎨');
  assert.equal(img.builtin, true);
  assert.ok(DEFAULT_ROLE_PRESETS.every(r => r.builtin === true));

  // 2. Built-in roles cannot be deleted via sanitizeRolePresets([]), but names/permissions/models/prompts are customizable
  const onlyBuiltin = sanitizeRolePresets([]);
  assert.equal(onlyBuiltin.length, 5);
  assert.equal(onlyBuiltin.find(r => r.id === 'image').name, '生图设计员');
  const customized = sanitizeRolePresets([
    { id: 'image', name: '视觉设计师', permissionMode: 'read-only', modelKey: 'magpie::qoder/fast', prompt: '只生成封面图' },
  ]);
  const custImg = customized.find(r => r.id === 'image');
  assert.equal(custImg.builtin, true);
  assert.equal(custImg.name, '视觉设计师');
  assert.equal(custImg.permissionMode, 'read-only');
  assert.equal(custImg.modelKey, 'magpie::qoder/fast');
  assert.equal(custImg.prompt, '只生成封面图');

  // 3. Custom roles (builtin: false) support add/edit/delete and a <=24 total cap
  const withCustom = sanitizeRolePresets([
    { id: 'sec_auditor', name: '安全审计员', icon: '🛡️', permissionMode: 'read-only', modelKey: 'magpie::qoder/fast', prompt: '关注命令注入' },
  ]);
  const added = withCustom.find(r => r.id === 'sec_auditor');
  assert.equal(added.builtin, false);
  assert.equal(added.name, '安全审计员');
  assert.equal(added.prompt, '关注命令注入');

  const edited = sanitizeRolePresets([
    { id: 'sec_auditor', name: '渗透测试员', permissionMode: 'workspace-write', modelKey: '', prompt: '扫描漏洞' },
  ]);
  const editRow = edited.find(r => r.id === 'sec_auditor');
  assert.equal(editRow.name, '渗透测试员');
  assert.equal(editRow.permissionMode, 'workspace-write');
  assert.equal(editRow.prompt, '扫描漏洞');

  const deleted = sanitizeRolePresets([]);
  assert.equal(deleted.some(r => r.id === 'sec_auditor'), false);

  const many = Array.from({ length: 40 }, (_, i) => ({ id: `custom_${i}`, name: `自定义${i}`, permissionMode: 'read-only' }));
  const capped = sanitizeRolePresets(many);
  assert.ok(capped.length <= 24, `expected <=24 roles, got ${capped.length}`);
  assert.equal(capped.length, 24);

  // 4. sanitizeRoleId & sanitizeRolePrompt reject/sanitize control chars & newlines
  assert.equal(sanitizeRoleId('  My_Role-1.2 '), 'my_role-1.2');
  assert.equal(sanitizeRoleId('bad role!'), '');
  assert.equal(sanitizeRoleId('x'.repeat(49)), '');
  assert.equal(sanitizeRoleId('a\nb'), '');
  assert.equal(sanitizeRolePrompt('line1\r\nline2\t\u0007end'), 'line1 line2 end');
  assert.equal(sanitizeRolePrompt('x'.repeat(700)).length, 600);

  // 5. buildSubagentPrompt injects [Role Profile] on first turn only, omitted on resumed sessions
  const firstTurn = buildSubagentPrompt({
    task: '生成海报',
    roleName: '生图设计员',
    rolePrompt: '专注图片生成',
    isResumedSession: false,
  });
  assert.match(firstTurn, /\[Role\] 生图设计员/);
  assert.match(firstTurn, /\[Role Profile\] 专注图片生成/);
  const resumedTurn = buildSubagentPrompt({
    task: '继续调整尺寸',
    roleName: '生图设计员',
    rolePrompt: '专注图片生成',
    isResumedSession: true,
  });
  assert.equal(resumedTurn, '继续调整尺寸');
  assert.equal(resumedTurn.includes('[Role Profile]'), false);
});

test('External Subagent dynamic roles: MCP schema role_id enum removed, hook lists custom roles & model binding, preset change re-injects; UI consistency', () => {
  const root = mkdtempSync(join(tmpdir(), 'agy-roles-ui-'));
  try {
    // 1. DSH_MCP_TOOLS dsh_run role_id no longer has a hardcoded 4-value enum
    const dshRun = DSH_MCP_TOOLS.find(t => t.name === 'dsh_run');
    assert.ok(dshRun);
    const roleIdProp = dshRun.inputSchema?.properties?.role_id;
    assert.ok(roleIdProp);
    assert.equal(roleIdProp.type, 'string');
    assert.equal(roleIdProp.enum, undefined);
    assert.equal('enum' in roleIdProp, false);

    // 2. buildEnabledSystemInstruction dynamically lists custom roles + model binding guide
    const sys = buildEnabledSystemInstruction({
      rolePresets: [
        ...DEFAULT_ROLE_PRESETS,
        { id: 'sec_auditor', name: '安全审计员', icon: '🛡️', permissionMode: 'read-only', modelKey: 'magpie::qoder/fast', prompt: '扫描注入', builtin: false },
      ],
    });
    assert.match(sys, /sec_auditor\(安全审计员:magpie::qoder\/fast \+专属指令\)/);
    assert.match(sys, /image\(生图设计员 \+专属指令\)/);
    assert.match(sys, /"role_id":"<roleId>"/);
    assert.match(sys, /research\|coder\|debugger\|tester\|image\|sec_auditor/);

    // 3. processExtSubagentHook re-injects when rolePresets change (hook signature changes)
    const statePath = join(root, 'ext-subagent-state.json');
    updateExtSubagentState({ moduleEnabled: true, globalEnabled: true }, statePath);
    const h1 = processExtSubagentHook({ hookEventName: 'PreInvocation', conversationId: 'conv-roles', cwd: root }, { statePath });
    const sys1 = h1.injectSteps?.[0]?.systemMessage?.systemMessage || '';
    assert.match(sys1, /research\(代码调研员/);
    assert.ok(sys1.includes('sec_auditor(') === false);

    // Same signature -> no re-injection
    const h2 = processExtSubagentHook({ hookEventName: 'PreInvocation', conversationId: 'conv-roles', cwd: root }, { statePath });
    assert.equal(h2.injectSteps, undefined);

    // Change rolePresets -> next signature differs -> re-injected with custom role
    updateExtSubagentState({
      rolePresets: [
        ...DEFAULT_ROLE_PRESETS,
        { id: 'writer', name: '文档撰写员', icon: '✍️', permissionMode: 'workspace-write', modelKey: 'magpie::qoder/fast', prompt: '写文档', builtin: false },
      ],
    }, statePath);
    const h3 = processExtSubagentHook({ hookEventName: 'PreInvocation', conversationId: 'conv-roles', cwd: root }, { statePath });
    const sys3 = h3.injectSteps?.[0]?.systemMessage?.systemMessage || '';
    assert.match(sys3, /writer\(文档撰写员:magpie::qoder\/fast \+专属指令\)/);

    // 4. Frontend consistency: sidebar script parses cleanly; UI & injector expose role editor controls
    assert.doesNotThrow(() => new Function(createSidebarScript()));
    const html = createSidebarHtml();
    assert.ok(html.includes('id="btnExtAddRole"'));
    assert.ok(html.includes('id="dshRoleEditor"'));
    assert.ok(html.includes('id="txtExtRolePrompt"'));
    const injectorSrc = readFileSync(new URL('./injector.mjs', import.meta.url), 'utf8');
    assert.ok(injectorSrc.includes('#dshRoleSel'));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('lockImageRole defaults & settings: DEFAULT_SETTINGS/sanitizeExtSubagentState keep false, sanitizeRolePresets keeps image modelKey empty', () => {
  // 1. Settings default is false
  assert.equal(DEFAULT_SETTINGS.extSubagentLockImageRole, false);

  // 2. State sanitizer keeps lockImageRole false by default (and true only when strictly true)
  const stDefault = sanitizeExtSubagentState({});
  assert.equal(stDefault.lockImageRole, false);
  assert.equal(sanitizeExtSubagentState({ lockImageRole: 'yes' }).lockImageRole, false);
  assert.equal(sanitizeExtSubagentState({ lockImageRole: true }).lockImageRole, true);

  // 3. Role preset sanitizer keeps builtin image role modelKey blank (no hardcoded codex default)
  const presets = sanitizeRolePresets([]);
  const imgRole = presets.find(r => r.id === 'image');
  assert.ok(imgRole);
  assert.equal(imgRole.modelKey, '');
  assert.equal(DEFAULT_ROLE_PRESETS.find(r => r.id === 'image').modelKey, '');
  assert.equal(/codex/i.test(JSON.stringify(presets)), false);
});

test('lockImageRole hook injection & signature toggle: false omits lock note, true injects role_id="image" + bound model and flips signature', () => {
  const root = mkdtempSync(join(tmpdir(), 'agy-lock-role-hook-'));
  try {
    const statePath = join(root, 'ext-subagent-state.json');
    // 1. lockImageRole: false -> no Image Generation Lock / image-generator mention
    updateExtSubagentState({ moduleEnabled: true, globalEnabled: true, lockImageRole: false }, statePath);
    const hOff = processExtSubagentHook({ hookEventName: 'PreInvocation', conversationId: 'conv-lock-off', cwd: root }, { statePath });
    const sysOff = hOff.injectSteps?.[0]?.systemMessage?.systemMessage || '';
    assert.ok(sysOff.length > 0);
    assert.equal(sysOff.includes('Image Generation Lock (ACTIVE)'), false);
    assert.equal(sysOff.includes('image-generator'), false);

    // 2. lockImageRole: true with image role bound to codex-cli::gpt-6.3-astra -> injects lock note with role_id="image" & model hint
    const boundPresets = sanitizeRolePresets([
      ...DEFAULT_ROLE_PRESETS,
      { id: 'image', name: '生图设计员', icon: '🎨', permissionMode: 'workspace-write', modelKey: 'codex-cli::gpt-6.3-astra', prompt: '生成图片' },
    ]);
    updateExtSubagentState({ moduleEnabled: true, globalEnabled: true, lockImageRole: true, rolePresets: boundPresets }, statePath);
    const hOn = processExtSubagentHook({ hookEventName: 'PreInvocation', conversationId: 'conv-lock-on', cwd: root }, { statePath });
    const sysOn = hOn.injectSteps?.[0]?.systemMessage?.systemMessage || '';
    const lockLine = sysOn.split('\n').find(l => l.includes('Image Generation Lock (ACTIVE)')) || '';
    assert.ok(lockLine.length > 0);
    assert.ok(lockLine.includes('role_id="image"'));
    assert.ok(lockLine.includes('(codex-cli::gpt-6.3-astra)'));

    // 3. Toggling lockImageRole false -> true flips hook signature and triggers fresh injection on same conversation
    const sigStatePath = join(root, 'ext-subagent-state-sig.json');
    updateExtSubagentState({ moduleEnabled: true, globalEnabled: true, lockImageRole: false, rolePresets: boundPresets }, sigStatePath);
    const s1 = processExtSubagentHook({ hookEventName: 'PreInvocation', conversationId: 'conv-lock-flip', cwd: root }, { statePath: sigStatePath });
    const sys1 = s1.injectSteps?.[0]?.systemMessage?.systemMessage || '';
    assert.equal(sys1.includes('Image Generation Lock (ACTIVE)'), false);

    // Same settings -> no duplicate injection
    const s1b = processExtSubagentHook({ hookEventName: 'PreInvocation', conversationId: 'conv-lock-flip', cwd: root }, { statePath: sigStatePath });
    assert.equal(s1b.injectSteps, undefined);

    // Flip lockImageRole to true -> signature changes -> fresh injection with ACTIVE lock note
    updateExtSubagentState({ lockImageRole: true }, sigStatePath);
    const s2 = processExtSubagentHook({ hookEventName: 'PreInvocation', conversationId: 'conv-lock-flip', cwd: root }, { statePath: sigStatePath });
    const sys2 = s2.injectSteps?.[0]?.systemMessage?.systemMessage || '';
    assert.ok(sys2.includes('Image Generation Lock (ACTIVE)'));
    const lockLine2 = sys2.split('\n').find(l => l.includes('Image Generation Lock (ACTIVE)')) || '';
    assert.ok(lockLine2.includes('(codex-cli::gpt-6.3-astra)'));

    // 4. lockImageRole: true with image role modelKey '' -> still injects ACTIVE lock note without Codex/model hint
    const blankPresets = sanitizeRolePresets([]);
    const blankStatePath = join(root, 'ext-subagent-state-blank.json');
    updateExtSubagentState({ moduleEnabled: true, globalEnabled: true, lockImageRole: true, rolePresets: blankPresets }, blankStatePath);
    const hBlank = processExtSubagentHook({ hookEventName: 'PreInvocation', conversationId: 'conv-lock-blank', cwd: root }, { statePath: blankStatePath });
    const sysBlank = hBlank.injectSteps?.[0]?.systemMessage?.systemMessage || '';
    const blankLockLine = sysBlank.split('\n').find(l => l.includes('Image Generation Lock (ACTIVE)')) || '';
    assert.ok(blankLockLine.length > 0);
    assert.ok(blankLockLine.includes('role_id="image"'));
    assert.equal(/codex/i.test(blankLockLine), false);
    assert.equal(blankLockLine.includes('codex-cli::'), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('lockImageRole model resolution: forces image role bound modelKey when locked & !fromPanel, honors fromPanel override and unlocked explicit free model', () => {
  const catalog = {
    models: [
      { provider: 'workbuddy-global', id: 'deepseek-v4.1-flash', key: 'workbuddy-global::deepseek-v4.1-flash', free: true },
      { provider: 'codex-cli', id: 'gpt-6.3-astra', key: 'codex-cli::gpt-6.3-astra', free: false },
    ],
    freeModels: [],
  };
  const rolePresets = sanitizeRolePresets([
    { id: 'image', name: '生图设计员', icon: '🎨', permissionMode: 'workspace-write', modelKey: 'codex-cli::gpt-6.3-astra', prompt: '生成图片' },
  ]);

  // 1. Locked + !fromPanel + roleId 'image' -> enforces bound image model even when requestedModel tries another model
  const enforced = resolveEffectiveModelTarget({
    state: { ...sanitizeExtSubagentState({}), lockImageRole: true, rolePresets },
    catalog,
    requestedProvider: 'workbuddy-global',
    requestedModel: 'deepseek-v4.1-flash',
    roleId: 'image',
    fromPanel: false,
  });
  assert.equal(enforced.provider, 'codex-cli');
  assert.equal(enforced.model, 'gpt-6.3-astra');
  assert.equal(enforced.enforcedFallback, true);

  // 2. Locked + fromPanel: true -> manual panel override wins over image lock
  const panelOverride = resolveEffectiveModelTarget({
    state: { ...sanitizeExtSubagentState({}), lockImageRole: true, rolePresets },
    catalog,
    requestedProvider: 'workbuddy-global',
    requestedModel: 'deepseek-v4.1-flash',
    roleId: 'image',
    fromPanel: true,
  });
  assert.equal(panelOverride.provider, 'workbuddy-global');
  assert.equal(panelOverride.model, 'deepseek-v4.1-flash');
  assert.equal(panelOverride.enforcedFallback, false);

  // 3. Unlocked + explicit free model -> not enforced to image role binding
  const unlocked = resolveEffectiveModelTarget({
    state: { ...sanitizeExtSubagentState({}), lockImageRole: false, modelRoutingPolicy: 'orchestrator-free', rolePresets },
    catalog,
    requestedProvider: 'workbuddy-global',
    requestedModel: 'deepseek-v4.1-flash',
    roleId: 'image',
    fromPanel: false,
  });
  assert.equal(unlocked.provider, 'workbuddy-global');
  assert.equal(unlocked.model, 'deepseek-v4.1-flash');
  assert.equal(unlocked.enforcedFallback, false);
});

test('imageChannelMode defaults, sanitization & legacy lockImageRole compatibility', () => {
  // 1. Settings defaults
  assert.equal(DEFAULT_SETTINGS.extSubagentImageChannelMode, 'default');
  assert.equal(DEFAULT_SETTINGS.extSubagentLockImageRole, false);
  assert.equal(sanitizeSettings({}).extSubagentImageChannelMode, 'default');
  assert.equal(sanitizeSettings({}).extSubagentLockImageRole, false);
  assert.equal(sanitizeSettings({ extSubagentImageChannelMode: 'gemini-web' }).extSubagentLockImageRole, false);
  assert.equal(sanitizeSettings({ extSubagentImageChannelMode: 'dsh-image' }).extSubagentLockImageRole, true);
  assert.equal(sanitizeSettings({ extSubagentImageChannelMode: 'invalid' }).extSubagentImageChannelMode, 'default');

  // 2. Legacy extSubagentLockImageRole: true auto-migrates to dsh-image; explicit mode wins
  const legacyTrue = sanitizeSettings({ extSubagentLockImageRole: true });
  assert.equal(legacyTrue.extSubagentImageChannelMode, 'dsh-image');
  assert.equal(legacyTrue.extSubagentLockImageRole, true);
  const explicitGemini = sanitizeSettings({ extSubagentLockImageRole: true, extSubagentImageChannelMode: 'gemini-web' });
  assert.equal(explicitGemini.extSubagentImageChannelMode, 'gemini-web');
  assert.equal(explicitGemini.extSubagentLockImageRole, false);
  const invalidWithLegacy = sanitizeSettings({ extSubagentImageChannelMode: 'bogus', extSubagentLockImageRole: true });
  assert.equal(invalidWithLegacy.extSubagentImageChannelMode, 'dsh-image');
  assert.equal(invalidWithLegacy.extSubagentLockImageRole, true);

  // 3. State sanitizer & updateExtSubagentState (including legacy lockImageRole migration)
  const stDef = sanitizeExtSubagentState({});
  assert.equal(stDef.imageChannelMode, 'default');
  assert.equal(stDef.lockImageRole, false);
  const stLegacy = sanitizeExtSubagentState({ lockImageRole: true });
  assert.equal(stLegacy.imageChannelMode, 'dsh-image');
  assert.equal(stLegacy.lockImageRole, true);
  const stExplicit = sanitizeExtSubagentState({ imageChannelMode: 'gemini-web', lockImageRole: true });
  assert.equal(stExplicit.imageChannelMode, 'gemini-web');
  assert.equal(stExplicit.lockImageRole, false);
  const stInvalid = sanitizeExtSubagentState({ imageChannelMode: 'weird' });
  assert.equal(stInvalid.imageChannelMode, 'default');
  assert.equal(stInvalid.lockImageRole, false);

  const root = mkdtempSync(join(tmpdir(), 'agy-img-mode-state-'));
  try {
    const statePath = join(root, 'ext-subagent-state.json');
    updateExtSubagentState({ lockImageRole: true }, statePath);
    const sLegacy = readExtSubagentState(statePath);
    assert.equal(sLegacy.imageChannelMode, 'dsh-image');
    assert.equal(sLegacy.lockImageRole, true);
    updateExtSubagentState({ lockImageRole: false }, statePath);
    const sOff = readExtSubagentState(statePath);
    assert.equal(sOff.imageChannelMode, 'default');
    assert.equal(sOff.lockImageRole, false);
    updateExtSubagentState({ imageChannelMode: 'gemini-web' }, statePath);
    const sGem = readExtSubagentState(statePath);
    assert.equal(sGem.imageChannelMode, 'gemini-web');
    assert.equal(sGem.lockImageRole, false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('gemini-web imageChannelMode hook injection & default <-> dsh-image <-> gemini-web signature toggle', () => {
  const root = mkdtempSync(join(tmpdir(), 'agy-gemini-web-hook-'));
  try {
    const statePath = join(root, 'ext-subagent-state.json');
    const boundPresets = sanitizeRolePresets([
      ...DEFAULT_ROLE_PRESETS,
      { id: 'image', name: '生图设计员', icon: '🎨', permissionMode: 'workspace-write', modelKey: 'codex-cli::gpt-6.3-astra', prompt: '生成图片' },
    ]);
    updateExtSubagentState({ moduleEnabled: true, globalEnabled: true, imageChannelMode: 'gemini-web', rolePresets: boundPresets }, statePath);
    const hGem = processExtSubagentHook({ hookEventName: 'PreInvocation', conversationId: 'conv-img-modes', cwd: root }, { statePath });
    const sysGem = hGem.injectSteps?.[0]?.systemMessage?.systemMessage || '';
    assert.ok(sysGem.includes('Image Generation Lock (GEMINI-WEB ACTIVE)'));
    assert.ok(sysGem.includes('https://gemini.google.com/app'));
    assert.ok(sysGem.includes('browser_sandbox/uploads'));
    assert.ok(sysGem.includes('TypeName="browser"'));
    assert.ok(sysGem.includes('Model="flash"'));
    assert.equal(sysGem.includes('Image Generation Lock (ACTIVE)'), false);

    // Same mode -> no duplicate injection
    const hGemDup = processExtSubagentHook({ hookEventName: 'PreInvocation', conversationId: 'conv-img-modes', cwd: root }, { statePath });
    assert.equal(hGemDup.injectSteps, undefined);

    // Switch gemini-web -> dsh-image -> flips signature & injects ACTIVE lock note
    updateExtSubagentState({ imageChannelMode: 'dsh-image' }, statePath);
    const hDsh = processExtSubagentHook({ hookEventName: 'PreInvocation', conversationId: 'conv-img-modes', cwd: root }, { statePath });
    const sysDsh = hDsh.injectSteps?.[0]?.systemMessage?.systemMessage || '';
    assert.ok(sysDsh.includes('Image Generation Lock (ACTIVE)'));
    assert.ok(sysDsh.includes('role_id="image"'));
    assert.equal(sysDsh.includes('GEMINI-WEB ACTIVE'), false);

    // Switch dsh-image -> default -> flips signature & omits lock notes
    updateExtSubagentState({ imageChannelMode: 'default' }, statePath);
    const hDef = processExtSubagentHook({ hookEventName: 'PreInvocation', conversationId: 'conv-img-modes', cwd: root }, { statePath });
    const sysDef = hDef.injectSteps?.[0]?.systemMessage?.systemMessage || '';
    assert.equal(sysDef.includes('Image Generation Lock'), false);
    assert.equal(sysDef.includes('image-generator'), false);

    // Switch default -> gemini-web again -> flips signature & re-injects GEMINI-WEB SOP
    updateExtSubagentState({ imageChannelMode: 'gemini-web' }, statePath);
    const hBack = processExtSubagentHook({ hookEventName: 'PreInvocation', conversationId: 'conv-img-modes', cwd: root }, { statePath });
    const sysBack = hBack.injectSteps?.[0]?.systemMessage?.systemMessage || '';
    assert.ok(sysBack.includes('Image Generation Lock (GEMINI-WEB ACTIVE)'));
    assert.ok(sysBack.includes('https://gemini.google.com/app'));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('imageChannelMode UI presence: sidebar html/script expose selExtImageChannelMode and script parses cleanly', () => {
  const html = createSidebarHtml();
  assert.ok(html.includes('id="selExtImageChannelMode"'));
  assert.ok(html.includes('value="default"'));
  assert.ok(html.includes('value="dsh-image"'));
  assert.ok(html.includes('value="gemini-web"'));
  const script = createSidebarScript();
  assert.ok(script.includes('selExtImageChannelMode'));
  assert.ok(script.includes('extSubagentImageChannelMode'));
  assert.ok(script.includes('extSubagentLockImageRole'));
  assert.doesNotThrow(() => new Function(script));
});

test('External Subagent anti-amnesia: periodic >=18 steps reminder fires at invocationNum=0 only, quiet at <18 or invocationNum=1', () => {
  const root = mkdtempSync(join(tmpdir(), 'agy-anti-amnesia-periodic-'));
  try {
    const statePath = join(root, 'ext-subagent-state.json');
    const transcriptPath = join(root, 'transcript.jsonl');
    writeFileSync(transcriptPath, `${JSON.stringify({ type: 'assistant', text: EXT_ANCHOR_MARKER })}\n`, 'utf8');
    updateExtSubagentState({ moduleEnabled: true, globalEnabled: true, permissionMode: 'workspace-write', conversations: {} }, statePath);

    // Turn 0: initial injection records lastInjectedStep=5 and transcript size
    const h0 = processExtSubagentHook({
      hookEventName: 'PreInvocation',
      conversationId: 'conv-am-1',
      cwd: root,
      invocationNum: 0,
      initialNumSteps: 5,
      transcriptPath,
    }, { statePath });
    assert.match(h0.injectSteps?.[0]?.systemMessage?.systemMessage || '', /External Subagent ON/);

    // Turn 1: <18 steps, marker present -> quiet
    const h1 = processExtSubagentHook({
      hookEventName: 'PreInvocation',
      conversationId: 'conv-am-1',
      cwd: root,
      invocationNum: 0,
      initialNumSteps: 15,
      transcriptPath,
    }, { statePath });
    assert.deepEqual(h1, {});

    // Turn 2: >=18 steps at invocationNum=0 -> compact REMINDER
    const h2 = processExtSubagentHook({
      hookEventName: 'PreInvocation',
      conversationId: 'conv-am-1',
      cwd: root,
      invocationNum: 0,
      initialNumSteps: 23,
      transcriptPath,
    }, { statePath });
    const rem = h2.injectSteps?.[0]?.systemMessage?.systemMessage || '';
    assert.ok(rem.startsWith(EXT_REMINDER_MARKER));
    assert.match(rem, /dsh_run/);
    assert.match(rem, />=2 files or >=40 lines/);

    // Turn 3: same >=18 delta but invocationNum=1 -> quiet
    const h3 = processExtSubagentHook({
      hookEventName: 'PreInvocation',
      conversationId: 'conv-am-1',
      cwd: root,
      invocationNum: 1,
      initialNumSteps: 45,
      transcriptPath,
    }, { statePath });
    assert.deepEqual(h3, {});

    // Compact reminder content includes image lock & custom directive when configured
    const remImg = buildCompactReminderInstruction({
      imageChannelMode: 'gemini-web',
      customDirective: '先调研后改动\n必须并行',
      permissionMode: 'workspace-write',
    });
    assert.ok(remImg.startsWith(EXT_REMINDER_MARKER));
    assert.match(remImg, /GEMINI-WEB|browser/);
    assert.match(remImg, /先调研后改动 必须并行/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('External Subagent anti-amnesia: /compact CHECKPOINT after marker triggers full HARD BOUNDARY re-injection at invocationNum=0, then quiet', () => {
  const root = mkdtempSync(join(tmpdir(), 'agy-anti-amnesia-compact-'));
  try {
    const statePath = join(root, 'ext-subagent-state.json');
    const transcriptPath = join(root, 'transcript.jsonl');
    writeFileSync(transcriptPath, `${JSON.stringify({ type: 'assistant', text: EXT_ANCHOR_MARKER })}\n`, 'utf8');
    updateExtSubagentState({
      moduleEnabled: true,
      globalEnabled: true,
      permissionMode: 'workspace-write',
      orchestrationMode: 'balanced',
      conversations: {},
    }, statePath);

    // Initial turn
    const h0 = processExtSubagentHook({
      hookEventName: 'PreInvocation',
      conversationId: 'conv-am-2',
      cwd: root,
      invocationNum: 0,
      initialNumSteps: 4,
      transcriptPath,
    }, { statePath });
    const initSys = h0.injectSteps?.[0]?.systemMessage?.systemMessage || '';
    assert.ok(initSys.startsWith(EXT_ANCHOR_MARKER));
    assert.match(initSys, /HARD BOUNDARY/);

    // Steady turn with no CHECKPOINT -> quiet
    const h1 = processExtSubagentHook({
      hookEventName: 'PreInvocation',
      conversationId: 'conv-am-2',
      cwd: root,
      invocationNum: 0,
      initialNumSteps: 6,
      transcriptPath,
    }, { statePath });
    assert.deepEqual(h1, {});

    // Simulate /compact: file grows and appends CHECKPOINT line after anchor marker
    const compactAppend = [
      JSON.stringify({ type: 'user', text: 'long conversation history '.repeat(80) }),
      JSON.stringify({ type: 'CHECKPOINT', summary: 'context compacted' }),
    ].join('\n') + '\n';
    writeFileSync(transcriptPath, readFileSync(transcriptPath, 'utf8') + compactAppend, 'utf8');

    const h2 = processExtSubagentHook({
      hookEventName: 'PreInvocation',
      conversationId: 'conv-am-2',
      cwd: root,
      invocationNum: 0,
      initialNumSteps: 6,
      transcriptPath,
    }, { statePath });
    const fullSys = h2.injectSteps?.[0]?.systemMessage?.systemMessage || '';
    assert.ok(fullSys.startsWith(EXT_ANCHOR_MARKER));
    assert.equal(fullSys.startsWith(EXT_REMINDER_MARKER), false);
    assert.match(fullSys, /HARD BOUNDARY/);

    // Next turn with no new CHECKPOINT -> quiet (updated transcript size persisted)
    const h3 = processExtSubagentHook({
      hookEventName: 'PreInvocation',
      conversationId: 'conv-am-2',
      cwd: root,
      invocationNum: 0,
      initialNumSteps: 7,
      transcriptPath,
    }, { statePath });
    assert.deepEqual(h3, {});
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('External Subagent anti-amnesia: hasCheckpointAfterMarker handles CHECKPOINT line that itself contains anchor marker', () => {
  // CHECKPOINT line itself mentions EXT_ANCHOR_MARKER -> must still return true
  const checkpointWithAnchor = [
    JSON.stringify({ type: 'assistant', text: EXT_ANCHOR_MARKER }),
    JSON.stringify({ type: 'CHECKPOINT', summary: `summary mentioning ${EXT_ANCHOR_MARKER}` }),
  ].join('\n');
  assert.equal(hasCheckpointAfterMarker(checkpointWithAnchor), true);

  // Newer anchor marker after CHECKPOINT -> false
  const anchorAfterCheckpoint = [
    JSON.stringify({ type: 'CHECKPOINT', summary: 'older compact' }),
    JSON.stringify({ type: 'assistant', text: EXT_ANCHOR_MARKER }),
  ].join('\n');
  assert.equal(hasCheckpointAfterMarker(anchorAfterCheckpoint), false);

  // Newer reminder marker after CHECKPOINT -> false
  const reminderAfterCheckpoint = [
    JSON.stringify({ type: 'CHECKPOINT', summary: 'older compact' }),
    JSON.stringify({ type: 'assistant', text: EXT_REMINDER_MARKER }),
  ].join('\n');
  assert.equal(hasCheckpointAfterMarker(reminderAfterCheckpoint), false);

  // Empty or no markers -> false; CHECKPOINT line without any marker -> true (hits CHECKPOINT first)
  assert.equal(hasCheckpointAfterMarker(''), false);
  assert.equal(hasCheckpointAfterMarker(JSON.stringify({ type: 'assistant', text: 'plain history without markers' })), false);
  assert.equal(hasCheckpointAfterMarker(JSON.stringify({ type: 'CHECKPOINT', summary: 'no markers at all' })), true);
});
