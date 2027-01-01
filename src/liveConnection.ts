// The live screen keeps one connection while its state and listeners change.
// Requests require timeout-aware acknowledgements; notifications do not.
export type LiveConnection = {
  readonly connected: boolean;
  readonly active?: boolean;
  connect?(): LiveConnection;
  disconnect?(): LiveConnection;
  on(event: string, listener: (...args: any[]) => void): LiveConnection;
  off(event: string, listener: (...args: any[]) => void): LiveConnection;
  emit(event: string, ...args: any[]): unknown;
  timeout(ms: number): {
    emit(event: string, ...args: any[]): unknown;
    emitWithAck(event: string, ...args: any[]): Promise<any>;
  };
};
