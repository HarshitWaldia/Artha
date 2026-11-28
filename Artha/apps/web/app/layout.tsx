import type { Metadata } from "next";
import "./style.css";
import { AuthProvider } from "./auth-provider";

export const metadata: Metadata = { title: "Artha", description: "Your personal digital workspace" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <AuthProvider>{children}</AuthProvider>
      </body>
    </html>
  );
}
