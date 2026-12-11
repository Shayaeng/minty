import {AuthorizationError,OAuthAuthorizationServer,OAuthError} from '@cloudflare/workers-oauth-provider';
import type {Env} from '../env';
import {checkAccess} from '../access';
import {HttpError,json} from '../http';
import {active,loadIntegration,type Integration} from './policy';
import {limitedText} from './body';

export function origins(env:Env){
  const parse=(raw:unknown)=>{
    if(typeof raw!=='string') throw new HttpError(503,'Integration origins are not configured.');
    const u=new URL(raw);
    if(u.origin!==raw||u.username||u.password||u.protocol!=='https:'&&!['localhost','127.0.0.1'].includes(u.hostname))throw new HttpError(503,'Invalid integration origin configuration.');
    return u.origin;
  };
  const integration=parse(env.INTEGRATION_ORIGIN),website=parse(env.MINTY_WEBSITE_ORIGIN);
  if(integration===website)throw new HttpError(503,'Use a separate integration hostname.');
  return {integration,website};
}
export function authorizationServer(env:Env){
  const {integration,website}=origins(env);
  return new OAuthAuthorizationServer<Env>({
    issuer:integration, resources:[integration+'/mcp'], defaultResource:integration+'/mcp',
    authorizeEndpoint:website+'/integrations/authorize',tokenEndpoint:integration+'/oauth/token',
    clientRegistrationEndpoint:integration+'/oauth/register',scopesSupported:['mcp:read','offline_access'],
    // Explicit undefined disables registration expiry in provider 1.4.1. Omitting
    // this property selects its 90-day default; tokens still expire independently.
    accessTokenTTL:300,refreshTokenTTL:86400*7,clientRegistrationTTL:undefined,
    // Dynamic registration avoids remote metadata fetches/SSRF and works with ChatGPT.
    clientIdMetadataDocumentEnabled:false,
    tokenExchangeCallback:async({props,env:bindings})=>{
      const p=props as {integrationId?:string;version?:number};
      const i=await loadIntegration(bindings,p.integrationId||'');
      if(!active(i)||i.auth_type!=='oauth'||i.version!==p.version)throw new OAuthError('invalid_grant',{description:'Integration was revoked or changed.'});
      return {};
    },
    onError:()=>{}, // Never log token endpoint bodies or library diagnostics containing credentials.
  });
}
const esc=(value:unknown)=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
// Match only fixed provider messages, never emit its descriptions (some contain
// untrusted parameters), error objects, URLs, IDs, cookies, handles or credentials.
function authorizationFailure(error:AuthorizationError,stage:string){
  const reasons:Record<string,string>={
    'Invalid client_id':'client_registration_unknown_or_expired',
    'client_id is required':'client_id_missing',
    'Invalid redirect URI':'redirect_uri_invalid',
    'Missing transaction handle':'consent_handle_missing',
    'This authorization was not started in this browser; start again':'consent_cookie_missing',
    'This authorization belongs to a different browser session; start again':'consent_browser_mismatch',
    'This authorization expired or was already used; start again':'consent_expired_or_used',
  };
  const reason=reasons[error.description||'']||(stage==='parse_request'?'authorization_parameters_invalid':'authorization_validation_failed');
  console.warn('minty_oauth_authorization_rejected',{stage,reason});
}
export async function consent(request:Request,env:Env){
  const {website}=origins(env);
  if(new URL(request.url).origin!==website)return json({detail:'Not found'},404);
  const human=await checkAccess(request,env);
  if(!human.ok)return json({detail:'Human sign-in required.'},403);
  if(!env.OAUTH_KV)throw new HttpError(503,'OAuth storage has not been configured.');
  const api=authorizationServer(env).getOAuthApi(env);
  let stage='parse_request';
  try{
    if(request.method==='GET'){
      const auth=await api.parseAuthRequest(request);
      if(auth.scope.some(s=>!['mcp:read','offline_access'].includes(s)))throw new HttpError(400,'Only read-only MCP authorization is supported.');
      stage='begin_consent';
      const description=await api.describeConsent(auth),transaction=await api.beginConsent(auth);
      const result=await env.DB.prepare("SELECT * FROM integrations WHERE auth_type='oauth' AND enabled=1 ORDER BY name").all<Integration>();
      const options=result.results.filter(active).map(i=>`<label><input type="radio" name="integration" value="${esc(i.id)}" required><strong>${esc(i.name)}</strong><br>Purposes: ${esc(JSON.parse(i.purposes).join(', '))}; ${i.all_accounts?'all accounts within those purposes':'account IDs '+esc(JSON.parse(i.account_ids).join(', '))}; scopes: ${esc(JSON.parse(i.scopes).join(', '))}${i.expires_at?'; expires '+esc(i.expires_at):''}</label>`).join('');
      const headers=new Headers(transaction.headers);headers.set('content-type','text/html; charset=utf-8');headers.set('cache-control','no-store');
      return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Authorize Minty integration</title><link rel="stylesheet" href="/accounts.css"><link rel="stylesheet" href="/household.css"></head><body><main class="household-page"><h1>Share read-only Minty data?</h1><p>Client: <strong>${esc(description.clientName)}</strong>. Return destination: <strong>${esc(description.redirectHost)}</strong>.</p><p>Client names are self-reported. Only approve a connection you started. Data returned to this client is shared with that AI service. It cannot change Minty records.</p><p>Access tokens last five minutes and may be renewed for up to seven days, subject to earlier integration expiration or revocation. No additional financial permission is granted by offline access.</p>${description.redirectIsLoopback?'<p>The callback goes to a local app. Any local process could be listening.</p>':''}<p>Select one integration permission set. Its purposes, accounts and data scopes are the maximum this grant can read. Changing permissions later requires authorization again.</p><form method="POST" action="/integrations/authorize"><input type="hidden" name="handle" value="${esc(transaction.handle)}">${options||'<p>No enabled OAuth integrations. Create one in Integrations settings first.</p>'}<button name="decision" value="allow" ${options?'':'disabled'}>Allow read-only access</button><button name="decision" value="deny" formnovalidate>Deny</button></form><a href="/integrations">Manage integrations</a></main></body></html>`,{headers});
    }
    if(request.method!=='POST')return json({detail:'Method not allowed'},405);
    if(request.headers.get('origin')!==website || request.headers.get('sec-fetch-site')==='cross-site')throw new HttpError(403,'Same-origin consent required.');
    const text=await limitedText(request);
    const form=new URLSearchParams(text),handle=form.get('handle')||'';
    stage='deny_consent';
    if(form.get('decision')!=='allow'){
      const denied=await api.denyConsent(request,handle);
      const headers=new Headers(denied.headers);headers.set('location',denied.redirectTo);headers.set('cache-control','no-store');return new Response(null,{status:302,headers});
    }
    const i=await loadIntegration(env,form.get('integration')||'');
    if(!active(i)||i.auth_type!=='oauth')throw new HttpError(403,'Integration is unavailable.');
    stage='approve_consent';
    const approved=await api.approveConsent(request,handle);
    const scope=['mcp:read',...(approved.request.scope.includes('offline_access')?['offline_access']:[])];
    stage='complete_authorization';
    const grant=await api.completeAuthorization({request:approved.request,userId:i.id,scope,metadata:{integrationId:i.id},props:{integrationId:i.id,version:i.version}});
    const headers=new Headers(approved.headers);headers.set('location',grant.redirectTo);headers.set('cache-control','no-store');return new Response(null,{status:302,headers});
  }catch(e){if(e instanceof AuthorizationError){authorizationFailure(e,stage);return json({detail:'Invalid or expired OAuth authorization request.'},400);}throw e;}
}
