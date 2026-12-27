export interface HttpFetchOptions {
  method?: 'GET' | 'POST' | 'PROPFIND';
  referer?: string;
  accept?: string;
  contentType?: string;
  body?: string;
  headers?: Record<string, string>;
  range?: string;
  timeoutMs?: number;
  redirect?: 'follow' | 'manual';
}

export interface HttpFetchResult {
  status: number;
  ok: boolean;
  finalUrl: string;
  body: string;
  retryAfter?: string;
  rateLimitLimit?: number;
  rateLimitRemaining?: number;
  rateLimitReset?: number;
  setCookies?: string[];
  location?: string;
}

export type HttpFetcher = (url: string, options?: HttpFetchOptions) => Promise<HttpFetchResult>;
