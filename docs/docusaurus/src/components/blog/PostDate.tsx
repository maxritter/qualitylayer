import React, { type ReactNode } from "react";

const FORMAT = new Intl.DateTimeFormat("en-US", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

/** A post's date and, when its front matter names one, its category. */
export function PostDate({ date, category }: { date: string; category?: unknown }): ReactNode {
  return (
    <p className="qb-date">
      {typeof category === "string" ? `${category} · ` : null}
      <time dateTime={date}>{FORMAT.format(new Date(date))}</time>
    </p>
  );
}
