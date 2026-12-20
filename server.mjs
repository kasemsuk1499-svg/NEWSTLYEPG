import http from 'node:http';
import {DatabaseSync} from 'node:sqlite';
import {randomBytes,randomUUID,scryptSync,timingSafeEqual,createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const ROOT=path.dirname(fileURLToPath(import.meta.url));
const PUBLIC=path.join(ROOT,'public');
const DATA=path.resolve(process.env.DATA_DIR||path.join(ROOT,'data'));
const MEDIA=path.join(DATA,'media');
fs.mkdirSync(MEDIA,{recursive:true,mode:0o700});
const db=new DatabaseSync(path.join(DATA,'newstyle.sqlite'));
db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS admins (username TEXT PRIMARY KEY,salt TEXT NOT NULL,hash TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sessions (hash TEXT PRIMARY KEY,username TEXT NOT NULL,csrf TEXT NOT NULL,expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS products (id TEXT PRIMARY KEY,body TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS gallery (id TEXT PRIMARY KEY,body TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS media (name TEXT PRIMARY KEY,type TEXT NOT NULL,created TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS quotes (id TEXT PRIMARY KEY,created TEXT NOT NULL,body TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'new');
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY,value TEXT NOT NULL);`);
const hash=s=>createHash('sha256').update(s).digest('hex');
const passwordValue=v=>{if(typeof v!=='string'||!v.length||v.length>200)throw fail(400,'รหัสผ่านไม่ถูกต้อง');return v};
const pwd=(pass,salt)=>scryptSync(pass,salt,64).toString('hex');
if(!db.prepare('SELECT 1 FROM admins LIMIT 1').get()){
 const username=process.env.ADMIN_USER||'admin',password=process.env.ADMIN_PASSWORD||'';
 if(password.length<12 || password.length>200 || !/^[a-zA-Z0-9_.-]{3,40}$/.test(username)){console.error('First start requires ADMIN_USER and ADMIN_PASSWORD (12–200 characters).');process.exit(1)}
 const salt=randomBytes(24).toString('hex');db.prepare('INSERT INTO admins VALUES (?,?,?)').run(username,salt,pwd(password,salt));
}
if(!db.prepare("SELECT 1 FROM settings WHERE key='seeded'").get()){
 const seed=JSON.parse(fs.readFileSync(path.join(ROOT,'seed.json'),'utf8'));
 db.exec('BEGIN');
 try{for(const p of seed.products)db.prepare('INSERT INTO products VALUES (?,?)').run(p.id,JSON.stringify(p));for(const g of seed.gallery)db.prepare('INSERT INTO gallery VALUES (?,?)').run(randomUUID(),JSON.stringify(g));db.prepare("INSERT INTO settings VALUES ('seeded','1')").run();db.exec('COMMIT')}catch(e){db.exec('ROLLBACK');throw e}
}
const host=process.env.HOST||'127.0.0.1',port=Number(process.env.PORT||8080);
const secure=process.env.SECURE_COOKIE==='1';
const configuredOrigin=process.env.PUBLIC_ORIGIN||'';
if(!['127.0.0.1','::1','localhost'].includes(host)&&(!secure||!configuredOrigin.startsWith('https://'))){console.error('Non-loopback binding requires SECURE_COOKIE=1 and an HTTPS PUBLIC_ORIGIN');process.exit(1)}
const send=(res,status,value)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(value))};
const fail=(status,message)=>Object.assign(new Error(message),{status});
function text(v,name,max=200,required=true){if(typeof v!=='string'||(required&&!v.trim())||v.length>max)throw fail(400,'ข้อมูลไม่ถูกต้อง: '+name);return v.trim()}
function int(v,name,min,max){if(!Number.isInteger(v)||v<min||v>max)throw fail(400,'ข้อมูลไม่ถูกต้อง: '+name);return v}
function objects(table){return db.prepare('SELECT id,body FROM '+table+' ORDER BY rowid').all().map(x=>({...JSON.parse(x.body),id:x.id}))}
function validImage(v){v=text(v,'รูปภาพ',150);if(!/^(?:[a-zA-Z0-9_-]+\.(?:webp|png|jpg|jpeg|gif)|\/media\/[a-f0-9-]+\.(?:webp|png|jpg))$/.test(v))throw fail(400,'รูปภาพไม่ถูกต้อง');if(v.startsWith('/media/')){if(!db.prepare('SELECT 1 FROM media WHERE name=?').get(v.slice(7)))throw fail(400,'ไม่พบรูปภาพ')}else if(!fs.existsSync(path.join(PUBLIC,'assets',v)))throw fail(400,'ไม่พบรูปภาพ');return v}
function product(v,id){let p={id,name:text(v.name,'ชื่อสินค้า',100),badge:text(v.badge,'ป้ายกำกับ',100,false),min:int(v.min,'ขั้นต่ำ',1,1000000),image:validImage(v.image),description:text(v.description,'คำอธิบาย',500),details:[],colors:[],sizes:[],fabrics:[],work:[],more:''};
 if(!Array.isArray(v.details)||v.details.length>20)throw fail(400,'รายละเอียดไม่ถูกต้อง');p.details=v.details.map(x=>text(x,'รายละเอียด',400));for(const a of ['colors','sizes','fabrics','work']){if(!Array.isArray(v[a])||v[a].length>80)throw fail(400,'รูปภาพไม่ถูกต้อง');p[a]=v[a].map(validImage)}
 if(v.more){let u;try{u=new URL(v.more)}catch{throw fail(400,'ลิงก์ไม่ถูกต้อง')}if(u.protocol!=='https:'||u.username||u.password)throw fail(400,'ต้องเป็นลิงก์ HTTPS');p.more=text(v.more,'ลิงก์',500)}return p}
const getSession=req=>{const token=(req.headers.cookie||'').match(/(?:^|;\s*)pg_session=([a-f0-9]{64})(?:;|$)/)?.[1];if(!token)return null;return db.prepare('SELECT * FROM sessions WHERE hash=? AND expires>?').get(hash(token),Date.now())||null};
function authenticate(req,write=false){let s=getSession(req);if(!s)throw fail(401,'กรุณาเข้าสู่ระบบ');if(write&&req.headers['x-csrf-token']!==s.csrf)throw fail(403,'คำขอไม่ถูกต้อง');return s}
function origin(req){const supplied=req.headers.origin;if(supplied&&supplied!==(configuredOrigin||'http://'+req.headers.host))throw fail(403,'ไม่อนุญาตคำขอข้ามเว็บไซต์');if(req.headers['sec-fetch-site']==='cross-site')throw fail(403,'ไม่อนุญาตคำขอข้ามเว็บไซต์')}
const limits=new Map();function limit(req,key,max,ms){const k=key+':'+req.socket.remoteAddress;let now=Date.now(),v=limits.get(k);if(!v||v.until<=now)v={count:0,until:now+ms};v.count++;limits.set(k,v);if(limits.size>5000)for(const [k,v] of limits)if(v.until<=now)limits.delete(k);if(v.count>max)throw fail(429,'โปรดลองอีกครั้งภายหลัง')}
async function json(req,max=65536){if(!/^application\/json(?:;|$)/.test(req.headers['content-type']||''))throw fail(415,'ต้องเป็น JSON');let bytes=0,parts=[];for await(const x of req){bytes+=x.length;if(bytes>max)throw fail(413,'ไฟล์หรือข้อมูลมีขนาดใหญ่เกินกำหนด');parts.push(x)}try{let v=JSON.parse(Buffer.concat(parts));if(!v||typeof v!=='object'||Array.isArray(v))throw Error();return v}catch{throw fail(400,'JSON ไม่ถูกต้อง')}}
const cookie=(value,age)=>'pg_session='+value+'; Path=/; HttpOnly; SameSite=Strict; Max-Age='+age+(secure?'; Secure':'');
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.webp':'image/webp','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.gif':'image/gif'};
function serve(res,file){if(!fs.existsSync(file)||!fs.statSync(file).isFile())throw fail(404,'ไม่พบไฟล์');res.writeHead(200,{'Content-Type':types[path.extname(file)]||'application/octet-stream','Cache-Control':file.includes('/assets/')?'public, max-age=3600':'no-cache'});fs.createReadStream(file).pipe(res)}
const statuses=['new','contacted','quoted','closed'];
function validUpload(v){const raw=text(v.data,'ไฟล์',8_400_000);if(!/^[A-Za-z0-9+/]+={0,2}$/.test(raw))throw fail(400,'รูปภาพไม่ถูกต้อง');let b=Buffer.from(raw,'base64');if(b.length>6*1024*1024||b.length<16)throw fail(400,'ไฟล์ต้องมีขนาดไม่เกิน 6 MB');let ext=b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))?'png':b[0]===255&&b[1]===216&&b[2]===255?'jpg':b.toString('ascii',0,4)==='RIFF'&&b.toString('ascii',8,12)==='WEBP'?'webp':null;if(!ext)throw fail(400,'รองรับ JPG, PNG และ WebP เท่านั้น');return {b,ext}}
async function route(req,res){
 const u=new URL(req.url,'http://localhost'),p=u.pathname,m=req.method;
 res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('X-Frame-Options','DENY');res.setHeader('Referrer-Policy','strict-origin-when-cross-origin');res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
 if(p.startsWith('/api/')&&m!=='GET')origin(req);
 if(p==='/api/catalog'&&m==='GET')return send(res,200,{products:objects('products'),gallery:objects('gallery')});
 if(p==='/api/quotes'&&m==='POST'){limit(req,'quote',12,600000);const v=await json(req),item=db.prepare('SELECT body FROM products WHERE id=?').get(text(v.product,'สินค้า',80));if(!item)throw fail(400,'ไม่พบสินค้า');const prod=JSON.parse(item.body),q={product:prod.id,productName:prod.name,qty:int(v.qty,'จำนวน',prod.min,1000000),name:text(v.name,'ชื่อ',100),contact:text(v.contact||'','ช่องทางติดต่อ',150),date:text(v.date||'','วันที่',10,false),details:text(v.details||'','รายละเอียด',2000,false)};if(q.date&&!/^\d{4}-\d{2}-\d{2}$/.test(q.date))throw fail(400,'วันที่ไม่ถูกต้อง');const id=randomUUID();db.prepare('INSERT INTO quotes(id,created,body) VALUES (?,?,?)').run(id,new Date().toISOString(),JSON.stringify(q));return send(res,201,{id})}
 if(p==='/api/admin/login'&&m==='POST'){limit(req,'login',8,900000);const v=await json(req),user=text(v.username,'username',40),password=passwordValue(v.password);const a=db.prepare('SELECT * FROM admins WHERE username=?').get(user),computed=pwd(password,a?.salt||'fixed-invalid-user-salt');if(!a||!timingSafeEqual(Buffer.from(a.hash,'hex'),Buffer.from(computed,'hex')))throw fail(401,'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง');const token=randomBytes(32).toString('hex'),csrf=randomBytes(32).toString('hex');db.prepare('DELETE FROM sessions WHERE expires<=?').run(Date.now());db.prepare('INSERT INTO sessions VALUES (?,?,?,?)').run(hash(token),user,csrf,Date.now()+8*3600000);res.setHeader('Set-Cookie',cookie(token,28800));return send(res,200,{username:user,csrf})}
 if(p.startsWith('/api/admin/')){
  const s=authenticate(req,m!=='GET');
  if(p==='/api/admin/session'&&m==='GET')return send(res,200,{username:s.username,csrf:s.csrf});
  if(p==='/api/admin/logout'&&m==='POST'){db.prepare('DELETE FROM sessions WHERE hash=?').run(s.hash);res.setHeader('Set-Cookie',cookie('',0));return send(res,200,{ok:true})}
  if(p==='/api/admin/password'&&m==='POST'){const v=await json(req),old=passwordValue(v.old),next=passwordValue(v.next);if(next.length<12)throw fail(400,'รหัสผ่านใหม่ต้องมีอย่างน้อย 12 ตัวอักษร');const a=db.prepare('SELECT * FROM admins WHERE username=?').get(s.username);if(!timingSafeEqual(Buffer.from(a.hash,'hex'),Buffer.from(pwd(old,a.salt),'hex')))throw fail(403,'รหัสผ่านเดิมไม่ถูกต้อง');const salt=randomBytes(24).toString('hex');db.prepare('UPDATE admins SET salt=?,hash=? WHERE username=?').run(salt,pwd(next,salt),s.username);db.prepare('DELETE FROM sessions WHERE username=?').run(s.username);res.setHeader('Set-Cookie',cookie('',0));return send(res,200,{ok:true})}
  if(p==='/api/admin/products'&&m==='POST'){const v=await json(req),id=randomUUID(),item=product(v,id);db.prepare('INSERT INTO products VALUES (?,?)').run(id,JSON.stringify(item));return send(res,201,item)}
  let match=p.match(/^\/api\/admin\/products\/([a-zA-Z0-9-]+)$/);if(match){const id=match[1];if(!db.prepare('SELECT 1 FROM products WHERE id=?').get(id))throw fail(404,'ไม่พบสินค้า');if(m==='PUT'){const item=product(await json(req),id);db.prepare('UPDATE products SET body=? WHERE id=?').run(JSON.stringify(item),id);return send(res,200,item)}if(m==='DELETE'){db.prepare('DELETE FROM products WHERE id=?').run(id);return send(res,200,{ok:true})}}
  if(p==='/api/admin/gallery'&&m==='POST'){const v=await json(req),id=randomUUID(),g={group:int(v.group,'หมวดหมู่',0,4),src:validImage(v.src),label:text(v.label,'ชื่อภาพ',100)};db.prepare('INSERT INTO gallery VALUES (?,?)').run(id,JSON.stringify(g));return send(res,201,{...g,id})}
  match=p.match(/^\/api\/admin\/gallery\/([a-f0-9-]+)$/);if(match&&m==='DELETE'){db.prepare('DELETE FROM gallery WHERE id=?').run(match[1]);return send(res,200,{ok:true})}
  if(p==='/api/admin/media'&&m==='GET')return send(res,200,{assets:fs.readdirSync(path.join(PUBLIC,'assets')).filter(x=>/\.(webp|png|jpg|jpeg|gif)$/.test(x)),uploads:db.prepare('SELECT * FROM media ORDER BY created DESC').all().map(x=>({...x,src:'/media/'+x.name}))});
  if(p==='/api/admin/media'&&m==='POST'){const {b,ext}=validUpload(await json(req,8500000)),name=randomUUID()+'.'+ext;fs.writeFileSync(path.join(MEDIA,name),b,{flag:'wx',mode:0o600});db.prepare('INSERT INTO media(name,type) VALUES (?,?)').run(name,types['.'+ext]);return send(res,201,{src:'/media/'+name})}
  match=p.match(/^\/api\/admin\/media\/([a-f0-9-]+\.(?:png|jpg|webp))$/);if(match&&m==='DELETE'){let src='/media/'+match[1];if(objects('products').some(x=>[x.image,...x.colors,...x.sizes,...x.fabrics,...x.work].includes(src))||objects('gallery').some(x=>x.src===src))throw fail(409,'รูปนี้ยังถูกใช้งานอยู่');db.prepare('DELETE FROM media WHERE name=?').run(match[1]);fs.rmSync(path.join(MEDIA,match[1]),{force:true});return send(res,200,{ok:true})}
  if(p==='/api/admin/quotes'&&m==='GET')return send(res,200,db.prepare('SELECT * FROM quotes ORDER BY created DESC LIMIT 5000').all().map(x=>({...JSON.parse(x.body),id:x.id,created:x.created,status:x.status})));
  match=p.match(/^\/api\/admin\/quotes\/([a-f0-9-]+)$/);if(match&&m==='PUT'){let v=await json(req);if(!statuses.includes(v.status))throw fail(400,'สถานะไม่ถูกต้อง');if(!db.prepare('UPDATE quotes SET status=? WHERE id=?').run(v.status,match[1]).changes)throw fail(404,'ไม่พบรายการ');return send(res,200,{ok:true})}
  if(match&&m==='DELETE'){db.prepare('DELETE FROM quotes WHERE id=?').run(match[1]);return send(res,200,{ok:true})}
  throw fail(404,'ไม่พบ API');
 }
 if(m!=='GET'&&m!=='HEAD')throw fail(405,'ไม่รองรับวิธีนี้');
 if(p.startsWith('/media/')){let name=p.slice(7);if(!/^[a-f0-9-]+\.(png|jpg|webp)$/.test(name)||!db.prepare('SELECT 1 FROM media WHERE name=?').get(name))throw fail(404,'ไม่พบรูป');return serve(res,path.join(MEDIA,name))}
 if(p==='/admin'||p==='/admin/')return serve(res,path.join(PUBLIC,'admin.html'));
 if(p==='/'||p==='/index.html')return serve(res,path.join(PUBLIC,'index.html'));
 if(/^\/(?:assets\/[a-zA-Z0-9_.-]+|[a-zA-Z0-9_-]+\.(?:html|js|css))$/.test(p))return serve(res,path.join(PUBLIC,p.slice(1)));
 throw fail(404,'ไม่พบหน้า');
}
const server=http.createServer((req,res)=>route(req,res).catch(e=>{if(!res.headersSent)send(res,e.status||500,{error:e.status?e.message:'เกิดข้อผิดพลาด'});else res.end();if(!e.status)console.error(e.message)}));
server.requestTimeout=30000;server.headersTimeout=10000;server.listen(port,host,()=>console.log('NewStylePG listening at '+host+':'+server.address().port));
