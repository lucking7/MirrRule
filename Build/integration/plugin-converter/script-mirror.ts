/**
 * 脚本镜像模块
 * 下载外部 JavaScript 文件并保存到本地
 */

import fs from 'node:fs/promises';
import { Buffer } from 'node:buffer';
import { isNonHtmlText } from '../../lib/downloaded-text';
import { createHash } from 'node:crypto';
import path from 'node:path';
import picocolors from 'picocolors';
import { $$fetch, defaultRequestInit } from '../../utils/network/fetch-retry';
import { UA_SURGE_MAC } from '../../constants/user-agents';
import type { ScriptInfo, MirrorResult } from './types';
import { getErrorMessage } from '../../lib/misc';
import { buildClassifiedProxyUrlCandidates } from '../../utils/network/proxy';
import type { DownloadSource } from '../../utils/network/proxy';
import { updatePluginMetadata } from './provenance';
import { writeFileAtomic } from '../../lib/atomic-file';
import { SCRIPT_MIRROR_LOCATION } from './script-location';
import { isUnavailableFailure, isUnavailableStatus } from './upstream-failure';
import { LOON_PLUGINS_BASE, LOON_PLUGINS_LICENSE } from './github-plugins';

// CommonJS 中的 __dirname 直接可用

/**
 * 脚本输出目录
 */
const SCRIPT_OUTPUT_DIR = path.join(__dirname, '../../../public/Scripts');

/**
 * 最小文件大小（字节）
 */
const MIN_FILE_SIZE = 10;
const MIRROR_BASE_URL = `https://${SCRIPT_MIRROR_LOCATION}`;
const MIRROR_BASE = new URL(`${MIRROR_BASE_URL}/`);

export function validateScriptContent(content: Buffer): boolean {
  return content.length >= MIN_FILE_SIZE && isNonHtmlText(content);
}

interface FetchResponse {
  ok: boolean,
  status: number,
  statusText: string,
  arrayBuffer: () => Promise<ArrayBuffer>
}

type FetchFunction = (
  url: string,
  init?: Parameters<typeof $$fetch>[1]
) => Promise<FetchResponse>;

export interface MirrorOptions {
  outputDirectory?: string,
  fetchFn?: FetchFunction;
  metadataPath?: string
}

export interface ScriptMirrorResult extends MirrorResult {
  urlMap: Record<string, string>;
  degradedUrls: string[];
  provenance: Record<string, { source: DownloadSource; bytes: number; sha256: string }>
}

interface ScriptDownloadResult {
  status: 'mirrored' | 'unchanged' | 'failed-cached' | 'failed';
  provenance?: { source: DownloadSource; bytes: number; sha256: string },
  /** Set on failure: every candidate failed with a network error or HTTP 5xx. */
  unavailable?: boolean
}

/**
 * 确保输出目录存在
 */
async function ensureOutputDirectory(outputDirectory: string): Promise<void> {
  try {
    await fs.mkdir(outputDirectory, { recursive: true });
  } catch {
    // 忽略已存在的错误
  }
}

/**
 * 检查文件是否已存在
 *
 * @param filename - 文件名
 * @returns 是否存在
 */
async function fileExists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

/**
 * 下载单个脚本
 *
 * @param script - 脚本信息
 * @returns 是否成功
 */
function canonicalizeUrl(url: string): string {
  const canonical = new URL(url);
  canonical.hash = '';
  return canonical.toString();
}

export function getMirrorFilename(script: ScriptInfo): string {
  if (script.isMirrored) {
    const source = new URL(script.originalUrl);
    if (source.hostname === MIRROR_BASE.hostname && source.pathname.startsWith(MIRROR_BASE.pathname)) {
      const relativePath = path.posix.normalize(source.pathname.slice(MIRROR_BASE.pathname.length));
      if (relativePath && relativePath !== '.' && !relativePath.startsWith('../') && !path.posix.isAbsolute(relativePath)) {
        return relativePath;
      }
    }
  }

  const canonicalUrl = canonicalizeUrl(script.originalUrl);
  const hash = createHash('sha256').update(canonicalUrl).digest('hex').slice(0, 12);
  const basename = script.filename
    .replaceAll(/[^\w.-]/g, '-')
    .replaceAll(/-+/g, '-') || 'script.js';
  return `${hash}-${basename}`;
}

