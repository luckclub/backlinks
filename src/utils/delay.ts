export function delay(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

export function randomDelay(minMs: number, maxMs: number): Promise<void> {
  const ms = Math.floor(Math.random() * (maxMs - minMs + 1)) + minMs;
  return delay(ms);
}

// Log-normal distribution delay (more human-like)
export function humanLikeDelay(minMs: number, maxMs: number): Promise<void> {
  const mu = Math.log((minMs + maxMs) / 2);
  const sigma = 0.5;
  const u1 = Math.random();
  const u2 = Math.random();
  const gaussian = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  const logNormal = Math.exp(mu + sigma * gaussian);
  const clamped = Math.max(minMs, Math.min(maxMs, logNormal));
  return delay(Math.floor(clamped));
}

export function generateId(): string {
  return Date.now().toString(36) + Math.random().toString(36).substring(2, 8);
}
