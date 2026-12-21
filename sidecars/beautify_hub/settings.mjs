import { existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveUiLanguage } from './ui_i18n.mjs';

export { resolveUiLanguage };

export const ONBOARDING_VERSION = 1;

export const MODULES_CATALOG = [
  {
    id: 'appearance',
    settingKey: 'appearanceEnabled',
    name: '液态玻璃、主题与壁纸美化',
    shortName: '外观美化',
    icon: '🎨',
    category: '视觉美化',
    desc: '深浅色切换、液态玻璃/磨砂材质、内置与自定义壁纸、阅读护眼玻璃及宽表格防溢出',
    defaultEnabled: true,
    conflictRisk: 'high',
  },
  {
    id: 'chinese',
    settingKey: 'autoChinese',
    name: '全界面自动汉化 (zh-CN)',
    shortName: '界面汉化',
    icon: '🔤',
    category: '视觉美化',
    desc: '自动汉化 Antigravity 菜单、按钮与设置项，智能跳过对话正文与代码块，关闭即刻还原英文',
    defaultEnabled: true,
    conflictRisk: 'high',
  },
  {
    id: 'modelPicker',
    settingKey: 'geminiModelPicker',
    name: 'Gemini 星尘模型与推理滑条',
    shortName: '星尘滑条',
    icon: '✦',
    category: '对话增强',
    desc: '悬浮于对话框上方的液态玻璃模型家族切换与推理深度滑条（Shift 点击可调出原生菜单）',
    defaultEnabled: true,
    conflictRisk: 'high',
  },
  {
    id: 'liveThought',
    settingKey: 'showLiveThoughtChain',
    name: '运行中实时思维链与心跳提示',
    shortName: '实时思维链',
    icon: '🧠',
    category: '对话增强',
    desc: '长任务执行期间实时显示思考摘要、当前调用工具与活跃心跳，避免只看计时器误以为掉线',
    defaultEnabled: true,
    conflictRisk: 'medium',
  },
  {
    id: 'contextCompact',
    settingKey: 'contextCompactEnabled',
    name: '上下文压缩与自动阈值 (/compact)',
    shortName: '上下文压缩',
    icon: '⚡',
    category: '效率工具',
    desc: '一键立即压缩或拖动阈值进度条，对话结束后超过设定比例自动执行 /compact 释放上下文',
    defaultEnabled: true,
    conflictRisk: 'high',
  },
  {
    id: 'sidebarDock',
    settingKey: 'showSidebarDock',
    name: '左下角配额重置、速率与状态卡',
    shortName: '左下角状态卡',
    icon: '📊',
    category: '监控配额',
    desc: '在左侧栏底部常驻显示 5h/周配额重置倒计时、高亮 tok/s 生成速率及上下文进度',
    defaultEnabled: true,
    conflictRisk: 'medium',
  },
  {
    id: 'sidebarMonitor',
    settingKey: 'showSidebarMonitor',
    name: '左侧导航栏「监控台」与 Token/美元分析',
    shortName: '全屏监控台',
    icon: '📈',
    category: '监控配额',
    desc: '在左侧导航栏新增「监控台」入口，全屏展示今日/7天/30天 Token、美元费用、缓存省费与模型分布',
    defaultEnabled: true,
    conflictRisk: 'medium',
  },
  {
    id: 'contextCapsule',
    settingKey: 'showContextCapsule',
    name: '底栏快捷胶囊与浮窗控制中心',
    shortName: '底栏胶囊',
    icon: '💊',
    category: '监控配额',
    desc: '在输入框底栏展示上下文占比、生成速率与快捷入口，点击展开液态玻璃浮窗快速调参',
    defaultEnabled: true,
    conflictRisk: 'medium',
  },
  {
    id: 'officePreview',
    settingKey: 'officePreviewEnabled',
    name: '侧边栏 Office 文档实时预览',
    shortName: 'Office 预览',
    icon: '📄',
    category: '文档文件',
    desc: '零依赖直接在侧边栏渲染 Word (.docx) / Excel (.xlsx) / PPT (.pptx) / CSV，文件改动自动刷新',
    defaultEnabled: true,
    conflictRisk: 'medium',
  },
  {
    id: 'revealFile',
    settingKey: 'revealEnabled',
    name: '文件右键定位 (打开文件夹 / 终端)',
    shortName: '右键定位',
    icon: '📂',
    category: '文档文件',
    desc: '右键对话中生成的文件链接、Artifact 或代码路径，直接打开所在文件夹、复制路径或在终端打开',
    defaultEnabled: true,
    conflictRisk: 'high',
  },
  {
    id: 'noTunProxy',
    settingKey: 'noTunModuleEnabled',
    name: '免 TUN 代理兜底助手 (旧版/异常备用)',
    shortName: '免 TUN 代理',
    icon: '🌐',
    category: '网络系统',
    desc: 'Antigravity 2.39+ 已原生支持系统代理，默认关闭作兜底备用；系统代理异常时可按需开启生成免 TUN 入口',
    defaultEnabled: false,
    conflictRisk: 'high',
  },
  {
    id: 'autoUpdate',
    settingKey: 'autoCheckUpdate',
    name: 'GitHub Release 自动检查更新',
    shortName: '自动更新',
    icon: '🔄',
    category: '网络系统',
    desc: '启动与定时检查 GitHub Releases 稳定新版，支持 SHA-256 校验一键热更新（保留个人配置）',
    defaultEnabled: true,
    conflictRisk: 'low',
  },
  {
    id: 'extSubagent',
    settingKey: 'extSubagentEnabled',
    name: '多后端外部子代理编排 (DSH / Codex / OpenAI API)',
    shortName: '外部子代理',
    icon: '🤖',
    category: '效率工具',
    desc: '在会话内嵌控制面板与硬开关，支持调度 DeepSeek Harness (dsh) / Codex CLI / OpenAI 兼容 API 三种引擎作为外部 Subagent 节省主模型额度（默认关闭）',
    defaultEnabled: false,
    conflictRisk: 'low',
  },
  {
    id: 'imBridge',
    settingKey: 'imBridgeEnabled',
    name: '飞书 / 企业微信智能机器人远程桥接',
    shortName: '远程桥接',
    icon: '📱',
    category: '网络系统',
    desc: '免公网 IP 长连接打通飞书与企业微信智能机器人，支持手机发指令、审批放行、查状态/截屏及任务完成/卡审批推送（默认关闭）',
    defaultEnabled: false,
    conflictRisk: 'low',
  },
];

export const MODULE_PROFILES = [
  {
    id: 'full',
    name: '✨ 全能满血版',
    desc: '开启全部常用核心模块（不含进阶与兜底模块）',
    patch: {
      appearanceEnabled: true,
      autoChinese: true,
      geminiModelPicker: true,
      showLiveThoughtChain: true,
      contextCompactEnabled: true,
      showSidebarDock: true,
      showSidebarMonitor: true,
      showContextCapsule: true,
      officePreviewEnabled: true,
      revealEnabled: true,
      noTunModuleEnabled: false,
      autoCheckUpdate: true,
    },
  },
  {
    id: 'efficiency',
    name: '⚡ 纯效率模式 (不含美化)',
    desc: '关闭美化与壁纸，完美兼容其他美化/主题插件',
    patch: {
      appearanceEnabled: false,
      autoChinese: true,
      geminiModelPicker: true,
      showLiveThoughtChain: true,
      contextCompactEnabled: true,
      showSidebarDock: true,
      showSidebarMonitor: true,
      showContextCapsule: true,
      officePreviewEnabled: true,
      revealEnabled: true,
      noTunModuleEnabled: false,
      autoCheckUpdate: true,
    },
  },
  {
    id: 'visual',
    name: '🎨 纯美学轻享版',
    desc: '只保留液态玻璃壁纸美化、自动汉化与星尘滑条',
    patch: {
      appearanceEnabled: true,
      autoChinese: true,
      geminiModelPicker: true,
      showLiveThoughtChain: false,
      contextCompactEnabled: false,
      showSidebarDock: false,
      showSidebarMonitor: false,
      showContextCapsule: true,
      officePreviewEnabled: false,
      revealEnabled: false,
      noTunModuleEnabled: false,
      autoCheckUpdate: true,
    },
  },
];

