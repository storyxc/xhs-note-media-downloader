"""打包 Chrome 扩展并核对归档内容；安装包输出到项目的 dist 目录。"""

import json
import zipfile
from pathlib import Path


root = Path(__file__).resolve().parent.parent
output = root / "dist" / "xhs-note-media-downloader.zip"
names = [
    "manifest.json",
    "background.js",
    "download.js",
    "download-settings.js",
    "directory-download.js",
    "extract.js",
    "popup.html",
    "popup.js",
    "popup.css",
    "options.html",
    "options.js",
    "options.css",
    "offscreen.html",
    "offscreen.js",
    "icons/icon16.png",
    "icons/icon32.png",
    "icons/icon48.png",
    "icons/icon128.png",
]

manifest = json.loads((root / "manifest.json").read_text(encoding="utf-8"))
if manifest.get("manifest_version") != 3:
    raise ValueError("扩展清单版本必须为 3")
missing = [name for name in names if not (root / name).is_file()]
if missing:
    raise FileNotFoundError(f"缺少扩展文件：{', '.join(missing)}")

output.parent.mkdir(parents=True, exist_ok=True)
with zipfile.ZipFile(output, "w", compression=zipfile.ZIP_DEFLATED) as archive:
    for name in names:
        archive.write(root / name, name)

with zipfile.ZipFile(output) as archive:
    if archive.testzip() is not None or set(archive.namelist()) != set(names):
        raise ValueError("安装包内容或完整性校验失败")
    if any(archive.read(name) != (root / name).read_bytes() for name in names):
        raise ValueError("安装包文件与源码不一致")

print(f"已生成并校验安装包：{output}")
