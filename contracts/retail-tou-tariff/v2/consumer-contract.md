# 居民电价：目录与项目消费边界

本增量属于 `RETAIL_TOU_TARIFF` 分类的 Module Boundary Contract：`schemaVersion=2.0.0` 为居民，`1.0.0` 仍为既有工业格式。不得按分类名将居民与工业混读。schema.json 校验结构；Domain 额外校验政策月份、季节日期、十进制边界排序、时段不重叠、月份与 envelope 一致、真实价区身份和国家/币种一致。

## 平台推荐来源与精确引用

1. 明确 `countryCode`，从 GEO 分类 API 取得该国实际价区身份。居民分类查询只接受本国价区。从已授权包的 retail 分类中按居民 v2、国家、价区和明确月份筛选，枚举 schemeCode/displayName 供机器或用户选择；多方案不能默认取第一项。
2. `GET /api/v2/catalog/retail-tou-tariffs/residential/effective`：必填 `countryCode`、`priceAreaObjectId`、`businessMonth=YYYY-MM`、`schemeCode`、`voltageKv`（十进制字符串，0≤值<1）。方案必须明确，不按列表顺序或工业价回退。`RESOLVED` 返回完整 `record`，`MISSING` 返回 `record:null`；重叠正式方案报冲突。
3. 使用原有 `GET /api/v1/catalog/retail-tou-tariffs/{releaseId}` 精确读取已发布记录；旧详情响应为 `{record, issues}`，采用其中完整 `record`，保留可用性提示。依旧执行国家、RETAIL_TOU_TARIFF、READ、scope授权；审计 header 不提供身份。
4. 受权分发包 v3 的 `retail-tou-tariffs.json` 与上述 API 复用同一 Repository hydrate 和居民消费者投影，移除后台 sourceNotes；`formalRevision` 和各 chunk hash 属于该包内容身份。v3 schema 新增居民记录分支，旧 v1 不变。旧 Desktop 对居民 v2 的接入本轮未实现，下一 Writer 必须先实现 schema 分派再安装/消费含居民的包。本轮不发布任何运行环境包。
5. 项目采用时保存完整精确值，至少保留 `release.objectId/releaseId/version/schemaVersion`、国家/价区、方案、生效月份、源 recordId/version/fieldPaths，以及来源包的 packageId/formalRevision（如来自包）。不得仅保存“当前价”查询条件。后台变化不能重写项目已采用值。

## 项目用户覆盖（独立消费者事实）

项目 Working Draft/SQLite 可分别保存如下**消费者形状示例**，不是目录写 API，也不修改本轮 Project Stable Contract：

```json
{
  "catalogSelection": {
    "record": "采用时完整且精确的居民 v2 record 对象",
    "packageId": "来自包时保留实际 packageId，否则 null",
    "formalRevision": "来自包时保留实际 revision，否则 null"
  },
  "projectOverrides": {
    "owner": "PROJECT_WORKING_DATA",
    "fields": []
  }
}
```

用户改参归 `projectOverrides`，保留字段路径、用户值和理由；不得改写 `catalogSelection.record` 或调用后台维护写回 catalog。采用新推荐来源必须是明确动作。消费者未来组装计算输入时解释 override，本轮无解释器/计费引擎、无 Desktop 改动。

## 事实语义

