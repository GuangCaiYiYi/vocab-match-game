/* ============================================================
 * 3. 事件总线、联机适配接口（预留）、同屏游戏引擎
 * ============================================================ */
function createBus() {
  const handlers = new Map();
  return {
    on: function (type, handler) {
      if (typeof handler !== 'function') throw new Error('事件处理函数必须是 function');
      if (!handlers.has(type)) handlers.set(type, new Set());
      handlers.get(type).add(handler);
      return function () { this.off(type, handler); }.bind(this);
    },
    off: function (type, handler) {
      const set = handlers.get(type);
      if (!set) return;
      set.delete(handler);
      if (!set.size) handlers.delete(type);
    },
    emit: function (type, payload) {
      const set = handlers.get(type);
      if (set) {
        Array.from(set).forEach(function (handler) {
          try { handler(payload); } catch (err) { console.error('事件处理出错：' + type, err); }
        });
      }
      try {
        window.dispatchEvent(new CustomEvent('vocab:' + type, { detail: payload }));
      } catch (e) { /* 不支持 CustomEvent 时忽略 */ }
    }
  };
}
const bus = createBus();
window.VocabBus = bus;
function emit(type, payload) { bus.emit(type, payload); }

/*
 * 联机适配层（预留）。
 * 当前页面只有词库服务器接口（Api），不会发起任何房间/对局请求。
 * 以后接入联机时，实现下列方法并调用 VocabNet.register(adapter)：
 *   connect(options)           连接服务器/房间服务
 *   disconnect()               断开连接
 *   listRooms()                获取大厅房间列表
 *   createRoom(request)        创建房间（房主）
 *   joinRoom(request)          加入房间
 *   leaveRoom()                离开房间
 *   setReady(ready)            准备/取消准备
 *   startRound(request)        房主开始一局
 *   reportProgress(patch)      上报自己的消除/失误/连击进度
 *   finishRound(result)        上报完成；服务器裁定名次
 * 适配器用 VocabNet.dispatch(type, payload) 推送事件，type 约定为：
 *   status | room | game-start | game-progress | game-finish | error | closed
 * 页面内事件总线的对应事件名为 net:<type>。
 * 详细消息字段见随附《联机接口协议.md》。
 */
const NET_ADAPTER_METHODS = [
  'connect', 'disconnect', 'listRooms', 'createRoom', 'joinRoom', 'leaveRoom',
  'setReady', 'startRound', 'reportProgress', 'finishRound'
];
const Net = {
  protocolVersion: 1,
  adapter: null,
  adapterName: '',
  status: 'unconfigured',

  register: function (adapter) {
    if (!adapter || typeof adapter !== 'object') throw new Error('联机适配器必须是对象');
    const missing = NET_ADAPTER_METHODS.filter(function (name) { return typeof adapter[name] !== 'function'; });
    if (missing.length) throw new Error('联机适配器缺少方法：' + missing.join(', '));
    this.adapter = adapter;
    this.adapterName = String(adapter.name || adapter.id || '自定义适配器');
    this.status = 'registered';
    emit('net:status', { status: this.status, adapter: this.adapterName });
    return function () { this.unregister(); }.bind(this);
  },
  unregister: function () {
    this.adapter = null;
    this.adapterName = '';
    this.status = 'unconfigured';
    emit('net:status', { status: this.status });
  },
  available: function () { return !!this.adapter; },
  setStatus: function (status, detail) {
    this.status = String(status || 'unknown');
    emit('net:status', Object.assign({ status: this.status, adapter: this.adapterName || null }, detail || {}));
  },
  dispatch: function (type, payload) { emit('net:' + type, payload); },
  on: function (type, handler) { return bus.on(type, handler); },
  off: function (type, handler) { bus.off(type, handler); },
  _require: function () {
    if (!this.adapter) {
      const err = new Error('联机对局接口已预留，但尚未接入适配器（VocabNet.register）');
      err.code = 'NET_NOT_CONFIGURED';
      throw err;
    }
    return this.adapter;
  },
  connect: async function (options) { return this._require().connect(options); },
  disconnect: async function () { return this._require().disconnect(); },
  listRooms: async function () { return this._require().listRooms(); },
  createRoom: async function (request) { return this._require().createRoom(request); },
  joinRoom: async function (request) { return this._require().joinRoom(request); },
  leaveRoom: async function () { return this._require().leaveRoom(); },
  setReady: async function (ready) { return this._require().setReady(ready); },
  startRound: async function (request) { return this._require().startRound(request); },
  reportProgress: async function (patch) { return this._require().reportProgress(patch); },
  finishRound: async function (result) { return this._require().finishRound(result); }
};
window.VocabNet = Net;

