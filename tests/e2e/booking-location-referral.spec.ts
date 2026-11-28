import {expect,test} from '@playwright/test';
import {installMockAppUser} from './helpers/mockAppUser';
for(const scenario of ['direct','linked','map-failure'])test(`booking location and referral: ${scenario}`,async({page})=>{
  const linked=scenario==='linked';
  if(linked)await page.setViewportSize({width:390,height:844});
  let tileFailures=0;
  page.on('response',response=>{if(response.url().startsWith('https://tile.openstreetmap.org/')&&!response.ok())tileFailures++;});
  await installMockAppUser(page,'customer');
  await page.evaluate(()=>localStorage.setItem('royallagn_referral_code','OLD_ACCOUNT_REFERRAL'));
  let prepareCalls=0;
  const url=process.env.EXPO_PUBLIC_SUPABASE_URL!;
  const vendorId='11111111-1111-4111-8111-111111111111';
  const pkg={id:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',vendor_id:vendorId,title:'Location test service',price:22000,discounted_price:null,price_type:'starting',duration_label:'per day',is_active:true,status:'active',display_order:0,vendor_service_items:[]};
  await page.route(`${url}/**`,async route=>{
    const path=new URL(route.request().url()).pathname;
    if(path.endsWith('/vendors'))return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({id:vendorId,profile_id:'vendor-owner',business_name:'Booking Test Vendor',slug:'booking-test-vendor',owner_name:'Owner',is_verified:true,management_status:'active',public_profile_enabled:true,city:'Pune',pincode:'411062',categories:{name:'Photographer'},vendor_services:[pkg],vendor_availability:[],vendor_portfolio_albums:[],tags:[]})});
    if(path.endsWith('/vendor_services'))return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify([pkg])});
    if(path.endsWith('/functions/v1/create-booking-order')){prepareCalls++;const body=route.request().postDataJSON();expect(body.action).toBe('prepare-referral');expect(body.referralCode).toBe('RLTEST');return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({code:'RLTEST',token:'isolated-proof',expiresAt:Date.now()+600000})});}
    return route.fallback();
  });
  let blockTiles=scenario==='map-failure';
  if(blockTiles)await page.route('https://tile.openstreetmap.org/**',route=>blockTiles?route.abort():route.continue());
  await page.goto(`/vendor/booking-test-vendor${linked?'?ref=RLTEST':''}`);
  await page.getByRole('button',{name:'Select package Location test service',exact:true}).first().click({timeout:25000});
  await page.getByRole('button',{name:'Book now',exact:true}).first().click();
  const referral=page.getByLabel('Booking referral code',{exact:true});await expect(referral).toBeVisible({timeout:15000});await expect(referral).toHaveValue(linked?'RLTEST':'');await expect(referral).not.toBeEditable();
  expect(prepareCalls===0).toBe(!linked);
  if(linked)await expect(page.getByText('This link code is locked for this booking.',{exact:true})).toBeVisible();
  if(scenario==='map-failure'){
    const map=page.getByLabel('Service location Google Maps URL',{exact:true});const existing='https://www.google.com/maps/search/?api=1&query=18.520430,73.856740';await map.fill(existing);
    await page.getByRole('button',{name:'Select service location on map'}).click();await expect(page.getByText('Map could not load. Retry or paste a Google Maps URL in the booking form.',{exact:true})).toBeVisible({timeout:20000});await expect(page.getByRole('button',{name:'Use selected service location'})).toBeDisabled();await page.getByRole('button',{name:'Close location picker'}).click();await expect(page.getByRole('button',{name:'Use selected service location'})).not.toBeVisible();await expect(map).toHaveValue(existing);
    blockTiles=false;await page.getByRole('button',{name:'Select service location on map'}).click();const recoveredFrame=page.frameLocator('iframe[title="Choose service location"]');await expect.poll(()=>recoveredFrame.locator('img.leaflet-tile-loaded').evaluateAll(images=>images.some(image=>(image as HTMLImageElement).naturalWidth>0)),{timeout:25000}).toBe(true);await recoveredFrame.locator('#map').click({position:{x:180,y:180}});await expect(page.getByRole('button',{name:'Use selected service location'})).toBeEnabled();await page.getByRole('button',{name:'Close location picker'}).click();await expect(map).toHaveValue(existing);return;
  }
  await page.getByRole('button',{name:'Select service location on map'}).click();
  await expect(page.getByRole('button',{name:'Use selected service location'})).toBeDisabled();
  const frame=page.frameLocator('iframe[title="Choose service location"]');await expect(frame.locator('.leaflet-control-zoom-in')).toBeVisible({timeout:25000});
  await expect.poll(()=>frame.locator('img.leaflet-tile-loaded').evaluateAll(images=>images.some(image=>(image as HTMLImageElement).naturalWidth>0)),{timeout:25000}).toBe(true);
  await frame.locator('#map').click({position:{x:180,y:180}});
  await expect(page.getByRole('button',{name:'Use selected service location'})).toBeEnabled();await expect(frame.locator('.leaflet-marker-icon')).toBeVisible();await expect.poll(()=>frame.locator('img.leaflet-tile-loaded').evaluateAll(images=>images.some(image=>(image as HTMLImageElement).naturalWidth>0)),{timeout:25000}).toBe(true);expect(tileFailures).toBe(0);await page.screenshot({path:`artifacts/booking-${linked?'link':'direct'}-map-picker.png`});await page.getByRole('button',{name:'Use selected service location'}).click();await expect(page.getByRole('button',{name:'Use selected service location'})).not.toBeVisible();
  const map=page.getByLabel('Service location Google Maps URL',{exact:true});await expect(map).toHaveValue(/^https:\/\/www.google.com\/maps\/search\/\?api=1&query=-?\d+\.\d{6},-?\d+\.\d{6}$/);
  await page.screenshot({path:`artifacts/booking-${linked?'link':'direct'}-location.png`});
  if(linked){
    await page.context().grantPermissions(['geolocation']);await page.context().setGeolocation({latitude:18.52043,longitude:73.85674});
    await page.getByRole('button',{name:'Select service location on map'}).click();await page.getByRole('button',{name:'Use my current location',exact:true}).click();await expect(page.getByText('18.520430, 73.856740',{exact:true})).toBeVisible();await page.getByRole('button',{name:'Use selected service location'}).click();await expect(page.getByRole('button',{name:'Use selected service location'})).not.toBeVisible();await expect(map).toHaveValue('https://www.google.com/maps/search/?api=1&query=18.520430,73.856740');
    await page.evaluate(()=>{navigator.geolocation.getCurrentPosition=(_success,error)=>error?.({code:1,message:'Location permission denied',PERMISSION_DENIED:1,POSITION_UNAVAILABLE:2,TIMEOUT:3} as GeolocationPositionError);});await page.getByRole('button',{name:'Select service location on map'}).click();await page.getByRole('button',{name:'Use my current location',exact:true}).click();await expect(page.getByText(/permission.*denied|denied.*permission/i)).toBeVisible();await expect(page.getByRole('button',{name:'Use selected service location'})).toBeDisabled();await page.getByRole('button',{name:'Close location picker'}).click();await expect(map).toHaveValue('https://www.google.com/maps/search/?api=1&query=18.520430,73.856740');

  }

});
