参考 `ikenxuan/karin-plugin-kkk@4a1228e` 的 `imageUrl.ts` 与 `douyin/image.ts`，按本项目 TS/Skia 逻辑独立实现，未引入 App 接口或 HEIC 转码依赖。


抖音图集贴字合成的贴纸几何布局与图片序号设计参考自 ikenxuan/karin-plugin-kkk（提交 b5edd0bf），并按项目既有许可保留来源说明；具体实现在 Bun/TS 内部通过 Skia 完成图像合成，不引入 App 解析入口。


## Evil0ctal/Douyin_TikTok_Download_API
- 参考来源：`Evil0ctal/Douyin_TikTok_Download_API`（提交 `7355615f9aaaab9924c164e56083e6b03fa028f2`，`src/dtk/platforms/douyin/parser.py`）
- 许可证：Apache-2.0（见 `../../LICENSES/douyin-tiktok-download-api.txt`）
- 使用说明：当前 Bun/TS 独立实现抖音混合图集 `clip_type` 4/5 项的视频封面与尺寸回退逻辑——原图有效时优先使用原图，原图地址为空且存在 `video.cover` / `origin_cover` 时回退使用视频封面及尺寸，同时保留视频流。未引入原仓库的服务端或 TikTok 功能。

本改动局部参考 karin-plugin-kkk（GPL-3.0）固定提交 a3d783ea2a3eef8068cb0aa706bf20d7297b44de，仅在 Lotus-Yunzai 现有抖音作品解析范围内适配配乐作者取值逻辑（按原音乐人显示名、拥有者昵称、author 顺序取首个有效非空纯文本，缺少账号时不请求用户主页），不引入独立音乐海报，同时保持原许可协议与素材来源；该记录仅说明针对上述固定提交的局部采用，不涉及整仓同步，亦不代表生产环境已部署。

ikenxuan/amagi@a46b21f9323d1523ce1af4a9c4ade1f8279aba78 (GPL-3.0，许可证已核)：仅作行为与公开字段参考，适配到本项目既有 Bun/TS 实现，未引入上游源码或依赖。参考其抖音 Web 响应 filter_detail.filter_reason 的三类过滤分类逻辑（private_filter/status_self_see 为私密，base_charge_limit_source 为请求来源限制，其余非空字符串为内容过滤）；命中上述三类过滤后停止本次解析，HTTP 403/429 在耗尽原有网络重试预算后同样不再刷新游客或转其他详情来源，且不引入 App 或签名服务，不将请求来源限制误称私密。

参考 https://github.com/ikenxuan/karin-plugin-kkk 固定提交 40f7e2d334a25f5920e598fa1b72a48c127f3de2（GPL-3.0 许可已由既有 SOURCES 保留）。仅作行为与公开作品字段参考，独立适配 Lotus-Yunzai 既有 Bun/TS 作品信息卡与文字回退，未复制上游代码或引入新依赖；仅对现有结果进行字段补全（不涉及独立原声入口）：当 is_aigc_media === true 时显示 AI 提示；当 risk_infos.warn === true 且 content 字符串长度不超过 512 时保留纯文本声明；当作品 ip_attribution 为可靠原始文本时展示 IP 属地，city/region 仅保留原值而不推断地名，且不使用作者位置或请求地区推定作品发布地。

本次修复针对 Lotus-Yunzai media 既有抖音图集贴纸位置偏移问题，参考 https://github.com/ikenxuan/karin-plugin-kkk（固定提交 a8f534553054033fc1e8744f27e150cb9a567e23，复核头 1f1fd542bf616a3aed85182aa382a248175b8346），沿用其 GPL-3.0 来源。实现为独立的 Bun/TS + Skia 代码，未复制上游源码：以 x/y 作为圆点锚点并围绕锚点旋转缩放，orientation=1 时向左展开、其余向右展开，按 26 单位胶囊高度布局，同时支持圆点颜色与整体透明度。功能仅基于既有公开响应数据，不新增 App、Cookie 补抓或签名服务。
