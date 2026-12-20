/**
 * Drawing for paper. What measures its own width on screen (the side view,
 * the map) would print at the screen's width and lose its right-hand end,
 * since the browser lays the page out for paper without telling a script
 * how wide the paper is. So each redraws itself for a page of about this
 * width just before printing, and the print styles fit whatever is left.
 */
import { useEffect, useState } from 'react';
import { flushSync } from 'react-dom';

/** The width of the text on A4 inside the browser's own margins, in CSS pixels, less a card's border. Letter is a little wider. */
export const PAPER_PX = 716;

/** True from just before the page is printed until it has been. */
export function usePrinting(): boolean {
  const [printing, setPrinting] = useState(false);
  useEffect(() => {
    // Drawn before the browser lays the page out for paper, not after: it does not wait.
    const before = () => flushSync(() => setPrinting(true));
    const after = () => setPrinting(false);
    window.addEventListener('beforeprint', before);
    window.addEventListener('afterprint', after);
    return () => {
      window.removeEventListener('beforeprint', before);
      window.removeEventListener('afterprint', after);
    };
  }, []);
  return printing;
}
