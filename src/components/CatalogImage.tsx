import { createContext, useContext, type ComponentProps } from "react";

export const CatalogVisible = createContext(true);

export function CatalogImage(props: ComponentProps<"img">) {
  return useContext(CatalogVisible) ? <img {...props} /> : null;
}