async function readExisting(filePath: string): Promise<Buffer | undefined> {
  try {
    return await fs.readFile(filePath);
  } catch {
    return undefined;
  }
}

async function downloadScript(
  script: ScriptInfo,
  outputDirectory: string,
  fetchFn: FetchFunction
): Promise<ScriptDownloadResult> {
  const filename = getMirrorFilename(script);
  const filePath = path.join(outputDirectory, filename);
  const existing = await readExisting(filePath);

  console.log(picocolors.gray(`[Mirror] ${filename}`));
  const source = new URL(script.originalUrl);
  console.log(picocolors.gray(`  From: ${source.hostname}${source.pathname}`));

  // Stays true only while every candidate fails with a network error or HTTP 5xx.
  let unavailable = true;
  for (const candidate of buildClassifiedProxyUrlCandidates(script.originalUrl, { preferDirect: true })) {
    let content: Buffer;
    try {
      const response = await fetchFn(candidate.url, {
        ...defaultRequestInit,
        headers: {
          'User-Agent': UA_SURGE_MAC,
          Accept: '*/*'
        }
      });

      if (!response.ok) {
        console.log(picocolors.red(`[Mirror] ✗ ${candidate.source} HTTP ${response.status}: ${response.statusText}`));
        unavailable &&= isUnavailableStatus(response.status);
        continue;
      }

      content = Buffer.from(await response.arrayBuffer());
    } catch (error) {
      const errorMsg = candidate.source === 'proxy' ? 'Proxy request failed' : getErrorMessage(error);
      console.log(picocolors.red(`[Mirror] ✗ ${candidate.source}: ${errorMsg}`));
      unavailable &&= isUnavailableFailure(error);
      continue;
    }

    // 验证文件大小
    if (content.byteLength < MIN_FILE_SIZE) {
      console.log(picocolors.yellow(`[Mirror] File too small: ${content.length} bytes`));
      unavailable = false;
      continue;
    }

    if (!validateScriptContent(content)) {
      console.log(picocolors.red(`[Mirror] ✗ ${candidate.source}: Invalid JavaScript response`));
      unavailable = false;
      continue;
    }

    if (script.originalUrl.startsWith(`${LOON_PLUGINS_BASE}/Scripts/`)) {
      let body = content.toString('utf8');
      if (script.originalUrl === `${LOON_PLUGINS_BASE}/Scripts/X/x-adblock.js`) {
        // Both converters send key="true"&key="false". X expects a Loon argument object.
        body = `(function ($argument) {\n${body}\n})(typeof $argument === 'string' && $argument.includes('=')
  ? Object.fromEntries($argument.replace(/"/g, '').split('&').map(pair => pair.split('=')))
  : typeof $argument === 'undefined' ? {} : $argument);`;
      }
      content = Buffer.from(`/* ${LOON_PLUGINS_LICENSE} */\n${body}`);
    }

    const digest = createHash('sha256').update(content).digest('hex');
    const provenance = { source: candidate.source, bytes: content.length, sha256: digest };
    console.log(picocolors.green(`[Mirror] ✓ asset=${filename} source=${candidate.source} bytes=${content.length} sha256=${digest}`));

    if (existing?.equals(content)) {
      console.log(picocolors.gray(`[Mirror] ○ Unchanged: ${filename}`));
      return { status: 'unchanged', provenance };
    }

    try {
      await writeFileAtomic(filePath, content);
    } catch (error) {
      console.log(picocolors.red(`[Mirror] ✗ ${filename}: ${getErrorMessage(error)}`));
      unavailable = false;
      continue;
    }

    return { status: 'mirrored', provenance };
  }
  return { status: existing && validateScriptContent(existing) ? 'failed-cached' : 'failed', unavailable };
}

