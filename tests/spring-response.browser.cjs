const assert = require('node:assert/strict');
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
(async () => {
 const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH || '/usr/bin/chromium',headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 try {
  const page = await browser.newPage({bypassCSP:true,viewport:{width:390,height:844}}), errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto(process.env.SPRING_PREVIEW_URL || 'http://127.0.0.1:3101/spring-preview',{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>Object.keys(document.querySelector('#companion-trigger')??{}).some(k=>k.startsWith('__reactProps')));
  const trigger=page.locator('#companion-trigger'), origin=await trigger.boundingBox();
  await page.evaluate(()=>{
   window.motionSamples={entry:[],exit:[]};
   const sample=(key,start)=>{const el=document.querySelector('[aria-label="Companion popup"]');if(el&&Number(getComputedStyle(el).opacity)>.01){const r=el.getBoundingClientRect();window.motionSamples[key].push({x:r.x,y:r.y,width:r.width,height:r.height});}if(performance.now()-start<600)requestAnimationFrame(()=>sample(key,start));};
   document.addEventListener('click',event=>{const button=event.target.closest('button');if(button?.id==='companion-trigger')sample('entry',performance.now());if(button?.textContent==='Close companion')sample('exit',performance.now());},true);
  });
  await trigger.click();await page.getByRole('dialog',{name:'Companion popup'}).waitFor();await page.waitForTimeout(600);
  const target=await page.getByRole('dialog',{name:'Companion popup'}).boundingBox();
  await page.getByRole('button',{name:'Close companion'}).click();await page.waitForTimeout(600);
  const samples=await page.evaluate(()=>window.motionSamples);
  assert.ok(samples.entry.length&&samples.exit.length,'sample both directions');
  assert.ok(Math.min(...samples.entry.map(r=>r.width))<target.width*.8,'start at the trigger');
  const distance=r=>Math.hypot(r.x+r.width/2-origin.x-origin.width/2,r.y+r.height/2-origin.y-origin.height/2);
  assert.ok(Math.min(...samples.exit.map(distance))<45,'return to opening control, not close control');
  assert.equal(await page.locator('[aria-label="Companion popup"]').count(),0,'remove the overlay promptly after close');
  await page.emulateMedia({reducedMotion:'reduce'});await trigger.click();await page.getByRole('dialog',{name:'Companion popup'}).waitFor();await page.waitForTimeout(120);
  const reduced=await page.getByRole('dialog',{name:'Companion popup'}).evaluate(el=>{const m=new DOMMatrixReadOnly(getComputedStyle(el).transform);return[m.a,m.d,m.e,m.f]});
  assert.deepEqual(reduced,[1,1,0,0]);assert.deepEqual(errors,[]);
  console.log(JSON.stringify({entryFrames:samples.entry.length,exitFrames:samples.exit.length,closestExitDistance:Math.min(...samples.exit.map(distance)),reduced,errors},null,2));
 } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
