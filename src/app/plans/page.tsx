import Link from "next/link";
import { redirect } from "next/navigation";
import Markdown from "react-markdown";
import DataCrispy from "~/components/DataCrispyLogo";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "~/components/ui/card";
import { polar } from "~/lib/polar";
import { auth } from "~/server/auth";
const Plans = async () => {
  const session = await auth();

  if (!session?.user?.id) {
    redirect("/auth/login");
  }
  if (session?.user?.tier && session.user.tier !== "beta") {
    redirect("/profile");
  }
  const products = await polar.products.list({ isArchived: false });

  products.result.items.sort((a, b) => {
    const aType = a.prices[0]?.amountType;
    const bType = b.prices[0]?.amountType;
    if (aType === "free" && bType !== "free") return -1;
    if (aType !== "free" && bType === "free") return 1;
    if (aType === "free") return 0;
    const aPrice =
      a.prices[0] && "priceAmount" in a.prices[0] ? a.prices[0].priceAmount : 0;
    const bPrice =
      b.prices[0] && "priceAmount" in b.prices[0] ? b.prices[0].priceAmount : 0;
    return aPrice - bPrice;
  });

  return (
    <div className="flex min-h-screen w-full flex-col items-center justify-center gap-8 bg-background px-4 py-8 sm:px-6 md:px-12 lg:px-24 xl:px-60">
      {/* Logo and Header Section */}
      <div className="flex flex-col items-center gap-4 text-center sm:gap-6">
        <div className="flex items-center gap-2 sm:gap-4">
          <DataCrispy className="h-10 w-10 sm:h-12 sm:w-12 md:h-16 md:w-16" />
          <h1 className="text-2xl font-bold text-foreground sm:text-3xl md:text-4xl">
            Data Crispy
          </h1>
        </div>
        <div className="max-w-2xl px-4">
          <h2 className="mb-2 text-xl font-semibold text-foreground sm:text-2xl">
            Let&apos;s start by selecting a plan that works for you
          </h2>
          <p className="text-base text-muted-foreground sm:text-lg">
            Choose the perfect plan to unlock powerful data analytics and
            insights for your business
          </p>
        </div>
      </div>

      {/* Plans Section */}
      <div className="flex w-full max-w-6xl flex-col items-stretch justify-center gap-4 sm:gap-5 lg:flex-row">
        {products.result.items.map((product, index) => {
          const isMiddle = index === 1 && products.result.items.length > 1;
          return (
            <Card
              key={product.id}
              className={`relative flex w-full flex-col transition-shadow hover:shadow-lg lg:w-80 lg:flex-1 ${
                isMiddle ? "border-primary shadow-md" : ""
              }`}
            >
              {isMiddle && (
                <div className="absolute -top-3 right-4">
                  <Badge className="bg-primary text-primary-foreground">
                    Most Popular
                  </Badge>
                </div>
              )}
              <CardHeader>
                <CardTitle className="text-xl">{product.name}</CardTitle>
                <CardDescription className="text-lg font-semibold text-foreground">
                  {product.prices[0]?.amountType === "fixed"
                    ? `$${
                        (product.prices[0].priceAmount ?? 0) / 100
                      }/${product.prices[0].recurringInterval}`
                    : `${product.prices[0]?.amountType}`}
                </CardDescription>
              </CardHeader>
              <CardContent className="flex-1">
                <div className="prose prose-sm dark:prose-invert max-w-none text-muted-foreground">
                  <Markdown>{product.description}</Markdown>
                </div>
              </CardContent>
              <CardFooter>
                {session.user.tier === product.metadata.tier ? (
                  <p className="w-full text-center text-sm text-muted-foreground">
                    You already have this tier
                  </p>
                ) : (
                  <Button className="w-full" size="lg">
                    <Link
                      href={`/checkout?products=${product.id}&customerEmail=${session.user.email}&customerExternalId=${session.user.id}`}
                    >
                      Subscribe
                    </Link>
                  </Button>
                )}
              </CardFooter>
            </Card>
          );
        })}
      </div>
    </div>
  );
};

export default Plans;
