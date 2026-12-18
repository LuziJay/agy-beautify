import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import {
  bridgeHttpRequest,
  computeCacheHitPct,
  computePromptTokens,
  createExtSubagentManager,
  getExtSubagentDir,
  getExtSubagentStatePath,
  isExtSubagentEffective,
  readBridgeConnection,
  readExtSubagentState,
} from '../sidecars/beautify_hub/ext_subagent.mjs';
import { ensureLoopbackNoProxy } from '../sidecars/beautify_hub/loopback_fetch.mjs';
import { disableElectronAsar } from '../sidecars/beautify_hub/raw_fs.mjs';

disableElectronAsar();

const SERVER_INFO = {
  name: 'agy-dsh-subagent',
  version: '2.1.0',
};

export const DSH_MCP_TOOLS = [
  {
    name: 'dsh_run',
    description:
      'Dispatch a coding, codebase-exploration, analysis, or debugging subtask to the user\'s active External Subagent backend (DeepSeek Harness CLI, Official OpenAI Codex CLI, or OpenAI-compatible API). Only works when the user turned ON the External Subagent switch in AGY Beautify. Supports optional model/provider/role selection (bounded by routing policy & whitelist) and session_id resume for high KV cache hit.',
    inputSchema: {
      type: 'object',
      properties: {
        task: {
          type: 'string',
          description: 'Clear, self-contained task brief for the subagent (include target file paths and acceptance criteria rather than pasting huge files).',
        },
        cwd: {
          type: 'string',
          description: 'Working directory for the subagent. Defaults to the current Antigravity workspace.',
        },
        role: {
          type: 'string',
          description: 'Short role label shown in the live control panel, e.g. "代码调研员", "编码实现员", "排错架构师", "单测审查员".',
        },
        role_id: {
          type: 'string',
          description: 'Optional role preset ID. Built-in roles: research, coder, debugger, tester, image; also accepts any user-defined custom role ID from dsh_info rolePresets (inherits that role\'s bound model, permission, and role prompt if no explicit model is passed).',
        },
        model_key: {
          type: 'string',
          description: 'Optional "provider::model" key from dsh_info allowedModels (e.g. "workbuddy-global::deepseek-v4.1-flash"). Subject to user routing policy.',
        },
        provider: {
          type: 'string',
          description: 'Optional DeepSeek Harness Desktop provider ID (e.g. "workbuddy-global", "workbuddy", "magpie").',
        },
        model: {
          type: 'string',
          description: 'Optional model ID under that provider (e.g. "deepseek-v4.1-flash", "hy3").',
        },
        permission_mode: {
          type: 'string',
          enum: ['read-only', 'workspace-write', 'danger-full-access'],
          description: 'Requested sandbox mode. Cannot exceed the permission ceiling configured by the user in the control panel.',
        },
        session_id: {
          type: 'string',
          description: 'Optional DeepSeek Harness sessionId from a prior dsh_run call to continue that exact session. When omitted and auto-sticky reuse is enabled, the warm session for this role+model is reused automatically for 80-95% KV cache hit.',
        },
        new_session: {
          type: 'boolean',
          description: 'Set true to start a clean fresh subagent session instead of auto-reusing the warm sticky session (use when switching to an unrelated topic).',
        },
        context_files: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional list of file paths (up to 12) for the subagent to read directly so the main model does not waste tokens pasting file contents.',
        },
        acceptance_criteria: {
          type: 'string',
          description: 'Optional concise checklist of acceptance/verification criteria the subagent must satisfy.',
        },
        output_format: {
          type: 'string',
          enum: ['concise', 'bullets', 'table', 'json', 'patch_plan'],
          description: 'Optional structured response contract to keep the subagent return tight and token-efficient.',
        },
        max_output_chars: {
          type: 'number',
          description: 'Optional soft character budget (200-12000) for the subagent reply.',
        },
        conversation_id: {
          type: 'string',
          description: 'Optional Antigravity conversationId to bind this subagent run to the active chat drawer.',
        },
        async: {
          type: 'boolean',
          description: 'If true, start in background and return job_id immediately (poll with dsh_status). Default false waits for completion and returns the compact summary.',
        },
      },
      required: ['task'],
    },
  },
  {
    name: 'dsh_status',
    description:
      'Inspect live progress, recent tool steps, token/cache usage, or final result of an external DeepSeek Harness CLI subagent job (by job_id) or list recent jobs for this conversation.',
    inputSchema: {
      type: 'object',
      properties: {
        job_id: {
          type: 'string',
          description: 'Job ID returned by dsh_run. Omit to list recent jobs.',
        },
        conversation_id: {
          type: 'string',
          description: 'Optional Antigravity conversationId filter when listing jobs.',
        },
        wait_seconds: {
          type: 'number',
          description: 'Optional seconds (0-60) to wait for a running job to finish before returning.',
        },
      },
    },
  },
  {
    name: 'dsh_stop',
    description: 'Immediately terminate a running external DeepSeek Harness CLI subagent process tree by job_id.',
    inputSchema: {
      type: 'object',
      properties: {
        job_id: {
          type: 'string',
          description: 'Job ID of the running DeepSeek Harness subagent to terminate.',
        },
      },
      required: ['job_id'],
    },
  },
  {
    name: 'dsh_info',
    description: 'Inspect whether External Subagent (DeepSeek Harness CLI) is enabled for this conversation, plus the user\'s default Desktop model, routing policy (user-locked vs orchestrator-free vs orchestrator-any), allowed free/whitelisted models, role presets, permission ceiling, and anti-ban circuit breakers.',
    inputSchema: {
      type: 'object',
      properties: {
        conversation_id: {
          type: 'string',
          description: 'Optional Antigravity conversationId to inspect.',
        },
      },
    },
  },
];

