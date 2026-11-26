import { startDownloads } from './download.js';
import { resolveBatchFolder } from './directory.js';

const jobsByUrl = new Map();
const jobsById = new Map();
const namingJobs = new Set();
let creatingOffscreen = null;
let folderQueue = Promise.resolve();
let lastDownloadRoot = '';

function validRelativePath(path, filename) {
  if (path === undefined || path === null) return true;
  if (typeof path !== 'string') return false;
  const parts = path.split('/');
  return parts.length === 3 && parts[2] === filename && parts.every(part => part && part !== '.' && part !== '..'
    && part.length <= 200 && !/[<>:"/\\|?*\u0000-\u001f]/.test(part) && !/[. ]$/.test(part));
}

function matchesFilename(path, expected, relativePath) {
  const actualParts = String(path || '').split(/[\\/]/).filter(Boolean);
  const actual = actualParts.pop() || '';
  if (relativePath) {
    const directories = relativePath.split('/').slice(0, -1);
    if (directories.some((part, index) => actualParts[actualParts.length - directories.length + index] !== part)) return false;
  }
  if (actual === expected) return true;
  const dot = expected.lastIndexOf('.');
  const stem = dot > 0 ? expected.slice(0, dot) : expected;
  const extension = dot > 0 ? expected.slice(dot) : '';
  const prefix = `${stem} (`;
  const suffix = `)${extension}`;
  return actual.startsWith(prefix) && actual.endsWith(suffix)
    && /^\d+$/.test(actual.slice(prefix.length, actual.length - suffix.length));
}

function stopNaming(job) {
  if (!namingJobs.delete(job)) return;
  if (!namingJobs.size) chrome.downloads.onDeterminingFilename.removeListener(suggestDownloadPath);
}

function suggestDownloadPath(item, suggest) {
  const job = jobsByUrl.get(item.url);
  if (!job || !namingJobs.has(job) || item.byExtensionId !== chrome.runtime.id) {
    suggest();
    return;
  }
  // 单张仅建议文件名，Chrome 会相对于下载根目录保存；批量任务建议两级目录。
  try {
    suggest({ filename: job.relativePath || job.filename, conflictAction: 'uniquify' });
  } finally {
    clearTimeout(job.startTimer);
    stopNaming(job);
  }
}

function finishJob(job, result) {
  if (job.done) return;
  job.done = true;
  clearTimeout(job.startTimer);
  stopNaming(job);
  if (job.id !== null) jobsById.delete(job.id);
  job.resolve(result);
  // 离屏页面异常关闭时，及时清除已结束任务，避免积累长期状态。
  const cleanupTimer = setTimeout(() => {
    if (jobsByUrl.get(job.url) === job) jobsByUrl.delete(job.url);
  }, 60000);
  cleanupTimer.unref?.();
}

// 只跟踪本插件登记过的 Blob 下载；命名监听仅在确认当前文件路径时短暂启用。
chrome.downloads.onCreated.addListener(item => {
  const job = jobsByUrl.get(item.url);
  if (!job || job.done) return;
  job.id = item.id;
  jobsById.set(item.id, job);
});

chrome.downloads.onChanged.addListener(delta => {
  const job = jobsById.get(delta.id);
  const state = delta.state?.current;
  if (!job || !['complete', 'interrupted'].includes(state)) return;
  if (state === 'interrupted') {
    finishJob(job, { ok: false, code: 'DOWNLOAD_FAILED' });
    return;
  }
  // 下载完成后核对实际名称和目录；其他扩展仍可能覆盖 Chrome 的保存位置。
  chrome.downloads.search({ id: delta.id }).then(async items => {
    const filename = items[0]?.filename;
    const parent = value => {
      const normalized = String(value || '').replace(/\\/g, '/');
      const index = normalized.lastIndexOf('/');
      return index === 0 ? '/' : index > 0 ? normalized.slice(0, index) : '';
    };
    if (!job.relativePath && filename) {
      let root = lastDownloadRoot;
      if (!root) {
        try {
          root = (await chrome.storage.session.get('xhsDownloadRoot')).xhsDownloadRoot || '';
        } catch {
          // 没有历史根目录时，仍使用 Chrome 下载接口指定根目录文件名。
        }
      }
      if (root && parent(filename).toLowerCase() !== String(root).replace(/\\/g, '/').toLowerCase()) {
        finishJob(job, { ok: false, code: 'LOCATION_OVERRIDDEN' });
        return;
      }
    }
    if (!matchesFilename(filename, job.filename, job.relativePath)) {
      finishJob(job, { ok: false, code: 'NAME_OVERRIDDEN' });
      return;
    }
    if (job.relativePath) {
      // 已验证批量路径的两个目录后，可以推得当时 Chrome 下载根目录。
      lastDownloadRoot = parent(parent(parent(filename)));
      try {
        if (lastDownloadRoot) await chrome.storage.session.set({ xhsDownloadRoot: lastDownloadRoot });
      } catch {
        // 会话存储不可用时仍保留当前后台进程内的根目录。
      }
    }
    finishJob(job, { ok: true });
  }).catch(() => finishJob(job, { ok: false, code: 'DOWNLOAD_FAILED' }));
});

async function ensureOffscreen() {
  if (!creatingOffscreen) {
    creatingOffscreen = (async () => {
      const documentUrl = chrome.runtime.getURL('offscreen.html');
      const contexts = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'], documentUrls: [documentUrl] });
      if (!contexts.length) {
        await chrome.offscreen.createDocument({
          url: 'offscreen.html',
          reasons: ['BLOBS'],
          justification: '按笔记标题保存用户主动选择的媒体文件',
        });
      }
    })().finally(() => { creatingOffscreen = null; });
  }
  await creatingOffscreen;
}

// 仅接受本插件弹窗和离屏页面的消息，普通网页不能调用下载入口。
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id) return false;

  if (sender.url === chrome.runtime.getURL('offscreen.html') && message?.type === 'blob-register') {
    const prefix = `blob:${chrome.runtime.getURL('')}`;
    const filename = message.filename;
    if (typeof message.url !== 'string' || !message.url.startsWith(prefix) || jobsByUrl.has(message.url)
        || typeof filename !== 'string' || !filename || filename.length > 200
        || /[<>:"/\\|?*\u0000-\u001f]/.test(filename) || /[. ]$/.test(filename)
        || !validRelativePath(message.relativePath, filename)) {
      respond({ ok: false });
      return false;
    }
    let resolve;
    const promise = new Promise(done => { resolve = done; });
    const job = { url: message.url, filename, relativePath: message.relativePath, id: null, done: false, resolve, promise };
    // Chrome 未开始下载时及时结束等待；文件已开始传输后不限制传输时长。
    job.startTimer = setTimeout(() => finishJob(job, { ok: false, code: 'DOWNLOAD_FAILED' }), 30000);
    jobsByUrl.set(message.url, job);
    respond({ ok: true });
    return false;
  }

  if (sender.url === chrome.runtime.getURL('offscreen.html') && message?.type === 'blob-start') {
    const job = jobsByUrl.get(message.url);
    if (!job || job.started || job.done) {
      respond({ ok: false, code: 'DOWNLOAD_FAILED' });
      return false;
    }
    job.started = true;
    if (!namingJobs.size) chrome.downloads.onDeterminingFilename.addListener(suggestDownloadPath);
    namingJobs.add(job);
    chrome.downloads.download({ url: job.url, filename: job.relativePath || job.filename, conflictAction: 'uniquify', saveAs: false })
      .then(() => respond({ ok: true }))
      .catch(() => {
        finishJob(job, { ok: false, code: 'DOWNLOAD_FAILED' });
        respond({ ok: false, code: 'DOWNLOAD_FAILED' });
      });
    return true;
  }

  if (sender.url === chrome.runtime.getURL('offscreen.html') && message?.type === 'blob-wait') {
    const job = jobsByUrl.get(message.url);
    if (!job) {
      respond({ ok: false, code: 'DOWNLOAD_FAILED' });
      return false;
    }
    job.promise.then(result => {
      if (jobsByUrl.get(job.url) === job) jobsByUrl.delete(job.url);
      respond(result);
    });
    return true;
  }

  if (sender.url !== chrome.runtime.getURL('popup.html') || message?.type !== 'download') return false;
  (async () => {
    let folder;
    if (message.mode === 'batch') {
      // 同时发起多次批量下载时按顺序更新映射，避免同名笔记分配到同一目录。
      const assignment = folderQueue.then(() => resolveBatchFolder(message.title, message.author, message.noteId, chrome.storage.local));
      folderQueue = assignment.catch(() => {});
      folder = await assignment;
    }
    await ensureOffscreen();
    return startDownloads(message.title, message.items, async options => {
      const result = await chrome.runtime.sendMessage({ target: 'offscreen', type: 'save-media', url: options.url, filename: options.filename, relativePath: options.relativePath });
      if (!result?.ok) {
        const error = new Error('保存失败');
        error.code = result?.code;
        throw error;
      }
    }, { mode: message.mode, author: folder?.authorFolder || message.author, folderTitle: folder?.titleFolder });
  })().then(respond).catch(() => respond({ started: 0, total: 0, error: '无法启动后台下载，请重新打开插件后重试。' }));
  return true;
});
