import Link from "next/link";
import { redirect } from "next/navigation";
import Markdown from "react-markdown";
import DataCrispy from "~/components/DataCrispyLogo";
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
  console.log(session);

  if (!session?.user?.id) {
    redirect("/auth/login");
  }
  if (session?.user?.tier) {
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
    <div className="flex min-h-screen w-full flex-col items-center justify-center gap-8 px-60">
      {/* Logo and Header Section */}
      <div className="flex flex-col items-center gap-6 text-center">
        <div className="flex items-center gap-4">
          <DataCrispy className="h-16 w-16" />
          <h1 className="text-4xl font-bold text-gray-900">Data Crispy</h1>
        </div>
        <div className="max-w-2xl">
          <h2 className="mb-2 text-2xl font-semibold text-gray-800">
            Let&apos;s start by selecting a plan that works for you
          </h2>
          <p className="text-lg text-gray-600">
            Choose the perfect plan to unlock powerful data analytics and
            insights for your business
          </p>
        </div>
      </div>

      {/* Plans Section */}
      <div className="flex w-full max-w-6xl flex-row items-stretch justify-center gap-5">
        {products.result.items.map((product) => {
          return (
            <Card key={product.id} className="flex w-80 flex-1 flex-col">
              <CardHeader>
                <CardTitle>{product.name}</CardTitle>
                <CardDescription>
                  {product.prices[0]?.amountType === "fixed"
                    ? `$${
                        (product.prices[0].priceAmount ?? 0) / 100
                      }/${product.prices[0].recurringInterval}`
                    : `${product.prices[0]?.amountType}`}
                </CardDescription>
              </CardHeader>
              <CardContent className="flex-1">
                <Markdown>{product.description}</Markdown>
              </CardContent>
              <CardFooter>
                {session.user.tier === product.metadata.tier ? (
                  <p>You already have this tier</p>
                ) : (
                  <Button>
                    <Link
                      href={`/checkout?products=${product.id}&customerEmail=${session.user.email}&customerExternalId=${session.user.id}&successUrl=/success?checkout_id={CHECKOUT_ID}`}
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
