import { createContext, useContext, type ComponentProps } from "react";

export const CatalogVisible = createContext(true);

export function CatalogImage({
  fallbackSrc,
  onError,
  ...props
}: ComponentProps<"img"> & { fallbackSrc?: string | null }) {
  if (!useContext(CatalogVisible)) return null;
  if (fallbackSrc === undefined) return <img {...props} onError={onError} />;

  return (
    <img
      {...props}
      key={props.src}
      onError={(event) => {
        const image = event.currentTarget;
        if (fallbackSrc && image.getAttribute("src") !== fallbackSrc) {
          image.src = fallbackSrc;
        } else {
          image.style.visibility = "hidden";
        }
        onError?.(event);
      }}
    />
  );
}
