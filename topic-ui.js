"use strict";
const TopicDesk = (() => {
  const todayLabel = "今日推荐", all = "全部";
  const categories = [todayLabel, all, "信贷政策", "监管处罚", "公积金个税", "征信风控", "房抵贷",
    "经营贷实操", "信用卡", "负债管理", "银行业务解读", "金融反诈", "助贷行业"];
  const today = () => new Date(Date.now()+8*3600000).toISOString().slice(0,10);
  let library=null, selected=todayLabel, visible=10, single=null;
  let busy=null, checked=0, failed=false, renderedDay="";
  const previous = new Map();
  function node(tag, text, cls) {
    const el = document.createElement(tag);
    if (cls) el.className=cls;
    el.textContent=text;
    return el;
  }
  function button(text, action, cls="btn small") {
    const b=node("button",text,cls);
    b.type="button";
    b.onclick=action;
    return b;
  }
  function card(row) {
    const el=node("article","","topic-card");
    const [,,hook]=Finance.angle(row);
    const meta=node("div","","topic-meta");
    meta.append(node("span",row.cat,"t-cat"),node("span",row.added.startsWith(today())?"今日收录":row.added.slice(0,10)+" 收录"));
    if (previous.get(row.title)) meta.append(node("span","已有相似草稿","topic-used"));
    const source=node("div","","topic-source");
    const href=Finance.referenceUrl(row.url);
    const title=node("h3","");
    function original(text){
      const a=node("a",text);
      a.href=href;a.target="_blank";a.rel="noopener noreferrer";
      return a;
    }
    title.append(original(Finance.clean(row.title)));
    source.append(original(row.source+" · "+row.pub+" 发布 ↗"));
    const actions=node("div","","t-actions");
    actions.append(button("写作助手",()=>Finance.write(row),"btn small primary"));
    el.append(meta,title,source,node("div",Finance.clean(hook),"fd-hook"),actions);
    return el;
  }
  function filters(){
    const el=$("#topic-filters");
    for (const b of el.querySelectorAll("button")) {
      const active=b.textContent===selected;
      b.setAttribute("aria-pressed",String(active));
      b.classList.toggle("active",active);
    }
  }
  function rows(){
    const list=library?.items||[];
    let pool=list;
    if(selected===todayLabel) {
      const fresh=list.filter(r=>r.added.startsWith(today()));
      pool=fresh.length?fresh:list.slice(0,30);
    } else if(selected!==all) pool=pool.filter(r=>r.cat===selected);
    if(selected===todayLabel) pool=pool.slice().sort((a,b)=>
      (b.priority||0)-(a.priority||0) || Number(!!previous.get(a.title))-Number(!!previous.get(b.title)) ||
      (b.added||"").localeCompare(a.added||"") || (b.priority||0)-(a.priority||0));
    return pool;
  }
  function render() {
    const list=rows(), grid=$("#topic-grid");
    const fallback=selected===todayLabel && !library?.items.some(r=>r.added.startsWith(today()));
    const name=fallback ? "近期选题" : selected;
    $("#topic-count").textContent=single?"随机选题":(fallback?name+" · ":"")+"共 "+list.length+" 条";
    $("#btn-reset-topic").hidden=!single;
    $("#btn-random-topic").disabled=!list.length;
    $("#topic-more").hidden=!!single || visible>=list.length;
    grid.replaceChildren(...(single?[single]:list.slice(0,visible)).map(card));
    if (!library || !library.items.length) {
      $("#topic-count").textContent="";
      if(failed) grid.append(button("重新加载",()=>{checked=0;refresh();}));
      else if(library) grid.append(node("div","暂无可查看的选题","empty-note"));
      return;
    }
    if (!list.length) {
      const empty=node("div","当前分类暂无匹配选题。","empty-note");
      empty.append(button("查看全部",()=>select(all)));
      grid.append(empty);
    }
  }
  function redraw(){
    const list=library?.items||[];
    renderedDay=today();
    $("#topic-status").textContent=library ?
      (failed?"更新失败，显示上次数据":(library.updated.startsWith(renderedDay)?library.updated.slice(11):library.updated.slice(5))+" 更新") :
      failed?"选题加载失败":"正在加载…";
    previous.clear();
    for (const r of list) previous.set(r.title,Finance.reportSimilar(r.title));
    const pick=list.find(r=>r.kind==="官方发布"&&r.added.startsWith(renderedDay)&&!previous.get(r.title)) || list.find(r=>r.added.startsWith(renderedDay)&&!previous.get(r.title)) || list[0];
    const daily=$("#daily-box");
    daily.closest(".today-panel").hidden=!pick;
    daily.replaceChildren(...(pick?[card(pick)]:[]));
    filters();
    render();
  }
  function select(category) {
    selected=category;
    const strip=$("#topic-filters");
    const chip=strip.children[categories.indexOf(category)];
    if (chip && strip.scrollWidth>strip.clientWidth) {
      strip.scrollLeft=chip.offsetLeft-(strip.clientWidth-chip.offsetWidth)/2;
    }
    visible=10;
    single=null;
    filters();
    render();
  }
  function draw(){
    const pool=rows();
    if(!pool.length) return toast("没有匹配的选题");
    const candidates=pool.length>1 ? pool.filter(r=>r.title!==single?.title) : pool;
    single=candidates[Math.floor(Math.random()*candidates.length)];
    render();
  }
  async function load() {
    const controller=new AbortController();
    const timer=setTimeout(()=>controller.abort(),9000);
    try {
      const res=await fetch("topic-library.json",{cache:"no-store",signal:controller.signal});
      if(!res.ok) throw Error("unavailable");
      const data=await res.json();
      if(data.version!==2 || !Array.isArray(data.items) || typeof data.updated!=="string")throw Error("invalid");
      const seen=new Set();
      data.items=data.items.filter(r=>{
        if(!r || typeof r.title!=="string" || !r.title.trim() || typeof r.source!=="string" ||
           !r.source.trim() || typeof r.added!=="string" || !/^\d{4}-\d{2}-\d{2}$/.test(r.pub) ||
           r.pub>today() || !Number.isFinite(Date.parse(r.pub)) || new Date(r.pub).toISOString().slice(0,10)!==r.pub)return false;
        const url=Finance.referenceUrl(r.url);
        if(!url || seen.has(url))return false;
        seen.add(url);
        return true;
      });
      library=data;
      failed=false;
      if(single)single=rows().find(r=>r.url===single.url)||null;
    } catch { failed=true; }
    finally {clearTimeout(timer);checked=Date.now();}
    redraw();
  }
  function refresh(){
    if(!busy && Date.now()-checked>(failed?30000:300000)) busy=load().finally(()=>{busy=null;});
    return busy;
  }
  function enter(){
    if (selected === todayLabel && renderedDay && renderedDay !== today()) single=null;
    redraw();
    refresh();
  }
  function init() {
    const container=$("#topic-filters");
    for(const name of categories) container.append(button(name,()=>select(name),"filter-chip"));
    $("#btn-reset-topic").onclick=()=>select(selected);
    $("#topic-more").onclick=()=>{visible+=10;render();};
    $("#btn-random-topic").onclick=draw;
    $("#btn-quick").onclick=async()=>{gotoView("topics");await refresh();if(currentView==="topics")draw();};
    const check=()=>{if(!document.hidden && ["topics","home"].includes(currentView)) refresh();};
    document.addEventListener("visibilitychange",check);
    setInterval(check,60000);
  }
  return {init,enter,select};
})();
