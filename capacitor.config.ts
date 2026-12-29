import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.tahafirat.rota38',
  appName: 'Rota38',
  webDir: 'client/dist',
  server: {
    iosScheme: 'capacitor',
    androidScheme: 'https',
    cleartext: false,
  },
  ios: {
    contentInset: 'never',
    backgroundColor: '#F5F6F8',
    allowsLinkPreview: false,
    scrollEnabled: false,
    preferredContentMode: 'mobile',
  },
  plugins: {
    CapacitorHttp: {
      enabled: true,
    },
    StatusBar: {
      overlaysWebView: true,
      style: 'LIGHT',
    },
  },
};

export default config;
