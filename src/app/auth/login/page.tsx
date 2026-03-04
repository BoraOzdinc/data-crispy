"use client";

import { AlertCircle, BarChart3, CheckCircle, Database, Loader2, Sparkles } from "lucide-react";
import { signIn } from "next-auth/react";
import Link from "next/link";
import { useState } from "react";
import { FaGoogle } from "react-icons/fa";
import DataCrispy from "~/components/DataCrispyLogo";
import { Alert, AlertDescription } from "~/components/ui/alert";
import { Button } from "~/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "~/components/ui/card";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { Separator } from "~/components/ui/separator";

export default function LoginPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  const handleCredentialsSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoading(true);
    setError("");
    setSuccess("");

    try {
      const result = await signIn("credentials", {
        email,
        password,
        redirect: true,
        callbackUrl: "/chat/new",
      });

      // This code will only run if redirect is false and there's an error
      if (result?.error) {
        if (result.error === "CredentialsSignin") {
          setError(
            "Invalid email or password. Please check your credentials and try again.",
          );
        } else {
          setError("Authentication failed. Please try again.");
        }
      } else {
        setSuccess("✅ Sign in successful! Redirecting to dashboard...");
      }
    } catch {
      setError(
        "Something went wrong. Please check your internet connection and try again.",
      );
    } finally {
      setIsLoading(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setIsLoading(true);
    setError("");
    setSuccess("");

    try {
      const result = await signIn("google", {
        callbackUrl: "/chat/new",
        redirect: true,
      });

      // If redirect is false, handle the result
      if (result?.error) {
        setError("Failed to sign in with Google. Please try again.");
        setIsLoading(false);
      }
    } catch {
      setError(
        "Failed to sign in with Google. Please check your internet connection.",
      );
      setIsLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen">
      {/* Left branding panel - hidden on mobile */}
      <div className="from-primary via-primary/90 to-primary/80 hidden flex-col justify-between bg-gradient-to-br p-12 lg:flex lg:w-1/2">
        <div>
          <div className="flex items-center gap-3">
            <DataCrispy className="h-10 w-10 fill-primary-foreground" />
            <span className="text-primary-foreground text-2xl font-bold tracking-tight">
              DataCrispy
            </span>
          </div>
        </div>

        <div className="space-y-6">
          <h1 className="text-primary-foreground text-4xl font-bold leading-tight tracking-tight">
            Your AI-powered
            <br />
            data analysis companion
          </h1>
          <p className="text-primary-foreground/80 max-w-md text-lg">
            Transform raw data into actionable insights with the power of
            artificial intelligence.
          </p>

          <div className="space-y-4 pt-4">
            <div className="flex items-center gap-3">
              <div className="bg-primary-foreground/10 flex h-10 w-10 shrink-0 items-center justify-center rounded-lg">
                <Database className="text-primary-foreground h-5 w-5" />
              </div>
              <div>
                <p className="text-primary-foreground font-medium">
                  Connect any data source
                </p>
                <p className="text-primary-foreground/70 text-sm">
                  Upload CSVs, connect databases, or paste data directly
                </p>
              </div>
            </div>

            <div className="flex items-center gap-3">
              <div className="bg-primary-foreground/10 flex h-10 w-10 shrink-0 items-center justify-center rounded-lg">
                <Sparkles className="text-primary-foreground h-5 w-5" />
              </div>
              <div>
                <p className="text-primary-foreground font-medium">
                  AI-driven analysis
                </p>
                <p className="text-primary-foreground/70 text-sm">
                  Ask questions in plain English and get instant answers
                </p>
              </div>
            </div>

            <div className="flex items-center gap-3">
              <div className="bg-primary-foreground/10 flex h-10 w-10 shrink-0 items-center justify-center rounded-lg">
                <BarChart3 className="text-primary-foreground h-5 w-5" />
              </div>
              <div>
                <p className="text-primary-foreground font-medium">
                  Beautiful visualizations
                </p>
                <p className="text-primary-foreground/70 text-sm">
                  Auto-generate charts, graphs, and dashboards
                </p>
              </div>
            </div>
          </div>
        </div>

        <p className="text-primary-foreground/50 text-sm">
          &copy; {new Date().getFullYear()} DataCrispy. All rights reserved.
        </p>
      </div>

      {/* Right form panel */}
      <div className="bg-background flex w-full flex-col items-center justify-center px-4 py-12 lg:w-1/2">
        {/* Mobile logo - hidden on lg and above */}
        <div className="mb-8 flex items-center gap-2 lg:hidden">
          <DataCrispy className="h-8 w-8" />
          <span className="text-foreground text-xl font-bold">DataCrispy</span>
        </div>

        <div className="mx-auto flex w-full flex-col justify-center space-y-6 sm:w-[400px]">
          <div className="flex flex-col space-y-2 text-center">
            <h1 className="text-foreground text-2xl font-semibold tracking-tight">
              Welcome back
            </h1>
            <p className="text-muted-foreground text-sm">
              Enter your credentials to sign in to your account
            </p>
          </div>

          <Card>
            <CardHeader className="space-y-1">
              <CardTitle className="text-center text-2xl">Sign in</CardTitle>
              <CardDescription className="text-center">
                Choose your preferred sign in method
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {/* Google Sign In */}
              <Button
                variant="outline"
                onClick={handleGoogleSignIn}
                disabled={isLoading}
                className="w-full"
              >
                {isLoading ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <FaGoogle className="mr-2 h-4 w-4" />
                )}
                Continue with Google
              </Button>

              <div className="relative">
                <div className="absolute inset-0 flex items-center">
                  <Separator className="w-full" />
                </div>
                <div className="relative flex justify-center text-xs uppercase">
                  <span className="bg-card text-muted-foreground px-2">
                    Or continue with
                  </span>
                </div>
              </div>

              {/* Credentials Sign In */}
              <form onSubmit={handleCredentialsSignIn} className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="email">Email</Label>
                  <Input
                    id="email"
                    type="email"
                    placeholder="name@example.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    required
                    disabled={isLoading}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="password">Password</Label>
                  <Input
                    id="password"
                    type="password"
                    placeholder="Enter your password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    disabled={isLoading}
                  />
                </div>

                {error && (
                  <Alert variant="destructive">
                    <AlertCircle className="h-4 w-4" />
                    <AlertDescription>{error}</AlertDescription>
                  </Alert>
                )}

                {success && (
                  <Alert className="border-green-200 bg-green-50 text-green-800 dark:border-green-800 dark:bg-green-950 dark:text-green-200">
                    <CheckCircle className="h-4 w-4" />
                    <AlertDescription>{success}</AlertDescription>
                  </Alert>
                )}

                <Button type="submit" className="w-full" disabled={isLoading}>
                  {isLoading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                  Sign In
                </Button>
              </form>

              <div className="text-center text-sm">
                <span className="text-muted-foreground">
                  Don&apos;t have an account?{" "}
                </span>
                <Link
                  href="/auth/signup"
                  className="text-primary hover:text-primary/80 underline underline-offset-4"
                >
                  Sign up
                </Link>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
