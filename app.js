(function () {
  'use strict';

  var L = window.MiaoLogic;
  var bridge = window.AndroidBridge || null;
  var STORAGE_KEY = 'miaodrink.state.v1';
  var WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  var AMOUNT_PRESETS = [30, 50, 100, 150, 200];
  var GOAL_PRESETS = [120, 150, 180, 220];
  var QUICK_TINTS = ['a', 'b', 'c', 'd'];
  var TABS = ['today', 'history', 'settings'];

  function byId(id) {
    return document.getElementById(id);
  }

  var overlay = byId('overlay');
  var sheet = byId('sheet');
  var sheetContent = byId('sheetContent');
  var toast = byId('toast');
  var toastText = byId('toastText');
  var toastAction = byId('toastAction');
  var floatLayer = byId('floatLayer');
  var settingsForm = byId('settingsForm');
  var catNameInput = byId('catNameInput');
  var goalInput = byId('goalInput');
  var nameError = byId('nameError');
  var goalError = byId('goalError');
  var profileCatName = byId('profileCatName');
  var importFileInput = byId('importFileInput');

  var state = loadState();
  var activeTab = 'today';
  var currentDateKey = L.localDateKey(new Date());
  var modal = null;
  var modalReturn = null;
  var previousFocus = null;
  var sheetOpenScrollY = 0;
  var settingsDirty = false;
  var scrollPositions = { today: 0, history: 0, settings: 0 };
  var toastTimer = null;
  var toastHideTimer = null;
  var toastVersion = 0;
  var toastActionFn = null;

  function loadState() {
    var raw = '';
    try {
      if (bridge && typeof bridge.loadData === 'function') {
        raw = bridge.loadData();
      } else if (window.localStorage) {
        raw = window.localStorage.getItem(STORAGE_KEY) || '';
      }
    } catch (error) {
      raw = '';
    }
    return L.normalizeState(raw, Date.now());
  }

  function saveState() {
    var raw = JSON.stringify(state);
    try {
      if (bridge && typeof bridge.saveData === 'function') {
        return bridge.saveData(raw) !== false;
      }
      if (window.localStorage) {
        window.localStorage.setItem(STORAGE_KEY, raw);
        return true;
      }
    } catch (error) {
      return false;
    }
    return false;
  }

  function commitState() {
    var saved = saveState();
    if (!saved) showToast('保存失败，请检查存储空间后重试');
    return saved;
  }

  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch];
    });
  }

  function haptic() {
    if (bridge && typeof bridge.tap === 'function') {
      try {
        bridge.tap();
      } catch (error) {
        // Haptics are a nicety; never let them block a record.
      }
    }
  }

  function todayKey() {
    return L.localDateKey(new Date());
  }

  function monthDay(dateKey) {
    var date = L.parseDateKey(dateKey);
    return date ? (date.getMonth() + 1) + '月' + date.getDate() + '日' : dateKey;
  }

  function dateWithWeekday(dateKey) {
    var date = L.parseDateKey(dateKey);
    return date ? monthDay(dateKey) + ' · ' + WEEKDAYS[date.getDay()] : dateKey;
  }

  function relativeDayName(dateKey, endKey) {
    if (dateKey === endKey) return '今天';
    if (dateKey === L.addDays(endKey, -1)) return '昨天';
    var date = L.parseDateKey(dateKey);
    return date ? WEEKDAYS[date.getDay()] : dateKey;
  }

  function makeRecordId(timestamp) {
    try {
      if (window.crypto && typeof window.crypto.randomUUID === 'function') {
        return window.crypto.randomUUID();
      }
    } catch (error) {
      // Fall through to a local-only identifier.
    }
    return 'r-' + timestamp + '-' + Math.random().toString(36).slice(2, 10);
  }

  function sortRecords() {
    state.records.sort(function (a, b) { return a.timestamp - b.timestamp; });
  }

  function findRecord(id) {
    for (var i = 0; i < state.records.length; i += 1) {
      if (state.records[i].id === id) return state.records[i];
    }
    return null;
  }

  function preferredScrollBehavior() {
    try {
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return 'auto';
    } catch (error) {
      // Ignore media query failures.
    }
    return 'smooth';
  }

  /* ───────────────────────── Toast ───────────────────────── */

  function showToast(message, actionLabel, actionFn, duration) {
    toastVersion += 1;
    var version = toastVersion;
    window.clearTimeout(toastTimer);
    window.clearTimeout(toastHideTimer);
    toastText.textContent = message;
    if (actionLabel && typeof actionFn === 'function') {
      toastAction.hidden = false;
      toastAction.textContent = actionLabel;
      toastActionFn = actionFn;
    } else {
      toastAction.hidden = true;
      toastAction.textContent = '';
      toastActionFn = null;
    }
    toast.hidden = false;
    toast.classList.remove('is-visible');
    // Force a style flush so the enter transition plays on repeated toasts.
    void toast.offsetWidth;
    toast.classList.add('is-visible');
    var visibleFor = duration || (actionLabel ? 5000 : 2800);
    toastTimer = window.setTimeout(function () {
      if (version !== toastVersion) return;
      toast.classList.remove('is-visible');
      toastHideTimer = window.setTimeout(function () {
        if (version !== toastVersion) return;
        toast.hidden = true;
        toastActionFn = null;
      }, 260);
    }, visibleFor);
  }

  toastAction.addEventListener('click', function () {
    var action = toastActionFn;
    toastActionFn = null;
    toast.classList.remove('is-visible');
    toast.hidden = true;
    if (action) action();
  });

  /* ───────────────────────── Rendering: today ───────────────────────── */

  function emptyCard(title, desc, compact) {
    return '' +
      '<div class="empty-card' + (compact ? ' is-compact' : '') + '">' +
        '<div class="empty-art" aria-hidden="true"><svg class="empty-bowl" viewBox="0 0 64 48"><use href="#i-bowl"></use></svg></div>' +
        '<span class="empty-title">' + esc(title) + '</span>' +
        '<span class="empty-desc">' + esc(desc) + '</span>' +
      '</div>';
  }

  function recordRowHtml(record) {
    var time = L.formatClock(record.timestamp, false);
    return '' +
      '<article class="record-row">' +
        '<span class="record-time">' + esc(time) + '</span>' +
        '<span class="record-water" aria-hidden="true"><svg class="icon"><use href="#i-drop"></use></svg></span>' +
        '<span class="record-amount">' + esc(record.amount) + '<small>ml</small></span>' +
        '<button type="button" class="record-delete" data-action="delete-record" data-id="' + esc(record.id) + '" aria-label="删除 ' + esc(time) + ' 的 ' + esc(record.amount) + ' 毫升记录">' +
          '<svg class="icon" aria-hidden="true"><use href="#i-trash"></use></svg>' +
        '</button>' +
      '</article>';
  }

  function renderToday() {
    var today = todayKey();
    var date = L.parseDateKey(today);
    var dayRecords = L.getRecordsForDate(state.records, today);
    var total = dayRecords.reduce(function (sum, record) { return sum + record.amount; }, 0);
    var goal = state.cat.dailyGoal;
    var progress = L.goalProgress(total, goal);
    var heroCard = byId('heroCard');
    var progressBar = byId('heroProgress');

    byId('todayWeekday').textContent = WEEKDAYS[date.getDay()];
    byId('todayMonth').textContent = (date.getMonth() + 1) + '月';
    byId('todayDay').textContent = String(date.getDate());
    byId('todayDateTile').setAttribute('datetime', today);
    byId('heroCatName').textContent = state.cat.name;
    byId('todayTotal').textContent = String(total);
    byId('heroGoal').textContent = String(goal);
    byId('heroPercent').textContent = progress.percent + '%';
    byId('heroProgressFill').style.width = progress.percent + '%';
    progressBar.setAttribute('aria-valuemax', String(goal));
    progressBar.setAttribute('aria-valuenow', String(Math.min(total, goal)));
    progressBar.setAttribute('aria-valuetext', '已喝 ' + total + ' 毫升，目标 ' + goal + ' 毫升');
    heroCard.classList.toggle('is-complete', progress.achieved);

    var status;
    if (!dayRecords.length) {
      status = '今天还没有记录，先喝一小口吧';
    } else if (!progress.achieved) {
      status = '还差 ' + progress.remaining + ' ml 就达标啦';
    } else if (progress.excess > 0) {
      status = '今天已达标，超出目标 ' + progress.excess + ' ml';
    } else {
      status = '今天刚好达标，真棒！';
    }
    byId('heroStatusText').textContent = status;
    byId('todayRecordCount').textContent = String(dayRecords.length);
    byId('undoLastBtn').hidden = dayRecords.length === 0;
    byId('todayRecordList').innerHTML = dayRecords.length
      ? dayRecords.map(recordRowHtml).join('')
      : emptyCard('今天还没有喝水记录', '点上面的小水滴，记下第一笔吧');
    renderQuickButtons();
  }

  function renderQuickButtons() {
    var buttons = document.querySelectorAll('.quick-btn[data-quick-index]');
    Array.prototype.forEach.call(buttons, function (button) {
      var index = Number(button.getAttribute('data-quick-index'));
      var amount = state.quickAmounts[index];
      if (!amount) return;
      button.setAttribute('data-quick', String(amount));
      button.setAttribute('aria-label', '记录喝水 ' + amount + ' 毫升');
      var number = button.querySelector('.quick-number');
      if (number) number.textContent = String(amount);
      button.classList.toggle('is-long', String(amount).length >= 4);
    });
  }

  /* ───────────────────────── Rendering: history & chart ───────────────────────── */

  function chartColumnHtml(day, today, goal, domainMax) {
    var date = L.parseDateKey(day.dateKey);
    var ratio = day.total / domainMax;
    var height = day.total > 0 ? Math.max(ratio * 100, 2.5) : 0;
    var classes = ['bar-col'];
    if (day.total === 0) classes.push('is-zero');
    if (day.goalMet) classes.push('is-goal');
    if (day.dateKey === today) classes.push('is-today');
    var label = monthDay(day.dateKey) + '，' + relativeDayName(day.dateKey, today) + '，饮水 ' + day.total + ' 毫升，目标 ' + goal + ' 毫升，' + (day.goalMet ? '已达标' : '未达标');
    var dayName = day.dateKey === today ? '今天' : WEEKDAYS[date.getDay()];
    return '' +
      '<button type="button" class="' + classes.join(' ') + '" data-action="open-day" data-date="' + esc(day.dateKey) + '" aria-label="' + esc(label) + '：查看当天明细">' +
        '<span class="bar-value">' + (day.total > 0 ? esc(day.total) : '') + '</span>' +
        '<span class="bar-slot"><span class="bar-fill" style="height:' + height.toFixed(2) + '%"></span></span>' +
        '<span class="bar-label"><b>' + esc(dayName) + '</b><small>' + (date.getMonth() + 1) + '/' + date.getDate() + '</small></span>' +
      '</button>';
  }

  function renderChart(days, today, goal) {
    var maxTotal = days.reduce(function (max, day) { return Math.max(max, day.total); }, 0);
    var domainMax = Math.max(goal * 1.15, maxTotal * 1.1, 1);
    var goalLineTop = 22 + (1 - goal / domainMax) * 140;
    var columns = days.map(function (day) {
      return chartColumnHtml(day, today, goal, domainMax);
    }).join('');
    byId('chartPlot').innerHTML = '<span class="goal-line" style="top:' + goalLineTop.toFixed(2) + 'px" aria-hidden="true"></span>' + columns;
  }

  function dayCardHtml(dateKey, today, goal, dayRecords) {
    var date = L.parseDateKey(dateKey);
    var total = dayRecords.reduce(function (sum, record) { return sum + record.amount; }, 0);
    var progress = L.goalProgress(total, goal);
    var isToday = dateKey === today;
    var name = relativeDayName(dateKey, today);
    var tag = progress.achieved
      ? '<span class="tag tag-ok">已达标</span>'
      : '<span class="tag tag-soft">差 ' + progress.remaining + ' ml</span>';
    var width = total > 0 ? Math.max(progress.percent, 4) : 0;
    var classes = 'day-card' + (progress.achieved ? ' is-goal' : '') + (isToday ? ' is-today' : '');
    var aria = monthDay(dateKey) + '，' + name + '，共喝 ' + total + ' 毫升，目标 ' + goal + ' 毫升，' + (progress.achieved ? '已达标' : '还差 ' + progress.remaining + ' 毫升') + '，点击查看明细';
    return '' +
      '<button type="button" class="' + classes + '" data-action="open-day" data-date="' + esc(dateKey) + '" aria-label="' + esc(aria) + '">' +
        '<span class="day-date"><b>' + date.getDate() + '</b><small>' + (date.getMonth() + 1) + '月</small></span>' +
        '<span class="day-main">' +
          '<span class="day-top"><span class="day-name">' + esc(name) + '</span>' + tag + '</span>' +
          '<span class="day-bar" aria-hidden="true"><i style="width:' + width + '%"></i></span>' +
          '<span class="day-sub">' + dayRecords.length + ' 笔记录</span>' +
        '</span>' +
        '<span class="day-total"><b>' + total + '</b><small>/ ' + goal + ' ml</small></span>' +
      '</button>';
  }

  function renderHistory() {
    var today = todayKey();
    var goal = state.cat.dailyGoal;
    var aggregate = L.aggregate(state.records, today, 7, goal);
    byId('avgValue').textContent = String(Math.round(aggregate.average));
    byId('avgGoalText').textContent = '每日目标 ' + goal + ' ml';
    byId('goalDays').textContent = String(aggregate.goalDays);
    byId('weekTotal').textContent = String(aggregate.total);
    renderChart(aggregate.days, today, goal);

    var dateMap = {};
    state.records.forEach(function (record) {
      var key = L.localDateKey(record.timestamp);
      if (key <= today) dateMap[key] = true;
    });
    var dateKeys = Object.keys(dateMap).sort(function (a, b) {
      return a < b ? 1 : a > b ? -1 : 0;
    });
    byId('historyCount').textContent = '共 ' + dateKeys.length + ' 天';
    byId('historyList').innerHTML = dateKeys.length
      ? dateKeys.map(function (key) {
          return dayCardHtml(key, today, goal, L.getRecordsForDate(state.records, key));
        }).join('')
      : emptyCard('还没有饮水记录', '从今天的第一口开始，慢慢积累小猫的饮水足迹吧。');
  }

  function renderProfile() {
    if (!settingsDirty) profileCatName.textContent = state.cat.name;
    byId('avatarBtn').setAttribute('aria-label', '打开小猫档案：' + state.cat.name);
    document.title = '喵饮记 · ' + state.cat.name + '的饮水手账';
  }

  function renderAll() {
    currentDateKey = todayKey();
    renderToday();
    renderHistory();
    renderProfile();
    if (!settingsDirty) syncSettingsForm();
  }

  /* ───────────────────────── Rendering: settings form ───────────────────────── */

  function syncGoalPresets() {
    var current = Number(goalInput.value);
    var presets = document.querySelectorAll('[data-goal-preset]');
    Array.prototype.forEach.call(presets, function (button) {
      button.classList.toggle('is-active', Number(button.getAttribute('data-goal-preset')) === current);
    });
  }

  function clearSettingsError(fieldName) {
    var errorEl = fieldName === 'name' ? nameError : goalError;
    var input = fieldName === 'name' ? catNameInput : goalInput;
    var field = input.closest('.field');
    errorEl.hidden = true;
    errorEl.textContent = '';
    if (field) field.classList.remove('has-error');
    input.removeAttribute('aria-invalid');
  }

  function setSettingsError(fieldName, message) {
    var errorEl = fieldName === 'name' ? nameError : goalError;
    var input = fieldName === 'name' ? catNameInput : goalInput;
    var field = input.closest('.field');
    if (message) {
      errorEl.textContent = message;
      errorEl.hidden = false;
      if (field) field.classList.add('has-error');
      input.setAttribute('aria-invalid', 'true');
    } else {
      clearSettingsError(fieldName);
    }
  }

  function syncSettingsForm() {
    catNameInput.value = state.cat.name;
    goalInput.value = String(state.cat.dailyGoal);
    clearSettingsError('name');
    clearSettingsError('goal');
    syncGoalPresets();
    profileCatName.textContent = state.cat.name;
    settingsDirty = false;
  }

  function markSettingsDirty() {
    settingsDirty = true;
  }

  function stepGoal(delta) {
    var current = Number(goalInput.value);
    if (!isFinite(current) || goalInput.value.trim() === '') current = state.cat.dailyGoal;
    var next = Math.min(L.MAX_GOAL, Math.max(L.MIN_GOAL, Math.round(current) + delta));
    goalInput.value = String(next);
    markSettingsDirty();
    clearSettingsError('goal');
    syncGoalPresets();
    haptic();
  }

  function handleSettingsSubmit(event) {
    event.preventDefault();
    var result = L.validateSettings(catNameInput.value, goalInput.value);
    setSettingsError('name', result.errors.name || '');
    setSettingsError('goal', result.errors.goal || '');
    if (!result.ok) {
      if (result.errors.name) catNameInput.focus();
      else goalInput.focus();
      return;
    }
    haptic();
    state.cat.name = result.values.name;
    state.cat.dailyGoal = result.values.dailyGoal;
    settingsDirty = false;
    var saved = commitState();
    renderAll();
    if (saved) showToast('已保存，每日目标 ' + state.cat.dailyGoal + ' ml');
  }

  /* ───────────────────────── Records & undo ───────────────────────── */

  function recordPopupFeedback(button, amount) {
    if (button) {
      button.classList.remove('is-tapped');
      void button.offsetWidth;
      button.classList.add('is-tapped');
      window.setTimeout(function () { button.classList.remove('is-tapped'); }, 420);
    }
    var rect = button ? button.getBoundingClientRect() : { left: window.innerWidth / 2 - 20, top: window.innerHeight * 0.45, width: 40, height: 20 };
    var bubble = document.createElement('span');
    bubble.className = 'float-drop';
    bubble.textContent = '+' + amount + ' ml';
    bubble.style.left = (rect.left + rect.width / 2) + 'px';
    bubble.style.top = (rect.top + 4) + 'px';
    floatLayer.appendChild(bubble);
    window.setTimeout(function () {
      if (bubble.parentNode) bubble.parentNode.removeChild(bubble);
    }, 900);
    var heroAmount = byId('heroAmount');
    heroAmount.classList.remove('pop');
    void heroAmount.offsetWidth;
    heroAmount.classList.add('pop');
    window.setTimeout(function () { heroAmount.classList.remove('pop'); }, 450);
  }

  function quickAdd(amount, button) {
    var now = Date.now();
    var today = L.localDateKey(now);
    var before = L.goalProgress(L.dailyTotal(state.records, today), state.cat.dailyGoal);
    haptic();
    state.records.push({ id: makeRecordId(now), amount: amount, timestamp: now });
    sortRecords();
    var saved = commitState();
    renderAll();
    recordPopupFeedback(button, amount);
    if (saved) {
      var totalNow = L.dailyTotal(state.records, today);
      var after = L.goalProgress(totalNow, state.cat.dailyGoal);
      if (!before.achieved && after.achieved) {
        showToast('今天已达标！已经喝了 ' + totalNow + ' ml');
      }
    }
  }

  function takeRecord(id) {
    var index = -1;
    for (var i = 0; i < state.records.length; i += 1) {
      if (state.records[i].id === id) {
        index = i;
        break;
      }
    }
    if (index < 0) return null;
    var removed = state.records.splice(index, 1)[0];
    var saved = commitState();
    renderAll();
    if (modal && modal.type === 'day') renderSheetKeepingScroll();
    return { record: removed, saved: saved };
  }

  function restoreRecord(record) {
    if (!record || findRecord(record.id)) return;
    haptic();
    state.records.push(record);
    sortRecords();
    var saved = commitState();
    renderAll();
    if (modal && modal.type === 'day') renderSheetKeepingScroll();
    if (saved) showToast('已恢复 ' + record.amount + ' ml');
  }

  function deleteRecord(id) {
    var result = takeRecord(id);
    if (!result) return;
    haptic();
    if (result.saved) {
      showToast('已删除 ' + result.record.amount + ' ml', '撤销', function () {
        restoreRecord(result.record);
      });
    }
  }

  function undoLast() {
    var today = todayKey();
    var todayRecords = L.getRecordsForDate(state.records, today);
    if (!todayRecords.length) return;
    haptic();
    var result = takeRecord(todayRecords[0].id);
    if (!result) return;
    if (result.saved) {
      showToast('已撤销 ' + result.record.amount + ' ml', '恢复', function () {
        restoreRecord(result.record);
      });
    }
  }

  /* ───────────────────────── Sheets ───────────────────────── */

  function focusSheet() {
    try {
      sheet.focus({ preventScroll: true });
    } catch (error) {
      sheet.focus();
    }
  }

  function openSheet(nextModal, returnTo) {
    var wasOpen = !overlay.hidden;
    if (!wasOpen) {
      previousFocus = document.activeElement;
      sheetOpenScrollY = window.scrollY;
      overlay.hidden = false;
      document.body.classList.add('sheet-open');
    }
    modal = nextModal;
    modalReturn = returnTo || null;
    renderSheet();
    sheet.scrollTop = 0;
    focusSheet();
  }

  function closeSheet() {
    if (overlay.hidden) {
      modal = null;
      modalReturn = null;
      return;
    }
    var restoreTarget = previousFocus;
    var restoreScroll = sheetOpenScrollY;
    overlay.hidden = true;
    document.body.classList.remove('sheet-open');
    sheet.classList.remove('sheet-confirm');
    sheetContent.innerHTML = '';
    sheet.scrollTop = 0;
    modal = null;
    modalReturn = null;
    previousFocus = null;
    window.scrollTo(0, restoreScroll);
    if (restoreTarget && document.contains(restoreTarget) && typeof restoreTarget.focus === 'function') {
      try {
        restoreTarget.focus({ preventScroll: true });
      } catch (error) {
        restoreTarget.focus();
      }
    }
  }

  function cancelSheet() {
    if (!modal) return;
    if (modal.type === 'add' && modalReturn) {
      var returnTo = modalReturn;
      openSheet(returnTo, null);
    } else {
      closeSheet();
    }
  }

  function sheetHeadHtml(kicker, title) {
    return '' +
      '<div class="sheet-head">' +
        '<div><p class="sheet-kicker">' + esc(kicker) + '</p><h2 class="sheet-title" id="sheetTitle">' + esc(title) + '</h2></div>' +
        '<button type="button" class="sheet-close" data-close-sheet aria-label="关闭"><svg class="icon" aria-hidden="true"><use href="#i-close"></use></svg></button>' +
      '</div>';
  }

  function addSheetHtml(item) {
    var date = L.parseDateKey(item.dateKey);
    var isToday = item.dateKey === todayKey();
    var dateText = date.getFullYear() + '年' + (date.getMonth() + 1) + '月' + date.getDate() + '日 · ' + WEEKDAYS[date.getDay()];
    var presets = AMOUNT_PRESETS.map(function (value) {
      return '<button type="button" class="amount-preset' + (Number(item.amount) === value ? ' is-active' : '') + '" data-amount-preset="' + value + '" aria-pressed="' + (Number(item.amount) === value ? 'true' : 'false') + '">' + value + ' ml</button>';
    }).join('');
    var isLong = String(item.amount).length > 3;
    return '' +
      sheetHeadHtml('记录饮水', '记一笔饮水') +
      '<div class="sheet-date-pill">' +
        '<svg class="icon" aria-hidden="true"><use href="#i-calendar"></use></svg>' +
        '<span>' + esc(dateText) + '</span>' +
        (isToday ? '<span class="date-pill-today">今天</span>' : '') +
      '</div>' +
      '<form id="addForm" novalidate autocomplete="off">' +
        '<div class="amount-editor" role="group" aria-label="饮水量">' +
          '<button type="button" class="amount-step" data-amount-step="-10" aria-label="减少 10 毫升">−</button>' +
          '<label class="amount-field" for="addAmount">' +
            '<input id="addAmount" name="amount" type="number" inputmode="numeric" min="1" max="2000" step="1" value="' + esc(item.amount) + '" class="' + (isLong ? 'is-long' : '') + '" aria-label="饮水量（毫升）">' +
            '<span>ml</span>' +
          '</label>' +
          '<button type="button" class="amount-step" data-amount-step="10" aria-label="增加 10 毫升">+</button>' +
        '</div>' +
        '<div class="amount-presets" role="group" aria-label="常用饮水量">' + presets + '</div>' +
        '<div class="field">' +
          '<label for="addTime">饮水时间</label>' +
          '<div class="field-control">' +
            '<svg class="icon" aria-hidden="true"><use href="#i-clock"></use></svg>' +
            '<input id="addTime" name="time" type="time" value="' + esc(item.time) + '" required>' +
          '</div>' +
        '</div>' +
        '<p class="form-error" id="addError" role="alert" hidden></p>' +
        '<button type="submit" class="primary-btn">记下这一笔<svg class="icon" aria-hidden="true"><use href="#i-check"></use></svg></button>' +
      '</form>';
  }

  function quickEditSheetHtml() {
    var cards = '';
    for (var i = 0; i < 4; i += 1) {
      cards += '' +
        '<label class="quick-edit-card quick-edit-' + QUICK_TINTS[i] + '">' +
          '<span class="quick-edit-head">' +
            '<span class="quick-edit-icon" aria-hidden="true"><svg class="icon"><use href="#i-drop"></use></svg></span>' +
            '<span>快捷按钮 ' + (i + 1) + '</span>' +
          '</span>' +
          '<span class="quick-edit-field">' +
            '<input id="quickAmount' + i + '" name="quickAmount' + i + '" type="number" inputmode="numeric" min="1" max="' + L.MAX_RECORD_AMOUNT + '" step="1" value="' + esc(state.quickAmounts[i]) + '" aria-label="快捷按钮 ' + (i + 1) + ' 的饮水量（毫升）" aria-describedby="quickEditError">' +
            '<span>ml</span>' +
          '</span>' +
        '</label>';
    }
    return '' +
      sheetHeadHtml('快捷记录', '自定义快捷饮水') +
      '<p class="sheet-lead">设置首页四个快捷按钮的饮水量，保存后点一下就能记录。</p>' +
      '<form id="quickForm" novalidate autocomplete="off">' +
        '<div class="quick-edit-grid">' + cards + '</div>' +
        '<p class="form-error" id="quickEditError" role="alert" hidden></p>' +
        '<button type="submit" class="primary-btn">保存快捷按钮<svg class="icon" aria-hidden="true"><use href="#i-check"></use></svg></button>' +
        '<button type="button" class="secondary-btn quick-reset-btn" data-sheet-action="reset-quick">填入默认值（12 / 20 / 30 / 50 ml）</button>' +
      '</form>';
  }

  function daySheetHtml(dateKey) {
    var date = L.parseDateKey(dateKey);
    var isToday = dateKey === todayKey();
    var records = L.getRecordsForDate(state.records, dateKey);
    var total = records.reduce(function (sum, record) { return sum + record.amount; }, 0);
    var goal = state.cat.dailyGoal;
    var progress = L.goalProgress(total, goal);
    var title = (date.getMonth() + 1) + '月' + date.getDate() + '日 · ' + (isToday ? '今天' : WEEKDAYS[date.getDay()]);
    var tag = total === 0
      ? '<span class="summary-tag">还没记录</span>'
      : progress.achieved
        ? '<span class="summary-tag is-ok">已达标</span>'
        : '<span class="summary-tag">还差 ' + progress.remaining + ' ml</span>';
    var listHtml = records.length
      ? '<div class="record-list">' + records.map(recordRowHtml).join('') + '</div>'
      : emptyCard('这一天还没有饮水记录', '想起来的话，可以现在补记一笔。', true);
    return '' +
      sheetHeadHtml('每日明细', title) +
      '<div class="day-summary">' +
        '<div class="day-summary-top">' +
          '<div>' +
            '<span class="summary-label">当天累计</span>' +
            '<div class="day-summary-total"><b>' + total + '</b><small>/ ' + goal + ' ml</small></div>' +
          '</div>' + tag +
        '</div>' +
        '<div class="summary-progress" aria-hidden="true"><i style="width:' + progress.percent + '%"></i></div>' +
        '<p class="summary-foot"><span>' + records.length + ' 笔记录</span><span>每日目标 ' + goal + ' ml</span></p>' +
      '</div>' +
      listHtml +
      '<button type="button" class="secondary-btn" data-sheet-action="add-for-day"><svg class="icon" aria-hidden="true"><use href="#i-plus"></use></svg>给这一天加一笔</button>';
  }

  function confirmSheetHtml() {
    return '' +
      '<div class="confirm-art" aria-hidden="true"><svg class="icon"><use href="#i-trash"></use></svg></div>' +
      '<h2 class="sheet-title" id="sheetTitle">清空全部饮水记录？</h2>' +
      '<p class="confirm-copy">这会删除所有日期的饮水数据，且无法恢复。小猫的名字和每日目标会保留；建议先导出一份完整备份。</p>' +
      '<div class="confirm-actions">' +
        '<button type="button" class="ghost-btn" data-close-sheet>再想想</button>' +
        '<button type="button" class="danger-btn" data-sheet-action="confirm-clear">确认清空</button>' +
      '</div>';
  }

  function formatBackupTime(iso) {
    if (!iso) return '未知时间';
    var moment = new Date(iso);
    if (isNaN(moment.getTime())) return '未知时间';
    return moment.getFullYear() + '年' + (moment.getMonth() + 1) + '月' + moment.getDate() + '日 '
      + L.formatClock(moment, false);
  }

  function importConfirmSheetHtml(item) {
    var imported = item.state;
    var meta = item.meta || {};
    var rows = [
      ['备份里的小猫', imported.cat.name],
      ['饮水记录', meta.recordCount + ' 笔 · ' + meta.dayCount + ' 天'],
      ['每日目标', imported.cat.dailyGoal + ' ml'],
      ['快捷按钮', imported.quickAmounts.join(' / ') + ' ml']
    ].map(function (row) {
      return '<div class="import-summary-row"><span>' + esc(row[0]) + '</span><b>' + esc(row[1]) + '</b></div>';
    }).join('');
    return '' +
      '<div class="confirm-art import-art" aria-hidden="true"><svg class="icon"><use href="#i-upload"></use></svg></div>' +
      '<h2 class="sheet-title" id="sheetTitle">恢复这份备份？</h2>' +
      '<p class="confirm-copy import-copy">恢复后会替换当前小猫档案和全部饮水记录（当前有 ' + state.records.length + ' 笔），且无法撤销。</p>' +
      '<div class="import-summary">' + rows + '</div>' +
      '<p class="import-time">备份时间：' + esc(formatBackupTime(meta.exportedAt)) + '</p>' +
      '<div class="confirm-actions">' +
        '<button type="button" class="ghost-btn" data-close-sheet>先不恢复</button>' +
        '<button type="button" class="danger-btn" data-sheet-action="confirm-import">替换并恢复</button>' +
      '</div>';
  }

  function renderSheet() {
    if (!modal) return;
    sheet.classList.toggle('sheet-confirm', modal.type === 'confirm' || modal.type === 'import-confirm');
    if (modal.type === 'add') {
      sheetContent.innerHTML = addSheetHtml(modal);
    } else if (modal.type === 'quick') {
      sheetContent.innerHTML = quickEditSheetHtml();
    } else if (modal.type === 'day') {
      sheetContent.innerHTML = daySheetHtml(modal.dateKey);
    } else if (modal.type === 'import-confirm') {
      sheetContent.innerHTML = importConfirmSheetHtml(modal.parsed);
    } else {
      sheetContent.innerHTML = confirmSheetHtml();
    }
    syncAmountInput();
  }

  function renderSheetKeepingScroll() {
    var scrollTop = sheet.scrollTop;
    renderSheet();
    sheet.scrollTop = scrollTop;
  }

  function openAddSheet(dateKey, returnTo) {
    var isToday = dateKey === todayKey();
    var defaultAmount = 50;
    if (modal && modal.type === 'add' && modal.dateKey === dateKey) defaultAmount = modal.amount;
    openSheet({
      type: 'add',
      dateKey: dateKey,
      amount: defaultAmount,
      time: isToday ? L.formatClock(new Date(), false) : '12:00'
    }, returnTo || null);
  }

  function openDaySheet(dateKey) {
    if (!L.parseDateKey(dateKey)) return;
    openSheet({ type: 'day', dateKey: dateKey }, null);
  }

  function openQuickEditSheet() {
    openSheet({ type: 'quick' }, null);
  }

  function syncAmountClass() {
    var input = byId('addAmount');
    if (!input) return;
    input.classList.toggle('is-long', String(input.value || '').length > 3);
  }

  function syncAmountPresets() {
    var input = byId('addAmount');
    if (!input) return;
    var value = Number(input.value);
    var presets = sheetContent.querySelectorAll('[data-amount-preset]');
    Array.prototype.forEach.call(presets, function (button) {
      var active = Number(button.getAttribute('data-amount-preset')) === value;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
  }

  function syncAmountInput() {
    syncAmountClass();
    syncAmountPresets();
  }

  function setAddError(message) {
    var error = byId('addError');
    var amount = byId('addAmount');
    var time = byId('addTime');
    if (!error) return;
    error.textContent = message || '';
    error.hidden = !message;
    if (amount) amount.closest('.amount-field').classList.toggle('is-invalid', !!message && message.indexOf('时间') === -1);
    if (time) time.closest('.field-control').classList.toggle('is-invalid', !!message && message.indexOf('时间') !== -1);
  }

  function adjustAmount(delta) {
    var input = byId('addAmount');
    if (!input) return;
    var current = Number(input.value);
    if (!isFinite(current) || input.value.trim() === '') current = 50;
    var next = Math.min(L.MAX_RECORD_AMOUNT, Math.max(1, Math.round(current) + delta));
    input.value = String(next);
    setAddError('');
    syncAmountInput();
    haptic();
  }

  function submitAddForm() {
    if (!modal || modal.type !== 'add') return;
    var amountInput = byId('addAmount');
    var timeInput = byId('addTime');
    if (!amountInput || !timeInput) return;
    var result = L.validateRecord(amountInput.value, modal.dateKey, timeInput.value, Date.now());
    if (!result.ok) {
      setAddError(result.error);
      if (result.error.indexOf('时间') !== -1) timeInput.focus();
      else amountInput.focus();
      return;
    }

    var dateKey = modal.dateKey;
    var returnTo = modalReturn;
    var today = todayKey();
    var amount = result.amount;
    var before = L.goalProgress(L.dailyTotal(state.records, today), state.cat.dailyGoal);
    haptic();
    state.records.push({ id: makeRecordId(result.timestamp), amount: amount, timestamp: result.timestamp });
    sortRecords();
    var saved = commitState();
    var after = L.goalProgress(L.dailyTotal(state.records, today), state.cat.dailyGoal);
    renderAll();
    if (returnTo) {
      openSheet(returnTo, null);
    } else {
      closeSheet();
    }
    if (saved) {
      var message;
      if (dateKey !== today) {
        message = '已为 ' + monthDay(dateKey) + ' 补记 ' + amount + ' ml';
      } else if (!before.achieved && after.achieved) {
        message = '记录成功，今天已达标啦！';
      } else {
        message = '已记录 ' + amount + ' ml';
      }
      showToast(message);
    }
  }

  function clearQuickEditError() {
    var error = byId('quickEditError');
    if (error) {
      error.hidden = true;
      error.textContent = '';
    }
    var fields = sheetContent.querySelectorAll('.quick-edit-field');
    Array.prototype.forEach.call(fields, function (field) {
      field.classList.remove('is-invalid');
      var input = field.querySelector('input');
      if (input) input.removeAttribute('aria-invalid');
    });
  }

  function setQuickEditError(result) {
    var error = byId('quickEditError');
    if (!error) return;
    error.textContent = result.error || '请检查快捷饮水量';
    error.hidden = false;
    var fields = sheetContent.querySelectorAll('.quick-edit-field');
    Array.prototype.forEach.call(fields, function (field, index) {
      var invalid = result.invalid.indexOf(index) !== -1;
      field.classList.toggle('is-invalid', invalid);
      var input = field.querySelector('input');
      if (input) {
        if (invalid) input.setAttribute('aria-invalid', 'true');
        else input.removeAttribute('aria-invalid');
      }
    });
    if (result.invalid.length) {
      var first = byId('quickAmount' + result.invalid[0]);
      if (first) first.focus();
    }
  }

  function resetQuickEditDefaults() {
    haptic();
    for (var i = 0; i < 4; i += 1) {
      var input = byId('quickAmount' + i);
      if (input) input.value = String(L.DEFAULT_QUICK_AMOUNTS[i]);
    }
    clearQuickEditError();
  }

  function submitQuickForm() {
    if (!modal || modal.type !== 'quick') return;
    var values = [];
    for (var i = 0; i < 4; i += 1) {
      var input = byId('quickAmount' + i);
      values.push(input ? input.value : '');
    }
    var result = L.validateQuickAmounts(values);
    if (!result.ok) {
      setQuickEditError(result);
      return;
    }
    haptic();
    state.quickAmounts = result.values.slice();
    var saved = commitState();
    renderAll();
    closeSheet();
    if (saved) showToast('已保存快捷按钮：' + state.quickAmounts.join(' / ') + ' ml');
  }

  function confirmClearAll() {
    haptic();
    state.records = [];
    var saved = commitState();
    closeSheet();
    renderAll();
    if (saved) showToast('已清空全部饮水记录');
  }

  /* ───────────────────────── Export ───────────────────────── */

  function safeFilePart(value) {
    return String(value).replace(/[\\/:*?"<>|\r\n]+/g, '_').replace(/^\.+|\.+$/g, '').slice(0, 24) || '小猫';
  }

  function downloadInBrowser(filename, content, mimeType) {
    try {
      var blob = new Blob([content], { type: mimeType });
      var url = URL.createObjectURL(blob);
      var link = document.createElement('a');
      link.href = url;
      link.download = filename;
      link.style.display = 'none';
      document.body.appendChild(link);
      link.click();
      window.setTimeout(function () {
        if (link.parentNode) link.parentNode.removeChild(link);
        URL.revokeObjectURL(url);
      }, 1000);
      return true;
    } catch (error) {
      return false;
    }
  }

  function exportCurrentData() {
    if (settingsDirty) {
      showToast('请先保存设置，再导出记录');
      return;
    }
    if (!state.records.length) {
      showToast('还没有饮水记录可以导出');
      return;
    }
    haptic();
    var filename = '喵饮记_' + safeFilePart(state.cat.name) + '_饮水记录_' + todayKey() + '.csv';
    var csv = L.buildCsv(state.records, state.cat.name);
    if (bridge && typeof bridge.exportCsv === 'function') {
      try {
        bridge.exportCsv(filename, csv);
      } catch (error) {
        showToast('无法打开导出面板，请重试');
      }
      return;
    }
    if (!downloadInBrowser(filename, csv, 'text/csv;charset=utf-8')) {
      showToast('导出失败，请重试');
      return;
    }
    showToast('CSV 已生成，请在下载中查看');
  }

  function exportCurrentBackup() {
    if (settingsDirty) {
      showToast('请先保存设置，再导出备份');
      return;
    }
    haptic();
    var backup = L.buildBackup(state, Date.now());
    var json = JSON.stringify(backup, null, 2) + '\n';
    var filename = '喵饮记_' + safeFilePart(state.cat.name) + '_完整备份_' + todayKey() + '.json';
    if (bridge && typeof bridge.exportBackup === 'function') {
      try {
        bridge.exportBackup(filename, json);
      } catch (error) {
        showToast('无法打开导出面板，请重试');
      }
      return;
    }
    if (!downloadInBrowser(filename, json, 'application/json;charset=utf-8')) {
      showToast('导出失败，请重试');
      return;
    }
    showToast('完整备份已生成，请在下载中查看');
  }

  window.miaoOnExportResult = function (ok, message) {
    showToast(typeof message === 'string' && message ? message : (ok ? '已导出 CSV 记录' : '导出未完成'));
  };

  function handleImportRaw(raw) {
    var result = L.parseBackup(raw, Date.now());
    if (!result.ok) {
      showToast(result.error || '备份文件无法读取');
      return;
    }
    haptic();
    openSheet({ type: 'import-confirm', parsed: result }, null);
  }

  window.miaoOnImportResult = function (ok, payload) {
    if (!ok) {
      showToast(typeof payload === 'string' && payload ? payload : '导入未完成');
      return;
    }
    handleImportRaw(payload);
  };

  function requestImportBackup() {
    haptic();
    if (bridge && typeof bridge.importBackup === 'function') {
      try {
        bridge.importBackup();
      } catch (error) {
        showToast('无法打开文件选择器，请重试');
      }
      return;
    }
    if (importFileInput) {
      importFileInput.value = '';
      importFileInput.click();
    } else {
      showToast('当前浏览器不支持导入文件');
    }
  }

  function handleBrowserImportFile() {
    var file = importFileInput && importFileInput.files && importFileInput.files[0];
    if (!file) return;
    if (file.size > L.MAX_BACKUP_CHARS) {
      importFileInput.value = '';
      showToast('备份文件太大，无法导入');
      return;
    }
    var reader = new FileReader();
    reader.onload = function () {
      importFileInput.value = '';
      handleImportRaw(String(reader.result || ''));
    };
    reader.onerror = function () {
      importFileInput.value = '';
      showToast('读取备份文件失败，请重试');
    };
    reader.readAsText(file, 'utf-8');
  }

  function confirmImportBackup() {
    if (!modal || modal.type !== 'import-confirm') return;
    haptic();
    state = L.normalizeState(modal.parsed.state, Date.now());
    settingsDirty = false;
    var saved = commitState();
    renderAll();
    closeSheet();
    if (saved) showToast('已恢复备份：' + state.records.length + ' 笔记录');
  }

  function requestClearAll() {
    haptic();
    if (!state.records.length) {
      showToast('还没有饮水记录可以清空');
      return;
    }
    openSheet({ type: 'confirm' }, null);
  }

  /* ───────────────────────── Navigation & events ───────────────────────── */

  function switchTab(tab) {
    if (TABS.indexOf(tab) === -1) return;
    if (tab === activeTab) {
      if (window.scrollY > 0) window.scrollTo({ top: 0, behavior: preferredScrollBehavior() });
      return;
    }
    scrollPositions[activeTab] = window.scrollY;
    activeTab = tab;
    Array.prototype.forEach.call(document.querySelectorAll('.page'), function (page) {
      page.hidden = page.getAttribute('data-page') !== tab;
    });
    Array.prototype.forEach.call(document.querySelectorAll('.tab'), function (button) {
      var active = button.getAttribute('data-tab') === tab;
      button.classList.toggle('is-active', active);
      if (active) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    });
    if (tab === 'settings' && !settingsDirty) syncSettingsForm();
    window.scrollTo(0, scrollPositions[tab] || 0);
  }

  function handleDocumentClick(event) {
    var target = event.target;
    if (!(target instanceof Element)) return;

    var closeTrigger = target.closest('[data-close-sheet]');
    if (closeTrigger) {
      cancelSheet();
      return;
    }

    var tabButton = target.closest('[data-tab]');
    if (tabButton) {
      haptic();
      switchTab(tabButton.getAttribute('data-tab'));
      return;
    }

    if (target.closest('#avatarBtn')) {
      haptic();
      switchTab('settings');
      return;
    }

    var quickButton = target.closest('[data-quick]');
    if (quickButton) {
      var quickAmount = Number(quickButton.getAttribute('data-quick'));
      if (isFinite(quickAmount) && quickAmount >= 1) {
        quickAdd(quickAmount, quickButton);
      }
      return;
    }

    if (target.closest('#openCustomBtn')) {
      haptic();
      openAddSheet(todayKey(), null);
      return;
    }

    if (target.closest('#editQuickBtn')) {
      haptic();
      openQuickEditSheet();
      return;
    }

    if (target.closest('#undoLastBtn')) {
      undoLast();
      return;
    }

    var presetButton = target.closest('[data-goal-preset]');
    if (presetButton) {
      goalInput.value = presetButton.getAttribute('data-goal-preset');
      markSettingsDirty();
      clearSettingsError('goal');
      syncGoalPresets();
      haptic();
      return;
    }

    var goalStep = target.closest('#goalMinus, #goalPlus');
    if (goalStep) {
      stepGoal(goalStep.id === 'goalPlus' ? 10 : -10);
      return;
    }

    if (target.closest('#exportBtn')) {
      exportCurrentData();
      return;
    }

    if (target.closest('#exportBackupBtn')) {
      exportCurrentBackup();
      return;
    }

    if (target.closest('#importBackupBtn')) {
      requestImportBackup();
      return;
    }

    if (target.closest('#clearAllBtn')) {
      requestClearAll();
      return;
    }

    var deleteButton = target.closest('[data-action="delete-record"]');
    if (deleteButton) {
      deleteRecord(deleteButton.getAttribute('data-id'));
      return;
    }

    var openDay = target.closest('[data-action="open-day"]');
    if (openDay) {
      haptic();
      openDaySheet(openDay.getAttribute('data-date'));
      return;
    }

    if (!modal) return;

    if (modal.type === 'add') {
      var stepButton = target.closest('[data-amount-step]');
      if (stepButton) {
        adjustAmount(Number(stepButton.getAttribute('data-amount-step')));
        return;
      }
      var amountPreset = target.closest('[data-amount-preset]');
      if (amountPreset) {
        var input = byId('addAmount');
        if (input) {
          input.value = amountPreset.getAttribute('data-amount-preset');
          setAddError('');
          syncAmountInput();
          haptic();
        }
        return;
      }
    } else if (modal.type === 'day') {
      var addForDay = target.closest('[data-sheet-action="add-for-day"]');
      if (addForDay) {
        haptic();
        openAddSheet(modal.dateKey, { type: 'day', dateKey: modal.dateKey });
        return;
      }
    } else if (modal.type === 'quick') {
      if (target.closest('[data-sheet-action="reset-quick"]')) {
        resetQuickEditDefaults();
        return;
      }
    } else if (modal.type === 'confirm') {
      if (target.closest('[data-sheet-action="confirm-clear"]')) {
        confirmClearAll();
        return;
      }
    } else if (modal.type === 'import-confirm') {
      if (target.closest('[data-sheet-action="confirm-import"]')) {
        confirmImportBackup();
        return;
      }
    }
  }

  sheetContent.addEventListener('submit', function (event) {
    if (event.target && event.target.id === 'addForm') {
      event.preventDefault();
      submitAddForm();
    } else if (event.target && event.target.id === 'quickForm') {
      event.preventDefault();
      submitQuickForm();
    }
  });

  sheetContent.addEventListener('input', function (event) {
    if (!modal) return;
    if (modal.type === 'add') {
      if (event.target.id === 'addAmount') {
        setAddError('');
        syncAmountInput();
      } else if (event.target.id === 'addTime') {
        setAddError('');
      }
    } else if (modal.type === 'quick' && event.target.id.indexOf('quickAmount') === 0) {
      clearQuickEditError();
    }
  });

  settingsForm.addEventListener('submit', handleSettingsSubmit);

  catNameInput.addEventListener('input', function () {
    markSettingsDirty();
    clearSettingsError('name');
    profileCatName.textContent = L.normalizeName(catNameInput.value);
  });

  goalInput.addEventListener('input', function () {
    markSettingsDirty();
    clearSettingsError('goal');
    syncGoalPresets();
  });

  if (importFileInput) {
    importFileInput.addEventListener('change', handleBrowserImportFile);
  }

  document.addEventListener('click', handleDocumentClick);

  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape' && modal) {
      event.preventDefault();
      cancelSheet();
      return;
    }
    if (event.key !== 'Tab' || !modal) return;
    var focusable = Array.prototype.filter.call(
      sheet.querySelectorAll('button:not([disabled]), input:not([disabled]), [href], [tabindex]:not([tabindex="-1"])'),
      function (element) { return element.offsetParent !== null; }
    );
    if (!focusable.length) {
      event.preventDefault();
      focusSheet();
      return;
    }
    var first = focusable[0];
    var last = focusable[focusable.length - 1];
    var active = document.activeElement;
    if (event.shiftKey) {
      if (active === first || active === sheet || !sheet.contains(active)) {
        event.preventDefault();
        last.focus();
      }
    } else if (active === last) {
      event.preventDefault();
      first.focus();
    }
  });

  window.addEventListener('resize', function () {
    // Keep fixed overlay/sheet sizing tied to the visual viewport on Android.
    if (modal) sheet.style.maxHeight = Math.max(300, Math.round(window.innerHeight * 0.88)) + 'px';
  });

  function handleDateRollover() {
    var nowKey = todayKey();
    if (nowKey === currentDateKey) return;
    if (modal) closeSheet();
    renderAll();
  }

  window.miaoOnResume = handleDateRollover;
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden) handleDateRollover();
  });
  window.addEventListener('focus', handleDateRollover);

  window.miaoHandleBack = function () {
    if (modal) {
      cancelSheet();
      return true;
    }
    if (activeTab !== 'today') {
      switchTab('today');
      return true;
    }
    return false;
  };

  /* ───────────────────────── Start ───────────────────────── */

  renderAll();
  window.setInterval(handleDateRollover, 30000);
}());