let fallbackManager = null;
function getFallbackManager(configDir) {
  if (!fallbackManager) {
    fallbackManager = createExtSubagentManager({ configDir });
  }
  return fallbackManager;
}

async function callViaBridgeOrLocal(endpoint, payload, { configDir = getExtSubagentDir(), timeoutMs = 300_000 } = {}) {
  const bridge = readBridgeConnection(configDir);
  if (bridge) {
    try {
      return await bridgeHttpRequest({
        port: bridge.port,
        token: bridge.token,
        method: 'POST',
        path: endpoint,
        body: payload,
        timeoutMs,
      });
    } catch {}
  }
  const mgr = getFallbackManager(configDir);
  if (endpoint === '/bridge/info') return { ok: true, snapshot: mgr.getSnapshot(payload.conversationId || '') };
  if (endpoint === '/bridge/run') return await mgr.runTask(payload);
  if (endpoint === '/bridge/status') {
    if (payload.jobId) {
      const waitSec = Math.max(0, Math.min(60, Number(payload.waitSeconds) || 0));
      const job = waitSec > 0
        ? await mgr.waitForJob(payload.jobId, waitSec * 1000)
        : mgr.listJobs({ limit: 30 }).find(j => j.jobId === payload.jobId) || null;
      return job ? { ok: true, job } : { ok: false, error: `未找到任务 ${payload.jobId}` };
    }
    return { ok: true, jobs: mgr.listJobs({ conversationId: payload.conversationId || '', limit: 15 }) };
  }
  if (endpoint === '/bridge/stop') return mgr.stopJob(payload.jobId || '');
  return { ok: false, error: `Unknown endpoint ${endpoint}` };
}

