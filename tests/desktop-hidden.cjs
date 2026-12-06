const assert = require('node:assert/strict');
const {chromium} = require('playwright');

(async () => {
 const browser = await chromium.launch({executablePath:process.env.POLAR_CHROME,args:['--no-sandbox']});
 try {
  for(const locale of ['en-US','ko-KR']){
   const page=await browser.newPage({locale,reducedMotion:'reduce',viewport:{width:840,height:600}});
   await page.addInitScript(()=>{
    const steam={source:'steam',id:'steam:111',name:'Twin'};
    const shortcut={source:'epic',bucket:'manual',id:'epic-short:DS',name:'Twin'};
    const official={source:'epic',id:'epic:ns:cat:DS',name:'Twin'};
    if(!localStorage.getItem('polar.desktop.v1'))localStorage.setItem('polar.desktop.v1',JSON.stringify({
     rows:[steam,shortcut],favorites:[shortcut.id],names:{[shortcut.id]:'Custom Twin'},motion:true,onlineArt:false
    }));
    const known=!!sessionStorage.getItem('official');
    window.__TAURI__={core:{invoke:async(cmd,args={})=>{
     if(cmd==='discover'){
      if(args.source==='epic'&&!known)await new Promise(done=>window.discoverEpic=done);
      return {complete:true,warnings:[],items:({steam:[steam],manual:[shortcut],epic:[official]})[args.source]||[]};
     }
     if(cmd==='get_options')return {fullscreen:false,login:false};
     if(cmd==='launch_game')throw Error('Selecting a hidden game must open its menu');
     return null;
    }}};
   });
   const hidden=page.locator('.filter[data-key="hiddenGames"]');
   const tile=id=>page.locator('.tile[data-id="'+id+'"]');
   const card=id=>page.locator('.card[data-id="'+id+'"]');
   const hide=page.getByRole('button',{name:locale==='en-US'?'Hide from library':'라이브러리에서 숨기기',exact:true});
   const restore=page.getByRole('button',{name:locale==='en-US'?'Restore to library':'라이브러리에 다시 표시',exact:true});
   await page.goto(process.env.POLAR_TEST_URL);
   await tile('epic-short:DS').click({button:'right'});
   assert(await hide.isVisible(), 'game menu offers Hide from library');
   const png=await page.evaluate(()=>{
    const c=document.createElement('canvas');c.width=57;c.height=61;
    c.getContext('2d').fillRect(0,0,57,61);return c.toDataURL().split(',')[1];
   });
   await page.locator('.gameEditor input[type=file]').setInputFiles({name:'custom.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')});
   await page.waitForFunction(()=>document.querySelector('.editorGame img')?.naturalWidth===57);
   await page.evaluate(()=>{
    const write=Storage.prototype.setItem;
    Storage.prototype.setItem=function(k,v){
     if(k==='polar.desktop.v1'){Storage.prototype.setItem=write;throw Error('full')}
     return write.call(this,k,v);
    };
   });
   await hide.click();
   assert(await hide.isVisible() && !!(await page.locator('#alert').textContent()),'save error keeps editor and visible game');
   await hide.click();
   assert.equal(await page.locator('.tile').count(),1);
   await page.evaluate(()=>{sessionStorage.setItem('official','1');window.discoverEpic()});
   await page.waitForFunction(()=>JSON.parse(localStorage.getItem('polar.desktop.v1')).rows.some(x=>x.id==='epic:ns:cat:DS'));
   assert.equal(await page.locator('.tile').count(),1,'official rediscovery must not restore a hidden shortcut');
   await page.reload();
   await tile('steam:111').waitFor();
   await page.locator('#library').click();
   await page.locator('.filter[data-key="favorites"]').click();
   assert.equal(await page.locator('.card').count(),0);
   await page.locator('#edit').click();assert.deepEqual(await page.locator('.card').evaluateAll(a=>a.map(x=>x.dataset.id)),['steam:111']);
   await hidden.click();
   await card('epic:ns:cat:DS').waitFor();
   assert.equal(await card('epic:ns:cat:DS').locator('b').innerText(),'Custom Twin');
   await page.waitForFunction(()=>document.querySelector('.card img')?.naturalWidth===57);
   await page.locator('#home').click();
   await tile('steam:111').focus();await page.keyboard.press('Shift+F10');await hide.click();
   assert.equal(await page.locator('.tile').count(),0);
   assert(await page.locator('#viewHidden').evaluate(e=>e===document.activeElement),'all hidden offers focused recovery');
   await page.keyboard.press('Enter');await hidden.waitFor();
   assert.equal(await hidden.getAttribute('aria-pressed'),'true');
   await card('epic:ns:cat:DS').focus();await page.keyboard.press('Enter');
   assert(await restore.evaluate(e=>e===document.activeElement),'hidden card opens focused restore action');
   await page.keyboard.press('Enter');
   assert(await card('steam:111').evaluate(e=>e===document.activeElement),'remaining hidden card receives focus');
   await page.keyboard.press('Enter');await page.keyboard.press('Enter');
   assert.equal(await hidden.count(),0);
   assert(await card('steam:111').evaluate(e=>e===document.activeElement),'restored card receives focus after last restoration');
   await page.locator('.filter[data-key="favorites"]').click();
   assert.equal(await page.locator('.card').count(),1);
   assert.equal(await card('epic:ns:cat:DS').locator('b').innerText(),'Custom Twin');
   await page.waitForFunction(()=>document.querySelector('.card img')?.naturalWidth===57);
   const saved=await page.evaluate(()=>JSON.parse(localStorage.getItem('polar.desktop.v1')));
   assert.equal(saved.rows.length,3);
   await page.close();
  }
  for(const reassign of [false,true]){
   const page=await browser.newPage({locale:'en-US',reducedMotion:'reduce'});
   await page.addInitScript(reassign=>{
    const shortcut={id:'epic-short:DS',source:'epic',bucket:'manual',name:'DS'};
    const old={id:'epic:old:cat:DS',source:'epic',name:'Old edition'};
    const next={id:'epic:new:cat:DS',source:'epic',name:'New edition'};
    const hiddenGames={[next.id]:next.id};
    if(reassign){hiddenGames[old.id]=old.id;hiddenGames[shortcut.id]=old.id}
    localStorage.setItem('polar.desktop.v1',JSON.stringify({rows:reassign?[shortcut,old]:[shortcut],hiddenGames,motion:true}));
    window.__TAURI__={core:{invoke:async(cmd,a={})=>{
     if(cmd==='discover'){
      if(a.source==='epic')await new Promise(resolve=>window.release=resolve);
      return {complete:true,warnings:[],items:a.source==='manual'?[shortcut]:a.source==='epic'?[next]:[]};
     }
     if(cmd==='get_options')return {fullscreen:false,login:false};return null;
    }}};
   },reassign);
   await page.goto(process.env.POLAR_TEST_URL);
   if(reassign){await page.locator('#viewHidden').click();await page.locator('.card').click()}
   else await page.locator('.tile').click({button:'right'});
   const action=page.getByRole('button',{name:reassign?'Restore to library':'Hide from library',exact:true});
   await action.waitFor();
   await page.evaluate(()=>window.release());
   await page.waitForFunction(()=>JSON.parse(localStorage.getItem('polar.desktop.v1')).rows.some(g=>g.id==='epic:new:cat:DS'));
   await action.click();
   const marks=await page.evaluate(()=>JSON.parse(localStorage.getItem('polar.desktop.v1')).hiddenGames);
   assert.equal(marks['epic:new:cat:DS'],'epic:new:cat:DS','a stale menu must not restore the newly discovered hidden edition');
   assert.equal(marks['epic-short:DS'],'epic:new:cat:DS');
   if(reassign)assert.equal(marks['epic:old:cat:DS'],undefined);
   await page.close();
  }
  console.log('Hide/restore, persistence, changing Epic identities during edits, filters and focus passed in Korean and English.');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
