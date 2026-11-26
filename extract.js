/**
 * 从用户当前打开的笔记页面提取媒体信息，不主动访问其他笔记或服务。
 * @returns {{ok: boolean, message?: string, noteId?: string, title?: string, author?: string, items?: object[], warnings?: string[]}}
 * 页面未加载、不是笔记页面或数据格式不受支持时返回可展示的失败提示。
 * 此函数会注入页面主世界，因此所有辅助函数均须定义在函数内部。
 */
export function extractCurrentNote() {
  function unwrap(value) {
    let current = value;
    for (let count = 0; count < 4 && current && typeof current === 'object'; count += 1) {
      if ('_rawValue' in current) current = current._rawValue;
      else if ('_value' in current) current = current._value;
      else if ('value' in current && (current.__v_isRef || Object.keys(current).length === 1)) current = current.value;
      else break;
    }
    return current;
  }

  function mediaUrl(value) {
    if (typeof value !== 'string' || !/^(https?:)?\/\//i.test(value)) return null;
    try {
      const parsed = new URL(value, 'https://www.xiaohongshu.com');
      const host = parsed.hostname.toLowerCase();
      const allowed = ['xiaohongshu.com', 'xhscdn.com'].some(domain => host === domain || host.endsWith(`.${domain}`));
      return allowed && ['http:', 'https:'].includes(parsed.protocol) && !parsed.username && !parsed.password ? parsed.href : null;
    } catch {
      return null;
    }
  }

  function imageExtension(url) {
    const text = url.toLowerCase();
    if (/\.png(?:$|[?#])|(?:format[=/]|[!_-])png(?:[&#_?-]|$)/.test(text)) return 'png';
    if (/\.webp(?:$|[?#])|(?:format[=/]|[!_-])webp(?:[&#_?-]|$)/.test(text)) return 'webp';
    if (/\.gif(?:$|[?#])|(?:format[=/]|[!_-])gif(?:[&#_?-]|$)/.test(text)) return 'gif';
    if (/\.jpe?g(?:$|[?#])|(?:format[=/]|[!_-])jpe?g(?:[&#_?-]|$)/.test(text)) return 'jpg';
    return '';
  }

  function highImageUrl(image, candidates) {
    function validKey(value) {
      if (typeof value !== 'string' || value.length > 240 || !/^[a-z\d_-]+(?:\/[a-z\d_-]+)*$/i.test(value)) return false;
      const last = value.split('/').at(-1);
      return /^1040[a-z\d]{20,}$/i.test(last) || /^[a-f\d]{32}$/i.test(last);
    }

    // 优先采用页面地址中的完整路径：fileId 可能只包含末尾 ID，丢失必要的目录前缀。
    for (const candidate of candidates) {
      const address = mediaUrl(unwrap(candidate));
      if (!address) continue;
      const url = new URL(address);
      // 已是固定 JPEG 地址时直接使用，避免误改现有链接。
      if (url.hostname === 'ci.xiaohongshu.com' && url.search === '?imageView2/format/jpeg') return address;
      if (!/^sns-webpic-[a-z\d-]+\.xhscdn\.com$/i.test(url.hostname)) continue;
      const parts = url.pathname.split('/').filter(Boolean);
      if (parts.length < 3 || !/^\d{12,14}$/.test(parts[0]) || !/^[a-f\d]{32}$/i.test(parts[1])) continue;
      // 网页地址的前两段是时间戳和签名；保留后续完整路径才能正确处理 notes_uhdr 等类型。
      const key = parts.slice(2).join('/').split('!')[0];
      if (validKey(key)) return `https://ci.xiaohongshu.com/${key}?imageView2/format/jpeg`;
    }
    const fileId = unwrap(image.fileId);
    if (validKey(fileId)) return `https://ci.xiaohongshu.com/${fileId}?imageView2/format/jpeg`;
    return null;
  }

  function videoUrl(value, depth = 0) {
    const node = unwrap(value);
    if (depth > 6 || !node) return null;
    if (typeof node === 'string') {
      const url = mediaUrl(node);
      if (!url) return null;
      try {
        return /\.mp4$/i.test(new URL(url).pathname) ? url : null;
      } catch {
        return null;
      }
    }
    if (Array.isArray(node)) {
      for (const entry of node) {
        const found = videoUrl(entry, depth + 1);
        if (found) return found;
      }
      return null;
    }
    if (typeof node !== 'object') return null;
    for (const key of ['masterUrl', 'master_url', 'url', 'src', 'h264', 'h265', 'av1', 'EF4', 'stream', 'media', 'video', 'backupUrls']) {
      const found = videoUrl(node[key], depth + 1);
      if (found) return found;
    }
    return null;
  }

  try {
    const host = location.hostname.toLowerCase();
    if (host !== 'xiaohongshu.com' && !host.endsWith('.xiaohongshu.com')) {
      return { ok: false, message: '请先在 Chrome 中打开一篇小红书笔记。' };
    }

    const state = unwrap(window.__INITIAL_STATE__);
    const noteState = unwrap(state?.note);
    const route = location.pathname;
    const routeMatch = route.match(/\/(?:explore|discovery\/item)\/([a-f\d]{24})(?:\/|$)/i)
      || route.match(/\/user\/profile\/[a-f\d]{24}\/([a-f\d]{24})(?:\/|$)/i);
    const hasVisibleOverlay = Array.from(document.querySelectorAll('.note-detail-mask, .note-detail-container, .note-container, .note-scroller'))
      .some(element => element.getClientRects().length > 0);
    // 主页可能保留旧笔记缓存；仅在可见弹层存在时使用当前笔记 ID。
    const currentId = routeMatch?.[1] || (hasVisibleOverlay ? unwrap(noteState?.currentNoteId) : null);
    if (typeof currentId !== 'string' || !/^[a-f\d]{24}$/i.test(currentId)) {
      return { ok: false, message: '请先打开一篇笔记，等待内容加载后重试。' };
    }

    const map = unwrap(noteState?.noteDetailMap);
    const entry = unwrap(map instanceof Map ? map.get(currentId) : map?.[currentId]);
    const note = unwrap(entry?.note || entry);
    if (!note || typeof note !== 'object') {
      return { ok: false, message: '尚未读取到当前笔记，请等待页面加载完成后重试。' };
    }
    const stateId = unwrap(note.noteId || note.id);
    if (typeof stateId === 'string' && /^[a-f\d]{24}$/i.test(stateId) && stateId.toLowerCase() !== currentId.toLowerCase()) {
      return { ok: false, message: '笔记数据与当前页面不一致，请重新打开笔记后重试。' };
    }

    let titleValue = unwrap(note.title);
    if (typeof titleValue !== 'string' || !titleValue.trim()) titleValue = unwrap(note.displayTitle);
    // 状态中没有标题时读取当前笔记详情的标题，避免有标题却退回使用 ID。
    if (typeof titleValue !== 'string' || !titleValue.trim()) titleValue = document.querySelector('#detail-title')?.textContent;
    const hasTitle = typeof titleValue === 'string' && Boolean(titleValue.trim());
    const title = hasTitle ? titleValue.trim() : `笔记_${currentId}`;
    const user = unwrap(note.user);
    let authorValue = unwrap(user?.nickname) || unwrap(user?.nickName);
    if (typeof authorValue !== 'string' || !authorValue.trim()) {
      authorValue = document.querySelector('#noteContainer .author-wrapper .name, .note-container .author-wrapper .name, .author-wrapper .name')?.textContent;
    }
    const hasAuthor = typeof authorValue === 'string' && Boolean(authorValue.trim());
    const author = hasAuthor ? authorValue.trim() : '未知作者';
    // 网页数据可能采用驼峰或下划线命名，两种列表都按原顺序读取。
    const imageList = unwrap(note.imageList) ?? unwrap(note.image_list);
    const items = [];
    const warnings = [];
    if (!hasTitle) warnings.push('当前笔记没有可读取的标题，文件将使用笔记 ID 命名。');
    if (!hasAuthor) warnings.push('未能读取作者昵称，批量下载将使用“未知作者”目录。');
    let missingImages = 0;
    let missingLive = 0;
    let unknownFormats = 0;
    let pageOnlyImages = 0;

    if (Array.isArray(imageList)) {
      imageList.forEach((rawImage, position) => {
        const image = unwrap(rawImage);
        if (!image || typeof image !== 'object') return;
        const infoList = unwrap(image.infoList);
        const primary = Array.isArray(infoList) ? infoList.find(info => info?.imageScene === 'WB_DFT') : null;
        const candidates = [image.urlDefault, image.url_default, primary?.url, image.url, image.urlPre];
        const previewAddress = candidates.map(unwrap).map(mediaUrl).find(Boolean);
        const highAddress = highImageUrl(image, candidates);
        const imageAddress = highAddress || previewAddress;
        if (imageAddress) {
          const extension = highAddress ? 'jpeg' : imageExtension(imageAddress);
          if (!extension) unknownFormats += 1;
          if (!highAddress) pageOnlyImages += 1;
          items.push({ kind: 'image', index: position + 1, url: imageAddress, preview: previewAddress || '', extension, quality: highAddress ? 'high' : 'page' });
        } else {
          missingImages += 1;
        }
        // 同一张实况图片可能使用 EF4 流或下划线字段，保留原图片序号以匹配文件名。
        const live = videoUrl(image.livePhotoVideo) || videoUrl(image.liveUrl) || videoUrl(image.stream)
          || videoUrl(image.livePhoto) || videoUrl(image.live_photo) || videoUrl(image.media?.stream);
        if (live) {
          items.push({ kind: 'live', index: position + 1, url: live, extension: 'mp4', preview: previewAddress || '' });
        } else if (unwrap(image.livePhoto) || unwrap(image.live_photo) || image.livePhotoVideo || image.liveUrl) {
          missingLive += 1;
        }
      });
    }

    const noteVideo = unwrap(note.video);
    if (noteVideo) {
      const url = videoUrl(noteVideo);
      if (url) items.push({ kind: 'video', index: 1, url, extension: 'mp4' });
      else warnings.push('当前页面未提供可直接下载的视频 MP4 地址。');
    }
    if (missingImages) warnings.push(`${missingImages} 张图片没有可用地址。`);
    if (missingLive) warnings.push(`${missingLive} 个动图没有可直接下载的 MP4 地址。`);
    if (unknownFormats) warnings.push(`${unknownFormats} 张图片的格式无法从地址判断，下载后请确认文件类型。`);
    if (pageOnlyImages) warnings.push(`${pageOnlyImages} 张图片未识别到高清地址，将使用页面图片，可能不清晰。`);
    if (!items.length) {
      return { ok: false, message: warnings.join(' ') || '当前页面尚未提供可读取的图片或 MP4，请等待加载后重试。' };
    }
    return { ok: true, noteId: currentId, title, author, items, warnings };
  } catch {
    return { ok: false, message: '读取笔记失败，请确认页面已加载完成后重试。' };
  }
}
