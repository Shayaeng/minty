import {z} from 'zod';
import type {Env} from '../env';
import {HttpError} from '../http';

export const SCOPES = ['accounts:read','transactions:read','bonuses:read','inventory:read','summary:read'] as const;
export const policyInput = z.object({
  name:z.string().trim().min(1).max(100), auth_type:z.enum(['service','oauth']),
  service_client_id:z.string().regex(/^[a-zA-Z0-9-]+\.access$/).nullable().default(null),
  enabled:z.boolean().default(true), purposes:z.array(z.enum(['personal','churning'])).min(1).max(2).default(['personal']),
  all_accounts:z.boolean().default(false), account_ids:z.array(z.number().int().positive().safe()).max(500).default([]),
  scopes:z.array(z.enum(SCOPES)).min(1).max(5).default(['accounts:read']),
  expires_at:z.iso.datetime({offset:true}).nullable().default(null),
}).strict().superRefine((v,ctx)=>{
  if ((v.auth_type==='service') !== Boolean(v.service_client_id)) ctx.addIssue({code:'custom',message:'Service integrations require the dedicated Access Client ID; OAuth integrations do not accept one.'});
  if (!v.all_accounts && !v.account_ids.length) ctx.addIssue({code:'custom',message:'Select individual accounts or explicitly allow all accounts.'});
  if (v.all_accounts && v.account_ids.length) ctx.addIssue({code:'custom',message:'Choose all accounts or selected accounts, not both.'});
  if (v.expires_at && Date.parse(v.expires_at)<=Date.now()) ctx.addIssue({code:'custom',message:'Expiration must be in the future.'});
});
export interface Integration {
  id:string; name:string; auth_type:'service'|'oauth'; service_client_id:string|null;
  enabled:number; purposes:string; all_accounts:number; account_ids:string; scopes:string;
  expires_at:string|null; version:number;
}
export async function loadIntegration(env:Env,id:string):Promise<Integration|null> {
  return env.DB.prepare('SELECT * FROM integrations WHERE id=?').bind(id).first<Integration>();
}
export function active(i:Integration|null):i is Integration {
  return !!i && i.enabled===1 && (!i.expires_at || Date.parse(i.expires_at)>Date.now());
}
export function choosePurpose(i:Integration,value:unknown):'personal'|'churning' {
  const allowed=JSON.parse(i.purposes) as string[];
  const p=value??(allowed.length===1?allowed[0]:undefined);
  if ((p!=='personal' && p!=='churning') || !allowed.includes(p)) throw new HttpError(403,'Purpose is not permitted; choose one authorized purpose explicitly.');
  return p;
}
export function requireScope(i:Integration,scope:string):void {
  if (!(JSON.parse(i.scopes) as string[]).includes(scope)) throw new HttpError(403,'Data scope is not permitted.');
}
export async function consumeRate(env:Env,id:string):Promise<void> {
  const minute=Math.floor(Date.now()/60000);
  const [r]=await env.DB.batch([
    env.DB.prepare('INSERT INTO integration_rate_limits(integration_id,minute,n) VALUES(?,?,1) ON CONFLICT(integration_id,minute) DO UPDATE SET n=n+1 RETURNING n').bind(id,minute),
    env.DB.prepare('DELETE FROM integration_rate_limits WHERE minute<?').bind(minute-60),
  ]);
  if (Number((r.results[0] as {n:number})?.n)>60) throw new HttpError(429,'Integration request limit reached. Retry in a minute.');
}
export async function activity(env:Env,id:string|null,operation:string,purpose:string|null,ids:number[],status:'success'|'denied'|'error'|'rate_limited'):Promise<void> {
  // Fixed operation names only; never raw URLs, bodies, credentials or data descriptions.
  await env.DB.batch([
    env.DB.prepare('INSERT INTO integration_activity(integration_id,operation,purpose,account_ids,status) VALUES(?,?,?,?,?)').bind(id,operation,purpose,JSON.stringify([...new Set(ids)].slice(0,100)),status),
    env.DB.prepare("DELETE FROM integration_activity WHERE id <= (SELECT coalesce(max(id),0)-1000 FROM integration_activity) OR timestamp < strftime('%Y-%m-%dT%H:%M:%fZ','now','-30 days')"),
  ]);
}
