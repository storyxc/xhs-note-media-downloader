import { getDownloadDirectory, setDownloadDirectory } from './download-settings.js';

const elements = {
  type: document.getElementById('directory-type'),
  name: document.getElementById('directory-name'),
  hint: document.getElementById('directory-hint'),
  choose: document.getElementById('choose-directory'),
  authorize: document.getElementById('authorize-directory'),
  reset: document.getElementById('reset-directory'),
  browserSettings: document.getElementById('browser-download-settings'),
  status: document.getElementById('status'),
};
let directory = null;
let busy = false;
let loaded = false;

/**
 * 展示设置操作的结果，不把取消选择当作保存成功。
 * @param {string} message 提示内容；空字符串隐藏提示。
 * @param {string} type 提示样式，支持 success、error 或普通提示。
 * @returns {void}
 */
function showStatus(message, type = '') {
  elements.status.textContent = message;
  elements.status.className = `status ${type}`.trim();
  elements.status.hidden = !message;
}

/**
 * 锁定异步设置操作，避免同时选择、授权或重置相互覆盖。
 * @param {boolean} value 是否正在操作。
 * @returns {void}
 */
function setBusy(value) {
  busy = value;
  elements.choose.disabled = value || typeof window.showDirectoryPicker !== 'function';
  elements.authorize.disabled = value;
  elements.reset.disabled = value || (loaded && !directory);
}

/**
 * 展示当前目录名称与授权状态；浏览器未提供绝对路径时不伪造路径。
 * @param {boolean} granted 自定义目录是否已有读写授权；默认目录忽略此值。
 * @returns {void}
 */
function renderDirectory(granted = false) {
  elements.type.textContent = directory ? '自定义文件夹' : '浏览器默认位置';
  elements.name.textContent = directory?.name || 'Chrome 默认下载目录';
  elements.hint.textContent = directory
    ? granted ? '已获得读写授权。文件将直接保存到这个文件夹。' : '需要重新授权后才能保存文件，也可以更换文件夹。'
    : '使用 Chrome 设置中的下载位置，无需额外授权。保存到 Downloads 根目录可使用此方式。';
  elements.choose.textContent = directory ? '更换自定义文件夹' : '选择自定义文件夹';
  elements.authorize.hidden = !directory || granted;
}

/**
 * 读取持久化目录并检查权限；失败时保留恢复默认入口供用户修复配置。
 * @returns {Promise<void>} 页面初始化完成，读取失败以提示展示。
 */
async function loadSettings() {
  setBusy(true);
  try {
    directory = await getDownloadDirectory();
    loaded = true;
    const granted = directory ? await directory.queryPermission({ mode: 'readwrite' }) === 'granted' : false;
    renderDirectory(granted);
    if (typeof window.showDirectoryPicker !== 'function') {
      showStatus('当前浏览器不支持选择文件夹，请使用桌面版 Chrome。', 'error');
    }
  } catch {
    elements.name.textContent = '下载路径暂时不可用';
    showStatus('无法读取下载目录，请重新选择文件夹，或点击“使用 Chrome 下载目录”。', 'error');
  } finally {
    setBusy(false);
  }
}

/**
 * 由用户点击打开系统选择器并保存授权目录，取消或存储失败时保留原配置。
 * @returns {Promise<void>} 操作结束；结果通过页面提示展示。
 */
async function chooseDirectory() {
  if (busy) return;
  setBusy(true);
  try {
    // 在点击事件中直接打开选择器，避免异步读取设置消耗用户激活状态。
    const selected = await window.showDirectoryPicker({ id: 'xhs-download-directory', mode: 'readwrite', startIn: 'downloads' });
    if (await selected.queryPermission({ mode: 'readwrite' }) !== 'granted') {
      throw new Error('未获得文件夹的读写授权，请重新选择并允许访问。');
    }
    await setDownloadDirectory(selected);
    directory = selected;
    loaded = true;
    renderDirectory(true);
    showStatus(`已保存。之后下载的文件将保存在“${directory.name}”中。`, 'success');
  } catch (error) {
    if (error.name === 'AbortError') {
      // 被 Chrome 拦截的目录不会返回句柄，不能区分限制后取消与普通取消，也不能自动改写原设置。
      showStatus('已取消选择，下载路径未改变。保存到 Downloads 根目录时，请使用 Chrome 下载目录。');
    } else {
      showStatus('无法保存下载路径，请重新选择文件夹并允许读写访问。', 'error');
    }
  } finally {
    setBusy(false);
  }
}

/**
 * 在用户点击时重新请求已保存目录的读写权限，拒绝授权时保留目录设置。
 * @returns {Promise<void>} 授权状态及失败提示更新完成。
 */
async function authorizeDirectory() {
  if (busy || !directory) return;
  setBusy(true);
  try {
    const granted = await directory.requestPermission({ mode: 'readwrite' }) === 'granted';
    renderDirectory(granted);
    showStatus(granted ? '授权已恢复，可以继续下载。' : '未获得读写授权，请允许访问或更换文件夹。', granted ? 'success' : 'error');
  } catch {
    showStatus('无法授权该文件夹，请重新选择。', 'error');
  } finally {
    setBusy(false);
  }
}

/**
 * 清除自定义目录，提交成功后让后续任务使用浏览器默认下载位置。
 * @returns {Promise<void>} 成功更新页面；失败时保留当前目录并提示重试。
 */
async function resetDirectory() {
  if (busy) return;
  setBusy(true);
  try {
    await setDownloadDirectory(null);
    directory = null;
    loaded = true;
    renderDirectory();
    showStatus('已改用 Chrome 下载目录，文件将保存到浏览器设置的下载位置。', 'success');
  } catch {
    showStatus('切换到 Chrome 下载目录失败，请稍后重试。', 'error');
  } finally {
    setBusy(false);
  }
}

/**
 * 打开浏览器的下载设置，让用户确认或调整 Chrome 下载目录的实际位置。
 * @returns {Promise<void>} 新标签页打开完成；失败时提示手动打开，不自动修改浏览器设置。
 */
async function openBrowserDownloadSettings() {
  try {
    await chrome.tabs.create({ url: 'chrome://settings/downloads' });
  } catch {
    showStatus('无法打开 Chrome 下载设置，请在地址栏输入 chrome://settings/downloads 查看下载位置。', 'error');
  }
}

elements.choose.addEventListener('click', chooseDirectory);
elements.authorize.addEventListener('click', authorizeDirectory);
elements.reset.addEventListener('click', resetDirectory);
elements.browserSettings.addEventListener('click', openBrowserDownloadSettings);
loadSettings();