/* ------------------------------------------------------------
 * 对局引擎。输入统一的 {players, settings}，本地同屏和对局接口注入
 * 都用这个入口，避免把联机逻辑混进画面代码。
 * ------------------------------------------------------------ */
const Game = {
  round: null,
  lastConfig: null,
  pointers: new Map(),
  pointersBound: false
};

function roundModeName(count) {
  const found = MODES.find(function (m) { return m.id === count; });
  return found ? found.n : '同屏对战';
}

Game.startRound = function (input) {
  if (!input || typeof input !== 'object') throw new Error('开局参数无效');
  const rawPlayers = Array.isArray(input.players) ? input.players : [];
  if (!rawPlayers.length) throw new Error('至少需要一名玩家');
  if (rawPlayers.length > MAX_PLAYERS) throw new Error('同屏最多 ' + MAX_PLAYERS + ' 名玩家');

  const players = rawPlayers.map(function (raw, index) {
    if (!raw || typeof raw !== 'object') throw new Error('第 ' + (index + 1) + ' 名玩家数据无效');
    if (!Array.isArray(raw.words) || !raw.words.length) throw new Error('第 ' + (index + 1) + ' 名玩家没有题板词条');
    const normalized = Core.normalizeWordInput(raw.words);
    if (!normalized.words.length) throw new Error('第 ' + (index + 1) + ' 名玩家的题板词库无效');
    return {
      id: raw.id ? String(raw.id) : ('p' + (index + 1)),
      index: index,
      number: index + 1,
      name: sanitizeName(raw.name, UI_TEXT_MAX) || ('玩家' + (index + 1)),
      words: normalized.words,
      gone: new Set(),
      sel: null,
      cleared: 0,
      errors: 0,
      combo: 0,
      maxCombo: 0,
      left: normalized.words.length,
      finishedAt: null,
      refs: null
    };
  });

  const settings = Object.assign({}, input.settings || {});
  const source = input.source || settings.source || 'local';
  settings.source = source;
  if (!settings.modeName) settings.modeName = roundModeName(players.length);
  const bankName = input.bankName || settings.bankName || (BankManager.getActiveBank() && BankManager.getActiveBank().name) || '自定义词库';

  if (this.round && !this.round.finished) this.abort('restart');

  hideResult();
  const round = {
    id: input.roundId || uid('round-'),
    source: source,
    settings: settings,
    bankName: bankName,
    players: players,
    startedAt: Date.now(),
    endedAt: null,
    timerId: null,
    lastTick: -1,
    finished: false,
    aborted: false,
    result: null
  };
  this.round = round;
  this.pointers.clear();
  this.renderRound(round);
  showView('arena');
  emit('round:start', this.publicState(round, true));
  this.startTimer(round);
  return this.getState();
};

Game.startTimer = function (round) {
  const self = this;
  round.timerId = setInterval(function () {
    if (!self.round || self.round.id !== round.id) return;
    const secs = Math.floor((Date.now() - round.startedAt) / 1000);
    if (secs !== round.lastTick) {
      round.lastTick = secs;
      const clock = byId('clock');
      if (clock) clock.textContent = String(secs);
    }
  }, 250);
};

Game.renderRound = function (round) {
  const boardsEl = byId('boards');
  clearNode(boardsEl);
  boardsEl.style.setProperty('--n', String(round.players.length));
  boardsEl.dataset.count = String(round.players.length);
  const frag = document.createDocumentFragment();
  round.players.forEach(function (player, index) {
    frag.appendChild(Game.buildBoard(player, index));
  });
  boardsEl.appendChild(frag);
  const modeNameEl = byId('modeName');
  if (modeNameEl) modeNameEl.textContent = round.settings.modeName || roundModeName(round.players.length);
  const bankEl = byId('hudBank');
  if (bankEl) {
    bankEl.textContent = round.bankName || '自定义词库';
    bankEl.title = round.bankName || '';
  }
  Game.refreshHud(round);
  const clockEl = byId('clock');
  if (clockEl) clockEl.textContent = '0';
};

