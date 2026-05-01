import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.sii.fabstock',
  appName: 'FabStock SII',
  webDir: 'dist',
  server: {
    url: 'https://fablabsii.web.app',
    androidScheme: 'https',
  },
  android: {
    backgroundColor: '#0a0c10',
  },
};

export default config;
