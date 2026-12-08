import { ESTIMATE_PROVENANCE, retailerAction, type Retail } from "@/data/catalog";

interface Props {
  href: string;
  retail: Retail;
  productName: string;
  className: string;
}

export function RetailLink({ href, retail, productName, className }: Props) {
  const retailer = retail.provenance === ESTIMATE_PROVENANCE ? undefined : retail.retailer;
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer sponsored"
      aria-label={retailer
        ? `Shop at ${retailer} for ${productName}, opens in a new tab`
        : `Search Amazon for ${productName}, opens in a new tab`}
      className={className}
    >
      {retailerAction(retailer)}
    </a>
  );
}
