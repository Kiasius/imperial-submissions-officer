import type { Metadata } from "next";
import { headers } from "next/headers";
import { Geist, Geist_Mono } from "next/font/google";
import { APP_NAME } from "../lib/branding";
import "./globals.css";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

export async function generateMetadata(): Promise<Metadata> {
  const requestHeaders = await headers();
  const host = requestHeaders.get("x-forwarded-host") ?? requestHeaders.get("host") ?? "localhost:3000";
  const protocol = requestHeaders.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  const imageUrl = new URL("/og.png", `${protocol}://${host}`).toString();
  return {
    title: { default: APP_NAME, template: `%s · ${APP_NAME}` },
    description: "Private manuscript and journal submission management with immutable status history.",
    applicationName: APP_NAME,
    openGraph: {
      title: APP_NAME,
      description: "Every manuscript. Every decision. One reliable history.",
      type: "website",
      images: [{ url: imageUrl, width: 1200, height: 630, alt: `${APP_NAME} workbench preview` }],
    },
    twitter: {
      card: "summary_large_image",
      title: APP_NAME,
      description: "Every manuscript. Every decision. One reliable history.",
      images: [imageUrl],
    },
  };
}

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body className={`${geistSans.variable} ${geistMono.variable}`}>{children}</body>
    </html>
  );
}
