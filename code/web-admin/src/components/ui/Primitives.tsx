import type { ButtonHTMLAttributes, CSSProperties, ReactNode, RefObject } from 'react';
import { ComponentErrorBoundary, withErrorBoundary } from './ErrorBoundary.tsx';

export type ButtonVariant = 'default' | 'sky' | 'charcoal' | 'coral';

export function Button({
  variant = 'default',
  type = 'button',
  className = '',
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant }) {
  const variantClass = variant === 'default' ? 'btn' : `btn btn-${variant}`;
  return (
    <button type={type} className={`${variantClass} ${className}`.trim()} {...rest}>
      {children}
    </button>
  );
}

export type BadgeTone = 'sky' | 'mint' | 'coral' | 'peach';

export function Badge({ tone = 'sky', children }: { tone?: BadgeTone; children: ReactNode }) {
  return <span className={`badge badge-${tone}`}>{children}</span>;
}

export type CardTone = 'default' | 'mint' | 'warm';

function CardBase({
  tone = 'default',
  style,
  className = '',
  children,
}: {
  tone?: CardTone;
  style?: CSSProperties;
  className?: string;
  children: ReactNode;
}) {
  const toneClass = tone === 'default' ? 'card' : `card card-${tone}`;
  return (
    <article className={`${toneClass} ${className}`.trim()} style={style}>
      {children}
    </article>
  );
}

export const Card = withErrorBoundary(CardBase, 'Card');

function KpiCardBase({
  label,
  value,
  badgeText,
  badgeTone = 'sky',
  cardTone = 'default',
}: {
  label: string;
  value: string;
  badgeText: string;
  badgeTone?: BadgeTone;
  cardTone?: CardTone;
}) {
  return (
    <Card tone={cardTone}>
      <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', fontWeight: 600 }}>{label}</div>
      <div className="tabular-money" style={{ fontSize: '1.5rem', fontWeight: 800, marginBlock: '0.3rem' }}>
        {value}
      </div>
      <Badge tone={badgeTone}>{badgeText}</Badge>
    </Card>
  );
}

export const KpiCard = withErrorBoundary(KpiCardBase, 'KpiCard');

export interface TableColumn<T> {
  key: string;
  header: string;
  isRowHeader?: boolean;
  isMoney?: boolean;
  render: (row: T) => ReactNode;
}

export function DataTable<T>({
  ariaLabel,
  columns,
  rows,
  rowKey,
}: {
  ariaLabel: string;
  columns: TableColumn<T>[];
  rows: T[];
  rowKey: (row: T) => string;
}) {
  return (
    <ComponentErrorBoundary componentName={`DataTable (${ariaLabel})`}>
      <div tabIndex={0} role="region" aria-label={ariaLabel} className="table-wrapper">
        <table>
          <thead>
            <tr>
              {columns.map((col) => (
                <th key={col.key}>{col.header}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={rowKey(row)}>
                {columns.map((col) => {
                  const cls = col.isMoney ? 'tabular-money' : undefined;
                  return col.isRowHeader ? (
                    <th key={col.key} className={cls}>
                      {col.render(row)}
                    </th>
                  ) : (
                    <td key={col.key} className={cls}>
                      {col.render(row)}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </ComponentErrorBoundary>
  );
}

function JsonModalBase({
  dialogRef,
  title,
  json,
  onClose,
}: {
  dialogRef: RefObject<HTMLDialogElement | null>;
  title: string;
  json: string;
  onClose: () => void;
}) {
  return (
    <dialog ref={dialogRef} aria-labelledby="probeTitle">
      <h3 id="probeTitle" style={{ marginBlock: '0 0.5rem' }}>
        {title}
      </h3>
      <pre className="tabular-money" style={{ background: 'var(--bg-subtle)', padding: '0.75rem', borderRadius: 8, overflow: 'auto' }}>
        {json}
      </pre>
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginBlockStart: '0.85rem' }}>
        <Button variant="charcoal" onClick={onClose}>
          Close
        </Button>
      </div>
    </dialog>
  );
}

export const JsonModal = withErrorBoundary(JsonModalBase, 'JsonModal');
