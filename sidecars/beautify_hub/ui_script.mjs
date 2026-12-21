import {
  UI_EN_EXACT,
  UI_EN_PATTERNS,
  applyPluginDomLanguage,
  resolveUiLanguage,
  translatePluginUiText,
} from './ui_i18n.mjs';

export function createSidebarScript() {
  return `const UI_EN_EXACT = ${JSON.stringify(UI_EN_EXACT)};
const UI_EN_PATTERNS = ${JSON.stringify(UI_EN_PATTERNS)};
const resolveUiLanguageFn = ${resolveUiLanguage.toString()};
const translatePluginUiTextFn = ${translatePluginUiText.toString()};
const applyPluginDomLanguageFn = ${applyPluginDomLanguage.toString()};

let activeUiLang = 'zh-CN';
const uiOrigTextMap = new WeakMap();
const uiOrigAttrMap = new WeakMap();
const uiLastTextMap = new WeakMap();
const uiLastAttrMap = new WeakMap();
let uiLangApplying = false;
let uiLangRaf = 0;

function runSidecarDomLangNow() {
  if (!document.body || uiLangApplying) return;
  uiLangApplying = true;
  try {
    applyPluginDomLanguageFn(
      document.body,
      activeUiLang,
      UI_EN_EXACT,
      UI_EN_PATTERNS,
      uiOrigTextMap,
      uiOrigAttrMap,
      translatePluginUiTextFn,
      uiLastTextMap,
      uiLastAttrMap,
    );
  } finally {
    uiLangApplying = false;
  }
}

function scheduleSidecarDomLang() {
  if (uiLangApplying || activeUiLang !== 'en' || uiLangRaf) return;
  uiLangRaf = requestAnimationFrame(() => {
    uiLangRaf = 0;
    runSidecarDomLangNow();
  });
}

function syncSidecarUiLanguage(s) {
  const nextLang = resolveUiLanguageFn(s);
  document.documentElement.lang = nextLang;
  const hdrBtn = document.getElementById('hdrLangBtn');
  if (hdrBtn) {
    hdrBtn.textContent = nextLang === 'en' ? '中文' : 'EN';
    hdrBtn.title = nextLang === 'en' ? '切换插件界面为简体中文 (Switch to zh-CN)' : 'Switch plugin UI to English (切换英文)';
  }
  const uiPref = s?.uiLanguage || 'auto';
  for (const b of document.querySelectorAll('#segUiLang button')) {
    b.classList.toggle('active', b.dataset.uilang === uiPref);
  }
  const changed = nextLang !== activeUiLang;
  activeUiLang = nextLang;
  if (changed) {
    lastWallpaperSig = '';
    lastConflictUiSig = '';
    lastExtSubagentSig = '';
    lastImBridgeSig = '';
  }
  runSidecarDomLangNow();
}

const uiLangObserver = new MutationObserver(() => {
  if (!uiLangApplying && activeUiLang === 'en') scheduleSidecarDomLang();
});
if (document.body) {
  uiLangObserver.observe(document.body, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: ['title', 'placeholder', 'aria-label', 'data-tooltip'],
  });
}

const post = async (url, body = {}) => {
  if (window.sidecar && typeof window.sidecar.fetch === 'function') {
    const res = await window.sidecar.fetch(url, { method: 'POST', body: JSON.stringify(body) });
    return res.json();
  }
  const token = new URLSearchParams(location.search).get('token') || '';
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { 'x-sidecar-token': token } : {}) },
    body: JSON.stringify(body),
  });
  return res.json();
};

const fmtTok = n => {
  const v = Number(n) || 0;
  if (v >= 1e9) return (v / 1e9).toFixed(2) + 'B';
  if (v >= 1e6) return (v / 1e6).toFixed(2) + 'M';
  if (v >= 1e3) return (v / 1e3).toFixed(v >= 1e5 ? 0 : 1) + 'K';
  return String(v);
};

let wpFilter = 'all';
let latestData = null;

function detectHostIsDark() {
  const bg = getComputedStyle(document.documentElement).getPropertyValue('--background').trim();
  const hex = /^#([0-9a-f]{6})$/i.exec(bg);
  if (hex) {
    const n = parseInt(hex[1], 16);
    const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
    return (0.299 * r + 0.587 * g + 0.114 * b) < 130;
  }
  const rgb = /rgba?\\(\\s*(\\d+)\\s*,\\s*(\\d+)\\s*,\\s*(\\d+)/i.exec(bg);
  if (rgb) {
    return (0.299 * +rgb[1] + 0.587 * +rgb[2] + 0.114 * +rgb[3]) < 130;
  }
  return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
}

const UI_FONT_PACKS = {
  cyberpunk: {
    name: '⚡ 赛博机甲',
    urls: ['https://fonts.googleapis.com/css2?family=Chakra+Petch:wght@400;500;600;700&family=Orbitron:wght@500;600;700;800&family=Share+Tech+Mono&family=ZCOOL+QingKe+HuangYou&family=Noto+Sans+SC:wght@400;500;700&display=swap'],
    body: '"Chakra Petch", "Noto Sans SC", "PingFang SC", "Microsoft YaHei UI", sans-serif',
    display: '"Orbitron", "ZCOOL QingKe HuangYou", "Chakra Petch", "Noto Sans SC", sans-serif',
  },
  'organic-biophilic': {
    name: '🌿 森屿人文',
    urls: [
      'https://fonts.googleapis.com/css2?family=Cormorant+Garamond:wght@500;600;700&family=Nunito:wght@400;500;600;700&family=Noto+Serif+SC:wght@400;500;600;700&display=swap',
      'https://cdn.jsdelivr.net/npm/lxgw-wenkai-screen-webfont@1.7.0/lxgwwenkaigbscreen.css',
    ],
    body: '"Nunito", "LXGW WenKai Screen", "Noto Serif SC", "PingFang SC", "Microsoft YaHei", sans-serif',
    display: '"Cormorant Garamond", "Noto Serif SC", "STZhongsong", "Songti SC", Georgia, serif',
  },
  wenkai: {
    name: '✒️ 霞鹜文楷',
    urls: [
      'https://fonts.googleapis.com/css2?family=Nunito:wght@400;500;600;700&display=swap',
      'https://cdn.jsdelivr.net/npm/lxgw-wenkai-screen-webfont@1.7.0/lxgwwenkaigbscreen.css',
    ],
    body: '"Nunito", "LXGW WenKai Screen", "Kaiti SC", "KaiTi", "PingFang SC", "Microsoft YaHei", sans-serif',
    display: '"LXGW WenKai Screen", "Nunito", "Kaiti SC", "KaiTi", serif',
  },
  editorial: {
    name: '📖 书卷衬线',
    urls: ['https://fonts.googleapis.com/css2?family=Cormorant+Garamond:wght@500;600;700&family=Noto+Serif+SC:wght@400;500;600;700&display=swap'],
    body: '"Cormorant Garamond", "Noto Serif SC", "STZhongsong", "Songti SC", Georgia, serif',
    display: '"Cormorant Garamond", "Noto Serif SC", "STZhongsong", "Songti SC", Georgia, serif',
  },
  mono: {
    name: '💻 极客等宽',
    urls: ['https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;500;600;700&display=swap'],
    body: '"JetBrains Mono", "Microsoft YaHei", ui-monospace, Consolas, monospace',
    display: '"JetBrains Mono", "Microsoft YaHei", ui-monospace, monospace',
  },
};

let loadedUiFontSig = '';

function resolveUiEffectiveFont(s) {
  if (!s || s.appearanceEnabled === false) return 'native';
  const tf = s.themeFont || 'auto';
  if (tf !== 'auto') return tf;
  const sk = s.themeSkin || 'default';
  if (sk === 'cyberpunk' || sk === 'organic-biophilic') return sk;
  return 'native';
}

function syncPanelFont(s) {
  const root = document.documentElement;
  const eff = resolveUiEffectiveFont(s);
  const customClean = String(s?.customFontFamily || '').replace(/[\\r\\n\\t;{}<>\\\\/*\`]/g, ' ').trim().slice(0, 120);
  if (eff === 'custom' && customClean) {
    const wrapped = customClean.includes(',') ? customClean : '"' + customClean.replace(/"/g, '') + '"';
    root.style.setProperty('--agy-font-body', wrapped + ', system-ui, -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif');
    root.style.setProperty('--agy-font-display', wrapped + ', system-ui, -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif');
    root.setAttribute('data-ui-font', 'custom');
    for (const el of document.querySelectorAll('link[data-agy-beautify-ui-font="1"]')) el.remove();
    loadedUiFontSig = '';
    return;
  }
  const pack = UI_FONT_PACKS[eff];
  if (!pack) {
    root.style.removeProperty('--agy-font-body');
    root.style.removeProperty('--agy-font-display');
    root.removeAttribute('data-ui-font');
    for (const el of document.querySelectorAll('link[data-agy-beautify-ui-font="1"]')) el.remove();
    loadedUiFontSig = '';
    return;
  }
  root.style.setProperty('--agy-font-body', pack.body);
  root.style.setProperty('--agy-font-display', pack.display);
  root.setAttribute('data-ui-font', eff);
  const sig = eff + ':' + pack.urls.join('|');
  if (sig !== loadedUiFontSig) {
    for (const el of document.querySelectorAll('link[data-agy-beautify-ui-font="1"]')) el.remove();
    for (const href of pack.urls) {
      const lnk = document.createElement('link');
      lnk.rel = 'stylesheet';
      lnk.href = href;
      lnk.setAttribute('data-agy-beautify-ui-font', '1');
      document.head.appendChild(lnk);
    }
    loadedUiFontSig = sig;
  }
}

function syncPanelTheme(themeMode, themeSkin = 'default', settingsObj = null) {
  const dark = themeMode === 'dark' ? true : themeMode === 'light' ? false : detectHostIsDark();
  document.documentElement.setAttribute('data-ui-theme', dark ? 'dark' : 'light');
  const skin = themeSkin && themeSkin !== 'default' ? themeSkin : '';
  if (skin) document.documentElement.setAttribute('data-ui-skin', skin);
  else document.documentElement.removeAttribute('data-ui-skin');
  if (settingsObj) syncPanelFont(settingsObj);
}

window.addEventListener('message', ev => {
  if (ev.data?.type === 'theme-change') {
    setTimeout(() => syncPanelTheme(latestData?.settings?.themeMode || 'auto', latestData?.settings?.themeSkin || 'default', latestData?.settings || null), 20);
  }
});

// Main tabs
for (const btn of document.querySelectorAll('.tab')) {
  btn.onclick = () => {
    for (const b of document.querySelectorAll('.tab')) b.classList.remove('active');
    for (const p of document.querySelectorAll('.panel')) p.classList.remove('active');
    btn.classList.add('active');
    document.getElementById('tab-' + btn.dataset.tab).classList.add('active');
  };
}

// Wallpaper filter pills
for (const pill of document.querySelectorAll('#wpFilters .f-pill')) {
  pill.onclick = () => {
    wpFilter = pill.dataset.filter;
    for (const p of document.querySelectorAll('#wpFilters .f-pill')) p.classList.toggle('active', p === pill);
    if (latestData) renderWallpapers(latestData);
  };
}

function renderUpdateStatus(upd) {
  if (!upd) return;
  const curVer = upd.currentVersion ? 'v' + upd.currentVersion : '';
  const hdrVer = document.getElementById('hdrVer');
  if (hdrVer) hdrVer.textContent = curVer;
  const updCur = document.getElementById('updCurrentVer');
  if (updCur) updCur.textContent = curVer;
  const hdrBtn = document.getElementById('hdrUpdBtn');
  const stEl = document.getElementById('updStatusText');
  const notesEl = document.getElementById('updNotesBox');
  const instBtn = document.getElementById('btnInstallUpdate');
  const chkBtn = document.getElementById('btnCheckUpdate');
  const lnk = document.getElementById('lnkReleasePage');
  if (lnk && upd.releaseUrl) lnk.href = upd.releaseUrl;
  if (hdrBtn) {
    hdrBtn.style.display = 'inline-flex';
    if (upd.status === 'updating') {
      hdrBtn.className = 'badge ok';
      hdrBtn.disabled = true;
      hdrBtn.textContent = '⏳ 更新中...';
      hdrBtn.title = '正在下载并安装最新版本...';
    } else if (upd.hasUpdate && upd.latestVersion) {
      hdrBtn.className = 'badge ok';
      hdrBtn.style.cursor = 'pointer';
      hdrBtn.disabled = false;
      hdrBtn.textContent = '⬆ 升级 v' + upd.latestVersion;
      hdrBtn.title = '发现新版本 v' + upd.latestVersion + '，点击查看更新说明并一键升级';
    } else if (upd.status === 'checking') {
      hdrBtn.className = 'badge upd-btn';
      hdrBtn.disabled = true;
      hdrBtn.textContent = '⏳ 检查中...';
      hdrBtn.title = '正在连接 GitHub 检查最新版本...';
    } else if (upd.status === 'up-to-date') {
      hdrBtn.className = 'badge ok';
      hdrBtn.style.cursor = 'pointer';
      hdrBtn.disabled = false;
      hdrBtn.textContent = '✓ 已最新 · 检查';
      hdrBtn.title = '当前 ' + curVer + ' 已是最新版，点击重新检查更新';
    } else if (upd.status === 'error') {
      hdrBtn.className = 'badge warn';
      hdrBtn.style.cursor = 'pointer';
      hdrBtn.disabled = false;
      hdrBtn.textContent = '↻ 重试更新';
      hdrBtn.title = '检查失败：' + (upd.error || '网络异常') + '，点击重试';
    } else {
      hdrBtn.className = 'hdr-btn upd-btn';
      hdrBtn.disabled = false;
      hdrBtn.textContent = '🔄 更新';
      hdrBtn.title = '点击从 GitHub 检查最新版本';
    }
  }
  if (chkBtn) chkBtn.disabled = upd.status === 'checking' || upd.status === 'updating';
  if (instBtn) {
    instBtn.style.display = upd.hasUpdate ? 'inline-flex' : 'none';
    instBtn.disabled = upd.status === 'updating';
    instBtn.textContent = upd.status === 'updating'
      ? '正在下载安装...'
      : '⚡ 一键更新至 v' + (upd.latestVersion || '');
  }
  if (stEl) {
    if (upd.status === 'checking') stEl.textContent = '正在连接 GitHub 检查最新 Release...';
    else if (upd.status === 'updating') stEl.textContent = '正在下载更新包并校验 SHA-256，完成后自动热重载...';
    else if (upd.status === 'updated') stEl.textContent = '✅ 已更新至 v' + upd.currentVersion + '，正在热重载生效...';
    else if (upd.status === 'available') {
      const dt = upd.publishedAt ? ' · 发布于 ' + upd.publishedAt.slice(0, 10) : '';
      stEl.textContent = '发现新版本 v' + upd.latestVersion + '（当前 ' + curVer + '）' + dt + '。点击下方按钮即可自动覆盖并重载，个人设置与壁纸完全保留。';
    } else if (upd.status === 'up-to-date') {
      stEl.textContent = '✓ 当前已是最新版本 ' + curVer + '（来自 GitHub Releases）。';
    } else if (upd.status === 'error') {
      stEl.textContent = '检查/更新失败：' + (upd.error || '网络异常');
    }
  }
  if (notesEl) {
    if (upd.hasUpdate && upd.releaseNotes) {
      notesEl.style.display = 'block';
      notesEl.textContent = upd.releaseNotes;
    } else {
      notesEl.style.display = 'none';
    }
  }
}

function renderDashboard(data) {
  const badge = document.getElementById('cdpBadge');
  const cdpBanner = document.getElementById('cdpRepairBanner');
  const cdpHint = document.getElementById('cdpRepairHint');
  const isLin = data?.proxy?.platform === 'linux';
  const isMacPlat = data?.proxy?.platform === 'darwin';
  if (data.cdpState === 'ok') {
    badge.textContent = '已生效 (' + data.attachedCount + ')';
    badge.className = 'badge ok';
    if (cdpBanner) cdpBanner.classList.remove('show');
  } else if (data.cdpState === 'missing' || data.cdpState === 'unreachable') {
    badge.textContent = data.cdpState === 'missing' ? '未开启调试端口' : '调试端口未响应';
    badge.className = 'badge err';
    if (cdpBanner) cdpBanner.classList.add('show');
    if (cdpHint) {
      const diag = data.cdpError ? '（诊断：' + data.cdpError + '）' : '';
      if (isLin) {
        cdpHint.innerHTML = 'Linux 下 Antigravity 默认启动可能未携带 <code>--remote-debugging-port=0</code>。点击下方按钮自动修补应用菜单并重启，或在终端运行：<code>antigravity --remote-debugging-port=0 --remote-debugging-address=127.0.0.1</code>' + (diag ? '<br/>' + diag : '');
      } else if (isMacPlat) {
        cdpHint.innerHTML = 'macOS 下请点击下方按钮以调试端口重启，或在终端运行：<code>open -a Antigravity --args --remote-debugging-port=0 --remote-debugging-address=127.0.0.1</code>' + (diag ? '<br/>' + diag : '');
      } else {
        cdpHint.innerHTML = '常见原因：Antigravity 客户端自动更新重启（<code>--updated</code>）或从普通快捷方式启动，导致未携带 <code>--remote-debugging-port=0</code>。点击下方按钮即可自动补齐快捷方式调试参数并重启恢复（<b>不开免 TUN、零改程序文件</b>）。' + (diag ? '<br/>' + diag : '');
      }
    }
  } else {
    badge.textContent = '连接中 (' + data.cdpState + ')';
    badge.className = 'badge warn';
    if (cdpBanner) cdpBanner.classList.remove('show');
  }

  const ctx = data.context || {};
  const pct = Math.min(100, Math.round(ctx.contextPct || 0));
  const arc = document.getElementById('ctxArc');
  arc.setAttribute('stroke-dashoffset', (182.2 * (1 - pct / 100)).toFixed(1));
  arc.setAttribute('stroke', pct >= 90 ? '#ef4444' : pct >= 70 ? '#f59e0b' : '#38bdf8');
  document.getElementById('ctxPctText').textContent = pct + '%';
  document.getElementById('ctxModel').textContent = ctx.modelName || '';
  document.getElementById('ctxUsedMax').textContent = fmtTok(ctx.usedContext) + ' / ' + fmtTok(ctx.maxContext || 200000) + (ctx.compacted ? ' · 已压缩' : '');
  document.getElementById('ctxSubStats').textContent =
    (ctx.compacted ? '已执行 /compact 压缩 · ' : '') +
    '缓存命中 ' + (ctx.cacheHitPct != null ? ctx.cacheHitPct + '%' : '—') +
    ' · 速率 ' + (ctx.speedTokPerSec ? ctx.speedTokPerSec + ' tok/s' : '—');
  document.getElementById('ctxCached').textContent = fmtTok(ctx.cachedIn);
  document.getElementById('ctxUncached').textContent = fmtTok(ctx.uncachedIn);
  document.getElementById('ctxThink').textContent = fmtTok(ctx.thinkTokens);
  document.getElementById('ctxReply').textContent = fmtTok(ctx.replyTokens);

  const fmtReset = iso => {
    if (!iso) return '';
    const ts = Date.parse(iso);
    if (!Number.isFinite(ts)) return '';
    const diffMs = ts - Date.now();
    if (diffMs <= 60000) return '即将重置';
    const totalMin = Math.ceil(diffMs / 60000);
    const days = Math.floor(totalMin / 1440);
    const hrs = Math.floor((totalMin % 1440) / 60);
    const mins = totalMin % 60;
    const d = new Date(ts);
    const hhmm = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
    const mmdd = String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    if (days > 0) return days + '天' + hrs + 'h 后 (' + mmdd + ' ' + hhmm + ')';
    if (hrs > 0) return hrs + 'h' + (mins > 0 ? mins + 'm' : '') + ' 后 (' + hhmm + ')';
    return mins + 'm 后 (' + hhmm + ')';
  };
  const qBox = document.getElementById('quotaList');
  const quotas = Array.isArray(data.quotas) ? data.quotas : [];
  const validGroups = quotas
    .map(q => {
      const wins = (Array.isArray(q.windows) && q.windows.length ? q.windows : (typeof q.remainingFraction === 'number' ? [{ label: '配额', remainingFraction: q.remainingFraction, resetTime: q.resetTime || '' }] : []))
        .filter(w => typeof w.remainingFraction === 'number');
      return wins.length ? { name: q.name, windows: wins } : null;
    })
    .filter(Boolean);
  if (!validGroups.length) {
    qBox.textContent = '暂未获取到配额池数据';
  } else {
    qBox.innerHTML = '';
    for (const q of validGroups) {
      const box = document.createElement('div');
      box.style.cssText = 'margin-top:7px;padding:8px 10px;border-radius:10px;background:var(--agy-card-alt);border:1px solid var(--agy-border);';
      const title = document.createElement('div');
      title.style.cssText = 'font-size:12px;font-weight:700;color:var(--agy-text);margin-bottom:4px;';
      title.textContent = q.name;
      box.appendChild(title);
      for (const w of q.windows) {
        const qpct = Math.max(0, Math.min(100, Math.round(w.remainingFraction * 100)));
        const rst = fmtReset(w.resetTime) || (qpct >= 100 ? '满额' : '');
        const row = document.createElement('div');
        row.className = 'bar-row';
        row.innerHTML = '<div class="bar-head"><span></span><span style="color:var(--agy-text-muted);font-size:10.5px;"></span></div><div class="bar-track"><div class="bar-fill"></div></div>';
        row.querySelector('.bar-head span:first-child').textContent = (w.label || '配额') + ' · ' + qpct + '%';
        row.querySelector('.bar-head span:last-child').textContent = rst;
        const fill = row.querySelector('.bar-fill');
        fill.style.width = qpct + '%';
        if (qpct <= 20) fill.style.background = '#ef4444';
        else if (qpct <= 50) fill.style.background = '#f59e0b';
        box.appendChild(row);
      }
      qBox.appendChild(box);
    }
  }

  const fmtUsd = v => {
    const n = Number(v) || 0;
    return n >= 0.01 || n === 0 ? '$' + n.toFixed(2) : '$' + n.toFixed(4);
  };
  const u = data.usage;
  if (u) {
    document.getElementById('scannedConvs').textContent = u.scannedConversations + ' 个本地会话';
    document.getElementById('tokToday').textContent = fmtTok(u.totals.today.tokens);
    document.getElementById('tokWeek').textContent = fmtTok(u.totals.week.tokens);
    document.getElementById('tokMonth').textContent = fmtTok(u.totals.month.tokens);
    document.getElementById('tokAll').textContent = fmtTok(u.totals.all.tokens);
    const setTxt = (id, t) => { const el = document.getElementById(id); if (el) el.textContent = t; };
    setTxt('usdToday', fmtUsd(u.totals.today.costUsd));
    setTxt('usdWeek', fmtUsd(u.totals.week.costUsd));
    setTxt('usdMonth', fmtUsd(u.totals.month.costUsd));
    setTxt('usdAll', fmtUsd(u.totals.all.costUsd) + ' · 省 ' + fmtUsd(u.totals.all.savedUsd));

    const chart = document.getElementById('dailyChart');
    chart.innerHTML = '';
    const maxDay = Math.max(1, ...u.daily14.map(d => d.tokens));
    for (const d of u.daily14) {
      const col = document.createElement('div');
      col.className = 'd-col';
      col.title = d.date + ': ' + fmtUsd(d.costUsd) + ' / ' + fmtTok(d.tokens) + ' tokens (' + d.requests + ' 次请求)';
      const bar = document.createElement('div');
      bar.className = 'd-bar';
      bar.style.height = Math.max(4, Math.round((d.tokens / maxDay) * 56)) + 'px';
      const lbl = document.createElement('div');
      lbl.className = 'd-lbl';
      lbl.textContent = d.date.slice(8);
      col.append(bar, lbl);
      chart.appendChild(col);
    }

    const mBox = document.getElementById('modelUsageList');
    mBox.innerHTML = '';
    const totalAll = Math.max(1, u.totals.all.tokens);
    for (const m of u.byModel) {
      const mpct = Math.round((m.tokens / totalAll) * 100);
      const row = document.createElement('div');
      row.className = 'bar-row';
      row.innerHTML = '<div class="bar-head"><span></span><span></span></div><div class="bar-track"><div class="bar-fill"></div></div>';
      row.querySelector('.bar-head span:first-child').textContent = m.model;
      row.querySelector('.bar-head span:last-child').textContent = fmtUsd(m.costUsd) + ' · ' + fmtTok(m.tokens) + ' (' + mpct + '%)';
      row.querySelector('.bar-fill').style.width = Math.max(2, mpct) + '%';
      mBox.appendChild(row);
    }
  }

  renderUpdateStatus(data.update);
  renderProxyStatus(data.proxy, data.settings);
  renderConflictsAndModules(data);
}

let lastConflictUiSig = '';
function renderConflictsAndModules(data) {
  const s = data?.settings || {};
  const cf = data?.conflicts;
  const mods = Array.isArray(data?.modules) ? data.modules : [];
  const modFlags = mods.map(m => s[m.settingKey] !== false ? 1 : 0).join('');
  const uiSig = JSON.stringify([activeUiLang, modFlags, cf?.summary, cf?.officialStatus, (cf?.conflicts || []).map(c => [c.id, c.active, c.avoided, c.sourceEnabled, c.isOrphanResidue, c.canCleanupResidue]), (cf?.plugins || []).length]);
  if (uiSig === lastConflictUiSig) return;
  lastConflictUiSig = uiSig;

  const offSt = cf?.officialStatus;
  const offBadge = document.getElementById('offVerBadge');
  const offMeta = document.getElementById('offVerMeta');
  if (offSt && offBadge && offMeta) {
    offBadge.textContent = offSt.label || '未知';
    offBadge.className = 'badge ' + (offSt.status === 'dom-changed' ? 'err' : offSt.status === 'updated' ? 'warn' : offSt.status === 'verified' ? 'ok' : '');
    const domTxt = offSt.domHealth?.checked
      ? (offSt.domHealth.ok ? '✓ 核心页面锚点正常' : '⚠ 锚点缺失：' + (offSt.domHealth.missingAnchors || []).join(', '))
      : '待页面连接后自检';
    offMeta.textContent = offSt.detail + '（插件验证基线：v' + (offSt.testedVersion || '44.9.1') + ' · ' + domTxt + '）';
  }

  const appBanner = document.getElementById('appearanceOffBanner');
  if (appBanner) appBanner.classList.toggle('show', s.appearanceEnabled === false);

  const dot = document.getElementById('tabConflictDot');
  const activeCount = cf?.summary?.activeConflicts || 0;
  if (dot) {
    dot.textContent = String(activeCount);
    dot.classList.toggle('show', activeCount > 0);
  }

  const badge = document.getElementById('cfStatusBadge');
  if (badge && cf?.summary) {
    const st = cf.summary.status;
    if (st === 'conflict') { badge.textContent = '⚠ ' + activeCount + ' 项高危冲突'; badge.className = 'badge err'; }
    else if (st === 'warn') { badge.textContent = '⚠ ' + activeCount + ' 项功能重叠'; badge.className = 'badge warn'; }
    else if (st === 'avoided') { badge.textContent = '✓ 已全部安全避让'; badge.className = 'badge ok'; }
    else { badge.textContent = '✓ 无冲突'; badge.className = 'badge ok'; }
  }

  const setVal = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = String(v); };
  if (cf?.summary) {
    setVal('cfScanned', cf.summary.scannedPlugins ?? 0);
    setVal('cfActive', cf.summary.activeConflicts ?? 0);
    setVal('cfAvoided', cf.summary.avoidedCount ?? 0);
    setVal('cfInactive', cf.summary.inactiveConflicts ?? 0);
    const activeEl = document.getElementById('cfActive');
    if (activeEl) activeEl.style.color = activeCount > 0 ? 'var(--agy-err)' : 'var(--agy-ok)';
    const avoidBtn = document.getElementById('btnAvoidAllConflicts');
    if (avoidBtn) {
      avoidBtn.style.display = activeCount > 0 ? 'inline-flex' : 'none';
      avoidBtn.textContent = '🛡️ 一键避让全部活跃冲突 (' + activeCount + ')';
    }
  }

  const cfList = document.getElementById('cfConflictList');
  if (cfList && cf) {
    const items = Array.isArray(cf.conflicts) ? cf.conflicts : [];
    if (!items.length) {
      cfList.innerHTML = '<div class="sub-txt" style="color:var(--agy-ok);">✓ 未发现功能重叠或页面注入冲突</div>';
    } else {
      cfList.innerHTML = '';
      for (const c of items) {
        const box = document.createElement('div');
        box.className = 'cf-box' + (c.active ? ' active' : c.avoided ? ' avoided' : '');
        const head = document.createElement('div');
        head.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap;margin-bottom:4px;';
        const pair = document.createElement('div');
        pair.style.cssText = 'font-size:12px;font-weight:700;color:var(--agy-text);';
        pair.textContent = c.moduleIcon + ' ' + c.moduleShortName + ' ⚡ ' + c.sourceName + (c.sourceEnabled ? '' : ' (已停用)');
        const tag = document.createElement('span');
        tag.className = 'cf-tag ' + (c.active ? (c.isOrphanResidue ? 'warn' : 'err') : c.avoided ? 'ok' : 'muted');
        tag.textContent = c.active ? (c.isOrphanResidue ? '🧹 窗口内存残留' : '🔴 活跃冲突') : c.avoided ? '✓ 已避让' : '对方已停用';
        head.append(pair, tag);
        const reason = document.createElement('div');
        reason.className = 'sub-txt';
        reason.style.cssText = 'line-height:1.45;margin-bottom:5px;';
        reason.textContent = c.reason;
        const foot = document.createElement('div');
        foot.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap;';
        const evWrap = document.createElement('div');
        for (const ev of (c.evidence || []).slice(0, 3)) {
          const sp = document.createElement('span');
          sp.className = 'ev-mini';
          sp.textContent = ev;
          evWrap.appendChild(sp);
        }
        foot.appendChild(evWrap);
        const btnWrap = document.createElement('div');
        btnWrap.style.cssText = 'display:flex;align-items:center;gap:6px;flex-wrap:wrap;';
        if (c.canCleanupResidue && c.cleanupTarget) {
          const cleanBtn = document.createElement('button');
          cleanBtn.type = 'button';
          cleanBtn.className = 'btn primary';
          cleanBtn.style.cssText = 'padding:4px 9px;font-size:11px;';
          cleanBtn.textContent = '🧹 一键清理残留';
          cleanBtn.onclick = async () => {
            cleanBtn.disabled = true;
            cleanBtn.textContent = '正在清理...';
            const msg = document.getElementById('cfActionMsg');
            try {
              const res = await post('/api/conflicts/cleanup-residue', { target: c.cleanupTarget });
              if (res?.conflicts && latestData) {
                latestData.conflicts = res.conflicts;
                latestData.settings = res.settings || latestData.settings;
                renderConflictsAndModules(latestData);
              }
              const cleaned = (res?.cleanedGlobals?.length || 0) + (res?.cleanedNodes?.length || 0);
              if (msg) msg.textContent = res?.ok
                ? (cleaned > 0 ? ('✓ 已清理 ' + cleaned + ' 处旧插件页面残留，冲突已解除！') : '✓ 当前窗口已无对应残留')
                : (res?.error || '清理失败，请按 Ctrl+R / ⌘R 重载窗口');
              await refresh(false);
            } finally {
              cleanBtn.disabled = false;
            }
          };
          btnWrap.appendChild(cleanBtn);
        }
        if (c.sourceEnabled) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'btn' + (c.moduleEnabled && !c.canCleanupResidue ? ' primary' : '');
          btn.style.cssText = 'padding:4px 9px;font-size:11px;';
          btn.textContent = c.moduleEnabled ? ('禁用「' + c.moduleShortName + '」') : '恢复启用';
          btn.onclick = async () => {
            const nextVal = !c.moduleEnabled;
            const res = await post('/api/modules/apply', { patch: { [c.settingKey]: nextVal } });
            const msg = document.getElementById('cfActionMsg');
            if (msg) msg.textContent = nextVal ? ('✓ 已重新启用「' + c.moduleShortName + '」模块') : ('✓ 已禁用「' + c.moduleShortName + '」模块，成功避让冲突');
            if (res?.conflicts && latestData) {
              latestData.settings = res.settings;
              latestData.conflicts = res.conflicts;
              renderConflictsAndModules(latestData);
            }
            lastWallpaperSig = '';
            await refresh(false);
          };
          btnWrap.appendChild(btn);
        }
        if (btnWrap.childNodes.length > 0) foot.appendChild(btnWrap);
        box.append(head, reason, foot);
        cfList.appendChild(box);
      }
    }
  }

  const plBox = document.getElementById('cfPluginList');
  if (plBox && cf) {
    const pls = Array.isArray(cf.plugins) ? cf.plugins : [];
    plBox.innerHTML = '';
    if (!pls.length) {
      plBox.innerHTML = '<div class="sub-txt">未发现其他已安装插件。</div>';
    } else {
      for (const p of pls) {
        const row = document.createElement('div');
        row.className = 'hist-item';
        const left = document.createElement('div');
        left.className = 'hist-main';
        const nm = document.createElement('div');
        nm.className = 'hist-name';
        nm.textContent = (p.enabled ? '🟢 ' : '⚪ ') + p.displayName + (p.version ? ' v' + p.version : '');
        const sub = document.createElement('div');
        sub.className = 'hist-dir';
        sub.textContent = (p.enabled ? '已启用' : '已停用') + (p.usesCdp ? ' · CDP 页面注入' : '') + (p.hasSidecar ? ' · 含 Sidecar' : '');
        left.append(nm, sub);
        const st = document.createElement('span');
        st.className = 'cf-tag ' + (p.activeConflictCount > 0 ? 'err' : p.conflictCount > 0 ? 'muted' : 'ok');
        st.textContent = p.activeConflictCount > 0 ? (p.activeConflictCount + ' 冲突') : p.conflictCount > 0 ? (p.conflictCount + ' 重叠') : '✓ 兼容';
        row.append(left, st);
        plBox.appendChild(row);
      }
    }
  }

  const modBox = document.getElementById('modToggleList');
  const cntEl = document.getElementById('modEnabledCount');
  if (modBox && mods.length) {
    const enabledCount = mods.filter(m => s[m.settingKey] !== false).length;
    if (cntEl) cntEl.textContent = enabledCount + ' / ' + mods.length + ' 已启用';
    const byMod = cf?.byModule || {};
    modBox.innerHTML = '';
    const catOrder = [];
    const byCat = new Map();
    for (const m of mods) {
      const cat = m.category || '其他';
      if (!byCat.has(cat)) {
        catOrder.push(cat);
        byCat.set(cat, []);
      }
      byCat.get(cat).push(m);
    }
    for (const cat of catOrder) {
      const gTitle = document.createElement('div');
      gTitle.className = 'mod-group-title';
      gTitle.textContent = cat;
      modBox.appendChild(gTitle);
      for (const m of byCat.get(cat)) {
        const on = s[m.settingKey] !== false;
        const hits = byMod[m.id] || [];
        const activeHit = hits.find(h => h.sourceEnabled && on);
        const avoidedHit = hits.find(h => h.sourceEnabled && !on);
        const row = document.createElement('label');
        row.className = 'mod-item' + (activeHit ? ' conflict' : '');
        const chk = document.createElement('input');
        chk.type = 'checkbox';
        chk.checked = on;
        chk.style.marginTop = '2px';
        chk.onchange = async () => {
          const res = await post('/api/modules/apply', { patch: { [m.settingKey]: chk.checked } });
          if (res?.conflicts && latestData) {
            latestData.settings = res.settings;
            latestData.conflicts = res.conflicts;
            renderConflictsAndModules(latestData);
          }
          lastWallpaperSig = '';
          await refresh(false);
        };
        const main = document.createElement('div');
        main.className = 'mod-item-main';
        const top = document.createElement('div');
        top.className = 'mod-item-top';
        top.innerHTML = '<span>' + m.icon + '</span><span></span>';
        top.children[1].textContent = m.name;
        const desc = document.createElement('div');
        desc.className = 'toggle-sub';
        desc.textContent = m.desc;
        main.append(top, desc);
        if (activeHit) {
          const tg = document.createElement('div');
          tg.style.marginTop = '3px';
          tg.innerHTML = '<span class="cf-tag err"></span>';
          tg.firstChild.textContent = '⚠ 与「' + activeHit.sourceName + '」冲突';
          main.appendChild(tg);
        } else if (avoidedHit) {
          const tg = document.createElement('div');
          tg.style.marginTop = '3px';
          tg.innerHTML = '<span class="cf-tag ok"></span>';
          tg.firstChild.textContent = '✓ 已关闭以避让「' + avoidedHit.sourceName + '」';
          main.appendChild(tg);
        }
        row.append(chk, main);
        modBox.appendChild(row);
      }
    }
  }
}

function renderProxyStatus(px, s = {}) {
  const badge = document.getElementById('noTunBadge');
  const meta = document.getElementById('noTunMetaBox');
  const chkEn = document.getElementById('chkNoTunEnabled');
  const chkSc = document.getElementById('chkNoTunShortcuts');
  const chkSm = document.getElementById('chkNoTunStartMenu');
  const chkEnv = document.getElementById('chkNoTunUserEnv');
  const inp = document.getElementById('inpNoTunUrl');
  const chips = document.getElementById('proxyPortChips');
  const restartBtn = document.getElementById('btnProxyRestart');
  if (!px || !badge) return;

  if (px.running?.injected) {
    badge.textContent = '✓ 免 TUN 运行中';
    badge.className = 'badge ok';
  } else if (px.enabled) {
    badge.textContent = '已配置 · 待重启生效';
    badge.className = 'badge warn';
  } else {
    badge.textContent = '未启用';
    badge.className = 'badge';
  }

  if (chkEn) chkEn.checked = Boolean(px.enabled);
  if (chkSc) chkSc.checked = px.syncShortcuts !== false;
  if (chkSm) chkSm.checked = Boolean(px.startMenuShortcutEnabled ?? s?.noTunStartMenuShortcut);
  if (chkEnv) chkEnv.checked = Boolean(px.syncUserEnv);
  if (inp && document.activeElement !== inp) {
    inp.value = px.configuredProxyUrl || (px.source === 'manual' ? (px.effectiveProxy?.url || '') : '');
  }
  for (const b of document.querySelectorAll('#segNoTunSource button')) {
    b.classList.toggle('active', b.dataset.src === (px.source || 'auto'));
  }

  const isMac = px.platform === 'darwin';
  const isLinux = px.platform === 'linux';
  const supportsDesk = px.platform === 'win32' || isMac || isLinux;
  const deskName = px.desktopShortcutName || (isMac ? 'Antigravity (免 TUN).app' : isLinux ? 'Antigravity (免 TUN).desktop' : 'Antigravity (免 TUN).lnk');

  const scTitle = document.getElementById('noTunShortcutTitle');
  const scSub = document.getElementById('noTunShortcutSub');
  const smRow = document.getElementById('noTunStartMenuRow');
  const smTitle = document.getElementById('noTunStartMenuTitle');
  const smSub = document.getElementById('noTunStartMenuSub');
  const envTitle = document.getElementById('noTunUserEnvTitle');
  const envSub = document.getElementById('noTunUserEnvSub');
  const wpPathInp = document.getElementById('wpPathInput');
  const btnCdpOnly = document.getElementById('btnRepairCdpOnly');
  const btnTabCdpOnly = document.getElementById('btnTabRepairCdpOnly');
  const noTunDrawer = document.getElementById('noTunDrawer');
  const btnRestore = document.getElementById('btnProxyRestore');
  const btnRestoreFull = document.getElementById('btnProxyRestoreFull');
  const cliDesc = document.getElementById('cliProxyDesc');
  if (noTunDrawer && (px.enabled || px.running?.injected) && !noTunDrawer.dataset.userToggled) {
    noTunDrawer.open = true;
  }
  if (smRow) smRow.style.display = supportsDesk ? 'flex' : 'none';
  if (isMac) {
    if (scTitle) scTitle.textContent = '模式一：桌面「Antigravity (免 TUN).app」无终端启动器（推荐）';
    if (scSub) scSub.textContent = '自动读取 macOS 系统代理 (scutil)，仅对 Antigravity 生效、零终端弹窗，关闭即删除';
    if (smTitle) smTitle.textContent = '同时添加到「应用程序 (~/Applications)」';
    if (smSub) smSub.textContent = '在 ~/Applications 同步生成「Antigravity (免 TUN).app」，支持 Spotlight 聚焦搜索与启动台直达';
    if (envTitle) envTitle.textContent = '模式二：同步到 macOS 会话环境变量 (launchctl)';
    if (envSub) envSub.textContent = '通过 launchctl setenv 写入大小写代理变量，让程序坞 (Dock) 与新开终端也直接免 TUN';
    if (wpPathInp) wpPathInp.placeholder = '或粘贴本地图片路径，如 ~/Pictures/bg.jpg';
    if (btnCdpOnly) btnCdpOnly.textContent = '查看终端调试启动命令';
    if (btnTabCdpOnly) btnTabCdpOnly.textContent = '查看终端调试启动命令';
    if (btnRestore) btnRestore.textContent = '↩ 关闭免 TUN 并还原环境变量';
    if (btnRestoreFull) btnRestoreFull.style.display = 'none';
    if (cliDesc) cliDesc.innerHTML = '开启上方「模式二 (launchctl)」可同步到图形会话；在当前 Terminal / iTerm2 中可直接复制下方单次命令，或调用零污染包装脚本 <code>agy-proxy.sh</code>：';
  } else if (isLinux) {
    if (scTitle) scTitle.textContent = '模式一：桌面「Antigravity (免 TUN).desktop」启动器（推荐）';
    if (scSub) scSub.textContent = '自动探测 GNOME / KDE 系统代理与常见本地端口，仅对 Antigravity 生效、关闭即删除';
    if (smTitle) smTitle.textContent = '同时添加到「应用菜单 (~/.local/share/applications)」';
    if (smSub) smSub.textContent = '同步写入标准 Freedesktop .desktop 入口，支持 GNOME / KDE / rofi 直接搜索启动';
    if (envTitle) envTitle.textContent = '模式二：同步到 Linux 用户会话环境变量 (environment.d)';
    if (envSub) envSub.textContent = '写入 ~/.config/environment.d/90-agy-beautify-proxy.conf 并同步 systemd 用户会话';
    if (wpPathInp) wpPathInp.placeholder = '或粘贴本地图片路径，如 ~/Pictures/bg.jpg';
    if (btnCdpOnly) btnCdpOnly.textContent = '仅修复应用菜单 (.desktop)';
    if (btnTabCdpOnly) btnTabCdpOnly.textContent = '仅修复应用菜单 (.desktop)';
    if (btnRestore) btnRestore.textContent = '↩ 关闭免 TUN（保留汉化/仪表）';
    if (btnRestoreFull) btnRestoreFull.style.display = 'inline-flex';
    if (cliDesc) cliDesc.innerHTML = '开启上方「模式二 (environment.d)」将在下次会话对图形应用生效；在当前终端中可直接复制下方单次命令，或调用零污染包装脚本 <code>agy-proxy.sh</code>：';
  }

  if (meta) {
    const lines = [];
    const sysTxt = px.osProxy?.enabled
      ? '已开启 (' + (px.osProxy.url || px.osProxy.rawServer) + ')'
      : (px.effectiveProxy?.alive ? '未开系统代理，探测到 ' + px.effectiveProxy.url : '未开启（请先打开梯子普通系统代理）');
    lines.push('系统代理：' + sysTxt);
    lines.push('当前进程：' + (px.running?.injected ? '✓ 已注入代理 (' + px.running.proxyUrl + ')，可关闭 TUN' : '尚未注入（启用后点击「重启进入免 TUN 模式」生效）'));
    if (px.tun?.active) {
      const names = (px.tun.adapters || []).map(a => a.name).join(', ');
      lines.push('TUN 状态：检测到 TUN 网卡 (' + names + ')' + (px.running?.injected ? ' — 现在可以放心关掉 TUN 了！' : ''));
    } else {
      lines.push('TUN 状态：✓ 未开启 TUN 虚拟网卡');
    }
    if (px.desktopShortcut) lines.push('桌面入口：✓ 已生成「' + deskName + '」（以后直接双击启动即可免 TUN）');
    else if (supportsDesk) lines.push('桌面入口：尚未生成（点击下方「🖥 生成桌面图标」或启用免 TUN 即可自动创建）');
    if (supportsDesk) {
      const smLbl = isMac ? '应用程序' : isLinux ? '应用菜单' : '开始菜单';
      if (px.startMenuShortcut) lines.push(smLbl + '：✓ 已同步生成「' + deskName + '」');
      else lines.push(smLbl + '：未创建（勾选下方选项即可同步发一份）');
    }
    if (px.userEnv?.synced) lines.push((isMac ? 'macOS 会话环境变量' : isLinux ? 'Linux 用户会话环境变量' : '用户环境变量') + '：已同步 (' + px.userEnv.httpsProxy + ')');
    meta.textContent = lines.join('\\n');
    meta.style.whiteSpace = 'pre-line';
  }
  const deskBtn = document.getElementById('btnProxyDesktop');
  if (deskBtn) {
    deskBtn.style.display = supportsDesk ? 'inline-flex' : 'none';
    deskBtn.textContent = px.desktopShortcut ? '↻ 修复桌面图标' : '🖥 生成桌面图标';
  }

  if (chips) {
    const presets = [];
    for (const item of (px.listening || []).slice(0, 3)) {
      presets.push({ url: item.url, label: '● ' + item.port + ' (' + item.label.split(' ')[0] + ')' });
    }
    const fallbacks = isMac
      ? [{ port: 7897, tag: 'Clash Verge' }, { port: 7890, tag: 'ClashX' }, { port: 6152, tag: 'Surge' }, { port: 10808, tag: 'V2Box' }]
      : [{ port: 7897, tag: 'Clash Verge' }, { port: 7890, tag: 'Clash' }, { port: 10808, tag: 'v2rayN' }];
    for (const fb of fallbacks) {
      const u = 'http://127.0.0.1:' + fb.port;
      if (!presets.some(x => x.url === u)) presets.push({ url: u, label: fb.port + ' ' + fb.tag });
    }
    chips.innerHTML = '';
    for (const item of presets.slice(0, 4)) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'f-pill' + ((px.configuredProxyUrl || px.effectiveProxy?.url) === item.url ? ' active' : '');
      btn.textContent = item.label;
      btn.onclick = async () => {
        if (inp) inp.value = item.url;
        const msg = document.getElementById('noTunMsg');
        if (msg) msg.textContent = '正在应用代理 ' + item.url + '...';
        const res = await post('/api/proxy/apply', { noTunSource: 'manual', noTunProxyUrl: item.url, noTunEnabled: true });
        if (msg) msg.textContent = res.ok ? '✓ 已切换至 ' + item.url + '，重启 Antigravity 生效' : ('失败：' + (res.error || '未知错误'));
        if (res.status && latestData) { latestData.proxy = res.status; renderProxyStatus(res.status, res.settings); }
      };
      chips.appendChild(btn);
    }
  }

  if (restartBtn) {
    restartBtn.textContent = px.running?.injected ? '↻ 重新加载免 TUN 代理' : '⚡ 重启进入免 TUN 模式';
  }

  const cliBadge = document.getElementById('cliProxyBadge');
  const cliCmdEl = document.getElementById('cliProxyCmd');
  const cliCopyWrapBtn = document.getElementById('btnCopyCliWrapper');
  if (px.cliProxy && cliCmdEl) {
    const cmdText = px.platform === 'win32' ? px.cliProxy.powershellCmd : px.cliProxy.posixCmd;
    cliCmdEl.textContent = cmdText;
    if (cliBadge) {
      if (px.cliProxy.autoEnabledByUserEnv) {
        cliBadge.textContent = '✓ 新开终端已自动生效';
        cliBadge.className = 'badge ok';
      } else {
        cliBadge.textContent = '支持单次 / 环境变量';
        cliBadge.className = 'badge';
      }
    }
    if (cliCopyWrapBtn) {
      cliCopyWrapBtn.style.display = px.cliProxy.wrapperPath ? 'inline-flex' : 'none';
    }
  }
}

function renderWallpapers(data) {
  const s = data.settings || {};
  const grid = document.getElementById('wpGrid');
  grid.innerHTML = '';
  const items = (data.wallpapers || []).filter(wp => {
    if (wpFilter === 'all') return true;
    if (wpFilter === 'custom') return !wp.builtin;
    return wp.tone === wpFilter || wp.tone === 'both';
  });
  if (!items.length) {
    grid.innerHTML = '<div class="sub-txt" style="grid-column:1/-1;padding:12px 0;text-align:center;">该分类下暂无壁纸，拖放或点击上方按钮即可添加</div>';
    return;
  }
  const toneLabel = { light: '☀ 浅色', dark: '🌙 深色', both: '✨ 通用', custom: '🖼 自定义' };
  for (const wp of items) {
    const card = document.createElement('div');
    card.className = 'wp-card' + (wp.id === s.wallpaperId ? ' active' : '');
    const thumb = document.createElement('div');
    thumb.className = 'wp-thumb';
    if (wp.id === 'none') {
      thumb.textContent = '默认无壁纸';
    } else {
      thumb.style.backgroundImage = 'url("/wallpaper?id=' + encodeURIComponent(wp.id) + '")';
    }
    const tag = document.createElement('span');
    tag.className = 'wp-tone';
    tag.textContent = toneLabel[wp.tone] || '✨ 通用';
    thumb.appendChild(tag);

    const nm = document.createElement('div');
    nm.className = 'wp-name';
    const sp = document.createElement('span');
    sp.textContent = wp.name;
    sp.title = wp.name;
    nm.appendChild(sp);
    if (!wp.builtin) {
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'wp-del';
      del.textContent = '✕';
      del.title = '删除自定义壁纸';
      del.onclick = async ev => {
        ev.stopPropagation();
        await post('/api/wallpaper/delete', { id: wp.id });
        lastWallpaperSig = '';
        await refresh(false);
      };
      nm.appendChild(del);
    }
    card.append(thumb, nm);
    card.onclick = async () => {
      await post('/api/settings', { wallpaperId: wp.id });
      lastWallpaperSig = '';
      await refresh(false);
    };
    grid.appendChild(card);
  }
}

function renderSettingsAndWallpapers(data) {
  latestData = data;
  const s = data.settings || {};
  syncSidecarUiLanguage(s);
  syncPanelTheme(s.themeMode || 'auto', s.themeSkin || 'default', s);

  for (const el of document.querySelectorAll('input[type="checkbox"][data-setting]')) {
    el.checked = s[el.dataset.setting] !== false;
  }

  for (const b of document.querySelectorAll('#segTheme button')) {
    b.classList.toggle('active', b.dataset.theme === (s.themeMode || 'auto'));
  }
  for (const b of document.querySelectorAll('#segGlass button')) {
    b.classList.toggle('active', b.dataset.glass === (s.glassStyle || 'liquid'));
  }
  for (const b of document.querySelectorAll('#segPos button')) {
    b.classList.toggle('active', b.dataset.pos === (s.wallpaperPosition || 'top'));
  }
  for (const b of document.querySelectorAll('#segCapsule button')) {
    b.classList.toggle('active', b.dataset.cap === (s.compactCapsule || 'auto'));
  }

  // Presets
  const pGrid = document.getElementById('presetGrid');
  pGrid.innerHTML = '';
  for (const p of data.presets || []) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'preset-card' + (s.activePreset === p.id ? ' active' : '');
    btn.innerHTML = '<div class="preset-top"><span>' + p.icon + '</span><span>' + p.name + '</span></div><div class="preset-desc">' + p.desc + '</div>';
    btn.onclick = async () => {
      await post('/api/preset', { presetId: p.id });
      lastWallpaperSig = '';
      await refresh(false);
    };
    pGrid.appendChild(btn);
  }

  // Theme Fonts
  const fGrid = document.getElementById('fontGrid');
  const fBadge = document.getElementById('fontActiveBadge');
  const fDesc = document.getElementById('fontDescText');
  const cRow = document.getElementById('customFontRow');
  const cInp = document.getElementById('customFontInput');
  const fontPresets = Array.isArray(data.fontPresets) && data.fontPresets.length ? data.fontPresets : [
    { id: 'auto', name: '跟随主题', icon: '✨', desc: '自动匹配当前氛围预设专属字体' },
    { id: 'native', name: '原生默认', icon: '🔤', desc: '保留 Antigravity 原生 Google Sans Flex' },
    { id: 'cyberpunk', name: '赛博机甲', icon: '⚡', desc: 'Orbitron + Chakra Petch + 站酷庆科黄油' },
    { id: 'organic-biophilic', name: '森屿人文', icon: '🌿', desc: 'Cormorant Garamond + Nunito + 霞鹜文楷' },
    { id: 'wenkai', name: '霞鹜文楷', icon: '✒️', desc: 'Nunito + LXGW WenKai Screen' },
    { id: 'editorial', name: '书卷衬线', icon: '📖', desc: 'Cormorant Garamond + 思源宋体' },
    { id: 'mono', name: '极客等宽', icon: '💻', desc: 'JetBrains Mono 等宽风格' },
    { id: 'custom', name: '自定义字体', icon: '✍️', desc: '填写本机已安装的字体名称' },
  ];
  const curFont = s.themeFont || 'auto';
  const effFont = resolveUiEffectiveFont(s);
  if (fGrid) {
    fGrid.innerHTML = '';
    for (const fp of fontPresets) {
      const fb = document.createElement('button');
      fb.type = 'button';
      fb.className = 'font-pill' + (curFont === fp.id ? ' active' : '');
      fb.innerHTML = '<span>' + fp.icon + '</span><span>' + fp.name + '</span>';
      fb.title = fp.desc || fp.name;
      fb.onclick = async () => {
        await post('/api/settings', { themeFont: fp.id, activePreset: s.activePreset });
        lastWallpaperSig = '';
        await refresh(false);
      };
      fGrid.appendChild(fb);
    }
  }
  if (fBadge) {
    const effPack = UI_FONT_PACKS[effFont];
    const effTxt = effFont === 'custom'
      ? (s.customFontFamily || '未填字体名')
      : (effPack ? effPack.name : '🔤 原生默认');
    fBadge.textContent = curFont === 'auto' ? ('跟随 · ' + effTxt) : effTxt;
  }
  if (fDesc) {
    const activeMeta = fontPresets.find(x => x.id === curFont);
    fDesc.textContent = activeMeta?.desc || '';
  }
  if (cRow) cRow.style.display = curFont === 'custom' ? 'flex' : 'none';
  if (cInp && document.activeElement !== cInp) cInp.value = s.customFontFamily || '';

  // Sliders
  const setRng = (id, valId, v, suffix) => {
    const el = document.getElementById(id);
    if (el) el.value = v;
    const lb = document.getElementById(valId);
    if (lb) lb.textContent = v + suffix;
  };
  setRng('rngScrim', 'valScrim', Math.round((s.wallpaperScrim ?? 0.42) * 100), '%');
  setRng('rngGlass', 'valGlass', Math.round((s.glassStrength ?? 0.78) * 100), '%');
  setRng('rngBlur', 'valBlur', Math.round(s.wallpaperBlur ?? 0), ' px');
  setRng('rngBright', 'valBright', Math.round((s.wallpaperBrightness ?? 1.0) * 100), '%');
  setRng('rngSat', 'valSat', Math.round((s.wallpaperSaturation ?? 1.08) * 100), '%');
  setRng('rngAutoCompact', 'valAutoCompact', Math.round(s.autoCompactThreshold ?? 80), '%');

  renderWallpapers(data);

  // Reveal history
  const hBox = document.getElementById('revealHistory');
  const hist = Array.isArray(s.recentReveals) ? s.recentReveals : [];
  if (!hist.length) {
    hBox.textContent = '暂无记录，右键任意文件并选择「打开所在文件夹」后会显示在这里。';
  } else {
    hBox.innerHTML = '';
    for (const item of hist) {
      const row = document.createElement('div');
      row.className = 'hist-item';
      const left = document.createElement('div');
      left.className = 'hist-main';
      const n = document.createElement('div');
      n.className = 'hist-name';
      n.textContent = item.name || item.path;
      n.title = item.path;
      const d = document.createElement('div');
      d.className = 'hist-dir';
      d.textContent = item.folder || item.path;
      left.append(n, d);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn';
      btn.textContent = '打开';
      btn.onclick = async () => {
        const res = await post('/api/reveal', { raw: item.path });
        document.getElementById('quickRevealMsg').textContent = res.message || '';
      };
      row.append(left, btn);
      hBox.appendChild(row);
    }
  }
}

let lastWallpaperSig = '';
let lastExtSubagentSig = '';
let lastImBridgeSig = '';
let extModelFilter = 'desktop';
let extModelFilterTouched = false;
let extResumeSessionId = '';
let latestCatalogModels = [];
let latestExtRolePresets = [];
let editingRoleOriginalId = '';
let editingRoleIsBuiltin = false;

function escText(v) {
  return String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function fmtModelOptionLabel(m) {
  if (m.backend === 'codex-cli' || m.provider === 'codex-cli') {
    return '🧬 [Codex] ' + (m.name || m.id);
  }
  if (m.backend === 'openai-api' || String(m.provider || '').startsWith('api-')) {
    return (m.free ? '🟢 [本地API] ' : '🔌 [API] ') + (m.name || m.id) + ' (' + m.provider.replace(/^api-/, '') + ')';
  }
  const tag = m.free && !m.isPaidOfficial
    ? '🟢 [0x 免费] '
    : m.isPaidOfficial
      ? '🔴 [付费/官方] '
      : m.creditMultiplier !== null && m.creditMultiplier !== undefined
        ? ('🟡 [' + m.creditMultiplier + 'x] ')
        : '🔵 [桌面] ';
  return tag + (m.name || m.id) + ' (' + m.provider + ')';
}

function populateModelSelect(sel, models, selectedKey, { includeInherit = false, filter = 'all', backendFilter = '' } = {}) {
  if (!sel) return;
  const list = (Array.isArray(models) ? models : []).filter(m => {
    if (backendFilter && (m.backend || 'deepseek-harness') !== backendFilter && m.key !== selectedKey) return false;
    if (!backendFilter || backendFilter === 'deepseek-harness') {
      if (filter === 'free') return (m.free && !m.isPaidOfficial) || m.key === selectedKey;
      if (filter === 'desktop') return !m.isPaidOfficial || m.key === selectedKey;
    }
    return true;
  });
  const byProv = new Map();
  for (const m of list) {
    if (!byProv.has(m.provider)) byProv.set(m.provider, { label: m.providerLabel || m.provider, items: [] });
    byProv.get(m.provider).items.push(m);
  }
  sel.innerHTML = '';
  if (includeInherit) {
    const opt0 = document.createElement('option');
    opt0.value = '';
    opt0.textContent = '✨ 跟随默认 / 角色指定模型';
    sel.appendChild(opt0);
  }
  for (const [, grp] of byProv.entries()) {
    const og = document.createElement('optgroup');
    og.label = grp.label;
    for (const m of grp.items) {
      const opt = document.createElement('option');
      opt.value = m.key;
      opt.textContent = fmtModelOptionLabel(m);
      if (m.key === selectedKey) opt.selected = true;
      og.appendChild(opt);
    }
    sel.appendChild(og);
  }
  if (selectedKey && sel.value !== selectedKey) {
    const fallbackOpt = document.createElement('option');
    if (selectedKey.endsWith('::')) {
      fallbackOpt.value = '';
      fallbackOpt.textContent = selectedKey === 'openai-api::'
        ? '请先在上方添加并保存 API 连接'
        : '请先选择可用模型';
      fallbackOpt.disabled = true;
    } else {
      fallbackOpt.value = selectedKey;
      fallbackOpt.textContent = selectedKey;
    }
    fallbackOpt.selected = true;
    sel.appendChild(fallbackOpt);
  }
  if (!sel.options.length) {
    const emptyOpt = document.createElement('option');
    emptyOpt.value = '';
    emptyOpt.disabled = true;
    emptyOpt.selected = true;
    emptyOpt.textContent = backendFilter === 'openai-api'
      ? '请先在上方添加并保存 API 连接'
      : '暂无可用模型';
    sel.appendChild(emptyOpt);
  }
}

const ROLE_PERM_META = {
  'read-only': { tag: '🔒只读', cls: 'ok', label: '只读' },
  'workspace-write': { tag: '📁可写', cls: 'warn', label: '工作区可写' },
  'danger-full-access': { tag: '⚡自动', cls: 'err', label: '完全自动' },
};

function normalizeRolePerm(mode) {
  return ROLE_PERM_META[mode] ? mode : 'read-only';
}

function getRolePermMeta(mode) {
  return ROLE_PERM_META[normalizeRolePerm(mode)];
}

function setRoleMsg(txt) {
  const msg = document.getElementById('dshRoleMsg');
  if (msg) msg.textContent = txt || '';
}

function getLatestRolePresets() {
  if (Array.isArray(latestExtRolePresets) && latestExtRolePresets.length) return latestExtRolePresets;
  const fromData = latestData && latestData.extSubagent && latestData.extSubagent.rolePresets;
  return Array.isArray(fromData) ? fromData : [];
}

function getLatestCatalogModels() {
  if (Array.isArray(latestCatalogModels) && latestCatalogModels.length) return latestCatalogModels;
  const fromData = latestData && latestData.extSubagent && latestData.extSubagent.catalog && latestData.extSubagent.catalog.models;
  return Array.isArray(fromData) ? fromData : [];
}

async function saveRolePresets(nextRoles, okMsg) {
  if (!Array.isArray(nextRoles) || !nextRoles.length) {
    setRoleMsg('⚠️ 保存被拒绝：不可清空全部角色');
    return false;
  }
  const curBuiltin = getLatestRolePresets().filter(x => x && x.builtin).length;
  if (nextRoles.filter(x => x && x.builtin).length < curBuiltin) {
    setRoleMsg('⚠️ 保存被拒绝：内置角色不可移除');
    return false;
  }
  const res = await post('/api/ext-subagent/config', { extSubagentRolePresets: nextRoles, conversationId: getExtConvId() });
  if (res && res.ok === false) {
    setRoleMsg('⚠️ ' + (res.error || '保存角色失败'));
    return false;
  }
  latestExtRolePresets = nextRoles;
  lastExtSubagentSig = '';
  setRoleMsg(okMsg || '已保存角色配置');
  await refresh(false);
  return true;
}

function closeRoleEditor() {
  const editor = document.getElementById('dshRoleEditor');
  if (editor) editor.classList.remove('show');
  editingRoleOriginalId = '';
  editingRoleIsBuiltin = false;
}

function openRoleEditor(r) {
  const editor = document.getElementById('dshRoleEditor');
  if (!editor) return;
  const title = document.getElementById('dshRoleEditorTitle');
  const iconEl = document.getElementById('inpExtRoleIcon');
  const idEl = document.getElementById('inpExtRoleId');
  const nameEl = document.getElementById('inpExtRoleName');
  const permEl = document.getElementById('selExtRolePerm');
  const modelEl = document.getElementById('selExtRoleModel');
  const promptEl = document.getElementById('txtExtRolePrompt');
  editingRoleOriginalId = r ? String(r.id || '') : '';
  editingRoleIsBuiltin = Boolean(r && r.builtin);
  if (title) title.textContent = r ? '编辑角色' : '新增自定义角色';
  if (iconEl) iconEl.value = r ? String(r.icon || '') : '';
  if (idEl) {
    idEl.value = r ? String(r.id || '') : '';
    idEl.readOnly = Boolean(r && r.builtin);
  }
  if (nameEl) nameEl.value = r ? String(r.name || '') : '';
  if (permEl) permEl.value = normalizeRolePerm(r && r.permissionMode);
  if (modelEl) populateModelSelect(modelEl, getLatestCatalogModels(), r ? String(r.modelKey || '') : '', { includeInherit: true });
  if (promptEl) promptEl.value = r ? String(r.prompt || '') : '';
  editor.classList.add('show');
  setRoleMsg('');
}

async function deleteRolePreset(r) {
  if (!r || r.builtin) {
    setRoleMsg('⚠️ 内置角色不可删除');
    return;
  }
  const curRoles = getLatestRolePresets();
  const nextRoles = curRoles.filter(x => x && x.id !== r.id);
  const ok = await saveRolePresets(nextRoles, '已删除角色');
  if (ok && editingRoleOriginalId === r.id) closeRoleEditor();
}

function ensureEditorModelOptions() {
  const editorEl = document.getElementById('dshRoleEditor');
  if (!editorEl || !editorEl.classList.contains('show')) return;
  const modelEl = document.getElementById('selExtRoleModel');
  if (!modelEl || document.activeElement === modelEl) return;
  const keepKey = modelEl.value || '';
  populateModelSelect(modelEl, getLatestCatalogModels(), keepKey, { includeInherit: true });
}

function renderRoleGrid(ext, cat) {
  const roleGrid = document.getElementById('dshRoleGrid');
  if (!roleGrid) return;
  const models = (cat && Array.isArray(cat.models) && cat.models.length) ? cat.models : getLatestCatalogModels();
  if (roleGrid.contains(document.activeElement)) return;
  roleGrid.innerHTML = '';
  const roles = Array.isArray(ext.rolePresets) ? ext.rolePresets : [];
  for (const r of roles) {
    if (!r || !r.id) continue;
    const row = document.createElement('div');
    row.className = 'dsh-role-row';
    const lbl = document.createElement('div');
    lbl.className = 'dsh-role-name';
    lbl.title = String(r.name || r.id) + ' (ID: ' + String(r.id) + ')';
    lbl.appendChild(document.createTextNode((r.icon || '🤖') + ' ' + (r.name || r.id) + ' '));
    const authTag = document.createElement('span');
    authTag.className = 'dsh-role-tag';
    authTag.textContent = r.builtin ? '内置' : '自定义';
    lbl.appendChild(authTag);
    lbl.appendChild(document.createTextNode(' '));
    const permMeta = getRolePermMeta(r.permissionMode);
    const permTag = document.createElement('span');
    permTag.className = 'dsh-role-tag ' + permMeta.cls;
    permTag.textContent = permMeta.tag;
    lbl.appendChild(permTag);
    const sel = document.createElement('select');
    sel.className = 'dsh-select';
    populateModelSelect(sel, models, r.modelKey || '', { includeInherit: true, filter: 'all' });
    sel.onchange = async () => {
      const baseRoles = getLatestRolePresets();
      const nextRoles = baseRoles.map(x => (x && x.id === r.id) ? Object.assign({}, x, { modelKey: sel.value }) : x);
      await saveRolePresets(nextRoles, '已保存角色配置');
    };
    const acts = document.createElement('div');
    acts.className = 'dsh-role-acts';
    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'btn';
    editBtn.textContent = '✎ 编辑';
    editBtn.title = '编辑角色：' + String(r.name || r.id);
    editBtn.onclick = () => openRoleEditor(r);
    acts.appendChild(editBtn);
    if (!r.builtin) {
      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn';
      delBtn.textContent = '🗑 删除';
      delBtn.title = '删除自定义角色：' + String(r.name || r.id);
      delBtn.onclick = async () => { await deleteRolePreset(r); };
      acts.appendChild(delBtn);
    }
    row.append(lbl, sel, acts);
    roleGrid.appendChild(row);
  }
}

function renderRunRoleHint(ext, cat) {
  const hint = document.getElementById('dshRunRoleHint');
  if (!hint) return;
  const rid = document.getElementById('selExtRunRole')?.value || '';
  const roles = Array.isArray(ext.rolePresets) ? ext.rolePresets : [];
  const r = rid ? roles.find(x => x && x.id === rid) : null;
  const mk = (r && r.modelKey ? String(r.modelKey) : '').trim();
  if (!r || !mk) {
    hint.textContent = '';
    hint.style.display = 'none';
    return;
  }
  const models = (cat && Array.isArray(cat.models) && cat.models.length) ? cat.models : getLatestCatalogModels();
  const m = models.find(x => x && x.key === mk);
  const mLabel = m ? (m.name || m.id || mk) : mk;
  const permMeta = getRolePermMeta(r.permissionMode);
  hint.textContent = '🎭 ' + (r.icon || '🤖') + ' ' + (r.name || r.id) + '：将优先使用该角色专属模型 ' + mLabel + ' 与默认权限（' + permMeta.label + '）';
  hint.style.display = 'block';
}

function renderExtSubagent(data) {
  const ext = data?.extSubagent;
  if (!ext) return;
  const mon = data?.taskMonitor || null;
  const sig = JSON.stringify([
    ext.effective, ext.moduleEnabled, ext.globalEnabled, ext.override, ext.conversationId, ext.isDraft, ext.pendingDraftOverride,
    ext.backend, ext.effectiveBackend, ext.codexCliPath, ext.codexDetected, ext.apiConnections, ext.anyBackendReady,
    ext.dshAuthMode, ext.dshProvider, ext.dshModel, ext.dshModelKey, ext.modelRoutingPolicy,
    ext.orchestrationMode, ext.autoSessionReuse, ext.customDirective, ext.warmSessions,
    ext.rolePresets, ext.permissionMode, ext.timeoutSec, ext.maxConcurrent, ext.cooldownSec,
    ext.dshCliPath, ext.activeWorkspacePath, ext.runningCount, ext.detected, ext.lastPing,
    ext.circuitBreakers, ext.convStats, ext.totalStats, ext.recentJobs,
    ext.catalog?.totalCount, ext.catalog?.freeCount, extModelFilter, extResumeSessionId,
    mon?.main?.totalTokens, mon?.main?.directToolCount, mon?.main?.dshDispatchCount,
    mon?.dsh?.runs, mon?.dsh?.totalTokens, mon?.timeline?.length,
    activeUiLang,
  ]);
  if (sig === lastExtSubagentSig) return;
  lastExtSubagentSig = sig;

  const tabDot = document.getElementById('tabSubagentDot');
  if (tabDot) {
    if (ext.runningCount > 0) {
      tabDot.textContent = String(ext.runningCount);
      tabDot.className = 'tab-dot ok show';
    } else if (ext.effective) {
      tabDot.textContent = 'ON';
      tabDot.className = 'tab-dot ok show';
    } else {
      tabDot.className = 'tab-dot ok';
    }
  }

  const badge = document.getElementById('dshStatusBadge');
  if (badge) {
    if (ext.runningCount > 0) {
      badge.textContent = '运行中 (' + ext.runningCount + ')';
      badge.className = 'badge ok';
    } else if (ext.effective) {
      badge.textContent = '✓ 本会话已开启';
      badge.className = 'badge ok';
    } else if (!ext.moduleEnabled) {
      badge.textContent = '模块未启用';
      badge.className = 'badge';
    } else {
      badge.textContent = '🔒 仅内置子代理';
      badge.className = 'badge warn';
    }
  }

  const convBox = document.getElementById('dshConvBindBox');
  if (convBox) {
    const cidShort = ext.conversationId
      ? ext.conversationId.slice(0, 12) + '...'
      : (ext.isDraft ? '新对话草稿（发送首条消息时自动绑定）' : '尚未绑定（切换到任意对话后自动绑定）');
    const wsShort = ext.activeWorkspacePath || '默认工作区';
    const modeTxt = ext.isDraft
      ? (ext.override === true
        ? '草稿预设开启'
        : ext.override === false
          ? '草稿预设关闭'
          : (ext.globalEnabled ? '继承全局（开启）' : '继承全局（关闭）'))
      : (ext.override === true
        ? '本会话已单独开启'
        : ext.override === false
          ? '本会话已单独关闭'
          : (ext.globalEnabled ? '继承全局（开启）' : '继承全局（关闭）'));
    const freeTag = ext.dshModelMeta?.free && !ext.dshModelMeta?.isPaidOfficial ? ' 🟢 0x 免费' : '';
    convBox.innerHTML =
      '<div><b>当前绑定会话</b>：<code>' + escText(cidShort) + '</code> · 状态：<b>' + escText(modeTxt) + '</b></div>' +
      '<div><b>默认子模型</b>：<code>' + escText(ext.dshModelKey || '') + '</code>' + freeTag + '</div>' +
      '<div><b>工作区目录</b>：<code>' + escText(wsShort) + '</code></div>';
  }

  const chkMod = document.getElementById('chkExtModuleEnabled');
  const chkSess = document.getElementById('chkExtSessionEnabled');
  const chkGlob = document.getElementById('chkExtGlobalEnabled');
  if (chkMod) chkMod.checked = Boolean(ext.moduleEnabled);
  if (chkSess) chkSess.checked = Boolean(ext.effective);
  if (chkGlob) chkGlob.checked = Boolean(ext.globalEnabled);

  const det = ext.detected || {};
  const codexDet = ext.codexDetected || {};
  const apiConns = Array.isArray(ext.apiConnections) ? ext.apiConnections : [];
  const activeBackend = ext.backend || 'deepseek-harness';
  const cat = ext.catalog || { models: [], freeCount: 0, totalCount: 0 };
  latestCatalogModels = Array.isArray(cat.models) ? cat.models : [];
  latestExtRolePresets = Array.isArray(ext.rolePresets) ? ext.rolePresets : [];

  for (const b of document.querySelectorAll('#segExtBackend button')) {
    b.classList.toggle('active', b.dataset.backend === activeBackend);
  }
  const codexPanel = document.getElementById('extCodexPanel');
  const apiPanel = document.getElementById('extApiPanel');
  if (codexPanel) codexPanel.style.display = activeBackend === 'codex-cli' ? 'block' : 'none';
  if (apiPanel) apiPanel.style.display = activeBackend === 'openai-api' ? 'block' : 'none';

  const envBadge = document.getElementById('dshEnvBadge');
  if (envBadge) {
    if (activeBackend === 'codex-cli') {
      if (!codexDet.installed) {
        envBadge.textContent = '未安装 codex';
        envBadge.className = 'badge err';
      } else if (codexDet.authReadyHint) {
        envBadge.textContent = '✓ Codex CLI 已就绪';
        envBadge.className = 'badge ok';
      } else {
        envBadge.textContent = 'Codex 待登录';
        envBadge.className = 'badge warn';
      }
    } else if (activeBackend === 'openai-api') {
      const enabledConns = apiConns.filter(c => c.enabled !== false && (c.models || []).length > 0);
      const apiModCount = enabledConns.reduce((acc, c) => acc + (c.models || []).length, 0);
      if (enabledConns.length > 0) {
        envBadge.textContent = '✓ ' + enabledConns.length + ' 连接 / ' + apiModCount + ' 模型';
        envBadge.className = 'badge ok';
      } else {
        envBadge.textContent = '请添加 API 连接';
        envBadge.className = 'badge warn';
      }
    } else if (!det.installed) {
      envBadge.textContent = '未找到 dsh';
      envBadge.className = 'badge err';
    } else if (cat.freeCount > 0) {
      envBadge.textContent = '🟢 ' + cat.freeCount + ' 免费 / ' + (det.desktopModelCount || cat.totalCount) + ' 桌面模型';
      envBadge.className = 'badge ok';
    } else if (det.authReadyHint) {
      envBadge.textContent = '✓ CLI 已就绪';
      envBadge.className = 'badge ok';
    } else {
      envBadge.textContent = '待登录 / 配模型';
      envBadge.className = 'badge warn';
    }
  }

  // Render Codex CLI context card
  const codexBadge = document.getElementById('codexStatusBadge');
  const codexSum = document.getElementById('codexEnvSummary');
  if (codexBadge) {
    if (codexDet.installed && codexDet.authReadyHint) {
      codexBadge.textContent = '✓ 已就绪';
      codexBadge.className = 'badge ok';
    } else if (codexDet.installed) {
      codexBadge.textContent = '待登录';
      codexBadge.className = 'badge warn';
    } else {
      codexBadge.textContent = '未安装';
      codexBadge.className = 'badge err';
    }
  }
  if (codexSum) {
    codexSum.innerHTML = codexDet.installed
      ? ('✓ 路径：<code>' + escText(codexDet.displayPath) + '</code> · 登录态：' + (codexDet.hasAuthFile ? '✓ 已检测到 ~/.codex/auth.json' : (codexDet.hasEnvApiKey ? '✓ OPENAI_API_KEY' : '⚠ 未检测到登录，请先在终端运行 codex login')))
      : '未自动检测到本机 <code>codex</code> CLI，请先安装或填写可执行文件路径。';
  }
  const inpCodexPath = document.getElementById('inpExtCodexPath');
  if (inpCodexPath && document.activeElement !== inpCodexPath) {
    inpCodexPath.value = ext.codexCliPath || '';
  }

  // Render OpenAI-compatible API connections card
  const apiCntBadge = document.getElementById('apiConnCountBadge');
  if (apiCntBadge) {
    apiCntBadge.textContent = apiConns.length + ' 个连接';
    apiCntBadge.className = 'badge ' + (apiConns.length > 0 ? 'ok' : '');
  }
  const apiListEl = document.getElementById('extApiConnList');
  if (apiListEl) {
    if (!apiConns.length) {
      apiListEl.innerHTML = '暂无已保存连接，可点下方快捷预设快速填入 Base URL 并保存。';
    } else {
      apiListEl.innerHTML = '';
      for (const c of apiConns) {
        const row = document.createElement('div');
        row.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:6px;padding:5px 7px;margin-bottom:4px;border-radius:8px;background:rgba(15,23,42,0.35);border:1px solid var(--agy-border);';
        const left = document.createElement('div');
        left.style.cssText = 'min-width:0;flex:1;';
        const keyTxt = c.isLocal ? '本地免Key' : (c.hasApiKey ? c.apiKeyMasked : '⚠ 未填Key');
        left.innerHTML = '<div style="font-size:11px;font-weight:700;color:var(--agy-text);">' + escText(c.name) + ' <span class="cf-tag muted">' + (c.models?.length || 0) + ' 模型 · ' + escText(keyTxt) + '</span></div>'
          + '<div style="font-size:10px;color:var(--agy-text-sub);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">' + escText(c.baseUrl) + '</div>';
        const btns = document.createElement('div');
        btns.style.cssText = 'display:flex;gap:4px;flex-shrink:0;';
        const btnEdit = document.createElement('button');
        btnEdit.type = 'button';
        btnEdit.className = 'btn';
        btnEdit.style.cssText = 'padding:2px 6px;font-size:10px;';
        btnEdit.textContent = '编辑';
        btnEdit.onclick = () => {
          const nEl = document.getElementById('inpApiConnName');
          const uEl = document.getElementById('inpApiConnUrl');
          const wEl = document.getElementById('selApiWireApi');
          const eEl = document.getElementById('selApiEffort');
          const mEl = document.getElementById('inpApiManualModels');
          if (nEl) { nEl.value = c.name; nEl.dataset.editId = c.id; }
          if (uEl) uEl.value = c.baseUrl;
          if (wEl) wEl.value = c.wireApi || 'auto';
          if (eEl) eEl.value = c.reasoningEffort || '';
          if (mEl) mEl.value = (c.models || []).slice(0, 8).map(x => x.id).join(', ');
          const msgEl = document.getElementById('extApiMsg');
          if (msgEl) msgEl.textContent = '已载入连接「' + c.name + '」，API Key 留空将保持原有密钥不变。';
        };
        const btnDel = document.createElement('button');
        btnDel.type = 'button';
        btnDel.className = 'btn';
        btnDel.style.cssText = 'padding:2px 6px;font-size:10px;color:var(--agy-err);';
        btnDel.textContent = '删除';
        btnDel.onclick = async () => {
          const nEl = document.getElementById('inpApiConnName');
          if (nEl && nEl.dataset.editId === c.id) delete nEl.dataset.editId;
          await post('/api/ext-subagent/api-conn/delete', { id: c.id, conversationId: getExtConvId() });
          lastExtSubagentSig = '';
          await refresh(false);
        };
        btns.append(btnEdit, btnDel);
        row.append(left, btns);
        apiListEl.appendChild(row);
      }
    }
  }

  const envBox = document.getElementById('dshEnvBox');
  if (envBox) {
    if (det.installed) {
      const spawnTag = det.mode === 'electron-direct'
        ? '⚡ 桌面内置 CLI 直连（零弹窗 / 免全局安装）'
        : '💻 独立 CLI 模式';
      const modelTag = det.desktopModelCount > 0
        ? ('✓ 已自动读取桌面端 ' + det.desktopModelCount + ' 个已接入模型（含 ' + det.desktopFreeModelCount + ' 个 0x 免费模型，零 DeepSeek API 费用）')
        : '暂未在桌面端检测到第三方免费连接器，当前可使用 DeepSeek 账号或 API Key';
      envBox.innerHTML =
        '<div><b>CLI 引擎</b>：' + escText(spawnTag) + (det.desktopVersion ? ' · v' + escText(det.desktopVersion) : '') + '</div>' +
        '<div><b>桌面模型池</b>：' + escText(modelTag) + '</div>' +
        '<div><b>检测路径</b>：<code>' + escText(det.displayPath) + '</code> · Bridge: ' + (ext.bridgeReady ? '✓ 在线' : '离线') + '</div>';
    } else {
      envBox.innerHTML =
        '<div style="color:var(--agy-err);font-weight:700;">未自动检测到 DeepSeek Harness CLI</div>' +
        '<div>请先安装 DeepSeek Harness 桌面版（或全局 <code>dsh</code> CLI），或在下方「高级设置」中手动填写安装目录（如 <code>E:\\\\dsh</code>）。</div>';
    }
  }

  const launchBtn = document.getElementById('btnExtLaunchDesktop');
  if (launchBtn) launchBtn.style.display = det.exePath ? 'inline-flex' : 'none';

  const pingMsg = document.getElementById('dshPingMsg');
  if (pingMsg && ext.lastPing && !pingMsg.dataset.busy) {
    const lp = ext.lastPing;
    const tag = lp.isFreeModel ? ' [0x 免费]' : '';
    pingMsg.textContent = lp.ok
      ? ('✓ 最近连通成功：' + (lp.provider ? lp.provider + '::' : '') + lp.model + tag + ' 回复 "' + lp.reply + '"（耗时 ' + (lp.latencyMs / 1000).toFixed(1) + 's）')
      : ('✗ 最近连通失败：' + (lp.error || '未知错误'));
  }

  if (!extModelFilterTouched) {
    if ((det.desktopModelCount || 0) === 0 || ext.dshModelMeta?.isPaidOfficial) {
      extModelFilter = 'all';
    }
  }
  for (const p of document.querySelectorAll('#dshModelFilterPills .f-pill')) {
    p.classList.toggle('active', p.dataset.mfilter === extModelFilter);
  }
  const selDef = document.getElementById('selExtDefaultModel');
  if (selDef && document.activeElement !== selDef) {
    populateModelSelect(selDef, cat.models, ext.dshModelKey || '', {
      filter: activeBackend === 'deepseek-harness' ? extModelFilter : 'all',
      backendFilter: activeBackend === 'deepseek-harness' ? (extModelFilter === 'all' ? '' : 'deepseek-harness') : activeBackend,
    });
  }
  const inpCustomModel = document.getElementById('inpExtCustomModel');
  if (inpCustomModel && document.activeElement !== inpCustomModel && !inpCustomModel.value) {
    inpCustomModel.placeholder = ext.dshModelKey || 'deepseek-official::deepseek-flash';
  }

  const curRoute = ext.modelRoutingPolicy || 'orchestrator-free';
  for (const b of document.querySelectorAll('#segExtRouting button')) {
    b.classList.toggle('active', b.dataset.route === curRoute);
  }
  const rDesc = document.getElementById('dshRoutingDesc');
  if (rDesc) {
    const meta = (ext.routingPolicies || []).find(x => x.id === curRoute);
    rDesc.textContent = meta?.desc || '';
  }

  const curOmode = ext.orchestrationMode || 'balanced';
  for (const b of document.querySelectorAll('#segExtOrchMode button')) {
    b.classList.toggle('active', b.dataset.omode === curOmode);
  }
  const oDesc = document.getElementById('dshOrchModeDesc');
  if (oDesc) {
    const meta = (ext.orchestrationModes || []).find(x => x.id === curOmode);
    oDesc.textContent = meta?.desc || '';
  }

  // Sync simplified 3-mode selector for most users
  const simpleMode = ext.permissionMode === 'danger-full-access'
    ? 'auto'
    : (ext.permissionMode === 'workspace-write' ? 'code' : 'research');
  for (const b of document.querySelectorAll('#segExtSimpleMode button')) {
    b.classList.toggle('active', b.dataset.smode === simpleMode);
  }
  const smDesc = document.getElementById('dshSimpleModeDesc');
  if (smDesc) {
    const descMap = {
      research: '最安全：只允许子代理读取代码与调研分析，绝不改文件（省 Token 效果最明显）。',
      code: '适合写功能与单元测试：允许子代理直接在工作区落盘写文件，避免“代码写两遍”。',
      auto: '完全放权：允许子代理落盘写代码并直接运行 node --test 等测试验收命令。',
    };
    smDesc.textContent = descMap[simpleMode] || '';
  }

  const chkAutoReuse = document.getElementById('chkExtAutoReuse');
  if (chkAutoReuse) chkAutoReuse.checked = ext.autoSessionReuse !== false;
  const selImageChannelMode = document.getElementById('selExtImageChannelMode');
  if (selImageChannelMode) {
    const mode = ['default', 'dsh-image', 'gemini-web'].includes(ext.imageChannelMode)
      ? ext.imageChannelMode
      : (ext.lockImageRole === true ? 'dsh-image' : 'default');
    selImageChannelMode.value = mode;
  }
  const warmTxt = document.getElementById('dshWarmSessionsTxt');
  const warmList = Array.isArray(ext.warmSessions) ? ext.warmSessions : [];
  if (warmTxt) {
    if (warmList.length > 0) {
      const top = warmList[0];
      warmTxt.textContent = '🔥 活跃热会话：' + warmList.length + ' 个（最近 ' + (top.roleId || '默认') + ' · ' + top.turns + ' 轮 · ' + fmtTok(top.totalTokens) + ' tok · 剩余 ' + Math.ceil(top.remainSec / 60) + 'm）';
    } else {
      warmTxt.textContent = '当前无活跃热会话（首次任务预热 ~6K 前缀，第 2 次起即享高缓存命中）';
    }
  }
  const dirTxt = document.getElementById('txtExtDirective');
  if (dirTxt && document.activeElement !== dirTxt) {
    dirTxt.value = ext.customDirective || '';
  }

  // Role preset model selectors (rendered by shared renderRoleGrid)
  ensureEditorModelOptions();
  renderRoleGrid(ext, cat);

  // User orchestration deck dropdowns
  const selRunRole = document.getElementById('selExtRunRole');
  if (selRunRole && document.activeElement !== selRunRole) {
    const prevVal = selRunRole.value;
    selRunRole.innerHTML = '<option value="">🎭 通用子代理</option>';
    for (const r of (ext.rolePresets || [])) {
      const opt = document.createElement('option');
      opt.value = r.id;
      opt.textContent = (r.icon || '🤖') + ' ' + r.name;
      if (r.id === prevVal) opt.selected = true;
      selRunRole.appendChild(opt);
    }
  }
  renderRunRoleHint(ext, cat);
  const selRunModel = document.getElementById('selExtRunModel');
  if (selRunModel && document.activeElement !== selRunModel) {
    const prevVal = selRunModel.value;
    populateModelSelect(selRunModel, cat.models, prevVal, { includeInherit: true, filter: 'all' });
  }

  const resRow = document.getElementById('dshResumeTagRow');
  const resTxt = document.getElementById('dshResumeTagTxt');
  if (resRow) resRow.style.display = extResumeSessionId ? 'flex' : 'none';
  if (resTxt && extResumeSessionId) resTxt.textContent = '💬 续接子代理会话：' + extResumeSessionId.slice(0, 22) + '（复用缓存）';

  const permLabels = {
    'read-only': ['只读调研', 'ok'],
    'workspace-write': ['工作区可写', 'warn'],
    'danger-full-access': ['完全自动', 'err'],
  };
  const pInfo = permLabels[ext.permissionMode] || permLabels['read-only'];
  const permBadge = document.getElementById('dshPermBadge');
  if (permBadge) {
    permBadge.textContent = pInfo[0];
    permBadge.className = 'badge ' + pInfo[1];
  }
  for (const b of document.querySelectorAll('#segExtPerm button')) {
    b.classList.toggle('active', b.dataset.perm === (ext.permissionMode || 'read-only'));
  }

  const rngConc = document.getElementById('rngExtConc');
  const valConc = document.getElementById('valExtConc');
  if (rngConc && document.activeElement !== rngConc) rngConc.value = ext.maxConcurrent || 1;
  if (valConc) valConc.textContent = (ext.maxConcurrent || 1) + ' 路';

  const rngCool = document.getElementById('rngExtCool');
  const valCool = document.getElementById('valExtCool');
  if (rngCool && document.activeElement !== rngCool) rngCool.value = ext.cooldownSec ?? 3;
  if (valCool) valCool.textContent = (ext.cooldownSec ?? 3) + ' s';

  // Circuit breaker banner
  const brkEl = document.getElementById('dshBreakerBanner');
  if (brkEl) {
    const brks = Object.entries(ext.circuitBreakers || {});
    if (brks.length > 0) {
      brkEl.classList.add('show');
      brkEl.innerHTML =
        '<div><b>🛡️ 防风控熔断保护生效中</b>：' + brks.map(([p, i]) => '<code>' + escText(p) + '</code> 剩余 ' + i.remainSec + 's (' + escText((i.reason || '').slice(0, 70)) + ')').join('；') + '</div>' +
        '<div style="margin-top:6px;"><button type="button" id="btnResetBreakerInner" class="btn">↻ 手动重置熔断</button></div>';
      const rb = brkEl.querySelector('#btnResetBreakerInner');
      if (rb) {
        rb.onclick = async () => {
          await post('/api/ext-subagent/reset-breaker', { conversationId: getExtConvId() });
          lastExtSubagentSig = '';
          await refresh(false);
        };
      }
    } else {
      brkEl.classList.remove('show');
    }
  }

  const pathInp = document.getElementById('inpExtDshPath');
  if (pathInp && document.activeElement !== pathInp) pathInp.value = ext.dshCliPath || '';
  const rngTo = document.getElementById('rngExtTimeout');
  const valTo = document.getElementById('valExtTimeout');
  if (rngTo && document.activeElement !== rngTo) rngTo.value = ext.timeoutSec || 360;
  if (valTo) valTo.textContent = (ext.timeoutSec || 360) + ' s';
  const keyMsg = document.getElementById('dshKeyMsg');
  if (keyMsg && !keyMsg.dataset.dirty) {
    keyMsg.textContent = det.hasSavedApiKey
      ? ('当前已安全保存独立 Key：' + det.savedApiKeyMasked)
      : '使用桌面免费模型无需配置 API Key';
  }

  const statConv = document.getElementById('dshStatConvRuns');
  const statTok = document.getElementById('dshStatTotalTok');
  const statCache = document.getElementById('dshStatCachePct');
  const statCacheSub = document.getElementById('dshStatCacheSub');
  const statRun = document.getElementById('dshStatRunning');
  const cs = ext.convStats || {};
  const ts = ext.totalStats || {};
  if (statConv) statConv.textContent = String(cs.runs || 0);
  const totTok = ts.tokens || cs.tokens || 0;
  if (statTok) statTok.textContent = fmtTok(totTok);
  const hasConvPrompt = (cs.promptTokens || 0) > 0;
  const effHitPct = hasConvPrompt ? (cs.cacheHitPct || 0) : (ts.cacheHitPct || 0);
  const lastHitPct = hasConvPrompt ? (cs.lastCacheHitPct || 0) : (ts.lastCacheHitPct || 0);
  if (statCache) statCache.textContent = ((cs.promptTokens || 0) > 0 || (ts.promptTokens || 0) > 0) ? (effHitPct + '%') : '--';
  if (statCacheSub) {
    if ((cs.promptTokens || 0) > 0 || (ts.promptTokens || 0) > 0) {
      statCacheSub.textContent = '最近 ' + lastHitPct + '% · 仅统计输入';
    } else if ((cs.pingRuns || 0) > 0) {
      statCacheSub.textContent = '仅含 Ping · 待真实任务';
    } else {
      statCacheSub.textContent = '不含 Ping 与输出';
    }
  }
  if (statRun) statRun.textContent = String(ext.runningCount || 0);

  const listEl = document.getElementById('dshJobList');
  if (listEl) {
    const jobs = Array.isArray(ext.recentJobs) ? ext.recentJobs : [];
    if (!jobs.length) {
      listEl.innerHTML = '暂无执行记录。你可以直接在上方选定免费子模型亲自派发任务，或开启会话开关让主模型自动编排。';
    } else {
      listEl.innerHTML = '';
      for (const j of jobs.slice(0, 10)) {
        const box = document.createElement('div');
        box.className = 'dsh-job ' + (j.status || '');
        const stTag = j.status === 'running'
          ? '<span class="cf-tag warn">⏳ 运行中 · ' + escText(j.phase || '') + '</span>'
          : j.status === 'completed'
            ? '<span class="cf-tag ok">✓ 已完成</span>'
            : j.status === 'aborted'
              ? '<span class="cf-tag muted">🛑 已中止</span>'
              : '<span class="cf-tag err">✗ ' + escText(j.status || '失败') + '</span>';
        const durSec = ((j.durationMs || 0) / 1000).toFixed(1) + 's';
        const u = j.usage || {};
        const promptTok = (Number(u.inputTokens) || 0) + (Number(u.cacheReadTokens) || 0) + (Number(u.cacheWriteTokens) || 0);
        const cPct = Number.isFinite(Number(j.cacheHitPct)) ? j.cacheHitPct : (promptTok > 0 ? Math.round(((u.cacheReadTokens || 0) / promptTok) * 100) : 0);
        const mLabel = (j.provider ? j.provider + '::' : '') + (j.model || '');
        const freeChip = j.isFreeModel ? ' <span class="cf-tag ok">0x 免费</span>' : '';
        const pingChip = j.isPing ? ' <span class="cf-tag muted">Ping</span>' : '';
        const finChip = j.autoFinalized ? ' <span class="cf-tag warn">⏱自动收口</span>' : '';
        const reuseChip = j.sessionReuseMode === 'auto-sticky'
          ? ' <span class="cf-tag ok">♻️ 热续接</span>'
          : j.sessionReuseMode === 'explicit'
            ? ' <span class="cf-tag ok">💬 续接</span>'
            : '';
        const head = document.createElement('div');
        head.className = 'dsh-job-head';
        head.innerHTML = '<span>🤖 ' + escText(j.role || '子代理') + ' · <code>' + escText(mLabel) + '</code>' + freeChip + reuseChip + finChip + pingChip + '</span><span>' + stTag + '</span>';
        box.appendChild(head);

        const sub = document.createElement('div');
        sub.className = 'dsh-job-sub';
        sub.textContent = (j.taskPreview || '') + ' · ' + durSec + ' · ' + fmtTok(u.totalTokens || 0) + ' tok' + (promptTok > 0 ? ' (输入缓存 ' + cPct + '%)' : '');
        box.appendChild(sub);

        const actions = document.createElement('div');
        actions.className = 'row-actions';
        actions.style.cssText = 'margin-top:5px;flex-wrap:wrap;';
        if (j.sessionId) {
          const resBtn = document.createElement('button');
          resBtn.type = 'button';
          resBtn.className = 'btn';
          resBtn.style.cssText = 'padding:2.5px 7px;font-size:10.5px;';
          resBtn.textContent = '💬 续接追问';
          resBtn.title = '复用此子代理 session (' + j.sessionId + ') 继续追问';
          resBtn.onclick = () => {
            extResumeSessionId = j.sessionId;
            lastExtSubagentSig = '';
            renderExtSubagent(latestData);
            document.getElementById('inpExtQuickTask')?.focus();
          };
          actions.appendChild(resBtn);
        }
        if (j.finalText && j.status !== 'running') {
          const cpBtn = document.createElement('button');
          cpBtn.type = 'button';
          cpBtn.className = 'btn';
          cpBtn.style.cssText = 'padding:2.5px 7px;font-size:10.5px;';
          cpBtn.textContent = '📋 复制结论';
          cpBtn.onclick = async () => {
            try {
              await navigator.clipboard.writeText(j.finalText);
              cpBtn.textContent = '✓ 已复制';
              setTimeout(() => { cpBtn.textContent = '📋 复制结论'; }, 1400);
            } catch {}
          };
          actions.appendChild(cpBtn);
        }
        if (Array.isArray(j.changedFiles) && j.changedFiles.length > 0) {
          const fchip = document.createElement('span');
          fchip.className = 'ev-mini';
          fchip.textContent = '改动 ' + j.changedFiles.length + ' 文件';
          fchip.title = j.changedFiles.join('\\n');
          actions.appendChild(fchip);
        }
        if (j.status === 'running') {
          const stopBtn = document.createElement('button');
          stopBtn.type = 'button';
          stopBtn.className = 'btn';
          stopBtn.style.cssText = 'border-color:rgba(248,113,113,0.55);color:var(--agy-err);margin-left:auto;';
          stopBtn.textContent = '🛑 立即中止';
          stopBtn.onclick = async () => {
            stopBtn.disabled = true;
            await post('/api/ext-subagent/stop', { jobId: j.jobId });
            lastExtSubagentSig = '';
            await refresh(false);
          };
          actions.appendChild(stopBtn);
        }
        if (actions.childElementCount > 0) box.appendChild(actions);

        const evs = Array.isArray(j.events) ? j.events.slice(-8) : [];
        if (evs.length > 0) {
          const logBox = document.createElement('div');
          logBox.className = 'dsh-log-box';
          for (const ev of evs) {
            const row = document.createElement('div');
            row.className = 'dsh-ev' + (ev.kind === 'error' ? ' dsh-ev-err' : '');
            row.innerHTML = '<span class="dsh-ev-kind">[' + escText(ev.kind) + ']</span>' + escText(ev.title) + (ev.detail ? ' — ' + escText(ev.detail.slice(0, 180)) : '');
            logBox.appendChild(row);
          }
          box.appendChild(logBox);
        }

        if (j.finalText && j.status !== 'running') {
          const fin = document.createElement('div');
          fin.className = 'dsh-final';
          fin.textContent = j.finalText.slice(0, 900);
          box.appendChild(fin);
        } else if (j.error && j.status !== 'running') {
          const errDiv = document.createElement('div');
          errDiv.className = 'dsh-final dsh-ev-err';
          errDiv.textContent = j.error;
          box.appendChild(errDiv);
        }
        listEl.appendChild(box);
      }
    }
  }

  // Render Main Model vs DSH Task Attribution Monitor
  if (mon) {
    const m = mon.main || {};
    const d = mon.dsh || {};
    const s = mon.summary || {};
    const trgBadge = document.getElementById('dshTriggerBadge');
    if (trgBadge) {
      if (d.triggeredProactively) {
        trgBadge.textContent = '✅ DSH 主动触发 ' + d.autoTriggeredRuns + ' 次';
        trgBadge.className = 'badge ok';
      } else if (d.manualRuns > 0) {
        trgBadge.textContent = '🎛️ 仅手动派发 ' + d.manualRuns + ' 次';
        trgBadge.className = 'badge warn';
      } else if (d.enabled) {
        trgBadge.textContent = '⏸ 开启但暂未触发';
        trgBadge.className = 'badge warn';
      } else {
        trgBadge.textContent = '🔒 纯主模型模式';
        trgBadge.className = 'badge';
      }
    }
    const elMM = document.getElementById('attrMainModel');
    if (elMM) elMM.textContent = m.modelName || '-';
    const elMT = document.getElementById('attrMainTok');
    if (elMT) elMT.textContent = fmtTok(m.totalTokens || 0) + ' tok';
    const elMS = document.getElementById('attrMainSub');
    if (elMS) {
      elMS.textContent = '新入 ' + fmtTok(m.uncachedIn || 0) + ' · 输出 ' + fmtTok(m.totalOut || 0) + ' · $' + (Number(m.costUsd) || 0).toFixed(4) + ' · ' + (m.requests || 0) + ' 步';
    }
    const elMC = document.getElementById('attrMainCats');
    if (elMC) {
      const cc = m.categoryCounts || {};
      const pills = [];
      if (cc.read) pills.push('📖读 ' + cc.read);
      if (cc.edit) pills.push('✎改 ' + cc.edit);
      if (cc.command) pills.push('⚡命令 ' + cc.command);
      if (cc.search) pills.push('🔍搜 ' + cc.search);
      if (cc.builtinSubagent) pills.push('🧩内置代理 ' + cc.builtinSubagent);
      if (cc.other) pills.push('⚙其他 ' + cc.other);
      elMC.innerHTML = pills.length
        ? pills.map(t => '<span class="attr-chip">' + escText(t) + '</span>').join('')
        : '<span class="attr-chip">暂未直调工具</span>';
    }

    const elDR = document.getElementById('attrDshRuns');
    if (elDR) elDR.textContent = (d.runs || 0) + ' 次';
    const elDT = document.getElementById('attrDshTok');
    if (elDT) elDT.textContent = fmtTok(d.totalTokens || 0) + ' tok';
    const elDS = document.getElementById('attrDshSub');
    if (elDS) {
      const hitStr = (d.promptTokens || 0) > 0 ? (d.cacheHitPct + '%') : '--';
      elDS.textContent = '主动 ' + (d.autoTriggeredRuns || 0) + ' / 手动 ' + (d.manualRuns || 0) + ' · 缓存 ' + hitStr + ' · ' + (d.totalDurationSec || 0) + 's';
    }
    const elDC = document.getElementById('attrDshCats');
    if (elDC) {
      const dpills = [];
      if (d.internalToolCalls) dpills.push('🔧内部工具 ' + d.internalToolCalls);
      if (d.freeRuns) dpills.push('🟢0x免费 ' + d.freeRuns);
      if (Array.isArray(d.rolesUsed) && d.rolesUsed.length) dpills.push('🎭' + d.rolesUsed.slice(0, 2).join('/'));
      elDC.innerHTML = dpills.length
        ? dpills.map(t => '<span class="attr-chip">' + escText(t) + '</span>').join('')
        : '<span class="attr-chip">暂无外部委派</span>';
    }

    const offloadPct = Math.max(0, Math.min(100, Number(s.offloadTokenPct) || 0));
    const mainPct = 100 - offloadPct;
    const barM = document.getElementById('attrBarMain');
    const barD = document.getElementById('attrBarDsh');
    if (barM) barM.style.width = mainPct + '%';
    if (barD) barD.style.width = offloadPct + '%';
    const splitTxt = document.getElementById('attrSplitTxt');
    if (splitTxt) {
      splitTxt.textContent = '主模型 ' + mainPct + '% (' + (m.directToolCount || 0) + ' 工具) / DSH 分担 ' + offloadPct + '% (' + (d.runs || 0) + ' 任务 · ' + (d.internalToolCalls || 0) + ' 步内部工具)';
    }

    const tlEl = document.getElementById('dshAttrTimeline');
    if (tlEl) {
      const items = Array.isArray(mon.timeline) ? mon.timeline : [];
      if (!items.length) {
        tlEl.innerHTML = '<div class="sub-txt">当前会话尚无工具/子代理操作记录。</div>';
      } else {
        tlEl.innerHTML = items.slice(0, 24).map(it => {
          const cls = it.actor === 'main->dsh' ? 'attr-item actor-dsh' : it.actor === 'user->dsh' ? 'attr-item actor-user' : 'attr-item';
          const tag = it.actor === 'main->dsh'
            ? '<span class="cf-tag ok">🤖 主→DSH</span>'
            : it.actor === 'user->dsh'
              ? '<span class="cf-tag warn">🎛️ 手动→DSH</span>'
              : '<span class="cf-tag muted">🧠 主模型</span>';
          const metaParts = [];
          if (it.model) metaParts.push(it.model + (it.isFreeModel ? ' [0x]' : ''));
          if (it.tokens) metaParts.push(fmtTok(it.tokens) + ' tok' + (it.promptTokens ? ' · 缓存 ' + it.cacheHitPct + '%' : ''));
          if (it.internalToolsSummary) metaParts.push('内部: ' + it.internalToolsSummary);
          if (it.durationSec) metaParts.push(it.durationSec + 's');
          if (it.sessionReuseMode === 'auto-sticky') metaParts.push('♻️热续接');
          const subLine = [it.detail, metaParts.join(' · ')].filter(Boolean).join(' — ');
          return '<div class="' + cls + '"><div class="attr-item-h"><span>' + escText((it.icon || '⚙') + ' ' + (it.title || '')) + '</span>' + tag + '</div>' + (subLine ? '<div class="attr-item-d">' + escText(subLine.slice(0, 220)) + '</div>' : '') + '</div>';
        }).join('');
      }
    }
  }
}

function renderImBridge(data) {
  const im = data?.imBridge;
  if (!im) return;
  const sig = JSON.stringify([activeUiLang, im]);
  if (sig === lastImBridgeSig) return;
  lastImBridgeSig = sig;

  const anyOnline = im.feishu?.state === 'connected' || im.wecom?.state === 'connected';
  const tabDot = document.getElementById('tabImDot');
  if (tabDot) {
    if (anyOnline) {
      tabDot.textContent = 'ON';
      tabDot.className = 'tab-dot ok show';
    } else if (im.enabled) {
      tabDot.textContent = '·';
      tabDot.className = 'tab-dot warn show';
    } else {
      tabDot.className = 'tab-dot ok';
    }
  }

  const gBadge = document.getElementById('imGlobalBadge');
  if (gBadge) {
    if (anyOnline) { gBadge.textContent = '✓ 长连接在线'; gBadge.className = 'badge ok'; }
    else if (im.enabled && im.webhook?.enabled && im.webhook?.hasUrl) { gBadge.textContent = 'Webhook 就绪'; gBadge.className = 'badge ok'; }
    else if (im.enabled) { gBadge.textContent = '已开启 · 待连线'; gBadge.className = 'badge warn'; }
    else { gBadge.textContent = '未开启'; gBadge.className = 'badge'; }
  }

  const setChk = (id, v) => { const el = document.getElementById(id); if (el) el.checked = Boolean(v); };
  setChk('chkImBridgeEnabled', im.enabled);
  setChk('chkImNotifyDone', im.notifyOnDone);
  setChk('chkImNotifyApproval', im.notifyOnApproval);
  setChk('chkImFeishuEnabled', im.feishu?.enabled);
  setChk('chkImWecomEnabled', im.wecom?.enabled);
  setChk('chkImWebhookEnabled', im.webhook?.enabled);

  const setInp = (id, v, ph) => {
    const el = document.getElementById(id);
    if (!el) return;
    if (v !== undefined && document.activeElement !== el) el.value = v;
    if (ph) el.placeholder = ph;
  };
  setInp('inpImFeishuAppId', im.feishu?.appId || '');
  const fDom = document.getElementById('selImFeishuDomain');
  if (fDom && document.activeElement !== fDom) fDom.value = im.feishu?.domain || 'feishu';
  setInp('inpImFeishuSecret', undefined, im.feishu?.hasSecret ? ('已保存 (' + im.feishu.secretMask + ')，留空保持不变') : 'App Secret（本地 0600 独立保存）');

  setInp('inpImWecomBotId', im.wecom?.botId || '');
  setInp('inpImWecomSecret', undefined, im.wecom?.hasSecret ? ('已保存 (' + im.wecom.secretMask + ')，留空保持不变') : '长连接专用 Secret（本地 0600 独立保存）');
  setInp('inpImWebhookUrl', undefined, im.webhook?.hasUrl ? ('已保存 (' + im.webhook.kind + ': ' + im.webhook.urlMask + ')') : '粘贴飞书 / 企微 / 钉钉群机器人 Webhook URL');

  const setStateBadge = (id, st) => {
    const el = document.getElementById(id);
    if (!el) return;
    const map = {
      connected: ['✓ 已在线', 'badge ok'],
      connecting: ['连接中...', 'badge warn'],
      reconnecting: ['重连中...', 'badge warn'],
      error: ['✗ 异常', 'badge err'],
      disconnected: ['未连接', 'badge'],
    };
    const [txt, cls] = map[st] || ['未连接', 'badge'];
    el.textContent = txt;
    el.className = cls;
  };
  setStateBadge('imFeishuBadge', im.feishu?.state);
  setStateBadge('imWecomBadge', im.wecom?.state);

  const fQuick = document.getElementById('imFeishuQuickBadge');
  if (fQuick) {
    if (im.feishu?.state === 'connected') {
      fQuick.textContent = (im.feishu?.boundUsers || 0) > 0 ? '✓ 在线 · 已绑本人' : '✓ 在线 · 待绑定';
      fQuick.className = 'badge ok';
    } else if (im.feishu?.state === 'connecting' || im.feishu?.state === 'reconnecting') {
      fQuick.textContent = '连接中...';
      fQuick.className = 'badge warn';
    } else if (im.feishu?.state === 'error') {
      fQuick.textContent = '✗ 连接异常';
      fQuick.className = 'badge err';
    } else {
      fQuick.textContent = '未连接';
      fQuick.className = 'badge';
    }
  }

  const wQuick = document.getElementById('imWecomQuickBadge');
  if (wQuick) {
    if (im.wecom?.state === 'connected') {
      if ((im.wecom?.boundUsers || 0) > 0) {
        wQuick.textContent = '✓ 在线 · 已绑本人';
        wQuick.className = 'badge ok';
      } else if ((im.wecom?.autoClaimRemainSec || 0) > 0) {
        wQuick.textContent = '⏳ 待首聊认主 (' + im.wecom.autoClaimRemainSec + 's)';
        wQuick.className = 'badge warn';
      } else {
        wQuick.textContent = '✓ 在线 · 待配对';
        wQuick.className = 'badge warn';
      }
    } else if (im.wecom?.state === 'connecting' || im.wecom?.state === 'reconnecting') {
      wQuick.textContent = '连接中...';
      wQuick.className = 'badge warn';
    } else if (im.wecom?.state === 'error') {
      wQuick.textContent = '✗ 连接异常';
      wQuick.className = 'badge err';
    } else {
      wQuick.textContent = '未连接';
      wQuick.className = 'badge';
    }
  }

  const tMode = document.getElementById('imTargetConvModeLbl');
  const tTitle = document.getElementById('imTargetConvTitle');
  const tMeta = document.getElementById('imTargetConvMeta');
  const btnUnpin = document.getElementById('btnImUnpinConv');
  if (tTitle || tMeta) {
    const tgt = im.activeTarget || null;
    const isPinned = Boolean(tgt && tgt.mode === 'silent-pin' && tgt.pinnedConvId);
    if (btnUnpin) btnUnpin.style.display = isPinned ? 'inline-flex' : 'none';
    if (tMode) {
      tMode.textContent = isPinned
        ? '🔇 后台静默锁定（不影响电脑桌面）'
        : (tgt?.backgroundCapable ? '🔇 后台静默就绪 · 默认跟随桌面' : '🎯 当前远程操控对话');
    }
    if (tgt && tgt.connected) {
      if (tTitle) tTitle.textContent = tgt.title || '当前对话';
      if (tMeta) {
        const parts = [tgt.workspace || '全局对话', tgt.shortId || ''].filter(Boolean);
        if (!isPinned && (tgt.pageCount || 0) > 1) parts.push(tgt.pageCount + ' 窗口');
        tMeta.textContent = parts.join(' · ') || '已连接';
        tMeta.className = 'badge ok';
      }
    } else {
      if (tTitle) tTitle.textContent = tgt?.title || '等待连接桌面 Antigravity 对话窗口';
      if (tMeta) {
        tMeta.textContent = '未连接页面';
        tMeta.className = 'badge warn';
      }
    }
  }

  // Render active QR onboarding stage
  const qr = im.qrSession || null;
  const qrStage = document.getElementById('imQrStage');
  const qrTitle = document.getElementById('imQrTitle');
  const qrCd = document.getElementById('imQrCountdown');
  const qrFrame = document.getElementById('imQrFrame');
  const qrMsg = document.getElementById('imQrMsg');
  const qrLnk = document.getElementById('lnkImQrBackup');
  const qrRef = document.getElementById('btnImQrRefresh');
  if (qrStage) {
    if (!qr) {
      qrStage.className = 'qr-stage';
    } else {
      const pName = qr.platform === 'wecom' ? '企业微信智能机器人' : '飞书机器人';
      qrStage.dataset.platform = qr.platform || 'feishu';
      qrStage.className = 'qr-stage show' + (qr.status === 'success' ? ' ok' : (qr.status === 'error' || qr.status === 'expired') ? ' err' : '');
      if (qrTitle) qrTitle.textContent = qr.status === 'success' ? ('✅ ' + pName + ' 已就绪') : ('📷 手机扫码绑定 · ' + pName);
      if (qrCd) {
        if (qr.status === 'waiting') {
          qrCd.textContent = '等待扫码 · ' + (qr.expiresInSec || 0) + 's';
          qrCd.className = 'badge warn';
        } else if (qr.status === 'loading') {
          qrCd.textContent = '申请中...';
          qrCd.className = 'badge warn';
        } else if (qr.status === 'success') {
          qrCd.textContent = '✓ 绑定成功';
          qrCd.className = 'badge ok';
        } else {
          qrCd.textContent = qr.status === 'expired' ? '已过期' : '失败';
          qrCd.className = 'badge err';
        }
      }
      if (qrFrame) {
        const svgToShow = qr.status === 'success' && qr.chatQrSvg ? qr.chatQrSvg : (qr.status === 'waiting' ? qr.qrSvg : '');
        if (svgToShow) {
          qrFrame.style.display = 'inline-flex';
          if (qrFrame.dataset.svgLen !== String(svgToShow.length) + ':' + (qr.id || 0) + ':' + (qr.status || '')) {
            qrFrame.innerHTML = svgToShow;
            qrFrame.dataset.svgLen = String(svgToShow.length) + ':' + (qr.id || 0) + ':' + (qr.status || '');
          }
        } else {
          qrFrame.style.display = 'none';
          qrFrame.innerHTML = '';
          qrFrame.dataset.svgLen = '';
        }
      }
      if (qrMsg) qrMsg.textContent = qr.message || '';
      if (qrLnk) {
        const href = qr.status === 'success' && qr.chatUrl ? qr.chatUrl : (qr.status === 'waiting' ? (qr.qrPageUrl || qr.qrUrl || '') : '');
        if (href) {
          qrLnk.style.display = 'inline-flex';
          qrLnk.href = href;
          qrLnk.textContent = qr.status === 'success' && qr.chatUrl ? '💬 打开飞书机器人聊天' : '🔗 浏览器打开链接';
        } else {
          qrLnk.style.display = 'none';
        }
      }
      if (qrRef) {
        qrRef.style.display = qr.status === 'success' ? 'none' : 'inline-flex';
      }
    }
  }

  // Persistent Feishu Bot AppLink shortcut bar once Feishu is connected
  const fChatBar = document.getElementById('imFeishuChatBar');
  const fChatFrame = document.getElementById('imFeishuChatQrFrame');
  if (fChatBar) {
    const showBar = Boolean(im.feishu?.state === 'connected' && im.feishu?.chatQrSvg && !(qr && qr.platform === 'feishu' && qr.status === 'success'));
    fChatBar.style.display = showBar ? 'block' : 'none';
    if (showBar && fChatFrame && fChatFrame.dataset.appId !== (im.feishu.appId || '')) {
      fChatFrame.innerHTML = im.feishu.chatQrSvg;
      fChatFrame.dataset.appId = im.feishu.appId || '';
    }
  }

  const fErr = document.getElementById('imFeishuErr');
  if (fErr) fErr.textContent = im.feishu?.lastError || '';
  const wErr = document.getElementById('imWecomErr');
  if (wErr) wErr.textContent = im.wecom?.lastError || '';

  const pBox = document.getElementById('imPairCodeBox');
  const pSub = document.getElementById('imPairSub');
  if (im.pairing?.code) {
    if (pBox) { pBox.style.display = 'block'; pBox.textContent = im.pairing.code.slice(0, 3) + ' ' + im.pairing.code.slice(3); }
    if (pSub) pSub.textContent = '请 10 分钟内在手机飞书/企微直接发送该 6 位数字给机器人完成绑定（剩余 ' + im.pairing.expiresInSec + 's）';
  } else {
    if (pBox) pBox.style.display = 'none';
    if (pSub) pSub.textContent = '点右侧生成 6 位配对码后，直接发给飞书/企微机器人即自动绑定你的账号';
  }

  const bSum = document.getElementById('imBoundSummary');
  if (bSum) {
    bSum.textContent = '已绑定本人账号：飞书 ' + (im.feishu?.boundUsers || 0) + ' · 企微 ' + (im.wecom?.boundUsers || 0);
  }

  const whSt = document.getElementById('imWebhookStatus');
  if (whSt) {
    whSt.textContent = im.webhook?.hasUrl ? ('已配置 ' + im.webhook.kind + ' 群机器人 Webhook') : '未配置群 Webhook';
  }

  const logBox = document.getElementById('imBridgeLogs');
  if (logBox) {
    const arr = Array.isArray(im.logs) ? im.logs : [];
    if (!arr.length) {
      logBox.textContent = '暂无收发日志。';
    } else {
      logBox.innerHTML = arr.slice(0, 14).map(it => {
        const tm = new Date(it.at).toTimeString().slice(0, 8);
        return '<div>[' + escText(tm) + '] <b>[' + escText(it.source) + ']</b> ' + escText(it.text) + '</div>';
      }).join('');
    }
  }
}

async function refresh(includeUsage = false) {
  try {
    const convId = window.sidecar?.conversationId || new URLSearchParams(location.search).get('conversationId') || '';
    const data = await post('/api/state', { conversationId: convId, includeUsage });
    const nextLang = resolveUiLanguageFn(data.settings || {});
    const langChanged = nextLang !== activeUiLang;
    if (langChanged) {
      activeUiLang = nextLang;
      lastWallpaperSig = '';
      lastConflictUiSig = '';
      lastExtSubagentSig = '';
      lastImBridgeSig = '';
    }
    const sig = JSON.stringify([activeUiLang, data.settings, (data.wallpapers || []).map(w => w.id)]);
    if (sig !== lastWallpaperSig) {
      lastWallpaperSig = sig;
      renderSettingsAndWallpapers(data);
    } else {
      syncSidecarUiLanguage(data.settings || {});
    }
    renderDashboard(data);
    renderExtSubagent(data);
    renderImBridge(data);
    if (activeUiLang === 'en') runSidecarDomLangNow();
  } catch {}
}

// Segmented controls
for (const b of document.querySelectorAll('#segTheme button')) {
  b.onclick = async () => {
    const val = b.dataset.theme;
    const cur = latestData?.settings || {};
    const patch = { themeMode: val };
    const effectiveDark = val === 'dark' ? true : val === 'light' ? false : detectHostIsDark();
    const darkWps = new Set(['deep-ocean-glass', 'gemini-aurora', 'midnight-grid', 'cyberpunk-neon-city']);
    const lightWps = new Set(['liquid-prism-light', 'sakura-mist-light', 'organic-biophilic-grove']);
    if (!effectiveDark && darkWps.has(cur.wallpaperId)) patch.wallpaperId = 'liquid-prism-light';
    else if (effectiveDark && lightWps.has(cur.wallpaperId)) patch.wallpaperId = 'deep-ocean-glass';
    if ((!effectiveDark && cur.themeSkin === 'cyberpunk')
        || (effectiveDark && cur.themeSkin === 'organic-biophilic')) {
      patch.themeSkin = 'default';
    }
    await post('/api/settings', patch);
    lastWallpaperSig = '';
    await refresh(false);
  };
}
for (const b of document.querySelectorAll('#segGlass button')) {
  b.onclick = async () => {
    await post('/api/settings', { glassStyle: b.dataset.glass, wallpaperGlass: b.dataset.glass !== 'solid' });
    lastWallpaperSig = '';
    await refresh(false);
  };
}
for (const b of document.querySelectorAll('#segPos button')) {
  b.onclick = async () => {
    await post('/api/settings', { wallpaperPosition: b.dataset.pos });
    lastWallpaperSig = '';
    await refresh(false);
  };
}
for (const b of document.querySelectorAll('#segCapsule button')) {
  b.onclick = async () => {
    await post('/api/settings', { compactCapsule: b.dataset.cap });
    lastWallpaperSig = '';
    await refresh(false);
  };
}
for (const b of document.querySelectorAll('#segUiLang button')) {
  b.onclick = async () => {
    await post('/api/settings', { uiLanguage: b.dataset.uilang });
    lastWallpaperSig = '';
    await refresh(false);
  };
}
const hdrLangBtn = document.getElementById('hdrLangBtn');
if (hdrLangBtn) {
  hdrLangBtn.onclick = async () => {
    const target = activeUiLang === 'en' ? 'zh-CN' : 'en';
    await post('/api/settings', { uiLanguage: target });
    lastWallpaperSig = '';
    await refresh(false);
  };
}

const applyCustomFont = async () => {
  const inp = document.getElementById('customFontInput');
  if (!inp) return;
  const cur = latestData?.settings || {};
  await post('/api/settings', {
    themeFont: 'custom',
    customFontFamily: inp.value.trim(),
    activePreset: cur.activePreset,
  });
  lastWallpaperSig = '';
  await refresh(false);
};
const btnApplyFont = document.getElementById('btnApplyCustomFont');
if (btnApplyFont) btnApplyFont.onclick = applyCustomFont;
const inpCustomFont = document.getElementById('customFontInput');
if (inpCustomFont) {
  inpCustomFont.onkeydown = ev => {
    if (ev.key === 'Enter') {
      ev.preventDefault();
      void applyCustomFont();
    }
  };
}

for (const el of document.querySelectorAll('input[type="checkbox"][data-setting]')) {
  el.onchange = async () => {
    await post('/api/settings', { [el.dataset.setting]: el.checked });
    lastWallpaperSig = '';
    await refresh(false);
  };
}

const bindRange = (id, key, scale, labelId, suffix) => {
  const el = document.getElementById(id);
  if (!el) return;
  el.oninput = () => { document.getElementById(labelId).textContent = el.value + suffix; };
  el.onchange = async () => {
    await post('/api/settings', { [key]: Number(el.value) / scale });
    lastWallpaperSig = '';
    await refresh(false);
  };
};
bindRange('rngScrim', 'wallpaperScrim', 100, 'valScrim', '%');
bindRange('rngGlass', 'glassStrength', 100, 'valGlass', '%');
bindRange('rngBlur', 'wallpaperBlur', 1, 'valBlur', ' px');
bindRange('rngBright', 'wallpaperBrightness', 100, 'valBright', '%');
bindRange('rngSat', 'wallpaperSaturation', 100, 'valSat', '%');
bindRange('rngAutoCompact', 'autoCompactThreshold', 1, 'valAutoCompact', '%');

// File upload, drag-drop, Ctrl+V paste, and local path import
async function uploadFileObj(file) {
  if (!file) return;
  const msg = document.getElementById('wpUploadMsg');
  msg.textContent = '正在导入壁纸...';
  const reader = new FileReader();
  reader.onload = async () => {
    try {
      const name = file.name && file.name.includes('.') ? file.name : ('pasted_' + Date.now() + '.png');
      const res = await post('/api/wallpaper/upload', { filename: name, dataUri: reader.result });
      if (res.error) throw new Error(res.error);
      msg.textContent = '已添加并应用壁纸：' + name;
      lastWallpaperSig = '';
      await refresh(false);
    } catch (err) {
      msg.textContent = '导入失败：' + err.message;
    }
  };
  reader.readAsDataURL(file);
}

document.getElementById('wpUploadInput').onchange = ev => {
  const file = ev.target.files?.[0];
  if (file) void uploadFileObj(file);
  ev.target.value = '';
};

const dropzone = document.getElementById('wpDropzone');
dropzone.onclick = () => document.getElementById('wpUploadInput').click();
dropzone.ondragover = ev => { ev.preventDefault(); dropzone.classList.add('dragover'); };
dropzone.ondragleave = () => dropzone.classList.remove('dragover');
dropzone.ondrop = ev => {
  ev.preventDefault();
  dropzone.classList.remove('dragover');
  const file = ev.dataTransfer?.files?.[0];
  if (file) void uploadFileObj(file);
};

window.addEventListener('paste', ev => {
  const items = ev.clipboardData?.items || [];
  for (const item of items) {
    if (item.type && item.type.startsWith('image/')) {
      const file = item.getAsFile();
      if (file) {
        void uploadFileObj(file);
        break;
      }
    }
  }
});

document.getElementById('btnImportPath').onclick = async () => {
  const p = document.getElementById('wpPathInput').value.trim();
  if (!p) return;
  const msg = document.getElementById('wpUploadMsg');
  msg.textContent = '正在导入本地图片...';
  const res = await post('/api/wallpaper/import-path', { path: p });
  if (res.error) {
    msg.textContent = '导入失败：' + res.error;
  } else {
    msg.textContent = '已导入并应用本地壁纸';
    document.getElementById('wpPathInput').value = '';
    lastWallpaperSig = '';
    await refresh(false);
  }
};

document.getElementById('btnCompactNow')?.addEventListener('click', async () => {
  await post('/api/compact', {});
});

// No-TUN Proxy Bridge controls
async function applyProxyPatch(patch, doneText) {
  const msg = document.getElementById('noTunMsg');
  if (msg) msg.textContent = '正在应用免 TUN 代理配置...';
  const res = await post('/api/proxy/apply', patch);
  if (res?.status) {
    if (latestData) latestData.proxy = res.status;
    renderProxyStatus(res.status, res.settings);
  }
  if (msg) {
    msg.textContent = res?.ok ? (doneText || '✓ 免 TUN 代理配置已更新') : ('配置失败：' + (res?.error || '未知错误'));
  }
}

document.getElementById('noTunDrawer')?.addEventListener('toggle', ev => {
  ev.currentTarget.dataset.userToggled = '1';
});

document.getElementById('chkNoTunEnabled')?.addEventListener('change', ev => {
  const on = ev.target.checked;
  void applyProxyPatch(
    { noTunEnabled: on, ...(on ? { noTunModuleEnabled: true } : {}) },
    on ? '✓ 免 TUN 代理已开启，并在桌面生成了「Antigravity (免 TUN)」快捷方式！关闭 TUN 后双击该图标或点击「重启进入免 TUN 模式」即可使用' : '✓ 已关闭免 TUN 模式并删除桌面快捷方式、还原原有系统配置',
  );
});

document.getElementById('btnProxyDesktop')?.addEventListener('click', async () => {
  const msg = document.getElementById('noTunMsg');
  const btn = document.getElementById('btnProxyDesktop');
  const wantSm = Boolean(document.getElementById('chkNoTunStartMenu')?.checked);
  const plat = latestData?.proxy?.platform;
  const smLbl = plat === 'darwin' ? '~/Applications' : plat === 'linux' ? '应用菜单' : '开始菜单';
  if (btn) btn.disabled = true;
  if (msg) msg.textContent = wantSm ? '正在桌面与' + smLbl + '生成「Antigravity (免 TUN)」入口...' : '正在桌面生成「Antigravity (免 TUN)」入口...';
  try {
    const res = await post('/api/proxy/desktop-shortcut', { noTunStartMenuShortcut: wantSm });
    if (res?.status) {
      if (latestData) latestData.proxy = res.status;
      renderProxyStatus(res.status, res.settings);
    }
    if (msg) {
      const isMac = res?.status?.platform === 'darwin';
      const isLinux = res?.status?.platform === 'linux';
      const smTxt = res?.startMenuShortcut
        ? (isMac ? '（并已同步添加到 ~/Applications）' : isLinux ? '（并已同步添加到 Linux 应用菜单）' : '（并已同步发送到开始菜单）')
        : '';
      msg.textContent = res?.ok
        ? '✓ 已在桌面生成「' + (res?.status?.desktopShortcutName || 'Antigravity (免 TUN).lnk') + '」' + smTxt + '！以后只需保留梯子普通系统代理（关闭 TUN），双击该图标启动即可'
        : ('生成失败：' + (res?.error || '未知错误'));
    }
  } finally {
    if (btn) btn.disabled = false;
  }
});

document.getElementById('chkNoTunShortcuts')?.addEventListener('change', ev => {
  void applyProxyPatch({ noTunSyncShortcuts: ev.target.checked }, ev.target.checked ? '✓ 已启用专属免 TUN 启动器与快捷方式接管' : '✓ 已还原原快捷方式');
});

document.getElementById('chkNoTunStartMenu')?.addEventListener('change', ev => {
  const on = ev.target.checked;
  const isMac = latestData?.proxy?.platform === 'darwin';
  const isLinux = latestData?.proxy?.platform === 'linux';
  void applyProxyPatch(
    { noTunStartMenuShortcut: on },
    on
      ? (isMac
        ? '✓ 已同步在 ~/Applications 创建「Antigravity (免 TUN).app」'
        : isLinux
          ? '✓ 已同步在应用菜单 (~/.local/share/applications) 创建「Antigravity (免 TUN).desktop」'
          : '✓ 已同步在「开始菜单」创建「Antigravity (免 TUN).lnk」')
      : (isMac
        ? '✓ 已从 ~/Applications 移除免 TUN 副本'
        : isLinux
          ? '✓ 已从 Linux 应用菜单移除免 TUN 入口'
          : '✓ 已从「开始菜单」移除「Antigravity (免 TUN).lnk」'),
  );
});

document.getElementById('chkNoTunUserEnv')?.addEventListener('change', ev => {
  const on = ev.target.checked;
  const plat = latestData?.proxy?.platform;
  const onText = plat === 'darwin'
    ? '✓ 已通过 launchctl 同步写入 macOS 会话代理环境变量'
    : plat === 'linux'
      ? '✓ 已同步写入 Linux environment.d 与 systemd 用户会话代理环境变量'
      : '✓ 已同步写入 Windows 用户级代理环境变量（支持任务栏与 CLI）';
  void applyProxyPatch(
    { noTunSyncUserEnv: on, ...(on ? { noTunEnabled: true } : {}) },
    on ? onText : '✓ 已清除并还原用户级环境变量',
  );
});

for (const b of document.querySelectorAll('#segNoTunSource button')) {
  b.onclick = () => {
    void applyProxyPatch({ noTunSource: b.dataset.src }, b.dataset.src === 'auto' ? '✓ 已设为自动跟随系统代理' : '✓ 已设为手动指定代理地址');
  };
}

document.getElementById('btnProxyApply')?.addEventListener('click', () => {
  const url = document.getElementById('inpNoTunUrl')?.value?.trim() || '';
  void applyProxyPatch(
    {
      noTunEnabled: true,
      noTunSource: url ? 'manual' : 'auto',
      noTunProxyUrl: url,
    },
    '✓ 已保存并应用免 TUN 代理配置，重启 Antigravity 生效',
  );
});

document.getElementById('btnProxyTest')?.addEventListener('click', async () => {
  const msg = document.getElementById('noTunMsg');
  const btn = document.getElementById('btnProxyTest');
  const url = document.getElementById('inpNoTunUrl')?.value?.trim() || '';
  if (btn) btn.disabled = true;
  if (msg) msg.textContent = '正在通过本地 HTTP 代理直连测试 Antigravity 接口...';
  try {
    const res = await post('/api/proxy/test', { proxyUrl: url });
    if (msg) {
      msg.textContent = res?.ok
        ? ('✓ 直通测试成功！通过 ' + res.proxyUrl + ' 往返延迟 ' + (res.rttMs || res.latencyMs) + 'ms（含首次 TLS 握手 ' + res.latencyMs + 'ms，' + (res.note || '可安全关闭 TUN 模式') + '）')
        : ('✗ 测试失败：' + (res?.error || '连接异常'));
    }
  } finally {
    if (btn) btn.disabled = false;
  }
});

let proxyRestartArmedAt = 0;
document.getElementById('btnProxyRestart')?.addEventListener('click', async () => {
  const msg = document.getElementById('noTunMsg');
  const btn = document.getElementById('btnProxyRestart');
  const now = Date.now();
  if (now - proxyRestartArmedAt > 8000) {
    proxyRestartArmedAt = now;
    if (btn) btn.textContent = '确认立即重启 Antigravity？(再次点击)';
    if (msg) msg.textContent = '提示：将关闭当前 Antigravity 并以免 TUN 代理模式重新启动，请先确认无正在运行的任务。8 秒内再次点击确认。';
    setTimeout(() => {
      if (Date.now() - proxyRestartArmedAt >= 7900 && latestData?.proxy) {
        renderProxyStatus(latestData.proxy, latestData.settings);
      }
    }, 8100);
    return;
  }
  proxyRestartArmedAt = 0;
  if (btn) { btn.disabled = true; btn.textContent = '正在重启...'; }
  const res = await post('/api/proxy/restart', {});
  if (msg) msg.textContent = res?.ok ? res.message : ('重启失败：' + (res?.error || '未知错误'));
});

document.getElementById('btnProxyRestore')?.addEventListener('click', async () => {
  const msg = document.getElementById('noTunMsg');
  if (msg) msg.textContent = '正在关闭免 TUN（保留插件调试端口，确保汉化与仪表继续生效）...';
  const res = await post('/api/proxy/restore', { keepDebugPort: true });
  if (res?.status) {
    if (latestData) latestData.proxy = res.status;
    renderProxyStatus(res.status, res.settings);
  }
  if (msg) msg.textContent = res?.ok ? '✓ 已关闭免 TUN 代理并移除桌面免 TUN 图标，同时已保留调试端口参数（汉化/仪表/监控台将继续正常生效）' : ('还原失败：' + (res?.error || '未知错误'));
});

document.getElementById('btnProxyRestoreFull')?.addEventListener('click', async () => {
  const msg = document.getElementById('noTunMsg');
  if (msg) msg.textContent = '正在彻底还原官方快捷方式原始参数与环境变量...';
  const res = await post('/api/proxy/restore', { keepDebugPort: false });
  if (res?.status) {
    if (latestData) latestData.proxy = res.status;
    renderProxyStatus(res.status, res.settings);
  }
  if (msg) msg.textContent = res?.ok ? '✓ 已彻底还原为官方原始快捷方式与环境变量（注意：若原快捷方式未带调试参数，下次启动需点顶部「修复调试端口」以启用汉化/仪表）' : ('还原失败：' + (res?.error || '未知错误'));
});

document.getElementById('btnCopyCliCmd')?.addEventListener('click', async () => {
  const txt = document.getElementById('cliProxyCmd')?.textContent || '';
  const msg = document.getElementById('noTunMsg');
  if (!txt) return;
  try {
    await navigator.clipboard.writeText(txt);
    if (msg) msg.textContent = '✓ 已复制 CLI 代理命令，直接粘贴到终端即可让 agy CLI 走代理';
  } catch {
    if (msg) msg.textContent = '请手动选中上方命令行框并按 Ctrl+C / ⌘C 复制';
  }
});

document.getElementById('btnCopyCliWrapper')?.addEventListener('click', async () => {
  const wp = latestData?.proxy?.cliProxy?.wrapperPath || '';
  const msg = document.getElementById('noTunMsg');
  if (!wp) return;
  try {
    await navigator.clipboard.writeText('"' + wp + '" agy');
    if (msg) msg.textContent = '✓ 已复制独立 CLI 包装脚本调用命令（零污染全局环境变量）';
  } catch {
    if (msg) msg.textContent = '脚本路径：' + wp;
  }
});

function bindCdpRepairActions(restartBtnId, onlyBtnId, msgId) {
  document.getElementById(restartBtnId)?.addEventListener('click', async () => {
    const msg = document.getElementById(msgId);
    const btn = document.getElementById(restartBtnId);
    const plat = latestData?.proxy?.platform;
    if (btn) btn.disabled = true;
    if (msg) {
      msg.textContent = plat === 'darwin'
        ? '正在以调试端口模式重启 Antigravity...'
        : plat === 'linux'
          ? '正在为应用菜单 (.desktop) 补齐调试端口并准备重启...'
          : '正在为官方快捷方式补齐调试端口并准备重启...';
    }
    const res = await post('/api/cdp/repair', { restart: true });
    if (msg) msg.textContent = res?.ok ? res.message : ('修复失败：' + (res?.error || '未知错误'));
    if (!res?.ok && btn) btn.disabled = false;
  });

  document.getElementById(onlyBtnId)?.addEventListener('click', async () => {
    const msg = document.getElementById(msgId);
    const res = await post('/api/cdp/repair', { restart: false });
    if (res?.command) {
      try { await navigator.clipboard.writeText(res.command); } catch {}
    }
    if (msg) msg.textContent = res?.ok ? res.message : ('修复失败：' + (res?.error || '未知错误'));
  });
}

bindCdpRepairActions('btnRepairCdpRestart', 'btnRepairCdpOnly', 'cdpRepairMsg');
bindCdpRepairActions('btnTabRepairCdpRestart', 'btnTabRepairCdpOnly', 'tabCdpRepairMsg');

document.getElementById('btnSafeMode')?.addEventListener('click', async () => {
  const msg = document.getElementById('offActionMsg');
  const res = await post('/api/plugin/safe-mode', {});
  if (res?.conflicts && latestData) {
    latestData.settings = res.settings;
    latestData.conflicts = res.conflicts;
    lastConflictUiSig = '';
    renderConflictsAndModules(latestData);
  }
  if (msg) msg.textContent = '🛡️ 已开启安全模式（12 项模块已全部静音），Antigravity 已恢复原生外观，可随时重新勾选启用';
  lastWallpaperSig = '';
  await refresh(false);
});

let uninstallArmedAt = 0;
document.getElementById('btnUninstallPlugin')?.addEventListener('click', async () => {
  const btn = document.getElementById('btnUninstallPlugin');
  const msg = document.getElementById('offActionMsg');
  const now = Date.now();
  if (now - uninstallArmedAt > 8000) {
    uninstallArmedAt = now;
    if (btn) btn.textContent = '⚠ 再次点击确认彻底卸载';
    if (msg) msg.textContent = '将自动还原快捷方式与环境变量，并删除 agy-beautify 插件目录。8 秒内再次点击确认卸载。';
    setTimeout(() => {
      if (Date.now() - uninstallArmedAt >= 7900 && btn) btn.textContent = '🗑️ 一键彻底卸载本插件';
    }, 8100);
    return;
  }
  uninstallArmedAt = 0;
  const wipe = Boolean(document.getElementById('chkUninstallWipeData')?.checked);
  if (btn) { btn.disabled = true; btn.textContent = '正在安全卸载...'; }
  const res = await post('/api/plugin/uninstall', { removeUserData: wipe });
  if (msg) msg.textContent = res?.ok ? res.message : ('卸载失败：' + (res?.error || '未知错误'));
});

document.getElementById('hdrUpdBtn')?.addEventListener('click', async () => {
  const curUpd = latestData?.update;
  if (curUpd?.hasUpdate) {
    for (const b of document.querySelectorAll('.tab')) b.classList.toggle('active', b.dataset.tab === 'ui');
    for (const p of document.querySelectorAll('.panel')) p.classList.toggle('active', p.id === 'tab-ui');
    document.getElementById('updateCard')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    return;
  }
  const btn = document.getElementById('hdrUpdBtn');
  if (btn) { btn.disabled = true; btn.textContent = '⏳ 检查中...'; }
  const res = await post('/api/update/check', { force: true });
  if (res?.update) {
    if (latestData) latestData.update = res.update;
    renderUpdateStatus(res.update);
  } else {
    await refresh(false);
  }
});

document.getElementById('btnCheckUpdate')?.addEventListener('click', async () => {
  const stEl = document.getElementById('updStatusText');
  if (stEl) stEl.textContent = '正在连接 GitHub 检查最新 Release...';
  const res = await post('/api/update/check', { force: true });
  if (res?.update) {
    if (latestData) latestData.update = res.update;
    renderUpdateStatus(res.update);
  } else {
    await refresh(false);
  }
});

document.getElementById('btnInstallUpdate')?.addEventListener('click', async () => {
  const stEl = document.getElementById('updStatusText');
  const btn = document.getElementById('btnInstallUpdate');
  if (btn) { btn.disabled = true; btn.textContent = '正在下载安装...'; }
  if (stEl) stEl.textContent = '正在从 GitHub Release 下载更新包并校验完整性...';
  const res = await post('/api/update/install', {});
  if (res?.update) {
    if (latestData) latestData.update = res.update;
    renderUpdateStatus(res.update);
  } else if (stEl && res?.message) {
    stEl.textContent = res.message;
  }
});

document.getElementById('btnQuickReveal').onclick = async () => {
  const raw = document.getElementById('quickPath').value.trim();
  if (!raw) return;
  const res = await post('/api/reveal', { raw });
  document.getElementById('quickRevealMsg').textContent = res.message || '';
  lastWallpaperSig = '';
  await refresh(false);
};

document.getElementById('btnClearReveals').onclick = async () => {
  await post('/api/clear-reveals');
  lastWallpaperSig = '';
  await refresh(false);
};

// Modular DIY & Plugin Conflict Detection actions
document.getElementById('btnEnableAppearance')?.addEventListener('click', async () => {
  await post('/api/modules/apply', { patch: { appearanceEnabled: true } });
  lastWallpaperSig = '';
  await refresh(false);
});

document.getElementById('btnRescanConflicts')?.addEventListener('click', async () => {
  const msg = document.getElementById('cfActionMsg');
  const btn = document.getElementById('btnRescanConflicts');
  if (btn) btn.disabled = true;
  if (msg) msg.textContent = '正在扫描已安装插件与页面实时 DOM 注入...';
  try {
    const res = await post('/api/conflicts', { force: true });
    if (res?.conflicts && latestData) {
      latestData.conflicts = res.conflicts;
      latestData.settings = res.settings || latestData.settings;
      renderConflictsAndModules(latestData);
    }
    const n = res?.conflicts?.summary?.activeConflicts || 0;
    if (msg) msg.textContent = n > 0
      ? ('扫描完成：发现 ' + n + ' 项活跃冲突，可点击上方按钮一键避让')
      : '✓ 扫描完成：当前无活跃插件冲突';
  } finally {
    if (btn) btn.disabled = false;
  }
});

document.getElementById('btnAvoidAllConflicts')?.addEventListener('click', async () => {
  const msg = document.getElementById('cfActionMsg');
  if (msg) msg.textContent = '正在自动禁用冲突模块...';
  const res = await post('/api/conflicts/avoid-all', {});
  if (res?.conflicts && latestData) {
    latestData.conflicts = res.conflicts;
    latestData.settings = res.settings || latestData.settings;
    renderConflictsAndModules(latestData);
  }
  if (msg) msg.textContent = res?.disabledCount > 0
    ? ('✓ 已自动禁用 ' + res.disabledCount + ' 项冲突模块，所有活跃冲突已安全避让！')
    : '✓ 当前没有需要处理的活跃冲突';
  lastWallpaperSig = '';
  await refresh(false);
});

document.getElementById('btnOpenWizardModal')?.addEventListener('click', async () => {
  const msg = document.getElementById('cfActionMsg');
  const res = await post('/api/wizard/open', { step: 1 });
  if (msg) msg.textContent = res?.ok ? '✓ 已在 Antigravity 主界面弹出欢迎与模块 DIY 向导' : '未连接到主界面（请确认 Antigravity 已开启调试端口）';
});

for (const btn of document.querySelectorAll('#modProfileBtns .f-pill')) {
  btn.onclick = async () => {
    const pid = btn.dataset.mprof;
    const msg = document.getElementById('cfActionMsg');
    let patch = {};
    if (pid === 'smart-avoid') {
      const mods = latestData?.modules || [];
      for (const m of mods) patch[m.settingKey] = true;
      const items = latestData?.conflicts?.conflicts || [];
      for (const c of items) {
        if (c.sourceEnabled && (c.severity === 'high' || c.severity === 'medium')) {
          patch[c.settingKey] = false;
        }
      }
    } else {
      const prof = (latestData?.moduleProfiles || []).find(p => p.id === pid);
      if (prof?.patch) patch = { ...prof.patch };
    }
    const res = await post('/api/modules/apply', { patch, completeOnboarding: true });
    if (res?.conflicts && latestData) {
      latestData.conflicts = res.conflicts;
      latestData.settings = res.settings || latestData.settings;
      renderConflictsAndModules(latestData);
    }
    if (msg) msg.textContent = '✓ 已应用模块组合方案并实时生效';
    lastWallpaperSig = '';
    await refresh(false);
  };
}

// External CLI Subagent Control Panel events
const getExtConvId = () => {
  if (latestData?.extSubagent) {
    return latestData.extSubagent.isDraft ? '' : (latestData.extSubagent.conversationId || '');
  }
  return window.sidecar?.conversationId || '';
};

document.getElementById('chkExtModuleEnabled')?.addEventListener('change', async ev => {
  const checked = Boolean(ev.target.checked);
  await post('/api/ext-subagent/config', { extSubagentEnabled: checked, conversationId: getExtConvId() });
  lastExtSubagentSig = '';
  lastWallpaperSig = '';
  await refresh(false);
});

document.getElementById('chkExtSessionEnabled')?.addEventListener('change', async ev => {
  const checked = Boolean(ev.target.checked);
  const cid = getExtConvId();
  await post('/api/ext-subagent/config', { conversationId: cid, sessionOverride: checked ? 'on' : 'off' });
  lastExtSubagentSig = '';
  lastWallpaperSig = '';
  await refresh(false);
});

document.getElementById('chkExtGlobalEnabled')?.addEventListener('change', async ev => {
  const checked = Boolean(ev.target.checked);
  await post('/api/ext-subagent/config', { extSubagentGlobalEnabled: checked, conversationId: getExtConvId() });
  lastExtSubagentSig = '';
  lastWallpaperSig = '';
  await refresh(false);
});

for (const b of document.querySelectorAll('#segExtBackend button')) {
  b.onclick = async () => {
    const backend = b.dataset.backend || 'deepseek-harness';
    await post('/api/ext-subagent/config', {
      extSubagentBackend: backend,
      resetModelForBackend: true,
      conversationId: getExtConvId(),
    });
    lastExtSubagentSig = '';
    await refresh(false);
  };
}

document.getElementById('btnExtSaveCodexPath')?.addEventListener('click', async () => {
  const v = (document.getElementById('inpExtCodexPath')?.value || '').trim();
  const msg = document.getElementById('dshPingMsg');
  await post('/api/ext-subagent/config', { extSubagentCodexPath: v, conversationId: getExtConvId() });
  if (msg) msg.textContent = v ? '✓ 已保存 Codex CLI 路径并重新探测' : '✓ 已恢复 Codex CLI 自动探测';
  lastExtSubagentSig = '';
  await refresh(false);
});

document.getElementById('btnExtRescanCodex')?.addEventListener('click', async () => {
  const msg = document.getElementById('dshPingMsg');
  if (msg) msg.textContent = '正在扫描本机官方 Codex CLI 与登录状态...';
  const res = await post('/api/ext-subagent/status', { force: true, conversationId: getExtConvId() });
  if (res?.extSubagent && latestData) {
    latestData.extSubagent = res.extSubagent;
    lastExtSubagentSig = '';
    renderExtSubagent(latestData);
  }
  const cd = res?.extSubagent?.codexDetected;
  if (msg) msg.textContent = cd?.installed ? ('✓ 已检测到 Codex CLI：' + cd.displayPath) : '未检测到官方 Codex CLI，请先安装 @openai/codex';
});

for (const p of document.querySelectorAll('#extApiPresetPills .f-pill')) {
  p.onclick = () => {
    const presets = latestData?.extSubagent?.apiPresets || [];
    const hit = presets.find(x => x.id === p.dataset.apipreset);
    if (!hit) return;
    const nEl = document.getElementById('inpApiConnName');
    const uEl = document.getElementById('inpApiConnUrl');
    const wEl = document.getElementById('selApiWireApi');
    const mEl = document.getElementById('inpApiManualModels');
    const msgEl = document.getElementById('extApiMsg');
    if (nEl) { nEl.value = hit.name; nEl.dataset.editId = hit.id; }
    if (uEl) uEl.value = hit.baseUrl;
    if (wEl) wEl.value = hit.wireApi || 'auto';
    if (mEl) mEl.value = hit.sampleModel || '';
    if (msgEl) msgEl.textContent = '已填入「' + hit.name + '」预设，填入 API Key（本地模型可留空）后点击「拉取 /models」或「保存连接并选用」。';
  };
}

let lastDiscoveredApiModels = [];

document.getElementById('btnApiDiscover')?.addEventListener('click', async () => {
  const btn = document.getElementById('btnApiDiscover');
  const msgEl = document.getElementById('extApiMsg');
  const nEl = document.getElementById('inpApiConnName');
  const uEl = document.getElementById('inpApiConnUrl');
  const kEl = document.getElementById('inpApiConnKey');
  const mEl = document.getElementById('inpApiManualModels');
  const baseUrl = (uEl?.value || '').trim();
  if (!baseUrl) {
    if (msgEl) msgEl.textContent = '请先填写 API Base URL';
    return;
  }
  if (btn) btn.disabled = true;
  if (msgEl) msgEl.textContent = '正在拉取远端 /models 模型目录...';
  try {
    const res = await post('/api/ext-subagent/api-conn/discover', {
      connId: nEl?.dataset?.editId || '',
      baseUrl,
      apiKey: (kEl?.value || '').trim(),
      conversationId: getExtConvId(),
    });
    if (res?.ok && Array.isArray(res.models)) {
      lastDiscoveredApiModels = res.models;
      if (mEl) mEl.value = res.models.slice(0, 10).map(x => x.id).join(', ');
      if (msgEl) msgEl.textContent = '✓ 成功拉取 ' + res.models.length + ' 个模型！点「保存连接并选用」即可启用。';
      lastExtSubagentSig = '';
      await refresh(false);
    } else if (msgEl) {
      msgEl.textContent = '✗ ' + (res?.error || '拉取模型失败');
    }
  } finally {
    if (btn) btn.disabled = false;
  }
});

document.getElementById('btnApiSave')?.addEventListener('click', async () => {
  const btn = document.getElementById('btnApiSave');
  const msgEl = document.getElementById('extApiMsg');
  const nEl = document.getElementById('inpApiConnName');
  const uEl = document.getElementById('inpApiConnUrl');
  const kEl = document.getElementById('inpApiConnKey');
  const wEl = document.getElementById('selApiWireApi');
  const eEl = document.getElementById('selApiEffort');
  const mEl = document.getElementById('inpApiManualModels');
  const name = (nEl?.value || '').trim();
  const baseUrl = (uEl?.value || '').trim();
  if (!baseUrl) {
    if (msgEl) msgEl.textContent = '请先填写 API Base URL';
    return;
  }
  const manualIds = (mEl?.value || '').split(/[\\s,;，；]+/).map(s => s.trim()).filter(Boolean);
  const models = lastDiscoveredApiModels.length > 0 && manualIds.every(id => lastDiscoveredApiModels.some(m => m.id === id))
    ? lastDiscoveredApiModels
    : manualIds.map(id => ({ id, name: id }));
  if (btn) btn.disabled = true;
  try {
    const res = await post('/api/ext-subagent/api-conn/save', {
      id: nEl?.dataset?.editId || name || 'custom',
      name: name || 'Custom API',
      baseUrl,
      apiKey: (kEl?.value || '').trim() || undefined,
      wireApi: wEl?.value || 'auto',
      reasoningEffort: eEl?.value || '',
      models: models.length ? models : undefined,
      setAsDefault: true,
      defaultModel: manualIds[0] || models[0]?.id || '',
      conversationId: getExtConvId(),
    });
    if (res?.ok) {
      if (nEl) delete nEl.dataset.editId;
      if (kEl) kEl.value = '';
      lastDiscoveredApiModels = [];
      if (msgEl) msgEl.textContent = '✓ 已保存连接「' + (name || res.id) + '」并设为当前子代理！点击下方「⚡ 测通」验证。';
      lastExtSubagentSig = '';
      await refresh(false);
    } else if (msgEl) {
      msgEl.textContent = '✗ ' + (res?.error || '保存失败');
    }
  } finally {
    if (btn) btn.disabled = false;
  }
});

for (const p of document.querySelectorAll('#dshModelFilterPills .f-pill')) {
  p.onclick = () => {
    extModelFilterTouched = true;
    extModelFilter = p.dataset.mfilter || 'free';
    lastExtSubagentSig = '';
    if (latestData) renderExtSubagent(latestData);
  };
}

document.getElementById('btnExtSaveCustomModel')?.addEventListener('click', async () => {
  const inp = document.getElementById('inpExtCustomModel');
  const msg = document.getElementById('dshCustomModelMsg');
  const raw = String(inp?.value || '').trim();
  if (!raw) {
    if (msg) msg.textContent = '请输入模型 ID（如 deepseek-official::deepseek-flash 或 deepseek-v4-pro）';
    return;
  }
  const payload = raw.includes('::')
    ? { modelKey: raw, conversationId: getExtConvId() }
    : { extSubagentModel: raw, conversationId: getExtConvId() };
  const res = await post('/api/ext-subagent/config', payload);
  if (msg) msg.textContent = res?.ok ? ('✓ 已切换默认子模型为 ' + (res.extSubagent?.dshModelKey || raw)) : (res?.error || '应用失败');
  lastExtSubagentSig = '';
  await refresh(false);
});

document.getElementById('selExtDefaultModel')?.addEventListener('change', async ev => {
  const mk = ev.target.value || '';
  if (!mk) return;
  await post('/api/ext-subagent/config', { modelKey: mk, conversationId: getExtConvId() });
  lastExtSubagentSig = '';
  await refresh(false);
});

for (const b of document.querySelectorAll('#segExtRouting button')) {
  b.onclick = async () => {
    await post('/api/ext-subagent/config', { extSubagentRoutingPolicy: b.dataset.route, conversationId: getExtConvId() });
    lastExtSubagentSig = '';
    await refresh(false);
  };
}

for (const b of document.querySelectorAll('#segExtOrchMode button')) {
  b.onclick = async () => {
    await post('/api/ext-subagent/config', { extSubagentOrchestrationMode: b.dataset.omode, conversationId: getExtConvId() });
    lastExtSubagentSig = '';
    await refresh(false);
  };
}

document.getElementById('chkExtAutoReuse')?.addEventListener('change', async ev => {
  await post('/api/ext-subagent/config', { extSubagentAutoReuseSession: Boolean(ev.target.checked), conversationId: getExtConvId() });
  lastExtSubagentSig = '';
  await refresh(false);
});

document.getElementById('selExtImageChannelMode')?.addEventListener('change', async (ev) => {
  await post('/api/ext-subagent/config', { extSubagentImageChannelMode: ev.target.value, extSubagentLockImageRole: ev.target.value === 'dsh-image', conversationId: getExtConvId() });
  lastExtSubagentSig = '';
  await refresh(false);
});

document.getElementById('btnExtResetSessions')?.addEventListener('click', async () => {
  extResumeSessionId = '';
  await post('/api/ext-subagent/reset-sessions', { conversationId: getExtConvId() });
  lastExtSubagentSig = '';
  await refresh(false);
});

const selRunRoleEl = document.getElementById('selExtRunRole');
selRunRoleEl?.addEventListener('change', () => {
  const extNow = latestData && latestData.extSubagent;
  if (extNow) {
    renderRunRoleHint(extNow, extNow.catalog || {});
  } else {
    const hintEl = document.getElementById('dshRunRoleHint');
    if (hintEl) { hintEl.textContent = ''; hintEl.style.display = 'none'; }
  }
});

document.getElementById('btnExtAddRole')?.addEventListener('click', () => {
  openRoleEditor(null);
});

document.getElementById('btnExtCancelRole')?.addEventListener('click', () => {
  closeRoleEditor();
});

document.getElementById('btnExtSaveRole')?.addEventListener('click', async () => {
  const iconVal = String(document.getElementById('inpExtRoleIcon')?.value || '').trim();
  const idRaw = String(document.getElementById('inpExtRoleId')?.value || '').trim();
  const nameVal = String(document.getElementById('inpExtRoleName')?.value || '').trim();
  const permVal = normalizeRolePerm(document.getElementById('selExtRolePerm')?.value || 'read-only');
  const modelVal = String(document.getElementById('selExtRoleModel')?.value || '').trim();
  const promptVal = String(document.getElementById('txtExtRolePrompt')?.value || '');
  if (!nameVal) { setRoleMsg('⚠️ 请填写角色名称'); return; }
  const idVal = idRaw
    ? idRaw.toLowerCase()
    : (editingRoleIsBuiltin ? editingRoleOriginalId : 'role_' + Date.now().toString(36));
  if (!/^[a-z0-9._-]{1,48}$/.test(idVal)) {
    setRoleMsg('⚠️ 角色 ID 只允许小写字母、数字、点、下划线、连字符，且不超过 48 位');
    return;
  }
  const curRoles = getLatestRolePresets();
  if (curRoles.some(x => x && x.id === idVal && x.id !== editingRoleOriginalId)) {
    setRoleMsg('⚠️ 角色 ID 已存在：' + idVal);
    return;
  }
  const entry = {
    id: idVal,
    name: nameVal,
    icon: iconVal || '🤖',
    permissionMode: permVal,
    modelKey: modelVal,
    prompt: promptVal,
    builtin: Boolean(editingRoleIsBuiltin),
  };
  let nextRoles;
  if (editingRoleOriginalId) {
    nextRoles = curRoles.map(x => (x && x.id === editingRoleOriginalId) ? Object.assign({}, x, entry, { id: idVal }) : x);
  } else {
    if (curRoles.length >= 24) { setRoleMsg('⚠️ 角色数量已达上限（24 个）'); return; }
    nextRoles = curRoles.concat([entry]);
  }
  const ok = await saveRolePresets(nextRoles, editingRoleOriginalId ? '已更新角色' : '已新增角色');
  if (ok) closeRoleEditor();
});


document.getElementById('btnExtSaveDirective')?.addEventListener('click', async () => {
  const v = (document.getElementById('txtExtDirective')?.value || '').trim();
  const msg = document.getElementById('dshDirectiveMsg');
  await post('/api/ext-subagent/config', { extSubagentCustomDirective: v, conversationId: getExtConvId() });
  if (msg) msg.textContent = v ? '✓ 已保存并将在下轮注入主模型' : '✓ 已恢复默认编排协议';
  lastExtSubagentSig = '';
  await refresh(false);
});

for (const b of document.querySelectorAll('#segExtPerm button')) {
  b.onclick = async () => {
    await post('/api/ext-subagent/config', { extSubagentPermissionMode: b.dataset.perm, conversationId: getExtConvId() });
    lastExtSubagentSig = '';
    await refresh(false);
  };
}

const rngExtConc = document.getElementById('rngExtConc');
if (rngExtConc) {
  rngExtConc.oninput = () => {
    const lb = document.getElementById('valExtConc');
    if (lb) lb.textContent = rngExtConc.value + ' 路';
  };
  rngExtConc.onchange = async () => {
    await post('/api/ext-subagent/config', { extSubagentMaxConcurrent: Number(rngExtConc.value), conversationId: getExtConvId() });
    lastExtSubagentSig = '';
    await refresh(false);
  };
}

const rngExtCool = document.getElementById('rngExtCool');
if (rngExtCool) {
  rngExtCool.oninput = () => {
    const lb = document.getElementById('valExtCool');
    if (lb) lb.textContent = rngExtCool.value + ' s';
  };
  rngExtCool.onchange = async () => {
    await post('/api/ext-subagent/config', { extSubagentCooldownSec: Number(rngExtCool.value), conversationId: getExtConvId() });
    lastExtSubagentSig = '';
    await refresh(false);
  };
}

document.getElementById('btnExtClearResume')?.addEventListener('click', () => {
  extResumeSessionId = '';
  lastExtSubagentSig = '';
  if (latestData) renderExtSubagent(latestData);
});

document.getElementById('btnExtDetect')?.addEventListener('click', async () => {
  const msg = document.getElementById('dshPingMsg');
  if (msg) msg.textContent = '正在重新扫描本机 DeepSeek Harness CLI 与账号凭据...';
  const res = await post('/api/ext-subagent/status', { force: true, conversationId: getExtConvId() });
  if (res?.extSubagent && latestData) {
    latestData.extSubagent = res.extSubagent;
    lastExtSubagentSig = '';
    renderExtSubagent(latestData);
  }
  if (msg) msg.textContent = res?.extSubagent?.detected?.installed
    ? ('✓ 已检测到 DeepSeek CLI：' + res.extSubagent.detected.displayPath)
    : '未检测到 DeepSeek Harness CLI，请检查安装路径';
});

document.getElementById('btnExtPing')?.addEventListener('click', async () => {
  const btn = document.getElementById('btnExtPing');
  const msg = document.getElementById('dshPingMsg');
  if (btn) btn.disabled = true;
  if (msg) {
    msg.dataset.busy = '1';
    msg.textContent = '正在执行当前子代理引擎只读连通测试 (Ping -> PONG)...';
  }
  try {
    const res = await post('/api/ext-subagent/ping', { conversationId: getExtConvId() });
    if (res?.extSubagent && latestData) {
      latestData.extSubagent = res.extSubagent;
      lastExtSubagentSig = '';
      renderExtSubagent(latestData);
    }
    if (msg) {
      delete msg.dataset.busy;
      msg.textContent = res?.ok
        ? ('✓ 连通成功！' + (res.ping?.provider ? res.ping.provider + '::' : '') + (res.ping?.model || '') + ' 回复 "' + (res.ping?.reply || 'PONG') + '"（耗时 ' + ((res.ping?.latencyMs || 0) / 1000).toFixed(1) + 's）')
        : ('✗ 连通失败：' + (res?.ping?.error || res?.error || '请检查当前子代理引擎的连接/授权配置'));
    }
  } finally {
    if (btn) btn.disabled = false;
  }
});

document.getElementById('btnExtLaunchDesktop')?.addEventListener('click', async () => {
  const msg = document.getElementById('dshPingMsg');
  const res = await post('/api/ext-subagent/launch-desktop', {});
  if (msg) msg.textContent = res?.ok ? res.message : ('✗ ' + (res?.error || '启动失败'));
});

document.getElementById('btnExtSaveKey')?.addEventListener('click', async () => {
  const inp = document.getElementById('inpExtApiKey');
  const msg = document.getElementById('dshKeyMsg');
  const val = (inp?.value || '').trim();
  const res = await post('/api/ext-subagent/api-key', { apiKey: val, conversationId: getExtConvId() });
  if (inp) inp.value = '';
  if (msg) {
    msg.dataset.dirty = '1';
    msg.textContent = res?.hasSavedApiKey ? ('✓ 已安全保存独立 Key：' + res.masked) : '✓ 已清除独立 API Key';
  }
  lastExtSubagentSig = '';
  await refresh(false);
});

document.getElementById('btnExtClearKey')?.addEventListener('click', async () => {
  const inp = document.getElementById('inpExtApiKey');
  const msg = document.getElementById('dshKeyMsg');
  if (inp) inp.value = '';
  await post('/api/ext-subagent/api-key', { apiKey: '', conversationId: getExtConvId() });
  if (msg) { msg.dataset.dirty = '1'; msg.textContent = '✓ 已清除独立 API Key'; }
  lastExtSubagentSig = '';
  await refresh(false);
});

document.getElementById('btnExtSavePath')?.addEventListener('click', async () => {
  const v = (document.getElementById('inpExtDshPath')?.value || '').trim();
  await post('/api/ext-subagent/config', { extSubagentDshPath: v, conversationId: getExtConvId() });
  lastExtSubagentSig = '';
  await refresh(false);
});

const rngExtTimeout = document.getElementById('rngExtTimeout');
if (rngExtTimeout) {
  rngExtTimeout.oninput = () => {
    const lb = document.getElementById('valExtTimeout');
    if (lb) lb.textContent = rngExtTimeout.value + ' s';
  };
  rngExtTimeout.onchange = async () => {
    await post('/api/ext-subagent/config', { extSubagentTimeoutSec: Number(rngExtTimeout.value), conversationId: getExtConvId() });
    lastExtSubagentSig = '';
    await refresh(false);
  };
}

const triggerExtQuickRun = async () => {
  const inp = document.getElementById('inpExtQuickTask');
  const btn = document.getElementById('btnExtQuickRun');
  const task = (inp?.value || '').trim();
  if (!task) return;
  const roleId = document.getElementById('selExtRunRole')?.value || '';
  const perm = document.getElementById('selExtRunPerm')?.value || '';
  const modelKey = document.getElementById('selExtRunModel')?.value || '';
  if (btn) btn.disabled = true;
  try {
    const res = await post('/api/ext-subagent/run', {
      task,
      roleId,
      permissionMode: perm,
      modelKey,
      sessionId: extResumeSessionId,
      conversationId: getExtConvId(),
      async: true,
    });
    if (res?.ok && inp) inp.value = '';
    const msg = document.getElementById('dshPingMsg');
    if (msg) msg.textContent = res?.ok ? ('🚀 已派发给 ' + (res.job?.provider || '') + '::' + (res.job?.model || '') + ' (' + (res.job?.jobId || '') + ')，实时流式刷新中...') : ('✗ ' + (res?.error || '派发失败'));
    lastExtSubagentSig = '';
    await refresh(false);
  } finally {
    if (btn) btn.disabled = false;
  }
};
document.getElementById('btnExtQuickRun')?.addEventListener('click', triggerExtQuickRun);
document.getElementById('inpExtQuickTask')?.addEventListener('keydown', ev => {
  if (ev.key === 'Enter') { ev.preventDefault(); void triggerExtQuickRun(); }
});

document.getElementById('btnExtClearJobs')?.addEventListener('click', async () => {
  await post('/api/ext-subagent/clear', { conversationId: getExtConvId() });
  lastExtSubagentSig = '';
  await refresh(false);
});

document.getElementById('btnCopyTaskMonitor')?.addEventListener('click', async () => {
  const md = latestData?.taskMonitor?.markdown || '';
  const btn = document.getElementById('btnCopyTaskMonitor');
  if (!md) return;
  try {
    await navigator.clipboard.writeText(md);
    if (btn) {
      btn.textContent = '✓ 已复制账单';
      setTimeout(() => { btn.textContent = '📋 复制分工账单'; }, 1500);
    }
  } catch {}
});

// Simplified 3-mode selector & 1-click prompt recipes on DSH Subagent tab
const SIDE_DSH_RECIPES = {
  research: {
    perm: 'read-only',
    orch: 'balanced',
    prompt: '【我的需求】：\\n\\n（编排提示：请将相关文件分成 2 组，用 dsh_run(async=true, role="research") 并行做只读调研，要求子代理只返回精简表格与带行号的证据摘录；你仅对最终报告列出的关键结论各做 1 次小范围代码抽查后汇总输出。）',
  },
  'code-test': {
    perm: 'workspace-write',
    orch: 'balanced',
    prompt: '【我的需求】：\\n\\n（编排提示：请你先定好目录结构与导出接口契约，再用 dsh_run(async=true) 并行派发 2 个子代理：1) coder 直接落盘编写核心业务模块且只返回 <2000 字摘要；2) tester 按同一契约落盘编写单元测试。两路完成后由你用 dsh_status 回收并亲自运行测试验收。）',
  },
  debug: {
    perm: 'read-only',
    orch: 'balanced',
    prompt: '【报错/问题现象】：\\n\\n（编排提示：请派发 dsh_run(async=true, role="debugger") 在只读模式下追踪相关模块与调用链，定位根因与涉及行号后回传精简结论，再由你核验并给出精准修复方案。）',
  },
};

for (const b of document.querySelectorAll('#segExtSimpleMode button')) {
  b.addEventListener('click', async () => {
    const m = b.dataset.smode;
    const patch = m === 'auto'
      ? { extSubagentPermissionMode: 'danger-full-access', extSubagentOrchestrationMode: 'aggressive', extSubagentRoutingPolicy: 'user-locked' }
      : m === 'code'
        ? { extSubagentPermissionMode: 'workspace-write', extSubagentOrchestrationMode: 'balanced', extSubagentRoutingPolicy: 'user-locked' }
        : { extSubagentPermissionMode: 'read-only', extSubagentOrchestrationMode: 'balanced', extSubagentRoutingPolicy: 'user-locked' };
    await post('/api/ext-subagent/config', { ...patch, conversationId: getExtConvId() });
    lastExtSubagentSig = '';
    await refresh(false);
  });
}

for (const rbtn of document.querySelectorAll('[data-side-recipe]')) {
  rbtn.addEventListener('click', async () => {
    const rec = SIDE_DSH_RECIPES[rbtn.dataset.sideRecipe];
    if (!rec) return;
    const msg = document.getElementById('dshRecipeMsg');
    if (msg) msg.textContent = '正在切好权限并填入对话框...';
    const res = await post('/api/ext-subagent/insert-recipe', {
      conversationId: getExtConvId(),
      permissionMode: rec.perm,
      orchestrationMode: rec.orch,
      prompt: rec.prompt,
    });
    if (msg) msg.textContent = res?.ok ? '✓ 已开启子代理并把编排模板填入对话框，补充需求后回车即可！' : ('⚠️ ' + (res?.error || '未能自动填入输入框'));
    lastExtSubagentSig = '';
    await refresh(false);
  });
}

// Module #14 IM Remote Bridge controls (Feishu + WeCom Smart Robot + Webhook)
const postImConfig = async payload => {
  const res = await post('/api/im/config', payload);
  if (res?.imBridge) {
    lastImBridgeSig = '';
    renderImBridge({ imBridge: res.imBridge });
  }
  return res;
};

document.getElementById('chkImBridgeEnabled')?.addEventListener('change', async ev => {
  await postImConfig({ imBridgeEnabled: Boolean(ev.target.checked) });
});
document.getElementById('chkImNotifyDone')?.addEventListener('change', async ev => {
  await postImConfig({ imNotifyOnDone: Boolean(ev.target.checked) });
});
document.getElementById('chkImNotifyApproval')?.addEventListener('change', async ev => {
  await postImConfig({ imNotifyOnApproval: Boolean(ev.target.checked) });
});
document.getElementById('chkImFeishuEnabled')?.addEventListener('change', async ev => {
  await postImConfig({ imFeishuEnabled: Boolean(ev.target.checked), reconnect: true });
});
document.getElementById('chkImWecomEnabled')?.addEventListener('change', async ev => {
  await postImConfig({ imWecomEnabled: Boolean(ev.target.checked), reconnect: true });
});
document.getElementById('chkImWebhookEnabled')?.addEventListener('change', async ev => {
  await postImConfig({ imWebhookEnabled: Boolean(ev.target.checked) });
});

document.getElementById('btnImSaveFeishu')?.addEventListener('click', async () => {
  const appId = document.getElementById('inpImFeishuAppId')?.value?.trim() || '';
  const secretInp = document.getElementById('inpImFeishuSecret');
  const appSecret = secretInp?.value?.trim() || '';
  const domain = document.getElementById('selImFeishuDomain')?.value || 'feishu';
  const msg = document.getElementById('imActionMsg');
  if (!appId) { if (msg) msg.textContent = '⚠️ 请先填写飞书 App ID'; return; }
  await postImConfig({
    imBridgeEnabled: true,
    imFeishuEnabled: true,
    imFeishuAppId: appId,
    imFeishuDomain: domain,
    ...(appSecret ? { feishuAppSecret: appSecret } : {}),
    reconnect: true,
  });
  if (secretInp) secretInp.value = '';
  if (msg) msg.textContent = '✓ 已保存飞书配置，正在建立免公网 WebSocket 长连接...';
});

document.getElementById('btnImSaveWecom')?.addEventListener('click', async () => {
  const botId = document.getElementById('inpImWecomBotId')?.value?.trim() || '';
  const secretInp = document.getElementById('inpImWecomSecret');
  const botSecret = secretInp?.value?.trim() || '';
  const msg = document.getElementById('imActionMsg');
  if (!botId) { if (msg) msg.textContent = '⚠️ 请先填写企业微信智能机器人 Bot ID'; return; }
  await postImConfig({
    imBridgeEnabled: true,
    imWecomEnabled: true,
    imWecomBotId: botId,
    ...(botSecret ? { wecomBotSecret: botSecret } : {}),
    reconnect: true,
  });
  if (secretInp) secretInp.value = '';
  if (msg) msg.textContent = '✓ 已保存企业微信智能机器人配置，正在建立免公网长连接...';
});

document.getElementById('btnImSaveWebhook')?.addEventListener('click', async () => {
  const whInp = document.getElementById('inpImWebhookUrl');
  const url = whInp?.value?.trim() || '';
  const msg = document.getElementById('imActionMsg');
  await postImConfig({
    imBridgeEnabled: true,
    imWebhookEnabled: true,
    ...(url ? { webhookUrl: url } : {}),
  });
  if (whInp) whInp.value = '';
  if (msg) msg.textContent = '✓ 已保存群机器人 Webhook，点击上方「发测试通知」即可验证';
});

document.getElementById('btnImQrFeishu')?.addEventListener('click', async () => {
  const msg = document.getElementById('imActionMsg');
  const domain = document.getElementById('selImFeishuDomain')?.value || 'feishu';
  if (msg) msg.textContent = '正在申请飞书扫码一键绑定二维码...';
  const res = await post('/api/im/qr/start', { platform: 'feishu', domain });
  if (res?.imBridge) { lastImBridgeSig = ''; renderImBridge({ imBridge: res.imBridge }); }
  if (msg) msg.textContent = res?.ok ? '' : ('⚠️ ' + (res?.error || '申请飞书二维码失败'));
});

document.getElementById('btnImQrWecom')?.addEventListener('click', async () => {
  const msg = document.getElementById('imActionMsg');
  if (msg) msg.textContent = '正在申请企业微信智能机器人扫码二维码...';
  const res = await post('/api/im/qr/start', { platform: 'wecom' });
  if (res?.imBridge) { lastImBridgeSig = ''; renderImBridge({ imBridge: res.imBridge }); }
  if (msg) msg.textContent = res?.ok ? '' : ('⚠️ ' + (res?.error || '申请企微二维码失败'));
});

document.getElementById('btnImQrRefresh')?.addEventListener('click', async () => {
  const plat = document.getElementById('imQrStage')?.dataset?.platform || 'feishu';
  const domain = document.getElementById('selImFeishuDomain')?.value || 'feishu';
  const res = await post('/api/im/qr/start', { platform: plat, domain });
  if (res?.imBridge) { lastImBridgeSig = ''; renderImBridge({ imBridge: res.imBridge }); }
});

document.getElementById('btnImQrCancel')?.addEventListener('click', async () => {
  const res = await post('/api/im/qr/cancel', {});
  if (res?.imBridge) { lastImBridgeSig = ''; renderImBridge({ imBridge: res.imBridge }); }
});

document.getElementById('btnImToggleChatQr')?.addEventListener('click', () => {
  const wrap = document.getElementById('imFeishuChatQrWrap');
  const btn = document.getElementById('btnImToggleChatQr');
  if (!wrap) return;
  const open = wrap.style.display === 'none' || !wrap.style.display;
  wrap.style.display = open ? 'block' : 'none';
  if (btn) btn.textContent = open ? '收起聊天码' : '显示聊天码';
});

document.getElementById('btnImGenPair')?.addEventListener('click', async () => {
  const res = await post('/api/im/pair', {});
  if (res?.imBridge) { lastImBridgeSig = ''; renderImBridge({ imBridge: res.imBridge }); }
  const msg = document.getElementById('imActionMsg');
  if (msg && res?.pairing?.code) {
    msg.textContent = '🔑 已生成配对码 ' + res.pairing.code + '，请在手机飞书/企微直接发送这 6 位数字给机器人！';
  }
});

document.getElementById('btnImUnpinConv')?.addEventListener('click', async () => {
  const res = await post('/api/im/pin', { platform: 'all', convId: '' });
  if (res?.imBridge) { lastImBridgeSig = ''; renderImBridge({ imBridge: res.imBridge }); }
  const msg = document.getElementById('imActionMsg');
  if (msg) msg.textContent = '🔓 已取消后台静默锁定，后续消息将默认跟随桌面当前对话';
});

document.getElementById('btnImClearBind')?.addEventListener('click', async () => {
  const res = await post('/api/im/clear-bindings', { platform: 'all' });
  if (res?.imBridge) { lastImBridgeSig = ''; renderImBridge({ imBridge: res.imBridge }); }
  const msg = document.getElementById('imActionMsg');
  if (msg) msg.textContent = '🧹 已清空全部远程绑定账号，如需继续遥控请重新配对';
});

document.getElementById('btnImTestPush')?.addEventListener('click', async () => {
  const msg = document.getElementById('imActionMsg');
  if (msg) msg.textContent = '正在发送测试通知...';
  const res = await post('/api/im/test', { target: 'all' });
  if (res?.imBridge) { lastImBridgeSig = ''; renderImBridge({ imBridge: res.imBridge }); }
  if (msg) {
    msg.textContent = res?.ok
      ? ('✓ 测试通知发送成功！' + (res.results || []).map(r => r.target + (r.ok ? '✓' : '✗')).join(' '))
      : ('⚠️ 发送未成功：' + (res?.error || (res?.results || []).map(r => r.target + ':' + r.error).join(' ; ') || '请先连线或填写 Webhook'));
  }
});

refresh(true);
setInterval(() => refresh(false), 1800);
setInterval(() => refresh(true), 20000);
`;
}
