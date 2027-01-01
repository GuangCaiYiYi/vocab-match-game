/* ============================================================
 * 5. 开局流程、事件绑定、初始化与公开接口
 * ============================================================ */
let startClickBusy = false;
let layoutHintShown = false;

function currentAccentColor() {
  return normalizeHexColor(document.documentElement.dataset.accent) ||
    normalizeHexColor(LS.get(ACCENT_KEY)) || ACCENT_DEFAULT;
}

function syncThemeOptions() {
  const current = currentAccentColor();
  queryAll('.theme-option', byId('themeOptions')).forEach(function (btn) {
    const on = btn.dataset.color === current;
    btn.classList.toggle('on', on);
    btn.setAttribute('aria-checked', on ? 'true' : 'false');
  });
  const custom = byId('accentCustom');
  if (custom) custom.value = current;
}

function renderThemeOptions() {
  const box = byId('themeOptions');
  if (!box) return;
  clearNode(box);
  ACCENT_PRESETS.forEach(function (preset) {
    const btn = createEl('button', 'theme-option');
    btn.type = 'button';
    btn.dataset.color = preset.value;
    btn.setAttribute('role', 'menuitemradio');
    const swatch = createEl('span', 'theme-swatch');
    swatch.style.setProperty('--swatch', preset.value);
    btn.appendChild(swatch);
    btn.appendChild(createEl('span', 'theme-option-label', preset.name));
    btn.addEventListener('click', function () {
      setAccentColor(preset.value);
      setThemeMenu(false);
    });
    box.appendChild(btn);
  });
  syncThemeOptions();
}

function setThemeMenu(open) {
  const menu = byId('themeMenu');
  const button = byId('btnTheme');
  if (!menu || !button) return;
  menu.hidden = !open;
  button.setAttribute('aria-expanded', open ? 'true' : 'false');
  if (open) renderThemeOptions();
}

function setAccentColor(value) {
  applyAccentColor(value, true);
  syncThemeOptions();
}

function cloneConfig(cfg) {
  return {
    mode: cfg.mode,
    level: cfg.level,
    size: cfg.size,
    names: cfg.names.slice(0, MAX_PLAYERS)
  };
}

function startLocalRound(reuseConfig) {
  if (!BankManager.ready) {
    toast('词库还在加载，请稍候', 'warn');
    return false;
  }
  if (BankManager.activating) {
    toast('正在切换词库，请稍候', 'warn');
    return false;
  }
  const bank = BankManager.getActiveBank();
  if (!bank || !bank.words.length) {
    toast('没有可用词库，请先在「词库」里上传或选择一个', 'err');
    return false;
  }
  const bankLabel = BankManager.getDisplayName(bank);

  let cfg;
  if (reuseConfig && Game.lastConfig) cfg = cloneConfig(Game.lastConfig);
  else {
    syncNamesFromDom();
    cfg = snapshotConfig();
  }
  if (cfg.level !== '全部' && !(bank.levels && bank.levels.counts && bank.levels.counts[cfg.level] > 0)) {
    cfg.level = '全部';
    CFG.level = '全部';
    saveConfig();
  }

  const available = Core.countAvailablePairs(bank.words);
  if (available < 5) {
    toast('词库「' + bankLabel + '」可配对的词条不足 5 对，请换用更大的词库或上传新词库', 'err', 5000);
    return false;
  }
  if (cfg.size > available) {
    toast('词库「' + bankLabel + '」最多可配约 ' + formatNumber(available) + ' 对，请选择更少的卡片对数', 'warn');
    return false;
  }
  if (cfg.mode < 1 || cfg.mode > MAX_PLAYERS) {
    toast('玩家数量无效', 'err');
    return false;
  }

  const players = [];
  let fallback = false;
  for (let i = 0; i < cfg.mode; i++) {
    const picked = Core.pickWords(bank.words, cfg.size, cfg.level);
    if (!picked) {
      toast('词库「' + bankLabel + '」抽不出 ' + cfg.size + ' 对互不重复的单词/释义，请降低卡片对数或更换词库', 'err', 5500);
      return false;
    }
    if (picked.levelFallback) fallback = true;
    players.push({
      id: 'p' + (i + 1),
      name: (cfg.names[i] || '').trim() || ('玩家' + (i + 1)),
      words: picked.words
    });
  }

  const modeName = (MODES.find(function (m) { return m.id === cfg.mode; }) || { n: '同屏游戏' }).n;
  const settings = {
    mode: cfg.mode,
    modeName: modeName,
    level: cfg.level,
    size: cfg.size,
    bankName: bankLabel,
    bankId: bank.id,
    bankSource: bank.source,
    bankScopeId: bank.activeScope ? bank.activeScope.id : null,
    bankScopeName: bank.activeScope ? bank.activeScope.displayName : '',
    assignment: 'random',
    source: 'local'
  };
  try {
    Game.startRound({ players: players, settings: settings, source: 'local', bankName: bankLabel });
  } catch (err) {
    toast('开局失败：' + messageOf(err), 'err', 5000);
    return false;
  }
  Game.lastConfig = cloneConfig(cfg);
  saveConfig();

  if (fallback) {
    toast('所选难度的词条不足，已按「全部」词库抽取本局卡片', 'warn', 4500);
  } else if (!layoutHintShown && cfg.mode >= 3 && window.innerWidth <= 760 && window.innerHeight > window.innerWidth) {
    layoutHintShown = true;
    if (cfg.mode >= 4) toast('小屏多人同屏较拥挤，建议横屏或用电脑；点右上角「全屏」会更大', '', 3600);
    else toast('三人同屏建议横屏；点右上角「全屏」可隐藏浏览器栏', '', 3200);
  }
  return true;
}

