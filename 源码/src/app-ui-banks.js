/* ============================================================
 * 4. 设置界面、词库管理界面、导入导出
 * ============================================================ */
let pendingImport = null;
let toastTimer = null;

function toast(message, kind, ms) {
  const el = byId('toast');
  if (!el) return;
  el.textContent = String(message || '');
  el.className = 'toast show' + (kind === 'err' ? ' err' : kind === 'warn' ? ' warn' : '');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(function () {
    el.className = 'toast';
  }, ms || (kind === 'err' ? 5000 : 3000));
}

function showView(view) {
  const arena = byId('arena');
  const setup = byId('setup');
  const lan = byId('lanView');
  const isArena = view === 'arena';
  arena.classList.toggle('show', isArena);
  setup.hidden = view !== 'setup';
  lan.hidden = view !== 'lan';
  document.body.classList.toggle('in-arena', isArena);
  if (isArena) setThemeMenu(false);
  if (!isArena) hideResult();
  const tabSame = byId('tabSame');
  const tabLan = byId('tabLan');
  if (tabSame) tabSame.classList.toggle('on', view === 'setup');
  if (tabLan) tabLan.classList.toggle('on', view === 'lan');
  if (view === 'lan') updateLanStatus();
  if (view === 'setup') updateStartButton();
}

/* ---------------- 设置区 ---------------- */
function renderModeBar() {
  const bar = byId('modeBar');
  clearNode(bar);
  MODES.forEach(function (mode) {
    const btn = createEl('button', 'opt-chip' + (CFG.mode === mode.id ? ' on' : ''), mode.n);
    btn.type = 'button';
    btn.addEventListener('click', function () {
      if (CFG.mode === mode.id) return;
      syncNamesFromDom();
      CFG.mode = mode.id;
      saveConfig();
      renderModeBar();
      renderPlayers();
      updateStartButton();
    });
    bar.appendChild(btn);
  });
}

function syncNamesFromDom() {
  const inputs = queryAll('.pname', byId('boardSetup'));
  inputs.forEach(function (input, index) {
    if (index < MAX_PLAYERS) CFG.names[index] = input.value.slice(0, UI_TEXT_MAX);
  });
}

function renderPlayers() {
  const box = byId('boardSetup');
  clearNode(box);
  for (let i = 0; i < CFG.mode; i++) {
    const card = createEl('div', 'player-setup');
    card.dataset.i = String(i);
    const number = createEl('span', 'player-num', String(i + 1));
    number.setAttribute('aria-hidden', 'true');
    card.appendChild(number);

    const input = createEl('input', 'pname');
    input.type = 'text';
    input.maxLength = UI_TEXT_MAX;
    input.value = CFG.names[i] || '';
    input.placeholder = '玩家' + (i + 1);
    input.autocomplete = 'off';
    input.setAttribute('aria-label', '玩家 ' + (i + 1) + ' 的名字');
    input.addEventListener('input', function () {
      CFG.names[i] = input.value.slice(0, UI_TEXT_MAX);
      saveConfig();
    });
    card.appendChild(input);
    box.appendChild(card);
  }
}

function renderLevelRow() {
  const bank = BankManager.getActiveBank();
  const counts = bank && bank.levels && bank.levels.counts ? bank.levels.counts : {};
  if (CFG.level !== '全部' && !(counts[CFG.level] > 0)) {
    CFG.level = '全部';
    saveConfig();
  }
  const row = byId('levelRow');
  clearNode(row);
  LEVEL_LIST.forEach(function (level) {
    const isAll = level === '全部';
    const count = isAll ? bank.words.length : (counts[level] || 0);
    const enabled = isAll || count > 0;
    const btn = createEl('button', 'opt-chip' + (CFG.level === level ? ' on' : ''));
    btn.type = 'button';
    btn.disabled = !enabled;
    btn.title = enabled ? (isAll ? '使用全部词条' : '使用「' + level + '」难度词条') : '当前词库没有该难度词条';
    btn.appendChild(document.createTextNode(level));
    btn.appendChild(createEl('span', 'chip-count', formatNumber(count)));
    btn.addEventListener('click', function () {
      if (!enabled || CFG.level === level) return;
      syncNamesFromDom();
      CFG.level = level;
      saveConfig();
      renderLevelRow();
      updateStartButton();
    });
    row.appendChild(btn);
  });

  const hint = byId('levelHint');
  const available = bank && bank.levels && bank.levels.available ? bank.levels.available : [];
  let hintText = '';
  if (!available.length) hintText = '这个词库没有标注难度，将按「全部」词条抽题。';
  else if (available.length < 3) hintText = '这个词库只标注了：' + available.join(' / ') + '。未标注的难度不可选。';
  hint.textContent = hintText;
  hint.hidden = !hintText;
}

