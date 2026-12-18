import OpenAI from 'openai';
import { performance } from 'node:perf_hooks';
import { ResponsesWS, type ResponsesWSClientOptions } from 'openai/resources/responses/ws';
import type { ResponsesServerEvent } from 'openai/resources/responses/responses';
import {
  CodexHeader,
  parseCodexResponseHeaders,
  type CodexRequestIdentity
} from './codexProtocol';
import {
  areCodexRequestsIncrementallyCompatible,
  buildCodexResponsesWebSocketEvent,
  type CodexRequestBuilderOptions,
  type CodexResponsesRequest
} from './codexRequestBuilder';
import { createCodexContinuationSnapshot, type CodexContinuationSnapshot } from './codexContinuation';

const WEBSOCKET_OPEN = 1;
const WEBSOCKET_CONNECTING = 0;
const WEBSOCKET_IDLE_TIMEOUT_MS = 10 * 60 * 1000;

export class CodexWebSocketMessageTooLargeError extends Error {
  constructor(requestBytes: number, maxMessageBytes: number) {
    super(`Codex WebSocket request is ${requestBytes} bytes, exceeding the server limit of ${maxMessageBytes} bytes.`);
  }
}

export interface CodexWebSocketHandshake {
  turnState?: string;
  modelsEtag?: string;
  reasoningIncluded: boolean;
  serverModel?: string;
  maxMessageBytes?: number;
}

export interface CodexWebSocketPreconnectionObserver {
  onConnected?: (handshake: CodexWebSocketHandshake) => void;
  onError?: (error: Error) => void;
}

export interface CodexWebSocketResponseResult {
  responseId?: string;
  outputItems: unknown[];
  handshake?: CodexWebSocketHandshake;
  serverModel?: string;
  modelsEtag?: string;
  connectionReused: boolean;
  previousResponseIdUsed?: string;
  incrementalInputCount: number;
  turnState?: string;
  requestBytes: number;
}

export interface CodexWebSocketStreamOptions {
  request: CodexResponsesRequest;
  builderOptions: CodexRequestBuilderOptions;
  identity: CodexRequestIdentity;
  allowToolOutputContinuation?: boolean;
  signal: AbortSignal;
  onEvent: (event: ResponsesServerEvent) => void;
  onRequestPrepared?: (request: {
    requestBytes: number;
    websocketSerializeMs: number;
    previousResponseIdUsed?: string;
    incrementalInputCount: number;
  }) => void;
  onHandshake?: (handshake: CodexWebSocketHandshake, connectedAt: number) => void;
}

export class CodexWebSocketSession {
  private readonly socket: ResponsesWS;
  private queue: Promise<void> = Promise.resolve();
  private handshake?: CodexWebSocketHandshake;
  private currentTurnId?: string;
  private turnState?: string;
  private prewarmContinuation?: CodexContinuationSnapshot;
  private lastResponseWasPrewarm = false;
  private activeHandshakeListener?: CodexWebSocketStreamOptions['onHandshake'];
  private idlePreconnectionObserver?: CodexWebSocketPreconnectionObserver;
  private responseActive = false;
  private handshakeConnectedAt?: number;
  private used = false;
  private closed = false;
  readonly createdAt = Date.now();
  lastUsedAt = this.createdAt;

  constructor(client: OpenAI, options: ResponsesWSClientOptions) {
    this.socket = new ResponsesWS(client, options);
    // SDK stream listeners exist only during a response. Idle server errors must
    // invalidate the socket without interfering with active stream errors.
    this.socket.on('error', (error) => {
      if (!this.responseActive) {
        this.idlePreconnectionObserver?.onError?.(error);
        this.close(1000, 'idle socket error');
      }
    });
    this.attachUpgradeAdapter();
  }

  isOpen(): boolean {
    return !this.closed && this.socket.socket.readyState === WEBSOCKET_OPEN;
  }

  isUsable(): boolean {
    return !this.closed
      && (this.socket.socket.readyState === WEBSOCKET_CONNECTING || this.socket.socket.readyState === WEBSOCKET_OPEN);
  }

