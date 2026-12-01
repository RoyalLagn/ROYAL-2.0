import {test,expect} from '@playwright/test';
import {installMockAppUser} from './helpers/mockAppUser';

test('Reports opens directly without a missing dashboard provider',async({page})=>{
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
 await installMockAppUser(page,'admin');
 await page.route(`${process.env.EXPO_PUBLIC_SUPABASE_URL}/rest/v1/vendors*`,r=>r.fulfill({json:[],headers:{'content-range':'0-0/0'}}));
 await page.route(`${process.env.EXPO_PUBLIC_SUPABASE_URL}/rest/v1/profiles*`,r=>new URL(r.request().url()).searchParams.has('id') ? r.fallback() : r.fulfill({json:[],headers:{'content-range':'0-0/0'}}));
 await page.goto('/AdminReports');
 await expect(page.getByText('Reports',{exact:true}).first()).toBeVisible({timeout:45000});
 await expect(page.getByText('Revenue statement',{exact:true})).toBeVisible({timeout:25000});
 await expect(page.getByText('useAdminDashboard must be used inside AdminDashboardProvider.')).toHaveCount(0);
 expect(errors).toEqual([]);
});

test('Revenue Center submits percentage taxes and reloads the saved record',async({page})=>{
 await installMockAppUser(page,'admin');
 let saved:any=null;
 await page.route(`${process.env.EXPO_PUBLIC_SUPABASE_URL}/rest/v1/finance_tax_records*`,async r=>{
  if(r.request().method()==='POST') {saved={...r.request().postDataJSON(),id:'tax-test'};return r.fulfill({status:201,json:null});}
  return r.fulfill({json:saved?[saved]:[]});
 });
 await page.goto('/AdminFinance');
 await page.getByRole('tab',{name:'Expenses & Taxes',exact:true}).click();
 await page.getByRole('tab',{name:'Taxes',exact:true}).click();
 await page.getByPlaceholder('GST provision, local tax…').fill('Income tax recheck');
 await page.getByPlaceholder('0.00',{exact:true}).fill('32.5');
 await page.getByRole('button',{name:'Add tax',exact:true}).click();
 await expect.poll(()=>saved?.tax_name).toBe('Income tax recheck');
 expect(saved.rate_percentage).toBe(32.5);
 expect(saved.tax_type).toBe('other_provision');
 await expect(page.getByText('Income tax recheck',{exact:true})).toBeVisible();
 await expect(page.getByText('Unable to save the tax.')).toHaveCount(0);
});

test('Expired Premium vendor appears under Free and not Premium',async({page})=>{
 await installMockAppUser(page,'admin');
 await page.route(`${process.env.EXPO_PUBLIC_SUPABASE_URL}/rest/v1/vendor_subscriptions*`,r=>r.fulfill({json:[{
  id:'expired-plan',vendor_id:'expired-vendor',status:'active',access_source:'paid_subscription',
  start_date:'2026-08-01',created_at:'2026-08-01',expiry_date:'2026-09-01',
  vendors:{business_name:'Expired Premium Fixture'},subscription_plans:{name:'Premium'},
 }]}));
 await page.goto('/AdminFinance');
 await page.getByRole('tab',{name:'Subscriptions',exact:true}).click();
 await page.getByRole('tab',{name:'Premium',exact:true}).click();
 await expect(page.getByText('No current subscribers match this filter.',{exact:true})).toBeVisible();
 await page.getByRole('tab',{name:'Free',exact:true}).click();
 await expect(page.getByText('Expired Premium Fixture',{exact:true})).toBeVisible();
});
