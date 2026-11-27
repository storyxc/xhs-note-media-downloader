import test from 'node:test';
import assert from 'node:assert/strict';
import { filenameFor, startDownloads } from '../download.js';

test('文件名使用清理后的笔记标题和原图序号', () => {
  assert.equal(filenameFor('好天气 / 你好', { kind: 'image', index: 2, extension: 'jpg' }), '好天气 _ 你好_002.jpg');
  assert.equal(filenameFor('好天气', { kind: 'live', index: 2, extension: 'mp4' }), '好天气_002.mp4');
});

test('高清 JPEG 图片使用标题和三位序号作为文件名', () => {
  assert.equal(filenameFor('好心情🌅', { kind: 'image', index: 1, extension: 'jpeg' }), '好心情🌅_001.jpeg');
});

test('下载时保留媒体原地址与标题文件名', async () => {
  const calls = [];
  const item = { kind: 'image', index: 1, extension: 'jpeg', url: 'https://ci.xiaohongshu.com/a?imageView2/format/jpeg' };
  const result = await startDownloads('好心情🌅', [item], async options => calls.push(options));
  assert.equal(result.started, 1);
  assert.equal(calls[0].url, item.url);
  assert.equal(calls[0].filename, '好心情🌅_001.jpeg');
});

test('批量下载逐项交给 Chrome，不生成压缩包且不覆盖已有文件', async () => {
  const calls = [];
  const items = [
    { kind: 'image', index: 1, extension: 'jpg', url: 'https://ci.xiaohongshu.com/a.jpg' },
    { kind: 'live', index: 1, extension: 'mp4', url: 'https://sns.xhscdn.com/a.mp4' },
  ];
  const result = await startDownloads('一篇笔记', items, async options => {
    calls.push(options);
    return calls.length;
  });
  assert.equal(result.started, 2);
  assert.deepEqual(calls.map(call => call.filename), ['一篇笔记_001.jpg', '一篇笔记_001.mp4']);
  assert.ok(calls.every(call => call.conflictAction === 'uniquify' && call.saveAs === false));
});

test('单个下载只提交所选文件', async () => {
  const calls = [];
  const item = { kind: 'image', index: 3, extension: 'png', url: 'https://ci.xiaohongshu.com/c.png' };
  const result = await startDownloads('笔记', [item], async options => calls.push(options));
  assert.equal(result.started, 1);
  assert.deepEqual(calls.map(call => call.filename), ['笔记_003.png']);
});

test('批量下载的图片和动图都直接提交到下载目录根目录', async () => {
  const calls = [];
  const items = [
    { kind: 'image', index: 1, extension: 'jpeg', url: 'https://ci.xiaohongshu.com/a.jpeg' },
    { kind: 'live', index: 1, extension: 'mp4', url: 'https://sns.xhscdn.com/a.mp4' },
  ];
  const result = await startDownloads('ootd', items, async options => calls.push(options), { mode: 'batch', author: '小邵' });
  assert.equal(result.started, 2);
  assert.deepEqual(calls.map(call => call.filename), ['ootd_001.jpeg', 'ootd_001.mp4']);
  assert.ok(calls.every(call => call.relativePath === undefined));
});

test('批量下载只提交标题文件名', async () => {
  const calls = [];
  const item = { kind: 'image', index: 1, extension: 'jpeg', url: 'https://ci.xiaohongshu.com/a?imageView2/format/jpeg' };
  const result = await startDownloads('ootd', [item], async options => calls.push(options), { mode: 'batch', author: '小邵' });
  assert.equal(result.started, 1);
  assert.equal(calls[0].filename, 'ootd_001.jpeg');
  assert.equal(calls[0].relativePath, undefined);
});

test('标题中的斜杠不会改变保存层级', async () => {
  const calls = [];
  const item = { kind: 'image', index: 1, extension: 'jpeg', url: 'https://ci.xiaohongshu.com/a' };
  await startDownloads('穿搭/秋天', [item], async options => calls.push(options), { mode: 'batch', author: '小邵:日常' });
  assert.equal(calls[0].filename, '穿搭_秋天_001.jpeg');
  assert.equal(calls[0].relativePath, undefined);
});

test('同名笔记直接保存时交由 Chrome 区分同名文件', async () => {
  const calls = [];
  const item = { kind: 'image', index: 1, extension: 'jpeg', url: 'https://ci.xiaohongshu.com/a' };
  await startDownloads('ootd', [item], async options => calls.push(options), {
    mode: 'batch', author: '小邵', folderTitle: 'ootd_6ac0ae3a000000001203c6da',
  });
  assert.equal(calls[0].filename, 'ootd_001.jpeg');
  assert.equal(calls[0].relativePath, undefined);
  assert.equal(calls[0].conflictAction, 'uniquify');
});

test('遇到非法地址或下载提交失败时停止后续提交', async () => {
  const calls = [];
  const items = [
    { kind: 'image', index: 1, extension: 'jpg', url: 'https://ci.xiaohongshu.com/a.jpg' },
    { kind: 'image', index: 2, extension: 'jpg', url: 'https://evil.test/a.jpg' },
    { kind: 'image', index: 3, extension: 'jpg', url: 'https://ci.xiaohongshu.com/c.jpg' },
  ];
  const result = await startDownloads('笔记', items, async options => calls.push(options));
  assert.equal(result.started, 1);
  assert.equal(result.total, 3);
  assert.ok(result.error);
  assert.equal(calls.length, 1);
});

test('文件已保存但位置不符时，提示实际状态并停止后续下载', async () => {
  const items = [
    { kind: 'image', index: 1, extension: 'jpeg', url: 'https://ci.xiaohongshu.com/a.jpeg' },
    { kind: 'image', index: 2, extension: 'jpeg', url: 'https://ci.xiaohongshu.com/b.jpeg' },
  ];
  let calls = 0;
  const result = await startDownloads('笔记', items, async () => {
    calls += 1;
    const error = new Error('位置不符');
    error.code = 'LOCATION_OVERRIDDEN';
    throw error;
  });
  assert.equal(calls, 1);
  assert.equal(result.started, 1);
  assert.match(result.error, /文件已保存/);
  assert.match(result.error, /下载列表/);
});

test('自定义目录权限失效时提示设置页重新授权并停止后续文件', async () => {
  const items = [
    { kind: 'image', index: 1, extension: 'jpeg', url: 'https://ci.xiaohongshu.com/a.jpeg' },
    { kind: 'image', index: 2, extension: 'jpeg', url: 'https://ci.xiaohongshu.com/b.jpeg' },
  ];
  let calls = 0;
  const result = await startDownloads('笔记', items, async () => {
    calls += 1;
    throw Object.assign(new Error('权限失效'), { code: 'DIRECTORY_PERMISSION_REQUIRED' });
  });
  assert.equal(calls, 1);
  assert.equal(result.started, 0);
  assert.match(result.error, /设置.*授权/);
});

test('自定义目录写入失败时明确提示文件夹和磁盘空间', async () => {
  const result = await startDownloads('笔记', [
    { kind: 'image', index: 1, extension: 'jpeg', url: 'https://ci.xiaohongshu.com/a.jpeg' },
  ], async () => {
    throw Object.assign(new Error('磁盘已满'), { code: 'DIRECTORY_WRITE_FAILED' });
  });
  assert.equal(result.started, 0);
  assert.match(result.error, /文件夹.*空间/);
});
