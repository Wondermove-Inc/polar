// A frame counts only when the game shelf is actually visible to the player.
const assert=require('node:assert/strict');
const {chromium}=require('playwright');

(async()=>{
 const browser=await chromium.launch({executablePath:process.env.POLAR_CHROME,args:['--no-sandbox']});
 try{
  let page=await browser.newPage({viewport:{width:960,height:540},reducedMotion:'reduce'});
  const mockDesktop=()=>{
   window.releaseScan={};window.releaseIcons={};window.firstPaint=null;
   const rows=Array.from({length:35},(_,i)=>({id:'steam:'+(100+i),name:'Game '+(100+i),source:'steam',hasGameIcon:true}));
   const warm=!!localStorage.getItem('polar.desktop.v1'),resizeTest=location.search==='?resize';
   const c=document.createElement('canvas');c.width=c.height=240;
   const ctx=c.getContext('2d');ctx.fillStyle='#d23e9a';ctx.fillRect(0,0,240,240);
   const art=c.toDataURL();
   window.__TAURI__={core:{invoke:async(cmd,a={})=>{
    if(cmd==='get_options')return {fullscreen:false,login:false};
    if(cmd==='epic_folders')return [];
    if(cmd==='discover'){
     if(!resizeTest && (warm || a.source==='xbox' || a.source==='epic'))await new Promise(resolve=>window.releaseScan[a.source]=resolve);
     return {complete:true,warnings:[],items:a.source==='steam'?rows:[]};
    }
    if(cmd==='game_icon'){
     if(warm||resizeTest)await new Promise(resolve=>window.releaseIcons[a.id]=resolve);
     else await new Promise(resolve=>setTimeout(resolve,200));
     return art;
    }
    return null;
   }}};
   function watch(){
    const rail=document.querySelector('.rail'),tile=rail?.querySelector('.sel');
    if(tile&&getComputedStyle(tile).visibility==='visible'&&getComputedStyle(rail.parentElement).opacity!=='0'){
     const visible=[...rail.children].filter(e=>{const r=e.getBoundingClientRect();return r.width>0&&r.left<innerWidth&&r.right>0});
     if(visible.length && window.firstPaint===null)window.firstPaint={ids:visible.map(t=>t.dataset.id),ready:visible.map(t=>!!t.querySelector('img')?.naturalWidth)};
    }
    requestAnimationFrame(watch);
   }
   requestAnimationFrame(watch);
  };
  await page.addInitScript(mockDesktop);
  await page.goto(process.env.POLAR_TEST_URL);
  await page.waitForFunction(()=>window.firstPaint);
  assert((await page.evaluate(()=>window.firstPaint.ready)).every(Boolean),'cold launch should reveal the visible row together');
  await page.locator('.tile.sel').focus();
  for(let i=0;i<28;i++)await page.keyboard.press('ArrowRight');
  await page.waitForFunction(()=>document.querySelector('.tile.sel img')?.complete);
  await page.waitForTimeout(350);
  await page.reload();
  await page.waitForFunction(()=>window.firstPaint,null,{timeout:3000});
  const first=await page.evaluate(()=>window.firstPaint);
  assert(first.ids.includes('steam:128') && first.ready.every(Boolean),'warm launch paints cached visible images around remembered selection before scan: '+JSON.stringify(first));
  await page.evaluate(()=>{window.selectedNode=document.querySelector('.tile.sel');window.originalImage=window.selectedNode.querySelector('img');window.releaseScan.steam();window.releaseScan.manual()});
  await page.waitForFunction(()=>window.releaseIcons['steam:128']);
  await page.evaluate(()=>{window.releaseScan.xbox();window.releaseScan.epic()});
  await page.waitForTimeout(100);
  assert(await page.evaluate(()=>document.querySelector('.tile.sel')===window.selectedNode && window.originalImage===window.selectedNode.querySelector('img')),'late discovery results must preserve populated tiles until replacement pixels are ready');
  await page.evaluate(()=>Object.values(window.releaseIcons).forEach(done=>done()));
  await page.locator('.tile.sel.gameIcon, .tile.sel .gameIcon').first().waitFor();
  await page.close();
  page=await browser.newPage({viewport:{width:800,height:620},reducedMotion:'reduce'});
  await page.addInitScript(mockDesktop);
  await page.goto(process.env.POLAR_TEST_URL+'?resize');
  await page.waitForFunction(()=>Object.keys(window.releaseIcons).length>5);
  const narrow=await page.evaluate(()=>Object.keys(window.releaseIcons));
  await page.setViewportSize({width:1800,height:900});
  await page.waitForFunction(n=>Object.keys(window.releaseIcons).length>n,narrow.length);
  await page.evaluate(ids=>ids.forEach(id=>window.releaseIcons[id]()),narrow);
  await page.waitForTimeout(150);
  assert.equal(await page.evaluate(()=>window.firstPaint),null,'resizing while preparing must include newly visible icons before reveal');
  await page.evaluate(()=>Object.values(window.releaseIcons).forEach(done=>done()));
  await page.waitForFunction(()=>window.firstPaint?.ready.every(Boolean));
  console.log('Cold first visible row, warm off-screen selection, delayed scan and stable tile refresh passed.');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
