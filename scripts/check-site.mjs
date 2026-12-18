import http from "node:http"; import fs from "node:fs"; import path from "node:path";
import puppeteer from "puppeteer-core";
const SITE = "D:/Projects/Implus Sheild/_site"; const OUTD = process.argv[2];
const types = {".html":"text/html; charset=utf-8",".css":"text/css",".png":"image/png"};
const srv = http.createServer((q,r)=>{let p=decodeURIComponent(new URL(q.url,"http://x").pathname); if(p.endsWith("/")) p+="index.html";
 const f=path.join(SITE,p); if(!fs.existsSync(f)){r.writeHead(404);r.end();return;} r.writeHead(200,{"Content-Type":types[path.extname(f)]||"application/octet-stream"}); fs.createReadStream(f).pipe(r);});
await new Promise(r=>srv.listen(0,"127.0.0.1",r)); const base=`http://127.0.0.1:${srv.address().port}`;
const b = await puppeteer.launch({executablePath:"C:/Program Files/Google/Chrome/Application/chrome.exe",headless:true});
const errs=[];
for (const [u,name,w,h] of [["/","home-desktop",1280,800],["/","home-mobile",390,844],["/privacy.html","privacy",1280,800],["/demo/","demo",1280,800]]) {
  const p = await b.newPage(); p.on("console",m=>m.type()==="error"&&errs.push(u+" "+m.text())); p.on("requestfailed",r=>errs.push("failed "+r.url()));
  p.on("response",r=>r.status()>=400&&errs.push(r.status()+" "+r.url()));
  await p.setViewport({width:w,height:h}); await p.goto(base+u,{waitUntil:"networkidle0"});
  await p.screenshot({path:`${OUTD}/${name}.png`, fullPage: name!=="demo"});
  const broken = await p.$$eval("img",ims=>ims.filter(i=>!i.complete||i.naturalWidth===0).map(i=>i.src)); if(broken.length) errs.push("broken img "+broken);
  const ov = await p.evaluate(()=>document.documentElement.scrollWidth>window.innerWidth); if(ov) errs.push(`${name}: horizontal overflow`);
}
const links = await (async()=>{const p=await b.newPage(); await p.goto(base+"/"); return p.$$eval("a",as=>as.map(a=>a.href));})();
console.log("links:", [...new Set(links)].join("\n  "));
console.log("errors:", errs.length? errs.join("\n"):"none");
await b.close(); srv.close();
