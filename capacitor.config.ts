import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.axiomacademyeg.app',
  appName: 'Axiom Academy',
  webDir: 'dist',
  backgroundColor: '#1C1C1C',
  plugins: {
    SplashScreen: { launchShowDuration: 1500, backgroundColor: '#1C1C1C', showSpinner: false },
    StatusBar: { backgroundColor: '#1C1C1C' },
    PushNotifications: { presentationOptions: ['badge', 'sound', 'alert'] },
  },
};

export default config;
