/** Canonical Pages browser regression, no real accounts or services. */
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.resolve(__dirname,'..');
const html=fs.readFileSync(path.join(root,'modern-preview/index.html'),'utf8');
assert.match(html,/class="sidebar-navigation"/);
assert.match(html,/src="\.\.\/test-v021\/gas-only\.js(?:\?[^"]*)?"/);
assert.match(html,/href="#analytics"/);
assert.doesNotMatch(html,/src="[^"]*(?:auth\.js|mqtt\.min\.js|gateway-control\.js)"/);
new vm.Script(fs.readFileSync(path.join(root,'test-v021/gas-only.js'),'utf8'));
const run=require('node:child_process').spawnSync(process.execPath,[path.join(__dirname,'gas-pages-integration.test.cjs')],{stdio:'inherit',timeout:120000});
assert.equal(run.status,0,'Canonical Pages browser regression');
