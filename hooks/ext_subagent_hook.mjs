import { createHash } from 'node:crypto';
import { closeSync, fstatSync, openSync, readSync } from 'node:fs';
import {
  buildUnifiedModelCatalog,
  claimDraftOverrideForConversation,
  getEffectiveAllowedModelKeys,
  getExtSubagentStatePath,
  isExtSubagentEffective,
  makeModelKey,
  mutateExtSubagentState,
  parseDesktopModelCatalog,
  pickDefaultModelTarget,
  readExtSubagentState,
  resolveBackendForProvider,
} from '../sidecars/beautify_hub/ext_subagent.mjs';
import { disableElectronAsar } from '../sidecars/beautify_hub/raw_fs.mjs';

disableElectronAsar();

const BACKEND_DISPLAY_NAMES = {
  'deepseek-harness': 'DeepSeek Harness CLI (dsh)',
  'codex-cli': 'OpenAI Codex CLI (codex)',
  'openai-api': 'OpenAI-Compatible API',
};

export const EXT_ANCHOR_MARKER = '[AGY Beautify · External Subagent ON]';
export const EXT_REMINDER_MARKER = '[AGY Beautify · External Subagent REMINDER]';
export const CHECKPOINT_RE = /"type"\s*:\s*"CHECKPOINT"/;
export const TAIL_WINDOW_BYTES = 32768;
export const PERIODIC_STEP_INTERVAL = 18;

export function hasCheckpointAfterMarker(tailText) {
  const text = String(tailText || '');
  if (!text) return false;
  const lines = text.split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i];
    if (CHECKPOINT_RE.test(line)) return true;
    if (line.includes(EXT_ANCHOR_MARKER) || line.includes(EXT_REMINDER_MARKER)) return false;
  }
  return false;
}