Game.buildBoard = function (player, index) {
  const boardEl = createEl('div', 'pboard');
  boardEl.dataset.pi = String(index);

  const headEl = createEl('div', 'phead');
  const avatarEl = createEl('span', 'pavatar', String(index + 1));
  avatarEl.setAttribute('aria-hidden', 'true');
  const infoEl = createEl('div', 'pinfo');
  const nameEl = createEl('div', 'nm', player.name);
  nameEl.title = player.name;
  const progressEl = createEl('div', 'progress');
  const fillEl = document.createElement('i');
  progressEl.appendChild(fillEl);
  infoEl.appendChild(nameEl);
  infoEl.appendChild(progressEl);

  const statEl = createEl('div', 'pstat');
  const clearedEl = createEl('b', '', '0');
  const errorEl = createEl('b', '', '0');
  const comboEl = createEl('b', '', '0');
  const addStat = function (label, valueEl, suffix) {
    const row = createEl('span', 'stat-row');
    row.appendChild(createEl('span', 'stat-label', label));
    row.appendChild(valueEl);
    if (suffix !== undefined) row.appendChild(createEl('span', 'stat-total', String(suffix)));
    statEl.appendChild(row);
  };
  addStat('配对', clearedEl, '/' + player.words.length);
  addStat('失误', errorEl);
  addStat('连对', comboEl);

  headEl.appendChild(avatarEl);
  headEl.appendChild(infoEl);
  headEl.appendChild(statEl);

  const cardsEl = createEl('div', 'cards');
  const cardEls = new Map();
  const zh = shuffleArray(player.words.map(function (w, k) {
    return { t: 'zh', k: k, txt: w.answer, tag: '中', label: '中文释义：' + w.answer };
  }));
  const en = shuffleArray(player.words.map(function (w, k) {
    const tag = [w.pos, w.ipa].filter(Boolean).join(' ');
    return { t: 'en', k: k, txt: w.word, tag: tag || '英文', label: '英文单词：' + w.word };
  }));
  const cardsFrag = document.createDocumentFragment();
  zh.concat(en).forEach(function (item) {
    const card = createEl('div', 'card' + (item.t === 'en' ? ' en' : ''));
    card.dataset.t = item.t;
    card.dataset.k = String(item.k);
    card.appendChild(createEl('span', 'tag', item.tag));
    const labelEl = createEl('span', 'ctext', item.txt);
    const labelLength = item.txt ? String(item.txt).length : 0;
    if (item.t === 'en') {
      if (labelLength >= 14) labelEl.classList.add('len-xxl');
      else if (labelLength >= 9) labelEl.classList.add('len-xl');
      else if (labelLength >= 7) labelEl.classList.add('len-lg');
    } else if (labelLength >= 16) {
      labelEl.classList.add('len-lg');
    }
    card.appendChild(labelEl);
    card.setAttribute('aria-label', item.label);
    cardEls.set(item.t + ':' + item.k, card);
    cardsFrag.appendChild(card);
  });
  cardsEl.appendChild(cardsFrag);

  boardEl.appendChild(headEl);
  boardEl.appendChild(cardsEl);
  player.refs = {
    board: boardEl,
    name: nameEl,
    progress: fillEl,
    cleared: clearedEl,
    errors: errorEl,
    combo: comboEl,
    cards: cardsEl,
    cardEls: cardEls
  };
  return boardEl;
};

Game.refreshHud = function (round) {
  let remain = 0;
  round.players.forEach(function (p) { remain += p.left; });
  const remainEl = byId('remain');
  if (remainEl) remainEl.textContent = String(remain);
};

Game.updatePlayerStats = function (player) {
  if (!player || !player.refs) return;
  const refs = player.refs;
  refs.cleared.textContent = String(player.cleared);
  refs.errors.textContent = String(player.errors);
  refs.combo.textContent = String(player.combo);
  const percent = player.words.length ? (player.cleared / player.words.length) * 100 : 0;
  refs.progress.style.width = percent + '%';
};

