import type { ReactNode } from 'react';

type Props = { eyebrow: string; title: string; description: string; action?: ReactNode };

export default function ServicePageHeading({ eyebrow, title, description, action }: Props) {
    return (
        <div className="page-heading service-page-heading">
            <div className="service-page-heading-copy">
                <span className="eyebrow">{eyebrow}</span>
                <h1>{title}</h1>
                <p>{description}</p>
            </div>
            {action && <div className="service-page-heading-action">{action}</div>}
        </div>
    );
}
