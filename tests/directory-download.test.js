import test from 'node:test';
import assert from 'node:assert/strict';
import { saveBlobToDirectory } from '../directory-download.js';

function createDirectory(entries = new Map(), permission = 'granted', failure = '') {
  return {
    kind: 'directory',
    name: '我的图片',
    queryPermission: async () => permission,
    async getFileHandle(name, options = {}) {
      const entry = entries.get(name);
      if (entry?.kind === 'directory') throw new DOMException('同名文件夹', 'TypeMismatchError');
      if (!entry && !options.create) throw new DOMException('文件不存在', 'NotFoundError');
      if (!entry) entries.set(name, { kind: 'file', content: '' });
      return {
        async createWritable() {
          let pending;
          return {
            async write(blob) {
              if (failure === 'write') throw new Error('磁盘已满');
              pending = await blob.text();
            },
            async close() {
              if (failure === 'close') throw new Error('提交失败');
              entries.set(name, { kind: 'file', content: pending });
            },
            async abort() {},
          };
        },
      };
    },
  };
}

test('文件直接写入所选文件夹并返回实际文件名', async () => {
  const entries = new Map();
  const filename = await saveBlobToDirectory(createDirectory(entries), '笔记_001.jpeg', new Blob(['新图片']));
  assert.equal(filename, '笔记_001.jpeg');
  assert.equal(entries.get('笔记_001.jpeg').content, '新图片');
});

test('已有同名文件及数字后缀时继续避让，保留原内容', async () => {
  const entries = new Map([
    ['笔记_001.jpeg', { kind: 'file', content: '原图片' }],
    ['笔记_001 (1).jpeg', { kind: 'file', content: '第二张' }],
  ]);
  const filename = await saveBlobToDirectory(createDirectory(entries), '笔记_001.jpeg', new Blob(['第三张']));
  assert.equal(filename, '笔记_001 (2).jpeg');
  assert.equal(entries.get('笔记_001.jpeg').content, '原图片');
  assert.equal(entries.get('笔记_001 (1).jpeg').content, '第二张');
  assert.equal(entries.get('笔记_001 (2).jpeg').content, '第三张');
});

test('同名文件夹也需避让，无扩展名的文件仍可保存', async () => {
  const entries = new Map([['图片', { kind: 'directory' }]]);
  assert.equal(await saveBlobToDirectory(createDirectory(entries), '图片', new Blob(['内容'])), '图片 (1)');
  assert.equal(entries.get('图片 (1)').content, '内容');
});

test('目录权限失效时不创建文件，返回重新授权错误', async () => {
  const entries = new Map();
  await assert.rejects(saveBlobToDirectory(createDirectory(entries, 'prompt'), '图片.jpeg', new Blob(['内容'])), {
    code: 'DIRECTORY_PERMISSION_REQUIRED',
  });
  assert.equal(entries.size, 0);
});

test('非法文件名不能跳出已授权目录', async () => {
  const entries = new Map();
  await assert.rejects(saveBlobToDirectory(createDirectory(entries), '../图片.jpeg', new Blob(['内容'])));
  assert.equal(entries.size, 0);
});

for (const failure of ['write', 'close']) {
  test(`${failure} 失败时不得报告保存完成`, async () => {
    const entries = new Map([['图片.jpeg', { kind: 'file', content: '已有图片' }]]);
    await assert.rejects(saveBlobToDirectory(createDirectory(entries, 'granted', failure), '图片.jpeg', new Blob(['新图片'])), {
      code: 'DIRECTORY_WRITE_FAILED',
    });
    assert.equal(entries.get('图片.jpeg').content, '已有图片');
    assert.notEqual(entries.get('图片 (1).jpeg').content, '新图片');
  });
}
