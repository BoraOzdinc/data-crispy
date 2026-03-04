"use client";

import { AlertCircle, BarChart3, CheckCircle, Database, Sparkles } from "lucide-react";
import { signIn } from "next-auth/react";
import Link from "next/link";
import { useState } from "react";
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
import { Icons } from "~/components/ui/icons";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { Separator } from "~/components/ui/separator";
import { api } from "~/trpc/react";

export default function SignupPage() {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  const signupMutation = api.auth.signup.useMutation({
    onSuccess: async () => {
      setSuccess("✅ Account created successfully! Signing you in...");
      setError("");

      // After successful signup, automatically sign in the user with redirect
      try {
        await signIn("credentials", {
          email: email.trim().toLowerCase(),
          password,
          redirect: true,
          callbackUrl: "/plans",
        });

        // This code won't run if redirect is successful
      } catch {
        setSuccess("");
        setError(
          "Account created successfully, but automatic sign-in failed. Please try logging in manually.",
        );
      }
    },
    onError: (error) => {
      setError(
        error.message.includes("already exists")
          ? "An account with this email already exists. Please try logging in or use a different email."
          : error.message,
      );
      setSuccess("");
    },
  });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setSuccess("");

    // Client-side validation
    if (!name.trim()) {
      setError("Please enter your full name.");
      return;
    }

    if (!email.trim()) {
      setError("Please enter your email address.");
      return;
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setError("Please enter a valid email address.");
      return;
    }

    if (password.length < 8) {
      setError("Password must be at least 8 characters long.");
      return;
    }

    if (!/(?=.*[a-z])(?=.*[A-Z])(?=.*\d)/.test(password)) {
      setError(
        "Password must contain at least one uppercase letter, one lowercase letter, and one number.",
      );
      return;
    }

    if (password !== confirmPassword) {
      setError("Passwords don't match. Please check and try again.");
      return;
    }

    setIsLoading(true);
    signupMutation.mutate({
      name: name.trim(),
      email: email.trim().toLowerCase(),
      password,
    });
    setIsLoading(false);
  };

  const handleGoogleSignIn = async () => {
    setIsLoading(true);
    setError("");
    setSuccess("");

    try {
      const result = await signIn("google", {
        callbackUrl: "/dashboard",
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
    <div className="flex min-h-screen w-full">
      {/* Left Panel - Branding (hidden on mobile) */}
      <div className="hidden lg:flex lg:w-1/2 lg:flex-col lg:items-center lg:justify-center lg:gap-8 lg:bg-gradient-to-br lg:from-primary lg:to-primary/80 lg:p-12">
        <div className="flex flex-col items-center gap-4">
          <DataCrispy className="h-20 w-20 fill-primary-foreground" />
          <h1 className="text-4xl font-bold text-primary-foreground">
            DataCrispy
          </h1>
        </div>
        <p className="max-w-md text-center text-lg text-primary-foreground/80">
          Start analyzing your data in minutes
        </p>
        <div className="flex max-w-md flex-col gap-4">
          <div className="flex items-center gap-3 text-primary-foreground/90">
            <BarChart3 className="h-5 w-5 shrink-0" />
            <span>Powerful analytics and visualizations</span>
          </div>
          <div className="flex items-center gap-3 text-primary-foreground/90">
            <Database className="h-5 w-5 shrink-0" />
            <span>Connect to any data source seamlessly</span>
          </div>
          <div className="flex items-center gap-3 text-primary-foreground/90">
            <Sparkles className="h-5 w-5 shrink-0" />
            <span>AI-powered insights at your fingertips</span>
          </div>
        </div>
      </div>

      {/* Right Panel - Form */}
      <div className="flex w-full flex-col items-center justify-center px-4 lg:w-1/2">
        {/* Mobile Logo */}
        <div className="mb-6 flex flex-col items-center gap-2 lg:hidden">
          <DataCrispy className="h-12 w-12 fill-foreground" />
          <span className="text-xl font-bold text-foreground">DataCrispy</span>
        </div>

        <div className="mx-auto flex w-full flex-col justify-center space-y-6 sm:w-[400px]">
          <div className="flex flex-col space-y-2 text-center">
            <h1 className="text-2xl font-semibold tracking-tight text-foreground">
              Create an account
            </h1>
            <p className="text-sm text-muted-foreground">
              Enter your details below to create your account
            </p>
          </div>

          <Card className="border-border bg-card">
            <CardHeader className="space-y-1">
              <CardTitle className="text-center text-2xl text-card-foreground">
                Sign up
              </CardTitle>
              <CardDescription className="text-center">
                Choose your preferred sign up method
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {/* Google Sign In */}
              <Button
                variant="outline"
                onClick={handleGoogleSignIn}
                disabled={isLoading || signupMutation.isPending}
                className="w-full"
              >
                {isLoading ? (
                  <Icons.spinner className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <Icons.google className="mr-2 h-4 w-4" />
                )}
                Continue with Google
              </Button>

              <div className="relative">
                <div className="absolute inset-0 flex items-center">
                  <Separator className="w-full" />
                </div>
                <div className="relative flex justify-center text-xs uppercase">
                  <span className="bg-card px-2 text-muted-foreground">
                    Or continue with
                  </span>
                </div>
              </div>

              {/* Credentials Sign Up */}
              <form onSubmit={handleSubmit} className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="name">Full Name</Label>
                  <Input
                    id="name"
                    type="text"
                    placeholder="Full Name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    required
                    disabled={isLoading || signupMutation.isPending}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="email">Email</Label>
                  <Input
                    id="email"
                    type="email"
                    placeholder="Email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    required
                    disabled={isLoading || signupMutation.isPending}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="password">Password</Label>
                  <Input
                    id="password"
                    type="password"
                    placeholder="Password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    disabled={isLoading || signupMutation.isPending}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="confirmPassword">Confirm Password</Label>
                  <Input
                    id="confirmPassword"
                    type="password"
                    placeholder="Confirm Password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    required
                    disabled={isLoading || signupMutation.isPending}
                  />
                </div>

                {error && (
                  <Alert variant="destructive">
                    <AlertCircle className="h-4 w-4" />
                    <AlertDescription>{error}</AlertDescription>
                  </Alert>
                )}

                {success && (
                  <Alert className="border-green-200 bg-green-50 text-green-800">
                    <CheckCircle className="h-4 w-4" />
                    <AlertDescription>{success}</AlertDescription>
                  </Alert>
                )}

                <Button
                  type="submit"
                  className="w-full"
                  disabled={isLoading || signupMutation.isPending}
                >
                  {(isLoading || signupMutation.isPending) && (
                    <Icons.spinner className="mr-2 h-4 w-4 animate-spin" />
                  )}
                  Create Account
                </Button>
              </form>

              <div className="text-center text-sm">
                <span className="text-muted-foreground">
                  Already have an account?{" "}
                </span>
                <Link
                  href="/auth/login"
                  className="hover:text-primary underline underline-offset-4"
                >
                  Sign in
                </Link>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
