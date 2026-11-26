# 小红书笔记媒体下载插件

这是一个 Chrome 扩展，用于下载当前打开的小红书笔记中的图片、实况 MP4 和视频 MP4。插件支持逐个下载，也支持一次下载当前笔记识别出的全部媒体文件。

单个和批量下载的文件都直接保存到 Chrome 的下载目录，不创建作者或笔记子文件夹。当前将 Chrome 下载目录设置为桌面时，文件直接保存在桌面。图片和实况视频使用笔记标题及对应图片序号命名，例如 `img_001.jpeg` 和 `img_001.mp4`；同名文件由 Chrome 自动增加数字后缀，不覆盖已有文件。

## 加载插件

1. 在 Chrome 中打开 `chrome://extensions/` 并启用“开发者模式”。
2. 点击“加载已解压的扩展程序”，选择本仓库根目录（包含 `manifest.json` 的目录）。
3. 打开一篇小红书笔记，点击工具栏中的插件图标。

插件要求 Chrome 116 或更高版本。插件沿用 Chrome 当前的下载目录，不修改浏览器的下载设置。如果其他下载扩展更改了保存位置，请查看 Chrome 下载列表并检查相关扩展的设置。

## 运行测试

项目没有第三方运行时依赖。安装 Node.js 20 或更高版本后，在仓库根目录运行：

```powershell
node --test
```

## 打包安装文件

安装 Python 3 后，在仓库根目录运行：

```powershell
python scripts/package.py
```

安装包会生成在 `dist/xhs-note-media-downloader.zip`，压缩包根目录包含 `manifest.json`。压缩包用于分发插件，下载的图片和视频仍是独立文件。

## 项目结构

- `manifest.json`：Chrome 扩展配置。
- `extract.js`：从当前笔记页面读取图片和视频信息。
- `popup.*`：插件弹窗和用户操作。
- `background.js`、`offscreen.*`、`download.js`：后台下载、文件命名和保存。
- `tests/`：提取、命名和下载逻辑的测试。
- `scripts/package.py`：生成并校验扩展安装包。
