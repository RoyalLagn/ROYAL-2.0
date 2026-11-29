import {expect,test} from '@playwright/test';
import {installMockAppUser} from './helpers/mockAppUser';
const routes = {
 admin: ['/admin-dashboard','/AdminBookings','/payments-admin','/subscriptions-admin','/vendors-admin-listing','/AdminUsers','/AdminReviews','/AdminReports','/AdminHelp','/AdminSettings','/AdminProfile'],
 vendor: ['/vendor-dashboard','/VendorBookings','/VendorCalendar','/VendorTransactions','/VendorExpenses','/VendorReports','/VendorSubscription','/VendorFeaturedPlacement','/Vendors_dash_profile','/VendorPortfolio','/VendorNotifications','/VendorSettings','/VendorVideoGuide'],
 customer: ['/','/Categories','/favorites','/bookings','/profile','/enquiry','/Help','/HowToUse','/Notifications'],
};
for(const role of ['admin','vendor','customer'] as const) test(`${role} main routes render without uncaught runtime errors`,async({page},testInfo)=>{
 test.setTimeout(240000);
 const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
 await page.setViewportSize({width:role==='admin'?1440:390,height:900});
 await installMockAppUser(page,role);
 // Identity lookups return one object; list endpoints return arrays.
 await page.route(`${process.env.EXPO_PUBLIC_SUPABASE_URL}/rest/v1/profiles*`, route => {
  const params = new URL(route.request().url()).searchParams;
  return params.has('id') ? route.fallback() : route.fulfill({json:[],headers:{'content-range':'0-0/0'}});
 });
 await page.route(`${process.env.EXPO_PUBLIC_SUPABASE_URL}/rest/v1/vendors*`, route => {
  const params = new URL(route.request().url()).searchParams;
  return params.has('id') || params.has('profile_id') ? route.fallback() : route.fulfill({json:[],headers:{'content-range':'0-0/0'}});
 });
 for(const route of routes[role]){
  await test.step(route,async()=>{
   const before=errors.length;await page.goto(route);await expect(page.getByTestId('page-loader')).toHaveCount(0,{timeout:25000});
   expect(new URL(page.url()).pathname, `${role} ${route} must open its intended screen`).toBe(route);
   await expect(page.locator('body')).not.toContainText(/Uncaught Error|Something went wrong|Render Error|Cannot read properties of|is not a function|Unmatched Route/);
   expect(errors.slice(before),`${role} ${route} runtime errors`).toEqual([]);
  });
 }
 await page.screenshot({path:testInfo.outputPath(`${role}-last-route.png`)});
});
for(const role of ['admin','vendor','customer'] as const) test(`${role} data outage is handled without uncaught runtime errors`,async({page})=>{
 test.setTimeout(90000);const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
 await installMockAppUser(page,role);
 await page.route(`${process.env.EXPO_PUBLIC_SUPABASE_URL}/rest/v1/**`,async route=>{
  const path=new URL(route.request().url()).pathname;
  // Keep authenticated identity/ownership available; fail the screen's business data.
  if(path.endsWith('/profiles')||path.endsWith('/vendors')||path.endsWith('/vendor_applications'))return route.fallback();
  return route.fulfill({status:503,json:{message:'Temporary outage for isolated crash test'}});
 });
 const target=role==='admin'?'/AdminBookings':role==='vendor'?'/VendorExpenses':'/bookings';
 await page.goto(target);await expect(page.getByTestId('page-loader')).toHaveCount(0,{timeout:25000});
 await expect(page.locator('body')).not.toContainText(/Uncaught Error|Something went wrong|Render Error|Cannot read properties of|is not a function/);
 expect(errors).toEqual([]);
});

test('anonymous public pages and login entry points load against configured backend without runtime crashes',async({page})=>{
 test.setTimeout(180000);const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
 for(const route of ['/','/vendor/tejas-photography-pune?src=listing','/HowToUse','/Login','/VendorLogin','/AdminLogin']){
  await test.step(route,async()=>{
   const before=errors.length;await page.goto(route);await expect(page.getByTestId('page-loader')).toHaveCount(0,{timeout:30000});
   await expect(page.locator('body')).not.toContainText(/Uncaught Error|Something went wrong|Render Error|Cannot read properties of|is not a function|Unmatched Route/);
   expect(errors.slice(before),route).toEqual([]);
  });
 }
});
