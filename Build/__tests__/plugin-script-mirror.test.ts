import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { describe, it } from 'node:test';
import { runInNewContext } from 'node:vm';

import { applyScriptMirrorMap } from '../integration/plugin-converter';
import { extractScriptUrls, validateScriptPreservation } from '../integration/plugin-converter/script-extractor';
import { mirrorScripts } from '../integration/plugin-converter/script-mirror';

const firstUrl = 'https://one.example/assets/main.js';
const secondUrl = 'https://two.example/main.js';
const ownedMirrorUrl = 'https://nrrule.pages.dev/Scripts/owned-main.js';

function script(url: string) {
  return { originalUrl: url, filename: 'main.js', isMirrored: false };
}

function statusError(statusCode: number) {
  return Object.assign(new Error(`HTTP ${statusCode}`), { statusCode });
}

function response(content: string, status = 200) {
  return Promise.resolve(new Response(content, { status }));
}

describe('plugin script mirroring', () => {
  it('passes Surge switches to X as Loon arguments without adapting unrelated scripts', async t => {
    const outputDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'mirrrule-x-'));
    t.after(() => fs.rmSync(outputDirectory, { recursive: true, force: true }));
    const url = 'https://raw.githubusercontent.com/devchristian1337/loon-plugins/refs/heads/main/Scripts/X/x-adblock.js';
    const other = url.replace('devchristian1337', 'other');
    const source = '$done(JSON.stringify($argument));';
    const { urlMap } = await mirrorScripts([script(url), script(other)], 2, {
      outputDirectory, metadataPath: path.join(outputDirectory, 'metadata.json'), fetchFn: () => response(source),
    });
    const read = (key: string) => fs.readFileSync(path.join(outputDirectory, path.basename(urlMap[key])), 'utf8');
    assert.equal(read(other), source);
    assert.match(read(url), /Copyright \(c\) 2025-2026 devchristian1337/);
    let args = '';
    runInNewContext(read(url), {
      $argument: 'remove_promoted="false"&remove_who_to_follow="true"',
      $done(value: string) { args = value; },
    });
    assert.deepEqual(JSON.parse(args), { remove_promoted: 'false', remove_who_to_follow: 'true' });
  });

  it('requires both legacy and Loon v2 source scripts to survive conversion', () => {
    const source = `#!name=sample\n[Script]\nhttp-response ^https://one script-path=${firstUrl}\nresponse if \u0024{url} == "https://two" then script("${secondUrl}") with requires_body=true\n# response then script("https://ignored.test/example.js")\n`;
    assert.match(validateScriptPreservation(source, '#!name=sample\n[MITM]\nhostname=one') ?? '', /dropped 2/);
    assert.match(validateScriptPreservation(source, `[Script]\nfirst=script-path=${firstUrl}`) ?? '', /dropped 1/);
    assert.equal(validateScriptPreservation(source, `[Script]\nfirst=script-path=${firstUrl}\nsecond=script-path=${secondUrl}`), undefined);
    assert.match(validateScriptPreservation(source, `# response.body.mock(...) [Loon v2: unsupported]\n[Script]\nfirst=script-path=${firstUrl}\nsecond=script-path=${secondUrl}`) ?? '', /Unsupported Loon v2/);
  });

  it('rejects metadata-only and empty converted modules', () => {
    const dnsMetadataOnly = [
      '#!name=DNS防泄露',
      '#!desc=防止 DNS 泄露',
      '#!author=KOP-XIAO',
      '#!homepage=https://github.com/KOP-XIAO/QuantumultX',
    ].join('\n');
    assert.match(validateScriptPreservation('#!name=DNS防泄露', dnsMetadataOnly) ?? '', /no active supported functional entries/);
    assert.match(validateScriptPreservation('#!name=empty', '#!name=empty\n[Script]\n# no converted entries\n; disabled') ?? '', /no active supported functional entries/);
  });

  it('accepts active entries in supported functional sections', () => {
    const entries = new Map([
      ['General', 'skip-proxy = 192.168.0.0/16'],
      ['Rule', 'DOMAIN,example.com,DIRECT'],
      ['URL Rewrite', '^https://example\\.com - reject'],
      ['Map Local', '^https://example\\.com data="" status-code=404'],
      ['Script', `example = type=http-response,pattern=^https://example\\.com,script-path=${firstUrl}`],
      ['Panel', 'example = script-name=example,update-interval=60'],
      ['MITM', 'hostname = example.com'],
      ['Body Rewrite', 'http-response ^https://example\\.com response-body-replace-regex foo bar'],
    ]);

    for (const [section, entry] of entries) {
      assert.equal(validateScriptPreservation('', `[${section}]\n${entry}`), undefined, section);
    }
    assert.equal(
      validateScriptPreservation('', '[Header Rewrite]\nhttp-request ^https://example\\.com header-replace X-Test value\n[Rule]\nDOMAIN,example.com,DIRECT'),
      undefined
    );
  });

  it('accepts Header Rewrite as the only active section', () => {
    const converted = '[Header Rewrite]\nhttp-request ^https://example\\.com header-replace X-Test value';
    assert.equal(validateScriptPreservation('', converted), undefined);
  });
  it('rejects HTTP 200 challenge pages and preserves only a degraded warm mirror', async () => {
    const outputDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'mirrrule-scripts-'));
    try {
      const options = { outputDirectory, metadataPath: path.join(outputDirectory, 'metadata.json') };
      const ready = await mirrorScripts([script(firstUrl)], 1, {
        ...options, fetchFn: () => response('console.log("<body> valid script");'),
      });
      const blocked = await mirrorScripts([script(firstUrl), script(secondUrl)], 1, {
        ...options, fetchFn: () => response('<!doctype html><title>Just a moment</title>'),
      });
      assert.equal(blocked.failed, 2);
      assert.deepEqual(blocked.degradedUrls, [firstUrl]);
      assert.equal(blocked.urlMap[firstUrl], ready.urlMap[firstUrl]);
      assert.equal(blocked.urlMap[secondUrl], undefined);
      assert.equal(fs.readFileSync(path.join(outputDirectory, path.basename(ready.urlMap[firstUrl])), 'utf8'), 'console.log("<body> valid script");');
    } finally {
      fs.rmSync(outputDirectory, { recursive: true, force: true });
    }
  });
  it('extracts source metadata without predicting a mirror URL', () => {
    assert.deepEqual(extractScriptUrls(`script-path=${firstUrl}`), [{
      originalUrl: firstUrl,
      filename: 'main.js',
      isMirrored: false,
    }]);
  });

  it('extracts scripts whose URL has no .js extension and mirrors them under a .js name', () => {
    const url = 'https://example.test/api/script?name=main';
    const content = `[Script]\nrun=type=http-response, pattern=^https://a, script-path=${url}, requires-body=true`;
    assert.deepEqual(extractScriptUrls(content), [{ originalUrl: url, filename: 'script.js', isMirrored: false }]);
    const mirrored = 'https://nrrule.pages.dev/Scripts/abc-script.js';
    assert.equal(
      applyScriptMirrorMap(content, extractScriptUrls(content), { [url]: mirrored }),
      `[Script]\nrun=type=http-response, pattern=^https://a, script-path=${mirrored}, requires-body=true`,
    );
  });

  it('recognizes only exact HTTPS owned mirror URLs', () => {
    const [owned] = extractScriptUrls('script-path=https://nrrule.pages.dev/Scripts/main.js');
    assert.equal(owned.isMirrored, true);

    const externalUrls = [
      'http://nrrule.pages.dev/Scripts/main.js',
      'https://nrrule.pages.dev.evil.test/Scripts/main.js',
      'https://example.test/main.js?next=https://nrrule.pages.dev/Scripts/main.js',
      'https://nrrule.pages.dev/Other/main.js?path=/Scripts/main.js',
    ];
    for (const url of externalUrls) {
      const [external] = extractScriptUrls(`script-path=${url}`);
      assert.equal(external.isMirrored, false, url);
    }
  });

  it('downloads and validates an owned mirror into the referenced Scripts path', async () => {
    const outputDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'mirrrule-scripts-'));
    const calls: string[] = [];

    try {
      const result = await mirrorScripts([{
        originalUrl: ownedMirrorUrl,
        filename: 'owned-main.js',
        isMirrored: true,
      }], 1, {
        outputDirectory,
        metadataPath: path.join(outputDirectory, 'metadata.json'),
        fetchFn(url) {
          calls.push(url);
          return response('console.log("owned mirror");');
        },
      });

      assert.deepEqual(calls, [ownedMirrorUrl]);
      assert.equal(result.mirrored, 1);
      assert.equal(result.urlMap[ownedMirrorUrl], ownedMirrorUrl);
      assert.equal(
        fs.readFileSync(path.join(outputDirectory, 'owned-main.js'), 'utf8'),
        'console.log("owned mirror");'
      );
    } finally {
      fs.rmSync(outputDirectory, { recursive: true, force: true });
    }
  });

  it('fails an unavailable owned mirror and marks a valid cached file degraded', async () => {
    const outputDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'mirrrule-scripts-'));
    const options = {
      outputDirectory,
      metadataPath: path.join(outputDirectory, 'metadata.json'),
      fetchFn: () => response('unavailable', 503),
    };
    const ownedScript = {
      originalUrl: ownedMirrorUrl,
      filename: 'owned-main.js',
      isMirrored: true,
    };

    try {
      const missing = await mirrorScripts([ownedScript], 1, options);
      assert.equal(missing.failed, 1);
      assert.equal(missing.urlMap[ownedMirrorUrl], undefined);

      fs.writeFileSync(path.join(outputDirectory, 'owned-main.js'), 'console.log("cached mirror");');
      const cached = await mirrorScripts([ownedScript], 1, options);
      assert.equal(cached.failed, 1);
      assert.equal(cached.urlMap[ownedMirrorUrl], ownedMirrorUrl);
      assert.deepEqual(cached.degradedUrls, [ownedMirrorUrl]);
    } finally {
      fs.rmSync(outputDirectory, { recursive: true, force: true });
    }
  });

  it('rejects an HTML response for an owned mirror without publishing it', async () => {
    const outputDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'mirrrule-scripts-'));

    try {
      const result = await mirrorScripts([{
        originalUrl: ownedMirrorUrl,
        filename: 'owned-main.js',
        isMirrored: true,
      }], 1, {
        outputDirectory,
        metadataPath: path.join(outputDirectory, 'metadata.json'),
        fetchFn: () => response('<!doctype html><title>Just a moment</title>'),
      });

      assert.equal(result.failed, 1);
      assert.equal(result.urlMap[ownedMirrorUrl], undefined);
      assert.equal(fs.existsSync(path.join(outputDirectory, 'owned-main.js')), false);
    } finally {
      fs.rmSync(outputDirectory, { recursive: true, force: true });
    }
  });

  it('uses stable collision-free names for equal basenames', async () => {
    const outputDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'mirrrule-scripts-'));

    try {
      const fetchFn = () => response('console.log("valid script");');
      const first = await mirrorScripts([script(firstUrl), script(secondUrl)], 2, {
        outputDirectory,
        fetchFn,
        metadataPath: path.join(outputDirectory, 'metadata.json'),
      });
      const second = await mirrorScripts([script(firstUrl), script(secondUrl)], 2, {
        outputDirectory,
        fetchFn,
        metadataPath: path.join(outputDirectory, 'metadata.json'),
      });

      assert.notEqual(first.urlMap[firstUrl], first.urlMap[secondUrl]);
      assert.deepEqual(second.urlMap, first.urlMap);
      assert.match(first.urlMap[firstUrl], /\/Scripts\/[\da-f]{12}-main\.js$/);
      assert.equal(second.mirrored, 0);
      assert.equal(second.skipped, 2);
    } finally {
      fs.rmSync(outputDirectory, { recursive: true, force: true });
    }
  });

  it('refreshes changed bytes and preserves a warm cache after refresh failure', async () => {
    const outputDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'mirrrule-scripts-'));

    try {
      const initial = await mirrorScripts([script(firstUrl)], 1, {
        outputDirectory,
        fetchFn: () => response('console.log("version one");'),
        metadataPath: path.join(outputDirectory, 'metadata.json'),
      });
      const filename = path.basename(new URL(initial.urlMap[firstUrl]).pathname);
      const outputPath = path.join(outputDirectory, filename);

      const refreshed = await mirrorScripts([script(firstUrl)], 1, {
        outputDirectory,
        fetchFn: () => response('console.log("version two");'),
        metadataPath: path.join(outputDirectory, 'metadata.json'),
      });
      assert.equal(refreshed.mirrored, 1);
      assert.equal(fs.readFileSync(outputPath, 'utf8'), 'console.log("version two");');

      const failed = await mirrorScripts([script(firstUrl)], 1, {
        outputDirectory,
        fetchFn: () => response('bad', 500),
        metadataPath: path.join(outputDirectory, 'metadata.json'),
      });
      assert.equal(failed.failed, 1);
      assert.equal(failed.urlMap[firstUrl], initial.urlMap[firstUrl]);
      assert.deepEqual(failed.degradedUrls, [firstUrl]);
      assert.equal(fs.readFileSync(outputPath, 'utf8'), 'console.log("version two");');
    } finally {
      fs.rmSync(outputDirectory, { recursive: true, force: true });
    }
  });

  it('uses direct first, then records a structurally classified proxy fallback', async () => {
    const outputDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'mirrrule-scripts-'));
    const proxyEligibleUrl = 'https://kelee.one/assets/main.js';
    const previousProxy = process.env.PROXY_BASE;
    process.env.PROXY_BASE = 'https://secret-proxy.example/?url=';
    const calls: string[] = [];

    try {
      const result = await mirrorScripts([script(proxyEligibleUrl)], 1, {
        outputDirectory,
        metadataPath: path.join(outputDirectory, 'metadata.json'),
        fetchFn(url) {
          calls.push(url);
          return calls.length === 1
            ? response('unavailable', 503)
            : response('console.log("proxy fallback");');
        },
      });

      assert.deepEqual(calls, [proxyEligibleUrl, `${process.env.PROXY_BASE}${proxyEligibleUrl}`]);
      assert.equal(result.provenance[proxyEligibleUrl].source, 'proxy');
      assert.equal(result.provenance[proxyEligibleUrl].bytes, 30);
      assert.match(result.provenance[proxyEligibleUrl].sha256, /^[\da-f]{64}$/);
    } finally {
      if (previousProxy === undefined) delete process.env.PROXY_BASE;
      else process.env.PROXY_BASE = previousProxy;
      fs.rmSync(outputDirectory, { recursive: true, force: true });
    }
  });

  it('rewrites available warm-cache mirrors and leaves unavailable URLs external', () => {
    const content = `[Script]\nfirst = script-path=${firstUrl}\nsecond = script-path=${secondUrl}`;
    const scripts = extractScriptUrls(content);
    const mirrorUrl = 'https://nrrule.pages.dev/Scripts/abc123def456-main.js';

    const updated = applyScriptMirrorMap(content, scripts, { [firstUrl]: mirrorUrl });

    assert.match(updated, new RegExp(mirrorUrl));
    assert.match(updated, new RegExp(secondUrl.replaceAll('.', String.raw`\.`)));
  });

  it('replaces each script-path URL as a whole token, so a prefix URL does not corrupt a longer one', () => {
    const base = 'https://one.example/a.js';
    const versioned = `${base}?v=2`;
    const content = `[Script]\nfirst = type=http-response, script-path=${base}, requires-body=1\nsecond = type=http-response, script-path=${versioned}\nthird = type=generic,script-path=${base}`;
    const scripts = extractScriptUrls(content);
    assert.deepEqual(scripts.map(item => item.originalUrl), [base, versioned]);

    const onlyBase = applyScriptMirrorMap(content, scripts, { [base]: 'https://nrrule.pages.dev/Scripts/base.js' });
    assert.equal(onlyBase, `[Script]\nfirst = type=http-response, script-path=https://nrrule.pages.dev/Scripts/base.js, requires-body=1\nsecond = type=http-response, script-path=${versioned}\nthird = type=generic,script-path=https://nrrule.pages.dev/Scripts/base.js`);

    const both = applyScriptMirrorMap(content, scripts, {
      [base]: 'https://nrrule.pages.dev/Scripts/base.js',
      [versioned]: 'https://nrrule.pages.dev/Scripts/versioned.js',
    });
    assert.match(both, /^second = type=http-response, script-path=https:\/\/nrrule\.pages\.dev\/Scripts\/versioned\.js$/m);
  });

  it('marks a failed script unavailable only when every candidate failed with a network error or HTTP 5xx', async () => {
    for (const [name, fetchFn, unavailable] of [
      ['5xx response', () => response('unavailable', 503), true],
      ['thrown 5xx', () => Promise.reject(statusError(502)), true],
      ['network error', () => Promise.reject(new TypeError('fetch failed')), true],
      ['404 response', () => response('missing', 404), false],
      ['thrown 404', () => Promise.reject(statusError(404)), false],
      ['HTML challenge', () => response('<!doctype html><title>Just a moment</title>'), false],
    ] as const) {
      const outputDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'mirrrule-scripts-'));
      try {
        const result = await mirrorScripts([script(firstUrl)], 1, {
          outputDirectory,
          metadataPath: path.join(outputDirectory, 'metadata.json'),
          fetchFn,
        });
        assert.deepEqual(result.failedScripts, [{ url: firstUrl, error: 'Download failed', unavailable }], name);
      } finally {
        fs.rmSync(outputDirectory, { recursive: true, force: true });
      }
    }
  });
});
