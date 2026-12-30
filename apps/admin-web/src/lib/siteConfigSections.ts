import type { ModuleIcon } from '../../../../packages/ui-components/src/moduleIcons';
import type { CheckResult, SectionKey } from '../api/siteConfig';

/** What the owner reads on the page 系统配置. The server knows the same fields (site_config.py) and checks them. */
export type ConfigField = Readonly<{ name: string; label: string; hint?: string; secret?: boolean; optional?: boolean; long?: boolean;
  /** Can be read from a picture of a QR code. */
  qr?: boolean;
  /** Has no meaning on a test site. */
  publicSite?: boolean;
  choices?: readonly (readonly [value: string, label: string])[] }>;
/** Where the section stands on the page. */
export type ConfigGroup = 'login' | 'payment' | 'ai' | 'files';
export type ConfigSection = Readonly<{ group: ConfigGroup; key: Exclude<SectionKey, 'verification' | 'loginCode'>; title: string; icon: ModuleIcon; use: string; where: string; link?: Readonly<{ text: string; address: string }>; address?: string; check?: boolean; fields: readonly ConfigField[] }>;

export const configSections: readonly ConfigSection[] = [
  { group: 'login', key: 'mini', title: '微信小程序', icon: 'geo', use: '用户扫码登录和注册，业务人员登录总后台。', where: '微信公众平台，小程序的“开发管理”里。', check: true, fields: [
    { name: 'appId', label: '小程序编号（AppID）', hint: '以 wx 开头' }, { name: 'appSecret', label: '小程序密钥（AppSecret）', secret: true }] },
  { group: 'login', key: 'miniUpload', title: '小程序上传密钥', icon: 'release', use: '在“多端生成管理”里直接把小程序上传到微信。', where: '微信公众平台，小程序的“开发管理”，“小程序代码上传”。生成密钥后，把这台服务器的公网 IP 加入那里的 IP 白名单。', fields: [
    { name: 'privateKey', label: '代码上传密钥', secret: true, long: true, hint: '用记事本打开下载的 private.….key 文件，复制全部内容' },
    { name: 'testOrigin', label: '测试网站的网址', optional: true, publicSite: true, hint: '有测试网站时填写，以 https:// 开头，不能是本站。填写并重新上传后，体验版连接测试网站，正式版连接本站' }] },
  { group: 'login', key: 'official', title: '微信公众号', icon: 'notice', use: '关注后自动回复，公众号通知。', where: '微信公众平台，公众号的“设置与开发”里。', address: '消息推送地址', check: true, fields: [
    { name: 'appId', label: '公众号编号（AppID）', hint: '以 wx 开头' }, { name: 'appSecret', label: '公众号密钥（AppSecret）', secret: true },
    { name: 'token', label: '消息推送的 Token', secret: true, optional: true, hint: '需要自动回复时填写，和下一项一起填' },
    { name: 'encodingAesKey', label: '消息加解密密钥（EncodingAESKey）', secret: true, optional: true },
    { name: 'profileUrl', label: '公众号主页地址', optional: true, hint: '以 https://mp.weixin.qq.com/ 开头' }] },
  { group: 'login', key: 'sms', title: '短信验证码', icon: 'message', use: '验证用户的手机号。', where: '阿里云“号码认证服务”的“短信认证”。', fields: [
    { name: 'accessKeyId', label: 'AccessKey ID' }, { name: 'accessKeySecret', label: 'AccessKey Secret', secret: true },
    { name: 'signName', label: '短信签名' }, { name: 'templateCode', label: '模板编号' }] },
  { group: 'login', key: 'filing', title: '网站备案号', icon: 'proposal', use: '显示在网页端、产品介绍页和下载页的最下面，点击打开工信部备案网站。', where: '域名备案通过后的短信或邮件，或者工信部备案网站 beian.miit.gov.cn 的“ICP备案查询”。服务器不在中国大陆的，不用填写。', fields: [
    { name: 'number', label: 'ICP备案号', hint: '填网站的备案号，例如 京ICP备12345678号-1' }] },
  { group: 'files', key: 'map', title: '地图', icon: 'geo', use: '数据大屏和新能源地图的底图，使用国家的天地图。不填写时，大屏显示 3D 图，不显示地图。', where: '天地图网站的“开发资源”，用单位名义注册并认证后，在控制台新建应用，类型选“浏览器端”。桌面端没有固定网址，新建时域名白名单请留空。',
    link: { text: '打开天地图', address: 'https://www.tianditu.gov.cn' }, fields: [
      { name: 'key', label: '应用密钥（tk）', hint: '32 个字符，由数字和小写字母组成' },
      { name: 'approval', label: '审图号', hint: '在天地图网站的页面最下面，例如 GS(2024)1234号。会和地图一起显示，这是法规要求' }] },
  { group: 'payment', key: 'wechatPay', title: '微信支付', icon: 'finance', use: '用户用微信扫码付款。', where: '微信支付商户平台的“API 安全”。', address: '付款结果通知地址', fields: [
    { name: 'mchid', label: '商户号' }, { name: 'appid', label: '绑定的公众号或小程序编号', hint: '以 wx 开头' }, { name: 'merchantSerial', label: '商户证书序列号' },
    { name: 'platformPublicKeyId', label: '微信支付公钥编号', hint: '以 PUB_KEY_ID_ 开头' }, { name: 'apiV3Key', label: 'APIv3 密钥', secret: true, hint: '32 个字符' },
    { name: 'merchantPrivateKey', label: '商户私钥', secret: true, long: true, hint: '打开 apiclient_key.pem，复制全部内容' },
    { name: 'platformPublicKey', label: '微信支付公钥', secret: true, long: true, hint: '打开 pub_key.pem，复制全部内容' }] },
  { group: 'payment', key: 'alipay', title: '支付宝', icon: 'billing', use: '用户用支付宝付款。', where: '支付宝开放平台的应用详情。', address: '付款结果通知地址', fields: [
    { name: 'appId', label: '应用编号（APPID）' }, { name: 'sellerId', label: '商家编号（PID）', hint: '以 2088 开头' },
    { name: 'appPrivateKey', label: '应用私钥', secret: true, long: true },
    { name: 'alipayPublicKey', label: '支付宝公钥', secret: true, long: true, hint: '支付宝显示的那一个，不是应用公钥' }] },
  { group: 'payment', key: 'virtualPay', title: '小程序内付款', icon: 'price', use: '用户在小程序里充值、开通版本和加购云端项目。', where: '微信公众平台，小程序的“虚拟支付”，“基本配置”。', check: true, fields: [
    { name: 'offerId', label: '应用编号（OfferID）' }, { name: 'appKey', label: '应用密钥（AppKey）', secret: true, hint: '微信给了现网和沙箱两个，要和“使用环境”选的一致' },
    { name: 'environment', label: '使用环境', choices: [['live', '正式收款'], ['sandbox', '沙箱测试']] }] },
  { group: 'ai', key: 'voice', title: '语音输入', icon: 'load', use: '把说的话变成文字。', where: '腾讯云“访问管理”的 API 密钥，需要开通语音识别。', fields: [
    { name: 'secretId', label: 'SecretId' }, { name: 'secretKey', label: 'SecretKey', secret: true }] },
  { group: 'ai', key: 'render', title: 'AI 效果图', icon: 'rooftop-visual', use: '把摆好的 3D 场景变成写实图片。', where: '火山引擎“火山方舟”的 API Key。', fields: [
    { name: 'apiKey', label: 'API Key', secret: true }] },
  { group: 'files', key: 'storage', title: '对象存储', icon: 'release', use: '每日备份会再存一份到备份存储桶，保留 30 天。桌面端安装包和升级文件发布后自动放到下载存储桶，不占用服务器带宽。填写加速域名后，下载更快，流量也更便宜。', where: '腾讯云“对象存储 COS”的存储桶列表，和“访问管理”的 API 密钥。两个存储桶都用“私有读写”，在同一个地域，最好也和服务器同一个地域。', check: true, fields: [
    { name: 'bucket', label: '备份存储桶', hint: '带后面的数字，例如 backup-1250000000。里面有数据库备份，不要给它设置加速域名' }, { name: 'region', label: '所在地域', hint: '例如 ap-guangzhou' },
    { name: 'downloadBucket', label: '下载存储桶', optional: true, hint: '放安装包和升级文件，例如 download-1250000000。不填时和备份放在一起；使用加速域名时必须填写，并且不能和备份存储桶相同' },
    { name: 'secretId', label: 'SecretId' }, { name: 'secretKey', label: 'SecretKey', secret: true, hint: '只需要给上面两个存储桶的读写权限' },
    { name: 'cdnDomain', label: '加速域名', optional: true, hint: '腾讯云 CDN 里以下载存储桶为源站的域名，例如 dl.example.com，不带 https' },
    { name: 'cdnKey', label: '加速域名的鉴权密钥', secret: true, optional: true, hint: 'CDN 的“访问控制 → 鉴权配置”，选 TypeA，参数名 sign，有效时间 7200 秒' }] },
  { group: 'files', key: 'signing', title: '代码签名', icon: 'proposal', use: '生成桌面端安装包时自动签名，Windows 会显示证书上的公司名称。不填写时，安装包不签名。', where: 'Certum 的 SimplySign 云端代码签名证书。用激活手机应用时的那张二维码图片，手机里的 6 位数字不能代替。没有保存过图片的，请证书持有人联系 Certum 客服重置，出现二维码时先截图，再用手机扫一次。', check: true, fields: [
    { name: 'email', label: 'SimplySign 登录邮箱' },
    { name: 'secret', label: '激活二维码里的密钥', secret: true, qr: true, hint: '选择二维码图片会自动读出，图片不会上传。拿到它就能用这张证书签名，请不要发给别人' }] },
  { group: 'files', key: 'publish', title: '发布到正式服', icon: 'release', use: '在“系统更新”里把测试服试好的版本发布给正式服。这个令牌只能启动开源仓库的自动发布，不能改源码，也看不到签名密钥。',
    where: '点下面的链接，用开源仓库的 GitHub 账号登录。名称、有效期和权限已经填好，只要在“Repository access”选“Only select repositories”，再选 YHCPowerOS，然后点最下面的“Generate token”，复制 github_pat_ 开头的一串。有效期一年，到期后再做一个换上。',
    link: { text: '打开 GitHub 新建令牌', address: 'https://github.com/settings/personal-access-tokens/new?name=YHCPowerOS-publish&description=YHCPowerOS+test+site&target_name=YHCPower123&expires_in=365&actions=write' }, check: true, fields: [
      { name: 'token', label: '发布令牌', secret: true, hint: '以 github_pat_ 开头。只填在这里，请不要发给别人' }] },
];

