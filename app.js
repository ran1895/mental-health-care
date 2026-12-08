(() => {
  'use strict';

  const STORAGE_KEY = 'mental-health-care.v1';
  const SLEEP_CAP = 5;
  const INITIAL_ENERGY = 5;
  const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

  const els = {
    heartDisplay: $('#heartDisplay'),
    energyValue: $('#energyValue'),
    statusHint: $('#statusHint'),
    activityGrid: $('#activityGrid'),
    timeline: $('#timeline'),
    todayCount: $('#todayCount'),
    undoBtn: $('#undoBtn'),
    navToday: $('#navToday'),
    navHistory: $('#navHistory'),
    pageToday: $('#pageToday'),
    pageHistory: $('#pageHistory'),
    weekTab: $('#weekTab'),
    monthTab: $('#monthTab'),
    prevRange: $('#prevRange'),
    nextRange: $('#nextRange'),
    rangeLabel: $('#rangeLabel'),
    historyBody: $('#historyBody'),
    manageBtn: $('#manageBtn'),
    managerModal: $('#managerModal'),
    managerList: $('#managerList'),
    activityCount: $('#activityCount'),
    sleepAmountInput: $('#sleepAmountInput'),
    saveSleepBtn: $('#saveSleepBtn'),
    sleepError: $('#sleepError'),
    addActivityBtn: $('#addActivityBtn'),
    activityFormSection: $('#activityFormSection'),
    activityForm: $('#activityForm'),
    activityFormTitle: $('#activityFormTitle'),
    activityName: $('#activityName'),
    activityAmount: $('#activityAmount'),
    activityThreshold: $('#activityThreshold'),
    formError: $('#formError'),
    formSubmitBtn: $('#formSubmitBtn'),
    cancelFormBtn: $('#cancelFormBtn'),
    editingId: $('#editingId'),
    typeButtons: $$('.type-btn'),
    dayModal: $('#dayModal'),
    dayTitle: $('#dayTitle'),
    daySub: $('#daySub'),
    dayHeart: $('#dayHeart'),
    dayEvents: $('#dayEvents'),
    confirmModal: $('#confirmModal'),
    confirmTitle: $('#confirmTitle'),
    confirmMessage: $('#confirmMessage'),
    confirmOk: $('#confirmOk'),
    confirmCancel: $('#confirmCancel'),
    toast: $('#toast')
  };

  let state;
  let historyMode = 'week';
  let historyCursor = new Date();
  let formType = 'gain';
  let confirmCallback = null;
  let toastTimer = null;
  let heartTimer = null;
  let currentDayKey = '';
  const openStack = [];
  const focusReturn = new Map();

  init();

  function init() {
    state = loadState();
    currentDayKey = todayKey();
    historyCursor = new Date();
    bindEvents();
    setPage('today');
    renderAll();
    setInterval(watchDayChange, 60000);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) watchDayChange();
    });
  }

  /* ------------------------------------------------------------
     storage & state
     ------------------------------------------------------------ */

  function defaultState() {
    return {
      version: 1,
      energy: INITIAL_ENERGY,
      settings: { sleepAmount: 3 },
      activities: [],
      events: []
    };
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return defaultState();
      return normalizeState(JSON.parse(raw));
    } catch (error) {
      return defaultState();
    }
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
      return true;
    } catch (error) {
      showToast('本地保存失败，请检查浏览器存储');
      return false;
    }
  }

  function normalizeState(data) {
    const base = defaultState();
    if (!data || typeof data !== 'object') return base;

    if (Number.isFinite(Number(data.energy))) {
      base.energy = Math.max(0, Math.round(Number(data.energy)));
    }

    if (data.settings && Number.isFinite(Number(data.settings.sleepAmount))) {
      const amount = Math.round(Number(data.settings.sleepAmount));
      if (amount >= 1) base.settings.sleepAmount = amount;
    }

    base.activities = Array.isArray(data.activities)
      ? data.activities.map(normalizeActivity).filter(Boolean)
      : [];

    base.events = Array.isArray(data.events)
      ? data.events.map(normalizeEvent).filter(Boolean)
      : [];

    const seen = new Set();
    base.activities.forEach((activity) => {
      if (!activity.id || seen.has(activity.id)) activity.id = uid();
      seen.add(activity.id);
    });

    base.version = 1;
    return base;
  }

  function normalizeActivity(activity) {
    if (!activity || typeof activity !== 'object') return null;
    const name = String(activity.name || '').trim().slice(0, 20);
    if (!name) return null;
    const amount = Math.round(Number(activity.amount));
    if (!Number.isFinite(amount) || amount < 1) return null;
    const minEnergy = Math.max(0, Math.round(Number(activity.minEnergy) || 0));
    return {
      id: String(activity.id || uid()),
      name,
      type: activity.type === 'cost' ? 'cost' : 'gain',
      amount,
      minEnergy
    };
  }

  function normalizeEvent(event) {
    if (!event || typeof event !== 'object') return null;
    const at = event.at ? new Date(event.at) : new Date();
    if (Number.isNaN(at.getTime())) return null;
    const before = Math.round(Number(event.before));
    const after = Math.round(Number(event.after));
    if (!Number.isFinite(before) || !Number.isFinite(after)) return null;
    const applied = after - before;
    const source = event.source === 'sleep' ? 'sleep' : 'activity';
    const type = event.type === 'sleep' ? 'sleep' : event.type === 'cost' ? 'cost' : 'gain';
    const dayKey = typeof event.dayKey === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(event.dayKey)
      ? event.dayKey
      : dateKey(at);
    return {
      id: String(event.id || uid()),
      at: at.toISOString(),
      dayKey,
      source,
      activityId: event.activityId ? String(event.activityId) : null,
      name: String(event.name || (source === 'sleep' ? '睡眠恢复' : '记录')).slice(0, 40),
      type,
      requested: Number.isFinite(Number(event.requested)) ? Math.round(Number(event.requested)) : Math.abs(applied),
      before,
      after,
      applied
    };
  }

  function uid() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') {
      return window.crypto.randomUUID();
    }
    return `id-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  }

  /* ------------------------------------------------------------
     energy rules
     ------------------------------------------------------------ */

  function sleepPreview() {
    const before = state.energy;
    const amount = state.settings.sleepAmount;
    const after = Math.min(before + amount, SLEEP_CAP);
    const applied = after - before;
    return { before, after, applied, amount, disabled: applied === 0 };
  }

  function activityPreview(activity) {
    const before = state.energy;
    if (before < activity.minEnergy) {
      return { before, after: before, applied: 0, disabled: true, reason: `需 ≥${activity.minEnergy}` };
    }
    if (activity.type === 'gain') {
      return { before, after: before + activity.amount, applied: activity.amount, disabled: false, reason: '' };
    }
    if (before <= 0) {
      return { before, after: before, applied: 0, disabled: true, reason: '精力不足' };
    }
    const after = Math.max(0, before - activity.amount);
    return { before, after, applied: after - before, disabled: false, reason: '' };
  }

  function triggerSleep() {
    const preview = sleepPreview();
    if (preview.disabled) {
      showToast('睡眠后仍是 5');
      return;
    }
    commitEvent({
      source: 'sleep',
      activityId: null,
      name: '睡眠恢复',
      type: 'sleep',
      requested: preview.amount,
      before: preview.before,
      after: preview.after
    });
  }

  function triggerActivity(id) {
    const activity = state.activities.find((item) => item.id === id);
    if (!activity) return;
    const preview = activityPreview(activity);
    if (preview.disabled) {
      showToast(preview.reason);
      return;
    }
    commitEvent({
      source: 'activity',
      activityId: activity.id,
      name: activity.name,
      type: activity.type,
      requested: activity.amount,
      before: preview.before,
      after: preview.after
    });
  }

  function commitEvent({ source, activityId, name, type, requested, before, after }) {
    const applied = after - before;
    if (applied === 0) return false;
    const now = new Date();
    state.energy = Math.max(0, after);
    state.events.push({
      id: uid(),
      at: now.toISOString(),
      dayKey: dateKey(now),
      source,
      activityId,
      name,
      type,
      requested,
      before,
      after: state.energy,
      applied
    });
    saveState();
    renderAll();
    bumpHeart();
    if (source === 'sleep' && applied < 0) {
      showToast(`睡眠重置到 5 · ❤ × ${state.energy}`);
    } else {
      showToast(`${name} ${signed(applied)} · ❤ × ${state.energy}`);
    }
    return true;
  }

  function undoLast() {
    if (!state.events.length) return;
    const event = state.events.pop();
    state.energy = Math.max(0, Number(event.before) || 0);
    saveState();
    renderAll();
    bumpHeart();
    showToast(`已撤销：${eventName(event)} ${signed(event.applied)}`);
  }

  /* ------------------------------------------------------------
     render today
     ------------------------------------------------------------ */

  function renderAll() {
    renderToday();
    renderHistory();
    if (openStack.includes('manager')) renderManager();
  }

  function renderToday() {
    els.energyValue.textContent = String(state.energy);
    els.heartDisplay.setAttribute('aria-label', `当前精力 ${state.energy} 点`);
    els.statusHint.textContent = hintForEnergy();
    els.undoBtn.disabled = state.events.length === 0;
    renderActivityGrid();
    renderTimeline();
  }

  function hintForEnergy() {
    if (state.energy > 5) return '精力高于 5 · 睡眠会把它重置到 5';
    if (state.energy === 0) return '精力见底了 · 先恢复一下';
    return '精力跨天保留 · 睡眠最多回到 5';
  }

  function renderActivityGrid() {
    const sleep = sleepPreview();
    let html = sleepCardHtml(sleep);

    if (!state.activities.length) {
      html += '<div class="empty-note">还没有自定义事项，先加一个吧。</div>';
    }
    html += state.activities.map(activityCardHtml).join('');
    html += `<button class="add-card" type="button" data-action="add-activity">
      ${icon('plus', 'add-plus')}
      <span>添加事项</span>
    </button>`;

    els.activityGrid.innerHTML = html;
  }

  function sleepCardHtml(preview) {
    const badgeClass = preview.applied === 0 ? 'zero' : preview.applied > 0 ? 'pos' : 'neg';
    const badgeText = signed(preview.applied);
    const disabled = preview.disabled ? ' is-disabled' : '';
    const title = preview.applied < 0 ? '睡眠重置' : '睡眠恢复';
    const label = preview.applied === 0
      ? `${title}，本次无变化`
      : `${title}，本次 ${signed(preview.applied)}，睡后 ${preview.after}`;

    return `<button class="sleep-card${disabled}" type="button" data-action="sleep" aria-disabled="${preview.disabled}" aria-label="${label}">
      <span class="sleep-icon">${icon('moon')}</span>
      <span class="sleep-info">
        <span class="sleep-name">${title}</span>
        <span class="sleep-sub">睡前 ${preview.before} → 睡后 ${preview.after}</span>
        <span class="sleep-config">配置 +${preview.amount} · 睡后封顶 5</span>
      </span>
      <span class="effect-badge ${badgeClass}">${badgeText}</span>
    </button>`;
  }

  function activityCardHtml(activity) {
    const preview = activityPreview(activity);
    const requested = activity.type === 'gain' ? activity.amount : -activity.amount;
    const display = signed(requested);
    const disabled = preview.disabled ? ' is-disabled' : '';
    const gate = activity.minEnergy > 0
      ? `<span class="gate-badge">需 ≥${activity.minEnergy}</span>`
      : '';
    const noteText = preview.disabled
      ? activity.minEnergy > 0 ? '' : preview.reason
      : preview.applied !== requested
        ? `本次 ${signed(preview.applied)}`
        : '点一下记一次';
    const note = noteText ? `<span class="card-note">${esc(noteText)}</span>` : '';
    const typeLabel = activity.type === 'gain' ? '加' : '减';
    const gateLabel = activity.minEnergy > 0 ? `，需要至少 ${activity.minEnergy} 点精力` : '';

    return `<button class="activity-card${disabled}" type="button" data-action="activity" data-id="${escAttr(activity.id)}" aria-disabled="${preview.disabled}" aria-label="${escAttr(activity.name)}，${typeLabel} ${activity.amount}${gateLabel}">
      <span class="card-top">
        <span class="activity-name">${esc(activity.name)}</span>
        <span class="effect-badge ${activity.type === 'gain' ? 'pos' : 'neg'}">${display}</span>
      </span>
      <span class="card-meta">
        ${gate}
        ${note}
      </span>
    </button>`;
  }

  function renderTimeline() {
    const events = state.events
      .filter((event) => event.dayKey === todayKey())
      .sort(byAt);

    els.todayCount.textContent = events.length ? `${events.length} 条` : '';

    if (!events.length) {
      els.timeline.innerHTML = `<div class="timeline-empty">
        ${icon('heart')}
        <p>今天还没有记录</p>
        <p>点上面的睡眠或事项，记下第一笔。</p>
      </div>`;
      return;
    }

    els.timeline.innerHTML = events.map(timelineRowHtml).join('');
  }

  function timelineRowHtml(event) {
    return `<div class="timeline-row">
      <span class="timeline-time">${timeHM(event.at)}</span>
      <span class="timeline-name">${esc(eventName(event))}</span>
      <span class="timeline-delta ${event.applied > 0 ? 'pos' : 'neg'}">${signed(event.applied)}</span>
      <span class="timeline-after">${heartInline(event.after)}</span>
    </div>`;
  }

  /* ------------------------------------------------------------
     history
     ------------------------------------------------------------ */

  function setPage(page) {
    const isToday = page === 'today';
    els.pageToday.hidden = !isToday;
    els.pageHistory.hidden = isToday;
    els.navToday.classList.toggle('active', isToday);
    els.navHistory.classList.toggle('active', !isToday);
    if (isToday) {
      els.navToday.setAttribute('aria-current', 'page');
      els.navHistory.removeAttribute('aria-current');
    } else {
      els.navHistory.setAttribute('aria-current', 'page');
      els.navToday.removeAttribute('aria-current');
      renderHistory();
    }
    window.scrollTo({ top: 0, behavior: 'auto' });
  }

  function renderHistory() {
    const isWeek = historyMode === 'week';
    els.weekTab.classList.toggle('active', isWeek);
    els.monthTab.classList.toggle('active', !isWeek);
    els.weekTab.setAttribute('aria-selected', String(isWeek));
    els.monthTab.setAttribute('aria-selected', String(!isWeek));
    if (isWeek) renderWeek();
    else renderMonth();
  }

  function renderWeek() {
    const start = startOfWeek(historyCursor);
    const end = addDays(start, 6);
    const currentWeekStart = startOfWeek(new Date());
    els.rangeLabel.textContent = formatWeekRange(start, end);
    els.nextRange.disabled = start.getTime() >= currentWeekStart.getTime();

    const startKey = dateKey(start);
    const endKey = dateKey(end);
    const weekEvents = state.events.filter((event) => event.dayKey >= startKey && event.dayKey <= endKey);
    const stats = summarize(weekEvents);
    const days = Array.from({ length: 7 }, (_, index) => addDays(start, index));

    let html = '';
    if (!weekEvents.length) html += '<div class="history-empty">这周还没有记录</div>';
    html += `<div class="history-summary">${statGrid([
      { label: '总加', value: stats.gain ? `+${stats.gain}` : '0', tone: stats.gain ? 'pos' : '' },
      { label: '总减', value: stats.spend ? `-${stats.spend}` : '0', tone: stats.spend ? 'neg' : '' },
      { label: '最常用', value: stats.top ? `${esc(stats.top.name)} ×${stats.top.count}` : '—' }
    ])}</div>`;
    html += `<div class="week-list">${days.map(weekRowHtml).join('')}</div>`;

    els.historyBody.innerHTML = html;
  }

  function weekRowHtml(date) {
    const key = dateKey(date);
    const summary = daySummary(key);
    const isToday = key === todayKey();
    const classes = [
      'day-row',
      summary.count ? '' : 'no-events',
      isToday ? 'is-today' : ''
    ].filter(Boolean).join(' ');
    const aria = `${formatCN(date)} ${weekdayCN(date)}，${summary.count ? `精力 ${summary.end}，${summary.count} 条记录` : '没有记录'}`;
    const right = summary.count
      ? `<span class="day-row-heart">${heartInline(summary.end)}</span>
         <span class="day-row-meta">
           <span class="delta ${summary.net >= 0 ? 'pos' : 'neg'}">${signed(summary.net)}</span>
           <span>${summary.count} 条</span>
         </span>`
      : `<span class="day-row-meta"><span>无记录</span></span>`;

    return `<button class="${classes}" type="button" data-day="${key}" aria-label="${escAttr(aria)}">
      <span class="day-row-date">
        <span class="day-name">${weekdayCN(date)}</span>
        <span class="day-md">${formatMD(date)}</span>
      </span>
      <span class="day-row-right">${right}</span>
    </button>`;
  }

  function renderMonth() {
    const first = new Date(historyCursor.getFullYear(), historyCursor.getMonth(), 1);
    const now = new Date();
    const isCurrentOrFuture = first.getFullYear() > now.getFullYear()
      || (first.getFullYear() === now.getFullYear() && first.getMonth() >= now.getMonth());
    els.rangeLabel.textContent = `${first.getFullYear()}年${first.getMonth() + 1}月`;
    els.nextRange.disabled = isCurrentOrFuture;

    const prefix = `${first.getFullYear()}-${pad2(first.getMonth() + 1)}-`;
    const monthEvents = state.events.filter((event) => event.dayKey.startsWith(prefix));
    const stats = summarize(monthEvents);
    const average = averageEndForMonth(monthEvents);
    const avgText = average === null ? '—' : formatAvg(average);

    let html = '';
    if (!monthEvents.length) html += '<div class="history-empty">这个月还没有记录</div>';
    html += calendarHTML(first);
    html += `<div class="history-summary month-summary">${statGrid([
      { label: '月均', value: average === null ? '—' : heartCompact(avgText) },
      { label: '总加', value: stats.gain ? `+${stats.gain}` : '0', tone: stats.gain ? 'pos' : '' },
      { label: '总减', value: stats.spend ? `-${stats.spend}` : '0', tone: stats.spend ? 'neg' : '' },
      { label: '最常用', value: stats.top ? `${esc(stats.top.name)} ×${stats.top.count}` : '—' }
    ], 'stat-grid-2')}</div>`;

    els.historyBody.innerHTML = html;
  }

  function calendarHTML(first) {
    const year = first.getFullYear();
    const month = first.getMonth();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const leading = (first.getDay() + 6) % 7;
    const today = todayKey();

    let cells = '';
    for (let index = 0; index < leading; index += 1) {
      cells += '<span class="cal-cell is-empty" aria-hidden="true"></span>';
    }

    for (let day = 1; day <= daysInMonth; day += 1) {
      const date = new Date(year, month, day);
      const key = dateKey(date);
      const summary = daySummary(key);
      const isToday = key === today;
      const isFuture = key > today;
      const classes = [
        'cal-cell',
        summary.count ? 'has-events' : '',
        isToday ? 'is-today' : '',
        isFuture ? 'is-future' : ''
      ].filter(Boolean).join(' ');
      const aria = `${formatCN(date)}，${summary.count ? `精力 ${summary.end}，${summary.count} 条记录` : '没有记录'}`;
      const heart = summary.count
        ? `<span class="cal-heart">${heartCompact(summary.end)}</span>`
        : '<span class="cal-none">·</span>';

      cells += `<button class="${classes}" type="button" data-day="${key}" aria-label="${escAttr(aria)}">
        <span class="cal-date">${day}</span>
        ${heart}
      </button>`;
    }

    const trailing = (7 - ((leading + daysInMonth) % 7)) % 7;
    for (let index = 0; index < trailing; index += 1) {
      cells += '<span class="cal-cell is-empty" aria-hidden="true"></span>';
    }

    const header = ['一', '二', '三', '四', '五', '六', '日']
      .map((name) => `<span>${name}</span>`)
      .join('');

    return `<div class="calendar">
      <div class="calendar-head">${header}</div>
      <div class="calendar-grid">${cells}</div>
    </div>`;
  }

  function openDayDetail(key) {
    const summary = daySummary(key);
    const date = parseDayKey(key);
    const now = new Date();
    const yearPrefix = date.getFullYear() !== now.getFullYear() ? `${date.getFullYear()}年` : '';

    els.dayTitle.textContent = `${yearPrefix}${date.getMonth() + 1}月${date.getDate()}日 · ${weekdayCN(date)}`;
    els.daySub.textContent = summary.count
      ? `共 ${summary.count} 条记录 · 净变化 ${signed(summary.net)}`
      : '没有记录';

    if (summary.count) {
      els.dayHeart.innerHTML = `<div class="heart-display">
        ${icon('heart', 'heart-big')}
        <span class="heart-mult" aria-hidden="true">×</span>
        <span class="heart-value">${summary.end}</span>
      </div>
      <span class="day-heart-label">当天结束</span>`;
      els.dayEvents.innerHTML = summary.events.map(dayEventHtml).join('');
    } else {
      els.dayHeart.innerHTML = '<span class="muted">—</span>';
      els.dayEvents.innerHTML = `<div class="timeline-empty">${icon('heart')}<p>这一天没有记录</p></div>`;
    }

    openModal('day');
  }

  function dayEventHtml(event) {
    return `<div class="day-event">
      <span class="timeline-time">${timeHM(event.at)}</span>
      <span class="timeline-name">${esc(eventName(event))}</span>
      <span class="timeline-delta ${event.applied > 0 ? 'pos' : 'neg'}">${signed(event.applied)}</span>
      <span class="day-beforeafter">${event.before} → ${event.after}</span>
    </div>`;
  }

  function daySummary(key) {
    const events = state.events
      .filter((event) => event.dayKey === key)
      .sort(byAt);
    if (!events.length) {
      return { events: [], count: 0, end: null, net: 0, gain: 0, spend: 0 };
    }
    let gain = 0;
    let spend = 0;
    for (const event of events) {
      if (event.applied > 0) gain += event.applied;
      else spend += -event.applied;
    }
    return {
      events,
      count: events.length,
      end: events[events.length - 1].after,
      net: events.reduce((sum, event) => sum + event.applied, 0),
      gain,
      spend
    };
  }

  function summarize(events) {
    let gain = 0;
    let spend = 0;
    const activities = new Map();

    for (const event of events) {
      if (event.applied > 0) gain += event.applied;
      else spend += -event.applied;
      if (event.source !== 'activity') continue;
      const key = event.activityId || event.name;
      const current = activities.get(key) || { name: event.name, count: 0 };
      current.name = event.name;
      current.count += 1;
      activities.set(key, current);
    }

    let top = null;
    for (const item of activities.values()) {
      if (!top || item.count > top.count) top = item;
    }
    return { gain, spend, top };
  }

  function averageEndForMonth(events) {
    if (!events.length) return null;
    const sorted = events.slice().sort(byAt);
    const ends = new Map();
    for (const event of sorted) ends.set(event.dayKey, event.after);
    if (!ends.size) return null;
    let total = 0;
    for (const value of ends.values()) total += value;
    return total / ends.size;
  }

  function statGrid(items, extraClass = '') {
    return `<div class="stat-grid ${extraClass}">${items.map((item) => `<div class="stat">
      <span class="stat-label">${item.label}</span>
      <span class="stat-value ${item.tone || ''}">${item.value}</span>
    </div>`).join('')}</div>`;
  }

  /* ------------------------------------------------------------
     manager
     ------------------------------------------------------------ */

  function openManager(showAdd = false) {
    renderManager();
    hideActivityForm();
    openModal('manager');
    if (showAdd) {
      showAddForm();
      focusActivityName();
    }
  }

  function renderManager() {
    els.sleepAmountInput.value = String(state.settings.sleepAmount);
    els.sleepError.textContent = '';
    els.activityCount.textContent = state.activities.length ? `${state.activities.length} 个` : '';

    if (!state.activities.length) {
      els.managerList.innerHTML = '<div class="manager-empty">还没有自定义事项</div>';
      return;
    }

    els.managerList.innerHTML = state.activities.map((activity) => `<div class="manager-row">
      <div class="manager-row-main">
        <span class="manager-name">${esc(activity.name)}</span>
        <span class="mini-badge ${activity.type}">${activity.type === 'gain' ? '+' : '-'}${activity.amount}</span>
        ${activity.minEnergy > 0 ? `<span class="mini-badge gate">需 ≥${activity.minEnergy}</span>` : ''}
      </div>
      <div class="manager-row-actions">
        <button class="btn btn-tiny" type="button" data-edit="${escAttr(activity.id)}">改</button>
        <button class="btn btn-tiny btn-danger-ghost" type="button" data-delete="${escAttr(activity.id)}">删</button>
      </div>
    </div>`).join('');
  }

  function showAddForm() {
    els.activityFormSection.hidden = false;
    els.activityFormTitle.textContent = '添加事项';
    els.formSubmitBtn.textContent = '保存';
    els.editingId.value = '';
    els.activityName.value = '';
    els.activityAmount.value = '1';
    els.activityThreshold.value = '';
    els.formError.textContent = '';
    setFormType('gain');
  }

  function showEditForm(id) {
    const activity = state.activities.find((item) => item.id === id);
    if (!activity) return;
    els.activityFormSection.hidden = false;
    els.activityFormTitle.textContent = '编辑事项';
    els.formSubmitBtn.textContent = '保存修改';
    els.editingId.value = activity.id;
    els.activityName.value = activity.name;
    els.activityAmount.value = String(activity.amount);
    els.activityThreshold.value = activity.minEnergy > 0 ? String(activity.minEnergy) : '';
    els.formError.textContent = '';
    setFormType(activity.type);
    focusActivityName();
    els.activityFormSection.scrollIntoView({ block: 'nearest' });
  }

  function hideActivityForm() {
    els.activityFormSection.hidden = true;
    els.activityForm.reset();
    els.editingId.value = '';
    els.formError.textContent = '';
    setFormType('gain');
  }

  function focusActivityName() {
    requestAnimationFrame(() => {
      els.activityName.focus({ preventScroll: true });
      els.activityFormSection.scrollIntoView({ block: 'nearest' });
    });
  }

  function setFormType(type) {
    formType = type === 'cost' ? 'cost' : 'gain';
    els.typeButtons.forEach((button) => {
      const active = button.dataset.type === formType;
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', String(active));
    });
  }

  function handleActivitySubmit(event) {
    event.preventDefault();
    const name = els.activityName.value.trim();
    const amount = Number(els.activityAmount.value.trim());
    const thresholdRaw = els.activityThreshold.value.trim();
    const threshold = thresholdRaw === '' ? 0 : Number(thresholdRaw);

    if (!name) {
      els.formError.textContent = '给事项起个名字';
      els.activityName.focus();
      return;
    }
    if (!Number.isInteger(amount) || amount < 1) {
      els.formError.textContent = '数值至少填 1';
      els.activityAmount.focus();
      return;
    }
    if (thresholdRaw !== '' && (!Number.isInteger(threshold) || threshold < 0)) {
      els.formError.textContent = '门槛要么不填，要么填 0 或正整数';
      els.activityThreshold.focus();
      return;
    }

    const editingId = els.editingId.value;
    if (editingId) {
      const activity = state.activities.find((item) => item.id === editingId);
      if (!activity) {
        els.formError.textContent = '这个事项已经不在了';
        return;
      }
      activity.name = name;
      activity.type = formType;
      activity.amount = amount;
      activity.minEnergy = threshold;
    } else {
      state.activities.push({
        id: uid(),
        name,
        type: formType,
        amount,
        minEnergy: threshold
      });
    }

    saveState();
    hideActivityForm();
    renderAll();
    if (!els.addActivityBtn.disabled) els.addActivityBtn.focus({ preventScroll: true });
    showToast(editingId ? `已更新「${name}」` : `已添加「${name}」`);
  }

  function saveSleepAmount() {
    const raw = els.sleepAmountInput.value.trim();
    const value = Number(raw);
    if (!Number.isInteger(value) || value < 1) {
      els.sleepError.textContent = '睡眠恢复至少填 1';
      els.sleepAmountInput.focus();
      return;
    }
    state.settings.sleepAmount = value;
    els.sleepError.textContent = '';
    saveState();
    renderToday();
    renderManager();
    showToast(`睡眠恢复设为 +${value}`);
  }

  function requestDelete(id) {
    const activity = state.activities.find((item) => item.id === id);
    if (!activity) return;
    openConfirm('删除事项', `确定删除「${activity.name}」？历史记录会保留。`, () => {
      state.activities = state.activities.filter((item) => item.id !== id);
      if (els.editingId.value === id) hideActivityForm();
      saveState();
      renderAll();
      if (!els.addActivityBtn.disabled) els.addActivityBtn.focus({ preventScroll: true });
      showToast(`已删除「${activity.name}」`);
    });
  }

  /* ------------------------------------------------------------
     modals
     ------------------------------------------------------------ */

  function modalEl(name) {
    if (name === 'manager') return els.managerModal;
    if (name === 'day') return els.dayModal;
    if (name === 'confirm') return els.confirmModal;
    return null;
  }

  function openModal(name) {
    const modal = modalEl(name);
    if (!modal) return;
    if (!openStack.includes(name)) {
      openStack.push(name);
      focusReturn.set(name, document.activeElement);
    }
    modal.hidden = false;
    syncBodyLock();
    requestAnimationFrame(() => {
      const card = modal.querySelector('.modal-card');
      if (!card) return;
      if (!card.hasAttribute('tabindex')) card.setAttribute('tabindex', '-1');
      card.focus({ preventScroll: true });
    });
  }

  function closeModal(name) {
    const modal = modalEl(name);
    if (!modal) return;
    modal.hidden = true;
    const index = openStack.indexOf(name);
    if (index >= 0) openStack.splice(index, 1);
    if (name === 'confirm') confirmCallback = null;
    syncBodyLock();

    const previous = focusReturn.get(name);
    focusReturn.delete(name);
    if (previous && previous.isConnected && previous.offsetParent !== null) {
      try {
        previous.focus({ preventScroll: true });
      } catch (error) {
        /* no-op */
      }
    }
  }

  function syncBodyLock() {
    document.body.classList.toggle('modal-open', openStack.length > 0);
  }

  function openConfirm(title, message, onConfirm) {
    els.confirmTitle.textContent = title;
    els.confirmMessage.textContent = message;
    confirmCallback = onConfirm;
    openModal('confirm');
  }

  function settleConfirm(ok) {
    const callback = confirmCallback;
    confirmCallback = null;
    closeModal('confirm');
    if (ok && callback) callback();
  }

  function trapFocus(event) {
    if (!openStack.length) return;
    const modal = modalEl(openStack[openStack.length - 1]);
    if (!modal) return;
    const items = $$('button:not([disabled]), input:not([disabled]), [href], [tabindex]:not([tabindex="-1"])', modal)
      .filter((element) => element.offsetParent !== null);
    if (!items.length) {
      event.preventDefault();
      return;
    }
    const first = items[0];
    const last = items[items.length - 1];
    const active = document.activeElement;
    const card = modal.querySelector('.modal-card');
    if (active === card || !modal.contains(active)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
      return;
    }
    if (event.shiftKey && active === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  }

  /* ------------------------------------------------------------
     toast & heart
     ------------------------------------------------------------ */

  function showToast(message) {
    if (!els.toast) return;
    els.toast.textContent = message;
    els.toast.hidden = false;
    els.toast.classList.remove('show');
    void els.toast.offsetWidth;
    els.toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      els.toast.classList.remove('show');
      setTimeout(() => {
        if (!els.toast.classList.contains('show')) els.toast.hidden = true;
      }, 160);
    }, 2200);
  }

  function bumpHeart() {
    els.heartDisplay.classList.remove('bump');
    void els.heartDisplay.offsetWidth;
    els.heartDisplay.classList.add('bump');
    clearTimeout(heartTimer);
    heartTimer = setTimeout(() => els.heartDisplay.classList.remove('bump'), 240);
  }

  /* ------------------------------------------------------------
     events
     ------------------------------------------------------------ */

  function bindEvents() {
    els.manageBtn.addEventListener('click', () => openManager(false));
    els.navToday.addEventListener('click', () => setPage('today'));
    els.navHistory.addEventListener('click', () => setPage('history'));

    els.weekTab.addEventListener('click', () => {
      if (historyMode === 'week') return;
      historyMode = 'week';
      renderHistory();
    });
    els.monthTab.addEventListener('click', () => {
      if (historyMode === 'month') return;
      historyMode = 'month';
      renderHistory();
    });
    els.prevRange.addEventListener('click', () => shiftRange(-1));
    els.nextRange.addEventListener('click', () => shiftRange(1));
    els.undoBtn.addEventListener('click', undoLast);

    els.activityGrid.addEventListener('click', (event) => {
      const target = event.target.closest('[data-action]');
      if (!target) return;
      const action = target.dataset.action;
      if (action === 'sleep') triggerSleep();
      else if (action === 'activity') triggerActivity(target.dataset.id);
      else if (action === 'add-activity') openManager(true);
    });

    els.historyBody.addEventListener('click', (event) => {
      const target = event.target.closest('[data-day]');
      if (target) openDayDetail(target.dataset.day);
    });

    els.managerList.addEventListener('click', (event) => {
      const edit = event.target.closest('[data-edit]');
      if (edit) {
        showEditForm(edit.dataset.edit);
        return;
      }
      const remove = event.target.closest('[data-delete]');
      if (remove) requestDelete(remove.dataset.delete);
    });

    els.saveSleepBtn.addEventListener('click', saveSleepAmount);
    els.sleepAmountInput.addEventListener('input', () => {
      els.sleepError.textContent = '';
    });
    els.sleepAmountInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        saveSleepAmount();
      }
    });

    els.addActivityBtn.addEventListener('click', () => {
      showAddForm();
      focusActivityName();
    });
    els.cancelFormBtn.addEventListener('click', () => {
      hideActivityForm();
      els.addActivityBtn.focus({ preventScroll: true });
    });
    els.activityForm.addEventListener('submit', handleActivitySubmit);
    els.typeButtons.forEach((button) => {
      button.addEventListener('click', () => setFormType(button.dataset.type));
    });

    els.confirmOk.addEventListener('click', () => settleConfirm(true));
    els.confirmCancel.addEventListener('click', () => settleConfirm(false));

    document.addEventListener('click', (event) => {
      const closer = event.target.closest('[data-close]');
      if (!closer) return;
      const name = closer.dataset.close;
      if (name === 'confirm') settleConfirm(false);
      else closeModal(name);
    });

    document.addEventListener('keydown', (event) => {
      if (!openStack.length) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        const top = openStack[openStack.length - 1];
        if (top === 'confirm') settleConfirm(false);
        else closeModal(top);
        return;
      }
      if (event.key === 'Tab') trapFocus(event);
    });

    window.addEventListener('storage', (event) => {
      if (event.key !== STORAGE_KEY) return;
      state = loadState();
      renderAll();
      showToast('已同步另一个标签页的修改');
    });
  }

  function shiftRange(delta) {
    if (historyMode === 'week') {
      historyCursor = addDays(historyCursor, delta * 7);
    } else {
      historyCursor = new Date(historyCursor.getFullYear(), historyCursor.getMonth() + delta, 1);
    }
    renderHistory();
  }

  /* ------------------------------------------------------------
     date & format helpers
     ------------------------------------------------------------ */

  function dateKey(date) {
    return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
  }

  function parseDayKey(key) {
    const [year, month, day] = key.split('-').map(Number);
    return new Date(year, month - 1, day);
  }

  function todayKey() {
    return dateKey(new Date());
  }

  function startOfWeek(date) {
    const result = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    const offset = (result.getDay() + 6) % 7;
    result.setDate(result.getDate() - offset);
    return result;
  }

  function addDays(date, amount) {
    const result = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    result.setDate(result.getDate() + amount);
    return result;
  }

  function pad2(value) {
    return String(value).padStart(2, '0');
  }

  function formatMD(date) {
    return `${pad2(date.getMonth() + 1)}/${pad2(date.getDate())}`;
  }

  function formatCN(date) {
    return `${date.getMonth() + 1}月${date.getDate()}日`;
  }

  function weekdayCN(date) {
    return WEEKDAYS[date.getDay()];
  }

  function formatWeekRange(start, end) {
    const startYear = start.getFullYear();
    const endYear = end.getFullYear();
    const currentYear = new Date().getFullYear();
    if (startYear !== endYear) {
      return `${startYear}/${formatMD(start)} – ${endYear}/${formatMD(end)}`;
    }
    if (startYear !== currentYear) {
      return `${startYear}年 ${formatMD(start)} – ${formatMD(end)}`;
    }
    return `${formatMD(start)} – ${formatMD(end)}`;
  }

  function timeHM(iso) {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return '--:--';
    return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
  }

  function byAt(a, b) {
    return a.at.localeCompare(b.at);
  }

  function signed(value) {
    if (value > 0) return `+${value}`;
    if (value < 0) return String(value);
    return '±0';
  }

  function formatAvg(value) {
    return Number.isInteger(value) ? String(value) : value.toFixed(1);
  }

  function eventName(event) {
    if (event.source === 'sleep') {
      return event.applied < 0 ? '睡眠重置' : '睡眠恢复';
    }
    return event.name;
  }

  function watchDayChange() {
    const key = todayKey();
    if (key === currentDayKey) return;
    currentDayKey = key;
    historyCursor = new Date();
    renderAll();
  }

  /* ------------------------------------------------------------
     html helpers
     ------------------------------------------------------------ */

  function icon(name, className = '') {
    return `<svg class="icon ${className}" aria-hidden="true"><use href="#icon-${name}"></use></svg>`;
  }

  function heartInline(value) {
    return `<span class="heart-inline">${icon('heart', 'heart-tiny')}<span>× ${value}</span></span>`;
  }

  function heartCompact(value) {
    return `<span class="heart-inline">${icon('heart', 'heart-mini')}<span>${value}</span></span>`;
  }

  function esc(value) {
    return String(value).replace(/[&<>"']/g, (character) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    }[character]));
  }

  function escAttr(value) {
    return esc(value);
  }
})();
