import {expect,it} from 'vitest';
import {ACCOUNT_TYPES,accountType,accountGrouping} from '../public/account-types.js';
import {balances,sectionTree,matchesSearch,filterGroup} from '../public/account-inventory.js';

const make=(id:number,type:string,extra:Record<string,unknown>={})=>{
  const kind=ACCOUNT_TYPES.find(t=>t.id===type)!;
  return {id,name:'Misleading Roth IRA nickname',detailed_type:type,type:kind.base,subtype:kind.subtype,
    account_type:kind,balance_current:100,currency:'USD',inventory_only:0,account_status:'open',...extra};
};
it('assigns every shared catalog type once, with distinct custodial, education, Trump, HSA and debt subgroups',()=>{
  const rows=ACCOUNT_TYPES.map((t,i)=>make(i,t.id));
  const tree=sectionTree(rows);
  expect(tree.active.map(s=>s.id)).toEqual(['banking','taxable','advantaged','credit','other']);
  expect(tree.active.flatMap(s=>s.groups.flatMap(g=>g.rows.map((a:any)=>a.id))).sort((a,b)=>a-b)).toEqual(rows.map(a=>a.id));
  expect(tree.active.find(s=>s.id==='taxable')!.groups.map(g=>g.id)).toEqual(['taxable_brokerage','custodial']);
  expect(tree.active.find(s=>s.id==='advantaged')!.groups.map(g=>g.id)).toEqual(['retirement','529','530a','hsa']);
  expect(tree.active.find(s=>s.id==='credit')!.groups.map(g=>g.id)).toEqual(['credit_card','mortgage','other_loan']);
  expect(accountGrouping(make(1,'checking'))).toMatchObject({section:'banking',subgroup:'checking'});
});
it('does not guess unknown legacy classifications or use account nicknames',()=>{
  for(const a of [{type:'depository',subtype:'unknown',name:'529 Roth IRA'},{type:'investment',subtype:null,name:'Checking'}, {type:null,subtype:null,name:'Citi credit card'}]){
    expect(accountGrouping(a).section).toBe('other');
    expect(filterGroup({...a,account_type:accountType(a)})).toBe('other');
  }
  expect(accountGrouping({type:'investment',subtype:'utma'})).toMatchObject({section:'taxable',subgroup:'custodial'});
  expect(accountGrouping({type:'investment',subtype:'401a'})).toMatchObject({section:'advantaged',subgroup:'retirement'});
  expect(accountGrouping({type:'depository',subtype:'money market'}).section).toBe('banking');
  expect(accountGrouping({type:'depository',subtype:'cash management'}).section).toBe('banking');
  expect(accountGrouping({type:'depository',subtype:'hsa'})).toMatchObject({section:'advantaged',subgroup:'hsa'});
});
it('partitions inventory and closed accounts before grouping, hides empty groups and deduplicates identities',()=>{
  const a=make(1,'checking'),inventory=make(2,'529',{inventory_only:1}),closed=make(3,'mortgage',{account_status:'closed'}),closedInventory=make(4,'custodial',{account_status:'closed',inventory_only:1});
  const tree=sectionTree([a,a,inventory,closed,closedInventory]);
  expect(tree.active.map(s=>s.id)).toEqual(['banking']);
  expect(tree.active[0].groups.map(g=>g.id)).toEqual(['checking']);
  expect(tree.inventory.flatMap(s=>s.rows.map((a:any)=>a.id))).toEqual([2]);
  expect(tree.archive.flatMap(s=>s.rows.map((a:any)=>a.id))).toEqual([4,3]);
  expect(sectionTree([])).toEqual({active:[],inventory:[],archive:[]});
});
it('keeps currency subtotals separate, retains excluded rows in counts and leaves unknown balances unknown',()=>{
  const totals=balances([make(1,'checking'),make(2,'savings',{currency:'CAD',balance_current:200}),
    make(1,'checking'), // Overlapping relationships must never duplicate an account's balance.
    make(3,'credit_card',{balance_current:25}),make(4,'savings',{excluded:1,balance_current:999}),
    make(5,'checking',{balance_current:null}),make(6,'savings',{inventory_only:1,balance_current:12345})]);
  expect(totals.get('USD')).toEqual({assets:100,debts:25,count:5,included:3,excluded:1,missing:1});
  expect(totals.get('CAD')).toEqual({assets:200,debts:0,count:1,included:1,excluded:0,missing:0});
  expect(matchesSearch(make(1,'checking',{institution_name:'Local provider',holder_name:'Alex',mask:'1234'}),' ALEX ')).toBe(true);
  expect(matchesSearch(make(1,'checking',{institution_name:'Local provider'}),'provider')).toBe(true);
  expect(matchesSearch(make(1,'checking'),'not present')).toBe(false);
});
