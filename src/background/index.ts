import { initMessageRouter, setMessageHandler } from './message-router';
import { initAlarms } from './alarm-manager';
import { TaskOrchestrator } from './task-orchestrator';
import { logger } from '../utils/logger';
import { Message } from '../models/types';

const orchestrator = new TaskOrchestrator();

async function init(): Promise<void> {
  await logger.init();
  console.log('[Backlink] Service worker started');

  initAlarms();
  initMessageRouter();

  // Click extension icon → open side panel
  chrome.action.onClicked.addListener((tab) => {
    if (tab.id) {
      chrome.sidePanel.open({ tabId: tab.id });
    }
  });

  setMessageHandler(async (message: Message) => {
    switch (message.type) {
      case 'START_PUBLISHING':
        orchestrator.startPublishing(message.config.siteIds, message.config.autoSubmit);
        return { ok: true };

      case 'PAUSE_PUBLISHING':
        orchestrator.pause();
        return { ok: true };

      case 'RESUME_PUBLISHING':
        orchestrator.resume();
        return { ok: true };

      case 'STOP_PUBLISHING':
        orchestrator.stop();
        return { ok: true };

      case 'CONFIRM_CONTINUE':
        await orchestrator.confirmAndContinue();
        return { ok: true };

      case 'SKIP_CONTINUE':
        await orchestrator.skipAndContinue();
        return { ok: true };

      case 'GET_STATUS':
        return orchestrator.getStatus();

      default:
        return { error: 'Unknown message type' };
    }
  });
}

init().catch(err => console.error('[Backlink] Init error:', err));