function renderSizeRow() {
  const bank = BankManager.getActiveBank();
  const available = bank ? Core.countAvailablePairs(bank.words) : 0;
  if (CFG.size > available) {
    const usable = SIZES.filter(function (s) { return s <= available; });
    CFG.size = usable.length ? usable[usable.length - 1] : SIZES[0];
    saveConfig();
  }
  const row = byId('sizeRow');
  clearNode(row);
  SIZES.forEach(function (size) {
    const enabled = available >= size;
    const btn = createEl('button', 'opt-chip' + (CFG.size === size ? ' on' : ''), formatNumber(size) + ' 对');
    btn.type = 'button';
    btn.disabled = !enabled;
    btn.title = enabled ? '每名玩家 ' + size + ' 对卡片' : '当前词库可配对词条不足';
    btn.addEventListener('click', function () {
      if (!enabled || CFG.size === size) return;
      syncNamesFromDom();
      CFG.size = size;
      saveConfig();
      renderSizeRow();
      updateStartButton();
    });
    row.appendChild(btn);
  });
}

function bankOptionLabel(desc) {
  const count = formatNumber(desc.count || 0) + ' 词';
  if (desc.source === 'builtin') return desc.name + '（' + count + '）';
  if (desc.source === 'remote') return desc.name + '（' + count + ' · 服务器未下载）';
  if (desc.source === 'server') return desc.name + '（' + count + ' · 服务器同步）';
  return desc.name + '（' + count + ' · 本机）';
}

function renderBankBar() {
  const select = byId('bankSelect');
  const descriptors = BankManager.getDescriptors();
  const active = BankManager.getActiveBank();
  clearNode(select);
  descriptors.forEach(function (desc) {
    const option = document.createElement('option');
    option.value = desc.id;
    option.textContent = bankOptionLabel(desc);
    if (desc.id === active.id) option.selected = true;
    select.appendChild(option);
  });
  select.value = active.id;
  select.disabled = !BankManager.ready || BankManager.activating;

  const info = byId('bankInfo');
  const counts = active.levels && active.levels.counts ? active.levels.counts : {};
  const levelParts = LEVEL_LIST.filter(function (l) { return l !== '全部' && counts[l] > 0; })
    .map(function (l) { return l + ' ' + formatNumber(counts[l]); });
  const source = active.source === 'builtin' ? '内置' : (active.serverId ? '服务器同步' : '本机');
  let infoText = '共 ' + formatNumber(active.words.length) + ' 词' +
    (levelParts.length ? ' · ' + levelParts.join(' / ') : ' · 未标注难度') + ' · ' + source;

  const scopeBar = byId('scopeBar');
  const scopeSelect = byId('scopeSelect');
  if (active.kind === 'textbook' && active.activeScope && active.scopeGroups) {
    clearNode(scopeSelect);
    const allOption = document.createElement('option');
    allOption.value = active.scopeAll.id;
    allOption.textContent = '全部（' + formatNumber(active.scopeAll.count) + ' 词）';
    scopeSelect.appendChild(allOption);
    active.scopeGroups.forEach(function (group) {
      const optGroup = document.createElement('optgroup');
      optGroup.label = group.name;
      const bookOption = document.createElement('option');
      bookOption.value = group.bookScope.id;
      bookOption.textContent = '整册（' + formatNumber(group.bookScope.count) + ' 词）';
      optGroup.appendChild(bookOption);
      group.unitScopes.forEach(function (unit) {
        const option = document.createElement('option');
        option.value = unit.id;
        option.textContent = unit.label + '（' + formatNumber(unit.count) + ' 词）';
        optGroup.appendChild(option);
      });
      scopeSelect.appendChild(optGroup);
    });
    scopeSelect.value = active.activeScope.id;
    scopeSelect.disabled = !BankManager.ready || BankManager.activating;
    scopeBar.hidden = false;
    infoText += ' · 范围：' + (active.activeScope.kind === 'all' ? '全部' : active.activeScope.displayName);
  } else {
    scopeBar.hidden = true;
    clearNode(scopeSelect);
  }
  info.textContent = infoText;
}

