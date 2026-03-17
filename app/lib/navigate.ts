// Navigation in embedded Shopify apps MUST use Remix's useNavigate() hook.
// This ensures client-side navigation so App Bridge can inject session tokens
// into loader fetch requests. Full-page navigations (window.location) break auth.
//
// Usage: import { useNavigate } from "@remix-run/react"; const navigate = useNavigate();
