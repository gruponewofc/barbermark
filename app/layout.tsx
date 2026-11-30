import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Barbermark | Gestão para barbearias",
  description: "Agenda, comandas e gestão da sua barbearia em um só app. Conheça a Barbermark.",
  icons: { icon: "/symbol-green.png" },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="pt-BR"><head>
    <link rel="preconnect" href="https://fonts.googleapis.com" />
    <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
    <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700;800;900&display=swap" />
  </head><body>{children}</body></html>;
}
