import * as React from "react";

export interface QueryNavLinkProps
  extends React.AnchorHTMLAttributes<HTMLAnchorElement> {
  href: string;
}

/**
 * Standard document anchor for same-route query-string transitions (`?tab=...`, `?category=...`, reset)
 * so Next.js 15 client router state-tree caching never drops consecutive parameter changes.
 */
export function QueryNavLink({
  href,
  children,
  ...props
}: QueryNavLinkProps) {
  return (
    <a href={href} {...props}>
      {children}
    </a>
  );
}
