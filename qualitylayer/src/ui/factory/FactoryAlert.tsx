/** What went wrong in a dialog, read out at once; nothing while nothing did. */
export function FactoryAlert({ message }: { message: string | null }) {
  return message ? (
    <div className="fac-error" role="alert">
      {message}
    </div>
  ) : null
}