export const DEFAULT_SETTINGS = {
  // Modular Onboarding Wizard state
  onboardingCompleted: false,
  onboardingVersion: 0,
  lastSeenOfficialVersion: '',
  // Module 1: Gemini-style model & effort picker
  geminiModelPicker: true,
  // Module 2: Auto Chinese localization & Plugin own UI language
  autoChinese: true,
  uiLanguage: 'auto', // 'auto' | 'zh-CN' | 'en'
  // Module 3: Context & token telemetry footer pill + Sidebar Monitor + Auto Compact
  showContextCapsule: true,
  showQuotaInFooter: true,
  compactCapsule: 'auto', // 'auto' | 'compact' | 'full'
  showSidebarMonitor: true,
  showSidebarDock: true,
  sidebarDockCollapsed: false,
  contextCompactEnabled: true,
  autoCompactEnabled: false,
  autoCompactThreshold: 80, // 40..95 (%)
  // Module 4: Right-click reveal file in folder
  revealEnabled: true,
  revealDetectCodePaths: true,
  revealUseNativeMenu: true,
  revealShowOpenFile: true,
  revealShowCopyActions: true,
  revealShowTerminal: true,
  // Module 5: Humanized Appearance, Liquid Glass & Wallpaper Engine
  appearanceEnabled: true,
  themeMode: 'dark', // 'auto' | 'light' | 'dark'
  themeSkin: 'default', // 'default' | 'cyberpunk' | 'organic-biophilic'
  themeFont: 'auto', // 'auto' | 'native' | 'cyberpunk' | 'organic-biophilic' | 'wenkai' | 'editorial' | 'mono' | 'custom'
  customFontFamily: '',
  glassStyle: 'liquid', // 'liquid' | 'frosted' | 'solid'
  glassStrength: 0.78, // 0.2 .. 1.0
  readingSurface: true,
  activePreset: 'liquid-dark',
  wallpaperId: 'deep-ocean-glass',
  wallpaperOpacity: 0.95,
  wallpaperBlur: 0,
  wallpaperScrim: 0.36,
  wallpaperGlass: true,
  wallpaperFit: 'cover', // 'cover' | 'contain'
  wallpaperPosition: 'center', // 'center' | 'top' | 'bottom'
  wallpaperBrightness: 0.96,
  wallpaperSaturation: 1.12,
  // Module 8: Built-in GitHub Release Auto-Updater
  autoCheckUpdate: true,
  // Module 9: No-TUN Proxy Bridge (Antigravity 2.39+ supports system proxy natively; fallback default OFF)
  noTunModuleEnabled: false,
  noTunEnabled: false,
  noTunSource: 'auto', // 'auto' | 'manual'
  noTunProxyUrl: '',
  noTunNoProxy: 'localhost,127.0.0.1,::1,10.0.0.0/8,172.16.0.0/12,192.168.0.0/16,.local',
  noTunSyncShortcuts: true,
  noTunStartMenuShortcut: false,
  noTunSyncUserEnv: false,
  noTunShortcutBootstrapped: false,
  noTunNoticeDismissed: false,
  // Module 10: In-Pane Office Document Preview (Word / Excel / PowerPoint / CSV)
  officePreviewEnabled: true,
  // Module 11: Live Chain-of-Thought & Step Activity Ticker
  showLiveThoughtChain: true,
  // Module 13: Multi-Backend External Subagent Orchestrator (DSH / Codex CLI / OpenAI API)
  extSubagentEnabled: false,
  extSubagentGlobalEnabled: false,
  extSubagentBackend: 'deepseek-harness', // 'deepseek-harness' | 'codex-cli' | 'openai-api'
  extSubagentDshPath: '',
  extSubagentCodexPath: '',
  extSubagentApiConnections: [],
  extSubagentAuthMode: 'desktop-models', // 'desktop-models' | 'auto' | 'deepseek-account' | 'deepseek-official'
  extSubagentProvider: '', // '' = auto-pick Desktop 0x free model
  extSubagentModel: '',
  extSubagentRoutingPolicy: 'orchestrator-free', // 'user-locked' | 'orchestrator-free' | 'orchestrator-any'
  extSubagentAllowedModels: [],
  extSubagentRolePresets: [
    { id: 'research', name: '代码调研员', icon: '🔍', permissionMode: 'read-only', modelKey: '', prompt: '', builtin: true },
    { id: 'coder', name: '编码实现员', icon: '🛠️', permissionMode: 'workspace-write', modelKey: '', prompt: '', builtin: true },
    { id: 'debugger', name: '排错架构师', icon: '🧠', permissionMode: 'read-only', modelKey: '', prompt: '', builtin: true },
    { id: 'tester', name: '单测审查员', icon: '🧪', permissionMode: 'workspace-write', modelKey: '', prompt: '', builtin: true },
    { id: 'image', name: '生图设计员', icon: '🎨', permissionMode: 'workspace-write', modelKey: '', prompt: '专注于图片生成与视觉素材处理：生成或编辑图片后，务必使用命令将成图 PNG/JPG 复制或保存到任务指定的工作区目标路径，并在摘要中列出最终图片路径与尺寸。', builtin: true },
  ],
  extSubagentPermissionMode: 'read-only', // 'read-only' | 'workspace-write' | 'danger-full-access'
  extSubagentOrchestrationMode: 'balanced', // 'balanced' | 'aggressive' | 'manual'
  extSubagentAutoReuseSession: true,
  extSubagentImageChannelMode: 'default', // 'default' | 'dsh-image' | 'gemini-web'
  extSubagentLockImageRole: false,
  extSubagentCustomDirective: '',
  extSubagentTimeoutSec: 360,
  extSubagentMaxConcurrent: 2,
  extSubagentCooldownSec: 2,
  extSubagentShowDrawer: true,
  // Module 14: Zero-Dependency IM Remote Bridge (Feishu WS + WeCom Smart Robot WS + Group Webhook)
  imBridgeEnabled: false,
  imFeishuEnabled: false,
  imFeishuAppId: '',
  imFeishuDomain: 'feishu', // 'feishu' | 'lark'
  imWecomEnabled: false,
  imWecomBotId: '',
  imWecomWsUrl: 'wss://openws.work.weixin.qq.com',
  imWebhookEnabled: false,
  imNotifyOnDone: true,
  imNotifyOnApproval: true,
  // History
  recentReveals: [],
};

export const FONT_PRESETS = [
  {
    id: 'auto',
    name: '跟随主题',
    icon: '✨',
    desc: '自动匹配当前氛围预设专属字体（赛博→Orbitron/黄油 · 森屿→Garamond/文楷）',
  },
  {
    id: 'native',
    name: '原生默认',
    icon: '🔤',
    desc: '保留 Antigravity 原生 Google Sans Flex + Google Sans Code',
  },
  {
    id: 'cyberpunk',
    name: '赛博机甲',
    icon: '⚡',
    desc: 'Orbitron / 站酷黄油标题 + Chakra Petch / 思源黑体正文 + Share Tech Mono 代码',
  },
  {
    id: 'organic-biophilic',
    name: '森屿人文',
    icon: '🌿',
    desc: 'Cormorant Garamond + 思源宋体标题 + Nunito / 霞鹜文楷正文',
  },
  {
    id: 'wenkai',
    name: '霞鹜文楷',
    icon: '✒️',
    desc: 'Nunito + LXGW WenKai GB Screen 温润清朗屏幕楷体',
  },
  {
    id: 'editorial',
    name: '书卷衬线',
    icon: '📖',
    desc: 'Cormorant Garamond + 思源宋体 (Noto Serif SC) 纸感排版',
  },
  {
    id: 'mono',
    name: '极客等宽',
    icon: '💻',
    desc: 'JetBrains Mono + 等宽代码终端排版风格',
  },
  {
    id: 'custom',
    name: '自定义字体',
    icon: '✍️',
    desc: '手动指定本机已安装的任意中英文字体名称',
  },
];

