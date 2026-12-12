import * as assert from 'assert';
import * as http from 'http';
import { resolveLatestTag, tagFromReleaseUrl } from '../../latest';

describe('tagFromReleaseUrl', () => {
  it('reads the tag from a release URL', () => {
    assert.strictEqual(
      tagFromReleaseUrl('https://github.com/trustabl/agent-reliability-analyzer/releases/tag/v0.1.19'), 'v0.1.19');
  });
  it('returns null for a non-release URL', () => {
    assert.strictEqual(tagFromReleaseUrl('https://github.com/trustabl/agent-reliability-analyzer/releases'), null);
  });
});

describe('resolveLatestTag', () => {
  async function serve(handler: http.RequestListener): Promise<{ base: string; close: () => void }> {
    const server = http.createServer(handler);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const port = (server.address() as { port: number }).port;
    return { base: `http://127.0.0.1:${port}`, close: () => server.close() };
  }

  it('reads the /releases/latest redirect', async () => {
    const s = await serve((req, res) => {
      assert.strictEqual(req.method, 'HEAD');
      res.writeHead(302, { Location: 'https://github.com/o/r/releases/tag/v1.2.3' }).end();
    });
    try {
      assert.strictEqual(await resolveLatestTag(s.base, s.base, 'o/r'), 'v1.2.3');
    } finally { s.close(); }
  });

  it('falls back to the REST API when there is no redirect', async () => {
    const s = await serve((req, res) => {
      if (req.url === '/repos/o/r/releases/latest') {
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ tag_name: 'v2.0.0' }));
      } else {
        res.writeHead(404).end();
      }
    });
    try {
      assert.strictEqual(await resolveLatestTag(s.base, s.base, 'o/r'), 'v2.0.0');
    } finally { s.close(); }
  });

  it('throws when neither source yields a tag', async () => {
    const s = await serve((_req, res) => { res.writeHead(500).end(); });
    try {
      await assert.rejects(resolveLatestTag(s.base, s.base, 'o/r'), /could not resolve the latest o\/r release/);
    } finally { s.close(); }
  });
});
