/** Abstrakce linky k ponorce: sériový port nebo simulátor. TX smyčku a parser řeší `LinkSession`. */
export interface LinkHandlers {
  onData(bytes: Uint8Array): void;
  /** Chyba za běhu (ne chyba při otevírání – ta se vrací z `open`). */
  onError(message: string): void;
  /** Linka se zavřela jinak než voláním `close()` (např. vytažený USB kabel). */
  onClose(): void;
}

export interface Link {
  readonly simulated: boolean;
  /** Název portu pro zobrazení (COM5, /dev/ttyUSB0, „Simulátor“). */
  readonly portName: string;
  readonly baud: number | null;
  open(handlers: LinkHandlers): Promise<void>;
  /** Odmítne se při chybě zápisu. */
  write(bytes: Uint8Array): Promise<void>;
  close(): Promise<void>;
}