Game.handleCardTap = function (playerIndex, type, key, cardEl) {
  const round = this.round;
  if (!round || round.finished) return false;
  const player = round.players[playerIndex];
  if (!player || !player.refs) return false;
  if (type !== 'zh' && type !== 'en') return false;
  key = Number(key);
  if (!Number.isInteger(key)) return false;
  const cardKey = type + ':' + key;
  if (player.gone.has(cardKey)) return false;

  const nowCard = player.refs.cardEls.get(cardKey);
  if (!nowCard || nowCard.classList.contains('gone')) return false;

  if (player.sel && (player.gone.has(player.sel.t + ':' + player.sel.k) || !player.sel.el || !player.sel.el.classList.contains('sel'))) {
    player.sel = null;
  }

  if (!player.sel) {
    player.sel = { t: type, k: key, el: nowCard };
    nowCard.classList.add('sel');
    return true;
  }
  if (player.sel.t === type) {
    if (player.sel.k !== key) {
      player.sel.el.classList.remove('sel');
      player.sel = { t: type, k: key, el: nowCard };
      nowCard.classList.add('sel');
    }
    return true;
  }

  const selected = player.sel;
  player.sel = null;
  selected.el.classList.remove('sel');

  if (selected.k === key) {
    const zhCard = player.refs.cardEls.get('zh:' + key);
    const enCard = player.refs.cardEls.get('en:' + key);
    player.gone.add('zh:' + key);
    player.gone.add('en:' + key);
    if (zhCard) { zhCard.classList.add('gone'); zhCard.classList.remove('sel', 'wrong'); }
    if (enCard) { enCard.classList.add('gone'); enCard.classList.remove('sel', 'wrong'); }
    player.cleared++;
    player.left = Math.max(0, player.words.length - player.cleared);
    player.combo++;
    if (player.combo > player.maxCombo) player.maxCombo = player.combo;
    this.updatePlayerStats(player);
    this.refreshHud(round);
    const progress = {
      roundId: round.id,
      source: round.source,
      playerId: player.id,
      playerIndex: player.index,
      name: player.name,
      cleared: player.cleared,
      total: player.words.length,
      left: player.left,
      errors: player.errors,
      combo: player.combo,
      maxCombo: player.maxCombo,
      elapsedMs: Date.now() - round.startedAt,
      matched: true
    };
    emit('player:progress', progress);
    if (player.left <= 0) this.finishRound(player.index);
    return true;
  }

  player.combo = 0;
  player.errors++;
  if (selected.el) selected.el.classList.add('wrong');
  if (nowCard) nowCard.classList.add('wrong');
  this.updatePlayerStats(player);
  const wrongA = selected.el;
  const wrongB = nowCard;
  setTimeout(function () {
    if (wrongA) wrongA.classList.remove('wrong');
    if (wrongB) wrongB.classList.remove('wrong');
  }, 320);
  emit('player:progress', {
    roundId: round.id,
    source: round.source,
    playerId: player.id,
    playerIndex: player.index,
    name: player.name,
    cleared: player.cleared,
    total: player.words.length,
    left: player.left,
    errors: player.errors,
    combo: 0,
    maxCombo: player.maxCombo,
    elapsedMs: Date.now() - round.startedAt,
    matched: false
  });
  return true;
};

Game.finishRound = function (winnerIndex) {
  const round = this.round;
  if (!round || round.finished) return false;
  const winner = round.players[winnerIndex];
  if (!winner) return false;
  round.finished = true;
  if (round.timerId) { clearInterval(round.timerId); round.timerId = null; }
  const elapsedMs = Date.now() - round.startedAt;
  round.endedAt = Date.now();
  winner.finishedAt = elapsedMs;
  const ranking = round.players.map(function (p, i) {
    return {
      index: i, id: p.id, name: p.name,
      cleared: p.cleared, total: p.words.length, left: p.left,
      errors: p.errors, maxCombo: p.maxCombo,
      finishedAt: p.finishedAt
    };
  }).sort(function (a, b) {
    if (a.left !== b.left) return a.left - b.left;
    const af = a.finishedAt == null ? Infinity : a.finishedAt;
    const bf = b.finishedAt == null ? Infinity : b.finishedAt;
    if (af !== bf) return af - bf;
    return a.index - b.index;
  });
  round.result = {
    winnerIndex: winnerIndex,
    winnerId: winner.id,
    winnerName: winner.name,
    elapsedMs: elapsedMs,
    ranking: ranking
  };
  this.pointers.clear();
  emit('round:finish', this.publicState(round, true));
  showResult(round);
  return true;
};

Game.abort = function (reason) {
  const round = this.round;
  this.pointers.clear();
  if (!round) return;
  if (round.timerId) { clearInterval(round.timerId); round.timerId = null; }
  if (!round.finished) {
    round.finished = true;
    round.aborted = true;
    round.endedAt = Date.now();
    emit('round:abort', {
      roundId: round.id,
      source: round.source,
      reason: reason || 'user',
      elapsedMs: round.endedAt - round.startedAt
    });
  }
};

Game.getState = function () {
  const round = this.round;
  if (!round) return { running: false, roundId: null };
  return this.publicState(round, true);
};

Game.publicState = function (round, includePlayers) {
  if (!round) return null;
  const state = {
    roundId: round.id,
    source: round.source,
    settings: round.settings,
    bankName: round.bankName,
    startedAt: round.startedAt,
    elapsedMs: round.finished ? (round.endedAt - round.startedAt) : (Date.now() - round.startedAt),
    finished: round.finished,
    aborted: !!round.aborted
  };
  if (includePlayers) {
    state.players = round.players.map(function (p) {
      return {
        id: p.id,
        index: p.index,
        name: p.name,
        cleared: p.cleared,
        total: p.words.length,
        left: p.left,
        errors: p.errors,
        combo: p.combo,
        maxCombo: p.maxCombo,
        finishedAt: p.finishedAt
      };
    });
  }
  if (round.result) state.result = round.result;
  return state;
};

