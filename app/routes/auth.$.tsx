import type { LoaderFunctionArgs } from "@remix-run/node";
import { authenticate } from "../shopify.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const url = new URL(request.url);
  console.log("[auth.$.tsx] incoming:", url.pathname + url.search);
  try {
    await authenticate.admin(request);
    console.log("[auth.$.tsx] authenticate.admin completed (null return)");
    return null;
  } catch (thrown) {
    console.log("[auth.$.tsx] authenticate.admin threw:", thrown instanceof Response ? `Response ${thrown.status} location=${thrown.headers.get("location") || "(none)"}` : thrown);
    throw thrown;
  }
};
