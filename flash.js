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
  function render(){
    const status=$("#flash-status"),box=$("#flash-list"),more=$("#flash-more");
    if(!data){status.textContent=error?"快讯暂时不可用，请稍后重试。":"正在读取财经快讯…";return;}
    const late=Date.now()-Date.parse(data.checked.replace(" ","T")+"+08:00")>15*60000;
    const failed=Object.keys(data.sources).filter(n=>!data.sources[n].ok);
    const note=error?"读取失败，显示缓存。":late?"检查延迟，显示上次数据。":failed.length?failed.join("、")+" 本轮未更新。":"";
    status.textContent=note+"最近检查 "+data.checked.slice(5,16)+" · 每 10 分钟";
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
      const title=el("a","flash-title",r.title);
      title.href=Finance.link(r.url);title.target="_blank";title.rel="noopener noreferrer";
      const actions=el("div","gd-actions");
      addSourceActions(actions,{title:r.title,source:r.source,url:r.url,pub:r.published,platform:"财经快讯",tier:"媒体报道"});
      card.append(meta,title,actions);box.append(card);
    }
    if(!rows.length)box.append(el("p","empty-note","最近 48 小时暂无匹配快讯。"));
    more.hidden=rows.length<=limit;
  }
  async function enter(force=false){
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
    const update=()=>{if(currentView==="flash"&&!document.hidden)enter(true);};
    document.addEventListener("visibilitychange",update);
    const schedule=()=>setTimeout(()=>{update();schedule();},600000-((Date.now()-30000)%600000));
    schedule();
  }
  return {init,enter};
})();
