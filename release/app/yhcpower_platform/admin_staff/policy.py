"""What each admin role may open and change. The admin menu uses the same role names."""
from __future__ import annotations

from dataclasses import dataclass
import re

ROLES = ("DATA", "RULES", "PRODUCTS", "CONTENT", "OPERATIONS", "CUSTOMERS", "FINANCE")
# Names of other modules may be read on every page, but not accounts, payments and customers.
CLOSED = ("OPERATIONS", "CUSTOMERS", "FINANCE")
OWNER = "OWNER"
SAFE_METHODS = {"GET", "HEAD", "OPTIONS"}
ID = r"[^/]+"

# First match wins: path below /api/v?/admin/, role, name shown in the log.
MODULES = [(re.compile(path), role, title) for path, role, title in (
    (r"(me|overview|publications)$", None, "首页"),
    (r"business-summary$", "OPERATIONS", "首页"),
    (r"(staff|operation-logs|system-health)(/|$)", OWNER, "后台人员"),
    (r"system-update(/|$)", OWNER, "系统更新"),
    (r"clients(/|$)", OWNER, "多端生成管理"),
    (r"data-grants(/|$)", OWNER, "数据授权"),
    (r"data-updates(/|$)", OWNER, "数据更新"),
    (r"(settlement|service-fee)(/|$)", OWNER, "结算中心"),
    (r"teams(/|$)", "OPERATIONS", "团队"),
    (r"build-templates(/|$)", "OPERATIONS", "工程记录模板"),
    (r"system/site-brand$", OWNER, "品牌设置"),
    (r"system/site-config(/|$)", OWNER, "系统配置"),
    (r"catalog/geo-grid(/|$)", "DATA", "行政区与电网"),
    (r"catalog/tou-plans(/|$)", "DATA", "分时时段"),
    (r"catalog/realtime-tariffs(/|$)", "DATA", "实时电价"),
    (r"catalog/retail-tou-tariffs/book(/|$)", "DATA", "居民电价"),
    (r"catalog/retail-tou-tariffs(/|$)", "DATA", "零售分时电价"),
    (r"catalog/proxy-tariff-rules(/|$)", "RULES", "单月电价推全年"),
    (r"catalog/proxy-tariffs(/|$)", "DATA", "代理购电价"),
    (r"catalog/mechanism-prices(/|$)", "DATA", "机制电价"),
    (r"catalog/province-carbon-references(/|$)", "DATA", "碳排放因子"),
    (r"catalog/esg-market-references(/|$)", "DATA", "参考价与碳价"),
    (r"catalog/storage-revenue-references(/|$)", "DATA", "储能收益参考"),
    (r"project-hall/listings(/|$)", "OPERATIONS", "项目大厅项目"),
    (r"project-hall/money(/|$)", "FINANCE", "项目大厅到账和付款"),
    (r"project-hall(/|$)", OWNER, "项目大厅管理"),
    (r"energy-map/private(/|$)", OWNER, "电力地图内部资料"),
    (r"energy-map(/|$)", "DATA", "电力地图"),
    (r"data-imports(/|$)", "DATA", "表格导入"),
    (r"(catalog|catalog-import|data-capabilities)(/|$)", "DATA", "基础数据"),
    (r"weather-reference-hours(/|$)", "DATA", "风光资源"),
    (r"post-review(/|$)", "DATA", "后评估汇总"),
    (r"calculation-rules/REGION_DATA(/|$)", "DATA", "地区取数规则"),
    (r"calculation-rules/GRID_CAPACITY(/|$)", "RULES", "用电与接入容量"),
    (r"calculation-rules/ACCOUNT_ACCESS(/|$)", "OPERATIONS", "用户权限与云端项目"),
    (r"(calculation-rules/MODELS_3D|models-3d)(/|$)", "PRODUCTS", "3D 模型库"),
    (r"calculation-rules/SCENES_3D(/|$)", "PRODUCTS", "3D 场景"),
    (r"(calculation-rules/TWINS_3D|twins-3d)(/|$)", "PRODUCTS", "孪生图"),
    (r"calculation-rules/VISUAL_3D(/|$)", "PRODUCTS", "AI 效果图"),
    (r"calculation-rules/DEVICE_TEMPLATES(/|$)", "OPERATIONS", "设备类型和模板"),
    (r"calculation-rules(/|$)", "RULES", "测算规则"),
    (r"(load-policy|load-configurations)(/|$)", "RULES", "排班与负荷"),
    (r"system/(simulation-presets|coupled-parameter-suites|simulation-preview-defaults|storage-threshold-settings)(/|$)", "RULES", "测算参数"),
    (r"system/financial-capabilities(/|$)", "RULES", "财务税率"),
    (r"system/optimization-plugins(/|$)", "RULES", "寻优与敏感性"),
    (r"products(/|$)", "PRODUCTS", "产品"),
    (r"product-scenes(/|$)", "PRODUCTS", "应用场景"),
    (r"wind-parameters(/|$)", "PRODUCTS", "风机参数"),
    (r"proposal-catalog(/|$)", "CONTENT", "方案模板与企业信息"),
    (r"knowledge(/|$)", "CONTENT", "知识库"),
    (r"system/ai-rules(/|$)", "CONTENT", "AI 问答规则"),
    (r"system/assistant-flows(/|$)", "CONTENT", "AI 办事流程"),
    (r"system/data-recognition-plugins(/|$)", "CONTENT", "资料识别规则"),
    (r"(account-access|cloud-projects)(/|$)", "OPERATIONS", "用户权限与云端项目"),
    (r"(product-accounts|account-management)(/|$)", "OPERATIONS", "用户账号"),
    (r"system/(payment|consumption-billing)(/|$)", "OPERATIONS", "套餐与收费"),
    (r"system/(platform-contact|desktop-home-info|login-announcement|update-notice|download-channels|service-account-replies)(/|$)", "OPERATIONS", "首页与公告"),
    (r"customers(/|$)", "CUSTOMERS", "客户管理"),
    (r"work-notices(/|$)", OWNER, "企业微信通知"),
    (r"user-messages(/|$)", "OPERATIONS", "用户消息"),
    (r"messages(/|$)", "OPERATIONS", "到期提醒"),
    (r"power-ledger(/|$)", "OPERATIONS", "电碳台账"),
    (r"(energy-workspaces|system/energy-simulators)(/|$)", "OPERATIONS", "能碳管理"),
    (r"", OWNER, "系统配置"),
)]

