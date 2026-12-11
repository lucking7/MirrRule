// Amp's official client allowlist covers the service, authentication, installers,
// thread WebSockets, tunnels, and hosted portals.
// https://ampcode.com/security#client-security
// Do not add the documented egress IPs: Amp uses them as source addresses when
// connecting to customer services, not as client destination addresses.
// https://ampcode.com/docs/egress-ips
export const rules = [
  'DOMAIN-SUFFIX,ampcode.com',
  'DOMAIN-SUFFIX,onamp.dev',
];
