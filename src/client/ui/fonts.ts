/**
 * ART-01 授权字体常量（Canvas 2D / SVG / 内联样式共用）
 * 仅本文件与 fonts.css 允许包含最后一级系统回退字体。
 */
export const FONT_DISPLAY = `'Source Han Serif SC', 'Noto Serif SC', Georgia, serif`;
export const FONT_TEXT = `'Zhuque Fangsong', 'Source Han Serif SC', Georgia, serif`;
export const FONT_UI = `'Source Han Sans SC', 'Noto Sans SC', system-ui, sans-serif`;
export const FONT_LATIN_DISPLAY = `'Bodoni Moda', 'Source Han Serif SC', Georgia, serif`;
export const FONT_LATIN_TEXT = `'EB Garamond', 'Zhuque Fangsong', Georgia, serif`;

let fontsReadyPromise: Promise<void> | null = null;

/** 在首次 Canvas 绘字前等待授权字体就绪（含超时保护，防止离线极端阻塞）。 */
export function waitForFonts(timeoutMs = 2500): Promise<void> {
  if (fontsReadyPromise) return fontsReadyPromise;
  if (typeof document === 'undefined' || !('fonts' in document)) {
    fontsReadyPromise = Promise.resolve();
    return fontsReadyPromise;
  }
  fontsReadyPromise = Promise.race([
    document.fonts.ready.then(() => undefined),
    new Promise<void>(resolve => setTimeout(resolve, timeoutMs)),
  ]);
  return fontsReadyPromise;
}
