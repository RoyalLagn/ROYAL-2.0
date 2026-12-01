import {test,expect} from '@playwright/test';
import {readFile} from 'node:fs/promises';
import {installMockAppUser} from './helpers/mockAppUser';
test('vendor periods, source balances, CSV and direct offline save failure/retry',async({page})=>{
  await installMockAppUser(page,'vendor');
  const url=process.env.EXPO_PUBLIC_SUPABASE_URL!;let failBookingRead=false,failSave=true,saveCalls=0;let saved: any=null;
  page.on('dialog',dialog=>dialog.dismiss());
  const base={vendor_id:'11111111-1111-4111-8111-111111111111',customer_name:'Report Fixture',customer_phone:'9876543210',event_date:'2026-11-30',start_date:'2026-11-30',end_date:'2026-12-03',created_at:'2026-11-20T05:00:00Z',total_amount:10000,advance_amount:1000,booking_fee_amount:1000,due_amount:9000,payment_status:'paid_booking_fee',booking_status:'ACCEPTED',source:'online',razorpay_payment_id:'pay_fixture'};
  await page.route(`${url}/rest/v1/**`,async route=>{
    const path=new URL(route.request().url()).pathname;
    if(path.endsWith('/rpc/get_vendor_availability_calendar'))return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify([{date:'2026-12-10',status:'available',is_exception:false,booking_blocked:false},{date:'2026-12-11',status:'blocked',is_exception:false,booking_blocked:true},{date:'2026-12-12',status:'available',is_exception:false,booking_blocked:false}])});
    if(path.endsWith('/rpc/create_offline_booking_range')){saveCalls++;const input=route.request().postDataJSON();if(failSave)return route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({message:'Offline save unavailable'})});saved={...base,id:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',booking_id:'OFF-NEW',event_date:input.p_event_date,start_date:input.p_event_date,end_date:input.p_end_date,total_days:3,source:'offline',booking_status:'confirmed',payment_status:'paid_advance',advance_amount:input.p_advance_amount,due_amount:input.p_total_amount-input.p_advance_amount};return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(saved)});}
    if(path.endsWith('/vendor_bookings'))return route.fulfill({status:failBookingRead?503:200,contentType:'application/json',body:JSON.stringify(failBookingRead?{message:'Bookings temporarily unavailable'}:[{...base,id:'app',booking_id:'APP'},{...base,id:'offline',booking_id:'OFF',source:'offline',booking_status:'confirmed',advance_amount:2500,due_amount:7500},{...base,id:'cancel',booking_id:'CANCEL',booking_status:'CUSTOMER_CANCELLED'},...(saved?[saved]:[])])});
    if(path.endsWith('/subscription_payments'))return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify([{id:'sub',vendor_id:base.vendor_id,amount:500,currency:'INR',payment_status:'verified',verified_at:'2026-11-15T05:00:00Z',created_at:'2026-11-15T05:00:00Z',gateway_fee_minor:0}])});
    if(path.endsWith('/featured_vendor_payments'))return route.fulfill({status:200,contentType:'application/json',body:'[]'});
    return route.fallback();
  });
  await page.goto('/vendor-dashboard');
  await expect(page.getByText('Bookings From App',{exact:true})).toBeVisible({timeout:25000});
  await expect(page.getByText('Bookings From Offline',{exact:true})).toBeVisible();
  await expect(page.getByText('₹2,500.00',{exact:true}).first()).toBeVisible();
  await expect(page.getByText('↑ 18% from last month',{exact:true})).toHaveCount(0);
  await page.screenshot({path:'artifacts/vendor-dashboard-period-desktop.png',fullPage:true});
  await page.getByRole('tab',{name:'Yearly',exact:true}).click();await expect(page.getByLabel('Report period',{exact:true})).toHaveValue('2026');
  await page.getByRole('tab',{name:'Monthly',exact:true}).click();await page.getByLabel('Report period',{exact:true}).fill('2026-12');
  await expect(page.getByText('₹2,500.00',{exact:true})).toHaveCount(0);
  await page.getByRole('button',{name:/Add Offline Booking/}).first().click();
  await expect(page.getByText('Record Offline Booking',{exact:true})).toBeVisible();
  await page.getByPlaceholder('e.g. Ramesh Kulkarni').fill('Offline Test');await page.getByPlaceholder('10-digit mobile number').fill('9876543210');await page.getByRole('button',{name:'Choose offline booking dates'}).click();await page.getByLabel('Next month').click();await page.getByRole('button',{name:/10 Dec 2026 · Available/}).click();await page.getByRole('button',{name:/12 Dec 2026 · Available/}).click();await expect(page.getByText(/existing booking.*Offline bookings may overlap/i)).toBeVisible();await page.getByRole('button',{name:'Confirm dates'}).click();await page.getByPlaceholder('50000').fill('10000');await page.getByPlaceholder('15000').fill('2000');
  await page.getByRole('button',{name:'Save Offline Booking',exact:true}).click();await expect.poll(()=>saveCalls).toBe(1);await expect(page.getByText('Record Offline Booking',{exact:true})).toBeVisible();expect(saved).toBeNull();
  failSave=false;await page.getByRole('button',{name:'Save Offline Booking',exact:true}).click();await expect.poll(()=>saveCalls).toBe(2);await expect(page.getByText('Record Offline Booking',{exact:true})).toHaveCount(0);await expect(page.getByText('₹2,000.00',{exact:true}).first()).toBeVisible();
  await page.goto('/VendorReports');
  await expect(page.getByRole('button',{name:'Download vendor CSV report'})).toBeVisible({timeout:20000});
  await expect(page.getByText('₹500.00',{exact:true}).first()).toBeVisible();
  const pending=page.waitForEvent('download');await page.getByRole('button',{name:'Download vendor CSV report'}).click();const download=await pending;const csv=await readFile((await download.path())!,'utf8');expect(csv).toContain('"Collected by platform","1000"');expect(csv).toContain('"Offline advance collected","2500"');expect(csv).toContain('"Cancelled bookings","1"');expect(csv).toContain('"Total recorded expenses","500"');
  await page.getByRole('tab',{name:'Daily',exact:true}).click();await page.getByLabel('Report period',{exact:true}).fill('2026-11-30');await expect(page.getByText('All bookings: 3 · Confirmed: 2 · Completed: 0 · Pending: 0 · Cancelled: 1',{exact:true})).toBeVisible();
  await page.setViewportSize({width:390,height:844});await expect(page.getByRole('button',{name:'Download vendor CSV report'})).toBeVisible();await page.getByRole('tab',{name:'Daily',exact:true}).click();await page.getByLabel('Report period',{exact:true}).fill('2026-11-30');await expect(page.getByRole('tab',{name:'Daily',exact:true})).toHaveAttribute('aria-selected','true');await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);await page.screenshot({path:'artifacts/vendor-report-mobile.png',fullPage:true});await page.getByText('Bookings Overview',{exact:true}).scrollIntoViewIfNeeded();await page.screenshot({path:'artifacts/vendor-report-chart-mobile.png'});
  failBookingRead=true;await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await expect(page.getByText('Bookings temporarily unavailable',{exact:true})).toBeVisible();await expect(page.getByRole('button',{name:'Download vendor CSV report'})).toHaveCount(0);
});
