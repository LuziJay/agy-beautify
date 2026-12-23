import { spawn, spawnSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { accessSync, chmodSync, closeSync, constants as fsConstants, existsSync, mkdirSync, openSync, readFileSync, readSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { homedir } from 'node:os';
import { basename, delimiter, dirname, join, resolve } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { pathToFileURL } from 'node:url';
import { rawFs, withNoAsar } from './raw_fs.mjs';
import { getConfigDir } from './settings.mjs';
import {
  CODEX_DEFAULT_MODELS,
  OPENAI_API_PRESETS,
  buildCodexSpawnSpec,
  collectAllProviderSecrets,
  createHttpSessionStore,
  deleteApiConnectionKey,
  detectCodexCli,
  discoverOpenAiModels,
  getApiConnectionKey,
  isLocalOrPrivateHost,
  normalizeOpenAiBaseUrl,
  parseCodexJsonLine,
  resolveBackendForProvider,
  runOpenAiAgentLoop,
  sanitizeApiConnections,
  sanitizeConnSlug,
  saveApiConnectionKey,
} from './ext_providers.mjs';

export { CODEX_DEFAULT_MODELS, OPENAI_API_PRESETS, resolveBackendForProvider };

function findInPath(cmd, envPath = process.env.PATH || '') {
  if (!cmd || !envPath) return '';
  for (const dir of String(envPath).split(delimiter)) {
    const cleanDir = dir.trim().replace(/^"|"$/g, '');
    if (!cleanDir) continue;
    const full = join(cleanDir, cmd);
    try {
      accessSync(full, process.platform === 'win32' ? fsConstants.F_OK : fsConstants.X_OK);
      return full;
    } catch {}
  }
  return '';
}

export const EXT_SUBAGENT_BACKENDS = [
  { id: 'deepseek-harness', name: 'DeepSeek Harness CLI (dsh)', shortName: 'DeepSeek CLI', icon: '⚡', ready: true },
  { id: 'codex-cli', name: 'OpenAI Codex CLI (codex)', shortName: 'Codex CLI', icon: '🧬', ready: true },
  { id: 'openai-api', name: '通用 OpenAI 兼容 API (Key)', shortName: 'OpenAI API', icon: '🔌', ready: true },
];

export const MODEL_ROUTING_POLICIES = [
  {
    id: 'orchestrator-free',
    name: '🤖 免费/白名单内主模型自选（推荐）',
    shortName: '免费白名单',
    desc: '允许主模型从 0x 免费模型与你勾选的白名单中按子任务自由编排，严禁越权调用高倍率/付费模型',
  },
  {
    id: 'user-locked',
    name: '🔒 严格锁定我指定的模型',
    shortName: '用户锁定',
    desc: '主模型所有外部子代理派发均强制使用你指定的默认/角色模型，不允许主模型自行更换',
  },
  {
    id: 'orchestrator-any',
    name: '✨ 主模型自由选用桌面全部模型',
    shortName: '全部开放',
    desc: '允许主模型从你 DeepSeek Harness 桌面端已接入的全部模型中按需编排',
  },
];

export const ORCHESTRATION_MODES = [
  {
    id: 'balanced',
    name: '⚖️ 均衡编排（推荐）',
    shortName: '均衡协作',
    desc: '多文件调研、Bug根因排查、长报告撰写、批量编码/单测交给外部子代理；1-3行微改、联网搜索与验收由主模型直接完成',
  },
  {
    id: 'aggressive',
    name: '🚀 极限省 Token',
    shortName: '极限省流',
    desc: '除极简问答外，所有代码检索、分析、文档草拟与编码均优先委托外部子代理，主模型专注拆解规划与最终把关',
  },
  {
    id: 'manual',
    name: '🖐️ 按需辅助',
    shortName: '按需辅助',
    desc: '仅当你明确要求或遇到高消耗大任务时才调用外部子代理，日常保持主模型直出',
  },
];

export const STICKY_SESSION_TTL_MS = 15 * 60_000;
export const STICKY_SESSION_MAX_TOKENS = 48_000;
export const STICKY_SESSION_MAX_TURNS = 8;

export const DEFAULT_ROLE_PRESETS = [
  { id: 'research', name: '代码调研员', icon: '🔍', permissionMode: 'read-only', modelKey: '', prompt: '', builtin: true },
  { id: 'coder', name: '编码实现员', icon: '🛠️', permissionMode: 'workspace-write', modelKey: '', prompt: '', builtin: true },
  { id: 'debugger', name: '排错架构师', icon: '🧠', permissionMode: 'read-only', modelKey: '', prompt: '', builtin: true },
  { id: 'tester', name: '单测审查员', icon: '🧪', permissionMode: 'workspace-write', modelKey: '', prompt: '', builtin: true },
  { id: 'image', name: '生图设计员', icon: '🎨', permissionMode: 'workspace-write', modelKey: '', prompt: '专注于图片生成与视觉素材处理：生成或编辑图片后，务必使用命令将成图 PNG/JPG 复制或保存到任务指定的工作区目标路径，并在摘要中列出最终图片路径与尺寸。', builtin: true },
];

export function sanitizeRoleId(raw) {
  const s = String(raw || '').trim().toLowerCase();
  return /^[a-zA-Z0-9._-]{1,48}$/.test(s) ? s : '';
}

export function sanitizeRolePrompt(raw) {
  return String(raw || '')
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 600);
}

export const DSH_MODEL_PRESETS = [
  { id: 'deepseek-flash', name: 'DeepSeek-V4.1-Flash', desc: 'DeepSeek Harness 官方默认模型（高速 · 1M 上下文）', nativeOfficial: true },
  { id: 'deepseek-v4-pro', name: 'DeepSeek-V4-Pro', desc: 'DeepSeek Harness 官方旗舰编码与深度推理模型', nativeOfficial: true },
  { id: 'deepseek-chat', name: 'DeepSeek Chat', desc: 'DeepSeek 官方 API 兼容旧别名', legacy: true },
  { id: 'deepseek-reasoner', name: 'DeepSeek Reasoner', desc: 'DeepSeek 官方 API 深度推理旧别名', legacy: true },
];

export const DRAFT_OVERRIDE_TTL_MS = 15 * 60_000;

export const PERMISSION_MODES = ['read-only', 'workspace-write', 'danger-full-access'];
const PERMISSION_RANK = { 'read-only': 0, 'workspace-write': 1, 'danger-full-access': 2 };

export const DEFAULT_EXT_SUBAGENT_STATE = {
  version: 2,
  moduleEnabled: false,
  globalEnabled: false,
  sessionOverrides: {},
  pendingDraftOverride: null,
  backend: 'deepseek-harness',
  dshCliPath: '',
  codexCliPath: '',
  apiConnections: [],
  dshAuthMode: 'desktop-models',
  dshProvider: '',
  dshModel: '',
  modelRoutingPolicy: 'orchestrator-free',
  orchestrationMode: 'balanced',
  autoSessionReuse: true,
  imageChannelMode: 'default',
  lockImageRole: false,
  customDirective: '',
  allowedModels: [],
  rolePresets: DEFAULT_ROLE_PRESETS,
  permissionMode: 'read-only',
  timeoutSec: 360,
  maxConcurrent: 2,
  cooldownSec: 2,
  activeConversationId: '',
  activeWorkspacePath: '',
  conversations: {},
  updatedAt: 0,
};

export function getExtSubagentDir(configDir = '') {
  return configDir || getConfigDir();
}

export function getExtSubagentStatePath(configDir = '') {
  return join(getExtSubagentDir(configDir), 'ext-subagent-state.json');
}

export function getExtSubagentBridgePath(configDir = '') {
  return join(getExtSubagentDir(configDir), 'dsh-bridge.json');
}

export function getExtSubagentSecretPath(configDir = '') {
  return join(getExtSubagentDir(configDir), 'dsh-api-key.secret');
}

export function getExtSubagentHistoryPath(configDir = '') {
  return join(getExtSubagentDir(configDir), 'dsh-jobs-history.json');
}

export function sanitizeDshIdentifier(raw, fallback = '') {
  const s = String(raw || '').trim();
  if (/^[a-zA-Z0-9._:/-]{1,96}$/.test(s)) return s;
  return fallback;
}

export function sanitizeDshModel(raw, fallback = 'deepseek-flash') {
  return sanitizeDshIdentifier(raw, fallback);
}

export function sanitizeDshProvider(raw, fallback = '') {
  const s = String(raw || '').trim();
  if (/^[a-zA-Z0-9._-]{1,64}$/.test(s)) return s;
  return fallback;
}

export function makeModelKey(provider, model) {
  const p = sanitizeDshProvider(provider, '');
  const m = sanitizeDshIdentifier(model, '');
  if (!p || !m) return '';
  return `${p}::${m}`;
}

export function splitModelKey(key) {
  const raw = String(key || '').trim();
  const idx = raw.indexOf('::');
  if (idx <= 0) return { provider: '', model: sanitizeDshIdentifier(raw, '') };
  return {
    provider: sanitizeDshProvider(raw.slice(0, idx), ''),
    model: sanitizeDshIdentifier(raw.slice(idx + 2), ''),
  };
}

export function sanitizePermissionMode(raw, fallback = 'read-only') {
  const s = String(raw || '').trim();
  return PERMISSION_MODES.includes(s) ? s : fallback;
}

export function capPermissionMode(requested, ceiling) {
  const ceil = sanitizePermissionMode(ceiling, 'read-only');
  if (!requested) return ceil;
  const req = sanitizePermissionMode(requested, ceil);
  return PERMISSION_RANK[req] <= PERMISSION_RANK[ceil] ? req : ceil;
}

export function sanitizeAuthMode(raw, fallback = 'desktop-models') {
  const s = String(raw || '').trim();
  if (['desktop-models', 'auto', 'deepseek-account', 'deepseek-official'].includes(s)) return s;
  return fallback;
}

export function sanitizeRoutingPolicy(raw, fallback = 'orchestrator-free') {
  const s = String(raw || '').trim();
  if (['user-locked', 'orchestrator-free', 'orchestrator-any'].includes(s)) return s;
  return fallback;
}

export function sanitizeOrchestrationMode(raw, fallback = 'balanced') {
  const s = String(raw || '').trim();
  if (['balanced', 'aggressive', 'manual'].includes(s)) return s;
  return fallback;
}

/**
 * Industry-standard Prompt KV Cache Hit Rate:
 * `cacheReadTokens / (inputTokens + cacheReadTokens + cacheWriteTokens)`
 * Never includes `outputTokens` in the denominator because generated output cannot hit input KV cache.
 */
export function computePromptTokens(usage) {
  const u = usage && typeof usage === 'object' ? usage : {};
  const inputMiss = Math.max(0, Number(u.inputTokens) || 0);
  const cacheRead = Math.max(0, Number(u.cacheReadTokens) || 0);
  const cacheWrite = Math.max(0, Number(u.cacheWriteTokens) || 0);
  return inputMiss + cacheRead + cacheWrite;
}

export function computeCacheHitPct(usage) {
  const u = usage && typeof usage === 'object' ? usage : {};
  const cacheRead = Math.max(0, Number(u.cacheReadTokens) || 0);
  const promptTotal = computePromptTokens(u);
  if (promptTotal <= 0) return 0;
  return Math.min(100, Math.round((cacheRead / promptTotal) * 100));
}

export function makeStickySessionKey(provider, model, permissionMode, roleId = '') {
  const mk = makeModelKey(provider, model) || `${provider || 'default'}::${model || 'default'}`;
  const perm = sanitizePermissionMode(permissionMode, 'read-only');
  const role = sanitizeDshProvider(roleId, '') || 'default';
  return `${mk}|${perm}|${role}`;
}

export const AUTO_FINALIZE_PROMPT = [
  'STOP calling tools immediately. Do NOT read any more files, run any commands, or search further.',
  'Synthesize and output your complete, dense, structured final answer right now based strictly on the files and evidence you have already gathered in this session.',
  'Include exact filenames and line numbers you already verified; note briefly if any minor secondary detail was skipped due to budget.',
].join('\n');

// Antigravity host enforces a hard 180s (3m0s) MCP tool-call timeout; return gracefully at 140s so callers
// can resume via dsh_status(job_id, wait_seconds=60) without ever hitting context deadline exceeded.
export const MCP_SAFE_SYNC_WAIT_MS = 140_000;

export function computeTimeoutPlan(timeoutSec = 360, permissionMode = 'read-only') {
  const sec = Math.max(20, Math.min(900, Math.round(Number(timeoutSec) || 360)));
  const totalMs = sec * 1000;
  const canAutoFinalize = sec >= 60;
  const finalizeReserveMs = canAutoFinalize
    ? Math.min(65_000, Math.max(40_000, Math.round(totalMs * 0.22)))
    : 0;
  const softTimeoutMs = canAutoFinalize ? Math.max(20_000, totalMs - finalizeReserveMs) : totalMs;
  const isReadOnly = sanitizePermissionMode(permissionMode, 'read-only') === 'read-only';
  const maxExplorationSteps = isReadOnly ? 14 : 22;
  return {
    totalMs,
    softTimeoutMs,
    finalizeReserveMs,
    canAutoFinalize,
    maxExplorationSteps,
  };
}

/**
 * Build a prefix-stable, token-efficient prompt when structured orchestration parameters
 * or scope/step execution discipline are requested.
 * Returns the raw task unchanged when no extra structured options or discipline are passed.
 */
export function buildSubagentPrompt({
  task = '',
  roleName = '',
  contextFiles = [],
  acceptanceCriteria = '',
  outputFormat = '',
  maxOutputChars = 0,
  isResumedSession = false,
  enforceDiscipline = false,
  permissionMode = 'read-only',
  maxSteps = 0,
  rolePrompt = '',
} = {}) {
  const cleanTask = String(task || '').trim();
  const cleanRolePrompt = String(rolePrompt || '')
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 600);
  const files = Array.isArray(contextFiles)
    ? contextFiles.map(f => String(f || '').trim()).filter(Boolean).slice(0, 12)
    : [];
  const criteria = String(acceptanceCriteria || '').trim().slice(0, 800);
  const fmt = String(outputFormat || '').trim().toLowerCase();
  const budget = Number.isFinite(Number(maxOutputChars)) && Number(maxOutputChars) >= 200
    ? Math.min(12_000, Math.round(Number(maxOutputChars)))
    : 0;

  const includeDiscipline = Boolean(enforceDiscipline && !isResumedSession);
  const includeRolePrompt = Boolean(cleanRolePrompt && !isResumedSession);
  if (!files.length && !criteria && !fmt && !budget && !includeDiscipline && !includeRolePrompt) {
    return cleanTask;
  }

  const fmtInstructions = {
    concise: 'Output a concise, high-signal summary directly answering the task (no filler).',
    bullets: 'Output structured bullet points with file paths / line numbers or concrete takeaways.',
    table: 'Output a compact Markdown comparison table followed by 2-3 crisp conclusions.',
    json: 'Output valid JSON only (no surrounding markdown prose).',
    patch_plan: 'Output target file paths, exact edit plan, edge cases, and verification command.',
  };

  // Put stable structural contract first, variable task payload last to maximize KV prefix cache hits
  const parts = [];
  if (!isResumedSession && roleName) {
    parts.push(`[Role] ${roleName}`);
  }
  if (includeRolePrompt) {
    parts.push(`[Role Profile] ${cleanRolePrompt}`);
  }
  if (includeDiscipline) {
    const safePerm = sanitizePermissionMode(permissionMode, 'read-only');
    const isReadOnly = safePerm === 'read-only';
    const stepCap = maxSteps > 0 ? Math.round(maxSteps) : (isReadOnly ? 10 : 16);
    const disciplineLines = [
      '[Execution Discipline]',
      '- Stay strictly within the requested target files/scope. NEVER full-read huge unrelated files (such as test suites, UI bundles, or 3,000+ line sibling files); if you need a caller reference, use targeted grep + a narrow line slice only.',
      `- Target <= ${stepCap} tool steps total and avoid redundant re-reads. Keep internal thinking crisp and concise — once the requested facts/code are verified, STOP exploring immediately and output the answer.`,
      '- Anti-False-Positive Guard Check: before claiming ANY bug, security risk, or broken branch, read at least 20 lines BEFORE the target line (and relevant callers) to verify no earlier `if (...) continue/return` or platform guard already prevents the path; state the verified guard check briefly. During security audits, explicitly check shell/command/template interpolation sinks (`bash -c`, `exec`, `eval`, config newline injection).',
    ];
    if (isReadOnly) {
      disciplineLines.push(
        '- Self-Verifying Compact Return: keep final response under ~3,600 chars (dense Markdown tables/bullets, zero filler) so the main orchestrator can use it directly without re-reading files. For every claimed bug, risk, or key branch, cite exact `file:Lstart-Lend` plus a 1-2 line verbatim code quote.',
      );
    } else {
      disciplineLines.push(
        '- Write-Mode Disk-First Rule: create/edit target files DIRECTLY on disk using file tools (and run verification tests when shell execution is permitted). NEVER paste complete file contents back into your final reply — return ONLY a compact (<2,500 chars) summary listing created/edited file paths, key exported symbols, edge cases handled, and exact test pass/fail output.',
      );
    }
    parts.push(disciplineLines.join('\n'));
  }
  if (fmt && fmtInstructions[fmt]) {
    parts.push(`[Output Contract] ${fmtInstructions[fmt]}${budget ? ` Keep response under ${budget} chars.` : ''}`);
  } else if (budget) {
    parts.push(`[Output Budget] Keep response concise and under ${budget} chars.`);
  }
  if (files.length) {
    parts.push(`[Target Files]\n${files.map(f => `- ${f}`).join('\n')}`);
  }
  if (criteria) {
    parts.push(`[Acceptance Criteria]\n${criteria}`);
  }
  parts.push(`[Task]\n${cleanTask}`);
  return parts.join('\n\n');
}

export function sanitizeRolePresets(raw) {
  const byId = new Map();
  for (const def of DEFAULT_ROLE_PRESETS) {
    byId.set(def.id, { id: def.id, name: def.name, icon: def.icon, permissionMode: def.permissionMode, modelKey: def.modelKey, prompt: sanitizeRolePrompt(def.prompt), builtin: true });
  }
  const list = Array.isArray(raw) ? raw.slice(0, 24) : [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const id = sanitizeRoleId(item.id);
    if (!id) continue;
    const base = byId.get(id) || null;
    const promptInput = item.prompt !== undefined ? item.prompt : (base ? base.prompt : '');
    byId.set(id, {
      id,
      name: String(item.name || (base ? base.name : id)).trim().slice(0, 24) || (base ? base.name : id),
      icon: String(item.icon || (base ? base.icon : '🤖')).trim().slice(0, 6) || (base ? base.icon : '🤖'),
      permissionMode: sanitizePermissionMode(item.permissionMode, base ? base.permissionMode : 'read-only'),
      modelKey: item.modelKey ? makeModelKey(splitModelKey(item.modelKey).provider, splitModelKey(item.modelKey).model) : '',
      prompt: sanitizeRolePrompt(promptInput),
      builtin: Boolean(base),
    });
  }
  return [...byId.values()].slice(0, 24);
}

