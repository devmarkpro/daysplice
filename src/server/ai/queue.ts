import {
  AI_RUN_QUEUE_MAX_ACTIVE,
  AI_RUN_QUEUE_MAX_QUEUED,
  type AiRunPriorityV1,
  type AiRunQueueStatusV1,
} from "../../contracts/index.ts";

export type AiQueueErrorCode = "cancelled" | "queue-full";

export class AiQueueError extends Error {
  readonly code: AiQueueErrorCode;

  constructor(code: AiQueueErrorCode, message: string) {
    super(message);
    this.name = "AiQueueError";
    this.code = code;
  }
}

interface QueuedEntry<T> {
  readonly priority: AiRunPriorityV1;
  readonly task: (signal: AbortSignal) => Promise<T>;
  readonly externalSignal: AbortSignal | undefined;
  readonly resolve: (value: T) => void;
  readonly reject: (reason: unknown) => void;
  readonly removeAbortListener: () => void;
}

export interface AiRunQueue {
  enqueue<T>(
    priority: AiRunPriorityV1,
    task: (signal: AbortSignal) => Promise<T>,
    signal?: AbortSignal,
  ): Promise<T>;
  getStatus(): AiRunQueueStatusV1;
  cancelAll(): void;
}

export interface CreateAiRunQueueOptions {
  readonly maxActive?: number;
  readonly maxQueued?: number;
}

export function createAiRunQueue(options: CreateAiRunQueueOptions = {}): AiRunQueue {
  const maxActive = options.maxActive ?? AI_RUN_QUEUE_MAX_ACTIVE;
  const maxQueued = options.maxQueued ?? AI_RUN_QUEUE_MAX_QUEUED;

  let activeCount = 0;
  const activeControllers = new Set<AbortController>();
  const interactiveQueue: QueuedEntry<unknown>[] = [];
  const backgroundQueue: QueuedEntry<unknown>[] = [];

  function totalQueued(): number {
    return interactiveQueue.length + backgroundQueue.length;
  }

  function nextQueued(): QueuedEntry<unknown> | undefined {
    if (interactiveQueue.length > 0) {
      return interactiveQueue.shift();
    }
    return backgroundQueue.shift();
  }

  function pump(): void {
    while (activeCount < maxActive) {
      const entry = nextQueued();
      if (entry === undefined) {
        return;
      }
      entry.removeAbortListener();
      if (entry.externalSignal?.aborted) {
        entry.reject(new AiQueueError("cancelled", "AI run was cancelled before starting."));
        continue;
      }

      activeCount += 1;
      const runController = new AbortController();
      activeControllers.add(runController);

      const onExternalAbort = () => {
        runController.abort();
      };
      entry.externalSignal?.addEventListener("abort", onExternalAbort, { once: true });

      void Promise.resolve()
        .then(() => entry.task(runController.signal))
        .then(
          (result) => {
            entry.resolve(result);
          },
          (error: unknown) => {
            entry.reject(error);
          },
        )
        .finally(() => {
          entry.externalSignal?.removeEventListener("abort", onExternalAbort);
          activeControllers.delete(runController);
          activeCount -= 1;
          pump();
        });
    }
  }

  return {
    enqueue<T>(
      priority: AiRunPriorityV1,
      task: (signal: AbortSignal) => Promise<T>,
      signal?: AbortSignal,
    ): Promise<T> {
      if (signal?.aborted) {
        return Promise.reject(new AiQueueError("cancelled", "AI run was cancelled."));
      }

      if (activeCount >= maxActive && totalQueued() >= maxQueued) {
        return Promise.reject(
          new AiQueueError(
            "queue-full",
            `AI run queue is full (${String(maxActive)} active, ${String(maxQueued)} queued). Try again shortly.`,
          ),
        );
      }

      return new Promise<T>((resolve, reject) => {
        const targetQueue = priority === "interactive" ? interactiveQueue : backgroundQueue;
        const onQueuedAbort = () => {
          const idx = targetQueue.indexOf(entry as QueuedEntry<unknown>);
          if (idx >= 0) {
            targetQueue.splice(idx, 1);
            entry.removeAbortListener();
            reject(new AiQueueError("cancelled", "Queued AI run was cancelled."));
          }
        };

        const entry: QueuedEntry<T> = {
          priority,
          task,
          externalSignal: signal,
          resolve,
          reject,
          removeAbortListener: () => {
            signal?.removeEventListener("abort", onQueuedAbort);
          },
        };

        signal?.addEventListener("abort", onQueuedAbort, { once: true });
        targetQueue.push(entry as QueuedEntry<unknown>);
        pump();
      });
    },

    getStatus(): AiRunQueueStatusV1 {
      return {
        activeCount,
        queuedCount: totalQueued(),
        maxQueued,
      };
    },

    cancelAll(): void {
      for (const controller of activeControllers) {
        controller.abort();
      }
      const allQueued = [...interactiveQueue.splice(0), ...backgroundQueue.splice(0)];
      for (const entry of allQueued) {
        entry.removeAbortListener();
        entry.reject(new AiQueueError("cancelled", "AI run cancelled during service shutdown."));
      }
    },
  };
}
