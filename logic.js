(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.MiaoLogic = factory();
  }
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var DEFAULT_CAT_NAME = '小猫';
  var DEFAULT_GOAL = 180;
  var MIN_GOAL = 50;
  var MAX_GOAL = 2000;
  var MAX_RECORD_AMOUNT = 2000;
  var MAX_RECORDS = 20000;
  var DEFAULT_QUICK_AMOUNTS = [12, 20, 30, 50];
  var BACKUP_APP = 'MiaoDrink';
  var BACKUP_KIND = 'backup';
  var BACKUP_FORMAT_VERSION = 1;
  var MAX_BACKUP_CHARS = 5 * 1024 * 1024;

  function pad2(value) {
    return value < 10 ? '0' + value : String(value);
  }

  function localDateKey(input) {
    var date = input instanceof Date ? input : new Date(input);
    if (!date || isNaN(date.getTime())) return '';
    return date.getFullYear() + '-' + pad2(date.getMonth() + 1) + '-' + pad2(date.getDate());
  }

  function parseDateKey(dateKey) {
    if (typeof dateKey !== 'string') return null;
    var match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
    if (!match) return null;
    var year = Number(match[1]);
    var month = Number(match[2]);
    var day = Number(match[3]);
    var date = new Date(year, month - 1, day);
    if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) {
      return null;
    }
    return date;
  }

  function addDays(dateKey, days) {
    var date = parseDateKey(dateKey);
    if (!date) return '';
    date.setDate(date.getDate() + Number(days || 0));
    return localDateKey(date);
  }

  function getRecentDayKeys(endKey, count) {
    var total = Math.max(1, Math.floor(Number(count) || 1));
    var keys = [];
    for (var i = total - 1; i >= 0; i -= 1) {
      keys.push(addDays(endKey, -i));
    }
    return keys;
  }

  function formatClock(input, withSeconds) {
    var date = input instanceof Date ? input : new Date(input);
    if (!date || isNaN(date.getTime())) return '';
    var base = pad2(date.getHours()) + ':' + pad2(date.getMinutes());
    return withSeconds ? base + ':' + pad2(date.getSeconds()) : base;
  }

  function parseTimeMinutes(timeText) {
    if (typeof timeText !== 'string') return null;
    var match = /^(\d{1,2}):(\d{2})$/.exec(timeText.trim());
    if (!match) return null;
    var hours = Number(match[1]);
    var minutes = Number(match[2]);
    if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return null;
    return hours * 60 + minutes;
  }

  function normalizeName(value) {
    var name = String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
    var chars = Array.from(name);
    if (chars.length > 12) chars = chars.slice(0, 12);
    return chars.join('') || DEFAULT_CAT_NAME;
  }

  function clampGoal(value) {
    var goal = Number(value);
    if (!isFinite(goal)) return DEFAULT_GOAL;
    goal = Math.round(goal);
    if (goal < MIN_GOAL) return MIN_GOAL;
    if (goal > MAX_GOAL) return MAX_GOAL;
    return goal;
  }

  function normalizeQuickAmounts(values) {
    if (!Array.isArray(values) || values.length !== 4) {
      return DEFAULT_QUICK_AMOUNTS.slice();
    }
    return values.map(function (value, index) {
      var raw = String(value == null ? '' : value).trim();
      var amount = Number(raw);
      if (!raw || !isFinite(amount) || Math.floor(amount) !== amount
          || amount < 1 || amount > MAX_RECORD_AMOUNT) {
        return DEFAULT_QUICK_AMOUNTS[index];
      }
      return amount;
    });
  }

  function createDefaultState() {
    return {
      version: 2,
      cat: { name: DEFAULT_CAT_NAME, dailyGoal: DEFAULT_GOAL },
      quickAmounts: DEFAULT_QUICK_AMOUNTS.slice(),
      records: []
    };
  }

  function normalizeState(raw, now) {
    var parsed = raw;
    if (typeof raw === 'string') {
      if (!raw.trim()) return createDefaultState();
      try {
        parsed = JSON.parse(raw);
      } catch (error) {
        return createDefaultState();
      }
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return createDefaultState();
    }

    var state = createDefaultState();
    if (parsed.cat && typeof parsed.cat === 'object') {
      state.cat.name = normalizeName(parsed.cat.name);
      state.cat.dailyGoal = clampGoal(parsed.cat.dailyGoal);
    }
    state.quickAmounts = normalizeQuickAmounts(parsed.quickAmounts);

    var nowValue = Number(now) || Date.now();
    var seenIds = {};
    var sourceRecords = Array.isArray(parsed.records) ? parsed.records : [];
    for (var i = 0; i < sourceRecords.length && state.records.length < MAX_RECORDS; i += 1) {
      var item = sourceRecords[i];
      if (!item || typeof item !== 'object') continue;
      var amount = Math.round(Number(item.amount));
      var timestamp = Number(item.timestamp);
      if (!isFinite(amount) || amount < 1 || amount > MAX_RECORD_AMOUNT) continue;
      if (!isFinite(timestamp) || timestamp <= 0 || timestamp > nowValue + 366 * 24 * 60 * 60 * 1000) continue;
      var id = typeof item.id === 'string' && item.id.trim() ? item.id.trim().slice(0, 80) : '';
      if (!id || seenIds[id]) id = 'r-' + Math.round(timestamp) + '-' + i;
      var suffix = 1;
      var baseId = id;
      while (seenIds[id]) {
        suffix += 1;
        id = baseId + '-' + suffix;
      }
      seenIds[id] = true;
      state.records.push({ id: id, amount: amount, timestamp: Math.round(timestamp) });
    }
    state.records.sort(function (a, b) { return a.timestamp - b.timestamp; });
    return state;
  }

  function validateSettings(name, goal) {
    var errors = {};
    var normalized = normalizeName(name);
    if (!String(name == null ? '' : name).trim()) {
      errors.name = '给小猫起个名字吧';
    } else if (Array.from(String(name).trim()).length > 12) {
      errors.name = '名字最多 12 个字';
    }

    var rawGoal = String(goal == null ? '' : goal).trim();
    var goalNumber = Number(rawGoal);
    if (!rawGoal || !isFinite(goalNumber) || Math.floor(goalNumber) !== goalNumber) {
      errors.goal = '请输入整数毫升数';
    } else if (goalNumber < MIN_GOAL || goalNumber > MAX_GOAL) {
      errors.goal = '每日目标需在 ' + MIN_GOAL + '–' + MAX_GOAL + ' ml 之间';
    }
    return {
      ok: Object.keys(errors).length === 0,
      errors: errors,
      values: { name: normalized, dailyGoal: clampGoal(goalNumber) }
    };
  }

  function validateRecord(amountInput, dateKey, timeText, now) {
    var amount = Number(String(amountInput == null ? '' : amountInput).trim());
    if (!isFinite(amount) || Math.floor(amount) !== amount) {
      return { ok: false, error: '请输入整数毫升数' };
    }
    if (amount < 1 || amount > MAX_RECORD_AMOUNT) {
      return { ok: false, error: '单笔饮水量需在 1–' + MAX_RECORD_AMOUNT + ' ml 之间' };
    }
    var date = parseDateKey(dateKey);
    if (!date) return { ok: false, error: '请选择有效日期' };
    var minutes = parseTimeMinutes(timeText);
    if (minutes == null) return { ok: false, error: '请选择有效时间' };
    var timestamp = new Date(
      date.getFullYear(), date.getMonth(), date.getDate(),
      Math.floor(minutes / 60), minutes % 60, 0, 0
    ).getTime();
    if (localDateKey(timestamp) !== dateKey) return { ok: false, error: '请选择有效日期' };
    var nowValue = Number(now) || Date.now();
    if (timestamp > nowValue) {
      return { ok: false, error: '记录时间不能晚于现在' };
    }
    return { ok: true, amount: amount, timestamp: timestamp };
  }

  function validateQuickAmounts(values) {
    if (!Array.isArray(values) || values.length !== 4) {
      return {
        ok: false,
        error: '需要设置 4 个快捷饮水量',
        invalid: [0, 1, 2, 3],
        values: DEFAULT_QUICK_AMOUNTS.slice()
      };
    }
    var invalid = [];
    var normalized = [];
    for (var i = 0; i < values.length; i += 1) {
      var raw = String(values[i] == null ? '' : values[i]).trim();
      var amount = Number(raw);
      if (!raw || !isFinite(amount) || Math.floor(amount) !== amount
          || amount < 1 || amount > MAX_RECORD_AMOUNT) {
        invalid.push(i);
      } else {
        normalized.push(amount);
      }
    }
    if (invalid.length) {
      return {
        ok: false,
        error: '第 ' + invalid.map(function (index) { return index + 1; }).join('、')
          + ' 个快捷值需为 1–' + MAX_RECORD_AMOUNT + ' 的整数',
        invalid: invalid,
        values: DEFAULT_QUICK_AMOUNTS.slice()
      };
    }
    return { ok: true, error: '', invalid: [], values: normalized };
  }

  function getRecordsForDate(records, dateKey) {
    return (Array.isArray(records) ? records : []).filter(function (record) {
      return localDateKey(record.timestamp) === dateKey;
    }).sort(function (a, b) { return b.timestamp - a.timestamp; });
  }

  function dailyTotal(records, dateKey) {
    return getRecordsForDate(records, dateKey).reduce(function (sum, record) {
      return sum + Number(record.amount || 0);
    }, 0);
  }

  function summarizeDays(records, endKey, count, dailyGoal) {
    var goal = clampGoal(dailyGoal);
    return getRecentDayKeys(endKey, count).map(function (dateKey) {
      var dayRecords = getRecordsForDate(records, dateKey);
      var total = dayRecords.reduce(function (sum, record) { return sum + record.amount; }, 0);
      return {
        dateKey: dateKey,
        total: total,
        goalMet: total >= goal,
        recordCount: dayRecords.length
      };
    });
  }

  function aggregate(records, endKey, count, dailyGoal) {
    var days = summarizeDays(records, endKey, count, dailyGoal);
    var total = 0;
    var goalDays = 0;
    var recordCount = 0;
    days.forEach(function (day) {
      total += day.total;
      if (day.goalMet) goalDays += 1;
      recordCount += day.recordCount;
    });
    return {
      days: days,
      total: total,
      average: days.length ? total / days.length : 0,
      goalDays: goalDays,
      recordCount: recordCount
    };
  }

  function goalProgress(total, dailyGoal) {
    var goal = clampGoal(dailyGoal);
    var amount = Math.max(0, Number(total) || 0);
    return {
      percent: Math.min(100, Math.round(amount / goal * 100)),
      remaining: Math.max(0, goal - amount),
      excess: Math.max(0, amount - goal),
      achieved: amount >= goal
    };
  }

  function csvCell(value) {
    var text = String(value == null ? '' : value);
    if (/[",\r\n]/.test(text)) return '"' + text.replace(/"/g, '""') + '"';
    return text;
  }

  function buildCsv(records, catName) {
    var name = normalizeName(catName);
    var rows = (Array.isArray(records) ? records.slice() : []).sort(function (a, b) {
      return a.timestamp - b.timestamp;
    });
    var lines = ['\uFEFF' + ['猫咪', '日期', '时间', '喝水量(ml)'].map(csvCell).join(',')];
    rows.forEach(function (record) {
      var moment = new Date(record.timestamp);
      lines.push([
        name,
        localDateKey(moment),
        formatClock(moment, true),
        record.amount
      ].map(csvCell).join(','));
    });
    return lines.join('\r\n') + '\r\n';
  }

  function buildBackup(state, now) {
    var nowValue = Number(now) || Date.now();
    var clean = normalizeState(state, nowValue);
    return {
      app: BACKUP_APP,
      kind: BACKUP_KIND,
      formatVersion: BACKUP_FORMAT_VERSION,
      exportedAt: new Date(nowValue).toISOString(),
      state: {
        version: clean.version,
        cat: { name: clean.cat.name, dailyGoal: clean.cat.dailyGoal },
        quickAmounts: clean.quickAmounts.slice(),
        records: clean.records.map(function (record) {
          return { id: record.id, amount: record.amount, timestamp: record.timestamp };
        })
      }
    };
  }

  function parseBackup(raw, now) {
    var input = raw;
    if (typeof input === 'string') {
      if (input.charCodeAt(0) === 0xFEFF) input = input.slice(1);
      if (input.length > MAX_BACKUP_CHARS) return { ok: false, error: '备份文件太大，无法导入' };
      if (!input.trim()) return { ok: false, error: '备份文件是空的' };
      try {
        input = JSON.parse(input);
      } catch (error) {
        return { ok: false, error: '备份文件不是有效的 JSON' };
      }
    }
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      return { ok: false, error: '这不是喵饮记的备份文件' };
    }
    if (input.app !== BACKUP_APP || input.kind !== BACKUP_KIND) {
      return { ok: false, error: '这不是喵饮记的备份文件' };
    }
    if (input.formatVersion !== BACKUP_FORMAT_VERSION) {
      return { ok: false, error: '不支持的备份格式版本' };
    }
    if (!input.state || typeof input.state !== 'object' || Array.isArray(input.state)) {
      return { ok: false, error: '备份文件缺少数据' };
    }
    if (!Array.isArray(input.state.records)) {
      return { ok: false, error: '备份文件缺少饮水记录' };
    }

    var clean = normalizeState(input.state, now);
    var days = {};
    clean.records.forEach(function (record) {
      days[localDateKey(record.timestamp)] = true;
    });
    return {
      ok: true,
      error: '',
      state: clean,
      meta: {
        exportedAt: typeof input.exportedAt === 'string' ? input.exportedAt : '',
        recordCount: clean.records.length,
        dayCount: Object.keys(days).length
      }
    };
  }

  return {
    DEFAULT_CAT_NAME: DEFAULT_CAT_NAME,
    DEFAULT_GOAL: DEFAULT_GOAL,
    MIN_GOAL: MIN_GOAL,
    MAX_GOAL: MAX_GOAL,
    MAX_RECORD_AMOUNT: MAX_RECORD_AMOUNT,
    DEFAULT_QUICK_AMOUNTS: DEFAULT_QUICK_AMOUNTS,
    MAX_BACKUP_CHARS: MAX_BACKUP_CHARS,
    localDateKey: localDateKey,
    parseDateKey: parseDateKey,
    addDays: addDays,
    getRecentDayKeys: getRecentDayKeys,
    formatClock: formatClock,
    parseTimeMinutes: parseTimeMinutes,
    normalizeName: normalizeName,
    clampGoal: clampGoal,
    createDefaultState: createDefaultState,
    normalizeState: normalizeState,
    validateSettings: validateSettings,
    validateRecord: validateRecord,
    validateQuickAmounts: validateQuickAmounts,
    getRecordsForDate: getRecordsForDate,
    dailyTotal: dailyTotal,
    summarizeDays: summarizeDays,
    aggregate: aggregate,
    goalProgress: goalProgress,
    buildCsv: buildCsv,
    buildBackup: buildBackup,
    parseBackup: parseBackup
  };
}));
