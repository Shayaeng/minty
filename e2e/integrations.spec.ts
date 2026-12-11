import {expect,test} from '@playwright/test';
test.use({timezoneId:'America/New_York',locale:'en-US'});
test('human integration settings create narrow read permissions, preserve edits and disable access on mobile',async({page,request})=>{
  const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(()=>localStorage.setItem('minty_lock',JSON.stringify({state:'off'})));
  const suffix=Date.now(),name='Read-only agent '+suffix;
  const account=await(await request.post('/accounts',{data:{purpose:'personal',owner:'me',name:'Integration test '+suffix,detailed_type:'checking',inventory_only:true,currency:'USD'}})).json();
  await page.goto('/connections-setup');await page.getByRole('link',{name:'Integrations',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Integrations',exact:true})).toBeVisible();
  await expect(page.locator('[name=purpose][value=personal]')).toBeChecked();
  await expect(page.locator('[name=purpose][value=churning]')).not.toBeChecked();
  await expect(page.locator('#allIntegrationAccounts')).not.toBeChecked();
  await expect(page.locator('[name=scope]:checked')).toHaveCount(1);
  await page.locator('#integrationAccounts').selectOption(String(account.id));
  // Settings hydration resets the editor; fill only after loaded controls exist.
  await page.locator('#integrationName').fill(name);
  const year=new Date().getFullYear()+2;
  await page.locator('#integrationExpires').fill(`${year}-01-15T10:30`);
  await page.getByRole('button',{name:'Save integration',exact:true}).click();
  await expect(page.locator('#integrationStatus')).toContainText('Saved.');
  const row=page.locator('.person-row').filter({has:page.getByRole('heading',{name,exact:true})});
  await expect(row).toContainText('1 selected accounts');
  await expect(row.locator('time')).toContainText('10:30 AM EST');
  let saved=(await(await request.get('/integration-settings')).json()).integrations.find((i:any)=>i.name===name);
  expect(saved.expires_at).toBe(`${year}-01-15T15:30:00.000Z`);
  await page.reload();await row.getByRole('button',{name:'Edit permissions'}).click();
  await expect(page.locator('#integrationExpires')).toHaveValue(`${year}-01-15T10:30`);
  await page.locator('#integrationExpires').fill(`${year}-07-15T10:30`);
  await expect(page.locator('#integrationAccounts')).toHaveValues([String(account.id)]);
  await page.locator('#authType').selectOption('service');
  await page.locator('#serviceClient').fill('browser-test-'+suffix+'.access');
  await page.locator('[name=scope][value="transactions:read"]').check();
  await page.getByRole('button',{name:'Save integration',exact:true}).click();
  await expect(row).toContainText('service');await expect(row).toContainText('Transactions');
  await expect(row.locator('time')).toContainText('10:30 AM EDT');
  saved=(await(await request.get('/integration-settings')).json()).integrations.find((i:any)=>i.name===name);
  expect(saved.expires_at).toBe(`${year}-07-15T14:30:00.000Z`);
  await page.setViewportSize({width:390,height:844});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await row.getByRole('button',{name:'Disable now'}).click();
  await expect(page.locator('#integrationStatus')).toContainText('Disabled immediately');
  await expect(row).toContainText('Disabled / expired');
  await expect(row.getByRole('button',{name:'Disable now'})).toBeDisabled();
  expect(errors).toEqual([]);
});

test('New York expiration conversions reject nonexistent times and preserve repeated-hour instants',async({page})=>{
  await page.goto('/integrations');
  const result=await page.evaluate(async()=>{
    const t=await import(new URL('/integration-time.js',location.href).href);
    const original='2030-11-03T06:30:12.123Z';
    const rejected=['2030-03-10T02:30','2030-02-30T10:00'].map(value=>{
      try{t.localDateTimeToUtc(value);return false;}catch{return true;}
    });
    return {rejected,blank:t.localDateTimeToUtc(''),local:t.localDateTimeInput(original),roundtrip:t.localDateTimeToUtc(t.localDateTimeInput(original),original)};
  });
  expect(result).toEqual({rejected:[true,true],blank:null,local:'2030-11-03T01:30:12.123',roundtrip:'2030-11-03T06:30:12.123Z'});
});
