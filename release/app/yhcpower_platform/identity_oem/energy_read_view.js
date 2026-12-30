// Read-only widget for an authenticated workspace. The caller owns account and
// site selection and must close this view when either changes. No client tokens.
export function mountEnergyReadView(container, read) {
  const root = container.attachShadow({mode:'open'});
  let generation = 0, closed = false;
  const el = (name, text, classes) => {
    const item = document.createElement(name);
    if (text !== undefined) item.textContent = text;
    if (classes) item.className = classes;
    return item;
  };
  const date = t => new Date(t * 1000).toLocaleString('zh-CN', {hour12:false});
  const sheet = el('style', `
    :host{display:block;container-type:inline-size;font:14px/1.55 system-ui;color:#17364a}
    section{padding:18px;border-radius:14px;background:#f1f6f9}
    header,article>div{display:flex;flex-wrap:wrap;gap:8px;justify-content:space-between;align-items:center}
    h2,h3{margin:0;line-height:1.4} h2{font-size:21px}h3{font-size:16px}
    small{color:#50677e}button{background:#0768a2;border:0;color:#fff;border-radius:8px;padding:9px 17px;cursor:pointer}
    main{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,310px),1fr));gap:12px;margin-top:16px}
    article{padding:16px;background:#fff;border-radius:10px;min-width:0;overflow-wrap:anywhere}
    article>div{padding:10px 0;border-top:1px solid #e1ecf1;margin-top:10px}
    b{color:#076757;font-size:18px}small{display:block}.missing{color:#826222}
    @container(max-width:480px){section,article{padding:12px}h2{font-size:18px}b{font-size:16px}}
  `);
  const page = el('section');
  const header = el('header'), reset = el('button','刷新');
  reset.type='button';
  header.append(el('h2','能碳管理 · 远程查看'),reset);
  const details = el('div');
  page.append(header,details);
  root.append(sheet,page);
  function render(snapshot) {
    const {revision,config,latest} = snapshot;
    if (!Number.isSafeInteger(revision)||revision<1||config?.version!==1||!Array.isArray(config.devices)) throw Error();
    const main=el('main');
    for(const device of config.devices) {
      const card=el('article');
      card.append(el('h3',device.name),el('small',device.points.length+' 个点位'));
      for(const point of device.points){
        const reading=latest?.[point.id];
        const valid=Number.isFinite(reading?.value);
        const row=el('div'), name=el('span',point.name);
        name.append(el('small',reading?date(reading.at):'尚无采集时间'));
        row.append(name,el('b',valid?reading.value+' '+point.unit:reading?'缺测':'暂无读数',valid?'':'missing'));
        card.append(row);
      }
      main.append(card);
    }
    details.replaceChildren(el('small','配置版本 '+revision+' · '+config.devices.length+' 台设备 · 最近同步值，非现场直连'),main);
  }
  async function refresh() {
    if(closed)return;
    const seq=++generation;
    details.replaceChildren(el('p','正在读取已授权的园区…'));
    try {
      const snapshot=await read();
      if(closed||seq!==generation)return;
      render(snapshot);
    } catch {
      if(!closed&&seq===generation)details.replaceChildren(el('p','无法读取，请检查登录状态、同步权限或网络。'));
    }
  }
  reset.addEventListener('click',refresh);
  return {refresh,close(){
    closed=true;generation++;reset.removeEventListener('click',refresh);
    root.replaceChildren();
  }};
}
