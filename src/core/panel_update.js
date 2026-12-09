const REPO='2595378554-netizen/elohia-war-panel';
const FILE='dist/elohia_panel.bundle.js';
const CACHE='elohia_war_panel_bundle_cache_v2', META='elohia_war_panel_update_meta_v2';
const cdns=['cdn','fastly','gcore','testingcf'];
const marker=/ELOHIA_RELEASE\/(\d+\.\d+\.\d+)\/([0-9a-f]{8})/;
export const runningRelease=typeof __ELOHIA_PANEL_RELEASE__==='string'?__ELOHIA_PANEL_RELEASE__:'';
export const releaseLabel=id=>id?.match(marker)?.slice(1).join(' · ') || '未知构建';

// The same checksum is used at build and download time, including on HTTP LAN hosts.
export function bundleChecksum(source) {
  let hash=2166136261;
  for(let i=0;i<source.length;i++) hash=Math.imul(hash^source.charCodeAt(i),16777619);
  return (hash>>>0).toString(16).padStart(8,'0');
}
function inspectBundle(code) {
  if(!code.startsWith('var ElohiaPanelBundle=') || !code.trimEnd().endsWith('})();') ||
    !code.includes('__ELOHIA_APP__') || code.length<50000) throw Error('面板包不完整');
  const match=marker.exec(code);
  if(!match) throw Error('线上包尚无构建标识');
  const normalized=code.replace(/\r\n/g,'\n').replace(marker,'ELOHIA_RELEASE/$1/________');
  if(bundleChecksum(normalized)!==match[2]) throw Error('面板包校验失败');
  return match[0];
}
export function createPanelUpdater({storage,online,fetchImpl=globalThis.fetch,reloadHost,current=runningRelease}) {
  let busy=false, staged=null, attempts=[], message='';
  const read=key=>{try{return storage()?.getItem(key) || '';}catch{return '';}};
  const meta=()=>{try{return JSON.parse(read(META)) || {};}catch{return {};}};
  const writeMeta=patch=>{try{storage()?.setItem(META,JSON.stringify({...meta(),...patch}));}catch{}};
  const cachedId=()=>marker.exec(read(CACHE))?.[0] || '';
  function info() {
    const cached=online?cachedId():'';
    return {current,cached,online,busy,message,attempts,last:meta(),pending:online && (!!staged || !!cached && cached!==current)};
  }
  async function request(url,json=false) {
    const ctrl=new AbortController(),timer=setTimeout(()=>ctrl.abort(),json?4500:10000);
    try {
      const response=await fetchImpl(url,{cache:'no-store',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',signal:ctrl.signal});
      if(!response.ok) throw Error('HTTP '+response.status);
      return await (json?response.json():response.text());
    } finally {clearTimeout(timer);}
  }
  async function check(force=false) {
    if(busy) return;
    busy=true;message='';attempts=[];
    let source='',status='error';
    try {
      let sha='';
      try {
        const data=await request('https://api.github.com/repos/'+REPO+'/commits/main',true);
        if(!/^[a-f0-9]{40}$/i.test(data?.sha)) throw Error('缺少提交号');
        sha=data.sha;attempts.push('GitHub · '+sha.slice(0,8));
      } catch {attempts.push('GitHub 提交索引不可用，改查 main');}
      const ref=sha || 'main',suffix='/'+FILE+'?t='+Date.now();
      const urls=cdns.map(c=>'https://'+c+'.jsdelivr.net/gh/'+REPO+'@'+ref+suffix);
      const raw='https://raw.githubusercontent.com/'+REPO+'/'+ref+suffix;
      if(sha) urls.push(raw);else urls.unshift(raw);
      const baseline=(online && cachedId()) || current;
      let code='',release='';
      for(const url of urls) {
        const host=new URL(url).hostname;
        try {
          const text=await request(url);
          const id=inspectBundle(text);
          attempts.push(host+' · 校验通过');
          if(!sha && url!==raw && id===current && baseline!==current) continue;
          release=id;code=text;source=host;
          if(sha || url===raw || id!==baseline) break;
        } catch(e) {attempts.push(host+' · '+e.message);}
      }
      if(!release) throw Error('未取得可校验的面板包，已保留原缓存。');
      const label=releaseLabel(release);
      if(!online) {
        status=release===current?'latest':'preview';
        message=(release===current?'本地预览与线上一致 · ':'线上构建 · ')+label;
      } else {
        const sameCache=read(CACHE)===code;
        if(force || !sameCache) {
          try {storage().setItem(CACHE,code);}catch {throw Error('无法写入面板缓存，请检查浏览器可用空间或存储权限。');}
        }
        if(force || release!==current) {
          staged=code;status=force?'forced':'updated';
          message=(force?'已重新下载':'新版已就绪')+' · '+label+'，刷新酒馆后生效。';
        } else {
          staged=null;status='latest';
          message=(!sha && source!=='raw.githubusercontent.com'?'镜像版本与当前一致 · ':'当前已是最新版本 · ')+label;
        }
      }
    } catch(e) {message=e.message;}
    finally {busy=false;if(online) writeMeta({lastCheckAt:Date.now(),lastStatus:status,lastSource:source});}
  }
  function apply() {
    if(busy || !online) return;
    const code=staged || read(CACHE);
    inspectBundle(code);
    // An older loader may have finished a background fetch since the manual check.
    if(staged && read(CACHE)!==staged) storage().setItem(CACHE,staged);
    reloadHost();
  }
  return {info,check,apply};
}
