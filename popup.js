import { extractCurrentNote } from './extract.js';
import { getDownloadDirectory } from './download-settings.js';

const elements = {
  message: document.getElementById('message'),
  content: document.getElementById('content'),
  title: document.getElementById('note-title'),
  count: document.getElementById('note-count'),
  warning: document.getElementById('warning'),
  grid: document.getElementById('media-grid'),
  refresh: document.getElementById('refresh'),
  all: document.getElementById('download-all'),
  settings: document.getElementById('settings'),
  directory: document.getElementById('download-directory'),
};
let currentNote = null;
let busy = false;

function showMessage(message, type = '') {
  elements.message.textContent = message;
  elements.message.className = `message ${type}`.trim();
  elements.message.hidden = !message;
}

function setBusy(value) {
  busy = value;
  elements.refresh.disabled = value;
  elements.all.disabled = value;
  for (const button of elements.grid.querySelectorAll('button')) button.disabled = value;
}

/**
 * 提交用户选择的媒体，并按实际保存方式显示完成位置或首个错误。
 * @param {object[]} items 当前笔记中选中的媒体；没有笔记或正在下载时忽略。
 * @param {'single'|'batch'} mode 用户选择的下载方式，两者共用默认下载路径。
 * @returns {Promise<void>} 后台完成后更新提示；失败时解除忙碌状态供重试。
 */
async function submit(items, mode) {
  if (!currentNote || busy) return;
  setBusy(true);
  showMessage('正在下载并保存，请稍候…');
  try {
    const result = await chrome.runtime.sendMessage({ type: 'download', title: currentNote.title, author: currentNote.author, noteId: currentNote.noteId, mode, items });
    if (!result) throw new Error('empty response');
    const count = `已保存 ${result.started}/${result.total} 个文件`;
    const location = result.directoryName ? `，保存在“${result.directoryName}”文件夹中。` : '，可在 Chrome 下载列表查看。';
    showMessage(result.error ? `${count}。${result.error}` : `${count}${location}`, result.error ? 'error' : 'success');
  } catch {
    showMessage('无法提交下载，请重新打开插件后重试。', 'error');
  } finally {
    setBusy(false);
  }
}

/**
 * 在弹窗中展示当前配置的目录名称；权限失效时引导用户从设置页恢复。
 * @returns {Promise<void>} 目录提示更新完成，读取异常不影响当前笔记展示。
 */
async function loadDownloadDirectory() {
  try {
    const directory = await getDownloadDirectory();
    const granted = directory ? await directory.queryPermission({ mode: 'readwrite' }) === 'granted' : true;
    elements.directory.textContent = directory
      ? `保存到：${directory.name}${granted ? '' : '（请在设置中重新授权）'}`
      : '保存到：Chrome 默认下载目录';
  } catch {
    elements.directory.textContent = '无法读取下载路径，请打开设置检查。';
  }
}

/**
 * 打开扩展的独立设置页，使用户在弹窗关闭后仍可选择并授权文件夹。
 * @returns {Promise<void>} 设置页打开；失败时在弹窗展示错误。
 */
async function openSettings() {
  try {
    await chrome.runtime.openOptionsPage();
  } catch {
    showMessage('无法打开设置，请在扩展管理页面点击“扩展程序选项”。', 'error');
  }
}

function addCard(items, label) {
  const card = document.createElement('article');
  card.className = 'card';
  const preview = document.createElement('div');
  preview.className = 'preview';
  const imageItem = items.find(item => item.kind === 'image');
  const previewUrl = imageItem ? imageItem.preview : items.find(item => item.preview)?.preview;
  if (previewUrl) {
    const image = document.createElement('img');
    image.src = previewUrl;
    image.alt = label;
    image.referrerPolicy = 'no-referrer';
    image.addEventListener('error', () => {
      image.remove();
      preview.prepend(document.createTextNode('预览不可用'));
    }, { once: true });
    preview.append(image);
  } else {
    preview.textContent = imageItem ? '预览不可用' : 'MP4 视频';
  }
  const badge = document.createElement('span');
  badge.className = 'preview-label';
  badge.textContent = label;
  preview.append(badge);
  card.append(preview);

  const actions = document.createElement('div');
  actions.className = 'card-actions';
  for (const item of items) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = item.kind === 'image' ? (item.quality === 'high' ? '下载高清图' : '下载图片') : item.kind === 'live' ? '下载动图' : '下载视频';
    button.addEventListener('click', () => submit([item], 'single'));
    actions.append(button);
  }
  card.append(actions);
  elements.grid.append(card);
}

function render(note) {
  currentNote = note;
  elements.content.hidden = false;
  elements.title.textContent = note.title;
  const counts = {
    image: note.items.filter(item => item.kind === 'image').length,
    live: note.items.filter(item => item.kind === 'live').length,
    video: note.items.filter(item => item.kind === 'video').length,
  };
  elements.count.textContent = `图片 ${counts.image} 张 · 动图 ${counts.live} 个 · 视频 ${counts.video} 个`;
  elements.all.textContent = `下载全部（${note.items.length}）`;
  elements.warning.textContent = note.warnings.join(' ');
  elements.warning.hidden = !note.warnings.length;
  elements.grid.replaceChildren();
  const imageIndexes = new Set(note.items.filter(item => item.kind !== 'video').map(item => item.index));
  for (const index of imageIndexes) {
    addCard(note.items.filter(item => item.kind !== 'video' && item.index === index), `第 ${index} 张`);
  }
  for (const video of note.items.filter(item => item.kind === 'video')) addCard([video], '视频');
}

async function readCurrentNote() {
  if (busy) return;
  currentNote = null;
  elements.content.hidden = true;
  setBusy(true);
  showMessage('正在读取当前笔记…');
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id || !tab.url) throw new Error('no active tab');
    const url = new URL(tab.url);
    if (url.hostname !== 'xiaohongshu.com' && !url.hostname.endsWith('.xiaohongshu.com')) {
      showMessage('请先在 Chrome 中打开一篇小红书笔记，再点击插件。');
      return;
    }
    const [injection] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, world: 'MAIN', func: extractCurrentNote });
    const result = injection?.result;
    if (!result?.ok) {
      showMessage(result?.message || '未读取到笔记，请等待页面加载后重试。');
      return;
    }
    render(result);
    showMessage('');
  } catch {
    showMessage('无法读取当前页面，请确认已打开小红书笔记后重新打开插件。', 'error');
  } finally {
    setBusy(false);
  }
}

elements.refresh.addEventListener('click', readCurrentNote);
elements.all.addEventListener('click', () => submit(currentNote?.items || [], 'batch'));
elements.settings.addEventListener('click', openSettings);
loadDownloadDirectory();
readCurrentNote();