- `PEAK/FLAT/VALLEY` 固定三列；KNOWN 必须带十进制**字符串**，UNKNOWN/NOT_APPLICABLE 的 value 必须为 null；`"0"`/`"0.0000"` 都是已知零且保留原文。`allDayPrice` 独立，不能填入 FLAT。
- 时段独立三类和状态。KNOWN 的 intervals 使用0–1440分钟，左闭右开；跨日拆两段。未知不得复制工业 TOU，不适用不得补全。
- 每季节阶梯数量不限；下界不含、上界含，最后一档 `upperInclusiveKwh:null` 明确无上界。价格无需递增；阈值不可倒置/重叠。空白价格必须由输入者明确选状态。
- cycle：CALENDAR_YEAR / METERING_YEAR（MM-DD锚点或明确null未知＋边界说明）/ BILLING_MONTH（账单/抄表边界说明，不推定自然月）/ UNKNOWN。
- 季节：ALL_YEAR / MONTHS / DATE_RANGE（年内MM-DD、右开、可跨年）/ UNKNOWN；null/未知绝不变成全年。API 返回整份季节事实，不执行季节价格或阶梯计算。
- **2026-10-03用户权威修订**：政策版本用 `effectiveFromMonth` / `effectiveToMonthExclusive`（YYYY-MM，右开）。缺开始时间或早于2023年→2023-01；其余按明确所在月，不把后续政策回填2023。Admin写入口支持把来源日归一化至月，原始日及原因仅存后台 `sourceNotes`。内部 envelope 使用当月01日UTC编码，businessMonth/businessEndMonth与data一致；查询不接受日参数。
- null截止延续至下一明确政策月，不能覆盖后续已发布政策。例如五月新版生效，旧版覆盖到四月。维护已有方案复制同对象草稿；发布按月原子替换并保留不受影响历史段，新保留段生成新releaseId；无 INACTIVE 影子，项目已采用完整值不变。不同独立对象的重叠方案仍须后台明确处理。
- 同月出现不同政策recordId，或归一化后结束月不晚于开始月，保留DRAFT待处理、阻止发布；不按源顺序/更新时间/日先后选胜者。待处理草稿保留原窗口，技术envelope暂不编码无效结束月。季节/计量年锚点/资料核查日不受政策月规则影响。
- currency、energyUnit、taxTreatment、provenance保留为机器事实；`sourceNotes` 只供总后台查看，在线居民消费接口和平台包均不包含此字段。消费者页面不得显示工程备注、验证日志或trace解释；缺价用普通业务语言提示，机器引用版本不作为页面工程说明。

## 待审源样例

居民Excel维护新增 `provenance.kind=USER_FILE`：`fileSha256` 为实际上传xlsx字节SHA-256，`fieldPaths` 指向工作表和单元格，`recordId/version` 保留可追溯身份。此来源不表示官方已核；编辑值的原来源说明只在后台 `sourceNotes` 留存。未改动的已核参考值保留原 `SOURCE_REVIEW`。这不改变项目用户覆盖契约，也不允许消费者把用户override写回catalog。

`tests/fixtures/residential/review-samples.json`：浙江3阶、越南5版共30阶；对照 `source-record-excerpts.json` 的六条官方 Library read **文本摘录**。原国家/政策日期/价格/周期/税状态来自指定资料 v1；系统政策月份遵循上述用户修订，原始摘录不改；价区 UUID 是明确测试身份，不能当官方 GEO 映射导入。JSON浙江保留如 `0.5380`；Excel显示 `0.538` 数值相等但不是原始字节相同。

资料核查截止2026-10-02，`readyForProductionImport=false`；VN 14/2025 新5阶结构未启用。无原始bytes/hash，不宣称全文件完整或现行政策再次核实。只供隔离测试/待审，不导正式库。

月映射：浙江2012-07-01→2023-01；越南2019-03-20→2023-01、2023-05-04→2023-05、2023-11-09→2023-11、2024-10-11→2024-10、2025-05-10→2025-05。六条样例无同月多政策冲突；原始日和归一化原因只在Admin备注中追溯。


## 2026-10-05：价区技术版本的月份引用

居民仍是v2，原政策月份、价格、周期和季节保持不变。`data.priceAreaReferences` 是可选的 GEO 月份证据数组，每项恰含 `fromMonth`、`toMonthExclusive`（可为null）、`priceAreaReleaseId`；缺省维持旧单引用含义，显式null或空数组非法。数组按月连续、无重叠，右开，只有末段可无截止；覆盖整个政策窗口。标量 `priceAreaReleaseId` 始终等于数组第一项，不代表当前查询月份。保留历史政策段时原样保留整个数组（允许证据窗超出保留政策窗），不裁剪或重排，以保住数据库的历史事实等值约束。

有数组时，分类 effective API 另返回顶层 `priceAreaReference`，它是按 `businessMonth` 唯一选出的原数组项。`record` 仍与精确查询、分发包中的完整记录逐值相同；查询不能改写其标量、数组、价格或政策日期。离线消费者须自行按同一规则选中引用。项目同时保留完整记录和选择月/精确引用，目录后续变化不得重写已有项目快照；用户override仍独立于catalog。

导入只在当前一致GEO快照能够证明同国家、同实际价区对象、同业务数据及行政/绑定范围时贯通技术版本。已核组逐月对照固定参考范围，保留已审历史细分；新组与自身固定范围比较。真实范围变化、成员缺口、停用、重叠或无法证明等价，对应组HOLD。正式发布还校验每个已存在引用的身份、业务内容及与政策交集的有效期；旧共享引用缺失/未发布的WARNING语义保留。没有按查询时点动态修正正式记录；未来GEO变更须重新预览并发布居民记录，生成新的正式revision。

