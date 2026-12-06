import { appendSetElementsToArray } from 'foxts/append-set-elements-to-array';
import { BaseWriteStrategy } from './base';
import type { NormalizedProtocol } from './base';
import { withBannerArray } from '../../../lib/misc';
import { RuleLineUtils } from '../../../utils/validation/validators';

export class LoonRuleSet extends BaseWriteStrategy {
  public readonly platform = 'loon' as const;


  protected result: string[] = [];


  withPadding = withBannerArray;

  writeDomain(domain: string): void {

    if (!RuleLineUtils.isSukkaWatermark(domain)) {
      this.result.push('DOMAIN,' + domain);
    }
  }

  writeDomainSuffix(domain: string): void {

    if (!RuleLineUtils.isSukkaWatermark(domain)) {
      this.result.push('DOMAIN-SUFFIX,' + domain);
    }
  }

  writeDomainKeywords(keyword: Set<string>): void {
    appendSetElementsToArray(this.result, keyword, i => `DOMAIN-KEYWORD,${i}`);
  }

  writeDomainWildcard(_wildcard: string): void {
    this.accepts('DOMAIN-WILDCARD');
  }

  writeUserAgents(userAgent: Set<string>): void {
    appendSetElementsToArray(this.result, userAgent, i => `USER-AGENT,${i}`);
  }

  writeProcessNames(processName: Set<string>): void {
    this.accepts('PROCESS-NAME', processName.size);
  }

  writeProcessPaths(processPath: Set<string>): void {
    appendSetElementsToArray(this.result, processPath, i => `PROCESS-PATH,${i}`);
  }

  writeUrlRegexes(urlRegex: Set<string>): void {
    appendSetElementsToArray(this.result, urlRegex, i => `URL-REGEX,${i}`);
  }

  writeIpCidrs(ipCidr: string[], noResolve: boolean): void {
    this.writeCidrRules(this.result, ipCidr, 'IP-CIDR', noResolve);
  }

  writeIpCidr6s(ipCidr6: string[], noResolve: boolean): void {
    this.writeCidrRules(this.result, ipCidr6, 'IP-CIDR6', noResolve);
  }

  writeGeoip(geoip: Set<string>, noResolve: boolean): void {
    appendSetElementsToArray(
      this.result,
      geoip,
      i => `GEOIP,${i}${noResolve ? ',no-resolve' : ''}`
    );
  }

  writeIpAsns(asns: Set<string>, noResolve: boolean): void {
    appendSetElementsToArray(
      this.result,
      asns,
      i => `IP-ASN,${i}${noResolve ? ',no-resolve' : ''}`
    );
  }

  writeSourceIpCidrs(sourceIpCidr: string[]): void {
    this.accepts('SRC-IP-CIDR', sourceIpCidr.length);
  }

  writeSourcePorts(sourcePorts: Set<string>): void {
    appendSetElementsToArray(this.result, sourcePorts, i => `SRC-PORT,${i}`);
  }

  writeDestinationPorts(destPorts: Set<string>): void {
    appendSetElementsToArray(this.result, destPorts, i => `DEST-PORT,${i}`);
  }

  writeProtocols(protocols: Set<NormalizedProtocol>): void {
    appendSetElementsToArray(this.result, protocols, i => `PROTOCOL,${i}`);
  }
}