function exitFullscreenQuietly() {
  const isFull = !!(document.fullscreenElement || document.webkitFullscreenElement);
  if (!isFull) return;
  const exitFn = document.exitFullscreen || document.webkitExitFullscreen;
  if (!exitFn) return;
  try {
    const result = exitFn.call(document);
    if (result && result.catch) result.catch(function () { /* ignore */ });
  } catch (e) { /* ignore */ }
}

function leaveRoundToSetup(confirmIfRunning) {
  const round = Game.round;
  if (confirmIfRunning && round && !round.finished) {
    if (!window.confirm('对局还在进行，确定退出吗？')) return false;
  }
  if (round) Game.abort('user-exit');
  Game.round = null;
  hideResult();
  exitFullscreenQuietly();
  showView('setup');
  refreshBankUi();
  return true;
}

function toggleFullscreen() {
  const isFull = !!(document.fullscreenElement || document.webkitFullscreenElement);
  if (isFull) {
    exitFullscreenQuietly();
    return;
  }
  const el = document.documentElement;
  const request = el.requestFullscreen || el.webkitRequestFullscreen;
  if (!request) {
    toast('此浏览器不支持全屏', 'warn');
    return;
  }
  try {
    const result = request.call(el);
    if (result && result.catch) result.catch(function () { toast('无法进入全屏', 'warn'); });
  } catch (e) {
    toast('无法进入全屏', 'warn');
  }
}

function updateFullscreenButton() {
  const btn = byId('btnFull');
  if (!btn) return;
  const isFull = !!(document.fullscreenElement || document.webkitFullscreenElement);
  btn.textContent = isFull ? '退出全屏' : '全屏';
}

async function handleBankSelectChange() {
  const select = byId('bankSelect');
  const id = select.value;
  if (!id || id === BankManager.activeId) return;
  if (!BankManager.ready) {
    toast('词库仍在加载，请稍候', 'warn');
    renderBankBar();
    return;
  }
  select.disabled = true;
  try {
    const pendingActivation = BankManager.activate(id);
    updateStartButton();
    const bank = await pendingActivation;
    afterActiveBankChanged(bank);
    if (String(id).indexOf('remote:') === 0) toast('已下载并切换到词库「' + bank.name + '」');
  } catch (err) {
    toast('切换词库失败：' + friendlyError(err), 'err');
    refreshBankUi();
  }
}

function handleScopeChange() {
  const select = byId('scopeSelect');
  if (!select) return;
  if (BankManager.activeId !== HIGH_SCHOOL_BANK_ID) return;
  if (!BankManager.setScope(select.value)) {
    refreshBankUi();
    return;
  }
  afterActiveBankChanged(BankManager.getActiveBank());
}

async function initServerConnection() {
  const badge = byId('connBadge');
  if (badge) {
    badge.textContent = '检测服务器…';
    badge.classList.remove('on');
  }
  const online = await Api.detect();
  updateServerBadge();
  BankManager.serverError = '';
  if (online) {
    try {
      await BankManager.loadServer();
    } catch (err) {
      BankManager.serverError = messageOf(err);
    }
  } else {
    BankManager.remote = [];
    BankManager.serverLoaded = true;
    BankManager.serverError = '';
  }
  updateStoreNote();
  refreshBankUi();
  updateLanStatus();
}

