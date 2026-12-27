import {spawn,execSync} from 'node:child_process'; import fs from 'node:fs';
const src=fs.readFileSync('src/content/card-render.js','utf8'); fs.mkdirSync('out',{recursive:true});
spawn('safaridriver',['-p','4455'],{stdio:'inherit'}); for(let i=0;i<60;i++){try{await fetch('http://localhost:4455/status');console.log('driver prêt',i);break}catch{await new Promise(r=>setTimeout(r,1000))}}
const rq=async(m,p,b)=>{const r=await fetch('http://localhost:4455'+p,{method:m,headers:{'content-type':'application/json'},body:b&&JSON.stringify(b)});return (await r.json()).value};
const K='keep-on-reciting-this-quran-for-by-the-5907',H='hadith-65966';
const jobs=[[K,''],[K,'?font=kufi&bg=night'],[H,'?lang=ur&labels=ur'],[H,''],...'scheherazade naskh lateef ruqaa tajawal vazirmatn mada marhey modern amiri-regular'.split(' ').map(f=>[K,`?font=${f}&lang=fr&labels=fr`])];
for(const [kind,caps] of [['mac',{browserName:'Safari'}],['ios',{browserName:'Safari',platformName:'iOS','safari:useSimulator':true}]]){
 let s;try{s=await rq('POST','/session',{capabilities:{alwaysMatch:caps}})}catch(e){s=String(e.cause||e)} if(!s?.sessionId){console.log(kind,JSON.stringify(s));continue}
 console.log(kind,s.capabilities.browserVersion,s.capabilities['safari:platformVersion']); const S='/session/'+s.sessionId; await rq('POST',S+'/timeouts',{script:25000,pageLoad:30000}); let n=0;
 for(const [slug,q] of jobs){const t=Date.now(); await rq('POST',S+'/url',{url:`https://hadithshare.com/render/card/${slug}${q}`});
  const r=await rq('POST',S+'/execute/async',{script:src+';const cb=arguments[arguments.length-1];globalThis.__hadithpostRenderCard().then(cb);',args:[]});
  console.log(kind,n,q,r?.ok,r?.error||r?.message||r?.dataUrl?.length,Date.now()-t+'ms'); if(r?.ok)fs.writeFileSync(`out/${kind}-${String(n).padStart(2,'0')}.png`,Buffer.from(r.dataUrl.split(',')[1],'base64'));n++}
 await rq('DELETE',S)}
process.exit(0)