  getTurnState(): string | undefined {
    return this.turnState;
  }

  async prewarm(options: CodexWebSocketStreamOptions): Promise<CodexWebSocketResponseResult> {
    return this.enqueue(() => this.runResponse(options, false, true));
  }

  async stream(options: CodexWebSocketStreamOptions): Promise<CodexWebSocketResponseResult> {
    return this.enqueue(() => this.runResponse(options, true, false));
  }

  protectIdlePreconnection(observer?: CodexWebSocketPreconnectionObserver): void {
    this.idlePreconnectionObserver = observer;
    if (this.handshake) {
      observer?.onConnected?.(this.handshake);
    }
  }

  close(code = 1000, reason = 'OK'): void {
    if (this.closed) {
      return;
    }
    this.closed = true;
    try {
      this.socket.close({ code, reason });
    } catch {
      // Best-effort disposal.
    }
  }

  private async runResponse(
    options: CodexWebSocketStreamOptions,
    reportEvents: boolean,
    prewarm: boolean
  ): Promise<CodexWebSocketResponseResult> {
    if (options.signal.aborted) {
      throw new DOMException('The operation was aborted.', 'AbortError');
    }
    this.bindTurn(options.identity.turnId);
    this.lastUsedAt = Date.now();
    const connectionReused = this.used;
    this.used = true;

    const allowToolOutputContinuation = options.allowToolOutputContinuation === true;
    const incremental = this.buildPrewarmContinuationRequest(options.request);
    const request = incremental?.request ?? options.request;
    const previousResponseId = getAllowedPreviousResponseId(request, allowToolOutputContinuation);
    const builderOptions: CodexRequestBuilderOptions = {
      ...options.builderOptions,
      input: request.input as CodexRequestBuilderOptions['input'],
      previousResponseId,
      websocketRequestStartedAt: Date.now()
    };
    const event = buildCodexResponsesWebSocketEvent(builderOptions, prewarm ? false : undefined);
    if (this.turnState && event.client_metadata) {
      event.client_metadata[CodexHeader.turnState] = this.turnState;
    }
    const serializationStartedAt = performance.now();
    const serializedEvent = JSON.stringify(event);
    const websocketSerializeMs = Math.max(0, performance.now() - serializationStartedAt);
    const requestBytes = Buffer.byteLength(serializedEvent);
    options.onRequestPrepared?.({
      requestBytes,
      websocketSerializeMs,
      previousResponseIdUsed: previousResponseId,
      incrementalInputCount: getRequestInput(incremental?.request ?? options.request).length
    });

    const outputItems: unknown[] = [];
    let responseId: string | undefined;
    let serverModel: string | undefined;
    let modelsEtag: string | undefined;
    let terminal = false;
    let failureMessage: string | undefined;
    const abort = () => this.close(1000, 'cancelled');
    options.signal.addEventListener('abort', abort, { once: true });
    this.responseActive = true;
    this.idlePreconnectionObserver = undefined;
    const onHandshake = options.onHandshake;
    this.activeHandshakeListener = onHandshake;
    if (onHandshake && this.handshake && this.handshakeConnectedAt !== undefined) {
      onHandshake(this.handshake, this.handshakeConnectedAt);
    }

    let releaseIterator: (() => Promise<void>) | undefined;
    try {
      const iterator = this.socket.stream()[Symbol.asyncIterator]();
      releaseIterator = async () => {
        await iterator.return?.();
      };
      while (!this.isOpen()) {
        const next = await nextWithTimeout(iterator, WEBSOCKET_IDLE_TIMEOUT_MS, options.signal);
        if (next.done || next.value.type === 'close') {
          throw new Error('Responses WebSocket closed before opening.');
        }
        if (next.value.type === 'error') {
          throw next.value.error;
        }
      }
      const maxMessageBytes = this.handshake?.maxMessageBytes;
      if (maxMessageBytes !== undefined && requestBytes > maxMessageBytes) {
        throw new CodexWebSocketMessageTooLargeError(requestBytes, maxMessageBytes);
      }
      if (options.signal.aborted) {
        throw new DOMException('The operation was aborted.', 'AbortError');
      }
      this.socket.sendRaw(serializedEvent);
      while (true) {
        const next = await nextWithTimeout(iterator, WEBSOCKET_IDLE_TIMEOUT_MS, options.signal);
        if (next.done) {
          break;
        }
        const streamEvent = next.value;
        if (options.signal.aborted) {
          throw new DOMException('The operation was aborted.', 'AbortError');
        }
        if (streamEvent.type === 'message') {
          const message = streamEvent.message;
          const event = message as { type: string; headers?: unknown; response?: { headers?: unknown } };
          if (event.type === 'response.metadata') {
            this.turnState ??= getEventHeader(event.headers, CodexHeader.turnState);
          }
          if (event.type === 'codex.response.metadata') {
            modelsEtag = getEventHeader(event.headers, 'x-models-etag') ?? modelsEtag;
          }
          serverModel = getEventHeader(event.response?.headers, 'openai-model')
            ?? getEventHeader(event.headers, 'openai-model') ?? serverModel;
          if (message.type === 'response.created') {
            responseId = message.response.id ?? responseId;
          }
          if (message.type === 'response.output_item.done') {
            outputItems.push(message.item);
          }
          if (reportEvents) {
            options.onEvent(message);
          }
          if (message.type === 'response.completed') {
            responseId = message.response.id ?? responseId;
            terminal = true;
            break;
          }
          if (message.type === 'response.failed') {
            failureMessage = message.response.error?.message ?? 'Responses API request failed.';
            terminal = true;
            break;
          }
          if (message.type === 'response.incomplete') {
            failureMessage = 'Responses API response incomplete.';
            terminal = true;
            break;
          }
          continue;
        }
        if (streamEvent.type === 'error') {
          throw streamEvent.error;
        }
        if (streamEvent.type === 'close') {
          throw new Error(streamEvent.reason || `WebSocket closed with code ${streamEvent.code}.`);
        }
      }
      if (!terminal) {
        throw new Error('Responses WebSocket stream ended before a terminal event.');
      }
      if (failureMessage) {
        throw new Error(failureMessage);
      }

      this.prewarmContinuation = prewarm && responseId
        ? createCodexContinuationSnapshot(options.request, responseId, outputItems, options.identity.turnId)
        : undefined;
      this.lastResponseWasPrewarm = prewarm;
      return {
        responseId,
        outputItems,
        handshake: this.handshake,
        serverModel: serverModel ?? this.handshake?.serverModel,
        modelsEtag: modelsEtag ?? this.handshake?.modelsEtag,
        connectionReused,
        previousResponseIdUsed: previousResponseId,
        incrementalInputCount: getRequestInput(incremental?.request ?? options.request).length,
        turnState: this.turnState,
        requestBytes
      };
    } finally {
      this.activeHandshakeListener = undefined;
      options.signal.removeEventListener('abort', abort);
      this.responseActive = false;
      await releaseIterator?.();
    }
  }