function writeJsonAtomic(filePath, data, mode = 0o644) {
  mkdirSync(dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', { encoding: 'utf8', mode });
  try {
    renameSync(tmp, filePath);
  } catch {
    writeFileSync(filePath, JSON.stringify(data, null, 2) + '\n', { encoding: 'utf8', mode });
    try { unlinkSync(tmp); } catch {}
  }
}

export const IMAGE_CHANNEL_MODES = ['default', 'dsh-image', 'gemini-web'];

export function sanitizeImageChannelMode(rawMode, legacyLock = false) {
  if (IMAGE_CHANNEL_MODES.includes(rawMode)) return rawMode;
  return legacyLock === true ? 'dsh-image' : 'default';
}

export function sanitizeExtSubagentState(raw) {
  const obj = raw && typeof raw === 'object' ? raw : {};
  const overrides = {};
  if (obj.sessionOverrides && typeof obj.sessionOverrides === 'object') {
    const entries = Object.entries(obj.sessionOverrides)
      .filter(([k, v]) => typeof k === 'string' && k.trim().length > 0 && k.length <= 120 && typeof v === 'boolean')
      .slice(-80);
    for (const [k, v] of entries) overrides[k.trim()] = v;
  }
  const conversations = {};
  if (obj.conversations && typeof obj.conversations === 'object') {
    const entries = Object.entries(obj.conversations)
      .filter(([k, v]) => typeof k === 'string' && k.trim().length > 0 && k.length <= 120 && v && typeof v === 'object')
      .sort((a, b) => (Number(b[1]?.lastSeenAt) || 0) - (Number(a[1]?.lastSeenAt) || 0))
      .slice(0, 60);
    for (const [k, v] of entries) {
      const sticky = {};
      if (v.stickySessions && typeof v.stickySessions === 'object') {
        const sEntries = Object.entries(v.stickySessions)
          .filter(([sk, sv]) => typeof sk === 'string' && sk.length <= 160 && sv && typeof sv === 'object' && typeof sv.sessionId === 'string' && sv.sessionId.trim())
          .sort((a, b) => (Number(b[1]?.updatedAt) || 0) - (Number(a[1]?.updatedAt) || 0))
          .slice(0, 12);
        for (const [sk, sv] of sEntries) {
          sticky[sk] = {
            sessionId: sv.sessionId.trim().slice(0, 120),
            updatedAt: Number(sv.updatedAt) || 0,
            totalTokens: Math.max(0, Number(sv.totalTokens) || 0),
            turns: Math.max(1, Number(sv.turns) || 1),
            cwd: typeof sv.cwd === 'string' ? sv.cwd.slice(0, 400) : '',
            modelKey: typeof sv.modelKey === 'string' ? sv.modelKey.slice(0, 140) : '',
            roleId: typeof sv.roleId === 'string' ? sv.roleId.slice(0, 48) : '',
            permissionMode: sanitizePermissionMode(sv.permissionMode, 'read-only'),
          };
        }
      }
      conversations[k.trim()] = {
        cwd: typeof v.cwd === 'string' ? v.cwd.slice(0, 400) : '',
        lastSeenAt: Number(v.lastSeenAt) || 0,
        lastInjectedSignature: typeof v.lastInjectedSignature === 'string' ? v.lastInjectedSignature.slice(0, 320) : '',
        ...(v.lastInjectedStep !== undefined && v.lastInjectedStep !== null && Number.isFinite(Number(v.lastInjectedStep)) ? { lastInjectedStep: Math.max(0, Math.round(Number(v.lastInjectedStep))) } : {}),
        lastTranscriptSize: Math.max(0, Math.round(Number(v.lastTranscriptSize) || 0)),
        lastSessionId: typeof v.lastSessionId === 'string' ? v.lastSessionId.slice(0, 120) : '',
        totalRuns: Math.max(0, Number(v.totalRuns) || 0),
        totalTokens: Math.max(0, Number(v.totalTokens) || 0),
        totalPromptTokens: Math.max(0, Number(v.totalPromptTokens) || 0),
        totalCacheReadTokens: Math.max(0, Number(v.totalCacheReadTokens) || 0),
        lastCacheHitPct: Math.max(0, Math.min(100, Number(v.lastCacheHitPct) || 0)),
        stickySessions: sticky,
      };
    }
  }
  const allowedModels = Array.isArray(obj.allowedModels)
    ? [...new Set(obj.allowedModels.map(x => {
      const { provider, model } = splitModelKey(x);
      return makeModelKey(provider, model);
    }).filter(Boolean))].slice(0, 60)
    : [];
  const clamp = (n, min, max, def) => {
    const v = Number(n);
    return Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : def;
  };
  let pendingDraftOverride = null;
  if (obj.pendingDraftOverride && typeof obj.pendingDraftOverride === 'object' && typeof obj.pendingDraftOverride.enabled === 'boolean') {
    const ts = Number(obj.pendingDraftOverride.updatedAt) || 0;
    if (!ts || Date.now() - ts <= DRAFT_OVERRIDE_TTL_MS) {
      pendingDraftOverride = {
        enabled: obj.pendingDraftOverride.enabled,
        updatedAt: ts || Date.now(),
      };
    }
  }
  const imageChannelMode = sanitizeImageChannelMode(obj.imageChannelMode, obj.lockImageRole === true);
  return {
    version: 2,
    moduleEnabled: Boolean(obj.moduleEnabled),
    globalEnabled: Boolean(obj.globalEnabled),
    sessionOverrides: overrides,
    pendingDraftOverride,
    backend: ['deepseek-harness', 'codex-cli', 'openai-api'].includes(obj.backend)
      ? obj.backend
      : 'deepseek-harness',
    dshCliPath: typeof obj.dshCliPath === 'string' ? obj.dshCliPath.trim().slice(0, 320) : '',
    codexCliPath: typeof obj.codexCliPath === 'string' ? obj.codexCliPath.trim().slice(0, 320) : '',
    apiConnections: sanitizeApiConnections(obj.apiConnections),
    dshAuthMode: sanitizeAuthMode(obj.dshAuthMode, 'desktop-models'),
    dshProvider: sanitizeDshProvider(obj.dshProvider, '') === 'chatgpt-siwc' ? '' : sanitizeDshProvider(obj.dshProvider, ''),
    dshModel: sanitizeDshProvider(obj.dshProvider, '') === 'chatgpt-siwc' ? '' : sanitizeDshIdentifier(obj.dshModel, ''),
    modelRoutingPolicy: sanitizeRoutingPolicy(obj.modelRoutingPolicy, 'orchestrator-free'),
    orchestrationMode: sanitizeOrchestrationMode(obj.orchestrationMode, 'balanced'),
    autoSessionReuse: obj.autoSessionReuse !== false,
    imageChannelMode,
    lockImageRole: imageChannelMode === 'dsh-image',
    customDirective: typeof obj.customDirective === 'string' ? obj.customDirective.trim().slice(0, 400) : '',
    allowedModels,
    rolePresets: sanitizeRolePresets(obj.rolePresets),
    permissionMode: sanitizePermissionMode(obj.permissionMode, 'read-only'),
    timeoutSec: clamp(obj.timeoutSec, 30, 900, 360),
    maxConcurrent: clamp(obj.maxConcurrent, 1, 3, 2),
    cooldownSec: clamp(obj.cooldownSec, 0, 30, 2),
    activeConversationId: typeof obj.activeConversationId === 'string' ? obj.activeConversationId.trim().slice(0, 120) : '',
    activeWorkspacePath: typeof obj.activeWorkspacePath === 'string' ? obj.activeWorkspacePath.trim().slice(0, 400) : '',
    conversations,
    updatedAt: Number(obj.updatedAt) || 0,
  };
}

const LOCK_SLEEP_BUF = typeof SharedArrayBuffer === 'function' ? new Int32Array(new SharedArrayBuffer(4)) : null;

function sleepSyncMs(ms) {
  const wait = Math.max(1, Math.min(200, Math.round(Number(ms) || 8)));
  if (LOCK_SLEEP_BUF) {
    try { Atomics.wait(LOCK_SLEEP_BUF, 0, 0, wait); return; } catch {}
  }
  const end = Date.now() + wait;
  while (Date.now() < end) {}
}

/**
 * Cross-process exclusive lock around state file read-modify-write transactions
 * so Sidecar and Hook child processes never clobber concurrent writes.
 */
export function withStateFileLock(statePath, fn, { timeoutMs = 1500, staleMs = 4500 } = {}) {
  mkdirSync(dirname(statePath), { recursive: true });
  const lockPath = `${statePath}.lock`;
  const deadline = Date.now() + Math.max(100, Number(timeoutMs) || 1500);
  let lockFd = -1;
  while (lockFd < 0) {
    try {
      lockFd = openSync(lockPath, 'wx', 0o600);
      break;
    } catch (err) {
      if (err?.code !== 'EEXIST') break;
      try {
        const st = statSync(lockPath);
        if (Date.now() - st.mtimeMs > staleMs) {
          try { unlinkSync(lockPath); } catch {}
          continue;
        }
      } catch {}
      if (Date.now() >= deadline) break;
      sleepSyncMs(8);
    }
  }
  try {
    return fn();
  } finally {
    if (lockFd >= 0) {
      try { closeSync(lockFd); } catch {}
      try { unlinkSync(lockPath); } catch {}
    }
  }
}

export function readExtSubagentState(statePath = getExtSubagentStatePath()) {
  try {
    if (!existsSync(statePath)) return sanitizeExtSubagentState(DEFAULT_EXT_SUBAGENT_STATE);
    return sanitizeExtSubagentState(JSON.parse(readFileSync(statePath, 'utf8')));
  } catch {
    return sanitizeExtSubagentState(DEFAULT_EXT_SUBAGENT_STATE);
  }
}

export function writeExtSubagentState(next, statePath = getExtSubagentStatePath()) {
  const clean = sanitizeExtSubagentState({ ...next, updatedAt: Date.now() });
  writeJsonAtomic(statePath, clean);
  return clean;
}

export function mutateExtSubagentState(mutator, statePath = getExtSubagentStatePath()) {
  return withStateFileLock(statePath, () => {
    const cur = readExtSubagentState(statePath);
    const next = typeof mutator === 'function' ? mutator(cur) : cur;
    if (!next || next === cur) return cur;
    return writeExtSubagentState(next, statePath);
  });
}

export function updateExtSubagentState(patch, statePath = getExtSubagentStatePath()) {
  const p = patch && typeof patch === 'object' ? patch : {};
  return mutateExtSubagentState(cur => {
    const hasMode = p.imageChannelMode !== undefined;
    const hasLock = typeof p.lockImageRole === 'boolean';
    const curMode = sanitizeImageChannelMode(cur.imageChannelMode, cur.lockImageRole === true);
    const nextMode = hasMode
      ? sanitizeImageChannelMode(p.imageChannelMode, false)
      : (hasLock ? (p.lockImageRole ? 'dsh-image' : 'default') : curMode);
    return {
      ...cur,
      ...p,
      sessionOverrides: p.sessionOverrides ? { ...p.sessionOverrides } : cur.sessionOverrides,
      conversations: p.conversations ? { ...p.conversations } : cur.conversations,
      allowedModels: Array.isArray(p.allowedModels) ? [...p.allowedModels] : cur.allowedModels,
      rolePresets: Array.isArray(p.rolePresets) ? p.rolePresets : cur.rolePresets,
      imageChannelMode: nextMode,
      lockImageRole: nextMode === 'dsh-image',
    };
  }, statePath);
}

export function getFreshDraftOverride(state, now = Date.now()) {
  const d = state?.pendingDraftOverride;
  if (!d || typeof d !== 'object' || typeof d.enabled !== 'boolean') return null;
  const ts = Number(d.updatedAt) || 0;
  if (ts > 0 && now - ts > DRAFT_OVERRIDE_TTL_MS) return null;
  return d.enabled;
}

export function isExtSubagentEffective(state, conversationId = '', { strictConversation = false } = {}) {
  if (!state || !state.moduleEnabled) return false;
  const cid = String(conversationId || '').trim();
  if (cid && state.sessionOverrides && Object.prototype.hasOwnProperty.call(state.sessionOverrides, cid)) {
    return Boolean(state.sessionOverrides[cid]);
  }
  if (strictConversation && !cid) {
    const draft = getFreshDraftOverride(state);
    if (draft !== null) return draft;
  }
  return Boolean(state.globalEnabled);
}

export function getConversationToggleState(state, conversationId = '', { strictConversation = false } = {}) {
  const cid = String(conversationId || '').trim();
  const isDraft = Boolean(strictConversation && !cid);
  const hasOverride = Boolean(cid && state?.sessionOverrides && Object.prototype.hasOwnProperty.call(state.sessionOverrides, cid));
  const draftOverride = isDraft ? getFreshDraftOverride(state) : null;
  const override = isDraft ? draftOverride : (hasOverride ? Boolean(state.sessionOverrides[cid]) : null);
  const effective = isExtSubagentEffective(state, cid, { strictConversation });
  return {
    conversationId: cid,
    isDraft,
    moduleEnabled: Boolean(state?.moduleEnabled),
    globalEnabled: Boolean(state?.globalEnabled),
    override,
    effective,
  };
}

export function setDraftOverride(mode, statePath = getExtSubagentStatePath()) {
  return mutateExtSubagentState(cur => {
    const next = { ...cur };
    if (mode === 'on' || mode === true) {
      next.pendingDraftOverride = { enabled: true, updatedAt: Date.now() };
      if (!cur.moduleEnabled) next.moduleEnabled = true;
    } else if (mode === 'off' || mode === false) {
      next.pendingDraftOverride = { enabled: false, updatedAt: Date.now() };
    } else {
      next.pendingDraftOverride = null;
    }
    return next;
  }, statePath);
}

export function claimDraftOverrideForConversation(conversationId, statePath = getExtSubagentStatePath()) {
  const cid = String(conversationId || '').trim();
  if (!cid) return readExtSubagentState(statePath);
  return mutateExtSubagentState(cur => {
    const draft = getFreshDraftOverride(cur);
    if (draft === null) return cur;
    const hasOverride = Boolean(cur.sessionOverrides && Object.prototype.hasOwnProperty.call(cur.sessionOverrides, cid));
    const hasConvHistory = Boolean(cur.conversations && Object.prototype.hasOwnProperty.call(cur.conversations, cid));
    if (hasOverride || hasConvHistory) return cur;
    const overrides = { ...cur.sessionOverrides, [cid]: draft };
    return {
      ...cur,
      sessionOverrides: overrides,
      pendingDraftOverride: null,
    };
  }, statePath);
}

export function setConversationOverride(conversationId, mode, statePath = getExtSubagentStatePath()) {
  const cid = String(conversationId || '').trim();
  if (!cid) return setDraftOverride(mode, statePath);
  return mutateExtSubagentState(cur => {
    const overrides = { ...cur.sessionOverrides };
    if (mode === 'on' || mode === true) overrides[cid] = true;
    else if (mode === 'off' || mode === false) overrides[cid] = false;
    else delete overrides[cid];
    const next = { ...cur, sessionOverrides: overrides, activeConversationId: cid };
    if ((mode === 'on' || mode === true) && !cur.moduleEnabled) next.moduleEnabled = true;
    return next;
  }, statePath);
}

export function readSavedDshApiKey(configDir = '') {
  const secretPath = getExtSubagentSecretPath(configDir);
  try {
    if (!existsSync(secretPath)) return '';
    return readFileSync(secretPath, 'utf8').trim();
  } catch {
    return '';
  }
}

export function saveDshApiKey(apiKey, configDir = '') {
  const secretPath = getExtSubagentSecretPath(configDir);
  const cleaned = String(apiKey || '').trim();
  if (!cleaned) {
    try { if (existsSync(secretPath)) unlinkSync(secretPath); } catch {}
    return { ok: true, cleared: true, hasSavedApiKey: false, masked: '' };
  }
  mkdirSync(dirname(secretPath), { recursive: true });
  writeFileSync(secretPath, cleaned + '\n', { encoding: 'utf8', mode: 0o600 });
  if (process.platform !== 'win32') {
    try { chmodSync(secretPath, 0o600); } catch {}
  }
  return {
    ok: true,
    cleared: false,
    hasSavedApiKey: true,
    masked: maskSecret(cleaned),
  };
}

export function maskSecret(val) {
  const s = String(val || '').trim();
  if (!s) return '';
  if (s.length <= 8) return '****';
  return `${s.slice(0, 3)}****${s.slice(-4)}`;
}

export function redactSecrets(text, extraSecrets = []) {
  let out = String(text ?? '');
  if (!out) return '';
  for (const sec of extraSecrets) {
    const clean = String(sec || '').trim();
    if (clean.length >= 6) {
      out = out.split(clean).join('****REDACTED****');
    }
  }
  out = out.replace(/\bsk-[A-Za-z0-9_-]{12,}\b/g, 'sk-****REDACTED****');
  out = out.replace(/(Bearer\s+)[A-Za-z0-9._-]{16,}/gi, '$1****REDACTED****');
  return out;
}

/**
 * Split top-level Cordis patch entries (`- id: ...`) from a YAML patch file.
 */
export function splitCordisPatchEntries(yamlText) {
  const lines = String(yamlText || '').split(/\r?\n/);
  const entries = [];
  let cur = null;
  for (const ln of lines) {
    const m = /^- id:\s*([^\s#]+)/.exec(ln);
    if (m) {
      cur = { id: m[1].trim(), lines: [ln] };
      entries.push(cur);
    } else if (cur) {
      cur.lines.push(ln);
    }
  }
  return entries;
}

const nativeAsarModelsCache = new Map();

/**
 * Lightweight read-only extraction of DeepSeek Harness's built-in official `DEFAULT_MODELS`
 * from `<installDir>/resources/app.asar` (`@deepseek-ai/dsh-llm-deepseek/lib/index.js`).
 * Pure Node.js, zero third-party deps, safe fallback to `DSH_MODEL_PRESETS`.
 */
function parseDefaultModelsFromText(text) {
  const blockMatch = /const\s+DEFAULT_MODELS\s*=\s*\[([\s\S]*?)\];/.exec(String(text || ''));
  if (!blockMatch) return [];
  const parsed = [];
  const itemRe = /\{([\s\S]*?)\}/g;
  let m;
  while ((m = itemRe.exec(blockMatch[1]))) {
    const body = m[1];
    const idM = /\bid\s*:\s*["']([^"']+)["']/.exec(body);
    if (!idM) continue;
    const id = sanitizeDshIdentifier(idM[1], '');
    if (!id || parsed.some(x => x.id === id)) continue;
    const nameM = /\bname\s*:\s*["']([^"']+)["']/.exec(body);
    parsed.push({
      id,
      name: (nameM?.[1] || id).trim(),
      nativeOfficial: true,
    });
  }
  return parsed;
}

export function readNativeDshOfficialModels(appAsarPath = '') {
  const fp = String(appAsarPath || '').trim();
  if (!fp) return [];
  return withNoAsar(() => {
    if (!rawFs.existsSync(fp)) return [];
    let fd = -1;
    try {
      const st = rawFs.statSync(fp);
      if (st.isDirectory()) {
        const idxPath = join(fp, 'dsh', 'node_modules', '@deepseek-ai', 'dsh-llm-deepseek', 'lib', 'index.js');
        if (!rawFs.existsSync(idxPath)) return [];
        const idxSt = rawFs.statSync(idxPath);
        const cacheKey = `${idxPath}:${idxSt.size}:${Math.trunc(idxSt.mtimeMs)}`;
        if (nativeAsarModelsCache.has(cacheKey)) return nativeAsarModelsCache.get(cacheKey);
        const parsed = parseDefaultModelsFromText(rawFs.readFileSync(idxPath, 'utf8').slice(0, 12_000));
        nativeAsarModelsCache.set(cacheKey, parsed);
        return parsed;
      }

      const cacheKey = `${fp}:${st.size}:${Math.trunc(st.mtimeMs)}`;
      if (nativeAsarModelsCache.has(cacheKey)) return nativeAsarModelsCache.get(cacheKey);

      fd = rawFs.openSync(fp, 'r');
      const hdr = Buffer.alloc(16);
      if (rawFs.readSync(fd, hdr, 0, 16, 0) < 16) return [];
      const jsonLen = hdr.readUInt32LE(12);
      if (!jsonLen || jsonLen > 32 * 1024 * 1024) return [];
      const headerBuf = Buffer.alloc(jsonLen);
      if (rawFs.readSync(fd, headerBuf, 0, jsonLen, 16) < jsonLen) return [];
      const baseOffset = 8 + hdr.readUInt32LE(4);
      const tree = JSON.parse(headerBuf.toString('utf8'));
      let node = tree;
      for (const seg of ['dsh', 'node_modules', '@deepseek-ai', 'dsh-llm-deepseek', 'lib', 'index.js']) {
        node = node?.files?.[seg];
      }
      if (!node || !node.size) return [];
      const readLen = Math.min(Number(node.size), 12_000);
      const slice = Buffer.alloc(readLen);
      rawFs.readSync(fd, slice, 0, readLen, baseOffset + Number(node.offset));
      const parsed = parseDefaultModelsFromText(slice.toString('utf8'));
      nativeAsarModelsCache.set(cacheKey, parsed);
      return parsed;
    } catch {
      return [];
    } finally {
      if (fd >= 0) {
        try { rawFs.closeSync(fd); } catch {}
      }
    }
  });
}

/**
 * Parse non-secret model catalog from DeepSeek Harness Desktop profile (`~/.dsh/profiles/desktop/cordis.patch.yml`).
 * Never exposes or stores API keys, tokens, cookies, or private URLs.
 */
export function parseDesktopModelCatalog(dshHome = process.env.DSH_HOME || join(homedir(), '.dsh'), { appAsarPath = '' } = {}) {
  const patchPath = join(dshHome, 'profiles', 'desktop', 'cordis.patch.yml');
  const models = [];
  const seen = new Set();
  let desktopDefault = { provider: '', model: '' };
  const pushModel = item => {
    const key = makeModelKey(item.provider, item.id);
    if (!key || seen.has(key)) return null;
    seen.add(key);
    const stored = { ...item, key };
    models.push(stored);
    return stored;
  };

  if (existsSync(patchPath)) {
    try {
      const txt = readFileSync(patchPath, 'utf8');
      const lines = txt.split(/\r?\n/);
      let topId = '';
      let piProvider = '';
      let piDisplay = '';
      let wbRegion = '';
      let curModel = null;

      for (const ln of lines) {
        const topM = /^- id:\s*([^\s#]+)/.exec(ln);
        if (topM) {
          topId = topM[1].trim();
          piProvider = '';
          piDisplay = '';
          wbRegion = '';
          curModel = null;
          continue;
        }
        if (topId === 'agent-default-model') {
          const pm = /^\s+provider:\s*["']?([^"'\s#]+)["']?/.exec(ln);
          if (pm) desktopDefault.provider = sanitizeDshProvider(pm[1], '');
          const mm = /^\s+model:\s*["']?([^"'\s#]+)["']?/.exec(ln);
          if (mm) desktopDefault.model = sanitizeDshIdentifier(mm[1], '');
          continue;
        }
        if (topId === 'llm-pi-ai') {
          const provM = /^      ([A-Za-z0-9_.-]+):\s*$/.exec(ln);
          if (provM) {
            piProvider = sanitizeDshProvider(provM[1], '');
            piDisplay = piProvider;
            curModel = null;
            continue;
          }
          const dispM = /^        displayName:\s*["']?([^"'\r\n]+?)["']?\s*$/.exec(ln);
          if (dispM && piProvider) {
            piDisplay = dispM[1].trim();
            continue;
          }
          const mId = /^          - id:\s*["']?([^"'\s]+)["']?/.exec(ln);
          if (mId && piProvider) {
            const id = sanitizeDshIdentifier(mId[1], '');
            if (id) {
              curModel = pushModel({
                provider: piProvider,
                providerLabel: `${piDisplay} (桌面接入)`,
                id,
                name: id,
                free: /free/i.test(id),
                creditMultiplier: null,
                source: 'llm-pi-ai',
                isPaidOfficial: false,
              });
            } else {
              curModel = null;
            }
            continue;
          }
          if (curModel) {
            const mName = /^            name:\s*["']?([^"'\r\n]+?)["']?\s*$/.exec(ln);
            if (mName) curModel.name = mName[1].trim();
          }
          continue;
        }
        if (topId === 'dsh-connect-workbuddy') {
          if (/^      global:\s*$/.test(ln)) { wbRegion = 'workbuddy-global'; curModel = null; continue; }
          if (/^      cn:\s*$/.test(ln)) { wbRegion = 'workbuddy'; curModel = null; continue; }
          const mId = /^          - id:\s*["']?([^"'\s]+)["']?/.exec(ln);
          if (mId && wbRegion) {
            const id = sanitizeDshIdentifier(mId[1], '');
            if (id) {
              curModel = pushModel({
                provider: wbRegion,
                providerLabel: wbRegion === 'workbuddy' ? 'WorkBuddy (国内)' : 'WorkBuddy (国际)',
                id,
                name: id,
                free: /free/i.test(id),
                creditMultiplier: null,
                source: 'dsh-connect-workbuddy',
                isPaidOfficial: false,
              });
            } else {
              curModel = null;
            }
            continue;
          }
          if (curModel) {
            const mName = /^            name:\s*["']?([^"'\r\n]+?)["']?\s*$/.exec(ln);
            if (mName) curModel.name = mName[1].trim();
            const cm = /^            creditMultiplier:\s*([0-9.]+)/.exec(ln);
            if (cm) {
              const num = Number(cm[1]);
              if (Number.isFinite(num)) {
                curModel.creditMultiplier = num;
                curModel.free = num === 0;
              }
            }
          }
        }
      }
    } catch {}
  }

  // Append official DeepSeek providers at the end (clearly tagged so users never confuse them with free Desktop models).
  // Auto-merge native models discovered from installed DeepSeek Harness (`deepseek-flash`, `deepseek-v4-pro`, etc.)
  // ahead of legacy compatibility aliases (`deepseek-chat`, `deepseek-reasoner`).
  const nativeOfficial = readNativeDshOfficialModels(appAsarPath);
  const officialSpecs = [];
  const pushOfficialSpec = spec => {
    const id = sanitizeDshIdentifier(spec?.id, '');
    if (!id || officialSpecs.some(x => x.id === id)) return;
    officialSpecs.push({
      id,
      name: String(spec?.name || id).trim(),
      legacy: Boolean(spec?.legacy),
    });
  };
  for (const nm of nativeOfficial) pushOfficialSpec(nm);
  for (const pm of DSH_MODEL_PRESETS) pushOfficialSpec(pm);

  for (const spec of officialSpecs) {
    const tagSuffix = spec.legacy ? '旧别名' : '官方';
    pushModel({
      provider: 'deepseek-account',
      providerLabel: 'DeepSeek 官方账号 (按量/账号额度)',
      id: spec.id,
      name: `${spec.name} (${tagSuffix})`,
      free: false,
      creditMultiplier: null,
      source: 'official',
      isPaidOfficial: true,
      isLegacyOfficial: spec.legacy,
    });
  }
  for (const spec of officialSpecs) {
    const tagSuffix = spec.legacy ? 'API Key 旧别名' : 'API Key';
    pushModel({
      provider: 'deepseek-official',
      providerLabel: 'DeepSeek API Key (付费按量)',
      id: spec.id,
      name: `${spec.name} (${tagSuffix})`,
      free: false,
      creditMultiplier: null,
      source: 'official',
      isPaidOfficial: true,
      isLegacyOfficial: spec.legacy,
    });
  }

  // Sort: 0x Free Desktop models first -> low-multiplier Desktop models -> custom llm-pi-ai -> native official -> legacy official
  const rankModel = m => {
    if (m.free && !m.isPaidOfficial) return m.provider === 'workbuddy-global' ? 0 : 1;
    if (!m.isPaidOfficial && m.source === 'llm-pi-ai') return 2;
    if (!m.isPaidOfficial && m.creditMultiplier !== null && m.creditMultiplier <= 0.15) return 3;
    if (!m.isPaidOfficial) return 4;
    if (!m.isLegacyOfficial) return m.id === 'deepseek-flash' ? 8 : 9;
    return 10;
  };
  models.sort((a, b) => {
    const d = rankModel(a) - rankModel(b);
    if (d !== 0) return d;
    if (a.creditMultiplier !== null && b.creditMultiplier !== null && a.creditMultiplier !== b.creditMultiplier) {
      return a.creditMultiplier - b.creditMultiplier;
    }
    return a.name.localeCompare(b.name);
  });

  // Group providers summary
  const providerMap = new Map();
  for (const m of models) {
    if (!providerMap.has(m.provider)) {
      providerMap.set(m.provider, {
        id: m.provider,
        label: m.providerLabel,
        source: m.source,
        isPaidOfficial: m.isPaidOfficial,
        totalCount: 0,
        freeCount: 0,
      });
    }
    const p = providerMap.get(m.provider);
    p.totalCount++;
    if (m.free) p.freeCount++;
  }

  return {
    patchPath,
    hasDesktopPatch: existsSync(patchPath),
    desktopDefault,
    providers: [...providerMap.values()],
    models,
    freeModels: models.filter(m => m.free && !m.isPaidOfficial),
  };
}

/**
 * Merge DeepSeek Harness Desktop catalog with Codex CLI and Generic OpenAI-Compatible APIs
 * into one unified catalog.
 */
export function buildUnifiedModelCatalog(dshCatalog, state = {}, { codexDetected = null } = {}) {
  const base = dshCatalog && typeof dshCatalog === 'object'
    ? dshCatalog
    : { patchPath: '', hasDesktopPatch: false, desktopDefault: { provider: '', model: '' }, providers: [], models: [], freeModels: [] };
  const models = [];
  const seen = new Set();
  const push = item => {
    const key = makeModelKey(item.provider, item.id);
    if (!key || seen.has(key)) return;
    seen.add(key);
    models.push({ ...item, key });
  };

  for (const m of (base.models || [])) {
    push({ ...m, backend: m.backend || 'deepseek-harness' });
  }

  // 1. Official OpenAI Codex CLI models
  const includeCodex = Boolean(
    codexDetected?.installed
    || state.backend === 'codex-cli'
    || state.dshProvider === 'codex-cli',
  );
  if (includeCodex) {
    const codexList = [];
    const defaultItem = CODEX_DEFAULT_MODELS.find(x => x.id === 'default');
    if (defaultItem) codexList.push(defaultItem);
    if (codexDetected?.configuredModel && !codexList.some(x => x.id === codexDetected.configuredModel)) {
      codexList.push({ id: codexDetected.configuredModel, name: `${codexDetected.configuredModel} (Codex 当前默认)` });
    }
    if (Array.isArray(codexDetected?.cachedModels)) {
      for (const cm of codexDetected.cachedModels) {
        if (!codexList.some(x => x.id === cm.id)) codexList.push(cm);
      }
    }
    for (const cm of CODEX_DEFAULT_MODELS) {
      if (!codexList.some(x => x.id === cm.id)) codexList.push(cm);
    }
    for (const cm of codexList) {
      push({
        provider: 'codex-cli',
        providerLabel: '🧬 OpenAI Codex CLI (官方本地客户端)',
        id: cm.id,
        name: cm.name,
        free: false,
        creditMultiplier: null,
        source: 'codex-cli',
        backend: 'codex-cli',
        isPaidOfficial: false,
      });
    }
  }

  // 2. Generic OpenAI-compatible API connections
  for (const conn of (state.apiConnections || [])) {
    if (conn.enabled === false) continue;
    const provId = `api-${conn.id}`;
    let isLocal = false;
    try { isLocal = isLocalOrPrivateHost(new URL(conn.baseUrl).hostname); } catch {}
    const connModels = Array.isArray(conn.models) && conn.models.length > 0 ? conn.models : [];
    for (const cm of connModels) {
      push({
        provider: provId,
        providerLabel: `🔌 ${conn.name}${isLocal ? ' (本地免费)' : ' (OpenAI API)'}`,
        id: cm.id,
        name: cm.name || cm.id,
        free: isLocal,
        creditMultiplier: isLocal ? 0 : null,
        source: 'openai-api',
        backend: 'openai-api',
        isPaidOfficial: false,
        contextTokens: cm.contextTokens || 0,
      });
    }
  }

  const providerMap = new Map();
  for (const m of models) {
    if (!providerMap.has(m.provider)) {
      providerMap.set(m.provider, {
        id: m.provider,
        label: m.providerLabel,
        source: m.source,
        backend: m.backend || 'deepseek-harness',
        isPaidOfficial: Boolean(m.isPaidOfficial),
        totalCount: 0,
        freeCount: 0,
      });
    }
    const p = providerMap.get(m.provider);
    p.totalCount++;
    if (m.free) p.freeCount++;
  }

  return {
    ...base,
    providers: [...providerMap.values()],
    models,
    freeModels: models.filter(m => m.free && !m.isPaidOfficial),
  };
}

export function pickDefaultModelTarget(state, catalog) {
  const list = Array.isArray(catalog?.models) ? catalog.models : [];
  // 1. User's explicit selection in plugin state
  if (state?.dshProvider && state?.dshModel) {
    const exact = list.find(m => m.provider === state.dshProvider && m.id === state.dshModel);
    if (exact) return { provider: exact.provider, model: exact.id, meta: exact };
    return { provider: state.dshProvider, model: state.dshModel, meta: null };
  }
  // 2. Active non-DSH backend explicit defaults
  if (state?.backend === 'codex-cli') {
    const found = list.find(m => m.provider === 'codex-cli');
    return found
      ? { provider: found.provider, model: found.id, meta: found }
      : { provider: 'codex-cli', model: 'default', meta: null };
  }
  if (state?.backend === 'openai-api') {
    const found = list.find(m => m.backend === 'openai-api' || String(m.provider || '').startsWith('api-'));
    return found
      ? { provider: found.provider, model: found.id, meta: found }
      : { provider: 'openai-api', model: '', meta: null };
  }
  // 3. If user specifically selected deepseek-official or deepseek-account authMode
  if (state?.dshAuthMode === 'deepseek-official') {
    return { provider: 'deepseek-official', model: sanitizeDshModel(state.dshModel, 'deepseek-flash'), meta: null };
  }
  if (state?.dshAuthMode === 'deepseek-account') {
    return { provider: 'deepseek-account', model: sanitizeDshModel(state.dshModel, 'deepseek-flash'), meta: null };
  }
  // 4. Auto-prefer verified Desktop 0x FREE model (e.g. workbuddy-global::deepseek-v4.1-flash)
  const freeModels = Array.isArray(catalog?.freeModels) ? catalog.freeModels : list.filter(m => m.free && !m.isPaidOfficial);
  const preferredFree = freeModels.find(m => m.provider === 'workbuddy-global' && /deepseek/i.test(m.id))
    || freeModels.find(m => m.provider === 'workbuddy-global')
    || freeModels[0];
  if (preferredFree) {
    return { provider: preferredFree.provider, model: preferredFree.id, meta: preferredFree };
  }
  // 5. Desktop's own default model (non-paid)
  if (catalog?.desktopDefault?.provider && catalog?.desktopDefault?.model) {
    const found = list.find(m => m.provider === catalog.desktopDefault.provider && m.id === catalog.desktopDefault.model);
    return { provider: catalog.desktopDefault.provider, model: catalog.desktopDefault.model, meta: found || null };
  }
  // 6. Fallback to current native DeepSeek Harness official default
  return { provider: 'deepseek-account', model: 'deepseek-flash', meta: null };
}

export function getEffectiveAllowedModelKeys(state, catalog) {
  const list = Array.isArray(catalog?.models) ? catalog.models : [];
  const def = pickDefaultModelTarget(state, catalog);
  const defKey = makeModelKey(def.provider, def.model);
  const policy = sanitizeRoutingPolicy(state?.modelRoutingPolicy, 'orchestrator-free');
  if (policy === 'user-locked') {
    const roleKeys = (state?.rolePresets || []).map(r => r.modelKey).filter(Boolean);
    return [...new Set([defKey, ...roleKeys].filter(Boolean))];
  }
  if (policy === 'orchestrator-any') {
    return list.map(m => m.key);
  }
  // 'orchestrator-free': user's explicit whitelist + all 0x free desktop models + user's active default model
  const freeKeys = list.filter(m => m.free && !m.isPaidOfficial).map(m => m.key);
  const explicit = Array.isArray(state?.allowedModels) ? state.allowedModels : [];
  const roleKeys = (state?.rolePresets || []).map(r => r.modelKey).filter(Boolean);
  return [...new Set([defKey, ...explicit, ...roleKeys, ...freeKeys].filter(Boolean))];
}

export function resolveEffectiveModelTarget({
  state,
  catalog,
  requestedProvider = '',
  requestedModel = '',
  requestedModelKey = '',
  roleId = '',
  fromPanel = false,
} = {}) {
  const def = pickDefaultModelTarget(state, catalog);
  const list = Array.isArray(catalog?.models) ? catalog.models : [];
  const findMeta = (p, m) => list.find(x => x.provider === p && x.id === m) || null;

  let reqProv = sanitizeDshProvider(requestedProvider, '');
  let reqMod = sanitizeDshIdentifier(requestedModel, '');
  if (requestedModelKey) {
    const sp = splitModelKey(requestedModelKey);
    if (sp.provider) reqProv = sp.provider;
    if (sp.model) reqMod = sp.model;
  }
  // If caller passed only model id without provider, try matching in catalog
  if (!reqProv && reqMod) {
    const matched = list.find(x => x.id === reqMod && !x.isPaidOfficial) || list.find(x => x.id === reqMod);
    if (matched) reqProv = matched.provider;
  }

  // Apply role preset model if roleId matched and caller didn't explicitly pick a model
  const matchedRole = roleId ? (state?.rolePresets || []).find(r => r.id === roleId || r.name === roleId) : null;
  // Enforce locked image role channel before any panel/model override
  if ((state?.imageChannelMode === 'dsh-image' || state?.lockImageRole === true) && !fromPanel && matchedRole?.id === 'image' && matchedRole?.modelKey) {
    const sp = splitModelKey(matchedRole.modelKey);
    if (sp.provider && sp.model) {
      return {
        provider: sp.provider,
        model: sp.model,
        meta: findMeta(sp.provider, sp.model),
        enforcedFallback: Boolean((reqProv || reqMod) && (reqProv !== sp.provider || reqMod !== sp.model)),
        note: `已锁定生图角色「${matchedRole.name}」渠道：${matchedRole.modelKey}`,
      };
    }
  }
  if (!reqProv && !reqMod && matchedRole?.modelKey) {
    const sp = splitModelKey(matchedRole.modelKey);
    if (sp.provider && sp.model) {
      return {
        provider: sp.provider,
        model: sp.model,
        meta: findMeta(sp.provider, sp.model),
        enforcedFallback: false,
        note: `使用角色「${matchedRole.name}」指定模型`,
      };
    }
  }

  // User manual orchestration from panel always wins
  if (fromPanel) {
    const p = reqProv || def.provider;
    const m = reqMod || def.model;
    return { provider: p, model: m, meta: findMeta(p, m), enforcedFallback: false, note: '' };
  }

  // Main model orchestration policy enforcement
  const policy = sanitizeRoutingPolicy(state?.modelRoutingPolicy, 'orchestrator-free');
  if (policy === 'user-locked' || (!reqProv && !reqMod)) {
    const fallbackNote = (reqProv || reqMod) && (reqProv !== def.provider || reqMod !== def.model)
      ? `策略已锁定用户模型，已强制使用 ${def.provider}::${def.model}`
      : '';
    return { provider: def.provider, model: def.model, meta: def.meta || findMeta(def.provider, def.model), enforcedFallback: Boolean(fallbackNote), note: fallbackNote };
  }

  const reqKey = makeModelKey(reqProv || def.provider, reqMod || def.model);
  if (policy === 'orchestrator-any') {
    const p = reqProv || def.provider;
    const m = reqMod || def.model;
    return { provider: p, model: m, meta: findMeta(p, m), enforcedFallback: false, note: '' };
  }

  // orchestrator-free: verify against effective whitelist
  const allowed = new Set(getEffectiveAllowedModelKeys(state, catalog));
  if (allowed.has(reqKey)) {
    const p = reqProv || def.provider;
    const m = reqMod || def.model;
    return { provider: p, model: m, meta: findMeta(p, m), enforcedFallback: false, note: '' };
  }

  return {
    provider: def.provider,
    model: def.model,
    meta: def.meta || findMeta(def.provider, def.model),
    enforcedFallback: true,
    note: `请求的模型 ${reqKey} 不在免费/白名单中，已安全回退至 ${def.provider}::${def.model}`,
  };
}

export function resolveDesktopBundleFromPath(candidatePath) {
  if (!candidatePath) return null;
  let cur = resolve(String(candidatePath).trim().replace(/^["']|["']$/g, ''));
  if (!existsSync(cur)) return null;

  for (let i = 0; i < 6; i++) {
    const isWin = process.platform === 'win32';
    const isMac = process.platform === 'darwin';
    const resourcesDir = isMac && cur.endsWith('.app')
      ? join(cur, 'Contents', 'Resources')
      : join(cur, 'resources');
    const exePath = isWin
      ? join(cur, 'DeepSeek Harness.exe')
      : isMac
        ? join(cur, 'Contents', 'MacOS', 'DeepSeek Harness')
        : [join(cur, 'deepseek-harness'), join(cur, 'DeepSeek Harness')].find(p => existsSync(p)) || '';
    const dshCmdPath = isWin
      ? join(resourcesDir, 'runtime', 'cli', 'bin', 'dsh.cmd')
      : join(resourcesDir, 'runtime', 'cli', 'bin', 'dsh');
    const cliRel = ['dsh', 'node_modules', '@deepseek-ai', 'dsh-desktop-host', 'lib', 'cli.js'];
    const appAsarPath = join(resourcesDir, 'app.asar');
    const appUnpackedPath = join(resourcesDir, 'app.asar.unpacked');
    const appDirPath = join(resourcesDir, 'app');
    let resolvedAppRoot = '';
    if (withNoAsar(() => rawFs.existsSync(appAsarPath))) {
      resolvedAppRoot = appAsarPath;
    } else if (existsSync(join(appUnpackedPath, ...cliRel))) {
      resolvedAppRoot = appUnpackedPath;
    } else if (existsSync(join(appDirPath, ...cliRel))) {
      resolvedAppRoot = appDirPath;
    }
    const cliJsPath = resolvedAppRoot ? join(resolvedAppRoot, ...cliRel) : '';
    if (exePath && existsSync(exePath) && resolvedAppRoot && cliJsPath && existsSync(dshCmdPath)) {
      let version = '';
      try {
        const verFile = join(cur, 'version');
        if (existsSync(verFile)) version = readFileSync(verFile, 'utf8').trim().slice(0, 32);
      } catch {}
      return {
        mode: 'electron-direct',
        installDir: cur,
        exePath,
        appAsarPath: resolvedAppRoot,
        cliJsPath,
        dshCmdPath,
        displayPath: dshCmdPath,
        desktopVersion: version,
      };
    }
    const parent = dirname(cur);
    if (!parent || parent === cur) break;
    cur = parent;
  }
  return null;
}

function probeWindowsDeepSeekPaths() {
  if (process.platform !== 'win32') return [];
  const found = [];
  const push = p => {
    const clean = String(p || '').trim();
    if (clean && !found.includes(clean)) found.push(clean);
  };
  try {
    const r = spawnSync('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-Command',
      "$ErrorActionPreference='SilentlyContinue'; " +
      "Get-Process | Where-Object { $_.ProcessName -match 'DeepSeek|dsh' -and $_.Path } | Select-Object -ExpandProperty Path -Unique; " +
      "$ws = New-Object -ComObject WScript.Shell; " +
      "foreach ($lnk in @(\"$env:USERPROFILE\\Desktop\\DeepSeek Harness.lnk\", \"$env:APPDATA\\Microsoft\\Windows\\Start Menu\\Programs\\DeepSeek Harness.lnk\", \"$env:APPDATA\\Microsoft\\Windows\\Start Menu\\Programs\\DeepSeek Harness\\DeepSeek Harness.lnk\")) { " +
      "  if (Test-Path $lnk) { try { $t = $ws.CreateShortcut($lnk).TargetPath; if ($t) { Write-Output $t } } catch {} } " +
      "}",
    ], { encoding: 'utf8', timeout: 3500, windowsHide: true });
    if (r.stdout) {
      for (const line of r.stdout.split(/\r?\n/)) push(line);
    }
  } catch {}
  const localApp = process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local');
  const progFiles = process.env.ProgramFiles || 'C:\\Program Files';
  push(join(localApp, 'Programs', 'DeepSeek Harness', 'resources', 'runtime', 'cli', 'bin', 'dsh.cmd'));
  push(join(localApp, 'Programs', '@deepseek-ai', 'dsh-desktop', 'resources', 'runtime', 'cli', 'bin', 'dsh.cmd'));
  push(join(progFiles, 'DeepSeek Harness', 'resources', 'runtime', 'cli', 'bin', 'dsh.cmd'));
  for (const drive of ['C:', 'D:', 'E:', 'F:']) {
    push(`${drive}\\dsh\\resources\\runtime\\cli\\bin\\dsh.cmd`);
    push(`${drive}\\DeepSeek Harness\\resources\\runtime\\cli\\bin\\dsh.cmd`);
    push(`${drive}\\Program Files\\DeepSeek Harness\\resources\\runtime\\cli\\bin\\dsh.cmd`);
  }
  return found;
}

function probePosixDeepSeekPaths() {
  const found = [];
  const push = p => { if (p && !found.includes(p)) found.push(p); };
  const home = homedir();
  if (process.platform === 'darwin') {
    push('/Applications/DeepSeek Harness.app');
    push(join(home, 'Applications', 'DeepSeek Harness.app'));
    push('/usr/local/bin/dsh');
    push('/opt/homebrew/bin/dsh');
  } else {
    push('/opt/DeepSeek Harness');
    push('/opt/dsh');
    push(join(home, '.local', 'bin', 'dsh'));
    push('/usr/local/bin/dsh');
    push('/usr/bin/dsh');
  }
  return found;
}

export function detectDeepSeekHarness({ customPath = '', configDir = '', home = homedir() } = {}) {
  const dshHome = process.env.DSH_HOME || join(home, '.dsh');
  const dshHomeExists = existsSync(dshHome);
  const credentialsFile = join(dshHome, '.credentials.yaml');
  const hasCredentialsFile = existsSync(credentialsFile);
  const hasDesktopProfile = existsSync(join(dshHome, 'profiles', 'desktop'));
  const hasEnvApiKey = Boolean(String(process.env.DEEPSEEK_API_KEY || '').trim());
  const savedKey = readSavedDshApiKey(configDir);
  const hasSavedApiKey = Boolean(savedKey);

  let hasDshStoredApiKey = false;
  if (hasCredentialsFile) {
    try {
      const text = readFileSync(credentialsFile, 'utf8');
      hasDshStoredApiKey = /^\s+DEEPSEEK_API_KEY\s*:/m.test(text);
    } catch {}
  }

  const candidates = [];
  const pushCand = (p, source) => {
    const clean = String(p || '').trim();
    if (clean && !candidates.some(c => c.path === clean)) {
      candidates.push({ path: clean, source });
    }
  };

  if (customPath) pushCand(customPath, 'custom');
  for (const name of (process.platform === 'win32' ? ['dsh.cmd', 'dsh.exe', 'dsh'] : ['dsh'])) {
    const inPath = findInPath(name);
    if (inPath) pushCand(inPath, 'path');
  }
  if (process.platform === 'win32') {
    for (const p of probeWindowsDeepSeekPaths()) pushCand(p, 'desktop-auto');
  } else {
    for (const p of probePosixDeepSeekPaths()) pushCand(p, 'desktop-auto');
  }

  let resolved = null;
  let source = 'none';
  for (const cand of candidates) {
    if (!existsSync(cand.path)) continue;
    const bundle = resolveDesktopBundleFromPath(cand.path);
    if (bundle) {
      resolved = bundle;
      source = cand.source;
      break;
    }
    resolved = {
      mode: 'cli-binary',
      binPath: resolve(cand.path),
      displayPath: resolve(cand.path),
      installDir: dirname(resolve(cand.path)),
      exePath: '',
      cliJsPath: '',
      dshCmdPath: resolve(cand.path),
      desktopVersion: '',
    };
    source = cand.source;
    break;
  }

  const catalog = parseDesktopModelCatalog(dshHome, { appAsarPath: resolved?.appAsarPath || '' });
  const hasDesktopModels = catalog.models.some(m => !m.isPaidOfficial);
  const hasAccountHint = Boolean(hasCredentialsFile && (hasDesktopProfile || resolved?.mode === 'electron-direct'));

  return {
    installed: Boolean(resolved),
    source,
    mode: resolved?.mode || 'missing',
    displayPath: resolved?.displayPath || '',
    installDir: resolved?.installDir || '',
    exePath: resolved?.exePath || '',
    appAsarPath: resolved?.appAsarPath || '',
    cliJsPath: resolved?.cliJsPath || '',
    binPath: resolved?.binPath || resolved?.dshCmdPath || '',
    desktopVersion: resolved?.desktopVersion || '',
    dshHome,
    dshHomeExists,
    hasCredentialsFile,
    hasDesktopProfile,
    hasDesktopModels,
    desktopModelCount: catalog.models.filter(m => !m.isPaidOfficial).length,
    desktopFreeModelCount: catalog.freeModels.length,
    hasAccountHint,
    hasEnvApiKey,
    hasSavedApiKey,
    savedApiKeyMasked: hasSavedApiKey ? maskSecret(savedKey) : '',
    hasDshStoredApiKey,
    recommendedAuthMode: hasDesktopModels ? 'desktop-models' : (hasAccountHint ? 'deepseek-account' : 'deepseek-official'),
    authReadyHint: Boolean(hasDesktopModels || hasAccountHint || hasSavedApiKey || hasEnvApiKey || hasDshStoredApiKey),
  };
}

/**
 * Build dynamic LF-only Cordis patch overlay YAML for `dsh --profile headless --patch <file>`.
 * Supports:
 * - WorkBuddy CN (`workbuddy`) & Global (`workbuddy-global`) from Desktop's `dsh-connect-workbuddy`
 * - Desktop `llm-pi-ai` custom providers (e.g. `magpie`, local gateways, OpenAI-compatible providers)
 * - Desktop `dsh-connect-qoder` plugin
 * - Official `deepseek-account` & `deepseek-official`
 */
export function buildDshOverlayYaml({
  provider = '',
  authMode = 'desktop-models',
  model = 'deepseek-flash',
  hasAccountHint = true,
  dshHome = process.env.DSH_HOME || join(homedir(), '.dsh'),
  platform = process.platform,
} = {}) {
  const safeModel = sanitizeDshIdentifier(model, 'deepseek-flash');
  const effProvider = sanitizeDshProvider(provider, '')
    || (authMode === 'deepseek-official' ? 'deepseek-official' : (hasAccountHint ? 'deepseek-account' : 'deepseek-official'));

  const lines = [
    '- id: authorization',
    '  disabled: false',
    '- id: credentials',
    '  disabled: false',
  ];

  const desktopPatchPath = join(dshHome, 'profiles', 'desktop', 'cordis.patch.yml');
  const desktopEntries = existsSync(desktopPatchPath)
    ? splitCordisPatchEntries(readFileSync(desktopPatchPath, 'utf8'))
    : [];

  if (effProvider === 'deepseek-account') {
    const deskPlat = platform === 'win32' ? 'win32' : platform === 'darwin' ? 'darwin' : 'null';
    lines.push(
      '- id: deepseek-account',
      '  disabled: false',
      '  config:',
      `    desktopPlatform: ${deskPlat}`,
    );
  } else if (effProvider === 'workbuddy' || effProvider === 'workbuddy-global') {
    const wbEntry = desktopEntries.find(e => e.id === 'dsh-connect-workbuddy');
    const wbIndexPath = join(dshHome, 'profiles', 'desktop', 'node_modules', 'dsh-connect-workbuddy', 'lib', 'index.js');
    if (wbEntry && existsSync(wbIndexPath)) {
      const wbUrl = pathToFileURL(wbIndexPath).href;
      const wbLines = wbEntry.lines.map(ln =>
        /^  name:\s*["']?dsh-connect-workbuddy["']?\s*$/.test(ln) ? `  name: "${wbUrl}"` : ln,
      );
      lines.push('- insert:');
      for (const ln of wbLines) lines.push('    ' + ln);
    }
  } else if (effProvider !== 'deepseek-official') {
    // Check if provider lives under desktop's `llm-pi-ai` block (e.g. magpie / custom OpenAI gateways)
    const piEntry = desktopEntries.find(e => e.id === 'llm-pi-ai');
    if (piEntry && piEntry.lines.some(ln => new RegExp(`^      ${effProvider.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}:\\s*$`).test(ln))) {
      lines.push(...piEntry.lines);
    }
    // Or check if provider is a standalone connector plugin in desktop/node_modules (e.g. dsh-connect-qoder)
    if (effProvider === 'qoder' || effProvider === 'dsh-connect-qoder') {
      const qEntry = desktopEntries.find(e => e.id === 'dsh-connect-qoder');
      const qIndexPath = join(dshHome, 'profiles', 'desktop', 'node_modules', '@dmh2002', 'dsh-connect-qoder', 'lib', 'index.js');
      if (qEntry && existsSync(qIndexPath)) {
        const qUrl = pathToFileURL(qIndexPath).href;
        const qLines = qEntry.lines.map(ln =>
          /^  name:\s*["']?@dmh2002\/dsh-connect-qoder["']?\s*$/.test(ln) ? `  name: "${qUrl}"` : ln,
        );
        lines.push('- insert:');
        for (const ln of qLines) lines.push('    ' + ln);
      }
    }
  }

  lines.push(
    '- id: agent-default-model',
    '  config:',
    `    provider: ${effProvider}`,
    `    model: ${safeModel}`,
  );
  return lines.join('\n') + '\n';
}

export function ensureDshOverlayFile(configDir, opts) {
  const dir = getExtSubagentDir(configDir);
  mkdirSync(dir, { recursive: true });
  const filePath = join(dir, 'dsh-headless-overlay.yml');
  const content = buildDshOverlayYaml(opts);
  writeFileSync(filePath, content, 'utf8');
  return filePath;
}

export function buildProviderProxyEnv(provider, baseEnv = process.env, fallbackProxyUrl = '') {
  const env = { ...baseEnv };
  // Always ensure loopback addresses bypass HTTP_PROXY so local gateways (e.g. magpie:3425) never stall
  const existingNoProxy = String(env.NO_PROXY || env.no_proxy || '').trim();
  const parts = existingNoProxy ? existingNoProxy.split(',').map(s => s.trim()).filter(Boolean) : [];
  for (const host of ['127.0.0.1', 'localhost', '::1']) {
    if (!parts.includes(host)) parts.unshift(host);
  }
  const mergedNoProxy = parts.join(',');
  env.NO_PROXY = mergedNoProxy;
  env.no_proxy = mergedNoProxy;

  // Domestic CN endpoints (like WorkBuddy CN) should connect directly rather than routing through Antigravity's foreign proxy
  if (provider === 'workbuddy') {
    delete env.HTTP_PROXY;
    delete env.HTTPS_PROXY;
    delete env.http_proxy;
    delete env.https_proxy;
    delete env.ALL_PROXY;
    delete env.all_proxy;
    delete env.NODE_USE_ENV_PROXY;
  } else if (provider === 'codex-cli' && fallbackProxyUrl && !env.HTTPS_PROXY && !env.https_proxy && !env.HTTP_PROXY && !env.http_proxy) {
    // Forward No-TUN / Sidecar live proxy to official Codex CLI when shell env does not already specify one
    env.HTTP_PROXY = fallbackProxyUrl;
    env.HTTPS_PROXY = fallbackProxyUrl;
    env.http_proxy = fallbackProxyUrl;
    env.https_proxy = fallbackProxyUrl;
  }
  return env;
}

export function buildDshSpawnSpec({ detected, overlayPath, permissionMode = 'read-only', sessionId = '', extraDirs = [], envOverrides = {}, provider = '' }) {
  if (!detected || !detected.installed) {
    throw new Error('未检测到 DeepSeek Harness CLI（dsh），请先安装 DeepSeek Harness 或在控制面板中指定路径');
  }
  const safePerm = sanitizePermissionMode(permissionMode, 'read-only');
  const dshArgs = ['--profile', 'headless'];
  if (overlayPath) dshArgs.push('--patch', overlayPath);
  dshArgs.push('--json', '--permission-mode', safePerm, '--approval-policy', 'never');
  if (sessionId && /^[a-zA-Z0-9._-]{4,120}$/.test(String(sessionId).trim())) {
    dshArgs.push('--session-id', String(sessionId).trim());
  }
  if (Array.isArray(extraDirs)) {
    for (const d of extraDirs.slice(0, 6)) {
      if (typeof d === 'string' && d.trim()) dshArgs.push('--add-dir', d.trim());
    }
  }
  dshArgs.push('-');

  const env = { ...buildProviderProxyEnv(provider, process.env), ...envOverrides };
  if (detected.mode === 'electron-direct' && detected.exePath && detected.cliJsPath) {
    env.ELECTRON_RUN_AS_NODE = '1';
    return {
      command: detected.exePath,
      args: ['--expose-internals', detected.cliJsPath, ...dshArgs],
      env,
      shell: false,
      windowsHide: true,
    };
  }
  const bin = detected.binPath || detected.displayPath;
  const isWinCmd = process.platform === 'win32' && /\.(cmd|bat)$/i.test(bin);
  if (isWinCmd) {
    return {
      command: process.env.ComSpec || 'cmd.exe',
      args: ['/d', '/s', '/c', bin, ...dshArgs],
      env,
      shell: false,
      windowsHide: true,
    };
  }
  return {
    command: bin,
    args: dshArgs,
    env,
    shell: false,
    windowsHide: true,
  };
}

export function parseDshJsonLine(line) {
  const s = String(line || '').trim();
  if (!s || s[0] !== '{') return null;
  try {
    const obj = JSON.parse(s);
    if (!obj || typeof obj !== 'object' || typeof obj.type !== 'string') return null;
    return obj;
  } catch {
    return null;
  }
}

export function isRiskOrRateLimitError(errText) {
  const s = String(errText || '');
  return /(429|401|403|rate.?limit|too many requests|unauthorized|authorization required|forbidden|quota.?exceeded|insufficient_quota|usage_limit|invalid_grant|risk|banned|suspended|风控|限流|额度已达上限)/i.test(s);
}

export function killProcessTree(pid) {
  const num = Number(pid);
  if (!Number.isInteger(num) || num <= 0) return false;
  try {
    if (process.platform === 'win32') {
      spawnSync('taskkill', ['/PID', String(num), '/T', '/F'], { windowsHide: true, timeout: 4000 });
      return true;
    }
    try {
      process.kill(-num, 'SIGTERM');
    } catch {
      process.kill(num, 'SIGTERM');
    }
    setTimeout(() => {
      try { process.kill(-num, 'SIGKILL'); } catch {
        try { process.kill(num, 'SIGKILL'); } catch {}
      }
    }, 1200).unref?.();
    return true;
  } catch {
    return false;
  }
}

function captureGitDirtyFiles(cwd) {
  if (!cwd || !existsSync(cwd)) return null;
  try {
    const r = spawnSync('git', ['status', '--porcelain'], { cwd, encoding: 'utf8', timeout: 2500, windowsHide: true });
    if (r.status !== 0 || typeof r.stdout !== 'string') return null;
    const files = [];
    for (const line of r.stdout.split(/\r?\n/)) {
      if (line.length < 4) continue;
      const p = line.slice(3).trim();
      if (p) files.push(p);
    }
    return new Set(files);
  } catch {
    return null;
  }
}

export function readBridgeConnection(configDir = '') {
  const p = getExtSubagentBridgePath(configDir);
  try {
    if (!existsSync(p)) return null;
    const data = JSON.parse(readFileSync(p, 'utf8'));
    if (!data || !Number.isInteger(Number(data.port)) || !data.token) return null;
    return { port: Number(data.port), token: String(data.token), pid: Number(data.pid) || 0 };
  } catch {
    return null;
  }
}

export function bridgeHttpRequest({ port, token, method = 'POST', path = '/bridge/health', body = null, timeoutMs = 15_000 }) {
  return new Promise((resolvePromise, rejectPromise) => {
    const payload = body === null || method === 'GET' ? null : Buffer.from(JSON.stringify(body), 'utf8');
    const headers = { 'x-bridge-token': String(token || '') };
    if (payload) {
      headers['content-type'] = 'application/json';
      headers['content-length'] = String(payload.length);
    }
    const req = http.request({
      hostname: '127.0.0.1',
      port: Number(port),
      path,
      method,
      headers,
      agent: false,
      timeout: timeoutMs,
    }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        let parsed = null;
        try { parsed = JSON.parse(raw); } catch {}
        if (res.statusCode >= 200 && res.statusCode < 300) {
          resolvePromise(parsed ?? { ok: true, raw });
        } else {
          rejectPromise(new Error(parsed?.error || `Bridge HTTP ${res.statusCode}`));
        }
      });
    });
    req.on('timeout', () => { req.destroy(new Error('Bridge request timeout')); });
    req.on('error', rejectPromise);
    if (payload) req.write(payload);
    req.end();
  });
}

export function createExtSubagentManager({
  configDir = getExtSubagentDir(),
  getSettings = null,
  getProxyUrl = null,
  onChanged = null,
  httpRequestImpl = null,
  requestJsonImpl = null,
} = {}) {
  const statePath = getExtSubagentStatePath(configDir);
  const bridgePath = getExtSubagentBridgePath(configDir);
  const historyPath = getExtSubagentHistoryPath(configDir);
  const jobs = new Map();
  const runningProcs = new Map();
  const activeRunIds = new Set();
  const activeSessionIds = new Set();
  const jobWaiters = new Map();
  const circuitBreakers = new Map(); // provider -> { until, reason, count }
  const httpSessionStore = createHttpSessionStore();
  let nextDispatchReadyAt = 0;
  let cachedDetect = null;
  let cachedDetectAt = 0;
  let cachedCodexDetect = null;
  let cachedCodexDetectAt = 0;
  let cachedCatalog = null;
  let cachedCatalogAt = 0;
  let lastPingResult = null;
  let bridgeServer = null;
  let bridgeInfo = null;
  let notifyTimer = null;

  const getProxyUrlSafe = () => {
    try {
      return typeof getProxyUrl === 'function' ? String(getProxyUrl() || '').trim() : '';
    } catch {
      return '';
    }
  };
  const allSecretsToRedact = () => [readSavedDshApiKey(configDir), ...collectAllProviderSecrets(configDir)];

  try {
    if (existsSync(historyPath)) {
      const saved = JSON.parse(readFileSync(historyPath, 'utf8'));
      if (Array.isArray(saved)) {
        for (const item of saved.slice(0, 24)) {
          if (item && item.jobId) {
            jobs.set(item.jobId, {
              ...item,
              status: item.status === 'running' ? 'interrupted' : item.status,
              pid: 0,
            });
          }
        }
      }
    }
  } catch {}

  const persistHistory = () => {
    try {
      const list = [...jobs.values()]
        .sort((a, b) => (b.startedAt || 0) - (a.startedAt || 0))
        .slice(0, 24)
        .map(j => ({ ...j, events: (j.events || []).slice(-40) }));
      writeJsonAtomic(historyPath, list);
    } catch {}
  };

  const emitChanged = (immediate = false) => {
    if (typeof onChanged !== 'function') return;
    if (immediate) {
      if (notifyTimer) { clearTimeout(notifyTimer); notifyTimer = null; }
      try { onChanged(); } catch {}
      return;
    }
    if (notifyTimer) return;
    notifyTimer = setTimeout(() => {
      notifyTimer = null;
      try { onChanged(); } catch {}
    }, 260);
    notifyTimer.unref?.();
  };

  const detectCodex = ({ force = false } = {}) => {
    const state = readExtSubagentState(statePath);
    const now = Date.now();
    if (!force && cachedCodexDetect && now - cachedCodexDetectAt < 15_000 && cachedCodexDetect._customPath === state.codexCliPath) {
      return cachedCodexDetect;
    }
    if (force) cachedCatalog = null;
    cachedCodexDetect = {
      ...detectCodexCli({ customPath: state.codexCliPath }),
      _customPath: state.codexCliPath,
    };
    cachedCodexDetectAt = now;
    return cachedCodexDetect;
  };

  const getCatalog = ({ force = false } = {}) => {
    const now = Date.now();
    const state = readExtSubagentState(statePath);
    const sig = JSON.stringify([state.backend, state.dshProvider, state.apiConnections]);
    if (!force && cachedCatalog && now - cachedCatalogAt < 15_000 && cachedCatalog._sig === sig) return cachedCatalog;
    const dshHome = process.env.DSH_HOME || join(homedir(), '.dsh');
    const det = cachedDetect || detect({ force: false });
    const codexDet = cachedCodexDetect || detectCodex({ force: false });
    const dshCat = parseDesktopModelCatalog(dshHome, { appAsarPath: det?.appAsarPath || '' });
    cachedCatalog = buildUnifiedModelCatalog(dshCat, state, { codexDetected: codexDet });
    cachedCatalog._sig = sig;
    cachedCatalogAt = now;
    return cachedCatalog;
  };

  const syncFromSettings = (settingsObj = null) => {
    const s = settingsObj || (typeof getSettings === 'function' ? getSettings() : null);
    if (!s) return readExtSubagentState(statePath);
    let dshPathChanged = false;
    let codexPathChanged = false;
    let catalogDirty = false;
    const result = mutateExtSubagentState(cur => {
      const patch = {};
      if (typeof s.extSubagentEnabled === 'boolean' && cur.moduleEnabled !== s.extSubagentEnabled) patch.moduleEnabled = s.extSubagentEnabled;
      if (typeof s.extSubagentGlobalEnabled === 'boolean' && cur.globalEnabled !== s.extSubagentGlobalEnabled) patch.globalEnabled = s.extSubagentGlobalEnabled;
      if (typeof s.extSubagentBackend === 'string' && cur.backend !== s.extSubagentBackend) { patch.backend = s.extSubagentBackend; catalogDirty = true; }
      if (typeof s.extSubagentDshPath === 'string' && cur.dshCliPath !== s.extSubagentDshPath) { patch.dshCliPath = s.extSubagentDshPath; dshPathChanged = true; }
      if (typeof s.extSubagentCodexPath === 'string' && cur.codexCliPath !== s.extSubagentCodexPath) { patch.codexCliPath = s.extSubagentCodexPath; codexPathChanged = true; }
      if (Array.isArray(s.extSubagentApiConnections)) {
        const nextConns = sanitizeApiConnections(s.extSubagentApiConnections);
        if (JSON.stringify(cur.apiConnections || []) !== JSON.stringify(nextConns)) {
          patch.apiConnections = nextConns;
          catalogDirty = true;
        }
      }
      if (typeof s.extSubagentAuthMode === 'string' && cur.dshAuthMode !== s.extSubagentAuthMode) patch.dshAuthMode = s.extSubagentAuthMode;
      if (typeof s.extSubagentProvider === 'string' && cur.dshProvider !== s.extSubagentProvider) { patch.dshProvider = s.extSubagentProvider; catalogDirty = true; }
      if (typeof s.extSubagentModel === 'string' && cur.dshModel !== s.extSubagentModel) patch.dshModel = s.extSubagentModel;
      if (typeof s.extSubagentRoutingPolicy === 'string' && cur.modelRoutingPolicy !== s.extSubagentRoutingPolicy) patch.modelRoutingPolicy = s.extSubagentRoutingPolicy;
      if (Array.isArray(s.extSubagentAllowedModels)) {
        const curStr = JSON.stringify(cur.allowedModels || []);
        const nextStr = JSON.stringify(s.extSubagentAllowedModels);
        if (curStr !== nextStr) patch.allowedModels = [...s.extSubagentAllowedModels];
      }
      if (Array.isArray(s.extSubagentRolePresets)) {
        const curStr = JSON.stringify(cur.rolePresets || []);
        const nextStr = JSON.stringify(s.extSubagentRolePresets);
        if (curStr !== nextStr) patch.rolePresets = s.extSubagentRolePresets;
      }
      if (typeof s.extSubagentPermissionMode === 'string' && cur.permissionMode !== s.extSubagentPermissionMode) patch.permissionMode = s.extSubagentPermissionMode;
      if (typeof s.extSubagentOrchestrationMode === 'string' && cur.orchestrationMode !== s.extSubagentOrchestrationMode) patch.orchestrationMode = s.extSubagentOrchestrationMode;
      if (typeof s.extSubagentAutoReuseSession === 'boolean' && cur.autoSessionReuse !== s.extSubagentAutoReuseSession) patch.autoSessionReuse = s.extSubagentAutoReuseSession;
      const nextSyncImageMode = IMAGE_CHANNEL_MODES.includes(s.extSubagentImageChannelMode)
        ? s.extSubagentImageChannelMode
        : (typeof s.extSubagentLockImageRole === 'boolean' ? (s.extSubagentLockImageRole ? 'dsh-image' : 'default') : null);
      if (nextSyncImageMode && (cur.imageChannelMode !== nextSyncImageMode || (cur.lockImageRole === true) !== (nextSyncImageMode === 'dsh-image'))) {
        patch.imageChannelMode = nextSyncImageMode;
        patch.lockImageRole = nextSyncImageMode === 'dsh-image';
      } else if (nextSyncImageMode === null && typeof s.extSubagentLockImageRole === 'boolean' && (cur.lockImageRole === true) !== s.extSubagentLockImageRole) {
        patch.imageChannelMode = s.extSubagentLockImageRole ? 'dsh-image' : 'default';
        patch.lockImageRole = s.extSubagentLockImageRole;
      }
      if (typeof s.extSubagentCustomDirective === 'string' && cur.customDirective !== s.extSubagentCustomDirective) patch.customDirective = s.extSubagentCustomDirective;
      if (Number.isFinite(Number(s.extSubagentTimeoutSec)) && cur.timeoutSec !== Math.round(Number(s.extSubagentTimeoutSec))) patch.timeoutSec = Math.round(Number(s.extSubagentTimeoutSec));
      if (Number.isFinite(Number(s.extSubagentMaxConcurrent)) && cur.maxConcurrent !== Math.round(Number(s.extSubagentMaxConcurrent))) patch.maxConcurrent = Math.round(Number(s.extSubagentMaxConcurrent));
      if (Number.isFinite(Number(s.extSubagentCooldownSec)) && cur.cooldownSec !== Math.round(Number(s.extSubagentCooldownSec))) patch.cooldownSec = Math.round(Number(s.extSubagentCooldownSec));
      if (Object.keys(patch).length > 0) return { ...cur, ...patch };
      return cur;
    }, statePath);
    if (dshPathChanged) cachedDetect = null;
    if (codexPathChanged) cachedCodexDetect = null;
    if (catalogDirty || dshPathChanged || codexPathChanged) cachedCatalog = null;
    return result;
  };

  const detect = ({ force = false } = {}) => {
    const state = readExtSubagentState(statePath);
    const now = Date.now();
    if (!force && cachedDetect && now - cachedDetectAt < 15_000 && cachedDetect._customPath === state.dshCliPath) {
      return cachedDetect;
    }
    if (force) cachedCatalog = null;
    cachedDetect = {
      ...detectDeepSeekHarness({ customPath: state.dshCliPath, configDir }),
      _customPath: state.dshCliPath,
    };
    cachedDetectAt = now;
    return cachedDetect;
  };

  const getActiveBreakers = () => {
    const now = Date.now();
    const out = {};
    for (const [prov, info] of circuitBreakers.entries()) {
      if (info.until > now) {
        out[prov] = { remainSec: Math.ceil((info.until - now) / 1000), reason: info.reason, count: info.count };
      } else if (info.until > 0 || now > (info.streakExpiresAt || 0)) {
        circuitBreakers.delete(prov);
      }
    }
    return out;
  };

  const resetCircuitBreaker = (provider = '') => {
    if (provider) circuitBreakers.delete(provider);
    else circuitBreakers.clear();
    emitChanged(true);
    return { ok: true };
  };

  const countRunning = () => Math.max(runningProcs.size, activeRunIds.size);

  const trimJobs = () => {
    if (jobs.size <= 30) return;
    const sorted = [...jobs.values()].sort((a, b) => (b.startedAt || 0) - (a.startedAt || 0));
    for (const old of sorted.slice(30)) {
      if (old.status !== 'running') jobs.delete(old.jobId);
    }
  };

  const formatJobSummary = job => ({
    jobId: job.jobId,
    conversationId: job.conversationId,
    role: job.role,
    roleId: job.roleId || '',
    backend: job.backend,
    provider: job.provider || '',
    model: job.model,
    modelName: job.modelName || job.model,
    isFreeModel: Boolean(job.isFreeModel),
    isPing: Boolean(job.isPing || job.role === '连通性测试'),
    permissionMode: job.permissionMode,
    cwd: job.cwd,
    status: job.status,
    phase: job.phase,
    step: job.step,
    sessionId: job.sessionId,
    sessionReuseMode: job.sessionReuseMode || 'fresh',
    autoFinalized: Boolean(job.autoFinalized),
    taskPreview: job.taskPreview,
    startedAt: job.startedAt,
    endedAt: job.endedAt,
    durationMs: (job.endedAt || Date.now()) - job.startedAt,
    usage: job.usage,
    promptTokens: computePromptTokens(job.usage),
    cacheHitPct: computeCacheHitPct(job.usage),
    changedFiles: job.changedFiles,
    finalText: job.finalText,
    error: job.error,
    policyNote: job.policyNote || '',
    fromPanel: Boolean(job.fromPanel),
    events: (job.events || []).slice(-25),
  });

  const pushJobEvent = (job, kind, title, detail = '') => {
    const cleanDetail = redactSecrets(String(detail || '').trim(), allSecretsToRedact());
    const ev = {
      ts: Date.now(),
      kind,
      title: String(title || '').slice(0, 120),
      detail: cleanDetail.slice(0, 420),
    };
    job.events.push(ev);
    if (job.events.length > 100) job.events.splice(0, job.events.length - 100);
  };

  const resolveJobWaiters = job => {
    const list = jobWaiters.get(job.jobId);
    if (!list) return;
    jobWaiters.delete(job.jobId);
    for (const fn of list) {
      try { fn(formatJobSummary(job)); } catch {}
    }
  };

  const waitForJob = (jobId, waitMs = 60_000) => {
    const job = jobs.get(jobId);
    if (!job) return Promise.resolve(null);
    if (job.status !== 'running') return Promise.resolve(formatJobSummary(job));
    return new Promise(resolvePromise => {
      const done = snap => {
        clearTimeout(timer);
        resolvePromise(snap);
      };
      const timer = setTimeout(() => {
        const list = jobWaiters.get(jobId);
        if (list) {
          const idx = list.indexOf(done);
          if (idx >= 0) list.splice(idx, 1);
        }
        const cur = jobs.get(jobId);
        resolvePromise(cur ? formatJobSummary(cur) : null);
      }, Math.max(500, Number(waitMs) || 30_000));
      timer.unref?.();
      if (!jobWaiters.has(jobId)) jobWaiters.set(jobId, []);
      jobWaiters.get(jobId).push(done);
    });
  };

  const runTask = async ({
    task = '',
    conversationId = '',
    cwd = '',
    sessionId = '',
    newSession = false,
    permissionMode = '',
    provider = '',
    model = '',
    modelKey = '',
    authMode = '',
    role = '',
    roleId = '',
    contextFiles = [],
    acceptanceCriteria = '',
    outputFormat = '',
    maxOutputChars = 0,
    extraDirs = [],
    async: isAsync = false,
    fromPanel = false,
    isPing = false,
    timeoutSec = 0,
    syncWaitMs = 0,
  } = {}) => {
    const state = readExtSubagentState(statePath);
    const cleanTask = String(task || '').trim();
    if (!cleanTask) return { ok: false, error: '任务描述 (task) 不能为空' };

    const targetConvId = String(conversationId || state.activeConversationId || '').trim();
    if (!fromPanel && !isExtSubagentEffective(state, targetConvId)) {
      return {
        ok: false,
        disabled: true,
        error: '外部 Subagent (DeepSeek Harness CLI) 当前未开启，请仅使用 Antigravity 内置子代理 (invoke_subagent) 或原生工具。',
      };
    }

    if (countRunning() >= state.maxConcurrent) {
      return {
        ok: false,
        error: `防风控并发限制：当前已有 ${countRunning()} 个子代理运行中（上限 ${state.maxConcurrent}）。请等待完成或中止旧任务。`,
      };
    }

    const catalog = getCatalog({ force: false });
    const target = resolveEffectiveModelTarget({
      state,
      catalog,
      requestedProvider: provider,
      requestedModel: model,
      requestedModelKey: modelKey,
      roleId: roleId || role,
      fromPanel,
    });
    const effProvider = target.provider;
    const effModel = target.model;
    const effBackend = resolveBackendForProvider(effProvider, state.backend);

    let detected = null;
    let codexDetected = null;
    let matchedApiConn = null;
    if (effBackend === 'deepseek-harness') {
      detected = detect({ force: false });
      if (!detected.installed) {
        return {
          ok: false,
          error: '未检测到 DeepSeek Harness CLI (dsh)。请安装 DeepSeek Harness 桌面版，或在面板切换到 Codex CLI / OpenAI 兼容 API 后端。',
        };
      }
    } else if (effBackend === 'codex-cli') {
      codexDetected = detectCodex({ force: false });
      if (!codexDetected.installed) {
        return {
          ok: false,
          error: '未检测到官方 OpenAI Codex CLI (codex)。请先执行 `npm i -g @openai/codex` 并运行 `codex login`，或在高级选项中指定路径。',
        };
      }
    } else if (effBackend === 'openai-api') {
      const slug = effProvider.startsWith('api-') ? effProvider.slice(4) : '';
      matchedApiConn = (state.apiConnections || []).find(c => c.id === slug && c.enabled !== false)
        || (state.apiConnections || []).find(c => c.enabled !== false)
        || null;
      if (!matchedApiConn || !matchedApiConn.baseUrl) {
        return {
          ok: false,
          error: '尚未配置可用的 OpenAI 兼容 API 连接，请在「子代理」面板中添加 Base URL、API Key 与模型。',
        };
      }
      if (!effModel) {
        return {
          ok: false,
          error: `OpenAI API 连接「${matchedApiConn.name}」尚未选定模型，请先拉取或填写模型 ID。`,
        };
      }
    }

    // Anti-ban circuit breaker check (for non-panel automated calls)
    const activeBreaker = circuitBreakers.get(effProvider);
    if (!fromPanel && activeBreaker && activeBreaker.until > Date.now()) {
      const secLeft = Math.ceil((activeBreaker.until - Date.now()) / 1000);
      return {
        ok: false,
        circuitOpen: true,
        error: `防风控自动熔断：通道 "${effProvider}" 刚触发鉴权/限流错误（${activeBreaker.reason}），已自动冷却剩余 ${secLeft}s，禁止自动重试；请在控制面板切换其他模型或手动重置熔断。`,
      };
    }

    // Reserve concurrency slot atomically BEFORE staggered delay so 2 parallel calls never race
    const idPrefix = effBackend === 'codex-cli' ? 'cdx-' : effBackend === 'openai-api' ? 'api-' : 'dsh-';
    const jobId = idPrefix + randomUUID().slice(0, 8);
    if (activeRunIds.size >= state.maxConcurrent) {
      return {
        ok: false,
        error: `防风控并发限制：当前已有 ${activeRunIds.size} 个子代理运行中（上限 ${state.maxConcurrent}）。请等待完成或中止旧任务。`,
      };
    }
    activeRunIds.add(jobId);

    // Atomic monotonic stagger between automated dispatches (allows safe 2-way parallel without millisecond burst spikes)
    if (!fromPanel && state.cooldownSec > 0) {
      const nowMs = Date.now();
      const staggerMs = Math.min(15_000, state.cooldownSec * 1000);
      const scheduledAt = Math.max(nowMs, nextDispatchReadyAt);
      nextDispatchReadyAt = scheduledAt + staggerMs;
      const waitMs = scheduledAt - nowMs;
      if (waitMs > 120) {
        await new Promise(r => setTimeout(r, Math.min(waitMs, 15_000)));
      }
    } else {
      nextDispatchReadyAt = Math.max(nextDispatchReadyAt, Date.now());
    }

    const matchedRole = (roleId || role)
      ? (state.rolePresets || []).find(r => r.id === roleId || r.id === role || r.name === role)
      : null;
    const desiredPerm = permissionMode || matchedRole?.permissionMode || state.permissionMode;
    let effPerm = fromPanel
      ? sanitizePermissionMode(desiredPerm, state.permissionMode)
      : capPermissionMode(desiredPerm, state.permissionMode);
    // When user explicitly unlocked danger-full-access in the panel, allow write-mode requests (e.g. coder/tester
    // passing "workspace-write" under older MCP schemas) to use full shell+write verification while keeping
    // explicit read-only roles safely read-only.
    if (!fromPanel && state.permissionMode === 'danger-full-access' && effPerm === 'workspace-write') {
      effPerm = 'danger-full-access';
    }

    const convInfo = targetConvId ? state.conversations?.[targetConvId] : null;
    const rawCwd = typeof cwd === 'string' ? cwd.trim() : '';
    if (rawCwd && !existsSync(rawCwd) && effPerm !== 'read-only') {
      try {
        const parent = dirname(resolve(rawCwd));
        if (parent && existsSync(parent)) mkdirSync(resolve(rawCwd), { recursive: true });
      } catch {}
    }
    const resolvedCwd = [rawCwd, convInfo?.cwd, state.activeWorkspacePath, process.cwd()]
      .find(p => typeof p === 'string' && p.trim() && existsSync(p.trim())) || process.cwd();

    const effIsPing = Boolean(isPing || role === '连通性测试');
    const stickyKey = makeStickySessionKey(effProvider, effModel, effPerm, matchedRole?.id || '');
    let effectiveSessionId = String(sessionId || '').trim();
    let sessionReuseMode = effectiveSessionId ? 'explicit' : 'fresh';
    if (!effectiveSessionId && !newSession && !effIsPing && state.autoSessionReuse !== false && convInfo?.stickySessions) {
      const candidate = convInfo.stickySessions[stickyKey];
      const nowMs = Date.now();
      if (
        candidate?.sessionId
        && !activeSessionIds.has(candidate.sessionId)
        && (nowMs - (Number(candidate.updatedAt) || 0)) <= STICKY_SESSION_TTL_MS
        && (Number(candidate.totalTokens) || 0) < STICKY_SESSION_MAX_TOKENS
        && (Number(candidate.turns) || 0) < STICKY_SESSION_MAX_TURNS
        && (!candidate.cwd || candidate.cwd === resolvedCwd)
      ) {
        effectiveSessionId = candidate.sessionId;
        sessionReuseMode = 'auto-sticky';
      }
    }
    if (effectiveSessionId) activeSessionIds.add(effectiveSessionId);

    const displayRole = String(role || matchedRole?.name || (fromPanel ? '用户编排' : '主模型派发')).slice(0, 48);
    const timeoutPlan = computeTimeoutPlan(Number(timeoutSec) || state.timeoutSec || 360, effPerm);
    const composedPrompt = effIsPing
      ? cleanTask
      : buildSubagentPrompt({
        task: cleanTask,
        roleName: displayRole,
        rolePrompt: matchedRole?.prompt || '',
        contextFiles,
        acceptanceCriteria,
        outputFormat,
        maxOutputChars,
        isResumedSession: sessionReuseMode !== 'fresh',
        enforceDiscipline: true,
        permissionMode: effPerm,
      });

    const savedKey = readSavedDshApiKey(configDir);
    let overlayPath = '';
    let envOverrides = {};
    let spec = null;
    try {
      if (effBackend === 'deepseek-harness') {
        overlayPath = ensureDshOverlayFile(configDir, {
          provider: effProvider,
          authMode: authMode || state.dshAuthMode,
          model: effModel,
          hasAccountHint: detected.hasAccountHint,
          dshHome: detected.dshHome,
          platform: process.platform,
        });
        if (savedKey && effProvider === 'deepseek-official') {
          envOverrides.DEEPSEEK_API_KEY = savedKey;
        }
        spec = buildDshSpawnSpec({
          detected,
          overlayPath,
          permissionMode: effPerm,
          sessionId: effectiveSessionId,
          extraDirs,
          envOverrides,
          provider: effProvider,
        });
      } else if (effBackend === 'codex-cli') {
        spec = buildCodexSpawnSpec({
          detected: codexDetected,
          permissionMode: effPerm,
          model: effModel,
          sessionId: effectiveSessionId,
          extraDirs,
          env: buildProviderProxyEnv('codex-cli', process.env, getProxyUrlSafe()),
        });
      }
    } catch (err) {
      activeRunIds.delete(jobId);
      if (effectiveSessionId) activeSessionIds.delete(effectiveSessionId);
      return { ok: false, error: err?.message || String(err) };
    }

    const dirtyBefore = effPerm !== 'read-only' ? captureGitDirtyFiles(resolvedCwd) : null;
    const job = {
      jobId,
      conversationId: targetConvId,
      role: displayRole,
      roleId: matchedRole?.id || '',
      backend: effBackend,
      provider: effProvider,
      model: effModel,
      modelName: target.meta?.name || effModel,
      isFreeModel: Boolean(target.meta?.free && !target.meta?.isPaidOfficial),
      isPing: effIsPing,
      permissionMode: effPerm,
      cwd: resolvedCwd,
      status: 'running',
      phase: 'starting',
      step: 0,
      sessionId: effectiveSessionId,
      sessionReuseMode,
      autoFinalized: false,
      taskPreview: cleanTask.replace(/\s+/g, ' ').slice(0, 140),
      startedAt: Date.now(),
      endedAt: 0,
      pid: 0,
      usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: 0 },
      changedFiles: [],
      finalText: '',
      error: '',
      policyNote: target.note || '',
      fromPanel: Boolean(fromPanel),
      events: [],
    };
    const reuseTag = sessionReuseMode === 'auto-sticky'
      ? ' · ♻️ 自动复用热会话'
      : sessionReuseMode === 'explicit'
        ? ' · 💬 续接会话'
        : '';
    pushJobEvent(job, 'status', `已启动 ${effProvider}::${effModel} (${effPerm})${reuseTag}`, target.note || resolvedCwd);
    jobs.set(jobId, job);
    trimJobs();

    const effTimeoutMs = timeoutPlan.totalMs;

    const completionPromise = new Promise(resolveCompletion => {
      let stdoutBuf = '';
      let stderrBuf = '';
      let accumulatedText = '';
      let settled = false;
      let sawFinal = false;
      let finalizing = false;
      let toolCallCount = 0;
      let killTimer = null;
      let finalExitTimer = null;
      let softTimer = null;
      let finTimer = null;
      let child = null;
      let finChild = null;
      const recordedFiles = new Set();

      const finish = (status, errMsg = '') => {
        if (settled) return;
        settled = true;
        if (killTimer) clearTimeout(killTimer);
        if (softTimer) clearTimeout(softTimer);
        if (finTimer) clearTimeout(finTimer);
        if (finalExitTimer) clearTimeout(finalExitTimer);
        runningProcs.delete(jobId);
        activeRunIds.delete(jobId);
        if (effectiveSessionId) activeSessionIds.delete(effectiveSessionId);
        if (job.sessionId) activeSessionIds.delete(job.sessionId);
        job.status = status;
        job.phase = status;
        job.endedAt = Date.now();
        const secrets = allSecretsToRedact();
        if (errMsg && !job.error) job.error = redactSecrets(errMsg, secrets);
        if (!job.finalText && accumulatedText) {
          job.finalText = redactSecrets(accumulatedText, secrets);
        }
        if (status === 'error' && isRiskOrRateLimitError(job.error)) {
          const nowErr = Date.now();
          const prev = circuitBreakers.get(effProvider);
          const nextCount = (prev && prev.until === 0 && nowErr <= (prev.streakExpiresAt || 0))
            ? (prev.count || 0) + 1
            : 1;
          const tripped = nextCount >= 3;
          circuitBreakers.set(effProvider, {
            until: tripped ? nowErr + 45_000 : 0,
            streakExpiresAt: nowErr + 180_000,
            reason: job.error.slice(0, 120),
            count: nextCount,
          });
          if (tripped) {
            pushJobEvent(job, 'error', '🛡️ 防风控熔断已触发 (45s)', `通道 ${effProvider} 连续 3 次返回鉴权/限流错误，已自动冷却 45s`);
          } else {
            pushJobEvent(job, 'warn', `⚠️ 鉴权/限流波动 (${nextCount}/3)`, `通道 ${effProvider} 偶发限流/波动，允许重试（满 3 次将触发 45s 冷却）`);
          }
        } else if (status === 'completed') {
          circuitBreakers.delete(effProvider);
        }
        const mergedFiles = new Set(recordedFiles);
        if (dirtyBefore) {
          const dirtyAfter = captureGitDirtyFiles(resolvedCwd);
          if (dirtyAfter) {
            for (const f of dirtyAfter) {
              if (!dirtyBefore.has(f)) mergedFiles.add(f);
            }
          }
        }
        job.changedFiles = [...mergedFiles].slice(0, 80);
        if (targetConvId) {
          try {
            const promptTok = computePromptTokens(job.usage);
            const hitPct = computeCacheHitPct(job.usage);
            const countAsRealTask = !job.isPing && (status === 'completed' || job.usage.totalTokens > 0);
            mutateExtSubagentState(curSt => {
              const prev = curSt.conversations?.[targetConvId] || {};
              const nextSticky = { ...(prev.stickySessions || {}) };
              // Preserve warm session on both completed AND timeout so caller can resume cached context immediately
              if (!job.isPing && (status === 'completed' || status === 'timeout') && job.sessionId) {
                const prevEntry = nextSticky[stickyKey];
                const sameSid = prevEntry && prevEntry.sessionId === job.sessionId;
                nextSticky[stickyKey] = {
                  sessionId: job.sessionId,
                  updatedAt: Date.now(),
                  totalTokens: job.usage.totalTokens || prevEntry?.totalTokens || 0,
                  turns: sameSid ? (Number(prevEntry.turns) || 1) + 1 : 1,
                  cwd: resolvedCwd || prev.cwd || '',
                  modelKey: makeModelKey(effProvider, effModel),
                  roleId: matchedRole?.id || '',
                  permissionMode: effPerm,
                };
              }
              return {
                ...curSt,
                conversations: {
                  ...curSt.conversations,
                  [targetConvId]: {
                    ...prev,
                    cwd: resolvedCwd || prev.cwd || '',
                    lastSeenAt: Date.now(),
                    lastSessionId: (!job.isPing && job.sessionId) ? job.sessionId : (prev.lastSessionId || ''),
                    totalRuns: (Number(prev.totalRuns) || 0) + (countAsRealTask ? 1 : 0),
                    totalTokens: (Number(prev.totalTokens) || 0) + (countAsRealTask ? (job.usage.totalTokens || 0) : 0),
                    totalPromptTokens: (Number(prev.totalPromptTokens) || 0) + (countAsRealTask ? promptTok : 0),
                    totalCacheReadTokens: (Number(prev.totalCacheReadTokens) || 0) + (countAsRealTask ? (job.usage.cacheReadTokens || 0) : 0),
                    lastCacheHitPct: (countAsRealTask && promptTok > 0) ? hitPct : (Number(prev.lastCacheHitPct) || 0),
                    stickySessions: nextSticky,
                  },
                },
              };
            }, statePath);
          } catch {}
        }
        persistHistory();
        emitChanged(true);
        const snap = formatJobSummary(job);
        resolveJobWaiters(job);
        resolveCompletion(snap);
      };

      const startAutoFinalize = reasonLabel => {
        if (settled || finalizing || job.status === 'aborted') return false;
        if (effIsPing || !timeoutPlan.canAutoFinalize || !job.sessionId) return false;
        finalizing = true;
        if (softTimer) clearTimeout(softTimer);
        clearTimeout(killTimer);
        job.phase = 'finalizing';
        pushJobEvent(job, 'status', `⏱️ ${reasonLabel}，正在复用热会话自动收口汇总`, `session=${job.sessionId.slice(0, 18)} · 已完成 ${job.step} 步，禁止再读文件并生成最终结论`);
        emitChanged(true);
        if (child?.pid) killProcessTree(child.pid);

        const finSpec = buildDshSpawnSpec({
          detected,
          overlayPath,
          permissionMode: 'read-only',
          sessionId: job.sessionId,
          extraDirs,
          envOverrides,
          provider: effProvider,
        });
        try {
          finChild = spawn(finSpec.command, finSpec.args, {
            cwd: resolvedCwd,
            env: finSpec.env,
            shell: finSpec.shell,
            windowsHide: finSpec.windowsHide,
            detached: process.platform !== 'win32',
            stdio: ['pipe', 'pipe', 'pipe'],
          });
        } catch (err) {
          finish('timeout', `探索达到上限且自动收口启动失败（${err.message}）；可续接 session_id=${job.sessionId}`);
          return true;
        }

        job.pid = finChild.pid || 0;
        runningProcs.set(jobId, { child: finChild, pid: finChild.pid || 0, job });
        emitChanged(true);

        let finStdoutBuf = '';
        let finAccumText = '';
        let finSawFinal = false;
        const finBudgetMs = Math.max(40_000, Math.min(75_000, timeoutPlan.finalizeReserveMs + 10_000));
        finTimer = setTimeout(() => {
          if (settled) return;
          if (finChild?.pid) killProcessTree(finChild.pid);
          if (finAccumText.trim().length >= 80) {
            job.autoFinalized = true;
            job.finalText = redactSecrets(finAccumText.trim(), [savedKey]);
            pushJobEvent(job, 'status', '自动收口完成（已保留已生成结论）', `session=${job.sessionId.slice(0, 18)}`);
            finish('completed');
          } else {
            pushJobEvent(job, 'error', '自动收口超时，已保留热会话', `请复用 session_id=${job.sessionId} 追问汇总`);
            finish('timeout', `外部子代理探索后自动收口超时（>${Math.round(effTimeoutMs / 1000)}s），已保留热会话 session_id=${job.sessionId}，可直接续接追问「不要再读文件，直接输出报告」`);
          }
        }, finBudgetMs);
        finTimer.unref?.();

        const handleFinLine = line => {
          const ev = parseDshJsonLine(line);
          if (!ev) return;
          if (ev.type === 'session' && ev.sessionId) {
            job.sessionId = String(ev.sessionId);
          } else if (ev.type === 'status' && ev.usage && typeof ev.usage === 'object') {
            job.usage.inputTokens += Number(ev.usage.inputTokens) || 0;
            job.usage.outputTokens += Number(ev.usage.outputTokens) || 0;
            job.usage.cacheReadTokens += Number(ev.usage.cacheReadTokens) || 0;
            job.usage.cacheWriteTokens += Number(ev.usage.cacheWriteTokens) || 0;
            job.usage.totalTokens += Number(ev.usage.totalTokens) || 0;
          } else if (ev.type === 'text' && ev.text) {
            finAccumText += String(ev.text);
            job.phase = 'finalizing';
          } else if (ev.type === 'final') {
            finSawFinal = true;
            if (ev.sessionId) job.sessionId = String(ev.sessionId);
            if (typeof ev.text === 'string' && ev.text.trim()) {
              job.finalText = redactSecrets(ev.text, [savedKey]);
            } else if (finAccumText.trim()) {
              job.finalText = redactSecrets(finAccumText, [savedKey]);
            }
            if (ev.reason?.kind === 'error' && ev.reason?.error?.message) {
              job.error = redactSecrets(ev.reason.error.message, [savedKey]);
            }
            finalExitTimer = setTimeout(() => {
              if (!settled) {
                if (job.finalText && !job.error) {
                  job.autoFinalized = true;
                  const cPct = computeCacheHitPct(job.usage);
                  pushJobEvent(job, 'status', '✓ 热会话自动收口完成', `总计 ${job.usage.totalTokens} tok (输入缓存 ${cPct}%)`);
                  finish('completed');
                } else {
                  finish('timeout', job.error || `自动收口未产出正文，可复用 session_id=${job.sessionId} 续接`);
                }
                if (finChild?.pid) killProcessTree(finChild.pid);
              }
            }, 400);
            finalExitTimer.unref?.();
          }
          emitChanged(false);
        };

        finChild.stdout?.on('data', chunk => {
          finStdoutBuf += chunk.toString('utf8');
          let idx;
          while ((idx = finStdoutBuf.indexOf('\n')) >= 0) {
            const line = finStdoutBuf.slice(0, idx);
            finStdoutBuf = finStdoutBuf.slice(idx + 1);
            handleFinLine(line);
          }
        });
        finChild.on('error', err => {
          finish('timeout', `自动收口进程异常（${err.message}）；可复用 session_id=${job.sessionId} 续接`);
        });
        finChild.on('close', () => {
          if (finStdoutBuf.trim()) handleFinLine(finStdoutBuf.trim());
          if (settled) return;
          if (job.status === 'aborted') {
            finish('aborted', job.error || '用户手动中止');
            return;
          }
          if (!job.finalText && finAccumText.trim()) {
            job.finalText = redactSecrets(finAccumText, [savedKey]);
          }
          if (job.finalText && (finSawFinal || !job.error)) {
            job.autoFinalized = true;
            const cPct = computeCacheHitPct(job.usage);
            pushJobEvent(job, 'status', '✓ 热会话自动收口完成', `总计 ${job.usage.totalTokens} tok (输入缓存 ${cPct}%)`);
            finish('completed');
          } else {
            finish('timeout', job.error || `自动收口未能产出结果，已保留热会话 session_id=${job.sessionId}`);
          }
        });

        try {
          finChild.stdin?.write(AUTO_FINALIZE_PROMPT, 'utf8');
          finChild.stdin?.end();
        } catch {}
        return true;
      };

      // Branch A: Pure-Node OpenAI-Compatible API Agent Loop
      if (effBackend === 'openai-api') {
        const ac = new AbortController();
        runningProcs.set(jobId, { abortController: ac, pid: 0, job });
        emitChanged(true);

        killTimer = setTimeout(() => {
          if (settled) return;
          pushJobEvent(job, 'error', '执行超时，已自动中止', `超过 ${Math.round(effTimeoutMs / 1000)} 秒`);
          ac.abort(new Error(`执行超时（>${Math.round(effTimeoutMs / 1000)}s）`));
        }, effTimeoutMs + 2000);
        killTimer.unref?.();

        (async () => {
          const apiKey = getApiConnectionKey(matchedApiConn.id, configDir);
          const baseUrl = matchedApiConn.baseUrl;
          const isOfficialOpenAi = /^https:\/\/api\.openai\.com(\/|$)/i.test(baseUrl);
          const wireApi = matchedApiConn.wireApi === 'auto'
            ? (isOfficialOpenAi ? 'responses' : 'chat')
            : matchedApiConn.wireApi;
          const reasoningEffort = matchedApiConn.reasoningEffort || '';
          const result = await runOpenAiAgentLoop({
            wireApi,
            baseUrl,
            apiKey,
            model: effModel,
            reasoningEffort,
            prompt: composedPrompt,
            cwd: resolvedCwd,
            permissionMode: effPerm,
            sessionId: effectiveSessionId,
            isPing: effIsPing,
            sessionStore: httpSessionStore,
            autoFinalizePrompt: AUTO_FINALIZE_PROMPT,
            maxSteps: timeoutPlan.maxExplorationSteps,
            softTimeoutMs: timeoutPlan.softTimeoutMs,
            totalTimeoutMs: effTimeoutMs,
            proxyUrl: getProxyUrlSafe(),
            signal: ac.signal,
            httpRequestImpl,
            onSession: sid => {
              job.sessionId = sid;
              activeSessionIds.add(sid);
              job.phase = 'session_ready';
              emitChanged(false);
            },
            onPhase: (ph, stp) => {
              job.phase = ph;
              if (Number.isInteger(stp)) job.step = stp;
              emitChanged(false);
            },
            onEvent: (kind, title, detail) => {
              pushJobEvent(job, kind, title, detail);
              emitChanged(false);
            },
            onUsage: u => {
              if (!u) return;
              job.usage.inputTokens += Number(u.inputTokens) || 0;
              job.usage.outputTokens += Number(u.outputTokens) || 0;
              job.usage.cacheReadTokens += Number(u.cacheReadTokens) || 0;
              job.usage.cacheWriteTokens += Number(u.cacheWriteTokens) || 0;
              job.usage.totalTokens += Number(u.totalTokens) || 0;
              emitChanged(false);
            },
            onChangedFile: rel => {
              if (rel) recordedFiles.add(rel);
            },
          });
          job.sessionId = result.sessionId || job.sessionId;
          job.autoFinalized = Boolean(result.autoFinalized);
          if (result.finalText) job.finalText = redactSecrets(result.finalText, allSecretsToRedact());
          const cPct = computeCacheHitPct(job.usage);
          pushJobEvent(job, 'status', '执行完成', `总计 ${job.usage.totalTokens} tok (输入缓存 ${cPct}% · ${job.usage.cacheReadTokens}/${computePromptTokens(job.usage)})`);
          finish('completed');
        })().catch(err => {
          if (settled) return;
          if (job.status === 'aborted') {
            finish('aborted', job.error || '用户手动中止');
          } else if (/超时/.test(err?.message || '')) {
            finish('timeout', err.message);
          } else {
            const msg = err?.message || String(err);
            pushJobEvent(job, 'error', '执行失败', msg);
            finish('error', msg);
          }
        });
        return;
      }

      // Branch B: Official OpenAI Codex CLI (`codex exec --json`)
      if (effBackend === 'codex-cli') {
        try {
          child = spawn(spec.command, spec.args, {
            cwd: resolvedCwd,
            env: spec.env,
            shell: spec.shell,
            windowsHide: spec.windowsHide,
            detached: process.platform !== 'win32',
            stdio: ['pipe', 'pipe', 'pipe'],
          });
        } catch (err) {
          pushJobEvent(job, 'error', '启动失败', err.message);
          finish('error', `无法启动 codex 进程：${err.message}`);
          return;
        }
        job.pid = child.pid || 0;
        runningProcs.set(jobId, { child, pid: child.pid || 0, job });
        emitChanged(true);

        killTimer = setTimeout(() => {
          if (settled) return;
          const sidHint = job.sessionId ? `（已保留 Codex 会话 session_id=${job.sessionId}）` : '';
          pushJobEvent(job, 'error', '执行超时，已自动中止', `超过 ${Math.round(effTimeoutMs / 1000)} 秒${sidHint}`);
          killProcessTree(child.pid);
          finish('timeout', `Codex CLI 子代理执行超时（>${Math.round(effTimeoutMs / 1000)}s）${sidHint}`);
        }, effTimeoutMs);
        killTimer.unref?.();

        const handleCodexLine = line => {
          const ev = parseCodexJsonLine(line);
          if (!ev) return;
          if (ev.type === 'thread.started' && ev.thread_id) {
            job.sessionId = String(ev.thread_id);
            activeSessionIds.add(job.sessionId);
            job.phase = 'session_ready';
          } else if (ev.type === 'turn.started') {
            job.step += 1;
            job.phase = 'thinking';
          } else if (ev.type === 'item.started' && ev.item) {
            const it = ev.item;
            if (it.type === 'command_execution') {
              job.phase = 'tool:shell';
              pushJobEvent(job, 'tool_call', '调用工具 shell', String(it.command || '').slice(0, 220));
            } else if (it.type === 'mcp_tool_call') {
              job.phase = `tool:${it.tool || 'mcp'}`;
              pushJobEvent(job, 'tool_call', `调用工具 ${it.tool || 'mcp'}`, JSON.stringify(it.arguments || '').slice(0, 220));
            }
          } else if (ev.type === 'item.completed' && ev.item) {
            const it = ev.item;
            if (it.type === 'reasoning' && it.text) {
              pushJobEvent(job, 'thinking', `思考中 (Step ${job.step || 1})`, it.text);
            } else if (it.type === 'command_execution') {
              const okStr = it.exit_code === 0 ? '完成' : `exit ${it.exit_code ?? '?'}`;
              pushJobEvent(job, 'tool_result', `工具返回 (${okStr})`, String(it.aggregated_output || '').slice(0, 220));
            } else if (it.type === 'file_change') {
              const changes = Array.isArray(it.changes) ? it.changes : [];
              for (const ch of changes) {
                if (ch?.path) recordedFiles.add(String(ch.path));
              }
              pushJobEvent(job, 'tool_result', '文件已修改', changes.map(c => c.path).filter(Boolean).join(', '));
            } else if (it.type === 'agent_message' && it.text) {
              accumulatedText = String(it.text);
              job.finalText = redactSecrets(accumulatedText, allSecretsToRedact());
              job.phase = 'responding';
              pushJobEvent(job, 'text', '生成回复', accumulatedText);
            } else if (it.type === 'error' && it.message) {
              const errMsg = redactSecrets(String(it.message), allSecretsToRedact());
              if (/^(?:Reconnecting\.\.\.|Falling back from WebSockets)/i.test(errMsg)) {
                pushJobEvent(job, 'status', 'Codex 网络重连', errMsg);
              } else {
                job.error = errMsg;
                pushJobEvent(job, 'error', 'Codex 报错', job.error);
              }
            }
          } else if (ev.type === 'turn.completed') {
            sawFinal = true;
            job.error = '';
            if (ev.usage && typeof ev.usage === 'object') {
              const cached = Number(ev.usage.cached_input_tokens) || 0;
              const inRaw = Number(ev.usage.input_tokens) || 0;
              const outTok = Number(ev.usage.output_tokens) || 0;
              job.usage.inputTokens += Math.max(0, inRaw - cached);
              job.usage.cacheReadTokens += cached;
              job.usage.outputTokens += outTok;
              job.usage.totalTokens += inRaw + outTok;
            }
          } else if (ev.type === 'turn.failed' || ev.type === 'error') {
            const msg = redactSecrets(String(ev.error?.message || ev.message || 'Codex 执行失败'), allSecretsToRedact());
            if (ev.type === 'error' && /^Reconnecting\.\.\.|Falling back from WebSockets/i.test(msg)) {
              pushJobEvent(job, 'status', 'Codex 网络重连', msg);
            } else {
              job.error = msg;
              pushJobEvent(job, 'error', 'Codex 失败', job.error);
            }
          }
          emitChanged(false);
        };

        const codexStdoutDec = new StringDecoder('utf8');
        child.stdout?.on('data', chunk => {
          stdoutBuf += codexStdoutDec.write(chunk);
          let idx;
          while ((idx = stdoutBuf.indexOf('\n')) >= 0) {
            const line = stdoutBuf.slice(0, idx);
            stdoutBuf = stdoutBuf.slice(idx + 1);
            handleCodexLine(line);
          }
        });
        child.stderr?.on('data', chunk => {
          const txt = chunk.toString('utf8');
          stderrBuf = (stderrBuf + txt).slice(-4000);
          const cleaned = redactSecrets(txt.trim(), allSecretsToRedact());
          if (cleaned && /error|failed|unauthorized|401|403|429|limit|login/i.test(cleaned)) {
            pushJobEvent(job, 'stderr', 'Codex 诊断', cleaned);
            emitChanged(false);
          }
        });
        child.on('error', err => {
          pushJobEvent(job, 'error', 'Codex 进程异常', err.message);
          finish('error', err.message);
        });
        child.on('close', code => {
          stdoutBuf += codexStdoutDec.end();
          if (stdoutBuf.trim()) handleCodexLine(stdoutBuf.trim());
          if (settled) return;
          if (job.status === 'aborted') {
            finish('aborted', job.error || '用户手动中止');
            return;
          }
          if ((code === 0 || sawFinal) && !job.error) {
            const cPct = computeCacheHitPct(job.usage);
            pushJobEvent(job, 'status', '执行完成', `总计 ${job.usage.totalTokens} tok (输入缓存 ${cPct}% · ${job.usage.cacheReadTokens}/${computePromptTokens(job.usage)})`);
            finish('completed');
          } else {
            const fallbackErr = job.error || redactSecrets(stderrBuf.trim().split(/\r?\n/).slice(-3).join(' | '), allSecretsToRedact()) || `Codex 异常退出 (exit ${code})`;
            pushJobEvent(job, 'error', `失败 (exit ${code})`, fallbackErr);
            finish('error', fallbackErr);
          }
        });
        try {
          child.stdin?.write(composedPrompt, 'utf8');
          child.stdin?.end();
        } catch {}
        return;
      }

      // Branch C: DeepSeek Harness CLI (`dsh`)
      try {
        child = spawn(spec.command, spec.args, {
          cwd: resolvedCwd,
          env: spec.env,
          shell: spec.shell,
          windowsHide: spec.windowsHide,
          detached: process.platform !== 'win32',
          stdio: ['pipe', 'pipe', 'pipe'],
        });
      } catch (err) {
        pushJobEvent(job, 'error', '启动失败', err.message);
        finish('error', `无法启动 dsh 进程：${err.message}`);
        return;
      }

      job.pid = child.pid || 0;
      runningProcs.set(jobId, { child, pid: child.pid || 0, job });
      emitChanged(true);

      if (!effIsPing && timeoutPlan.canAutoFinalize) {
        softTimer = setTimeout(() => {
          if (settled || finalizing) return;
          if (job.sessionId && job.step >= 2) {
            startAutoFinalize(`探索耗时达 ${Math.round(timeoutPlan.softTimeoutMs / 1000)}s 软预算`);
          }
        }, timeoutPlan.softTimeoutMs);
        softTimer.unref?.();
      }

      killTimer = setTimeout(() => {
        if (settled || finalizing) return;
        const sidHint = job.sessionId ? `（已保留热会话 session_id=${job.sessionId}，可直接续接追问汇总）` : '';
        pushJobEvent(job, 'error', '执行超时，已自动中止', `超过 ${Math.round(effTimeoutMs / 1000)} 秒${sidHint}`);
        killProcessTree(child.pid);
        finish('timeout', `外部子代理执行超时（>${Math.round(effTimeoutMs / 1000)}s），已强杀进程树${sidHint}`);
      }, effTimeoutMs);
      killTimer.unref?.();

      const handleLine = line => {
        if (finalizing) return;
        const ev = parseDshJsonLine(line);
        if (!ev) return;
        if (ev.type === 'session' && ev.sessionId) {
          job.sessionId = String(ev.sessionId);
          job.phase = 'session_ready';
        } else if (ev.type === 'status') {
          if (ev.phase) job.phase = String(ev.phase);
          if (Number.isInteger(ev.step)) job.step = ev.step;
          if (ev.usage && typeof ev.usage === 'object') {
            job.usage.inputTokens += Number(ev.usage.inputTokens) || 0;
            job.usage.outputTokens += Number(ev.usage.outputTokens) || 0;
            job.usage.cacheReadTokens += Number(ev.usage.cacheReadTokens) || 0;
            job.usage.cacheWriteTokens += Number(ev.usage.cacheWriteTokens) || 0;
            job.usage.totalTokens += Number(ev.usage.totalTokens) || 0;
          }
          if (ev.reason?.kind === 'error' && ev.reason?.error?.message) {
            job.error = redactSecrets(ev.reason.error.message, [savedKey]);
            pushJobEvent(job, 'error', `运行报错 (${ev.reason.error.code || 'ERROR'})`, job.error);
          }
        } else if (ev.type === 'thinking' && ev.text) {
          job.phase = 'thinking';
          pushJobEvent(job, 'thinking', `思考中 (Step ${job.step || 1})`, ev.text);
        } else if (ev.type === 'tool_call') {
          toolCallCount += 1;
          job.phase = `tool:${ev.tool || 'call'}`;
          const argPreview = ev.input ? JSON.stringify(ev.input).slice(0, 220) : '';
          pushJobEvent(job, 'tool_call', `调用工具 ${ev.tool || ''}`, argPreview);
        } else if (ev.type === 'tool_result') {
          const okStr = ev.status === 'completed' ? '完成' : String(ev.status || '');
          pushJobEvent(job, 'tool_result', `工具返回 (${okStr})`, String(ev.result || '').slice(0, 220));
          // Prevent runaway scope-creep loops (e.g. reading 20+ unrelated files until timeout)
          if (
            !effIsPing
            && timeoutPlan.canAutoFinalize
            && job.sessionId
            && job.step >= timeoutPlan.maxExplorationSteps
            && toolCallCount >= timeoutPlan.maxExplorationSteps
            && (Date.now() - job.startedAt) >= 60_000
          ) {
            startAutoFinalize(`已达探索步数上限 (${job.step} 步)`);
            return;
          }
        } else if (ev.type === 'text' && ev.text) {
          accumulatedText += String(ev.text);
          job.phase = 'responding';
          pushJobEvent(job, 'text', '生成回复', String(ev.text));
        } else if (ev.type === 'final') {
          sawFinal = true;
          if (ev.sessionId) job.sessionId = String(ev.sessionId);
          if (typeof ev.text === 'string' && ev.text.length > 0) {
            job.finalText = redactSecrets(ev.text, [savedKey]);
          }
          if (ev.reason?.kind === 'error' && ev.reason?.error?.message) {
            job.error = redactSecrets(ev.reason.error.message, [savedKey]);
          }
          // Desktop connector plugins (e.g. WorkBuddy) may hold open heartbeat timers after final;
          // settle cleanly and terminate the helper child if it doesn't exit within 400ms.
          finalExitTimer = setTimeout(() => {
            if (!settled && !finalizing) {
              const okFinal = ev.reason?.kind !== 'error' && !job.error;
              if (okFinal) {
                const cPct = computeCacheHitPct(job.usage);
                pushJobEvent(job, 'status', '执行完成', `总计 ${job.usage.totalTokens} tok (输入缓存 ${cPct}% · ${job.usage.cacheReadTokens}/${computePromptTokens(job.usage)})`);
                finish('completed');
              } else {
                finish('error', job.error || '执行返回错误');
              }
              killProcessTree(child.pid);
            }
          }, 400);
          finalExitTimer.unref?.();
        }
        emitChanged(false);
      };

      const dshStdoutDec = new StringDecoder('utf8');
      child.stdout?.on('data', chunk => {
        if (finalizing) return;
        stdoutBuf += dshStdoutDec.write(chunk);
        let idx;
        while ((idx = stdoutBuf.indexOf('\n')) >= 0) {
          const line = stdoutBuf.slice(0, idx);
          stdoutBuf = stdoutBuf.slice(idx + 1);
          handleLine(line);
        }
      });

      child.stderr?.on('data', chunk => {
        if (finalizing) return;
        const txt = chunk.toString('utf8');
        stderrBuf = (stderrBuf + txt).slice(-4000);
        const cleaned = redactSecrets(txt.trim(), [savedKey]);
        if (cleaned && /MISSING_CREDENTIAL|AUTH:|UNKNOWN_MODEL|INVALID_REQUEST|error|failed/i.test(cleaned)) {
          pushJobEvent(job, 'stderr', '诊断信息', cleaned);
          emitChanged(false);
        }
      });

      child.on('error', err => {
        if (finalizing) return;
        pushJobEvent(job, 'error', '进程异常', err.message);
        finish('error', err.message);
      });

      child.on('close', code => {
        if (finalizing) return;
        stdoutBuf += dshStdoutDec.end();
        if (stdoutBuf.trim()) handleLine(stdoutBuf.trim());
        if (settled || finalizing) return;
        if (job.status === 'aborted') {
          finish('aborted', job.error || '用户手动中止');
          return;
        }
        if ((code === 0 || sawFinal) && !job.error) {
          const cPct = computeCacheHitPct(job.usage);
          pushJobEvent(job, 'status', '执行完成', `总计 ${job.usage.totalTokens} tok (输入缓存 ${cPct}% · ${job.usage.cacheReadTokens}/${computePromptTokens(job.usage)})`);
          finish('completed');
        } else {
          const fallbackErr = job.error || redactSecrets(stderrBuf.trim().split(/\r?\n/).slice(-3).join(' | '), [savedKey]) || `进程异常退出 (exit ${code})`;
          pushJobEvent(job, 'error', `失败 (exit ${code})`, fallbackErr);
          finish('error', fallbackErr);
        }
      });

      try {
        child.stdin?.write(composedPrompt, 'utf8');
        child.stdin?.end();
      } catch {}
    });

    if (isAsync) {
      return { ok: true, async: true, job: formatJobSummary(job) };
    }

    const effectiveSyncWaitMs = Number(syncWaitMs) > 0
      ? Math.min(timeoutPlan.totalMs, Math.round(Number(syncWaitMs)))
      : 0;
    const finalSnap = effectiveSyncWaitMs > 0
      ? await Promise.race([
          completionPromise,
          new Promise(resolvePromise => {
            const t = setTimeout(() => resolvePromise(null), effectiveSyncWaitMs);
            t.unref?.();
          }),
        ])
      : await completionPromise;

    if (!finalSnap) {
      pushJobEvent(
        job,
        'status',
        `同步等待已于 ${Math.round(effectiveSyncWaitMs / 1000)}s 安全返回（防宿主 180s MCP 超时）`,
        `任务仍在后台运行，请调用 dsh_status(job_id="${job.jobId}", wait_seconds=60) 回收最终结果，不要重试 dsh_run`,
      );
      emitChanged(false);
      return {
        ok: true,
        stillRunning: true,
        job: formatJobSummary(job),
        error: '',
      };
    }

    return {
      ok: finalSnap.status === 'completed',
      job: finalSnap,
      error: finalSnap.error || '',
    };
  };

  const stopJob = jobId => {
    const id = String(jobId || '').trim();
    const rec = runningProcs.get(id);
    if (!rec) {
      const existing = jobs.get(id);
      if (existing) return { ok: true, alreadyEnded: true, job: formatJobSummary(existing) };
      return { ok: false, error: '未找到正在运行的任务' };
    }
    rec.job.status = 'aborted';
    rec.job.error = '用户已手动中止该外部子代理任务';
    pushJobEvent(rec.job, 'error', '用户手动中止', rec.abortController ? '正在中止网络请求与工具循环...' : '正在终止子进程树...');
    if (rec.abortController) {
      try { rec.abortController.abort(new Error('用户已手动中止该外部子代理任务')); } catch {}
    }
    if (rec.pid) killProcessTree(rec.pid);
    emitChanged(true);
    return { ok: true, stopped: true, job: formatJobSummary(rec.job) };
  };

  const stopAllJobs = () => {
    const ids = [...runningProcs.keys()];
    for (const id of ids) stopJob(id);
    return { ok: true, stoppedCount: ids.length };
  };

  const ping = async ({ provider = '', model = '', modelKey = '', authMode = '' } = {}) => {
    const started = Date.now();
    const res = await runTask({
      task: 'Reply with ONLY the single word PONG and do not call any tools.',
      role: '连通性测试',
      permissionMode: 'read-only',
      provider,
      model,
      modelKey,
      authMode,
      fromPanel: true,
      isPing: true,
      newSession: true,
      timeoutSec: 45,
    });
    const ok = Boolean(res.ok && /\bPONG\b/i.test(res.job?.finalText || ''));
    lastPingResult = {
      ok,
      at: Date.now(),
      latencyMs: Date.now() - started,
      provider: res.job?.provider || provider || '',
      model: res.job?.model || model || '',
      modelName: res.job?.modelName || res.job?.model || '',
      isFreeModel: Boolean(res.job?.isFreeModel),
      sessionId: res.job?.sessionId || '',
      reply: (res.job?.finalText || '').slice(0, 80),
      error: ok ? '' : (res.error || res.job?.error || '未收到 PONG 回复'),
    };
    emitChanged(true);
    return lastPingResult;
  };

  const launchDesktopApp = () => {
    const detected = detect({ force: true });
    if (detected.exePath && existsSync(detected.exePath)) {
      try {
        const child = spawn(detected.exePath, [], {
          detached: true,
          stdio: 'ignore',
          windowsHide: false,
        });
        child.unref?.();
        return { ok: true, message: '已唤起 DeepSeek Harness 桌面版，登录后返回本面板点击「重新扫描」与「测试连通」即可' };
      } catch (err) {
        return { ok: false, error: `启动 DeepSeek Harness 失败：${err.message}` };
      }
    }
    return { ok: false, error: '未在本机检测到 DeepSeek Harness 桌面程序，请先安装或手动指定路径' };
  };

  const listJobs = ({ conversationId = '', limit = 15 } = {}) => {
    const cid = String(conversationId || '').trim();
    const all = [...jobs.values()].sort((a, b) => (b.startedAt || 0) - (a.startedAt || 0));
    const filtered = cid ? all.filter(j => !j.conversationId || j.conversationId === cid) : all;
    return filtered.slice(0, Math.max(1, Math.min(30, Number(limit) || 15))).map(formatJobSummary);
  };

  const clearFinishedJobs = (conversationId = '') => {
    const cid = String(conversationId || '').trim();
    for (const [id, job] of jobs.entries()) {
      if (job.status === 'running') continue;
      if (!cid || job.conversationId === cid) jobs.delete(id);
    }
    persistHistory();
    emitChanged(true);
    return { ok: true };
  };

  const resetStickySessions = (conversationId = '') => {
    httpSessionStore.clear();
    mutateExtSubagentState(cur => {
      const cid = String(conversationId || cur.activeConversationId || '').trim();
      const nextConvs = { ...(cur.conversations || {}) };
      if (cid && nextConvs[cid]) {
        nextConvs[cid] = { ...nextConvs[cid], stickySessions: {}, lastSessionId: '' };
      } else if (!cid) {
        for (const k of Object.keys(nextConvs)) {
          nextConvs[k] = { ...nextConvs[k], stickySessions: {}, lastSessionId: '' };
        }
      }
      return { ...cur, conversations: nextConvs };
    }, statePath);
    emitChanged(true);
    return { ok: true };
  };

  const upsertApiConnection = ({
    id = '',
    name = '',
    baseUrl = '',
    apiKey = undefined,
    clearApiKey = false,
    wireApi = 'auto',
    reasoningEffort = '',
    models = undefined,
    enabled = true,
  } = {}) => {
    const normalizedUrl = normalizeOpenAiBaseUrl(baseUrl);
    let slug = sanitizeConnSlug(id || name, '');
    if (!slug) {
      try {
        const u = new URL(normalizedUrl);
        slug = sanitizeConnSlug(u.hostname.replace(/^www\./, ''), '');
      } catch {}
    }
    if (!slug) slug = `custom-${randomBytes(3).toString('hex')}`;
    const curState = readExtSubagentState(statePath);
    const existing = (curState.apiConnections || []).find(c => c.id === slug);
    const nextModels = Array.isArray(models)
      ? models
      : (existing?.models || []);
    const nextEntry = {
      id: slug,
      name: String(name || existing?.name || slug).trim().slice(0, 40) || slug,
      baseUrl: normalizedUrl,
      wireApi: ['auto', 'chat', 'responses'].includes(wireApi) ? wireApi : (existing?.wireApi || 'auto'),
      reasoningEffort: ['', 'none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'].includes(reasoningEffort)
        ? reasoningEffort
        : (existing?.reasoningEffort || ''),
      models: nextModels,
      enabled: enabled !== false,
    };
    const merged = sanitizeApiConnections([
      ...(curState.apiConnections || []).filter(c => c.id !== slug),
      nextEntry,
    ]);
    if (clearApiKey) {
      saveApiConnectionKey(slug, '', configDir);
    } else if (typeof apiKey === 'string' && apiKey.trim()) {
      saveApiConnectionKey(slug, apiKey.trim(), configDir);
    }
    const nextState = mutateExtSubagentState(cur => ({ ...cur, apiConnections: merged }), statePath);
    cachedCatalog = null;
    emitChanged(true);
    return { ok: true, id: slug, connections: nextState.apiConnections };
  };

  const deleteApiConnection = connId => {
    const slug = sanitizeConnSlug(connId, '');
    if (!slug) return { ok: false, error: '无效的连接 ID' };
    deleteApiConnectionKey(slug, configDir);
    const nextState = mutateExtSubagentState(cur => ({
      ...cur,
      apiConnections: (cur.apiConnections || []).filter(c => c.id !== slug),
    }), statePath);
    cachedCatalog = null;
    emitChanged(true);
    return { ok: true, id: slug, connections: nextState.apiConnections };
  };

  const discoverApiConnectionModels = async ({ connId = '', baseUrl = '', apiKey = '' } = {}) => {
    const slug = sanitizeConnSlug(connId, '');
    const curState = readExtSubagentState(statePath);
    const existing = slug ? (curState.apiConnections || []).find(c => c.id === slug) : null;
    const effUrl = String(baseUrl || existing?.baseUrl || '').trim();
    if (!effUrl) throw new Error('请先填写有效的 API Base URL');
    const effKey = String(apiKey || '').trim() || (slug ? getApiConnectionKey(slug, configDir) : '');
    const models = await discoverOpenAiModels({
      baseUrl: effUrl,
      apiKey: effKey,
      proxyUrl: getProxyUrlSafe(),
      requestJsonImpl,
    });
    if (existing) {
      const updated = (curState.apiConnections || []).map(c => c.id === slug ? { ...c, models } : c);
      mutateExtSubagentState(cur => ({ ...cur, apiConnections: sanitizeApiConnections(updated) }), statePath);
      cachedCatalog = null;
      emitChanged(true);
    }
    return { ok: true, connId: slug, models, count: models.length };
  };

  const getSnapshot = (conversationId = '', { forceDetect = false, strictConversation = false } = {}) => {
    const state = readExtSubagentState(statePath);
    const explicitCid = String(conversationId || '').trim();
    const cid = strictConversation ? explicitCid : String(explicitCid || state.activeConversationId || '').trim();
    const toggle = getConversationToggleState(state, cid, { strictConversation });
    const detected = detect({ force: forceDetect });
    const codexDetected = detectCodex({ force: forceDetect });
    const catalog = getCatalog({ force: forceDetect });
    const effTarget = pickDefaultModelTarget(state, catalog);
    const effBackend = resolveBackendForProvider(effTarget.provider, state.backend);
    const effAllowedKeys = getEffectiveAllowedModelKeys(state, catalog);
    const apiConnectionsView = (state.apiConnections || []).map(c => {
      const savedK = getApiConnectionKey(c.id, configDir);
      let isLocal = false;
      try { isLocal = isLocalOrPrivateHost(new URL(c.baseUrl).hostname); } catch {}
      return {
        ...c,
        provider: `api-${c.id}`,
        isLocal,
        hasApiKey: Boolean(savedK),
        apiKeyMasked: savedK ? maskSecret(savedK) : '',
      };
    });
    const anyApiReady = apiConnectionsView.some(c => c.enabled !== false && (c.models || []).length > 0);
    const anyBackendReady = Boolean(detected.installed || codexDetected.installed || anyApiReady);
    const convJobs = listJobs({ conversationId: cid, limit: 12 });
    const allJobs = listJobs({ conversationId: '', limit: 16 });
    const runningJobs = allJobs.filter(j => j.status === 'running');
    const convMeta = cid && state.conversations?.[cid] ? state.conversations[cid] : null;

    // Accurate prompt-input cache metrics (exclude Ping health-checks & exclude outputTokens from denominator)
    const isRealJob = j => !j.isPing && j.role !== '连通性测试' && (j.status === 'completed' || (j.usage?.totalTokens || 0) > 0);
    const allMemJobs = [...jobs.values()].sort((a, b) => (b.startedAt || 0) - (a.startedAt || 0));
    const strictConvJobs = cid ? allMemJobs.filter(j => j.conversationId === cid) : allMemJobs;
    const convRealJobs = strictConvJobs.filter(isRealJob);
    const allRealJobs = allMemJobs.filter(isRealJob);

    let convRealTok = 0;
    let convRealPrompt = 0;
    let convRealCache = 0;
    for (const j of convRealJobs) {
      convRealTok += Number(j.usage?.totalTokens) || 0;
      convRealPrompt += computePromptTokens(j.usage);
      convRealCache += Number(j.usage?.cacheReadTokens) || 0;
    }
    const convUseMeta = (Number(convMeta?.totalPromptTokens) || 0) > convRealPrompt;
    const effConvPrompt = convUseMeta ? Number(convMeta.totalPromptTokens) : convRealPrompt;
    const effConvCache = convUseMeta ? Number(convMeta.totalCacheReadTokens) : convRealCache;
    const effConvTok = convUseMeta ? Number(convMeta.totalTokens) : convRealTok;
    const effConvRuns = convUseMeta ? Number(convMeta.totalRuns) : convRealJobs.length;
    const latestConvReal = convRealJobs.find(j => computePromptTokens(j.usage) > 0);
    const convLastHitPct = latestConvReal
      ? computeCacheHitPct(latestConvReal.usage)
      : (Number(convMeta?.lastCacheHitPct) || 0);
    const convHitPct = effConvPrompt > 0 ? Math.min(100, Math.round((effConvCache / effConvPrompt) * 100)) : 0;

    let totRealTok = 0;
    let totRealPrompt = 0;
    let totRealCache = 0;
    for (const j of allRealJobs) {
      totRealTok += Number(j.usage?.totalTokens) || 0;
      totRealPrompt += computePromptTokens(j.usage);
      totRealCache += Number(j.usage?.cacheReadTokens) || 0;
    }
    let metaPromptAll = 0;
    let metaCacheAll = 0;
    let metaTokAll = 0;
    let metaRunsAll = 0;
    for (const c of Object.values(state.conversations || {})) {
      if (Number(c.totalPromptTokens) > 0) {
        metaPromptAll += Number(c.totalPromptTokens) || 0;
        metaCacheAll += Number(c.totalCacheReadTokens) || 0;
        metaTokAll += Number(c.totalTokens) || 0;
        metaRunsAll += Number(c.totalRuns) || 0;
      }
    }
    const totUseMeta = metaPromptAll > totRealPrompt;
    const effTotPrompt = totUseMeta ? metaPromptAll : totRealPrompt;
    const effTotCache = totUseMeta ? metaCacheAll : totRealCache;
    const effTotTok = totUseMeta ? metaTokAll : totRealTok;
    const effTotRuns = totUseMeta ? metaRunsAll : allRealJobs.length;
    const latestAllReal = allRealJobs.find(j => computePromptTokens(j.usage) > 0);
    const totLastHitPct = latestAllReal ? computeCacheHitPct(latestAllReal.usage) : convLastHitPct;
    const totHitPct = effTotPrompt > 0 ? Math.min(100, Math.round((effTotCache / effTotPrompt) * 100)) : 0;

    const nowMs = Date.now();
    const warmSessions = Object.entries(convMeta?.stickySessions || {})
      .map(([key, sv]) => {
        const ageMs = Math.max(0, nowMs - (Number(sv.updatedAt) || 0));
        return {
          key,
          sessionId: sv.sessionId,
          modelKey: sv.modelKey || '',
          roleId: sv.roleId || '',
          permissionMode: sv.permissionMode || 'read-only',
          turns: Number(sv.turns) || 1,
          totalTokens: Number(sv.totalTokens) || 0,
          ageSec: Math.round(ageMs / 1000),
          remainSec: Math.max(0, Math.round((STICKY_SESSION_TTL_MS - ageMs) / 1000)),
        };
      })
      .filter(s => s.remainSec > 0 && s.totalTokens < STICKY_SESSION_MAX_TOKENS && s.turns < STICKY_SESSION_MAX_TURNS)
      .sort((a, b) => a.ageSec - b.ageSec);

    return {
      ...toggle,
      sessionOverrides: { ...(state.sessionOverrides || {}) },
      pendingDraftOverride: getFreshDraftOverride(state),
      backend: state.backend,
      effectiveBackend: effBackend,
      backends: EXT_SUBAGENT_BACKENDS,
      routingPolicies: MODEL_ROUTING_POLICIES,
      orchestrationModes: ORCHESTRATION_MODES,
      modelRoutingPolicy: state.modelRoutingPolicy,
      orchestrationMode: state.orchestrationMode,
      autoSessionReuse: state.autoSessionReuse !== false,
      imageChannelMode: state.imageChannelMode || (state.lockImageRole === true ? 'dsh-image' : 'default'),
      lockImageRole: state.lockImageRole === true,
      customDirective: state.customDirective || '',
      allowedModels: state.allowedModels,
      effectiveAllowedModels: effAllowedKeys,
      rolePresets: state.rolePresets,
      dshCliPath: state.dshCliPath,
      codexCliPath: state.codexCliPath,
      apiConnections: apiConnectionsView,
      apiPresets: OPENAI_API_PRESETS,
      dshAuthMode: state.dshAuthMode,
      dshProvider: effTarget.provider,
      dshModel: effTarget.model,
      dshModelKey: makeModelKey(effTarget.provider, effTarget.model),
      dshModelMeta: effTarget.meta,
      permissionMode: state.permissionMode,
      timeoutSec: state.timeoutSec,
      maxConcurrent: state.maxConcurrent,
      cooldownSec: state.cooldownSec,
      circuitBreakers: getActiveBreakers(),
      warmSessions,
      catalog: {
        providers: catalog.providers,
        models: catalog.models,
        freeCount: catalog.freeModels.length,
        totalCount: catalog.models.length,
        desktopDefault: catalog.desktopDefault,
      },
      activeWorkspacePath: convMeta?.cwd || state.activeWorkspacePath || '',
      lastSessionId: convMeta?.lastSessionId || warmSessions[0]?.sessionId || '',
      convStats: {
        runs: effConvRuns,
        pingRuns: allMemJobs.filter(j => (!cid || !j.conversationId || j.conversationId === cid) && (j.isPing || j.role === '连通性测试')).length,
        tokens: effConvTok,
        promptTokens: effConvPrompt,
        cacheReadTokens: effConvCache,
        cacheHitPct: convHitPct,
        lastCacheHitPct: convLastHitPct,
      },
      totalStats: {
        runs: effTotRuns,
        tokens: effTotTok,
        promptTokens: effTotPrompt,
        cacheReadTokens: effTotCache,
        cacheHitPct: totHitPct,
        lastCacheHitPct: totLastHitPct,
      },
      detected,
      codexDetected,
      anyBackendReady,
      lastPing: lastPingResult,
      bridgeReady: Boolean(bridgeInfo?.port),
      runningCount: runningJobs.length,
      convJobs,
      strictConvJobs: strictConvJobs.slice(0, 20).map(formatJobSummary),
      recentJobs: allJobs,
    };
  };

  const startBridge = () => new Promise(resolveBridge => {
    if (bridgeServer) {
      resolveBridge(bridgeInfo);
      return;
    }
    const token = randomBytes(24).toString('hex');
    const srv = http.createServer(async (req, res) => {
      const sendJson = (code, obj) => {
        const body = JSON.stringify(obj);
        res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' });
        res.end(body);
      };
      if (req.headers['x-bridge-token'] !== token) {
        sendJson(403, { ok: false, error: 'Forbidden' });
        return;
      }
      let payload = {};
      if (req.method === 'POST') {
        const chunks = [];
        for await (const c of req) chunks.push(c);
        const raw = Buffer.concat(chunks).toString('utf8');
        if (raw.trim()) {
          try { payload = JSON.parse(raw); } catch {
            sendJson(400, { ok: false, error: 'Invalid JSON' });
            return;
          }
        }
      }
      const urlPath = (req.url || '').split('?')[0];
      try {
        if (urlPath === '/bridge/health') {
          sendJson(200, { ok: true, pid: process.pid, runningCount: countRunning() });
        } else if (urlPath === '/bridge/info') {
          sendJson(200, { ok: true, snapshot: getSnapshot(payload.conversationId || '') });
        } else if (urlPath === '/bridge/run') {
          const bridgePayload = (!payload.fromPanel && !payload.async && !(Number(payload.syncWaitMs) > 0))
            ? { ...payload, syncWaitMs: MCP_SAFE_SYNC_WAIT_MS }
            : payload;
          const result = await runTask(bridgePayload);
          sendJson(200, result);
        } else if (urlPath === '/bridge/status') {
          const id = String(payload.jobId || '').trim();
          const waitSec = Math.max(0, Math.min(120, Number(payload.waitSeconds) || 0));
          if (id) {
            const snap = waitSec > 0 ? await waitForJob(id, waitSec * 1000) : (jobs.get(id) ? formatJobSummary(jobs.get(id)) : null);
            sendJson(200, snap ? { ok: true, job: snap } : { ok: false, error: `未找到任务 ${id}` });
          } else {
            sendJson(200, { ok: true, jobs: listJobs({ conversationId: payload.conversationId || '', limit: 15 }) });
          }
        } else if (urlPath === '/bridge/stop') {
          sendJson(200, stopJob(payload.jobId || ''));
        } else if (urlPath === '/bridge/reset-sessions') {
          sendJson(200, resetStickySessions(payload.conversationId || ''));
        } else {
          sendJson(404, { ok: false, error: 'Not Found' });
        }
      } catch (err) {
        sendJson(500, { ok: false, error: err?.message || String(err) });
      }
    });
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      bridgeServer = srv;
      bridgeInfo = { port: addr.port, token, pid: process.pid, updatedAt: Date.now() };
      try {
        writeJsonAtomic(bridgePath, bridgeInfo, 0o600);
        if (process.platform !== 'win32') chmodSync(bridgePath, 0o600);
      } catch {}
      resolveBridge(bridgeInfo);
    });
    srv.on('error', () => { resolveBridge(null); });
  });

  const stopBridge = async () => {
    stopAllJobs();
    if (notifyTimer) { clearTimeout(notifyTimer); notifyTimer = null; }
    try {
      const cur = readBridgeConnection(configDir);
      if (cur && cur.pid === process.pid && existsSync(bridgePath)) unlinkSync(bridgePath);
    } catch {}
    if (bridgeServer) {
      await new Promise(r => bridgeServer.close(() => r()));
      bridgeServer = null;
      bridgeInfo = null;
    }
  };

  return {
    statePath,
    syncFromSettings,
    readState: () => readExtSubagentState(statePath),
    updateState: patch => {
      const next = updateExtSubagentState(patch, statePath);
      if (patch && 'dshCliPath' in patch) cachedDetect = null;
      if (patch && 'codexCliPath' in patch) cachedCodexDetect = null;
      if (patch && ('backend' in patch || 'apiConnections' in patch)) {
        cachedCatalog = null;
      }
      emitChanged(true);
      return next;
    },
    setConversationOverride: (convId, mode) => {
      const next = setConversationOverride(convId, mode, statePath);
      emitChanged(true);
      return next;
    },
    setDraftOverride: mode => {
      const next = setDraftOverride(mode, statePath);
      emitChanged(true);
      return next;
    },
    saveApiKey: key => {
      const res = saveDshApiKey(key, configDir);
      cachedDetect = null;
      emitChanged(true);
      return res;
    },
    upsertApiConnection,
    deleteApiConnection,
    discoverApiConnectionModels,
    detect,
    detectCodex,
    getCatalog,
    resetCircuitBreaker,
    resetStickySessions,
    runTask,
    waitForJob,
    stopJob,
    stopAllJobs,
    ping,
    launchDesktopApp,
    listJobs,
    getConvJobCounts: () => {
      const counts = {};
      for (const j of jobs.values()) {
        if (!j?.conversationId) continue;
        if (j.isPing || j.role === '连通性测试') continue;
        counts[j.conversationId] = (counts[j.conversationId] || 0) + 1;
      }
      return counts;
    },
    clearFinishedJobs,
    getSnapshot,
    startBridge,
    stopBridge,
  };
}

function summarizeDshInternalTools(events) {
  const counts = new Map();
  let total = 0;
  for (const ev of Array.isArray(events) ? events : []) {
    if (ev?.kind !== 'tool_call') continue;
    total += 1;
    const m = /^调用工具\s+(.+)$/.exec(String(ev.title || '').trim());
    const name = (m ? m[1] : String(ev.title || 'tool')).trim().slice(0, 32);
    counts.set(name, (counts.get(name) || 0) + 1);
  }
  const summary = [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([k, n]) => `${k}×${n}`)
    .join(', ');
  return { total, summary };
}

function fmtCompactTok(n) {
  const v = Number(n) || 0;
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(2)}M`;
  if (v >= 1_000) return `${(v / 1_000).toFixed(1)}K`;
  return String(Math.round(v));
}

/**
 * Merge Antigravity main-model SQLite attribution with DSH external subagent jobs
 * into a unified per-conversation task monitor snapshot.
 */
export function buildTaskMonitorSnapshot({ mainAttr = null, dshSnapshot = null } = {}) {
  const cid = String(mainAttr?.conversationId || dshSnapshot?.conversationId || '').trim();
  const main = {
    conversationId: cid,
    title: mainAttr?.title || (cid ? cid.slice(0, 8) : '当前会话'),
    workspace: mainAttr?.workspace || '全局对话',
    modelName: mainAttr?.modelName || '',
    requests: Number(mainAttr?.requests) || 0,
    turns: Number(mainAttr?.turns) || 0,
    totalTokens: Number(mainAttr?.totalTokens) || 0,
    uncachedIn: Number(mainAttr?.uncachedIn) || 0,
    cachedIn: Number(mainAttr?.cachedIn) || 0,
    totalOut: Number(mainAttr?.totalOut) || 0,
    thinkTokens: Number(mainAttr?.thinkTokens) || 0,
    replyTokens: Number(mainAttr?.replyTokens) || 0,
    cacheHitPct: Number(mainAttr?.cacheHitPct) || 0,
    costUsd: Number(mainAttr?.costUsd) || 0,
    savedUsd: Number(mainAttr?.savedUsd) || 0,
    activeSec: Number(mainAttr?.activeSec) || 0,
    avgSpeed: mainAttr?.avgSpeed ?? null,
    avgTtft: mainAttr?.avgTtft ?? null,
    directToolCount: Number(mainAttr?.directToolCount) || 0,
    dshDispatchCount: Number(mainAttr?.dshDispatchCount) || 0,
    builtinSubagentCount: Number(mainAttr?.builtinSubagentCount) || 0,
    categoryCounts: {
      read: 0,
      edit: 0,
      command: 0,
      search: 0,
      builtinSubagent: 0,
      dshSubagent: 0,
      other: 0,
      ...(mainAttr?.categoryCounts || {}),
    },
  };

  const rawJobs = Array.isArray(dshSnapshot?.strictConvJobs)
    ? dshSnapshot.strictConvJobs
    : (Array.isArray(dshSnapshot?.convJobs)
      ? dshSnapshot.convJobs.filter(j => !cid || j.conversationId === cid)
      : []);
  const realJobs = rawJobs.filter(j => !j.isPing && j.role !== '连通性测试');

  let dshTotalTok = 0;
  let dshPromptTok = 0;
  let dshCacheRead = 0;
  let dshOutputTok = 0;
  let dshDurMs = 0;
  let dshAutoRuns = 0;
  let dshManualRuns = 0;
  let dshFreeRuns = 0;
  let dshInternalOps = 0;
  const modelsUsed = new Set();
  const rolesUsed = new Set();

  for (const j of realJobs) {
    const u = j.usage || {};
    dshTotalTok += Number(u.totalTokens) || 0;
    dshPromptTok += computePromptTokens(u);
    dshCacheRead += Number(u.cacheReadTokens) || 0;
    dshOutputTok += Number(u.outputTokens) || 0;
    dshDurMs += Math.max(0, Number(j.durationMs) || 0);
    if (j.fromPanel) dshManualRuns += 1;
    else dshAutoRuns += 1;
    if (j.isFreeModel) dshFreeRuns += 1;
    if (j.model) modelsUsed.add(`${j.provider ? j.provider + '::' : ''}${j.model}`);
    if (j.role) rolesUsed.add(j.role);
    dshInternalOps += summarizeDshInternalTools(j.events).total;
  }

  // Fallback to persisted conversation totals if memory history was trimmed/cleared
  const convStats = dshSnapshot?.convStats || {};
  if (realJobs.length === 0 && (Number(convStats.runs) || 0) > 0) {
    dshTotalTok = Number(convStats.tokens) || 0;
    dshPromptTok = Number(convStats.promptTokens) || 0;
    dshCacheRead = Number(convStats.cacheReadTokens) || 0;
    dshAutoRuns = Math.max(dshAutoRuns, main.dshDispatchCount || Number(convStats.runs) || 0);
  }

  const dshRuns = Math.max(realJobs.length, Number(convStats.runs) || 0, main.dshDispatchCount);
  const dshCacheHitPct = dshPromptTok > 0
    ? Math.min(100, Math.round((dshCacheRead / dshPromptTok) * 100))
    : (Number(convStats.cacheHitPct) || 0);

  const dsh = {
    enabled: Boolean(dshSnapshot?.effective),
    runs: dshRuns,
    autoTriggeredRuns: Math.max(dshAutoRuns, main.dshDispatchCount),
    manualRuns: dshManualRuns,
    triggeredProactively: dshAutoRuns > 0 || main.dshDispatchCount > 0,
    totalTokens: dshTotalTok,
    promptTokens: dshPromptTok,
    cacheReadTokens: dshCacheRead,
    outputTokens: dshOutputTok,
    cacheHitPct: dshCacheHitPct,
    freeRuns: dshFreeRuns,
    totalDurationSec: Math.round((dshDurMs / 1000) * 10) / 10,
    internalToolCalls: dshInternalOps,
    modelsUsed: [...modelsUsed],
    rolesUsed: [...rolesUsed],
  };

  // Build unified attribution timeline (Main direct actions vs DSH delegated jobs)
  const timeline = [];
  const mainActions = Array.isArray(mainAttr?.actions) ? mainAttr.actions : [];
  const hasRichDshJobs = realJobs.length > 0;
  for (const act of mainActions) {
    // Skip raw SQLite dsh_run step when we already have enriched DSH job cards in memory (avoids duplicate entries)
    if (act.category === 'dshSubagent' && hasRichDshJobs && act.isDshRun) continue;
    timeline.push({
      id: `main-${act.idx || timeline.length}`,
      atMs: act.atMs || 0,
      actor: act.category === 'dshSubagent' ? 'main->dsh' : 'main',
      category: act.category || 'other',
      icon: act.icon || '⚙',
      title: act.label || act.effectiveName || '主模型操作',
      detail: act.detail || '',
      durationSec: act.durationSec || 0,
    });
  }
  for (const j of realJobs) {
    const it = summarizeDshInternalTools(j.events);
    const u = j.usage || {};
    const pTok = computePromptTokens(u);
    const cPct = computeCacheHitPct(u);
    const modelTag = `${j.provider ? j.provider + '::' : ''}${j.model || ''}`;
    timeline.push({
      id: `dsh-${j.jobId}`,
      atMs: j.startedAt || 0,
      actor: j.fromPanel ? 'user->dsh' : 'main->dsh',
      category: 'dshSubagent',
      icon: j.fromPanel ? '🎛️' : '🤖',
      title: `${j.fromPanel ? '用户派发' : '主模型主动派发'} DSH · ${j.role || '子代理'}`,
      detail: j.taskPreview || '',
      model: modelTag,
      isFreeModel: Boolean(j.isFreeModel),
      status: j.status || 'completed',
      sessionReuseMode: j.sessionReuseMode || 'fresh',
      durationSec: Math.round(((j.durationMs || 0) / 1000) * 10) / 10,
      tokens: Number(u.totalTokens) || 0,
      promptTokens: pTok,
      cacheHitPct: cPct,
      internalToolsSummary: it.summary,
      internalToolCount: it.total,
      changedFiles: Array.isArray(j.changedFiles) ? j.changedFiles : [],
    });
  }
  timeline.sort((a, b) => (b.atMs || 0) - (a.atMs || 0));

  const combinedTokens = main.totalTokens + dsh.totalTokens;
  const offloadTokenPct = combinedTokens > 0 ? Math.round((dsh.totalTokens / combinedTokens) * 100) : 0;

  // Compact Markdown bill for easy pasting into experiment logs
  const mdLines = [
    `### 🧭 会话任务分工监控账单（\`${cid ? cid.slice(0, 8) : 'N/A'}\`）`,
    `- **模式**：${dsh.enabled ? '外部子代理开启 (DSH ON)' : '纯主模型 (DSH OFF)'} ｜ **主模型**：${main.modelName || '未知'} ｜ **DSH 主动触发**：${dsh.triggeredProactively ? `✅ 是（${dsh.autoTriggeredRuns} 次）` : '⏸ 否（0 次）'}`,
    `- **🧠 主模型消耗**：总计 \`${fmtCompactTok(main.totalTokens)}\` tok（新输入 \`${fmtCompactTok(main.uncachedIn)}\` / 缓存 \`${fmtCompactTok(main.cachedIn)}\` [${main.cacheHitPct}%] / 输出 \`${fmtCompactTok(main.totalOut)}\`），请求 \`${main.requests}\` 次，预估费用 \`$${main.costUsd.toFixed(4)}\``,
    `- **🧠 主模型直做工具**：共 \`${main.directToolCount}\` 次（📖读 ${main.categoryCounts.read} · ✎改 ${main.categoryCounts.edit} · ⚡命令 ${main.categoryCounts.command} · 🔍搜 ${main.categoryCounts.search} · 🧩内置子代理 ${main.categoryCounts.builtinSubagent}）`,
    `- **🤖 DSH 外部子代理**：共 \`${dsh.runs}\` 次（主动 ${dsh.autoTriggeredRuns} / 手动 ${dsh.manualRuns}），承接 \`${fmtCompactTok(dsh.totalTokens)}\` tok（输入缓存 \`${dsh.cacheHitPct}%\` · 内部工具 \`${dsh.internalToolCalls}\` 次 · 耗时 \`${dsh.totalDurationSec}s\`）`,
  ];

  return {
    conversationId: cid,
    main,
    dsh,
    summary: {
      combinedTokens,
      offloadTokenPct,
      mainWorkItems: main.directToolCount,
      dshWorkItems: dsh.runs,
      dshInternalOps: dsh.internalToolCalls,
    },
    timeline: timeline.slice(0, 35),
    markdown: mdLines.join('\n'),
  };
}

/**
 * Compare Control Group A (DSH OFF / Pure Main Model) vs Experiment Group B (DSH ON / Main + Subagent).
 */
export function compareConversationBenchmarks({ convA, convB } = {}) {
  const a = convA || buildTaskMonitorSnapshot({});
  const b = convB || buildTaskMonitorSnapshot({});
  const pct = (base, next) => (base > 0 ? Math.round(((base - next) / base) * 1000) / 10 : 0);

  const mainTokSaved = a.main.totalTokens - b.main.totalTokens;
  const mainTokSavedPct = pct(a.main.totalTokens, b.main.totalTokens);
  const mainUncachedSaved = a.main.uncachedIn - b.main.uncachedIn;
  const mainUncachedSavedPct = pct(a.main.uncachedIn, b.main.uncachedIn);
  const mainOutSaved = a.main.totalOut - b.main.totalOut;
  const mainOutSavedPct = pct(a.main.totalOut, b.main.totalOut);
  const mainCostSaved = Math.round((a.main.costUsd - b.main.costUsd) * 10000) / 10000;
  const mainCostSavedPct = pct(a.main.costUsd, b.main.costUsd);
  const reqSaved = a.main.requests - b.main.requests;
  const directToolSaved = a.main.directToolCount - b.main.directToolCount;
  const activeSecSaved = Math.round(((Number(a.main.activeSec) || 0) - (Number(b.main.activeSec) || 0)) * 10) / 10;
  const activeSecSavedPct = pct(Number(a.main.activeSec) || 0, Number(b.main.activeSec) || 0);

  const signFmt = (v, suffix = '') => `${v >= 0 ? '省 ' : '增 '}${fmtCompactTok(Math.abs(v))}${suffix}`;
  const pctFmt = p => `${p >= 0 ? '-' : '+'}${Math.abs(p).toFixed(1)}%`;
  const durDeltaFmt = `${activeSecSaved >= 0 ? '快 ' : '慢 '}${Math.abs(activeSecSaved).toFixed(1)}s (${pctFmt(activeSecSavedPct)})`;

  const markdown = [
    '### ⚖️ A/B 对比报告：纯主模型 (A) vs 主模型 + DSH 子代理 (B)',
    '',
    `- **对照组 A（纯主模型）**：\`${a.main.conversationId.slice(0, 8)}\` · ${a.main.title} (${a.main.modelName || '-'})`,
    `- **实验组 B（主+DSH）**：\`${b.main.conversationId.slice(0, 8)}\` · ${b.main.title} (${b.main.modelName || '-'}) · DSH 主动触发：${b.dsh.triggeredProactively ? `✅ ${b.dsh.autoTriggeredRuns} 次` : '⏸ 0 次'}`,
    '',
    '| 指标 | 对照组 A（纯主模型） | 实验组 B（开 DSH） | 变化 / 节省 |',
    '|---|---:|---:|---:|',
    `| 🧠 主模型总 Token | ${fmtCompactTok(a.main.totalTokens)} | ${fmtCompactTok(b.main.totalTokens)} | **${signFmt(mainTokSaved)} (${pctFmt(mainTokSavedPct)})** |`,
    `| 🧠 主模型新输入（非缓存） | ${fmtCompactTok(a.main.uncachedIn)} | ${fmtCompactTok(b.main.uncachedIn)} | ${signFmt(mainUncachedSaved)} (${pctFmt(mainUncachedSavedPct)}) |`,
    `| 🧠 主模型输出 Token | ${fmtCompactTok(a.main.totalOut)} | ${fmtCompactTok(b.main.totalOut)} | ${signFmt(mainOutSaved)} (${pctFmt(mainOutSavedPct)}) |`,
    `| 💵 主模型预估费用 | $${a.main.costUsd.toFixed(4)} | $${b.main.costUsd.toFixed(4)} | **${mainCostSaved >= 0 ? '省' : '增'} $${Math.abs(mainCostSaved).toFixed(4)} (${pctFmt(mainCostSavedPct)})** |`,
    `| ⏱ 端到端活跃用时 | ${(Number(a.main.activeSec) || 0).toFixed(1)}s | ${(Number(b.main.activeSec) || 0).toFixed(1)}s | **${durDeltaFmt}** |`,
    `| 🔁 主模型请求 / 直调工具 | ${a.main.requests} 次 / ${a.main.directToolCount} 工具 | ${b.main.requests} 次 / ${b.main.directToolCount} 工具 | ${reqSaved >= 0 ? '-' : '+'}${Math.abs(reqSaved)} 请求 / ${directToolSaved >= 0 ? '-' : '+'}${Math.abs(directToolSaved)} 工具 |`,
    `| 🤖 DSH 子代理分担 | 0 次 / 0 tok | ${b.dsh.runs} 次（主动 ${b.dsh.autoTriggeredRuns}）/ ${fmtCompactTok(b.dsh.totalTokens)} tok | 输入缓存命中 ${b.dsh.cacheHitPct}% · 内部工具 ${b.dsh.internalToolCalls} 次 |`,
  ].join('\n');

  return {
    a,
    b,
    delta: {
      mainTokensSaved: mainTokSaved,
      mainTokensSavedPct: mainTokSavedPct,
      mainUncachedSaved,
      mainUncachedSavedPct,
      mainOutputSaved: mainOutSaved,
      mainOutputSavedPct: mainOutSavedPct,
      mainCostUsdSaved: mainCostSaved,
      mainCostSavedPct,
      activeSecSaved,
      activeSecSavedPct,
      requestsSaved: reqSaved,
      directToolsSaved: directToolSaved,
    },
    markdown,
  };
}
