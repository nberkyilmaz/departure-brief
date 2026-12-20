import type { ReactNode } from 'react';

/**
 * How every page opens, as a chart sheet is titled: what it is in small
 * capitals, its name in the serif, and a line on how to read it. One shape,
 * so moving between pages never changes where the eye starts.
 */
export function PageHead({ eyebrow, title, aside, children }: { eyebrow: ReactNode; title: ReactNode; aside?: ReactNode; children?: ReactNode }) {
  return (
    <header className="page-head">
      <div className="page-head-top">
        <div className="page-head-title">
          <p className="eyebrow">{eyebrow}</p>
          <h2>{title}</h2>
        </div>
        {aside && <div className="page-head-aside">{aside}</div>}
      </div>
      {children && <div className="page-lede">{children}</div>}
    </header>
  );
}
