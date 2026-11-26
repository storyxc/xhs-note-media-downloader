import test from 'node:test';
import assert from 'node:assert/strict';
import { extractCurrentNote } from '../extract.js';

const NOTE_ID = '6ac0ae3a000000001203c6d9';
const OTHER_ID = '6ac0ae3a000000001203c6da';

function preparePage(note, options = {}) {
  globalThis.location = new URL(options.url || `https://www.xiaohongshu.com/explore/${NOTE_ID}`);
  globalThis.window = {
    __INITIAL_STATE__: {
      note: {
        currentNoteId: { value: options.currentId || NOTE_ID },
        noteDetailMap: options.map || {
          [NOTE_ID]: { note },
          [OTHER_ID]: { note: { title: '不应读取', imageList: [{ urlDefault: 'https://ci.xiaohongshu.com/other.jpg' }] } },
        },
      },
    },
  };
  globalThis.document = {
    querySelector(selector) {
      return selector === '#detail-title' && options.pageTitle ? { textContent: options.pageTitle } : null;
    },
    querySelectorAll() {
      return options.overlayVisible ? [{ getClientRects: () => [{}] }] : [];
    },
  };
}

test('读取当前笔记的图片和与原序号对应的动图', () => {
  preparePage({
    title: '好心情与好天气同步🌅',
    imageList: [
      { urlDefault: 'https://ci.xiaohongshu.com/one?imageView2/format/jpeg' },
      { urlDefault: 'https://ci.xiaohongshu.com/two.webp', livePhoto: true, stream: { h264: [{ masterUrl: 'https://sns-bak-v1.xhscdn.com/two.mp4' }] } },
    ],
  });
  const result = extractCurrentNote();
  assert.equal(result.ok, true);
  assert.equal(result.noteId, NOTE_ID);
  assert.equal(result.title, '好心情与好天气同步🌅');
  assert.deepEqual(result.items.map(({ kind, index, extension }) => [kind, index, extension]), [
    ['image', 1, 'jpeg'], ['image', 2, 'webp'], ['live', 2, 'mp4'],
  ]);
});

test('读取 EF4 格式的实况视频并保留图片序号', () => {
  const url = 'https://sns-video-hw.xhscdn.com/stream/1/10/19/example_19.mp4';
  preparePage({
    title: '实况笔记',
    imageList: [
      { urlDefault: 'https://ci.xiaohongshu.com/one.jpg' },
      { urlDefault: 'https://ci.xiaohongshu.com/two.jpg', livePhoto: true, stream: { EF4: [{ master_url: url }] } },
    ],
  });
  const result = extractCurrentNote();
  const live = result.items.filter(item => item.kind === 'live');
  assert.equal(live.length, 1);
  assert.equal(live[0].index, 2);
  assert.equal(live[0].url, url);
  assert.equal(live[0].extension, 'mp4');
});

test('读取下划线字段中嵌套的实况视频', () => {
  const url = 'https://sns-video-hw.xhscdn.com/stream/1/10/19/other_19.mp4';
  preparePage({
    title: '实况笔记',
    imageList: [{
      urlDefault: 'https://ci.xiaohongshu.com/one.jpg',
      live_photo: { media: { stream: { h265: [{ master_url: url }] } } },
    }],
  });
  const result = extractCurrentNote();
  assert.deepEqual(result.items.filter(item => item.kind === 'live').map(item => item.url), [url]);
});

test('读取下划线命名的图片列表及对应实况', () => {
  const url = 'https://sns-video-hw.xhscdn.com/stream/1/10/19/example_19.mp4';
  preparePage({
    title: '实况笔记',
    image_list: [{
      url_default: 'https://ci.xiaohongshu.com/example?imageView2/format/jpeg',
      live_photo: true,
      stream: { EF4: [{ master_url: url }] },
    }],
  });
  const result = extractCurrentNote();
  assert.equal(result.ok, true);
  assert.deepEqual(result.items.map(item => [item.kind, item.index]), [['image', 1], ['live', 1]]);
  assert.equal(result.items[1].url, url);
});

