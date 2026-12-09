export const SUBAPI_STORAGE_KEY='elohia_subapi_cfg_v2';
function configFields(input={}) {
  return {baseUrl:String(input.baseUrl ?? '').trim(),apiKey:String(input.apiKey ?? '').trim(),model:String(input.model ?? '').trim()};
}
export function loadSubApiConfig(storage) {
  try {
    storage ??= globalThis.localStorage;
    const stored=JSON.parse(storage.getItem(SUBAPI_STORAGE_KEY)) || {};
    const clean=configFields(stored);
    if(Object.hasOwn(stored,'temperature') || Object.hasOwn(stored,'timeoutMs')) {
      try {storage.setItem(SUBAPI_STORAGE_KEY,JSON.stringify(clean));}catch { /* Read-only storage still supplies the saved connection. */ }
    }
    return clean;
  } catch {return configFields();}
}
export function saveSubApiConfig(config,storage=globalThis.localStorage) {
  const clean=configFields(config);
  if(clean.baseUrl) normalizeApiUrl(clean.baseUrl);
  storage.setItem(SUBAPI_STORAGE_KEY,JSON.stringify(clean));
  return clean;
}
export function clearSubApiConfig(storage=globalThis.localStorage) {storage.removeItem(SUBAPI_STORAGE_KEY);}
function endpointUrl(base,endpoint) {
  let url;
  try {url=new URL(base);}catch {throw Error('接口地址无效');}
  if(!['http:','https:'].includes(url.protocol) || url.username || url.password) throw Error('请使用 HTTP 或 HTTPS 接口地址');
  const path=url.pathname.replace(/\/+$/,'').replace(/\/(?:chat\/completions|models)$/,'');
  url.pathname=path+'/'+endpoint;url.hash='';
  return url.href;
}
export const normalizeApiUrl=base=>endpointUrl(base,'chat/completions');
function authHeaders(key) {
  const headers=new Headers();
  headers.set('Authorization','Bearer '+key);
  return headers;
}
export async function listSubApiModels(config,fetchImpl=globalThis.fetch,signal) {
  const {baseUrl,apiKey}=configFields(config);
  if(!baseUrl || !apiKey) throw Error('请先填写接口地址和 API Key');
  const url=endpointUrl(baseUrl,'models');
  let response;
  try {
    response=await fetchImpl(url,{method:'GET',headers:authHeaders(apiKey),redirect:'error',credentials:'omit',signal});
  } catch {throw Error('请求模型列表失败，请检查接口地址和网络连接');}
  if(!response.ok) throw Error('拉取模型列表失败（HTTP '+response.status+'）');
  const body=await response.json().catch(()=>null);
  if(!Array.isArray(body?.data)) throw Error('接口返回的模型列表格式无效');
  const ids=body.data.map(entry=>typeof entry?.id==='string'?entry.id.trim():'').filter(Boolean);
  return [...new Set(ids)].sort();
}
export const configured=c=>['baseUrl','apiKey','model'].every(k=>typeof c?.[k]==='string' && c[k].trim());
const isObject=v=>v!==null && typeof v==='object' && !Array.isArray(v);
export function extractJsonObject(rawText) {
  const bad={ok:false,reason:'invalid_json',rawText};
  if(typeof rawText!=='string') return bad;
  const text=rawText.trim().replace(/^```(?:json)?\s*|\s*```$/gi,'');
  try {const data=JSON.parse(text);return isObject(data)?{ok:true,data}:bad;}catch { /* prose around a JSON object */ }
  const start=text.indexOf('{');if(start<0) return bad;
  let depth=0,quoted=false,escape=false;
  for(let i=start;i<text.length;i++) {
    const c=text[i];
    if(quoted) {
      if(escape) escape=false;
      else if(c==='\\') escape=true;
      else if(c==='"') quoted=false;
    } else if(c==='"') quoted=true;
    else if(c==='{') depth++;
    else if(c==='}' && --depth===0) {
      try {return {ok:true,data:JSON.parse(text.slice(start,i+1))};}catch {return bad;}
    }
  }
  return bad;
}
export async function callSubApiJson({systemPrompt,userPrompt,config,fetchImpl=globalThis.fetch}) {
  if(!configured(config)) return {ok:false,reason:'unconfigured'};
  const c=configFields(config);let url;
  try {url=normalizeApiUrl(c.baseUrl);}catch {return {ok:false,reason:'invalid_url'};}
  const body={model:c.model,messages:[{role:'system',content:systemPrompt},{role:'user',content:userPrompt}],
    response_format:{type:'json_object'}};
  try {
    const headers=authHeaders(c.apiKey);
    headers.set('Content-Type','application/json');
    for(let attempt=0;attempt<2;attempt++) {
      const response=await fetchImpl(url,{method:'POST',redirect:'error',credentials:'omit',
        headers,body:JSON.stringify(body)});
      if(response.ok) {
        const raw=(await response.json())?.choices?.[0]?.message?.content;
        const result=extractJsonObject(raw);
        if(!result.ok || raw.includes(c.apiKey) || JSON.stringify(result.data).includes(c.apiKey)) return {ok:false,reason:'invalid_json'};
        return result;
      }
      if(attempt===0 && response.status===400) {
        const detail=await response.text();
        if(/response_format/i.test(detail) && /unsupported|not supported|does not support|unknown|unrecogni[sz]ed|not permitted|不支持|未知/i.test(detail)) {
          delete body.response_format;continue;
        }
      }
      return {ok:false,reason:'http_'+response.status};
    }
  } catch {return {ok:false,reason:'network_error'};}
}
export async function testSubApiConnection(config,fetchImpl) {
  const start=Date.now(),r=await callSubApiJson({systemPrompt:'只输出 JSON 对象。',userPrompt:'返回 {"ok":true}',config,fetchImpl});
  const ok=r.ok && r.data.ok===true;
  return {ok,latencyMs:Date.now()-start,message:ok?'连接成功':('连接失败 · '+(r.reason || '返回格式不符'))};
}
