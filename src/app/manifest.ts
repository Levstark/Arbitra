import type { MetadataRoute } from 'next';
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/', name: 'Arbitra — Commerce Intelligence', short_name: 'Arbitra',
    description: 'Research, review and monitor products using your evidence.',
    start_url: '/dashboard', scope: '/', display: 'standalone',
    background_color: '#070d16', theme_color: '#070d16', lang: 'en-GB',
    icons: [192, 512].map(size => ({ src: `/pwa-${size}.png`, sizes: `${size}x${size}`, type: 'image/png', purpose: 'any' })),
    // Installed on a phone, Arbitra appears in the share sheet: a shared product page opens in Analyse Product.
    // GET only — nothing is uploaded, and /share still requires a signed-in session.
    share_target: { action: '/share', method: 'GET', params: { title: 'title', text: 'text', url: 'url' } },
  };
}
