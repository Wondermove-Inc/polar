// Keep user artwork separate from the small library/settings cache.
let database;
function openStore(){
 if(!database)database=new Promise((resolve,reject)=>{
  const request=indexedDB.open('polar.artwork',2);
  request.onupgradeneeded=()=>{
   const db=request.result;
   if(!db.objectStoreNames.contains('covers'))db.createObjectStore('covers');
   db.createObjectStore('thumbnails').createIndex('updated','updated');
  };
  request.onsuccess=()=>resolve(request.result);
  request.onerror=()=>{database=null;reject(request.error)};
 });
 return database;
}
export async function readCover(id,alias){
 const db=await openStore();
 const read=key=>new Promise((resolve,reject)=>{
  const request=db.transaction('covers').objectStore('covers').get(key);
  request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);
 });
 return await read(id)||(alias&&await read(alias));
}
export async function writeCover(id,alias,data){
 const db=await openStore();
 return new Promise((resolve,reject)=>{
  const tx=db.transaction(['covers','thumbnails'],'readwrite'),store=tx.objectStore('covers');
  const thumbs=tx.objectStore('thumbnails');thumbs.delete(id);if(alias)thumbs.delete(alias);
  if(alias)store.delete(alias);
  if(data)store.put(data,id);else store.delete(id);
  tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);
 });
}
// Thumbnails are disposable. A format or quota failure can always use the original artwork.
export async function readThumbnail(id,signature){
 const db=await openStore();
 return new Promise((resolve,reject)=>{
  const request=db.transaction('thumbnails').objectStore('thumbnails').get(id);
  request.onsuccess=()=>{
   const item=request.result;
   resolve(item?.signature===signature?(item.icon?{icon:item.url}:item.url):null);
  };
  request.onerror=()=>reject(request.error);
 });
}
export async function saveThumbnail(id,signature,image,valid){
 const db=await openStore();if(!valid())return;
 let url=image.src;
 const size=Math.max(image.naturalWidth,image.naturalHeight);
 if(size>256||url.length>48*1024){
  const scale=Math.min(1,256/size);
  const canvas=document.createElement('canvas');
  canvas.width=Math.max(1,Math.round(image.naturalWidth*scale));canvas.height=Math.max(1,Math.round(image.naturalHeight*scale));
  canvas.getContext('2d').drawImage(image,0,0,canvas.width,canvas.height);
  url=canvas.toDataURL('image/webp',.9);
 }
 const tx=db.transaction('thumbnails','readwrite'),store=tx.objectStore('thumbnails');
 store.put({signature,icon:image.classList.contains('gameIcon'),url,updated:Date.now()},id);
 const count=store.count();
 count.onsuccess=()=>{
  let extra=count.result-96;
  if(extra<=0)return;
  const oldest=store.index('updated').openKeyCursor();
  oldest.onsuccess=()=>{
   const cursor=oldest.result;if(!cursor)return;
   store.delete(cursor.primaryKey);
   if(--extra>0)cursor.continue();
  };
 };
}
export async function importCover(file){
 if(!file||file.size>12*1024*1024||!['image/png','image/jpeg','image/webp'].includes(file.type))throw Error('image');
 const bitmap=await createImageBitmap(file);
 try{
  const scale=Math.min(1,900/bitmap.width,1350/bitmap.height);
  const canvas=document.createElement('canvas');
  canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));
  canvas.getContext('2d').drawImage(bitmap,0,0,canvas.width,canvas.height);
  return canvas.toDataURL('image/webp',.94);
 }finally{bitmap.close()}
}
