/**
 * Shopify Admin GraphQL helpers for URL Redirects, Products, Collections, Pages.
 *
 * All GraphQL calls go through shopifyGraphql() which:
 *   - Retries on THROTTLED errors with exponential backoff (max 3 retries: 2s, 4s, 8s)
 *   - Adds a 1-second cooldown when the cost bucket is >80% consumed
 */

interface ShopifyRedirect {
  id: string;
  path: string;
  target: string;
}

interface ShopifyProduct {
  id: string;
  handle: string;
  title: string;
}

interface ShopifyCollection {
  id: string;
  handle: string;
  title: string;
}

interface ShopifyPage {
  id: string;
  handle: string;
  title: string;
}

// ==================== GRAPHQL RETRY WRAPPER ====================

/**
 * Execute a Shopify Admin GraphQL query/mutation with automatic retry on throttling.
 * Reads throttle status from response extensions and backs off proactively.
 */
async function shopifyGraphql(
  admin: any,
  query: string,
  variables?: Record<string, unknown>,
  maxRetries = 3
): Promise<any> {
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const res = await admin.graphql(
      query,
      variables ? { variables } : undefined
    );
    const data = await res.json();

    // Check for THROTTLED error in the GraphQL errors array
    const throttledError = (data.errors ?? []).find(
      (e: any) =>
        e.extensions?.code === "THROTTLED" ||
        e.message?.toLowerCase().includes("throttled")
    );

    if (throttledError) {
      if (attempt >= maxRetries) {
        throw new Error(`Shopify GraphQL throttled after ${maxRetries} retries.`);
      }
      const delay = Math.pow(2, attempt + 1) * 1_000; // 2s, 4s, 8s
      console.warn(
        `[shopify-api] THROTTLED on attempt ${attempt + 1}. Retrying in ${delay}ms...`
      );
      await new Promise((r) => setTimeout(r, delay));
      continue;
    }

    // Proactively slow down when <20% of the cost bucket remains
    const throttleStatus = data.extensions?.cost?.throttleStatus;
    if (
      throttleStatus &&
      throttleStatus.currentlyAvailable < throttleStatus.maximumAvailable * 0.2
    ) {
      await new Promise((r) => setTimeout(r, 1_000));
    }

    return data;
  }

  throw new Error("Shopify GraphQL: max retries exceeded.");
}

// ==================== REDIRECTS ====================

export async function shopifyCreateRedirect(
  admin: any,
  sourcePath: string,
  targetPath: string
): Promise<ShopifyRedirect> {
  const mutation = `
    mutation urlRedirectCreate($urlRedirect: UrlRedirectInput!) {
      urlRedirectCreate(urlRedirect: $urlRedirect) {
        urlRedirect { id legacyResourceId path target }
        userErrors { field message }
      }
    }
  `;

  const data = await shopifyGraphql(admin, mutation, {
    urlRedirect: { path: sourcePath, target: targetPath },
  });

  const { urlRedirect, userErrors } = data.data?.urlRedirectCreate ?? {};
  if (userErrors?.length > 0) throw new Error(userErrors[0].message);
  return {
    id: urlRedirect.legacyResourceId,
    path: urlRedirect.path,
    target: urlRedirect.target,
  };
}

export async function shopifyDeleteRedirect(
  admin: any,
  shopifyRedirectId: string
): Promise<void> {
  const mutation = `
    mutation urlRedirectDelete($id: ID!) {
      urlRedirectDelete(id: $id) {
        deletedUrlRedirectId
        userErrors { field message }
      }
    }
  `;
  const gid = `gid://shopify/UrlRedirect/${shopifyRedirectId}`;
  const data = await shopifyGraphql(admin, mutation, { id: gid });
  const { userErrors } = data.data?.urlRedirectDelete ?? {};
  if (userErrors?.length > 0) throw new Error(userErrors[0].message);
}

export async function shopifyListRedirects(
  admin: any,
  limit = 250
): Promise<ShopifyRedirect[]> {
  const query = `
    query getRedirects($first: Int!) {
      urlRedirects(first: $first) {
        edges {
          node { id legacyResourceId path target }
        }
      }
    }
  `;
  const data = await shopifyGraphql(admin, query, { first: limit });
  return (data.data?.urlRedirects?.edges ?? []).map((e: any) => ({
    id: e.node.legacyResourceId,
    path: e.node.path,
    target: e.node.target,
  }));
}

// ==================== PRODUCTS ====================

export async function shopifyGetProducts(
  admin: any,
  limit = 250
): Promise<ShopifyProduct[]> {
  const query = `
    query getProducts($first: Int!) {
      products(first: $first) {
        edges { node { id legacyResourceId handle title } }
      }
    }
  `;
  const data = await shopifyGraphql(admin, query, { first: limit });
  return (data.data?.products?.edges ?? []).map((e: any) => ({
    id: e.node.legacyResourceId,
    handle: e.node.handle,
    title: e.node.title,
  }));
}

// ==================== COLLECTIONS ====================

export async function shopifyGetCollections(
  admin: any,
  limit = 250
): Promise<ShopifyCollection[]> {
  const query = `
    query getCollections($first: Int!) {
      collections(first: $first) {
        edges { node { id legacyResourceId handle title } }
      }
    }
  `;
  const data = await shopifyGraphql(admin, query, { first: limit });
  return (data.data?.collections?.edges ?? []).map((e: any) => ({
    id: e.node.legacyResourceId,
    handle: e.node.handle,
    title: e.node.title,
  }));
}

// ==================== PAGES ====================

export async function shopifyGetPages(
  admin: any,
  limit = 250
): Promise<ShopifyPage[]> {
  const query = `
    query getPages($first: Int!) {
      pages(first: $first) {
        edges { node { id handle title } }
      }
    }
  `;
  const data = await shopifyGraphql(admin, query, { first: limit });
  return (data.data?.pages?.edges ?? []).map((e: any) => ({
    id: e.node.id.split("/").pop(),
    handle: e.node.handle,
    title: e.node.title,
  }));
}

/**
 * Get all available destination paths in the store.
 * Used for Autocomplete suggestions and AI input context.
 */
export async function getAllStorePaths(admin: any): Promise<string[]> {
  const [products, collections, pages] = await Promise.all([
    shopifyGetProducts(admin, 250),
    shopifyGetCollections(admin, 250),
    shopifyGetPages(admin, 250),
  ]);

  return [
    "/",
    ...products.map((p) => `/products/${p.handle}`),
    ...collections.map((c) => `/collections/${c.handle}`),
    ...pages.map((p) => `/pages/${p.handle}`),
  ];
}