/**
 * 批量镜像脚本
 *
 * @param scripts - 脚本信息数组
 * @param concurrency - 并发数
 * @returns 镜像结果
 */
export async function mirrorScripts(
  scripts: ScriptInfo[],
  concurrency = 5,
  options: MirrorOptions = {}
): Promise<ScriptMirrorResult> {
  const outputDirectory = options.outputDirectory ?? SCRIPT_OUTPUT_DIR;
  const fetchFn = options.fetchFn ?? $$fetch;
  await ensureOutputDirectory(outputDirectory);

  const result: ScriptMirrorResult = {
    total: scripts.length,
    mirrored: 0,
    skipped: 0,
    failed: 0,
    failedScripts: [],
    urlMap: {},
    degradedUrls: [],
    provenance: {}
  };

  console.log(picocolors.cyan(`\n[Mirror] Processing ${scripts.length} scripts...\n`));

  const toDownload = scripts;

  if (toDownload.length === 0) {
    console.log(picocolors.gray('[Mirror] No scripts to download\n'));
    return result;
  }

  console.log(picocolors.cyan(`[Mirror] Downloading ${toDownload.length} scripts...\n`));

  for (let i = 0; i < toDownload.length; i += concurrency) {
    const batch = toDownload.slice(i, i + concurrency);

    const batchResults = await Promise.all(
      batch.map(script => downloadScript(script, outputDirectory, fetchFn))
    );

    for (let j = 0; j < batch.length; j++) {
      const script = batch[j];
      const download = batchResults[j];
      const status = download.status;
      if (download.provenance) result.provenance[script.originalUrl] = download.provenance;
      if (status === 'mirrored') {
        result.mirrored++;
        result.urlMap[script.originalUrl] = script.isMirrored
          ? script.originalUrl
          : `${MIRROR_BASE_URL}/${getMirrorFilename(script)}`;
      } else if (status === 'unchanged') {
        result.skipped++;
        result.urlMap[script.originalUrl] = script.isMirrored
          ? script.originalUrl
          : `${MIRROR_BASE_URL}/${getMirrorFilename(script)}`;
      } else {
        result.failed++;
        result.failedScripts.push({
          url: script.originalUrl,
          error: 'Download failed',
          unavailable: download.unavailable === true
        });
        if (status === 'failed-cached' && await fileExists(
          path.join(outputDirectory, getMirrorFilename(script))
        )) {
          result.urlMap[script.originalUrl] = script.isMirrored
            ? script.originalUrl
            : `${MIRROR_BASE_URL}/${getMirrorFilename(script)}`;
          result.degradedUrls.push(script.originalUrl);
        }
      }
    }
  }

  const scriptDigests = Object.fromEntries(
    Object.entries(result.provenance).map(([url, provenance]) => [url, provenance.sha256])
  );
  if (Object.keys(scriptDigests).length > 0) {
    await updatePluginMetadata({ scripts: scriptDigests }, options.metadataPath);
  }

  return result;
}

/**
 * 打印镜像结果摘要
 */
export function printMirrorSummary(result: MirrorResult): void {
  console.log(picocolors.cyan('\n[Mirror] Summary:'));
  console.log(picocolors.gray(`  Total: ${result.total}`));
  console.log(picocolors.green(`  ✓ Mirrored: ${result.mirrored}`));
  console.log(picocolors.blue(`  ○ Skipped: ${result.skipped}`));
  console.log(picocolors.red(`  ✗ Failed: ${result.failed}`));

  if (result.failedScripts.length > 0) {
    console.log(picocolors.red('\n[Mirror] Failed scripts:'));
    for (const failed of result.failedScripts) {
      console.log(picocolors.red(`  - ${failed.url}`));
    }
  }
}
