import "~/styles/globals.css";

import { type Metadata } from "next";
import { Poppins } from "next/font/google";

import { AuthGuard } from "~/components/auth-guard";
import { AuthProvider } from "~/components/auth-provider";
import { ConditionalLayout } from "~/components/conditional-layout";
import { Toaster } from "~/components/ui/sonner";
import { TRPCReactProvider } from "~/trpc/react";

export const metadata: Metadata = {
  title: "Data Crispy",
  description: "Your data analysis companion",
  icons: [{ rel: "icon", url: "/favicon.ico" }],
};

const poppins = Poppins({
  subsets: ["latin"],
  weight: ["300", "400", "500", "600", "700"],
  variable: "--font-poppins",
});

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={`${poppins.variable}`}>
      <body>
        <TRPCReactProvider>
          <AuthProvider>
            <AuthGuard>
              <ConditionalLayout>{children}</ConditionalLayout>
            </AuthGuard>
          </AuthProvider>
        </TRPCReactProvider>
        <Toaster />
      </body>
    </html>
  );
}