  private buildPrewarmContinuationRequest(request: CodexResponsesRequest): {
    request: CodexResponsesRequest;
    previousResponseId: string;
  } | undefined {
    if (!this.lastResponseWasPrewarm) {
      return undefined;
    }

    const continuation = this.prewarmContinuation;
    if (!continuation || !areCodexRequestsIncrementallyCompatible(continuation.fullRequest, request)) {
      return undefined;
    }
    const previousInput = continuation.fullRequest.input as unknown[];
    const currentInput = request.input as unknown[];
    if (currentInput.length < previousInput.length || (currentInput.length === previousInput.length && !this.lastResponseWasPrewarm)) {
      return undefined;
    }
    for (let index = 0; index < previousInput.length; index += 1) {
      if (JSON.stringify(previousInput[index]) !== JSON.stringify(currentInput[index])) {
        return undefined;
      }
    }
    const incrementalInput = currentInput.slice(previousInput.length);
    return {
      request: {
        ...request,
        input: incrementalInput as CodexResponsesRequest['input'],
        previous_response_id: continuation.responseId
      },
      previousResponseId: continuation.responseId
    };
  }

  private bindTurn(turnId: string): void {
    if (this.currentTurnId === turnId) {
      return;
    }
    this.currentTurnId = turnId;
    this.turnState = undefined;
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.queue.then(operation, operation);
    this.queue = result.then(() => undefined, () => undefined);
    return result;
  }

