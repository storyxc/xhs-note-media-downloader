import test from 'node:test';
import assert from 'node:assert/strict';

let listener;
let filenameListener;
let createdListener;
let changedListener;
let downloadedPath = 'C:\\Downloads\\笔记_001.jpeg';
let rejectDownload = false;
const requests = [];
const storageData = {};
const sessionData = {};
globalThis.chrome = {
  runtime: {
    id: 'test-extension',
    getURL: path => `chrome-extension://test-extension/${path}`,
    onMessage: { addListener: callback => { listener = callback; } },
    getContexts: async () => [{ documentUrl: 'chrome-extension://test-extension/offscreen.html' }],
    sendMessage: async message => {
      requests.push(message);
      if (message.type === 'download') return { started: message.items.length, total: message.items.length };
      return { ok: true };
    },
  },
  downloads: {
    onDeterminingFilename: {
      addListener: callback => { filenameListener = callback; },
      removeListener: callback => { if (filenameListener === callback) filenameListener = undefined; },
    },
    onCreated: { addListener: callback => { createdListener = callback; } },
    onChanged: { addListener: callback => { changedListener = callback; } },
    download: async options => {
      requests.push(options);
      if (rejectDownload) throw new Error('模拟启动失败');
      return 20;
    },
    search: async () => [{ filename: downloadedPath }],
  },
  offscreen: { createDocument: async () => {} },
  storage: {
    local: {
      async get(key) { return { [key]: structuredClone(storageData[key]) }; },
      async set(values) { Object.assign(storageData, structuredClone(values)); },
    },
    session: {
      async get(key) { return { [key]: structuredClone(sessionData[key]) }; },
      async set(values) { Object.assign(sessionData, structuredClone(values)); },
    },
  },
};

await import('../background.js');

test('插件弹窗发出的单项下载请求由后台处理', async () => {
  requests.length = 0;
  const response = await new Promise(resolve => {
    const keepAlive = listener({ type: 'download', title: '笔记', items: [
      { kind: 'image', index: 1, extension: 'jpg', url: 'https://ci.xiaohongshu.com/a.jpg' },
    ] }, { id: 'test-extension', url: 'chrome-extension://test-extension/popup.html' }, resolve);
    assert.equal(keepAlive, true);
  });
  assert.equal(response.started, 1);
  assert.equal(requests[0].title, '笔记');
  assert.equal(requests[0].items[0].url, 'https://ci.xiaohongshu.com/a.jpg');
  assert.equal(requests[0].target, 'offscreen');
});

test('不是本插件弹窗的消息不能触发下载', () => {
  requests.length = 0;
  const result = listener({ type: 'download', items: [] }, { id: 'other', url: 'https://evil.test/' }, () => {});
  assert.equal(result, false);
  assert.equal(requests.length, 0);
});

test('不注册全局文件命名监听，避免改动其他扩展的下载', () => {
  assert.equal(filenameListener, undefined);
});

test('跟踪本插件的 Blob 下载并在完成后确认标题文件名', async () => {
  assert.equal(typeof createdListener, 'function');
  assert.equal(typeof changedListener, 'function');
  const url = 'blob:chrome-extension://test-extension/mock-uuid';
  const sender = { id: 'test-extension', url: 'chrome-extension://test-extension/offscreen.html' };
  let registered;
  listener({ type: 'blob-register', url, filename: '笔记_001.jpeg' }, sender, result => { registered = result; });
  assert.deepEqual(registered, { ok: true });
  const result = new Promise(resolve => listener({ type: 'blob-wait', url }, sender, resolve));
  createdListener({ id: 17, url });
  changedListener({ id: 17, state: { current: 'complete' } });
  assert.deepEqual(await result, { ok: true });
});