Desktop当前实现不得仅重编共享schema就视为已接入：需要同步TS/Rust结构、连续覆盖验证、查询月唯一选中、项目保存与离线包选择。本轮没有修改Desktop；交接样例见 `tests/fixtures/residential/geo-reference-examples.json`，全文件明确SYNTHETIC，不是官方资料。示例包含跨技术分界的选择、保留历史段和完整数组；下一Writer应验证旧标量、边界前后、缺口/重叠、API/包逐值、国家与项目覆盖隔离。

## 2026-10-05：全部已采事实与现有实际价区采用规则（最新）

同一居民v2结构补充两种明确状态，不新增API版本：`lowerExclusiveKwh` 与 `upperInclusiveKwh` 可为字符串 `"UNKNOWN"`；下界仍不能为null，上界null仍仅表示已知无上限。数字仍是原十进制字符串，包括0和尾零。未知端点不填0/不限，跨未知档位也不能放过已知端点间确定的倒置或重叠。`cycle.kind="NOT_APPLICABLE"` 表示来源明确无阶梯累计周期，区别于UNKNOWN；没有锚点或边界说明。三组未知档界的已知价格可独立保存与读取，这不是可计费声明，不执行规则解释器。

本次按用户批准，以现有行政维度/实际价区（与proxy相同对象ID）采用59个来源组。来源的额外供区、户型、资格和研究覆盖条件只存后台备注，不作读取/导入scope-HOLD。省级同价可展开到多个既有价区；来源陈述与系统采用范围分别留痕，不冒称每个子区已官方核验。广东不同来源保留独立方案，河北可对应南网与冀北，新疆只采用已有新疆区，越南全国来源只对应现有VN价区。缺实际价区身份/跨国/不合法月份仍逐组报错；居民缺价不回退工业。没有新增GEO实体或改历史政策月。

以上覆盖前节“采集导入必须逐月证明额外范围才可读”的旧门槛。有真实完整GEO引用数组的既有记录仍保留原数组校验；本次来源采用标量 `priceAreaReleaseId` 作为已存在的目录身份锚点，不能据此声称技术GEO版本已覆盖所有历史政策月。无证据时不伪造priceAreaReferences数组。标准分类查询和包输出完整相同事实；后台sourceNotes仍不进入消费记录。

原样已采模板属于补齐：先按国家/实际价区/政策月/原来源recordId识别已有版本（再使用旧方案身份的窄兼容），保留用户已经修正的名称、方案代码、价格和周期等。不能仅凭价格相等认作同一来源。修改上传值仍走明确的UPDATE差异确认，不把项目override写回目录。

Desktop下一Writer需在TS/Rust/包导入/SQLite精确值保存接受UNKNOWN边界和NOT_APPLICABLE周期，并保留上述标量引用含义及之前数组合同；禁止将UNKNOWN送入Decimal/Number转换或默认成0/无上限。此次未修改Desktop，不能宣称其已接入。SYNTHETIC例见`tests/fixtures/residential/incomplete-facts-examples.json`；正式源出处保留Library recordId/version/fieldPaths，资料截至2026-10-02，VN仍使用五个历史版本的六阶结构。


## 2026-10-05：居民历史月份读取与身份导航

居民选择的政策月只用于居民 effective API。既有行政区/实际价区身份不能因为GEO技术采集起点较晚而隐藏已保存的历史居民价格。现有 `GET /api/v2/catalog/geo-grid/options?countryCode=CN|VN` 不传 `businessMonth` 时，身份目录附带可选 `residentialAreaBindings`：现有最新已发布绑定的 `regionObjectId`、`priceAreaObjectId`、`coverageType`，并按返回的本国有效身份过滤。字段缺失或无绑定不推断关系。它不声明历史GEO有效覆盖，也不改写任何GEO记录。

Admin居民入口使用这些身份关系校验行政父子路径，支持无省默认绑定的下属实际价区；多个候选由用户明确选择。居民子页使用已选身份按每个政策月查询现有resident API，缺居民价格保持MISSING；不回退工业、不从sourceNotes推断价区。带月份的GEO options、GEO resolver及工业/proxy消费者仍保留原有按月语义。Desktop本轮未改；下一Writer接居民导航时须同样区分身份导航与居民政策月，原精确引用/项目override合同不变。