  private attachUpgradeAdapter(): void {
    const adapter = this.socket.socket as typeof this.socket.socket & {
      platformSocket?: {
        once(event: 'upgrade', listener: (response: {
          headers: Record<string, string | string[] | undefined>;
        }) => void): void;
      };
    };
    const platformSocket = adapter.platformSocket;
    if (!platformSocket || typeof platformSocket.once !== 'function') {
      throw new Error('OpenAI SDK ResponsesWS Node socket adapter does not expose platformSocket.');
    }
    platformSocket.once('upgrade', (response: { headers: Record<string, string | string[] | undefined> }) => {
      const headers = new Headers(Object.entries(response.headers)
        .flatMap(([key, value]) => Array.isArray(value)
          ? value.map((entry) => [key, entry] as [string, string])
          : value === undefined ? [] : [[key, String(value)] as [string, string]]));
      const parsed = parseCodexResponseHeaders(headers);
      const rawLimit = headers.get('x-codex-websocket-max-message-bytes');
      const maxMessageBytes = rawLimit && /^\d+$/.test(rawLimit) ? Number(rawLimit) : NaN;
      this.handshake = {
        turnState: parsed.turnState,
        modelsEtag: parsed.modelsEtag,
        reasoningIncluded: parsed.reasoningIncluded,
        serverModel: parsed.serverModel,
        maxMessageBytes: Number.isSafeInteger(maxMessageBytes) ? maxMessageBytes : undefined
      };
      this.handshakeConnectedAt = Date.now();
      this.activeHandshakeListener?.(this.handshake, this.handshakeConnectedAt);
      this.idlePreconnectionObserver?.onConnected?.(this.handshake);
      if (parsed.turnState && !this.turnState) {
        this.turnState = parsed.turnState;
      }
    });
  }

}

async function nextWithTimeout<T>(
  iterator: AsyncIterator<T>,
  timeoutMs: number,
  signal?: AbortSignal
): Promise<IteratorResult<T>> {
  let timer: NodeJS.Timeout | undefined;
  let abort: (() => void) | undefined;
  try {
    return await Promise.race([
      iterator.next(),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error('Responses WebSocket idle timeout.')), timeoutMs);
        timer.unref?.();
      }),
      new Promise<never>((_resolve, reject) => {
        if (!signal) {
          return;
        }
        abort = () => reject(new DOMException('The operation was aborted.', 'AbortError'));
        if (signal.aborted) {
          abort();
          return;
        }
        signal.addEventListener('abort', abort, { once: true });
      })
    ]);
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
    if (abort && signal) {
      signal.removeEventListener('abort', abort);
    }
  }
}

function getRequestInput(request: CodexResponsesRequest): unknown[] {
  return Array.isArray(request.input) ? request.input : [];
}

function getAllowedPreviousResponseId(
  request: CodexResponsesRequest,
  allowToolOutputContinuation = false
): string | undefined {
  const previousResponseId = request.previous_response_id;
  if (typeof previousResponseId !== 'string'
    || previousResponseId.length === 0
    || (!allowToolOutputContinuation && getRequestInput(request).some(isFunctionCallOutput))) {
    return undefined;
  }

  return previousResponseId;
}

function isFunctionCallOutput(item: unknown): boolean {
  return typeof item === 'object'
    && item !== null
    && (item as { type?: unknown }).type === 'function_call_output';
}

function getEventHeader(headers: unknown, name: string): string | undefined {
  if (!headers || typeof headers !== 'object') {
    return undefined;
  }
  const entry = Object.entries(headers).find(([key]) => key.toLowerCase() === name);
  return typeof entry?.[1] === 'string' && entry[1].trim() ? entry[1].trim() : undefined;
}