test('其他扩展修改最终文件名时返回明确错误', async () => {
  downloadedPath = 'C:\\Downloads\\image-id.jpeg';
  const url = 'blob:chrome-extension://test-extension/name-conflict';
  const sender = { id: 'test-extension', url: 'chrome-extension://test-extension/offscreen.html' };
  listener({ type: 'blob-register', url, filename: '笔记_001.jpeg' }, sender, () => {});
  const result = new Promise(resolve => listener({ type: 'blob-wait', url }, sender, resolve));
  createdListener({ id: 18, url });
  changedListener({ id: 18, state: { current: 'complete' } });
  assert.deepEqual(await result, { ok: false, code: 'NAME_OVERRIDDEN' });
  downloadedPath = 'C:\\Downloads\\笔记_001.jpeg';
});

test('已有文件时允许 Chrome 添加数字后缀', async () => {
  downloadedPath = 'C:\\Downloads\\笔记_001 (1).jpeg';
  const url = 'blob:chrome-extension://test-extension/duplicate';
  const sender = { id: 'test-extension', url: 'chrome-extension://test-extension/offscreen.html' };
  listener({ type: 'blob-register', url, filename: '笔记_001.jpeg' }, sender, () => {});
  const result = new Promise(resolve => listener({ type: 'blob-wait', url }, sender, resolve));
  createdListener({ id: 19, url });
  changedListener({ id: 19, state: { current: 'complete' } });
  assert.deepEqual(await result, { ok: true });
  downloadedPath = 'C:\\Downloads\\笔记_001.jpeg';
});

test('即使收到旧版目录参数，也只建议下载根目录中的文件名', async () => {
  requests.length = 0;
  downloadedPath = 'C:\\Users\\story\\Desktop\\ootd_001.jpeg';
  const url = 'blob:chrome-extension://test-extension/batch-image';
  const sender = { id: 'test-extension', url: 'chrome-extension://test-extension/offscreen.html' };
  let registered;
  listener({ type: 'blob-register', url, filename: 'ootd_001.jpeg', relativePath: '小邵/ootd/ootd_001.jpeg' }, sender, value => { registered = value; });
  assert.deepEqual(registered, { ok: true });
  const started = new Promise(resolve => listener({ type: 'blob-start', url }, sender, resolve));
  assert.equal(typeof filenameListener, 'function');
  let suggestion;
  filenameListener({ url, byExtensionId: 'test-extension' }, value => { suggestion = value; });
  assert.deepEqual(suggestion, { filename: 'ootd_001.jpeg', conflictAction: 'uniquify' });
  assert.equal(filenameListener, undefined);
  assert.deepEqual(await started, { ok: true });
  const completed = new Promise(resolve => listener({ type: 'blob-wait', url }, sender, resolve));
  createdListener({ id: 20, url });
  changedListener({ id: 20, state: { current: 'complete' } });
  assert.deepEqual(await completed, { ok: true });
  downloadedPath = 'C:\\Downloads\\笔记_001.jpeg';
});

test('单张下载始终建议下载根目录下的标题文件名', async () => {
  requests.length = 0;
  sessionData.xhsDownloadRoot = 'C:/Users/story/Desktop';
  const url = 'blob:chrome-extension://test-extension/single-image';
  const sender = { id: 'test-extension', url: 'chrome-extension://test-extension/offscreen.html' };
  listener({ type: 'blob-register', url, filename: 'ootd_001.jpeg' }, sender, () => {});
  const started = new Promise(resolve => listener({ type: 'blob-start', url }, sender, resolve));
  assert.equal(typeof filenameListener, 'function');
  let suggestion;
  filenameListener({ url, byExtensionId: 'test-extension' }, value => { suggestion = value; });
  assert.deepEqual(suggestion, { filename: 'ootd_001.jpeg', conflictAction: 'uniquify' });
  assert.equal(filenameListener, undefined);
  assert.deepEqual(await started, { ok: true });
  const completed = new Promise(resolve => listener({ type: 'blob-wait', url }, sender, resolve));
  downloadedPath = 'C:\\Users\\story\\Desktop\\ootd_001.jpeg';
  createdListener({ id: 21, url });
  changedListener({ id: 21, state: { current: 'complete' } });
  assert.deepEqual(await completed, { ok: true });
  downloadedPath = 'C:\\Downloads\\笔记_001.jpeg';
});

