import type { ModuleIcon } from '../../../../packages/ui-components/src/moduleIcons';

/** The one list of admin pages. The sidebar, the cards, page titles, help texts and staff roles all read it. */
export type AdminRole = 'DATA' | 'RULES' | 'PRODUCTS' | 'CONTENT' | 'OPERATIONS' | 'CUSTOMERS' | 'FINANCE';
/** `role`: who besides the owner may open the page; null is everybody, OWNER nobody else. `tools`: the desktop tools that use it. */
export type MenuPage = Readonly<{ key: string; title: string; help: readonly string[]; role: AdminRole | 'OWNER' | null; icon: ModuleIcon; text: string;
  section?: string; tools?: readonly ModuleIcon[] }>;
/** Pages whose data the 表格导入 page also takes; each of them leads there. The server names the page of every kind. */
export const importedPages: ReadonlySet<string> = new Set(['proxy-tariffs', 'grid-prices', 'carbon', 'weather']);
export type MenuGroup = Readonly<{ key: string; title: string; icon: ModuleIcon; pages: readonly MenuPage[] }>;

export const roleTitles: Readonly<Record<AdminRole, string>> = { DATA: '基础数据', RULES: '测算规则与参数', PRODUCTS: '产品与场景', CONTENT: '方案与知识', OPERATIONS: '用户与运营', CUSTOMERS: '客户跟进', FINANCE: '财务登记' };

const draftFirst = '修改后先保存草稿，核对无误再发布。发布前，用户看到的还是原来的内容。';
const oldProjects = '发布后只影响新的测算。已保存的项目保留原来的结果，打开时会提示有新规则可用。';

