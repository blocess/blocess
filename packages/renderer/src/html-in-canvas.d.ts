// HTML-in-Canvas (Chrome 157 以降) のうち、使う分だけの型宣言。
export {};

declare global {
  interface HTMLCanvasElement {
    onpaint: ((event: Event) => void) | null;
    requestPaint(): void;
  }

  interface CanvasRenderingContext2D {
    /** 幅と高さを省くと device pixel の大きさで描かれるため、常に明示する。 */
    drawElementImage(element: Element, dx: number, dy: number, dw: number, dh: number): void;
  }
}
