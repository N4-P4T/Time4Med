/** Simulate Google 404 on default route, then 200 on authuser=0, with no real accounts. */
'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium}=require('playwright');
const root=path.resolve(__dirname,'..'),GH='https://n4-p4t.github.io',GAS='https://script.google.com';
const calls=[];
function mockForm(request){
  const p=new URLSearchParams(request.postData()||'');
  assert.equal(p.get('t4m_method'),'logout');
  assert.equal(p.get('t4m_args'),'[null]');
  const result={app:'time4med-form-rpc',channel:p.get('t4m_channel'),id:Number(p.get('t4m_id')),ok:true,value:true};
  return '<!doctype html><meta charset="utf-8"><script>window.top.postMessage('+JSON.stringify(result)+',"https://n4-p4t.github.io");</'+'script>';
}
async function main(){
 const browser=await chromium.launch({headless:true,args:['--no-sandbox']});
 try{
  const page=await browser.newPage(),errors=[];
  page.on('pageerror',e=>errors.push(String(e)));
  await page.route('**/*',route=>{
    const u=new URL(route.request().url());
    if(u.origin===GAS&&u.pathname.endsWith('/exec')){
      calls.push({method:route.request().method(),query:u.search});
      return route.fulfill({status:200,contentType:'text/html; charset=utf-8',body:mockForm(route.request())});
    }
    if(u.origin===GH&&u.pathname.startsWith('/Time4Med/')){
      const rel=u.pathname.slice('/Time4Med/'.length),local=path.resolve(root,rel.endsWith('/')?rel+'index.html':rel);
      if(!local.startsWith(root+path.sep))return route.abort();
      try{
        const body=fs.readFileSync(local);
        return route.fulfill({status:200,body,contentType:local.endsWith('.js')?'application/javascript':local.endsWith('.css')?'text/css':local.endsWith('.png')?'image/png':'text/html'});
      }catch(_){return route.fulfill({status:404,body:'missing'});}
    }
    return route.abort();
  });
  await page.goto(GH+'/Time4Med/modern-preview/',{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>document.querySelector('#gasConnectState')?.textContent==='เชื่อมต่อ Apps Script แล้ว',{timeout:18000});
  assert.deepEqual(calls,[{method:'POST',query:''}],'Form RPC avoids Google authuser routes and URL credentials');
  assert.match(await page.locator('#gasStatus').innerText(),/เชื่อมต่อระบบสำเร็จ/);
  assert.equal(await page.locator('#gasOtpRequest button').isEnabled(),true);
  assert.deepEqual(errors,[]);
  console.log('PASS: Form RPC avoids Google multi-account routing; preflight enables OTP');
 }finally{await browser.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});