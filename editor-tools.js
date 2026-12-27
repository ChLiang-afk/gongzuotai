"use strict";
(() => {
  const form=$("#prompt-form"), title=$("#ed-title"), source=$("#ed-source");
  const audience=$("#ed-audience"), direction=$("#ed-angle"), preview=$("#prompt-text");
  let selected=null;
  function refresh() {
    const custom=$("#ed-extra").value.trim();
    $("#extra-status").textContent=custom&&!title.value.trim()?"已填写自定义要求，请补充选题。":custom?"自定义要求已加入提示词开头 · "+custom.length+" 字":"切换选题时保留要求，点击写作助手时自动复制完整提示词。";
    const topic={title:title.value.trim(),cat:selected?.title===title.value.trim()?selected.cat:null};
    const [reader,kind]=Finance.angle(topic);
    audience.placeholder=topic.title?reader:"留空按选题匹配";
    direction.options[0].textContent=topic.title?kind+"（推荐）":"自动匹配";
    preview.textContent=topic.title?Finance.promptFor(topic,{
      source:source.value.trim(), audience:audience.value.trim(), kind:direction.value,
      style:$("#ed-style").value, extra:$("#ed-extra").value.trim()
    }):"先填写文章选题，即可预览提示词。";
  }
  form.addEventListener("topic-loaded",e=>{selected=e.detail;refresh();});
  form.addEventListener("input",e=>{if(e.target!==$("#ed-extra"))form.dataset.dirty="yes";refresh();});
  form.addEventListener("submit",e=>{
    e.preventDefault();
    if(!title.value.trim()){title.focus();return toast("请先填写文章选题");}
    refresh();
    copyText(preview.textContent,$("#ed-extra").value.trim()?"已复制提示词，含自定义要求":"已复制提示词，粘贴到 AI 即可");
  });
  refresh();
  const body=$("#audit-input"), audit=$("#fd-audit");
  const riskRules=[
    [/包过|包批|保过|保证(?:下款|审批|放款|通过)|一定(?:能贷|能批|下款)|无条件放款|百分百(?:下款|通过)|100[%％](?:获批|通过|下款)|必下款|秒批秒到/, "有承诺审批结果的表述，核对是否为反诈引用"],
    [/不查征信|内部渠道|强制上岸|洗白征信|征信洗白|包装流水|虚假流水|代办征信修复|消除逾期|无视黑白户/, "涉及征信或材料风险，应明确提示风险并核对语境"],
    [/私聊|私信.{0,6}(办理|额度|贷款)|加[微薇Vv]|扫码办理|联系我.{0,6}贷|代办贷款/, "检查营销引导、个人信息收集和平台规则"],
    [/最低全网|全网最低|史上最低|稳赚不赔|绝对安全|零风险|无需任何费用|零门槛|全国统一标准/, "绝对化表述，需要限定适用范围并提供依据"],
    [/(?:月息|日息|月利率|日利率|利息低至|费率低至|厘息|\d+厘)/,"核对年化口径、分期费用及计息基数"],
    [/新规|政策|通知|最新规定|明日起|今天起|全国执行|统一执行/,"核对适用地区、生效日期、文件文号及是否废止"],
    [/待补充|待核对|写透|先把事情说清|别只跟着|按先后顺序排|填写|待核实/,"可能留有提纲或未核对的素材"]
  ];
  function notes(t,b) {
    const text=t+"\n"+b, result=[];
    if(!text.trim()) return result;
    for(const [pattern,reason] of riskRules) {
      const m=pattern.exec(text);
      if(m) result.push("「"+m[0]+"」"+reason);
    }
    const urls=(text.match(/https?:\/\/[^\s<>]+/g)||[]).filter(Finance.link);
    if(!urls.length && /\d+(?:[.]\d+)?\s*(?:[%％]|元|万|亿|户|笔|年|期)|政策|新规|监管|通知/.test(text)) result.push("正文含数字或政策信息，缺少可回查的原文链接。");
    if(/利率|年化|利息|费率/.test(text) && /\d+(?:\.\d+)?[%％]/.test(text) && !/年化|年利率/.test(text)) result.push("百分比未说明年化口径，检查利率与费用的时间单位。");
    const deadline=/有效期至\s*(20\d\d)[年./-](\d{1,2})[月./-](\d{1,2})/g;
    for(const m of text.matchAll(deadline)) {
      if([m[1],m[2].padStart(2,"0"),m[3].padStart(2,"0")].join("-") < shanghaiToday()) result.push("「"+m[0]+"」日期已过，核实是否有延期文件。");
    }
    const prev=drafts.find(d=>(d.title!==t||d.body!==b) && (Finance.similar(d.title,t) || (b.length>100 && d.body===b)));
    if(prev) result.push("与已存草稿《"+prev.title+"》相近，核对是否有新增事实。");
    return result;
  }
  body.oninput=()=>{audit.hidden=true;};
  $("#btn-check").onclick=()=>{
    const text=body.value.trim();
    if(!text) {body.focus();return toast("请先粘贴需要检查的内容");}
    const found=notes("",text);
    audit.replaceChildren();
    audit.hidden=false;
    const head=document.createElement("strong");
    head.textContent=found.length?"需复核 "+found.length+" 项":"未触发本地风险规则";
    audit.append(head);
    for(const msg of [...found,"本地自查只提示疑点，政策有效性、数据和原文仍需人工核对。"]) {
      const p=document.createElement("p"); p.textContent=msg; audit.append(p);
    }
  };
})();

