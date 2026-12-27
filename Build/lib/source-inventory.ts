import { GOOGLE_CLOUD_IP_RANGES_URL, isGoogleIpRangesUrl } from './primary-ip-sources';
import type { RuleGroup, SpecialRuleConfig } from './rule-source-types';
import { getBranchFileUrl } from '../integration/mirror-sync/sync-engine';
import type { MirrorGroup } from '../integration/mirror-sync/sync-engine';
import { redactUrl } from '../utils/network/url-redaction';

export type SourceRole = 'primary' | 'fallback' | 'special-source' | 'mirror-repository' | 'plugin';
type SourceRequestProfile = 'rule' | 'github-release' | 'github-raw';

export interface SourceInventoryEntry {
  id: string,
  url: string,
  role: SourceRole,
  requestProfile: SourceRequestProfile
}

function add(
  entries: SourceInventoryEntry[],
  role: SourceRole,
  requestProfile: SourceRequestProfile,
  url: string
): void {
  entries.push({ id: `${role}:${redactUrl(url)}`, role, requestProfile, url });
}

function isNetworkSource(source: string): boolean {
  return source.startsWith('https://') || source.startsWith('http://');
}

/** Enumerate configured network inputs without reading source files or performing I/O. */
export function createSourceInventory(
  ruleGroups: readonly RuleGroup[],
  specialRules: readonly SpecialRuleConfig[],
  mirrorGroups: readonly MirrorGroup[],
  githubPlugins: readonly string[] = []
): SourceInventoryEntry[] {
  const entries: SourceInventoryEntry[] = [];

  for (const url of githubPlugins) add(entries, 'plugin', 'github-raw', url);
  for (const group of ruleGroups) {
    for (const file of group.files) {
      if (file.frozen) continue;
      add(entries, 'primary', 'rule', file.url);
      for (const fallback of file.fallbackUrls ?? []) add(entries, 'fallback', 'rule', fallback);
    }
  }
  for (const rule of specialRules) {
    for (const source of rule.sourceFiles) {
      // Local files are build intermediates, not upstream network dependencies.
      if (!isNetworkSource(source)) continue;
      add(entries, 'special-source', 'rule', source);
      if (isGoogleIpRangesUrl(source)) {
        add(entries, 'special-source', 'rule', GOOGLE_CLOUD_IP_RANGES_URL);
      }
    }
  }
  for (const group of mirrorGroups) {
    for (const repository of group.repositories) {
      if (repository.branchFiles) {
        const { ref, paths } = repository.branchFiles;
        for (const filePath of paths) {
          add(entries, 'mirror-repository', 'github-raw', getBranchFileUrl(repository.repo, ref, filePath));
        }
        continue;
      }
      add(
        entries,
        'mirror-repository',
        'github-release',
        `https://api.github.com/repos/${repository.repo}/releases/latest`
      );
    }
  }

  return [...new Map(entries.map(entry => [entry.id, entry])).values()]
    .sort((a, b) => a.id.localeCompare(b.id));
}
