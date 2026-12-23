import React, { type ComponentProps } from "react";
import MDXComponents from "@theme-original/MDXComponents";

export default {
  ...MDXComponents,
  /** A table wider than its column scrolls in this box instead of running under the contents list. */
  table: (props: ComponentProps<"table">) => <div className="ql-table"><table {...props} /></div>,
};
