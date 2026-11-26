import { startDownloads } from './download.js';
const jobsByUrl = new Map();
const jobsById = new Map();
const namingJobs = new Set();
let creatingOffscreen = null;
function matchesFilename(path, expected) {
  const actualParts = String(path || '').split(/[\\/]/).filter(Boolean);
  const actual = actualParts.pop() || '';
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
  // 单张和批量均只建议文件名，由 Chrome 相对于下载根目录保存。
  try {
    suggest({ filename: job.filename, conflictAction: 'uniquify' });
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
    if (filename) {
      let root = '';
      try {
        root = (await chrome.storage.session.get('xhsDownloadRoot')).xhsDownloadRoot || '';
      } catch {
        // 旧版没有记录根目录时，仍由 Chrome 按文件名确定保存位置。
      }
      if (root && parent(filename).toLowerCase() !== String(root).replace(/\\/g, '/').toLowerCase()) {
        finishJob(job, { ok: false, code: 'LOCATION_OVERRIDDEN' });
        return;
      }
    }
    if (!matchesFilename(filename, job.filename)) {
      finishJob(job, { ok: false, code: 'NAME_OVERRIDDEN' });
      return;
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
        || /[<>:"/\\|?*\u0000-\u001f]/.test(filename) || /[. ]$/.test(filename)) {
      respond({ ok: false });
      return false;
    }
    let resolve;
    const promise = new Promise(done => { resolve = done; });
    const job = { url: message.url, filename, id: null, done: false, resolve, promise };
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
    chrome.downloads.download({ url: job.url, filename: job.filename, conflictAction: 'uniquify', saveAs: false })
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
    await ensureOffscreen();
    return startDownloads(message.title, message.items, async options => {
      const result = await chrome.runtime.sendMessage({ target: 'offscreen', type: 'save-media', url: options.url, filename: options.filename });
      if (!result?.ok) {
        const error = new Error('保存失败');
        error.code = result?.code;
        throw error;
      }
    });
  })().then(respond).catch(() => respond({ started: 0, total: 0, error: '无法启动后台下载，请重新打开插件后重试。' }));
  return true;
});