export const checkWords: Readonly<Record<CheckResult, string>> = {
  OK: '核对通过，编号和密钥正确。',
  APP_ID: '微信说这个编号不对。',
  APP_SECRET: '微信说密钥不对，请重新复制，或在微信平台重置密钥。',
  ADDRESS_NOT_ALLOWED: '编号和密钥能对上，但微信不允许这台服务器访问。请在微信平台的“IP 白名单”里加上服务器的公网 IP。',
  NO_ANSWER: '暂时没有得到微信的明确回答，请稍后再试。',
  VIRTUAL_OK: '应用密钥正确。微信不提供应用编号（OfferID）的核对，请自己再对一遍。',
  VIRTUAL_KEY: '微信说应用密钥不对。请核对复制的是现网还是沙箱的 AppKey，要和选的使用环境一致。',
  VIRTUAL_NOT_OPEN: '密钥正确，但微信说虚拟支付的商户资料还没有完成，请到微信公众平台的“虚拟支付”查看进度。',
  VIRTUAL_MINI_MISSING: '请先填写“微信小程序”的编号和密钥，再来核对。',
  STORAGE_KEY: '腾讯云不接受这个密钥，或者密钥没有备份存储桶的读写权限。',
  STORAGE_BUCKET: '腾讯云找不到备份存储桶，请核对名称和地域。',
  STORAGE_NO_ANSWER: '暂时没有得到腾讯云的明确回答，请稍后再试。',
  STORAGE_DOWNLOAD_KEY: '备份存储桶可以使用，但这个密钥没有下载存储桶的读写权限。请在腾讯云“访问管理”里加上。',
  STORAGE_DOWNLOAD_BUCKET: '备份存储桶可以使用，但腾讯云找不到下载存储桶。请核对名称，两个存储桶要在同一个地域。',
  STORAGE_CDN_KEY: '存储桶可以使用，但加速域名不接受这个鉴权密钥。请核对密钥，并确认选的是 TypeA、参数名是 sign。',
  STORAGE_CDN_SOURCE: '存储桶可以使用，但加速域名读不到里面的文件。请核对源站是不是下载存储桶，并打开“私有存储桶访问”。',
  STORAGE_CDN_OPEN: '加速域名没有打开鉴权，任何人都能反复下载，会产生费用。请先在 CDN 里打开鉴权，再试一次。',
  STORAGE_CDN_NO_ANSWER: '存储桶可以使用，但加速域名暂时打不开。刚设置好的域名要等几分钟，还不行时请核对域名解析和 HTTPS 证书。',
  SIGN_OK: '登录成功，找到了可以使用的代码签名证书。以后生成的安装包会自动签名。',
  SIGN_LOGIN: 'Certum 没有接受登录。请核对邮箱和二维码：重置过激活以后，旧的二维码不能再用。',
  SIGN_NO_CERTIFICATE: '登录成功，但这个账号里没有代码签名证书。',
  SIGN_EXPIRED: '登录成功，但证书已经过期，请先续期。',
  SIGN_NO_ANSWER: '暂时没有得到 Certum 的明确回答，请稍后再试。',
  SIGN_PROGRAM_MISSING: '已保存。签名工具随桌面程序一起下载，请先到“多端生成管理”生成一次 0.2.34 或更新的安装包。',
  PUBLISH_OK: '核对通过，可以在“系统更新”里发布到正式服。',
  PUBLISH_TOKEN: 'GitHub 不接受这个令牌，可能没有复制完整，或者已经到期。',
  PUBLISH_RIGHTS: '令牌能登录，但不能启动发布。请核对选中的仓库是 YHCPowerOS，权限里的 Actions 是 Read and write。',
  PUBLISH_NO_ANSWER: '暂时没有得到 GitHub 的明确回答，请稍后再试。',
};
