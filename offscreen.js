let queue = Promise.resolve();

function validMedia(url, filename, relativePath) {
  if (typeof filename !== 'string' || !filename || filename.length > 200
      || /[<>:"/\\|?*\u0000-\u001f]/.test(filename) || /[. ]$/.test(filename)) return false;
  if (relativePath !== undefined && relativePath !== null) {
    if (typeof relativePath !== 'string') return false;
    const parts = relativePath.split('/');
    if (parts.length !== 3 || parts[2] !== filename || parts.some(part => !part || part === '.' || part === '..'
        || part.length > 200 || /[<>:"/\\|?*\u0000-\u001f]/.test(part) || /[. ]$/.test(part))) return false;
  }
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    const allowed = ['xiaohongshu.com', 'xhscdn.com'].some(domain => host === domain || host.endsWith(`.${domain}`));
    return allowed && ['http:', 'https:'].includes(parsed.protocol) && !parsed.username && !parsed.password;
  } catch {
    return false;
  }
}

async function saveMedia(message) {
  if (!validMedia(message.url, message.filename, message.relativePath)) return { ok: false, code: 'DOWNLOAD_FAILED' };
  let objectUrl;
  try {
    // 浏览器只向用户选择的媒体地址发起一次请求，不自动重试或浏览其他笔记。
    const response = await fetch(message.url, { credentials: 'include', cache: 'no-store', referrerPolicy: 'no-referrer' });
    if (!response.ok) return { ok: false, code: 'DOWNLOAD_FAILED' };
    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    if (contentType.includes('text/html') || contentType.includes('application/json')) return { ok: false, code: 'DOWNLOAD_FAILED' };
    const blob = await response.blob();
    if (!blob.size) return { ok: false, code: 'DOWNLOAD_FAILED' };

    objectUrl = URL.createObjectURL(blob);
    const registration = await chrome.runtime.sendMessage({ type: 'blob-register', url: objectUrl, filename: message.filename, relativePath: message.relativePath });
    if (!registration?.ok) return { ok: false, code: 'DOWNLOAD_FAILED' };
    // 两种模式都由 Chrome 显式指定目标：单张只传文件名，批量传作者和笔记目录。
    const started = await chrome.runtime.sendMessage({ type: 'blob-start', url: objectUrl });
    if (!started?.ok) return { ok: false, code: 'DOWNLOAD_FAILED' };
    // 等待浏览器写完文件后才释放 Blob，避免大文件下载中途失效。
    return await chrome.runtime.sendMessage({ type: 'blob-wait', url: objectUrl });
  } catch {
    return { ok: false, code: 'DOWNLOAD_FAILED' };
  } finally {
    if (objectUrl) URL.revokeObjectURL(objectUrl);
  }
}

// 离屏页面顺序处理用户提交的文件，避免多张高清图或大视频同时占用过多内存。
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (message?.target !== 'offscreen' || message.type !== 'save-media'
      || sender.id !== chrome.runtime.id || sender.url !== chrome.runtime.getURL('background.js')) return false;
  const task = queue.then(() => saveMedia(message));
  queue = task.catch(() => {});
  task.then(respond).catch(() => respond({ ok: false, code: 'DOWNLOAD_FAILED' }));
  return true;
});
