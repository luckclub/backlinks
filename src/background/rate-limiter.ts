import { delay } from '../utils/delay';

export class RateLimiter {
  private requestTimes: number[] = [];
  private minDelayMs: number;
  private maxDelayMs: number;
  private maxPerHour: number;

  constructor(config?: { minDelayMs?: number; maxDelayMs?: number; maxPerHour?: number }) {
    this.minDelayMs = config?.minDelayMs ?? 5000;
    this.maxDelayMs = config?.maxDelayMs ?? 15000;
    this.maxPerHour = config?.maxPerHour ?? 120;
  }

  updateConfig(config: { minDelayMs: number; maxDelayMs: number; maxPerHour: number }): void {
    this.minDelayMs = config.minDelayMs;
    this.maxDelayMs = config.maxDelayMs;
    this.maxPerHour = config.maxPerHour;
  }

  async waitForSlot(): Promise<void> {
    // Clean old entries
    const oneHourAgo = Date.now() - 3600000;
    this.requestTimes = this.requestTimes.filter(t => t > oneHourAgo);

    // Check hourly limit
    while (this.requestTimes.length >= this.maxPerHour) {
      await delay(5000);
      const cutoff = Date.now() - 3600000;
      this.requestTimes = this.requestTimes.filter(t => t > cutoff);
    }

    // Human-like delay (log-normal distribution)
    const mu = Math.log((this.minDelayMs + this.maxDelayMs) / 2);
    const sigma = 0.5;
    const u1 = Math.random();
    const u2 = Math.random();
    const gaussian = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
    const logNormal = Math.exp(mu + sigma * gaussian);
    const waitTime = Math.max(this.minDelayMs, Math.min(this.maxDelayMs, logNormal));

    await delay(Math.floor(waitTime));

    this.requestTimes.push(Date.now());
  }
}
