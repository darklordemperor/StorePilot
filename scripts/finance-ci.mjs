import {spawnSync} from 'node:child_process';
import {mkdirSync,writeFileSync} from 'node:fs';

const suites=['finance-audit','finance-scan'];
const evidence=[];
for(const suite of suites){
  const run=spawnSync(process.execPath,['--test','--test-concurrency=1','--test-reporter=tap',
    'scripts/'+suite+'.test.mjs'],{encoding:'utf8',timeout:120000,windowsHide:true});
  const count=name=>Number(new RegExp('^# '+name+' (\\d+)','m').exec(run.stdout??'')?.[1]??0);
  const tests=count('tests');
  const passed=count('pass');
  const ok=run.status===0 && tests>=(suite==='finance-scan'?4:9) && passed===tests && count('skipped')===0;
  evidence.push({suite,tests,passed,ok});
  if(!ok)process.exitCode=1;
}
mkdirSync('output/finance',{recursive:true});
const report=JSON.stringify({suites:evidence},null,2);
writeFileSync('output/finance/summary.json',report+'\n');
console.log(report);
