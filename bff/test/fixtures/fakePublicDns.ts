// Answers DNS for a test's made-up image servers with a public address, so the downloader's private-address guard
// (lib/safeFetch.ts assertNotPrivateHost) lets them through to the test's stand-in fetch.
//
// Why: the guard lets a name that does not resolve through, and on CI these names do not. A resolver that sinkholes
// unknown names (a Pi-hole or AdGuard answering `::` or 0.0.0.0, as on the server this suite also runs on) makes them
// "private", and every page is refused before the stand-in fetch is asked. Patching the builtin and syncing its ESM
// exports reaches `import { lookup } from 'node:dns/promises'` too.
import dns from 'node:dns/promises';
import { syncBuiltinESMExports } from 'node:module';

const PUBLIC = { address: '93.184.215.14', family: 4 };

export function fakePublicDns(names: RegExp): void {
  const real = dns.lookup;
  (dns as any).lookup = (host: string, opts?: any) => {
    if (!names.test(host)) return (real as any)(host, opts);
    return Promise.resolve(opts?.all ? [PUBLIC] : PUBLIC);
  };
  syncBuiltinESMExports();
}