function formatCompactJobForLlm(job, configDir = '') {
  if (!job) return 'No job data.';
  const usage = job.usage || {};
  const promptTok = computePromptTokens(usage);
  const cachePct = computeCacheHitPct(usage);
  // Keep inline MCP output under ~5.5K chars so Antigravity delivers it inline without extra output.txt read turns
  const maxText = 5_500;
  let body = String(job.finalText || '');
  if (body.length > maxText) {
    let archiveNote = 'full log visible in AGY Beautify control panel';
    if (configDir && job.jobId) {
      try {
        const outDir = join(configDir, 'dsh-outputs');
        mkdirSync(outDir, { recursive: true });
        const outPath = join(outDir, `${job.jobId}.md`);
        writeFileSync(outPath, body, 'utf8');
        archiveNote = `full text archived at ${outPath} (read only if specific lines are missing)`;
      } catch {}
    }
    body = body.slice(0, maxText) + `\n\n...[trimmed ${body.length - maxText} chars to keep main context lean; ${archiveNote}]`;
  }
  const modelLabel = `${job.provider ? job.provider + '::' : ''}${job.model}${job.isFreeModel ? ' [FREE 0x]' : ''}`;
  const reuseLabel = job.sessionReuseMode === 'auto-sticky'
    ? 'auto-sticky (warm)'
    : job.sessionReuseMode === 'explicit'
      ? 'resumed'
      : 'fresh';
  const backendTag = job.backend === 'codex-cli'
    ? 'OpenAI Codex CLI Subagent'
    : job.backend === 'openai-api'
      ? 'OpenAI API Subagent'
      : 'DeepSeek Harness Subagent';
  const lines = [
    `[${backendTag} · ${job.status}${job.autoFinalized ? ' · auto-finalized' : ''}]`,
    `- job_id: ${job.jobId}`,
    `- session_id: ${job.sessionId || '(none)'} (${reuseLabel})`,
    `- model: ${modelLabel} | role: ${job.role}${job.roleId ? ` (${job.roleId})` : ''} | permission: ${job.permissionMode} | duration: ${((job.durationMs || 0) / 1000).toFixed(1)}s`,
    `- tokens: prompt=${promptTok} (cache_read=${usage.cacheReadTokens || 0}, input_cache_hit=${cachePct}%), output=${usage.outputTokens || 0}, total=${usage.totalTokens || 0}`,
  ];
  if (job.policyNote) lines.push(`- policy_note: ${job.policyNote}`);
  if (Array.isArray(job.changedFiles) && job.changedFiles.length > 0) {
    lines.push(`- changed_files (${job.changedFiles.length}): ${job.changedFiles.join(', ')}`);
  }
  if (job.error) lines.push(`- error: ${job.error}`);
  if (job.status === 'timeout' && job.sessionId) {
    lines.push(`- recovery_hint: Warm cached session preserved! Do NOT redo all file reading in the main model — call dsh_run(session_id="${job.sessionId}", task="STOP calling tools; synthesize the complete final answer directly from the files you already read.") to finish in ~15s.`);
  }
  if (job.status === 'running') {
    lines.push(`- next_action: Job is still running in background (safe early return before host 180s MCP timeout). Do NOT re-dispatch dsh_run; call dsh_status(job_id="${job.jobId}", wait_seconds=60) to collect the final result.`);
    const recent = (job.events || []).slice(-6).map(e => `  • [${e.kind}] ${e.title}${e.detail ? ': ' + e.detail.slice(0, 120) : ''}`);
    if (recent.length) lines.push('- recent_progress:', ...recent);
  } else if (body) {
    lines.push('', '--- Result ---', body);
  }
  return lines.join('\n');
}

