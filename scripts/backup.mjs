import {DatabaseSync} from 'node:sqlite';
import fs from 'node:fs';import path from 'node:path';
const data=path.resolve(process.env.DATA_DIR||'data'),dest=path.resolve('backups',new Date().toISOString().replace(/[:.]/g,'-'));
fs.mkdirSync(dest,{recursive:true,mode:0o700});
const db=new DatabaseSync(path.join(data,'newstyle.sqlite'));db.exec("VACUUM INTO '"+path.join(dest,'newstyle.sqlite').replaceAll("'","''")+"'");db.close();
fs.cpSync(path.join(data,'media'),path.join(dest,'media'),{recursive:true});console.log('Backup saved locally:',dest);
