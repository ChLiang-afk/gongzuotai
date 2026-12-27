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
  let days=7,version=0,index=null,loaded=0;
  function element(tag,cls,text){
    const e=document.createElement(tag);
    e.className=cls;e.textContent=text||"";return e;
  }
  function button(text,click){
    const b=element("button","chip-btn",text);
    b.type="button";b.onclick=click;return b;
  }
  function reset(){
    version++;
    for(const id of ["ks-results","ks-status"]) $("#"+id).replaceChildren();
    $("#ks-btn").textContent="搜索";
  }
  function match(r,term){
    const s=Finance.key([r.title,r.source,r.summary,...(r.penalties||[]).map(caseText)].join(" "));
    const q=Finance.key(term);
    if(!q)return false;
    if(s.includes(q))return true;
    for(const [key,variants] of Object.entries(synonyms)){
      if(q.endsWith(key) && s.includes(q.slice(0,-key.length)) && variants.some(k=>s.includes(k)))return true;
    }
    return term.split(/\s+/).filter(Boolean).every(word=>s.includes(Finance.key(word)));
  }
  function within(r){
    // Only the publication date is eligible, never the crawl time or issue date.
    if(typeof r.pub!=="string" || !/^20\d{2}-\d\d-\d\d$/.test(r.pub))return false;
    const end=Date.now(), day=Date.parse(r.pub+"T00:00:00Z");
    if(!Number.isFinite(day)||new Date(day).toISOString().slice(0,10)!==r.pub)return false;
    if(r.clock&&!/^([01]\d|2[0-3]):[0-5]\d$/.test(r.clock))return false;
    const stamp=Date.parse(r.pub+"T"+(r.clock||"00:00")+":00+08:00");
    if(!Number.isFinite(stamp)||stamp>end)return false;
    if(days===1)return !!r.clock && stamp>end-86400000;
    const today=new Date(end+28800000).toISOString().slice(0,10);
    return r.pub>=addDaysStr(today,1-days) && r.pub<=today;
  }
  function eventKey(t){
    const law=t.match(/《([^》]{9,})》/);
    return law?Finance.key(law[1]):Finance.key(t);
  }
  function penaltyType(r){
    if(r.source!=="国家金融监督管理总局" || !/[?&]itemId=4293(?:&|$)/.test(r.url))return "";
    return r.title.match(/（涉及([^）]+)）$/)?.[1]||"";
  }
  function caseText(c){
    return c.bank+"被罚"+c.fine+"，原因："+c.reason;
  }
  function penaltyCard(rows){
    const first=rows[0], type=penaltyType(first);
    const card=element("details","gd-item penalty-card");
    card.open=rows.length===1;
    const head=element("summary","");
    const cities=[...new Set(rows.map(r=>r.title.match(/总局(.+?)监管分局/)?.[1]||r.scope).filter(Boolean))];
    head.append(element("span","penalty-date","金融监管总局 · "+first.pub),
      element("strong","",type+"处罚 · "+rows.length+" 份公告"),
      element("span","penalty-places",cities.slice(0,4).join("、")+(cities.length>4?"等":"")));
    card.append(head);
    for(const r of rows){
      const section=element("section","penalty-notice");
      const name=r.title.replace(/^国家金融监督管理总局/,"").split("行政处罚信息公开表")[0];
      const cases=r.penalties||[];
      section.append(element("b","",name));
      for(const c of cases){
        const line=element("div","penalty-case");
        line.append(element("span","",c.bank),element("strong","","罚款 "+c.fine),element("small","",c.reason));
        section.append(line);
      }
      if(!cases.length)section.append(element("p","",Finance.clean(r.title)));
      const acts=element("div","gd-actions");
      addSourceActions(acts,{...r,scope:"",platform:"信贷搜索",title:cases.length?name+"公布"+type+"处罚":r.title,
        summary:cases.length?"机构处罚（节选）\n"+cases.map(caseText).join("\n"):r.summary});
      section.append(acts);card.append(section);
    }
    return card;
  }
  function group(rows){
    const groups=[];
    for(const item of rows){
      const target=groups.find(g=>g.url===item.url || (!penaltyType(item) && !penaltyType(g) && g.scope===item.scope && (eventKey(g.title)===eventKey(item.title) || Finance.similar(g.title,item.title))));
      if(target){
        if(target.url!==item.url && !target.related.some(x=>x.url===item.url))target.related.push(item);
        continue;
      }
      groups.push({...item,related:[]});
    }
    return groups;
  }
  function groupedNotices(results){
    const batches=new Map();
    for(const r of results){
      const type=penaltyType(r);
      if(!type)continue;
      const key=r.pub+":"+type;
      if(!batches.has(key))batches.set(key,[]);
      batches.get(key).push(r);
    }
    const rows=[];
    for(const r of results){
      const batch=batches.get(r.pub+":"+penaltyType(r));
      if(!batch)rows.push(r);
      else if(batch[0]===r)rows.push({...r,notices:batch});
    }
    return rows;
  }
  function display(box,results){
    if(!results.length)return;
    const list=element("div","gd-list");
    for(const r of groupedNotices(results)){
      if(r.notices){
        list.append(penaltyCard(r.notices));
        continue;
      }
      const row=element("article","gd-item");
      const title=element("div","gd-title");
      const a=makeOrigLink(r.url);a.textContent=Finance.clean(r.title);a.className="";
      title.append(a);
      const meta=element("div","gd-meta");
      const tag=r.tier==="日报线索"?"日报·待核":r.kind==="银行公告"?"银行":r.tier==="官方发布"?"官方":"媒体";
      const label=element("span",r.tier==="官方发布"?"credit-tag official":"credit-tag",tag);
      if(r.tier==="日报线索")label.title="日报线索，原文及日期待核实";
      const place=r.scope&&!r.source.includes(r.scope)?r.scope:"";
      const stamp=r.pub+(r.clock?" "+r.clock:"");
      meta.append(label,element("span","",[r.source,place,stamp].filter(Boolean).join(" · ")));
      row.append(meta,title);
      const summary=Finance.clean(r.summary);
      if(summary)row.append(element("p","gd-summary",summary.length>185?summary.slice(0,185)+"…":summary));
      if(r.related.length){
        const details=element("details","fd-details");details.append(element("summary","",r.related.length+" 条相关来源"));
        for(const x of r.related){
          const link=makeOrigLink(x.url);link.className="";link.textContent=x.source+" · "+Finance.clean(x.title);details.append(link);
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
      $("#credit-coverage").textContent=data.updated+" · "+data.sources.length+" 个来源";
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
  const wantsQuote=q=>!q||/lpr|贷款市场报价利率/i.test(q.normalize("NFKC"));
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
    status.textContent="搜索中…";
    try{
      const useArchive=days!==1;
      const [data,archiveRows]=await Promise.all([load().catch(()=>null),useArchive?dailyLeads():[]]);
      if(seq!==version)return;
      if(!data && !archiveRows?.length)throw Error();
      const rows=(data?.items||[]).filter(r=>(!pinned||r.url!==lprUrl)&&Finance.link(r.url)&&within(r)&&(!q||match(r,q)));
      rows.sort((a,b)=>(a.grade||"C").localeCompare(b.grade||"C")||(b.pub+b.clock).localeCompare(a.pub+a.clock));
      const results=group(rows);
      const leads=group((archiveRows||[]).filter(r=>(!pinned||r.url!==lprUrl)&&within(r)&&Finance.link(r.url)&&!Finance.isSearch(r.url)&&
        (!q||match({...r,source:""},q))&&!rows.some(x=>x.url===r.url || Finance.key(x.title)===Finance.key(r.title)))
        .sort((a,b)=>b.pub.localeCompare(a.pub)));
      const direct=[],mentions=[];
      for(const r of leads)(!q||match({title:r.title,source:""},q)?direct:mentions).push(r);
      const items=[...results,...direct,...mentions];
      status.textContent=!data?"发布方数据暂不可用":!archiveRows?"日报暂不可用":
        !items.length&&!pinned?"所选时间内暂无结果":"";
      display(box,items);
      if(!results.length && !leads.length && days<30 && !(pinned&&q))box.append(button("查看近30天",()=>choose(30)));
    }catch{if(seq===version)status.textContent="发布方数据暂不可用，请稍后重试或直接查阅官网。";}
  }
  function choose(n){
    days=n;
    for(const b of $$("#credit-ranges button")){b.classList.toggle("active",+b.value===days);b.setAttribute("aria-pressed",String(+b.value===days));}
    if(!$("#ks-panel").hidden)search();
  }
  function init(){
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
      if(q){reset();if(wantsQuote(q))refreshQuote();}else search();
    };
    const updateQuote=()=>{
      if(!document.hidden&&$("#ks-panel").getClientRects().length&&wantsQuote($("#ks-input").value.trim()))refreshQuote();
    };
    document.addEventListener("visibilitychange",updateQuote);
    setInterval(updateQuote,300000);
    $("#ks-input").onkeydown=e=>{if(e.key==="Enter"&&!e.isComposing){e.preventDefault();e.currentTarget.blur();search();}};
    $("#ks-btn").onclick=search;
    choose(days);
  }
  return {init,load,search,groupedNotices,penaltyCard,penaltyType};
})();
