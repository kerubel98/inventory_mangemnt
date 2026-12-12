import { CircuitBreaker } from './integrations.ts';

export interface ServerOcrResponse {
  mimeType: string;
  sha256: string;
  perceptualHash: string;
  qrRaw: string | null;
  rawOcrText: string;
  confidence: number;
  enginesUsed: string[];
}

export class OcrWorkerClient {
  private readonly baseUrl: string;
  private readonly breaker = new CircuitBreaker();

  constructor(baseUrl: string = process.env.OCR_WORKER_URL ?? 'http://127.0.0.1:8100') {
    this.baseUrl = baseUrl.replace(/\/$/, '');
  }

  async processReceipt(imageBytes: Buffer, clientOcrHint = '', timeoutMs = 3000): Promise<ServerOcrResponse> {
    if (this.breaker.getState('ocr-worker') === 'OPEN') {
      throw new Error('OCR_WORKER_CIRCUIT_OPEN');
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const resp = await fetch(`${this.baseUrl}/process-receipt`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageBase64: imageBytes.toString('base64'),
          clientOcrHint,
        }),
        signal: controller.signal,
      });
      if (!resp.ok) {
        const text = await resp.text();
        throw new Error(`OCR_WORKER_HTTP_${resp.status}: ${text}`);
      }
      const data = (await resp.json()) as ServerOcrResponse;
      this.breaker.recordSuccess('ocr-worker');
      return data;
    } catch (err) {
      if (!(err instanceof Error && err.message.includes('422'))) {
        this.breaker.recordFailure('ocr-worker', 3, 20000);
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }
}
