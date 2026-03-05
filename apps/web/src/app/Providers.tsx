"use client";

import { ToastProvider } from "@/components/Toast";
import { AuthGuard } from "@/components/AuthGuard";

/**
 * Providers — client-side context providers wrapper.
 *
 * layout.tsx is a Server Component (exports metadata), so client-only
 * providers like ToastProvider must live in a separate "use client" file.
 */
export function Providers({ children }: { children: React.ReactNode }) {
    return (
        <ToastProvider>
            <AuthGuard>{children}</AuthGuard>
        </ToastProvider>
    );
}