# Reading these never changes anything, whatever the method.
TRIAL = re.compile(r"(^|/)([a-z-]*preview|validate)$")
# Drafts, which nobody outside the admin site sees until the owner publishes them.
DRAFTS = [re.compile("(" + "|".join(methods) + ") " + path + "$") for methods, path in (
    (("PUT", "POST"), rf"calculation-rules/{ID}/(draft|discard|restore)"),
    (("POST",), r"models-3d/files"),
    (("PUT",), r"(load-policy|catalog/retail-tou-tariffs/book)/draft"),
    (("DELETE",), rf"catalog/retail-tou-tariffs/book/drafts/{ID}"),
    (("PUT",), rf"system/(simulation-presets/{ID}/{ID}|(coupled-parameter-suites|financial-capabilities|optimization-plugins|data-recognition-plugins|assistant-flows)/{ID}|ai-rules)"),
    (("PUT",), rf"proposal-catalog/{ID}/{ID}"),
    (("PUT",), rf"knowledge/articles/{ID}"),
    (("POST",), r"products"), (("PUT",), rf"products/{ID}"),
    (("POST",), r"product-scenes/configurations"),
    (("PUT",), rf"product-scenes/({ID}|{ID}/methods|configurations/{ID})"),
    (("PUT",), rf"(weather-reference-hours|wind-parameters)/{ID}"),
    (("POST",), rf"catalog/({ID}|{ID}/month-range/(create|drafts)|realtime-tariffs/nodes/drafts|{ID}/{ID}/copy)"),
    (("DELETE",), rf"catalog/{ID}/month-range/drafts/{ID}"),
    (("PUT",), rf"catalog/({ID}/{ID}|proxy-tariffs/v22/drafts/{ID})"),
    (("POST",), rf"catalog/proxy-tariffs/v22/{ID}/draft"),
    (("PUT",), rf"catalog-import/candidates/{ID}/review-draft"),
    (("POST",), rf"data-imports/batches/{ID}/submit"),
    (("DELETE",), rf"data-imports/batches/{ID}"),
    (("POST",), rf"energy-map/(items|companies|batches|batches/{ID}/apply)"), (("PUT",), rf"energy-map/((items|companies)/{ID}|figures)"),
    (("DELETE",), rf"energy-map/(items/{ID}|figures/{ID}/{ID}|batches/{ID})"),
)]
# Following up customers is daily work: nothing is published, so colleagues do it themselves. Assigning, merging,
# exporting and the settings stay with the owner. The names are what the log shows.
CUSTOMER = r"customers/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}"
CUSTOMER_WORK = [(re.compile(path + "$"), action) for path, action in (
    (r"POST customers", "添加客户"), (rf"PUT {CUSTOMER}", "修改客户资料"), (rf"POST {CUSTOMER}/claim", "领取客户"),
    (rf"POST {CUSTOMER}/notes", "写跟进"), (rf"POST {CUSTOMER}/dismiss", "这次不用跟进"), (rf"POST {CUSTOMER}/deals", "新增商机"),
    (rf"PUT {CUSTOMER}/deals/{ID}", "修改商机"), (rf"POST {CUSTOMER}/phone", "查看电话"), (rf"POST {CUSTOMER}/message", "发送消息"),
)]
# 项目大厅: verifying a project and writing down what the bank statement says is the daily work of these two roles.
HALL = r"project-hall/(listings|money)/[0-9a-f-]{36}"
HALL_WORK = [(re.compile(path + "$"), action) for path, action in (
    (rf"POST {HALL}/check", "核实项目"), (rf"POST {HALL}/choose", "选定示例报价"), (rf"POST {HALL}/sign", "登记签约"), (rf"POST {HALL}/complete", "登记完工"), (rf"POST {HALL}/end", "结束项目"),
    (rf"POST {HALL}/withdraw", "撤回项目"), (rf"POST {HALL}/operator", "确认运营机构工作"), (rf"(POST|PUT|DELETE) {HALL}/roles(/{ID})?", "修改项目角色"),
    (rf"POST {HALL}/deposits", "登记保证金到账"), (rf"POST {HALL}/deposits/back", "登记保证金退回"), (rf"POST {HALL}/receipts", "登记居间费到账"), (rf"POST {HALL}/payouts", "登记付款"),
    (rf"POST {HALL}/lines/{ID}/back", "冲销登记"),
)]
CUSTOMER_OWNER = [(re.compile(path + "$"), action) for path, action in (
    (rf"PUT {CUSTOMER}/assign", "分配客户"), (rf"POST {CUSTOMER}/merge", "合并客户"), (r"POST customers/export", "导出客户"),
    (r"PUT customers/settings", "修改分配与标签"),
)]
ACTIONS = {"publish": "发布", "stop": "停用", "inactivate": "停用", "remove": "移除", "restore": "恢复", "withdraw": "撤回", "points": "登记团队源力点",
           "discard": "撤回草稿", "copy": "复制为草稿", "rollback": "回退", "archive": "归档", "maintenance": "维护", "broadcast": "发送消息", "test": "试发",
           "confirm": "确认导入", "gifts": "赠送", "revoke": "撤回赠送", "submit": "提交导入", "revert-preview": "准备撤回", "run": "立即同步", "check": "检查新版本", "generate": "生成桌面端", "options": "更改生成设置", "link": "下载试装", "update": "更新系统", "stable": "发布到正式服", "route": "更换下载线路", "keep": "更改保留数量", "limits": "更改备用下载的限制", "code": "更换授权码", "month-range": "删除", "current-delete": "删除", "monthly-stop": "停用"}


