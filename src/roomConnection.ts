// A single connection object is retained for its entire lifetime.
export type RoomConnection = {
  readonly id: string;
  readonly connected: boolean;
  readonly data: { principal?: unknown };
  on(event: string, listener: (...args: any[]) => void): unknown;
  emit(event: string, ...args: any[]): boolean;
};
