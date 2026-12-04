// 元气任务 —— 数据层：本地存储 + 可选 Supabase 云端同步
// 存储键
const LS_TASKS = 'taskmate_tasks';
const LS_TASK_SYNC = 'taskmate_task_sync';
const LS_SETTINGS = 'taskmate_settings';
const LS_STATS = 'taskmate_stats';

// 云端配置来自 src/cloud.config.js（本机私密文件，不进仓库）
// 没有这个文件时应用以"本地模式"运行，数据只存在本机
const CLOUD = (typeof window !== 'undefined' && window.TASKMATE_CLOUD) || {};

// 默认设置
const DEFAULT_SETTINGS = {
  opacity: 0.9,
  alwaysOnTop: false, // 默认不置顶：打开其他软件时组件自动沉到后面，不遮挡
  leadMinutes: 15,
  supabaseUrl: CLOUD.url || '',
  supabaseKey: CLOUD.key || ''
};

// 等级体系（按累计完成任务数）
const LEVELS = [
  { name: 'Beginner', min: 0 },
  { name: 'Starter', min: 3 },
  { name: 'Go-getter', min: 10 },
  { name: 'Performer', min: 25 },
  { name: 'Pro', min: 50 },
  { name: 'Time Lord', min: 100 },
  { name: 'Legend', min: 200 }
];

// 新颖的激励文案（分场景）
const MOTIVATIONS = {
  // 提前提醒（离 deadline 还有 lead 分钟）
  soon: [
    { emoji: '🔥', title: 'Sprint zone!', text: '"{title}" has {left} left. Every minute now widens the gap between you and procrastination.' },
    { emoji: '⏳', title: 'Clock is ticking', text: '"{title}" has only {left} left. You don\'t need perfect — you just need to start wrapping up.' },
    { emoji: '🏁', title: 'Final stretch', text: '"{title}" is near the finish line — {left} to go. Push through and win today.' },
    { emoji: '⚡', title: 'Focus engaged', text: '"{title}" has {left} left. Put the phone down and finish it in one go.' },
    { emoji: '🎯', title: 'Aim, then hit', text: '"{title}" has only {left}. Finishing it feels ten times better than scrolling for 10 minutes.' }
  ],
  // 已到时间 / 逾期
  late: [
    { emoji: '🚀', title: 'Launch time', text: '"{title}" is due. Don\'t let it sleep on your list — solve it now!' },
    { emoji: '💪', title: 'Pull the splinter', text: '"{title}" is overdue. It\'s a tiny splinter — pull it out and feel clear again.' },
    { emoji: '🧠', title: 'Two choices', text: '"{title}" is overdue: spend a few minutes now, or let it keep occupying your brain. Pick the first.' },
    { emoji: '🌟', title: 'Gift your future self', text: '"{title}" is still open. Finish it now and hand tonight\'s you a lighter load.' }
  ],
  // 完成庆祝
  celebrate: [
    { emoji: '🎉', text: 'Done! You beat yourself again.' },
    { emoji: '🏅', text: 'Nice! This one can\'t haunt you anymore.' },
    { emoji: '✨', text: 'Nailed it! A little stronger than yesterday.' },
    { emoji: '🌈', text: 'Cleared! Feels lighter already?' }
  ]
};

function pick(arr) { return arr[Math.floor(Math.random() * arr.length)]; }

function formatLeft(ms) {
  if (ms < 0) return 'overdue';
  const m = Math.round(ms / 60000);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const mm = m % 60;
  if (h < 24) return mm ? `${h}h ${mm}m` : `${h}h`;
  const d = Math.floor(h / 24);
  const hh = h % 24;
  return hh ? `${d}d ${hh}h` : `${d}d`;
}

// ================= 设置 =================
function loadSettings() {
  try {
    return { ...DEFAULT_SETTINGS, ...JSON.parse(localStorage.getItem(LS_SETTINGS) || '{}') };
  } catch (e) { return { ...DEFAULT_SETTINGS }; }
}
function saveSettings(s) {
  localStorage.setItem(LS_SETTINGS, JSON.stringify(s));
}

// ================= 任务 =================
function normalizeTask(task) {
  return {
    done: false, ...task,
    createdAt: Number(task.createdAt) || new Date(task.dueAt).getTime(),
    type: (task.type === 'spot' || task.type === 'day') ? 'spot' : 'span'
  };
}

function loadTaskState() {
  const stored = localStorage.getItem(LS_TASK_SYNC);
  if (stored !== null) {
    const state = JSON.parse(stored);
    return { ...state, tasks: state.tasks.map(normalizeTask) };
  }
  const tasks = JSON.parse(localStorage.getItem(LS_TASKS) || '[]').map(normalizeTask);
  return { tasks, pending: [], project: null };
}

function loadTasks() {
  return loadTaskState().tasks;
}

function saveTaskState(state) {
  // 任务与待上传操作放在同一个存储项，避免写入其中一半。
  localStorage.setItem(LS_TASK_SYNC, JSON.stringify(state));
}

// ================= 统计 =================
function loadStats() {
  try {
    const s = JSON.parse(localStorage.getItem(LS_STATS) || '{}');
    return { totalDone: 0, streak: 0, lastDoneDay: '', ...s };
  } catch (e) { return { totalDone: 0, streak: 0, lastDoneDay: '' }; }
}
function saveStats(s) { localStorage.setItem(LS_STATS, JSON.stringify(s)); }

