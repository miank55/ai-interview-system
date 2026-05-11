import type { Metadata } from "next";
import { Inter } from "next/font/google";
import "./globals.css";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
});

export const metadata: Metadata = {
  title: "AI Interview System | Powered by GPT-4o",
  description:
    "Resume-based AI technical interviewer. Upload your resume and get a personalised interview powered by GPT-4o.",
  keywords: ["AI interview", "resume", "GPT-4o", "technical interview", "career"],
  authors: [{ name: "AI Interview System" }],
  openGraph: {
    title: "AI Interview System | Powered by GPT-4o",
    description: "Personalised AI-driven technical interviews based on your resume.",
    type: "website",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={inter.variable}>
      <body
        className="antialiased"
        style={{ background: "#080B14", color: "#F0F4FF" }}
      >
        {children}
      </body>
    </html>
  );
}
