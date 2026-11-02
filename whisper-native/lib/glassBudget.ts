/** Only dashboard and inbox cards retain sampled glass. The dock opts in separately. */
export function allowsCardGlass(pathname: string): boolean {
  return ["/", "/feed", "/dashboard", "/dms", "/inbox", "/(tabs)/feed", "/(tabs)/dms"].includes(pathname);
}
