// TaskMate —— main logic
(function () {
  'use strict';

  // ============ state ============
  let tasks = [];
  let taskState;
  let cloud = null;
  let cloudMessage = '';
  let cloudConnected = false;
  let syncRunning = false;
  let syncRequested = false;
  let canConfirmImport = false;
  let stats = loadStats();
  let settings = loadSettings();
  let snoozeUntil = {};       // taskId -> postponed until timestamp
  let notifiedToday = {};     // taskId -> already-reminded flag
  let editingId = null;       // task id being edited (null = new)
  let activeTab = 'todo';     // 'todo' | 'upcoming' | 'done'

  const isDesktop = typeof window.taskmate !== 'undefined' && window.taskmate.platform;

  // ============ DOM ============
  const $ = (id) => document.getElementById(id);
  const els = {
    dateLine: $('dateLine'),
    streakFire: $('streakFire'), streakCount: $('streakCount'),
    levelName: $('levelName'), xpFill: $('xpFill'),
    ring: $('ring'), ringPercent: $('ringPercent'), progressSummary: $('progressSummary'),
    weekCal: $('weekCal'),
    taskList: $('taskList'), taskCount: $('taskCount'), emptyState: $('emptyState'),
    tasksHeadLabel: $('tasksHeadLabel'),
    panelTodo: $('panel-todo'), panelUpcoming: $('panel-upcoming'), panelDone: $('panel-done'),
    futureList: $('futureList'), doneList: $('doneList'),
    addModal: $('addModal'), taskTitle: $('taskTitle'), taskDate: $('taskDate'), taskTime: $('taskTime'),
    typeRow: $('typeRow'),
    taskLink: $('taskLink'), taskDetail: $('taskDetail'), taskRepeat: $('taskRepeat'),
    addModalTitle: $('addModalTitle'),
    btnExport: $('btnExport'),
    detailModal: $('detailModal'), detailTitle: $('detailTitle'), detailBody: $('detailBody'),
    remindModal: $('remindModal'), remindEmoji: $('remindEmoji'), remindTitle: $('remindTitle'),
    remindBody: $('remindBody'), remindTask: $('remindTask'),
    snoozeDate: $('snoozeDate'), snoozeTime: $('snoozeTime'),
    settingsModal: $('settingsModal'), opacityRange: $('opacityRange'), alwaysTop: $('alwaysTop'), lockPos: $('lockPos'),
    leadMinutes: $('leadMinutes'), supabaseUrl: $('supabaseUrl'), supabaseKey: $('supabaseKey'),
    cloudStatus: $('cloudStatus'), celebrate: $('celebrate')
  };

  // ============ utils ============
  function isToday(ts) {
    const d = new Date(ts), n = new Date();
    return d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth() && d.getDate() === n.getDate();
  }
  function endOfToday() {
    const d = new Date(); d.setHours(23, 59, 59, 999); return d.getTime();
  }
  function endOfDayPlus(days) {
    const d = new Date(); d.setDate(d.getDate() + days); d.setHours(23, 59, 59, 999); return d.getTime();
  }
  function isInWeekWindow(ts) { return new Date(ts).getTime() <= endOfDayPlus(7); }
  // 两种任务：
  //  span = 持续做：创建后立刻进 To Do，一直可见到完成为止（给需要周期的活儿）
  //  spot = 当天办：只在到期当天（或逾期）出现（发邮件、打电话这种一次性的）
  function isSpan(t) { return (t.type || 'span') !== 'spot'; }
  function taskStart(t) {
    const c = Number(t.createdAt);
    return isFinite(c) && c > 0 ? c : new Date(t.dueAt).getTime();
  }

  function allPending() {
    return tasks.filter(t => !t.done).sort((a, b) => new Date(a.dueAt) - new Date(b.dueAt));
  }
  // To Do：所有"现在就该动手"的未完成任务
  //  span：创建后一直在（不管截止日期还有多少天）
  //  spot：到期当天才出现，逾期也留着
  function displayTasks() {
    return allPending().filter(t => {
      if (isSpan(t)) return true;
      return new Date(t.dueAt).getTime() <= endOfToday();
    });
  }
  // Upcoming：还没到日子的"当天办"任务
  function futureTasks() {
    return allPending().filter(t => {
      if (isSpan(t)) return false;
      return new Date(t.dueAt).getTime() > endOfToday();
    });
  }
  function futureCount() { return futureTasks().length; }
  function doneTasks() {
    return tasks.filter(t => t.done).sort((a, b) => (b.completedAt || 0) - (a.completedAt || 0));
  }
  function doneThisWeekCount() {
    return tasks.filter(t => t.done && isInWeekWindow(t.dueAt)).length;
  }
  function dueCountOnDay(days) {
    const start = new Date(); start.setDate(start.getDate() + days); start.setHours(0, 0, 0, 0);
    const end = new Date(start); end.setHours(23, 59, 59, 999);
    return allPending().filter(t => {
      const d = new Date(t.dueAt).getTime();
      return d >= start.getTime() && d <= end.getTime();
    }).length;
  }
  function overdueCount() {
    const now = Date.now();
    return allPending().filter(t => new Date(t.dueAt).getTime() < now).length;
  }

  function defaultDue(minutesFromNow) {
    const d = new Date(Date.now() + minutesFromNow * 60000);
    return {
      date: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`,
      time: `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
    };
  }

  // ============ render ============
  function renderDate() {
    const now = new Date();
    const week = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][now.getDay()];
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    els.dateLine.textContent = `${months[now.getMonth()]} ${now.getDate()}, ${week}`;
  }

  function renderStats() {
    const lv = levelOf(stats.totalDone || 0);
    els.levelName.textContent = `Lv.${lv.name}`;
    els.xpFill.style.width = `${Math.round(levelProgress(stats.totalDone || 0) * 100)}%`;
    els.streakCount.textContent = stats.streak || 0;
    els.streakFire.textContent = (stats.streak || 0) >= 30 ? '🏆' : (stats.streak || 0) >= 7 ? '🔥' : '💪';
  }

  function renderProgress() {
    const vis = displayTasks();
    const done = doneThisWeekCount();
    const total = vis.length + done;
    const pct = total === 0 ? 0 : Math.round((done / total) * 100);
    els.ring.style.background = `conic-gradient(var(--green) ${pct}%, rgba(255,255,255,0.08) ${pct}%)`;
    els.ringPercent.textContent = `${pct}%`;
    els.taskCount.textContent = `${vis.length}`;
    if (total === 0 && futureCount() === 0) {
      els.progressSummary.textContent = 'No tasks yet — add one to start';
    } else if (vis.length === 0) {
      els.progressSummary.textContent = 'All done this week! 🎉';
    } else {
      const next = vis[0];
      const left = formatLeft(new Date(next.dueAt) - Date.now());
      els.progressSummary.textContent = `Next up in ${left}`;
    }
    renderWeekCal();
  }

  // ============ calendar (infinite horizontal scroll) ============
  let calPastDays = 30;
  let calFutureDays = 400;
  const CAL_MAX_FUTURE = 365 * 3;

  let calInitialized = false;

  // 把"今天"滚到可视区域中间，免得每次都要左右滑着找
  function centerToday(smooth) {
    const el = els.weekCal;
    if (!el) return;
    const cell = el.querySelector('.cal-cell.today');
    if (!cell) return;
    const target = Math.max(0, cell.offsetLeft - (el.clientWidth - cell.offsetWidth) / 2);
    if (smooth && el.scrollTo) el.scrollTo({ left: target, behavior: 'smooth' });
    else el.scrollLeft = target;
  }

  function renderWeekCal(opts) {
    const el = els.weekCal;
    const keepScroll = el ? el.scrollLeft : 0;
    const week = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const today = new Date();
    let html = '';
    const over = overdueCount();
    for (let i = -calPastDays; i <= calFutureDays; i++) {
      const d = new Date(today);
      d.setDate(today.getDate() + i);
      const cnt = dueCountOnDay(i);
      const isTodayCell = i === 0;
      const label = isTodayCell ? 'Today' : week[d.getDay()];
      const dateNum = d.getDate();
      const monthNum = d.getMonth() + 1;
      const dateKey = `${d.getFullYear()}-${String(monthNum).padStart(2, '0')}-${String(dateNum).padStart(2, '0')}`;
      const badge = (isTodayCell && over > 0) ? cnt + over : cnt;
      const badgeHtml = badge > 0 ? `<span class="cal-badge${isTodayCell ? ' over' : ''}">${badge}</span>` : '';
      html += `
        <div class="cal-cell${isTodayCell ? ' today' : ''}" data-date="${dateKey}" title="Tap to add a one-day task">
          <span class="cal-label">${label}</span>
          <span class="cal-date">${dateNum}</span>
          <span class="cal-month">${monthNum}M</span>
          ${badgeHtml}
        </div>`;
    }
    el.innerHTML = html;
    el.querySelectorAll('.cal-cell').forEach(cell => {
      cell.addEventListener('click', () => openAddForDay(cell.dataset.date));
    });
    // 首次渲染 / 点"Today"按钮：把今天滚到中间；日常重渲染保持用户当前浏览位置
    if (!calInitialized || (opts && opts.jumpToToday)) {
      calInitialized = true;
      requestAnimationFrame(() => centerToday(!!(opts && opts.smooth)));
    } else {
      el.scrollLeft = keepScroll;
    }
  }

  function onCalScroll() {
    const el = els.weekCal;
    if (!el) return;
    const nearRight = el.scrollLeft + el.clientWidth >= el.scrollWidth - 300;
    if (nearRight && calFutureDays < CAL_MAX_FUTURE) {
      calFutureDays += 180;
      renderWeekCal();
    }
  }

  // ============ tabs ============
  function switchTab(tab) {
    activeTab = tab;
    document.querySelectorAll('.tab').forEach(t => {
      t.classList.toggle('active', t.dataset.tab === tab);
    });
    els.panelTodo.classList.toggle('active', tab === 'todo');
    els.panelUpcoming.classList.toggle('active', tab === 'upcoming');
    els.panelDone.classList.toggle('active', tab === 'done');
    const labels = { todo: 'To Do', upcoming: 'Upcoming', done: 'Completed' };
    els.tasksHeadLabel.textContent = labels[tab];
    // 更新计数
    if (tab === 'todo') {
      els.taskCount.textContent = `${displayTasks().length}`;
    } else if (tab === 'upcoming') {
      els.taskCount.textContent = `${futureTasks().length}`;
    } else {
      els.taskCount.textContent = `${doneTasks().length}`;
    }
  }

  function renderTasks() {
    const vis = displayTasks();
    els.emptyState.style.display = vis.length === 0 ? '' : 'none';
    els.taskList.querySelectorAll('.task-item').forEach(n => n.remove());
    vis.forEach(t => els.taskList.appendChild(buildTaskItem(t)));

    // upcoming
    const fut = futureTasks();
    els.futureList.querySelectorAll('.task-item').forEach(n => n.remove());
    fut.forEach(t => els.futureList.appendChild(buildTaskItem(t, true)));

    // done
    const done = doneTasks();
    els.doneList.querySelectorAll('.task-item').forEach(n => n.remove());
    done.forEach(t => els.doneList.appendChild(buildDoneItem(t)));

    renderProgress();
    switchTab(activeTab);
  }

  // build a task item (todo / upcoming shared)
  function buildTaskItem(t, showDate) {
    const li = document.createElement('li');
    li.className = 'task-item';
    li.dataset.id = t.id;

    const ms = new Date(t.dueAt) - Date.now();
    const soon = ms > 0 && ms <= settings.leadMinutes * 60000;
    const late = ms < 0;
    if (soon || late) li.classList.add('urgent');

    const d = new Date(t.dueAt);
    const timeStr = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
    const dateStr = `${d.getMonth() + 1}/${d.getDate()}`;
    const repeatTag = t.repeatYearly ? '🔁' : '';
    const span = isSpan(t);

    let metaHtml;
    if (span) {
      // 持续型：显示"第几天/共几天 + 还剩几天"，给一个进度条
      const dueTs = d.getTime();
      const startTs = taskStart(t);
      const totalDays = Math.max(1, Math.round((dueTs - startTs) / 86400000));
      const dayNo = Math.min(totalDays, Math.max(1, Math.floor((Date.now() - startTs) / 86400000) + 1));
      const leftDays = Math.ceil((dueTs - Date.now()) / 86400000);
      const pct = Math.min(100, Math.max(0, Math.round(((Date.now() - startTs) / Math.max(1, dueTs - startTs)) * 100)));
      const head = late
        ? `⏰ Overdue ${formatLeft(-ms)} · ${dateStr}`
        : `📆 Day ${dayNo}/${totalDays} · ${leftDays <= 0 ? 'due today' : leftDays + 'd left'} · ${repeatTag}${dateStr}`;
      const cls = late ? ' late' : (isToday(t.dueAt) ? ' soon' : '');
      metaHtml = `<span class="due${cls}">${head}</span><div class="span-bar"><i style="width:${pct}%"></i></div>`;
    } else if (showDate) {
      metaHtml = `<span class="due">📅 ${repeatTag}${dateStr} ${timeStr}</span>`;
    } else if (late) {
      metaHtml = `<span class="due late">⏰ Overdue ${formatLeft(-ms)} · 📌 one-off</span>`;
    } else if (isToday(t.dueAt)) {
      metaHtml = `<span class="due soon">⏰ ${repeatTag}📌 Today ${timeStr}</span>`;
    } else {
      const daysLeft = Math.ceil(ms / 86400000);
      metaHtml = `<span class="due">📅 ${repeatTag}${daysLeft} day${daysLeft > 1 ? 's' : ''} left · ${dateStr}</span>`;
    }

    const linkBtn = t.link ? `<button class="task-link" title="Open link">🔗</button>` : '';
    const detailBtn = t.detail ? `<button class="task-detail" title="View details">📋</button>` : '';

    li.innerHTML = `
      <div class="check" title="Mark done">${t.done ? '✓' : ''}</div>
      <div class="task-body">
        <div class="task-title">${escapeHtml(t.title)}</div>
        <div class="task-meta">${metaHtml}</div>
      </div>
      ${detailBtn}
      ${linkBtn}
      <button class="task-edit" title="Edit">✎</button>
      <button class="task-del" title="Delete">✕</button>
    `;

    li.querySelector('.check').addEventListener('click', () => completeTask(t.id));
    li.querySelector('.task-del').addEventListener('click', (e) => { e.stopPropagation(); deleteTask(t.id); });
    li.querySelector('.task-edit').addEventListener('click', (e) => { e.stopPropagation(); openEdit(t.id); });
    if (t.detail) {
      li.querySelector('.task-detail').addEventListener('click', (e) => { e.stopPropagation(); openDetail(t); });
    }
    if (t.link) {
      li.querySelector('.task-link').addEventListener('click', (e) => { e.stopPropagation(); openLink(t.link); });
    }

    return li;
  }

  function buildDoneItem(t) {
    const li = document.createElement('li');
    li.className = 'task-item done';
    li.dataset.id = t.id;

    const doneTime = t.completedAt ? new Date(t.completedAt) : null;
    const doneStr = doneTime
      ? `${doneTime.getMonth() + 1}/${doneTime.getDate()} ${String(doneTime.getHours()).padStart(2, '0')}:${String(doneTime.getMinutes()).padStart(2, '0')}`
      : '';

    const linkBtn = t.link ? `<button class="task-link" title="Open link">🔗</button>` : '';
    const detailBtn = t.detail ? `<button class="task-detail" title="View details">📋</button>` : '';

    li.innerHTML = `
      <div class="check" title="Reopen">↩</div>
      <div class="task-body">
        <div class="task-title">${escapeHtml(t.title)}</div>
        <div class="task-meta"><span class="due">✅ Done ${doneStr}</span></div>
      </div>
      ${detailBtn}
      ${linkBtn}
      <button class="task-edit" title="Edit">✎</button>
      <button class="task-del" title="Delete">✕</button>
    `;

    li.querySelector('.check').addEventListener('click', () => reopenTask(t.id));
    li.querySelector('.task-del').addEventListener('click', (e) => { e.stopPropagation(); deleteTask(t.id); });
    li.querySelector('.task-edit').addEventListener('click', (e) => { e.stopPropagation(); openEdit(t.id); });
    if (t.detail) {
      li.querySelector('.task-detail').addEventListener('click', (e) => { e.stopPropagation(); openDetail(t); });
    }
    if (t.link) {
      li.querySelector('.task-link').addEventListener('click', (e) => { e.stopPropagation(); openLink(t.link); });
    }

    return li;
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function renderAll() {
    renderDate();
    renderStats();
    renderTasks();
  }

  // ============ task operations ============
  function commitTasks(nextState) {
    saveTaskState(nextState);
    taskState = nextState;
    tasks = nextState.tasks;
  }

  function persistChange(nextTasks, operation) {
    const queued = operation.action === 'delete'
      ? taskState.pending.filter(item => item.id !== operation.id)
      : taskState.pending;
    const project = taskState.project || cloud?.project || null;
    const initializing = !!taskState.initializing || (!taskState.project && !!project);
    const pending = project ? [...queued, operation] : [];
    try {
      commitTasks({ project, initializing, tasks: nextTasks, pending });
    } catch (error) {
      window.alert('Unable to save tasks on this device. Free up storage and try again.');
      return false;
    }
    renderAll();
    refreshFromCloud();
    return true;
  }

  function addTask(title, dueAt, link, type, repeatYearly, detail) {
    const task = {
      id: 't' + Date.now() + Math.random().toString(36).slice(2, 7),
      title, dueAt, link: link || null, type: type || 'span', repeatYearly: !!repeatYearly,
      detail: detail || null,
      done: false,
      createdAt: Date.now()
    };
    return persistChange([...tasks, task], { id: task.id, action: 'insert', fields: task });
  }

  function patchTask(id, fields) {
    return persistChange(
      tasks.map(task => task.id === id ? { ...task, ...fields } : task),
      { id, action: 'update', fields }
    );
  }

  function updateTask(id, title, dueAt, link, type, repeatYearly, detail) {
    const task = tasks.find(t => t.id === id);
    if (!task) return false;
    const saved = patchTask(id, {
      title, dueAt, link: link || null, detail: detail || null,
      type: type || task.type,
      repeatYearly: repeatYearly === undefined ? !!task.repeatYearly : !!repeatYearly
    });
    if (saved) delete notifiedToday[id];
    return saved;
  }

  function completeTask(id) {
    const task = tasks.find(t => t.id === id);
    if (!task || task.done) return;
    const completedAt = Date.now();
    let fields = { done: true, completedAt };
    if (task.repeatYearly) {
      const nextDue = new Date(task.dueAt);
      nextDue.setFullYear(nextDue.getFullYear() + 1);
      fields = { dueAt: nextDue.toISOString(), completedAt };
    }
    if (!patchTask(id, fields)) return;
    delete notifiedToday[id];
    stats = recordCompletion(stats);
    renderStats();
    showCelebrate();
  }

  function deleteTask(id) {
    persistChange(tasks.filter(task => task.id !== id), { id, action: 'delete' });
  }

  function reopenTask(id) {
    if (tasks.some(task => task.id === id)) patchTask(id, { done: false, completedAt: null });
  }

  function openLink(url) {
    if (isDesktop && window.taskmate.openExternal) {
      window.taskmate.openExternal(url);
    } else {
      window.open(url, '_blank');
    }
  }

  // open task detail (nested detailed plan)
  function openDetail(t) {
    els.detailTitle.textContent = t.title;
    els.detailBody.textContent = t.detail || '(No details)';
    els.detailModal.classList.remove('hidden');
  }

  async function exportTasks() {
    const csv = buildTasksCSV(tasks);
    const d = new Date();
    const fname = `tasks_${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.csv`;
    if (isDesktop && window.taskmate.exportCsv) {
      await window.taskmate.exportCsv(csv, fname);
    } else {
      downloadCSV(csv, fname);
    }
  }

  function showCelebrate() {
    const m = pick(MOTIVATIONS.celebrate);
    els.celebrate.textContent = `${m.emoji} ${m.text}`;
    els.celebrate.classList.remove('hidden');
    setTimeout(() => els.celebrate.classList.add('hidden'), 1700);
  }

  // ============ reminder engine ============
  function checkReminders() {
    const now = Date.now();
    allPending().forEach(t => {
      const ms = new Date(t.dueAt) - now;
      const lead = settings.leadMinutes * 60000;
      if (notifiedToday[t.id]) return;
      if (snoozeUntil[t.id] && now < snoozeUntil[t.id]) return;
      if ((ms > 0 && ms <= lead) || ms <= 0) {
        notifiedToday[t.id] = true;
        triggerReminder(t, ms);
      }
    });
  }

  function triggerReminder(t, ms) {
    const pool = ms <= 0 ? MOTIVATIONS.late : MOTIVATIONS.soon;
    const m = pick(pool);
    const left = ms <= 0 ? formatLeft(-ms) : formatLeft(ms);
    const body = m.text.replace('{title}', t.title).replace('{left}', left);

    if (isDesktop) {
      window.taskmate.popup();
      window.taskmate.notify(`${m.emoji} ${m.title}`, `"${t.title}" — ${left}`, ms <= 0);
    } else {
      // 手机/浏览器端：用 Web Notification（如已授权）
      notifyWeb(`${m.emoji} ${m.title}`, `"${t.title}" — ${left}`);
    }

    els.remindEmoji.textContent = m.emoji;
    els.remindTitle.textContent = m.title;
    els.remindBody.textContent = body;
    els.remindTask.textContent = `⏰ ${t.title} · due ${new Date(t.dueAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
    // 默认延期时间 = 当前时间 + 5 分钟
    const sd = new Date(Date.now() + 5 * 60000);
    els.snoozeDate.value = `${sd.getFullYear()}-${String(sd.getMonth() + 1).padStart(2, '0')}-${String(sd.getDate()).padStart(2, '0')}`;
    els.snoozeTime.value = `${String(sd.getHours()).padStart(2, '0')}:${String(sd.getMinutes()).padStart(2, '0')}`;
    els.remindModal.classList.remove('hidden');
    els.remindModal.dataset.taskId = t.id;
  }

  // Web Notification（手机/浏览器端）
  function notifyWeb(title, body) {
    try {
      if ('Notification' in window && Notification.permission === 'granted') {
        const n = new Notification(title, { body, tag: 'taskmate', renotify: true });
        n.onclick = () => { try { window.focus(); } catch (e) {} };
      }
    } catch (e) { /* ignore */ }
  }

  // 请求通知权限（仅浏览器端；桌面端走 Electron 原生通知）
  function requestNotifyPermission() {
    if (isDesktop) return;
    try {
      if ('Notification' in window && Notification.permission === 'default') {
        Notification.requestPermission();
      }
    } catch (e) { /* ignore */ }
  }

  // postpone to a specific date & time
  function snoozeReminder() {
    const id = els.remindModal.dataset.taskId;
    const date = els.snoozeDate.value;
    const time = els.snoozeTime.value;
    let target;
    if (date && time) {
      target = new Date(`${date}T${time}`).getTime();
    } else {
      target = Date.now() + 5 * 60000;
    }
    snoozeUntil[id] = target;
    delete notifiedToday[id];
    els.remindModal.classList.add('hidden');
  }

  function doneFromReminder() {
    const id = els.remindModal.dataset.taskId;
    els.remindModal.classList.add('hidden');
    if (id) completeTask(id);
  }

  // ============ modal control ============
  let addingType = 'span';

  function setTypeChips() {
    if (els.typeRow) {
      els.typeRow.querySelectorAll('.type-chip').forEach(b => {
        b.classList.toggle('active', b.dataset.type === addingType);
      });
    }
    const span = addingType !== 'spot';
    els.addModalTitle.textContent = (editingId ? 'Edit ' : 'Add ') + (span ? 'Ongoing Task' : 'One-off Task');
  }

  function openAdd() {
    editingId = null;
    addingType = 'span';
    setTypeChips();
    const d = defaultDue(60);
    els.taskDate.value = d.date;
    els.taskTime.value = d.time;
    els.taskTitle.value = '';
    els.taskLink.value = '';
    els.taskDetail.value = '';
    els.taskRepeat.checked = false;
    els.addModal.classList.remove('hidden');
    setTimeout(() => els.taskTitle.focus(), 100);
  }

  function openAddForDay(dateKey) {
    editingId = null;
    addingType = 'spot';
    setTypeChips();
    const ymd = dateKey.split('-');
    els.addModalTitle.textContent = `Add One-off Task (${parseInt(ymd[1])}/${parseInt(ymd[2])})`;
    els.taskDate.value = dateKey;
    els.taskTime.value = '18:00';
    els.taskTitle.value = '';
    els.taskLink.value = '';
    els.taskDetail.value = '';
    els.taskRepeat.checked = false;
    els.addModal.classList.remove('hidden');
    setTimeout(() => els.taskTitle.focus(), 100);
  }

  function openEdit(id) {
    const t = tasks.find(x => x.id === id);
    if (!t) return;
    editingId = id;
    addingType = isSpan(t) ? 'span' : 'spot';
    setTypeChips();
    els.taskTitle.value = t.title || '';
    const d = new Date(t.dueAt);
    els.taskDate.value = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    els.taskTime.value = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    els.taskLink.value = t.link || '';
    els.taskDetail.value = t.detail || '';
    els.taskRepeat.checked = !!t.repeatYearly;
    els.addModal.classList.remove('hidden');
    setTimeout(() => els.taskTitle.focus(), 100);
  }

  function closeAdd() { els.addModal.classList.add('hidden'); editingId = null; }

  function saveTaskFromForm() {
    const title = els.taskTitle.value.trim();
    if (!title) { els.taskTitle.focus(); return; }
    const date = els.taskDate.value || defaultDue(60).date;
    const time = els.taskTime.value || defaultDue(60).time;
    const dueAt = new Date(`${date}T${time}`).toISOString();
    const link = els.taskLink.value.trim() || null;
    const detail = els.taskDetail.value.trim() || null;
    const repeat = els.taskRepeat.checked;
    const saved = editingId
      ? updateTask(editingId, title, dueAt, link, addingType, repeat, detail)
      : addTask(title, dueAt, link, addingType, repeat, detail);
    if (saved) closeAdd();
  }

  function openSettings() {
    els.opacityRange.value = settings.opacity;
    els.alwaysTop.checked = settings.alwaysOnTop;
    if (els.lockPos) {
      els.lockPos.disabled = !isDesktop;
      if (isDesktop && window.taskmate.getLocked) {
        window.taskmate.getLocked().then(v => { els.lockPos.checked = !!v; }).catch(() => {});
      }
    }
    els.leadMinutes.value = settings.leadMinutes;
    els.supabaseUrl.value = settings.supabaseUrl;
    els.supabaseKey.value = settings.supabaseKey;
    updateCloudStatus();
    els.settingsModal.classList.remove('hidden');
  }
  function closeSettings() { els.settingsModal.classList.add('hidden'); }

  function updateCloudStatus() {
    const pending = taskState.pending.length;
    let message = cloudMessage;
    if (!message) {
      if (pending) message = `Waiting to sync ${pending} change(s). Saved on this device.`;
      else if (cloudConnected) message = 'Cloud sync connected';
      else if (cloud) message = 'Connecting to cloud…';
      else message = 'Local mode (data on this device)';
    }
    els.cloudStatus.textContent = message;
    els.cloudStatus.className = 'hint status' + (cloudMessage ? ' err' : cloudConnected && !pending ? ' ok' : '');
  }

  async function applySettings() {
    settings.opacity = parseFloat(els.opacityRange.value);
    settings.alwaysOnTop = els.alwaysTop.checked;
    settings.leadMinutes = parseInt(els.leadMinutes.value, 10);
    settings.supabaseUrl = els.supabaseUrl.value.trim();
    settings.supabaseKey = els.supabaseKey.value.trim();
    saveSettings(settings);

    if (isDesktop) {
      window.taskmate.setOpacity(settings.opacity);
      window.taskmate.setAlwaysOnTop(settings.alwaysOnTop);
      if (els.lockPos && window.taskmate.setLocked) window.taskmate.setLocked(els.lockPos.checked);
    }
    closeSettings();
    await setupCloud(true);
  }

  // ============ cloud ============
  async function setupCloud(allowImport = false) {
    canConfirmImport = allowImport;
    if (cloud) cloud.close();
    cloud = null;
    cloudConnected = false;
    cloudMessage = '';
    try {
      cloud = createCloud(settings, refreshFromCloud);
      if (!cloud && settings.supabaseUrl && settings.supabaseKey) {
        cloudMessage = 'Cloud sync unavailable. Changes remain on this device.';
      }
    } catch (error) {
      cloudMessage = 'Invalid cloud settings. Use a project URL and a publishable or anon key.';
    }
    updateCloudStatus();
    await refreshFromCloud();
  }

  async function refreshFromCloud() {
    if (!cloud) return;
    syncRequested = true;
    if (syncRunning) return;
    syncRunning = true;
    try {
      while (cloud && syncRequested) {
        syncRequested = false;
        const current = cloud;
        try {
          await syncTasks(current);
          if (current === cloud) {
            cloudConnected = true;
            cloudMessage = '';
          }
        } catch (error) {
          if (current === cloud) {
            cloudConnected = false;
            cloudMessage = error.message || 'Cloud sync paused. Changes remain on this device.';
          }
        }
        updateCloudStatus();
      }
    } finally {
      syncRunning = false;
    }
  }

  async function syncTasks(current) {
    if (taskState.project !== current.project || taskState.initializing) {
      const checkProject = () => {
        if (taskState.project !== current.project && taskState.pending.length) {
          throw new Error('Reconnect to the previous cloud project to sync local changes first.');
        }
      };
      checkProject();
      const remote = await current.fetchTasks();
      if (current !== cloud) return;
      checkProject();
      if (taskState.project === null || (taskState.initializing && taskState.project === current.project)) {
        // 旧缓存没有删除标记，无法判断本地独有的任务是否曾被远端删除。
        const remoteIds = new Set(remote.map(task => task.id));
        const createdIds = new Set(taskState.pending.filter(item => item.action === 'insert').map(item => item.id));
        const imports = taskState.tasks.filter(task => !remoteIds.has(task.id) && !createdIds.has(task.id));
        if (imports.length) {
          const confirmed = canConfirmImport && window.confirm(
            `Upload ${imports.length} local-only task(s) to this cloud project? Old local tasks may include items deleted on another device.`
          );
          canConfirmImport = false;
          if (!confirmed) throw new Error('Local-only tasks kept. Save cloud settings to review the first upload.');
        }
        const upload = imports.map(task => ({ id: task.id, action: 'insert', fields: task }));
        commitTasks({ project: current.project, tasks, pending: [...upload, ...taskState.pending] });
      } else {
        commitTasks({ project: current.project, tasks: remote, pending: [] });
        renderAll();
        return;
      }
    }

    while (taskState.pending.length) {
      const operation = taskState.pending[0];
      await current.write(operation);
      if (current !== cloud) return;
      commitTasks({ ...taskState, pending: taskState.pending.filter(item => item !== operation) });
    }

    const remote = await current.fetchTasks();
    // 拉取期间发生本地修改时，本轮快照已过时，下一轮先提交新操作。
    if (current !== cloud || taskState.pending.length) return;
    commitTasks({ ...taskState, tasks: remote });
    renderAll();
  }

  // ============ events ============
  function bindEvents() {
    $('btnAdd').addEventListener('click', openAdd);
    $('btnGantt').addEventListener('click', () => {
      if (isDesktop && window.taskmate.openGantt) window.taskmate.openGantt();
      else window.open('gantt.html', '_blank', 'width=1280,height=820');
    });
    $('btnSettings').addEventListener('click', openSettings);
    $('btnExport').addEventListener('click', exportTasks);
    $('btnCollapse').addEventListener('click', () => { if (isDesktop) window.taskmate.hideWindow(); });

    $('btnCancelAdd').addEventListener('click', closeAdd);
    $('btnSaveTask').addEventListener('click', saveTaskFromForm);
    $('modalMask').addEventListener('click', closeAdd);
    els.taskTitle.addEventListener('keydown', e => { if (e.key === 'Enter') saveTaskFromForm(); });

    // detail modal
    $('btnDetailClose').addEventListener('click', () => els.detailModal.classList.add('hidden'));
    $('detailMask').addEventListener('click', () => els.detailModal.classList.add('hidden'));

    // quick time chips
    document.querySelectorAll('.chip').forEach(c => {
      c.addEventListener('click', () => {
        const d = defaultDue(parseInt(c.dataset.min, 10));
        els.taskDate.value = d.date;
        els.taskTime.value = d.time;
      });
    });

    // task type chips
    if (els.typeRow) {
      els.typeRow.querySelectorAll('.type-chip').forEach(b => {
        b.addEventListener('click', () => { addingType = b.dataset.type; setTypeChips(); });
      });
    }

    // reminder
    $('btnSnooze').addEventListener('click', snoozeReminder);
    $('btnDoneRemind').addEventListener('click', doneFromReminder);

    // tabs
    document.querySelectorAll('.tab').forEach(t => {
      t.addEventListener('click', () => switchTab(t.dataset.tab));
    });

    // calendar scroll
    els.weekCal.addEventListener('scroll', onCalScroll);
    $('btnToday').addEventListener('click', () => renderWeekCal({ jumpToToday: true, smooth: true }));

    // settings
    $('btnCloseSettings').addEventListener('click', applySettings);
    $('settingsMask').addEventListener('click', closeSettings);

    if (isDesktop && window.taskmate.onAddTask) {
      window.taskmate.onAddTask(() => openAdd());
    }
  }

  // ============ init ============
  function init() {
    try {
      taskState = loadTaskState();
      tasks = taskState.tasks;
    } catch (error) {
      window.alert('Unable to read stored tasks. This session will leave the stored data intact.');
      return;
    }
    bindEvents();
    renderAll();

    // 手机/浏览器端：请求通知权限（桌面端走 Electron 原生通知）
    requestNotifyPermission();

    if (isDesktop) {
      window.taskmate.setOpacity(settings.opacity);
      window.taskmate.setAlwaysOnTop(settings.alwaysOnTop);
    }

    if (settings.supabaseUrl && settings.supabaseKey) {
      setupCloud();
    }

    setInterval(() => { renderTasks(); }, 1000 * 30);
    setInterval(() => { checkReminders(); }, 20000);
    setTimeout(() => checkReminders(), 5000);

    setInterval(refreshFromCloud, 30000);
    window.addEventListener('online', refreshFromCloud);

    if (!isDesktop && 'serviceWorker' in navigator && location.protocol !== 'file:') {
      try { navigator.serviceWorker.register('sw.js'); } catch (e) {}
    }
  }

  init();
})();
