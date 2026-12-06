import 'expo-router/entry';

import { appEngine } from '@/adapters/app-engine';

// The engine starts as the app's JavaScript loads, with or without a screen: after Android ends the app's process, it
// starts the Capture service again, which starts the JavaScript without one.
appEngine();
