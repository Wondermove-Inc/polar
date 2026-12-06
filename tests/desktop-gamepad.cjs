// Run the shipped home without a pointer or focused WebView; Windows still owns the foreground window.
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.POLAR_CHROME,args:['--no-sandbox']});
 try{
  const page=await browser.newPage({viewport:{width:1280,height:720},reducedMotion:'reduce'});
  await page.addInitScript(()=>{
   const rows=Array.from({length:12},(_,i)=>({id:'xbox:'+i,source:'xbox',name:'Game '+String(i).padStart(2,'0')}));
   localStorage.setItem('polar.desktop.v1',JSON.stringify({rows,motion:true,onlineArt:false}));
   window.domFocus=false;document.hasFocus=()=>window.domFocus;
   window.pads=[];Object.defineProperty(navigator,'getGamepads',{value:()=>window.pads});
   window.sample={foreground:true,buttons:0};window.polls=0;window.launches=0;
   window.__TAURI__={core:{invoke:async(cmd,a={})=>{
    if(cmd==='controller_state'){
     window.polls++;
     if(window.delayPoll)return new Promise(resolve=>window.reply=resolve);
     return {...window.sample};
    }
    if(cmd==='discover')return {items:a.source==='xbox'?rows:[],warnings:[],complete:true};
    if(cmd==='get_options')return {fullscreen:false,login:false};
    if(cmd==='epic_folders')return [];
    if(cmd==='launch_game')window.launches++;
    if(cmd==='get_session')return {phase:'unknown'};
    return null;
   }}};
  });
  await page.goto(process.env.POLAR_TEST_URL);
  await page.waitForFunction(()=>document.querySelectorAll('.tile').length===12);
  const selected=()=>page.locator('.tile.sel').getAttribute('data-id');
  const sample=async buttons=>{await page.evaluate(b=>window.sample.buttons=b,buttons);await page.waitForTimeout(110)};
  assert.equal(await selected(),'xbox:0');
  await sample(8);await sample(0);
  assert.equal(await selected(),'xbox:1','native D-pad should work when the mouse/WebView is idle');
  await page.evaluate(()=>window.sample.foreground=false);
  await sample(8);await sample(4096);
  assert.equal(await selected(),'xbox:1','another foreground app owns the controller');
  await page.evaluate(()=>window.sample.foreground=true);
  await page.waitForTimeout(120);
  assert.equal(await page.evaluate(()=>window.launches),0,'held A on return must be released before acting');
  await sample(0);
  await page.evaluate(()=>{window.delayPoll=true});
  await page.waitForFunction(()=>!!window.reply);
  await page.evaluate(()=>{
   window.dispatchEvent(new Event('blur'));
   window.delayPoll=false;window.reply({foreground:true,buttons:8});
  });
  await page.waitForTimeout(150);
  assert.equal(await selected(),'xbox:1','a reply predating a blur cannot move selection');
  await sample(8);await sample(0);assert.equal(await selected(),'xbox:2');
  // An idle XInput pad and first browser pad must not mask the second, active standard pad.
  await page.evaluate(()=>{
   window.pads=['First','DualSense'].map(id=>({id,mapping:'standard',axes:[0,0],buttons:Array.from({length:16},()=>({pressed:false}))}));
   window.pads[1].axes[0]=1;
  });
  await page.waitForTimeout(120);
  assert.equal(await selected(),'xbox:3');
  await page.evaluate(()=>window.pads[1].axes[0]=0);
  await page.waitForTimeout(100);
  // The browser and native path can both expose a single physical pad.
  await page.evaluate(()=>{
   window.pads[0].id='Xbox Controller (XInput STANDARD GAMEPAD)';window.pads[0].buttons[15].pressed=true;
   window.sample.buttons=8;
  });
  await page.waitForTimeout(120);
  assert.equal(await selected(),'xbox:4');
  await page.evaluate(()=>{
   window.domFocus=true;window.pads[0].buttons[15].pressed=false;window.sample.buttons=0;
   window.pads[0].id='Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b21)';
  });
  await page.waitForTimeout(90);
  await page.evaluate(()=>{window.pads[0].buttons[15].pressed=true;window.sample.buttons=8});
  await page.waitForTimeout(90);
  await page.evaluate(()=>{window.sample.buttons=0;window.domFocus=false});
  await page.waitForTimeout(650);
  assert.equal(await selected(),'xbox:5','a stale browser snapshot cannot repeat when DOM focus falls without a blur event');
  await sample(4);await sample(0);
  assert.equal(await selected(),'xbox:4','native left works while WGI is stuck on right');
  await page.evaluate(()=>window.pads[1].buttons[15].pressed=true);
  await page.waitForTimeout(100);
  assert.equal(await selected(),'xbox:5','fresh browser input is independent of the frozen slot');
  await page.evaluate(()=>{
   window.pads[1].buttons[15].pressed=false;window.pads[0].buttons[15].pressed=false;
   window.domFocus=true;
  });
  await page.waitForTimeout(100);
  await page.evaluate(()=>window.pads[1].buttons[15].pressed=true);
  await page.waitForTimeout(100);
  assert.equal(await selected(),'xbox:6');
  await page.evaluate(()=>{window.domFocus=false;window.dispatchEvent(new Event('blur'))});
  await page.waitForTimeout(120);await sample(4);await sample(0);
  assert.equal(await selected(),'xbox:5','an actual blur with a frozen DualSense snapshot cannot block native input');
  await page.evaluate(()=>window.pads[1].buttons[15].pressed=false);
  await page.waitForTimeout(100);
  await page.evaluate(()=>window.pads[1].buttons[15].pressed=true);
  await page.waitForTimeout(100);
  assert.equal(await selected(),'xbox:6','a neutral sample rearms that same browser pad');
  await page.evaluate(()=>{window.pads=[];window.sample.buttons=null});
  await page.waitForTimeout(120);
  assert((await page.locator('.footkeys').innerText()).includes('Enter'),'disconnection restores keyboard hints');
  await sample(4096);assert.equal(await page.evaluate(()=>window.launches),0,'reconnect held confirm is suppressed');
  await sample(0);await sample(4096);await sample(4096);
  assert.equal(await page.evaluate(()=>window.launches),1);
  console.log('Mouse-free native and web gamepads, foreground ownership, reconnect, stale polls, and single activation passed.');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