@dataclass(frozen=True)
class Person:
    user_id: str
    name: str
    owner: bool = False
    roles: tuple[str, ...] = ()

    def view(self):
        return {"userId": self.user_id, "displayName": self.name, "owner": self.owner, "roles": list(self.roles)}


def admin_path(path: str) -> str | None:
    match = re.fullmatch(r"/api/v[12]/admin/(.+?)/?", path)
    return match[1] if match else None


def module(path: str) -> tuple[str | None, str]:
    return next((role, title) for pattern, role, title in MODULES if pattern.match(path))


def refusal(person: Person, method: str, path: str) -> str | None:
    """Why this person may not make this request; anything unlisted stays with the owner."""
    if person.owner:
        return None
    below = admin_path(path)
    if below is None:
        # Published data and the person's own sign-in.
        return None if method in SAFE_METHODS or path.startswith("/api/v2/admin-access/") else "ADMIN_OWNER_REQUIRED"
    role, _ = module(below)
    if role == OWNER:
        return "ADMIN_OWNER_REQUIRED"
    trial = method == "POST" and TRIAL.search(below) is not None
    if role is not None and role not in person.roles:
        return None if method in SAFE_METHODS and role not in CLOSED else "ADMIN_ROLE_REQUIRED"
    if method in SAFE_METHODS or trial or any(p.match(f"{method} {below}") for p in DRAFTS) \
            or any(p.match(f"{method} {below}") for p, _ in CUSTOMER_WORK + HALL_WORK):
        return None
    return "ADMIN_OWNER_REQUIRED"


def change(method: str, path: str) -> tuple[str, str, str] | None:
    """(module, action, target) for the log, or None when nothing was changed."""
    below = admin_path(path)
    if below is None or method in SAFE_METHODS or (method == "POST" and TRIAL.search(below)):
        return None
    action = next((name for pattern, name in CUSTOMER_WORK + CUSTOMER_OWNER + HALL_WORK if pattern.match(f"{method} {below}")), None) \
        or ACTIONS.get(below.rsplit("/", 1)[-1])
    if action is None:
        action = "撤回导入" if method == "DELETE" and below.startswith("data-imports/") else "撤回草稿" if method == "DELETE" and "/drafts/" in below else "删除" if method == "DELETE" else (
            "保存草稿" if any(p.match(f"{method} {below}") for p in DRAFTS) else "修改")
    return module(below)[1], action, below[:300]
