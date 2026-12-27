"use strict";
const CreditSearch=(()=>{
  const portals=[
    ["金融监管总局","https://www.nfra.gov.cn/"],["中国人民银行","https://www.pbc.gov.cn/"],
    ["中国政府网","https://www.gov.cn/zhengce/"],["征信中心","https://www.pbccrc.org.cn/"],
    ["国家税务总局","https://www.chinatax.gov.cn/"],["中国银行","https://www.boc.cn/"],
    ["建设银行","https://www.ccb.com/"],["工商银行","https://www.icbc.com.cn/"],
    ["农业银行","https://www.abchina.com/"],["武汉公积金","https://gjj.wuhan.gov.cn/"],
    ["广州公积金","https://gjj.gz.gov.cn/"]
  ];
  const times=["24小时","近3天","近7天","近30天"];
  const synonyms={"助贷监管":["助贷","互联网贷款","互联网联合贷款"],"房抵贷":["房抵贷","房产抵押","房屋抵押"],
    "公积金":["公积金","商转公"],"征信":["征信","信用报告"],"经营贷":["经营贷","经营性贷款","经营性抵押贷款"],
    "消费贷贴息":["消费贷款贴息","消费贷贴息","消费贷款财政贴息"],"lpr":["lpr","贷款市场报价利率"]};
  let days=7,version=0,index=null,loaded=0,controller;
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
  function group(rows){
    const groups=[],counts=new Map();
    for(const item of rows){
      const target=groups.find(g=>g.url===item.url || eventKey(g.title)===eventKey(item.title) || Finance.similar(g.title,item.title));
      if(target){
        if(target.url!==item.url && !target.related.some(x=>x.url===item.url))target.related.push(item);
        continue;
      }
      const n=counts.get(item.source)||0;
      if(n>=2)continue;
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
      meta.append(element("span",r.tier==="官方发布"?"credit-tag official":"credit-tag",r.tier),
        document.createTextNode(" "+r.source+" · "+(r.pub?r.pub+" "+(r.clock||""):"发布日期待核实")));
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
      addSourceActions(acts,{...r,platform:"信贷搜索"});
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
      $("#credit-coverage").textContent=data.updated+" 检查。近期成功读取的来源包括"+data.sources.join("、")+"。下方是可单独核查的官网，未覆盖所有机构。";
      return data;
    }finally{clearTimeout(timer);}
  }
  async function search(){
    reset();
    const q=$("#ks-input").value.trim(),seq=version;
    if(q && !Finance.key(q))return $("#ks-input").focus();
    const status=$("#ks-status"),box=$("#ks-results");
    status.textContent="正在查询发布方记录…";
    try{
      const data=await load();
      if(seq!==version)return;
      const rows=data.items.filter(r=>Finance.link(r.url)&&within(r)&&(q?match(r,q):/贷款|房贷|车贷|信贷|信用卡|公积金|征信|助贷|经营贷|LPR|利率|房抵贷|消费贷/i.test(r.title)));
      rows.sort((a,b)=>Number(b.tier==="官方发布")-Number(a.tier==="官方发布")||(b.pub+b.clock).localeCompare(a.pub+a.clock));
      const results=group(rows);
      const n=results.filter(r=>r.tier==="官方发布").length;
      const range=times[[1,3,7,30].indexOf(days)];
      status.textContent=(q?"":"近期信贷资讯 · ")+range+" · "+(n?"官方发布 "+n+" 条":"收录范围内暂无匹配的官方原文")+
        (results.length>n?" · 媒体报道 "+(results.length-n)+" 条":"")+"。"+(days===1?"仅含有明确时分的记录。":"");
      status.append(element("div","credit-note",data.updated+" 检查 · 同一来源最多展示 2 条"));
      if(q && !results.length) status.append(element("div","credit-note","已收录的 "+data.sources.length+" 个来源中暂无匹配，可更换关键词或清空搜索查看近期资讯。"));
      display(box,results);
      if(!n && days<30)box.append(button("查看近30天",()=>choose(30)));
    }catch{if(seq===version)status.textContent="发布方数据暂不可用，请稍后重试或直接查阅官网。";}
    if(seq===version)$("#ks-extend").hidden=!q;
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
    for(const [i,n] of [1,3,7,30].entries()){
      const b=button(times[i],()=>choose(n));b.value=n;$("#credit-ranges").append(b);
    }
    for(const key of ["助贷监管","征信","LPR","经营贷","房抵贷","公积金","消费贷贴息"]){
      $("#ks-chips").append(button(key,()=>{$("#ks-input").value=key;search();}));
    }
    for(const [label,url] of portals){const a=makeOrigLink(url);a.textContent=label+" ↗";$("#ks-links").append(a);}
    $("#ks-input").oninput=()=>$("#ks-input").value.trim()?reset():search();
    document.querySelector('[data-target="search"]').addEventListener("click",search);
    $("#ks-input").onkeydown=e=>{if(e.key==="Enter"&&!e.isComposing){e.preventDefault();e.currentTarget.blur();search();}};
    $("#ks-btn").onclick=search;$("#ks-extend").onclick=extend;
    choose(days);
  }
  return {init,load};
})();