Game.initPointers = function () {
  if (this.pointersBound) return;
  this.pointersBound = true;
  const self = this;

  function activateCard(card) {
    if (!card) return;
    const board = card.closest('.pboard');
    if (!board) return;
    const round = self.round;
    if (!round || round.finished) return;
    self.handleCardTap(Number(board.dataset.pi), card.dataset.t, Number(card.dataset.k), card);
  }

  if (!window.PointerEvent) {
    // 很旧的浏览器兜底：只能单点（现代手机/电脑都走 Pointer Events 多点分支）
    document.addEventListener('click', function (event) {
      const card = event.target && event.target.closest ? event.target.closest('.card') : null;
      if (card) activateCard(card);
    });
    return;
  }

  document.addEventListener('pointerdown', function (event) {
    const round = self.round;
    if (!round || round.finished) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const card = event.target && event.target.closest ? event.target.closest('.card') : null;
    if (!card || card.classList.contains('gone')) return;
    const board = card.closest('.pboard');
    if (!board) return;
    self.pointers.set(event.pointerId, {
      roundId: round.id,
      playerIndex: Number(board.dataset.pi),
      key: card.dataset.t + ':' + card.dataset.k,
      x: event.clientX,
      y: event.clientY
    });
  }, { passive: true });

  document.addEventListener('pointerup', function (event) {
    const info = self.pointers.get(event.pointerId);
    if (!info) return;
    self.pointers.delete(event.pointerId);
    const round = self.round;
    if (!round || round.finished || round.id !== info.roundId) return;
    const dx = (event.clientX || 0) - info.x;
    const dy = (event.clientY || 0) - info.y;
    if (dx * dx + dy * dy > 144) return; // 超过 12px，视为滚动/拖动
    const player = round.players[info.playerIndex];
    if (!player || !player.refs) return;
    const card = player.refs.cardEls.get(info.key);
    if (!card || card.classList.contains('gone')) return;
    self.handleCardTap(info.playerIndex, card.dataset.t, Number(card.dataset.k), card);
  }, { passive: true });

  document.addEventListener('pointercancel', function (event) {
    self.pointers.delete(event.pointerId);
  });
  window.addEventListener('blur', function () { self.pointers.clear(); });
  document.addEventListener('contextmenu', function (event) {
    const target = event.target;
    if (target && target.closest && target.closest('.card')) event.preventDefault();
  });
};

function showResult(round) {
  const result = round.result;
  if (!result) return;
  const titleEl = byId('resTitle');
  const bodyEl = byId('resText');
  const isMulti = round.players.length > 1;
  titleEl.textContent = isMulti ? (result.winnerName + ' 获胜') : '挑战完成';

  clearNode(bodyEl);
  const summary = createEl('div', 'res-summary');
  const winner = round.players[result.winnerIndex];
  const timeEl = createEl('div', 'res-time');
  timeEl.appendChild(createEl('span', 'res-time-value', formatSeconds(result.elapsedMs)));
  timeEl.appendChild(createEl('span', 'res-time-unit', '秒'));
  summary.appendChild(createEl('div', 'res-time-label', '本局用时'));
  summary.appendChild(timeEl);
  summary.appendChild(createEl('div', 'res-meta', '词库：' + (round.bankName || '自定义词库') + ' · 模式：' + (round.settings.modeName || roundModeName(round.players.length))));
  bodyEl.appendChild(summary);

  if (isMulti) {
    const list = createEl('div', 'rank-list');
    result.ranking.forEach(function (row, index) {
      const rankRow = createEl('div', 'rank-row' + (index === 0 ? ' first' : ''));
      rankRow.appendChild(createEl('span', 'rank-pos', '#' + (index + 1)));
      rankRow.appendChild(createEl('span', 'rank-name', row.name));
      rankRow.appendChild(createEl('span', 'rank-info', row.left > 0 ? ('剩余 ' + row.left + ' 对') : ('完成 ' + formatSeconds(row.finishedAt) + ' 秒')));
      list.appendChild(rankRow);
    });
    bodyEl.appendChild(list);
  } else {
    const errors = winner ? winner.errors : 0;
    bodyEl.appendChild(createEl('div', 'res-meta', '失误：' + errors + ' 次'));
  }
  byId('result').classList.add('show');
}

function hideResult() {
  const el = byId('result');
  if (el) el.classList.remove('show');
}
