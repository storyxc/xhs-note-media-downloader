import { startDownloads } from './download.js';
import { getDownloadDirectory } from './download-settings.js';
import { saveBlobToDirectory } from './directory-download.js';

let queue = Promise.resolve();

function validMedia(url, filename) {
  if (typeof filename !== 'string' || !filename || filename.length > 200
      || /[<>:"/\\|?*\u0000-\u001f]/.test(filename) || /[. ]$/.test(filename)) return false;
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    const allowed = ['xiaohongshu.com', 'xhscdn.com'].some(domain => host === domain || host.endsWith(`.${domain}`));
    return allowed && ['http:', 'https:'].includes(parsed.protocol) && !parsed.username && !parsed.password;
  } catch {
    return false;
  }
}

/**
 * 获取并保存单个媒体文件；自定义目录直接写入，默认模式交由 Chrome 下载。
 * @param {{url: string, filename: string}} message 已由下载入口校验的媒体地址与单层文件名。
 * @param {FileSystemDirectoryHandle|null} directory 本次任务固定的目录；null 使用浏览器默认目录。
 * @returns {Promise<{ok: boolean, code?: string}>} 完成状态；权限、网络或写入失败时返回错误码且不切换目录。
 */
async function saveMedia(message, directory) {
  if (!validMedia(message.url, message.filename)) return { ok: false, code: 'DOWNLOAD_FAILED' };
  let objectUrl;
  try {
    // 权限失效时先提示授权，避免无意义地获取高清图或大视频。
    if (directory && await directory.queryPermission({ mode: 'readwrite' }) !== 'granted') {
      return { ok: false, code: 'DIRECTORY_PERMISSION_REQUIRED' };
    }
    // 浏览器只向用户选择的媒体地址发起一次请求，不自动重试或浏览其他笔记。
    const response = await fetch(message.url, { credentials: 'include', cache: 'no-store', referrerPolicy: 'no-referrer' });
    if (!response.ok) return { ok: false, code: 'DOWNLOAD_FAILED' };
    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    if (contentType.includes('text/html') || contentType.includes('application/json')) return { ok: false, code: 'DOWNLOAD_FAILED' };
    const blob = await response.blob();
    if (!blob.size) return { ok: false, code: 'DOWNLOAD_FAILED' };

    if (directory) {
      await saveBlobToDirectory(directory, message.filename, blob);
      return { ok: true };
    }
    objectUrl = URL.createObjectURL(blob);
    const registration = await chrome.runtime.sendMessage({ type: 'blob-register', url: objectUrl, filename: message.filename });
    if (!registration?.ok) return { ok: false, code: 'DOWNLOAD_FAILED' };
    // 单张和批量均只向 Chrome 提交文件名，避免生成作者或笔记子目录。
    const started = await chrome.runtime.sendMessage({ type: 'blob-start', url: objectUrl });
    if (!started?.ok) return { ok: false, code: 'DOWNLOAD_FAILED' };
    // 等待浏览器写完文件后才释放 Blob，避免大文件下载中途失效。
    return await chrome.runtime.sendMessage({ type: 'blob-wait', url: objectUrl });
  } catch (error) {
    return { ok: false, code: error.code || 'DOWNLOAD_FAILED' };
  } finally {
    if (objectUrl) URL.revokeObjectURL(objectUrl);
  }
}

/**
 * 固定下载目录后顺序保存用户选中的整批媒体。
 * @param {{title: string, items: object[]}} message 本插件弹窗经后台转发的下载请求。
 * @returns {Promise<object>} 完成数、首个错误及目标目录名；设置无法读取时停止，不静默改用默认目录。
 */
async function saveSelection(message) {
  let directory;
  try {
    directory = await getDownloadDirectory();
  } catch {
    return { started: 0, total: Array.isArray(message.items) ? message.items.length : 0, error: '无法读取下载目录设置，请打开设置检查后重试。' };
  }
  const result = await startDownloads(message.title, message.items, async options => {
    const saved = await saveMedia(options, directory);
    if (!saved?.ok) throw Object.assign(new Error('媒体保存失败'), { code: saved?.code });
  });
  return { ...result, directoryName: directory?.name || '' };
}

// 整批任务串行处理，避免本扩展的同名文件相互覆盖或同时占用过多内存。
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (message?.target !== 'offscreen' || message.type !== 'download'
      || sender.id !== chrome.runtime.id || sender.url !== chrome.runtime.getURL('background.js')) return false;
  const task = queue.then(() => saveSelection(message));
  queue = task.catch(() => {});
  task.then(respond).catch(() => respond({ started: 0, total: 0, error: '下载或保存失败，请重试。' }));
  return true;
});