test('下划线字段标记的实况缺少视频地址时显示提示', () => {
  preparePage({ title: '实况笔记', imageList: [{ urlDefault: 'https://ci.xiaohongshu.com/one.jpg', live_photo: true }] });
  const result = extractCurrentNote();
  assert.ok(result.warnings.some(warning => warning.includes('动图')));
});

test('读取当前笔记作者昵称供批量下载创建目录', () => {
  preparePage({ title: 'ootd', user: { nickname: '小邵' }, imageList: [{ urlDefault: 'https://ci.xiaohongshu.com/a.jpg' }] });
  assert.equal(extractCurrentNote().author, '小邵');
});

test('主页未打开笔记时不读取之前缓存的作品', () => {
  preparePage({ title: '旧笔记', imageList: [{ urlDefault: 'https://ci.xiaohongshu.com/a.jpg' }] }, {
    url: 'https://www.xiaohongshu.com/user/profile/574fc01d6a6a694be65b5efc',
  });
  assert.equal(extractCurrentNote().ok, false);
});

test('主页可见的笔记弹层可以读取当前笔记', () => {
  preparePage({ title: '弹层笔记', imageList: [{ urlDefault: 'https://ci.xiaohongshu.com/a.jpg' }] }, {
    url: 'https://www.xiaohongshu.com/user/profile/574fc01d6a6a694be65b5efc',
    overlayVisible: true,
  });
  assert.equal(extractCurrentNote().title, '弹层笔记');
});

test('不信任的图片地址和非 MP4 视频不会被当作下载资源', () => {
  preparePage({
    title: '测试',
    imageList: [
      { urlDefault: 'https://ci.xiaohongshu.com.evil.test/a.jpg' },
      { urlDefault: 'https://ci.xiaohongshu.com/b.jpg', livePhoto: true, stream: { h264: [{ masterUrl: 'https://sns.xhscdn.com/movie.m3u8' }] } },
    ],
  });
  const result = extractCurrentNote();
  assert.deepEqual(result.items.map(item => item.kind), ['image']);
  assert.ok(result.warnings.some(warning => warning.includes('动图')));
});

test('读取 Vue 包装的笔记数据和视频 MP4 地址', () => {
  preparePage(null, { map: { _rawValue: {
    [NOTE_ID]: { note: { _value: {
      title: '视频笔记',
      type: 'video',
      video: { media: { stream: { h264: [{ masterUrl: 'https://sns-video.xhscdn.com/video.mp4' }] } } },
    } } },
  } } });
  const result = extractCurrentNote();
  assert.deepEqual(result.items.map(({ kind, extension }) => [kind, extension]), [['video', 'mp4']]);
});

test('页面尚未加载出笔记数据时给出可重试的结果', () => {
  preparePage(null, { map: {} });
  const result = extractCurrentNote();
  assert.equal(result.ok, false);
  assert.match(result.message, /加载|笔记/);
});

test('无法从地址判断图片格式时提示用户，而不假装它是 JPG', () => {
  preparePage({ title: '图片', imageList: [{ urlDefault: 'https://ci.xiaohongshu.com/opaque-asset' }] });
  const result = extractCurrentNote();
  assert.equal(result.items[0].extension, '');
  assert.ok(result.warnings.some(warning => warning.includes('格式')));
});

test('使用图片 fileId 生成高清 JPEG 地址，同时保留页面地址用于预览', () => {
  const preview = 'https://sns-webpic-qc.xhscdn.com/202611261000/0123456789abcdef0123456789abcdef/notes_uhdr/1040g3qo325rrgb544ae048dfdr01qnns9994vro!nd_dft_wlteh_webp_3';
  preparePage({ title: '高清图片', imageList: [{
    fileId: 'notes_uhdr/1040g3qo325rrgb544ae048dfdr01qnns9994vro',
    urlDefault: preview,
  }] });
  const image = extractCurrentNote().items[0];
  assert.equal(image.url, 'https://ci.xiaohongshu.com/notes_uhdr/1040g3qo325rrgb544ae048dfdr01qnns9994vro?imageView2/format/jpeg');
  assert.equal(image.preview, preview);
  assert.equal(image.extension, 'jpeg');
  assert.equal(image.quality, 'high');
});

