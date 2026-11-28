import {test,expect} from '@playwright/test';
import {installMockAppUser} from './helpers/mockAppUser';
test('dashboard daily monthly yearly scope shares booking and real fee revenue periods',async({page})=>{
 await page.clock.setFixedTime(new Date('2026-11-28T10:00:00Z'));
 await installMockAppUser(page,'admin');
 const dates=['2026-11-28T08:00:00Z','2026-11-10T08:00:00Z','2026-01-10T08:00:00Z'];
 const rows=dates.map((date,index)=>({id:`booking${index}`,booking_id:`booking${index}`,ticket_id:`T${index}`,vendor_id:'11111111-1111-4111-8111-111111111111',customer_name:`Period Customer ${index}`,customer_phone:'9876543210',created_at:date,paid_at:date,event_date:'2026-12-01',booking_status:'ADMIN_PENDING',source:'online',payment_status:'paid_booking_fee',booking_fee_amount:[500,1000,2000][index],advance_amount:[500,1000,2000][index],total_amount:126000,due_amount:125500,razorpay_payment_id:`pay_fixture${index}`,gateway_fee_minor:0,gateway_tax_minor:0,referral_commission_amount:0,refund_amount:0,vendors:{business_name:'Period Vendor'}}));
 const requested:string[]=[];
 await page.route(`${process.env.EXPO_PUBLIC_SUPABASE_URL}/rest/v1/**`,async route=>{
  const url=new URL(route.request().url());const path=url.pathname;
  if(route.request().method()==='HEAD') {requested.push(url.toString());return route.fulfill({status:200,headers:{'content-range':'0-0/1'},body:''});}
  if(path.endsWith('/profiles'))return route.fallback();
  if(path.endsWith('/vendor_bookings'))return route.fulfill({json:rows});
  if(path.endsWith('/rpc/admin_subscription_metrics'))return route.fulfill({json:{expired:0}});
  if(path.endsWith('/admin_equity_splits'))return route.fulfill({json:[{id:'member',name:'Owner',equity_percentage:100}]});
  if(path.endsWith('/vendors'))return route.fallback();
  if(path.endsWith('/reviews'))return route.fulfill({json:[]});
  return route.fulfill({json:[]});
 });
 await page.goto('/admin-dashboard');
 await expect(page.getByText('2 NEW PENDING',{exact:true})).toBeVisible();
 await expect(page.getByText('₹1,500.00',{exact:true}).first()).toBeVisible({timeout:25000});
 await expect(page.getByText(/30% Adv/)).toHaveCount(0);
 await page.getByRole('tab',{name:'daily dashboard period',exact:true}).click();
 await expect(page.getByText('1 NEW PENDING',{exact:true})).toBeVisible();
 await expect(page.getByText('₹500.00',{exact:true}).first()).toBeVisible();
 await expect.poll(()=>requested.some(raw=>{const p=new URL(raw).searchParams;return p.getAll('created_at').includes('gte.2026-11-27T18:30:00.000Z')&&p.getAll('created_at').includes('lt.2026-11-28T18:30:00.000Z');})).toBe(true);
 await page.getByRole('tab',{name:'yearly dashboard period',exact:true}).click();
 await expect(page.getByText('3 NEW PENDING',{exact:true})).toBeVisible();
 await expect(page.getByText('₹3,500.00',{exact:true}).first()).toBeVisible();
 await page.getByRole('tab',{name:'monthly dashboard period',exact:true}).click();
 await expect(page.getByText('2 NEW PENDING',{exact:true})).toBeVisible();
 await expect(page.getByText('₹1,500.00',{exact:true}).first()).toBeVisible();
 await page.setViewportSize({width:390,height:844});await page.goto('/admin-dashboard');await expect(page.getByText('2 NEW PENDING',{exact:true})).toBeVisible();await expect(page.getByRole('tab',{name:'monthly dashboard period',exact:true})).toBeVisible();
 await expect(page.getByTestId('page-loader')).toHaveCount(0);await page.screenshot({path:'artifacts/admin-dashboard-period-mobile.png'});
});
