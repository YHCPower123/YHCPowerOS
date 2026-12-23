/** Presentation for application-owned notices only. Never rewrite user text or project data. */
export function projectConversationMessage(value:string):string{
 const text=value.replace(/[（(]错误码[：:][^）)]*[）)]/g,'').trim();
 if(/持久化入口|项目级合计.*入口/.test(text))return '已识别为全厂合计，暂不能采用到单个计量点。';
 if(/COUPLING_|SCENE_PREVIEW_|BILL_ZIP_|PROJECT_[A-Z_]+|(?:[A-Z]:\\|file:\/\/)|\bat\s+\S+\.(?:ts|js|rs):\d/.test(text))return '这次操作未完成，资料仍保留，请重试。';
 return text.replace(/此区块/g,'这部分资料').replace(/原区块/g,'原资料').replace(/其他区块/g,'其他资料').replace(/列映射/g,'数据对应关系').replace(/本机原生测算/g,'项目测算').replace(/原生测算/g,'项目测算').replace(/资料识别需要更新，请更新数据后重试。|资料识别需要更新，请更新数据后重试。/g,'暂时无法读取这份资料，请更新资料后重试。');
}
