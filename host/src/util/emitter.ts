/** Tiny typed event emitter, so modules stay decoupled without a framework. */
export type Handler = (...args: unknown[]) => void;

export class Emitter {
  private readonly handlers = new Map<string, Set<Handler>>();

  on(type: string, handler: Handler): void {
    let set = this.handlers.get(type);
    if (set === undefined) {
      set = new Set();
      this.handlers.set(type, set);
    }
    set.add(handler);
  }

  emit(type: string, ...args: unknown[]): void {
    for (const handler of this.handlers.get(type) ?? []) {
      try {
        handler(...args);
      } catch (error) {
        // One bad listener must not stop the others — this bus carries WebSocket messages, so a
        // throw here would also break the socket's message handler.
        console.error(`emitter: "${type}" handler threw`, error);
      }
    }
  }
}
