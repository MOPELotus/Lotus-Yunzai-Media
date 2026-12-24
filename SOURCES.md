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

本模块通过 MOPELotus/TuneWeave API v1 调用媒体服务，已核对正式发布 v1.1.0（https://github.com/MOPELotus/TuneWeave/releases/tag/v1.1.0）及本轮源代码 HEAD `6ec110e37dfe52197ff1e3da9657d323143c5b02`。本模块未复制 Rust 后端代码，托管服务按稳定发布清单更新，自建服务由部署方维护。
