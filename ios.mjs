import {spawn,execSync} from 'node:child_process'; import fs from 'node:fs';
const src=fs.readFileSync('src/content/card-render.js','utf8'); fs.mkdirSync('out',{recursive:true});
spawn('safaridriver',['-p','4455'],{stdio:'inherit'}); for(let i=0;i<60;i++){try{await fetch('http://localhost:4455/status');console.log('driver prêt',i);break}catch{await new Promise(r=>setTimeout(r,1000))}}
const rq=async(m,p,b)=>{const r=await fetch('http://localhost:4455'+p,{method:m,headers:{'content-type':'application/json'},body:b&&JSON.stringify(b)});return (await r.json()).value};
const K='keep-on-reciting-this-quran-for-by-the-5907',H='hadith-65966';
const jobs=[[K,''],[K,'?font=kufi&bg=night'],[H,'?lang=ur&labels=ur'],[H,''],...'scheherazade naskh lateef ruqaa tajawal vazirmatn mada marhey modern amiri-regular'.split(' ').map(f=>[K,`?font=${f}&lang=fr&labels=fr`])];
for(const [kind,caps] of [['mac',{browserName:'Safari'}],['ios',{browserName:'Safari',platformName:'iOS','safari:useSimulator':true}]]){
 let s;for(let k=0;k<(kind==='ios'?4:1)&&!s?.sessionId;k++)try{s=await rq('POST','/session',{capabilities:{alwaysMatch:caps}})}catch(e){s=String(e.cause||e)} if(!s?.sessionId){console.log(kind,JSON.stringify(s));continue}
 console.log(kind,s.capabilities.browserVersion,s.capabilities['safari:platformVersion']); const S='/session/'+s.sessionId; await rq('POST',S+'/timeouts',{script:25000,pageLoad:30000}); let n=0;
 const dbg=async()=>{const r=await rq('POST',S+'/execute/async',{script:`const cb=arguments[arguments.length-1];(async()=>{const o={};
  const T=async(k,src,opt)=>{try{const c=document.createElement('canvas');c.width=c.height=1080;const x=c.getContext('2d',opt);if(src){const i=new Image();await new Promise((a,b)=>{i.onload=a;i.onerror=()=>b(new Error('load'));i.src=src});x.drawImage(i,0,0,1080,1080)}else x.fillRect(0,0,500,500);const u=c.toDataURL('image/png');o[k]=u.length+' '+u.slice(0,15);const b=await new Promise(r=>c.toBlob(r));o[k+'_blob']=b&&b.size;let px;try{px=x.getImageData(540,540,1,1).data.join()}catch(e){px=e.message}o[k+'_px']=px}catch(e){o[k]='ERR '+e.message}};
  const svg=(b)=>'data:image/svg+xml;charset=utf-8,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1080">'+b+'</svg>');
  const rect=svg('<rect width="1080" height="1080" fill="red"/>'),fo=svg('<foreignObject width="1080" height="1080"><div xmlns="http://www.w3.org/1999/xhtml" style="background:red;width:1080px;height:1080px">a</div></foreignObject>');
  for(const [k,opt] of [['gpu',undefined],['cpu',{willReadFrequently:true}]]){await T(k+'_plein',null,opt);await T(k+'_svg',rect,opt);await T(k+'_fo',fo,opt)} return o})().then(cb,e=>cb(String(e)))`,args:[]});console.log(kind,'dbg',JSON.stringify(r))};
 for(const [slug,q] of jobs){const t=Date.now(); await rq('POST',S+'/url',{url:`https://hadithshare.com/render/card/${slug}${q}`});
  if(n===0)await dbg(); if(n<4){const v=await rq('GET',S+'/screenshot');if(typeof v==='string')fs.writeFileSync(`out/${kind}-page-${n}.png`,Buffer.from(v,'base64'))}
  const r=await rq('POST',S+'/execute/async',{script:src+';const cb=arguments[arguments.length-1];globalThis.__hadithpostRenderCard().then(cb);',args:[]});
  console.log(kind,n,q,r?.ok,r?.error||r?.message||r?.dataUrl?.length,Date.now()-t+'ms'); if(r?.ok)fs.writeFileSync(`out/${kind}-${String(n).padStart(2,'0')}.png`,Buffer.from(r.dataUrl.split(',')[1],'base64'));n++}
 await rq('DELETE',S)}
process.exit(0)
