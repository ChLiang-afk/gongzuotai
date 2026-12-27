"use strict";
const TopicDesk = (() => {
  const todayLabel = "今日推荐", all = "全部", legacyLabel = "旧题";
  const categories = [todayLabel, all, "信贷政策", "监管处罚", "公积金个税", "征信风控", "房抵贷",
    "经营贷实操", "信用卡", "负债管理", "银行业务解读", "金融反诈", "助贷行业", legacyLabel];
  const today = () => new Date(Date.now()+8*3600000).toISOString().slice(0,10);
  let archive=[], library=null, selected=todayLabel, visible=10, single=null;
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
    const [audience,kind,hook]=Finance.angle(row);
    const meta=node("div","","topic-meta");
    meta.append(node("span",row.cat,"t-cat"),node("span",row.added ?
      (row.added.startsWith(today())?"今日新增":row.added.slice(0,10)+" 收录") : "旧题 · 需复核"));
    if (previous.get(row.title)) meta.append(node("span","已有相似草稿","topic-used"));
    const source=node("div","","topic-source");
    const href=Finance.link(row.url);
    const label=[row.platform!==row.source && row.kind==="文章" && row.platform, row.source,
      row.pub && row.pub+" 发布", !row.pub && row.issue && row.issue+" 日报"].filter(Boolean).join(" · ");
    if (href) {
      const a=node("a",label+(Finance.isSearch(href)?" · 查找原文 ↗":" ↗"));
      a.href=href; a.target="_blank"; a.rel="noopener noreferrer";
      source.append(a);
    } else source.textContent="原文待补充";
    const reason=node("p",[row.reason,kind,"适合"+audience].filter(Boolean).join(" · "));
    const actions=node("div","","t-actions");
    actions.append(button("带入写作台",()=>Finance.write(row),"btn small primary"),
      button("复制提示词",()=>copyText(Finance.promptFor(row),"已复制，可粘贴给 AI 写作")), Finance.fav(row));
    const angle=row.added ? hook : row.summary.split(/原文：|https?:\/\//)[0];
    el.append(meta,node("h3",row.title),source,node("div",angle,"fd-hook"),reason,actions);
    return el;
  }
  function filters(){
    const el=$("#topic-filters");
    const dropdown=el.querySelector("select");
    dropdown.value=categories.indexOf(selected)>1?selected:"";
    dropdown.classList.toggle("active",!!dropdown.value);
    for (const b of el.querySelectorAll("button")) {
      const active=b.textContent===selected;
      b.setAttribute("aria-pressed",String(active));
      b.classList.toggle("active",active);
    }
  }
  function rows(){
    const query=Finance.key($("#topic-query").value);
    const list=library?.items||[];
    let pool=selected===legacyLabel?archive:[...list,...archive];
    if(selected===todayLabel) {
      const fresh=list.filter(r=>r.added.startsWith(today()));
      pool=fresh.length?fresh:list.length?list.slice(0,30):archive;
    } else if(selected!==all && selected!==legacyLabel) pool=pool.filter(r=>r.cat===selected);
    if(query) pool=pool.filter(r=>Finance.key([r.title,r.cat,r.source,r.summary].join(" ")).includes(query));
    if(selected===todayLabel) pool=pool.slice().sort((a,b)=>
      Number(!!previous.get(a.title))-Number(!!previous.get(b.title)) ||
      (b.added||"").localeCompare(a.added||"") || (b.priority||0)-(a.priority||0));
    return pool;
  }
  function render() {
    const list=rows(), grid=$("#topic-grid");
    const fallback=selected===todayLabel && !library?.items.some(r=>r.added.startsWith(today()));
    const name=fallback ? (library?"近期选题":"旧题备选") : selected;
    $("#topic-count").textContent=single?"随机选题":name+" · "+list.length+" 条";
    $("#btn-reset-topic").hidden=!single;
    $("#btn-random-topic").disabled=!list.length;
    $("#topic-more").hidden=!!single || visible>=list.length;
    grid.replaceChildren(...(single?[single]:list.slice(0,visible)).map(card));
    if (!list.length) {
      const empty=node("div","当前分类暂无匹配选题。","empty-note");
      empty.append(button("查看全部",()=>{$("#topic-query").value="";select(all);}));
      grid.append(empty);
    }
  }
  function redraw(){
    const list=library?.items||[];
    renderedDay=today();
    const count=list.filter(r=>r.added.startsWith(renderedDay)).length;
    $("#topic-status").textContent=library ?
      (failed?"更新失败，显示上次数据 · ":"")+"今日新增 "+count+" 条 · 共 "+list.length+" 条 · "+(library.updated.startsWith(renderedDay)?library.updated.slice(11):library.updated.slice(5))+" 检查" :
      failed?"动态库暂不可用，显示 "+archive.length+" 条旧题":"正在读取动态选题…";
    previous.clear();
    for (const r of [...list,...archive]) previous.set(r.title,Finance.reportSimilar(r.title));
    const pick=list.find(r=>r.added.startsWith(renderedDay)&&!previous.get(r.title)) || list[0] ||
      archive[Math.floor((Date.now()+28800000)/86400000)%archive.length];
    if (pick) $("#daily-box").replaceChildren(card(pick));
    filters();
    render();
  }
  function select(category) {
    selected=category;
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
      if(data.version!==1 || !Array.isArray(data.items) || !data.items.length ||
         !data.items.every(r=>typeof r.title==="string" && typeof r.added==="string" && Finance.link(r.url))) throw Error("invalid");
      if(!failed && library?.updated===data.updated && renderedDay===today()) return;
      library=data;
      failed=false;
      if(single && !single.added && selected===todayLabel) single=null;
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
    archive=TOPICS.map(t=>({...t,summary:t.angle,source:"旧题库",url:Finance.link(t.angle.match(/https?:\/\/[^\s，。；）]+/)?.[0])}));
    const container=$("#topic-filters");
    for(const name of categories) container.append(button(name,()=>select(name),"filter-chip"));
    const dropdown=node("select","","filter-chip");
    dropdown.setAttribute("aria-label","选择业务分类");
    dropdown.add(new Option("按业务分类",""));
    for(const name of categories.slice(2)) dropdown.add(new Option(name,name));
    dropdown.onchange=()=>select(dropdown.value || all);
    container.append(dropdown);
    $("#topic-query").oninput=()=>select(selected===todayLabel?all:selected);
    $("#btn-reset-topic").onclick=()=>select(selected);
    $("#topic-more").onclick=()=>{visible+=10;render();};
    $("#btn-random-topic").onclick=draw;
    $("#btn-quick").onclick=async()=>{gotoView("topics");await refresh();if(currentView==="topics")draw();};
    const check=()=>{if(!document.hidden && ["topics","home"].includes(currentView)) refresh();};
    document.addEventListener("visibilitychange",check);
    setInterval(check,60000);
    const brief=$("#ed-brief");
    $("#build-brief").onclick=()=>{
      const title=$("#ed-title").value.trim();
      if(!title) return toast("请先填写文章标题");
      if(brief.value.trim() && !confirm("重新生成会替换当前提示词和参考资料，正文保留。确定继续吗？")) return;
      brief.value=Finance.promptFor({title});
      brief.focus();
    };
    $("#copy-brief").onclick=()=>{
      if(!brief.value.trim()) return toast("请先填写或生成写作提示词");
      copyText(brief.value.trim(),"写作提示词已复制");
    };
    $("#writer-more").onclick=()=>{
      const panel=$("#more-tools");
      panel.hidden=!panel.hidden;
      $("#writer-more").setAttribute("aria-expanded",String(!panel.hidden));
    };
  }
  return {init,enter,select};
})();
