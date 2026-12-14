/* Offline browser check of GitHub Pages + Apps Script iframe RPC.
   Mock script.google.com; no real Google, LINE, or medicine records are touched. */
'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium}=require('playwright');
const root=path.resolve(__dirname,'..');
const GH='https://n4-p4t.github.io', GAS='https://script.google.com';
const data={
  user:{email:'time4med.project@gmail.com',name:'Admin Test',role:'ADMIN',patientIds:['P001','P002','P003']},
  patients:[{id:'P001',name:'บุคคลทดสอบ',shelf:1}],
  medicines:[{id:'m1',patientId:'P001',shelf:1,name:'ยาทดสอบ A',mealType:2,meal:'หลังอาหารเช้า',time:'08:30',days:'MON,TUE',kind:'scheduled',active:true,demo:false}],
  devices:[],images:[],activity:[],users:[],
  dailyConfirmation:{date:'2026-11-03',summary:{total:1,confirmed:1,waiting:0,upcoming:0,unconfirmed:0,percent:100},patients:[{id:'P001',name:'บุคคลทดสอบ',total:1,confirmed:1,waiting:0,upcoming:0,unconfirmed:0,percent:100,unmatched:0}],slots:[{patientId:'P001',time:'08:30',meal:'หลังอาหารเช้า',status:'confirmed',confirmedAt:'2026-11-03 08:30:33',match:'time_only'}]},
  capabilities:{lineAdmin:true,demoAdmin:true,systemReadiness:true},
  backendVersion:'2026-11-03-readiness-1',
  serverTime:'2026-11-03 21:50:00'
};
const calls=[];
function mockForm(request){
  const p=new URLSearchParams(request.postData()||''),channel=p.get('t4m_channel'),id=Number(p.get('t4m_id'));
  assert.equal(request.method(),'POST');
  assert.equal(p.get('t4m_form_rpc'),'1');
  assert.match(channel,/^[a-f0-9]{48}$/);
  const k=p.get('t4m_method'),a=JSON.parse(p.get('t4m_args'));
  calls.push(k);
  let value;
  if(k==='requestOtp')value={ok:true};
  else if(k==='verifyOtp')value={token:'T'.repeat(64)};
  else if(k==='bootstrap')value=data;
  else if(k==='saveMedicine'){
    data.medicines.push({...a[1],id:'m2',meal:'ก่อนนอน',kind:'scheduled',active:true,demo:false});
    value={ok:true};
  }else if(k==='getSystemReadiness')value={readOnly:true,checkedAt:'2026-11-03 21:50:00',backendVersion:'2026-11-03-readiness-1',checklist:[{id:'realSchedules',passed:true,detail:'รายการยาจริง 1'},{id:'s3Online',passed:false,detail:'ยังไม่ออนไลน์'}],images:{storedInDriveCount:0},warning:'ยังไม่ยืนยันอุปกรณ์จริง'};
  else if(k==='testLine')value={ok:true};
  else if(k==='logout')value=true;
  else throw Error('not mocked: '+k);
  const reply={app:'time4med-form-rpc',channel,id,ok:true,value};
  return '<!doctype html><meta charset="utf-8"><script>window.top.postMessage('+JSON.stringify(reply).replace(/</g,'\\u003c')+',"https://n4-p4t.github.io");</'+'script>';
}
async function main(){
 const browser=await chromium.launch({headless:true,args:['--no-sandbox']});
 try{
  const page=await browser.newPage({viewport:{width:1380,height:900}}),errors=[],unexpected=[];
  page.on('pageerror',e=>errors.push(String(e)));
  await page.route('**/*',async route=>{
   const u=new URL(route.request().url());
   if(u.origin===GAS&&u.pathname.endsWith('/exec'))
     return route.fulfill({status:200,contentType:'text/html; charset=utf-8',body:mockForm(route.request())});
   if(u.origin===GH&&u.pathname.startsWith('/Time4Med/')){
    const relative=u.pathname.slice('/Time4Med/'.length);
    const local=path.resolve(root,(!relative||relative.endsWith('/'))?relative+'index.html':relative);
    if(!local.startsWith(root+path.sep))return route.abort();
    try{
     const body=fs.readFileSync(local);
     return route.fulfill({status:200,body,contentType:local.endsWith('.js')?'application/javascript; charset=utf-8':local.endsWith('.css')?'text/css; charset=utf-8':local.endsWith('.png')?'image/png':'text/html; charset=utf-8'});
    }catch(_){return route.fulfill({status:404,body:'missing fixture'});}
   }
   unexpected.push(route.request().url());return route.abort();
  });
  await page.goto(GH+'/Time4Med/modern-preview/',{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>document.querySelector('#gasConnectState')?.textContent==='เชื่อมต่อ Apps Script แล้ว',{timeout:15000});
  await page.locator('#gasEmail').fill('time4med.project@gmail.com');
  await page.locator('#gasOtpRequest button').click();
  await page.waitForSelector('#gasOtpVerify:not([hidden])');
  await page.locator('#gasOtp').fill('123456');
  await page.locator('#gasOtpVerify button').click();
  await page.waitForSelector('.t21-kpi-value');
  assert.deepEqual(await page.locator('.t4m-profile-role').allTextContents(),['แอดมิน (ADMIN)']);
  assert.equal(await page.locator('.sidebar-navigation a[href="#admin"]').count(),1,'ADMIN menu is present only for verified admin');
  assert.match(await page.locator('#dashboard').innerText(),/ผู้สูงอายุในสิทธิ์/);
  assert.match(await page.locator('#dashboard').innerText(),/100\.00%/);
  assert.equal(await page.locator('.t4m-daily-ring').count(),2);
  assert.equal(await page.locator('.t4m-ring-fill').first().getAttribute('stroke-dasharray'),'100 100');
  await page.locator('a[href="#analytics"]').click();
  await page.waitForFunction(()=>document.querySelector('#dashboard')?.textContent.includes('อนุมานตามเวลา'));
  assert.match(await page.locator('#dashboard').innerText(),/100\.00%/);
  await page.locator('a[href="#medication"]').click();
  await page.waitForSelector('#gasMedicineForm');
  assert.match(await page.locator('#dashboard').innerText(),/ยาทดสอบ A/);
  assert.match(await page.locator('#dashboard').innerText(),/รายการที่เข้าเงื่อนไข/,
    'medication diagnostics should use the same eligibility criteria as GAS');
  assert.match(await page.locator('#dashboard').innerText(),/รายการที่เข้าเงื่อนไข:\s*1/,
    'fixture with mapped shelf should count as one real eligible medicine');
  await page.locator('#medName').fill('ยาทดสอบ B');
  await page.locator('#gasMedicineForm button[type="submit"]').click();
  await page.waitForFunction(()=>document.querySelector('#gasPageMessage')?.textContent.includes('บันทึกตารางยาสำเร็จ'));
  await page.locator('a[href="#admin"]').click();
  await page.waitForSelector('[data-action="system-readiness"]');
  await page.locator('[data-action="system-readiness"]').click();
  await page.waitForFunction(()=>document.querySelector('#systemReadiness')?.textContent.includes('รายการที่พร้อม: 1 / 2'));
  const readinessText=await page.locator('#systemReadiness').innerText();
  assert.match(readinessText,/ยังไม่ผ่าน/);
  assert.match(readinessText,/ยังไม่ยืนยันอุปกรณ์จริง/);
  assert.doesNotMatch(readinessText,/undefined|Bearer|DEVICE_API_KEY/,
    'read-only ADMIN status must not reveal secrets');
  await page.waitForSelector('[data-action="line"]');
  await page.locator('[data-action="line"]').click();
  await page.waitForFunction(()=>document.querySelector('#gasPageMessage')?.textContent.includes('LINE สำเร็จ'));
  assert.ok(calls.includes('logout'),'form transport preflight completed');
  for(const k of ['requestOtp','verifyOtp','bootstrap','saveMedicine','getSystemReadiness','testLine'])assert.ok(calls.includes(k),k);
  assert.deepEqual(errors,[]);
  assert.equal(unexpected.some(x=>/workers\.dev|hivemq|mqtt/.test(x)),false);
  // Both iPhone and Android must remain on GitHub Pages rather than being
  // forced to Google Apps Script (the original cause of account /u/2 404).
  // This asserts routing only, not a real OTP delivery on these devices.
  const mobileAgents=[
    ['iOS','Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Line/15.0.0'],
    ['Android','Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Mobile Safari/537.36 Line/15.0.0']
  ];
  for(const [device,userAgent] of mobileAgents){
    const mobile=await browser.newPage({userAgent,viewport:{width:390,height:844}});
    const errors=[];
    mobile.on('pageerror',e=>errors.push(String(e)));
    await mobile.route('**/*',route=>{
      const u=new URL(route.request().url());
      if(u.origin===GAS && u.pathname.endsWith('/exec'))
        return route.fulfill({status:200,contentType:'text/html; charset=utf-8',body:mockForm(route.request())});
      if(u.origin===GH && u.pathname.startsWith('/Time4Med/')){
        const relative=u.pathname.slice('/Time4Med/'.length);
        const local=path.resolve(root,(!relative||relative.endsWith('/'))?relative+'index.html':relative);
        if(!local.startsWith(root+path.sep))return route.abort();
        try{
          const body=fs.readFileSync(local);
          return route.fulfill({status:200,body,contentType:local.endsWith('.js')?'application/javascript; charset=utf-8':local.endsWith('.css')?'text/css; charset=utf-8':local.endsWith('.png')?'image/png':'text/html; charset=utf-8'});
        }catch(_){return route.fulfill({status:404,body:'missing fixture'});}
      }
      return route.abort();
    });
    for(const entry of ['/Time4Med/','/Time4Med/modern-preview/']){
      await mobile.goto(GH+entry,{waitUntil:'commit'}).catch(error=>{
        if(!/net::ERR_(?:ABORTED|FAILED)/.test(String(error)))throw error;
      });
      await mobile.waitForURL(url=>url.origin===GH&&url.pathname==='/Time4Med/modern-preview/',{timeout:10000});
      await mobile.locator('#gasOtpRequest').waitFor({timeout:10000});
      assert.equal(await mobile.locator('#gasOtpRequest').count(),1,
        device+' '+entry+' opens GitHub Pages OTP UI instead of broken GAS redirect');
    }
    assert.deepEqual(errors,[],device+' mobile route must be free of JavaScript errors');
    await mobile.close();
  }
  console.log('PASS: simulated secure bridge, OTP, dashboard, medicine edit, LINE command; iPhone and Android stay on GitHub Pages');
 }finally{await browser.close();}
}
main().catch(err=>{console.error(err);process.exitCode=1;});