import type {Env} from '../env';
import {checkAccess} from '../access';
import {HttpError,json,jsonBody} from '../http';
import {active,policyInput,SCOPES,loadIntegration,type Integration} from './policy';

export async function admin(request:Request,env:Env):Promise<Response>{
  const auth=await checkAccess(request,env);
  if(!auth.ok)return json({detail:'Human sign-in required.'},403);
  const url=new URL(request.url);
  if(env.MINTY_WEBSITE_ORIGIN&&url.origin!==env.MINTY_WEBSITE_ORIGIN)return json({detail:'Not found'},404);
  if(request.method!=='GET'&&(request.headers.get('origin')&&request.headers.get('origin')!==url.origin||request.headers.get('sec-fetch-site')==='cross-site'))return json({detail:'Same-origin request required.'},403);
  try{
    if(url.pathname==='/integrations'||url.pathname==='/integrations.html'){
      if(request.method!=='GET')throw new HttpError(405,'Method not allowed.');
      return env.ASSETS.fetch(new Request(new URL('/integrations',url),request));
    }
    const id=url.pathname.match(/^\/integration-settings\/([a-f0-9-]{36})$/)?.[1];
    if(request.method==='GET'&&url.pathname==='/integration-settings'){
      const [integrations,accounts,activity]=await env.DB.batch([
        env.DB.prepare('SELECT * FROM integrations ORDER BY created_at DESC LIMIT 100'),
        env.DB.prepare('SELECT a.id,a.name,a.mask,a.purpose,i.institution_name FROM accounts a JOIN items i ON i.id=a.item_id ORDER BY a.id'),
        env.DB.prepare('SELECT integration_id,timestamp,operation,purpose,account_ids,status FROM integration_activity ORDER BY id DESC LIMIT 100'),
      ]);
      return json({integrations:integrations.results.map(r=>{const i=r as unknown as Integration;return {...i,active:active(i),purposes:JSON.parse(i.purposes),account_ids:JSON.parse(i.account_ids),scopes:JSON.parse(i.scopes)};}),accounts:accounts.results,activity:activity.results,scopes:SCOPES,
        configured:{integration_origin:env.INTEGRATION_ORIGIN??null,website_origin:env.MINTY_WEBSITE_ORIGIN??null,service_audience_set:!!env.INTEGRATION_ACCESS_AUD,oauth_storage_set:!!env.OAUTH_KV}});
    }
    if(id&&request.method==='DELETE'){
      const r=await env.DB.prepare("UPDATE integrations SET enabled=0,version=version+1,updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=? RETURNING id").bind(id).first();
      if(!r)throw new HttpError(404,'Integration not found.');
      return json({id,disabled:true,message:'New requests are blocked immediately. Also revoke the dedicated service credential in Cloudflare where applicable.'});
    }
    if(request.method!=='POST'&&request.method!=='PUT')throw new HttpError(405,'Method not allowed.');
    if((request.method==='PUT'&&!id)||(request.method==='POST'&&url.pathname!=='/integration-settings'))throw new HttpError(404,'Not found.');
    const parsed=policyInput.safeParse(await jsonBody(request));
    if(!parsed.success)throw new HttpError(422,parsed.error.issues.map(i=>i.message).join(' '));
    const p=parsed.data;
    if(id&&!await loadIntegration(env,id))throw new HttpError(404,'Integration not found.');
    if(!id&&(await env.DB.prepare('SELECT count(*) AS n FROM integrations').first<{n:number}>())!.n>=100)throw new HttpError(409,'At most 100 integrations are supported.');
    const ids=[...new Set(p.account_ids)],purposes=[...new Set(p.purposes)],scopes=[...new Set(p.scopes)];
    if(ids.length){
      const found=await env.DB.prepare('SELECT id,purpose FROM accounts WHERE id IN(SELECT value FROM json_each(?))').bind(JSON.stringify(ids)).all<{id:number;purpose:string}>();
      if(found.results.length!==ids.length||found.results.some(a=>!purposes.includes(a.purpose as 'personal'|'churning')))throw new HttpError(422,'Choose classified accounts within the permitted purposes.');
    }
    if(p.service_client_id&&await env.DB.prepare('SELECT id FROM integrations WHERE service_client_id=? AND id!=?').bind(p.service_client_id,id??'').first())throw new HttpError(409,'This service Client ID is already assigned.');
    const values=[p.name,p.auth_type,p.service_client_id,Number(p.enabled),JSON.stringify(purposes),Number(p.all_accounts),JSON.stringify(ids),JSON.stringify(scopes),p.expires_at?new Date(p.expires_at).toISOString():null];
    const key=id??crypto.randomUUID();
    if(id)await env.DB.prepare("UPDATE integrations SET name=?,auth_type=?,service_client_id=?,enabled=?,purposes=?,all_accounts=?,account_ids=?,scopes=?,expires_at=?,version=version+1,updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?").bind(...values,key).run();
    else await env.DB.prepare('INSERT INTO integrations(name,auth_type,service_client_id,enabled,purposes,all_accounts,account_ids,scopes,expires_at,id) VALUES(?,?,?,?,?,?,?,?,?,?)').bind(...values,key).run();
    return json({id:key,message:'Permissions saved. Existing OAuth grants must be authorized again.'},id?200:201);
  }catch(e){return json({detail:e instanceof HttpError?e.detail:'Unable to manage integrations.'},e instanceof HttpError?e.status:500);}
}