function bindUiEvents() {
  byId('tabSame').addEventListener('click', function () {
    if (byId('arena').classList.contains('show')) return;
    showView('setup');
  });
  byId('tabLan').addEventListener('click', function () {
    if (byId('arena').classList.contains('show')) return;
    showView('lan');
  });
  byId('btnBanksTop').addEventListener('click', openBankModal);
  byId('btnManageBank').addEventListener('click', openBankModal);
  byId('bankSelect').addEventListener('change', handleBankSelectChange);
  byId('scopeSelect').addEventListener('change', handleScopeChange);
  byId('btnTheme').addEventListener('click', function () {
    setThemeMenu(byId('themeMenu').hidden);
  });
  byId('accentCustom').addEventListener('input', function () {
    applyAccentColor(this.value, true);
    syncThemeOptions();
  });
  document.addEventListener('click', function (event) {
    const menu = byId('themeMenu');
    if (menu.hidden) return;
    const target = event.target;
    if (target && target.closest && (target.closest('#themeMenu') || target.closest('#btnTheme'))) return;
    setThemeMenu(false);
  });

  byId('btnStart').addEventListener('click', function () {
    if (startClickBusy) return;
    startClickBusy = true;
    try { startLocalRound(false); } finally { startClickBusy = false; }
  });
  byId('btnAgain').addEventListener('click', function () {
    startLocalRound(true);
  });
  byId('btnSet').addEventListener('click', function () {
    leaveRoundToSetup(false);
  });
  byId('btnQuitArena').addEventListener('click', function () {
    leaveRoundToSetup(true);
  });
  byId('btnFull').addEventListener('click', toggleFullscreen);
  document.addEventListener('fullscreenchange', updateFullscreenButton);
  document.addEventListener('webkitfullscreenchange', updateFullscreenButton);

  byId('btnCloseBankModal').addEventListener('click', closeBankModal);
  byId('bankModal').addEventListener('click', function (event) {
    if (event.target === byId('bankModal')) closeBankModal();
  });
  byId('btnUploadBank').addEventListener('click', function () {
    if (!BankManager.ready) {
      toast('词库仍在加载，请稍候', 'warn');
      return;
    }
    const input = byId('fileInput');
    input.value = '';
    input.click();
  });
  byId('btnRefreshBanks').addEventListener('click', function () { reloadServerBanks(true); });

  byId('btnCloseImport').addEventListener('click', closeImportModal);
  byId('btnImportCancel').addEventListener('click', closeImportModal);
  byId('btnImportConfirm').addEventListener('click', confirmImport);
  byId('importModal').addEventListener('click', function (event) {
    if (event.target === byId('importModal')) closeImportModal();
  });
  byId('importShare').addEventListener('change', updateImportConfirmLabel);
  byId('importName').addEventListener('keydown', function (event) {
    if (event.key === 'Enter') {
      event.preventDefault();
      confirmImport();
    }
  });
  document.addEventListener('keydown', function (event) {
    if (event.key !== 'Escape') return;
    if (!byId('themeMenu').hidden) { setThemeMenu(false); return; }
    if (!byId('importModal').hidden) { closeImportModal(); return; }
    if (!byId('bankModal').hidden) closeBankModal();
  });
  bindFileImport();
}

function initApp() {
  Game.initPointers();
  if (window.VOCAB_NET_ADAPTER) {
    try { Net.register(window.VOCAB_NET_ADAPTER); }
    catch (err) { console.warn('联机适配器注册失败：', err); }
  }
  bus.on('net:status', function () { updateLanStatus(); });

  bindUiEvents();
  showView('setup');
  renderModeBar();
  renderPlayers();
  renderLevelRow();
  renderSizeRow();
  renderBankBar();
  updateStartButton();
  updateStoreNote();
  updateLanStatus();
  updateFullscreenButton();

  BankManager.initLocal().then(function () {
    const bank = BankManager.getActiveBank();
    if (CFG.level !== '全部' && !(bank.levels && bank.levels.counts && bank.levels.counts[CFG.level] > 0)) {
      CFG.level = '全部';
      saveConfig();
    }
    refreshBankUi();
    updateLanStatus();
  }).catch(function (err) {
    BankManager.ready = true;
    refreshBankUi();
    toast('读取本机词库失败，暂时只使用基础词库：' + messageOf(err), 'warn', 5000);
  });

  initServerConnection();
}

window.VocabApi = Api;
window.VocabBankManager = BankManager;
window.VocabGame = {
  version: APP_VERSION,
  protocolVersion: Net.protocolVersion,
  startRound: function (input) { return Game.startRound(input); },
  startLocal: function () { return startLocalRound(false); },
  abortRound: function (reason) {
    Game.abort(reason || 'api');
    return leaveRoundToSetup(false);
  },
  getState: function () { return Game.getState(); },
  on: function (type, handler) { return bus.on(type, handler); },
  off: function (type, handler) { bus.off(type, handler); }
};

initApp();
