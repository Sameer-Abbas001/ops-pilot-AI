/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  devIndicators: false,
  async redirects() {
    if (process.env.NEXT_PUBLIC_CHAT_ONLY !== "true") return [];
    const sources = process.env.NEXT_PUBLIC_SHOW_FULL_SITE === "true"
      ? ["/login", "/register"]
      : ["/", "/login", "/register", "/profile"];
    return sources.map((source) => ({
      source,
      destination: "/chat",
      permanent: false,
    }));
  },
  env: {
    NEXT_PUBLIC_API_URL:
      process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000",
  },
};

export default nextConfig;
