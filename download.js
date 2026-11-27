// 将标题限制为单个 Windows 路径分量，避免名称意外形成额外目录。
function safeComponent(value, fallback) {
  let name = String(value || fallback)
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
    .replace(/[. ]+$/g, '')
    .trim();
  name = Array.from(name || fallback).slice(0, 70).join('').replace(/[. ]+$/g, '') || fallback;
  // Windows 保留设备名不能作为文件名开头，提前加前缀可避免下载失败。
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)) name = `笔记_${name}`;
  return name;
}

/**
 * 根据笔记标题和媒体原序号生成 Windows 可用的单层文件名。
 * @param {string} title 笔记标题；空值使用默认名称。
 * @param {{kind: string, index: number, extension: string}} item 媒体类型、从 1 开始的序号和扩展名。
 * @returns {string} 不含目录分隔符的文件名；未知图片格式不擅自添加扩展名。
 */
export function filenameFor(title, item) {
  const name = safeComponent(title, '小红书笔记');
  const suffix = String(item.index).padStart(3, '0');
  const allowed = item.kind === 'image' ? ['jpeg', 'jpg', 'png', 'webp', 'gif'] : ['mp4'];
  const extension = allowed.includes(item.extension) ? `.${item.extension}` : '';
  return `${name}_${suffix}${extension}`;
}

function isValidItem(item) {
  if (!item || !['image', 'live', 'video'].includes(item.kind) || !Number.isInteger(item.index) || item.index < 1 || item.index > 9999) return false;
  const allowedExtensions = item.kind === 'image' ? ['', 'jpeg', 'jpg', 'png', 'webp', 'gif'] : ['mp4'];
  if (!allowedExtensions.includes(item.extension)) return false;
  try {
    const url = new URL(item.url);
    const host = url.hostname.toLowerCase();
    const validHost = ['xiaohongshu.com', 'xhscdn.com'].some(domain => host === domain || host.endsWith(`.${domain}`));
    if (!validHost || !['http:', 'https:'].includes(url.protocol) || url.username || url.password) return false;
    return item.kind === 'image' || /\.mp4$/i.test(url.pathname);
  } catch {
    return false;
  }
}

/**
 * 按用户所选顺序逐项保存到调用方确定的目录，前一项完成后再处理下一项。
 * @param {string} title 笔记标题，用于生成文件名。
 * @param {object[]} items 待下载媒体；每项必须来自受支持的媒体域名。
 * @param {(options: object) => Promise<unknown>} download 接收地址和文件名的下载函数，完成后返回。
 * @returns {Promise<{started: number, total: number, error?: string}>} 完成数量及首个错误；失败后不自动重试。
 */
export async function startDownloads(title, items, download) {
  const selected = Array.isArray(items) ? items : [];
  let started = 0;
  for (const item of selected) {
    if (!isValidItem(item)) return { started, total: selected.length, error: '资源地址或格式不受支持，已停止后续下载。' };
    try {
      const filename = filenameFor(title, item);
      // 只传递单个文件名，目录由本次任务固定的保存函数处理，避免混入作者或笔记子目录。
      await download({ url: item.url, filename, conflictAction: 'uniquify', saveAs: false });
      started += 1;
    } catch (error) {
      // 位置不符时文件已经写入磁盘，计入已保存数量并停止后续下载。
      if (error?.code === 'LOCATION_OVERRIDDEN') started += 1;
      const messages = {
        LOCATION_OVERRIDDEN: '文件已保存，但位置与已记录的下载根目录不同，请查看 Chrome 下载列表和下载设置。',
        NAME_OVERRIDDEN: '其他下载扩展修改了文件名或目录，请暂时停用相关扩展后重试。',
        DIRECTORY_PERMISSION_REQUIRED: '下载文件夹的授权已失效，请打开设置重新授权后重试。',
        DIRECTORY_UNAVAILABLE: '下载文件夹已被移动或删除，请打开设置重新选择。',
        DIRECTORY_WRITE_FAILED: '无法写入下载文件夹，请检查文件夹权限和磁盘剩余空间。',
      };
      const message = messages[error?.code] || '下载或保存失败，请检查网络、目标文件夹和可用空间。';
      return { started, total: selected.length, error: message };
    }
  }
  return { started, total: selected.length };
}
