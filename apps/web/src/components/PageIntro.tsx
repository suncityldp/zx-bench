import type { ReactNode } from 'react';

export default function PageIntro({ title, description, actions }: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
}) {
  return <header className="page-intro">
    <div className="page-intro-copy">
      <h1 className="workspace-heading">{title}</h1>
      {description && <p>{description}</p>}
    </div>
    {actions && <div className="page-intro-actions">{actions}</div>}
  </header>;
}
