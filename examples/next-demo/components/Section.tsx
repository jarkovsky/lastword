import type { ReactNode } from 'react';

export function Section({ title, intro, children }: { title: string; intro: string; children: ReactNode }) {
  return (
    <section className="section">
      <h2>{title}</h2>
      <p className="muted">{intro}</p>
      {children}
    </section>
  );
}