(() => {
  if(!$("#fd-sync-status"))return;
  const status=$("#fd-sync-status"), field=$("#fd-pass"), sync=$("#fd-sync");
  const snapshot=()=>({version:1,drafts,favorites:hotFavs});
  function merged(data) {
    if(data?.version!==1 || !Array.isArray(data.drafts) || !data.favorites || Array.isArray(data.favorites) || typeof data.favorites!=="object") throw Error("备份格式不正确。");
    const favs=Object.create(null);
    const text=x=>typeof x==="string"?x:"";
    function reference(f) {
      const normalized={url:Finance.link(f.url)};
      for(const k of ["source","title","summary","platform","pub","checked","issue","cat","savedAt"]) normalized[k]=text(f[k]);
      return normalized;
    }
    for(const [id,f] of Object.entries(data.favorites)) {
      if(!id.includes("|")||!f)continue;
      if(f===true){favs[id]=true;continue;}
      const ref=reference(f);
      if(!ref.title)ref.title=id.slice(id.indexOf("|")+1);
      if(!ref.source)ref.source=id.split("|")[0];
      if(Array.isArray(f.related))ref.related=f.related.filter(r=>r&&Finance.link(r.url)).map(reference);
      favs[id]=ref;
    }
    for(const [id,f] of Object.entries(hotFavs)) {
      if(!favs[id] || f.url || !favs[id].url) favs[id]=f;
    }
    const list=drafts.slice(), seen=new Set(list.map(d=>JSON.stringify([d.title,d.body,text(d.brief)])));
    for(const d of data.drafts) {
      if(!d||typeof d.title!=="string"||typeof d.body!=="string")throw Error("草稿内容无效。");
      const id=JSON.stringify([d.title,d.body,text(d.brief)]);
      if(!seen.has(id)) {
        list.push({title:d.title,body:d.body,brief:text(d.brief),time:text(d.time),chars:countBody(d.body)});seen.add(id);
      }
    }
    return {version:1,drafts:list,favorites:favs};
  }
  function apply(data) {
    const next=merged(data);
    const saved=localStorage.getItem(DRAFTS_STORAGE_KEY);
    try {
      localStorage.setItem(DRAFTS_STORAGE_KEY,JSON.stringify(next.drafts));
      localStorage.setItem(FAVS_STORAGE_KEY,JSON.stringify(next.favorites));
    }catch {
      if(saved==null)localStorage.removeItem(DRAFTS_STORAGE_KEY);else localStorage.setItem(DRAFTS_STORAGE_KEY,saved);
      throw Error("本机存储空间不足，请先导出备份。");
    }
    drafts=next.drafts;hotFavs=next.favorites;
    renderDrafts();renderMine();renderHot();Finance.render();
    status.textContent="已合并 "+drafts.length+" 篇草稿、"+Object.keys(hotFavs).length+" 条收藏。";
  }
  $("#fd-backup").onclick=()=>download("工作台备份-"+shanghaiToday()+".json",new Blob([JSON.stringify(snapshot())],{type:"application/json"}));
  $("#fd-import").onclick=()=>$("#fd-file").click();
  $("#fd-file").onchange=async e=>{
    const file=e.target.files[0]; if(!file)return;
    try {
      if(file.size>8*1024*1024)throw Error("备份超过 8 MB。");
      apply(JSON.parse(await file.text()));
    } catch(err){status.textContent=err instanceof SyntaxError?"无法读取该备份文件。":err.message;}
    finally {e.target.value="";}
  };
  const encode=bytes=>btoa(Array.from(bytes,b=>String.fromCharCode(b)).join(""));
  const decode=str=>Uint8Array.from(atob(str),c=>c.charCodeAt(0));
  const enc=new TextEncoder();
  async function secret(pass,salt) {
    const base=await crypto.subtle.importKey("raw",enc.encode(pass),"PBKDF2",false,["deriveKey"]);
    return crypto.subtle.deriveKey({name:"PBKDF2",hash:"SHA-256",iterations:600000,salt},base,
      {name:"AES-GCM",length:256},false,["decrypt","encrypt"]);
  }
  async function call(method,payload) {
    const res=await fetch("api/wechat/editor-sync",{method,credentials:"same-origin",cache:"no-store",
      headers:{"Content-Type":"application/json"},body:payload&&JSON.stringify(payload),signal:AbortSignal.timeout(20000)});
    if(res.status===401){$(".wechat-login-open").click();throw Error("请登录工作台后再合并。");}
    if(res.status===409)throw Error("其他设备刚保存了内容，请重新合并。");
    if(res.status===404 || !res.headers.get("content-type")?.includes("application/json")) throw Error("当前站点尚未启用同步服务，可以导出备份后在另一台设备合并。");
    if(!res.ok)throw Error("同步服务暂不可用，已保留本机内容。");
    return res.json();
  }
  sync.onclick=async()=>{
    const pass=field.value;
    if(pass.length<12)return status.textContent="请使用至少 12 位独立口令，忘记后无法解密远端内容。";
    sync.disabled=true;status.textContent="正在合并…";
    try {
      if(!crypto.subtle || !window.CompressionStream || !window.AbortSignal?.timeout) throw Error("请使用新版浏览器和 HTTPS，或选择文件备份。");
      const remote=await call("GET");
      const salt=remote.revision?decode(remote.salt):crypto.getRandomValues(new Uint8Array(16));
      const k=await secret(pass,salt);
      let result=snapshot();
      if(remote.revision){
        const buf=await crypto.subtle.decrypt({name:"AES-GCM",iv:decode(remote.iv)},k,decode(remote.blob));
        const stream=new Blob([buf]).stream().pipeThrough(new DecompressionStream("gzip"));
        result=merged(JSON.parse(await new Response(stream).text()));
      }else if(!confirm("首次同步将用该口令加密已保存的草稿和收藏。请妥善保存口令，其他设备需要同一口令。确认开始？"))return status.textContent="已取消同步。";
      const iv=crypto.getRandomValues(new Uint8Array(12));
      const gzip=new Blob([JSON.stringify(result)]).stream().pipeThrough(new CompressionStream("gzip"));
      const data=await crypto.subtle.encrypt({name:"AES-GCM",iv},k,await new Response(gzip).arrayBuffer());
      if(data.byteLength>88000)throw Error("加密备份超过本站容量，请使用文件备份。");
      await call("POST",{revision:remote.revision,salt:encode(salt),iv:encode(iv),blob:encode(new Uint8Array(data))});
      apply(result);field.value="";
    }catch(err){status.textContent=err.name==="OperationError"?"口令不匹配或密文损坏，未覆盖任何内容。":err.message;}
    finally{sync.disabled=false;}
  };
})();
