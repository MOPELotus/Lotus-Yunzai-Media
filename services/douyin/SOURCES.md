参考 `ikenxuan/karin-plugin-kkk@4a1228e` 的 `imageUrl.ts` 与 `douyin/image.ts`，按本项目 TS/Skia 逻辑独立实现，未引入 App 接口或 HEIC 转码依赖。


抖音图集贴字合成的贴纸几何布局与图片序号设计参考自 ikenxuan/karin-plugin-kkk（提交 b5edd0bf），并按项目既有许可保留来源说明；具体实现在 Bun/TS 内部通过 Skia 完成图像合成，不引入 App 解析入口。


## Evil0ctal/Douyin_TikTok_Download_API
- 参考来源：`Evil0ctal/Douyin_TikTok_Download_API`（提交 `7355615f9aaaab9924c164e56083e6b03fa028f2`，`src/dtk/platforms/douyin/parser.py`）
- 许可证：Apache-2.0（见 `../../LICENSES/douyin-tiktok-download-api.txt`）
- 使用说明：当前 Bun/TS 独立实现抖音混合图集 `clip_type` 4/5 项的视频封面与尺寸回退逻辑——原图有效时优先使用原图，原图地址为空且存在 `video.cover` / `origin_cover` 时回退使用视频封面及尺寸，同时保留视频流。未引入原仓库的服务端或 TikTok 功能。

本改动局部参考 karin-plugin-kkk（GPL-3.0）固定提交 a3d783ea2a3eef8068cb0aa706bf20d7297b44de，仅在 Lotus-Yunzai 现有抖音作品解析范围内适配配乐作者取值逻辑（按原音乐人显示名、拥有者昵称、author 顺序取首个有效非空纯文本，缺少账号时不请求用户主页），不引入独立音乐海报，同时保持原许可协议与素材来源；该记录仅说明针对上述固定提交的局部采用，不涉及整仓同步，亦不代表生产环境已部署。
