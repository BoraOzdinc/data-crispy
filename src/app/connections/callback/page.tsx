"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { Button } from "~/components/ui/button";

export default function Callback() {
  const router = useRouter();

  useEffect(() => {
    // Redirect to connections page after a short delay
    const timer = setTimeout(() => {
      router.push("/connections");
    }, 3000);

    return () => clearTimeout(timer);
  }, [router]);

  return (
    <main className="flex min-h-screen flex-col items-center justify-center p-4">
      <div className="text-center">
        <h1 className="mb-4 text-2xl font-bold">Connection Setup Complete</h1>
        <p className="mb-6 text-gray-600">
          Your data source has been successfully connected. You will be
          redirected to your connections page shortly.
        </p>
        <Button onClick={() => router.push("/connections")}>
          Go to Connections
        </Button>
      </div>
    </main>
  );
}
