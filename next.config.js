/** @type {import("next").NextConfig} */
const nextConfig = {
  output: "standalone",
  images: {
    unoptimized: true,
    remotePatterns: [
      { protocol: "https", hostname: "ik.imagekit.io" },
      { protocol: "https", hostname: "lh3.googleusercontent.com" },
    ],
  },
  experimental: {
    serverComponentsExternalPackages: ["mongodb", "razorpay"],
  },
  // This is the admin control panel — it must never be embeddable in a third-party page
  // (clickjacking), and its API must not be readable cross-origin. The scaffold shipped with
  // `X-Frame-Options: ALLOWALL` + `frame-ancestors *` + `Access-Control-Allow-Origin: *`;
  // those are wrong for an admin surface. CORS for the API is handled per-response in
  // app/api/[[...path]]/route.js (CORS_ORIGINS), which is the place to narrow it further.
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Content-Security-Policy", value: "frame-ancestors 'none';" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        ],
      },
    ]
  },
}

module.exports = nextConfig