function updateStartButton() {
  const btn = byId('btnStart');
  if (!btn) return;
  let disabled = true;
  let text = '开始游戏';
  let title = '开始同屏游戏';
  if (!BankManager.ready) {
    text = '加载词库…';
    title = '正在读取本机词库';
  } else if (BankManager.activating) {
    text = '切换词库…';
    title = '正在切换词库，请稍候';
  } else {
    const bank = BankManager.getActiveBank();
    const available = bank ? Core.countAvailablePairs(bank.words) : 0;
    if (!bank || !bank.words.length) {
      text = '没有可用词库';
      title = '请上传或选择一个词库';
    } else if (available < 5) {
      text = '词库可用配对不足';
      title = '至少需要 5 对互不冲突的单词/释义';
    } else if (CFG.size > available) {
      text = '请选择更少对数';
      title = '当前词库可配对词条不足';
    } else {
      disabled = false;
    }
  }
  btn.disabled = disabled;
  btn.textContent = text;
  btn.title = title;
}

function afterActiveBankChanged(bank) {
  if (bank && CFG.level !== '全部' && !(bank.levels && bank.levels.counts && bank.levels.counts[CFG.level] > 0)) {
    CFG.level = '全部';
    saveConfig();
  }
  refreshBankUi();
}

function refreshBankUi() {
  renderBankBar();
  renderLevelRow();
  renderSizeRow();
  updateStartButton();
  updateStoreNote();
  const bankModal = byId('bankModal');
  if (bankModal && !bankModal.hidden) renderBankList();
  const lanView = byId('lanView');
  if (lanView && !lanView.hidden) updateLanStatus();
}

/* ---------------- 状态显示 ---------------- */
function updateServerBadge() {
  const badge = byId('connBadge');
  if (!badge) return;
  if (Api.online) {
    badge.textContent = Api.supportsWordBanks() ? '词库服务器已连接' : '服务器已连接';
    badge.classList.add('on');
    badge.title = Api.supportsWordBanks() ? '词库可上传/共享；联机对局接口尚未启用' : '已连接服务器，但没有词库接口';
  } else {
    badge.textContent = '本机模式';
    badge.classList.remove('on');
    badge.title = '当前未连接词库服务器；词库仍会保存在本机浏览器';
  }
}

function updateStoreNote() {
  const el = byId('storeNote');
  if (!el) return;
  let serverText;
  if (Api.online) {
    if (Api.supportsWordBanks()) {
      serverText = BankManager.serverError
        ? '词库服务器已连接，但读取词库列表失败：' + sanitizeName(BankManager.serverError, 80)
        : '词库服务器已连接，可上传/共享';
    } else {
      serverText = '服务器已连接，但没有词库接口';
    }
  } else {
    serverText = '未连接词库服务器';
  }
  el.textContent = '本地存储：' + storageModeLabel() + ' · ' + serverText;
  el.classList.toggle('warn', BankDB.persistence === 'memory' || !!BankManager.serverError);
}

function updateLanStatus() {
  const el = byId('lanStatus');
  if (!el) return;
  clearNode(el);
  const rows = [];
  if (Api.online) {
    rows.push(['服务器', '已连接']);
    rows.push(['词库接口', Api.supportsWordBanks()
      ? (BankManager.serverError ? '已连接，但读取失败' : '可用')
      : '不可用']);
  } else {
    rows.push(['服务器', '未连接（离线或静态托管）']);
    rows.push(['词库接口', '仅本机词库可用']);
  }
  rows.push(['房间/对局接口', '当前页面未启用（已预留）']);
  rows.push(['联机适配器', Net.adapter ? ('已注册：' + Net.adapterName) : '未接入']);
  rows.push(['本地存储', storageModeLabel()]);
  rows.forEach(function (pair) {
    const row = createEl('div', 'status-row');
    row.appendChild(createEl('span', 'status-k', pair[0]));
    row.appendChild(createEl('span', 'status-v', pair[1]));
    el.appendChild(row);
  });
}

/* ---------------- 弹窗与词库列表 ---------------- */
function updateModalLock() {
  const bankOpen = !byId('bankModal').hidden;
  const importOpen = !byId('importModal').hidden;
  document.body.classList.toggle('modal-open', bankOpen || importOpen);
}

function openBankModal() {
  const modal = byId('bankModal');
  modal.hidden = false;
  updateModalLock();
  renderBankList();
  updateStoreNote();
  if (Api.supportsWordBanks()) {
    BankManager.loadServer().then(function () {
      updateStoreNote();
      if (!modal.hidden) renderBankList();
      updateServerBadge();
      updateLanStatus();
      renderBankBar();
    }).catch(function (err) {
      BankManager.serverError = messageOf(err);
      updateStoreNote();
      if (!modal.hidden) renderBankList();
    });
  }
}

