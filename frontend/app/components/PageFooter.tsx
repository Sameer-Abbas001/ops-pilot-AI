"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

export default function PageFooter() {
  const pathname = usePathname();

  return (
    <footer className="site-footer">
      <div className="footer-inner">
        <div className="flex flex-wrap items-center gap-2">
          <span>ops-pilot v0.1.0</span>
          <span className="footer-rule" aria-hidden="true" />
          <span>
            Created by{" "}
            <a
              href="mailto:sanagsa2028@gmail.com"
              className="text-chrome hover:text-plasma transition-colors"
            >
              Sameer Abbas
            </a>
          </span>
          <span className="footer-rule" aria-hidden="true" />
          <span>Apache 2.0 License</span>
        </div>
        <div className="flex items-center gap-4">
          {pathname !== "/help" && (
            <Link href="/help" className="hover:text-plasma transition-colors">
              Help
            </Link>
          )}
          {pathname !== "/contact" && (
            <Link
              href="/contact"
              className="hover:text-plasma transition-colors"
            >
              Contact
            </Link>
          )}
        </div>
      </div>
    </footer>
  );
}
