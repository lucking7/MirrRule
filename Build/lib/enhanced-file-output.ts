import process from 'node:process';
import path from 'node:path';
import fs from 'node:fs/promises';
import { createHash } from 'node:crypto';
import type { Hash } from 'node:crypto';
import type { Span } from '../trace';
import { HostnameSmolTrie } from '../utils/data-structures/trie';
import { nullthrow } from 'foxts/guard';
import { createRetrieKeywordFilter as createKeywordFilter } from 'foxts/retrie';
import type { BaseWriteStrategy, NormalizedProtocol, RuleConversionLosses, RuleDropSummary } from '../core/output/writing-strategy/base';
import { normalizeProtocol } from '../core/output/writing-strategy/base';
import type { RulePlatform } from '../core/output/rule-support-matrix';
import { normalizeRuleType } from '../core/output/rule-support-matrix';
import { SingboxSource } from '../core/output/writing-strategy/singbox';
import { writeFileAtomic } from './atomic-file';
import { compareAndWriteFile } from './create-file';
import { createWriter, normalizeTargets } from './platform-config';
import type { SupportedPlatform } from './platform-config';
import type { RuleProcessingOptions } from './rule-source-types';
import { classifyRuleLine, EXTENDED_MATCHING_RULE_TYPES, hasDomainMatcherSubRule, resolveRuleOutputTargets, RULE_OUTPUT_VARIANTS } from './rule-output-variants';
import type { RuleOutputTarget, RuleOutputVariant } from './rule-output-variants';
import { countEffectiveConditions, effectiveOutputFiles, sha256Hex, snapshotEffectiveOutput } from './output-audit';
import type { RuleOptimizationAudit, RuleOutputFileAudit, RulesetOutputAudit, RulesetStageCounts } from './output-audit';
import { cleanPolicy } from './policy-cleaner';
import { smartConvertRule, withBannerArray } from './misc';
import { RuleLineUtils } from '../utils/validation/validators';
import { merge as mergeCidr } from 'fast-cidr-tools';

/** One platform's optional merged writer and its variant writers. */
interface PlatformOutputs {
  platform: SupportedPlatform;
  merged: BaseWriteStrategy | null;
  variants: Record<RuleOutputVariant, BaseWriteStrategy>;
  routed: Record<RuleOutputVariant, number>;
  /** Conditions written to the merged writer; differs from the variant sum for source variants. */
  mergedRouted: number;
  /** Logical rules kept in non_ip instead of ip to preserve Surge extended matching. */
  reroutedFromIp: number;
}

/** `TYPE,value` key for excludedRules, or null for logical and malformed rules. */
function ruleExclusionKey(rule: string): string | null {
  const [rawType, rawValue] = rule.split(',', 2);
  const type = rawType.trim().toUpperCase();
  if (type === 'DOMAIN-REGEX' && rawValue) {
    return `${type},${rule.slice(rule.indexOf(',') + 1).trim()}`;
  }
  let value = rawValue?.trim().toLowerCase();
  if (!type || !value || type === 'AND' || type === 'OR' || type === 'NOT') return null;
  if (type === 'DOMAIN-SUFFIX' && value.startsWith('.')) value = value.slice(1);
  return `${type},${value}`;
}

interface StagedOutput {
  audit: RuleOutputFileAudit;
  filePath: string;
  lines: string[] | null;
  aliasSourcePath?: string;
}

/** Validate the ASCII labels produced by the trie before using them as bare domainset entries. */
const DOMAINSET_HOSTNAME = /^(?:\w(?:[\w-]{0,61}\w)?\.)*\w(?:[\w-]{0,61}\w)?$/;

/**
 * Normalizes rules, owns canonical state, and delegates platform output to writing strategies.
 */
export class EnhancedFileOutput {
  private readonly targets: SupportedPlatform[];
  private readonly platformOutputs: PlatformOutputs[];
  private readonly span: Span;

  private readonly domainTrie = new HostnameSmolTrie(null);
  private readonly wildcardTrie = new HostnameSmolTrie(null);
  private readonly domainKeywords = new Set<string>();
  private readonly domainRegexes = new Set<string>();
  private readonly domainset: { domains: Array<{ domain: string; suffix: boolean }>; malformed: number } = {
    domains: [],
    malformed: 0,
  };

  private readonly userAgent = new Set<string>();
  private readonly processName = new Set<string>();
  private readonly processPath = new Set<string>();
  private readonly urlRegex = new Set<string>();
  private readonly ipcidr = new Set<string>();
  private readonly ipcidrNoResolve = new Set<string>();
  private readonly ipasn = new Set<string>();
  private readonly ipasnNoResolve = new Set<string>();
  private readonly ipcidr6 = new Set<string>();
  private readonly ipcidr6NoResolve = new Set<string>();
  private readonly geoip = new Set<string>();
  private readonly groipNoResolve = new Set<string>();
  private readonly sourceIpOrCidr = new Set<string>();
  private readonly sourcePort = new Set<string>();
  private readonly destPort = new Set<string>();
  private readonly protocol = new Set<NormalizedProtocol>();
  private readonly otherRules: string[] = [];

  private title: string | null = null;
  private description: string[] | null = null;
  private readonly date: Date;
  private strategiesWritten = false;
  private extendedDomainMatching = false;
  /** Set on a source variant output: every condition goes to this variant and nothing is merged. */
  private pinnedVariant: RuleOutputVariant | null = null;
  /** Source variant outputs that replace type-based classification of the merged conditions. */
  private readonly variantSources = new Map<RuleOutputVariant, EnhancedFileOutput>();

  private readonly stats = {
    inputDomains: 0,
    inputCIDRs: 0,
    inputOthers: 0,
  };

