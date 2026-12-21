export function createSidebarHtml() {
  return `<!doctype html>
<html lang="zh-CN" data-ui-theme="dark">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="color-scheme" content="light dark" />
  <title>AGY Beautify</title>
  <script src="/preload.js"></script>
  <style>
    /* Use --agy-* prefixed tokens so Antigravity preload.js shadcn variables (like --muted: rgba(255,255,255,0.05)) NEVER collide with text colors */
    :root,
    html[data-ui-theme="dark"] {
      --agy-bg: #0b101d;
      --agy-card: #141c2f;
      --agy-card-alt: rgba(255, 255, 255, 0.06);
      --agy-border: rgba(148, 163, 184, 0.24);
      --agy-text: #f8fafc;
      --agy-text-sub: #cbd5e1;
      --agy-text-muted: #9fb0c7;
      --agy-accent: #6366f1;
      --agy-accent-text: #ffffff;
      --agy-input-bg: rgba(15, 23, 42, 0.65);
      --agy-ok: #4ade80;
      --agy-warn: #fbbf24;
      --agy-err: #f87171;
    }
    html[data-ui-theme="light"] {
      --agy-bg: #f3f6fc;
      --agy-card: #ffffff;
      --agy-card-alt: #eef2f9;
      --agy-border: rgba(15, 23, 42, 0.13);
      --agy-text: #0f172a;
      --agy-text-sub: #334155;
      --agy-text-muted: #475569;
      --agy-accent: #4f46e5;
      --agy-accent-text: #ffffff;
      --agy-input-bg: #ffffff;
      --agy-ok: #16a34a;
      --agy-warn: #d97706;
      --agy-err: #dc2626;
    }
    html[data-ui-skin="cyberpunk"] {
      --agy-bg: #05060c;
      --agy-card: #0c0e1c;
      --agy-card-alt: rgba(0, 245, 255, 0.08);
      --agy-border: rgba(0, 245, 255, 0.28);
      --agy-text: #eef6ff;
      --agy-text-sub: #d7c7ff;
      --agy-text-muted: #8ea6c8;
      --agy-accent: #d946ef;
      --agy-accent-text: #ffffff;
      --agy-input-bg: #070914;
      --agy-ok: #4ade80;
      --agy-warn: #facc15;
      --agy-err: #ff3366;
    }
    html[data-ui-skin="cyberpunk"] .card,
    html[data-ui-skin="cyberpunk"] .preset-card,
    html[data-ui-skin="cyberpunk"] .btn { border-radius: 6px; }
    html[data-ui-skin="organic-biophilic"] {
      --agy-bg: #f5f1e8;
      --agy-card: #fcf9f2;
      --agy-card-alt: #ebe3d2;
      --agy-border: #d8ceba;
      --agy-text: #2c3623;
      --agy-text-sub: #465339;
      --agy-text-muted: #5d6b4d;
      --agy-accent: #5d6b4d;
      --agy-accent-text: #faf8f2;
      --agy-input-bg: #ffffff;
      --agy-ok: #3e6b3a;
      --agy-warn: #a66c1f;
      --agy-err: #b54534;
    }
    html[data-ui-skin="organic-biophilic"] .card { border-radius: 18px; }
    html[data-ui-skin="organic-biophilic"] .preset-card { border-radius: 14px; }
    * { box-sizing: border-box; }
    html, body {
      margin: 0 !important;
      padding: 0 !important;
      min-height: 100%;
      background: var(--agy-bg) !important;
      color: var(--agy-text) !important;
    }
    .app {
      min-height: 100vh;
      padding: 11px;
      font-family: var(--agy-font-body, system-ui, -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif);
      background: var(--agy-bg);
      color: var(--agy-text);
      font-size: 12.5px;
      line-height: 1.45;
    }
    .app button, .app input, .app select, .app textarea {
      font-family: inherit;
    }
    .brand-title, .card h3 {
      font-family: var(--agy-font-display, var(--agy-font-body, system-ui, -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif));
    }
    .font-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; }
    .font-pill {
      border: 1.5px solid var(--agy-border); background: var(--agy-card-alt); color: var(--agy-text);
      border-radius: 10px; padding: 7px 6px; text-align: center; cursor: pointer;
      font-size: 11.5px; font-weight: 600; transition: all .14s ease;
      display: flex; align-items: center; justify-content: center; gap: 4px; white-space: nowrap;
    }
    .font-pill:hover { border-color: rgba(99,102,241,0.58); transform: translateY(-1px); }
    .font-pill.active {
      border-color: var(--agy-accent);
      background: linear-gradient(135deg, rgba(37,99,235,0.22), rgba(124,58,237,0.24));
      color: var(--agy-text);
    }
    .header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      margin-bottom: 10px;
    }
    .brand { display: flex; align-items: center; gap: 8px; min-width: 0; }
    .brand-icon {
      width: 26px; height: 26px; border-radius: 8px;
      background: linear-gradient(135deg, #2563eb, #7c3aed, #06b6d4);
      display: grid; place-items: center; color: #fff; font-weight: 700; font-size: 13px;
      box-shadow: 0 2px 10px rgba(79,70,229,0.28);
      flex-shrink: 0;
    }
    .brand-title { font-weight: 700; font-size: 13.5px; color: var(--agy-text); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .badge {
      font-size: 10.5px; font-weight: 600; padding: 2.5px 8px; border-radius: 999px;
      border: 1px solid var(--agy-border); background: var(--agy-card-alt);
      color: var(--agy-text-sub); white-space: nowrap;
    }
    .hdr-btn {
      font-size: 10.5px; font-weight: 600; padding: 3px 7px; border-radius: 7px;
      border: 1px solid var(--agy-border); background: var(--agy-card);
      color: var(--agy-text-sub); white-space: nowrap; cursor: pointer;
      transition: all .14s ease;
    }
    .hdr-btn:hover { border-color: var(--agy-accent); color: var(--agy-text); background: var(--agy-card-alt); }
    .hdr-btn:disabled { opacity: 0.65; cursor: wait; }
    .badge.upd-btn {
      cursor: pointer; border-color: rgba(99,102,241,0.38);
      background: rgba(99,102,241,0.12); color: var(--agy-text);
      transition: all .14s ease;
    }
    .badge.upd-btn:hover { border-color: var(--agy-accent); background: rgba(99,102,241,0.22); }
    .badge.upd-btn:disabled { opacity: 0.7; cursor: wait; }
    .badge.ok { color: var(--agy-ok); border-color: rgba(74,222,128,0.45); }
    .badge.warn { color: var(--agy-warn); border-color: rgba(251,191,36,0.45); }
    .badge.err { color: var(--agy-err); border-color: rgba(248,113,113,0.45); }
    .tabs {
      display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 2px;
      margin-bottom: 12px; padding: 3px; border-radius: 12px;
      background: var(--agy-card); border: 1px solid var(--agy-border);
    }
    .tab {
      border: 0; background: transparent; color: var(--agy-text-sub);
      padding: 6px 1px; border-radius: 9px; cursor: pointer;
      font-size: 10.5px; font-weight: 600; transition: all .14s ease;
      display: inline-flex; align-items: center; justify-content: center; gap: 2px; white-space: nowrap; min-width: 0;
    }
    .tab-dot {
      display: none; background: #ef4444; color: #fff;
      font-size: 8.5px; font-weight: 800; padding: 0 3.5px; border-radius: 999px; line-height: 1.35;
    }
    .tab-dot.show { display: inline-block; }
    .tab-dot.ok { background: #10b981; }
    .dsh-meta-box {
      padding: 8px 10px; border-radius: 10px; background: var(--agy-card-alt);
      border: 1px solid var(--agy-border); font-size: 11px; color: var(--agy-text-sub); line-height: 1.55;
    }
    .dsh-job {
      padding: 9px 10px; border-radius: 11px; margin-bottom: 8px;
      border: 1px solid var(--agy-border); background: var(--agy-card-alt);
    }
    .dsh-job.running { border-color: rgba(56,189,248,0.62); box-shadow: 0 0 0 1px rgba(56,189,248,0.18); }
    .dsh-job.error { border-color: rgba(248,113,113,0.52); }
    .dsh-job.completed { border-color: rgba(74,222,128,0.38); }
    .dsh-job-head { display: flex; align-items: center; justify-content: space-between; gap: 6px; font-weight: 700; font-size: 11.5px; }
    .dsh-job-sub { font-size: 10.5px; color: var(--agy-text-muted); margin-top: 3px; word-break: break-word; }
    .dsh-log-box {
      margin-top: 6px; padding: 6px 8px; border-radius: 8px;
      background: var(--agy-input-bg); border: 1px solid var(--agy-border);
      font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size: 10.5px;
      max-height: 150px; overflow-y: auto; line-height: 1.45; white-space: pre-wrap; word-break: break-word;
    }
    .dsh-ev { margin-bottom: 3px; }
    .dsh-ev-kind { font-weight: 700; color: var(--agy-accent); margin-right: 4px; }
    .dsh-ev-err { color: var(--agy-err); }
    .dsh-final {
      margin-top: 6px; padding: 7px 9px; border-radius: 8px;
      background: var(--agy-card); border: 1px solid var(--agy-border);
      font-size: 11px; color: var(--agy-text); max-height: 160px; overflow-y: auto;
      white-space: pre-wrap; word-break: break-word; line-height: 1.45;
    }
    .dsh-select {
      width: 100%; border: 1px solid var(--agy-border); background: var(--agy-input-bg);
      color: var(--agy-text); border-radius: 9px; padding: 7px 9px; font-size: 11.5px;
      outline: none;
    }
    .dsh-select:focus { border-color: var(--agy-accent); }
    .dsh-role-row {
      display: grid; grid-template-columns: minmax(0,130px) minmax(0,1fr) auto; gap: 6px; align-items: center;
      margin-bottom: 6px;
    }
    .dsh-role-name { font-size: 11px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .dsh-role-tag {
      display: inline-block; margin-left: 4px; padding: 0 5px; border-radius: 999px; vertical-align: middle;
      font-size: 9.5px; font-weight: 700; border: 1px solid var(--agy-border);
      background: var(--agy-card-alt); color: var(--agy-text-muted);
    }
    .dsh-role-tag.ok { color: #34d399; border-color: rgba(52,211,153,0.45); }
    .dsh-role-tag.warn { color: #fbbf24; border-color: rgba(251,191,36,0.45); }
    .dsh-role-tag.err { color: #f87171; border-color: rgba(248,113,113,0.45); }
    .dsh-role-acts { display: inline-flex; gap: 4px; align-items: center; }
    .dsh-role-acts .btn { padding: 4px 7px; font-size: 10.5px; }
    .dsh-role-tools { display: flex; align-items: center; justify-content: space-between; gap: 6px; margin-top: 8px; flex-wrap: wrap; }
    .dsh-role-editor {
      display: none; flex-direction: column; gap: 6px;
      margin-top: 8px; padding: 8px 9px; border-radius: 10px;
      background: var(--agy-card-alt); border: 1px solid var(--agy-border);
    }
    .dsh-role-editor.show { display: flex; }
    .dsh-role-editor-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
    .dsh-role-editor textarea {
      width: 100%; border: 1px solid var(--agy-border); background: var(--agy-input-bg);
      color: var(--agy-text); border-radius: 8px; padding: 6px 8px; font-size: 11px;
      font-family: inherit; resize: vertical; outline: none;
    }
    .dsh-breaker {
      display: none; padding: 8px 10px; border-radius: 10px; margin-top: 8px;
      background: rgba(239,68,68,0.12); border: 1px solid rgba(248,113,113,0.48);
      font-size: 11px; color: var(--agy-text); line-height: 1.45;
    }
    .dsh-breaker.show { display: block; }
    .mod-item {
      display: flex; align-items: flex-start; gap: 8px;
      padding: 7px 9px; border-radius: 9px;
      border: 1px solid var(--agy-border); background: var(--agy-card-alt);
      cursor: pointer; margin-bottom: 5px;
    }
    .mod-group-title {
      font-size: 10.5px; font-weight: 700; color: var(--agy-text-muted);
      margin: 9px 0 4px; letter-spacing: 0.03em;
    }
    .mod-group-title:first-child { margin-top: 2px; }
    .mod-item.conflict { border-color: rgba(248,113,113,0.55); background: rgba(239,68,68,0.08); }
    .mod-item-main { flex: 1; min-width: 0; }
    .mod-item-top { display: flex; align-items: center; gap: 5px; font-weight: 600; font-size: 12px; color: var(--agy-text); flex-wrap: wrap; }
    .mod-cat {
      font-size: 9.5px; padding: 1px 6px; border-radius: 999px;
      background: var(--agy-card); border: 1px solid var(--agy-border); color: var(--agy-text-muted);
    }
    .cf-box {
      padding: 9px 10px; border-radius: 11px; margin-bottom: 7px;
      border: 1px solid var(--agy-border); background: var(--agy-card-alt);
    }
    .cf-box.active { border-color: rgba(248,113,113,0.55); background: rgba(239,68,68,0.09); }
    .cf-box.avoided { border-color: rgba(52,211,153,0.45); background: rgba(16,185,129,0.08); }
    .cf-tag {
      display: inline-block; font-size: 10px; font-weight: 700; padding: 1.5px 6px; border-radius: 999px;
    }
    .cf-tag.err { background: rgba(239,68,68,0.2); color: var(--agy-err); }
    .cf-tag.warn { background: rgba(245,158,11,0.2); color: var(--agy-warn); }
    .cf-tag.ok { background: rgba(16,185,129,0.2); color: var(--agy-ok); }
    .cf-tag.muted { background: var(--agy-card); color: var(--agy-text-muted); }
    .ev-mini {
      display: inline-block; font-size: 10px; padding: 1px 5px; border-radius: 5px;
      background: var(--agy-card); border: 1px solid var(--agy-border); color: var(--agy-text-muted);
      margin: 2px 3px 0 0; font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
    }
    .mod-off-banner {
      display: none; align-items: center; justify-content: space-between; gap: 8px;
      padding: 9px 11px; border-radius: 11px; margin-bottom: 10px;
      background: rgba(245,158,11,0.12); border: 1px solid rgba(251,191,36,0.42);
      font-size: 11.5px; color: var(--agy-text);
    }
    .mod-off-banner.show { display: flex; }
    .tab:hover { color: var(--agy-text); background: var(--agy-card-alt); }
    .tab.active {
      background: linear-gradient(135deg, #2563eb, #7c3aed);
      color: #ffffff;
      box-shadow: 0 2px 10px rgba(79,70,229,0.28);
    }
    .panel { display: none; }
    .panel.active { display: block; }
    .card {
      background: var(--agy-card); border: 1px solid var(--agy-border);
      border-radius: 12px; padding: 11px 12px; margin-bottom: 9px;
      box-shadow: 0 2px 10px rgba(0,0,0,0.06);
    }
    .card h3 {
      margin: 0 0 8px; font-size: 12.5px; font-weight: 700;
      color: var(--agy-text); letter-spacing: 0.01em;
      display: flex; align-items: center; justify-content: space-between; gap: 6px;
    }
    .seg {
      display: grid; grid-template-columns: repeat(3, 1fr); gap: 4px;
      padding: 3px; border-radius: 11px; background: var(--agy-card-alt); border: 1px solid var(--agy-border);
    }
    .seg button {
      border: 0; background: transparent; color: var(--agy-text-sub);
      padding: 7px 6px; border-radius: 8px; cursor: pointer;
      font-size: 12px; font-weight: 500; transition: all .14s ease;
    }
    .seg button:hover { color: var(--agy-text); background: rgba(99,102,241,0.12); }
    .seg button.active {
      background: linear-gradient(135deg, #2563eb, #7c3aed);
      color: #ffffff; font-weight: 600;
      box-shadow: 0 2px 10px rgba(79,70,229,0.3);
    }
    .preset-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 7px; }
    .preset-card {
      border: 1.5px solid var(--agy-border); background: var(--agy-card-alt); color: var(--agy-text);
      border-radius: 11px; padding: 9px 10px; text-align: left; cursor: pointer;
      transition: all .15s ease;
    }
    .preset-card:hover { border-color: rgba(99,102,241,0.6); transform: translateY(-1px); }
    .preset-card.active {
      border-color: var(--agy-accent);
      background: linear-gradient(135deg, rgba(37,99,235,0.2), rgba(124,58,237,0.22));
    }
    .preset-top { display: flex; align-items: center; gap: 5px; font-weight: 600; font-size: 12px; color: var(--agy-text); }
    .preset-desc { font-size: 11px; color: var(--agy-text-muted); margin-top: 3px; line-height: 1.38; }
    .filter-pills { display: flex; gap: 5px; margin-bottom: 9px; flex-wrap: wrap; }
    .f-pill {
      border: 1px solid var(--agy-border); background: var(--agy-card-alt); color: var(--agy-text-sub);
      border-radius: 999px; padding: 4px 10px; font-size: 11.5px; font-weight: 500; cursor: pointer;
    }
    .f-pill:hover { color: var(--agy-text); border-color: rgba(99,102,241,0.5); }
    .f-pill.active {
      border-color: var(--agy-accent); color: #ffffff; font-weight: 600;
      background: linear-gradient(135deg, #2563eb, #7c3aed);
    }
    .dropzone {
      border: 1.5px dashed var(--agy-border); border-radius: 11px; padding: 11px;
      text-align: center; color: var(--agy-text-sub); font-size: 12px;
      margin-bottom: 9px; transition: all .15s ease; background: var(--agy-card-alt);
      cursor: pointer;
    }
    .dropzone b { color: var(--agy-text); }
    .dropzone:hover, .dropzone.dragover {
      border-color: var(--agy-accent); background: rgba(99,102,241,0.14); color: var(--agy-text);
    }
    .wp-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
    .wp-card {
      position: relative; border-radius: 11px; overflow: hidden;
      border: 2px solid var(--agy-border); cursor: pointer; background: var(--agy-card-alt);
      transition: border-color .15s ease, transform .15s ease;
    }
    .wp-card:hover { transform: translateY(-1px); border-color: rgba(99,102,241,0.55); }
    .wp-card.active { border-color: #38bdf8; box-shadow: 0 0 0 1px #38bdf8; }
    .wp-thumb {
      height: 76px; width: 100%; background-size: cover; background-position: center;
      display: grid; place-items: center; color: var(--agy-text-sub); font-size: 11.5px; position: relative;
    }
    .wp-tone {
      position: absolute; top: 5px; left: 5px;
      padding: 2px 7px; border-radius: 999px; font-size: 10px; font-weight: 600;
      background: rgba(15,23,42,0.72); color: #f8fafc; backdrop-filter: blur(8px);
    }
    .wp-name {
      padding: 6px 8px; font-size: 11.5px; font-weight: 600; color: var(--agy-text);
      display: flex; align-items: center; justify-content: space-between; gap: 4px;
    }
    .wp-name span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .wp-del {
      border: 0; background: transparent; color: var(--agy-text-muted);
      cursor: pointer; padding: 0 3px; font-size: 12px;
    }
    .wp-del:hover { color: var(--agy-err); }
    details.advanced {
      border-top: 1px solid var(--agy-border); margin-top: 9px; padding-top: 8px;
    }
    details.advanced summary {
      cursor: pointer; font-size: 11.5px; font-weight: 600; color: var(--agy-text-sub);
      list-style: none; display: flex; align-items: center; justify-content: space-between; gap: 6px;
    }
    details.advanced summary::-webkit-details-marker { display: none; }
    details.advanced summary:hover { color: var(--agy-text); }
    details.advanced summary::after { content: '▸'; font-size: 11px; color: var(--agy-text-muted); flex-shrink: 0; }
    details.advanced[open] summary::after { content: '▾'; color: var(--agy-text-muted); }
    .gauge-row { display: flex; align-items: center; gap: 12px; }
    .gauge-meta { flex: 1; min-width: 0; }
    .big-num { font-size: 18px; font-weight: 700; color: var(--agy-text); }
    .sub-txt { font-size: 11.5px; color: var(--agy-text-muted); }
    .stats-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; margin-top: 8px; }
    .stat-box {
      padding: 8px 10px; border-radius: 10px;
      background: var(--agy-card-alt); border: 1px solid var(--agy-border);
    }
    .stat-label { font-size: 11px; color: var(--agy-text-muted); }
    .stat-val { font-size: 14px; font-weight: 700; margin-top: 2px; color: var(--agy-text); }
    .bar-row { margin-top: 6px; }
    .bar-head { display: flex; justify-content: space-between; font-size: 11.5px; margin-bottom: 3px; color: var(--agy-text-sub); }
    .bar-track { height: 6px; border-radius: 999px; background: var(--agy-card-alt); overflow: hidden; border: 1px solid var(--agy-border); }
    .bar-fill { height: 100%; border-radius: 999px; background: linear-gradient(90deg, #2563eb, #7c3aed, #06b6d4); }
    .daily-chart { display: flex; align-items: flex-end; gap: 3px; height: 74px; padding: 6px 2px 0; }
    .d-col { flex: 1; display: flex; flex-direction: column; align-items: center; height: 100%; justify-content: flex-end; }
    .d-bar { width: 100%; min-height: 3px; border-radius: 3px 3px 0 0; background: linear-gradient(180deg, #38bdf8, #6366f1); }
    .d-lbl { font-size: 9.5px; color: var(--agy-text-muted); margin-top: 3px; }
    .slider-row { margin: 9px 0; }
    .slider-head { display: flex; justify-content: space-between; font-size: 12px; margin-bottom: 3px; color: var(--agy-text-sub); }
    input[type="range"] { width: 100%; accent-color: var(--agy-accent); cursor: pointer; }
    .toggle-row {
      display: flex; align-items: center; justify-content: space-between;
      gap: 10px; padding: 8px 0;
    }
    .toggle-row + .toggle-row { border-top: 1px solid var(--agy-border); }
    .toggle-title { font-weight: 600; color: var(--agy-text); font-size: 12.5px; }
    .toggle-sub { font-size: 11px; color: var(--agy-text-muted); margin-top: 1px; }
    input[type="checkbox"] { width: 16px; height: 16px; accent-color: var(--agy-accent); cursor: pointer; flex-shrink: 0; }
    .row-actions { display: flex; gap: 6px; margin-top: 7px; }
    input[type="text"], input[type="password"] {
      flex: 1; min-width: 0; padding: 7px 10px; border-radius: 8px;
      border: 1px solid var(--agy-border); background: var(--agy-input-bg);
      color: var(--agy-text); font-size: 12px; outline: none;
    }
    input[type="text"]:focus, input[type="password"]:focus { border-color: var(--agy-accent); }
    input[type="text"]::placeholder, input[type="password"]::placeholder { color: var(--agy-text-muted); }
    .btn {
      display: inline-flex; align-items: center; justify-content: center;
      border: 1px solid var(--agy-border); background: var(--agy-card-alt); color: var(--agy-text);
      border-radius: 8px; padding: 6px 11px; font-size: 11.5px; font-weight: 600;
      cursor: pointer; white-space: nowrap; text-decoration: none;
    }
    .btn:hover { border-color: rgba(99,102,241,0.55); }
    .btn.primary {
      background: linear-gradient(135deg, #2563eb, #7c3aed);
      border-color: transparent; color: #ffffff;
      box-shadow: 0 2px 10px rgba(79,70,229,0.28);
    }
    .preview-strip {
      margin-top: 8px; padding: 10px 12px; border-radius: 15px;
      border: 1px solid rgba(139,92,246,0.38);
      background: linear-gradient(135deg, rgba(37,99,235,0.16), rgba(124,58,237,0.16));
      color: var(--agy-text);
    }
    .preview-bar {
      height: 18px; border-radius: 999px; margin-top: 7px; position: relative;
      background: linear-gradient(90deg, #2563eb, #4f46e5, #7c3aed);
    }
    .preview-thumb {
      position: absolute; right: 2px; top: 2px; width: 14px; height: 14px;
      border-radius: 50%; background: #fff; box-shadow: 0 1px 4px rgba(0,0,0,0.3);
    }
    .hist-item {
      display: flex; align-items: center; justify-content: space-between;
      gap: 6px; padding: 7px 0; border-top: 1px solid var(--agy-border);
    }
    .hist-item:first-child { border-top: 0; padding-top: 0; }
    .hist-main { min-width: 0; flex: 1; }
    .hist-name { font-size: 12px; color: var(--agy-text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .hist-dir { font-size: 10.5px; color: var(--agy-text-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .muted { color: var(--agy-text-muted); font-weight: 500; }
    .attr-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 7px; margin-bottom: 8px; }
    .attr-box {
      padding: 8px 9px; border-radius: 10px; background: var(--agy-card-alt);
      border: 1px solid var(--agy-border); font-size: 11px; line-height: 1.45;
    }
    .attr-box.main { border-color: rgba(99,102,241,0.42); }
    .attr-box.dsh { border-color: rgba(52,211,153,0.42); }
    .attr-title { font-weight: 700; font-size: 11.5px; color: var(--agy-text); margin-bottom: 4px; display: flex; align-items: center; justify-content: space-between; gap: 4px; }
    .attr-num { font-size: 14px; font-weight: 700; color: var(--agy-text); }
    .attr-sub { font-size: 10.2px; color: var(--agy-text-sub); margin-top: 2px; }
    .attr-chips { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 5px; }
    .attr-chip {
      font-size: 10px; padding: 1.5px 6px; border-radius: 999px;
      background: rgba(148,163,184,0.14); color: var(--agy-text-sub); border: 1px solid var(--agy-border);
    }
    .attr-bar-wrap { height: 7px; border-radius: 999px; overflow: hidden; display: flex; background: rgba(148,163,184,0.2); margin: 6px 0 4px; }
    .attr-bar-main { background: linear-gradient(90deg, #6366f1, #8b5cf6); height: 100%; transition: width .2s; }
    .attr-bar-dsh { background: linear-gradient(90deg, #10b981, #34d399); height: 100%; transition: width .2s; }
    .attr-tl { max-height: 220px; overflow-y: auto; display: flex; flex-direction: column; gap: 5px; margin-top: 6px; }
    .attr-item {
      padding: 6px 8px; border-radius: 8px; background: var(--agy-card-alt);
      border-left: 3px solid #6366f1; font-size: 10.8px; line-height: 1.4;
    }
    .attr-item.actor-dsh { border-left-color: #10b981; background: rgba(16,185,129,0.08); }
    .attr-item.actor-user { border-left-color: #38bdf8; background: rgba(56,189,248,0.08); }
    .attr-item-h { display: flex; align-items: center; justify-content: space-between; gap: 6px; font-weight: 600; color: var(--agy-text); }
    .attr-item-d { font-size: 10.2px; color: var(--agy-text-sub); margin-top: 2px; word-break: break-word; }
    .ab-table { width: 100%; border-collapse: collapse; font-size: 10.8px; margin-top: 8px; }
    .ab-table th, .ab-table td { padding: 5px 6px; border-bottom: 1px solid var(--agy-border); text-align: right; }
    .ab-table th:first-child, .ab-table td:first-child { text-align: left; }
    .ab-table th { color: var(--agy-text-muted); font-weight: 600; font-size: 10.2px; }
    .ab-good { color: #34d399; font-weight: 700; }
    .ab-warn { color: #fbbf24; font-weight: 700; }
    .recipe-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; margin-top: 6px; }
    .recipe-btn {
      border: 1px solid var(--agy-border); background: var(--agy-card-alt); color: var(--agy-text);
      border-radius: 9px; padding: 7px 6px; font-size: 11px; font-weight: 600; cursor: pointer;
      text-align: center; transition: all .14s ease; font-family: inherit;
    }
    .recipe-btn:hover { border-color: var(--agy-accent); background: rgba(99,102,241,0.12); }
    .pair-box {
      display: flex; align-items: center; justify-content: space-between; gap: 10px;
      padding: 10px 12px; border-radius: 10px; margin-top: 8px;
      background: rgba(99,102,241,0.11); border: 1px solid rgba(99,102,241,0.34);
    }
    .pair-code {
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 20px; font-weight: 800; letter-spacing: 3px; color: var(--agy-text);
    }
    .im-log-box {
      max-height: 150px; overflow-y: auto; padding: 7px 8px; border-radius: 8px;
      background: rgba(0,0,0,0.22); border: 1px solid var(--agy-border);
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 10.2px; line-height: 1.45; color: var(--agy-text-sub);
    }
    .qr-btn-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 7px; margin: 9px 0 8px; }
    .qr-cta-btn {
      display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 3px;
      padding: 10px 8px; border-radius: 11px; border: 1px solid rgba(99,102,241,0.45);
      background: linear-gradient(135deg, rgba(37,99,235,0.22), rgba(124,58,237,0.24));
      color: var(--agy-text); cursor: pointer; font-family: inherit; transition: all .15s ease;
    }
    .qr-cta-btn:hover { transform: translateY(-1px); border-color: var(--agy-accent); box-shadow: 0 4px 14px rgba(79,70,229,0.28); }
    .qr-cta-btn.wecom {
      border-color: rgba(16,185,129,0.45);
      background: linear-gradient(135deg, rgba(16,185,129,0.18), rgba(6,182,212,0.20));
    }
    .qr-cta-btn.wecom:hover { border-color: #10b981; box-shadow: 0 4px 14px rgba(16,185,129,0.25); }
    .qr-cta-title { font-size: 12px; font-weight: 700; }
    .qr-cta-sub { font-size: 10px; color: var(--agy-text-sub); }
    .qr-status-row { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; margin-bottom: 8px; }
    .qr-status-pill {
      display: flex; align-items: center; justify-content: space-between; gap: 5px;
      padding: 6px 8px; border-radius: 9px; background: var(--agy-card-alt);
      border: 1px solid var(--agy-border); font-size: 11px;
    }
    .qr-stage {
      display: none; flex-direction: column; align-items: center; text-align: center;
      padding: 12px; margin: 8px 0; border-radius: 12px;
      background: rgba(99,102,241,0.09); border: 1px solid rgba(99,102,241,0.34);
    }
    .qr-stage.show { display: flex; }
    .qr-stage.ok { background: rgba(16,185,129,0.10); border-color: rgba(52,211,153,0.42); }
    .qr-stage.err { background: rgba(239,68,68,0.10); border-color: rgba(248,113,113,0.42); }
    .qr-frame {
      background: #ffffff; padding: 8px; border-radius: 12px;
      box-shadow: 0 6px 20px rgba(0,0,0,0.26); margin: 8px 0;
      display: inline-flex; align-items: center; justify-content: center;
    }
    .qr-frame svg { display: block; border-radius: 4px; }
  </style>
</head>
<body>
  <div class="app">
    <div class="header">
      <div class="brand">
        <div class="brand-icon">✦</div>
        <div class="brand-title">AGY Beautify <span id="hdrVer" class="muted" style="font-size:11px;font-weight:600;"></span></div>
      </div>
      <div style="display:flex;align-items:center;gap:5px;flex-shrink:0;">
        <button id="hdrLangBtn" type="button" class="hdr-btn" data-i18n-skip="1" title="Switch UI Language (中文 / English)">EN</button>
        <button id="hdrUpdBtn" type="button" class="hdr-btn upd-btn" title="点击从 GitHub 检查最新版本">🔄 更新</button>
        <div id="cdpBadge" class="badge">连接中...</div>
      </div>
    </div>

    <div id="cdpRepairBanner" class="mod-off-banner" style="flex-direction:column;align-items:stretch;gap:7px;border-color:rgba(248,113,113,0.48);background:rgba(239,68,68,0.10);overflow-wrap:anywhere;word-break:break-word;">
      <div style="font-weight:700;color:var(--agy-text);">⚠️ 未检测到 Antigravity 调试端口（汉化 / 美化 / 仪表盘暂未挂载）</div>
      <div id="cdpRepairHint" class="sub-txt" style="line-height:1.5;white-space:normal;overflow-wrap:anywhere;word-break:break-word;">常见原因：通过未带 <code>--remote-debugging-port=0</code> 的普通快捷方式启动（或客户端自动更新重启后）。点击下方按钮仅补回标准调试参数并重启，<b>不开免 TUN、零改程序文件</b>。</div>
      <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
        <button id="btnRepairCdpRestart" type="button" class="btn primary">🔧 一键修复调试端口并重启</button>
        <button id="btnRepairCdpOnly" type="button" class="btn">仅修复快捷方式（下次生效）</button>
      </div>
      <div id="cdpRepairMsg" class="sub-txt"></div>
    </div>

    <div class="tabs">
      <button type="button" class="tab active" data-tab="wallpaper">外观</button>
      <button type="button" class="tab" data-tab="modules">模块<span id="tabConflictDot" class="tab-dot"></span></button>
      <button type="button" class="tab" data-tab="dashboard">仪表</button>
      <button type="button" class="tab" data-tab="ui">设置</button>
      <button type="button" class="tab" data-tab="subagent">子代理<span id="tabSubagentDot" class="tab-dot ok"></span></button>
      <button type="button" class="tab" data-tab="remote">远程<span id="tabImDot" class="tab-dot ok"></span></button>
      <button type="button" class="tab" data-tab="reveal">文件</button>
    </div>

    <!-- Tab 1: Humanized Appearance, Liquid Glass & Wallpapers -->
    <section id="tab-wallpaper" class="panel active">
      <div id="appearanceOffBanner" class="mod-off-banner">
        <span>🎨 <b>外观美化模块已禁用</b>（当前零样式注入，兼容其他主题插件）</span>
        <button type="button" class="btn primary" id="btnEnableAppearance">一键启用</button>
      </div>
      <div class="card">
        <h3>外观风格</h3>
        <div id="segTheme" class="seg">
          <button type="button" data-theme="auto">跟随系统</button>
          <button type="button" data-theme="light">☀ 浅色</button>
          <button type="button" data-theme="dark">🌙 深色</button>
        </div>
        <div id="segGlass" class="seg" style="margin-top:7px;">
          <button type="button" data-glass="liquid">💧 液态玻璃</button>
          <button type="button" data-glass="frosted">🧊 轻柔磨砂</button>
          <button type="button" data-glass="solid">■ 纯净实体</button>
        </div>
        <div class="toggle-row" style="margin-top:6px;">
          <div>
            <div class="toggle-title">阅读护眼玻璃底板</div>
            <div class="toggle-sub">为 AI 回复文字垫一层柔透玻璃，清晰护眼</div>
          </div>
          <input type="checkbox" data-setting="readingSurface" />
        </div>
      </div>

      <div class="card">
        <h3>一键氛围预设</h3>
        <div id="presetGrid" class="preset-grid"></div>
      </div>

      <div class="card">
        <h3>
          <span>壁纸与细节</span>
          <label class="btn primary" style="cursor:pointer;">
            + 选择图片
            <input id="wpUploadInput" type="file" accept="image/*" style="display:none;" />
          </label>
        </h3>
        <div class="filter-pills" id="wpFilters">
          <button type="button" class="f-pill active" data-filter="all">全部</button>
          <button type="button" class="f-pill" data-filter="light">☀ 浅色</button>
          <button type="button" class="f-pill" data-filter="dark">🌙 深色</button>
          <button type="button" class="f-pill" data-filter="custom">🖼 自选</button>
        </div>
        <div id="wpGrid" class="wp-grid"></div>
        <div id="wpUploadMsg" class="sub-txt" style="margin-top:5px;"></div>

        <details class="advanced">
          <summary><span>📥 拖放 / 本地路径导入</span></summary>
          <div id="wpDropzone" class="dropzone" style="margin-top:8px;">
            拖放图片到此处，或按 <b>Ctrl+V / ⌘V</b> 粘贴截图设为壁纸
          </div>
          <div class="row-actions" style="margin-top:6px;">
            <input id="wpPathInput" type="text" placeholder="或粘贴本地图片路径，如 C:\\Pictures\\bg.jpg" />
            <button id="btnImportPath" type="button" class="btn">导入</button>
          </div>
        </details>

        <details class="advanced">
          <summary><span>🔤 主题字体</span><span id="fontActiveBadge" class="muted" style="font-size:11px;margin-left:auto;">跟随主题</span></summary>
          <div id="fontGrid" class="font-grid" style="margin-top:8px;"></div>
          <div id="fontDescText" class="sub-txt" style="margin-top:6px;line-height:1.45;"></div>
          <div id="customFontRow" class="row-actions" style="display:none;margin-top:7px;">
            <input id="customFontInput" type="text" placeholder="输入本机字体名，如 霞鹜文楷、Maple Mono、PingFang SC" />
            <button id="btnApplyCustomFont" type="button" class="btn primary">应用</button>
          </div>
        </details>

        <details class="advanced">
          <summary><span>🎚️ 构图与画质微调</span></summary>
          <div class="sub-txt" style="margin:8px 0 5px;">构图焦点（人物壁纸推荐「偏上」）</div>
          <div id="segPos" class="seg">
            <button type="button" data-pos="top">偏上构图</button>
            <button type="button" data-pos="center">居中构图</button>
            <button type="button" data-pos="bottom">偏下构图</button>
          </div>
          <div class="slider-row">
            <div class="slider-head"><span>遮罩浓度（越低壁纸越清晰）</span><span id="valScrim">42%</span></div>
            <input id="rngScrim" type="range" min="0" max="90" step="2" value="42" />
          </div>
          <div class="slider-row">
            <div class="slider-head"><span>液态玻璃强度</span><span id="valGlass">78%</span></div>
            <input id="rngGlass" type="range" min="20" max="100" step="2" value="78" />
          </div>
          <div class="slider-row">
            <div class="slider-head"><span>壁纸背景模糊</span><span id="valBlur">0 px</span></div>
            <input id="rngBlur" type="range" min="0" max="20" step="1" value="0" />
          </div>
          <div class="slider-row">
            <div class="slider-head"><span>壁纸亮度</span><span id="valBright">100%</span></div>
            <input id="rngBright" type="range" min="50" max="130" step="2" value="100" />
          </div>
          <div class="slider-row">
            <div class="slider-head"><span>色彩饱和度</span><span id="valSat">108%</span></div>
            <input id="rngSat" type="range" min="60" max="150" step="2" value="108" />
          </div>
        </details>
      </div>
    </section>

    <!-- Tab 1B: Modular DIY & Plugin Conflict Detection -->
    <section id="tab-modules" class="panel">
      <div class="card">
        <h3>
          <span>🧩 功能模块</span>
          <span id="modEnabledCount" class="muted" style="font-size:11px;">11 / 14</span>
        </h3>
        <div class="filter-pills" id="modProfileBtns" style="margin-bottom:7px;">
          <button type="button" class="f-pill" data-mprof="full">✨ 全能满血</button>
          <button type="button" class="f-pill" data-mprof="smart-avoid">🛡️ 智能防冲突</button>
          <button type="button" class="f-pill" data-mprof="efficiency">⚡ 纯效率</button>
          <button type="button" class="f-pill" data-mprof="visual">🎨 纯美学</button>
        </div>
        <div id="modToggleList"></div>
      </div>

      <div class="card" id="officialVerCard">
        <h3>
          <span>🛡️ 兼容与冲突检测</span>
          <span id="cfStatusBadge" class="badge">扫描中...</span>
        </h3>
        <div class="sub-txt" id="cfSummaryText">仅检测实际产生页面注入冲突的插件。</div>
        <div class="row-actions" style="margin-top:8px;flex-wrap:wrap;">
          <button id="btnRescanConflicts" type="button" class="btn">↻ 重新扫描</button>
          <button id="btnAvoidAllConflicts" type="button" class="btn primary" style="display:none;">🛡️ 一键避让</button>
          <button id="btnOpenWizardModal" type="button" class="btn">✨ 模块向导</button>
        </div>
        <div id="cfActionMsg" class="sub-txt" style="margin-top:5px;"></div>
        <div id="cfConflictList" style="margin-top:8px;"></div>

        <details class="advanced">
          <summary><span>📊 扫描详情、版本健康与安全维护</span><span id="offVerBadge" class="badge" style="margin-left:auto;">检测中...</span></summary>
          <div class="stats-grid" style="margin-top:8px;">
            <div class="stat-box"><div class="stat-label">已扫描插件</div><div id="cfScanned" class="stat-val">0</div></div>
            <div class="stat-box"><div class="stat-label">活跃冲突</div><div id="cfActive" class="stat-val">0</div></div>
            <div class="stat-box"><div class="stat-label">已避让</div><div id="cfAvoided" class="stat-val">0</div></div>
            <div class="stat-box"><div class="stat-label">已停用重叠</div><div id="cfInactive" class="stat-val">0</div></div>
          </div>
          <div id="offVerMeta" class="sub-txt" style="margin-top:8px;line-height:1.5;">正在读取 Antigravity 官方客户端版本与页面 DOM 锚点健康状态...</div>
          <div class="row-actions" style="margin-top:8px;flex-wrap:wrap;">
            <button id="btnSafeMode" type="button" class="btn">🛡️ 安全模式（全部静音）</button>
            <button id="btnUninstallPlugin" type="button" class="btn" style="border-color:rgba(248,113,113,0.5);color:var(--agy-err);">🗑️ 一键彻底卸载本插件</button>
          </div>
          <label style="display:flex;align-items:center;gap:6px;margin-top:6px;font-size:11px;color:var(--agy-text-muted);cursor:pointer;user-select:none;">
            <input id="chkUninstallWipeData" type="checkbox" style="width:14px;height:14px;" />
            <span>卸载时同时清除个人设置与自定义壁纸（默认保留以便后续重装）</span>
          </label>
          <div id="offActionMsg" class="sub-txt" style="margin-top:5px;"></div>
          <details class="advanced" style="margin-top:8px;">
            <summary><span>已扫描插件明细</span></summary>
            <div id="cfPluginList" style="margin-top:8px;"></div>
          </details>
        </details>
      </div>
    </section>

    <!-- Tab 2: Context & Token Dashboard -->
    <section id="tab-dashboard" class="panel">
      <div class="card">
        <h3><span>当前会话上下文</span> <span id="ctxModel" class="muted"></span></h3>
        <div class="gauge-row">
          <svg width="64" height="64" viewBox="0 0 72 72">
            <circle cx="36" cy="36" r="29" fill="none" stroke="rgba(148,163,184,0.28)" stroke-width="6"/>
            <circle id="ctxArc" cx="36" cy="36" r="29" fill="none" stroke="#38bdf8" stroke-width="6"
              stroke-linecap="round" stroke-dasharray="182.2" stroke-dashoffset="182.2" transform="rotate(-90 36 36)"/>
            <text id="ctxPctText" x="36" y="40" text-anchor="middle" fill="currentColor" font-size="14" font-weight="700">0%</text>
          </svg>
          <div class="gauge-meta">
            <div id="ctxUsedMax" class="big-num">0 / 200K</div>
            <div id="ctxSubStats" class="sub-txt">缓存命中 — · 速率 —</div>
          </div>
        </div>
        <div class="toggle-row" style="margin-top:8px;border-top:1px solid var(--agy-border);padding-top:8px;">
          <div>
            <div class="toggle-title">超阈值自动压缩 (/compact)</div>
            <div class="toggle-sub">本轮结束后自动释放超限上下文</div>
          </div>
          <div style="display:flex;align-items:center;gap:8px;flex-shrink:0;">
            <button id="btnCompactNow" type="button" class="btn primary" style="padding:4px 9px;font-size:11px;">⚡ 立即压缩</button>
            <input type="checkbox" data-setting="autoCompactEnabled" />
          </div>
        </div>
        <div class="slider-row" style="margin-bottom:2px;">
          <div class="slider-head"><span>自动压缩触发阈值</span><span id="valAutoCompact">80%</span></div>
          <input id="rngAutoCompact" type="range" min="40" max="95" step="1" value="80" />
        </div>
        <details class="advanced">
          <summary><span>Token 构成明细</span></summary>
          <div class="stats-grid" style="margin-top:8px;">
            <div class="stat-box"><div class="stat-label">缓存读取</div><div id="ctxCached" class="stat-val">0</div></div>
            <div class="stat-box"><div class="stat-label">未缓存输入</div><div id="ctxUncached" class="stat-val">0</div></div>
            <div class="stat-box"><div class="stat-label">思考 Token</div><div id="ctxThink" class="stat-val">0</div></div>
            <div class="stat-box"><div class="stat-label">回复输出</div><div id="ctxReply" class="stat-val">0</div></div>
          </div>
        </details>
      </div>

      <div class="card">
        <h3>模型配额与重置时间</h3>
        <div id="quotaList" class="sub-txt">读取中...</div>
      </div>

      <div class="card">
        <h3><span>全局 Token 与美元</span> <span id="scannedConvs" class="muted"></span></h3>
        <div class="stats-grid">
          <div class="stat-box"><div class="stat-label">今日用量</div><div id="tokToday" class="stat-val">0</div><div id="usdToday" class="sub-txt">$0.00</div></div>
          <div class="stat-box"><div class="stat-label">近 7 天</div><div id="tokWeek" class="stat-val">0</div><div id="usdWeek" class="sub-txt">$0.00</div></div>
          <div class="stat-box"><div class="stat-label">近 30 天</div><div id="tokMonth" class="stat-val">0</div><div id="usdMonth" class="sub-txt">$0.00</div></div>
          <div class="stat-box"><div class="stat-label">累计总量</div><div id="tokAll" class="stat-val">0</div><div id="usdAll" class="sub-txt">$0.00</div></div>
        </div>
        <div id="dailyChart" class="daily-chart"></div>
        <details class="advanced">
          <summary><span>各模型用量分布</span></summary>
          <div id="modelUsageList" style="margin-top:8px;"></div>
        </details>
      </div>
    </section>

    <!-- Tab 3: Settings, Default Shortcut CDP Repair, Fallback No-TUN Proxy & Updates -->
    <section id="tab-ui" class="panel">
      <div class="card">
        <h3>界面与交互</h3>
        <div class="toggle-row">
          <div>
            <div class="toggle-title">自动汉化 Antigravity 界面</div>
            <div class="toggle-sub">智能跳过对话正文与代码块</div>
          </div>
          <input type="checkbox" data-setting="autoChinese" />
        </div>
        <div style="margin:2px 0 8px;">
          <div class="sub-txt" style="margin-bottom:5px;">插件自身界面语言</div>
          <div class="seg" id="segUiLang">
            <button type="button" data-uilang="auto">跟随汉化</button>
            <button type="button" data-uilang="zh-CN" data-i18n-skip="1">简体中文</button>
            <button type="button" data-uilang="en" data-i18n-skip="1">English</button>
          </div>
        </div>
        <div class="toggle-row">
          <div>
            <div class="toggle-title">Gemini 星尘模型滑条</div>
            <div class="toggle-sub">Shift 点击可唤出原生模型菜单</div>
          </div>
          <input type="checkbox" data-setting="geminiModelPicker" />
        </div>
        <div class="toggle-row">
          <div>
            <div class="toggle-title">实时思维链与步骤心跳</div>
            <div class="toggle-sub">长任务时实时显示当前思考与工具</div>
          </div>
          <input type="checkbox" data-setting="showLiveThoughtChain" />
        </div>
        <div class="toggle-row">
          <div>
            <div class="toggle-title">左侧栏「监控台」入口</div>
            <div class="toggle-sub">全屏查看 Token、费用与缓存节省</div>
          </div>
          <input type="checkbox" data-setting="showSidebarMonitor" />
        </div>
        <div class="toggle-row">
          <div>
            <div class="toggle-title">左下角配额与压缩状态卡</div>
            <div class="toggle-sub">常驻显示 5h/周倒计时与压缩控制</div>
          </div>
          <input type="checkbox" data-setting="showSidebarDock" />
        </div>
        <div class="toggle-row">
          <div>
            <div class="toggle-title">底栏快捷胶囊与浮窗</div>
            <div class="toggle-sub">在输入框底栏快速切换主题与用量</div>
          </div>
          <input type="checkbox" data-setting="showContextCapsule" />
        </div>
        <details class="advanced">
          <summary><span>底栏胶囊显示密度</span></summary>
          <div id="segCapsule" class="seg" style="margin-top:8px;">
            <button type="button" data-cap="auto">智能避让</button>
            <button type="button" data-cap="compact">极简图标</button>
            <button type="button" data-cap="full">完整数据</button>
          </div>
        </details>
      </div>

      <div class="card">
        <h3>快捷方式与网络代理</h3>
        <div class="sub-txt" style="line-height:1.5;">Antigravity 2.39+ 已原生支持系统代理，日常无需免 TUN；若仅需启用汉化/美化/仪表盘，修复默认快捷方式即可。</div>
        <div class="row-actions" style="margin-top:8px;flex-wrap:wrap;">
          <button id="btnTabRepairCdpOnly" type="button" class="btn primary">🔧 仅修复默认快捷方式</button>
          <button id="btnTabRepairCdpRestart" type="button" class="btn">⚡ 修复并重启</button>
        </div>
        <div id="tabCdpRepairMsg" class="sub-txt" style="margin-top:5px;"></div>

        <details class="advanced" id="noTunDrawer">
          <summary><span>🌐 免 TUN 代理兜底助手（旧版/异常备用）</span><span id="noTunBadge" class="badge" style="margin-left:auto;">未启用</span></summary>
          <div id="noTunCard" style="margin-top:8px;">
            <div class="sub-txt" id="noTunDesc">仅需保留普通「系统代理」，无需 TUN 虚拟网卡即可运行 Antigravity（不改程序文件、零底层注入）。</div>
            <div id="noTunMetaBox" style="margin-top:8px;padding:8px 10px;border-radius:10px;background:var(--agy-card-alt);border:1px solid var(--agy-border);font-size:11px;color:var(--agy-text-sub);line-height:1.6;"></div>

            <div class="toggle-row" style="margin-top:6px;">
              <div>
                <div class="toggle-title">启用免 TUN 代理模式</div>
                <div class="toggle-sub">启动时为底层 language_server 注入代理环境变量</div>
              </div>
              <input id="chkNoTunEnabled" type="checkbox" />
            </div>

            <div class="sub-txt" style="margin:6px 0 5px;">代理地址来源</div>
            <div id="segNoTunSource" class="seg" style="grid-template-columns:1fr 1fr;">
              <button type="button" data-src="auto">⚡ 自动跟随系统代理</button>
              <button type="button" data-src="manual">✏ 手动指定端口</button>
            </div>

            <div id="noTunManualRow" class="row-actions" style="margin-top:8px;">
              <input id="inpNoTunUrl" type="text" placeholder="如 http://127.0.0.1:7897（留空自动探测）" />
              <button id="btnProxyApply" type="button" class="btn primary">保存应用</button>
            </div>
            <div id="proxyPortChips" class="filter-pills" style="margin:7px 0 4px;"></div>

            <div class="toggle-row" style="margin-top:4px;">
              <div>
                <div class="toggle-title" id="noTunShortcutTitle">模式一：专属免 TUN 启动器 & 快捷方式接管（推荐）</div>
                <div class="toggle-sub" id="noTunShortcutSub">仅对 Antigravity 生效，零污染电脑其他软件；自动备份原快捷方式，关闭即还原</div>
              </div>
              <input id="chkNoTunShortcuts" type="checkbox" />
            </div>
            <div class="toggle-row" id="noTunStartMenuRow">
              <div>
                <div class="toggle-title" id="noTunStartMenuTitle">同时往「开始菜单」发一份快捷方式</div>
                <div class="toggle-sub" id="noTunStartMenuSub">在开始菜单程序目录同步生成「Antigravity (免 TUN).lnk」，支持 Win 键搜索直达与固定到开始屏幕</div>
              </div>
              <input id="chkNoTunStartMenu" type="checkbox" />
            </div>
            <div class="toggle-row">
              <div>
                <div class="toggle-title" id="noTunUserEnvTitle">模式二：同步到 Windows 用户级环境变量</div>
                <div class="toggle-sub" id="noTunUserEnvSub">写入 HTTP_PROXY / HTTPS_PROXY / NO_PROXY，让任务栏固定图标与命令行 agy 也直接免 TUN</div>
              </div>
              <input id="chkNoTunUserEnv" type="checkbox" />
            </div>

            <div class="row-actions" style="margin-top:9px;flex-wrap:wrap;">
              <button id="btnProxyTest" type="button" class="btn">🔍 测试代理连通性</button>
              <button id="btnProxyDesktop" type="button" class="btn">🖥 生成桌面图标</button>
              <button id="btnProxyRestart" type="button" class="btn primary">⚡ 重启进入免 TUN 模式</button>
              <button id="btnProxyRestore" type="button" class="btn">↩ 关闭免 TUN（保留汉化/仪表）</button>
              <button id="btnProxyRestoreFull" type="button" class="btn" title="完全恢复官方快捷方式原始空参数（含移除调试端口）">🧹 彻底还原（含调试端口）</button>
            </div>
            <div id="noTunMsg" class="sub-txt" style="margin-top:6px;"></div>

            <details class="advanced" style="margin-top:8px;">
              <summary><span>💻 命令行 CLI 代理与使用说明</span></summary>
              <div id="cliProxyBox" style="margin-top:8px;padding:9px 10px;border-radius:10px;background:var(--agy-card-alt);border:1px solid var(--agy-border);">
                <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;margin-bottom:4px;">
                  <span style="font-size:12px;font-weight:700;color:var(--agy-text);">💻 命令行 CLI 代理支持（agy / 终端）</span>
                  <span id="cliProxyBadge" class="badge">支持</span>
                </div>
                <div id="cliProxyDesc" class="sub-txt" style="line-height:1.5;">勾选上方「模式二：同步用户级环境变量」后，新开终端直接运行 CLI 即可自动走代理；若不想影响全局终端，也可复制下方单次命令或使用独立包装脚本 <code>agy-proxy</code>：</div>
                <div id="cliProxyCmd" style="margin-top:6px;padding:6px 8px;border-radius:8px;background:var(--agy-input-bg);border:1px solid var(--agy-border);font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:10.5px;color:var(--agy-text);word-break:break-all;user-select:all;"></div>
                <div class="row-actions" style="margin-top:6px;flex-wrap:wrap;">
                  <button id="btnCopyCliCmd" type="button" class="btn">📋 复制 CLI 代理命令</button>
                  <button id="btnCopyCliWrapper" type="button" class="btn">📋 复制 agy-proxy 脚本路径</button>
                </div>
              </div>
            </details>
          </div>
        </details>
      </div>

      <div class="card" id="updateCard">
        <h3>
          <span>版本与在线更新</span>
          <span id="updCurrentVer" class="muted"></span>
        </h3>
        <div id="updStatusText" class="sub-txt">自动检查 GitHub Releases 最新版，支持无损热更新。</div>
        <div id="updNotesBox" style="display:none;margin-top:8px;padding:8px 10px;border-radius:9px;background:var(--agy-card-alt);border:1px solid var(--agy-border);font-size:11px;color:var(--agy-text-sub);max-height:130px;overflow-y:auto;white-space:pre-wrap;line-height:1.45;"></div>
        <div class="row-actions" style="margin-top:8px;flex-wrap:wrap;">
          <button id="btnCheckUpdate" type="button" class="btn">检查更新</button>
          <button id="btnInstallUpdate" type="button" class="btn primary" style="display:none;">⚡ 一键更新并重载</button>
          <a id="lnkReleasePage" class="btn" href="https://github.com/hongyanmo/agy-beautify/releases" target="_blank" rel="noreferrer">GitHub Releases</a>
        </div>
        <div class="toggle-row" style="margin-top:8px;border-top:1px solid var(--agy-border);padding-top:8px;">
          <div>
            <div class="toggle-title">启动时自动检查更新</div>
          </div>
          <input type="checkbox" data-setting="autoCheckUpdate" />
        </div>
      </div>
    </section>

    <!-- Tab 4B: Multi-Backend External Subagent Control Panel -->
    <section id="tab-subagent" class="panel">
      <!-- Card 1: Clean Essentials for Multi-Backend External Subagent -->
      <div class="card">
        <h3>
          <span>🤖 多后端外部子代理省流</span>
          <span id="dshStatusBadge" class="badge">未开启</span>
        </h3>
        <div class="sub-txt" style="line-height:1.45;margin-bottom:8px;">
          默认关闭 · 零侵入官方通道，支持 DeepSeek CLI、官方 Codex CLI 与 OpenAI 兼容 API。
        </div>

        <div class="toggle-row" style="margin-top:2px;">
          <div>
            <div class="toggle-title">1. 开启当前会话外部子代理</div>
            <div class="toggle-sub">开启后可由子模型分担读代码/写代码；关闭即物理硬拦截恢复纯主模型</div>
          </div>
          <input id="chkExtSessionEnabled" type="checkbox" />
        </div>

        <div style="margin-top:10px;">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;margin-bottom:5px;">
            <span style="font-size:11.5px;font-weight:700;color:var(--agy-text);">2. 选择子代理引擎</span>
            <span id="dshEnvBadge" class="badge">检测中...</span>
          </div>
          <div id="segExtBackend" class="seg">
            <button type="button" data-backend="deepseek-harness" class="active">⚡ DSH</button>
            <button type="button" data-backend="codex-cli">🧬 Codex</button>
            <button type="button" data-backend="openai-api">🔌 API</button>
          </div>

          <!-- Context Panel: Official OpenAI Codex CLI -->
          <div id="extCodexPanel" style="display:none;margin-top:7px;padding:8px 9px;border-radius:10px;background:var(--agy-card-alt);border:1px solid var(--agy-border);">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;margin-bottom:4px;">
              <span style="font-size:11.5px;font-weight:700;color:var(--agy-text);">🧬 官方 OpenAI Codex CLI（最稳零风险）</span>
              <span id="codexStatusBadge" class="badge">检测中</span>
            </div>
            <div id="codexEnvSummary" class="sub-txt" style="line-height:1.45;">正在扫描本机 codex CLI...</div>
            <div class="sub-txt" style="margin-top:4px;line-height:1.4;opacity:.9;">
              🛡️ 直接调用用户本机官方 <code>codex exec --json</code>，不读取也不转发任何 OpenAI Token。安装：<code>npm i -g @openai/codex &amp;&amp; codex login</code>
            </div>
            <div class="row-actions" style="margin-top:6px;">
              <input id="inpExtCodexPath" type="text" placeholder="自定义 codex 路径（留空自动探测）" />
              <button id="btnExtSaveCodexPath" type="button" class="btn">保存</button>
              <button id="btnExtRescanCodex" type="button" class="btn">↻ 扫描</button>
            </div>
          </div>

          <!-- Context Panel: Generic OpenAI-Compatible API -->
          <div id="extApiPanel" style="display:none;margin-top:7px;padding:8px 9px;border-radius:10px;background:var(--agy-card-alt);border:1px solid var(--agy-border);">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;margin-bottom:4px;">
              <span style="font-size:11.5px;font-weight:700;color:var(--agy-text);">🔌 通用 OpenAI 兼容 API（内置沙箱工具循环）</span>
              <span id="apiConnCountBadge" class="badge">0 个连接</span>
            </div>
            <div id="extApiConnList" class="sub-txt" style="margin-bottom:6px;">暂无已保存连接，可点下方快捷预设快速填入。</div>
            <div id="extApiPresetPills" class="filter-pills" style="margin-bottom:6px;">
              <button type="button" class="f-pill" data-apipreset="deepseek">DeepSeek</button>
              <button type="button" class="f-pill" data-apipreset="openai">OpenAI</button>
              <button type="button" class="f-pill" data-apipreset="openrouter">OpenRouter</button>
              <button type="button" class="f-pill" data-apipreset="siliconflow">硅基流动</button>
              <button type="button" class="f-pill" data-apipreset="ollama">本地 Ollama</button>
              <button type="button" class="f-pill" data-apipreset="lmstudio">LM Studio</button>
            </div>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:5px;margin-bottom:5px;">
              <input id="inpApiConnName" type="text" placeholder="连接名称（如 OpenRouter）" />
              <select id="selApiWireApi" class="dsh-select">
                <option value="auto">协议：自动判断</option>
                <option value="chat">Chat Completions</option>
                <option value="responses">Responses API</option>
              </select>
            </div>
            <input id="inpApiConnUrl" type="text" placeholder="Base URL（如 https://api.openai.com/v1 或 http://127.0.0.1:11434/v1）" style="width:100%;margin-bottom:5px;" />
            <div style="display:grid;grid-template-columns:1fr auto;gap:5px;margin-bottom:5px;">
              <input id="inpApiConnKey" type="password" placeholder="API Key（0600 独立保存，本地 Ollama 可留空）" autocomplete="off" />
              <select id="selApiEffort" class="dsh-select" style="width:92px;">
                <option value="">推理：默认</option>
                <option value="none">none</option>
                <option value="low">low</option>
                <option value="medium">medium</option>
                <option value="high">high</option>
                <option value="xhigh">xhigh</option>
                <option value="max">max</option>
              </select>
            </div>
            <input id="inpApiManualModels" type="text" placeholder="模型 ID（逗号分隔，留空或点下方自动拉取 /models）" style="width:100%;margin-bottom:6px;" />
            <div class="row-actions" style="flex-wrap:wrap;">
              <button id="btnApiDiscover" type="button" class="btn">🔍 拉取 /models</button>
              <button id="btnApiSave" type="button" class="btn primary">💾 保存连接并选用</button>
            </div>
            <div id="extApiMsg" class="sub-txt" style="margin-top:4px;"></div>
          </div>

          <div style="margin-top:8px;">
            <div class="sub-txt" style="margin-bottom:4px;">3. 选择当前默认子模型并一键测通</div>
            <div class="row-actions" style="gap:6px;">
              <select id="selExtDefaultModel" class="dsh-select" style="flex:1;min-width:0;"></select>
              <button id="btnExtPing" type="button" class="btn primary" style="white-space:nowrap;">⚡ 测通</button>
            </div>
            <div id="dshPingMsg" class="sub-txt" style="margin-top:5px;"></div>
          </div>
        </div>

        <div style="margin-top:10px;">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;margin-bottom:5px;">
            <span style="font-size:11.5px;font-weight:700;color:var(--agy-text);">4. 选择工作模式（自动配好权限与策略）</span>
            <span id="dshPermBadge" class="badge ok">只读调研</span>
          </div>
          <div id="segExtSimpleMode" class="seg">
            <button type="button" data-smode="research">🔍 只读调研</button>
            <button type="button" data-smode="code">🛠️ 编码+单测</button>
            <button type="button" data-smode="auto">⚡ 全自动放权</button>
          </div>
          <div id="dshSimpleModeDesc" class="sub-txt" style="margin-top:4px;line-height:1.4;"></div>
        </div>

        <div style="margin-top:10px;">
          <div style="font-size:11.5px;font-weight:700;color:var(--agy-text);margin-bottom:2px;">🎯 一键编排配方（点一下填入对话框，省去手写提示词）</div>
          <div class="recipe-grid">
            <button type="button" class="recipe-btn" data-side-recipe="research">🔍 双路源码调研</button>
            <button type="button" class="recipe-btn" data-side-recipe="code-test">🛠️ 编码+单测并行</button>
            <button type="button" class="recipe-btn" data-side-recipe="debug">🐛 Bug 根因排查</button>
          </div>
          <div id="dshRecipeMsg" class="sub-txt" style="margin-top:4px;"></div>
        </div>

        <div id="dshBreakerBanner" class="dsh-breaker" style="margin-top:8px;"></div>
      </div>

      <!-- Card 2: Live Subagent Execution Monitor -->
      <div class="card">
        <h3>
          <span>📡 实时运行监控</span>
          <button id="btnExtClearJobs" type="button" class="btn">清空历史</button>
        </h3>
        <div id="dshJobList" class="sub-txt">暂无执行记录。点上方「一键编排配方」填入提示词即可开始协作。</div>
        <details class="advanced">
          <summary><span>运行统计明细</span></summary>
          <div class="stats-grid" style="margin-top:8px;">
            <div class="stat-box"><div class="stat-label">有效调度</div><div id="dshStatConvRuns" class="stat-val">0</div></div>
            <div class="stat-box"><div class="stat-label">外部 Token</div><div id="dshStatTotalTok" class="stat-val">0</div></div>
            <div class="stat-box"><div class="stat-label">输入缓存命中</div><div id="dshStatCachePct" class="stat-val">0%</div><div id="dshStatCacheSub" style="font-size:9.5px;color:var(--agy-text-sub);margin-top:2px;">不含 Ping</div></div>
            <div class="stat-box"><div class="stat-label">运行中</div><div id="dshStatRunning" class="stat-val">0</div></div>
          </div>
        </details>
      </div>

      <!-- Card 3: All Advanced & Geek Controls Neatly Folded Away by Default -->
      <div class="card">
        <details class="advanced" style="margin-top:0;border-top:none;padding-top:0;">
          <summary style="font-weight:700;font-size:12px;">⚙️ 进阶与极客选项（CLI 环境 / 策略 / 并发 / 手动派发 / API Key）</summary>

          <div id="dshConvBindBox" class="dsh-meta-box" style="margin-top:8px;">正在检测当前活跃会话...</div>
          <div id="dshEnvBox" class="dsh-meta-box" style="margin-top:6px;">正在自动扫描 DeepSeek Harness CLI...</div>
          <div class="row-actions" style="margin-top:7px;flex-wrap:wrap;">
            <button id="btnExtDetect" type="button" class="btn">↻ 刷新桌面模型</button>
            <button id="btnExtLaunchDesktop" type="button" class="btn">🔐 打开 DeepSeek Harness</button>
          </div>

          <div class="toggle-row" style="margin-top:8px;">
            <div>
              <div class="toggle-title">新建会话默认开启（全局模式）</div>
              <div class="toggle-sub">关闭时需在每个会话手动开启</div>
            </div>
            <input id="chkExtGlobalEnabled" type="checkbox" />
          </div>
          <div class="toggle-row">
            <div>
              <div class="toggle-title">在对话底栏挂载「🤖 DSH」快捷浮窗</div>
              <div class="toggle-sub">方便在对话框内快速拨动开关与看实时日志</div>
            </div>
            <input id="chkExtModuleEnabled" type="checkbox" />
          </div>
          <div class="toggle-row">
            <div>
              <div class="toggle-title">♻️ 自动复用热会话（保持 75%–95% KV 缓存）</div>
              <div class="toggle-sub" id="dshWarmSessionsTxt">当前无活跃热会话</div>
            </div>
            <input id="chkExtAutoReuse" type="checkbox" checked />
          </div>
          <div style="margin-top:4px;text-align:right;">
            <button id="btnExtResetSessions" type="button" class="btn" style="padding:2px 8px;font-size:10.5px;">🧹 清空热会话</button>
          </div>

          <div class="sub-txt" style="margin:9px 0 4px;">筛选模型来源</div>
          <div id="dshModelFilterPills" class="filter-pills">
            <button type="button" class="f-pill" data-mfilter="free">🟢 仅 0x 免费</button>
            <button type="button" class="f-pill active" data-mfilter="desktop">🖥 全部桌面模型</button>
            <button type="button" class="f-pill" data-mfilter="all">📦 含官方账号/API</button>
          </div>

          <div class="sub-txt" style="margin:9px 0 4px;">细粒度沙箱权限上限</div>
          <div id="segExtPerm" class="seg">
            <button type="button" data-perm="read-only">🔒 只读</button>
            <button type="button" data-perm="workspace-write">📁 可写</button>
            <button type="button" data-perm="danger-full-access">⚡ 自动</button>
          </div>

          <div class="sub-txt" style="margin:9px 0 4px;">主模型编排模型策略</div>
          <div id="segExtRouting" class="seg">
            <button type="button" data-route="orchestrator-free">🤖 免费白名单</button>
            <button type="button" data-route="user-locked">🔒 严格锁定</button>
            <button type="button" data-route="orchestrator-any">✨ 桌面全开放</button>
          </div>
          <div id="dshRoutingDesc" class="sub-txt" style="margin-top:4px;"></div>

          <div class="sub-txt" style="margin:9px 0 4px;">主模型编排倾向</div>
          <div id="segExtOrchMode" class="seg">
            <button type="button" data-omode="balanced">⚖️ 均衡</button>
            <button type="button" data-omode="aggressive">🚀 极限省流</button>
            <button type="button" data-omode="manual">🖐️ 按需</button>
          </div>
          <div id="dshOrchModeDesc" class="sub-txt" style="margin-top:4px;"></div>

          <div class="slider-row" style="margin-top:9px;">
            <div class="slider-head"><span>最大并发子代理数</span><span id="valExtConc">2 路</span></div>
            <input id="rngExtConc" type="range" min="1" max="3" step="1" value="2" />
          </div>
          <div class="slider-row">
            <div class="slider-head"><span>防风控错峰间隔</span><span id="valExtCool">2 s</span></div>
            <input id="rngExtCool" type="range" min="0" max="15" step="1" value="2" />
          </div>
          <div class="slider-row">
            <div class="slider-head"><span>单次任务超时上限</span><span id="valExtTimeout">360 s</span></div>
            <input id="rngExtTimeout" type="range" min="60" max="600" step="30" value="360" />
          </div>

          <div style="margin-top:10px;padding:8px 9px;border-radius:10px;background:var(--agy-card-alt);border:1px solid var(--agy-border);">
            <div style="font-size:11px;font-weight:700;margin-bottom:6px;color:var(--agy-text);">🎯 手动指定角色与子模型直接派发</div>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-bottom:6px;">
              <select id="selExtRunRole" class="dsh-select"></select>
              <select id="selExtRunPerm" class="dsh-select">
                <option value="">权限：跟随上限</option>
                <option value="read-only">🔒 本次只读</option>
                <option value="workspace-write">📁 本次可写</option>
              </select>
            </div>
            <select id="selExtRunModel" class="dsh-select" style="margin-bottom:6px;"></select>
            <div id="dshRunRoleHint" class="sub-txt" style="display:none;margin-bottom:6px;line-height:1.4;"></div>
            <div id="dshResumeTagRow" style="display:none;align-items:center;justify-content:space-between;gap:6px;margin-bottom:6px;padding:4px 7px;border-radius:7px;background:rgba(56,189,248,0.12);border:1px solid rgba(56,189,248,0.34);font-size:10.5px;">
              <span id="dshResumeTagTxt">续接会话：</span>
              <button id="btnExtClearResume" type="button" class="btn" style="padding:2px 6px;font-size:10px;">改为新建</button>
            </div>
            <div class="row-actions">
              <input id="inpExtQuickTask" type="text" placeholder="输入指令直接派发给所选子模型（回车发送）..." />
              <button id="btnExtQuickRun" type="button" class="btn primary">🚀 派发</button>
            </div>
          </div>

          <details class="advanced" style="margin-top:8px;">
            <summary>✍️ 自定义编排规则 & 🎭 角色专属模型</summary>
            <textarea id="txtExtDirective" rows="2" style="width:100%;margin-top:6px;border:1px solid var(--agy-border);background:var(--agy-card-alt);color:var(--agy-text);border-radius:8px;padding:6px 8px;font-size:11px;font-family:inherit;resize:vertical;outline:none;" placeholder="留空则使用默认黄金编排协议..."></textarea>
            <div class="row-actions" style="margin-top:5px;">
              <button id="btnExtSaveDirective" type="button" class="btn primary">保存规则</button>
              <span id="dshDirectiveMsg" class="sub-txt"></span>
            </div>
            <div class="toggle-row" style="margin-top:8px;">
              <div>
                <div class="toggle-title">🎨 生图渠道模式</div>
                <div class="toggle-sub">默认不锁定；外部子代理锁定生图/改图必派生图设计员 (image)；Gemini 网页端锁定必派内置浏览器子代理操作 Gemini 网页生图</div>
              </div>
              <select id="selExtImageChannelMode" class="dsh-select">
                <option value="default">默认（不锁定）</option>
                <option value="dsh-image">🎨 锁定外部子代理（Codex / 生图设计员）</option>
                <option value="gemini-web">🌐 锁定 Gemini 网页端（内置浏览器子代理）</option>
              </select>
            </div>
            <div id="dshRoleGrid" style="margin-top:8px;"></div>
            <div id="dshRoleTools" class="dsh-role-tools"><button id="btnExtAddRole" type="button" class="btn">➕ 添加自定义角色</button><span id="dshRoleMsg" class="sub-txt"></span></div>
            <div id="dshRoleEditor" class="dsh-role-editor">
              <div id="dshRoleEditorTitle" style="font-size:11px;font-weight:700;margin-bottom:6px;">新增自定义角色</div>
              <div class="dsh-role-editor-grid">
                <input id="inpExtRoleIcon" type="text" maxlength="6" placeholder="图标，如 🎨" />
                <input id="inpExtRoleId" type="text" maxlength="48" placeholder="英文 ID，如 image_art" />
                <input id="inpExtRoleName" type="text" maxlength="24" placeholder="名称" />
                <select id="selExtRolePerm" class="dsh-select">
                  <option value="read-only">🔒 只读</option>
                  <option value="workspace-write">📁 可写</option>
                  <option value="danger-full-access">⚡ 自动</option>
                </select>
              </div>
              <select id="selExtRoleModel" class="dsh-select"></select>
              <textarea id="txtExtRolePrompt" rows="2" placeholder="可选：该角色专属提示词（每次派发首轮自动注入，<=600字）..."></textarea>
              <div class="row-actions">
                <button id="btnExtSaveRole" type="button" class="btn primary">保存角色</button>
                <button id="btnExtCancelRole" type="button" class="btn">取消</button>
              </div>
            </div>
          </details>

          <details class="advanced" style="margin-top:8px;">
            <summary>🔑 独立 DeepSeek API Key & 自定义 CLI 路径</summary>
            <div class="sub-txt" style="margin:6px 0 4px;">独立 API Key（仅走 deepseek-official 付费通道时需要；桌面免费模型无需填）</div>
            <div class="row-actions">
              <input id="inpExtApiKey" type="password" placeholder="sk-...（留空清空）" autocomplete="off" />
              <button id="btnExtSaveKey" type="button" class="btn primary">保存 Key</button>
              <button id="btnExtClearKey" type="button" class="btn">清除</button>
            </div>
            <div id="dshKeyMsg" class="sub-txt" style="margin-top:4px;"></div>
            <div class="sub-txt" style="margin:8px 0 4px;">自定义模型 ID（支持 <code>provider::model</code>，如 <code>deepseek-official::deepseek-flash</code> 或 <code>deepseek-account::deepseek-v4-pro</code>）</div>
            <div class="row-actions">
              <input id="inpExtCustomModel" type="text" placeholder="deepseek-official::deepseek-flash" />
              <button id="btnExtSaveCustomModel" type="button" class="btn">应用模型</button>
            </div>
            <div id="dshCustomModelMsg" class="sub-txt" style="margin-top:4px;"></div>
            <div class="sub-txt" style="margin:8px 0 4px;">自定义 dsh CLI 或 DeepSeek Harness 安装路径（留空自动探测）</div>
            <div class="row-actions">
              <input id="inpExtDshPath" type="text" placeholder="如 E:\\dsh 或 /usr/local/bin/dsh" />
              <button id="btnExtSavePath" type="button" class="btn">保存路径</button>
            </div>
          </details>

          <details class="advanced" style="margin-top:8px;" id="dshAttrCard">
            <summary>🧭 主模型 vs DSH 协同分工账单（<span id="dshTriggerBadge">等待记录</span>）</summary>
            <div class="attr-grid" style="margin-top:7px;">
              <div class="attr-box main">
                <div class="attr-title"><span>🧠 主模型直做</span><span id="attrMainModel" class="muted" style="font-size:10px;">-</span></div>
                <div id="attrMainTok" class="attr-num">0 tok</div>
                <div id="attrMainSub" class="attr-sub">新输入 0 · 输出 0 · $0.0000</div>
                <div id="attrMainCats" class="attr-chips"></div>
              </div>
              <div class="attr-box dsh">
                <div class="attr-title"><span>🤖 DSH 子代理</span><span id="attrDshRuns" class="muted" style="font-size:10px;">0 次</span></div>
                <div id="attrDshTok" class="attr-num">0 tok</div>
                <div id="attrDshSub" class="attr-sub">主动 0 / 手动 0 · 缓存 --</div>
                <div id="attrDshCats" class="attr-chips"></div>
              </div>
            </div>
            <div class="attr-bar-wrap">
              <div id="attrBarMain" class="attr-bar-main" style="width:100%;"></div>
              <div id="attrBarDsh" class="attr-bar-dsh" style="width:0%;"></div>
            </div>
            <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;font-size:10.3px;color:var(--agy-text-sub);margin-bottom:5px;">
              <span id="attrSplitTxt">主模型 100% / DSH 分担 0%</span>
              <button id="btnCopyTaskMonitor" type="button" class="btn" style="padding:2px 7px;font-size:10.5px;">📋 复制账单</button>
            </div>
            <div id="dshAttrTimeline" class="attr-tl"><div class="sub-txt">当前会话尚无记录。</div></div>
          </details>
        </details>
      </div>
    </section>

    <!-- Tab 4C: Module #14 Zero-Dependency IM Remote Bridge (Feishu & WeCom Smart Robot) -->
    <section id="tab-remote" class="panel">
      <div class="card">
        <h3>
          <span>📱 手机扫码远程控制 Antigravity</span>
          <span id="imGlobalBadge" class="badge">未开启</span>
        </h3>
        <div class="sub-txt" style="line-height:1.45;">
          纯原生免公网 IP · 后台静默投递，切对话不打扰电脑桌面。
        </div>

        <div class="qr-btn-grid">
          <button id="btnImQrFeishu" type="button" class="qr-cta-btn">
            <span class="qr-cta-title">📷 飞书扫码一键绑定</span>
            <span class="qr-cta-sub">扫码建机器人 · 自动认主</span>
          </button>
          <button id="btnImQrWecom" type="button" class="qr-cta-btn wecom">
            <span class="qr-cta-title">📷 企微扫码一键绑定</span>
            <span class="qr-cta-sub">智能机器人 · 免填密钥</span>
          </button>
        </div>

        <div class="qr-status-row">
          <div class="qr-status-pill">
            <span style="font-weight:600;">🪶 飞书</span>
            <span id="imFeishuQuickBadge" class="badge">未连接</span>
          </div>
          <div class="qr-status-pill">
            <span style="font-weight:600;">💼 企微</span>
            <span id="imWecomQuickBadge" class="badge">未连接</span>
          </div>
        </div>

        <div id="imTargetConvBar" style="margin:6px 0 8px;padding:7px 9px;border-radius:10px;background:rgba(99,102,241,0.09);border:1px solid rgba(129,140,248,0.34);">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;">
            <span id="imTargetConvModeLbl" style="font-size:10.5px;font-weight:700;color:var(--agy-text-sub);">🔇 当前后台遥控对话</span>
            <div style="display:flex;align-items:center;gap:5px;">
              <span id="imTargetConvMeta" class="badge">检测中</span>
              <button id="btnImUnpinConv" type="button" class="btn" style="display:none;padding:2px 6px;font-size:10px;">🔓 取消锁定</button>
            </div>
          </div>
          <div id="imTargetConvTitle" style="font-size:12px;font-weight:700;color:var(--agy-text);margin-top:3px;word-break:break-word;">后台静默运行 · 默认跟随桌面当前对话</div>
          <div class="sub-txt" style="margin-top:2px;line-height:1.4;">
            手机发 <code>/use 序号</code> 仅在后台静默切换（不切电脑画面） · <code>/new 需求</code> 后台新建 · <code>/use auto</code> 恢复跟随
          </div>
        </div>

        <div id="imQrStage" class="qr-stage">
          <div style="display:flex;align-items:center;justify-content:space-between;width:100%;gap:6px;">
            <span id="imQrTitle" style="font-size:12px;font-weight:700;color:var(--agy-text);">📷 手机扫码绑定</span>
            <span id="imQrCountdown" class="badge warn">等待扫码</span>
          </div>
          <div id="imQrFrame" class="qr-frame" style="display:none;"></div>
          <div id="imQrMsg" class="sub-txt" style="line-height:1.5;max-width:340px;">正在准备二维码...</div>
          <div class="row-actions" style="justify-content:center;flex-wrap:wrap;margin-top:8px;">
            <button id="btnImQrRefresh" type="button" class="btn">↻ 刷新二维码</button>
            <a id="lnkImQrBackup" class="btn" href="#" target="_blank" rel="noopener" style="display:none;">🔗 浏览器打开</a>
            <button id="btnImQrCancel" type="button" class="btn">✕ 收起</button>
          </div>
        </div>

        <div id="imFeishuChatBar" style="display:none;margin:6px 0 8px;padding:7px 9px;border-radius:10px;background:rgba(16,185,129,0.09);border:1px solid rgba(52,211,153,0.34);">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;">
            <span style="font-size:11px;font-weight:600;color:var(--agy-text);">🪶 飞书机器人已就绪，扫码直达聊天窗</span>
            <button id="btnImToggleChatQr" type="button" class="btn" style="padding:3px 8px;font-size:10.5px;">显示聊天码</button>
          </div>
          <div id="imFeishuChatQrWrap" style="display:none;text-align:center;margin-top:8px;">
            <div id="imFeishuChatQrFrame" class="qr-frame"></div>
            <div class="sub-txt">用手机飞书扫一扫即可直接打开机器人对话窗口</div>
          </div>
        </div>

        <div class="toggle-row">
          <div>
            <div class="toggle-title">启用远程桥接模块（总开关）</div>
            <div class="toggle-sub">关闭即断开长连接与推送</div>
          </div>
          <input id="chkImBridgeEnabled" type="checkbox" />
        </div>
        <details class="advanced">
          <summary><span>🔔 通知策略与绑定管理</span></summary>
          <div class="toggle-row" style="margin-top:6px;">
            <div><div class="toggle-title">✅ 长任务完成时自动推送结果摘要与配额</div></div>
            <input id="chkImNotifyDone" type="checkbox" checked />
          </div>
          <div class="toggle-row">
            <div><div class="toggle-title">⚠️ 检测到等待审批弹窗时立刻告警（可回复 /approve 放行）</div></div>
            <input id="chkImNotifyApproval" type="checkbox" checked />
          </div>
          <div class="row-actions" style="margin-top:8px;flex-wrap:wrap;justify-content:space-between;">
            <span id="imBoundSummary" class="sub-txt">已绑定账号：飞书 0 · 企微 0</span>
            <div style="display:flex;gap:6px;">
              <button id="btnImTestPush" type="button" class="btn">🔔 发测试通知</button>
              <button id="btnImClearBind" type="button" class="btn">🧹 清空绑定</button>
            </div>
          </div>
        </details>
        <div id="imActionMsg" class="sub-txt" style="margin-top:5px;"></div>
      </div>

      <div class="card">
        <details class="advanced" style="margin-top:0;border-top:none;padding-top:0;">
          <summary style="font-weight:700;font-size:11.5px;">🔧 已有机器人？手动填写凭据 & 6 位安全配对码</summary>

          <div class="pair-box" style="margin-top:8px;">
            <div>
              <div style="font-size:11px;font-weight:700;color:var(--agy-text);">🔑 6 位安全配对码（手动添加/换绑账号）</div>
              <div id="imPairSub" class="sub-txt" style="margin-top:2px;">点右侧生成 6 位配对码后，直接发给飞书/企微机器人即自动绑定</div>
            </div>
            <div style="display:flex;flex-direction:column;align-items:flex-end;gap:4px;">
              <div id="imPairCodeBox" class="pair-code" style="display:none;">------</div>
              <button id="btnImGenPair" type="button" class="btn primary" style="white-space:nowrap;">🔑 生成配对码</button>
            </div>
          </div>

          <div style="margin-top:10px;padding-top:9px;border-top:1px solid var(--agy-border);">
            <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:4px;">
              <span style="font-size:11.5px;font-weight:700;color:var(--agy-text);">🪶 飞书机器人（手动凭据）</span>
              <span id="imFeishuBadge" class="badge">未连接</span>
            </div>
            <div class="toggle-row" style="margin-bottom:6px;">
              <div>
                <div class="toggle-title">启用飞书双向长连接</div>
                <div class="toggle-sub">纯 Node 原生解析 <code>pbbp2</code> 长连接帧，免装 SDK</div>
              </div>
              <input id="chkImFeishuEnabled" type="checkbox" />
            </div>
            <div style="display:grid;grid-template-columns:1fr auto;gap:6px;margin-bottom:6px;">
              <input id="inpImFeishuAppId" type="text" placeholder="飞书 App ID（cli_xxxxxxxx）" />
              <select id="selImFeishuDomain" class="dsh-select" style="width:96px;">
                <option value="feishu">飞书国内</option>
                <option value="lark">Lark 国际</option>
              </select>
            </div>
            <div class="row-actions">
              <input id="inpImFeishuSecret" type="password" placeholder="App Secret（本地 0600 独立保存）" autocomplete="off" />
              <button id="btnImSaveFeishu" type="button" class="btn primary" style="white-space:nowrap;">保存并连接</button>
            </div>
            <div id="imFeishuErr" class="sub-txt" style="margin-top:5px;color:var(--agy-err);"></div>
            <details class="advanced" style="margin-top:6px;">
              <summary>📖 手动创建飞书机器人 3 步指南</summary>
              <div class="sub-txt" style="margin-top:5px;line-height:1.55;">
                1. 前往 <b>open.feishu.cn</b> 创建「企业自建应用」→ 添加「机器人」，复制 <code>App ID</code> 与 <code>App Secret</code>；<br/>
                2. 权限管理开通 <code>im:message</code>、<code>im:message:send_as_bot</code>、<code>im:resource</code>；<br/>
                3. 事件与回调选择 <b>「使用长连接接收事件」</b>，订阅 <code>im.message.receive_v1</code> 并发布上线。
              </div>
            </details>
          </div>

          <div style="margin-top:10px;padding-top:9px;border-top:1px solid var(--agy-border);">
            <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:4px;">
              <span style="font-size:11.5px;font-weight:700;color:var(--agy-text);">💼 企业微信智能机器人（手动凭据）</span>
              <span id="imWecomBadge" class="badge">未连接</span>
            </div>
            <div class="toggle-row" style="margin-bottom:6px;">
              <div>
                <div class="toggle-title">启用企业微信智能机器人长连接</div>
                <div class="toggle-sub">直连 <code>wss://openws.work.weixin.qq.com</code>，免加解密、支持发截屏</div>
              </div>
              <input id="chkImWecomEnabled" type="checkbox" />
            </div>
            <div style="margin-bottom:6px;">
              <input id="inpImWecomBotId" type="text" placeholder="智能机器人 Bot ID" style="width:100%;" />
            </div>
            <div class="row-actions">
              <input id="inpImWecomSecret" type="password" placeholder="长连接专用 Secret（本地 0600 独立保存）" autocomplete="off" />
              <button id="btnImSaveWecom" type="button" class="btn primary" style="white-space:nowrap;">保存并连接</button>
            </div>
            <div id="imWecomErr" class="sub-txt" style="margin-top:5px;color:var(--agy-err);"></div>
            <details class="advanced" style="margin-top:6px;">
              <summary>📖 手动创建企微智能机器人 3 步指南</summary>
              <div class="sub-txt" style="margin-top:5px;line-height:1.55;">
                1. 企业微信「工作台 → 智能机器人」→ 创建机器人 → <b>API 模式创建</b>；<br/>
                2. 连接方式勾选 <b>「使用长连接」</b>，复制生成的 <code>Bot ID</code> 与 <code>Secret</code>；<br/>
                3. 保存连接后发 6 位配对码即可绑定（同一 Bot ID 同时仅允许 1 条在线长连接）。
              </div>
            </details>
          </div>
        </details>
      </div>

      <div class="card">
        <details class="advanced" style="margin-top:0;border-top:none;padding-top:0;">
          <summary style="font-weight:700;font-size:11.5px;">🔔 可选：单向群机器人 Webhook & 实时收发日志</summary>
          <div class="toggle-row" style="margin-top:7px;">
            <div>
              <div class="toggle-title">同时推送至群机器人 Webhook</div>
              <div class="toggle-sub">自动识别飞书 / 企业微信 / 钉钉群机器人 URL（10 秒单向通知）</div>
            </div>
            <input id="chkImWebhookEnabled" type="checkbox" />
          </div>
          <div class="row-actions" style="margin-top:6px;">
            <input id="inpImWebhookUrl" type="password" placeholder="粘贴飞书 / 企微 / 钉钉群机器人 Webhook URL" autocomplete="off" />
            <button id="btnImSaveWebhook" type="button" class="btn primary" style="white-space:nowrap;">保存</button>
          </div>
          <div id="imWebhookStatus" class="sub-txt" style="margin-top:4px;"></div>

          <div style="font-size:11px;font-weight:700;margin:10px 0 4px;color:var(--agy-text);">📋 最近桥接日志</div>
          <div id="imBridgeLogs" class="im-log-box">暂无日志。</div>
        </details>
      </div>
    </section>

    <!-- Tab 4: Right-Click Reveal File & Side-Panel Office Preview -->
    <section id="tab-reveal" class="panel">
      <div class="card">
        <h3>文档预览与右键定位</h3>
        <div class="toggle-row">
          <div>
            <div class="toggle-title">侧边栏 Office 文档预览</div>
            <div class="toggle-sub">支持 .docx / .xlsx / .pptx / .csv 实时渲染</div>
          </div>
          <input type="checkbox" data-setting="officePreviewEnabled" />
        </div>
        <div class="toggle-row">
          <div>
            <div class="toggle-title">启用文件右键定位（Open in Folder）</div>
            <div class="toggle-sub">覆盖文件胶囊、Markdown 表格、Artifact 与文件树</div>
          </div>
          <input type="checkbox" data-setting="revealEnabled" />
        </div>
        <details class="advanced">
          <summary><span>右键菜单细项设置</span></summary>
          <div class="toggle-row" style="margin-top:6px;">
            <div><div class="toggle-title">识别回复中的行内代码路径</div></div>
            <input type="checkbox" data-setting="revealDetectCodePaths" />
          </div>
          <div class="toggle-row">
            <div><div class="toggle-title">优先使用系统原生右键菜单</div></div>
            <input type="checkbox" data-setting="revealUseNativeMenu" />
          </div>
          <div class="toggle-row">
            <div><div class="toggle-title">显示「用默认程序打开」</div></div>
            <input type="checkbox" data-setting="revealShowOpenFile" />
          </div>
          <div class="toggle-row">
            <div><div class="toggle-title">显示「复制完整路径 / 文件夹路径」</div></div>
            <input type="checkbox" data-setting="revealShowCopyActions" />
          </div>
          <div class="toggle-row">
            <div><div class="toggle-title">显示「在终端中打开此目录」</div></div>
            <input type="checkbox" data-setting="revealShowTerminal" />
          </div>
        </details>
      </div>

      <div class="card">
        <h3>快速定位</h3>
        <div class="row-actions">
          <input id="quickPath" type="text" placeholder="输入或粘贴文件路径 / file:// URI" />
          <button id="btnQuickReveal" type="button" class="btn primary">打开文件夹</button>
        </div>
        <div id="quickRevealMsg" class="sub-txt" style="margin-top:5px;"></div>
        <details class="advanced">
          <summary><span>最近定位记录</span></summary>
          <div style="display:flex;justify-content:flex-end;margin:6px 0 4px;">
            <button id="btnClearReveals" type="button" class="btn">清空</button>
          </div>
          <div id="revealHistory" class="sub-txt">暂无记录</div>
        </details>
      </div>
    </section>
  </div>
  <script src="/app.js"></script>
</body>
</html>`;
}