export const adminMenu: readonly MenuGroup[] = [
  { key: 'home', title: '首页', icon: 'home', pages: [
    { key: 'home', role: null, icon: 'home', text: '各项汇总',
      title: '首页', help: ['注册用户、充值、内容发布和系统运行的汇总，每次打开都是最新的。', '收款按微信和支付宝实际到账统计，用余额付款的不重复计算。日期按北京时间。', '没有对应权限的人员看不到用户、收款和系统运行的内容。'] },
  ] },
  { key: 'data', title: '基础数据', icon: 'price', pages: [
    { key: 'regions', role: 'DATA', icon: 'geo', text: '省、市、区县，以及各地使用的电价区域', section: '地区',
      title: '行政区与电网', help: ['全国省、市、区县，以及每个地区使用哪个电价区域。其他电价数据都按这里的对应关系查找。'] },
    { key: 'region-rule', role: 'DATA', icon: 'coupling', text: '没有本地数据时，用哪里的数据代替', section: '地区',
      title: '地区取数规则', help: ['用户选的地区没有某类数据时，系统用哪个地区的数据代替。所有基础数据都按这一张表查找，避免因为缺数据而无法测算。', '政府所在区县可以逐个修改，先保存草稿，再发布。', oldProjects] },
    { key: 'tou', role: 'DATA', icon: 'clock', text: '各地每月的尖、峰、平、谷时段', section: '电价', tools: ['price'],
      title: '分时时段', help: ['每个电价区域各月份的尖、峰、平、谷、深谷时段。', '政策变化时，新增一段从某月开始生效的时段，旧时段保留给以前的月份。'] },
    { key: 'proxy-tariffs', role: 'DATA', icon: 'price', text: '每月公布的代理购电价和各项费用', section: '电价', tools: ['price'],
      title: '代理购电价', help: ['各省每月公布的代理购电价，包括输配电价、线损、系统运行费、基金附加和基本电费。', '每月电网公布新价格后，在这里新增当月数据。一次更新很多地区时，点右上角的“表格导入”。'] },
    { key: 'spot', role: 'DATA', icon: 'load', text: '各省逐小时电价和每日曲线', section: '电价', tools: ['price'],
      title: '实时电价', help: ['各省逐小时电价，用于计算置信出力和现货收益。', '可以上传表格补充或更换某个月份。标注“模拟”的月份不是真实成交价。'] },
    { key: 'residential', role: 'DATA', icon: 'account', text: '居民阶梯电价和峰谷电价', section: '电价', tools: ['price'],
      title: '居民电价', help: ['每个地区一条居民电价，桌面端、网页端和户用项目测算用的都是这一份。', '少数城市单独公布电价，单独列一条，其余城市用所在电价区域的价格。用户只选到省时，用省会的价格。', '价格调整时点“修改”，把开始月份改成新价格执行的月份，以前的月份保留原价。需要一次改很多地区时，先下载表格，改好再上传，核对后发布。', '没有收集到的峰谷电价选“暂未收录”，测算会按不分时电价进行。'] },
    { key: 'grid-prices', role: 'DATA', icon: 'billing', text: '机制电价、上网参考价和全国碳价', section: '电价', tools: ['esg'],
      title: '机制电价与上网电价', help: ['各省机制电价，以及没有机制电价时使用的上网交易参考价和全国碳价。', '先选省份再查看机制电价。城市没有单独数据时，使用所在省的数据。', '测算使用所选月份以前最近一次发布的价格。'] },
    { key: 'weather', role: 'DATA', icon: 'climate', text: '太阳辐射、风速、气温，光伏参考值和修正系数，后评估汇总', section: '资源与批量维护', tools: ['climate'],
      title: '风光资源', help: ['各地区全年逐小时的太阳辐射、风速和气温，用于计算发电量。数据按年份整体更新，这里主要用于查看和核对。', '用户只选到省或市时用哪个区县的数据，在“地区取数规则”里设置。', '“后评估汇总”按地区比较项目的实际发电和预测，只供维护参考值和修正系数时参考，不会自动改数据。'] },
    { key: 'carbon', role: 'DATA', icon: 'esg', text: '电网碳排放因子和储能收益参考', section: '资源与批量维护', tools: ['esg'],
      title: '碳排放与储能收益', help: ['各省电网碳排放因子，以及储能参与辅助服务、容量补偿等的收益参考。', '没有数据的项目显示为空，不影响发电量和电费收益的测算。'] },
    { key: 'imports', role: 'DATA', icon: 'table', text: '下载表格，改好后一次上传整月数据', section: '资源与批量维护',
      title: '表格导入', help: ['用 Excel 表格一次维护整月的数据：先下载当前数据，在表格里修改或添加，再上传核对。', '上传后逐行显示是新增、修改还是有问题。没有出现在表格里的数据不会被删除。', '同事上传并提交后，由负责人发布才生效。发布后桌面端自动更新，已保存的项目保持原来的结果。', '每次导入都有记录；需要时负责人可以把修改过的数值恢复回去。'] },
  ] },
  { key: 'plugins', title: '能力包与插件', icon: 'coupling', pages: [
    { key: 'load', role: 'RULES', icon: 'load', text: '生产排班、节假日和负荷浮动', section: '模拟测算', tools: ['load'],
      title: '排班与负荷', help: ['生产排班、节假日和负荷浮动，用来生成全年每小时的用电负荷。', '在日历里可以调整放假和调休的日期。', oldProjects] },
    { key: 'params-pv', role: 'RULES', icon: 'pv', text: '户用、工商业、集中式的默认参数', section: '模拟测算', tools: ['pv'],
      title: '光伏参数', help: ['户用、工商业、集中式各一套默认参数。新建光伏测算时自动带出，用户可以修改。', draftFirst] },
    { key: 'params-storage', role: 'RULES', icon: 'storage', text: '充放电效率、换电芯方式和收益默认值', section: '模拟测算', tools: ['storage'],
      title: '储能参数', help: ['运营年限、换电芯方式、充放电效率等默认值，以及储能的投资和收益默认值。'] },
    { key: 'params-wind', role: 'RULES', icon: 'wind', text: '发电利用率、每年衰减和运营年限', section: '模拟测算', tools: ['wind'],
      title: '风电参数', help: ['户用、工商业、集中式的发电利用率、每年衰减和运营年限等默认值。'] },
    { key: 'params-charging', role: 'RULES', icon: 'charging', text: '充电策略、车辆需求和设备能力', section: '模拟测算', tools: ['charging'],
      title: '充电桩参数', help: ['充电站的默认充电策略、车辆需求和设备能力。没有把握的数字可以留空，由用户填写。'] },
    { key: 'params-diesel', role: 'RULES', icon: 'diesel', text: '油耗、运行方式和场景默认值', section: '模拟测算', tools: ['diesel'],
      title: '柴油发电参数', help: ['柴油发电机的油耗、运行方式和场景默认值。没有把握的数字可以留空，由用户填写。'] },
    { key: 'params-cable', role: 'RULES', icon: 'cable', text: '不同电缆和距离下的线路损耗', section: '模拟测算', tools: ['cable'],
      title: '线损参数', help: ['不同电缆和距离下的线路损耗参数，光伏参数会引用这里的内容。', draftFirst] },
    { key: 'params-coupled', role: 'RULES', icon: 'coupling', text: '多种设备一起测算时共用的参数', section: '模拟测算', tools: ['coupling'],
      title: '组合项目参数', help: ['光伏、储能、风电等一起测算时共用的年限、折现率、供电优先顺序和流动资金。', draftFirst] },
    { key: 'finance', role: 'RULES', icon: 'finance', text: '增值税、所得税、附加税等税率', section: '收益分析', tools: ['finance'],
      title: '财务税率', help: ['增值税、所得税、附加税等税率。所得税分档界限在同一栏的“消纳、税率分档与核对”里。', draftFirst] },
    { key: 'optimization', role: 'RULES', icon: 'optimization', text: '寻找最佳容量时每次变动多少', section: '收益分析', tools: ['optimization'],
      title: '寻优与敏感性', help: ['寻找最佳容量时每次变动多少，以及对哪些设备生效。', draftFirst] },
    { key: 'rule-capacity', role: 'RULES', icon: 'charging', text: '变压器、受电上限和升压站的大小', section: '测算规则',
      title: '用电与接入容量', help: ['按用电量推算工商业变压器和户用受电上限，按装机容量推算集中式升压站。', oldProjects] },
    { key: 'rule-month-energy', role: 'RULES', icon: 'load', text: '按月份权重推算其他月份的用电量', section: '测算规则',
      title: '单月用电量推全年', help: ['用户只填一个月用电量时，按这里的月份权重推算其他月份。', oldProjects] },
    { key: 'rule-month-price', role: 'RULES', icon: 'price', text: '按各省规则推算全年分时电价', section: '测算规则',
      title: '单月电价推全年', help: ['用户只填一个月电价时，按各省的峰谷比例和各月费用推算全年电价。', oldProjects] },
    { key: 'rule-measures', role: 'RULES', icon: 'finance', text: '消纳档位、所得税分档和核对误差', section: '测算规则',
      title: '消纳、税率分档与核对', help: ['消纳比例档位、所得税分档界限、电费单核对误差和储能最低价差。', oldProjects] },
    { key: 'proposal-templates', role: 'CONTENT', icon: 'proposal', text: '用户导出方案时可以选择的模板', section: '方案、识别与 AI', tools: ['proposal'],
      title: '方案模板', help: ['用户导出方案时可以选择的模板。', draftFirst] },
    { key: 'companies', role: 'CONTENT', icon: 'company', text: '企业简介、案例、标志和业务员名片', section: '方案、识别与 AI', tools: ['company'],
      title: '企业信息与名片', help: ['方案里使用的企业简介、案例、标志、二维码和业务员名片。', draftFirst] },
    { key: 'recognition', role: 'CONTENT', icon: 'recognition', text: '从负荷表和电费单里读取哪些内容', section: '方案、识别与 AI', tools: ['recognition'],
      title: '资料识别规则', help: ['从用户上传的负荷表和电费单里读取哪些内容，以及单位怎么换算。', draftFirst] },
    { key: 'ai-rules', role: 'CONTENT', icon: 'message', text: 'AI 回答的角色、语气和参考范围', section: '方案、识别与 AI',
      title: 'AI 问答规则', help: ['AI 回答问题时的角色、语气和参考范围。', draftFirst] },
    { key: 'ai-flows', role: 'CONTENT', icon: 'table', text: 'AI 按什么步骤把一件事办完', section: '方案、识别与 AI',
      title: 'AI 办事流程', help: ['用户说出一句话，AI 就按这里的步骤一步步办完。只在新版 AI 对话里使用。', draftFirst] },
  ] },
  { key: 'products', title: '产品管理', icon: 'product', pages: [
    { key: 'products', role: 'PRODUCTS', icon: 'product', text: '组件、逆变器、储能、风机等的参数和价格', tools: ['rooftop-visual'],
      title: '产品库', help: ['组件、逆变器、储能、风机、变压器、线缆等产品的参数和价格。', '价格修改后需要发布。已保存的项目仍使用当时的价格。'] },
    { key: 'scenes', role: 'PRODUCTS', icon: 'scene', text: '每个场景推荐哪些产品', tools: ['scene'],
      title: '应用场景', help: ['每个应用场景推荐哪些产品，用户选择场景后自动匹配。'] },
    { key: 'scene-products', role: 'PRODUCTS', icon: 'coupling', text: '场景里可选的产品和先后顺序', tools: ['scene'],
      title: '场景产品匹配', help: ['设置场景里各类设备可选的产品和先后顺序，排在前面的优先使用。', draftFirst] },
    { key: 'tiers', role: 'PRODUCTS', icon: 'optimization', text: '按场景核对各设备的容量档位', tools: ['scene'],
      title: '容量档位', help: ['按场景预览光伏、储能、风电的容量档位，核对推荐产品和测算结果是否合理。'] },
  ] },
  { key: 'models3d', title: '3D管理', icon: 'rooftop-visual', pages: [
    { key: 'visual-3d', role: 'PRODUCTS', icon: 'rooftop-visual', text: '是否开放生成、默认光线和画面要求', tools: ['rooftop-visual'],
      title: 'AI效果图', help: ['用户在 AI效果图 里摆好建筑和光伏，再由 AI 生成一张写实图片。这里设置打开时的默认光线，以及对 AI 画面的要求。',
        '关闭生成后，用户仍然可以摆放和保存 3D 场景，只是不能生成图片。', '每张图片收多少源力点，在“账号管理”的“套餐与收费”里设置。', draftFirst] },
    { key: 'models-3d', role: 'PRODUCTS', icon: 'product', text: '产品的 3D 外观，产品库和效果图共用', tools: ['rooftop-visual'],
      title: '3D模型库', help: ['产品详情、AI效果图和典型场景都用这一套模型。模型和产品按产品编号对应，一个模型可以给多个产品用。',
        '上传的模型会先在您的电脑上自动缩小，再保存。', '模型随安装包提供，发布后只下载有变化的部分，桌面端和网页端几分钟内更新。',
        '用户在“我的产品”里上传的模型只有自己能看到，不在这里。', draftFirst] },
    { key: 'scenes-3d', role: 'PRODUCTS', icon: 'scene', text: '知识库和 AI 回答里的 3D 场景',
      title: '3D场景', help: ['知识库文章和 AI 回答里可以打开的 3D 场景。可以改名、调整先后，或者先不给用户看。', draftFirst] },
    { key: 'twins-3d', role: 'PRODUCTS', icon: 'scene', text: '数据大屏里项目的 3D 孪生图，可指定给项目',
      title: '孪生图', help: ['数据大屏可以用项目的孪生图作画面，设备读数显示在图上。这里管理平台提供的示例，每个示例可以指定给几个项目。',
        '用户自己项目的孪生图，由用户在桌面端的“配置管理”里管理，保存在用户的账号里。这里只能查看有哪些，不能修改。', draftFirst] },
  ] },
  { key: 'accounts', title: '账号管理', icon: 'account', pages: [
    { key: 'accounts', role: 'OPERATIONS', icon: 'account', text: '注册用户的权益、余额和订单，处理提现和退款',
      title: '用户账号', help: ['“用户列表”里可以按版本权益、账号状态、注册时间筛选，也可以按名称、账号或手机号后四位查找。点“查看”能看到这位用户的订单、源力点、消费和推荐记录。',
        '用户在小程序里自己注册。只有没有微信的使用者，才需要点“开通账号”。',
        '点“赠送”可以直接给用户开通 OEM 或送源力点，用户得到的和自己购买的一样。本来要收的钱按当时售价记成赠送金，不算收款，也不给推荐人计推广收益。',
        '赠送可以按月，也可以长期有效。按月的到期后自动失效，没用完的源力点一起收回。用户用源力点时，先用赠送的，后用自己买的。',
        '在“赠送记录”里可以撤回赠送，只收回还没用掉的部分，用户自己付费买的不受影响，赠送金按收回的部分减少。只有总管理员可以赠送和撤回。',
        '“提现申请”：先给用户打款，再登记回单编号。退回后，金额回到用户的推广收益。', '“退款核对”：先在支付渠道退款，再到这里核对，用户的账户会自动更新。'] },
    { key: 'teams', role: 'OPERATIONS', icon: 'account', text: '团队版用户建立的团队：负责人、人数、名额和团队源力点',
      title: '团队', help: ['用户购买团队版后，在桌面端自己建立团队、发邀请码、安排管理员。成员在团队期间可以使用团队版的功能，退出后回到自己原来的版本。',
        '团队版自带 20 人，每加一档多 10 人。加档由负责人在这里调整。', '团队版到期后团队不会解散，成员暂时用不了团队功能，续费后恢复。',
        '团队源力点放在团队自己的钱包里。买团队版送多少点，在“套餐与收费”的“OEM 价格与推广佣金”里填；改之前就买了的团队不会自动补，在这里点“登记源力点”逐个登记，只有负责人能登记。'] },
    { key: 'build-templates', role: 'OPERATIONS', icon: 'settings', text: '工程记录和运维工单的环节模板：开工、新建工单时从这里选一套',
      title: '工程记录模板', help: ['分两组：工程记录的模板在项目开工时选，运维工单的模板在新建巡检、清洗、维修等工单时选。', '工程记录只做记录：每个环节一张表、现场照片和文件，不做进度、成本和审批。', '项目开工时选一套模板，环节复制到项目里；之后再改模板，不影响已经开工的项目。',
        '团队可以在桌面端把平台的模板改成自己的，也可以在环节里上传自己的表格（Word、Excel、PDF）。', '照片和文件不能删除，传错的只能标为作废。'] },
    { key: 'account-access', role: 'OPERATIONS', icon: 'settings', text: '各类用户能用哪些模块，云端项目的数量和保存时间，工程文件的空间',
      title: '用户权限与云端项目', help: ['先定几条共用规则，再给每个模块选一条，桌面端和网页端分开选。改一条规则，用到它的模块一起变。',
        '“可以使用”：能打开也能操作。“只能查看”：能打开页面，操作时提示登录、开通 OEM 或下载桌面端。“不显示”：入口也看不到。',
        '同时有几种身份的用户，按权限更多的一种计算。', '有些功能本身需要登录，有些页面在网页端只能展示，这些模块只列出能选的规则。',
        '云端项目超过保存时间后，用户不能再从云端打开，也不再占用数量。电脑上的项目不受影响。',
        '开通 OEM 后，还在云端的项目自动转为长期保存。OEM 到期后，已长期保存的项目不删除，新项目按注册用户的数量和时间计算。',
        '修改保存时间只影响之后保存的项目，已保存的项目到期时间不变；改为长期保存后，还没到期的项目也会长期保存。'] },
    { key: 'billing', role: 'OPERATIONS', icon: 'billing', text: '套餐价格、支付方式和按量扣费单价',
      title: '套餐与收费', help: ['套餐价格、支付方式和按量扣费的单价。修改后立即生效，请先核对。'] },
  ] },
  { key: 'customers', title: '客户管理', icon: 'company', pages: [
    { key: 'customer-today', role: 'CUSTOMERS', icon: 'clock', text: '新咨询、约好今天联系的客户和系统提醒',
      title: '今天要跟进', help: ['新咨询排在最前面，然后是约好今天联系的客户，最后是系统提醒：下单没付款、OEM 快到期、云端项目快满、很久没有使用。',
        '还没有负责人的客户，先点“领取”，再查看电话和写跟进。', '写下跟进内容并选好下次联系的日期，客户就从这里消失，到那天再出现。', '不需要联系时点“这次不用跟进”。'] },
    { key: 'customers', role: 'CUSTOMERS', icon: 'account', text: '注册用户和手工添加的客户，跟进记录和资料',
      title: '客户', help: ['所有注册用户都在这里，电话、微信和展会上认识的客户可以手工添加。', '业务人员看到自己负责的和还没有负责人的客户，负责人看到全部。',
        '电话是客户咨询时留下的，或者由同事录入。用户注册时验证的手机号只用于登录，这里不显示。查看电话会记入操作日志。',
        '手工添加的客户后来注册了账号，由负责人把两条记录合并，跟进记录都会保留。', '客户不希望再被联系时，在“资料”里勾选“不再联系”，以后不再提醒。'] },
    { key: 'customer-deals', role: 'CUSTOMERS', icon: 'finance', text: '每个商机谈到哪一步，预计金额是多少',
      title: '商机', help: ['客户想开通或购买的每一件事是一个商机。点客户名称可以修改进展和预计金额。', '没有成交时要选原因，方便以后总结。'] },
    { key: 'customer-settings', role: 'OWNER', icon: 'settings', text: '新咨询分给谁，商机步骤、客户标签和自动提醒',
      title: '分配与标签', help: ['选了新咨询的负责人，用户提交咨询后直接分给这位同事；不选时由同事自己领取，或由您分配。', '添加业务人员：在“系统管理”的“后台人员”里勾选“客户跟进”。',
        '还有商机停在某个步骤时，这个步骤不能删除。'] },
  ] },
  { key: 'knowledge', title: '知识库', icon: 'proposal', pages: [
    { key: 'knowledge', role: 'CONTENT', icon: 'proposal', text: '给用户看的文章和 AI 的回答依据',
      title: '知识库', help: ['给用户阅读的知识文章，也是 AI 回答问题的依据。', '可以分别决定一篇文章是否给用户看、是否给 AI 使用。'] },
  ] },
  { key: 'messages', title: '消息管理', icon: 'message', pages: [
    { key: 'notices', role: 'OPERATIONS', icon: 'notice', text: '用户端首页信息、更新公告、服务号自动回复、登录公告和联系方式',
      title: '首页与公告', help: ['用户端首页信息、更新公告、服务号自动回复、登录公告和平台联系方式。',
        '更新公告跟着桌面端下载页的版本号走，版本号在左侧“多端生成管理”里：换了新版本，旧版软件启动时自动弹出新公告，用户点“立即更新”开始更新。', '登录公告由您自己写，用户每次登录后弹出，适合活动和通知，不用再写版本更新。'] },
    { key: 'user-messages', role: 'OPERATIONS', icon: 'message', text: '到账、项目到期、文章和告警怎么发给用户',
      title: '用户消息', help: ['注册用户会收到四类消息：账户到账、项目到期（云端临时项目，以及项目的证照、保险、质保等）、文章和平台通知、能碳告警。每位用户在小程序里自己选择用小程序还是公众号接收，默认是小程序。',
        '所有消息都会留在小程序的“消息”里。要弹出微信通知，需要先在微信公众平台申请模板，再在这里选择。小程序通知每次都要用户同意，用户同意一次，微信只允许发一条。',
        '微信不允许公众号用模板发送文章和推广内容，所以文章只发到小程序。', '发送文章或通知后不能撤回，请先核对标题和内容。'] },
    { key: 'work-notices', role: 'OWNER', icon: 'notice', text: '每日运营情况、收款和系统提醒发到企业微信群',
      title: '企业微信通知', help: ['把每日运营情况、收款、提现申请和系统提醒发到企业微信群，给管理人员看。',
        '在企业微信群的设置里添加机器人，复制它的地址，粘贴到这里保存。地址相当于密码，保存后不再显示，请不要发给别人。', '每日运营情况统计的是前一天，按北京时间。'] },
  ] },
  { key: 'energy', title: '能碳管理', icon: 'iot', pages: [
    { key: 'energy-users', role: 'OPERATIONS', icon: 'iot', text: '每个用户建立了多少项目和园区', tools: ['iot'],
      title: '用户的能碳管理', help: ['每个用户都有自己的能碳管理，互相看不到。这里只显示数量和最近修改时间，不显示项目名称和用能数据。', '设备和读数保存在用户自己的电脑上，不会上传。'] },
    { key: 'energy', role: 'OPERATIONS', icon: 'company', text: '桌面端展示的示例项目和数据更新', tools: ['iot'],
      title: '示例项目', help: ['所有用户在桌面端都能看到的示例项目，以及它们的计量点和数据更新情况。示例和用户自己的项目分开。'] },
    { key: 'power-ledger', role: 'OPERATIONS', icon: 'billing', text: '每个项目发了多少电、用在哪里、属于谁，每 15 分钟记一笔', tools: ['iot'],
      title: '电碳台账', help: ['按电表的累计读数，每 15 分钟记一笔：发了多少电、现场用掉多少、存进储能多少、卖给电网多少，以及当时属于谁。', '记录带签名，写进去以后不能修改或删除；发现错误时另外增加一笔更正，原来的记录保留。每一天都可以下载凭证，用单独的核对工具在自己的电脑上核对。', '示例项目的公司和数据都是虚构的，用来试用。真实项目先登记资料，电表接入后才开始记账。', '台账是电量和权属的内部记录，不是绿证，也不能买卖。'] },
    { key: 'device-templates', role: 'OPERATIONS', icon: 'settings', text: '光伏、储能、充电桩和电表有哪些读数，各品牌型号怎么读', tools: ['iot'],
      title: '设备类型和模板', help: ['用户新增设备时先选设备类型，再选品牌型号，读数的名称、单位和地址就自动填好。运维模式和能碳模式用的是同一份读数。',
        '每种设备都有一份通用模板，只带读数名称和单位，地址由用户按说明书填写。', '填写品牌型号前请找到设备厂家的通讯说明书逐项核对。发布后桌面端自动更新，已接入的设备不变。'] },
  ] },
  { key: 'map', title: '电力地图管理', icon: 'energy-map', pages: [
    { key: 'map-grid', role: 'DATA', icon: 'cable', text: '全国变电站和输电线路，按地区和电压等级查找', section: '地图内容',
      title: '电网', help: ['变电站和输电线路。地图只显示大致位置和电压等级，不显示容量和运行数据。', '线路的走向来自公开的开放数据，只能随数据包导入，这里可以修改名称、电压等级和状态。', '修改后要到“数据更新和展示范围”发布，用户才能看到。'] },
    { key: 'map-plants', role: 'DATA', icon: 'pv', text: '火电、水电、风电、光伏等电站，各地分布式光伏合计', section: '地图内容',
      title: '电源', help: ['各类发电站。装机容量只能填给工商业分布式光伏，大型电厂的容量不能放在地图上。', '工商业分布式和户用光伏没有逐个电站的公开资料，在“地区合计”里按省、市、区县填写。', '核电站按规定不能标在地图上。核电装机在“地区合计”里按省、市、区县填写，只在左侧栏用文字显示。', '修改后要到“数据更新和展示范围”发布，用户才能看到。'] },
    { key: 'map-loads', role: 'DATA', icon: 'load', text: '工商业用电户、充电站，各地人口和用电量', section: '地图内容',
      title: '负荷', help: ['工商业用电户和充电站，以及各地人口、用电量和充电桩数量。', '人均用电量按同一地区的居民用电量和人口计算，不用填写。', '用户自己的项目不会进入这里。'] },
    { key: 'map-storage', role: 'DATA', icon: 'storage', text: '集中式和工商业储能电站，各地户用储能合计', section: '地图内容',
      title: '储能', help: ['集中式储能和工商业储能逐个登记，户用储能在“地区合计”里填写。', '修改后要到“数据更新和展示范围”发布，用户才能看到。'] },
    { key: 'map-companies', role: 'DATA', icon: 'company', text: '设备制造、投资开发、设计施工和运行服务公司', section: '地图内容',
      title: '产业链公司', help: ['新能源产业链上的公司，在地图上只显示到区县。', '对照国家企业信用信息公示系统和公司官网核对后，勾选“资料已核对”。没有核对的公司不会给用户看。', '电话只填公司公开的，不要填写个人手机号。公司要求撤下时，关闭“在地图上显示”，再发布。', '只写事实和来源，不评分，也不评价信用。'] },
    { key: 'map-sections', role: 'OWNER', icon: 'coupling', text: '节点电价、断面和主变容量，只给您逐个开通的账号看', section: '地图内容',
      title: '内部资料', help: ['这里的资料不进地图，也不随“发布地图”发出。没有开通的账号看不到，也不会知道有这些内容，OEM 和团队版也一样。', '在“开通账号”里查找用户，选择能看哪几类，可以设到期日。对方重新打开电力地图后，在左侧栏选一个省就能看到。', '只有负责人能打开这一页。', '断面和主变容量属于电力设施的数据，请先问清主管部门能不能保存，再导入。不需要时可以按类别全部删除。'] },
    { key: 'map-switch', role: 'OWNER', icon: 'settings', text: '在桌面端和网页端打开或关闭电力地图', section: '更新和管理',
      title: '显示开关', help: ['电力地图默认关闭。打开后固定显示在左侧导航栏，用户可以调顺序，不能隐藏。桌面端和网页端分开设置。', '关闭后没有入口，已经导入和发布的地图、内部资料和开通的账号都保留。', '这里和“用户权限与云端项目”里的电力地图是同一个设置。打开以后各类用户能看到多少，在“数据更新和展示范围”里设置。', '对外开放前，要先完成地图审核。'] },
    { key: 'map-release', role: 'DATA', icon: 'release', text: '导入和核对数据，发布地图，设置各类用户能看多少', section: '更新和管理', tools: ['energy-map'],
      title: '数据更新和展示范围', help: ['先导入表格或数据包，核对新增、变化和可能重复的内容，再导入，最后由负责人发布。发布前，用户看到的还是原来的地图。', '地图按省分开，用户看到哪里才下载哪里。发布后只有变化的省需要重新下载。',
        '各类用户能不能打开地图，由负责人在“显示开关”里设置；打开以后能看到多少，在这里的“展示范围”设置。', '对外开放前，要先完成地图审核。'] },
    { key: 'map-contributions', role: 'DATA', icon: 'account', text: '审核用户提交的电站、更正和公司资料', section: '更新和管理',
      title: '共建审核', help: ['用户提交的内容先在这里审核，通过后随下一次发布进入地图。'] },
  ] },
  { key: 'hall', title: '项目大厅管理', icon: 'scene', pages: [
    { key: 'hall', role: 'OWNER', icon: 'scene', text: '显示开关、演示账号，居间费怎么分、收款账户和示例项目',
      title: '项目大厅管理', help: ['项目大厅默认关闭，桌面端和网页端都没有入口。在“显示开关”里打开后，固定显示在左侧导航栏，用户可以调顺序，不能隐藏。', '只想给个别客户演示时，不用打开开关，在“演示账号”里找到要用的账号并打开，可以设到期日。', '显示开关和“用户权限与云端项目”里的项目大厅是同一个设置。',
        '打开开关的用户看到的是示例介绍；能发布、报价的真实流程只给“演示账号”里打开的账号。', '“大厅规则”里填角色、比例、技术服务费和收款账户，先保存草稿，再发布。已签约的项目按签约当天的规则，不受后来的修改影响。',
        '钱都由双方在银行转账，这里只登记，不在线收款。'] },
    { key: 'hall-projects', role: 'OPERATIONS', icon: 'table', text: '核实业主提交的项目，登记签约和完工，安排各个角色',
      title: '大厅项目', help: ['业主提交后先在这里核实：看资料、位置和容量对不对，再上架。退回时写明原因，业主改好后可以再提交。', '没交保证金、也没被业主邀请的人，只能看到“地区 + 类型 + 容量”和区县，看不到真实名称、位置、业主和资料。',
        '业主选定报价后，在这里登记签约，各角色的比例从这天起锁定。', '登记完工要等工程记录里的“并网验收”确认。', '角色的工作确认后，它的份额才能付。'] },
    { key: 'hall-money', role: 'FINANCE', icon: 'billing', text: '照银行流水登记保证金、居间费到账和付给各角色的钱',
      title: '到账和付款', help: ['照银行流水登记，每笔填流水号，同一个流水号不能登记两次。这里只登记，不会转账。', '保证金到账够了，对方马上能看到项目的真实资料。退回后，没选上的又看不到了，被业主选定的一方一直能看到。', '居间费每登记一次到账，先扣技术服务费，再按签约时锁定的比例分给各角色，写明最晚付款日。',
        '录错时点“冲销”，会加一笔相反的记录。已经付给角色的钱，要先冲销付款，再冲销到账。'] },
  ] },
  { key: 'settlement', title: '结算中心', icon: 'billing', pages: [
    { key: 'settlement', role: 'OWNER', icon: 'billing', text: '签了商业合同的客户：收费规则、合同和每月的技术服务费账单',
      title: '技术服务费结算', help: ['自己部署网站并签了商业合同的客户，除了授权费，还按他们在软件里收到的钱缴一定比例的技术服务费。', '先在“收费规则”里填档位，再在“客户合同”里给客户建合同并选上他们的网站。一家公司一份合同，可以有多个网站。',
        '对方的网站每天自动上报一次订单（订单号、金额、时间和退款），每月 2 日出上个月的账单。', '这里不经手钱：对方转账后，您在账单上记为已收款。', '每年保底：从合同第二年起，全年技术服务费不到授权费的一定比例时，在那一年最后一个月的账单里补足。比例在“收费规则”里填，填 0 就是不设。',
        '账单逾期够久后，“客户合同”里会出现“停用数据更新”，由您决定点不点，系统不会自动停；收到欠款后点“恢复”。', '想先看效果，可以在“客户合同”里生成一个虚构的示例客户，随时能删除。'] },
    { key: 'data-service', role: 'OWNER', icon: 'company', text: '按合同金额或融资金额收取的数据服务费，以及融资资料的核对页面',
      title: '数据服务和融资资料', help: ['业主在“项目档案”里生成融资资料，交给银行、融资租赁公司等。平台只留校验码，不保存资料内容。', '“数据服务合同”登记合同、应收和收款。钱由对方在银行转账，这里不收款。', '合同条款要先请律师确认。平台收的是数据服务费，不撮合投资、不承诺收益。', '签约后条款不能改；收款记错了点“记错了”，会加一笔相反的记录。',
        '“融资资料核对页面”默认不用登录，可以改成登录后才能核对。'] },
    { key: 'service-fee', role: 'OWNER', icon: 'finance', text: '本站按合同要缴的技术服务费，以及上报了哪些订单',
      title: '本站的技术服务费', help: ['本站如果和数据提供方签了商业合同，这里能看到合同、每月账单，以及上报的每一笔订单。', '只上报订单号、金额、付款时间和退款，不上报用户的姓名、手机号和买了什么。', '开票信息在这里填一次，对方收到款后按它开发票。', '没有签合同的网站不需要缴，也不会上报任何内容。'] },
  ] },
  { key: 'clients', title: '多端生成管理', icon: 'product', pages: [
    { key: 'clients', role: 'OWNER', icon: 'product', text: '生成桌面端安装包，生成和上传小程序',
      title: '多端生成管理', help: ['网页端、桌面端和小程序都在这里管理，名称和 LOGO 用“品牌设置”里的。', '桌面端：先在“生成设置”选好安装包带什么，保存后点“生成桌面端”，系统会放入本站的网址、名称和 LOGO。先下载试装，没有问题再发布到下载页。', '安装包不带基础数据时，用户登录后从本站获取。', '发布后，已经装了旧版的用户启动软件时会看到更新公告。', '小程序：按“小程序”一栏里的“上传步骤”做。前期设置只做一次，以后点“上传到微信”，再到微信公众平台设为体验版。'] },
  ] },
  { key: 'system', title: '系统管理', icon: 'settings', pages: [
    { key: 'publications', role: null, icon: 'release', text: '每类内容发布了多少、还有哪些草稿',
      title: '发布与同步', help: ['每类内容现在发布了多少、还有没有草稿没发布、最近一次更新是什么时候。', '发布后桌面端会自动更新，不需要用户操作。已保存的项目保持原来的结果。'] },
    { key: 'staff', role: 'OWNER', icon: 'account', text: '添加业务人员，选择能打开的内容',
      title: '后台人员', help: ['添加业务人员，选择他们能打开哪些菜单。', '业务人员可以修改和试算，发布、停用、删除需要负责人操作。'] },
    { key: 'logs', role: 'OWNER', icon: 'table', text: '谁在什么时候修改、发布或登录过',
      title: '操作与登录日志', help: ['谁在什么时候修改、发布或登录过。日志只能查看，不能修改。'] },
    { key: 'site-config', role: 'OWNER', icon: 'coupling', text: '管理员密码，微信、短信、收款账号，AI 模型，检查更新和文章同步',
      title: '系统配置', help: ['管理员密码、微信、短信、收款账号、AI 模型、检查更新的时间和公众号文章同步都在这里设置。没有填的功能不会出现，不影响其他功能。',
        '密钥保存后不再显示。需要更换时直接填新的，留空就保留原来的。', '保存微信、短信、收款、语音和效果图的账号后，网站会自动换上新的配置，大约半分钟，期间可能有几秒打不开。'] },
    { key: 'brand', role: 'OWNER', icon: 'company', text: '网站显示的名称和 LOGO',
      title: '品牌设置', help: ['网页、登录页、下载页、方案和通知里显示的名称和 LOGO。没有设置时用程序自带的。'] },
    { key: 'data-update', role: 'OWNER', icon: 'price', text: '下载最新的电价、气候、产品和知识库',
      title: '数据更新', help: ['从数据提供方下载基础数据。先全部下载并比对，没有问题才装入。', '您自己改过或新增的内容不会被换掉。想换回发放的数据时，在这里点“恢复”。', '没有授权码时只能下载一个省的示例数据。'] },
    { key: 'data-grants', role: 'OWNER', icon: 'table', text: '给其他网站开通电价、气候等数据',
      title: '数据授权', help: ['给部署了开源版的网站开通数据：选择类别、国家和地区、更新服务到期日，生成授权码发给对方。', '以后增加的国家不会自动加进已有的授权，需要时在“修改”里勾选。', '停用或更新服务到期后，对方不能再下载和更新，已有的数据照常使用。', '光伏参考值、修正系数和上调比例单独一项，不想给某个网站时可以取消。'] },
    { key: 'system-update', role: 'OWNER', icon: 'release', text: '更新到新版本，或退回上一个版本',
      title: '系统更新', help: ['有新版本时在这里更新。先下载并逐个比对文件，全部一致才更换版本；更换前自动备份数据，新版本检查不通过会自动换回原来的版本。', '退回只换程序，录入的数据都保留。只能退回到上一个版本。'] },
    { key: 'versions', role: 'OWNER', icon: 'release', text: '桌面端版本和后台服务情况',
      title: '版本状态', help: ['桌面端已发布的版本和后台服务的运行情况。'] },
  ] },
];