test('批量下载后单张误入旧目录时明确报告位置被修改', async () => {
  const sender = { id: 'test-extension', url: 'chrome-extension://test-extension/offscreen.html' };
  const url = 'blob:chrome-extension://test-extension/wrong-single-location';
  sessionData.xhsDownloadRoot = 'C:/Users/story/Desktop';
  listener({ type: 'blob-register', url, filename: '另外一篇_001.jpeg' }, sender, () => {});
  const completed = new Promise(resolve => listener({ type: 'blob-wait', url }, sender, resolve));
  downloadedPath = 'C:\\Users\\story\\Desktop\\小邵\\ootd\\另外一篇_001.jpeg';
  createdListener({ id: 22, url });
  changedListener({ id: 22, state: { current: 'complete' } });
  assert.deepEqual(await completed, { ok: false, code: 'LOCATION_OVERRIDDEN' });
  downloadedPath = 'C:\\Downloads\\笔记_001.jpeg';
  delete sessionData.xhsDownloadRoot;
});

test('单张的文件名和位置同时被改写时优先提示保存位置异常', async () => {
  const sender = { id: 'test-extension', url: 'chrome-extension://test-extension/offscreen.html' };
  const url = 'blob:chrome-extension://test-extension/wrong-name-and-location';
  sessionData.xhsDownloadRoot = 'C:/Users/story/Desktop';
  listener({ type: 'blob-register', url, filename: '另外一篇_001.jpeg' }, sender, () => {});
  const completed = new Promise(resolve => listener({ type: 'blob-wait', url }, sender, resolve));
  downloadedPath = 'C:\\Users\\story\\Desktop\\小邵\\ootd\\image-id.jpeg';
  createdListener({ id: 23, url });
  changedListener({ id: 23, state: { current: 'complete' } });
  assert.deepEqual(await completed, { ok: false, code: 'LOCATION_OVERRIDDEN' });
  downloadedPath = 'C:\\Downloads\\笔记_001.jpeg';
  delete sessionData.xhsDownloadRoot;
});

test('批量下载启动失败时移除临时命名监听', async () => {
  const url = 'blob:chrome-extension://test-extension/failed-batch';
  const sender = { id: 'test-extension', url: 'chrome-extension://test-extension/offscreen.html' };
  listener({ type: 'blob-register', url, filename: 'ootd_001.jpeg', relativePath: '小邵/ootd/ootd_001.jpeg' }, sender, () => {});
  rejectDownload = true;
  const result = await new Promise(resolve => listener({ type: 'blob-start', url }, sender, resolve));
  rejectDownload = false;
  assert.deepEqual(result, { ok: false, code: 'DOWNLOAD_FAILED' });
  assert.equal(filenameListener, undefined);
});

test('文件名不允许包含路径穿越', () => {
  const sender = { id: 'test-extension', url: 'chrome-extension://test-extension/offscreen.html' };
  let result;
  listener({ type: 'blob-register', url: 'blob:chrome-extension://test-extension/invalid', filename: '../ootd_001.jpeg' }, sender, value => { result = value; });
  assert.deepEqual(result, { ok: false });
});

test('并发批量下载完整交给离屏页面处理，不添加作者或笔记目录', async () => {
  requests.length = 0;
  delete storageData.xhsNoteFolders;
  const sender = { id: 'test-extension', url: 'chrome-extension://test-extension/popup.html' };
  const item = { kind: 'image', index: 1, extension: 'jpeg', url: 'https://ci.xiaohongshu.com/a' };
  const submit = noteId => new Promise(resolve => listener({ type: 'download', mode: 'batch', title: 'ootd', author: '小邵', noteId, items: [item] }, sender, resolve));
  const secondId = '6ac0ae3a000000001203c6da';
  const outcomes = await Promise.all([submit('6ac0ae3a000000001203c6d9'), submit(secondId)]);
  assert.ok(outcomes.every(result => result.started === 1));
  assert.deepEqual(requests.map(message => message.title), ['ootd', 'ootd']);
  assert.ok(requests.every(message => message.items[0].url === item.url));
  assert.ok(requests.every(message => message.relativePath === undefined));
  assert.equal(storageData.xhsNoteFolders, undefined);
});
