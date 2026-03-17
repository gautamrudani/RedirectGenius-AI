import { useState } from "react";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "@remix-run/node";
import { json, redirect } from "@remix-run/node";
import { Form, useActionData, useLoaderData } from "@remix-run/react";
import { login } from "../../shopify.server";
import indexStyles from "./styles.module.css";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const errors = { shop: undefined as string | undefined };

  const url = new URL(request.url);
  const shop = url.searchParams.get("shop");
  if (shop) {
    throw await login(request);
  }

  return json({ showForm: Boolean(shop), errors });
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const errors = { shop: undefined as string | undefined };
  const formData = await request.formData();
  const shop = String(formData.get("shop") ?? "").trim();

  if (!shop) {
    errors.shop = "Please enter a shop domain.";
    return json({ errors });
  }

  const shopDomain = shop.includes(".myshopify.com") ? shop : `${shop}.myshopify.com`;
  const url = new URL(request.url);
  url.searchParams.set("shop", shopDomain);

  try {
    return await login(new Request(url.toString()));
  } catch (error) {
    if (error instanceof Response) throw error;
    errors.shop = String(error);
    return json({ errors });
  }
};

export default function Auth() {
  const loaderData = useLoaderData<typeof loader>();
  const actionData = useActionData<typeof action>();
  const [shop, setShop] = useState("");
  const errors = (actionData as any)?.errors ?? (loaderData as any)?.errors ?? {};

  return (
    <div className={indexStyles.index}>
      <div className={indexStyles.content}>
        <h1 className={indexStyles.heading}>Sign in</h1>
        <p className={indexStyles.text}>
          Enter your Shopify store's domain to get started.
        </p>
        <Form className={indexStyles.form} method="post">
          <label className={indexStyles.label} htmlFor="shop">
            Shop domain
          </label>
          <input
            className={indexStyles.input}
            type="text"
            name="shop"
            id="shop"
            placeholder="my-shop-domain.myshopify.com"
            value={shop}
            onChange={(e) => setShop(e.target.value)}
          />
          {errors?.shop && (
            <p className={indexStyles.error}>{errors.shop}</p>
          )}
          <button className={indexStyles.button} type="submit">
            Sign in
          </button>
        </Form>
      </div>
    </div>
  );
}

