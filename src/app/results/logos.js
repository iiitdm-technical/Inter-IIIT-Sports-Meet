import { iiits } from '@/data/iiits';

const logoByName = new Map(iiits.map(({ name, logo }) => [name, logo]));

/** Logo path for an institute name from the results snapshot, or null. */
export function logoFor(name) {
  return logoByName.get(name) ?? null;
}
