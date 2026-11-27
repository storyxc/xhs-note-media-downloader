import test from 'node:test';
import assert from 'node:assert/strict';
import { installIndexedDB } from './helpers/indexeddb.js';
import { setDownloadDirectory } from '../download-settings.js';

let listener;
let requestedUrl;
const messages = [];
const database = installIndexedDB();
globalThis.chrome = {
  runtime: {
    id: 'test-extension',
    getURL: path => `chrome-extension://test-extension/${path}`,
    onMessage: { addListener: callback => { listener = callback; } },
    sendMessage: async message => {
      messages.push(message);
      return { ok: true };
    },
  },
};
globalThis.fetch = async url => {
  requestedUrl = url;
  return { ok: true, headers: new Headers({ 'Content-Type': 'image/jpeg' }), blob: async () => new Blob(['image']) };
};
URL.createObjectURL = () => 'blob:chrome-extension://test-extension/mock';
URL.revokeObjectURL = () => {};

await import('../offscreen.js');

const sender = { id: 'test-extension', url: 'chrome-extension://test-extension/background.js' };
const image = { kind: 'image', index: 1, extension: 'jpeg', url: 'https://ci.xiaohongshu.com/a?imageView2/format/jpeg' };
const submit = (items = [image]) => new Promise(resolve => listener({ target: 'offscreen', type: 'download', title: '好心情', items }, sender, resolve));

test('默认模式仍通过 Chrome 按标题文件名单独保存', async () => {
  messages.length = 0;
  const result = await submit();
  assert.deepEqual(result, { started: 1, total: 1, directoryName: '' });
  assert.equal(requestedUrl, image.url);
  assert.deepEqual(messages.map(item => item.type), ['blob-register', 'blob-start', 'blob-wait']);
  assert.equal(messages[0].filename, '好心情_001.jpeg');
  assert.equal(messages[0].relativePath, undefined);
});

test('自定义文件夹直接保存媒体，不再提交 Chrome 下载任务', async () => {
  messages.length = 0;
  const saved = [];
  await setDownloadDirectory({
    kind: 'directory',
    name: '旅行照片',
    queryPermission: async () => 'granted',
    async getFileHandle(name, options = {}) {
      if (!options.create) throw new DOMException('不存在', 'NotFoundError');
      return {
        createWritable: async () => ({
          write: async blob => saved.push({ name, content: await blob.text() }),
          close: async () => {},
        }),
      };
    },
  });
  const result = await submit();
  assert.deepEqual(result, { started: 1, total: 1, directoryName: '旅行照片' });
  assert.deepEqual(saved, [{ name: '好心情_001.jpeg', content: 'image' }]);
  assert.deepEqual(messages, []);
  await setDownloadDirectory(null);
});

test('权限失效时不请求媒体，也不退回 Chrome 目录', async () => {
  messages.length = 0;
  requestedUrl = undefined;
  await setDownloadDirectory({ kind: 'directory', name: '旅行照片', queryPermission: async () => 'prompt' });
  const result = await submit();
  assert.equal(result.started, 0);
  assert.match(result.error, /设置.*授权/);
  assert.equal(requestedUrl, undefined);
  assert.deepEqual(messages, []);
  await setDownloadDirectory(null);
});

test('批量下载开始后更改设置，当前批次仍全部使用原文件夹', async () => {
  const names = [];
  await setDownloadDirectory({
    kind: 'directory',
    name: '原文件夹',
    queryPermission: async () => 'granted',
    async getFileHandle(name, options = {}) {
      if (!options.create) throw new DOMException('不存在', 'NotFoundError');
      return {
        createWritable: async () => ({
          write: async () => names.push(name),
          close: async () => setDownloadDirectory(null),
        }),
      };
    },
  });
  const result = await submit([image, { ...image, index: 2 }]);
  assert.equal(result.started, 2);
  assert.equal(result.directoryName, '原文件夹');
  assert.deepEqual(names, ['好心情_001.jpeg', '好心情_002.jpeg']);
});

test('配置读取失败时停止下载，不默默改用浏览器默认目录', async () => {
  requestedUrl = undefined;
  database.failOpen = true;
  try {
    const result = await submit();
    assert.equal(result.started, 0);
    assert.match(result.error, /设置/);
    assert.equal(requestedUrl, undefined);
  } finally {
    database.failOpen = false;
  }
});

test('不信任域名的资源不会被获取或保存', async () => {
  requestedUrl = undefined;
  const result = await submit([{ ...image, url: 'https://evil.test/a.jpg' }]);
  assert.equal(result.started, 0);
  assert.equal(requestedUrl, undefined);
});

test('媒体服务器返回网页错误时不保存伪图片', async () => {
  messages.length = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, headers: new Headers({ 'Content-Type': 'text/html' }), blob: async () => new Blob(['error']) });
  try {
    const result = await submit();
    assert.equal(result.started, 0);
    assert.deepEqual(messages, []);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('设置页和外部页面不能直接命令离屏页面写文件', () => {
  const message = { target: 'offscreen', type: 'download', title: '笔记', items: [image] };
  assert.equal(listener(message, { ...sender, url: 'chrome-extension://test-extension/options.html' }, () => {}), false);
  assert.equal(listener(message, { id: 'other', url: 'https://evil.test/' }, () => {}), false);
});
