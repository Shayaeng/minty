import type {Env} from '../env';
import {checkServiceAccess} from '../access';
import {HttpError,json} from '../http';
import {limitedText} from './body';
import {active,activity,consumeRate,loadIntegration,type Integration} from './policy';
import {authorizationServer,origins} from './oauth';
import {integrationPath} from './paths';
import {OPERATIONS,read,type Operation} from './data';
import {operationOutputs} from './schemas';

export async function integrationRouter(request:Request,env:Env,ctx:ExecutionContext):Promise<Response>{
  let identity:Integration|null=null;
  const path=new URL(request.url).pathname;
  const operation=(path==='/mcp'?'mcp':path.startsWith('/api/v1/')&&Object.hasOwn(OPERATIONS,path.slice(8))?path.slice(8):'protocol');
  try{
    const {integration,website}=origins(env),url=new URL(request.url);
    if(url.origin!==integration)return json({detail:'Not found'},404);
    const origin=request.headers.get('origin');
    if(origin&&origin!==integration&&origin!==website)return json({detail:'Origin not allowed'},403);
    if(!integrationPath(path))return json({detail:'Not found'},404);
    if(!env.RL_GENERAL)throw new HttpError(503,'Integration edge limiter is not configured.');
    if(!(await env.RL_GENERAL.limit({key:'integration-edge:'+(request.headers.get('cf-connecting-ip')||'unknown')})).success)throw new HttpError(429,'Try again later.');
    if(path.startsWith('/.well-known/oauth-protected-resource'))return json({resource:integration+'/mcp',authorization_servers:[integration],scopes_supported:['mcp:read','offline_access'],bearer_methods_supported:['header']});
    if(path.startsWith('/.well-known/oauth-')||path.startsWith('/oauth/')){
      if(!env.OAUTH_KV)throw new HttpError(503,'OAuth storage is not configured.');
      if(request.method==='POST')request=new Request(request,{body:await limitedText(request)});
      return authorizationServer(env).fetch(request,env,ctx);
    }
    const bearer=request.headers.get('authorization');
    if(bearer){
      if(request.headers.has('cf-access-jwt-assertion')||!/^Bearer [^\s]+$/.test(bearer)||!env.OAUTH_KV)throw new HttpError(401,'Integration authentication required.');
      const token=await authorizationServer(env).validateToken<{integrationId:string;version:number}>(integration+'/mcp',bearer.slice(7),env);
      if(token?.scope.includes('mcp:read')){
        identity=await loadIntegration(env,token.props.integrationId);
        if(identity?.auth_type!=='oauth'||identity.version!==token.props.version)identity=null;
      }
    }else{
      const client=await checkServiceAccess(request,env);
      if(client)identity=await env.DB.prepare("SELECT * FROM integrations WHERE auth_type='service' AND service_client_id=?").bind(client).first<Integration>();
    }
    if(!active(identity))throw new HttpError(401,'Integration authentication required.');
    await consumeRate(env,identity.id);
    if(path==='/mcp'){
      if(!['POST','GET'].includes(request.method))throw new HttpError(405,'Read-only MCP transport.');
      if(request.method==='POST'){
        const body=await limitedText(request);
        request=new Request(request,{body});
      }
      const result=await (await import('./mcp')).mcp(request,env,identity);
      await activity(env,identity.id,'mcp',null,[],result.ok?'success':'denied');
      return result;
    }
    if(request.method!=='GET')throw new HttpError(405,'Integration API is read-only.');
    const name=path.slice('/api/v1/'.length);
    if(!Object.hasOwn(OPERATIONS,name))throw new HttpError(404,'Endpoint not found.');
    const input:Record<string,unknown>={};
    for(const [key,value] of url.searchParams){
      if(key in input)throw new HttpError(422,'Duplicate filter.');
      input[key]=['after','limit','account_id','offer_id'].includes(key)?Number(value):key==='include_closed'&&['true','false'].includes(value)?value==='true':value;
    }
    const header=request.headers.get('x-minty-purpose');
    if(header){if(input.purpose&&input.purpose!==header)throw new HttpError(422,'Purpose filters must match.');input.purpose=header;}
    return json(operationOutputs[name as Operation].parse(await read(env,identity,name as Operation,input)));
  }catch(e){
    const status=e instanceof HttpError?e.status:503;
    await activity(env,identity?.id??null,operation,null,[],status===429?'rate_limited':status<500?'denied':'error').catch(()=>{});
    return json({detail:e instanceof HttpError?e.detail:'Integration unavailable.'},status,status===401?{'www-authenticate':`Bearer resource_metadata="${env.INTEGRATION_ORIGIN}/.well-known/oauth-protected-resource/mcp"`}:status===429?{'retry-after':'60'}:{});
  }
}