  private readonly stageCounts: Omit<RulesetStageCounts, 'canonicalCount'> = {
    inputLines: 0,
    filtered: { emptyLines: 0, commentsOrMarkers: 0, excludedRuleType: 0, excludedRule: 0, sourcePolicy: 0, invalid: 0 },
  };

  private readonly rawInputHash: Hash = createHash('sha256');
  private publicationAudit: RulesetOutputAudit | null = null;
  private readonly optimizations = new Map<RuleOptimizationAudit['reason'], RuleOptimizationAudit>();

  private readonly config: {
    keepComments: boolean;
    keepEmptyLines: boolean;
    keepInlineComments: boolean;
    formatConversion: boolean;
    applyNoResolve: boolean;
    validate: boolean;
    sourcePolicies: readonly string[] | undefined;
    excludedRuleTypes: ReadonlySet<string>;
    excludedRules: ReadonlySet<string>;
  };

  constructor(
    span: Span,
    private readonly id: string,
    targets: SupportedPlatform[] = ['surge'],
    private readonly defaultPolicy: string | null = null,
    private readonly options?: RuleProcessingOptions,
    private readonly outputBaseDir = 'public',
    private readonly frozenDate?: Date
  ) {
    this.span = span.traceChild('RuleOutput#' + id);
    this.date = frozenDate ?? new Date();

    this.config = {
      keepComments: options?.keepComments ?? false,
      keepEmptyLines: options?.keepEmptyLines ?? false,
      keepInlineComments: options?.keepInlineComments ?? false,
      formatConversion: options?.formatConversion ?? true,
      applyNoResolve: options?.applyNoResolve ?? false,
      validate: options?.validate ?? false,
      sourcePolicies: options?.sourcePolicies?.map(policy => policy.trim().toLowerCase()),
      excludedRuleTypes: new Set(options?.excludedRuleTypes?.map(type => type.trim().toUpperCase())),
      excludedRules: new Set(options?.excludedRules?.map(rule => {
        const key = ruleExclusionKey(rule);
        if (key === null) throw new Error(`excludedRules entry must be TYPE,value: ${rule}`);
        return key;
      })),
    };

    this.targets = normalizeTargets(targets);
    this.platformOutputs = this.targets.map(platform => ({
      platform,
      merged: platform === 'surge' ? null : createWriter(platform),
      variants: {
        non_ip: createWriter(platform),
        ip: createWriter(platform),
      },
      routed: { non_ip: 0, ip: 0 },
      mergedRouted: 0,
      reroutedFromIp: 0,
    }));
  }

