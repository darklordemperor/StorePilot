import {mkdirSync,readFileSync,readdirSync,writeFileSync} from 'node:fs';
import {inventory,readControllers} from '../nestbackend/scripts/api-inventory.mjs';

const doc=JSON.parse(readFileSync('nestbackend/openapi.json','utf8'));
const report=inventory(doc,readControllers('nestbackend/src'));
const files=readdirSync('nextjsfrontend/lib/api').filter(p=>p.endsWith('.ts') && p!=='client.ts');
report.counts.manualRequestTypes=files.reduce((n,p)=>n+(readFileSync('nextjsfrontend/lib/api/'+p,'utf8').match(/\brequest\s*</g)??[]).length,0);
mkdirSync('output/api',{recursive:true});
writeFileSync('output/api/inventory.json',JSON.stringify(report,null,2)+'\n');
console.log(report.counts,report.excluded);
console.log('Body mismatches',report.rows.filter(r=>r.body!==r.dto).map(r=>r.id));
