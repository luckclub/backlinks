import { ALARM_NAMES } from '../utils/constants';

export function initAlarms(): void {
  // Keep service worker alive
  chrome.alarms.create(ALARM_NAMES.KEEP_ALIVE, {
    periodInMinutes: 0.4,  // ~24 seconds, prevent SW from being killed
  });

  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === ALARM_NAMES.KEEP_ALIVE) {
      // Silent heartbeat — no logging
    }
  });
}
