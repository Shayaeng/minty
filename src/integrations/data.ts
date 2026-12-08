import {z} from 'zod';
import type {Env} from '../env';
import {HttpError} from '../http';
import {purposeView,cacheTable} from '../purpose';
import {countingDb,budgetRefusal,recordReads} from '../limits';
import {accountClosure,evaluateOffer} from '../../public/bonus-rules.js';
import {active,activity,choosePurpose,loadIntegration,requireScope,type Integration} from './policy';
import {reviewCriteria} from './review';

const date=z.iso.date();
export const readInput=z.object({
  purpose:z.enum(['personal','churning']).optional(), account_id:z.number().int().positive().safe().optional(),
  offer_id:z.number().int().positive().safe().optional(), after:z.number().int().nonnegative().safe().default(0),
  limit:z.number().int().min(1).max(100).default(50), from:date.optional(), to:date.optional(),
  query:z.string().trim().max(48).refine(s=>new TextEncoder().encode(s).length<=48).optional(),
  include_closed:z.boolean().default(false),
}).strict().refine(v=>!v.from||!v.to||v.from<=v.to,{message:'from must be on or before to'});
export type ReadInput=z.infer<typeof readInput>;
export const OPERATIONS={
  list_accounts:'accounts:read', get_account:'accounts:read', list_transactions:'transactions:read',
  get_account_summary:'summary:read', list_bonus_offers:'bonuses:read',
  list_bonus_requirements:'bonuses:read',list_bonus_payments:'bonuses:read', list_accounts_needing_review:'inventory:read',
} as const;
export type Operation=keyof typeof OPERATIONS;
const f=readInput.shape;
const page={purpose:f.purpose,account_id:f.account_id,after:f.after,limit:f.limit};
const dates={from:f.from,to:f.to};
export const operationInputs={
  list_accounts:z.object({...page,query:f.query}).strict(),
  get_account:z.object({purpose:f.purpose,account_id:f.account_id.unwrap()}).strict(),
  list_transactions:z.object({...page,...dates,query:f.query}).strict(),
  get_account_summary:z.object({purpose:f.purpose,account_id:f.account_id,...dates}).strict(),
  list_bonus_offers:z.object({...page,...dates,offer_id:f.offer_id}).strict(),
  list_bonus_requirements:z.object({...page,...dates,offer_id:f.offer_id}).strict(),
  list_bonus_payments:z.object({...page,...dates,offer_id:f.offer_id}).strict(),
  list_accounts_needing_review:z.object({...page,query:f.query,include_closed:f.include_closed}).strict(),
};

/** The only financial query boundary used by API and MCP. Permissions constrain the account
 * relation before joins, search, pagination, counts or aggregation. Never use household caches. */
function authorized(i:Integration,purpose:'personal'|'churning') {
  return `WITH authorized AS (SELECT a.* FROM ${purposeView('accounts',purpose)} a JOIN integrations g ON g.id=?
    WHERE g.enabled=1 AND g.version=? AND (g.expires_at IS NULL OR julianday(g.expires_at)>julianday('now'))
    AND EXISTS(SELECT 1 FROM json_each(g.purposes) p WHERE p.value=?)
    AND (g.all_accounts=1 OR a.id IN(SELECT value FROM json_each(g.account_ids))))`;
}
const accountFields=`a.id,a.name,a.mask,a.owner AS owner_id,a.type,a.subtype,a.detailed_type,a.currency,
  a.balance_current_cents AS balance_cents,a.balance_available_cents AS available_cents,
  CASE WHEN a.is_manual=1 THEN a.balance_as_of ELSE substr(a.updated_at,1,10) END AS balance_as_of,
  a.updated_at,a.is_manual,a.inventory_only,a.holder_name,a.beneficiary_name,a.responsible_adult_name,
  coalesce(a.institution_manual,i.institution_name) AS institution,
  coalesce(l.account_status,'open') AS account_status,l.opened_date,l.closed_date,
  l.inventory_last_checked_date,l.inventory_next_review_date`;