export async function executeDshMcpTool(name, args = {}, { configDir = getExtSubagentDir() } = {}) {
  const a = args && typeof args === 'object' ? args : {};
  const state = readExtSubagentState(getExtSubagentStatePath(configDir));
  const convId = String(a.conversation_id || state.activeConversationId || '').trim();

  if (name === 'dsh_info') {
    const res = await callViaBridgeOrLocal('/bridge/info', { conversationId: convId }, { configDir, timeoutMs: 10_000 });
    const snap = res?.snapshot;
    if (!snap) {
      return { content: [{ type: 'text', text: JSON.stringify({ ok: false, error: res?.error || 'Unable to read status' }) }], isError: true };
    }
    const allowedDetails = (snap.effectiveAllowedModels || []).slice(0, 20).map(key => {
      const m = (snap.catalog?.models || []).find(x => x.key === key);
      return m ? { key: m.key, name: m.name, free: m.free, multiplier: m.creditMultiplier } : { key };
    });
    const summary = {
      enabledForConversation: snap.effective,
      moduleEnabled: snap.moduleEnabled,
      globalEnabled: snap.globalEnabled,
      sessionOverride: snap.override,
      conversationId: snap.conversationId || convId,
      defaultModelKey: snap.dshModelKey,
      defaultModelFree: Boolean(snap.dshModelMeta?.free),
      modelRoutingPolicy: snap.modelRoutingPolicy,
      orchestrationMode: snap.orchestrationMode || 'balanced',
      autoSessionReuse: snap.autoSessionReuse !== false,
      customDirective: snap.customDirective || '',
      allowedModels: allowedDetails,
      rolePresets: (snap.rolePresets || []).map(r => ({
        id: r.id,
        name: r.name,
        icon: r.icon,
        permissionMode: r.permissionMode,
        modelKey: r.modelKey || '',
        builtin: Boolean(r.builtin),
        prompt: String(r.prompt || '').slice(0, 200),
      })),
      warmSessions: snap.warmSessions || [],
      cacheStats: {
        convInputCacheHitPct: snap.convStats?.cacheHitPct || 0,
        lastTaskInputCacheHitPct: snap.convStats?.lastCacheHitPct || 0,
        realRuns: snap.convStats?.runs || 0,
      },
      permissionCeiling: snap.permissionMode,
      antiBanGuardrails: {
        maxConcurrent: snap.maxConcurrent,
        cooldownSec: snap.cooldownSec,
        circuitBreakers: snap.circuitBreakers || {},
      },
      cliInstalled: snap.detected?.installed || false,
      codexInstalled: snap.codexDetected?.installed || false,
      apiConnectionCount: (snap.apiConnections || []).filter(c => c.enabled !== false).length,
      anyBackendReady: Boolean(snap.anyBackendReady),
      backend: snap.effectiveBackend || snap.backend || 'deepseek-harness',
      desktopFreeModelCount: snap.detected?.desktopFreeModelCount || 0,
      runningCount: snap.runningCount || 0,
      lastSessionId: snap.lastSessionId || '',
    };
    return { content: [{ type: 'text', text: JSON.stringify(summary, null, 2) }], isError: false };
  }

  if (name === 'dsh_run') {
    if (!isExtSubagentEffective(state, convId)) {
      return {
        content: [{
          type: 'text',
          text: 'External Subagent (DeepSeek Harness CLI) is currently DISABLED in the AGY Beautify control panel for this conversation. Do NOT retry dsh_run; use Antigravity built-in subagents (invoke_subagent) or native tools instead.',
        }],
        isError: true,
      };
    }
    const timeoutMs = (Math.max(30, Number(state.timeoutSec) || 360) + 90) * 1000;
    const res = await callViaBridgeOrLocal('/bridge/run', {
      task: a.task,
      cwd: a.cwd || '',
      role: a.role || '',
      roleId: a.role_id || '',
      modelKey: a.model_key || '',
      provider: a.provider || '',
      model: a.model || '',
      permissionMode: a.permission_mode || '',
      sessionId: a.session_id || '',
      newSession: Boolean(a.new_session),
      contextFiles: Array.isArray(a.context_files) ? a.context_files : [],
      acceptanceCriteria: a.acceptance_criteria || '',
      outputFormat: a.output_format || '',
      maxOutputChars: Number(a.max_output_chars) || 0,
      conversationId: convId,
      async: Boolean(a.async),
      fromPanel: false,
    }, { configDir, timeoutMs });
    if (!res?.ok && !res?.job) {
      return {
        content: [{ type: 'text', text: `External subagent failed: ${res?.error || 'Unknown error'}` }],
        isError: true,
      };
    }
    return {
      content: [{ type: 'text', text: formatCompactJobForLlm(res.job, configDir) }],
      isError: !res.ok && res.job?.status !== 'running',
    };
  }

  if (name === 'dsh_status') {
    const waitSeconds = Math.max(0, Math.min(60, Number(a.wait_seconds) || 0));
    const res = await callViaBridgeOrLocal('/bridge/status', {
      jobId: a.job_id || '',
      conversationId: convId,
      waitSeconds,
    }, { configDir, timeoutMs: (waitSeconds + 15) * 1000 });
    if (!res?.ok) {
      return { content: [{ type: 'text', text: res?.error || 'Status lookup failed' }], isError: true };
    }
    if (res.job) {
      return { content: [{ type: 'text', text: formatCompactJobForLlm(res.job, configDir) }], isError: false };
    }
    const list = Array.isArray(res.jobs) ? res.jobs : [];
    const brief = list.map(j => ({
      job_id: j.jobId,
      status: j.status,
      role: j.role,
      model: `${j.provider ? j.provider + '::' : ''}${j.model}`,
      free: Boolean(j.isFreeModel),
      session_id: j.sessionId,
      session_reuse: j.sessionReuseMode || 'fresh',
      duration_s: Number(((j.durationMs || 0) / 1000).toFixed(1)),
      prompt_tokens: computePromptTokens(j.usage),
      cache_read: j.usage?.cacheReadTokens || 0,
      input_cache_hit_pct: computeCacheHitPct(j.usage),
      output_tokens: j.usage?.outputTokens || 0,
    }));
    return { content: [{ type: 'text', text: JSON.stringify(brief, null, 2) }], isError: false };
  }

  if (name === 'dsh_stop') {
    const res = await callViaBridgeOrLocal('/bridge/stop', { jobId: a.job_id || '' }, { configDir, timeoutMs: 10_000 });
    return {
      content: [{ type: 'text', text: JSON.stringify(res, null, 2) }],
      isError: !res?.ok,
    };
  }

  return {
    content: [{ type: 'text', text: `Unknown tool: ${name}` }],
    isError: true,
  };
}

