import type { AppExits } from '@/engine';

import { recordedExits } from '../../modules/background';

/** The ends of the app's process that Android recorded, through the background module. */
export const androidAppExits: AppExits = { recorded: recordedExits };