function closeBankModal() {
  byId('bankModal').hidden = true;
  updateModalLock();
}

function makeBankButton(label, cls, onClick) {
  const btn = createEl('button', 'btn-small' + (cls ? ' ' + cls : ''), label);
  btn.type = 'button';
  btn.addEventListener('click', onClick);
  return btn;
}

function renderBankList() {
  const listEl = byId('bankList');
  clearNode(listEl);
  if (!BankManager.ready) {
    listEl.appendChild(createEl('div', 'bank-empty', '正在读取本机词库…'));
    return;
  }
  const descriptors = BankManager.getDescriptors();
  if (!descriptors.length) {
    listEl.appendChild(createEl('div', 'bank-empty', '还没有词库。'));
    return;
  }
  const active = BankManager.getActiveBank();

  descriptors.forEach(function (desc) {
    const row = createEl('div', 'bank-row' + (desc.id === active.id ? ' active' : ''));
    const main = createEl('div', 'bank-main');
    const titleLine = createEl('div', 'bank-title-line');
    const title = createEl('div', 'bank-title', desc.name);
    title.title = desc.name;
    titleLine.appendChild(title);
    if (desc.source === 'builtin') titleLine.appendChild(createEl('span', 'badge', '内置'));
    else if (desc.source === 'remote') titleLine.appendChild(createEl('span', 'badge server', '服务器 · 未下载'));
    else if (desc.source === 'server') titleLine.appendChild(createEl('span', 'badge server', '服务器同步'));
    else titleLine.appendChild(createEl('span', 'badge local', '本机'));
    if (desc.id === active.id) titleLine.appendChild(createEl('span', 'badge active', '使用中'));
    main.appendChild(titleLine);

    const counts = desc.levels && desc.levels.counts ? desc.levels.counts : {};
    const levelParts = LEVEL_LIST.filter(function (l) { return l !== '全部' && counts[l] > 0; })
      .map(function (l) { return l + ' ' + formatNumber(counts[l]); });
    let meta = '共 ' + formatNumber(desc.count || 0) + ' 词';
    meta += levelParts.length ? ' · ' + levelParts.join(' / ') : ' · 未标注难度';
    if (desc.id === HIGH_SCHOOL_BANK_ID) {
      meta += ' · 可按册/单元选择范围';
      if (desc.id === active.id && desc.currentScopeLabel) meta += ' · 当前范围：' + desc.currentScopeLabel;
    }
    main.appendChild(createEl('div', 'bank-meta', meta));

    if (desc.words && desc.words.length) {
      const sampleText = desc.words.slice(0, 2).map(function (w) {
        return w.word + ' — ' + w.answer;
      }).join(' · ');
      const sample = createEl('div', 'bank-sample', sampleText);
      sample.title = sampleText;
      main.appendChild(sample);
    } else {
      main.appendChild(createEl('div', 'bank-sample', '尚未下载到本机；点击「下载并使用」会缓存到本机。'));
    }

    const actions = createEl('div', 'bank-actions');
    if (desc.id === active.id) {
      const usingBtn = createEl('button', 'btn-small', '使用中');
      usingBtn.type = 'button';
      usingBtn.disabled = true;
      actions.appendChild(usingBtn);
    } else {
      actions.appendChild(makeBankButton(
        desc.source === 'remote' ? '下载并使用' : '使用',
        'primary',
        async function (event) {
          const btn = event.currentTarget;
          btn.disabled = true;
          btn.textContent = desc.source === 'remote' ? '下载中…' : '切换中…';
          try {
            const bank = await BankManager.activate(desc.id);
            afterActiveBankChanged(bank);
            toast('已切换到词库「' + bank.name + '」');
          } catch (err) {
            toast('切换词库失败：' + friendlyError(err), 'err');
            btn.disabled = false;
            btn.textContent = desc.source === 'remote' ? '下载并使用' : '使用';
          }
        }
      ));
    }

    if (desc.source === 'local' && !desc.serverId && Api.supportsWordBanks()) {
      actions.appendChild(makeBankButton('共享到服务器', '', async function (event) {
        const btn = event.currentTarget;
        btn.disabled = true;
        btn.textContent = '上传中…';
        try {
          await BankManager.shareExistingBank(desc.id);
          updateServerBadge();
          refreshBankUi();
          toast('已共享到服务器：' + desc.name);
        } catch (err) {
          toast('共享失败：' + friendlyError(err), 'err');
          btn.disabled = false;
          btn.textContent = '共享到服务器';
        }
      }));
    }

    if (desc.words && desc.words.length) {
      actions.appendChild(makeBankButton('导出', '', function () { exportBank(desc); }));
    }

    if (desc.source !== 'builtin') {
      actions.appendChild(makeBankButton('删除', 'danger', async function (event) {
        const btn = event.currentTarget;
        let msg;
        if (desc.source === 'remote') {
          msg = '确定从服务器删除词库「' + desc.name + '」吗？其他设备也将无法再选择它。';
        } else if (desc.serverId) {
          msg = Api.supportsWordBanks()
            ? '确定删除词库「' + desc.name + '」吗？会同时删除本机缓存和服务器上的副本。'
            : '服务器未连接。确定只删除本机缓存「' + desc.name + '」吗？服务器上的副本会保留。';
        } else {
          msg = '确定删除本机词库「' + desc.name + '」吗？';
        }
        if (!window.confirm(msg)) return;
        btn.disabled = true;
        btn.textContent = '删除中…';
        try {
          const result = await BankManager.deleteBank(desc);
          if (result.localRemoved && result.offline) toast('已删除本机缓存；服务器副本仍然保留', 'warn');
          else if (result.serverRemoved && result.localRemoved) toast('已删除本机与服务器上的词库');
          else if (result.serverRemoved) toast('已从服务器删除词库');
          else toast('已删除本机词库');
          afterActiveBankChanged(BankManager.getActiveBank());
          updateServerBadge();
        } catch (err) {
          toast('删除失败：' + friendlyError(err), 'err');
          btn.disabled = false;
          btn.textContent = '删除';
        }
      }));
    }

    row.appendChild(main);
    row.appendChild(actions);
    listEl.appendChild(row);
  });
}

