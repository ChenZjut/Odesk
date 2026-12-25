# Odesk 文档索引

> 唯一入口。按用途查，不要按文件名猜。新增文档前先看这张表：**能并入现有文档就不新建**。

## 当前有效（按使用频率）

| 文档 | 用途 | 何时读 |
|---|---|---|
| [ODESK-ISSUES.md](ODESK-ISSUES.md#按提交核对的进度) | 34 个反馈 ID、44 节记录，含历史验收、版本和测试分支增量 | 先看[测试包与 ECS 切换](ODESK-ISSUES.md#测试包与阿里云-ecs-切换)、[8 项处理与待验条件](ODESK-ISSUES.md#当前代码风险复核)，再看[下载站限速](ODESK-ISSUES.md#下载站与中继共用出口)和[回归排期](ODESK-ISSUES.md#当前排期与验收) |
| `ODESK-PLAN.md` | 本地私有主计划，由 Git 忽略 | 第 1.3 节 T01–T36 基本已测，见[原计划真机测试进度](ODESK-ISSUES.md#原计划真机测试进度) |
| [ODESK-RELAY-QUALITY-RESEARCH.md](ODESK-RELAY-QUALITY-RESEARCH.md) | 中继画质研究进度（含 12-24 复测及配置回退） | 改 QoS / 画质 / BWE |
| [ODESK-NET-PLAN.md](ODESK-NET-PLAN.md) | 直连率与中继改造计划 | 动 ICE / NAT / 中继 |
| [ODESK-OSS-PARITY.md](ODESK-OSS-PARITY.md) | 开源远控能力逐条对照 | 查与竞品的差距 |
| [ODESK-OSS-COMPARISON.md](ODESK-OSS-COMPARISON.md) | 技术路线：办公级 → 游戏级 | 定技术方向 |
| [ODESK-WEB-DESIGN-SPEC.md](ODESK-WEB-DESIGN-SPEC.md) | Web 端视觉与文案规范 | 做 Web 端界面 |

当前发布代码、测试分支与未提交工作区分开记录。新增结论时注明对应提交、测试环境、验证范围和未覆盖场景。发布流水线通过、真机通过、一次恢复分别记录。

## 历史存档（已完成，仅追溯时读）

| 文档 | 说明 |
|---|---|
| [ODESK-HANDOFF.md](ODESK-HANDOFF.md) | 2026-12-03 合并交接，已完成 |
| [ODESK-MERGE-ANALYSIS.md](ODESK-MERGE-ANALYSIS.md) | 2026-12-04 合并分析，已完成 |
| [ODESK-CLIENT-BRANDING-2026-12-09.md](ODESK-CLIENT-BRANDING-2026-12-09.md) | 品牌链接清理变更记录（一次性） |

## 约定

1. **一次性记录**（变更日志、交接、临时分析）写完后留在原文件，不新建、不删除。
2. **专题研究**（如中继画质）单独成文，并在 `ODESK-ISSUES.md` 末尾加索引节指向它。
3. **进度与结论**只写在 `ODESK-PLAN.md`（计划）和 `ODESK-ISSUES.md`（问题）两处，避免多处重复。
