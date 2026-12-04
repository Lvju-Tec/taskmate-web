// 元气任务 —— 甘特图 / 计划总览
(function () {
  'use strict';

  const DAY = 86400000;
  const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  const ZOOM = { day: 34, week: 13, month: 5 };

  let tasks = [];
  let zoom = 'day';
  let showDone = false;
  let selectedId = null;
  let minTs = 0;
  let dayW = ZOOM.day;
  let todayIdx = 0;

  const $ = (id) => document.getElementById(id);
  const els = { axis: $('axis'), rows: $('rows'), board: $('board'), detail: $('gDetail'), sub: $('gSub') };

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function startOfDay(ts) { const d = new Date(ts); d.setHours(0, 0, 0, 0); return d.getTime(); }
  function addDays(ts, n) { const d = new Date(ts); d.setDate(d.getDate() + n); return d.getTime(); }
  function isSpan(t) { return (t.type || 'span') !== 'spot'; }
  function taskStart(t) {
    const c = Number(t.createdAt);
    return isFinite(c) && c > 0 ? c : new Date(t.dueAt).getTime();
  }
  function visible() {
    const list = tasks.filter(t => showDone ? true : !t.done);
    return list.sort((a, b) => {
      const as = startOfDay(taskStart(a)), bs = startOfDay(taskStart(b));
      if (as !== bs) return as - bs;
      return new Date(a.dueAt) - new Date(b.dueAt);
    });
  }

  function render() {
    const list = visible();
    const doneCount = tasks.filter(t => t.done).length;
    const spanCount = tasks.filter(t => !t.done && isSpan(t)).length;
    const spotCount = tasks.filter(t => !t.done && !isSpan(t)).length;
    els.sub.textContent = spanCount + ' ongoing · ' + spotCount + ' one-off' + (showDone ? ' · ' + doneCount + ' done' : '');

    if (!list.length) {
      els.axis.innerHTML = '';
      els.axis.style.width = '0px';
      els.rows.innerHTML = '<div class="empty">Nothing to show' + (doneCount ? ' — tick “Done” to see finished tasks' : '') + '</div>';
      els.rows.style.width = '100%';
      renderDetail(null);
      return;
    }

    const today = startOfDay(Date.now());
    let min = today, max = addDays(today, 7);
    list.forEach(t => {
      const s = startOfDay(taskStart(t));
      const e = startOfDay(new Date(t.dueAt).getTime());
      if (s < min) min = s;
      if (e > max) max = e;
    });
    min = addDays(min, -3);
    max = addDays(max, 4);
    let days = Math.round((max - min) / DAY) + 1;
    if (days < 21) { max = addDays(min, 20); days = 21; }

    minTs = min;
    dayW = ZOOM[zoom];
    todayIdx = Math.round((today - min) / DAY);
    const width = days * dayW;

    // 时间轴
    let axisHtml = '';
    for (let i = 0; i < days; i++) {
      const d = new Date(addDays(min, i));
      const isMonthStart = d.getDate() === 1;
      let label = '';
      if (zoom === 'day') {
        label = (isMonthStart ? '<span class="m">' + MONTHS[d.getMonth()] + '</span>' : '') + d.getDate();
      } else if (zoom === 'week') {
        if (d.getDay() === 1) label = (isMonthStart ? '<span class="m">' + MONTHS[d.getMonth()] + '</span>' : '') + (d.getMonth() + 1) + '/' + d.getDate();
      } else if (isMonthStart) {
        label = '<span class="m">' + MONTHS[d.getMonth()] + '</span>' + d.getFullYear();
      }
      axisHtml += '<div class="axis-day' + (isMonthStart ? ' month' : '') + '" style="left:' + (i * dayW) + 'px;width:' + dayW + 'px">' + label + '</div>';
    }
    els.axis.style.width = width + 'px';
    els.axis.innerHTML = axisHtml;

    // 行
    let rowsHtml = '';
    list.forEach(t => {
      const s = startOfDay(taskStart(t));
      const e = startOfDay(new Date(t.dueAt).getTime());
      const si = Math.max(0, Math.round((s - min) / DAY));
      const ei = Math.max(si, Math.round((e - min) / DAY));
      const late = !t.done && new Date(t.dueAt).getTime() < Date.now();
      const sel = t.id === selectedId ? ' sel' : '';
      let inner;
      if (isSpan(t)) {
        const left = si * dayW + 3;
        const w = Math.max(dayW * 0.7, (ei - si + 1) * dayW - 6);
        inner = '<div class="bar' + (late ? ' late' : '') + (t.done ? ' done' : '') + sel + '" data-id="' + t.id + '" style="left:' + left + 'px;width:' + w + 'px">' + esc(t.title) + '</div>';
      } else {
        const cx = ei * dayW + dayW / 2;
        inner = '<div class="marker' + (t.done ? ' done' : '') + (late ? ' late' : '') + sel + '" data-id="' + t.id + '" style="left:' + (cx - 7) + 'px"></div>';
      }
      rowsHtml += '<div class="row' + (sel ? ' sel' : '') + '" data-row="' + t.id + '">' +
        '<div class="row-title' + (t.done ? ' done' : '') + '"><span class="tag">' + (isSpan(t) ? 'ONGOING' : 'ONE-OFF') + '</span><span class="tt">' + esc(t.title) + '</span></div>' +
        '<div class="row-track" style="width:' + width + 'px">' + inner + '</div>' +
        '</div>';
    });
    els.rows.style.width = (260 + width) + 'px';
    els.rows.innerHTML = rowsHtml;

    // 今天竖线
    const line = document.createElement('div');
    line.className = 'today-line';
    line.style.left = (260 + todayIdx * dayW + dayW / 2) + 'px';
    line.style.height = (list.length * 36 + 4) + 'px';
    els.rows.appendChild(line);

    const sel = tasks.find(t => t.id === selectedId);
    renderDetail(sel || null);
  }

  function renderDetail(t) {
    if (!t) {
      els.detail.textContent = 'Select a task to see its plan';
      return;
    }
    const s = new Date(taskStart(t));
    const e = new Date(t.dueAt);
    const totalDays = Math.max(1, Math.round((startOfDay(e) - startOfDay(s)) / DAY) + 1);
    const leftDays = Math.ceil((e.getTime() - Date.now()) / DAY);
    const state = t.done ? 'Done' : (leftDays < 0 ? 'Overdue ' + (-leftDays) + 'd' : (leftDays === 0 ? 'Due today' : leftDays + ' days left'));
    const fmt = (d) => (d.getMonth() + 1) + '/' + d.getDate() + ' ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
    let html = '<div class="t">' + esc(t.title) + '</div><div class="kv">' +
      '<span>Type: <b>' + (isSpan(t) ? 'Ongoing' : 'One-off') + '</b></span>' +
      '<span>Start: <b>' + fmt(s) + '</b></span>' +
      '<span>Due: <b>' + fmt(e) + '</b></span>' +
      '<span>Span: <b>' + totalDays + ' d</b></span>' +
      '<span>Status: <b>' + state + '</b></span>' +
      (t.link ? '<span>Link: <b>' + esc(t.link) + '</b></span>' : '') +
      '</div>';
    if (t.detail) html += '<div class="d">' + esc(t.detail) + '</div>';
    els.detail.innerHTML = html;
  }

  function scrollToToday() {
    const target = 260 + todayIdx * dayW + dayW / 2 - (els.board.clientWidth - 260) / 2;
    els.board.scrollLeft = Math.max(0, target);
  }

  function bind() {
    const seg = $('zoomSeg');
    seg.addEventListener('click', (ev) => {
      const b = ev.target.closest('button');
      if (!b) return;
      zoom = b.dataset.z;
      seg.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
      render();
      scrollToToday();
    });

    $('showDone').addEventListener('change', (e) => { showDone = e.target.checked; render(); });

    $('gToday').addEventListener('click', scrollToToday);
    $('gMin').addEventListener('click', () => {
      if (window.taskmate && window.taskmate.minimizeWindow) window.taskmate.minimizeWindow();
    });
    $('gMax').addEventListener('click', () => {
      if (window.taskmate && window.taskmate.toggleMaximize) window.taskmate.toggleMaximize();
    });

    $('gClose').addEventListener('click', () => {
      if (window.taskmate && window.taskmate.closeGantt) window.taskmate.closeGantt();
      else window.close();
    });

    els.rows.addEventListener('click', (ev) => {
      const node = ev.target.closest('[data-id],[data-row]');
      if (!node) return;
      const id = node.dataset.id || node.dataset.row;
      selectedId = (selectedId === id) ? null : id;
      render();
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (window.taskmate && window.taskmate.closeGantt) window.taskmate.closeGantt();
        else window.close();
      }
    });

    window.addEventListener('resize', () => { /* 保持横向位置 */ });
  }

  function refreshTasks() {
    try {
      tasks = loadTasks();
      render();
    } catch (error) {
      els.sub.textContent = 'Unable to read stored tasks';
    }
  }

  function boot() {
    bind();
    refreshTasks();
    scrollToToday();
    window.addEventListener('storage', event => {
      if (event.key === LS_TASK_SYNC || event.key === LS_TASKS || event.key === null) refreshTasks();
    });
  }

  boot();
})();
