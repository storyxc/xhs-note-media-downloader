/**
 * 将媒体写入用户授权的目录，避让已有名称并在提交完成后返回。
 * @param {FileSystemDirectoryHandle} directory 系统选择器授权的目标文件夹；调用方应串行处理本扩展的写入。
 * @param {string} filename 不含路径分隔符的单个文件名；拒绝路径穿越和 Windows 非法字符。
 * @param {Blob} blob 已校验且非空的媒体内容。
 * @returns {Promise<string>} 实际保存的文件名；权限失效、目录消失或写入失败时拒绝，不回退到其他目录。
 */
export async function saveBlobToDirectory(directory, filename, blob) {
  let writable;
  try {
    if (typeof filename !== 'string' || !filename || filename.length > 200
        || /[<>:"/\\|?*\u0000-\u001f]/.test(filename) || /[. ]$/.test(filename)) {
      throw new Error('文件名不合法');
    }
    if (await directory.queryPermission({ mode: 'readwrite' }) !== 'granted') {
      throw new DOMException('请重新授权下载文件夹', 'NotAllowedError');
    }
    const dot = filename.lastIndexOf('.');
    const stem = dot > 0 ? filename.slice(0, dot) : filename;
    const extension = dot > 0 ? filename.slice(dot) : '';
    // 例如已有 图片.jpeg 和 图片 (1).jpeg 时写入 图片 (2).jpeg，避免覆盖旧文件。
    for (let index = 0; index < 10000; index += 1) {
      const candidate = index ? `${stem} (${index})${extension}` : filename;
      try {
        await directory.getFileHandle(candidate);
        continue;
      } catch (error) {
        // 同名目录也占用这个名称；其他错误不能当成“文件不存在”继续创建。
        if (error.name === 'TypeMismatchError') continue;
        if (error.name !== 'NotFoundError') throw error;
      }
      const file = await directory.getFileHandle(candidate, { create: true });
      writable = await file.createWritable();
      await writable.write(blob);
      // close 才提交写入；未提交的文件不能计入下载完成数量。
      await writable.close();
      return candidate;
    }
    throw new Error('同名文件过多，请更换文件夹');
  } catch (error) {
    if (writable) {
      try {
        await writable.abort();
      } catch {
        // 流可能已因磁盘错误关闭，清理失败不能掩盖原始写入异常。
      }
    }
    const failure = new Error('无法保存到所选文件夹', { cause: error });
    failure.code = error.name === 'NotAllowedError' || error.name === 'SecurityError'
      ? 'DIRECTORY_PERMISSION_REQUIRED'
      : error.name === 'NotFoundError' ? 'DIRECTORY_UNAVAILABLE' : 'DIRECTORY_WRITE_FAILED';
    throw failure;
  }
}
