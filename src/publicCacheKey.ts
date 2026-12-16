const TRACKING_QUERY_PARAM = /^(?:utm_.+|fbclid|gclid|dclid|msclkid|gbraid|wbraid|gad_source|gad_campaignid|ttclid|igshid|mc_cid|mc_eid)$/i;

export function publicCacheKeyUrl(requestUrl: string, version: string): string {
  const url = new URL(requestUrl);
  for (const key of [...url.searchParams.keys()]) {
    if (TRACKING_QUERY_PARAM.test(key)) url.searchParams.delete(key);
  }
  // Isolate current HTML from the previous renderer, even before a settings purge.
  url.searchParams.set('__cv', `2:${version}`);
  return url.toString();
}
