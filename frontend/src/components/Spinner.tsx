export function Spinner({ label }: { label?: string }) {
  return (
    <span>
      <span className="spinner" /> {label ?? ''}
    </span>
  );
}
