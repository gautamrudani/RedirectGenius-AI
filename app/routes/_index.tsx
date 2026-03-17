import { redirect } from "@remix-run/node";
import type { LoaderFunctionArgs } from "@remix-run/node";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const url = new URL(request.url);
  console.log("[_index.tsx] Root request, redirecting to /app with params:", url.search);
  return redirect(`/app${url.search}`);
};
