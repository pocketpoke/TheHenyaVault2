export function ChristmasLights({ count }: { count: number }) {
  return <span className="christmas-lights" aria-hidden="true">
    {Array.from({ length: count }, (_, index) => <i key={index} />)}
  </span>;
}