test('没有 fileId 时从网页显示地址提取完整图片路径', () => {
  const preview = 'https://sns-webpic-qc.xhscdn.com/202611261000/0123456789abcdef0123456789abcdef/notes_pre_post/1040g2sg325rrcnn9k4f048dfdr01qnns2t1ql80!nd_dft_wlteh_webp_3';
  preparePage({ title: '高清图片', imageList: [{ fileId: '', urlDefault: preview }] });
  const image = extractCurrentNote().items[0];
  assert.equal(image.url, 'https://ci.xiaohongshu.com/notes_pre_post/1040g2sg325rrcnn9k4f048dfdr01qnns2t1ql80?imageView2/format/jpeg');
  assert.equal(image.preview, preview);
  assert.equal(image.extension, 'jpeg');
});

test('只有图片标识时不因生成预览而提前请求高清图片', () => {
  preparePage({ title: '图片', imageList: [{ fileId: '1040g2sg325rrcnn9k4f048dfdr01qnns2t1ql80' }] });
  const image = extractCurrentNote().items[0];
  assert.equal(image.url, 'https://ci.xiaohongshu.com/1040g2sg325rrcnn9k4f048dfdr01qnns2t1ql80?imageView2/format/jpeg');
  assert.equal(image.preview, '');
});

test('无法识别高清地址时保留页面图片并明确提示可能不清晰', () => {
  preparePage({ title: '图片', imageList: [{ urlDefault: 'https://ci.xiaohongshu.com/example.jpg', fileId: '../untrusted' }] });
  const result = extractCurrentNote();
  assert.equal(result.items[0].url, 'https://ci.xiaohongshu.com/example.jpg');
  assert.equal(result.items[0].quality, 'page');
  assert.ok(result.warnings.some(warning => warning.includes('高清')));
});

test('不会从不可信域名的图片地址拼接高清链接', () => {
  preparePage({ title: '图片', imageList: [{
    urlDefault: 'https://evil.test/202611261000/0123456789abcdef0123456789abcdef/1040g2sg325rrcnn9k4f048dfdr01qnns2t1ql80!webp',
  }] });
  assert.equal(extractCurrentNote().ok, false);
});

test('用户示例一保留 notes_pre_post 路径，即使 fileId 只有图片 ID', () => {
  preparePage({ title: '图片', imageList: [{
    fileId: '1040g3k0326sbrdpk56m05n52s93lq8tvo55dv1o',
    urlDefault: 'https://sns-webpic-qc.xhscdn.com/202611261941/97d74be02d1293767e54273ed74e5335/notes_pre_post/1040g3k0326sbrdpk56m05n52s93lq8tvo55dv1o!nd_dft_wlteh_webp_3',
  }] });
  assert.equal(extractCurrentNote().items[0].url, 'https://ci.xiaohongshu.com/notes_pre_post/1040g3k0326sbrdpk56m05n52s93lq8tvo55dv1o?imageView2/format/jpeg');
});

test('用户示例二直接保留图片 ID，不添加目录前缀', () => {
  preparePage({ title: '图片', imageList: [{
    urlDefault: 'https://sns-webpic-qc.xhscdn.com/202611261954/5c2803b88d047495c467cbb23335ac96/1040g008326n67bi456105n52s93lq8tv4qeini0!nd_dft_wlteh_webp_3',
  }] });
  assert.equal(extractCurrentNote().items[0].url, 'https://ci.xiaohongshu.com/1040g008326n67bi456105n52s93lq8tv4qeini0?imageView2/format/jpeg');
});

test('笔记状态缺少标题时使用当前页面显示的标题', () => {
  preparePage({ title: '', imageList: [{ urlDefault: 'https://ci.xiaohongshu.com/a.jpg' }] }, { pageTitle: '页面上的笔记标题' });
  assert.equal(extractCurrentNote().title, '页面上的笔记标题');
});

test('页面也没有标题时明确提示将使用笔记 ID 命名', () => {
  preparePage({ title: '', imageList: [{ urlDefault: 'https://ci.xiaohongshu.com/a.jpg' }] });
  const result = extractCurrentNote();
  assert.equal(result.title, `笔记_${NOTE_ID}`);
  assert.ok(result.warnings.some(warning => warning.includes('标题') && warning.includes('笔记 ID')));
});
