import type { ProposalDocument, ProposalSection } from './proposalRender'

/** The approved V6 narrative positions, not a mandatory number of pages. */
export const proposalMasterChapters = ['封面', '方案目录', '执行摘要', '项目背景', '用电与负荷', '价格与计费',
  '气候资料与来源', '资源图表', '技术配置与比选', '典型日运行', '关键量校验', '经济性',
  '实施路径', '风险应对', '结论与下一步', '公司介绍与项目案例', '品牌设置与定制'] as const

export function proposalChapterLabel(title: string): string {
  if (/公司|案例|出具方|投资方/.test(title)) return '企业展示'
  if (/气候|资源/.test(title)) return '气候资源'
  if (/配置|装机|系统实现/.test(title)) return '技术配置'
  if (/单日|典型日/.test(title)) return '典型日运行'
  if (/用电|负荷|计量点/.test(title)) return '用电与负荷 · 价格与计费'
  if (/投资|收益|合作/.test(title)) return '经济性'
  if (/首年|运营|运行|汇总/.test(title)) return '运行表现'
  if (/概况|基本信息/.test(title)) return '项目背景'
  return title
}

/** Editorial instructions only. Never generates a recommendation or business value. */
export function proposalBookSections(document: ProposalDocument): ProposalSection[] {
  const sections = [...document.sections]
  const titleExists = (title: string) => sections.some(section => section.title === title)
  const guidance: ProposalSection[] = [
    { title: '实施路径', paragraphs: ['先核实用能与接入条件，再确认商务边界和工程实施安排。'],
      table: { columns: ['节点', '需要核对的事项'], rows: [
        ['资料与边界', '逐点确认计量点、账单、负荷覆盖与本次方案边界。'],
        ['现场与接入', '复核现场条件、设备布置与接入限制；适用的专业设计由项目实际确认。'],
        ['合同与复算', '核设备报价、价格与合同口径；条件变化后通过原测算流程生成下一版。'],
        ['工程实施', '设计、审批和施工计划以现场核实及项目确认结果为准。'],
      ] } },
    { title: '风险应对', paragraphs: ['负荷、价格和现场条件变化可能影响配置与收益，应在实施前逐项复核。'],
      table: { columns: ['待核事项', '可能影响', '下一步'], rows: [
        ['计量归属与数据覆盖', '用能基准与结果适用范围', '逐点补齐资料并核对账单和负荷。'],
        ['现场条件与接入边界', '配置容量、运行约束与实施条件', '结合现场及接入要求复核。'],
        ['价格、投资与合同', '收益、现金流与双方权益', '核对实际来源及合同，缺项不作为已测算结论。'],
      ] } },
    { title: '结论与下一步', paragraphs: [
      '本方案用于评估当前配置的用能表现及投资经济性，实施以现场、接入和合同条件确认为前提。',
      '下一步：完成数据与设备核对、现场勘察和商务确认；条件变化时更新方案评估。',
    ] },
  ].filter(section => !titleExists(section.title))
  const issuerAt = sections.findIndex(section => /^(公司介绍|项目案例|方案出具方|投资方与案例)$/.test(section.title))
  sections.splice(issuerAt < 0 ? sections.length : issuerAt, 0, ...guidance)
  if (!sections.some(section => /公司介绍|投资方与案例/.test(section.title))) {
    sections.push({ title: '公司介绍', paragraphs: ['未提供本次方案的公司介绍。请在产品内选择并确认可对外展示的企业资料。'] })
  }
  if (!sections.some(section => /案例/.test(section.title))) {
    sections.push({ title: '项目案例', paragraphs: ['未提供经确认可对外展示的项目案例，本方案不引用样例案例或图片。'] })
  }
  if (document.footer) sections.push({ title: '方案版本与出具信息', paragraphs: [document.footer] })
  if (!titleExists('品牌设置与定制')) sections.push({ title: '品牌设置与定制', paragraphs: [
    '产品内设置：工具库 → 企业信息及名片管理 → 我的企业，维护企业名称、LOGO、简介、案例和业务员资料。',
    '项目方案：出具方与模板 → 出具公司，选择已确认的企业与业务员，预览后再导出。菜单与可用范围以本版本和账号权限为准。',
  ], table: { columns: ['企业定制方向', '范围说明'], rows: [
    ['企业专属模板', '封面、章节、图表样式、品牌与案例页。'],
    ['企业测算规则', '按企业确认的业务需求另行定义测算规则、指标与校验口径。'],
    ['企业 AI 数字底座', '按企业范围接入数据、测算服务与权限，复用同一业务流程。'],
  ] }, afterMetrics: { title: '定制说明', lines: ['以上是定制方向，具体范围按企业需求确认，不表示本项目已开通或部署相关服务。'] } })
  return sections
}