export async function read(env:Env,identity:Integration,operation:Operation,input:unknown) {
  const integration=await loadIntegration(env,identity.id);
  if (!active(integration) || integration.version!==identity.version) throw new HttpError(401,'Integration is unavailable.');
  requireScope(integration,OPERATIONS[operation]);
  const shape=operationInputs[operation].safeParse(input);
  const parsed=readInput.safeParse(shape.success?shape.data:null);
  if (!parsed.success) throw new HttpError(422,'Invalid read filters, date range or pagination.');
  const q=parsed.data,purpose=choosePurpose(integration,q.purpose);
  const bonusOperation=['list_bonus_offers','list_bonus_requirements','list_bonus_payments'].includes(operation);
  if(q.offer_id&&!bonusOperation)throw new HttpError(422,'offer_id is only supported by bonus tools.');
  if(q.query&&bonusOperation||['list_accounts','get_account','list_accounts_needing_review'].includes(operation)&&(q.from||q.to))throw new HttpError(422,'These filters do not apply to this tool.');
  if(operation==='list_bonus_offers')q.limit=Math.min(q.limit,20);
  if (operation==='get_account'&&!q.account_id) throw new HttpError(422,'account_id is required.');
  if (await budgetRefusal(env)) throw new HttpError(429,'Household database read budget reached.');
  const counted=countingDb(env.DB),db=counted.db,base=[integration.id,integration.version,purpose];
  const cte=authorized(integration,purpose);
  const rows=async(sql:string,args:unknown[]=[]) => (await db.prepare(`${cte} ${sql}`).bind(...base,...args).all<Record<string,unknown>>()).results;
  let items:Record<string,unknown>[]=[];
  try {
    // Failed direct-ID probes are also counted against the household read budget.
    if(q.account_id && !(await rows('SELECT id FROM authorized WHERE id=?',[q.account_id])).length) throw new HttpError(404,'Record not found.');
    if(q.offer_id && !(await rows('SELECT o.id FROM account_bonus_offers o JOIN authorized a ON a.id=o.account_id WHERE o.id=?',[q.offer_id])).length) throw new HttpError(404,'Record not found.');
    if(operation==='list_accounts'||operation==='get_account'||operation==='list_accounts_needing_review'){
      const scopes=JSON.parse(integration.scopes) as string[];
      const criteria=operation==='list_accounts_needing_review'?reviewCriteria(scopes.includes('bonuses:read'),q.include_closed):[];
      const flags=criteria.length?','+criteria.map(r=>`CASE WHEN ${r.sql} THEN 1 ELSE 0 END AS _review_${r.code}`).join(','):'';
      const extra=criteria.length?`AND ${q.include_closed?'1':"coalesce(l.account_status,'open')!='closed'"} AND (${criteria.map(r=>`(${r.sql})`).join(' OR ')})`:'';
      const projection=scopes.includes('accounts:read')?accountFields:accountFields.replace('a.balance_current_cents AS balance_cents,a.balance_available_cents AS available_cents','NULL AS balance_cents,NULL AS available_cents');
      items=await rows(`SELECT ${projection},${Number(scopes.includes('accounts:read'))} AS balances_visible,EXISTS(SELECT 1 FROM ${cacheTable('analytics_exclusions',purpose)} x WHERE (x.kind='account' AND x.value=CAST(a.id AS TEXT)) OR (x.kind='bank' AND x.value=CAST(a.item_id AS TEXT))) AS excluded ${flags}
        FROM authorized a LEFT JOIN items i ON i.id=a.item_id LEFT JOIN account_lifecycle l ON l.account_id=a.id
        WHERE a.id>? AND (? IS NULL OR a.id=?) ${extra} AND (?='' OR a.name LIKE ? ESCAPE '\\' OR i.institution_name LIKE ? ESCAPE '\\') ORDER BY a.id LIMIT ?`,
        [q.after,q.account_id??null,q.account_id??null,q.query??'',like(q.query),like(q.query),q.limit+1]);
      if(criteria.length)for(const item of items){
        item.review_reasons=criteria.filter(r=>item['_review_'+r.code]===1).map(({code,message})=>({code,message}));
        for(const r of criteria)delete item['_review_'+r.code];
      }
    }else if(operation==='list_transactions'){
      items=await rows(`SELECT t.id,t.account_id,t.date,t.amount_cents,t.currency,t.name,t.merchant_name,t.category,t.pending
        FROM transactions t JOIN authorized a ON a.id=t.account_id WHERE t.id>? AND (? IS NULL OR a.id=?)
        AND t.date>=? AND t.date<=? AND (?='' OR t.name LIKE ? ESCAPE '\\' OR t.merchant_name LIKE ? ESCAPE '\\') ORDER BY t.id LIMIT ?`,
        [q.after,q.account_id??null,q.account_id??null,q.from??'0000-01-01',q.to??'9999-12-31',q.query??'',like(q.query),like(q.query),q.limit+1]);
    }else if(operation==='get_account_summary'){
      const exclusion=`NOT EXISTS(SELECT 1 FROM ${cacheTable('analytics_exclusions',purpose)} x WHERE (x.kind='account' AND x.value=CAST(a.id AS TEXT)) OR (x.kind='bank' AND x.value=CAST(a.item_id AS TEXT)))`;
      const balances=await rows(`SELECT a.currency,count(*) AS account_count,
        sum(a.balance_current_cents IS NULL) AS unknown_balances,
        CASE WHEN sum(a.balance_current_cents IS NULL)>0 THEN NULL ELSE sum(CASE WHEN a.type IN('credit','loan','other_liability') THEN -a.balance_current_cents ELSE a.balance_current_cents END) END AS net_worth_cents,
        sum(CASE WHEN a.type IN('credit','loan','other_liability') THEN 0 ELSE a.balance_current_cents END) AS known_assets_cents,
        sum(CASE WHEN a.type IN('credit','loan','other_liability') THEN a.balance_current_cents ELSE 0 END) AS known_debts_cents
        FROM authorized a LEFT JOIN account_lifecycle l ON l.account_id=a.id WHERE a.inventory_only=0 AND coalesce(l.account_status,'open')='open' AND ${exclusion} AND (? IS NULL OR a.id=?) GROUP BY a.currency`,[q.account_id??null,q.account_id??null]);
      const categories=await rows(`SELECT t.currency,coalesce(t.category,'OTHER') AS category,count(*) AS transaction_count,sum(t.amount_cents) AS amount_cents
        FROM transactions t JOIN authorized a ON a.id=t.account_id WHERE t.pending=0 AND ${exclusion} AND (? IS NULL OR a.id=?) AND t.date>=? AND t.date<=? GROUP BY t.currency,coalesce(t.category,'OTHER') ORDER BY t.currency,category`,
        [q.account_id??null,q.account_id??null,q.from??new Date(Date.now()-90*86400000).toISOString().slice(0,10),q.to??new Date().toISOString().slice(0,10)]);
      const ids=await rows('SELECT id FROM authorized WHERE (? IS NULL OR id=?) ORDER BY id LIMIT 100',[q.account_id??null,q.account_id??null]);
      await activity(env,integration.id,operation,purpose,ids.map(a=>Number(a.id)),'success');
      return {purpose,balances,categories,summary_basis:'Open tracked balances; known subtotals exclude unknown balances. Categories are posted transaction activity, not cached CFA buckets.',untrusted_text_fields:['category']};
    }else if(operation==='list_bonus_payments'){
      items=await rows(`SELECT p.id,p.offer_id,o.account_id,p.amount_cents,p.received_date
        FROM account_bonus_payments p JOIN account_bonus_offers o ON o.id=p.offer_id JOIN authorized a ON a.id=o.account_id
        WHERE p.id>? AND (? IS NULL OR a.id=?) AND (? IS NULL OR o.id=?) AND (? IS NULL OR p.received_date>=?) AND (? IS NULL OR p.received_date<=?) ORDER BY p.id LIMIT ?`,
        [q.after,q.account_id??null,q.account_id??null,q.offer_id??null,q.offer_id??null,q.from??null,q.from??null,q.to??null,q.to??null,q.limit+1]);
    }else if(operation==='list_bonus_requirements'){
      items=await rows(`SELECT r.id,r.offer_id,o.account_id,r.description,r.deadline,r.completed_date
        FROM account_bonus_requirements r JOIN account_bonus_offers o ON o.id=r.offer_id JOIN authorized a ON a.id=o.account_id
        WHERE r.id>? AND (? IS NULL OR a.id=?) AND (? IS NULL OR o.id=?) AND (? IS NULL OR r.deadline>=?) AND (? IS NULL OR r.deadline<=?) ORDER BY r.id LIMIT ?`,
        [q.after,q.account_id??null,q.account_id??null,q.offer_id??null,q.offer_id??null,q.from??null,q.from??null,q.to??null,q.to??null,q.limit+1]);
    }else{
      items=await rows(`SELECT o.id,o.account_id,o.offer_name,o.offer_url,o.currency,o.expected_cents,o.payment_complete,o.expected_payout_date,o.minimum_open_period,o.rule_trigger,o.rule_value,o.rule_unit,o.trigger_date,o.rule_text,o.closure_override_date,o.closure_override_reason,l.opened_date
        FROM account_bonus_offers o JOIN authorized a ON a.id=o.account_id LEFT JOIN account_lifecycle l ON l.account_id=a.id
        WHERE o.id>? AND (? IS NULL OR a.id=?) AND (? IS NULL OR o.id=?) AND (? IS NULL OR o.expected_payout_date>=?) AND (? IS NULL OR o.expected_payout_date<=?) ORDER BY o.id LIMIT ?`,
        [q.after,q.account_id??null,q.account_id??null,q.offer_id??null,q.offer_id??null,q.from??null,q.from??null,q.to??null,q.to??null,q.limit+1]);
      // Fetch children only for this authorized page, never the household's complete bonus cache.
      for(const o of items){
        const requirements=await rows('SELECT r.id,r.offer_id,r.description,r.deadline,r.completed_date FROM account_bonus_requirements r JOIN account_bonus_offers o ON o.id=r.offer_id JOIN authorized a ON a.id=o.account_id WHERE o.id=? ORDER BY r.id LIMIT 11',[o.id]);
        const payments=await rows('SELECT p.id,p.offer_id,p.amount_cents,p.received_date FROM account_bonus_payments p JOIN account_bonus_offers o ON o.id=p.offer_id JOIN authorized a ON a.id=o.account_id WHERE o.id=? ORDER BY p.id LIMIT 11',[o.id]);
        o.requirements=requirements.slice(0,10);o.payments=payments.slice(0,10);
        o.closure_scope='this_offer_only';
        o.children_truncated=requirements.length>10||payments.length>10;
        if(o.children_truncated)o.closure={label:'Closure terms unknown — retrieve the complete requirements and payments before reviewing terms.'};
        else {
          const report=evaluateOffer(o,{opened_date:o.opened_date},requirements,payments,new Date().toISOString().slice(0,10));
          o.closure=accountClosure([report],new Date().toISOString().slice(0,10));
        }
      }
    }
    if(operation==='get_account'&&!items.length) throw new HttpError(404,'Record not found.');
    const more=items.length>q.limit;items=items.slice(0,q.limit);
    await activity(env,integration.id,operation,purpose,items.map(r=>Number(r.account_id??r.id)).filter(Number.isSafeInteger),'success');
    return {purpose,items,next_after:more?Number(items.at(-1)?.id):null,untrusted_text_fields:['name','institution','holder_name','description','merchant_name','offer_name','rule_text','closure_override_reason']};
  } finally { await recordReads(env.DB,counted.rows()); }
}
function like(value:string|undefined){return '%'+(value??'').replace(/[\\%_]/g,'\\$&')+'%';}
