const databaseName = 'xhs-download-settings';
const storeName = 'settings';
const directoryKey = 'downloadDirectory';

/**
 * 打开本扩展的设置数据库，供弹窗、设置页和离屏页面共享目录授权。
 * @returns {Promise<IDBDatabase>} 数据库连接；打开失败或升级被阻塞时拒绝。
 */
function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(databaseName, 1);
    let blocked = false;
    request.onupgradeneeded = () => request.result.createObjectStore(storeName);
    request.onsuccess = () => {
      if (blocked) {
        request.result.close();
        return;
      }
      resolve(request.result);
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => {
      blocked = true;
      reject(new Error('设置数据库正在升级，请关闭其他插件页面后重试。'));
    };
  });
}

/**
 * 在单个事务中读取或更新目录设置，只有提交完成才报告成功。
 * @param {'readonly'|'readwrite'} mode 事务模式。
 * @param {FileSystemDirectoryHandle|null} directory 写入的目录；null 表示恢复浏览器默认目录。
 * @returns {Promise<FileSystemDirectoryHandle|null>} 读取时返回目录或 null；写入时返回 null，异常向上传递。
 */
async function accessSettings(mode, directory = null) {
  const database = await openDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = database.transaction(storeName, mode);
      const store = transaction.objectStore(storeName);
      const request = mode === 'readonly'
        ? store.get(directoryKey)
        : directory === null ? store.delete(directoryKey) : store.put(directory, directoryKey);
      // put/delete 请求成功后事务仍可能回滚，必须等待 oncomplete 才能更新页面状态。
      transaction.oncomplete = () => resolve(mode === 'readonly' ? request.result ?? null : null);
      transaction.onerror = transaction.onabort = () => reject(transaction.error || new Error('下载目录设置未能保存。'));
    });
  } finally {
    database.close();
  }
}

/**
 * 读取已保存的默认目录；没有配置时沿用 Chrome 下载目录。
 * @returns {Promise<FileSystemDirectoryHandle|null>} 可重新检查权限的目录句柄；存储异常时拒绝，不自动换目录。
 */
export async function getDownloadDirectory() {
  const directory = await accessSettings('readonly');
  if (directory !== null && (directory.kind !== 'directory' || typeof directory.queryPermission !== 'function')) {
    throw new Error('已保存的下载目录不可用，请在设置中重新选择。');
  }
  return directory;
}

/**
 * 持久化系统选择器返回的目录句柄，或清除自定义目录。
 * @param {FileSystemDirectoryHandle|null} directory 已授权目录；null 表示恢复默认，其他类型拒绝写入。
 * @returns {Promise<null>} 事务提交后完成；校验或保存失败时保留原设置并拒绝。
 */
export async function setDownloadDirectory(directory) {
  if (directory !== null && (directory?.kind !== 'directory' || typeof directory.queryPermission !== 'function')) {
    throw new TypeError('请选择有效的下载文件夹。');
  }
  return accessSettings('readwrite', directory);
}
