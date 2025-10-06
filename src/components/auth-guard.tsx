"use client";

import { useSession } from "next-auth/react";
import { usePathname, useRouter } from "next/navigation";
import { useEffect } from "react";

const publicPaths = ["/auth/login", "/auth/signup"];

export function AuthGuard({ children }: { children: React.ReactNode }) {
  const { data: session, status } = useSession();
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    console.log(
      "AuthGuard - Status:",
      status,
      "Session:",
      !!session,
      "Path:",
      pathname,
    );

    if (status === "loading") return; // Still loading

    const isPublicPath = publicPaths.includes(pathname);

    // Only redirect to login if not authenticated and not on public path
    if (!session && !isPublicPath) {
      console.log("AuthGuard - Redirecting to login");
      router.push("/auth/login");
      return;
    }

    // Don't auto-redirect from auth pages - let the auth pages handle their own redirects
    // This prevents conflicts with success messages and manual redirects
  }, [session, status, router, pathname]);

  // Show loading spinner while checking authentication
  if (status === "loading") {
    return (
      <div className="flex h-screen items-center justify-center">
        <div className="h-8 w-8 animate-spin rounded-full border-b-2 border-gray-900"></div>
      </div>
    );
  }

  // Show children if authenticated or on public paths
  if (session || publicPaths.includes(pathname)) {
    return <>{children}</>;
  }

  // This should not happen due to the redirect above, but just in case
  return null;
}
