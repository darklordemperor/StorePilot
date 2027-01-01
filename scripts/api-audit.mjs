import {mkdirSync,readFileSync,readdirSync,writeFileSync} from 'node:fs';
import {inventory,readControllers} from '../nestbackend/scripts/api-inventory.mjs';

const doc=JSON.parse(readFileSync('nestbackend/openapi.json','utf8'));
const report=inventory(doc,readControllers('nestbackend/src'));
// Candidate error families for UI handling, not an exhaustive list of domain failures.
for (const row of report.rows) {
  const operation = doc.paths[row.path][row.method];
  row.errorStatuses = [429, 500];
  if (row.dto || row.parameters) row.errorStatuses.push(400, 422);
  if (operation.security?.length) row.errorStatuses.push(401, 403);
  if (row.method !== 'get') row.errorStatuses.push(409);
  row.errorStatuses.sort((a,b)=>a-b);
}
const files=readdirSync('nextjsfrontend/lib/api').filter(p=>p.endsWith('.ts') && p!=='client.ts');
report.counts.manualRequestTypes=files.reduce((n,p)=>n+(readFileSync('nextjsfrontend/lib/api/'+p,'utf8').match(/\brequest\s*</g)??[]).length,0);
mkdirSync('output/api',{recursive:true});
writeFileSync('output/api/inventory.json',JSON.stringify(report,null,2)+'\n');
console.log(report.counts,report.excluded);
for(const row of report.rows) {
  if(!row.error || (!row.media.length && !row.statuses.includes('204') &&
     !['StockMovementsController_update','StockMovementsController_remove'].includes(row.id))) {
    throw Error('Incomplete response contract '+row.id);
  }
}
