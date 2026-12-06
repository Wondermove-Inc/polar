const assert=require('node:assert/strict');
const {chromium}=require('playwright');

(async()=>{
 const browser=await chromium.launch({executablePath:process.env.POLAR_CHROME,args:['--no-sandbox']});
 try{
  for(const [locale,windows] of [['en-US',true],['ko-KR',false]]){
   const page=await browser.newPage({locale,viewport:{width:640,height:420},reducedMotion:'reduce'});
   await page.addInitScript(windows=>{
    window.__POLAR_WINDOWS__=windows;
    window.__POLAR_VERSION__=localStorage.getItem('fixture.version')||'1.0.0-rc.26';
    window.checks=0;window.installs=[];window.next='offline';
    const rows=[{id:'steam:13',name:'Favorite',source:'steam'},{id:'steam:42',name:'Test game',source:'steam'}];
    if(!localStorage.getItem('polar.desktop.v1'))localStorage.setItem('polar.desktop.v1',JSON.stringify({rows,favorites:['steam:13']}));
    window.__TAURI__={core:{invoke:async(cmd,args={})=>{
     if(cmd==='discover')return {items:args.source==='steam'?rows:[],warnings:[],complete:true};
     if(cmd==='get_options')return {fullscreen:false,login:false};
     if(cmd==='epic_folders')return [];
     if(cmd==='check_update'){
      window.checks++;
      if(window.next==='offline')throw 'network';
      return {current:window.__POLAR_VERSION__,available:window.next};
     }
     if(cmd==='install_update'){
      window.installs.push(args.version);
      await new Promise(resolve=>window.handoff=resolve);
      if(window.badFile)throw 'integrity';
     }
     return null;
    }}};
   },windows);
   await page.goto(process.env.POLAR_TEST_URL);
   await page.locator('.tile[data-id="steam:42"]').click();
   await page.locator('#settings').click();
   assert.equal(await page.evaluate(()=>window.checks),0,'opening unrelated settings must not contact GitHub');
   const tab=page.locator('[data-control=updates]');
   await tab.waitFor({timeout:2200});await tab.click();
   const area=page.locator('.settingGroup');
   const check=area.locator('[data-control=checkUpdate]');
   const install=area.locator('[data-control=installUpdate]');
   await page.waitForFunction(()=>window.checks===1);
   assert.match(await area.innerText(),/1\.0\.0-rc\.26/);
   await page.evaluate(()=>window.next=null);await check.click();
   await page.waitForFunction(()=>window.checks===2);
   assert.equal(await install.count(),0);
   await page.evaluate(()=>{window.next='1.0.0-rc.27';window.badFile=true});
   await check.click();await install.waitFor();
   assert.match(await install.innerText(),/1\.0\.0-rc\.27/);
   await install.click();assert(await install.isDisabled());
   await page.keyboard.press('Escape');await page.locator('#settings').click();
   await tab.click();assert(await install.isDisabled());
   await page.evaluate(()=>window.handoff());
   await page.waitForFunction(()=>!document.querySelector('[data-control=installUpdate]').disabled);
   assert.match(await area.innerText(),windows?/verif|integrity/i:/검증/);
   await page.evaluate(()=>window.badFile=false);await install.click();await page.evaluate(()=>window.handoff());
   await page.waitForFunction(()=>window.installs.length===2);
   assert.deepEqual(await page.evaluate(()=>window.installs),['1.0.0-rc.27','1.0.0-rc.27']);
   await page.evaluate(()=>localStorage.setItem('fixture.version','1.0.0-rc.27'));await page.reload();
   await page.waitForFunction(()=>document.querySelector('.rail .sel'));
   assert.equal(await page.locator('.tile.sel').getAttribute('data-id'),'steam:42','return to the game selected before the update');
   await page.close();
  }
  console.log('Update tab: offline retry, current/available version, verified handoff, single flight and drawer reopen passed.');
 }finally{await browser.close()}
})().catch(error=>{console.error(error);process.exitCode=1});