function exportBank(desc) {
  if (!desc || !desc.words || !desc.words.length) {
    toast('该词库还没有下载到本机，无法导出', 'warn');
    return;
  }
  const payload = {
    name: desc.name,
    version: 1,
    exportedAt: new Date().toISOString(),
    words: desc.words.map(function (w) {
      return {
        word: w.word,
        answer: w.answer,
        ipa: w.ipa || '',
        pos: w.pos || '',
        level: w.level || '全部',
        no: w.no
      };
    })
  };
  downloadJSON(payload, safeFileName(desc.name) + '.json');
  toast('已导出 JSON：' + desc.name);
}

/* ---------------- 导入预览与文件读取 ---------------- */
function defaultImportName(fileName) {
  const base = String(fileName || '').replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '');
  return sanitizeName(base, 60) || '我的词库';
}

function renderImportSample(words) {
  const box = byId('importSample');
  clearNode(box);
  words.slice(0, 6).forEach(function (w) {
    const line = createEl('div', 'sample-line');
    line.appendChild(createEl('span', 'sample-word', w.word));
    line.appendChild(createEl('span', 'sample-answer', w.answer));
    box.appendChild(line);
  });
  if (words.length > 6) {
    box.appendChild(createEl('div', 'sample-more', '…… 还有 ' + formatNumber(words.length - 6) + ' 条'));
  }
}

function openImportModal(parsed, fileName) {
  const stats = parsed.stats || {};
  pendingImport = { parsed: parsed, fileName: fileName, defaultName: defaultImportName(fileName) };
  const info = byId('importInfo');
  clearNode(info);
  info.appendChild(createEl('div', 'import-file', '文件：' + (fileName || '未命名')));
  const parts = [formatNumber(stats.valid || parsed.words.length) + ' 条有效词条'];
  if (stats.skipped) parts.push('跳过 ' + formatNumber(stats.skipped) + ' 条');
  if (stats.duplicates) parts.push('合并重复 ' + formatNumber(stats.duplicates) + ' 条');
  info.appendChild(createEl('div', 'import-stats', parts.join(' · ')));
  const levelParts = LEVEL_LIST.filter(function (l) { return l !== '全部' && stats.levels && stats.levels[l] > 0; })
    .map(function (l) { return l + ' ' + formatNumber(stats.levels[l]); });
  const detail = [];
  if (stats.sourceFormat) detail.push('格式 ' + String(stats.sourceFormat).toUpperCase());
  if (stats.encoding) detail.push('编码 ' + stats.encoding);
  if (levelParts.length) detail.push('难度 ' + levelParts.join(' / '));
  if (detail.length) info.appendChild(createEl('div', 'import-detail', detail.join(' · ')));

  byId('importName').value = pendingImport.defaultName;
  const shareRow = byId('importShareRow');
  const canShare = Api.supportsWordBanks();
  shareRow.hidden = !canShare;
  byId('importShare').checked = canShare;
  const err = byId('importError');
  err.hidden = true;
  err.textContent = '';
  renderImportSample(parsed.words);
  const confirmBtn = byId('btnImportConfirm');
  confirmBtn.disabled = false;
  confirmBtn.textContent = canShare ? '上传并保存' : '保存并使用';
  byId('btnImportCancel').disabled = false;
  byId('importModal').hidden = false;
  updateModalLock();
  setTimeout(function () {
    try { byId('importName').focus(); } catch (e) { /* ignore */ }
  }, 50);
}