/** Pages and groups that moved into another one; their old addresses still open. */
export const movedPages: Readonly<Record<string, string>> = { settings: 'site-config', 'all-rules': 'all-plugins' };
export const adminPages = new Map(adminMenu.flatMap(group => group.pages.map(page => [page.key, { ...page, group }] as const)));

/** Pages that take effect as soon as they are saved, so only the owner can change them. */
export const savesDirectly: ReadonlySet<string> = new Set(['params-storage', 'params-wind', 'params-charging', 'params-diesel',
  'accounts', 'billing', 'notices', 'user-messages', 'energy', 'energy-users', 'power-ledger', 'hall', 'map-switch', 'settlement', 'data-service', 'service-fee', 'teams', 'build-templates']);

/** Daily work that colleagues do themselves; nothing here waits for a publication. */
export const worksDirectly: ReadonlySet<string> = new Set(['customer-today', 'customers', 'customer-deals']);

/** Pages of one role that take effect at once, without the owner. */
export const roleActs: ReadonlySet<string> = new Set(['hall-projects', 'hall-money']);

export type AdminPerson = Readonly<{ owner: boolean; roles: readonly AdminRole[] }>;
/** Before the person is known everything shows; the server decides what they may do in any case. */
export const mayOpen = (person: AdminPerson | null, page: MenuPage): boolean => !person || person.owner
  || (page.role !== 'OWNER' && (page.role === null || person.roles.includes(page.role)));
/** The address of a group's own page with its cards. A group with one page needs none. */
export const groupKey = (group: MenuGroup): string => `all-${group.key}`;
