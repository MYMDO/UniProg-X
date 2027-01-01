import { AlertTriangle, CheckCircle2, Info, XCircle } from 'lucide-react';

export type ToastKind = 'info' | 'success' | 'warn' | 'error';

export interface ToastItem {
    id: number;
    kind: ToastKind;
    message: string;
}

interface ToastContainerProps {
    toasts: ToastItem[];
    onDismiss: (id: number) => void;
}

const STYLES: Record<ToastKind, { border: string; text: string; Icon: typeof Info }> = {
    info: { border: 'border-[#00d4ff55]', text: 'text-[#00d4ff]', Icon: Info },
    success: { border: 'border-[#00ff8855]', text: 'text-[#00ff88]', Icon: CheckCircle2 },
    warn: { border: 'border-[#ffaa0055]', text: 'text-[#ffaa00]', Icon: AlertTriangle },
    error: { border: 'border-[#ff335566]', text: 'text-[#ff5572]', Icon: XCircle },
};

export function ToastContainer({ toasts, onDismiss }: ToastContainerProps) {
    if (toasts.length === 0) return null;

    return (
        <div className="fixed bottom-3 right-3 z-50 flex flex-col gap-1.5 max-w-xs pointer-events-none font-mono text-[11px]">
            {toasts.map((t) => {
                const { border, text, Icon } = STYLES[t.kind];
                return (
                    <button
                        key={t.id}
                        onClick={() => onDismiss(t.id)}
                        className={`pointer-events-auto flex items-center gap-2 px-3 py-2 rounded border ${border} bg-[#080f1aee] backdrop-blur text-left shadow-lg`}
                    >
                        <Icon className={`w-3.5 h-3.5 shrink-0 ${text}`} />
                        <span className="text-[#e8f4ff] leading-tight">{t.message}</span>
                    </button>
                );
            })}
        </div>
    );
}
