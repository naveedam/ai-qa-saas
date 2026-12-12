import type { ReactNode } from 'react';
import { ShieldCheck } from 'lucide-react';
import { Card } from './ui';

export function AuthShell({ title, subtitle, children, footer }: { title: string; subtitle?: string; children: ReactNode; footer?: ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center px-4 py-10">
      <div className="mb-6 flex items-center gap-2"><ShieldCheck className="h-7 w-7 text-primary" /><span className="text-xl font-semibold">QA Pilot</span></div>
      <Card className="w-full max-w-md p-6">
        <h1 className="text-xl font-semibold">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p>}
        <div className="mt-5 space-y-4">{children}</div>
      </Card>
      {footer && <div className="mt-4 text-sm text-muted-foreground">{footer}</div>}
      <p className="mt-8 text-xs text-muted-foreground">Build faster with AI. Ship with confidence.</p>
    </div>
  );
}
