"use strict";
const NewsFlash=(()=>{
  const names=["全部","财联社","第一财经","证券时报","新华财经"];
  let data,source="全部",limit=25,pending=false,last=0,error=false;
  const el=(name,cls,text="")=>{
    const node=document.createElement(name);node.className=cls;node.textContent=text;return node;
  };
  // Broader than the credit desk. A publisher name or a price alone is not a finance topic.
  const markets=[
    ["金融监管",/证监会|金融监管|金监局|外汇局|金融稳定|反洗钱|资本充足率/],
    ["货币政策",/美联储|加息|降息|降准|公开市场操作|逆回购|货币供应量|社融|社会融资规模|政策利率|基准利率|MLF\b/i],
    ["外汇",/外汇|汇率|结售汇|人民币中间价|美元指数|(?:离岸|在岸)人民币|人民币(?:兑|对)美元|外币存款/],
    ["基金理财",/理财|资管|信托|公募|私募|基金(?!会)|ETF|REITs|资产管理|财富管理/i],
    ["保险",/保险(?:公司|集团|机构|业|资金|产品|费|金|市场|保障|监管)|寿险|财险|车险|保费|保单|险资|商业保险|医疗保险|养老保险|失业保险|存款保险|健康保险|保险法|商业养老|再保险|理赔/],
    ["债券债务",/国债|地方债|专项债|债券(?!保证金)|发债|公司债|企业债|金融债|可转债|信用债|离岸债|城投债|债市|债务|化债|债权|资产证券化/],
    ["支付结算",/移动支付|跨境支付|支付机构|第三方支付|支付清算|数字人民币|银行卡|银联|收单业务/],
    ["银行业务",/银行|存款|存单|存贷|净息差|同业拆借|信贷|授信|利率|融资租赁/],
    ["证券市场",/证券市场|券商|资本市场|交易所上市|上交所|深交所|北交所|港交所|股票|股市|股价|股指|股息|[AH港美]股|沪指|沪深|创业板|科创板|恒生指数|纳斯达克|标普500|道琼斯|首次公开发行|IPO\b|退市|停牌|复牌|股权融资|再融资|融资融券|两融|增发|定增|分红派息|(?:增持|减持|回购|认购).{0,18}(?:股份|万股|亿股)|股份回购/i],
    ["期货黄金",/期货|期交所|期权|现货黄金|现货白银|国际金价|黄金价格|金价(?:上涨|下跌|突破)|贵金属/],
    ["金融行业",/金融机构|金融集团|金融市场|金融服务|金融科技|数字金融|普惠金融|绿色金融|金融风险|金融业|金融改革|金融开放|数字货币|虚拟货币|比特币/]
  ];
  function categoryOf(title){
    const text=Finance.clean(title).replace(/资本公积金?|盈余公积金?|土地储备银行|脐带血银行|时间银行|种子银行|血液银行|精子银行/g,"");
    if(/^【(?:公告全知道|风口研报|盘中宝|电报解读)/.test(text))return null;
    const credit=Finance.classify(text);
    if(credit==="金融政策" && /央行行长|央行副行长/.test(text) && /卸任|辞职|接任|任命/.test(text))return "央行动向";
    if(credit && credit!=="银行信贷")return credit;
    if(credit && /贷|授信/.test(text))return credit;
    return markets.find(([,pattern])=>pattern.test(text))?.[0] || credit;
  }
  function renderHome(){
    const panel=$("#home-flash"),box=$("#home-flash-items");
    const now=Date.now(), day=shanghaiToday();
    const rows=data.items.filter(r=>r.published.startsWith(day+" ") && Finance.link(r.url) &&
      Date.parse(r.published.replace(" ","T")+"+08:00")<=now &&
      /银行|央行|金融|信贷|贷款|存款|利率|债券|国债|债务|楼市|房地产|房贷|住房|征信|公积金|保险|支付|理财|财政|人民币|汇率|信用卡|货币政策|美联储|降息|降准/.test(r.title))
      .sort((a,b)=>b.published.localeCompare(a.published));
    box.replaceChildren();
    const seen=[];
    for(const r of rows){
      const headline=r.title.replace(/^[^：:]{2,10}[：:]/,"");
      if(seen.some(t=>t===headline || Finance.similar(t,headline))) continue;
      seen.push(headline);
      const row=el("div","hh-item"),body=el("div","hot-main"),link=el("a","",Finance.clean(r.title));
      link.href=Finance.link(r.url);link.target="_blank";link.rel="noopener noreferrer";
      body.append(link,el("div","hh-meta",r.source));
      row.append(el("time","",r.published.slice(11,16)),body);box.append(row);
      if(seen.length===2)break;
    }
    panel.hidden=!seen.length;
  }
  function render(){
    const status=$("#flash-status"),box=$("#flash-list"),more=$("#flash-more");
    if(!data){status.textContent=error?"快讯暂时不可用，请稍后重试。":"正在读取财经快讯…";return;}
    renderHome();
    const late=Date.now()-Date.parse(data.checked.replace(" ","T")+"+08:00")>15*60000;
    const failed=Object.keys(data.sources).filter(n=>!data.sources[n].ok);
    const note=error||late?"暂时无法更新，以下为上次内容。":failed.length?failed.join("、")+" 暂未更新。":"";
    status.textContent=note+data.checked.slice(5,16)+" 检查";
    status.classList.toggle("flash-late",!!note);
    const keyword=Finance.key($("#flash-query").value);
    const cutoff=Date.now()-48*3600000;
    const rows=data.items.filter(x=>(source==="全部"||source===x.source)&&Finance.link(x.url)&&
      Date.parse(x.published.replace(" ","T")+"+08:00")>=cutoff &&
      (!keyword||Finance.key(x.title).includes(keyword))&&(!$("#flash-credit").checked||categoryOf(x.title)));
    box.replaceChildren();
    let day="";
    for(const r of rows.slice(0,limit)){
      if(day!==r.published.slice(0,10)){
        day=r.published.slice(0,10);box.append(el("div","flash-day",day+" · 北京时间"));
      }
      const card=el("article","flash-item");
      const meta=el("div","flash-meta");
      meta.append(el("time","",r.published.slice(11)),el("span","",r.source));
      const category=categoryOf(r.title);
      if(category)meta.append(el("span","credit-tag",category));
      const title=el("a","flash-title",Finance.clean(r.title));
      title.href=Finance.link(r.url);title.target="_blank";title.rel="noopener noreferrer";
      const actions=el("div","gd-actions");
      addSourceActions(actions,{title:r.title,source:r.source,url:r.url,pub:r.published,platform:"财经快讯",tier:"媒体报道"});
      card.append(meta,title,actions);box.append(card);
    }
    if(!rows.length)box.append(el("p","empty-note","最近 48 小时暂无匹配快讯。"));
    more.hidden=rows.length<=limit;
  }
  async function enter(force=false){
    if(data && currentView==="home")renderHome();
    if(pending)return;
    if(!force && data&&Date.now()-last<45000){render();return;}
    pending=true;
    const ctrl=new AbortController(),timer=setTimeout(()=>ctrl.abort(),10000);
    try{
      const res=await fetch("flash-news.json",{cache:"no-store",signal:ctrl.signal});
      if(!res.ok)throw Error();
      const payload=await res.json();
      if(!Array.isArray(payload.items)||!payload.checked||!payload.sources)throw Error();
      if(payload.checked===data?.checked&&!error){last=Date.now();return;}
      data=payload;last=Date.now();error=false;
    }catch{error=true;}
    finally{clearTimeout(timer);pending=false;}
    render();
  }
  function init(){
    const group=$("#flash-sources");
    for(const name of names){
      const b=el("button","chip-btn",name);b.type="button";
      b.setAttribute("aria-pressed",String(source===name));
      b.onclick=()=>{
        source=name;limit=25;
        for(const btn of group.children)btn.setAttribute("aria-pressed",String(btn===b));
        render();
      };
      group.append(b);
    }
    $("#flash-query").oninput=$("#flash-credit").onchange=()=>{limit=25;render();};
    $("#flash-more").onclick=()=>{limit+=25;render();};
    const update=()=>{if(!document.hidden && ["flash","home"].includes(currentView)){enter(true);if(currentView==="home")Finance.render();}};
    document.addEventListener("visibilitychange",update);
    const schedule=()=>setTimeout(()=>{update();schedule();},600000-((Date.now()-30000)%600000));
    schedule();
  }
  return {init,enter};
})();
