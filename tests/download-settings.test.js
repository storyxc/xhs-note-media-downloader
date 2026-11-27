import test from 'node:test';
import assert from 'node:assert/strict';
import { installIndexedDB } from './helpers/indexeddb.js';
import { getDownloadDirectory, setDownloadDirectory } from '../download-settings.js';

const database = installIndexedDB();
const directory = { kind: 'directory', name: '我的图片', queryPermission: async () => 'granted' };

test('首次使用时没有自定义下载目录', async () => {
  assert.equal(await getDownloadDirectory(), null);
});

test('保存目录后重新读取仍可取得授权句柄', async () => {
  await setDownloadDirectory(directory);
  assert.equal((await getDownloadDirectory()).name, '我的图片');
  assert.equal(await (await getDownloadDirectory()).queryPermission({ mode: 'readwrite' }), 'granted');
});

test('恢复默认后不再读取之前的目录', async () => {
  await setDownloadDirectory(null);
  assert.equal(await getDownloadDirectory(), null);
});

test('事务提交失败时保留原配置并报告失败', async () => {
  await setDownloadDirectory(directory);
  database.failCommit = true;
  try {
    await assert.rejects(setDownloadDirectory(null), /事务/);
  } finally {
    database.failCommit = false;
  }
  assert.equal((await getDownloadDirectory()).name, '我的图片');
});

test('存储不可用时报告读取失败，不假装已恢复默认', async () => {
  database.failOpen = true;
  try {
    await assert.rejects(getDownloadDirectory(), /数据库/);
  } finally {
    database.failOpen = false;
  }
});

test('非法目录不能覆盖已经保存的设置', async () => {
  await assert.rejects(setDownloadDirectory({ kind: 'file', name: '图片.jpeg' }));
  assert.equal((await getDownloadDirectory()).name, '我的图片');
});
