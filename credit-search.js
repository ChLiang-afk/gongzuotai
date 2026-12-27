"use strict";
const CreditSearch=(()=>{
  const portals=[
    ["金融监管总局","https://www.nfra.gov.cn/"],["中国人民银行","https://www.pbc.gov.cn/"],
    ["中国政府网","https://www.gov.cn/zhengce/"],["征信中心","https://www.pbccrc.org.cn/"],
    ["国家税务总局","https://www.chinatax.gov.cn/"],["中国银行","https://www.boc.cn/"],
    ["建设银行","https://www.ccb.com/"],["工商银行","https://www.icbc.com.cn/"],
    ["农业银行","https://www.abchina.com/"],["武汉公积金","https://gjj.wuhan.gov.cn/"],
    ["广州公积金","https://gjj.gz.gov.cn/"],["邮储银行","https://www.psbc.com/cn/gyyc/zygg/"],
    ["中信银行","https://www.citicbank.com/common/servicenotice/"],["平安银行","https://bank.pingan.com/about/gonggao/"]
  ];
  const times=["24小时","近3天","近7天","近30天"];
  const synonyms={"助贷监管":["助贷","互联网贷款","互联网联合贷款"],"房抵贷":["房抵贷","房产抵押","房屋抵押"],
    "公积金":["公积金","商转公"],"征信":["征信","信用报告"],"经营贷":["经营贷","经营性贷款","经营性抵押贷款","经营用途贷款","经营性个人贷款"],
    "消费贷贴息":["消费贷款贴息","消费贷贴息","消费贷款财政贴息"],"lpr":["lpr","贷款市场报价利率"]};
  let days=7,version=0,index=null,loaded=0,controller;
  let kind="",region="";
  const places=["全国","深圳","广州","东莞","佛山","惠州"];
  const include=row=>(!kind||(row.kind||row.tier)===kind)&&(!region||
    (region==="其他地区"?row.scope&&!row.regions?.some(c=>places.includes(c)):row.regions?.includes(region)));
  function filters(){
    const panel=$("#ks-options"),toggle=$("#ks-filter");
    const summary=()=>$("#ks-selection").textContent=[kind,region].filter(Boolean).join(" · ")||"官方来源优先";
    function controls(id,labels,current,change){
      const el=$(id);
      el.replaceChildren(...labels.map((label,i)=>{
        const value=i?label:"";
        const short={"全部来源":"全部","公共机构":"机构","银行公告":"银行","媒体报道":"媒体","日报线索":"日报"};
        const b=button(short[label]||label,()=>{
          change(value);paint();summary();search();
        });
        b.setAttribute("aria-label",label);
        b.setAttribute("aria-pressed",String(value===current));
        return b;
      }));
    }
    function paint(){
      controls("#ks-kinds",["全部来源","公共机构","银行公告","媒体报道","日报线索"],kind,v=>kind=v);
      controls("#ks-regions",["全部地区",...places,"其他地区"],region,v=>region=v);
    }
    toggle.onclick=()=>{
      panel.hidden=!panel.hidden;
      toggle.textContent=panel.hidden?"筛选 ﹀":"收起 ︿";
      toggle.setAttribute("aria-expanded",String(!panel.hidden));
    };
    $("#ks-reset").onclick=()=>{kind=region="";paint();summary();search();};
    paint();
  }
  function element(tag,cls,text){
    const e=document.createElement(tag);
    e.className=cls;e.textContent=text||"";return e;
  }
  function button(text,click){
    const b=element("button","chip-btn",text);
    b.type="button";b.onclick=click;return b;
  }
  function reset(){
    version++;controller?.abort();
    for(const id of ["ks-results","ks-status","ks-clues"]) $("#"+id).replaceChildren();
    $("#ks-extend").hidden=true;
    $("#ks-btn").textContent="搜索";
  }
  function match(r,term){
    const s=Finance.key(r.title+" "+r.source+" "+(r.summary||""));
    const q=Finance.key(term);
    if(!q)return false;
    if(s.includes(q))return true;
    for(const [key,variants] of Object.entries(synonyms)){
      if(q.endsWith(key) && s.includes(q.slice(0,-key.length)) && variants.some(k=>s.includes(k)))return true;
    }
    return term.split(/\s+/).filter(Boolean).every(word=>s.includes(Finance.key(word)));
  }
  function within(r){
    const end=Date.now();
    if(days===1){
      if(!r.clock)return false;
      const date=Date.parse(r.pub+"T"+r.clock+":00+08:00");
      return date<=end && date>end-86400000;
    }
    const today=new Date(end+28800000).toISOString().slice(0,10);
    return r.pub>=addDaysStr(today,1-days)&&r.pub<=today;
  }
  function eventKey(t){
    const law=t.match(/《([^》]{9,})》/);
    return law?Finance.key(law[1]):Finance.key(t);
  }
  function group(rows,cap=2){
    const groups=[],counts=new Map();
    for(const item of rows){
      const target=groups.find(g=>g.url===item.url || (g.scope===item.scope && (eventKey(g.title)===eventKey(item.title) || Finance.similar(g.title,item.title))));
      if(target){
        if(target.url!==item.url && !target.related.some(x=>x.url===item.url))target.related.push(item);
        continue;
      }
      const n=counts.get(item.source)||0;
      if(n>=cap)continue;
      groups.push({...item,related:[]});counts.set(item.source,n+1);
    }
    return groups;
  }
  function display(box,results){
    if(!results.length)return;
    const list=element("div","gd-list");
    for(const r of results) {
      const row=element("article","gd-item");
      const title=element("div","gd-title");
      const a=makeOrigLink(r.url);a.textContent=r.title;a.className="";
      title.append(a);
      const meta=element("div","gd-meta");
      meta.append(element("span",r.tier==="官方发布"?"credit-tag official":"credit-tag",r.kind==="银行公告"?"银行公告":r.tier),
        document.createTextNode(" "+r.source+(r.scope?" · "+r.scope:"")+" · "+(r.pub?r.pub+" "+(r.clock||""):"发布日期待核实")));
      row.append(meta,title);
      if(r.summary)row.append(element("p","gd-summary",r.summary.slice(0,185)));
      if(r.related.length){
        const details=element("details","fd-details");details.append(element("summary","",r.related.length+" 条相关来源"));
        for(const x of r.related){
          const link=makeOrigLink(x.url);link.className="";link.textContent=x.source+" · "+x.title;details.append(link);
        }
        row.append(details);
      }
      const acts=element("div","gd-actions");
      addSourceActions(acts,{...r,source:r.tier==="日报线索"?r.source+"（日报线索，日期待核实）":r.source,platform:"信贷搜索"});
      row.append(acts);list.append(row);
    }
    box.append(list);
  }
  async function load(){
    if(index && Date.now()-loaded<300000)return index;
    const ctrl=new AbortController(),timer=setTimeout(()=>ctrl.abort(),10000);
    try{
      const res=await fetch("credit-index.json",{cache:"no-store",signal:ctrl.signal});
      if(!res.ok)throw Error();
      const data=await res.json();
      if(!Array.isArray(data.items)||!data.sources?.length)throw Error();
      index=data;loaded=Date.now();
      $("#credit-coverage").textContent=data.updated+" 检查，成功读取 "+data.sources.length+" 个来源。近30天有匹配记录的来源包括"+[...new Set(data.items.map(x=>x.source))].join("、")+"。";
      return data;
    }finally{clearTimeout(timer);}
  }
  let archive,archiveTime=0;
  async function dailyLeads(){
    if(archive && Date.now()-archiveTime<300000)return archive;
    const ctrl=new AbortController(), timer=setTimeout(()=>ctrl.abort(),6000);
    try{
      const res=await fetch("credit-daily.json",{cache:"no-store",signal:ctrl.signal});
      if(!res.ok)return null;
      const payload=await res.json();
      if(!Array.isArray(payload.items))return null;
      archive=payload.items;archiveTime=Date.now();
      return archive;
    }catch{return null;}finally{clearTimeout(timer);}
  }
  const lprUrl="https://www.boc.cn/fimarkets/lilv/fd32/201310/t20131031_2591219.html";
  const wantsQuote=q=>(!q&&(!kind||kind==="银行公告")&&!region)||/lpr|贷款市场报价利率/i.test(q.normalize("NFKC"));
  let quote=null,lastQuote=0,pendingQuote;
  function showQuote(){
    const card=$("#lpr-card");
    card.hidden=!wantsQuote($("#ks-input").value.trim());
    if(card.hidden)return;
    const source=makeOrigLink(lprUrl);
    source.textContent="中国银行原文 ↗";source.className="";
    if(!quote){
      card.replaceChildren(element("strong","","LPR 报价暂不可用 "),source);
      return;
    }
    const {pub,one,five,checked}=quote;
    const head=element("header",""),rates=element("div","rates"),foot=element("footer","");
    head.append(element("strong","","LPR 报价"),element("span","",pub+" 发布"));
    for(const [name,value] of [["1年期",one],["5年期以上",five]]){
      const col=element("div","",name);
      col.append(element("b","",value));rates.append(col);
    }
    const info={title:"贷款市场报价利率（LPR）",source:"中国银行",pub,url:lprUrl,
      summary:pub+" 报价：1年期 "+one+"，5年期以上 "+five+"。"};
    foot.append(source,button("写作助手",()=>Finance.write(info)));
    card.replaceChildren(head,rates,foot);
    if(!checked||Date.now()-Date.parse(checked.replace(" ","T")+":00+08:00")>2*3600000)
      card.append(element("small","","上次保存的报价，最新数据请查原文。"));
  }
  async function refreshQuote(){
    if(quote && Date.now()-lastQuote<300000){showQuote();return;}
    if(pendingQuote)return pendingQuote;
    pendingQuote=(async()=>{
      const ctrl=new AbortController(),timer=setTimeout(()=>ctrl.abort(),5000);
      try{
        const res=await fetch("lpr.json",{cache:"no-store",signal:ctrl.signal});
        if(!res.ok)throw Error();
        const v=await res.json();
        if(v.url!==lprUrl || !/^\d{4}-\d\d-\d\d$/.test(v.pub) ||
           ![v.one,v.five].every(x=>/^\d{1,2}\.\d{2}%$/.test(x)) || (quote && v.pub<quote.pub))throw Error();
        quote=v;lastQuote=Date.now();
      }catch{if(quote)quote.checked="";}
      finally{clearTimeout(timer);pendingQuote=null;showQuote();}
    })();
    return pendingQuote;
  }
  async function search(){
    reset();
    const q=$("#ks-input").value.trim(),seq=version;
    if(q && !Finance.key(q))return $("#ks-input").focus();
    const pinned=wantsQuote(q);
    $("#lpr-card").hidden=!pinned;
    if(pinned)refreshQuote();
    const status=$("#ks-status"),box=$("#ks-results");
    status.textContent="正在查询发布方记录…";
    try{
      const useArchive=(!!q||!!region||kind==="日报线索") && days!==1 && (!kind||kind==="日报线索");
      const [data,archiveRows]=await Promise.all([load().catch(()=>null),useArchive?dailyLeads():[]]);
      if(seq!==version)return;
      if(!data && !archiveRows?.length)throw Error();
      const rows=(data?.items||[]).filter(r=>(!pinned||r.url!==lprUrl)&&include(r)&&Finance.link(r.url)&&within(r)&&(!q||match(r,q)));
      rows.sort((a,b)=>(a.grade||"C").localeCompare(b.grade||"C")||(b.pub+b.clock).localeCompare(a.pub+a.clock));
      const results=group(rows,q||kind||region?Infinity:2);
      const n=results.filter(r=>r.tier==="官方发布").length;
      const range=times[[1,3,7,30].indexOf(days)];
      const leads=group((archiveRows||[]).filter(r=>(!pinned||r.url!==lprUrl)&&include(r)&&within(r)&&Finance.link(r.url)&&!Finance.isSearch(r.url)&&
        (!q||match({...r,source:""},q))&&!rows.some(x=>x.url===r.url || Finance.key(x.title)===Finance.key(r.title)))
        .sort((a,b)=>b.pub.localeCompare(a.pub)),Infinity);
      const direct=[],mentions=[];
      for(const r of leads)(!q||match({title:r.title,source:""},q)?direct:mentions).push(r);
      status.textContent=(q?"":"近期信贷资讯 · ")+range+" · "+(data?("官方发布 "+n+" 条"+(results.length>n?" · 媒体报道 "+(results.length-n)+" 条":"")):"发布方数据暂不可用")+
        (leads.length?" · 日报线索 "+leads.length+" 条":"");
      if(kind)status.textContent=range+" · "+kind+" "+(results.length+leads.length)+" 条";
      if(pinned&&q)status.textContent=range+" · 其他相关资讯 "+(results.length+leads.length)+" 条";
      if(days===1)status.append(element("div","credit-note","仅含明确标注发布时间的记录。"));
      if(!archiveRows)status.append(element("div","credit-note","日报线索暂时无法加载。"));
      if(!pinned&&!results.length&&!leads.length)status.append(element("div","credit-note","当前收录范围内未找到匹配，可更换关键词、日期或筛选条件。"));
      display(box,results);
      if(leads.length){
        box.append(element("p","credit-note","以下日期取自个贷日报，原文及日期待核实。"));
        for(const [label,items] of [[q?"标题匹配":"相关日报",direct],["摘要提及",mentions]]){
          if(!items.length)continue;
          box.append(element("h3","gd-title",label+" · "+items.length+" 条"));
          display(box,items);
        }
      }
      if(!results.length && !leads.length && days<30 && !(pinned&&q))box.append(button("查看近30天",()=>choose(30)));
    }catch{if(seq===version)status.textContent="发布方数据暂不可用，请稍后重试或直接查阅官网。";}
    if(seq===version)$("#ks-extend").hidden=!q||!!kind||!!region;
  }
  async function extend(){
    const q=$("#ks-input").value.trim(),box=$("#ks-clues"),seq=version;
    if(!q)return;
    controller=new AbortController();
    const current=controller,timer=setTimeout(()=>current.abort(),10000);
    $("#ks-extend").hidden=true;
    box.textContent="正在查找其他线索…";
    try{
      const response=await fetch("https://api.keenable.ai/v1/search/public",{
        method:"POST",signal:current.signal,headers:{"Content-Type":"application/json","X-Keenable-Title":"jjhbsai-gongzuotai"},
        body:JSON.stringify({query:q,max_results:10,snippet_max_length:300,disable_cards:true})});
      if(!response.ok)throw Error();
      const data=await response.json();
      if(seq!==version)return;
      const results=group(data.results.filter(r=>r.title&&Finance.link(r.url)).map(r=>{
        const host=new URL(r.url).hostname.replace(/^(www|m)\./,"");
        const source=host==="36kr.com"?"36氪":host;
        return {title:r.title,url:r.url,source,tier:"行业观点",summary:Finance.clean(r.snippet),pub:""};
      }));
      box.textContent=results.length?"补充线索不限日期，不计入近期发布。请先核对原始文件。":"未查到其他线索。";
      display(box,results);
    }catch{if(seq===version){box.textContent="补充搜索暂不可用。";$("#ks-extend").hidden=false;}}
    finally{clearTimeout(timer);}
  }
  function choose(n){
    days=n;
    for(const b of $$("#credit-ranges button")){b.classList.toggle("active",+b.value===days);b.setAttribute("aria-pressed",String(+b.value===days));}
    if(!$("#ks-panel").hidden)search();
  }
  function init(){
    filters();
    for(const [i,n] of [1,3,7,30].entries()){
      const b=button(times[i],()=>choose(n));b.value=n;$("#credit-ranges").append(b);
    }
    for(const key of ["助贷监管","征信","LPR","经营贷","房抵贷","公积金","消费贷贴息"]){
      $("#ks-chips").append(button(key,()=>{$("#ks-input").value=key;search();}));
    }
    for(const [label,url] of portals){const a=makeOrigLink(url);a.textContent=label+" ↗";$("#ks-links").append(a);}
    $("#ks-input").oninput=()=>{
      const q=$("#ks-input").value.trim();
      $("#lpr-card").hidden=!wantsQuote(q);
      if(q)reset();else search();
    };
    const updateQuote=()=>{
      if(!document.hidden&&$("#ks-panel").getClientRects().length&&wantsQuote($("#ks-input").value.trim()))refreshQuote();
    };
    document.addEventListener("visibilitychange",updateQuote);
    setInterval(updateQuote,300000);
    document.querySelector('[data-target="search"]').addEventListener("click",search);
    $("#ks-input").onkeydown=e=>{if(e.key==="Enter"&&!e.isComposing){e.preventDefault();e.currentTarget.blur();search();}};
    $("#ks-btn").onclick=search;$("#ks-extend").onclick=extend;
    choose(days);
  }
  return {init,load};
})();
