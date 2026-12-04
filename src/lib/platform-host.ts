/** Hosts that are My Democracy itself. Any other host serving a campaign is an organization's custom domain. */
export const PLATFORM_HOSTS = new Set(['www.mydemocracy.app', 'mydemocracy.app']);

export function isPlatformHost(rawHost: string): boolean {
  const host = rawHost.split(':')[0].toLowerCase();
  return PLATFORM_HOSTS.has(host) || host === 'localhost' || host === '127.0.0.1' || host.endsWith('.vercel.app');
}
