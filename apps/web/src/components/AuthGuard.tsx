"use client";

import { useEffect, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { getToken } from "@/lib/fetch";

/** Public routes that don't need authentication. */
const PUBLIC_PATHS = ["/login", "/register"];

/**
 * AuthGuard wraps the app layout and redirects unauthenticated
 * users to /login for any protected route.
 */
export function AuthGuard({ children }: { children: ReactNode }) {
    const pathname = usePathname();
    const router = useRouter();

    useEffect(() => {
        const token = getToken();
        const isPublic = PUBLIC_PATHS.some((p) => pathname.startsWith(p));

        if (!token && !isPublic) {
            router.replace(`/login?redirect=${encodeURIComponent(pathname)}`);
        }
    }, [pathname, router]);

    // For public pages, always render
    const isPublic = PUBLIC_PATHS.some((p) => pathname.startsWith(p));
    if (isPublic) return <>{children}</>;

    // For protected pages, only render if token exists
    const token = getToken();
    if (!token) return null; // will redirect via useEffect

    return <>{children}</>;
}
