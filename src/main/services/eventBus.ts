export class EventBus<Events extends object> {
  private readonly listeners = new Map<keyof Events, Set<(payload: never) => void>>();

  on<Key extends keyof Events>(event: Key, listener: (payload: Events[Key]) => void): () => void {
    const bucket = this.listeners.get(event) ?? new Set<(payload: never) => void>();
    const typedListener = listener as (payload: never) => void;
    bucket.add(typedListener);
    this.listeners.set(event, bucket);
    return () => {
      bucket.delete(typedListener);
      if (bucket.size === 0) this.listeners.delete(event);
    };
  }

  emit<Key extends keyof Events>(event: Key, payload: Events[Key]): void {
    for (const listener of this.listeners.get(event) ?? []) listener(payload as never);
  }
}