export function buildCompactReminderInstruction({
  backend = 'deepseek-harness',
  orchestrationMode = 'balanced',
  permissionMode = 'read-only',
  imageChannelMode = undefined,
  lockImageRole = false,
  customDirective = '',
} = {}) {
  const cleanInline = v => String(v || '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  const effectiveImageMode = ['default', 'dsh-image', 'gemini-web'].includes(imageChannelMode)
    ? imageChannelMode
    : (lockImageRole === true ? 'dsh-image' : 'default');
  const isReadOnly = permissionMode === 'read-only';
  const backendName = BACKEND_DISPLAY_NAMES[backend] || BACKEND_DISPLAY_NAMES['deepseek-harness'];
  const writingRule = isReadOnly
    ? 'In read-only mode, dispatch `dsh_run` FIRST for multi-file research/debug/audit (>=3 files); author new files directly yourself.'
    : 'Multi-file/script dev (>=2 files or >=40 lines) or batch multi-file probing (>=3 files) MUST dispatch `dsh_run` FIRST (instruct dsh to write files directly on disk!) instead of writing scripts one-by-one yourself.';
  const imageHint = effectiveImageMode === 'gemini-web'
    ? 'Image lock: use `invoke_subagent(TypeName="browser", Model="flash")` (gemini.google.com/app), NEVER built-in `image-generator` or `dsh_run`.'
    : effectiveImageMode === 'dsh-image'
      ? 'Image lock: ALWAYS use `dsh_run` with `role_id="image"`, NEVER built-in `image-generator`.'
      : '';
  const cleanDirective = cleanInline(customDirective).slice(0, 160);
  return [
    EXT_REMINDER_MARKER,
    `External Subagent (${backendName}, \`dsh_run\`) is STILL ENABLED (${orchestrationMode}). ${writingRule}`,
    imageHint,
    cleanDirective ? `Custom rule: ${cleanDirective}` : '',
    'Keep interactive Q&A, single small edits, live web search, and final verification direct.',
  ].filter(Boolean).join('\n');
}

export function buildEnabledSystemInstruction({
  conversationId = '',
  cwd = '',
  backend = 'deepseek-harness',
  defaultModelKey = 'deepseek-account::deepseek-flash',
  routingPolicy = 'orchestrator-free',
  orchestrationMode = 'balanced',
  autoSessionReuse = true,
  lockImageRole = false,
  imageChannelMode = undefined,
  customDirective = '',
  allowedModels = [],
  rolePresets = [],
  permissionMode = 'read-only',
  maxConcurrent = 2,
} = {}) {
  const isReadOnly = permissionMode === 'read-only';
  const permNote = isReadOnly
    ? 'READ-ONLY sandbox (cannot create/edit files or run shell tests). NEVER ask `dsh_run` to draft/return full source files as text for greenfield/multi-file coding — that causes double-writing (DSH outputs huge text, then main model re-types every file, wasting tokens & latency!). In read-only mode, delegate ONLY read-only codebase research, root-cause debugging, architecture/security review, and code audit; perform new file creation/edits directly yourself.'
    : permissionMode === 'workspace-write'
      ? 'WORKSPACE-WRITE sandbox (can create/edit files directly on disk!). For `coder`/`tester` tasks, instruct `dsh_run` to CREATE/EDIT all target files directly on disk — NEVER paste full source files back in text! Ask for only a compact (<2,500 chars) summary of written files & APIs, then run verification tests & quick check yourself.'
      : 'FULL-AUTO sandbox (direct disk write + shell test execution!). For `coder`/`tester` tasks, instruct `dsh_run` to CREATE/EDIT all target files directly on disk AND run verification tests (e.g. `node --test`) itself — NEVER paste full source code back in text! Ask for only a compact (<2,500 chars) summary of created/edited files, key logic, and test pass output, then run a fast final check without rewriting files.';

  const policyNote = routingPolicy === 'user-locked'
    ? `USER-LOCKED: Always use ${defaultModelKey}; never override it.`
    : routingPolicy === 'orchestrator-any'
      ? `ORCHESTRATOR-ANY: Default ${defaultModelKey}; you may pick any model from dsh_info.`
      : `ORCHESTRATOR-FREE: Default ${defaultModelKey}; pick only from free/whitelisted pool: ${allowedModels.slice(0, 10).join(', ') || defaultModelKey}.`;

  const modeNote = orchestrationMode === 'aggressive'
    ? (isReadOnly
      ? 'AGGRESSIVE TOKEN-SAVER (read-only): Act strictly as Architect/Verifier. Proactively delegate all multi-file reading, code search, debugging, security/architecture review, and read-only audit to `dsh_run` FIRST even if the user never mentions subagents; write new files directly yourself so code is never written twice.'
      : 'AGGRESSIVE TOKEN-SAVER (write-enabled): Act strictly as Architect/Verifier. Proactively delegate almost all multi-file reading, code search, debugging, implementation (direct disk write!), and unit-test authoring/execution to `dsh_run` FIRST — even if the user never mentions subagents; keep only decomposition, live web search, and final verification direct.')
    : orchestrationMode === 'manual'
      ? 'ON-DEMAND ASSIST: Use `dsh_run` mainly when the user asks or for clearly heavy multi-file / long-synthesis workloads.'
      : (isReadOnly
        ? 'BALANCED ORCHESTRATOR (read-only): Act as Architect + Live-Web Grounder + Verifier. Even when the user prompt does NOT mention subagents, proactively dispatch `dsh_run` FIRST for substantive read-only tasks: (1) `research` multi-file codebase/module survey (>=3 files) or long comparative synthesis; (2) `debugger` cross-file root-cause diagnosis, concurrency/edge-case hunt, or architecture/security review; (3) `tester` read-only code audit & test design on existing code. Because permission is `read-only`, do NOT ask `dsh_run` to dump whole new code files as text (author new files directly yourself). Keep trivial 1-3 line edits and quick single-file lookups direct.'
        : 'BALANCED ORCHESTRATOR (write-enabled): Act as Architect + Live-Web Grounder + Verifier. HARD BOUNDARY (no incremental snowballing on the main model): whenever work transitions into creating/editing >=2 scripts or modules, writing >=40 lines of new code, multi-file codebase/data probing (>=3 files or batch API/data scan), or unit-test suites, you MUST dispatch dsh_run FIRST (coder/research/debugger/tester — instruct dsh to write files directly on disk!) instead of writing scripts one-by-one yourself. Keep only interactive Q&A (ask_question), single small edits (<=40 lines), login/UI steps, live web search, and final verification direct.');

  const cleanInline = v => String(v || '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  const roleList = Array.isArray(rolePresets) ? rolePresets : [];
  const roleSummary = roleList.length
    ? roleList.map(r => {
      const id = cleanInline(r?.id).slice(0, 48);
      if (!id) return '';
      const nm = cleanInline(r?.name).slice(0, 24) || id;
      const mk = r?.modelKey ? ':' + cleanInline(r.modelKey).slice(0, 96) : '';
      const hasPrompt = Boolean(cleanInline(r?.prompt));
      return `${id}(${nm}${mk}${hasPrompt ? ' +专属指令' : ''})`;
    }).filter(Boolean).join(', ')
    : '';
  const roleIdsArg = roleList.map(r => cleanInline(r?.id)).filter(Boolean).join('|') || 'research|coder|debugger|tester|image';
  const effectiveImageMode = ['default', 'dsh-image', 'gemini-web'].includes(imageChannelMode) ? imageChannelMode : (lockImageRole === true ? 'dsh-image' : 'default');
  const imgRole = effectiveImageMode === 'dsh-image' ? roleList.find(r => cleanInline(r?.id) === 'image') : null;
  const imgModelKey = cleanInline(imgRole?.modelKey).slice(0, 96);
  const imgModelHint = imgModelKey ? ` (${imgModelKey})` : '';
  const lockImageNote = effectiveImageMode === 'gemini-web'
    ? `- Image Generation Lock (GEMINI-WEB ACTIVE): STRICTLY PROHIBITED from calling Antigravity built-in \`image-generator\` or \`dsh_run\` for image tasks! For ANY image generation, editing, or reference-image task, ALWAYS delegate via \`invoke_subagent\` with \`TypeName="browser"\` and \`Model="flash"\`: (1) if reference images are needed, first copy them into \`<Artifact Directory Path>/browser_sandbox/uploads/<filename>\` and instruct the browser subagent to upload them; (2) open https://gemini.google.com/app (if redirected to Google login or CAPTCHA, pause and ask the user to complete sign-in/verification in the browser pane, then resume via \`send_message\`); (3) submit the prompt, wait for generation to complete, click Download to save the full-resolution image, and return the saved local file path.`
    : effectiveImageMode === 'dsh-image'
      ? `- Image Generation Lock (ACTIVE): STRICTLY PROHIBITED from calling Antigravity built-in \`image-generator\`! For ANY image generation, editing, or reference-image task, ALWAYS dispatch \`dsh_run\` with \`role_id="image"\`${imgModelHint} (do NOT pass \`model\`/\`provider\`/\`model_key\` so the locked role channel is enforced).`
      : '';

  const cacheNote = autoSessionReuse
    ? 'AUTO-STICKY WARM SESSIONS ON: Same (role + model + permission) auto-reuses warm session_id within 15 min (<48K tok) for 80-95% KV cache hit! Keep one model per sub-workflow and pass file paths in `task` instead of pasting large files.'
    : 'Manual session reuse: pass prior `session_id` on follow-ups to keep KV prefix cache warm.';

  const cleanDirective = String(customDirective || '').trim().slice(0, 400);
  const convArg = conversationId ? `, "conversation_id":"${conversationId}"` : '';
  // Pass "workspace-write" for write modes so both pre-restart and post-restart MCP schemas accept it;
  // Sidecar automatically elevates write-mode calls to danger-full-access when the user unlocked it in the panel.
  const permArg = isReadOnly ? 'read-only' : 'workspace-write';

  const parallelNote = maxConcurrent >= 2
    ? `TRUE 2-WAY PARALLEL FAN-OUT (cap=${maxConcurrent}): Antigravity serializes synchronous MCP calls to the same server, so whenever dispatching 2 parallel \`dsh_run\` jobs in the SAME turn (e.g. splitting 3+ large files, OR running \`coder\` + \`tester\` against a shared API contract), ALWAYS set \`"async": true\` on BOTH \`dsh_run\` calls! They return \`job_id\` immediately (<2s) and execute truly simultaneously in Sidecar; on the next turn collect both via \`call_mcp_tool(ServerName="agy-beautify_agy-dsh-subagent", ToolName="dsh_status", Arguments={"job_id":"<id>", "wait_seconds":60})\`. For a single short job (<120s), default \`async: false\` is fine (Sidecar safely returns \`status: running\` at 140s before host 180s timeout — if so, continue with \`dsh_status(job_id, wait_seconds=60)\` and NEVER re-run \`dsh_run\`).`
    : `Concurrency cap=${maxConcurrent}; split >3000-line audits into 2 focused calls reusing the warm sticky session. If a sync call returns \`status: running\` at 140s, collect it via \`dsh_status(job_id, wait_seconds=60)\`.`;

  const backendName = BACKEND_DISPLAY_NAMES[backend] || BACKEND_DISPLAY_NAMES['deepseek-harness'];
  return [
    EXT_ANCHOR_MARKER,
    `External Subagent (${backendName}, dispatched via dsh_run) is ENABLED${conversationId ? ` (conversation_id="${conversationId}")` : ''}.`,
    `- Orchestration mode: ${modeNote}`,
    `- Model policy: ${policyNote}`,
    roleSummary ? `- Roles (pass in \`role\`): ${roleSummary}` : '',
    `- Permission ceiling: ${permissionMode} — ${permNote}`,
    cwd ? `- Workspace: ${cwd}` : '',
    `- Direct Lazy MCP Calls (NO need to read schema JSON or call dsh_info first!):`,
    `  • Dispatch: call_mcp_tool(ServerName="agy-beautify_agy-dsh-subagent", ToolName="dsh_run", Arguments={"task":"<self-contained brief with exact target paths & compact output contract>", "role":"${roleIdsArg}", "cwd":"<workdir>", "permission_mode":"${permArg}"${convArg}}) (add "async":true when launching 2 parallel jobs!)`,
    `  • Role model binding: if a role has a dedicated bound model (shown above as \`roleId(名称:provider::model)\`), call \`dsh_run\` with \`"role_id":"<roleId>"\` and do NOT pass \`model\`/\`provider\`/\`model_key\` — that role's bound model and role prompt will be applied automatically.`,
    `  • Collect async/running job: call_mcp_tool(ServerName="agy-beautify_agy-dsh-subagent", ToolName="dsh_status", Arguments={"job_id":"<job_id>", "wait_seconds":60})`,
    `- NO DOUBLE-READING + VERIFY EVERY CLAIM RULE (TOKEN SAVINGS + PRECISION): Ask \`dsh_run\` for a compact self-verifying summary (<=3,500 chars for research/audit with exact \`file:Lstart-Lend\` + 1-2 line verbatim quotes + preceding guard check; <=2,500 chars for disk-written coding — NEVER paste full source code back!). Once \`dsh_run\` returns, NEVER full-read those same files again in the main model! Instead, BEFORE writing your final answer: (a) for research/audit/debugging, run ONE parallel turn of small \`read_file\` spot-checks covering EVERY high-severity risk/bug/claim you report (45-60 lines each, starting >=20 lines BEFORE the cited line so you verify no earlier \`if/continue/return\` or platform guard invalidates it); (b) for disk-written coding/testing, verify with a quick test run if DSH has not already shown passing test output.`,
    `- Scope, Parallelism & Timeout Discipline: ${parallelNote} ALWAYS scope \`task\` strictly to exact target files — NEVER tell dsh to "explore sibling/UI/test files as needed". If a call ever returns \`timeout\` with a \`session_id\`, immediately recover via one short \`dsh_run(session_id="...", task="STOP calling tools; synthesize final answer directly from already-read files.")\` instead of redoing work in the main model.`,
    `- Cache & Hybrid Playbook: ${cacheNote} For up-to-date external facts, run concise \`search_web\` yourself then dispatch synthesis to \`dsh_run\`. On transient 429/timeout/SSE drop, retry up to 3 total attempts (pass \`session_id\` if returned) before failing over the current subtask to Gemini Helium; never loop endlessly.`,
    lockImageNote,
    cleanDirective ? `- User custom orchestration rule: ${cleanDirective}` : '',
  ].filter(Boolean).join('\n');
}

export function buildDisabledSystemInstruction() {
  return [
    '[AGY Beautify · External Subagent OFF]',
    'The user turned OFF External CLI Subagent mode (DeepSeek Harness CLI) for this conversation.',
    'Do NOT call `dsh_run` or any external CLI subagent tools; use only Antigravity built-in subagents (`invoke_subagent`) and native tools.',
  ].join('\n');
}

function resolveHookTargetTool(toolCall) {
  const rawName = String(toolCall?.name || '').trim();
  if (/dsh_(run|stop|status|info)/i.test(rawName)) {
    return { toolName: rawName, isDsh: true };
  }
  if (/^call_mcp_tool$/i.test(rawName)) {
    let args = toolCall?.arguments ?? toolCall?.args ?? toolCall?.input ?? null;
    if (typeof args === 'string') {
      try { args = JSON.parse(args); } catch { args = null; }
    }
    const srv = String(args?.ServerName || args?.serverName || args?.server_name || '').trim();
    const tn = String(args?.ToolName || args?.toolName || args?.tool_name || '').trim();
    if (/dsh-subagent/i.test(srv) || /^dsh_(run|stop|status|info)$/i.test(tn)) {
      return { toolName: tn || rawName, isDsh: true };
    }
  }
  return { toolName: rawName, isDsh: false };
}

export function processExtSubagentHook(payload, { statePath = getExtSubagentStatePath(), dshHome = undefined } = {}) {
  const input = payload && typeof payload === 'object' ? payload : {};
  const event = String(input.hookEventName || '');
  const convId = String(input.conversationId || '').trim();
  const cwd = String(input.cwd || (Array.isArray(input.workspacePaths) ? input.workspacePaths[0] : '') || '').trim();
  // On first turn of a newly created conversation, atomically claim any fresh draft toggle override
  let state = (convId && (event === 'PreInvocation' || event === 'SessionStart'))
    ? claimDraftOverrideForConversation(convId, statePath)
    : readExtSubagentState(statePath);
  const effective = isExtSubagentEffective(state, convId);

  if (event === 'PreToolUse') {
    const resolved = resolveHookTargetTool(input.toolCall);
    if (!resolved.isDsh) {
      return { decision: 'allow' };
    }
    if (/dsh_stop/i.test(resolved.toolName)) {
      return { decision: 'allow' };
    }
    if (/dsh_run/i.test(resolved.toolName)) {
      if (!effective) {
        return {
          decision: 'deny',
          reason: '外部 Subagent (DeepSeek Harness CLI) 开关当前已关闭，请仅使用 Antigravity 内置子代理 (invoke_subagent) 或原生工具。',
        };
      }
      return { decision: 'allow' };
    }
    return { decision: 'allow' };
  }

  if (event === 'PreInvocation' || event === 'SessionStart') {
    const prevConv = convId ? (state.conversations?.[convId] || {}) : {};
    const prevSig = String(prevConv.lastInjectedSignature || '');
    let defaultKey = makeModelKey(state.dshProvider, state.dshModel);
    let allowedKeys = state.allowedModels || [];
    let effectiveBackend = state.backend || 'deepseek-harness';
    if (effective) {
      const dshCatalog = parseDesktopModelCatalog(dshHome);
      const catalog = buildUnifiedModelCatalog(dshCatalog, state, {
        codexDetected: { installed: state.backend === 'codex-cli' || state.dshProvider === 'codex-cli' },
      });
      const def = pickDefaultModelTarget(state, catalog);
      defaultKey = makeModelKey(def.provider, def.model);
      effectiveBackend = resolveBackendForProvider(def.provider, state.backend);
      allowedKeys = getEffectiveAllowedModelKeys(state, catalog);
    }
    const dirHash = state.customDirective
      ? createHash('sha1').update(state.customDirective).digest('hex').slice(0, 8)
      : '';
    const roleHash = createHash('sha1').update(JSON.stringify(state.rolePresets || [])).digest('hex').slice(0, 8);
    const effectiveImageMode = ['default', 'dsh-image', 'gemini-web'].includes(state.imageChannelMode)
      ? state.imageChannelMode
      : (state.lockImageRole === true ? 'dsh-image' : 'default');
    const nextSig = effective
      ? `on45:${effectiveBackend}:${defaultKey}:${state.modelRoutingPolicy}:${state.orchestrationMode || 'balanced'}:${state.autoSessionReuse !== false ? 1 : 0}:${effectiveImageMode}:${state.permissionMode}:${state.maxConcurrent}:${dirHash}:${roleHash}`
      : 'off';

    const invocationNum = Number(input.invocationNum || 0);
    const initialSteps = (input.initialNumSteps !== undefined && input.initialNumSteps !== null && Number.isFinite(Number(input.initialNumSteps)))
      ? Number(input.initialNumSteps)
      : null;
    const transcriptPath = String(input.transcriptPath || '').trim();
    const lastStep = (prevConv.lastInjectedStep !== undefined && prevConv.lastInjectedStep !== null && Number.isFinite(Number(prevConv.lastInjectedStep)))
      ? Number(prevConv.lastInjectedStep)
      : -1;
    const lastSize = Number(prevConv.lastTranscriptSize) || 0;

    let hasTranscript = false;
    let currentSize = lastSize;
    let tail = '';
    if (effective && prevSig === nextSig && invocationNum === 0 && transcriptPath) {
      try {
        const fd = openSync(transcriptPath, 'r');
        try {
          const st = fstatSync(fd);
          currentSize = Number(st.size) || 0;
          hasTranscript = true;
          const readLen = Math.min(currentSize, TAIL_WINDOW_BYTES);
          if (readLen > 0) {
            const buf = Buffer.allocUnsafe(readLen);
            const bytesRead = readSync(fd, buf, 0, readLen, Math.max(0, currentSize - readLen));
            tail = buf.subarray(0, bytesRead).toString('utf8');
          }
        } finally {
          closeSync(fd);
        }
      } catch {
        hasTranscript = false;
      }
    }

    const needsContextUpdate = Boolean(
      convId && (
        (!state.activeConversationId)
        || (cwd && prevConv.cwd !== cwd)
        || Date.now() - (Number(prevConv.lastSeenAt) || 0) > 15_000
      ),
    );

    let injectText = '';
    let nextRecordedSig = prevSig;

    if (effective && prevSig !== nextSig) {
      injectText = buildEnabledSystemInstruction({
        conversationId: convId,
        cwd,
        backend: effectiveBackend,
        defaultModelKey: defaultKey,
        routingPolicy: state.modelRoutingPolicy,
        orchestrationMode: state.orchestrationMode || 'balanced',
        autoSessionReuse: state.autoSessionReuse !== false,
        imageChannelMode: effectiveImageMode,
        lockImageRole: effectiveImageMode === 'dsh-image',
        customDirective: state.customDirective || '',
        allowedModels: allowedKeys,
        rolePresets: state.rolePresets,
        permissionMode: state.permissionMode,
        maxConcurrent: state.maxConcurrent,
      });
      nextRecordedSig = nextSig;
    } else if (!effective && /^on\d*:/.test(prevSig)) {
      injectText = buildDisabledSystemInstruction();
      nextRecordedSig = 'off';
    } else if (effective && prevSig === nextSig && invocationNum === 0) {
      const compactDetected = Boolean(
        (hasTranscript && currentSize < lastSize)
        || (hasTranscript && currentSize !== lastSize && hasCheckpointAfterMarker(tail))
        || (initialSteps !== null && lastStep >= 0 && initialSteps < lastStep),
      );
      if (compactDetected) {
        injectText = buildEnabledSystemInstruction({
          conversationId: convId,
          cwd,
          backend: effectiveBackend,
          defaultModelKey: defaultKey,
          routingPolicy: state.modelRoutingPolicy,
          orchestrationMode: state.orchestrationMode || 'balanced',
          autoSessionReuse: state.autoSessionReuse !== false,
          imageChannelMode: effectiveImageMode,
          lockImageRole: effectiveImageMode === 'dsh-image',
          customDirective: state.customDirective || '',
          allowedModels: allowedKeys,
          rolePresets: state.rolePresets,
          permissionMode: state.permissionMode,
          maxConcurrent: state.maxConcurrent,
        });
      } else if (
        (initialSteps !== null && lastStep >= 0 && (initialSteps - lastStep) >= PERIODIC_STEP_INTERVAL)
        || (hasTranscript && !tail.includes(EXT_ANCHOR_MARKER) && !tail.includes(EXT_REMINDER_MARKER))
      ) {
        injectText = buildCompactReminderInstruction({
          backend: effectiveBackend,
          orchestrationMode: state.orchestrationMode || 'balanced',
          permissionMode: state.permissionMode,
          imageChannelMode: effectiveImageMode,
          lockImageRole: effectiveImageMode === 'dsh-image',
          customDirective: state.customDirective || '',
        });
      }
    }

    if (needsContextUpdate || nextRecordedSig !== prevSig || injectText) {
      const nextInjectedStep = initialSteps !== null ? initialSteps : (lastStep >= 0 ? lastStep : 0);
      const nextTranscriptSize = hasTranscript ? currentSize : lastSize;
      try {
        mutateExtSubagentState(cur => {
          if (!convId) return cur;
          const latestConv = cur.conversations?.[convId] || {};
          return {
            ...cur,
            // Never clobber an existing foreground activeConversationId from background/subagent hooks
            ...(cur.activeConversationId ? {} : { activeConversationId: convId }),
            ...(cwd && (!cur.activeConversationId || cur.activeConversationId === convId) ? { activeWorkspacePath: cwd } : {}),
            conversations: {
              ...(cur.conversations || {}),
              [convId]: {
                ...latestConv,
                cwd: cwd || latestConv.cwd || '',
                lastSeenAt: Date.now(),
                lastInjectedSignature: nextRecordedSig,
                ...(injectText ? { lastInjectedStep: nextInjectedStep, lastTranscriptSize: nextTranscriptSize } : {}),
              },
            },
          };
        }, statePath);
      } catch {}
    }

    if (injectText) {
      return {
        injectSteps: [
          {
            systemMessage: {
              systemMessage: injectText,
            },
          },
        ],
      };
    }
    return {};
  }

  return {};
}

async function main() {
  const chunks = [];
  for await (const c of process.stdin) chunks.push(c);
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  let payload = {};
  if (raw) {
    try { payload = JSON.parse(raw); } catch {}
  }
  const out = processExtSubagentHook(payload);
  process.stdout.write(JSON.stringify(out) + '\n');
}

const isEntry = (() => {
  try {
    return Boolean(process.argv[1]) && process.argv[1].replace(/\\/g, '/').endsWith('/ext_subagent_hook.mjs');
  } catch {
    return false;
  }
})();

if (isEntry) {
  main().catch(() => {
    try { process.stdout.write('{}\n'); } catch {}
    process.exit(0);
  });
}
