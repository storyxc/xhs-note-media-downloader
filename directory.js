import { directoryNames } from './download.js';

/**
 * 为笔记分配批量下载目录，同一作者的同名笔记使用不同目录。
 * @param {string} title 笔记标题，用于生成目录名。
 * @param {string} author 作者昵称，用于生成上一级目录名。
 * @param {string} noteId 当前笔记的 24 位 ID；无法识别时拒绝分配目录。
 * @param {{get: Function, set: Function}} storage 浏览器本地目录映射存储。
 * @returns {Promise<{authorFolder: string, titleFolder: string}>} 作者和笔记文件夹名称；存储失败时抛出异常。
 */
export async function resolveBatchFolder(title, author, noteId, storage) {
  if (typeof noteId !== 'string' || !/^[a-f\d]{24}$/i.test(noteId)) throw new Error('无法识别当前笔记');
  const names = directoryNames(title, author);
  const key = 'xhsNoteFolders';
  const saved = await storage.get(key);
  const records = Array.isArray(saved[key]) ? saved[key] : [];
  const normal = value => String(value || '').normalize('NFC').toLowerCase();
  const authorKey = normal(names.authorFolder);
  const titleKey = normal(names.titleFolder);
  const existing = records.find(record => record && normal(record.authorFolder) === authorKey
    && record.titleKey === titleKey && record.noteId === noteId);
  if (existing) return { authorFolder: names.authorFolder, titleFolder: directoryNames(existing.titleFolder, author).titleFolder };

  const used = new Set(records.filter(record => record && normal(record.authorFolder) === authorKey)
    .map(record => normal(record.titleFolder)));
  let titleFolder = names.titleFolder;
  if (used.has(normal(titleFolder))) {
    // 对插件已记录的同作者同名笔记加 ID，避免后续下载混入同一目录。
    const shortTitle = Array.from(titleFolder).slice(0, 44).join('').replace(/[. ]+$/g, '') || '笔记';
    const base = `${shortTitle}_${noteId}`;
    titleFolder = base;
    let suffix = 2;
    while (used.has(normal(titleFolder))) {
      titleFolder = `${Array.from(base).slice(0, 65).join('')}_${suffix}`;
      suffix += 1;
    }
  }
  records.push({ authorFolder: names.authorFolder, titleKey, noteId, titleFolder });
  await storage.set({ [key]: records });
  return { authorFolder: names.authorFolder, titleFolder };
}
