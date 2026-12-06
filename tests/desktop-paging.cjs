// A shoulder press should move both the selection and the viewport by one shelf page.
const assert = require('node:assert/strict');
const {chromium} = require('playwright');

(async () => {
 const browser = await chromium.launch({executablePath:process.env.POLAR_CHROME,args:['--no-sandbox']});
 try {
  for (const [width,height,native] of [[960,540,true],[3840,2160,false]]) {
   const page = await browser.newPage({viewport:{width,height},reducedMotion:native?'reduce':'no-preference'});
   await page.addInitScript(native => {
    const rows = Array.from({length:48},(_,i)=>({id:'xbox:'+i,source:'xbox',name:'Game '+String(i).padStart(2,'0')}));
    localStorage.setItem('polar.desktop.v1',JSON.stringify({rows,motion:native,onlineArt:false,lang:'en'}));
    const pad = {id:'Standard pad',mapping:'standard',axes:[0,0],buttons:Array.from({length:16},()=>({pressed:false}))};
    window.connected=true;
    Object.defineProperty(navigator,'getGamepads',{value:()=>native||!window.connected?[]:[pad]});
    window.press = (index,mask) => {window.mask=mask;pad.buttons.forEach((b,i)=>b.pressed=i===index)};
    window.__TAURI__={core:{invoke:async(cmd,args)=>{
     if(cmd==='controller_state')return {foreground:true,buttons:native&&window.connected?(window.mask||0):null};
     if(cmd==='discover')return {items:args.source==='xbox'?rows:[],warnings:[],complete:true};
     if(cmd==='epic_folders')return [];
     if(cmd==='get_options')return {login:false,fullscreen:false};
     return null;
    }}};
   },native);
   await page.goto(process.env.POLAR_TEST_URL);
   await page.waitForFunction(()=>document.querySelectorAll('.tile').length===48 && !document.querySelector('#shelf.preparing'));
   await page.locator('#intro').waitFor({state:'hidden'});
   const position=()=>page.locator('.tile.sel').evaluate(e=>{
    const r=e.parentElement,style=getComputedStyle(r);
    return {id:e.dataset.id,scroll:r.scrollLeft,x:e.offsetLeft-r.scrollLeft,
     page:r.clientWidth-parseFloat(style.paddingLeft)-parseFloat(style.paddingRight),tile:e.offsetWidth,
     focused:e===document.activeElement};
   });
   const press=async(index,mask)=>{
    await page.evaluate(([index,mask])=>window.press(index,mask),[index,mask]);
    await page.waitForTimeout(110);
   };
   const release=()=>press(-1,0);
   const first=await position();
   await press(5,512);
   const next=await position();
   assert.notEqual(next.id,first.id,'RB must select another game');
   assert(Math.abs(next.scroll-first.scroll-first.page)<first.tile,'RB must scroll by the usable page width');
   assert(Math.abs(next.x-first.x)<first.tile/2 && next.focused,'selected tile must stay in the same viewport slot');
   assert((await page.locator('.footkeys').innerText()).includes('LB/RB'));
   await page.waitForTimeout(500);
   assert.equal((await position()).id,next.id,'holding RB must advance only once');
   await release();await press(4,256);await release();
   assert.equal((await position()).id,first.id,'LB must return to the previous page');
   await page.evaluate(()=>{window.connected=false;window.press(5,512)});
   await page.waitForFunction(()=>document.querySelector('.footkeys').textContent.includes('Enter'));
   await page.evaluate(()=>window.connected=true);
   await page.waitForTimeout(150);
   assert.equal((await position()).id,first.id,'a shoulder held across reconnection must be released before paging');
   await release();
   await press(4,256);await release();
   assert.equal((await position()).id,first.id,'LB clamps at the first tile');
   await press(15,8);await release();
   assert.equal((await position()).id,'xbox:1','D-pad still moves one tile');
   await page.locator('#settings').click();await press(5,512);await release();
   assert.equal((await position()).id,'xbox:1','settings must not move the background shelf');
   await page.locator('#close').click();await page.locator('#library').click();
   await press(5,512);await release();
   assert.equal((await position()).id,'xbox:1','library must not move the background shelf');
   assert(!(await page.locator('.footkeys').innerText()).includes('LB/RB'));
   await page.locator('#home').click();
   for(let i=0;i<6;i++){await press(5,512);await release()}
   assert.equal((await position()).id,'xbox:47','RB clamps at the last tile');
   await page.setViewportSize({width:720,height:460});
   await page.waitForFunction(()=>{
    const r=document.querySelector('.rail'),s=r.querySelector('.sel').getBoundingClientRect();
    return s.right<=r.getBoundingClientRect().right && !r.getAnimations({subtree:true}).length;
   });
   const end=await position();
   await press(4,256);await release();
   const resized=await position();
   assert(Math.abs(end.scroll-resized.scroll-resized.page)<end.tile,'LB must use current window size after resizing '+JSON.stringify({width,end,resized}));
   await page.close();
  }
  console.log('Native/web shoulder paging, geometry at small/4K sizes, held buttons, focus, contexts and ends passed.');
 } finally {await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