  /**
   * 智能添加规则 - 自动分发到 Trie/Set（自动去重+懒惰合并）
   */
  public addRawRule(rule: string): this {
    this.stageCounts.inputLines++;
    this.rawInputHash.update(rule).update('\n');
    let trimmed = RuleLineUtils.stripYamlListPrefix(rule.trim());

    if (!trimmed) {
      this.stageCounts.filtered.emptyLines++;
      if (this.config.keepEmptyLines) {
        this.otherRules.push('');
      }
      return this;
    }

    if (RuleLineUtils.shouldSkipLine(trimmed)) {
      this.stageCounts.filtered.commentsOrMarkers++;
      if (this.config.keepComments && RuleLineUtils.isComment(trimmed)) {
        this.otherRules.push(trimmed);
      }
      return this;
    }

    if (!this.config.keepInlineComments) {
      trimmed = RuleLineUtils.removeInlineComment(trimmed);
    }

    let normalizedRule = trimmed;
    if (this.config.formatConversion) {
      normalizedRule = smartConvertRule(trimmed);
    }

    if (this.hasExcludedRuleType(normalizedRule)) {
      this.stageCounts.filtered.excludedRuleType++;
      return this;
    }

    if (this.config.excludedRules.size > 0) {
      const key = ruleExclusionKey(normalizedRule);
      if (key !== null && this.config.excludedRules.has(key)) {
        this.stageCounts.filtered.excludedRule++;
        return this;
      }
    }

    const ruleType = this.detectRuleType(normalizedRule);
    if (this.config.sourcePolicies !== undefined) {
      const sourcePolicy = ruleType === 'domain-regex' ? undefined : normalizedRule.split(',').at(2)?.trim().toLowerCase();
      if (sourcePolicy === undefined || !this.config.sourcePolicies.includes(sourcePolicy)) {
        this.stageCounts.filtered.sourcePolicy++;
        return this;
      }
    }

    if (this.config.validate && !RuleLineUtils.isValidRule(normalizedRule)) {
      this.stageCounts.filtered.invalid++;
      return this;
    }

    if (ruleType === 'domain-regex') {
      // Mihomo classical providers treat the entire remainder as the pattern, including commas.
      const pattern = normalizedRule.slice(normalizedRule.indexOf(',') + 1).trim();
      if (pattern) this.domainRegexes.add(pattern);
      else this.stageCounts.filtered.invalid++;
      return this;
    }

    if (this.config.applyNoResolve) {
      normalizedRule = this.applyNoResolveParameter(normalizedRule);
    }

    const processedRule =
      this.defaultPolicy === null ? cleanPolicy(normalizedRule) : normalizedRule;

    // Surge applies this parameter to every domain rule in the external RULE-SET.
    if (ruleType.startsWith('domain') && processedRule.split(',').slice(2).some(
      parameter => parameter.trim().toLowerCase() === 'extended-matching'
    )) this.extendedDomainMatching = true;

    switch (ruleType) {
      case 'domain': {
        const domain = this.extractDomain(processedRule);

        if (domain && !RuleLineUtils.isSukkaWatermark(domain)) {
          this.domainTrie.add(domain, false);
          if (process.env.DEBUG) this.stats.inputDomains++;
        }
        break;
      }

      case 'domain-suffix': {
        const suffix = this.extractDomain(processedRule);

        if (suffix && !RuleLineUtils.isSukkaWatermark(suffix)) {
          this.domainTrie.add(suffix.startsWith('.') ? suffix.slice(1) : suffix, true);
          if (process.env.DEBUG) this.stats.inputDomains++;
        }
        break;
      }

      case 'domain-keyword': {
        const keyword = processedRule.split(',')[1]?.trim();
        if (keyword) {
          this.domainKeywords.add(keyword);
        }
        break;
      }

      case 'domain-wildcard': {
        const wildcard = this.extractDomain(processedRule);
        if (wildcard) {
          this.wildcardTrie.add(wildcard);
        }
        break;
      }

      case 'ip-cidr': {
        const cidr = processedRule.split(',')[1]?.trim();
        if (cidr) {
          const noResolve = processedRule.toLowerCase().includes('no-resolve');
          (noResolve ? this.ipcidrNoResolve : this.ipcidr).add(cidr);
          if (process.env.DEBUG) this.stats.inputCIDRs++;
        }
        break;
      }

      case 'ip-cidr6': {
        const cidr6 = processedRule.split(',')[1]?.trim();
        if (cidr6) {
          const noResolve = processedRule.toLowerCase().includes('no-resolve');
          (noResolve ? this.ipcidr6NoResolve : this.ipcidr6).add(cidr6);
          if (process.env.DEBUG) this.stats.inputCIDRs++;
        }
        break;
      }

      case 'ip-asn': {
        const asn = processedRule.split(',')[1]?.trim();
        if (asn) {
          const noResolve = processedRule.toLowerCase().includes('no-resolve');
          (noResolve ? this.ipasnNoResolve : this.ipasn).add(asn);
        }
        break;
      }

      case 'user-agent': {
        const ua = processedRule.split(',')[1]?.trim();
        if (ua) {
          this.userAgent.add(ua);
        }
        break;
      }

      case 'process-path': {
        const proc = processedRule.split(',')[1]?.trim();
        if (proc) this.processPath.add(proc);
        break;
      }

      case 'process-name': {
        const proc = processedRule.split(',')[1]?.trim();
        if (proc) {
          if (proc.includes('/') || proc.includes('\\')) {
            this.processPath.add(proc);
          } else {
            this.processName.add(proc);
          }
        }
        break;
      }

      case 'url-regex': {
        const regex = processedRule.split(',').slice(1).join(',');
        if (regex) {
          this.urlRegex.add(regex);
        }
        break;
      }

      case 'geoip': {
        const value = processedRule.split(',')[1]?.trim();
        if (value) {
          const noResolve = processedRule.toLowerCase().includes('no-resolve');
          (noResolve ? this.groipNoResolve : this.geoip).add(value);
        } else {
          this.otherRules.push(processedRule);
        }
        break;
      }

      case 'source-ip-cidr': {
        const value = processedRule.split(',')[1]?.trim();
        if (value) this.sourceIpOrCidr.add(value);
        else this.otherRules.push(processedRule);
        break;
      }

      case 'source-port': {
        const value = processedRule.split(',')[1]?.trim();
        if (value) this.sourcePort.add(value);
        else this.otherRules.push(processedRule);
        break;
      }

      case 'destination-port': {
        const value = processedRule.split(',')[1]?.trim();
        if (value) this.destPort.add(value);
        else this.otherRules.push(processedRule);
        break;
      }

      case 'protocol': {
        const value = processedRule.split(',')[1]?.trim();
        if (value) this.protocol.add(normalizeProtocol(value));
        else this.otherRules.push(processedRule);
        break;
      }

      default:
        this.otherRules.push(processedRule);
        if (process.env.DEBUG) this.stats.inputOthers++;
    }

    return this;
  }