// 今天日期字符串
function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// 记录一次完成，返回更新后的统计
function recordCompletion(stats) {
  const t = todayStr();
  if (stats.lastDoneDay === t) {
    // 同日多次，不重复加 streak
  } else if (stats.lastDoneDay) {
    const y = new Date(stats.lastDoneDay);
    const yesterday = new Date(); yesterday.setDate(yesterday.getDate() - 1);
    const ys = `${yesterday.getFullYear()}-${String(yesterday.getMonth() + 1).padStart(2, '0')}-${String(yesterday.getDate()).padStart(2, '0')}`;
    stats.streak = (stats.lastDoneDay === ys) ? stats.streak + 1 : 1;
  } else {
    stats.streak = 1;
  }
  stats.lastDoneDay = t;
  stats.totalDone = (stats.totalDone || 0) + 1;
  saveStats(stats);
  return stats;
}

// 根据完成数取等级
function levelOf(totalDone) {
  let lv = LEVELS[0];
  for (const l of LEVELS) if (totalDone >= l.min) lv = l;
  return lv;
}
// 等级进度百分比（当前等级到下一等级）
function levelProgress(totalDone) {
  const idx = LEVELS.findIndex((l, i) => totalDone >= l.min && (i === LEVELS.length - 1 || totalDone < LEVELS[i + 1].min));
  const cur = LEVELS[idx];
  const next = LEVELS[idx + 1];
  if (!next) return 1;
  return (totalDone - cur.min) / (next.min - cur.min);
}

// ================= Supabase 云端 =================
let activeCloud = null;

function createCloud(settings, onChange) {
  const { supabaseUrl, supabaseKey } = settings;
  if (!supabaseUrl || !supabaseKey || !window.supabase) return null;

  // 客户端只能使用 publishable key 或旧版 anon key。
  if (!supabaseKey.startsWith('sb_publishable_')) {
    const payload = supabaseKey.split('.')[1] || '';
    const role = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/'))).role;
    if (role !== 'anon') throw new Error('Use a publishable or anon key');
  }

  const project = supabaseUrl.replace(/\/+$/, '');
  const client = window.supabase.createClient(project, supabaseKey);
  const table = () => client.from('tasks');
  const channel = client.channel('taskmate-realtime')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'tasks' }, onChange)
    .subscribe();

  const connection = {
    project,
    close() {
      if (activeCloud === connection) activeCloud = null;
      return client.removeChannel(channel);
    },
    async fetchTasks() {
      // 按唯一 ID 游标分页，避免服务端行数上限截断本地快照。
      const rows = [];
      let cursor;
      while (true) {
        let query = table().select('*').order('id').limit(500);
        if (cursor !== undefined) query = query.gt('id', cursor);
        const { data, error } = await query.abortSignal(AbortSignal.timeout(12000));
        if (error) throw error;
        if (data.length === 0) return rows.map(normalizeTask);
        rows.push(...data);
        cursor = data[data.length - 1].id;
      }
    },
    async write({ id, action, fields }) {
      let query;
      if (action === 'insert') {
        const { title, dueAt, done, createdAt, completedAt, link, type, repeatYearly, detail } = fields;
        query = table().upsert(
          { id, title, dueAt, done, createdAt, completedAt, link, type, repeatYearly, detail },
          { onConflict: 'id', ignoreDuplicates: true }
        );
      } else if (action === 'delete') {
        query = table().delete().eq('id', id);
      } else {
        query = table().update(fields).eq('id', id).select('id');
      }
      const { data, error } = await query.abortSignal(AbortSignal.timeout(12000));
      if (error) throw error;
      if (action === 'update' && data.length !== 1) {
        throw new Error('A task could not be updated in the cloud. Local changes are kept. Delete the local task to drop its queued edits.');
      }
    }
  };
  activeCloud = connection;
  return connection;
}

// 保留现有 Electron / PWA 诊断脚本的接口。
function cloudEnabled() { return activeCloud !== null; }
function cloudFetchTasks() { return activeCloud.fetchTasks(); }
function cloudDeleteTask(id) { return activeCloud.write({ id, action: 'delete' }); }

// ================= 导出 CSV =================
// 生成 CSV 文本（带 UTF-8 BOM，Excel 打开中文不乱码）
function buildTasksCSV(taskList) {
  const header = ['Title', 'Status', 'Due', 'Completed At', 'Created At', 'Link'];
  const esc = (v) => {
    const s = (v == null || v === '') ? '' : String(v);
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  const fmt = (ts) => {
    if (!ts) return '';
    const d = new Date(ts);
    if (isNaN(d.getTime())) return '';
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  };
  const rows = taskList.map(t => [
    t.title,
    t.done ? 'Done' : 'In progress',
    fmt(t.dueAt),
    fmt(t.completedAt),
    fmt(t.createdAt),
    t.link || ''
  ]);
  const lines = [header, ...rows].map(r => r.map(esc).join(','));
  return '\uFEFF' + lines.join('\r\n');
}

// 触发下载 CSV 文件
function downloadCSV(content, filename) {
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