export const VALID_THEME_FONTS = FONT_PRESETS.map(f => f.id);

export function sanitizeCustomFontFamily(raw) {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\r\n\t;{}<>\\/*`]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
}

export function resolveEffectiveFontKey(settings) {
  const tf = settings?.themeFont || 'auto';
  if (tf !== 'auto') return VALID_THEME_FONTS.includes(tf) ? tf : 'native';
  const skin = settings?.themeSkin || 'default';
  if (skin === 'cyberpunk') return 'cyberpunk';
  if (skin === 'organic-biophilic') return 'organic-biophilic';
  return 'native';
}

export const PRESETS = [
  {
    id: 'liquid-dark',
    name: '深海液态 · 暗夜',
    desc: '深海流光 + 暗夜液态玻璃，沉静高级',
    icon: '🌌',
    patch: {
      themeMode: 'dark',
      themeSkin: 'default',
      glassStyle: 'liquid',
      glassStrength: 0.84,
      readingSurface: true,
      wallpaperId: 'deep-ocean-glass',
      wallpaperOpacity: 0.95,
      wallpaperBlur: 0,
      wallpaperScrim: 0.36,
      wallpaperGlass: true,
      wallpaperPosition: 'center',
      wallpaperBrightness: 0.96,
      wallpaperSaturation: 1.12,
    },
  },
  {
    id: 'liquid-light',
    name: '液态琉璃 · 浅色',
    desc: '苹果风浅色液态棱镜，明亮通透',
    icon: '💧',
    patch: {
      themeMode: 'light',
      themeSkin: 'default',
      glassStyle: 'liquid',
      glassStrength: 0.84,
      readingSurface: true,
      wallpaperId: 'liquid-prism-light',
      wallpaperOpacity: 0.96,
      wallpaperBlur: 0,
      wallpaperScrim: 0.22,
      wallpaperGlass: true,
      wallpaperPosition: 'center',
      wallpaperBrightness: 1.02,
      wallpaperSaturation: 1.12,
    },
  },
  {
    id: 'gemini-starlight',
    name: 'Gemini 星云 · 深空',
    desc: '蓝紫星云极光，与星尘滑条浑然一体',
    icon: '✦',
    patch: {
      themeMode: 'dark',
      themeSkin: 'default',
      glassStyle: 'liquid',
      glassStrength: 0.82,
      readingSurface: true,
      wallpaperId: 'gemini-aurora',
      wallpaperOpacity: 0.96,
      wallpaperBlur: 0,
      wallpaperScrim: 0.38,
      wallpaperGlass: true,
      wallpaperPosition: 'center',
      wallpaperBrightness: 0.98,
      wallpaperSaturation: 1.12,
    },
  },
  {
    id: 'cyberpunk-night',
    name: '赛博霓虹 · 夜城',
    desc: '霓虹品红与电光青描边、微扫描线与极客终端质感',
    icon: '⚡',
    patch: {
      themeMode: 'dark',
      themeSkin: 'cyberpunk',
      glassStyle: 'liquid',
      glassStrength: 0.76,
      readingSurface: true,
      wallpaperId: 'cyberpunk-neon-city',
      wallpaperOpacity: 0.96,
      wallpaperBlur: 0,
      wallpaperScrim: 0.34,
      wallpaperGlass: true,
      wallpaperPosition: 'center',
      wallpaperBrightness: 0.96,
      wallpaperSaturation: 1.16,
    },
  },
  {
    id: 'organic-biophilic',
    name: '森屿自然 · 浅色',
    desc: '暖米亚麻、鼠尾草绿与柔润大圆角，宁静护眼呼吸感',
    icon: '🌿',
    patch: {
      themeMode: 'light',
      themeSkin: 'organic-biophilic',
      glassStyle: 'frosted',
      glassStrength: 0.72,
      readingSurface: true,
      wallpaperId: 'organic-biophilic-grove',
      wallpaperOpacity: 0.98,
      wallpaperBlur: 0,
      wallpaperScrim: 0.14,
      wallpaperGlass: true,
      wallpaperPosition: 'center',
      wallpaperBrightness: 1.0,
      wallpaperSaturation: 1.04,
    },
  },
  {
    id: 'clean-native',
    name: '纯净原生',
    desc: '关闭壁纸与玻璃，保留监控台/模型/汉化',
    icon: '📄',
    patch: {
      themeMode: 'auto',
      themeSkin: 'default',
      glassStyle: 'solid',
      wallpaperId: 'none',
      wallpaperGlass: false,
      readingSurface: false,
    },
  },
];

const MAX_HISTORY = 25;

export function getConfigDir() {
  return join(homedir(), '.gemini', 'config', 'agy-beautify');
}

export function getSettingsFilePath() {
  return join(getConfigDir(), 'settings.json');
}

export function getCustomWallpapersDir() {
  return join(getConfigDir(), 'wallpapers');
}

const MIME_BY_EXT = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
};

const SVG_LIQUID_PRISM_LIGHT = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1920 1080">
  <defs>
    <linearGradient id="base" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#EBF3FF"/>
      <stop offset="48%" stop-color="#F4EEFF"/>
      <stop offset="100%" stop-color="#E4F7FB"/>
    </linearGradient>
    <radialGradient id="b1" cx="18%" cy="22%" r="48%">
      <stop offset="0%" stop-color="#60A5FA" stop-opacity="0.62"/>
      <stop offset="60%" stop-color="#818CF8" stop-opacity="0.22"/>
      <stop offset="100%" stop-color="#EBF3FF" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="b2" cx="82%" cy="28%" r="46%">
      <stop offset="0%" stop-color="#C084FC" stop-opacity="0.52"/>
      <stop offset="55%" stop-color="#F472B6" stop-opacity="0.24"/>
      <stop offset="100%" stop-color="#F4EEFF" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="b3" cx="54%" cy="82%" r="52%">
      <stop offset="0%" stop-color="#22D3EE" stop-opacity="0.52"/>
      <stop offset="58%" stop-color="#38BDF8" stop-opacity="0.22"/>
      <stop offset="100%" stop-color="#E4F7FB" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="ribbon" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#FFFFFF" stop-opacity="0.68"/>
      <stop offset="50%" stop-color="#BAE6FD" stop-opacity="0.34"/>
      <stop offset="100%" stop-color="#DDD6FE" stop-opacity="0.48"/>
    </linearGradient>
  </defs>
  <rect width="1920" height="1080" fill="url(#base)"/>
  <rect width="1920" height="1080" fill="url(#b1)"/>
  <rect width="1920" height="1080" fill="url(#b2)"/>
  <rect width="1920" height="1080" fill="url(#b3)"/>
  <path d="M-120,760 C280,520 560,920 1020,620 C1420,360 1660,520 2040,260 L2040,560 C1660,820 1400,640 990,890 C540,1160 260,780 -120,980 Z" fill="url(#ribbon)"/>
  <circle cx="1440" cy="760" r="240" fill="#FFFFFF" fill-opacity="0.22"/>
  <circle cx="420" cy="280" r="190" fill="#FFFFFF" fill-opacity="0.26"/>
</svg>`;

const SVG_SAKURA_MIST_LIGHT = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1920 1080">
  <defs>
    <linearGradient id="sky" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#FFF5F7"/>
      <stop offset="50%" stop-color="#FEF3E8"/>
      <stop offset="100%" stop-color="#EEF6FF"/>
    </linearGradient>
    <radialGradient id="s1" cx="24%" cy="32%" r="52%">
      <stop offset="0%" stop-color="#FDA4AF" stop-opacity="0.52"/>
      <stop offset="100%" stop-color="#FFF5F7" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="s2" cx="76%" cy="24%" r="48%">
      <stop offset="0%" stop-color="#FDBA74" stop-opacity="0.44"/>
      <stop offset="100%" stop-color="#FEF3E8" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="s3" cx="68%" cy="80%" r="54%">
      <stop offset="0%" stop-color="#93C5FD" stop-opacity="0.48"/>
      <stop offset="100%" stop-color="#EEF6FF" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="1920" height="1080" fill="url(#sky)"/>
  <rect width="1920" height="1080" fill="url(#s1)"/>
  <rect width="1920" height="1080" fill="url(#s2)"/>
  <rect width="1920" height="1080" fill="url(#s3)"/>
  <ellipse cx="960" cy="640" rx="760" ry="180" fill="#FFFFFF" fill-opacity="0.34"/>
</svg>`;

const SVG_DEEP_OCEAN_GLASS = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1920 1080">
  <defs>
    <linearGradient id="sea" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#030712"/>
      <stop offset="48%" stop-color="#0A192F"/>
      <stop offset="100%" stop-color="#0C142B"/>
    </linearGradient>
    <radialGradient id="w1" cx="22%" cy="28%" r="52%">
      <stop offset="0%" stop-color="#0EA5E9" stop-opacity="0.52"/>
      <stop offset="55%" stop-color="#2563EB" stop-opacity="0.2"/>
      <stop offset="100%" stop-color="#030712" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="w2" cx="78%" cy="68%" r="54%">
      <stop offset="0%" stop-color="#14B8A6" stop-opacity="0.44"/>
      <stop offset="55%" stop-color="#6366F1" stop-opacity="0.24"/>
      <stop offset="100%" stop-color="#030712" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="wave" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#38BDF8" stop-opacity="0.16"/>
      <stop offset="50%" stop-color="#A78BFA" stop-opacity="0.24"/>
      <stop offset="100%" stop-color="#2DD4BF" stop-opacity="0.18"/>
    </linearGradient>
  </defs>
  <rect width="1920" height="1080" fill="url(#sea)"/>
  <rect width="1920" height="1080" fill="url(#w1)"/>
  <rect width="1920" height="1080" fill="url(#w2)"/>
  <path d="M-80,680 Q460,440 960,640 T2000,560 L2000,820 Q1460,960 960,790 T-80,860 Z" fill="url(#wave)"/>
  <path d="M-80,340 Q520,160 1060,360 T2000,260 L2000,420 Q1480,540 1020,450 T-80,460 Z" fill="#FFFFFF" fill-opacity="0.04"/>
</svg>`;

const SVG_GEMINI_AURORA = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1920 1080">
  <defs>
    <linearGradient id="sky" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#060B1E"/>
      <stop offset="45%" stop-color="#0F173A"/>
      <stop offset="100%" stop-color="#1E103C"/>
    </linearGradient>
    <radialGradient id="g1" cx="25%" cy="30%" r="55%">
      <stop offset="0%" stop-color="#3B82F6" stop-opacity="0.58"/>
      <stop offset="55%" stop-color="#6366F1" stop-opacity="0.24"/>
      <stop offset="100%" stop-color="#060B1E" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="g2" cx="78%" cy="68%" r="52%">
      <stop offset="0%" stop-color="#A855F7" stop-opacity="0.54"/>
      <stop offset="50%" stop-color="#06B6D4" stop-opacity="0.26"/>
      <stop offset="100%" stop-color="#060B1E" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="g3" cx="62%" cy="22%" r="36%">
      <stop offset="0%" stop-color="#38BDF8" stop-opacity="0.42"/>
      <stop offset="100%" stop-color="#060B1E" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="1920" height="1080" fill="url(#sky)"/>
  <rect width="1920" height="1080" fill="url(#g1)"/>
  <rect width="1920" height="1080" fill="url(#g2)"/>
  <rect width="1920" height="1080" fill="url(#g3)"/>
  <g fill="#E0F2FE" opacity="0.72">
    <circle cx="240" cy="180" r="2.2"/><circle cx="480" cy="120" r="1.5"/><circle cx="710" cy="290" r="2"/>
    <circle cx="960" cy="140" r="2.5"/><circle cx="1220" cy="210" r="1.8"/><circle cx="1490" cy="150" r="2.3"/>
    <circle cx="1690" cy="340" r="1.7"/><circle cx="320" cy="640" r="1.6"/><circle cx="620" cy="820" r="2.1"/>
    <circle cx="1090" cy="760" r="1.7"/><circle cx="1420" cy="880" r="2.4"/><circle cx="1760" cy="710" r="1.9"/>
  </g>
  <path d="M960 440C972 505 1015 548 1080 560C1015 572 972 615 960 680C948 615 905 572 840 560C905 548 948 505 960 440Z" fill="#BAE6FD" opacity="0.24"/>
</svg>`;

const SVG_MIDNIGHT_GRID = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1920 1080">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#090D16"/>
      <stop offset="100%" stop-color="#111827"/>
    </linearGradient>
    <pattern id="grid" width="64" height="64" patternUnits="userSpaceOnUse">
      <path d="M 64 0 L 0 0 0 64" fill="none" stroke="#38BDF8" stroke-opacity="0.12" stroke-width="1"/>
    </pattern>
    <radialGradient id="glow" cx="50%" cy="40%" r="60%">
      <stop offset="0%" stop-color="#2563EB" stop-opacity="0.28"/>
      <stop offset="100%" stop-color="#090D16" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="1920" height="1080" fill="url(#bg)"/>
  <rect width="1920" height="1080" fill="url(#grid)"/>
  <rect width="1920" height="1080" fill="url(#glow)"/>
</svg>`;

const SVG_CYBERPUNK_NEON_CITY = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1920 1080">
  <defs>
    <linearGradient id="cpSky" x1="0" y1="0" x2="0.8" y2="1">
      <stop offset="0%" stop-color="#04040A"/>
      <stop offset="48%" stop-color="#0D061D"/>
      <stop offset="82%" stop-color="#081224"/>
      <stop offset="100%" stop-color="#05060C"/>
    </linearGradient>
    <radialGradient id="cpMag" cx="22%" cy="24%" r="52%">
      <stop offset="0%" stop-color="#E879F9" stop-opacity="0.34"/>
      <stop offset="46%" stop-color="#C026D3" stop-opacity="0.15"/>
      <stop offset="100%" stop-color="#04040A" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="cpCyan" cx="80%" cy="34%" r="50%">
      <stop offset="0%" stop-color="#00F5FF" stop-opacity="0.30"/>
      <stop offset="50%" stop-color="#0891B2" stop-opacity="0.12"/>
      <stop offset="100%" stop-color="#04040A" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="cpGold" cx="52%" cy="74%" r="42%">
      <stop offset="0%" stop-color="#FACC15" stop-opacity="0.16"/>
      <stop offset="100%" stop-color="#04040A" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="cpHorizon" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#FF00FF" stop-opacity="0.08"/>
      <stop offset="35%" stop-color="#D946EF" stop-opacity="0.48"/>
      <stop offset="68%" stop-color="#00F5FF" stop-opacity="0.52"/>
      <stop offset="100%" stop-color="#FACC15" stop-opacity="0.18"/>
    </linearGradient>
    <pattern id="cpGrid" width="80" height="44" patternUnits="userSpaceOnUse">
      <path d="M 80 0 L 0 0 0 44" fill="none" stroke="#00F5FF" stroke-opacity="0.13" stroke-width="1"/>
    </pattern>
  </defs>
  <rect width="1920" height="1080" fill="url(#cpSky)"/>
  <rect width="1920" height="1080" fill="url(#cpMag)"/>
  <rect width="1920" height="1080" fill="url(#cpCyan)"/>
  <rect width="1920" height="1080" fill="url(#cpGold)"/>
  <!-- Cyber Horizon Perspective Floor -->
  <rect x="0" y="710" width="1920" height="370" fill="url(#cpGrid)" opacity="0.85"/>
  <g stroke="#D946EF" stroke-opacity="0.18" stroke-width="1.2">
    <line x1="960" y1="710" x2="80" y2="1080"/>
    <line x1="960" y1="710" x2="420" y2="1080"/>
    <line x1="960" y1="710" x2="720" y2="1080"/>
    <line x1="960" y1="710" x2="1200" y2="1080"/>
    <line x1="960" y1="710" x2="1500" y2="1080"/>
    <line x1="960" y1="710" x2="1840" y2="1080"/>
  </g>
  <!-- Distant Geometric Night City Skyline -->
  <g fill="#070914" opacity="0.88">
    <rect x="60" y="540" width="110" height="175"/>
    <rect x="195" y="470" width="90" height="245"/>
    <rect x="310" y="575" width="130" height="140"/>
    <rect x="470" y="420" width="105" height="295"/>
    <rect x="615" y="515" width="85" height="200"/>
    <rect x="1220" y="490" width="110" height="225"/>
    <rect x="1360" y="395" width="118" height="320"/>
    <rect x="1505" y="520" width="92" height="195"/>
    <rect x="1635" y="455" width="115" height="260"/>
    <rect x="1775" y="555" width="95" height="160"/>
  </g>
  <!-- Subtle Neon Rim Accents on Towers -->
  <g opacity="0.58">
    <rect x="195" y="470" width="90" height="3" fill="#00F5FF"/>
    <rect x="470" y="420" width="105" height="3" fill="#E879F9"/>
    <rect x="520" y="445" width="24" height="4" fill="#FACC15"/>
    <rect x="1360" y="395" width="118" height="3" fill="#00F5FF"/>
    <rect x="1395" y="425" width="46" height="4" fill="#E879F9"/>
    <rect x="1635" y="455" width="115" height="3" fill="#FACC15"/>
    <rect x="220" y="510" width="18" height="3" fill="#22C55E"/>
    <rect x="1245" y="530" width="30" height="3" fill="#00F5FF"/>
  </g>
  <rect x="0" y="709" width="1920" height="2.5" fill="url(#cpHorizon)"/>
</svg>`;

const SVG_ORGANIC_BIOPHILIC_GROVE = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1920 1080">
  <defs>
    <linearGradient id="bioBase" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#F7F4EC"/>
      <stop offset="52%" stop-color="#F5F1E8"/>
      <stop offset="100%" stop-color="#ECE5D5"/>
    </linearGradient>
    <radialGradient id="bioLeaf" cx="18%" cy="22%" r="48%">
      <stop offset="0%" stop-color="#D4E4C1" stop-opacity="0.72"/>
      <stop offset="62%" stop-color="#8FBC8F" stop-opacity="0.22"/>
      <stop offset="100%" stop-color="#F5F1E8" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="bioMoss" cx="84%" cy="24%" r="46%">
      <stop offset="0%" stop-color="#8FBC8F" stop-opacity="0.34"/>
      <stop offset="58%" stop-color="#D4E4C1" stop-opacity="0.26"/>
      <stop offset="100%" stop-color="#F5F1E8" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="bioSand" cx="62%" cy="84%" r="54%">
      <stop offset="0%" stop-color="#C8B89E" stop-opacity="0.42"/>
      <stop offset="60%" stop-color="#E8E0D0" stop-opacity="0.30"/>
      <stop offset="100%" stop-color="#F5F1E8" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="1920" height="1080" fill="url(#bioBase)"/>
  <rect width="1920" height="1080" fill="url(#bioLeaf)"/>
  <rect width="1920" height="1080" fill="url(#bioMoss)"/>
  <rect width="1920" height="1080" fill="url(#bioSand)"/>
  <!-- Flowing Organic Hills -->
  <path d="M-120,760 C280,580 580,820 1040,660 C1420,530 1680,620 2040,490 L2040,1140 L-120,1140 Z" fill="#E8E0D0" fill-opacity="0.58"/>
  <path d="M-120,860 C340,720 720,930 1180,790 C1520,690 1760,760 2040,670 L2040,1140 L-120,1140 Z" fill="#D4E4C1" fill-opacity="0.46"/>
  <!-- Soft Botanical Leaf & Pebble Accents -->
  <path d="M1610,130 C1740,110 1835,195 1820,310 C1695,335 1600,255 1610,130 Z" fill="#8FBC8F" fill-opacity="0.20"/>
  <path d="M1620,140 C1705,205 1760,255 1812,302" stroke="#5D6B4D" stroke-opacity="0.18" stroke-width="3" fill="none" stroke-linecap="round"/>
  <path d="M110,720 C220,690 315,765 295,880 C180,905 95,830 110,720 Z" fill="#5D6B4D" fill-opacity="0.11"/>
  <circle cx="380" cy="210" r="145" fill="#FFFFFF" fill-opacity="0.28"/>
</svg>`;

const BUILTIN_WALLPAPERS_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', 'assets', 'wallpapers');

function toDataUri(buf, mime) {
  return `data:${mime};base64,${buf.toString('base64')}`;
}

export function listWallpapers(customDir = getCustomWallpapersDir()) {
  const cyberpunkJpgPath = join(BUILTIN_WALLPAPERS_DIR, 'cyberpunk-neon-city.jpg');
  const cyberpunkEntry = existsSync(cyberpunkJpgPath)
    ? {
        id: 'cyberpunk-neon-city',
        name: '赛博夜城 · 深色',
        tone: 'dark',
        builtin: true,
        kind: 'file',
        filePath: cyberpunkJpgPath,
        mime: 'image/jpeg',
      }
    : {
        id: 'cyberpunk-neon-city',
        name: '赛博夜城 · 深色',
        tone: 'dark',
        builtin: true,
        kind: 'svg',
        dataUri: toDataUri(Buffer.from(SVG_CYBERPUNK_NEON_CITY, 'utf8'), 'image/svg+xml'),
      };
  const list = [
    { id: 'none', name: '纯净无壁纸', tone: 'both', builtin: true, kind: 'none' },
    {
      id: 'deep-ocean-glass',
      name: '深海流光 · 深色',
      tone: 'dark',
      builtin: true,
      kind: 'svg',
      dataUri: toDataUri(Buffer.from(SVG_DEEP_OCEAN_GLASS, 'utf8'), 'image/svg+xml'),
    },
    {
      id: 'liquid-prism-light',
      name: '液态棱镜 · 浅色',
      tone: 'light',
      builtin: true,
      kind: 'svg',
      dataUri: toDataUri(Buffer.from(SVG_LIQUID_PRISM_LIGHT, 'utf8'), 'image/svg+xml'),
    },
    {
      id: 'sakura-mist-light',
      name: '晨曦云霞 · 浅色',
      tone: 'light',
      builtin: true,
      kind: 'svg',
      dataUri: toDataUri(Buffer.from(SVG_SAKURA_MIST_LIGHT, 'utf8'), 'image/svg+xml'),
    },
    {
      id: 'gemini-aurora',
      name: 'Gemini 星云 · 深色',
      tone: 'dark',
      builtin: true,
      kind: 'svg',
      dataUri: toDataUri(Buffer.from(SVG_GEMINI_AURORA, 'utf8'), 'image/svg+xml'),
    },
    {
      id: 'midnight-grid',
      name: '午夜极客 · 深色',
      tone: 'dark',
      builtin: true,
      kind: 'svg',
      dataUri: toDataUri(Buffer.from(SVG_MIDNIGHT_GRID, 'utf8'), 'image/svg+xml'),
    },
    cyberpunkEntry,
    {
      id: 'organic-biophilic-grove',
      name: '森屿暖林 · 浅色',
      tone: 'light',
      builtin: true,
      kind: 'svg',
      dataUri: toDataUri(Buffer.from(SVG_ORGANIC_BIOPHILIC_GROVE, 'utf8'), 'image/svg+xml'),
    },
  ];
  if (existsSync(customDir)) {
    for (const file of readdirSync(customDir).sort()) {
      const ext = extname(file).toLowerCase();
      const mime = MIME_BY_EXT[ext];
      if (!mime) continue;
      list.push({
        id: `custom:${file}`,
        name: file.replace(/\.[^.]+$/, ''),
        tone: 'custom',
        builtin: false,
        kind: 'file',
        filePath: join(customDir, file),
        mime,
      });
    }
  }
  return list;
}

const _dataUriCache = new Map();

export function resolveWallpaperDataUri(wallpaperId, customDir = getCustomWallpapersDir()) {
  if (!wallpaperId || wallpaperId === 'none') return '';
  const all = listWallpapers(customDir);
  const found = all.find(w => w.id === wallpaperId);
  if (!found) return '';
  if (found.kind === 'svg') return found.dataUri;
  if (found.kind === 'file' && found.filePath && existsSync(found.filePath)) {
    const cached = _dataUriCache.get(found.filePath);
    if (cached) return cached;
    const uri = toDataUri(readFileSync(found.filePath), found.mime || 'image/jpeg');
    _dataUriCache.set(found.filePath, uri);
    return uri;
  }
  return '';
}

export function saveCustomWallpaper(filename, base64Data, customDir = getCustomWallpapersDir()) {
  const safeBase = String(filename || 'wallpaper.jpg')
    .replace(/[^a-zA-Z0-9\u4e00-\u9fa5._-]+/g, '_')
    .slice(0, 64);
  const ext = extname(safeBase).toLowerCase();
  if (!MIME_BY_EXT[ext]) throw new Error('仅支持 jpg / png / webp / gif / svg 图片格式');
  const raw = String(base64Data || '').replace(/^data:[^;]+;base64,/, '');
  const buf = Buffer.from(raw, 'base64');
  if (buf.length === 0 || buf.length > 18 * 1024 * 1024) {
    throw new Error('壁纸图片无效或超过 18 MB 大小限制');
  }
  mkdirSync(customDir, { recursive: true });
  const target = join(customDir, safeBase);
  writeFileSync(target, buf);
  _dataUriCache.delete(target);
  return `custom:${safeBase}`;
}

export function importWallpaperFromLocalPath(localPath, customDir = getCustomWallpapersDir(), home = homedir()) {
  let cleaned = String(localPath || '').trim().replace(/^["']|["']$/g, '');
  if (/^file:\//i.test(cleaned)) {
    let rest = cleaned.replace(/[?#].*$/, '').replace(/^file:\/\/(?:localhost)?/i, '').replace(/^file:/i, '');
    try { rest = decodeURIComponent(rest); } catch {}
    if (/^\/[A-Za-z]:/.test(rest)) rest = rest.slice(1);
    cleaned = rest;
  }
  if (cleaned === '~' || cleaned.startsWith('~/') || cleaned.startsWith('~\\')) {
    cleaned = join(home, cleaned.slice(2));
  }
  if (cleaned && !existsSync(cleaned) && /\\[\s()[\]']/.test(cleaned)) {
    const unescaped = cleaned.replace(/\\([\s()[\]'])/g, '$1');
    if (existsSync(unescaped)) cleaned = unescaped;
  }
  if (!cleaned || !existsSync(cleaned)) {
    throw new Error('找不到该图片文件，请检查路径');
  }
  const ext = extname(cleaned).toLowerCase();
  if (!MIME_BY_EXT[ext]) throw new Error('仅支持 jpg / png / webp / gif / svg 图片格式');
  const buf = readFileSync(cleaned);
  if (buf.length === 0 || buf.length > 18 * 1024 * 1024) {
    throw new Error('壁纸图片无效或超过 18 MB 大小限制');
  }
  const safeBase = basename(cleaned).replace(/[^a-zA-Z0-9\u4e00-\u9fa5._-]+/g, '_').slice(0, 64);
  mkdirSync(customDir, { recursive: true });
  const target = join(customDir, safeBase);
  writeFileSync(target, buf);
  _dataUriCache.delete(target);
  return `custom:${safeBase}`;
}

export function deleteCustomWallpaper(wallpaperId, customDir = getCustomWallpapersDir()) {
  if (!wallpaperId?.startsWith('custom:')) return false;
  const fname = wallpaperId.slice('custom:'.length);
  if (!fname || fname.includes('/') || fname.includes('\\') || fname.includes('..')) return false;
  const target = join(customDir, fname);
  if (existsSync(target)) {
    unlinkSync(target);
    _dataUriCache.delete(target);
    return true;
  }
  return false;
}

export function getPresetPatch(presetId) {
  const found = PRESETS.find(p => p.id === presetId);
  return found ? { ...found.patch, activePreset: found.id } : null;
}

function clamp(v, min, max, fallback) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

function oneOf(val, allowed, fallback) {
  return allowed.includes(val) ? val : fallback;
}

export function sanitizeSettings(raw) {
  const obj = raw && typeof raw === 'object' ? raw : {};
  const bool = (k, def) => (typeof obj[k] === 'boolean' ? obj[k] : def);
  const history = Array.isArray(obj.recentReveals)
    ? obj.recentReveals.filter(i => i && typeof i.path === 'string' && i.path).slice(0, MAX_HISTORY)
    : [];
  const legacyGlass = typeof obj.wallpaperGlass === 'boolean' ? obj.wallpaperGlass : DEFAULT_SETTINGS.wallpaperGlass;
  const glassStyle = oneOf(
    obj.glassStyle,
    ['liquid', 'frosted', 'solid'],
    legacyGlass ? DEFAULT_SETTINGS.glassStyle : 'solid',
  );
  // Gracefully migrate removed legacy presets / wallpapers
  const legacyLockImageRole = bool('extSubagentLockImageRole', DEFAULT_SETTINGS.extSubagentLockImageRole);
  const imageChannelMode = ['default', 'dsh-image', 'gemini-web'].includes(obj.extSubagentImageChannelMode)
    ? obj.extSubagentImageChannelMode
    : (legacyLockImageRole ? 'dsh-image' : 'default');
  let wpId = typeof obj.wallpaperId === 'string' ? obj.wallpaperId : DEFAULT_SETTINGS.wallpaperId;
  if (wpId === 'gta6' || wpId === 'pixel-art-gameboy') wpId = DEFAULT_SETTINGS.wallpaperId;
  let preset = typeof obj.activePreset === 'string' ? obj.activePreset : DEFAULT_SETTINGS.activePreset;
  if (preset === 'gta-neon' || preset === 'pixel-art-retro' || preset === 'focus-minimal') preset = DEFAULT_SETTINGS.activePreset;

  return {
    onboardingCompleted: bool('onboardingCompleted', DEFAULT_SETTINGS.onboardingCompleted),
    onboardingVersion: Math.max(0, Math.round(clamp(obj.onboardingVersion, 0, 999, DEFAULT_SETTINGS.onboardingVersion))),
    lastSeenOfficialVersion: typeof obj.lastSeenOfficialVersion === 'string' ? obj.lastSeenOfficialVersion.trim().slice(0, 40) : '',
    geminiModelPicker: bool('geminiModelPicker', DEFAULT_SETTINGS.geminiModelPicker),
    autoChinese: bool('autoChinese', DEFAULT_SETTINGS.autoChinese),
    uiLanguage: oneOf(obj.uiLanguage, ['auto', 'zh-CN', 'en'], DEFAULT_SETTINGS.uiLanguage),
    showContextCapsule: bool('showContextCapsule', DEFAULT_SETTINGS.showContextCapsule),
    showQuotaInFooter: bool('showQuotaInFooter', DEFAULT_SETTINGS.showQuotaInFooter),
    compactCapsule: oneOf(obj.compactCapsule, ['auto', 'compact', 'full'], DEFAULT_SETTINGS.compactCapsule),
    showSidebarMonitor: bool('showSidebarMonitor', DEFAULT_SETTINGS.showSidebarMonitor),
    showSidebarDock: bool('showSidebarDock', DEFAULT_SETTINGS.showSidebarDock),
    sidebarDockCollapsed: bool('sidebarDockCollapsed', DEFAULT_SETTINGS.sidebarDockCollapsed),
    contextCompactEnabled: bool('contextCompactEnabled', DEFAULT_SETTINGS.contextCompactEnabled),
    autoCompactEnabled: bool('autoCompactEnabled', DEFAULT_SETTINGS.autoCompactEnabled),
    autoCompactThreshold: Math.round(clamp(obj.autoCompactThreshold, 40, 95, DEFAULT_SETTINGS.autoCompactThreshold)),
    revealEnabled: bool('revealEnabled', DEFAULT_SETTINGS.revealEnabled),
    revealDetectCodePaths: bool('revealDetectCodePaths', DEFAULT_SETTINGS.revealDetectCodePaths),
    revealUseNativeMenu: bool('revealUseNativeMenu', DEFAULT_SETTINGS.revealUseNativeMenu),
    revealShowOpenFile: bool('revealShowOpenFile', DEFAULT_SETTINGS.revealShowOpenFile),
    revealShowCopyActions: bool('revealShowCopyActions', DEFAULT_SETTINGS.revealShowCopyActions),
    revealShowTerminal: bool('revealShowTerminal', DEFAULT_SETTINGS.revealShowTerminal),
    appearanceEnabled: bool('appearanceEnabled', DEFAULT_SETTINGS.appearanceEnabled),
    themeMode: oneOf(obj.themeMode, ['auto', 'light', 'dark'], DEFAULT_SETTINGS.themeMode),
    themeSkin: oneOf(obj.themeSkin, ['default', 'cyberpunk', 'organic-biophilic'], DEFAULT_SETTINGS.themeSkin),
    themeFont: oneOf(obj.themeFont, VALID_THEME_FONTS, DEFAULT_SETTINGS.themeFont),
    customFontFamily: sanitizeCustomFontFamily(obj.customFontFamily ?? DEFAULT_SETTINGS.customFontFamily),
    glassStyle,
    glassStrength: clamp(obj.glassStrength, 0.2, 1.0, DEFAULT_SETTINGS.glassStrength),
    readingSurface: bool('readingSurface', DEFAULT_SETTINGS.readingSurface),
    activePreset: preset,
    wallpaperId: wpId,
    wallpaperOpacity: clamp(obj.wallpaperOpacity, 0.1, 1.0, DEFAULT_SETTINGS.wallpaperOpacity),
    wallpaperBlur: clamp(obj.wallpaperBlur, 0, 24, DEFAULT_SETTINGS.wallpaperBlur),
    wallpaperScrim: clamp(obj.wallpaperScrim, 0, 0.92, DEFAULT_SETTINGS.wallpaperScrim),
    wallpaperGlass: glassStyle !== 'solid',
    wallpaperFit: oneOf(obj.wallpaperFit, ['cover', 'contain'], DEFAULT_SETTINGS.wallpaperFit),
    wallpaperPosition: oneOf(obj.wallpaperPosition, ['center', 'top', 'bottom'], DEFAULT_SETTINGS.wallpaperPosition),
    wallpaperBrightness: clamp(obj.wallpaperBrightness, 0.5, 1.35, DEFAULT_SETTINGS.wallpaperBrightness),
    wallpaperSaturation: clamp(obj.wallpaperSaturation, 0.6, 1.6, DEFAULT_SETTINGS.wallpaperSaturation),
    autoCheckUpdate: bool('autoCheckUpdate', DEFAULT_SETTINGS.autoCheckUpdate),
    noTunModuleEnabled: typeof obj.noTunModuleEnabled === 'boolean'
      ? obj.noTunModuleEnabled
      : (bool('noTunEnabled', DEFAULT_SETTINGS.noTunEnabled) ? true : DEFAULT_SETTINGS.noTunModuleEnabled),
    noTunEnabled: bool('noTunEnabled', DEFAULT_SETTINGS.noTunEnabled),
    noTunSource: oneOf(obj.noTunSource, ['auto', 'manual'], DEFAULT_SETTINGS.noTunSource),
    noTunProxyUrl: typeof obj.noTunProxyUrl === 'string' ? obj.noTunProxyUrl.trim().slice(0, 180) : DEFAULT_SETTINGS.noTunProxyUrl,
    noTunNoProxy: typeof obj.noTunNoProxy === 'string' && obj.noTunNoProxy.trim()
      ? obj.noTunNoProxy.trim().slice(0, 400)
      : DEFAULT_SETTINGS.noTunNoProxy,
    noTunSyncShortcuts: bool('noTunSyncShortcuts', DEFAULT_SETTINGS.noTunSyncShortcuts),
    noTunStartMenuShortcut: bool('noTunStartMenuShortcut', DEFAULT_SETTINGS.noTunStartMenuShortcut),
    noTunSyncUserEnv: bool('noTunSyncUserEnv', DEFAULT_SETTINGS.noTunSyncUserEnv),
    noTunShortcutBootstrapped: bool('noTunShortcutBootstrapped', DEFAULT_SETTINGS.noTunShortcutBootstrapped),
    noTunNoticeDismissed: bool('noTunNoticeDismissed', DEFAULT_SETTINGS.noTunNoticeDismissed),
    officePreviewEnabled: bool('officePreviewEnabled', DEFAULT_SETTINGS.officePreviewEnabled),
    showLiveThoughtChain: bool('showLiveThoughtChain', DEFAULT_SETTINGS.showLiveThoughtChain),
    extSubagentEnabled: bool('extSubagentEnabled', DEFAULT_SETTINGS.extSubagentEnabled),
    extSubagentGlobalEnabled: bool('extSubagentGlobalEnabled', DEFAULT_SETTINGS.extSubagentGlobalEnabled),
    extSubagentBackend: oneOf(obj.extSubagentBackend, ['deepseek-harness', 'codex-cli', 'openai-api'], DEFAULT_SETTINGS.extSubagentBackend),
    extSubagentDshPath: typeof obj.extSubagentDshPath === 'string' ? obj.extSubagentDshPath.trim().slice(0, 320) : DEFAULT_SETTINGS.extSubagentDshPath,
    extSubagentCodexPath: typeof obj.extSubagentCodexPath === 'string' ? obj.extSubagentCodexPath.trim().slice(0, 320) : DEFAULT_SETTINGS.extSubagentCodexPath,
    extSubagentApiConnections: Array.isArray(obj.extSubagentApiConnections)
      ? obj.extSubagentApiConnections
        .filter(c => c && typeof c === 'object' && typeof c.id === 'string' && typeof c.baseUrl === 'string')
        .slice(0, 12)
        .map(c => ({
          id: String(c.id).trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 28),
          name: String(c.name || c.id).trim().slice(0, 40),
          baseUrl: String(c.baseUrl).trim().slice(0, 240),
          wireApi: oneOf(c.wireApi, ['auto', 'chat', 'responses'], 'auto'),
          reasoningEffort: oneOf(c.reasoningEffort, ['', 'none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'], ''),
          models: Array.isArray(c.models)
            ? c.models.slice(0, 120).map(m => (typeof m === 'string'
              ? { id: m.trim().slice(0, 96), name: m.trim().slice(0, 96) }
              : {
                id: String(m?.id || '').trim().slice(0, 96),
                name: String(m?.name || m?.id || '').trim().slice(0, 96),
                ...(Number.isInteger(Number(m?.contextTokens)) && Number(m.contextTokens) > 0 ? { contextTokens: Number(m.contextTokens) } : {}),
              })).filter(m => m.id)
            : [],
          enabled: c.enabled !== false,
        }))
        .filter(c => c.id && c.baseUrl)
      : DEFAULT_SETTINGS.extSubagentApiConnections,
    extSubagentAuthMode: oneOf(obj.extSubagentAuthMode, ['desktop-models', 'auto', 'deepseek-account', 'deepseek-official'], DEFAULT_SETTINGS.extSubagentAuthMode),
    extSubagentProvider: typeof obj.extSubagentProvider === 'string' && /^[a-zA-Z0-9._-]{0,64}$/.test(obj.extSubagentProvider.trim()) && obj.extSubagentProvider.trim() !== 'chatgpt-siwc'
      ? obj.extSubagentProvider.trim()
      : DEFAULT_SETTINGS.extSubagentProvider,
    extSubagentModel: typeof obj.extSubagentModel === 'string' && /^[a-zA-Z0-9._:/-]{0,96}$/.test(obj.extSubagentModel.trim()) && String(obj.extSubagentProvider || '').trim() !== 'chatgpt-siwc'
      ? obj.extSubagentModel.trim()
      : DEFAULT_SETTINGS.extSubagentModel,
    extSubagentRoutingPolicy: oneOf(obj.extSubagentRoutingPolicy, ['user-locked', 'orchestrator-free', 'orchestrator-any'], DEFAULT_SETTINGS.extSubagentRoutingPolicy),
    extSubagentAllowedModels: Array.isArray(obj.extSubagentAllowedModels)
      ? obj.extSubagentAllowedModels.filter(x => typeof x === 'string' && /^[a-zA-Z0-9._-]+::[a-zA-Z0-9._:/-]+$/.test(x.trim())).map(x => x.trim()).slice(0, 60)
      : DEFAULT_SETTINGS.extSubagentAllowedModels,
    extSubagentRolePresets: Array.isArray(obj.extSubagentRolePresets) && obj.extSubagentRolePresets.length
      ? obj.extSubagentRolePresets.slice(0, 24)
      : DEFAULT_SETTINGS.extSubagentRolePresets,
    extSubagentPermissionMode: oneOf(obj.extSubagentPermissionMode, ['read-only', 'workspace-write', 'danger-full-access'], DEFAULT_SETTINGS.extSubagentPermissionMode),
    extSubagentOrchestrationMode: oneOf(obj.extSubagentOrchestrationMode, ['balanced', 'aggressive', 'manual'], DEFAULT_SETTINGS.extSubagentOrchestrationMode),
    extSubagentAutoReuseSession: bool('extSubagentAutoReuseSession', DEFAULT_SETTINGS.extSubagentAutoReuseSession),
    extSubagentImageChannelMode: imageChannelMode,
    extSubagentLockImageRole: imageChannelMode === 'dsh-image',
    extSubagentCustomDirective: typeof obj.extSubagentCustomDirective === 'string'
      ? obj.extSubagentCustomDirective.trim().slice(0, 400)
      : DEFAULT_SETTINGS.extSubagentCustomDirective,
    extSubagentTimeoutSec: Math.round(clamp(obj.extSubagentTimeoutSec, 30, 900, DEFAULT_SETTINGS.extSubagentTimeoutSec)),
    extSubagentMaxConcurrent: Math.round(clamp(obj.extSubagentMaxConcurrent, 1, 3, DEFAULT_SETTINGS.extSubagentMaxConcurrent)),
    extSubagentCooldownSec: Math.round(clamp(obj.extSubagentCooldownSec, 0, 30, DEFAULT_SETTINGS.extSubagentCooldownSec)),
    extSubagentShowDrawer: bool('extSubagentShowDrawer', DEFAULT_SETTINGS.extSubagentShowDrawer),
    imBridgeEnabled: bool('imBridgeEnabled', DEFAULT_SETTINGS.imBridgeEnabled),
    imFeishuEnabled: bool('imFeishuEnabled', DEFAULT_SETTINGS.imFeishuEnabled),
    imFeishuAppId: typeof obj.imFeishuAppId === 'string' ? obj.imFeishuAppId.trim().slice(0, 120) : DEFAULT_SETTINGS.imFeishuAppId,
    imFeishuDomain: oneOf(obj.imFeishuDomain, ['feishu', 'lark'], DEFAULT_SETTINGS.imFeishuDomain),
    imWecomEnabled: bool('imWecomEnabled', DEFAULT_SETTINGS.imWecomEnabled),
    imWecomBotId: typeof obj.imWecomBotId === 'string' ? obj.imWecomBotId.trim().slice(0, 120) : DEFAULT_SETTINGS.imWecomBotId,
    imWecomWsUrl: typeof obj.imWecomWsUrl === 'string' && /^wss?:\/\//i.test(obj.imWecomWsUrl.trim())
      ? obj.imWecomWsUrl.trim().slice(0, 240)
      : DEFAULT_SETTINGS.imWecomWsUrl,
    imWebhookEnabled: bool('imWebhookEnabled', DEFAULT_SETTINGS.imWebhookEnabled),
    imNotifyOnDone: bool('imNotifyOnDone', DEFAULT_SETTINGS.imNotifyOnDone),
    imNotifyOnApproval: bool('imNotifyOnApproval', DEFAULT_SETTINGS.imNotifyOnApproval),
    recentReveals: history,
  };
}

export function createSettingsStore(filePath = getSettingsFilePath()) {
  let cached = null;
  const existedAtStart = existsSync(filePath);
  const read = () => {
    if (cached) return cached;
    try {
      cached = sanitizeSettings(JSON.parse(readFileSync(filePath, 'utf8')));
    } catch {
      cached = sanitizeSettings(DEFAULT_SETTINGS);
    }
    return cached;
  };
  const write = next => {
    cached = sanitizeSettings(next);
    mkdirSync(dirname(filePath), { recursive: true });
    writeFileSync(filePath, JSON.stringify(cached, null, 2) + '\n', 'utf8');
    return cached;
  };
  const update = patch => write({ ...read(), ...(patch && typeof patch === 'object' ? patch : {}) });
  const recordReveal = entry => {
    const cur = read();
    const filtered = cur.recentReveals.filter(x => x.path !== entry.path);
    return write({ ...cur, recentReveals: [{ ...entry, at: Date.now() }, ...filtered].slice(0, MAX_HISTORY) });
  };
  const clearReveals = () => update({ recentReveals: [] });
  return { read, update, recordReveal, clearReveals, filePath, existedAtStart };
}
