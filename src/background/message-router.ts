import { Message, PublishStatus } from '../models/types';

type MessageHandler = (message: Message, sender: chrome.runtime.MessageSender) => Promise<any>;

let handler: MessageHandler | null = null;

export function setMessageHandler(h: MessageHandler): void {
  handler = h;
}

export function initMessageRouter(): void {
  chrome.runtime.onMessage.addListener(
    (message: Message, sender: chrome.runtime.MessageSender, sendResponse: (response?: any) => void) => {
      if (handler) {
        handler(message, sender)
          .then(sendResponse)
          .catch(err => sendResponse({ error: err.message }));
      } else {
        sendResponse({ error: 'No handler registered' });
      }
      return true; // async response
    }
  );
}
