# 来源与许可索引

本文件用于记录 `media` 子仓的外部参考来源、固定采用点与许可文件。历史采用点仅代表对应范围的基线，不代表已同步上游全部后续提交。

## 主要参考来源

- **解析、媒体服务与图卡**：以 [Lotus-ReFactor eaf76753](https://github.com/MOPELotus/Lotus-ReFactor/tree/eaf7675324dae64e51652bf9669ef93247d02b42) 为基线，保留 [原许可](LICENSE)；合伙人评分与乐评参考 [e28c6df](https://github.com/MOPELotus/Lotus-ReFactor/tree/e28c6df5fd6212ce5943b4a9f7fba6e2bca32653)。
- **动态订阅与图卡结构**：来源于 [snowtafir/yuki-plugin](https://github.com/snowtafir/yuki-plugin/tree/b1d8fecf41d03f92746bb2404b0b0381a24103a5)（`b1d8fecf`），保留 MIT 许可。
- **抖音服务**：见 [services/douyin/SOURCES.md](services/douyin/SOURCES.md)。
- **SM3 哈希**：使用 [sm-crypto](https://github.com/JuneAndGreen/sm-crypto) 的 MIT 许可实现。

详细说明见 [README.md](README.md)。

参考 ikenxuan/karin-plugin-kkk 提交 57b54a2ec9271dad03161056eaf20320afe59c35（上游 GPL-3.0 协议），独立适配抖音原比例静态封面优先及回退逻辑与 is_h265 编码判定，未接入 App 接口。

参考 https://github.com/ikenxuan/karin-plugin-kkk/commit/3628146cf4b8686be826c78746ced5e205dd3735（GPL-3.0）。在现有小红书公开预览中新增三个精确域名：rednote.com、www.rednote.com、m.rednote.com；其余仍沿用原有页面同笔记校验、短链与公开访问限制。

## TuneWeave 运行时

来源说明：MOPELotus/TuneWeave（MIT OR Apache-2.0，API v1）已发布 v1.1.0，本轮固定源码 6d7df9da27fff91de9cff4d7b460237afe5db07f 修复咪咕专辑/歌单封面优先最大可用图（非新正式版本，不声称已部署生产）。Bun 模块仅调用服务，不复制 Rust 代码或音乐内容；支持源码构建的托管平台按固定 revision、源码摘要、构建收据与二进制 hash 核验，自建服务由部署方自行更新。

### 2026-12-26 增量复核

本次仅为已采用来源的增量复核，不代表全量采用：

- **ikenxuan/karin-plugin-kkk**（GPL-3.0，参考范围：既有封面/编码及小红书域名）：复核 `745a11bc4d670892a34d2e3ca167282946c28373`..[`c05ee872`](https://github.com/ikenxuan/karin-plugin-kkk/commit/c05ee872b26a611e29528cb48245e2e8b4924281)（3 提交、27 文件），实质为 `scanSync` 二维码扫描返回字符串数组并取首个支持平台及文档/元数据变更；本模块无图片二维码扫描入口且原范围保持不变。
- **Evil0ctal/Douyin_TikTok_Download_API**（Apache-2.0，参考范围：仅抖音混合图集解析字段回退，固定采用 `7355615f9aaaab9924c164e56083e6b03fa028f2`）：复核 `f8333fe68d088d99df334adf1153df94c632d892`..[`e3d6e218`](https://github.com/Evil0ctal/Douyin_TikTok_Download_API/commit/e3d6e2184d7d741772b512abaf0c0208d1af445c)（22 提交、76 文件），涵盖 TikTok URL/参数识别、登录提示、短链出口/超时、下载删除与风险规则字段；本模块无对应服务端或身份池，现有短链沿用注入 fetch（15 秒超时、有限跳转、释放响应体），未发现需适配的采用范围变化（未开展签名实现和诊断变更）。
- **ikenxuan/amagi**（GPL-3.0，参考范围：仅既有抖音 `filter_detail` 分类）：复核 `3c01f032b04decb430ea81a1c3b5c22994c91639`..[`b7cef6e8`](https://github.com/ikenxuan/amagi/commit/b7cef6e8e53b725644c9723e05c8048ee1c41612)（4 提交、96 文件），主要为文档/ESM 说明及自托管 Express HTTP API 受限 CORS 与测试/发布配置；本模块不使用该服务或依赖，未见对应字段或行为改动。

## 参考来源（仅参考行为，独立适配）

- [snowtafir/yuki-plugin](https://github.com/snowtafir/yuki-plugin/tree/efe622d7578edcaacbfe3b3edfa69ad21445726c)（固定提交 `efe622d7578edcaacbfe3b3edfa69ad21445726c`，MIT 许可，详见 `LICENSES/yuki-plugin.txt`）。
- 本仓未直接复制其实现，而是独立适配 `GET https://login.sina.com.cn/sso/logout.php?entry=miniblog&r=` 及有限同服务域重定向（仅发送匹配域/路径的原 Cookie，不执行页面脚本），随后使用退出前原 Cookie 请求 `GET https://m.weibo.cn/api/config`，仅以 `data.login === false` 确认远端退出。

### TuneWeave API v1（音乐目录与网易云历史日推）

- **来源及许可**：上游项目为 [MOPELotus/TuneWeave](https://github.com/MOPELotus/TuneWeave)，源码 LICENSE 为 MIT OR Apache-2.0 双许可；未复制上游 Rust 代码，本模块仅做 HTTP 调用，无新增素材。
- **固定 SHA 与参考契约**：初见 history 提交为 [e837efdd140e5b100c70194cef5f9b4e9098c8e7](https://github.com/MOPELotus/TuneWeave/tree/e837efdd140e5b100c70194cef5f9b4e9098c8e7)；已核对目录与筛选提交为 [6ec110e37dfe52197ff1e3da9657d323143c5b02](https://github.com/MOPELotus/TuneWeave/tree/6ec110e37dfe52197ff1e3da9657d323143c5b02)（v1.1.0）；参考契约位于 `docs/api-v1.md` 第 382-392、945-947、993-995 行。
- **采用 HTTP 接口**：仅调用 `GET /v1/search?type=artist`、`GET /v1/artists/{ref}/tracks`、`GET /v1/artists/{ref}/albums`、`GET /v1/recommendations/tracks/history/dates`、`GET /v1/recommendations/tracks/history`；历史接口需传 `platform=netease` 与 `account=<alias>`，QQ 专辑 `album_type` 支持 `0`（录音室）、`1`（现场）、`11`（EP）。
- **验证边界**：本轮验证在托管 v1.1.0 下完成，网易云、QQ、酷狗、酷我、咪咕歌手歌曲与专辑匿名元数据读取成功；汽水搜索返回 `upstream_error` 导致目录未实读；历史日推仅使用 fixture 验证，本轮未读生产历史；未获取音频与封面。


参考复核：karin-plugin-kkk（GPL-3.0，c05ee872b26a611e29528cb48245e2e8b4924281..ee162958b016b66abee780808f079a29fbf68079）新增 QQBot 引用图片缓存 QR 扫描，因本模块暂无图片 QR 读取入口，本轮不接入；amagi（GPL-3.0，b7cef6e8e53b725644c9723e05c8048ee1c41612..fe738c077e835a2f034f7a6d8593658956aba52e）仅控制台 UI 与测试线程变更，既有 filter_detail 分类代码未变。


本项为本地 B 站解析字段透传修复，仅在 BilibiliService 归一化及 B 站 renderInfo 中保留并传递 TuneWeave 既有 API 已公开的 UP 主头像字段（video.creators.avatar_url），直接沿用现有 Miao 图文卡公用布局与原有许可。改动未复制任何新的外部代码或素材，未修改下载或登录逻辑，也未引入新模型、新认证或额外 UP 主页头像抓取接口。

本次修改为本地展示逻辑调整，直接沿用 TuneWeave 既有的 pages/part 元数据结构及原图卡许可，未引入或复制任何新的外部代码与视觉素材。由于公开接口元数据不包含人工编辑标记，本方案不通过文件名或标题形态猜测手填标题，仅对展示标题进行归一化处理，原始分 P 数据、CID 校验及默认下载策略均保持不变。


媒体服务随 TuneWeave v1.2.0（2027-01-01T14:00:12Z 正式发布，API v1，MIT OR Apache-2.0）升级承接既有目录与元数据修复，涵盖 QQ 歌曲/专辑发行日期及 fallback 来源、网易云 HTTP 成功但任务业务失败原因、酷狗歌单分页边界与 B 站搜索 Rust 构建兼容；源库其余未接入端点不作新增命令。