  private hasExcludedRuleType(rule: string): boolean {
    if (this.config.excludedRuleTypes.size === 0) return false;
    const type = rule.split(',', 1)[0].trim().toUpperCase();
    if (this.config.excludedRuleTypes.has(type)) return true;
    if (type !== 'AND' && type !== 'OR' && type !== 'NOT') return false;

    // Drop the whole expression: removing a child could broaden AND or invert NOT.
    for (const child of rule.matchAll(/\(\s*([A-Z][A-Z0-9-]*)\s*,/gi)) {
      if (this.config.excludedRuleTypes.has(child[1].toUpperCase())) return true;
    }
    return false;
  }

  /**
   * 检测规则类型
   */
  // eslint-disable-next-line @typescript-eslint/class-methods-use-this -- helper for rule classification does not depend on instance state
  private detectRuleType(rule: string): string {
    const comma = rule.indexOf(',');
    if (comma === -1) return 'other';
    const type = normalizeRuleType(rule.slice(0, comma));
    switch (type) {
      case 'SRC-IP-CIDR': return 'source-ip-cidr';
      case 'SRC-PORT': return 'source-port';
      case 'DEST-PORT': return 'destination-port';
      default: return type?.toLowerCase() ?? 'other';
    }
  }

  /**
   * 提取域名部分
   */
  // eslint-disable-next-line @typescript-eslint/class-methods-use-this -- helper for extracting domain segment does not depend on instance state
  private extractDomain(rule: string): string {
    const parts = rule.split(',');
    return parts[1]?.trim() || '';
  }

  // eslint-disable-next-line @typescript-eslint/class-methods-use-this -- pure transformation helper does not depend on instance state
  private applyNoResolveParameter(rule: string): string {
    const trimmed = rule.trim();
    const upperRule = trimmed.toUpperCase();

    const isIpRule =
      upperRule.startsWith('IP-CIDR,') ||
      upperRule.startsWith('IP-CIDR6,') ||
      upperRule.startsWith('GEOIP,') ||
      upperRule.startsWith('IP-ASN,') ||
      upperRule.startsWith('SRC-IP-CIDR,');

    if (!isIpRule) {
      return rule;
    }

    if (upperRule.includes('NO-RESOLVE')) {
      return rule;
    }

    return `${trimmed},no-resolve`;
  }

  /**
   * 批量添加规则（支持多种格式）
   */
  public addRules(rules: string[]): this {
    rules.forEach(rule => this.addRawRule(rule));
    return this;
  }

  /**
   * Publish one upstream source as a whole variant instead of classifying the merged
   * conditions by type. The merged files still come from addRules; a variant without
   * a source stays absent.
   */
  public addVariantSource(variant: RuleOutputVariant, rules: string[]): this {
    let source = this.variantSources.get(variant);
    if (!source) {
      source = new EnhancedFileOutput(this.span, this.id, this.targets, this.defaultPolicy, this.options, this.outputBaseDir);
      source.pinnedVariant = variant;
      this.variantSources.set(variant, source);
    }
    source.addRules(rules);
    return this;
  }

  /**
   * 完成添加 - 输出统计信息（DEBUG 模式）
   */
  async done() {
    await Promise.resolve(this);

    if (process.env.DEBUG) {
      const outputDomains = this.countTrieNodes();
      const outputCIDRs =
        this.ipcidr.size +
        this.ipcidrNoResolve.size +
        this.ipcidr6.size +
        this.ipcidr6NoResolve.size;

      console.log(`[${this.id}] Stats: ${this.stats.inputDomains} domains, ${this.stats.inputCIDRs} CIDRs, ${this.stats.inputOthers} others -> ~${outputDomains} domains, ${outputCIDRs} CIDRs`);
    }

    return this;
  }

  /**
   * 估算 Trie 节点数（近似输出规则数）
   */
  private countTrieNodes(): number {
    let count = 0;
    try {
      this.domainTrie.dump(() => count++);
    } catch {
      // Trie 可能为空
    }
    return count;
  }

  /**
   * Return the canonical, platform-independent ruleset size after normalization,
   * trie/set deduplication, and IPv4 CIDR merging. Platform support filtering is
   * intentionally not reflected in this logical count.
   */
  public getOutputSummary(): { id: string; platforms: SupportedPlatform[]; ruleCount: number } {
    let wildcardCount = 0;
    this.wildcardTrie.dump(() => wildcardCount++);

    const mergeCount = (values: Set<string>) => (
      values.size ? mergeCidr(Array.from(values), true).length : 0
    );
    const otherRuleCount = new Set(
      this.otherRules.filter(rule => {
        const trimmed = rule.trim();
        return trimmed.length > 0 && !RuleLineUtils.isComment(trimmed);
      })
    ).size;

    return {
      id: this.id,
      platforms: [...this.targets],
      ruleCount:
        this.countTrieNodes() +
        wildcardCount +
        this.domainKeywords.size +
        this.domainRegexes.size +
        this.userAgent.size +
        this.processName.size +
        this.processPath.size +
        this.urlRegex.size +
        mergeCount(this.ipcidr) +
        mergeCount(this.ipcidrNoResolve) +
        this.ipcidr6.size +
        this.ipcidr6NoResolve.size +
        this.ipasn.size +
        this.ipasnNoResolve.size +
        this.geoip.size +
        this.groipNoResolve.size +
        this.sourceIpOrCidr.size +
        this.sourcePort.size +
        this.destPort.size +
        this.protocol.size +
        otherRuleCount,
    };
  }

  withTitle(title: string) {
    this.title = title;
    return this;
  }

  withDescription(description: string[] | readonly string[]) {
    this.description = description as string[];
    return this;
  }

  /** Write to the merged writer and to the one variant writer that owns this condition class. */
  private route(
    variant: RuleOutputVariant,
    count: number,
    write: (strategy: BaseWriteStrategy) => void
  ) {
    for (const outputs of this.platformOutputs) {
      if (this.pinnedVariant === null) {
        if (outputs.merged) {
          write(outputs.merged);
          outputs.mergedRouted += count;
        }
        if (this.variantSources.size > 0) continue;
      }
      const slot = this.pinnedVariant ?? variant;
      write(outputs.variants[slot]);
      outputs.routed[slot] += count;
    }
  }

  private writeToStrategies(includeSurgeMerged = false) {
    if (this.strategiesWritten) {
      throw new Error('Strategies already written');
    }

    this.strategiesWritten = true;
    if (includeSurgeMerged) {
      const surge = this.platformOutputs.find(outputs => outputs.platform === 'surge');
      if (surge) surge.merged = createWriter('surge');
    }

    // DOMAIN-KEYWORD covers matching DOMAIN, DOMAIN-SUFFIX, and DOMAIN-WILDCARD rules.
    const kwfilter = createKeywordFilter(Array.from(this.domainKeywords));
    const wildcardsBeforeCoverage = new Set<string>();
    this.wildcardTrie.dumpWithoutDot(wildcard => wildcardsBeforeCoverage.add(wildcard));

    for (const outputs of this.platformOutputs) {
      outputs.merged?.setExtendedDomainMatching(this.extendedDomainMatching);
      for (const variant of RULE_OUTPUT_VARIANTS) {
        outputs.variants[variant].setExtendedDomainMatching(this.extendedDomainMatching);
      }
    }

    this.domainTrie.dumpWithoutDot((domain, includeAllSubdomain) => {
      if (kwfilter(domain)) {
        this.recordOptimization('keyword-coverage', includeAllSubdomain ? 'DOMAIN-SUFFIX' : 'DOMAIN', domain);
        return;
      }

      if (RuleLineUtils.isSukkaWatermark(domain)) {
        return;
      }

      this.wildcardTrie.whitelist(domain, includeAllSubdomain);

      if (this.pinnedVariant !== 'ip') {
        if (domain.length <= 253 && DOMAINSET_HOSTNAME.test(domain)) {
          this.domainset.domains.push({ domain, suffix: includeAllSubdomain });
        } else {
          this.domainset.malformed++;
        }
      }

      this.route(
        'non_ip',
        1,
        includeAllSubdomain
          ? strategy => strategy.writeDomainSuffix(domain)
          : strategy => strategy.writeDomain(domain)
      );
    }, true);

    // Write the keywords that cover the filtered domain rules.
    if (this.domainKeywords.size) {
      this.route('non_ip', this.domainKeywords.size, strategy => strategy.writeDomainKeywords(this.domainKeywords));
    }
    if (this.protocol.size) {
      this.route('non_ip', this.protocol.size, strategy => strategy.writeProtocols(this.protocol));
    }

    this.wildcardTrie.dumpWithoutDot(wildcard => {
      wildcardsBeforeCoverage.delete(wildcard);
      if (kwfilter(wildcard)) {
        this.recordOptimization('keyword-coverage', 'DOMAIN-WILDCARD', wildcard);
        return;
      }

      this.route('non_ip', 1, strategy => strategy.writeDomainWildcard(wildcard));
    }, true);
    for (const wildcard of wildcardsBeforeCoverage) this.recordOptimization('domain-coverage', 'DOMAIN-WILDCARD', wildcard);

    const sourceIpOrCidr = Array.from(this.sourceIpOrCidr);

    if (this.userAgent.size) {
      this.route('non_ip', this.userAgent.size, strategy => strategy.writeUserAgents(this.userAgent));
    }
    if (this.processName.size) {
      this.route('non_ip', this.processName.size, strategy => strategy.writeProcessNames(this.processName));
    }
    if (this.processPath.size) {
      this.route('non_ip', this.processPath.size, strategy => strategy.writeProcessPaths(this.processPath));
    }
    // SRC-IP matches the client source address and never requires destination resolution.
    if (this.sourceIpOrCidr.size) {
      this.route('non_ip', sourceIpOrCidr.length, strategy => strategy.writeSourceIpCidrs(sourceIpOrCidr));
    }
    if (this.sourcePort.size) {
      this.route('non_ip', this.sourcePort.size, strategy => strategy.writeSourcePorts(this.sourcePort));
    }
    if (this.destPort.size) {
      this.route('non_ip', this.destPort.size, strategy => strategy.writeDestinationPorts(this.destPort));
    }
    if (this.otherRules.length) {
      // Logical expressions are classified whole; a destination-IP child sends the expression to ip.
      const otherRulesByVariant: Record<RuleOutputVariant, string[]> = { non_ip: [], ip: [] };
      // Surge applies the RULE-SET-wide extended matching to domain sub-rules as well. The
      // Surge non_ip file keeps that context through its flagged domain rules, while the ip
      // file has no top-level domain rule to carry it, so such logical rules stay in non_ip.
      const surgeOtherRulesByVariant: Record<RuleOutputVariant, string[]> = { non_ip: [], ip: [] };
      let surgeRerouted = 0;
      for (const rule of this.otherRules) {
        const classified = classifyRuleLine(rule);
        if (!classified) continue;
        const variant = this.pinnedVariant ?? classified;
        otherRulesByVariant[variant].push(rule);
        if (variant === 'ip' && this.pinnedVariant === null && this.extendedDomainMatching && hasDomainMatcherSubRule(rule)) {
          surgeOtherRulesByVariant.non_ip.push(rule);
          surgeRerouted++;
        } else {
          surgeOtherRulesByVariant[variant].push(rule);
        }
      }
      for (const outputs of this.platformOutputs) {
        const isSurge = outputs.platform === 'surge';
        if (isSurge && this.variantSources.size === 0) outputs.reroutedFromIp = surgeRerouted;
        const byVariant = isSurge ? surgeOtherRulesByVariant : otherRulesByVariant;
        if (this.pinnedVariant === null) {
          if (outputs.merged) {
            outputs.merged.writeOtherRules(this.otherRules);
            outputs.mergedRouted += RULE_OUTPUT_VARIANTS.reduce((sum, variant) => sum + byVariant[variant].length, 0);
          }
          if (this.variantSources.size > 0) continue;
        }
        for (const variant of RULE_OUTPUT_VARIANTS) {
          const rules = byVariant[variant];
          if (rules.length === 0) continue;
          outputs.variants[variant].writeOtherRules(rules);
          outputs.routed[variant] += rules.length;
        }
      }
    }
    if (this.geoip.size) {
      this.route('ip', this.geoip.size, strategy => strategy.writeGeoip(this.geoip, false));
    }
    if (this.urlRegex.size) {
      this.route('non_ip', this.urlRegex.size, strategy => strategy.writeUrlRegexes(this.urlRegex));
    }
    if (this.domainRegexes.size) {
      this.route('non_ip', this.domainRegexes.size, strategy => strategy.writeDomainRegexes(this.domainRegexes));
    }

    let ipcidr: string[] | null = null;
    let ipcidrNoResolve: string[] | null = null;
    let ipcidr6: string[] | null = null;
    let ipcidr6NoResolve: string[] | null = null;

    if (this.ipcidr.size) {
      ipcidr = mergeCidr(Array.from(this.ipcidr), true);
    }
    if (this.ipcidrNoResolve.size) {
      ipcidrNoResolve = mergeCidr(Array.from(this.ipcidrNoResolve), true);
    }
    if (this.ipcidr6.size) {
      ipcidr6 = Array.from(this.ipcidr6);
    }
    if (this.ipcidr6NoResolve.size) {
      ipcidr6NoResolve = Array.from(this.ipcidr6NoResolve);
    }

    // no-resolve
    if (ipcidrNoResolve) {
      const values = ipcidrNoResolve;
      this.route('ip', values.length, strategy => strategy.writeIpCidrs(values, true));
    }
    if (ipcidr6NoResolve) {
      const values = ipcidr6NoResolve;
      this.route('ip', values.length, strategy => strategy.writeIpCidr6s(values, true));
    }
    if (this.ipasnNoResolve.size) {
      this.route('ip', this.ipasnNoResolve.size, strategy => strategy.writeIpAsns(this.ipasnNoResolve, true));
    }
    if (this.groipNoResolve.size) {
      this.route('ip', this.groipNoResolve.size, strategy => strategy.writeGeoip(this.groipNoResolve, true));
    }

    // triggers DNS resolution
    if (ipcidr?.length) {
      const values = ipcidr;
      this.route('ip', values.length, strategy => strategy.writeIpCidrs(values, false));
    }
    if (ipcidr6?.length) {
      const values = ipcidr6;
      this.route('ip', values.length, strategy => strategy.writeIpCidr6s(values, false));
    }
    if (this.ipasn.size) {
      this.route('ip', this.ipasn.size, strategy => strategy.writeIpAsns(this.ipasn, false));
    }

    for (const [variant, source] of this.variantSources) {
      source.writeToStrategies();
      for (const [index, outputs] of this.platformOutputs.entries()) {
        outputs.variants[variant] = source.platformOutputs[index].variants[variant];
        outputs.routed[variant] = source.platformOutputs[index].routed[variant];
      }
    }
  }

  private recordOptimization(reason: RuleOptimizationAudit['reason'], type: string, value: string): void {
    let summary = this.optimizations.get(reason);
    if (!summary) {
      summary = { reason, conditionCount: 0, byType: {}, samples: [] };
      this.optimizations.set(reason, summary);
    }
    summary.conditionCount++;
    summary.byType[type] = (summary.byType[type] ?? 0) + 1;
    if (summary.samples.length < 20) summary.samples.push(`${type},${value}`);
  }

  /**
   * Render every merged and variant file and decide variant presence before any
   * write, so a validation failure leaves the previous files untouched.
   */
  private stageOutputs(): StagedOutput[] {
    const title = nullthrow(this.title, 'Missing title');
    const descriptions = nullthrow(this.description, 'Missing description');
    const staged: StagedOutput[] = [];

    for (const outputs of this.platformOutputs) {
      outputs.merged?.validateForPublication();
      // Frozen sources retain the subscription set for which their archives were captured.
      const targets = resolveRuleOutputTargets(outputs.platform, this.id, { legacyOnly: this.frozenDate !== undefined });
      const splitDescription = outputs.platform === 'surge' && this.frozenDate === undefined
        ? 'Load every published non_ip and ip variant for complete coverage.'
        : 'Combine non_ip and ip for the conditions of the merged ruleset.';
      for (const target of targets) {
        const { slot } = target;
        if (target.aliasOf) {
          const source = nullthrow(staged.find(output => output.audit.path === target.aliasOf), `Missing alias source ${target.aliasOf}`);
          staged.push({
            ...source,
            audit: { ...source.audit, path: target.relativePath },
            filePath: path.join(this.outputBaseDir, ...target.relativePath.split('/')),
            aliasSourcePath: source.filePath,
          });
        } else if (slot === 'domainset') {
          staged.push(this.stageDomainset(target, title, descriptions));
        } else if (slot === 'merged') {
          staged.push(this.stageOutput(outputs, target, nullthrow(outputs.merged), title, descriptions));
        } else {
          staged.push(this.stageOutput(outputs, target, outputs.variants[slot], title, [
            ...descriptions,
            `Variant: ${slot}. ${splitDescription}`,
          ]));
        }
      }
      const strategies = outputs.merged ? [outputs.merged] : Object.values(outputs.variants);
      for (const strategy of strategies) {
        for (const message of strategy.getRuleDropMessages()) console.warn(message);
      }
    }
    return staged;
  }

  private stageOutput(
    outputs: PlatformOutputs,
    target: RuleOutputTarget & { slot: Exclude<RuleOutputTarget['slot'], 'domainset'> },
    strategy: BaseWriteStrategy,
    title: string,
    descriptions: readonly string[]
  ): StagedOutput {
    const { slot } = target;
    const counts = countEffectiveConditions(target.format, strategy.content);
    const routedConditionCount = slot === 'merged' ? outputs.mergedRouted : outputs.routed[slot];

    let status: RuleOutputFileAudit['status'] = 'published';
    let reason: RuleOutputFileAudit['reason'];
    if (slot !== 'merged') {
      if (routedConditionCount === 0) {
        status = 'absent-empty';
        reason = 'no-conditions';
      } else if (counts.effectiveConditionCount === 0) {
        status = 'absent-unsupported';
        reason = 'platform-unsupported';
      } else {
        strategy.validateForPublication();
      }
    }

    return {
      audit: {
        platform: outputs.platform,
        variant: slot,
        format: target.format,
        path: target.relativePath,
        status,
        ...(reason && { reason }),
        routedConditionCount,
        ...counts,
        bytes: null,
        sha256: null,
        drops: strategy.ruleDropSummary,
        losses: this.getConversionLosses(outputs.platform, target.format, strategy),
        ...(outputs.platform === 'surge' && slot === 'non_ip' && outputs.reroutedFromIp > 0 && {
          reroutedFromIp: { reason: 'extended-matching' as const, count: outputs.reroutedFromIp },
        }),
      },
      filePath: path.join(this.outputBaseDir, ...target.relativePath.split('/')),
      lines: status === 'published' ? strategy.render(title, descriptions, this.date) : null,
    };
  }

  private stageDomainset(target: RuleOutputTarget, title: string, descriptions: readonly string[]): StagedOutput {
    const source = this.variantSources.size > 0 ? this.variantSources.get('non_ip') : this;
    const domains = source?.domainset.domains ?? [];
    const malformed = source?.domainset.malformed ?? 0;
    const routedConditionCount = domains.length + malformed;
    const requiresExtendedMatching = source?.extendedDomainMatching ?? false;
    const unsupported = target.format === 'surge-domainset' && requiresExtendedMatching;
    const publish = domains.length > 0 && !unsupported;
    let content: string[] = [];
    let lines: string[] | null = null;
    if (publish) {
      if (target.format === 'singbox-json-v2') {
        const strategy = new SingboxSource();
        for (const { domain, suffix } of domains) {
          if (suffix) strategy.writeDomainSuffix(domain);
          else strategy.writeDomain(domain);
        }
        content = strategy.content;
        lines = content;
      } else {
        const suffixPrefix = target.format === 'surge-domainset' ? '.' : '+.';
        content = domains.map(({ domain, suffix }) => (suffix ? suffixPrefix + domain : domain));
        lines = withBannerArray(title, [...descriptions, 'Variant: domainset. Exact and suffix domains from non_ip.'], this.date, content);
      }
    }
    const status = publish ? 'published' : (routedConditionCount === 0 ? 'absent-empty' : 'absent-unsupported');
    return {
      audit: {
        platform: target.platform,
        variant: target.slot,
        format: target.format,
        path: target.relativePath,
        status,
        ...(status === 'absent-empty' && { reason: 'no-conditions' as const }),
        ...(status === 'absent-unsupported' && { reason: 'platform-unsupported' as const }),
        routedConditionCount,
        ...(publish ? countEffectiveConditions(target.format, content) : { effectiveConditionCount: 0 }),
        bytes: null,
        sha256: null,
        drops: { unsupported: {}, malformed, unknown: {} },
        losses: {
          droppedValues: {},
          ignoredModifiers: publish && requiresExtendedMatching ? { 'extended-matching': domains.length } : {},
        },
      },
      filePath: path.join(this.outputBaseDir, ...target.relativePath.split('/')),
      lines,
    };
  }

  /**
   * Writer losses plus the RULE-SET-wide extended matching that only Surge can carry:
   * other platforms ignore it for every domain matcher they publish.
   */
  private getConversionLosses(
    platform: SupportedPlatform,
    format: RuleOutputFileAudit['format'],
    strategy: BaseWriteStrategy
  ): RuleConversionLosses {
    const losses = strategy.conversionLosses;
    if (platform === 'surge' || !this.extendedDomainMatching) return losses;
    let ignored = 0;
    if (format === 'singbox-json-v2') {
      const parsed = JSON.parse(strategy.content.join('\n')) as { rules?: Array<Record<string, unknown>> };
      for (const rule of parsed.rules ?? []) {
        for (const key of ['domain', 'domain_suffix', 'domain_keyword', 'domain_regex']) {
          const values = rule[key];
          if (Array.isArray(values)) ignored += values.length;
        }
      }
    } else {
      for (const line of strategy.content) {
        const type = line.slice(0, line.indexOf(',')).trim().toUpperCase();
        if (EXTENDED_MATCHING_RULE_TYPES.has(type) || ((type === 'AND' || type === 'OR' || type === 'NOT') && hasDomainMatcherSubRule(line))) {
          ignored++;
        }
      }
    }
    if (ignored > 0) {
      losses.ignoredModifiers['extended-matching'] = (losses.ignoredModifiers['extended-matching'] ?? 0) + ignored;
    }
    return losses;
  }

  write(): Promise<RulesetOutputAudit> {
    return this.span.traceChildAsync('write all', async childSpan => {
      await childSpan.traceChildAsync('done', () => this.done());

      childSpan.traceChildSync('write to strategies', () => this.writeToStrategies());

      const staged = childSpan.traceChildSync('stage outputs', () => this.stageOutputs());

      await childSpan.traceChildAsync('output to disk', async childSpan => {
        const published: StagedOutput[] = [];
        const absent: StagedOutput[] = [];
        const writes: Array<Promise<void>> = [];
        for (const output of staged) {
          const { lines } = output;
          if (lines === null) {
            absent.push(output);
            continue;
          }
          published.push(output);
          if (output.aliasSourcePath) continue;
          writes.push(childSpan.traceChildAsync(
            'write ' + output.audit.path,
            writeSpan => (
              this.frozenDate !== undefined
                ? writeFileAtomic(output.filePath, lines.join('\n') + '\n')
                : compareAndWriteFile(writeSpan, lines, output.filePath)
            )
          ));
        }
        await Promise.all(writes);
        // A successful ruleset removes variants that are now legitimately absent.
        await Promise.all(absent.map(output => fs.rm(output.filePath, { force: true })));
        await Promise.all(published.map(async output => {
          if (output.aliasSourcePath) {
            const data = await fs.readFile(output.aliasSourcePath);
            const previous = await fs.readFile(output.filePath).catch((error: NodeJS.ErrnoException) => {
              if (error.code !== 'ENOENT') throw error;
              return null;
            });
            if (!previous?.equals(data)) await writeFileAtomic(output.filePath, data);
            output.audit.bytes = data.length;
            output.audit.sha256 = sha256Hex(data);
            return;
          }
          const data = await fs.readFile(output.filePath);
          output.audit.bytes = data.length;
          output.audit.sha256 = sha256Hex(data);
        }));
      });

      this.publicationAudit = this.buildPublicationAudit(staged);
      return this.publicationAudit;
    });
  }

  async compile(): Promise<string[][]> {
    await this.done();
    this.writeToStrategies(true);

    return this.platformOutputs.map(outputs => nullthrow(outputs.merged).content);
  }

  /** Writer content of one variant after compile() or write(). */
  public getVariantContent(platform: SupportedPlatform, variant: RuleOutputVariant): string[] {
    const outputs = nullthrow(
      this.platformOutputs.find(candidate => candidate.platform === platform),
      `Platform is not a target: ${platform}`
    );
    return outputs.variants[variant].content;
  }

  public getRuleDropSummaries(): Partial<Record<RulePlatform, RuleDropSummary>> {
    const summaries: Partial<Record<RulePlatform, RuleDropSummary>> = {};
    for (const { platform, merged, variants } of [...this.platformOutputs].sort((a, b) => a.platform.localeCompare(b.platform))) {
      if (merged) {
        summaries[platform] = merged.ruleDropSummary;
      } else {
        const summary: RuleDropSummary = { unsupported: {}, malformed: 0, unknown: {} };
        for (const variant of Object.values(variants)) {
          const drops = variant.ruleDropSummary;
          summary.malformed += drops.malformed;
          for (const type of Object.keys(drops.unsupported) as Array<keyof RuleDropSummary['unsupported']>) {
            summary.unsupported[type] = (summary.unsupported[type] ?? 0) + (drops.unsupported[type] ?? 0);
          }
          for (const [type, count] of Object.entries(drops.unknown)) summary.unknown[type] = (summary.unknown[type] ?? 0) + count;
        }
        summaries[platform] = summary;
      }
    }
    return summaries;
  }

  /** Audit of the last successful write(); reading it does not recompile or recount drops. */
  public getPublicationAudit(): RulesetOutputAudit {
    return nullthrow(this.publicationAudit, `Ruleset has not been published: ${this.id}`);
  }

  private buildPublicationAudit(staged: StagedOutput[]): RulesetOutputAudit {
    const conditions = this.getCanonicalConditions();
    const outputs = staged.map(output => output.audit);
    const lines = new Map(staged.map(output => [output.audit.path, output.lines]));
    return {
      id: this.id,
      platforms: [...this.targets],
      stages: {
        inputLines: this.stageCounts.inputLines,
        filtered: { ...this.stageCounts.filtered },
        canonicalCount: this.getOutputSummary().ruleCount,
      },
      outputs,
      rawInputSha256: this.rawInputHash.copy().digest('hex'),
      semanticSha256: sha256Hex(conditions.join('\n')),
      semanticScope: 'normalized-source',
      optimizations: [...this.optimizations.values()].map(summary => ({
        ...summary,
        byType: { ...summary.byType },
        samples: [...summary.samples].sort(),
      })),
      effectiveOutputs: [...effectiveOutputFiles(outputs)].map(([platform, files]) => (
        snapshotEffectiveOutput(platform, files[0].format, files.flatMap(file => nullthrow(lines.get(file.path))))
      )),
      conditions,
      contextSha256: sha256Hex(JSON.stringify({
        defaultPolicy: this.defaultPolicy,
        keepComments: this.config.keepComments,
        keepEmptyLines: this.config.keepEmptyLines,
        keepInlineComments: this.config.keepInlineComments,
        formatConversion: this.config.formatConversion,
        applyNoResolve: this.config.applyNoResolve,
        validate: this.config.validate,
        sourcePolicies: this.config.sourcePolicies ? [...this.config.sourcePolicies].sort() : null,
        excludedRuleTypes: [...this.config.excludedRuleTypes].sort(),
        // Omitted when unset so existing snapshots stay comparable.
        ...(this.config.excludedRules.size > 0 && { excludedRules: [...this.config.excludedRules].sort() }),
      })),
    };
  }

  /**
   * Platform-independent canonical conditions with their modifiers, sorted. These
   * are the entries counted by getOutputSummary().ruleCount.
   */
  public getCanonicalConditions(): string[] {
    const conditions = new Set<string>();
    const domainModifier = this.extendedDomainMatching ? ',extended-matching' : '';
    const add = (type: string, values: Iterable<string>, modifier = '') => {
      for (const value of values) conditions.add(`${type},${value}${modifier}`);
    };
    const merged = (values: Set<string>) => (values.size ? mergeCidr(Array.from(values), true) : []);

    this.domainTrie.dumpWithoutDot((domain, includeAllSubdomain) => {
      conditions.add(`${includeAllSubdomain ? 'DOMAIN-SUFFIX' : 'DOMAIN'},${domain}${domainModifier}`);
    });
    this.wildcardTrie.dumpWithoutDot(wildcard => {
      conditions.add(`DOMAIN-WILDCARD,${wildcard}${domainModifier}`);
    });
    add('DOMAIN-KEYWORD', this.domainKeywords, domainModifier);
    add('DOMAIN-REGEX', this.domainRegexes);
    add('USER-AGENT', this.userAgent);
    add('PROCESS-NAME', this.processName);
    add('PROCESS-PATH', this.processPath);
    add('URL-REGEX', this.urlRegex);
    add('IP-CIDR', merged(this.ipcidr));
    add('IP-CIDR', merged(this.ipcidrNoResolve), ',no-resolve');
    add('IP-CIDR6', this.ipcidr6);
    add('IP-CIDR6', this.ipcidr6NoResolve, ',no-resolve');
    add('IP-ASN', this.ipasn);
    add('IP-ASN', this.ipasnNoResolve, ',no-resolve');
    add('GEOIP', this.geoip);
    add('GEOIP', this.groipNoResolve, ',no-resolve');
    add('SRC-IP-CIDR', this.sourceIpOrCidr);
    add('SRC-PORT', this.sourcePort);
    add('DEST-PORT', this.destPort);
    add('PROTOCOL', this.protocol);
    for (const rule of this.otherRules) {
      const trimmed = rule.trim();
      if (!trimmed || RuleLineUtils.isComment(trimmed)) continue;
      conditions.add(trimmed.split(',').map(part => part.trim()).join(','));
    }
    return [...conditions].sort();
  }
}
