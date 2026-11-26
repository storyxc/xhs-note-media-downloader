import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveBatchFolder } from '../directory.js';

function fakeStorage() {
  const contents = {};
  return {
    async get(key) { return { [key]: contents[key] }; },
    async set(values) { Object.assign(contents, structuredClone(values)); },
  };
}

test('首次保存和重复保存同一笔记时使用作者与原始标题目录', async () => {
  const storage = fakeStorage();
  const noteId = '6ac0ae3a000000001203c6d9';
  assert.deepEqual(await resolveBatchFolder('ootd', '小邵', noteId, storage), { authorFolder: '小邵', titleFolder: 'ootd' });
  assert.deepEqual(await resolveBatchFolder('ootd', '小邵', noteId, storage), { authorFolder: '小邵', titleFolder: 'ootd' });
});

test('同一作者的同名不同笔记使用独立目录', async () => {
  const storage = fakeStorage();
  await resolveBatchFolder('ootd', '小邵', '6ac0ae3a000000001203c6d9', storage);
  const nextId = '6ac0ae3a000000001203c6da';
  const result = await resolveBatchFolder('ootd', '小邵', nextId, storage);
  assert.deepEqual(result, { authorFolder: '小邵', titleFolder: `ootd_${nextId}` });
  assert.deepEqual(await resolveBatchFolder('ootd', '小邵', nextId, storage), result);
});

test('作者和标题经过清理后比较，避免 Windows 大小写或路径字符冲突', async () => {
  const storage = fakeStorage();
  await resolveBatchFolder('OOTD/春', '小邵:日常', '6ac0ae3a000000001203c6d9', storage);
  const result = await resolveBatchFolder('ootd_春', '小邵_日常', '6ac0ae3a000000001203c6da', storage);
  assert.equal(result.authorFolder, '小邵_日常');
  assert.equal(result.titleFolder, 'ootd_春_6ac0ae3a000000001203c6da');
});
