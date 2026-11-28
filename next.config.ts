import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // раздел «Скупка» переехал в «Рынок»
  async redirects() {
    return [
      { source: "/buyback", destination: "/market/search", permanent: false },
      { source: "/buyback/rating", destination: "/market/results", permanent: false },
      { source: "/buyback/sources", destination: "/market/sources", permanent: false },
      { source: "/buyback/:id", destination: "/market/search/:id", permanent: false },
    ];
  },
  // заголовки безопасности: страницы CRM нельзя встроить в чужой сайт, браузер не угадывает тип файлов,
  // адрес CRM не уходит на сторонние сайты, только HTTPS
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "same-origin" },
          { key: "Permissions-Policy", value: "geolocation=(), microphone=(), payment=()" },
          { key: "Strict-Transport-Security", value: "max-age=31536000" },
        ],
      },
    ];
  },
  poweredByHeader: false,
  experimental: {
    // фото к заказу загружаются через server actions
    serverActions: { bodySizeLimit: "25mb" },
  },
};

export default nextConfig;
