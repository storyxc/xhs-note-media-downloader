import test from 'node:test';
import assert from 'node:assert/strict';

let listener;
const messages = [];
const clicked = [];
let requestedUrl;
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
globalThis.document = {
  body: { append: () => {} },
  createElement: () => ({ click() { clicked.push(this.download); }, remove() {} }),
};
URL.createObjectURL = () => 'blob:chrome-extension://test-extension/mock';
URL.revokeObjectURL = () => {};

await import('../offscreen.js');

test('单张图片通过后台获取后按标题文件名单独保存', async () => {
  assert.equal(typeof listener, 'function');
  messages.length = 0;
  clicked.length = 0;
  const message = { target: 'offscreen', type: 'save-media', url: 'https://ci.xiaohongshu.com/a?imageView2/format/jpeg', filename: '好心情_001.jpeg' };
  const sender = { id: 'test-extension', url: 'chrome-extension://test-extension/background.js' };
  const result = await new Promise(resolve => listener(message, sender, resolve));
  assert.deepEqual(result, { ok: true });
  assert.equal(requestedUrl, message.url);
  assert.deepEqual(clicked, []);
  assert.deepEqual(messages.map(item => item.type), ['blob-register', 'blob-start', 'blob-wait']);
  assert.equal(messages[0].relativePath, undefined);
});

test('离屏页面忽略旧版目录参数，始终只提交文件名', async () => {
  messages.length = 0;
  clicked.length = 0;
  const message = { target: 'offscreen', type: 'save-media', url: 'https://ci.xiaohongshu.com/a', filename: 'ootd_001.jpeg', relativePath: '小邵/ootd/ootd_001.jpeg' };
  const sender = { id: 'test-extension', url: 'chrome-extension://test-extension/background.js' };
  const result = await new Promise(resolve => listener(message, sender, resolve));
  assert.deepEqual(result, { ok: true });
  assert.deepEqual(clicked, []);
  assert.deepEqual(messages.map(item => item.type), ['blob-register', 'blob-start', 'blob-wait']);
  assert.equal(messages[0].filename, 'ootd_001.jpeg');
  assert.equal(messages[0].relativePath, undefined);
});

test('不信任域名的资源不会被获取或保存', async () => {
  assert.equal(typeof listener, 'function');
  clicked.length = 0;
  const sender = { id: 'test-extension', url: 'chrome-extension://test-extension/background.js' };
  const result = await new Promise(resolve => listener({ target: 'offscreen', type: 'save-media', url: 'https://evil.test/a.jpg', filename: 'a.jpg' }, sender, resolve));
  assert.equal(result.ok, false);
  assert.deepEqual(clicked, []);
});

test('媒体服务器返回网页错误时不保存伪图片', async () => {
  clicked.length = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, headers: new Headers({ 'Content-Type': 'text/html' }), blob: async () => new Blob(['error']) });
  const sender = { id: 'test-extension', url: 'chrome-extension://test-extension/background.js' };
  const result = await new Promise(resolve => listener({ target: 'offscreen', type: 'save-media', url: 'https://ci.xiaohongshu.com/a', filename: 'a.jpeg' }, sender, resolve));
  assert.equal(result.ok, false);
  assert.deepEqual(clicked, []);
  globalThis.fetch = originalFetch;
});