function closeImportModal() {
  byId('importModal').hidden = true;
  updateModalLock();
  pendingImport = null;
}

function updateImportConfirmLabel() {
  const btn = byId('btnImportConfirm');
  const shareRow = byId('importShareRow');
  if (!btn) return;
  const canShare = !shareRow.hidden && byId('importShare').checked;
  btn.textContent = canShare ? '上传并保存' : '保存并使用';
}

function bindFileImport() {
  const fileInput = byId('fileInput');
  fileInput.addEventListener('change', async function () {
    const file = fileInput.files && fileInput.files[0];
    fileInput.value = '';
    if (!file) return;
    if (!BankManager.ready) {
      toast('词库仍在加载，请稍后再导入', 'warn');
      return;
    }
    if (file.size > Core.MAX_FILE_BYTES) {
      toast('文件超过 10MB 限制', 'err');
      return;
    }
    fileInput.disabled = true;
    try {
      const buffer = await readFileBuffer(file);
      const parsed = Core.parseWordFile(buffer, file.name || '');
      openImportModal(parsed, file.name || '');
    } catch (err) {
      toast('解析失败：' + messageOf(err), 'err', 6000);
    } finally {
      fileInput.disabled = false;
    }
  });
}

async function confirmImport() {
  if (!pendingImport) {
    closeImportModal();
    return;
  }
  const name = sanitizeName(byId('importName').value, 60) || pendingImport.defaultName || '我的词库';
  const shareRow = byId('importShareRow');
  const share = !shareRow.hidden && byId('importShare').checked && Api.supportsWordBanks();
  const confirmBtn = byId('btnImportConfirm');
  const cancelBtn = byId('btnImportCancel');
  const errBox = byId('importError');
  confirmBtn.disabled = true;
  cancelBtn.disabled = true;
  confirmBtn.textContent = '保存中…';
  errBox.hidden = true;
  errBox.textContent = '';
  try {
    const result = await BankManager.createBankFromWords({ name: name, words: pendingImport.parsed.words, share: share });
    const count = formatNumber(result.record.words.length);
    closeImportModal();
    afterActiveBankChanged(result.record);
    let msg;
    let kind = '';
    if (result.shared) msg = '已导入并上传服务器：共 ' + count + ' 条词条';
    else if (result.uploadError) {
      msg = '已保存到本机，但上传服务器失败：' + friendlyError(result.uploadError);
      kind = 'warn';
    } else msg = '已导入到本机：共 ' + count + ' 条词条';
    if (!result.persisted) {
      msg += '；注意：浏览器无法持久保存，刷新后可能丢失';
      kind = 'warn';
    }
    toast(msg, kind, 4500);
  } catch (err) {
    errBox.textContent = friendlyError(err);
    errBox.hidden = false;
    confirmBtn.disabled = false;
    cancelBtn.disabled = false;
    updateImportConfirmLabel();
  }
}

async function reloadServerBanks(showToast) {
  const btn = byId('btnRefreshBanks');
  if (btn) { btn.disabled = true; btn.textContent = '刷新中…'; }
  try {
    const online = await Api.detect();
    updateServerBadge();
    if (online) {
      try {
        await BankManager.loadServer();
      } catch (err) {
        BankManager.serverError = messageOf(err);
        if (showToast) toast('刷新词库服务器失败：' + friendlyError(err), 'err');
      }
    } else {
      BankManager.remote = [];
      BankManager.serverLoaded = true;
      BankManager.serverError = '';
      if (showToast) toast('未连接词库服务器（离线或静态打开）', 'warn');
    }
    updateStoreNote();
    refreshBankUi();
    updateLanStatus();
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = '刷新服务器词库'; }
  }
}
