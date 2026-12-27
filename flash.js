"use strict";
const NewsFlash=(()=>{
  const names=["全部","财联社","第一财经","证券时报","新华财经"];
  let data,source="全部",limit=25,pending=false,last=0,error=false;
  const el=(name,cls,text="")=>{
    const node=document.createElement(name);node.className=cls;node.textContent=text;return node;
  };
  function categoryOf(title){
    return Finance.classify(title.replace(/资本公积金?|盈余公积金?/g,""));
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
