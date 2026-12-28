/** A name this short is never cut. */
const SHORT = 16

/** The name of what is open, whole in its tooltip where the row has to cut it. */
export const BarTitle = ({ children }: { children: string }) => (
  <h1 className="tb-title" title={children} data-short={children.length < SHORT || undefined}>
    {children}
  </h1>
)
