'use strict';

// Quick CLI check: node test/scan-test.js
const { scanAll } = require('../lib/scanner');

(async () => {
  const t0 = Date.now();
  const lib = await scanAll();
  console.log(`scan took ${Date.now() - t0}ms`);
  console.log('\nLAUNCHERS:');
  for (const l of lib.launchers) {
    console.log(`  ${l.id.padEnd(10)} detected=${String(l.detected).padEnd(5)} count=${String(l.count).padEnd(3)} path=${l.path || ''}${l.account ? ' account=' + l.account : ''}`);
  }
  console.log('\nACCOUNTS:', JSON.stringify(lib.accounts, null, 2));
  console.log('\nGAMES:');
  for (const g of lib.games) {
    console.log(`  [${g.launcher}] ${g.title} | id=${g.id} | size=${g.sizeBytes} | exe=${g.exe || '-'} | install=${g.installDir}`);
  }
  console.log(`\nTotal games: ${lib.games.length}`);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
