// Usage: node scripts/integration-read.mjs
// Set MINTY_INTEGRATION_ORIGIN, CF_ACCESS_CLIENT_ID, CF_ACCESS_CLIENT_SECRET first.
// These are a dedicated Access service credential, never a Cloudflare administrator API token.
const origin=process.env.MINTY_INTEGRATION_ORIGIN;
const client=process.env.CF_ACCESS_CLIENT_ID,secret=process.env.CF_ACCESS_CLIENT_SECRET;
if(!origin||!client||!secret)throw new Error('Set MINTY_INTEGRATION_ORIGIN, CF_ACCESS_CLIENT_ID and CF_ACCESS_CLIENT_SECRET.');
const base=new URL(origin);
if(base.protocol!=='https:'||base.origin!==origin)throw new Error('Use the dedicated HTTPS integration origin, without a path.');
let after=0;
do{
  const url=new URL('/api/v1/list_accounts',base);
  url.search=new URLSearchParams({purpose:process.env.MINTY_PURPOSE||'personal',after:String(after),limit:'50'}).toString();
  const response=await fetch(url,{headers:{'CF-Access-Client-Id':client,'CF-Access-Client-Secret':secret},redirect:'error'});
  if(!response.ok)throw new Error(`Minty refused the read (HTTP ${response.status}). Check the dedicated Access policy and Minty permissions.`);
  const data=await response.json();
  for(const account of data.items)console.log(JSON.stringify({id:account.id,name:account.name,currency:account.currency,balance_cents:account.balance_cents,balance_as_of:account.balance_as_of,manual:!!account.is_manual,inventory_only:!!account.inventory_only}));
  after=data.next_after;
}while(after!==null);
