import {expect,test} from '@playwright/test';
import {installMockAppUser} from './helpers/mockAppUser';

test('Finance opens actual receipts, refreshes after focus, and reports database failure',async({page})=>{
  await installMockAppUser(page,'admin');
  let amount=1000,failed=false;
  const url=process.env.EXPO_PUBLIC_SUPABASE_URL!;
  const at='2026-11-10T05:00:00Z';
  await page.route(`${url}/rest/v1/**`,async route=>{
    const path=new URL(route.request().url()).pathname;
    if(path.endsWith('/subscription_payments'))return route.fulfill({status:failed?503:200,contentType:'application/json',body:JSON.stringify(failed?{message:'Revenue database unavailable'}:[{id:'sub',vendor_id:'vendor',amount,currency:'INR',created_at:at,paid_at:at,verified_at:at,payment_status:'verified',razorpay_payment_id:'pay_fixture',gateway_fee_minor:0,subscription_plans:{name:'Premium'}}])});
    if(/\/(vendor_bookings|featured_vendor_payments|vendor_subscriptions)$/.test(path))return route.fulfill({status:200,contentType:'application/json',body:'[]'});
    if(path.endsWith('/admin_equity_splits'))return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify([{name:'Owner',equity_percentage:100}])});
    return route.fallback();
  });
  await page.goto('/AdminFinance');
  await expect(page.getByRole('tab',{name:'Actual revenue',exact:true})).toHaveAttribute('aria-selected','true');
  await expect(page.getByText('₹1,000.00',{exact:true}).first()).toBeVisible();
  await expect(page.getByText('Profitability calculator',{exact:true})).toHaveCount(0);
  amount=1500;
  await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
  await expect(page.getByText('₹1,500.00',{exact:true}).first()).toBeVisible();
  failed=true;
  await page.getByRole('button',{name:'Refresh Equity Split & Revenue',exact:true}).click();
  await expect(page.getByText('Revenue database unavailable',{exact:true})).toBeVisible();
  await expect(page.getByText('₹1,500.00',{exact:true})).toHaveCount(0);
  failed=false;
  await page.getByRole('button',{name:'Refresh Equity Split & Revenue',exact:true}).click();
  await expect(page.getByText('₹1,500.00',{exact:true}).first()).toBeVisible();
  await page.setViewportSize({width:390,height:844});
  await expect(page.getByRole('tab',{name:'Actual revenue',exact:true})).toBeVisible();
  await page.getByRole('tab',{name:'All Revenue',exact:true}).click();
  await expect(page.getByText('₹1,500.00',{exact:true}).first()).toBeVisible();
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
  await page.screenshot({path:'artifacts/admin-finance-actual-mobile.png',fullPage:true});
  await page.getByRole('tab',{name:'Planning model (estimates)',exact:true}).click();
  await expect(page.getByText(/Planning estimates only\. Prices/)).toBeVisible();
});

test('Bookings and payment queues show database errors rather than empty success',async({page})=>{
  await installMockAppUser(page,'admin');
  await page.route(`${process.env.EXPO_PUBLIC_SUPABASE_URL}/rest/v1/vendor_bookings*`,route=>route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({message:'Bookings unavailable'})}));
  await page.goto('/AdminBookings');
  await expect(page.getByText('Unable to load current bookings. Retry to see accurate records and totals.',{exact:true})).toBeVisible();
  await expect(page.getByText(/No .* bookings found/)).toHaveCount(0);
  await page.goto('/payments-admin');
  await page.getByText('Booking Fees & Refunds',{exact:true}).click();
  await expect(page.getByText('Unable to load bookings and refunds. Retry for current records.',{exact:true})).toBeVisible();
  await expect(page.getByText('No matching bookings or refunds found',{exact:true})).toHaveCount(0);
});
