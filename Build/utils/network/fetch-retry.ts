import picocolors from 'picocolors';
import undici, {
  interceptors,
  Agent,
} from 'undici';

import type { Dispatcher, Response, RequestInit } from 'undici';
import { BetterSqlite3CacheStore } from 'undici-cache-store-better-sqlite3';

export type UndiciResponseData<T = unknown> = Dispatcher.ResponseData<T>;

import { inspect } from 'node:util';
import path from 'node:path';
import process from 'node:process';
import fs from 'node:fs';
import { CACHE_DIR } from '../../constants/dir';
import { shouldUseProxy } from './proxy';
import { UA_MIRRRULE, UA_SURGE_MAC } from '../../constants/user-agents';

fs.mkdirSync(CACHE_DIR, { recursive: true });

const NON_RETRYABLE_STATUS_CODES = new Set([401, 403, 404, 405]);

export const dispatcher = new Agent({ allowH2: true }).compose(
  interceptors.dns({
    dualStack: false,
    affinity: 4,
  }),
  interceptors.retry({
    maxRetries: 5,
    minTimeout: 500,
    maxTimeout: 10 * 1000,

    // TODO: this part of code is only for allow more errors to be retried by default
    // This should be removed once https://github.com/nodejs/undici/issues/3728 is implemented
    retry(err, { state, opts }, cb) {
      const errorCode = 'code' in err ? (err as NodeJS.ErrnoException).code : undefined;

      Object.defineProperty(err, '_url', {
        value: opts.method + ' ' + opts.origin?.toString() + opts.path,
      });

      if (
        errorCode === 'ERR_UNESCAPED_CHARACTERS' ||
        err.message === 'Request path contains unescaped characters' ||
        err.name === 'AbortError'
      ) {
        return cb(err);
      }

      const statusCode =
        'statusCode' in err && typeof err.statusCode === 'number' ? err.statusCode : null;

      if (statusCode != null && NON_RETRYABLE_STATUS_CODES.has(statusCode)) {
        return cb(err);
      }

      const {
        maxRetries = 5,
        minTimeout = 500,
        maxTimeout = 10 * 1000,
        timeoutFactor = 2,
        methods = ['GET', 'HEAD', 'OPTIONS', 'PUT', 'DELETE', 'TRACE'],
      } = opts.retryOptions || {};

      if (state.counter > maxRetries) {
        return cb(err);
      }

      if (Array.isArray(methods) && !methods.includes(opts.method)) {
        return cb(err);
      }

      const headers = 'headers' in err && typeof err.headers === 'object' ? err.headers : undefined;

      const retryAfterHeader = (headers as Record<string, string> | null | undefined)?.[
        'retry-after'
      ];
      const retryAfterMs = retryAfterHeader ? parseRetryAfterMs(retryAfterHeader) : -1;

      let retryTimeout: number;
      if (retryAfterMs > 0) {
        retryTimeout = Math.min(retryAfterMs, maxTimeout);
      } else {
        const exponentialFactor = timeoutFactor ** (state.counter - 1);
        const exponentialBackoff = minTimeout * exponentialFactor;
        retryTimeout = Math.min(exponentialBackoff, maxTimeout);
      }

      console.log('[fetch retry]', 'schedule retry', {
        statusCode,
        retryTimeout,
        errorCode,
        url: opts.origin,
      });
      // eslint-disable-next-line sukka/prefer-timer-id -- undici's RetryHandler checks `aborted` before acting on cb, so a pending timer after abort is a no-op
      setTimeout(() => cb(null), retryTimeout);
    },
  }),
  interceptors.redirect({
    maxRedirections: 5,
  }),
  interceptors.cache({
    store: new BetterSqlite3CacheStore({
      loose: true,
      location: path.join(CACHE_DIR, 'undici-better-sqlite3-cache-store.db'),
      maxEntrySize: 1024 * 1024 * 100,
    }),
    cacheByDefault: 600,
  })
);

function parseRetryAfterMs(retryAfter: string): number {
  const seconds = Number(retryAfter);
  return Number.isNaN(seconds) ? new Date(retryAfter).getTime() - Date.now() : seconds * 1e3;
}

export class ResponseError<T extends UndiciResponseData | Response> extends Error {
  readonly code: number;
  readonly statusCode: number;

  // eslint-disable-next-line sukka/unicorn/custom-error-definition -- builds its message from the response; callers pass (res, url, ...details)
  constructor(public readonly res: T, public readonly url: string, ...args: unknown[]) {
    const statusCode = 'statusCode' in res ? res.statusCode : res.status;
    super('HTTP ' + statusCode + ' ' + args.map(_ => inspect(_)).join(' '));

    this.name = 'ResponseError';
    this.res = res;
    this.code = statusCode;
    this.statusCode = statusCode;
  }
}

export const defaultRequestInit = {
  headers: {
    'User-Agent': UA_SURGE_MAC,
  },
};

export async function $$fetch(url: string, init: RequestInit = defaultRequestInit) {
  try {
    if (process.env.KELEE_INTERNAL_CHECK === 'true' && shouldUseProxy(url)) {
      const headers = new undici.Headers(init.headers);
      headers.set('User-Agent', UA_MIRRRULE);
      init = { ...init, headers };
    }
    const res = await undici.fetch(url, { ...init, dispatcher });
    if (res.status >= 400) {
      throw new ResponseError(res, url);
    }

    if ((res.status < 200 || res.status > 299) && res.status !== 304) {
      throw new ResponseError(res, url);
    }

    return res;
  } catch (err: unknown) {
    if (typeof err === 'object' && err !== null && 'name' in err) {
      if (err.name === 'AbortError' || ('digest' in err && err.digest === 'AbortError')) {
        console.log(picocolors.gray('[fetch abort]'), url);
      }
    } else {
      console.log(picocolors.gray('[fetch fail]'), url, err);
    }

    throw err;
  }
}

/** @deprecated -- undici.requests doesn't support gzip/br/deflate, and has difficulty w/ undidi cache */
export async function requestWithLog(url: string, opt?: Parameters<typeof undici.request>[1]) {
  try {
    const res = await undici.request(url, { ...opt, dispatcher });
    if (res.statusCode >= 400) {
      throw new ResponseError(res, url);
    }

    if ((res.statusCode < 200 || res.statusCode > 299) && res.statusCode !== 304) {
      throw new ResponseError(res, url);
    }

    return res;
  } catch (err: unknown) {
    if (typeof err === 'object' && err !== null && 'name' in err) {
      if (err.name === 'AbortError' || ('digest' in err && err.digest === 'AbortError')) {
        console.log(picocolors.gray('[fetch abort]'), url);
      }
    } else {
      console.log(picocolors.gray('[fetch fail]'), url, err);
    }

    throw err;
  }
}
