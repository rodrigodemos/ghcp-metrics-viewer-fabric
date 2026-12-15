import { readFileSync, existsSync } from 'node:fs';
import { parse } from 'yaml';

const yml = parse(readFileSync('rayfin/rayfin.yml', 'utf8'));
for (const [name, type] of [['analytics', 'fabric-sqlanalytics'], ['controls', 'fabric-sqldatabase']]) {
  const entry = yml.connectors?.find((c) => c.name === name);
  if (!entry || entry.type !== type || entry.auth?.type !== 'delegated' ||
      JSON.stringify(entry.operations) !== '["read"]') {
    throw new Error(`${name} connector is unbound or unsafe. After separate approval, discover it with delegated auth and read-only operations.`);
  }
  const path = `rayfin/connectors/${name}/metadata.json`;
  if (!existsSync(path)) throw new Error(`Actual ${name} discovery metadata is absent; no source access has been proven.`);
}
console.log('Binding entries and discovery artifacts present. Compare discovered columns/types to packages/data/src contracts before deployment.');
console.log('This offline check is not a tenant connectivity or schema-validation result.');
