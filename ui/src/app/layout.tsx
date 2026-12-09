import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "SB Airlines · Live Call Monitor",
  description: "Live transcript and customer profile for the Baggy baggage assistant",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body className="antialiased">{children}</body>
    </html>
  );
}
