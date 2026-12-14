import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  transpilePackages: ['@applypilot/database', '@applypilot/discovery'],
  async redirects() {
    return [
      {
        source: '/',
        destination: '/discover',
        permanent: true,
      },
    ];
  },
};

export default nextConfig;