export async function handleMcpJsonRpc(msg, opts = {}) {
  if (!msg || typeof msg !== 'object') return null;
  const { id, method, params } = msg;
  const hasId = id !== undefined && id !== null;

  const okRes = result => (hasId ? { jsonrpc: '2.0', id, result } : null);
  const errRes = (code, message) => (hasId ? { jsonrpc: '2.0', id, error: { code, message } } : null);

  if (method === 'initialize') {
    return okRes({
      protocolVersion: params?.protocolVersion || '2024-11-05',
      capabilities: { tools: { listChanged: false } },
      serverInfo: SERVER_INFO,
    });
  }
  if (method === 'notifications/initialized' || method === 'notifications/cancelled' || method === 'initialized') {
    return null;
  }
  if (method === 'ping') {
    return okRes({});
  }
  if (method === 'tools/list') {
    return okRes({ tools: DSH_MCP_TOOLS });
  }
  if (method === 'tools/call') {
    const toolName = String(params?.name || '');
    const toolArgs = params?.arguments && typeof params.arguments === 'object' ? params.arguments : {};
    try {
      const result = await executeDshMcpTool(toolName, toolArgs, opts);
      return okRes(result);
    } catch (err) {
      return okRes({
        content: [{ type: 'text', text: `Tool error: ${err?.message || String(err)}` }],
        isError: true,
      });
    }
  }
  if (!hasId) return null;
  return errRes(-32601, `Method not found: ${method}`);
}

function startStdioServer() {
  ensureLoopbackNoProxy();
  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
  let inFlight = 0;
  let stdinClosed = false;
  const maybeExit = () => {
    if (stdinClosed && inFlight <= 0) {
      fallbackManager?.stopAllJobs?.();
      process.exit(0);
    }
  };
  const writeMsg = obj => {
    if (!obj) return;
    try { process.stdout.write(JSON.stringify(obj) + '\n'); } catch {}
  };
  rl.on('line', line => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let parsed = null;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      writeMsg({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
      return;
    }
    inFlight++;
    void handleMcpJsonRpc(parsed)
      .then(writeMsg)
      .catch(err => {
        if (parsed?.id !== undefined && parsed?.id !== null) {
          writeMsg({ jsonrpc: '2.0', id: parsed.id, error: { code: -32603, message: err?.message || 'Internal error' } });
        }
      })
      .finally(() => {
        inFlight--;
        maybeExit();
      });
  });
  rl.on('close', () => {
    stdinClosed = true;
    maybeExit();
  });
  for (const sig of ['SIGINT', 'SIGTERM']) {
    process.on(sig, () => {
      fallbackManager?.stopAllJobs?.();
      process.exit(0);
    });
  }
}

const isEntry = (() => {
  try {
    return Boolean(process.argv[1]) && process.argv[1].replace(/\\/g, '/').endsWith('/dsh_mcp_server.mjs');
  } catch {
    return false;
  }
})();

if (isEntry) {
  startStdioServer();
}
