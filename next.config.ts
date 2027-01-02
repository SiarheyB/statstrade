import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // ccxt is a large server-only library that ships CJS/optional deps the
  // bundler cannot resolve (e.g. protobufjs). Keep it external so it is
  // required from node_modules at runtime instead of being bundled.
  // bcrypt — нативный аддон (.node), его тоже нельзя бандлить.
  serverExternalPackages: ["ccxt", "bcrypt"],
  // gzip на ответы Next. Ответы карты ордеров — это десятки тысяч чисел в JSON
  // (сетка heatmap + кластеры футпринта), они жмутся в разы. На проде перед
  // приложением стоит nginx (deploy/nginx), но он проксирует как есть и своего
  // сжатия для проксируемых ответов не делает.
  compress: true,
  // The proxy adds a per-response script nonce for rendered pages.
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          // Запрет встраивания в чужие iframe (кликджекинг).
          { key: "X-Frame-Options", value: "DENY" },
          // Не угадывать MIME-типы.
          { key: "X-Content-Type-Options", value: "nosniff" },
          // Не сливать полный URL (с токенами в query) внешним сайтам.
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          // Браузерные API, которые приложению не нужны.
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
          // HSTS: наружу приложение доступно только через HTTPS-туннель
          // (Tailscale Funnel / Cloudflare), заголовок закрепляет это в браузере.
          { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
        ],
      },
    ];
  },
};

export default nextConfig;
