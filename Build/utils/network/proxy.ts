import process from 'node:process';

const PROXY_REQUIRED_DOMAINS = ['kelee.one'] as const;

type ProxyBase =
  | { kind: 'query-param'; url: URL }
  | { kind: 'prefix'; prefix: string };

function getProxyBaseFromEnv(): ProxyBase | undefined {
  const proxyBase = process.env.PROXY_BASE?.trim();
  if (!proxyBase) return undefined;
  const normalized = proxyBase.endsWith('?') || proxyBase.endsWith('/') || proxyBase.includes('?url=')
    ? proxyBase
    : proxyBase + '?url=';
  const parsed = new URL(normalized);
  if (parsed.hostname === '127.0.0.1' && parsed.searchParams.has('url')) {
    return { kind: 'query-param', url: parsed };
  }
  return { kind: 'prefix', prefix: normalized };
}

function buildProxiedUrl(proxyBase: ProxyBase, url: string): string {
  if (proxyBase.kind === 'query-param') {
    const parsed = new URL(proxyBase.url);
    parsed.searchParams.set('url', url);
    return parsed.href;
  }
  return proxyBase.prefix + url;
}

export function shouldUseProxy(url: string): boolean {
  try {
    const hostname = new URL(url).hostname.toLowerCase();
    return PROXY_REQUIRED_DOMAINS.some(
      domain => hostname === domain || hostname.endsWith('.' + domain)
    );
  } catch {
    return false;
  }
}

export function applyProxyIfNeeded(url: string): string {
  if (!shouldUseProxy(url)) {
    return url;
  }

  const proxyBase = getProxyBaseFromEnv();
  if (!proxyBase) {
    return url;
  }

  return buildProxiedUrl(proxyBase, url);
}

export function buildProxyUrlCandidates(
  url: string,
  options?: { forceProxy?: boolean; preferDirect?: boolean }
): string[] {
  const proxyBase = getProxyBaseFromEnv();

  if (!proxyBase) {
    return [url];
  }

  const needsProxy = options?.forceProxy || shouldUseProxy(url);

  if (!needsProxy) {
    return [url];
  }

  const proxied = buildProxiedUrl(proxyBase, url);
  if (options?.preferDirect) {
    return [url, proxied];
  }
  return [proxied, url];
}

export type DownloadSource = 'direct' | 'proxy';

export interface ProxyUrlCandidate {
  url: string;
  source: DownloadSource
}

export function buildClassifiedProxyUrlCandidates(
  url: string,
  options?: { forceProxy?: boolean; preferDirect?: boolean }
): ProxyUrlCandidate[] {
  return buildProxyUrlCandidates(url, options).map(candidate => ({
    url: candidate,
    source: candidate === url ? 'direct' : 'proxy',
  }));
}
